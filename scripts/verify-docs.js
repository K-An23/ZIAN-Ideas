'use strict';

/** 核对技术文档中引用的代码事实是否与实现一致。 */

const fs = require('node:fs');
const path = require('node:path');

const claim = [];
const ok = (name, cond, detail = '') => {
  claim.push({ name, pass: Boolean(cond), detail });
};

const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((l, i, a) => !(i === a.length - 1 && l === '')).length : -1);
const bytes = (f) => (fs.existsSync(f) ? fs.statSync(f).size : -1);

console.log('=== 各文件真实规模 ===');
const FILES = [
  'src/xai.js', 'src/xai-zotero.js', 'scripts/test-xai.js',
  'public/mobile-reader.js', 'src/mobile-projects.js',
  'src/mobile.js', 'public/mobile.html', 'public/mobile.js', 'public/mobile.css',
  'android/AndroidManifest.xml', 'android/MainActivity.java', 'android/Computer.java', 'android/build.ps1',
  'android/Nutstore.java', 'android/MobileVideo.java', 'android/MobileAudio.java', 'android/offline.js', 'src/nutstore.js', 'bin/nutstore.ps1', '坚果云同步.cmd',
  'public/markdown.js', 'public/readme.css', 'scripts/test-project-readme.js',
  'src/phone-rss.js', 'src/inbox.js', 'public/inbox.js', 'public/inbox.css', 'scripts/test-inbox.js',
  'src/paper-library.js', 'src/paper-zotero.js', 'src/paper-guides.json', 'public/papers.html', 'scripts/test-paper-library.js',
  'src/projects.js', 'src/notes.js', 'src/feeds.js', 'src/network.js', 'src/watch.js', 'scripts/test-desk.js',
  'src/video-notes.js', 'src/video-transcribe.py',
  'src/video-tools.js', 'src/video-python-install.ps1', 'src/video-models-install.py',
  'src/video-secrets.js',
  'src/desk.js', 'src/recommend.js', 'src/idea_embed.py', 'public/desk.js', 'public/desk.html', 'bin/cli.js', 'bin/notice.ps1',
  'src/server.js', 'src/store.js', 'src/extract.js', 'src/executor.js',
  'src/bus.js', 'src/artifacts.js', 'src/config.js', 'src/engine.js',
  'src/engine/codebuddy.js', 'src/sessions.js', 'src/evidence.js',
  'src/agent/run.js', 'src/sources/index.js',
  'public/app.js', 'public/app.css', 'public/index.html',
];
/** 已删除/已停用的文件：不应再存在 */
const REMOVED_FILES = ['src/llm.js', 'src/agent/tools.js'];
for (const f of FILES) console.log(`  ${f.padEnd(26)} ${String(lines(f)).padStart(5)} 行  ${String(bytes(f)).padStart(7)} B`);

const total = FILES.reduce((a, f) => a + lines(f), 0);
console.log(`  ${'合计'.padEnd(25)} ${String(total).padStart(5)} 行`);
const scripts = fs.readdirSync('scripts').filter((f) => f.endsWith('.js'));
const scriptLines = scripts.reduce((a, f) => a + lines(path.join('scripts', f)), 0);
console.log(`  scripts/*.js (${scripts.length} 个文件)`.padEnd(28) + `${String(scriptLines).padStart(5)} 行`);

console.log('\n=== 文档与实现一致性核对 ===');
const read = (f) => fs.readFileSync(f, 'utf8');
const doc = read('docs/技术文档.md');

// 文档里的文件索引表必须与实际文件行数一致
let mismatch = 0;
for (const f of FILES) {
  const real = lines(f);
  const esc = f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = doc.match(new RegExp(`\\|\\s*\`${esc}\`\\s*\\|\\s*~?(\\d+)`));
  if (!m) { console.log(`  ? ${f} 文档未收录`); continue; }
  const documented = Number(m[1]);
  const diff = Math.abs(documented - real);
  const good = diff <= 12;
  if (!good) mismatch++;
  console.log(`  ${good ? '✓' : '✗'} ${f.padEnd(26)} 文档=${String(documented).padStart(4)} 实际=${String(real).padStart(4)}`);
  ok(`文档行数 ${f}`, good, `文档 ${documented} vs 实际 ${real}`);
}
if (mismatch) console.log(`  → 需更新文档中的行数（见上方 ✗）`);

// 沙箱白名单
const ex = read('src/executor.js');
ok('沙箱有 ALLOWED_BINARIES 白名单', ex.includes('const ALLOWED_BINARIES'));
ok('沙箱禁止 shell 元字符', ex.includes('const forbidden = /[;&|`$><') || ex.includes('[;&|`$><'));
ok('使用 shell:false 执行', /shell:\s*false/.test(ex));
ok('剔除敏感环境变量', ex.includes('SECRET_ENV'));
ok('超时用 taskkill /t 杀进程树', ex.includes("'/t'") || ex.includes('"/t"'));
ok('路径越界守卫 safeJoin', ex.includes('function safeJoin'));
ok('npm install 需先有 package.json', ex.includes('npm install 前必须先写入 package.json'));

