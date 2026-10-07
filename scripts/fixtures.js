'use strict';

/**
 * Realistic API-shaped fixtures for the frontend test, derived from the actual
 * database schema. Kept as literals so the test is deterministic and needs no
 * running server.
 */

const idea = {
  id: 1,
  title: 'Agent 长期记忆的「写入时压缩与失效治理」是否有可落地的方案？',
  body: '问题：LLM agent 的长期记忆如果只做追加，上下文与成本会持续膨胀。\n关注点：写入时冲突消解的具体算法。',
  tags: 'agent, memory',
  priority: 1,
  status: 'exploring',
  solved_note: '',
  solved_at: null,
  attempts: 2,
  last_run_at: '2026-10-04T07:20:00.000Z',
  cooldown_days: 0,
  created_at: '2026-10-03T10:00:00.000Z',
  updated_at: '2026-10-04T07:20:00.000Z',
  lastAttempt: {
    id: 12,
    seq: 2,
    status: 'partial',
    finished_at: '2026-10-04T07:22:00.000Z',
    conclusion: '三条机制线已确认：bi-temporal 失效、写入时准入决策、半衰期过时打分，尚未跑通完整实验。',
    path: [
      { type: 'search', status: 'ok', title: '检索 agent memory' },
      { type: 'fetch', status: 'ok', title: '读取论文: Zep' },
      { type: 'repo', status: 'ok', title: '分析仓库 getzep/graphiti' },
      { type: 'run', status: 'error', title: '✗ 运行失败: node verify.js' },
    ],
  },
  openFailures: 1,
};

const steps = [
  {
    id: 1, attempt_id: 12, idx: 1, type: 'search', status: 'ok', duration_ms: 1887,
    title: '检索 LLM agent long-term memory write-time governance',
    detail: '12 条结果', input: '{"queries":["agent memory"],"providers":["bing"]}',
    output: '检索词: agent memory\n检索源状态:\n- bing: 8 条\n\n[1] (arxiv 相关度92) Zep: A Temporal Knowledge Graph\n    https://arxiv.org/abs/2501.13956',
    created_at: '2026-10-04T07:20:01.000Z',
  },
  {
    id: 2, attempt_id: 12, idx: 2, type: 'fetch', status: 'ok', duration_ms: 218,
    title: '读取论文: Zep: A Temporal Knowledge Graph Architecture for Agent Memory',
    detail: '为什么读这篇：最直接的 bi-temporal 实现',
    input: '{"url":"https://arxiv.org/abs/2501.13956"}',
    output: '【摘要】LLM agents increasingly rely on persistent memory...\n【全文】\n1. Introduction...',
    created_at: '2026-10-04T07:20:02.000Z',
  },
  {
    id: 3, attempt_id: 12, idx: 3, type: 'repo', status: 'ok', duration_ms: 8307,
    title: '分析仓库 getzep/graphiti',
    detail: '确认 invalid_at 字段的真实实现',
    input: '{"url":"https://github.com/getzep/graphiti"}',
    output: '仓库: getzep/graphiti\nStar: 31000  语言: Python\n--- README ---\nGraphiti is a framework for building temporal knowledge graphs...',
    created_at: '2026-10-04T07:20:03.000Z',
  },
  {
    id: 4, attempt_id: 12, idx: 4, type: 'write', status: 'ok', duration_ms: 0,
    title: '写入实验文件 verify.js', detail: '180 行 / 6200 字节',
    input: '{"path":"verify.js"}', output: 'const mem = new Map(); // ...',
    created_at: '2026-10-04T07:20:04.000Z',
  },
  {
    id: 5, attempt_id: 12, idx: 5, type: 'run', status: 'error', duration_ms: 122,
    title: '✗ 运行失败: node verify.js', detail: '验证「写入时失效」机制',
    input: '{"command":"node verify.js","purpose":"验证写入时失效机制"}',
    output: '$ node verify.js\n退出码: 1  耗时: 122ms\n--- stdout ---\nRESULT: 10/12 checks PASS\n--- stderr ---\nAssertionError: A5 failed: asOf() 返回了过时事实',
    created_at: '2026-10-04T07:20:05.000Z',
  },
  {
    id: 6, attempt_id: 12, idx: 6, type: 'run', status: 'ok', duration_ms: 110,
    title: '✓ 运行成功: node verify.js', detail: '修正语义 bug 后重跑',
    input: '{"command":"node verify.js","purpose":"重跑验证"}',
    output: '$ node verify.js\n退出码: 0  耗时: 110ms\n--- stdout ---\nRESULT: 13/13 checks PASS\ngoverned active=5 vs baseline active=16',
    created_at: '2026-10-04T07:20:06.000Z',
  },
];

