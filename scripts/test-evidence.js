'use strict';

/**
 * 轮次证据抽取测试：来源解析、产物解析、轮次时间窗、归属与兜底。
 *
 *   node scripts/test-evidence.js
 *
 * 全程使用临时库与临时实验目录，不读取真实数据、不写用户目录。
 */

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const TMP = path.join(os.tmpdir(), `zian-evidence-${Date.now()}`);
process.env.ZIAN_DB = path.join(TMP, 'zian.db');
process.env.ZIAN_EXPERIMENTS_DIR = path.join(TMP, 'experiments');
fs.mkdirSync(process.env.ZIAN_EXPERIMENTS_DIR, { recursive: true });

const ev = require('../src/evidence');
const { config } = require('../src/config');
const store = require('../src/store');

let pass = 0;
let fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${detail ? `— ${detail}` : ''}`); }
}
const section = (t) => console.log(`\n${t}`);

/* --------------------------- 1. WebSearch 结果解析 ------------------------ */

/** 与真实 transcript 里 WebSearch 的输出格式保持一致 */
const SEARCH_TEXT = `# Search Results for "llm as judge bias"

## 1. [LLM Judge Biases: Position, Verbosity | AI/TLDR](https://ai-tldr.dev/learn/llm-judge/)

2026年6月12日 · LLM judges favor the first answer and longer answers.

**URL:** https://ai-tldr.dev/learn/llm-judge/

---

## 2. 没有链接的一条结果

只有摘要，没有标题链接。

---

## 3. [带链接但没写 URL 行](https://example.com/three)

