'use strict';

/** 设置持久化与恢复的测试（含双重编码回归）。 */

const { config, loadSavedSettings } = require('../src/config');
const store = require('../src/store');
const cb = require('../src/engine/codebuddy');

let pass = 0; let fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};

console.log('\n[1] setSettingString 不产生多余引号');
store.setSettingString('__t.str', 'deepseek-v4-pro');
const raw = store.db.prepare("SELECT value FROM settings WHERE key = '__t.str'").get().value;
check('原始存储值无引号包裹', raw === 'deepseek-v4-pro', JSON.stringify(raw));
check('getSettingString 读回一致', store.getSettingString('__t.str') === 'deepseek-v4-pro');

console.log('\n[2b] 复现原始 bug：用 setSetting 存字符串会多一层引号');
// 旧代码用 setSetting（内部 JSON.stringify）存模型名，于是：
store.setSetting('__t.bug', 'deepseek-v4-pro');
const bugRaw = store.db.prepare("SELECT value FROM settings WHERE key = '__t.bug'").get().value;
check('setSetting 存字符串会得到带引号的值（这就是 bug 根源）', bugRaw === '"deepseek-v4-pro"', JSON.stringify(bugRaw));
// 把这种值当模型名传给 CLI，就会出现非法的 --model "deepseek-v4-pro"
const bogusArgs = cb.sessionArgs({ model: bugRaw, permissionMode: 'default' }).args.join(' ');
check('直接用会被污染成非法参数', bogusArgs.includes('"deepseek-v4-pro"'), bogusArgs);
// 而 getSettingString 修好了它
check('getSettingString 修复为该值', store.getSettingString('__t.bug') === 'deepseek-v4-pro', JSON.stringify(store.getSettingString('__t.bug')));
const fixedArgs = cb.sessionArgs({ model: store.getSettingString('__t.bug'), permissionMode: 'default' }).args.join(' ');
check('修复后是合法参数', fixedArgs.includes('--model deepseek-v4-pro') && !fixedArgs.includes('"deepseek-v4-pro"'), fixedArgs);

console.log('\n[3] loadSavedSettings 让脚本与服务看到同一套配置');
// 写一组配置
store.setSettingString('engine.model', 'glm-5.3');
store.setSettingString('engine.effort', 'xhigh');
store.setSettingString('engine.permissionMode', 'acceptEdits');
store.setSettingString('engine.agent', 'reviewer');
store.setSetting('maxStepsPerIdea', 0);

// 打回默认，再恢复，验证恢复逻辑真的起作用
config.engine.model = ''; config.engine.effort = ''; config.engine.permissionMode = 'bypassPermissions';
config.engine.agent = ''; config.agent.maxStepsPerIdea = 45;
loadSavedSettings();

check('恢复 model', config.engine.model === 'glm-5.3', config.engine.model);
check('恢复 effort', config.engine.effort === 'xhigh', config.engine.effort);
check('恢复 permissionMode', config.engine.permissionMode === 'acceptEdits', config.engine.permissionMode);
check('恢复 agent', config.engine.agent === 'reviewer', config.engine.agent);
check('恢复 maxStepsPerIdea = 0（不限制）', config.agent.maxStepsPerIdea === 0, String(config.agent.maxStepsPerIdea));

console.log('\n[4] 恢复后的配置能翻译成正确的 CLI 参数');
const args = cb.sessionArgs().args.join(' ');
check('CLI 参数含恢复后的模型', args.includes('--model glm-5.3'), args);
check('CLI 参数含恢复后的推理强度', args.includes('--effort xhigh'), args);
check('CLI 参数含恢复后的权限模式', args.includes('--permission-mode acceptEdits'), args);
check('CLI 参数含恢复后的 agent', args.includes('--agent reviewer'), args);
check('模型名没有被引号污染', !args.includes('"glm-5.3"'), args);

console.log('\n[5] 清理测试键并还原');
store.db.prepare("DELETE FROM settings WHERE key LIKE '__t.%'").run();
store.setSettingString('engine.model', 'deepseek-v4-pro');
store.setSettingString('engine.effort', 'high');
store.setSettingString('engine.permissionMode', 'bypassPermissions');
store.setSettingString('engine.agent', '');
store.setSetting('maxStepsPerIdea', 0);
loadSavedSettings();
check('清理后无测试键', store.db.prepare("SELECT COUNT(*) AS c FROM settings WHERE key LIKE '__t.%'").get().c === 0);
console.log(`  当前生效配置: model=${config.engine.model} effort=${config.engine.effort} perm=${config.engine.permissionMode}`);

console.log(`\n${'='.repeat(46)}`);
console.log(`  通过 ${pass} / 失败 ${fail}`);
console.log('='.repeat(46));
process.exit(fail ? 1 : 0);
