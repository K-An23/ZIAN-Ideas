'use strict';

/**
 * 会话查看器：解析 CodeBuddy 会话的 transcript（JSONL）。
 *
 * 实测 transcript 结构（每行一个 JSON 对象，用 parentId 串成对话树）：
 *   { type:'message',  role:'user',      content:[{type:'input_text', text}] }
 *   { type:'reasoning',                  rawContent:[{type:'reasoning_text', text}] }
 *   { type:'function_call',        name, arguments:{...}, callId }
 *   { type:'function_call_result', name, callId, status, output:{type:'text', text} }
 *   { type:'message',  role:'assistant', content:[{type:'output_text', text}], status }
 *   { type:'file-history-snapshot', snapshot:{...} }   ← 噪音，不展示
 *
 * 对外输出统一的会话视图，前端直接渲染，无需了解 CodeBuddy 内部格式。
 */

const fs = require('node:fs');
const path = require('node:path');
const cb = require('./engine/codebuddy');

const NOISE_TYPES = new Set(['file-history-snapshot']);

/** 安全读取 JSONL；坏行跳过并计数，不因为一行坏数据丢掉整个会话。 */
function readJsonl(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) {
    return { rows: [], badLines: 0, error: err.code === 'ENOENT' ? '会话记录不存在' : err.message };
  }
  const rows = [];
  let badLines = 0;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try { rows.push(JSON.parse(t)); } catch { badLines += 1; }
  }
  return { rows, badLines };
}

const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((c) => (c && typeof c.text === 'string' ? c.text : ''))
    .filter(Boolean)
    .join('\n');
};

/** 把一行 transcript 归一化成一个可展示条目；返回 null 表示该行不展示。 */
function toEntry(row) {
  if (!row || !row.type || NOISE_TYPES.has(row.type)) return null;
  const at = row.timestamp ? new Date(row.timestamp).toISOString() : null;

  if (row.type === 'message' && row.role === 'user') {
    const text = textOf(row.content);
    if (!text) return null;
    return { kind: 'user', at, text };
  }

  if (row.type === 'reasoning') {
    const text = textOf(row.rawContent) || textOf(row.content);
    if (!text) return null;
    return { kind: 'reasoning', at, text };
  }

  if (row.type === 'function_call') {
    return {
      kind: 'tool',
      at,
      name: row.name || 'tool',
      callId: row.callId || null,
      args: row.arguments ?? row.input ?? null,
    };
  }

  if (row.type === 'function_call_result') {
    return {
      kind: 'tool_result',
      at,
      name: row.name || 'tool',
      callId: row.callId || null,
      status: row.status || 'unknown',
      output: textOf(row.output?.text ? [row.output] : row.output) || (typeof row.output === 'string' ? row.output : ''),
    };
  }

  if (row.type === 'message' && row.role === 'assistant') {
    const text = textOf(row.content);
    if (!text) return null;
    const usage = row.providerData?.rawUsage || null;
    return {
      kind: 'assistant',
      at,
      text,
      status: row.status || null,
      model: row.providerData?.model || null,
      usage: usage ? { prompt: usage.prompt_tokens, completion: usage.completion_tokens, total: usage.total_tokens } : null,
    };
  }

  // 其他未知类型也保留，前端按 raw 展示，避免漏掉重要事件
  return { kind: 'other', at, type: row.type, raw: row };
}

/**
 * 解析某会话，返回完整视图。
 * @param {string} sessionId
 * @param {string} [cwd] 用于定位项目目录
 */
function parseSession(sessionId, cwd) {
  const file = cb.transcriptPath(sessionId, cwd);
  const { rows, badLines, error } = readJsonl(file);
  if (error) {
    return { sessionId, exists: false, error, file, entries: [], stats: emptyStats(), turns: 0 };
  }

  const entries = rows.map(toEntry).filter(Boolean);

  const stats = {
    total: entries.length,
    user: entries.filter((e) => e.kind === 'user').length,
    reasoning: entries.filter((e) => e.kind === 'reasoning').length,
    tool: entries.filter((e) => e.kind === 'tool').length,
    toolResult: entries.filter((e) => e.kind === 'tool_result').length,
    assistant: entries.filter((e) => e.kind === 'assistant').length,
    other: entries.filter((e) => e.kind === 'other').length,
    badLines,
    toolFailures: entries.filter((e) => e.kind === 'tool_result' && e.status && e.status !== 'completed').length,
    bytes: file && fs.existsSync(file) ? fs.statSync(file).size : 0,
  };

  const toolsUsed = {};
  for (const e of entries) {
    if (e.kind === 'tool') toolsUsed[e.name] = (toolsUsed[e.name] || 0) + 1;
  }

  const first = rows.find((r) => r && r.type === 'message');
  const lastAssistant = [...entries].reverse().find((e) => e.kind === 'assistant');
  const models = [...new Set(rows.map((r) => r?.providerData?.model).filter(Boolean))];

  return {
    sessionId,
    exists: true,
    file,
    cwd: first?.cwd || null,
    entries,
    stats,
    toolsUsed,
    tools: Object.keys(toolsUsed),
    models,
    /** 终稿：最后一条助手消息（通常是结论） */
    finalText: lastAssistant?.text || '',
    startedAt: entries.find((e) => e.at)?.at || null,
    endedAt: [...entries].reverse().find((e) => e.at)?.at || null,
    totalTools: stats.tool,
  };
}

function emptyStats() {
  return { total: 0, user: 0, reasoning: 0, tool: 0, toolResult: 0, assistant: 0, other: 0, badLines: 0, toolFailures: 0, bytes: 0 };
}

/** 会话是否已建立（供前端显示「新建/续接」与是否存在） */
function sessionInfo(sessionId, cwd) {
  const file = cb.transcriptPath(sessionId, cwd);
  const exists = fs.existsSync(file);
  let bytes = 0;
  let mtime = null;
  if (exists) {
    const st = fs.statSync(file);
    bytes = st.size;
    mtime = st.mtime.toISOString();
  }
  return { sessionId, exists, file, bytes, mtime };
}

/** 列出本项目下所有会话（含是否属于某个想法） */
function listProjectSessions(cwd) {
  const dir = cb.resolveProjectDir(cwd);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch { return { dir, sessions: [] }; }
  const sessions = files.map((f) => {
    const id = f.replace(/\.jsonl$/, '');
    const full = path.join(dir, f);
    const st = fs.statSync(full);
    const m = id.match(/^zian-idea-(\d+)$/);
    return {
      sessionId: id,
      ideaId: m ? Number(m[1]) : null,
      bytes: st.size,
      mtime: st.mtime.toISOString(),
    };
  }).sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
  return { dir, sessions };
}

module.exports = { parseSession, sessionInfo, listProjectSessions, readJsonl, toEntry };
