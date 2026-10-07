'use strict';

/**
 * 会话证据抽取：把 CodeBuddy 会话 transcript 切成「每一轮探究的来源与产物」。
 *
 * 为什么在这里抽、而不是查数据库：
 *   新引擎（CodeBuddy CLI）自己联网检索、自己写文件，过程只落在会话 transcript 里，
 *   系统数据库不记录这些内容（sources 表是上一代内置检索管线的遗留）。
 *   所以「这一轮看了哪些来源、产出了哪些文件」唯一可信的来源就是 transcript 本身。
 *
 * 本模块**只读**：不写数据库、不写文件。
 *
 * transcript 实测结构（每行一个 JSON，见 src/sessions.js 头部注释）：
 *   { type:'function_call',        callId, name, arguments, timestamp, cwd }
 *   { type:'function_call_result', callId, name, status, output:{type,text}, timestamp }
 *   { type:'file-history-snapshot', snapshot:{ trackedFileBackups:{ '<相对 cwd 的路径>': {...} } }, timestamp }
 * 注意 `arguments` 是**字符串**（内容是 JSON），不是对象。
 */

const fs = require('node:fs');
const path = require('node:path');
const { config } = require('./config');
const cb = require('./engine/codebuddy');
const { readJsonl } = require('./sessions');
const artifacts = require('./artifacts');

/** 算作「来源」的工具：只有真正把外部材料带进上下文的检索类工具。 */
const SOURCE_TOOLS = new Set(['WebSearch', 'WebFetch']);

/** 算作「产物」的写入类工具。 */
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** 轮次时间窗两侧的容差：CLI 起停与首末行落盘之间会差几百毫秒。 */
const WINDOW_PAD_MS = 3000;

/* ------------------------------ transcript 读取 --------------------------- */

/**
 * transcript 解析缓存。键为文件路径，值为 { mtimeMs, size, rows }。
 * 命中条件：mtime 与 size 都没变。会话文件会持续追加，因此这两个字段足够。
 */
const rowCache = new Map();

function loadRows(file) {
  let st = null;
  try { st = fs.statSync(file); } catch { return null; }
  const hit = rowCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.rows;

  const { rows, error } = readJsonl(file);
  if (error) return null;
  rowCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, rows });
  return rows;
}

/** 解析 function_call 的 arguments（实测是 JSON 字符串，不是对象）。 */
function parseArgs(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(String(raw)); } catch { return {}; }
}

/** 取出 function_call_result 的文本输出。 */
function resultText(output) {
  if (output == null) return '';
  if (typeof output === 'string') return output;
  if (typeof output.text === 'string') return output.text;
  try { return JSON.stringify(output); } catch { return ''; }
}

/* -------------------------------- 来源解析 -------------------------------- */

/**
 * 解析 WebSearch 的结果文本。
 * 实测格式（Markdown）：
 *   ## 1. [标题](URL)
 *   <摘要若干行>
 *   **URL:** URL
 *   ---
 * 对缺标题、缺链接、只有裸 URL 的情况都做降级。
 */
function parseSearchText(text, query, at) {
  const out = [];
  if (!text) return out;
  const blocks = String(text).split(/^##\s+/m).slice(1);
  for (const block of blocks) {
    const lines = block.split('\n');
    const head = (lines.shift() || '').trim();
    const linked = head.match(/^\d+\.\s*\[(.+?)\]\((.+?)\)\s*$/);
    const bare = head.match(/^\d+\.\s*(.+?)\s*$/);

    let title = linked ? linked[1] : (bare ? bare[1] : head);
    let url = linked ? linked[2] : '';

    const body = [];
    for (const line of lines) {
      const m = line.match(/^\*\*URL:\*\*\s*(\S+)/);
      if (m) { if (!url) url = m[1]; continue; }
      if (/^---+$/.test(line.trim())) continue;
      body.push(line);
    }
    const snippet = body.join('\n').trim();
    if (!title && !url) continue;
    out.push({
      provider: 'WebSearch',
      query: query || '',
      title: title || url,
      url,
      snippet,
      at,
    });
  }
  return out;
}

/** WebFetch 的「来源」就是被读的那个 URL，摘要取正文开头。 */
function parseFetchResult(text, url, at) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return [{
    provider: 'WebFetch',
    query: '',
    title: url,
    url,
    snippet: clean.slice(0, 400),
    at,
  }];
}

/**
 * 从一组 transcript 行里抽出来源。
 * 按 callId 把 function_call 与 function_call_result 配对；
 * 没有结果的调用（例如被判失败）仍然保留，只是标注 status。
 */