正文若干。
`;

section('[1] WebSearch 结果文本解析');
{
  const items = ev.parseSearchText(SEARCH_TEXT, 'llm as judge bias', '2026-10-06T08:00:00.000Z');
  check('按 ## 分块，抽出 3 条', items.length === 3, `got ${items.length}`);
  check('标题与链接解析正确',
    items[0].title === 'LLM Judge Biases: Position, Verbosity | AI/TLDR' && items[0].url === 'https://ai-tldr.dev/learn/llm-judge/',
    JSON.stringify(items[0]));
  check('**URL:** 行不混进摘要', !items[0].snippet.includes('**URL:**') && items[0].snippet.includes('LLM judges favor'), items[0].snippet);
  check('分隔线 --- 不混进摘要', !items[1].snippet.includes('---'), JSON.stringify(items[1].snippet));
  check('无链接的结果保留标题', items[1].title === '没有链接的一条结果' && items[1].url === '', JSON.stringify(items[1]));
  check('标题里的链接优先于 URL 行', items[2].url === 'https://example.com/three', items[2].url);
  check('检索词与时间带在每条上', items[0].query === 'llm as judge bias' && items[0].at === '2026-10-06T08:00:00.000Z');
  check('空文本返回空数组', ev.parseSearchText('', 'q').length === 0);
}

/* ------------------------------- 2. sourcesIn ---------------------------- */

section('[2] 从会话行里抽来源（callId 配对 + 去重）');
{
  const rows = [
    {
      type: 'function_call', callId: 'c1', name: 'WebSearch', timestamp: 1000,
      arguments: JSON.stringify({ query: 'q1' }),
    },
    {
      type: 'function_call', callId: 'c2', name: 'WebSearch', timestamp: 1100,
      arguments: JSON.stringify({ query: 'q2' }),
    },
    {
      type: 'function_call', callId: 'c3', name: 'WebFetch', timestamp: 1200,
      arguments: JSON.stringify({ url: 'https://example.com/doc' }),
    },
    { type: 'function_call', callId: 'c4', name: 'Bash', timestamp: 1300, arguments: '{"command":"ls"}' },
    { type: 'function_call_result', callId: 'c1', name: 'WebSearch', status: 'completed', timestamp: 1400, output: { type: 'text', text: SEARCH_TEXT } },
    { type: 'function_call_result', callId: 'c2', name: 'WebSearch', status: 'completed', timestamp: 1500, output: { type: 'text', text: '## 1. [重复的那一条](https://ai-tldr.dev/learn/llm-judge/)\n\n同一条结果的另一次命中。\n' } },
    { type: 'function_call_result', callId: 'c3', name: 'WebFetch', status: 'completed', timestamp: 1600, output: { type: 'text', text: '  这是网页正文\n第二行  ' } },
    { type: 'function_call_result', callId: 'c9', name: 'WebSearch', status: 'completed', timestamp: 1700, output: { type: 'text', text: '## 1. [孤儿结果](https://orphan.example.com/)' } },
  ];

  const out = ev.sourcesIn(rows);
  check('Bash 不算来源', !out.some((s) => s.title.includes('ls')));
  check('没有配对的调用结果被忽略', !out.some((s) => s.url === 'https://orphan.example.com/'));
  check('重复 URL 只保留一条', out.filter((s) => s.url === 'https://ai-tldr.dev/learn/llm-judge/').length === 1, JSON.stringify(out.map((s) => s.url)));
  check('WebFetch 的来源就是被读的 URL',
    out.some((s) => s.provider === 'WebFetch' && s.url === 'https://example.com/doc'));
  check('WebFetch 摘要压平空白',
    out.find((s) => s.provider === 'WebFetch').snippet === '这是网页正文 第二行',
    JSON.stringify(out.find((s) => s.provider === 'WebFetch').snippet));
  check('来源数量合理（3 + 1 + 1 - 1 重复）', out.length === 4, `got ${out.length}`);
  check('来源工具白名单只有检索类', ev.SOURCE_TOOLS.has('WebSearch') && ev.SOURCE_TOOLS.has('WebFetch') && !ev.SOURCE_TOOLS.has('Read'));
}

/* ------------------------------ 3. artifactsIn --------------------------- */

section('[3] 从会话行里抽产物（写入工具 + 文件快照，跨盘符大小写去重）');
{
  const rel = path.join('experiments', 'attempt-9-x', 'verify.js');
  const absSame = path.join(config.dataDir, rel);
  const rows = [
    {
      type: 'function_call', callId: 'w1', name: 'Write', timestamp: 1000,
      arguments: JSON.stringify({ file_path: absSame, content: 'x' }),
    },
    {
      // 同一个文件，盘符大小写在 Windows 上不一致 —— 必须去重成一条
      type: 'function_call', callId: 'w2', name: 'Edit', timestamp: 1100,
      arguments: JSON.stringify({ file_path: absSame.replace(/^([A-Za-z]):/, (m, d) => `${d.toLowerCase()}:`) }),
    },
    {
      type: 'file-history-snapshot', timestamp: 1200,
      snapshot: { trackedFileBackups: { [path.join('experiments', 'attempt-9-x', 'lib', 'm.js')]: {}, [rel]: {} } },
    },
    {
      type: 'function_call', callId: 'w3', name: 'Write', timestamp: 1300,
      arguments: JSON.stringify({ file_path: 'C:/Windows/win.ini' }),
    },
    { type: 'function_call', callId: 'w4', name: 'Bash', timestamp: 1400, arguments: '{"command":"ls"}' },
  ];

  const out = ev.artifactsIn(rows);
  const paths = out.map((a) => a.path);
  check('Write/Edit/快照合并去重', out.length === 3, JSON.stringify(paths));
  check('盘符大小写不同视为同一文件', out.filter((a) => a.path.endsWith('verify.js')).length === 1, JSON.stringify(paths));
  check('快照里的分隔符被归一化', paths.some((p) => p === 'experiments/attempt-9-x/lib/m.js'), JSON.stringify(paths));
  // 本测试把 experimentsDir 指到临时目录，所以 <data>/experiments 下只能算 data 根；
  // 「是不是实验目录」以配置的 experimentsDir 为准（见第 5 节）。
  check('非配置实验目录下的路径按 data 根处理',
    out.find((a) => a.path.endsWith('m.js')).root === 'data'
    && out.find((a) => a.path.endsWith('m.js')).scope === 'data',
    JSON.stringify(out.find((a) => a.path.endsWith('m.js'))));
  check('Bash 产生的路径不算产物', !paths.some((p) => p.includes('ls')));
  check('data 目录之外标记为 external 且不可预览',
    out.filter((a) => a.scope === 'external').length === 1
    && out.filter((a) => a.scope === 'external')[0].readable === false, JSON.stringify(out));
  check('产物按路径稳定排序', JSON.stringify(paths) === JSON.stringify([...paths].sort()), JSON.stringify(paths));
}

/* ------------------------------ 4. roundWindows -------------------------- */

section('[4] 轮次时间窗（finished_at 从未写入，只能用 duration_ms 推）');
{
  const mk = (id, startedAt, durationMs) => ({ id, started_at: startedAt, duration_ms: durationMs });
  const t0 = Date.parse('2026-10-06T08:00:00.000Z');
  const attempts = [
    mk(1, new Date(t0).toISOString(), 60000),
    mk(2, new Date(t0 + 120000).toISOString(), 60000),
    mk(3, new Date(t0 + 240000).toISOString(), 0),
  ];
  const wins = ev.roundWindows(attempts);
  check('每轮都有窗口', wins.length === 3);
  check('起点前留容差', wins[0].from === t0 - 3000, new Date(wins[0].from).toISOString());
  check('终点 = 起点 + 耗时 + 容差', wins[0].to === t0 + 63000, new Date(wins[0].to).toISOString());
  check('窗口被下一轮起点夹紧（不吞掉下一轮）', wins[0].to <= Date.parse(attempts[1].started_at), `${wins[0].to}`);
  check('耗时为 0 时退化为「到下一轮为止」', wins[2].to === null, String(wins[2].to));
  check('乱序输入也按时间排序', ev.roundWindows([attempts[2], attempts[0], attempts[1]])[0].attempt.id === 1);
}

/* --------------------------- 5. artifactFromAbs 分类 --------------------- */

section('[5] 路径归类（只允许 data 与实验目录两个根）');
{
  const inData = ev.artifactFromAbs(path.join(config.dataDir, 'experiments', 'a', 'b.js'));
  check('data 目录内 -> root=data 且相对路径正确',
    inData.root === 'data' && inData.rel === 'experiments/a/b.js', JSON.stringify(inData));

  const inConfiguredExp = ev.artifactFromAbs(path.join(config.experimentsDir, 'attempt-1-x', 'd.js'));
  check('配置的实验目录内 -> scope=experiment', inConfiguredExp.scope === 'experiment', JSON.stringify(inConfiguredExp));

  const inLogs = ev.artifactFromAbs(path.join(config.dataDir, 'logs', 'engine.log'));
  check('data 其他位置 -> scope=data', inLogs.root === 'data' && inLogs.scope === 'data', JSON.stringify(inLogs));

  const inExp = ev.artifactFromAbs(path.join(config.experimentsDir, 'attempt-1-x', 'c.js'));
  check('实验目录可解析（root 与 rel 一致）', inExp.root !== null && inExp.rel.endsWith('c.js'), JSON.stringify(inExp));

  const outside = ev.artifactFromAbs('C:/Windows/win.ini');
  check('两个根之外 -> external 且 root=null', outside.root === null && outside.scope === 'external', JSON.stringify(outside));

  check('相对路径按 data 目录解析',
    ev.resolveArtifact('experiments/x/y.js').rel === 'experiments/x/y.js');
  check('空路径返回 null', ev.resolveArtifact('') === null && ev.resolveArtifact(null) === null);
}

/* --------------------------- 6. evidenceForAttempt ----------------------- */

section('[6] 单轮证据：会话不存在时的归属与兜底');
{
  const idea = store.createIdea({ title: '证据测试想法', body: '' });
  const attempt = store.createAttempt({ idea_id: idea.id, run_id: null, seq: 1, question: 'q' });
  store.finishAttempt(attempt.id, { status: 'partial' });

  // 该想法的会话不存在 -> 明确标注，并从实验目录兜底列产物
  const expDir = path.join(config.experimentsDir, `attempt-${attempt.id}-evidence`);
  fs.mkdirSync(path.join(expDir, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(expDir, 'lib', 'x.js'), 'console.log(1);', 'utf8');

  const e = ev.evidenceForAttempt(attempt, [attempt]);
  check('会话不存在时归属标记为 no-session', e.attribution === 'no-session', e.attribution);
  check('给出可读的说明', (e.notes || []).length > 0 && e.notes[0].includes('会话'), JSON.stringify(e.notes));
  check('会话不存在时来源为空', e.sources.length === 0);
  check('从实验目录兜底列出产物',
    e.artifacts.some((a) => a.path.endsWith('lib/x.js') && a.readable && a.exists),
    JSON.stringify(e.artifacts.map((a) => a.path)));
  check('兜底产物带 root（供服务端解析）', e.artifacts.every((a) => a.root != null), JSON.stringify(e.artifacts.map((a) => a.root)));
  check('产物统计口径一致',
    e.artifacts.length === 1 && e.artifacts[0].size === 'console.log(1);'.length, JSON.stringify(e.artifacts));

  const bundle = ev.evidenceForIdea(idea.id, [attempt]);
  check('整想法视图聚合各轮', bundle.rounds.length === 1 && bundle.stats.rounds === 1
    && bundle.stats.artifacts === e.artifacts.length && bundle.sessionId === `zian-idea-${idea.id}`, JSON.stringify(bundle.stats));

  fs.rmSync(expDir, { recursive: true, force: true });
}

/* -------------------------------- 汇总 ----------------------------------- */

console.log(`\n${'='.repeat(46)}`);
console.log(`  通过 ${pass} / 失败 ${fail}`);
console.log('='.repeat(46));
process.exit(fail ? 1 : 0);
