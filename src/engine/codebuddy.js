'use strict';

/**
 * CodeBuddy CLI 引擎适配器。
 *
 * 关键 CLI 能力（来自 `codebuddy --help` 实测）：
 *   -p, --print                     非交互输出，适合被程序调用
 *   --output-format stream-json     实时流式（NDJSON），用于把过程推给前端
 *   --session-id <id>               固定会话 ID —— 实现「一个想法一个会话」
 *   -r, --resume [sessionId]        续接既有会话，让每轮探究累积在同一会话里
 *   --permission-mode <mode>        权限模式（bypassPermissions / acceptEdits / ...）
 *   --max-turns <n>                 限制 agentic 轮数（本项目不设上限，故不传）
 *   --add-dir <dirs...>             额外允许访问的目录（实验沙箱目录）
 *   --system-prompt / --append-system-prompt
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { config } = require('../config');

const label = 'CodeBuddy CLI';

/**
 * CodeBuddy 支持的模型（来自 `codebuddy --help` 实测输出）。
 * 这里只做「下拉选项」用途；实际是否可用取决于你的 CodeBuddy 账号。
 */
const MODELS = [
  { id: '', name: '（跟随 CodeBuddy 默认）', note: '不传 --model' },
  { id: 'hy4-preview', name: 'Hy4 preview', note: '实测默认，本机会话用的就是它' },
  { id: 'hy3', name: 'Hy3' },
  { id: 'hy3-x', name: 'Hy3 X' },
  { id: 'space-bunny', name: 'Space Bunny' },
  { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' },
  { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
  { id: 'glm-5.3', name: 'GLM 5.3' },
  { id: 'glm-5.3-flash', name: 'GLM 5.3 Flash' },
  { id: 'glm-5.2', name: 'GLM 5.2' },
  { id: 'glm-5.1', name: 'GLM 5.1' },
  { id: 'glm-5v-turbo', name: 'GLM 5V Turbo' },
  { id: 'minimax-m3', name: 'MiniMax M3' },
  { id: 'minimax-m2.7', name: 'MiniMax M2.7' },
  { id: 'kimi-k3-1', name: 'Kimi K3.1' },
  { id: 'kimi-k2.8-preview', name: 'Kimi K2.8 preview' },
  { id: 'kimi-k2.7', name: 'Kimi K2.7' },
  { id: 'kimi-k2.6', name: 'Kimi K2.6' },
];

const EFFORTS = [
  { id: '', name: '（跟随 CodeBuddy 默认）' },
  { id: 'minimal', name: 'minimal — 最省' },
  { id: 'low', name: 'low' },
  { id: 'medium', name: 'medium' },
  { id: 'high', name: 'high' },
  { id: 'xhigh', name: 'xhigh' },
  { id: 'max', name: 'max — 最深' },
];

const PERMISSION_MODES = [
  { id: 'bypassPermissions', name: 'bypassPermissions — 不询问（探究需要）' },
  { id: 'acceptEdits', name: 'acceptEdits — 自动接受编辑' },
  { id: 'default', name: 'default — 按默认策略询问' },
  { id: 'plan', name: 'plan — 只规划不执行' },
  { id: 'dontAsk', name: 'dontAsk' },
  { id: 'auto', name: 'auto' },
];

/**
 * 把配置翻译成 CodeBuddy CLI 的会话参数。
 * 只作用于本系统发起的会话，**不修改用户的全局 CodeBuddy 配置**。
 * 返回 { args, applied } —— applied 用于在前端/步骤里显示「本次会话用了什么参数」。
 */
/** 写进 prompt 的本机可用运行时（2026-10-07 实测；可用环境变量覆盖，避免换机后失效） */
const RUN_TIME_HINTS = {
  node: process.env.ZIAN_NODE_BIN || 'D:\\WorkBuddyData\\binaries\\node\\versions\\22.22.2-6\\node.exe',
  python: process.env.ZIAN_PYTHON_BIN || 'E:\\syn_anaconda\\envs\\agent\\python.exe',
};

function sessionArgs(cfg = config.engine) {
  const args = [];
  const applied = {};

  const push = (flag, value) => {
    if (value === undefined || value === null || value === '') return;
    args.push(flag, String(value));
  };

  push('--model', cfg.model);
  if (cfg.model) applied.model = cfg.model;

  push('--effort', cfg.effort);
  if (cfg.effort) applied.effort = cfg.effort;

  push('--autocompact', cfg.autocompact);
  if (cfg.autocompact) applied.autocompact = cfg.autocompact;

  push('--agent', cfg.agent);
  if (cfg.agent) applied.agent = cfg.agent;

  push('--fallback-model', cfg.fallbackModel);
  if (cfg.fallbackModel) applied.fallbackModel = cfg.fallbackModel;

  // 权限模式总是显式传入（探究需要能写文件/跑命令）
  const perm = cfg.permissionMode || 'bypassPermissions';
  args.push('--permission-mode', perm);
  applied.permissionMode = perm;

  return { args, applied };
}

/** 供前端下拉使用的参数目录 */
function parameterCatalog() {
  return {
    models: MODELS,
    efforts: EFFORTS,
    permissionModes: PERMISSION_MODES,
    current: {
      model: config.engine.model || '',
      effort: config.engine.effort || '',
      autocompact: config.engine.autocompact || '',
      agent: config.engine.agent || '',
      fallbackModel: config.engine.fallbackModel || '',
      permissionMode: config.engine.permissionMode || 'bypassPermissions',
      timeoutMs: config.engine.timeoutMs,
    },
  };
}

/** CLI 是否已在磁盘上存在（不判断登录） */
function cliExists() {
  return fs.existsSync(config.engine.cliPath);
}

/** 用 PATH 里的 codebuddy 兜底（部分机器装在全局 npm 目录） */
function resolveCli() {
  if (cliExists()) return { cmd: process.execPath, args: [config.engine.cliPath], how: 'direct' };
  return { cmd: 'codebuddy', args: [], how: 'path' };
}

/* ------------------------------ 状态探测缓存 ------------------------------ */

/**
 * 探测结果缓存。
 *
 * 为什么要缓存：登录探测需要真的起一个 CodeBuddy 进程（约 10 秒），
 * 而 /api/health 会被前端每 30 秒轮询一次——如果不缓存，
 * 每次健康检查都要等 10 秒，接口会超时（这个坑实测踩过）。
 *
 * 因此：
 *  - `--version` 很快，用来判断「CLI 能不能跑」（缓存 5 分钟）
 *  - 「是否已登录」需要慢探测，只在真正要跑任务时用 requireEngine(force)
 *    触发，平时 health 只报 CLI 可用性。
 */
const probeCache = { at: 0, value: null, ttlMs: 5 * 60 * 1000 };

/** 轻量探测：只验证 CLI 可执行（不判断登录），带缓存 */
function statusCached({ force = false } = {}) {
  const now = Date.now();
  if (!force && probeCache.value && now - probeCache.at < probeCache.ttlMs) return probeCache.value;

  let value;
  if (!cliExists()) {
    const probe = spawnSync('codebuddy', ['--version'], { encoding: 'utf8', timeout: 20000, shell: true });
    value = probe.status === 0
      ? {
        ok: false, kind: 'codebuddy', label, sessionSupport: true, loggedIn: null,
        detail: `已找到 PATH 中的 codebuddy（${String(probe.stdout).trim()}），但不在预期路径 ${config.engine.cliPath}。`
          + '可设置 ZIAN_CODEBUDDY_CLI 指定路径。',
      }
      : { ok: false, kind: 'codebuddy', label, sessionSupport: true, loggedIn: null, detail: `未找到 CodeBuddy CLI。预期路径: ${config.engine.cliPath}` };
  } else {
    const ver = spawnSync(process.execPath, [config.engine.cliPath, '--version'], { encoding: 'utf8', timeout: 30000 });
    if (ver.status !== 0) {
      value = {
        ok: false, kind: 'codebuddy', label, sessionSupport: true, loggedIn: null,
        detail: `CodeBuddy CLI 无法执行: ${(ver.stderr || ver.stdout || '').toString().trim().slice(0, 200)}`,
      };
    } else {
      const version = String(ver.stdout || '').trim().split('\n')[0];
      value = {
        ok: true, kind: 'codebuddy', label, version, sessionSupport: true,
        /** 登录状态未知（未做慢探测）；为 null 表示「尚未验证」 */
        loggedIn: null,
        detail: `CodeBuddy CLI v${version} 已安装。登录状态在首次探究时验证。`,
      };
    }
  }
  probeCache.at = now;
  probeCache.value = value;
  return value;
}

/**
 * 深度探测：真的起一个最小会话，确认已登录。
 * 慢（约 10 秒），只在真正要跑任务前调用。
 */
function statusDeep() {
  const base = statusCached();
  if (!base.ok) return base;

  const auth = spawnSync(process.execPath, [config.engine.cliPath, '-p', 'ping', '--output-format', 'json'], {
    encoding: 'utf8', timeout: 90000,
  });
  const combined = `${auth.stdout || ''}${auth.stderr || ''}`;
  const needLogin = /Authentication required|Please use \/login|not logged in|unauthor/i.test(combined);

  let value;
  if (needLogin) {
    value = {
      ...base, ok: false, loggedIn: false,
      detail: `CodeBuddy CLI v${base.version} 已安装，但未登录。请先运行 \`codebuddy\` 执行 /login。`,
    };
  } else if (auth.status !== 0) {
    value = {
      ...base, ok: false, loggedIn: false,
      detail: `CodeBuddy CLI v${base.version} 调用失败: ${combined.trim().slice(0, 200)}`,
    };
  } else {
    value = { ...base, ok: true, loggedIn: true, detail: `CodeBuddy CLI v${base.version} 已就绪` };
  }
  probeCache.at = Date.now();
  probeCache.value = value;
  return value;
}

/** 兼容旧签名：默认走缓存探测 */
async function status({ deep = false } = {}) {
  return deep ? statusDeep() : statusCached();
}

/* ------------------------------ 会话 ID -------------------------------- */

/**
 * 想法 -> 稳定的会话 ID。
 * CLI 要求「以字母或数字开头，可含字母数字连字符下划线冒号」。
 */
function sessionIdForIdea(ideaId) {
  return `zian-idea-${Number(ideaId)}`;
}

/** CodeBuddy 把会话 transcript 存在 ~/.codebuddy/projects/<slug>/<sessionId>.jsonl */
function projectSlug(dir) {
  // 实测：D:\ZIAN-Ideas\data -> d-ZIAN-Ideas-data（盘符小写 + 分隔符换成 -）
  const s = String(dir);
  return (s.charAt(0).toLowerCase() + s.slice(1)).replace(/[:\\/]+/g, '-').replace(/-+$/, '');
}

function projectsRoot() {
  const base = process.env.USERPROFILE || process.env.HOME || '';
  return path.join(base, '.codebuddy', 'projects');
}

/**
 * 找到该项目真实的 transcript 目录名。
 * Windows 上文件系统大小写不敏感，猜错的 slug 也能命中；但为了在大小写敏感的
 * 文件系统上也正确，这里在 projects 下做一次不区分大小写的匹配，取真实名字。
 */
function resolveProjectDir(cwd = config.dataDir) {
  const root = projectsRoot();
  const wanted = projectSlug(cwd);
  try {
    const entries = fs.readdirSync(root, { withFileTypes: true });
    const hit = entries.find((e) => e.isDirectory() && e.name.toLowerCase() === wanted.toLowerCase());
    if (hit) return path.join(root, hit.name);
    // 退化：路径分隔符差异（\ vs /）也尝试匹配
    const wanted2 = String(cwd).replace(/[\\/]+/g, '-').replace(/^([a-zA-Z]):/, (m, d) => d.toLowerCase()).replace(/-+$/, '');
    const hit2 = entries.find((e) => e.isDirectory() && e.name.toLowerCase() === wanted2.toLowerCase());
    if (hit2) return path.join(root, hit2.name);
  } catch { /* projects 目录不存在 */ }
  return path.join(root, wanted);
}

function transcriptPath(sessionId, cwd = config.dataDir) {
  return path.join(resolveProjectDir(cwd), `${sessionId}.jsonl`);
}

/** 会话是否已存在（决定用 --session-id 新建还是 --resume 续接） */
function sessionExists(sessionId, cwd = config.dataDir) {
  try {
    const p = transcriptPath(sessionId, cwd);
    return fs.existsSync(p) && fs.statSync(p).size > 0;
  } catch {
    return false;
  }
}

/** 列出该项目的所有会话（调试/运维用） */
function listSessions(cwd = config.dataDir) {
  try {
    return fs.readdirSync(resolveProjectDir(cwd))
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => {
        const full = path.join(resolveProjectDir(cwd), f);
        return { sessionId: f.replace(/\.jsonl$/, ''), bytes: fs.statSync(full).size, mtime: fs.statSync(full).mtime.toISOString() };
      });
  } catch {
    return [];
  }
}

/* ------------------------------- 提示词 -------------------------------- */

/** 让 CodeBuddy 按本系统的要求探究，并把结论写成可被解析的 JSON 段。 */
function buildPrompt(idea, context = {}) {
  const attempts = (context.attempts || []).slice(0, 3);
  const failures = context.failures || [];
  const resumed = Boolean(context.resumed);

  const history = attempts.map((a) => [
    `### 第 ${a.seq} 轮（${(a.started_at || '').slice(0, 10)}）结论: ${a.status}`,
    a.hypothesis ? `假设: ${a.hypothesis}` : '',
    a.approach ? `方法: ${a.approach}` : '',
    a.conclusion ? `结论: ${a.conclusion}` : '',
    (a.sources || []).length ? `本轮来源: ${a.sources.slice(0, 6).join('; ')}` : '',
  ].filter(Boolean).join('\n')).join('\n\n');

  const failureBlock = failures.slice(0, 5)
    .map((f) => `- [${f.category}] ${f.reason}（根因: ${f.root_cause}）`)
    .join('\n');

  /**
   * 续接会话时，历史本来就在这个会话的上下文里，prompt 就不要重复长篇注入，
   * 只提醒「你已做过什么」并给出系统侧的失败清单（系统的 failures 表才是权威记录）。
   */
  const intro = resumed
    ? `这是同一会话的**后续一轮**。你之前的探究过程都还在这个会话的上下文里，不要从头重来。
系统侧记录的最近几轮摘要（供你对照，避免重复已失败的路径）：

${history || '(无摘要)'}

${failureBlock ? `系统记录的未解决原因：\n${failureBlock}\n` : ''}
本轮要求：**接着上一轮往下推进**，优先做上一轮没做完的事（尤其是「还没真正跑通验证」这件事）。
如果上一轮的失败原因已经能解释清楚，就直接给最终结论与方案。`
    : `## 历史探究\n这是第一次探究。`;

  return `请推进下面这个技术想法，直到能给出结论，或明确指出卡在哪里。

## 想法 #${idea.id}：${idea.title}
${idea.body || '（作者未填写详细描述）'}
${idea.tags ? `标签: ${idea.tags}` : ''}

${intro}

## 环境
你可以直接联网检索（本系统已配置检索源），也可以在本地写代码并真实运行。
工作目录：${config.dataDir}
本机可用的运行时（**请用绝对路径调用**，裸命令可能被劫持或找不到）：
- Node.js：${RUN_TIME_HINTS.node}
- Python：${RUN_TIME_HINTS.python}
Python 环境已装 numpy / scipy / pillow / torch（CUDA 版）/ pypdf / requests / lxml；**没有 pandas 与 matplotlib**，需要时先按需安装，或改用 Node 出图。
GPU：NVIDIA GeForce GTX 1650 Ti（4 GB 显存）。

## 资源约束（动手前先量，别把机器跑挂）
本机是单机笔记本，资源有限。实测基线：内存约 15.8 GB 总、**可用常在 5 GB 上下**；显存**只有 4 GB**；CPU 8 线程。
凡是预计要吃大量内存或显存的操作（加载模型、跑推理或训练、处理大文件、批量实验），都要**先量当前余量，再决定跑不跑、跑多大**：

- 内存：运行 ${RUN_TIME_HINTS.node} -e "const os=require('os');console.log((os.freemem()/1024**3).toFixed(1)+' GB free')"
- 显存：运行 nvidia-smi --query-gpu=memory.free,memory.total --format=csv,noheader
- 显存（Python 侧）：torch.cuda.mem_get_info(0) 返回 (free, total) 字节

判据是「峰值需求 < **当前可用**」，不是「总容量够不够」。4 GB 显存放不下 7B 级模型的全精度权重，量化后也紧张；
按「参数量 × 精度」先算，再动手，别等 OOM 了才发现放不下。

## 工作方式
1. 把想法拆解为可检索、可验证的具体问题。
2. 真的去查、真的去读（读论文全文、读仓库源码，不要只看摘要）。
3. 形成可落地方案，并写出**可运行的验证代码**，真的运行它拿到 PASS/FAIL 证据。
4. 不要只读不练：精读几篇关键材料后就该下场实验。
5. **能并行就并行**：多个互不依赖的检索、多份材料的取文、多组独立的实验，并行发起或交给子代理（subagent）分头做，最后汇总。
   只有存在数据依赖时才串行——互不依赖却排队做，是在白等时间。
6. **吃资源前先算余量**（见上「资源约束」），别等 OOM 了才动手。

## 硬性要求
- 判断「已解决」必须有证据：真实跑通的实验，或有来源支撑的明确方案。
- 不要为了好看而报 solved；证据不足就报 partial 或 unsolved。
- 未解决时，必须写清：未解决原因、根因、阻塞点、下一步建议。
- 最后**必须**输出一个 JSON 代码块（它是本系统回写数据的唯一依据，缺了它本轮会被判为失败）：

\`\`\`json
{
  "status": "solved | partial | unsolved",
  "hypothesis": "本轮核心假设",
  "approach": "本轮方法路径（步骤化）",
  "conclusion": "结论：发现了什么、是否可行、关键证据",
  "confidence": 0.8,
  "key_findings": ["关键发现1", "关键发现2"],
  "experiment_result": "实验运行结果摘要（含 PASS/FAIL）",
  "failure": {
    "reason": "未解决的一句话原因（status 不是 solved 时必填）",
    "root_cause": "根因分析",
    "category": "missing-info | technical-blocker | experiment-failed | needs-user-input | too-broad | contradicted | unknown",
    "blockers": "具体阻塞点",
    "next_steps": "下一轮建议方向"
  }
}
\`\`\`

现在开始。`;
}

/**
 * 从 `--output-format json` 的输出里抽取结构化结果。
 *
 * 实测输出是一个 JSON 数组，元素形如：
 *   { type:'message', role:'user'|'assistant', content:[{type:'input_text'|'output_text', text}] }
 *   { type:'result', subtype:'success', is_error, result, session_id, duration_ms,
 *     num_turns, total_cost_usd, usage:{input_tokens,output_tokens} }
 * 末尾的 result 元素是权威来源（比拼接 message 文本可靠）。
 */
function parseCliJson(text = '') {
  const raw = String(text).trim();
  if (!raw) return { ok: false, error: 'CLI 无输出', messages: [] };

  // 容错：CLI 偶发在 JSON 前后夹带非 JSON 行（stderr 混流），取最外层数组
  let arr = null;
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start >= 0 && end > start) {
    try { arr = JSON.parse(raw.slice(start, end + 1)); } catch { /* fall through */ }
  }
  if (!arr) {
    // 退化：按行解析 NDJSON
    arr = [];
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('{')) continue;
      try { arr.push(JSON.parse(t)); } catch { /* skip */ }
    }
  }
  if (!Array.isArray(arr)) return { ok: false, error: '无法解析 CLI 输出', messages: [] };

  const result = arr.find((x) => x && x.type === 'result') || null;
  const messages = arr.filter((x) => x && x.type === 'message');

  // 拼接助手文本（status 非 completed 的也算，便于排错）
  const assistantText = [];
  for (const m of messages) {
    if (m.role !== 'assistant' || !Array.isArray(m.content)) continue;
    for (const c of m.content) {
      if (c && typeof c.text === 'string' && (c.type === 'output_text' || c.type === 'text')) {
        assistantText.push(c.text);
      }
    }
  }

  const toolEvents = [];
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const c of m.content) {
      if (c && (c.type === 'tool_use' || c.type === 'tool_call')) {
        toolEvents.push({ name: c.name || c.tool || 'tool', input: c.input || c.arguments });
      }
    }
  }

  const ok = Boolean(result) && result.is_error !== true && result.subtype !== 'error';
  return {
    ok,
    result,
    messages,
    toolEvents,
    /** 权威结果文本；无 result 时退回拼接文本 */
    text: (result && typeof result.result === 'string' && result.result) || assistantText.join('\n'),
    sessionId: result?.session_id || null,
    durationMs: result?.duration_ms ?? null,
    numTurns: result?.num_turns ?? null,
    costUsd: result?.total_cost_usd ?? null,
    usage: result?.usage || null,
    permissionDenials: result?.permission_denials || [],
    error: ok ? null : (result?.result || 'CLI 未返回成功结果'),
  };
}

