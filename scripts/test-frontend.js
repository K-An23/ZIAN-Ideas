'use strict';

/**
 * Frontend correctness test.
 *
 * There is no browser available here, so instead of clicking through the UI we
 * (1) check that every element id the JS reaches for exists in index.html, and
 * (2) run the real render functions against a minimal DOM stub with realistic
 *     fixtures, asserting they produce non-empty HTML without throwing.
 *
 *   node scripts/test-frontend.js
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const markdownJs = fs.readFileSync(path.join(ROOT, 'public', 'markdown.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public', 'app.css'), 'utf8');

let pass = 0;
let fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};

/* ---------------------- 1. static id / class contract ---------------------- */

console.log('\n[1] HTML ↔ JS 契约');
const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
// Ids referenced via $('#x') or getElementById('x')
const jsIds = new Set([...appJs.matchAll(/\$\('#([a-zA-Z0-9_-]+)'/g)].map((m) => m[1]));
// Many ids live in markup produced at runtime (modals, per-page controls), so
// collect any id="..." literal that appears anywhere in app.js as well.
const runtimeIds = new Set([...appJs.matchAll(/id="([a-zA-Z0-9_-]+)"/g)].map((m) => m[1]));
const selfCreated = new Set(['modal-root', 'toasts']);

const missing = [...jsIds].filter((id) => !htmlIds.has(id) && !runtimeIds.has(id) && !selfCreated.has(id));
check('JS 引用的 id 都在 HTML 或运行时创建', missing.length === 0, `缺失: ${missing.join(', ')}`);

/**
 * 回归防护：不允许再出现「对可能为 null 的元素直接注册监听 / 读 value」。
 * 这正是 "Cannot read properties of null (reading 'addEventListener')" 的根因，
 * 必须改用 on() / val() 这两个空值安全辅助函数。
 */
const risky = [...appJs.matchAll(/\$\('#[\w-]+'[^)]*\)\.(addEventListener|value)/g)]
  .map((m) => m[0])
  .filter((l) => !l.includes('?.'));
check('没有对可能为 null 的元素直接 addEventListener / 读 value', risky.length === 0, risky.slice(0, 3).join(' | '));
check('提供 on() 空值安全监听辅助函数', /const on = \(sel, ev, fn/.test(appJs));
check('提供 val() 空值安全取值辅助函数', /const val = \(sel, root/.test(appJs));

/**
 * 回归防护（补）：querySelector 取到的**子元素**同样可能为 null。
 * 2026-10-06 的实际故障：「想法详情」用 querySelectorAll('[data-attempt]') 找轮次容器，
 * 该属性同时也长在证据 chip 上，于是对 chip 取 '.attempt-head' 得到 null，
 * 整页被 render() 的兜底 catch 换成一句报错，只剩空白。
 * 故两条底线：子查询必须走 ?.；轮次容器只按类名 .attempt 取。
 */
const riskyChild = [...appJs.matchAll(/querySelector\([^)]*\)\.[A-Za-z]/g)].map((m) => m[0]);
check('querySelector 取到的子元素也走 ?. 保护', riskyChild.length === 0, riskyChild.slice(0, 3).join(' | '));
check('轮次容器按类名 .attempt 取，不用 [data-attempt]', appJs.includes("querySelectorAll('.attempt')") && !appJs.includes("querySelectorAll('[data-attempt]')"));

for (const id of ['nav', 'view', 'page-title', 'btn-run', 'banner', 'agent-status', 'run-scope']) {
  check(`index.html 含 #${id}`, htmlIds.has(id));
}

const cssClasses = new Set([...css.matchAll(/\.([a-zA-Z][a-zA-Z0-9_-]*)/g)].map((m) => m[1]));
const jsClasses = new Set([...appJs.matchAll(/class="([^"$]+)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean));
const unstyled = [...jsClasses].filter((c) => !cssClasses.has(c) && !c.includes('${'));
check('JS 使用的 class 都有对应样式', unstyled.length === 0, `未定义: ${unstyled.slice(0, 12).join(', ')}`);

