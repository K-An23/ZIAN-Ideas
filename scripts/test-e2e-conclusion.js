'use strict';

/**
 * 验证「prompt → 会话 → 结论 JSON → 数据库回写」这条完整链路（新版 prompt）。
 * 用一个范围极窄、要求明确的自检想法，避免长时间探索。
 *
 *   node scripts/test-e2e-conclusion.js
 */

const store = require('../src/store');
const engine = require('../src/engine');
const { runAttempt } = require('../src/agent/run');
const { bus } = require('../src/bus');

const idea = store.createIdea({
  title: '链路自检：结论回写是否可靠',
  body: '这是**链路自检**，请严格限定范围、不要联网检索、不要长期探索：\n'
    + '1. 写一个 20 行以内的 Node.js 脚本 add.js，实现 add(a,b)=a+b，并断言 add(2,3)===5。\n'
    + '2. 运行它，确认输出 PASS。\n'
    + '3. 立即按约定格式输出结论 JSON（status 用 solved，experiment_result 填真实退出码与断言结果）。\n'
    + '总耗时控制在 3 分钟以内。',
  tags: 'self-test,e2e',
  priority: 1,
});

(async () => {
  const st = await engine.status({ deep: true });
  console.log('引擎:', st.ok ? `就绪 (${st.version})` : `不可用: ${st.detail}`);
  if (!st.ok) process.exit(1);

  const sid = engine.sessionIdFor(idea.id);
  console.log(`想法 #${idea.id}  会话 ${sid}  已存在=${engine.hasSession(idea.id)}`);

  bus.on('event', (e) => {
    if (e.type === 'attempt_start' || e.type === 'attempt_end') console.log(`  [${e.type}] ${(e.message || '').slice(0, 100)}`);
  });

  const t0 = Date.now();
  const r = await runAttempt(idea, { runId: null });
  const secs = ((Date.now() - t0) / 1000).toFixed(0);

  console.log(`\n=== 结果（${secs}s）===`);
  console.log(`轮次状态: ${r.attempt.status}`);
  console.log(`置信度: ${r.attempt.confidence}`);
  console.log(`引擎: ok=${r.result.ok} exit=${r.result.exitCode} turns=${r.result.numTurns}`);
  console.log(`解析出结论 JSON: ${Boolean(r.result.conclusion)}`);
  if (r.result.conclusion) console.log('  → ' + JSON.stringify(r.result.conclusion).slice(0, 400));
  else console.log('  → 未解析出（rawOutput 前 300 字）: ' + (r.result.rawOutput || '').slice(0, 300));

  console.log(`\n=== 数据库回写 ===`);
  const steps = store.listSteps(r.attempt.id);
  for (const s of steps) console.log(`  [${s.type}/${s.status}] ${s.title.slice(0, 90)}`);
  console.log(`结论字段长度: ${(r.attempt.conclusion || '').length}`);
  console.log(`假设: ${(r.attempt.hypothesis || '(空)').slice(0, 120)}`);
  console.log(`方法: ${(r.attempt.approach || '(空)').slice(0, 120)}`);

  const failures = store.listFailures(idea.id);
  console.log(`失败记录: ${failures.length} 条`);
  for (const f of failures) console.log(`  [${f.category}] ${f.reason.slice(0, 90)}`);

  console.log(`\n=== 会话回放 ===`);
  const sessions = require('../src/sessions');
  const v = sessions.parseSession(sid);
  console.log(`  条目 ${v.stats.total} · 工具 ${v.stats.tool} · 助手回答 ${v.stats.assistant}`);
  console.log(`  工具分布: ${JSON.stringify(v.toolsUsed)}`);

  console.log(`\n=== 结论 ===`);
  const verdict = r.attempt.status === 'solved' && r.result.conclusion ? '✓ 链路完整可用' : '✗ 链路存在问题';
  console.log(`  ${verdict}`);

  store.deleteIdea(idea.id);
  console.log(`\n已清理测试想法 #${idea.id}（会话文件保留，便于查看）`);
})().catch((e) => { console.error('失败:', e.stack || e.message); process.exit(1); });
