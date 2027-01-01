'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { spawn } = require('node:child_process');

const { config, ensureDirs } = require('./config');
const store = require('./store');
const artifacts = require('./artifacts');
const extract = require('./extract');
const engine = require('./engine');
const sessions = require('./sessions');
const evidence = require('./evidence');
const { bus } = require('./bus');
const { providerCatalog } = require('./sources');


ensureDirs();

// 恢复用户在设置页保存过的配置（数字参数、会话参数、检索源开关、GitHub Token）。
// 逻辑集中在 config.loadSavedSettings()，这样服务与脚本看到同一套配置。
const { loadSavedSettings } = require('./config');
loadSavedSettings();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

// 图片类产物可以在预览里直接出图：命中白名单扩展名且不超过 5MB 时，额外回一个 data URL 供 <img> 使用。
// 非图片或超限的文件不返回该字段，仍按原来的 binary/bytes 语义处理。
const IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
};
const IMAGE_DATAURL_MAX = 5 * 1024 * 1024;

const json = (res, status, data) => {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
};

const error = (res, status, message) => json(res, status, { error: message });

async function readBody(req, limit = 2 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('请求体过大');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { throw new Error('请求体不是合法 JSON'); }
}

/* -------------------------------- restart -------------------------------- */

/**
 * 重启自己（服务于前端顶栏的「重启」按钮）。
 *
 * 为什么不是「杀掉自己再让 cmd 的 for 循环重跑」：start.cmd 里 node 是**前台**执行的
 * （不是 `start` 另开窗口），所以旧进程退出后 cmd 自己也会结束，没有循环、没人负责再拉起来。
 * 想要"停止 + 启动"两件事都发生，只能由进程在退出前把新实例派出去。
 *
 * 四个关键取舍：
 *  1. **先回响应、再动手**：用 setTimeout 把"离开"推到响应之后。反过来先 exit 的话，
 *     浏览器只会看到连接被掐断，前端无法区分"重启真的开始了"和"服务崩了"。
 *     400ms 足够让响应落在 socket 上。
 *  2. **新进程必须脱离父进程**：旧进程一退出，它的进程树就没了；不 detached 的话新实例会被
 *     连带收走。所以 detached + unref（不 unref 则句柄会吊住事件循环，自己反而退不出去）。
 *  3. **直接派 node，不套 cmd**：这里踩过坑——用 `cmd /c ... call "…\start.cmd"` 时，
 *     Node 的 Windows 参数拼装会把路径引号转义成 `\"`，cmd 于是报
 *     `'\"…start.cmd\"' 不是内部或外部命令`，**新实例根本不会起来**。
 *     改成 `spawn(process.execPath, [entry])` 后参数由 Node 逐个传递、不经 shell 解析，
 *     没有引号可踩；同时把 start.cmd 里的两个约定手动补齐：
 *     `ZIAN_NODE_BIN`（给探究沙箱用的 node 路径）与子进程的 `ZIAN_RESTART_DELAY_MS`。
 *  4. **不立刻 process.exit()**：先让响应出去，再 `server.close()` 停止收新连接，
 *     然后等"新实例已派出"与"服务已关闭"两个条件都满足就退出。不用固定定时器，
 *     是为了让启动慢的机器也能撑到 close 真正完成（早退会导致端口还没释放，
 *     新实例 bind 失败直接死掉）。
 *
 * 未解决的边界：若本进程是被一个带 kill-on-close 的 Windows Job Object 托管
 * （例如被某个"杀整棵树"的调度器拉起），detached 子进程仍会随 Job 一起被收走。
 * 开机自启（HKCU\...\Run → start-hidden.vbs）与手动 `bin\start.cmd` 都不在这种 Job 里，
 * 所以正常部署路径不受影响；真要放到这种托管器下面跑，得改用任务计划程序（schtasks）来拉起。
 *
 * 重启后不会残留"假的进行中"：server.js 启动时本来就有自愈逻辑，会把
 * status='running' 的批次与轮次改成 interrupted / error（见文件末尾的启动自愈段）。
 */
const RESTART_DELAY_MS = Math.max(0, Number(process.env.ZIAN_RESTART_DELAY_MS || 900));
/** 兜底强杀的等待时间（新实例已经派出去了，这里只是别让旧进程赖着不退） */
const RESTART_EXIT_GRACE_MS = 3000;

let restarting = false;

/** 新实例继承当前进程的环境，只覆盖/补齐下面几项 */
function restartEnv() {
  const env = { ...process.env, ZIAN_RESTART_DELAY_MS: String(RESTART_DELAY_MS) };
  // start.cmd 会显式设这一项给探究沙箱用；这里用当前解释器的绝对路径补齐同样的语义，
  // 并把它的目录放进 PATH，免得新实例派生的子进程依赖某个 shell 别名
  env.ZIAN_NODE_BIN = process.execPath;
  // Object spread loses the case-insensitive lookup of Windows process.env.
  const dirs = [path.dirname(process.execPath), ...(process.env.PATH || '').split(path.delimiter)];
  if (process.platform === 'win32') {
    const win = process.env.SystemRoot || 'C:\\Windows';
    dirs.push(win, path.join(win, 'System32'), path.join(win, 'System32', 'WindowsPowerShell', 'v1.0'));
    for (const name of Object.keys(env)) if (name.toUpperCase() === 'PATH') delete env[name];
  }
  env.PATH = [...new Set(dirs.filter(Boolean))].join(path.delimiter);
  return env;
}