const sources = [
  {
    id: 1, attempt_id: 12, provider: 'arxiv.org', kind: 'paper', relevance: 60, fetched: 1,
    title: 'Zep: A Temporal Knowledge Graph Architecture for Agent Memory',
    url: 'https://arxiv.org/abs/2501.13956',
    snippet: 'LLM agents increasingly rely on persistent long-term memory, which creates a critical vulnerability...',
    content: '【摘要】LLM agents increasingly rely on persistent long-term memory...\n【全文】\n1. Introduction\nThe paper proposes a bi-temporal...',
    created_at: '2026-10-04T07:20:02.000Z',
  },
  {
    id: 2, attempt_id: 12, provider: 'github', kind: 'code', relevance: 75, fetched: 1,
    title: 'getzep/graphiti', url: 'https://github.com/getzep/graphiti',
    snippet: 'Build real-time knowledge graphs for AI agents',
    content: '仓库: getzep/graphiti\nStar: 31000\n--- 文件树 ---\ngraphiti_core/edges.py',
    created_at: '2026-10-04T07:20:03.000Z',
  },
  {
    id: 3, attempt_id: 12, provider: 'bilibili', kind: 'video', relevance: 88, fetched: 0,
    title: '给 Agent 装上长期记忆，Hindsight 到底靠不靠谱？',
    url: 'https://www.bilibili.com/video/BV1xx411c7mD',
    snippet: '这期实测 Hindsight，一个给 AI Agent 增加长期记忆的开源项目。',
    content: '', created_at: '2026-10-04T07:20:01.000Z',
  },
];

const failures = [{
  id: 1, attempt_id: 12, idea_id: 1, category: 'experiment-failed',
  reason: '做了实验但未得到通过验证的解决方案',
  root_cause: '晚到的过时事实被错误计入权威时间线，污染时间旅行查询。',
  blockers: 'A5/A6 断言失败：asOf() 返回了本该失效的旧事实',
  next_steps: '把晚到的陈旧写入标记为非权威历史，仅保留溯源用途。',
  created_at: '2026-10-04T07:22:00.000Z', idea_title: idea.title,
}];

const attemptDetail = {
  id: 12, idea_id: 1, run_id: 1, seq: 2, status: 'partial',
  question: '写入时压缩与失效治理',
  hypothesis: '写入时治理的核心不需要复杂模型，而是三条可判定规则的组合。',
  approach: '检索铺面 → 精读 Zep/Graphiti → 抽象成确定性算法 → Node.js 写实验跑通。',
  conclusion: 'bi-temporal 失效 + 写入时决策 + 半衰期打分三线可行，实验 13/13 PASS。',
  confidence: 0.82,
  started_at: '2026-10-04T07:20:00.000Z',
  finished_at: '2026-10-04T07:22:00.000Z',
  duration_ms: 119215,
  steps,
  sources,
  failures,
  experiments: [{ dir: 'attempt-12-2026-10-04T07-20-00', files: [{ path: 'verify.js', size: 6200 }] }],
  experimentFiles: [{ path: 'verify.js', size: 6200, dir: 'attempt-12-2026-10-04T07-20-00' }],
  sourceCount: 3,
  hasExperiment: true,
  path: steps.map((s) => ({ type: s.type, status: s.status, title: s.title })),
};

const attemptSummary = {
  id: 12, idea_id: 1, run_id: 1, seq: 2, status: 'partial',
  hypothesis: attemptDetail.hypothesis, approach: attemptDetail.approach,
  conclusion: attemptDetail.conclusion, confidence: 0.82,
  started_at: attemptDetail.started_at, finished_at: attemptDetail.finished_at,
  duration_ms: 119215, sourceCount: 3, hasExperiment: true,
  path: attemptDetail.path,
  failures: [{ id: 1, category: 'experiment-failed', reason: failures[0].reason }],
};

const run = {
  id: 1, trigger: 'workbuddy-daily', status: 'done',
  started_at: '2026-10-04T07:20:00.000Z', finished_at: '2026-10-04T07:22:00.000Z',
  summary: '#1 Agent 长期记忆 → solved（来源 59，实验 3）',
  error: '',
  stats: JSON.stringify({ ideas: 1, solved: 1, partial: 0, unsolved: 0, sources: 59, experiments: 3, durationMs: 119215 }),
};

const SESSION_FINAL_TEXT = '结论：写入时治理的核心不需要复杂模型，三条可判定规则的组合即可。\n\n```json\n{"status":"solved","confidence":0.86}\n```';