function sourcesIn(rows) {
  const calls = new Map();
  for (const r of rows) {
    if (r.type !== 'function_call' || !SOURCE_TOOLS.has(r.name)) continue;
    calls.set(r.callId, {
      name: r.name,
      args: parseArgs(r.arguments),
      at: r.timestamp ? new Date(r.timestamp).toISOString() : null,
      status: null,
      text: '',
    });
  }

  for (const r of rows) {
    if (r.type !== 'function_call_result') continue;
    const call = calls.get(r.callId);
    if (!call) continue;
    call.status = r.status || null;
    call.text = resultText(r.output);
  }

  const out = [];
  for (const call of calls.values()) {
    if (call.name === 'WebFetch') {
      out.push(...parseFetchResult(call.text, call.args.url || call.args.file_path || '', call.at));
    } else {
      out.push(...parseSearchText(call.text, call.args.query, call.at));
    }
  }

  // 同一条结果可能在多次检索里重复出现，按 URL 去重（没有 URL 时退回标题）
  const seen = new Set();
  return out.filter((s) => {
    const k = (s.url || s.title || '').trim().toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* -------------------------------- 产物解析 -------------------------------- */

/** 去重键：Windows 上盘符大小写不敏感（`d:\` 与 `D:\` 是同一个文件），统一小写。 */
const keyOf = (p) => (process.platform === 'win32' ? String(p).toLowerCase() : String(p));

const inside = (rel) => Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
const posix = (p) => String(p).replace(/\\/g, '/');

/**
 * 把一个绝对路径归一化成产物条目。
 *
 * 允许预览的只有两个根：data 目录（会话的 cwd）与实验目录。
 * 正常情况下实验目录就在 data 目录里；但 smoke 测试会把它指到临时目录，
 * 所以这里把两个根分别判断，并带上 `root` 让服务端知道该按哪个根去解析。
 *
 * scope：experiment（实验目录）/ data（data 目录其他位置）/ external（两个根之外，不可预览）
 */
function artifactFromAbs(absPath) {
  const p = path.resolve(absPath);
  const relData = posix(path.relative(path.resolve(config.dataDir), p));
  const relExp = posix(path.relative(path.resolve(config.experimentsDir), p));

  if (inside(relData)) {
    return { abs: p, root: 'data', rel: relData, scope: inside(relExp) ? 'experiment' : 'data' };
  }
  if (inside(relExp)) {
    return { abs: p, root: 'experiments', rel: relExp, scope: 'experiment' };
  }
  return { abs: p, root: null, rel: p, scope: 'external' };
}

/** 会话里出现的路径可能是相对路径（相对 cwd）或绝对路径，统一处理。 */
function resolveArtifact(rawPath) {
  if (!rawPath) return null;
  return artifactFromAbs(path.resolve(config.dataDir, posix(String(rawPath)).trim()));
}

/**
 * 从一组 transcript 行里抽出产物。
 * 两个来源合并：
 *   1. Write/Edit 等写入工具的 file_path（明确知道「写了」）
 *   2. file-history-snapshot 的 trackedFileBackups（会话自己记的改动文件清单，最权威）
 * 去重后按路径稳定排序。
 */
function artifactsIn(rows) {
  const map = new Map();
  const put = (rawPath, op) => {
    const r = resolveArtifact(rawPath);
    if (!r) return;
    const k = keyOf(r.abs);
    const prev = map.get(k);
    if (prev) {
      if (op === 'write') prev.op = 'write';
      return;
    }
    map.set(k, {
      path: r.rel,
      abs: r.abs,
      root: r.root,
      scope: r.scope,
      op,
      readable: r.root != null,
    });
  };

  for (const r of rows) {
    if (r.type === 'function_call' && WRITE_TOOLS.has(r.name)) {
      const args = parseArgs(r.arguments);
      put(args.file_path || args.path, 'write');
    }
    if (r.type === 'file-history-snapshot') {
      for (const key of Object.keys(r.snapshot?.trackedFileBackups || {})) put(key, 'edit');
    }
  }

  return [...map.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** 补上文件在磁盘上的真实大小与存在性（读不到就标 exists:false，不影响展示）。 */
function statArtifact(a) {
  let exists = false;
  let size = 0;
  try {
    const st = fs.statSync(a.abs);
    exists = st.isFile();
    size = exists ? st.size : 0;
  } catch { /* 文件可能已被清理 */ }
  return { ...a, exists, size };
}

/* -------------------------------- 轮次切片 -------------------------------- */

/**
 * 算出每一轮的时间窗。
 *
 * 为什么不用 finished_at：`store.finishAttempt()` 只写 duration_ms，
 * 从不写 finished_at（updateAttempt 的字段白名单里没有它），所以库里那一列永远是 NULL。
 * 因此上界取 started_at + duration_ms，再用同一想法下一轮的 started_at 兜底夹紧。
 */
function roundWindows(attempts) {
  const sorted = [...attempts].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
  return sorted.map((a, i, list) => {
    const start = Date.parse(a.started_at);
    const from = start - WINDOW_PAD_MS;
    let to = a.duration_ms > 0 ? start + a.duration_ms + WINDOW_PAD_MS : null;
    const next = list[i + 1];
    if (next) {
      const nextStart = Date.parse(next.started_at);
      to = to == null ? nextStart : Math.min(to, nextStart);
    }
    return { attempt: a, from, to };
  });
}

/**
 * 抽取某一轮的证据。调用方需给出该轮所属的全部轮次（用于算时间窗上界）。
 * @returns {{attemptId:number, seq:number, window:object, attribution:string,
 *            sources:Array, artifacts:Array, sessionId:string, sessionExists:boolean}}
 */
function evidenceForAttempt(attempt, siblings = [attempt]) {
  const sessionId = cb.sessionIdForIdea(attempt.idea_id);
  const file = cb.transcriptPath(sessionId);
  const rows = loadRows(file);

  const base = {
    attemptId: attempt.id,
    ideaId: attempt.idea_id,
    seq: attempt.seq,
    sessionId,
    transcript: file,
    sessionExists: rows != null,
    sources: [],
    artifacts: [],
    attribution: 'no-session',
    window: null,
    notes: [],
  };

  /** 磁盘上归属本轮的实验目录文件（会话不可用时也能给出产物）。 */
  const diskArtifacts = () => (artifacts.experimentDirsFor(attempt.id) || [])
    .flatMap((d) => d.files.map((f) => path.join(config.experimentsDir, d.dir, f.path)))
    .map((abs) => {
      const r = artifactFromAbs(abs);
      return statArtifact({ path: r.rel, abs: r.abs, root: r.root, scope: r.scope, op: 'write', readable: r.root != null });
    });

  if (!rows) {
    base.attribution = 'no-session';
    base.notes.push('该想法的会话记录不存在（本轮可能是旧引擎跑的，或记录已被清理）。');
    base.artifacts = diskArtifacts();
    return base;
  }
  if (!rows.length) {
    base.attribution = 'empty-session';
    base.notes.push('会话文件存在但没有任何内容。');
    base.artifacts = diskArtifacts();
    return base;
  }

  const win = roundWindows(siblings).find((w) => w.attempt.id === attempt.id);
  base.window = { from: new Date(win.from).toISOString(), to: win.to == null ? null : new Date(win.to).toISOString() };

  const inWindow = rows.filter((r) => typeof r.timestamp === 'number'
    && r.timestamp >= win.from
    && (win.to == null || r.timestamp <= win.to));

  if (!inWindow.length) {
    const ts = rows.map((r) => r.timestamp).filter((t) => typeof t === 'number');
    base.attribution = 'out-of-range';
    base.notes.push(ts.length
      ? `该轮时间窗内没有会话记录。这份会话现有内容的时间范围是 ${new Date(Math.min(...ts)).toISOString()} 到 ${new Date(Math.max(...ts)).toISOString()}，`
        + '也就是说它不是本轮留下的（常见于会话被重建，或本轮由旧引擎跑）。'
      : '会话记录里没有可用的时间戳，无法按时间归属。');
  } else {
    base.attribution = 'time-window';
  }

  base.sources = sourcesIn(inWindow);

  // 会话里写过的文件 + 磁盘上实验目录里的文件，合并去重
  const fromSession = artifactsIn(inWindow).map(statArtifact);
  const seen = new Set(fromSession.map((a) => keyOf(path.resolve(a.abs))));
  const fromDisk = diskArtifacts().filter((f) => !seen.has(keyOf(path.resolve(f.abs))));

  base.artifacts = [...fromSession, ...fromDisk]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  return base;
}

/** 一个想法的全部轮次证据（一次读文件、一次算窗口，避免逐轮重复解析）。 */
function evidenceForIdea(ideaId, attempts) {
  const list = attempts && attempts.length ? attempts : [];
  const rounds = list.map((a) => evidenceForAttempt(a, list));
  return {
    ideaId: Number(ideaId),
    sessionId: cb.sessionIdForIdea(ideaId),
    rounds,
    stats: {
      rounds: rounds.length,
      sources: rounds.reduce((n, r) => n + r.sources.length, 0),
      artifacts: rounds.reduce((n, r) => n + r.artifacts.length, 0),
    },
  };
}

module.exports = {
  evidenceForAttempt,
  evidenceForIdea,
  roundWindows,
  parseSearchText,
  sourcesIn,
  artifactsIn,
  resolveArtifact,
  artifactFromAbs,
  SOURCE_TOOLS,
  WRITE_TOOLS,
};