function scheduleRestart() {
  if (restarting) return { alreadyRestarting: true };
  restarting = true;

  const startedAt = Date.now();
  const logPath = path.join(config.dataDir, 'logs', 'server.log');

  // 新实例的 stdout/stderr 直接接到 server.log（追加）。
  // 为什么不图省事用 stdio:'ignore'：那等于把新实例的输出全丢掉——它要是起来之后崩了，
  // 日志里一条都不留，只剩"重启完就没了"，根本没法排查。这里复刻 start.cmd 的 `>> server.log`，
  // 让它和正常启动的实例一样留痕。（句柄在 spawn 后立刻关掉，但子进程已经拿到手了。）
  let out = null;
  try { out = fs.openSync(logPath, 'a'); } catch { out = null; }
  const stdio = out === null
    ? ['ignore', 'ignore', 'ignore']
    : ['ignore', out, out];

  const child = spawn(process.execPath, [path.join(config.root, 'src', 'server.js')], {
    cwd: config.root,
    detached: true,
    windowsHide: true,
    stdio,
    env: { ...restartEnv(), ZIAN_STDIO_LOG: logPath },
  });
  if (out !== null) { try { fs.closeSync(out); } catch { /* ignore */ } }

  child.on('error', (err) => {
    console.error(`[restart] 派出新实例失败: ${err.message}`);
  });
  child.unref();

  const logLine = (msg) => {
    try { fs.appendFileSync(logPath, `[restart] ${msg}\n`); } catch { /* 日志写不了也不能拦住重启 */ }
  };
  logLine(`pid ${process.pid} 准备退出，新实例 pid ${child.pid} 将在 ${RESTART_DELAY_MS}ms 后监听 ${config.host}:${config.port}`);

  // 先让响应出去，再收服务
  const t = setTimeout(() => {
    let closed = false;
    try {
      server.close(() => { closed = true; });
    } catch { closed = true; }
    const deadline = Date.now() + RESTART_EXIT_GRACE_MS;
    const finish = () => {
      logLine(`pid ${process.pid} 退出（closed=${closed}，耗时 ${Date.now() - startedAt}ms）`);
      process.exit(0);
    };
    const wait = setInterval(() => {
      if (closed || Date.now() > deadline) {
        clearInterval(wait);
        finish();
      }
    }, 50);
    wait.unref();
  }, 400);
  t.unref();

  return { child, delayMs: RESTART_DELAY_MS };
}

/* --------------------------------- routes -------------------------------- */

const mobile = require('./mobile')({ readBody, json, error, serveStatic, handleApi });

