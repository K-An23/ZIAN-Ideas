'use strict';

/**
 * 端到端验证：真实跑一轮完整探究，检查「想法 = CodeBuddy 会话」链路与数据回写。
 *
 *   node scripts/test-run.js                       # 用默认验证想法
 *   node scripts/test-run.js "标题" "描述"          # 自定义想法
 *
 * 注意：会真实调用 CodeBuddy 会话，消耗额度，耗时可能数分钟。
 */

const store = require('../src/store');
const engine = require('../src/engine');
const { runAttempt } = require('../src/agent/run');
const { bus } = require('../src/bus');

const title = process.argv[2] || '端到端链路验证：想法与会话一一对应';
const body = process.argv[3] || '这是一个链路自检想法，请做**最小**验证，不要大规模联网检索：\n'
  + '1. 用一段最小 Node.js 代码验证「同一会话跨轮保有上下文」。\n'
  + '2. 运行它，拿到真实输出。\n'
  + '3. 按约定格式输出结论 JSON。';

(async () => {
  const st = await engine.status();
  console.log('引擎:', JSON.stringify({ kind: st.kind, ok: st.ok, version: st.version, detail: st.detail }));
  if (!st.ok) { console.error('\n引擎不可用，退出。'); process.exit(1); }

  const idea = store.createIdea({ title, body, tags: 'self-test', priority: 1 });
  const sid = engine.engines.codebuddy.sessionIdForIdea(idea.id);
  console.log(`\n想法 #${idea.id}「${idea.title}」`);
  console.log(`会话 ID: ${sid}`);
  console.log(`会话已存在(决定 resume): ${engine.engines.codebuddy.sessionExists(sid)}`);

  bus.on('event', (e) => {
    if (e.type === 'attempt_start' || e.type === 'attempt_end') {
      console.log(`  [${e.type}] ${(e.message || '').slice(0, 110)}`);
    }
  });

  const t0 = Date.now();
  const r1 = await runAttempt(idea, { runId: null });
  const secs = ((Date.now() - t0) / 1000).toFixed(0);

  console.log('\n=== 第 1 轮 ===');
  console.log(`状态: ${r1.attempt.status}  用时 ${secs}s  置信度: ${r1.attempt.confidence ?? '-'}`);
  console.log(`引擎: ok=${r1.result.ok} exit=${r1.result.exitCode} turns=${r1.result.numTurns} cost=$${r1.result.costUsd}`);
  if (!r1.result.ok) console.log(`  错误: ${r1.result.error || r1.result.cliError}`);
  console.log(`\n结论:\n${(r1.attempt.conclusion || '').slice(0, 1200)}`);

  console.log('\n=== 探究路径（步骤）===');
  for (const s of store.listSteps(r1.attempt.id)) {
    console.log(`  [${String(s.idx).padStart(2)}] ${s.type.padEnd(8)} ${String(s.status).padEnd(6)} ${String(s.duration_ms).padStart(6)}ms  ${s.title.slice(0, 95)}`);
  }

  const failures = store.listFailures(idea.id);
  if (failures.length) {
    console.log(`\n=== 失败记录 (${failures.length}) ===`);
    for (const f of failures) {
      console.log(`  [${f.category}] ${f.reason}`);
      console.log(`    根因: ${(f.root_cause || '').slice(0, 250)}`);
      if (f.next_steps) console.log(`    下一步: ${f.next_steps.slice(0, 200)}`);
    }
  } else {
    console.log('\n=== 无失败记录（本轮判为已解决）===');
  }

  console.log('\n=== 会话落盘 ===');
  const fs = require('node:fs');
  const tp = engine.engines.codebuddy.transcriptPath(sid);
  console.log(fs.existsSync(tp) ? `  ✓ ${tp} (${fs.statSync(tp).size} B)` : `  ✗ 未找到 ${tp}`);

  console.log('\n=== 该想法在 Workbuddy 客户端的会话 ===');
  console.log(`  会话 ID: ${sid}`);
  console.log('  所有轮次都累积在这一个会话里（第 2 轮会用 --resume 续接）。');

  console.log(`\n清理测试想法 #${idea.id} ...`);
  store.deleteIdea(idea.id);
  console.log('已清理（会话 transcript 保留在磁盘上，可自行删除）');
})().catch((e) => { console.error('测试失败:', e.stack || e.message); process.exit(1); });
