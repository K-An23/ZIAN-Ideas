'use strict';

/**
 * 会话解析层测试（不依赖真实 CodeBuddy 调用，用构造的 transcript）。
 *   node scripts/test-sessions.js
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const sessions = require('../src/sessions');
const cb = require('../src/engine/codebuddy');

let pass = 0; let fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};

/* ---------------------- 1. 纯函数：行 -> 展示条目 ---------------------- */

console.log('\n[1] 单行归一化 toEntry()');
const cases = [
  [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: '你好' }], timestamp: 1000 },
    (e) => e.kind === 'user' && e.text === '你好', '用户消息'],
  [{ type: 'reasoning', rawContent: [{ type: 'reasoning_text', text: '想想' }], timestamp: 1000 },
    (e) => e.kind === 'reasoning' && e.text === '想想', '思考'],
  [{ type: 'function_call', name: 'Bash', arguments: { command: 'ls' }, callId: 'c1', timestamp: 1000 },
    (e) => e.kind === 'tool' && e.name === 'Bash' && e.args.command === 'ls', '工具调用'],
  [{ type: 'function_call_result', name: 'Bash', callId: 'c1', status: 'completed', output: { type: 'text', text: 'out' }, timestamp: 1000 },
    (e) => e.kind === 'tool_result' && e.status === 'completed' && e.output === 'out', '工具结果'],
  [{ type: 'function_call_result', name: 'Bash', callId: 'c2', status: 'error', output: { type: 'text', text: 'boom' }, timestamp: 1000 },
    (e) => e.kind === 'tool_result' && e.status === 'error', '失败工具结果'],
  [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '答' }], status: 'completed', providerData: { model: 'hy4-preview', rawUsage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }, timestamp: 1000 },
    (e) => e.kind === 'assistant' && e.text === '答' && e.model === 'hy4-preview' && e.usage.total === 12, '助手回答（含模型与用量）'],
  [{ type: 'file-history-snapshot', snapshot: {}, timestamp: 1000 },
    (e) => e === null, '文件快照应被过滤'],
  [{ type: 'message', role: 'user', content: [], timestamp: 1000 },
    (e) => e === null, '空用户消息应被过滤'],
  [{ type: 'weird-type', foo: 1, timestamp: 1000 },
    (e) => e.kind === 'other' && e.type === 'weird-type', '未知类型保留为 other'],
];

for (const [row, assertion, label] of cases) {
  let ok = false; let got = null;
  try { got = sessions.toEntry(row); ok = assertion(got); } catch (e) { got = `throw: ${e.message}`; }
  check(label, ok, JSON.stringify(got)?.slice(0, 120));
}

/* ------------------- 2. resolveProjectDir / 路径推导 ------------------- */

console.log('\n[2] 会话路径推导');
check('projectSlug 盘符小写并替换分隔符',
  cb.projectSlug('D:\\ZIAN-Ideas\\data') === 'd-ZIAN-Ideas-data',
  cb.projectSlug('D:\\ZIAN-Ideas\\data'));
check('projectSlug 处理正斜杠', cb.projectSlug('D:/ZIAN-Ideas/data') === 'd-ZIAN-Ideas-data');
const tp = cb.transcriptPath('zian-idea-1');
check('transcriptPath 以 <sessionId>.jsonl 结尾', tp.endsWith(`${path.sep}zian-idea-1.jsonl`), tp);
check('transcriptPath 在 .codebuddy/projects 下', tp.includes(`${path.sep}.codebuddy${path.sep}projects${path.sep}`), tp);

/* ---------------------- 3. 解析真实文件（临时目录） ---------------------- */

console.log('\n[3] 解析完整 transcript 文件');

// 在真实项目目录下造一个测试会话文件，用完删掉
const dir = cb.resolveProjectDir();
fs.mkdirSync(dir, { recursive: true });
const testSid = 'zian-idea-000test';
const testFile = path.join(dir, `${testSid}.jsonl`);

