'use strict';

/**
 * 验证「会话参数真的传给了 CodeBuddy」：跑一个极短会话，
 * 检查 transcript 里记录的模型是否等于我们配置的模型。
 *   node scripts/test-params-live.js
 */

const fs = require('node:fs');
const { config, loadSavedSettings } = require('../src/config');
// 脚本也要加载用户保存的配置，否则会拿默认值、误判"参数没生效"
loadSavedSettings();
const cb = require('../src/engine/codebuddy');
const engine = require('../src/engine');
const sessions = require('../src/sessions');
const { runAttempt } = require('../src/agent/run');
const store = require('../src/store');

(async () => {
  const st = await engine.status({ deep: true });
  if (!st.ok) { console.error('引擎不可用:', st.detail); process.exit(1); }

  const wantModel = config.engine.model || '(默认)';
  const wantEffort = config.engine.effort || '(默认)';
  console.log(`配置的模型: ${wantModel}   推理强度: ${wantEffort}`);
  console.log(`将传参数: ${JSON.stringify(cb.sessionArgs().args)}`);

  const idea = store.createIdea({
    title: '参数透传验证',
    body: '这是参数验证：只回复一行「参数验证完成」，不要用任何工具，不要联网，不要写文件，'
      + '并输出结论 JSON（status 用 partial）。请务必尽快结束。',
    tags: 'self-test,params',
    priority: 1,
  });
  const sid = engine.sessionIdFor(idea.id);
  console.log(`\n想法 #${idea.id}  会话 ${sid}`);

  const t0 = Date.now();
  const r = await runAttempt(idea, { runId: null });
  console.log(`\n轮次: ${r.attempt.status}  用时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  console.log(`引擎 ok=${r.result.ok} turns=${r.result.numTurns}`);
  console.log(`实际使用参数: ${JSON.stringify(r.result.appliedParams)}`);

  console.log('\n=== transcript 里记录的模型 ===');
  const v = sessions.parseSession(sid);
  console.log(`  models: ${JSON.stringify(v.models)}`);
  console.log(`  条目 ${v.stats.total}（思考 ${v.stats.reasoning} 工具 ${v.stats.tool}）`);

  console.log('\n=== 断言 ===');
  const expect = config.engine.model;
  if (expect) {
    const used = v.models[0] || '';
    // transcript 记录的是 CodeBuddy 解析后的模型名，可能与 ID 不完全一致
    console.log(`  配置模型 ${expect} → transcript 记录 ${used}`);
    console.log(`  ${used.includes(expect) || expect.includes(used) ? '✓ 模型参数已生效' : '✗ 模型参数似乎未生效'}`);
  } else {
    console.log(`  （未配置模型，使用默认）transcript 记录 ${JSON.stringify(v.models)}`);
  }

  store.deleteIdea(idea.id);
  console.log(`\n已清理测试想法 #${idea.id}`);
})().catch((e) => { console.error('失败:', e.stack || e.message); process.exit(1); });