check('app.js 不含未转义的内联 <script', !/<script(?![^>]*src)/.test(appJs));
check('index.html 引用了 app.css 与 app.js', html.includes('/app.css') && html.includes('/app.js'));

/* ------------------------------ DOM stub ---------------------------------- */

function makeEl(tag = 'div', id = null) {
  const el = {
    tagName: tag,
    id,
    _html: '',
    attributes: {},
    dataset: {},
    style: {},
    children: [],
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    set innerHTML(v) { this._html = String(v); },
    get innerHTML() { return this._html; },
    set textContent(v) { this._text = String(v); },
    get textContent() { return this._text ?? ''; },
    insertAdjacentHTML(_pos, h) { this._html += h; },
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); },
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    setAttribute(k, v) { this.attributes[k] = v; },
    getAttribute(k) { return this.attributes[k] ?? null; },
    hasAttribute(k) { return k in this.attributes; },
    focus() {},
    scrollTop: 0,
    scrollHeight: 100,
  };

  /**
   * Query the element's own captured HTML. This is a shallow stand-in for a real
   * DOM: it finds ids and attribute selectors that the app just rendered, which
   * is enough to exercise the real wiring paths.
   */
  el.querySelector = (sel) => {
    const s = String(sel);
    const idMatch = s.match(/^#([\w-]+)$/);
    if (idMatch) {
      if (elements.has(idMatch[1])) return elements.get(idMatch[1]);
      if (new RegExp(`id="${idMatch[1]}"`).test(el._html)) {
        const child = makeEl('div', idMatch[1]);
        elements.set(idMatch[1], child);
        return child;
      }
      return null;
    }
    return makeEl();
  };
  el.querySelectorAll = (sel) => {
    const s = String(sel);
    const attr = s.match(/^\[([\w-]+)\]$/);
    if (attr) {
      const n = (el._html.match(new RegExp(`\\s${attr[1]}=`, 'g')) || []).length;
      return Array.from({ length: n }, () => {
        const stub = makeEl();
        stub.closest = () => null;
        // Give each stub the attributes the real element would carry.
        const ids = [...el._html.matchAll(new RegExp(`data-${attr[1]}="([^"]+)"`, 'g'))].map((m) => m[1]);
        if (ids.length) stub.dataset[attr[1]] = ids.shift() ?? '';
        return stub;
      });
    }
    return [];
  };
  return el;
}

const elements = new Map();
for (const id of htmlIds) elements.set(id, makeEl('div', id));