async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method;

  if (p === '/api/github-sync') {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return error(res, 403, '仅限电脑本机操作');
    try {
      const sync = require('./github-sync');
      if (method === 'GET') return json(res, 200, sync.status());
      if (method === 'POST' && req.headers['content-type'] === 'application/json') {
        const input = await readBody(req);
        if (input.action !== 'sync') return error(res, 400, '未知操作');
        return json(res, 200, await sync.sync());
      }
      return error(res, 405, '不支持的请求');
    } catch (err) { return error(res, 400, err.message); }
  }

  if (p === '/api/mobile') {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return error(res, 403, '仅限电脑本机操作');
    if (method === 'GET') return json(res, 200, mobile.status());
    if (method !== 'POST' || req.headers['content-type'] !== 'application/json') return error(res, 400, '请使用 JSON');
    try {
      return json(res, 200, await mobile.control(await readBody(req)));
    } catch (err) {
      return error(res, 400, err.message);
    }
  }
  if (p === '/api/jobs/run') return error(res,410,'想法仅记录，自动探究已停用');
  const match = p.match(/^\/api\/projects\/([1-9]\d*)\/(readme|readme-asset)$/);
  if (match) {
    if (method !== 'GET') return error(res, 405, '仅支持读取');
    const projects = require('./projects');
    const id = Number(match[1]);
    const project = Number.isSafeInteger(id) && projects.readmeProject(id);
    if (!project) return error(res, 404, '未找到登记的项目');
    if (match[2] === 'readme') {
      if (url.search) return error(res, 400, '读取 README 仅需项目 ID');
      return json(res, 200, await projects.readme(project));
    }
    const relative = url.searchParams.get('path') || '';
    const mime = IMAGE_MIME[path.extname(relative).toLowerCase()];
    if (!mime || url.searchParams.size !== 1) return error(res, 400, '请指定项目内的图片');
    const destination = req.headers['sec-fetch-dest'];
    if (mime === 'image/svg+xml' && destination && destination !== 'image') return error(res, 403, 'SVG 仅供图片展示');
    const file = await projects.readmeImage(project, relative).catch(() => null);
    if (!file) return error(res, 404, '图片不存在或不可访问');
    res.writeHead(200, {
      'Content-Type': mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    });
    return require('node:stream/promises').pipeline(file.createReadStream(), res);
  }
  if (p === '/api/papers') {
    if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return error(res,403,'仅允许本机访问');
    if (method !== 'GET' && method !== 'POST') return error(res,405,'方法不支持');
    if (method === 'POST' && req.headers['content-type']?.split(';')[0] !== 'application/json') return error(res,415,'请使用 JSON');
    try {
      const body = method === 'POST' ? await readBody(req) : null;
      const result = require('./paper-library').handle(url.searchParams, body, require('./desk').inbox);
      return json(res,200,result);
    } catch (err) { return error(res,400,err.message); }
  }
  if (p === '/api/inbox') {
    const {inbox} = require('./desk');
    try {
      if (method === 'GET') return json(res,200,url.searchParams.has('status')
        ? inbox.status() : inbox.list(Object.fromEntries(url.searchParams)));
      if (method !== 'POST') return error(res,405,'方法不支持');
      const body = await readBody(req);
      if (body.action === 'sync') {
        await inbox.sync();
        const info=inbox.status();
        return json(res,info.error ? 502 : 200,info);
      }
      return json(res,200,{changed:inbox.mark(body)});
    } catch (err) { return error(res,400,err.message); }
  }
  if (p === '/api/video-settings') {
    const video = require('./video-notes');
    if (method === 'GET') return json(res, 200, video.modelSettings());
    if (method !== 'POST') return error(res, 405, '方法不支持');
    if (req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      return error(res, 415, '需要 JSON 请求');
    }
    try { return json(res, 200, video.modelSettings(await readBody(req))); }
    catch (err) { return error(res, 400, err.message); }
  }
  if (p === '/api/video-tools') {
    const tools = require('./video-tools');
    if (method === 'GET') return json(res, 200, await tools.status(url.searchParams.has('check')));
    if (method !== 'POST') return error(res, 405, '方法不支持');
    if (req.headers['content-type'] !== 'application/json') return error(res, 415, '需要 JSON 请求');
    const body = await readBody(req);
    if (body?.action !== 'install') return error(res, 400, '未知操作');
    const profile = body.profile ?? 'local';
    if (!['local', 'media'].includes(profile)) return error(res, 400, '未知安装类型');
    return json(res, 202, tools.start(profile));
  }
  if (p === '/api/video-notes') {
    const video = require('./video-notes');
    if (method === 'GET') return json(res, 200, { jobs: video.status() });
    if (method !== 'POST') return error(res, 405, '方法不支持');
    try {
      const type = req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
      if (type !== 'application/octet-stream' && type !== 'application/json') return error(res, 415, '输入格式不支持');
      const params = type === 'application/json' ? await readBody(req) : Object.fromEntries(url.searchParams);
      if (type === 'application/json' && params?.file) return error(res, 400, '请上传实际视频文件');
      if (type === 'application/octet-stream' && !params.file) return error(res, 400, '缺少视频文件名');
      return json(res, 202, { job: await video.submit(params, req) });
    } catch (err) { return error(res, 400, err.message); }
  }
  if (p === '/api/desk') {
    const desk = require('./desk');
    if (method === 'GET') return json(res,200,desk.state());
    if (method !== 'POST') return error(res,405,'方法不支持');
    try {
      const body = await readBody(req);
      const out = await desk.save(body);
      const extra = out && typeof out === 'object' && !('changes' in out && 'lastInsertRowid' in out) ? out : {};
      const readOnlyActions = new Set([
        'pickFolder', 'inspectFolder', 'gitPreview', 'obsidianScan', 'githubTest', 'open', 'openObsidianFile',
        'noteTree', 'noteRead', 'noteSave', 'noteCreate', 'noteCreateFolder', 'noteRename', 'noteMove',
        'noteDelete', 'noteTagSave', 'noteTagDelete', 'noteTagBind', 'openNotePath',
        'noteTrashList', 'noteTrashRestore', 'noteTrashPurge',
      ]);
      const nextState = readOnlyActions.has(body?.action) ? undefined : desk.state();
      return json(res,200,{ok:true,...extra,...(nextState ? {deskState: nextState} : {})});
    } catch (err) {return error(res,400,err.message);}
  }
  // ---- system
  if (p === '/api/health') {
    const eng = await engine.describe();
    return json(res, 200, {
      ok: true,
      version: require('../package.json').version,
      now: new Date().toISOString(),
      ...eng,
      jobRunning: false,
      db: config.dbPath,
    });
  }
  if (p === '/api/stats') {
    return json(res, 200, { ...store.systemStats(), experimentCount: countExperiments() });
  }
  /**
   * 重启自己。默认**拒绝**在有任务运行时重启——硬重启会把正在跑的探究会话掐断
   * （事后只能靠启动自愈把它标成"被中断"），所以让调用方显式带 force 来表达"我知道会中断"。
   * 前端的确认弹窗就是这么两步走的。
   */
  if (p === '/api/system/restart' && method === 'POST') {
    const body = await readBody(req).catch(() => ({}));
    const force = body.force === true || url.searchParams.get('force') === '1';
    const active = store.activeRun();
    if ((active) && !force) {
      return json(res, 409, {
        ok: false,
        error: '有任务正在运行，重启会中断它（本轮的会话不会产出结论）',
        runId: active?.id || null,
        hint: '确认要中断时带 force: true 再来一次',
      });
    }
    if (restarting) {
      return json(res, 409, { ok: false, error: '重启已在进行中' });
    }
    const { child } = scheduleRestart();
    return json(res, 202, {
      ok: true,
      restarting: true,
      pid: process.pid,
      nextPid: child?.pid ?? null,
      delayMs: RESTART_DELAY_MS,
      interruptedRunId: force && active ? active.id : null,
      message: '正在重启：本进程先退出，随后由它派出的新实例接管端口。前端可轮询 /api/health 等它回来',
    });
  }
  if (p === '/api/engine') {
    const cat = engine.parameterCatalog();
    return json(res, 200, {
      ...(await engine.describe()),
      cliPath: engine.cliPath(),
      cliExists: engine.cliExists(),
      ...cat,
      /** 当前参数会翻译成这些 CLI 参数 */
      cliArgsPreview: engine.previewArgs(),
      maxStepsPerIdea: config.agent.maxStepsPerIdea,
    });
  }
  if (p === '/api/providers') {
    return json(res, 200, { providers: providerCatalog(), settings: store.getSetting('sources', config.sources) });
  }
  if (p === '/api/settings' && method === 'GET') {
    return json(res, 200, {
      ...(await engine.describe()),
      maxStepsPerIdea: config.agent.maxStepsPerIdea,
      maxIdeasPerRun: config.agent.maxIdeasPerRun,
      maxExperimentMs: config.agent.maxExperimentMs,
      githubTokenSet: Boolean(extract.getGithubToken()),
      sources: store.getSetting('sources', config.sources),
      providerCatalog: providerCatalog(),
    });
  }
  if (p === '/api/settings' && method === 'PUT') {
    const body = await readBody(req);
    if (body.sources) {
      const merged = { ...config.sources };
      for (const [k, v] of Object.entries(body.sources)) {
        if (merged[k]) merged[k] = { ...merged[k], enabled: Boolean(v.enabled) };
      }
      config.sources = merged;
      store.setSetting('sources', merged);
    }
    // 注意用 !== undefined 判断：maxStepsPerIdea = 0 表示「不限制」，
    // 若写成 if (body.maxStepsPerIdea) 就永远存不进 0。
    if (body.maxStepsPerIdea !== undefined) {
      const n = Number(body.maxStepsPerIdea);
      config.agent.maxStepsPerIdea = n <= 0 ? 0 : Math.max(1, Math.min(200, n));
      store.setSetting('maxStepsPerIdea', config.agent.maxStepsPerIdea);
    }
    if (body.maxIdeasPerRun !== undefined) {
      const n = Number(body.maxIdeasPerRun);
      config.agent.maxIdeasPerRun = Math.max(1, Math.min(20, n || 1));
      store.setSetting('maxIdeasPerRun', config.agent.maxIdeasPerRun);
    }
    if (body.maxExperimentMs !== undefined) {
      const n = Number(body.maxExperimentMs);
      config.agent.maxExperimentMs = Math.max(5000, Math.min(600000, n || 120000));
      store.setSetting('maxExperimentMs', config.agent.maxExperimentMs);
    }
    if (body.githubToken !== undefined) {
      extract.setGithubToken(body.githubToken);
      store.setSettingString('githubToken', String(body.githubToken || ''));
    }

    // 会话参数（翻译成 CodeBuddy CLI 启动参数，只影响本系统发起的会话）
    const ENGINE_KEYS = ['model', 'effort', 'autocompact', 'agent', 'fallbackModel', 'permissionMode'];
    if (body.engine && typeof body.engine === 'object') {
      for (const k of ENGINE_KEYS) {
        if (body.engine[k] === undefined) continue;
        config.engine[k] = String(body.engine[k] ?? '').trim();
        // 用 String 版本存，避免被 JSON 编码后又多出一层引号
        store.setSettingString(`engine.${k}`, config.engine[k]);
      }
    }
    if (body.engineTimeoutMs !== undefined) {
      const n = Number(body.engineTimeoutMs);
      config.engine.timeoutMs = n <= 0 ? 0 : Math.max(60000, Math.min(24 * 3600 * 1000, n));
      store.setSetting('engine.timeoutMs', config.engine.timeoutMs);
    }

    return json(res, 200, {
      ok: true,
      sources: config.sources,
      agent: config.agent,
      githubTokenSet: Boolean(extract.getGithubToken()),
      engine: engine.parameterCatalog(),
      cliArgsPreview: engine.previewArgs(),
    });
  }

  // ---- ideas
  if (p === '/api/ideas' && method === 'GET') {
    const ideas = store.listIdeas({
      status: url.searchParams.get('status') || undefined,
      q: url.searchParams.get('q') || undefined,
      tag: url.searchParams.get('tag') || undefined,
    });
    let obsMap = new Map();
    try {
      const rows = store.db.prepare('SELECT idea, filepath, synced_at FROM idea_obsidian').all();
      obsMap = new Map(rows.map((r) => [r.idea, r]));
    } catch { /* table may not exist before desk init */ }
    return json(res, 200, {
      obsidianDir: store.getSettingString('obsidian.dir', ''),
      ideas: ideas.map((i) => {
        const obs = obsMap.get(i.id);
        return {
          ...i,
          obsidianPath: obs?.filepath || '',
          obsidianSyncedAt: obs?.synced_at || 0,
          lastAttempt: (() => {
            const [a] = store.listAttempts(i.id);
            return a ? { id: a.id, seq: a.seq, status: a.status, finished_at: a.finished_at, conclusion: (a.conclusion || '').slice(0, 300) } : null;
          })(),
          openFailures: store.listFailures(i.id).length,
        };
      }),
    });
  }
  if (p === '/api/ideas' && method === 'POST') {
    const body = await readBody(req);
    if (!body.title || !String(body.title).trim()) return error(res, 400, 'title 必填');
    if (!body.tags || !String(body.tags).trim()) return error(res, 400, '请至少记录一个标签');
    return json(res, 201, store.createIdea({
      title: String(body.title).trim(),
      body: body.body || '',
      tags: String(body.tags).trim(),
      priority: body.priority,
    }));
  }

  const ideaMatch = p.match(/^\/api\/ideas\/(\d+)$/);
  if (ideaMatch) {
    const id = Number(ideaMatch[1]);
    const idea = store.getIdea(id);
    if (!idea) return error(res, 404, '想法不存在');
    if (method === 'GET') return json(res, 200, ideaDetail(idea));
    if (method === 'PUT' || method === 'PATCH') {
      const body = await readBody(req);
      const allowed = ['title', 'body', 'tags', 'priority', 'status', 'solved_note', 'cooldown_days'];
      const patch = {};
      for (const k of allowed) if (body[k] !== undefined) patch[k] = body[k];
      if (patch.status && !['open', 'exploring', 'solved', 'blocked', 'parked'].includes(patch.status)) {
        return error(res, 400, `非法状态: ${patch.status}`);
      }
      const updated = store.updateIdea(id, patch);
      bus.publish('idea_updated', { ideaId: id, message: `想法 #${id} 已更新`, status: updated.status });
      return json(res, 200, updated);
    }
    if (method === 'DELETE') {
      store.deleteIdea(id);
      bus.publish('idea_deleted', { ideaId: id, message: `想法 #${id} 已删除` });
      return json(res, 200, { ok: true });
    }
  }

  const solveMatch = p.match(/^\/api\/ideas\/(\d+)\/solve$/);
  if (solveMatch && method === 'POST') {
    const id = Number(solveMatch[1]);
    if (!store.getIdea(id)) return error(res, 404, '想法不存在');
    const body = await readBody(req).catch(() => ({}));
    const updated = store.updateIdea(id, {
      status: body.unsolve ? 'open' : 'solved',
      solved_note: body.note || '',
    });
    bus.publish('idea_updated', { ideaId: id, message: `想法 #${id} 标记为${body.unsolve ? '未解决' : '已解决'}`, status: updated.status });
    // 标记为已解决后 agent 不再处理该想法
    return json(res, 200, updated);
  }

  // ---- attempts / runs
  const attemptsMatch = p.match(/^\/api\/ideas\/(\d+)\/attempts$/);
  if (attemptsMatch && method === 'GET') {
    const id = Number(attemptsMatch[1]);
    const attempts = store.listAttempts(id).map((a) => ({
      ...a,
      sourceCount: store.listSources(a.id).length,
      hasExperiment: artifacts.hasExperiment(a.id),
      path: artifacts.pathSummary(a),
      failures: store.listFailures(id).filter((f) => f.attempt_id === a.id).map((f) => ({ id: f.id, category: f.category, reason: f.reason })),
    }));
    return json(res, 200, { attempts });
  }
  const attemptMatch = p.match(/^\/api\/attempts\/(\d+)$/);
  if (attemptMatch && method === 'GET') {
    const a = store.getAttempt(Number(attemptMatch[1]));
    if (!a) return error(res, 404, '轮次不存在');
    return json(res, 200, artifacts.attemptDetail(a));
  }
  const artifactMatch = p.match(/^\/api\/attempts\/(\d+)\/files\/(.+)$/);
  if (artifactMatch && method === 'GET') {
    const attemptId = Number(artifactMatch[1]);
    const [dirName, ...rest] = decodeURIComponent(artifactMatch[2]).split('/');
    const filePath = rest.join('/');
    const dirs = artifacts.experimentDirsFor(attemptId);
    const dir = dirs.find((d) => d.dir === dirName);
    if (!dir) return error(res, 404, '实验目录不存在');
    const full = path.join(config.experimentsDir, dirName, filePath);
    const rel = path.relative(path.join(config.experimentsDir, dirName), full);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return error(res, 400, '路径非法');
    try {
      const content = fs.readFileSync(full, 'utf8');
      return json(res, 200, { path: filePath, dir: dirName, content: content.slice(0, 200000), truncated: content.length > 200000 });
    } catch (err) {
      return error(res, 404, `读取失败: ${err.message}`);
    }
  }

  // ---- 轮次证据（来源 / 产物，全部来自会话 transcript，只读）
  const ideaEvidenceMatch = p.match(/^\/api\/ideas\/(\d+)\/evidence$/);
  if (ideaEvidenceMatch && method === 'GET') {
    const id = Number(ideaEvidenceMatch[1]);
    if (!store.getIdea(id)) return error(res, 404, '想法不存在');
    return json(res, 200, evidence.evidenceForIdea(id, store.listAttempts(id)));
  }
  const attemptEvidenceMatch = p.match(/^\/api\/attempts\/(\d+)\/evidence$/);
  if (attemptEvidenceMatch && method === 'GET') {
    const a = store.getAttempt(Number(attemptEvidenceMatch[1]));
    if (!a) return error(res, 404, '轮次不存在');
    return json(res, 200, { round: evidence.evidenceForAttempt(a, store.listAttempts(a.idea_id)) });
  }
  // 产物内容预览：只允许 data 目录与实验目录以内（root 指明按哪个根解析）
  const attemptFileMatch = p.match(/^\/api\/attempts\/(\d+)\/file$/);
  if (attemptFileMatch && method === 'GET') {
    if (!store.getAttempt(Number(attemptFileMatch[1]))) return error(res, 404, '轮次不存在');
    const rel = url.searchParams.get('path') || '';
    const rootName = url.searchParams.get('root') || 'data';
    const ROOTS = { data: path.resolve(config.dataDir), experiments: path.resolve(config.experimentsDir) };
    const base = ROOTS[rootName];
    if (!base) return error(res, 400, `未知的 root: ${rootName}`);
    const abs = path.resolve(base, rel);
    const inside = path.relative(base, abs);
    if (!rel || !inside || inside.startsWith('..') || path.isAbsolute(inside)) {
      return error(res, 403, `只允许读取 ${rootName} 目录以内的文件`);
    }
    try {
      const st = fs.statSync(abs);
      if (!st.isFile()) return error(res, 400, '目标不是文件');
      const buf = fs.readFileSync(abs);
      // 二进制文件不做文本预览，只回大小，免得前端显示乱码
      const binary = buf.subarray(0, 8000).includes(0);
      // 白名单里的图片额外给 data URL（超过 5MB 就不给，前端回退到原来的二进制提示）
      const imageMime = IMAGE_MIME[path.extname(abs).toLowerCase()];
      const dataUrl = imageMime && buf.length <= IMAGE_DATAURL_MAX
        ? `data:${imageMime};base64,${buf.toString('base64')}`
        : null;
      return json(res, 200, {
        path: path.relative(base, abs).replace(/\\/g, '/'),
        root: rootName,
        abs,
        bytes: st.size,
        binary,
        content: binary ? '' : buf.toString('utf8').slice(0, 200000),
        truncated: !binary && buf.length > 200000,
        ...(dataUrl ? { dataUrl } : {}),
      });
    } catch (err) {
      return error(res, 404, `读取失败: ${err.message}`);
    }
  }

  if (p === '/api/runs' && method === 'GET') {
    return json(res, 200, { runs: store.listRuns(Number(url.searchParams.get('limit')) || 40) });
  }
  const runMatch = p.match(/^\/api\/runs\/(\d+)$/);
  if (runMatch && method === 'GET') {
    const run = store.getRun(Number(runMatch[1]));
    if (!run) return error(res, 404, '任务不存在');
    const attempts = store.db.prepare(`
      SELECT a.*, i.title AS idea_title FROM attempts a
      JOIN ideas i ON i.id = a.idea_id
      WHERE a.run_id = ? ORDER BY a.id ASC
    `).all(run.id);
    return json(res, 200, {
      run,
      stats: safeParse(run.stats),
      attempts: attempts.map((a) => ({
        ...a,
        sourceCount: store.listSources(a.id).length,
        hasExperiment: artifacts.hasExperiment(a.id),
        failures: store.listFailures(a.idea_id).filter((f) => f.attempt_id === a.id).map((f) => ({ id: f.id, category: f.category, reason: f.reason, root_cause: f.root_cause })),
      })),
    });
  }

  if (p === '/api/failures' && method === 'GET') {
    return json(res, 200, { failures: store.listAllFailures(Number(url.searchParams.get('limit')) || 100) });
  }

  // ---- 会话（CodeBuddy transcript）
  if (p === '/api/sessions' && method === 'GET') {
    const listing = sessions.listProjectSessions();
    return json(res, 200, {
      dir: listing.dir,
      sessions: listing.sessions.map((s) => {
        const idea = s.ideaId ? store.getIdea(s.ideaId) : null;
        return { ...s, ideaTitle: idea?.title || null, ideaStatus: idea?.status || null };
      }),
    });
  }
  // 按想法取会话（一个想法一个会话）
  if (p === '/api/sessions/by-idea' && method === 'GET') {
    const ideaId = Number(url.searchParams.get('idea_id'));
    if (!Number.isFinite(ideaId)) return error(res, 400, 'idea_id 必填');
    const idea = store.getIdea(ideaId);
    if (!idea) return error(res, 404, '想法不存在');
    const sessionId = engine.sessionIdFor(ideaId);
    const view = sessions.parseSession(sessionId);
    return json(res, 200, {
      ...view,
      ideaId,
      ideaTitle: idea.title,
      ideaStatus: idea.status,
    });
  }
  const sessionMatch = p.match(/^\/api\/sessions\/([^/]+)$/);
  if (sessionMatch && method === 'GET') {
    const sessionId = decodeURIComponent(sessionMatch[1]);
    const view = sessions.parseSession(sessionId);
    const ideaId = engine.ideaIdFromSession(sessionId);
    return json(res, 200, {
      ...view,
      ideaId,
      ideaTitle: ideaId ? store.getIdea(ideaId)?.title || null : null,
    });
  }
  // 原始 JSONL 下载（排查用）
  const rawMatch = p.match(/^\/api\/sessions\/([^/]+)\/raw$/);
  if (rawMatch && method === 'GET') {
    const sessionId = decodeURIComponent(rawMatch[1]);
    const info = sessions.sessionInfo(sessionId);
    if (!info.exists) return error(res, 404, '会话不存在');
    return json(res, 200, { ...info, content: fs.readFileSync(info.file, 'utf8') });
  }
  if (p === '/api/sources' && method === 'GET') {
    const limit = Number(url.searchParams.get('limit')) || 100;
    const attemptId = url.searchParams.get('attempt_id');
    const rows = attemptId
      ? store.listSources(Number(attemptId))
      : store.db.prepare('SELECT s.*, i.title AS idea_title FROM sources s JOIN attempts a ON a.id = s.attempt_id JOIN ideas i ON i.id = a.idea_id ORDER BY s.id DESC LIMIT ?').all(limit);
    return json(res, 200, { sources: rows });
  }

  // ---- agent triggers
  if (p === '/api/jobs/status' && method === 'GET') {
    const active = store.activeRun();
    return json(res, 200, {
      running: Boolean(active),
      run: active || null,
      recent: store.listRuns(5),
    });
  }

  return error(res, 404, `未知接口: ${method} ${p}`);
}

