'use strict';

/**
 * 会话参数（模型/推理强度/权限模式…）翻译成 CodeBuddy CLI 参数的测试。
 *   node scripts/test-engine-params.js
 */

const { config } = require('../src/config');
const cb = require('../src/engine/codebuddy');
const engine = require('../src/engine');

let pass = 0; let fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};

const save = { ...config.engine };
const restore = () => { Object.assign(config.engine, save); };

console.log('\n[1] 默认配置：不传可选参数，只传权限模式');
restore();
config.engine.model = ''; config.engine.effort = ''; config.engine.autocompact = '';
config.engine.agent = ''; config.engine.fallbackModel = '';
let r = cb.sessionArgs();
check('不传 --model', !r.args.includes('--model'), JSON.stringify(r.args));
check('不传 --effort', !r.args.includes('--effort'));
check('不传 --autocompact', !r.args.includes('--autocompact'));
check('不传 --agent', !r.args.includes('--agent'));
check('不传 --fallback-model', !r.args.includes('--fallback-model'));
check('总是传 --permission-mode', r.args.includes('--permission-mode') && r.args.includes('bypassPermissions'), JSON.stringify(r.args));
check('applied 只记录已生效项', r.applied.model === undefined && r.applied.permissionMode === 'bypassPermissions', JSON.stringify(r.applied));

console.log('\n[2] 全参数：每个配置都翻译成对应 flag');
config.engine.model = 'deepseek-v4-pro';
config.engine.effort = 'max';
config.engine.autocompact = '400k';
config.engine.agent = 'reviewer';
config.engine.fallbackModel = 'kimi-k2.7';
config.engine.permissionMode = 'acceptEdits';
r = cb.sessionArgs();
const flat = r.args.join(' ');
check('--model 传值正确', flat.includes('--model deepseek-v4-pro'), flat);
check('--effort 传值正确', flat.includes('--effort max'), flat);
check('--autocompact 传值正确', flat.includes('--autocompact 400k'), flat);
check('--agent 传值正确', flat.includes('--agent reviewer'), flat);
check('--fallback-model 传值正确', flat.includes('--fallback-model kimi-k2.7'), flat);
check('--permission-mode 跟随配置', flat.includes('--permission-mode acceptEdits'), flat);
check('applied 完整记录', Object.keys(r.applied).length === 6, JSON.stringify(r.applied));

console.log('\n[3] 不传 --max-turns（不限步数）');
check('参数里没有 --max-turns', !flat.includes('max-turns'), flat);
check('参数里没有 --max-turns（空配置也一样）', !cb.sessionArgs.call(null, {}).args.join(' ').includes('max-turns'));

console.log('\n[4] 参数目录（供前端下拉）');
const cat = cb.parameterCatalog();
check('模型列表非空', cat.models.length >= 15, `${cat.models.length} 个`);
check('模型列表含空选项（跟随默认）', cat.models.some((m) => m.id === ''));
check('模型 ID 都是合法标识', cat.models.every((m) => m.id === '' || /^[a-z0-9][a-z0-9.\-]*$/i.test(m.id)), JSON.stringify(cat.models.filter((m) => m.id && !/^[a-z0-9][a-z0-9.\-]*$/i.test(m.id))));
check('含 hy4-preview（实测默认模型）', cat.models.some((m) => m.id === 'hy4-preview'));
check('含 deepseek-v4-pro', cat.models.some((m) => m.id === 'deepseek-v4-pro'));
check('推理强度含全部 6 档', ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'].every((e) => cat.efforts.some((x) => x.id === e)), JSON.stringify(cat.efforts.map((x) => x.id)));
check('权限模式含 bypassPermissions', cat.permissionModes.some((m) => m.id === 'bypassPermissions'));
check('current 反映当前配置', cat.current.model === 'deepseek-v4-pro' && cat.current.effort === 'max', JSON.stringify(cat.current));

console.log('\n[5] 引擎层透传');
const p = engine.previewArgs();
check('previewArgs 返回 args 与 applied', Array.isArray(p.args) && typeof p.applied === 'object');
check('previewArgs 含当前模型', p.args.join(' ').includes('deepseek-v4-pro'), p.args.join(' '));
const ec = engine.parameterCatalog();
check('engine.parameterCatalog 透传', ec.models.length >= 15 && ec.current.model === 'deepseek-v4-pro');

console.log('\n[6] 特殊值处理');
r = cb.sessionArgs({ permissionMode: 'default' });
check('只给权限模式也能工作', r.args.join(' ') === '--permission-mode default', r.args.join(' '));
r = cb.sessionArgs({ model: 'glm-5.3', permissionMode: '' });
check('permissionMode 为空时回落到 bypassPermissions', r.applied.permissionMode === 'bypassPermissions', JSON.stringify(r.applied));
r = cb.sessionArgs({});
check('空配置不抛错', Array.isArray(r.args));
check('值为 null/undefined 时不传', !cb.sessionArgs({ model: null, effort: undefined }).args.includes('--model'));

console.log('\n[7] 不修改全局 CodeBuddy 配置');
const fs = require('node:fs');
const path = require('node:path');
const settingsPath = path.join(process.env.USERPROFILE || '', '.codebuddy', 'settings.json');
if (fs.existsSync(settingsPath)) {
  const txt = fs.readFileSync(settingsPath, 'utf8');
  check('用户全局 settings.json 未被写入 model/effort', !/"model"\s*:/.test(txt) && !/"effort"\s*:/.test(txt), txt.slice(0, 120));
} else {
  check('用户全局 settings.json 不存在（无需检查）', true);
}

restore();
console.log('\n（配置已还原）');
console.log(`\n${'='.repeat(46)}`);
console.log(`  通过 ${pass} / 失败 ${fail}`);
console.log('='.repeat(46));
process.exit(fail ? 1 : 0);