const rows = [
  { type: 'file-history-snapshot', snapshot: {}, timestamp: 1 },
  { type: 'message', role: 'user', content: [{ type: 'input_text', text: '第一轮提问' }], timestamp: 1000, cwd: 'D:\\ZIAN-Ideas\\data' },
  { type: 'reasoning', rawContent: [{ type: 'reasoning_text', text: '先看目录' }], timestamp: 2000 },
  { type: 'function_call', name: 'Bash', arguments: { command: 'ls' }, callId: 'c1', timestamp: 3000 },
  { type: 'function_call_result', name: 'Bash', callId: 'c1', status: 'completed', output: { type: 'text', text: 'file1 file2' }, timestamp: 4000 },
  { type: 'function_call', name: 'Bash', arguments: { command: 'false' }, callId: 'c2', timestamp: 5000 },
  { type: 'function_call_result', name: 'Bash', callId: 'c2', status: 'error', output: { type: 'text', text: 'command failed' }, timestamp: 6000 },
  { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '结论：可行' }], status: 'completed', providerData: { model: 'hy4-preview', rawUsage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }, timestamp: 7000 },
];
fs.writeFileSync(testFile, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

try {
  const v = sessions.parseSession(testSid);
  check('exists 为 true', v.exists === true);
  check('过滤掉噪音行', v.stats.total === 7, `total=${v.stats.total}`);
  check('统计各类条目', v.stats.user === 1 && v.stats.reasoning === 1 && v.stats.tool === 2 && v.stats.toolResult === 2 && v.stats.assistant === 1,
    JSON.stringify(v.stats));
  check('识别工具失败次数', v.stats.toolFailures === 1, `failures=${v.stats.toolFailures}`);
  check('统计工具使用分布', v.toolsUsed.Bash === 2 && v.tools.length === 1, JSON.stringify(v.toolsUsed));
  check('提取模型名', v.models.includes('hy4-preview'), JSON.stringify(v.models));
  check('finalText 取最后一条回答', v.finalText === '结论：可行', v.finalText);
  check('按时间给出起止', v.startedAt?.startsWith('1970-01-01') && v.endedAt > v.startedAt, `${v.startedAt} -> ${v.endedAt}`);
  check('记录 cwd', v.cwd === 'D:\\ZIAN-Ideas\\data', v.cwd);
  check('条目顺序保持原序', v.entries.map((e) => e.kind).join(',') === 'user,reasoning,tool,tool_result,tool,tool_result,assistant',
    v.entries.map((e) => e.kind).join(','));

  // 坏行容错
  fs.appendFileSync(testFile, '{ 这不是合法 JSON\n', 'utf8');
  const v2 = sessions.parseSession(testSid);
  check('坏行被跳过并计数', v2.exists && v2.stats.badLines === 1, `badLines=${v2.stats.badLines}`);
  check('坏行不影响其余条目', v2.stats.total === 7);

  // sessionInfo
  const info = sessions.sessionInfo(testSid);
  check('sessionInfo 报告存在与大小', info.exists && info.bytes > 0, JSON.stringify({ exists: info.exists, bytes: info.bytes }));
  check('sessionExists 兼容', cb.sessionExists(testSid) === true);
} finally {
  fs.rmSync(testFile, { force: true });
}

console.log('\n[4] 不存在的会话');
const missing = sessions.parseSession('zian-idea-does-not-exist');
check('exists 为 false', missing.exists === false);
check('给出中文原因', missing.error === '会话记录不存在', missing.error);
check('空统计不报错', missing.stats.total === 0 && missing.entries.length === 0);
check('sessionExists 对不存在返回 false', cb.sessionExists('zian-idea-does-not-exist') === false);

console.log('\n[5] 会话 ID ↔ 想法 ID');
const engine = require('../src/engine');
check('sessionIdFor(7) = zian-idea-7', engine.sessionIdFor(7) === 'zian-idea-7', engine.sessionIdFor(7));
check('ideaIdFromSession 反解', engine.ideaIdFromSession('zian-idea-7') === 7);
check('非本系统的会话返回 null', engine.ideaIdFromSession('some-other-session') === null);

console.log(`\n${'='.repeat(46)}`);
console.log(`  通过 ${pass} / 失败 ${fail}`);
console.log('='.repeat(46));
process.exit(fail ? 1 : 0);