function safeParse(text) {
  try { return JSON.parse(text); } catch { return {}; }
}

function ideaDetail(idea) {
  const attempts = store.listAttempts(idea.id);
  return {
    ...idea,
    attempts: attempts.map((a) => ({
      ...a,
      sourceCount: store.listSources(a.id).length,
      hasExperiment: artifacts.hasExperiment(a.id),
      path: artifacts.pathSummary(a),
    })),
    failures: store.listFailures(idea.id),
    sources: attempts.flatMap((a) => store.listSources(a.id)).slice(0, 200),
  };
}

function countExperiments() {
  try { return fs.readdirSync(config.experimentsDir).length; } catch { return 0; }
}

/* ----------------------------------- SSE --------------------------------- */

function handleStream(req, res, url) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (event) => {
    res.write(`event: ${event.type}\n`);
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
  res.write(`retry: 3000\n\n`);

  const since = Number(url.searchParams.get('since')) || 0;
  for (const e of bus.since(since)) send(e);

  const onEvent = (event) => {
    try { send(event); } catch { /* client gone */ }
  };
  bus.on('event', onEvent);
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* ignore */ } }, 20000);

  req.on('close', () => {
    clearInterval(ping);
    bus.off('event', onEvent);
  });
}

/* --------------------------------- static -------------------------------- */

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '/index.html') rel = '/desk.html';
  const full = path.join(config.publicDir, rel);
  const base = path.resolve(config.publicDir);
  if (!path.resolve(full).startsWith(base)) return error(res, 403, 'forbidden');
  fs.readFile(full, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

/* --------------------------------- server -------------------------------- */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (!['127.0.0.1','localhost'].some(host=>req.headers.host===host+':'+config.port)
      || (req.headers.origin && req.headers.origin!=='http://'+req.headers.host)) return error(res,403,'仅限本机同源访问');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Trigger-Token');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  try {
    if (url.pathname === '/api/stream') return handleStream(req, res, url);
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    return serveStatic(req, res, url);
  } catch (err) {
    console.error(`[error] ${req.method} ${url.pathname}:`, err.message);
    if (!res.headersSent) return error(res, 500, err.message);
    res.end();
  }
});