/** 轮次证据：来源与产物都由服务端从会话 transcript 里抽（见 src/evidence.js） */
const evidenceRound = {
  attemptId: 12, ideaId: 1, seq: 2,
  sessionId: 'zian-idea-1',
  transcript: 'C:\\Users\\hp\\.codebuddy\\projects\\d-ZIAN-Ideas-data\\zian-idea-1.jsonl',
  sessionExists: true,
  attribution: 'time-window',
  window: { from: '2026-10-04T07:19:57.000Z', to: '2026-10-04T07:22:03.000Z' },
  notes: [],
  sources: [
    {
      provider: 'WebSearch', query: 'bi-temporal memory invalidation',
      title: 'Bi-temporal 失效模型', url: 'https://arxiv.org/abs/2501.13956',
      snippet: '半衰期打分与写入时决策的工程实现。', at: '2026-10-04T07:20:10.000Z',
    },
    {
      provider: 'WebFetch', query: '', title: 'https://graphiti.ai/docs',
      url: 'https://graphiti.ai/docs', snippet: 'Graphiti 文档正文摘要。', at: '2026-10-04T07:20:40.000Z',
    },
  ],
  artifacts: [
    {
      path: 'experiments/attempt-12-x/verify.js', abs: 'D:\\ZIAN-Ideas\\data\\experiments\\attempt-12-x\\verify.js',
      root: 'data', scope: 'experiment', op: 'write', readable: true, exists: true, size: 6200,
    },
    {
      path: 'C:/Windows/win.ini', abs: 'C:/Windows/win.ini',
      root: null, scope: 'external', op: 'write', readable: false, exists: true, size: 92,
    },
  ],
};

/** 会话里没有本轮记录时的形状（旧引擎跑过的轮次就是这样） */
const evidenceOutOfRange = {
  ...evidenceRound,
  attribution: 'out-of-range',
  sources: [],
  artifacts: [],
  notes: ['该轮时间窗内没有会话记录，说明它不是本轮留下的。'],
};

const sessions = {
  sessionId: 'zian-idea-1',
  exists: true,
  ideaId: 1,
  ideaTitle: idea.title,
  ideaStatus: 'exploring',
  file: 'C:\\Users\\hp\\.codebuddy\\projects\\d-ZIAN-Ideas-data\\zian-idea-1.jsonl',
  cwd: 'D:\\ZIAN-Ideas\\data',
  models: ['hy4-preview'],
  tools: ['Bash', 'Write'],
  toolsUsed: { Bash: 1, Write: 1 },
  totalTools: 2,
  finalText: SESSION_FINAL_TEXT,
  startedAt: '2026-10-06T08:29:18.648Z',
  endedAt: '2026-10-06T08:30:46.388Z',
  stats: {
    total: 8, user: 1, reasoning: 2, tool: 2, toolResult: 2, assistant: 1, other: 0,
    badLines: 0, toolFailures: 0, bytes: 35611,
  },
  entries: [
    { kind: 'user', at: '2026-10-06T08:29:18.648Z', text: '请推进下面这个技术想法…\n## 想法 #1：记忆压缩' },
    { kind: 'reasoning', at: '2026-10-06T08:29:41.414Z', text: '需要先看看目录里有什么，再写代码验证。' },
    { kind: 'tool', at: '2026-10-06T08:29:41.433Z', name: 'Bash', callId: 'call_1', args: { command: 'ls -la' } },
    { kind: 'tool_result', at: '2026-10-06T08:29:48.372Z', name: 'Bash', callId: 'call_1', status: 'completed', output: 'Command: ls -la\nStdout: total 1564\n...' },
    { kind: 'reasoning', at: '2026-10-06T08:30:01.000Z', text: '写 verify.js 并运行。' },
    { kind: 'tool', at: '2026-10-06T08:30:05.000Z', name: 'Write', callId: 'call_2', args: { file_path: 'verify.js' } },
    { kind: 'tool_result', at: '2026-10-06T08:30:09.000Z', name: 'Write', callId: 'call_2', status: 'completed', output: 'Successfully created and wrote to new file: verify.js' },
    { kind: 'assistant', at: '2026-10-06T08:30:46.388Z', text: SESSION_FINAL_TEXT, status: 'completed', model: 'hy4-preview', usage: { prompt: 29379, completion: 629, total: 30008 } },
  ],
};

const sessionListing = {
  dir: 'C:\\Users\\hp\\.codebuddy\\projects\\d-ZIAN-Ideas-data',
  sessions: [
    { sessionId: 'zian-idea-1', ideaId: 1, bytes: 312527, mtime: '2026-10-06T08:30:46.000Z', ideaTitle: idea.title, ideaStatus: 'exploring' },
    { sessionId: 'zian-idea-2', ideaId: 2, bytes: 40000, mtime: '2026-10-06T07:00:00.000Z', ideaTitle: '检索质量评测最小方案', ideaStatus: 'open' },
  ],
};