// 检索源数量
const src = read('src/sources/index.js');
const providerCount = (src.match(/^\s{2}[a-z0-9_]+:\s*\{\s*label:/gm) || []).length;
console.log(`  REGISTRY 中检索源数量: ${providerCount}`);
ok('文档称 14 个检索源', providerCount === 14, `实际 ${providerCount}`);

// 相关度打分权重
ok('相关度权重 拉丁60/中文40', src.includes('latinRatio * 60 + cjkRatio * 40'));
ok('有域名黑名单 isJunkUrl', src.includes('JUNK_DOMAINS'));
ok('有跳转链接还原 resolveRedirect', src.includes('function resolveRedirect'));

// 探究编排（已从 LLM 循环改为引擎驱动）
const run = read('src/agent/run.js');
ok('不再引用已删除的 llm 模块', !/require\(['"]\.\.?\/llm['"]\)/.test(run));
ok('不再调用 LLM chat()', !/\bchat\(messages/.test(run));
ok('每轮先取历史再建轮次（顺序不能反）', run.indexOf('buildIdeaContext(idea)') < run.indexOf('createAttempt('));
ok('用会话 transcript 是否存在决定 resume', run.includes('sessionExists(sessionId)'));
ok('把 context 传给引擎 prompt', run.includes('context,'));
ok('未解决时写失败记录', run.includes('addFailure('));
ok('原始输出落 engine.log 便于排查', run.includes("'engine.log'"));

// 引擎适配器
const cb = read('src/engine/codebuddy.js');
ok('引擎用 --output-format json（可拿到 result 汇总）', cb.includes("'--output-format', 'json'"));
/**
 * 严格检查「没有把 --max-turns 传给 CLI」。
 * 只看真正压进 args 的字符串字面量，注释与文档里提到该参数名不算违规。
 */
const pushedLiterals = [...cb.matchAll(/args\.push\(([^)]*)\)|^\s+'([^']*)',\s*$/gm)]
  .map((m) => m[1] || m[2] || '')
  .join(' ');
ok('引擎不向 CLI 传 --max-turns（不限制步数）', !/max-turns/.test(pushedLiterals), pushedLiterals.slice(0, 120));
ok('引擎支持 --session-id / --resume', cb.includes("'--session-id'") && cb.includes("'--resume'"));
ok('会话 ID 规则 zian-idea-<id>', cb.includes('zian-idea-'));
ok('能解析 CLI 的 result 汇总对象', cb.includes("x.type === 'result'"));
ok('能从输出里抽结论 JSON', cb.includes('function parseConclusion'));
ok('引擎不可用时抛明确错误', read('src/engine.js').includes('EngineUnavailableError'));
ok('health 用轻量探测 + 缓存（不阻塞轮询）', cb.includes('statusCached') && cb.includes('probeCache'));
ok('登录慢探测只在需要时做', cb.includes('statusDeep'));

// 视频笔记和论文导读共用同一个 DeepSeek 请求实现，探究继续走 CodeBuddy。
const outsideVideo = FILES.filter(f => f !== 'src/video-notes.js').map(read).join('\n');
ok('DeepSeek API 请求实现集中在 video-notes', !/api\.deepseek\.com|chat\/completions|config\.llm\./.test(outsideVideo)
  && read('src/video-notes.js').includes('https://api.deepseek.com/chat/completions'));
ok('config 不再有 llm 段', !/^\s{2}llm:\s*\{/m.test(read('src/config.js')));
ok('不再从凭据文件读取密钥', !/credentials\.yaml/.test(read('src/config.js')));
ok('旧的 LLM 可选工具层已删除', !fs.existsSync('src/agent/tools.js'));

// 选题 SQL
const store = read('src/store.js');
ok("选题排除 solved (status IN open/exploring/blocked)", store.includes("status IN ('open', 'blocked', 'exploring')"));
ok('排序 priority ASC + last_run_at ASC', store.includes('ORDER BY priority ASC, COALESCE(last_run_at'));

// 服务端
const server = read('src/server.js');
ok('启动自愈标记 interrupted', server.includes("status: 'interrupted'"));
ok('有 SSE 端点 /api/stream', server.includes("'/api/stream'"));
ok('热点按主题防止并发',read('src/desk.js').includes('busy.has(topic.id)'));
ok('自动探究已停用', server.includes("p === '/api/jobs/run') return error(res,410"));
ok('热点独立调度',server.includes('require("./desk").start()'));
ok('设置项 0 可保存（!== undefined 判断）', server.includes('body.maxStepsPerIdea !== undefined'));

// 配置默认值
const cfg = read('src/config.js');
ok('默认端口 8787', cfg.includes("ZIAN_PORT', 8787"));
ok('默认不限制步数（0）', cfg.includes("ZIAN_MAX_STEPS', 0"));
ok('默认 maxIdeas 3', cfg.includes("ZIAN_MAX_IDEAS', 3"));
ok('默认实验超时 120000', cfg.includes('ZIAN_EXPERIMENT_TIMEOUT_MS') && cfg.includes('120000'));
ok('默认仅监听 127.0.0.1', cfg.includes('127.0.0.1'));

// 零依赖
const pkg = JSON.parse(read('package.json'));
ok('package.json 无 dependencies', !pkg.dependencies || Object.keys(pkg.dependencies).length === 0);

// 前端接口调用是否都真实存在
const appjs = read('public/app.js');
const called = [...new Set([...appjs.matchAll(/['\"`](\/api\/[a-z0-9/_${}.:-]*)/g)].map((m) => m[1]))];
console.log('\n=== 前端调用的接口 ===');
const known = ['/api/health', '/api/stats', '/api/providers', '/api/settings', '/api/engine', '/api/ideas', '/api/runs', '/api/attempts', '/api/failures', '/api/sources', '/api/sessions', '/api/jobs/run', '/api/jobs/status', '/api/system/restart', '/api/stream'];
for (const c of called) {
  const match = known.some((k) => c.startsWith(k));
  console.log(`  ${match ? '✓' : '?'} ${c}`);
  ok(`前端接口 ${c}`, match, c);
}

console.log('\n' + '='.repeat(52));
const failed = claim.filter((c) => !c.pass);
console.log(`  文档事实核对: 通过 ${claim.length - failed.length} / 失败 ${failed.length}`);
if (failed.length) for (const f of failed) console.log(`   ✗ ${f.name} ${f.detail}`);
console.log('='.repeat(52));