if (require.main === module) {
  /**
   * 重启派出来的新实例自己接管 stdout/stderr。
   *
   * 为什么要显式做这件事，而不是只靠 spawn 时把日志文件的 fd 塞进 stdio：
   * 父进程是"回完 202 就退出"的，它留给子进程的 fd 在某些路径下并不可靠——
   * 实测踩过：新实例正常监听、接口可用，但**启动 banner 一个字都没落进 server.log**，
   * 于是"重启后崩了"这一类问题完全没有线索。这里改成子进程自己按路径打开追加句柄、
   * 直接覆盖 process.stdout/stderr 的 write 实现，不依赖任何继承来的句柄。
   *
   * 注意同步写：这个进程随后会 process.exit()，异步流式写入会丢尾巴。
   */
  const stdioLogPath = process.env.ZIAN_STDIO_LOG;
  if (stdioLogPath) {
    delete process.env.ZIAN_STDIO_LOG;
    try {
      const fd = fs.openSync(stdioLogPath, 'a');
      const write = (chunk, enc) => {
        try {
          fs.writeSync(fd, typeof chunk === 'string' ? Buffer.from(chunk, enc || 'utf8') : chunk);
        } catch { /* 日志写不了也不能影响服务 */ }
        return true;
      };
      process.stdout.write = write;
      process.stderr.write = write;
    } catch { /* 打不开就退回默认行为 */ }
  }

  /**
   * 全局兜底。
   *
   * 为什么必须有：Node 对「未处理的 Promise 拒绝」默认直接退出（exit code 1），
   * 而 stdout 是重定向到日志的，所以进程会**静默消失**——日志里只留一句
   * "server process exited with code 1"，根本看不出原因（实测踩过这个坑）。
   * 这里把原因写进日志再退出，避免再出现无法归因的崩溃。
   */
  process.on('unhandledRejection', (reason) => {
    const detail = reason && reason.stack ? reason.stack : String(reason);
    console.error(`[fatal] 未处理的 Promise 拒绝，进程将退出:\n${detail}`);
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 100);
  });
  process.on('uncaughtException', (err) => {
    console.error(`[fatal] 未捕获异常，进程将退出:\n${err && err.stack ? err.stack : String(err)}`);
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 100);
  });

  // 启动自愈：进程被杀/重启后，数据库里会留下 status='running' 的批次与轮次，
  // 若不清理就会永远显示「进行中」，并让并发锁误判为「已有任务在运行」。
  const stuckRuns = store.db.prepare("SELECT id FROM runs WHERE status = 'running'").all();
  for (const r of stuckRuns) store.finishRun(r.id, { status: 'interrupted', summary: '服务重启，任务被中断' });

  const stuckAttempts = store.db.prepare("SELECT id, idea_id FROM attempts WHERE status = 'running'").all();
  for (const a of stuckAttempts) {
    store.finishAttempt(a.id, { status: 'error', conclusion: '服务重启，本轮未完成（无结论）' });
    store.addFailure({
      attempt_id: a.id,
      idea_id: a.idea_id,
      reason: '探究进程被中断，本轮未产出结论',
      root_cause: '服务进程在探究过程中退出，会话未跑到输出结论 JSON 的阶段。',
      category: 'technical-blocker',
      blockers: '进程被中断',
      next_steps: '重新运行该想法，会 --resume 续接同一 CodeBuddy 会话继续推进。',
    });
  }

  if (stuckRuns.length || stuckAttempts.length) {
    console.log(`[startup] reconciled ${stuckRuns.length} stale run(s), ${stuckAttempts.length} stale attempt(s)`);
  }

  /**
   * 被「重启按钮」派出来的新实例会带上这个变量：先等一会儿再 bind。
   *
   * 为什么需要：旧进程在回完 202 之后才开始关服务（还要等现有连接收干净），端口不会
   * 立刻释放。新进程若抢在这之前 listen，会直接 EADDRINUSE 崩掉——表现就是"点了重启，
   * 服务再也没起来"。start.cmd 路径下没有这个问题（它是先探测端口、旧进程没退就跳过），
   * 但重启路径必须自己把这个交接时间等出来。
   */
  const bootDelayMs = Math.max(0, Number(process.env.ZIAN_RESTART_DELAY_MS || 0));
  if (bootDelayMs) setTimeout(startListening, bootDelayMs);
  else startListening();
}

