'use strict';

/**
 * 引擎不可用时的 UI 行为测试。
 * 引擎未就绪时前端必须明确显示原因，而不是让按钮点了没反应。
 *   node scripts/test-frontend-engine.js
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const fixtures = require('./fixtures');

let pass = 0; let fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};

function makeEl(tag = 'div', id = null) {
  const el = {
    tagName: tag, id, _html: '', attributes: {}, dataset: {}, style: {}, children: [],
    // `title` is set as a plain property in app.js, not via setAttribute.
    title: '',
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    set innerHTML(v) { this._html = String(v); },
    get innerHTML() { return this._html; },
    set textContent(v) { this._text = String(v); },
    get textContent() { return this._text ?? ''; },
    insertAdjacentHTML(_p, h) { this._html += h; },
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); },
    remove() {}, addEventListener() {}, removeEventListener() {},
    setAttribute(k, v) { this.attributes[k] = v; },
    getAttribute(k) { return this.attributes[k] ?? null; },
    hasAttribute(k) { return k in this.attributes; },
    focus() {}, scrollTop: 0, scrollHeight: 100,
  };
  el.querySelector = (sel) => {
    const s = String(sel);
    const byId = s.match(/^#([\w-]+)$/);
    if (byId) {
      if (elements.has(byId[1])) return elements.get(byId[1]);
      if (new RegExp(`id="${byId[1]}"`).test(el._html)) {
        const c = makeEl('div', byId[1]); elements.set(byId[1], c); return c;
      }
      return null;
    }
    // Class selector: app.js does $('.agent-status-text', el).
    // Model it as a persistent child so repeated lookups return the same node.
    const byClass = s.match(/^\.([\w-]+)$/);
    if (byClass) {
      el._classChildren = el._classChildren || new Map();
      if (!el._classChildren.has(byClass[1])) el._classChildren.set(byClass[1], makeEl('span'));
      return el._classChildren.get(byClass[1]);
    }
    return makeEl();
  };
  el.querySelectorAll = (sel) => {
    const attr = String(sel).match(/^\[([\w-]+)\]$/);
    if (!attr) return [];
    const n = (el._html.match(new RegExp(`\\s${attr[1]}=`, 'g')) || []).length;
    return Array.from({ length: n }, () => {
      const s = makeEl();
      const ids = [...el._html.matchAll(new RegExp(`data-${attr[1]}="([^"]+)"`, 'g'))].map((m) => m[1]);
      if (ids.length) s.dataset[attr[1]] = ids.shift() ?? '';
      return s;
    });
  };
  return el;
}

const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
const elements = new Map();
for (const id of htmlIds) elements.set(id, makeEl('div', id));

/** 用「引擎未就绪」的健康状态启动 */
const healthUnavailable = {
  ok: true, version: '0.1.0', now: new Date().toISOString(),
  engine: 'codebuddy', engineLabel: 'CodeBuddy CLI',
  engineReady: false, engineLoggedIn: false,
  engineDetail: 'CodeBuddy CLI v2.158.0 已安装，但未登录。请先运行 `codebuddy` 执行 /login。',
  sessionSupport: true, jobRunning: false, db: 'D:\\ZIAN-Ideas\\data\\zian.db',
};

const sandbox = {
  console, document: {
    querySelector(sel) {
      const m = String(sel).match(/^#([\w-]+)$/);
      if (m) return elements.get(m[1]) || null;
      return makeEl();
    },
    querySelectorAll: () => [],
    getElementById: (id) => elements.get(id) || null,
    createElement: (t) => makeEl(t),
    addEventListener() {}, body: makeEl('body'),
  },
  location: { hash: '#/dashboard' },
  setTimeout, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Number, String, Array, Object, Boolean, Promise, URLSearchParams, Error, Intl,
  fetch: async (url) => {
    const keys = Object.keys(fixtures).filter((k) => k.startsWith('/') && String(url).startsWith(k)).sort((a, b) => b.length - a.length);
    const key = keys[0];
    let body = key ? fixtures[key] : { error: `no fixture ${url}` };
    if (String(url).startsWith('/api/health')) body = healthUnavailable;
    return { ok: Boolean(key), status: key ? 200 : 404, text: async () => JSON.stringify(body), json: async () => body };
  },
  EventSource: class { constructor() {} addEventListener() {} close() {} },
  confirm: () => false, prompt: () => '', alert: () => {},
};
sandbox.window = sandbox; sandbox.globalThis = sandbox; sandbox.window.addEventListener = () => {};

(async () => {
  const ctx = vm.createContext(sandbox);
  vm.runInContext(appJs, ctx, { filename: 'app.js' });
  const get = (n) => vm.runInContext(n, ctx);

  console.log('\n[引擎不可用时的 UI 行为]');
  try {
    await get('refreshHealth')();
    const h = get('state').health;
    check('health 反映引擎未就绪', h && h.engineReady === false);
  } catch (e) { check('refreshHealth 执行', false, e.message); }

  try {
    get('setAgentStatus')();
    // app.js sets the label on the .agent-status-text child, not the container.
    const txt = elements.get('agent-status').querySelector('.agent-status-text').textContent;
    check('侧栏状态文字提示引擎不可用', txt.includes('引擎不可用'), `got "${txt}"`);
  } catch (e) { check('setAgentStatus 执行', false, e.message); }

  try {
    get('updateRunButton')();
    const title = elements.get('btn-run').title;
    check('运行按钮带原因提示(tooltip)', typeof title === 'string' && title.includes('未登录'), `got "${title}"`);
  } catch (e) { check('updateRunButton 执行', false, e.message); }

  try {
    const banner = get('engineBanner')();
    check('engineBanner 产出告警条', banner.includes('探究引擎不可用') && banner.includes('503'));
    check('engineBanner 说明具体原因', banner.includes('未登录'));
  } catch (e) { check('engineBanner 执行', false, e.message); }

  try {
    elements.get('view').innerHTML = '';
    sandbox.location.hash = '#/dashboard';
    await get('render')();
    check('看板在引擎不可用时仍能渲染', elements.get('view').innerHTML.length > 200);
  } catch (e) { check('看板渲染', false, e.message); }

  console.log(`\n${'='.repeat(44)}`);
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  console.log('='.repeat(44));
  process.exit(fail ? 1 : 0);
})();
