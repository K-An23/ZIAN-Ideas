'use strict';

/**
 * 用真实想法验证「想法 = CodeBuddy 会话」这条链路：
 *   第 1 轮新建会话 -> 第 2 轮 resume 同一会话 -> 结论回写数据库
 *
 *   node scripts/test-engine.js
 */

const store = require('../src/store');
const engine = require('../src/engine');
const { runAttempt } = require('../src/agent/run');
const { bus } = require('../src/bus');

(async () => {
  console.log('=== 引擎状态 ===');
  const st = await engine.status();
  console.log(JSON.stringify(st, null, 2));
  if (!st.ok) { console.error('\n引擎不可用，无法继续'); process.exit(1); }

  const idea = store.createIdea({
    title: '验证「想法=会话」链路是否可用',
    body: '这是链路验证：请只做最小验证，不要联网检索，不要大规模探索。'
      + '写一段最小 Node.js 代码证明「同一会话能跨轮记住上下文」，运行它，然后按格式输出结论 JSON。',
    tags: 'self-test',
    priority: 1,
  });
  console.log(`\n创建想法 #${idea.id}: ${idea.title}`);
  const sid = engine.engines.codebuddy.sessionIdForIdea(idea.id);
  console.log(`预期会话 ID: ${sid}\n`);

  bus.on('event', (e) => {
    if (['attempt_start', 'attempt_end', 'engine_progress', 'idea_start'].includes(e.type)) {
      console.log(`  [${e.type}] ${(e.message || '').slice(0, 120)}`);
    }
  });

  console.log('--- 第 1 轮（新建会话）---');
  const t0 = Date.now();
  const r1 = await runAttempt(idea, { runId: null });
  console.log(`状态: ${r1.attempt.status}  用时 ${((Date.now() - t0) / 1000).toFixed(1)}s  会话: ${r1.sessionId}`);
  console.log(`结论: ${(r1.attempt.conclusion || '').slice(0, 400)}`);
  console.log(`引擎结果: ok=${r1.result.ok} exit=${r1.result.exitCode} turns=${r1.result.numTurns} cost=$${r1.result.costUsd}`);
  if (!r1.result.ok) {
    console.log(`  error: ${r1.result.error || r1.result.cliError}`);
    console.log(`  stderr: ${(r1.result.stderr || '').slice(0, 400)}`);
    console.log(`  rawOutput 长度: ${(r1.result.rawOutput || '').length}`);
    console.log(`  → 完整原始输出见 data/logs/engine.log`);
  }

  console.log('\n--- 第 2 轮（resume 同一会话）---');
  const idea2 = store.getIdea(idea.id);
  const r2 = await runAttempt(idea2, { runId: null });
  console.log(`状态: ${r2.attempt.status}  会话: ${r2.sessionId}`);
  console.log(`结论: ${(r2.attempt.conclusion || '').slice(0, 300)}`);

  console.log('\n=== 数据库落盘情况 ===');
  for (const a of store.listAttempts(idea.id).reverse()) {
    console.log(`  轮次 #${a.id} seq=${a.seq} [${a.status}] ${Math.round(a.duration_ms / 1000)}s 置信度=${a.confidence ?? '-'}`);
    for (const s of store.listSteps(a.id)) {
      console.log(`     步骤 ${s.idx} [${s.type}/${s.status}] ${s.title.slice(0, 90)}`);
    }
  }

  console.log('\n=== 两次是否同一会话 ===');
  console.log(`  第1轮 sessionId: ${r1.sessionId}`);
  console.log(`  第2轮 sessionId: ${r2.sessionId}`);
  console.log(`  ${r1.sessionId === r2.sessionId ? '✓ 同一会话（后续轮次会累积上下文）' : '✗ 会话不一致'}`);

  console.log('\n=== 会话 transcript 是否落盘 ===');
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(process.env.USERPROFILE || '', '.codebuddy', 'projects');
  if (fs.existsSync(dir)) {
    for (const p of fs.readdirSync(dir)) {
      const f = path.join(dir, p, `${sid}.jsonl`);
      if (fs.existsSync(f)) console.log(`  ✓ ${f}  (${fs.statSync(f).size} B)`);
    }
  }

  console.log('\n=== 清理测试想法 ===');
  store.deleteIdea(idea.id);
  console.log(`已删除想法 #${idea.id}`);
})().catch((e) => { console.error('测试失败:', e.stack || e.message); process.exit(1); });