const document = {
  querySelector(sel) {
    const m = String(sel).match(/^#([\w-]+)$/);
    if (m) return elements.get(m[1]) || null;
    return makeEl();
  },
  querySelectorAll: () => [],
  getElementById: (id) => elements.get(id) || null,
  createElement: (t) => makeEl(t),
  addEventListener() {},
  body: makeEl('body'),
};

const calls = [];
const fixtures = require('./fixtures.js');

const sandbox = {
  console,
  document,
  location: { hash: '#/dashboard' },
  setTimeout, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Number, String, Array, Object, Boolean, Promise, URLSearchParams, Error,
  Intl,
  fetch: async (url) => {
    calls.push(url);
    // Longest matching prefix wins, so /api/ideas/1 beats /api/ideas.
    const keys = Object.keys(fixtures).filter((k) => k.startsWith('/') && String(url).startsWith(k)).sort((a, b) => b.length - a.length);
    const key = keys[0];
    const body = key ? fixtures[key] : { error: `no fixture for ${url}` };
    return {
      ok: Boolean(key),
      status: key ? 200 : 404,
      text: async () => JSON.stringify(body),
      json: async () => body,
    };
  },
  EventSource: class { constructor() {} addEventListener() {} close() {} },
  confirm: () => false,
  prompt: () => '',
  alert: () => {},
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.window.addEventListener = () => {};

console.log('\n[2] 加载 app.js');
let ctx;
try {
  ctx = vm.createContext(sandbox);
  vm.runInContext(markdownJs, ctx, { filename: 'markdown.js' });
  vm.runInContext(appJs, ctx, { filename: 'app.js' });
  check('app.js 在 DOM stub 中无异常执行', true);
} catch (err) {
  check('app.js 在 DOM stub 中无异常执行', false, err.message);
  console.log(err.stack);
}

/* --------------------------- render functions ----------------------------- */

const get = (name) => vm.runInContext(name, ctx);

console.log('\n[3] 渲染函数产出（含真实形状的 fixture 数据）');
const cases = [
  ['ideaCard', [fixtures.idea]],
  ['attemptBlock', [fixtures.attemptDetail, true]],
  ['stepHtml', [fixtures.attemptDetail.steps[0]],
  ],
  ['failureBlock', [fixtures.failure]],
  ['runRow', [fixtures.run]],
  ['renderExperimentBlock', [fixtures.attemptDetail]],
  ['liveLine', [{ type: 'tool', tool: 'web_search', queries: ['a'], at: '2026-10-04T07:00:00Z' }]],
  ['pill', ['solved']],
  ['relBar', [80]],
];

for (const [fn, args] of cases) {
  try {
    const out = get(fn)(...args);
    check(`${fn}() 返回非空 HTML`, typeof out === 'string' && out.length > 10, `got ${typeof out} len ${String(out).length}`);
    check(`${fn}() 转义了用户内容`, !out.includes('<script'), '');
  } catch (err) {
    check(`${fn}() 执行成功`, false, err.message);
  }
}

// renderSourcesBlock 是无调用点的死代码，已随本批删除：改为断言它不再存在
check('死函数 renderSourcesBlock 已删除', vm.runInContext("typeof renderSourcesBlock === 'undefined'", ctx));

console.log('\n[4] 关键数据是否真正渲染出来');
try {
  const card = get('ideaCard')(fixtures.idea);
  check('想法卡片渲染标题', card.includes(fixtures.idea.title.slice(0, 20)));
  check('想法卡片渲染状态', card.includes('st-exploring') || card.includes('探究中'));
  check('想法卡片渲染路径', card.includes('path-chip'));
  check('想法卡片渲染失败计数', card.includes('失败记录'));
} catch (err) { check('想法卡片渲染', false, err.message); }

try {
  const ab = get('attemptBlock')(fixtures.attemptDetail, true);
  check('轮次块渲染假设/方法/结论', ab.includes('假设') && ab.includes('方法路径') && ab.includes('结论'));
  check('轮次块渲染置信度', ab.includes('%'));
} catch (err) { check('轮次块渲染', false, err.message); }

try {
  // renderSourcesBlock 已删除：原来针对它产出的三条断言，改为断言这些元素不再由它渲染
  const sbGone = vm.runInContext("typeof renderSourcesBlock === 'undefined'", ctx)
    && !appJs.includes('renderSourcesBlock');
  check('来源块不再显示「已精读」', sbGone);
  check('来源块不再渲染正文折叠', sbGone);
  check('来源块不再渲染来源链接', sbGone);
} catch (err) { check('来源块渲染', false, err.message); }

console.log('\n[4b] 轮次证据（来源 / 产物）渲染');
try {
  const ab = get('attemptBlock')(fixtures.attemptDetail, true);
  check('轮次头带「N 个来源」入口', ab.includes('data-ev="sources"'));
  check('轮次头带「查看所有产物 (N)」入口', ab.includes('data-ev="artifacts"') && ab.includes('查看所有产物'));
  check('轮次头入口可点（不是纯文本）', ab.includes('<button class="ev-chip"'));
  check('占位数字待回填', ab.includes('ev-n'));
  check('不再用库里的来源数当唯一依据', !ab.includes('sourceCount'));

  const sv = get('sourcesView')(fixtures.evidence);
  check('来源抽屉标题带数量', sv.title.includes('本轮来源（2）'), sv.title);
  check('来源抽屉列出检索结果', sv.html.includes('Bi-temporal 失效模型'));
  check('来源抽屉区分搜索与读网页', sv.html.includes('搜索') && sv.html.includes('读网页'));
  check('来源抽屉渲染 URL', sv.html.includes('https://arxiv.org/abs/2501.13956'));
  check('来源抽屉每条可点开详情', sv.html.includes('data-src="0"') && typeof sv.mount === 'function');

  const sd = get('sourceDetailView')(fixtures.evidence.sources[0]);
  check('来源详情给出原链接', sd.html.includes('打开原链接') && sd.html.includes('https://arxiv.org/abs/2501.13956'));
  check('来源详情显示检索词', sd.html.includes('bi-temporal memory invalidation'));

  const av = get('artifactsView')(fixtures.evidence);
  check('产物抽屉标题带数量', av.title.includes('本轮产物（2）'), av.title);
  check('产物抽屉列出文件路径', av.html.includes('experiments/attempt-12-x/verify.js'));
  check('不可预览的系统外文件被禁用', av.html.includes('disabled') && av.html.includes('系统外，不可预览'));
  check('产物抽屉每条可点开预览', av.html.includes('data-art="0"') && typeof av.mount === 'function');

  const fv = get('fileView')(fixtures.evidence.artifacts[0], { bytes: 19, binary: false, content: 'console.log("PASS");', truncated: false });
  check('文件预览渲染内容', fv.html.includes('console.log(&quot;PASS&quot;)'), fv.html);

  const line = get('renderEvidenceLine')(fixtures.evidenceOutOfRange, 12);
  check('会话无本轮记录时说明原因', line.includes('没有会话记录'), line.slice(0, 200));
  check('证据摘要行带归属说明', line.includes('本轮证据'));

  const chip = get('evChipHtml')('artifacts', 12, '❐', '<b class="ev-n">–</b> 个产物', 't');
  check('chip 携带轮次 ID 供抽屉取数', chip.includes('data-attempt="12"') && chip.includes('data-ev="artifacts"'));
} catch (err) { check('轮次证据渲染', false, err.message); }

try {
  const xss = get('ideaCard')({ ...fixtures.idea, title: '<img src=x onerror=alert(1)>', body: '"><script>bad()</script>' });
  check('XSS 被转义（标题）', !xss.includes('<img src=x'), '');
  check('XSS 被转义（正文）', !xss.includes('<script>bad()'), '');
  check('XSS 转义后仍可读', xss.includes('&lt;img'), '');
} catch (err) { check('XSS 转义', false, err.message); }

console.log('\n[5] 页面级渲染 (fetch -> render)');
async function renderPage(name, hash, view) {
  sandbox.location.hash = hash;
  try {
    await get('render')();
    const out = view.innerHTML;
    check(`${name} 页面渲染出内容`, out.length > 200, `len=${out.length} ${out.length <= 200 ? `| ${out.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`);
    return out;
  } catch (err) {
    check(`${name} 页面渲染`, false, err.message);
    return '';
  }
}

(async () => {
  const view = elements.get('view');
  const dash = await renderPage('看板', '#/dashboard', view);
  check('看板显示统计卡片', dash.includes('stat-num'));
  check('看板显示未解决原因', dash.includes('未解决的原因'));

  const ideas = await renderPage('想法列表', '#/ideas', view);
  check('想法列表显示卡片', ideas.includes('idea-title'));
  check('想法列表显示状态筛选', ideas.includes('data-status'));

  const detail = await renderPage('想法详情', '#/idea/1', view);
  check('详情显示探究轮次', detail.includes('探究轮次') || detail.includes('attempt'));
  check('详情显示失败原因区', detail.includes('未解决的原因'));
  check('详情有标记已解决按钮', detail.includes('btn-solve') || detail.includes('btn-unsolve'));
  check('详情显示 CodeBuddy 会话区块', detail.includes('CodeBuddy 会话') && detail.includes('zian-idea-1'));
  check('详情提供打开会话入口', detail.includes('#/session/'));

  console.log('\n[5.1] 会话查看器');
  const sessList = await renderPage('会话列表', '#/sessions', view);
  check('会话列表渲染出会话', sessList.includes('zian-idea-1'));
  check('会话列表带想法标题', sessList.includes('Agent 长期记忆'));
  check('会话列表显示大小', sessList.includes('KB') || sessList.includes('bytes'));

  const sess = await renderPage('会话回放', '#/session/zian-idea-1', view);
  if (process.env.DEBUG_SESSION) {
    const i = sess.indexOf('条目');
    console.log('    [debug] 统计区:', JSON.stringify(sess.slice(Math.max(0, i - 150), i + 200)));
  }
  check('会话页渲染完整回放', sess.includes('完整会话回放'));
  check('会话页显示本次注入的 prompt', sess.includes('本轮注入的完整 prompt'));
  check('会话页显示思考', sess.includes('reasoning-body') && sess.includes('需要先看看目录'));
  check('会话页显示工具调用与名称', sess.includes('工具调用') && sess.includes('Bash'));
  check('会话页显示工具结果', sess.includes('结果输出'));
  check('会话页显示回答', sess.includes('回答'));
  check('会话页显示模型名', sess.includes('hy4-preview'));
  check('会话页有结论区', sess.includes('结论'));
  check('会话页统计条目与工具数', sess.includes('8 条目') && sess.includes('2 次工具调用'));
  check('会话页给出返回入口', sess.includes('会话列表'));

  const noSess = await renderPage('不存在的会话', '#/session/zian-idea-99', view);
  check('会话不存在时给出说明', noSess.includes('还没有建立') || noSess.includes('不存在'));

  console.log('\n[5.3] 结论渲染（Markdown + 结论卡）');
  const mdCases = [
    ['标题', '# 结论标题', '<h1'],
    ['粗体', '这是**重点**', '<strong>重点</strong>'],
    ['行内代码', '跑 `node verify.js`', '<code>node verify.js</code>'],
    ['代码块', '```js\nconst a=1;\n```', 'md-code'],
    ['列表', '- 一\n- 二', '<ul'],
    ['链接', '[文档](https://example.com)', 'href="https://example.com"'],
  ];
  for (const [label, input, expect] of mdCases) {
    const html = get('md')(input);
    check(`md() 渲染${label}`, html.includes(expect), html.slice(0, 90));
  }

  const concl = get('mdConclusion')([
    '正文说明：方案可行。',
    '',
    '```json',
    '{"status":"solved","confidence":0.86,"hypothesis":"假设A","approach":"方法B","conclusion":"结论C",',
    '"key_findings":["发现1","发现2"],"experiment_result":"20/20 PASS"}',
    '```',
  ].join('\n'));
  check('结论卡渲染状态徽章', concl.includes('已解决'));
  check('结论卡渲染置信度', concl.includes('86%'));
  check('结论卡渲染假设/方法/结论', concl.includes('假设A') && concl.includes('方法B') && concl.includes('结论C'));
  check('结论卡渲染关键发现', concl.includes('发现1') && concl.includes('发现2'));
  check('结论卡渲染实验证据', concl.includes('20/20 PASS'));
  check('原始 JSON 折叠保留', concl.includes('查看原始结论 JSON'));
  check('正文与 JSON 分离（正文不含 status 字段名）', !concl.split('查看原始结论 JSON')[0].includes('"status"'));

  const failConcl = get('mdConclusion')('```json\n{"status":"unsolved","failure":{"reason":"缺数据","root_cause":"根因X","next_steps":"下一步Y"}}\n```');
  check('未解决结论渲染失败区', failConcl.includes('concl-fail') && failConcl.includes('缺数据'));
  check('未解决结论渲染根因与下一步', failConcl.includes('根因X') && failConcl.includes('下一步Y'));

  const noJson = get('mdConclusion')('只有一段 Markdown 正文，**加粗**。');
  check('无 JSON 时整段按 Markdown 渲染', noJson.includes('<strong>加粗</strong>'));

  check('mdConclusion 对空值给出占位', get('mdConclusion')('').includes('无内容'));

  console.log('\n[5.4] 完整会话可折叠');
  check('会话页使用折叠容器', sess.includes('collapse') && sess.includes('完整会话回放'));
  check('折叠容器默认收起（无 open 属性）', /data-collapse="full-session"(?![^>]*\bopen\b)/.test(sess), 'collapse 标签带 open');
  check('折叠标题带统计提示', sess.includes('条目') && sess.includes('点击展开'));
  check('思考内容直接渲染（不只折叠）', sess.includes('reasoning-body'));
  check('工具结果仍为折叠', sess.includes('结果输出'));
  check('工具调用有一行摘要', sess.includes('command:') || sess.includes('file_path:'));

  console.log('\n[5.5] 设置页会话参数');
  const settingsHtml = await renderPage('设置（参数）', '#/settings', view);
  check('设置页有模型下拉', settingsHtml.includes('id="set-model"') && settingsHtml.includes('hy4-preview'));
  check('设置页有推理强度下拉', settingsHtml.includes('id="set-effort"') && settingsHtml.includes('max — 最深'));
  check('设置页有权限模式下拉', settingsHtml.includes('id="set-perm"') && settingsHtml.includes('bypassPermissions'));
  check('设置页有 autocompact 输入', settingsHtml.includes('id="set-autocompact"'));
  check('设置页有 agent 输入', settingsHtml.includes('id="set-agent"'));
  check('设置页有兜底模型下拉', settingsHtml.includes('id="set-fallback"'));
  check('设置页有引擎时限输入', settingsHtml.includes('id="set-engine-timeout"'));
  check('设置页有保存按钮', settingsHtml.includes('id="save-engine"'));
  check('设置页显示当前 CLI 参数预览', settingsHtml.includes('--model') && settingsHtml.includes('--permission-mode'));
  check('设置页有会话目录入口', settingsHtml.includes('查看全部会话'));

  const runs = await renderPage('执行记录', '#/runs', view);
  check('执行记录列出批次', runs.includes('批次'));

  const failures = await renderPage('失败路径', '#/failures', view);
  check('失败路径显示原因与根因', failures.includes('未解决原因') && failures.includes('根因'));

  // 「检索来源」页已连同导航项与路由一起移除：改为断言该页不再存在
  sandbox.location.hash = '#/sources';
  await get('render')();
  const sources = view.innerHTML;
  check('检索来源页已移除（路由不再渲染该页）', sources.includes('页面不存在'), sources.replace(/\s+/g, ' ').slice(0, 80));
  check('检索来源页不再列出材料', !sources.includes('source-title'));

  const settings = await renderPage('设置', '#/settings', view);
  check('设置页已移除检索源开关', !settings.includes('data-provider') && !settings.includes('save-providers'));
  check('设置显示 Workbuddy 接口', settings.includes('/api/jobs/run'));

  console.log('\n[6] 启动流程与请求路径');
  check('渲染过程中访问的接口路径合理', calls.every((c) => c.startsWith('/api/')), calls.filter((c) => !c.startsWith('/api/')).join(', '));
  check('看板请求了 health 与 stats', ['/api/health', '/api/stats'].every((k) => calls.some((c) => c.startsWith(k))));

  // boot() loads the sidebar counts; exercise those loaders directly.
  calls.length = 0;
  try {
    await get('loadCoreState')();
    await get('refreshHealth')();
    await get('renderNav')();
    check('loadCoreState 请求 ideas 与 providers', ['/api/ideas', '/api/providers'].every((k) => calls.some((c) => c.startsWith(k))), calls.join(', '));
    check('refreshHealth 请求 health', calls.some((c) => c.startsWith('/api/health')));
    const nav = elements.get('nav').innerHTML;
    check('侧边栏渲染出导航项', nav.includes('nav-item') && nav.includes('看板'));
    check('侧边栏渲染出未解决计数', nav.includes('nav-count'));
  } catch (err) {
    check('启动流程 loaders 正常执行', false, err.message);
  }
  check('没有请求不存在的接口', !calls.some((c) => c.includes('undefined') || c.includes('null')), calls.find((c) => c.includes('undefined')) || '');

  console.log(`\n${'='.repeat(46)}`);
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  console.log('='.repeat(46));
  process.exit(fail ? 1 : 0);
})();