function startListening() {
  server.listen(config.port, config.host, async () => {
    require("./desk").start();
    const base = `http://${config.host}:${config.port}`;
    // 引擎探测失败不应让服务起不来：探测本身可能因为 CLI 被占用而偶发失败，
    // 但 HTTP 服务必须照常可用（引擎状态只影响探究，不影响看板/会话/设置）。
    let eng;
    try {
      eng = await engine.describe();
    } catch (err) {
      eng = {
        engineLabel: config.engine.kind,
        engineReady: false,
        engineDetail: `启动时探测失败：${err.message}（服务仍已启动，可在设置页重试）`,
      };
    }
    // When stdout is redirected to a log file on Windows the console code page
    // is not UTF-8, so Chinese text would land in the log as mojibake. Detect a
    // redirected stream and emit an ASCII banner instead.
    const toFile = !process.stdout.isTTY;
    const engLine = `${eng.engineLabel} ${eng.engineReady ? 'READY' : 'NOT READY'}`;
    if (toFile) {
      console.log(`\n  ZIAN Ideas server started  ${new Date().toISOString()}`);
      console.log(`  console:     ${base}`);
      console.log(`  event stream:GET  ${base}/api/stream`);
      console.log(`  database:    ${config.dbPath}`);
      console.log(`  engine:      ${engLine}`);
      if (!eng.engineReady) console.log(`  engine note: ${eng.engineDetail}`);
      if (config.triggerToken) console.log(`  trigger token: enabled (X-Trigger-Token)`);
    } else {
      console.log(`\n  想法探究系统已启动`);
      console.log(`  控制台:      ${base}`);
      console.log(`  实时事件流:  GET  ${base}/api/stream`);
      console.log(`  数据库:      ${config.dbPath}`);
      console.log(`  探究引擎:    ${eng.engineLabel} ${eng.engineReady ? '已就绪' : '不可用'}`);
      if (!eng.engineReady) console.log(`  引擎说明:    ${eng.engineDetail}`);
      if (config.triggerToken) console.log(`  触发令牌:    已启用 (X-Trigger-Token)`);
    }
    console.log('');
  });
}

module.exports = { server, app: server };