module.exports = {
  idea,
  failure: failures[0],
  failures: { failures: [{ ...failures[0], idea_title: idea.title }] },
  run,
  attemptDetail,
  attemptSummary,
  source: sources[0],
  evidence: evidenceRound,
  evidenceOutOfRange,
  sessions,

  // Endpoint-prefix fixtures used by the fetch stub, longest paths first.
  '/api/health': {
    ok: true, version: '0.1.0', now: '2026-10-04T07:30:00.000Z',
    engine: 'codebuddy', engineLabel: 'CodeBuddy CLI', engineReady: true,
    engineDetail: 'CodeBuddy CLI v2.158.0 已就绪', sessionSupport: true,
    jobRunning: false, db: 'D:\\ZIAN-Ideas\\data\\zian.db',
  },
  '/api/stats': {
    ideas: { total: 3, open: 1, exploring: 1, solved: 1, blocked: 0 },
    runs: { total: 1 }, attempts: { total: 2 },
    sources: { total: 59, fetched: 12 }, failures: { total: 1 }, experimentCount: 3,
  },
  '/api/providers': {
    providers: [
      { id: 'bing', label: 'Bing 网页搜索', kind: 'web', enabled: true },
      { id: 'zhihu', label: '知乎', kind: 'community', enabled: true },
      { id: 'arxiv', label: 'arXiv 论文', kind: 'paper', enabled: true },
      { id: 'github', label: 'GitHub 仓库', kind: 'code', enabled: true },
      { id: 'sogou', label: '搜狗搜索', kind: 'web', enabled: false },
    ],
    settings: {},
  },
  '/api/ideas/1/attempts': { attempts: [attemptSummary] },
  '/api/ideas/1': {
    ...idea,
    attempts: [attemptSummary],
    failures,
    sources,
  },
  '/api/ideas': { ideas: [idea, { ...idea, id: 2, title: '检索质量评测最小方案', status: 'open', lastAttempt: null, openFailures: 0 }] },
  '/api/runs': { runs: [run] },
  '/api/failures': { failures: [{ ...failures[0], idea_title: idea.title }] },
  '/api/sources': { sources: [{ ...sources[0], idea_title: idea.title }] },
  '/api/settings': {
    engine: 'codebuddy', engineLabel: 'CodeBuddy CLI', engineReady: true,
    engineDetail: 'CodeBuddy CLI v2.158.0 已就绪', sessionSupport: true,
    maxStepsPerIdea: 0, maxIdeasPerRun: 3, maxExperimentMs: 120000,
    sources: {}, providerCatalog: [
      { id: 'bing', label: 'Bing 网页搜索', kind: 'web', enabled: true },
      { id: 'zhihu', label: '知乎', kind: 'community', enabled: true },
      { id: 'sogou', label: '搜狗搜索', kind: 'web', enabled: false },
    ],
  },
  '/api/jobs/status': { running: false, run: null, recent: [run] },
  '/api/engine': {
    engine: 'codebuddy', engineLabel: 'CodeBuddy CLI', engineReady: true,
    engineDetail: 'CodeBuddy CLI v2.158.0 已就绪', sessionSupport: true,
    cliPath: 'C:\\Users\\hp\\.local\\codebuddy-cli\\node_modules\\@tencent-ai\\codebuddy-code\\bin\\codebuddy',
    cliExists: true,
    models: [
      { id: '', name: '（跟随 CodeBuddy 默认）' },
      { id: 'hy4-preview', name: 'Hy4 preview' },
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
      { id: 'kimi-k2.7', name: 'Kimi K2.7' },
    ],
    efforts: [{ id: '', name: '（跟随 CodeBuddy 默认）' }, { id: 'high', name: 'high' }, { id: 'max', name: 'max — 最深' }],
    permissionModes: [
      { id: 'bypassPermissions', name: 'bypassPermissions — 不询问（探究需要）' },
      { id: 'plan', name: 'plan — 只规划不执行' },
    ],
    current: {
      model: 'hy4-preview', effort: '', autocompact: '', agent: '', fallbackModel: '',
      permissionMode: 'bypassPermissions', timeoutMs: 7200000,
    },
    cliArgsPreview: { args: ['--model', 'hy4-preview', '--permission-mode', 'bypassPermissions'], applied: { model: 'hy4-preview', permissionMode: 'bypassPermissions' } },
    maxStepsPerIdea: 0,
  },
  '/api/sessions/by-idea': sessions,
  '/api/sessions/zian-idea-1': sessions,
  '/api/sessions/zian-idea-2': { ...sessions, sessionId: 'zian-idea-2' },
  '/api/sessions': sessionListing,
  '/api/attempts/12': attemptDetail,
  '/api/attempts/1': attemptDetail,
};