/** 从模型输出里抽出结论 JSON（容错：代码块 / 裸 JSON 都接受） */
function parseConclusion(text = '') {
  const src = String(text);
  const blocks = [...src.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1]);
  const candidates = [...blocks.reverse(), src];
  for (const c of candidates) {
    const start = c.indexOf('{');
    const end = c.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try {
      const obj = JSON.parse(c.slice(start, end + 1));
      if (obj && typeof obj === 'object' && (obj.status || obj.conclusion)) return obj;
    } catch { /* try next */ }
  }
  return null;
}

/**
 * 运行一次探究：调用 CodeBuddy 会话。
 *
 * `onEvent` 会在进程结束时按解析结果回调一次（用于把步骤推送前端）。
 * 说明：CLI 的流式模式（stream-json）不返回 `result` 汇总对象，而本项目需要
 * 会话 ID / 耗时 / 成本 / 权限拒绝等权威字段，所以默认用 `json` 模式，
 * 拿到完整结构化结果后一次性落库；过程仍可在 Workbuddy 客户端里实时看到。
 *
 * 返回 { ok, exitCode, sessionId, conclusion, rawOutput, ... }
 */
function runIdea(idea, { onEvent, sessionId, resume = false, cwd, promptOverride, context, timeoutMs } = {}) {
  const { cmd, args: baseArgs } = resolveCli();
  const sid = sessionId || sessionIdForIdea(idea.id);
  const workdir = cwd || config.dataDir;
  const limit = timeoutMs ?? config.engine.timeoutMs;

  // 会话参数（模型/推理强度/权限模式等）来自配置，翻译成 CLI 启动参数
  const { args: sessionCliArgs, applied: appliedParams } = sessionArgs();

  const args = [
    ...baseArgs,
    '-p', promptOverride || buildPrompt(idea, context || {}),
    '--output-format', 'json',
    ...sessionCliArgs,
    // 不传 --max-turns：按要求不限制执行步数
  ];
  if (resume) args.push('--resume', sid);
  else args.push('--session-id', sid);

  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: workdir,
      shell: false,
      windowsHide: true,
      env: { ...process.env },
    });

    let stdout = '';
    let stderr = '';
    let killed = false;

    child.stdout.on('data', (b) => {
      stdout += b.toString('utf8');
      onEvent?.({ type: 'progress', bytes: stdout.length });
    });
    child.stderr.on('data', (b) => { stderr += b.toString('utf8'); });

    const timer = limit > 0
      ? setTimeout(() => {
        killed = true;
        try {
          if (process.platform === 'win32' && child.pid) {
            spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
          } else child.kill('SIGKILL');
        } catch { /* ignore */ }
      }, limit)
      : null;

    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      resolve({ ok: false, error: `无法启动 CodeBuddy: ${err.message}`, sessionId: sid, durationMs: Date.now() - started });
    });

    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      const parsed = parseCliJson(stdout);
      const conclusion = parseConclusion(parsed.text || '');
      const result = {
        ok: parsed.ok && code === 0 && !killed,
        exitCode: code,
        killed,
        sessionId: parsed.sessionId || sid,
        requestedSessionId: sid,
        resumed: resume,
        /** 本次会话实际使用的参数（模型/推理强度/权限模式…） */
        appliedParams,
        cliArgs: sessionCliArgs,
        conclusion,
        rawOutput: parsed.text || '',
        numTurns: parsed.numTurns,
        costUsd: parsed.costUsd,
        usage: parsed.usage,
        permissionDenials: parsed.permissionDenials,
        toolEvents: parsed.toolEvents,
        cliError: parsed.error,
        stderr: stderr.slice(0, 4000),
        /** 完整 stderr，供轮次留档使用（不截断，前端仍用上面截断过的字段） */
        stderrFull: stderr,
        durationMs: Date.now() - started,
      };
      onEvent?.({ type: 'done', result });
      resolve(result);
    });
  });
}

module.exports = {
  label, status, cliExists, resolveCli, sessionIdForIdea,
  sessionExists, transcriptPath, projectSlug, resolveProjectDir, listSessions,
  buildPrompt, parseConclusion, parseCliJson, runIdea,
  sessionArgs, parameterCatalog, MODELS, EFFORTS, PERMISSION_MODES,
};
