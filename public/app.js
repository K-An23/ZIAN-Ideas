/* 想法探究系统 — 前端 SPA（零依赖，原生 JS） */
'use strict';

/* ================================== utils ================================= */

const $ = (sel, root = document) => root.querySelector(sel);

/**
 * 绑定事件的空值安全版本。
 *
 * 为什么要它：旧写法「取元素再 addEventListener」在元素不存在时（页面结构改过、
 * 渲染顺序变化、并发改代码留下的半成品）会抛
 * 「Cannot read properties of null (reading 'addEventListener')」，
 * 而这类错误会让整页渲染中断、只显示一句「加载失败」，很难定位。
 * 所以统一走这个函数：拿不到元素就**静默跳过**，而不是把整页搞崩。
 *
 * 用法：on('#some-id', 'click', handler)  /  on('#some-id', 'click', handler, rootEl)
 */
const on = (sel, ev, fn, root = document) => {
  const el = typeof sel === 'string' ? root.querySelector(sel) : sel;
  if (!el) return null;
  el.addEventListener(ev, fn);
  return el;
};

/** 取元素值，元素不存在时返回 fallback（避免对 null 读 .value） */
const val = (sel, root = document, fallback = '') => {
  const el = typeof sel === 'string' ? root.querySelector(sel) : sel;
  return el ? el.value : fallback;
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bytes = (n) => (n < 1024 ? `${n}B` : n < 1048576 ? `${(n / 1024).toFixed(1)}KB` : `${(n / 1048576).toFixed(1)}MB`);
const fmtTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diff = Date.now() - d.getTime();
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < 604800000) return `${Math.floor(diff / 86400000)} 天前`;
  return d.toLocaleDateString('zh-CN');
};
const fmtDur = (ms) => (!ms ? '—' : ms < 1000 ? `${ms}ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s`);

const STATUS_LABEL = { open: '未开始', exploring: '探究中', solved: '已解决', blocked: '未解决', parked: '已搁置' };
const ATTEMPT_LABEL = { solved: '已解决', partial: '部分进展', unsolved: '未解决', error: '中断', running: '进行中' };
const CATEGORY_LABEL = {
  'missing-info': '信息不足', 'technical-blocker': '技术阻塞', 'experiment-failed': '实验失败',
  'needs-user-input': '需要你决定', 'too-broad': '太宽泛', contradicted: '被证据否定', unknown: '未分类',
};
const CATEGORY_COLOR = {
  'missing-info': 'var(--warn)', 'technical-blocker': 'var(--bad)', 'experiment-failed': 'var(--bad)',
  'needs-user-input': 'var(--partial)', 'too-broad': 'var(--fg-2)', contradicted: 'var(--ok)', unknown: 'var(--fg-2)',
};
const STEP_LABEL = { search: '检索', fetch: '阅读', repo: '读代码', run: '运行', write: '写文件', failure: '失败', conclusion: '结论', note: '提示' };
/** 轮次证据的归属方式：来源与产物是按时间窗从会话 transcript 里切出来的 */
const ATTR_LABEL = {
  'time-window': '按时间窗对齐到本轮会话',
  'out-of-range': '会话里没有本轮记录',
  'no-session': '会话不存在',
  'empty-session': '会话为空',
};

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 300); }, kind === 'err' ? 6000 : 3200);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

function relBar(score) {
  const w = Math.max(4, Math.min(100, Number(score) || 0));
  return `<span class="relbar" title="相关度 ${score}"><i style="width:${w}%"></i></span>`;
}

/* ---------------------------- Markdown 渲染 ----------------------------- */

const MD = (typeof ZianMarkdown !== 'undefined') ? ZianMarkdown : null;

/** 把 Markdown 渲染成安全 HTML（渲染器内部已做转义与协议白名单） */
function md(text) {
  if (text == null || text === '') return '';
  if (!MD) return `<pre class="out">${esc(text)}</pre>`; // 渲染器缺失时降级为纯文本
  return MD.renderMarkdown(text);
}

/** 渲染「结论」：正文走 Markdown，附带的结构化 JSON 单独成块（而不是当正文显示） */
function mdConclusion(text) {
  if (!text) return '<div class="dim small">（无内容）</div>';
  if (!MD) return `<pre class="out">${esc(text)}</pre>`;
  const { prose, json, jsonRaw } = MD.splitConclusion(text);

  // 结论 JSON 里最有价值的字段单独提出来做「结论卡」
  if (json) {
    const statusMap = { solved: ['已解决', 'ok'], partial: ['部分进展', 'partial'], unsolved: ['未解决', 'unsolved'] };
    const [label, cls] = statusMap[json.status] || [json.status || '结论', ''];
    const findings = Array.isArray(json.key_findings) && json.key_findings.length
      ? `<div class="concl-sec"><div class="concl-label">关键发现</div><ul class="md-list">${json.key_findings.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>`
      : '';
    const exp = json.experiment_result
      ? `<div class="concl-sec"><div class="concl-label">实验证据</div><div class="md-body">${md(json.experiment_result)}</div></div>`
      : '';
    const fail = json.failure
      ? `<div class="concl-sec concl-fail"><div class="concl-label">未解决原因</div>
           <div class="small">${esc(json.failure.reason || '')}</div>
           ${json.failure.root_cause ? `<div class="xsmall dim" style="margin-top:4px">根因：${esc(json.failure.root_cause)}</div>` : ''}
           ${json.failure.next_steps ? `<div class="xsmall dim" style="margin-top:4px">下一步：${esc(json.failure.next_steps)}</div>` : ''}
         </div>`
      : '';

    return `
      ${prose ? `<div class="md-body">${md(prose)}</div>` : ''}
      <div class="concl-card">
        <div class="concl-head">
          <span class="pill st-${esc(cls)}"><span class="dot" style="background:currentColor"></span>${esc(label)}</span>
          ${json.confidence != null ? `<span class="tag">置信度 ${(Number(json.confidence) * 100).toFixed(0)}%</span>` : ''}
        </div>
        ${json.hypothesis ? `<div class="concl-sec"><div class="concl-label">假设</div><div class="small">${esc(json.hypothesis)}</div></div>` : ''}
        ${json.approach ? `<div class="concl-sec"><div class="concl-label">方法路径</div><div class="small">${esc(json.approach)}</div></div>` : ''}
        ${json.conclusion ? `<div class="concl-sec"><div class="concl-label">结论</div><div class="md-body">${md(json.conclusion)}</div></div>` : ''}
        ${exp}${findings}${fail}
        ${json.solution ? `<div class="concl-sec"><div class="concl-label">解决方案</div><div class="md-body">${md(json.solution)}</div></div>` : ''}
      </div>
      <details class="io"><summary>查看原始结论 JSON</summary><pre class="out">${esc(jsonRaw)}</pre></details>
    `;
  }

  // 没有 JSON 块：整段当 Markdown 渲染
  return `<div class="md-body">${md(text)}</div>`;
}

/** 折叠容器：默认收起，点标题展开 */
function collapsible(id, title, hint, bodyHtml, { open = false, cls = '' } = {}) {
  return `<details class="collapse ${cls}" data-collapse="${esc(id)}"${open ? ' open' : ''}>
    <summary class="collapse-head">
      <span class="collapse-caret">▸</span>
      <span class="collapse-title">${title}</span>
      ${hint ? `<span class="collapse-hint">${hint}</span>` : ''}
    </summary>
    <div class="collapse-body">${bodyHtml}</div>
  </details>`;
}

function pill(status, label) {
  return `<span class="pill st-${esc(status)}"><span class="dot" style="background:currentColor"></span>${esc(label || STATUS_LABEL[status] || status)}</span>`;
}

/* ================================== state ================================= */

const state = {
  route: { name: 'dashboard', params: {} },
  health: null,
  stats: null,
  ideas: [],
  providers: [],
  settings: null,
  running: false,
  liveEvents: [],
  liveRun: null,
  sse: null,
  ideaCache: {},
  /** 轮次证据缓存：attemptId -> {sources, artifacts, attribution, notes, …} */
  evidence: {},
};

/* ================================== router ================================ */

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '') || 'dashboard';
  const [pathPart, queryPart] = raw.split('?');
  const segs = pathPart.split('/').filter(Boolean);
  const params = Object.fromEntries(new URLSearchParams(queryPart || ''));
  return { name: segs[0] || 'dashboard', id: segs[1] || null, sub: segs[2] || null, params };
}

function go(hash) { location.hash = hash; }

async function render() {
  state.route = parseHash();
  const { name } = state.route;
  const titles = { dashboard: '看板', ideas: '想法', idea: '想法详情', runs: '执行记录', run: '执行详情', sessions: '会话', session: '会话回放', failures: '失败路径', settings: '设置与检索源' };
  $('#page-title').textContent = titles[name] || '看板';
  renderNav();

  const view = $('#view');
  view.innerHTML = `<div class="empty"><span class="spinner"></span></div>`;
  try {
    if (name === 'dashboard') await renderDashboard(view);
    else if (name === 'ideas') await renderIdeas(view);
    else if (name === 'idea') await renderIdeaDetail(view, state.route.id);
    else if (name === 'runs') await renderRuns(view);
    else if (name === 'run') await renderRunDetail(view, state.route.id);
    else if (name === 'sessions') await renderSessions(view);
    else if (name === 'session') await renderSession(view, decodeURIComponent(state.route.id || ''));
    else if (name === 'failures') await renderFailures(view);
    else if (name === 'settings') await renderSettings(view);
    else view.innerHTML = `<div class="empty">页面不存在</div>`;
  } catch (err) {
    view.innerHTML = `<div class="banner bad">加载失败：${esc(err.message)}</div>`;
  }
}

/* ================================ nav / shell ============================= */

function renderNav() {
  const open = state.ideas.filter((i) => i.status !== 'solved').length;
  const blocked = state.ideas.filter((i) => i.status === 'blocked').length;
  const items = [
    { group: '探究' },
    { name: 'dashboard', icon: '◈', label: '看板' },
    { name: 'ideas', icon: '✦', label: '想法', count: open },
    { name: 'runs', icon: '⟳', label: '执行记录' },
    { group: '证据' },
    { name: 'sessions', icon: '❯', label: '会话' },
    { name: 'failures', icon: '⚠', label: '失败路径', count: blocked },
    { group: '配置' },
    { name: 'settings', icon: '⚙', label: '设置与检索源' },
  ];
  $('#nav').innerHTML = items.map((it) => {
    if (it.group) return `<div class="nav-group">${esc(it.group)}</div>`;
    const active = state.route.name === it.name
      || (it.name === 'ideas' && state.route.name === 'idea')
      || (it.name === 'runs' && state.route.name === 'run');
    return `<a class="nav-item ${active ? 'active' : ''}" href="#/${it.name}">
      <span class="nav-icon">${it.icon}</span><span>${esc(it.label)}</span>
      ${it.count ? `<span class="nav-count">${it.count}</span>` : ''}
    </a>`;
  }).join('');
}

function setAgentStatus() {
  const el = $('#agent-status');
  const txt = $('.agent-status-text', el);
  el.className = 'agent-status';
  if (!state.health) { txt.textContent = '无法连接服务'; el.classList.add('err'); return; }
  if (!state.health.engineReady) { txt.textContent = '探究引擎不可用'; el.classList.add('err'); return; }
  if (state.running) { txt.textContent = '探究中…'; el.classList.add('running'); return; }
  txt.textContent = '引擎就绪';
  el.classList.add('on');
}

function refreshHealthLine() {
  const h = state.health;
  $('#health-line').innerHTML = h
    ? `${esc(h.engineLabel || h.engine || '')}<br>库 ${esc((h.db || '').split(/[\\/]/).pop() || '')}`
    : '';
}

/** 引擎不可用时把原因直接摊在页面上，而不是点了按钮没反应 */
function engineBanner() {
  const h = state.health;
  if (!h || h.engineReady) return '';
  return `<div class="banner bad" style="margin:0 0 16px">
    <div><b>探究引擎不可用</b> —— 点击「立即运行探究」会被服务端拒绝（HTTP 503）。<br>
    <span class="small">${esc(h.engineDetail || '原因未知')}</span></div>
  </div>`;
}

function updateRunButton() {
  const btn = $('#btn-run');
  const ready = Boolean(state.health && state.health.engineReady);
  btn.disabled = state.running;
  btn.innerHTML = state.running ? '<span class="spinner"></span> 运行中…' : '▶ 立即运行探究';
  btn.title = ready ? '' : (state.health?.engineDetail || '探究引擎不可用');
  setAgentStatus();
}

/* ================================= dashboard ============================== */

async function renderDashboard(view) {
  const [stats, runs, failures] = await Promise.all([
    api('/api/stats'),
    api('/api/runs?limit=8'),
    api('/api/failures?limit=6'),
  ]);
  state.stats = stats;

  const s = stats.ideas || {};
  const cards = [
    { num: s.open || 0, label: '待探究', sub: '还没跑过' },
    { num: s.exploring || 0, label: '探究中', sub: '有轮次但未定论' },
    { num: s.blocked || 0, label: '未解决', sub: 'agent 卡住的地方' },
    { num: s.solved || 0, label: '已解决', sub: '你已确认' },
  ];

  view.innerHTML = `
    <div class="grid grid-4" style="margin-bottom:18px">
      ${cards.map((c) => `<div class="stat"><div class="stat-num">${c.num}</div><div class="stat-label">${c.label}</div><div class="stat-sub">${c.sub}</div></div>`).join('')}
    </div>

    <div class="grid grid-2">
      <div class="card">
        <h3 class="card-title">系统活动 <span class="hint">累计 ${stats.attempts?.total || 0} 轮探究 · ${stats.sources?.total || 0} 条来源 · ${stats.failures?.total || 0} 条失败记录 · ${stats.experimentCount || 0} 个实验目录</span></h3>
        ${state.running ? livePanelHtml() : ''}
        <div class="row" style="margin-bottom:12px">
          <button class="btn btn-sm" id="btn-run2">▶ 立即运行探究</button>
          <button class="btn btn-sm btn-ghost" id="btn-new-idea">+ 新建想法</button>
          <span class="spacer"></span>
          <span class="xsmall dim">Workbuddy 定时任务：<code class="mono">POST /api/jobs/run</code></span>
        </div>
        <div class="card-title" style="margin-top:18px">最近执行</div>
        ${runs.runs.length ? runs.runs.map(runRow).join('') : '<div class="dim small">还没有执行记录</div>'}
      </div>

      <div class="card">
        <h3 class="card-title">未解决的原因 <span class="hint">agent 认为卡在哪里</span></h3>
        ${failures.failures.length ? failures.failures.map((f) => `
          <div class="source" style="border-left:2px solid ${CATEGORY_COLOR[f.category] || 'var(--fg-3)'}">
            <div class="source-head">
              <span class="tag" style="color:${CATEGORY_COLOR[f.category] || 'var(--fg-2)'}">${esc(CATEGORY_LABEL[f.category] || f.category)}</span>
              <span class="source-title small">${esc(f.idea_title || '')}</span>
            </div>
            <div class="source-snippet">${esc(f.reason)}</div>
            ${f.root_cause ? `<details class="io"><summary>根因与下一步</summary><pre class="out">根因：${esc(f.root_cause)}${f.blockers ? `\n\n阻塞点：\n${esc(f.blockers)}` : ''}${f.next_steps ? `\n\n下一步：\n${esc(f.next_steps)}` : ''}</pre></details>` : ''}
          </div>`).join('') : '<div class="dim small">暂时没有失败记录 —— 要么都解决了，要么还没跑过。</div>'}
      </div>
    </div>
  `;

  wireRunButtons();
  $('#btn-new-idea', view)?.addEventListener('click', () => openIdeaModal());
}

function runRow(r) {
  const stats = (() => { try { return JSON.parse(r.stats || '{}'); } catch { return {}; } })();
  return `<div class="source" data-run="${r.id}" style="cursor:pointer">
    <div class="source-head">
      ${pill(r.status, { running: '进行中', done: '已完成', error: '异常', interrupted: '被中断' }[r.status] || r.status)}
      <span class="source-title small">#${r.id} · ${esc(r.trigger)}</span>
      <span class="xsmall dim nowrap">${fmtTime(r.started_at)}</span>
    </div>
    <div class="source-snippet xsmall">
      ${stats.ideas ? `处理 ${stats.ideas} 个想法 · 已解决 ${stats.solved || 0} · 部分 ${stats.partial || 0} · 未解决 ${stats.unsolved || 0} · 来源 ${stats.sources || 0} · 实验 ${stats.experiments || 0} · 耗时 ${fmtDur(stats.durationMs)}` : esc((r.summary || '').slice(0, 160) || '—')}
    </div>
  </div>`;
}

function livePanelHtml() {
  return `<div class="card" style="background:var(--bg-2);margin-bottom:14px">
    <div class="row"><span class="spinner"></span><b class="small">Agent 正在探究</b><span class="spacer"></span><a class="xsmall" href="#/current">查看实时过程 →</a></div>
    <div class="prog"><i></i></div>
    <div class="live" id="live-box" style="margin-top:12px;max-height:230px"></div>
  </div>`;
}

/* =================================== ideas =============================== */

async function renderIdeas(view) {
  const f = state.route.params;
  const qs = new URLSearchParams();
  if (f.status) qs.set('status', f.status);
  if (f.q) qs.set('q', f.q);
  const { ideas } = await api(`/api/ideas${qs.toString() ? `?${qs}` : ''}`);
  state.ideas = await api('/api/ideas').then((r) => r.ideas);
  renderNav();

  const statuses = [['', '全部'], ['open', '未开始'], ['exploring', '探究中'], ['blocked', '未解决'], ['solved', '已解决']];

  view.innerHTML = `
    <div class="filters">
      ${statuses.map(([v, l]) => `<button class="btn btn-sm ${(f.status || '') === v ? 'btn-primary' : 'btn-ghost'}" data-status="${v}">${l}${v === '' ? ` (${state.ideas.length})` : ` (${state.ideas.filter((i) => i.status === v).length})`}</button>`).join('')}
      <span class="spacer"></span>
      <input class="input input-sm" id="q" placeholder="搜索想法…" value="${esc(f.q || '')}" />
      <button class="btn btn-primary btn-sm" id="btn-new">+ 新建想法</button>
    </div>
    ${ideas.length ? ideas.map(ideaCard).join('') : `<div class="empty"><span class="empty-mark">✦</span>还没有想法。点「新建想法」写下第一个要探究的技术问题。</div>`}
  `;

  view.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.status;
    go(`#/ideas${v ? `?status=${v}` : ''}`);
  }));
  on('#q', 'keydown', (e) => {
    if (e.key === 'Enter') {
      const v = val('#q', view).trim();
      go(`#/ideas?${new URLSearchParams({ ...(f.status ? { status: f.status } : {}), ...(v ? { q: v } : {}) })}`);
    }
  }, view);
  on('#btn-new', 'click', () => openIdeaModal(), view);
  view.querySelectorAll('[data-idea]').forEach((el) => el.addEventListener('click', () => go(`#/idea/${el.dataset.idea}`)));
}

function ideaCard(i) {
  const a = i.lastAttempt;
  const path = (a?.path || []).slice(0, 8);
  return `<div class="idea is-${esc(i.status)}" data-idea="${i.id}">
    <div class="idea-head">
      <span class="idea-title">${esc(i.title)}</span>
      ${pill(i.status)}
      ${i.priority === 1 ? '<span class="tag pri-1">高优先</span>' : ''}
    </div>
    ${i.body ? `<div class="idea-body">${esc(i.body.slice(0, 240))}${i.body.length > 240 ? '…' : ''}</div>` : ''}
    <div class="idea-meta">
      <span>#${i.id}</span>
      <span>已探究 ${i.attempts} 轮</span>
      ${i.openFailures ? `<span style="color:var(--bad)">${i.openFailures} 条失败记录</span>` : ''}
      <span>更新 ${fmtTime(i.updated_at)}</span>
      ${i.tags ? `<span class="tag">${esc(i.tags)}</span>` : ''}
    </div>
    ${path.length ? `<div class="idea-path">
      <span class="xsmall dim">最近路径:</span>
      ${path.map((s) => `<span class="path-chip ${s.status === 'ok' ? 'ok' : s.status === 'error' ? 'error' : s.status === 'timeout' ? 'timeout' : ''}" title="${esc(s.title)}">${esc(STEP_LABEL[s.type] || s.type)}</span>`).join('<span class="dim xsmall">→</span>')}
    </div>` : ''}
    ${a?.conclusion ? `<div class="small muted" style="margin-top:8px">最新结论：${esc(a.conclusion.slice(0, 150))}${a.conclusion.length > 150 ? '…' : ''}</div>` : ''}
  </div>`;
}

/* ============================== idea detail ============================== */

async function renderIdeaDetail(view, id) {
  const idea = await api(`/api/ideas/${id}`);
  state.ideaCache[id] = idea;
  state.ideas = await api('/api/ideas').then((r) => r.ideas);
  renderNav();

  // 一个想法一个会话
  const sessionId = `zian-idea-${id}`;
  const sess = await api(`/api/sessions/${encodeURIComponent(sessionId)}`).catch(() => ({ exists: false }));
  // 轮次的来源与产物：一次取全，供各轮次的 chip 显示数量
  await loadIdeaEvidence(id);

  const attempts = idea.attempts || [];
  view.innerHTML = `
    <div class="card">
      <div class="row" style="margin-bottom:10px">
        ${pill(idea.status)}
        ${idea.priority === 1 ? '<span class="tag pri-1">高优先</span>' : ''}
        <span class="xsmall dim">#${idea.id} · 创建 ${fmtTime(idea.created_at)} · 已探究 ${idea.attempts} 轮</span>
        <span class="spacer"></span>
        <a class="btn btn-sm" href="#/session/${encodeURIComponent(sessionId)}">❯ 打开会话</a>
        <button class="btn btn-sm" id="btn-edit">✎ 编辑</button>
        ${idea.status === 'solved'
          ? '<button class="btn btn-sm btn-ghost" id="btn-unsolve">↺ 标记为未解决</button>'
          : '<button class="btn btn-sm btn-primary" id="btn-solve">✓ 标记为已解决</button>'}
        <button class="btn btn-sm" id="btn-explore">▶ 只探究这个想法</button>
        <button class="btn btn-sm btn-danger" id="btn-del">删除</button>
      </div>
      <h2 style="margin:0 0 8px;font-size:19px">${esc(idea.title)}</h2>
      ${idea.tags ? `<div class="row" style="margin-bottom:10px">${idea.tags.split(',').filter(Boolean).map((t) => `<span class="tag">${esc(t.trim())}</span>`).join('')}</div>` : ''}
      ${idea.body ? `<div style="white-space:pre-wrap;color:var(--fg-1)">${esc(idea.body)}</div>` : '<div class="dim small">（没有详细描述）</div>'}
      ${idea.status === 'solved' ? `<hr class="sep"><div class="small"><span style="color:var(--ok)">✓ 已解决</span> ${esc(idea.solved_note || '')} <span class="dim">(${fmtTime(idea.solved_at)})</span><br><span class="xsmall dim">agent 不会再探究这个想法。</span></div>` : ''}
      <hr class="sep" />
      <div class="row small">
        <b>CodeBuddy 会话</b>
        <span class="mono xsmall">${esc(sessionId)}</span>
        ${sess.exists
          ? `<span class="tag" style="color:var(--ok)">已建立 · ${sess.stats?.total || 0} 条目 · ${sess.stats?.tool || 0} 次工具调用</span>`
          : '<span class="tag">尚未建立（首次探究时创建）</span>'}
        <span class="spacer"></span>
        <a class="xsmall" href="#/session/${encodeURIComponent(sessionId)}">查看完整会话回放 →</a>
      </div>
      <div class="xsmall dim" style="margin-top:6px">
        该想法的每一轮探究都在同一个会话里累积（后续轮次用 --resume 续接），不会重复走已经失败的路径。
      </div>
    </div>

    <div class="card">
      <h3 class="card-title">未解决的原因 <span class="hint">${(idea.failures || []).length} 条</span></h3>
      ${(idea.failures || []).length ? idea.failures.map(failureBlock).join('') : '<div class="dim small">暂无失败记录。</div>'}
    </div>

    <h3 class="card-title" style="margin:20px 0 10px">探究轮次 <span class="hint">每轮的方法路径、测试结果与结论</span></h3>
    ${attempts.length ? attempts.map((a) => attemptBlock(a, true)).join('') : '<div class="empty"><span class="empty-mark">⟳</span>还没有探究过。点「只探究这个想法」立即开始。</div>'}
  `;

  fillChips(view);
  on('#btn-edit', 'click', () => openIdeaModal(idea), view);
  on('#btn-explore', 'click', () => triggerRun({ idea_ids: [Number(id)] }), view);
  on('#btn-del', 'click', async () => {
    if (!confirm(`确定删除「${idea.title}」及其全部探究记录？`)) return;
    await api(`/api/ideas/${id}`, { method: 'DELETE' });
    toast('已删除');
    go('#/ideas');
  }, view);
  const solve = async (unsolve) => {
    const note = unsolve ? '' : (prompt('标记为已解决。可以写一句结论/为什么解决了（可留空）:', '') || '');
    await api(`/api/ideas/${id}/solve`, { method: 'POST', body: { note, unsolve } });
    toast(unsolve ? '已恢复为未解决，agent 会继续探究' : '已标记为已解决，agent 不再探究', 'ok');
    render();
  };
  $('#btn-solve', view)?.addEventListener('click', () => solve(false));
  $('#btn-unsolve', view)?.addEventListener('click', () => solve(true));

  // 只选轮次容器本身：证据 chip 也带 data-attempt，用属性选择器会误命中它
  view.querySelectorAll('.attempt').forEach((el) => {
    el.querySelector('.attempt-head')?.addEventListener('click', () => toggleAttempt(el));
  });
}

function failureBlock(f) {
  const color = CATEGORY_COLOR[f.category] || 'var(--fg-2)';
  return `<div class="source" style="border-left:2px solid ${color}">
    <div class="source-head">
      <span class="tag" style="color:${color}">${esc(CATEGORY_LABEL[f.category] || f.category)}</span>
      <span class="source-title">${esc(f.reason)}</span>
      <span class="xsmall dim nowrap">${fmtTime(f.created_at)}</span>
    </div>
    ${f.root_cause ? `<div class="source-snippet"><b class="dim">根因：</b>${esc(f.root_cause)}</div>` : ''}
    ${f.blockers ? `<details class="io"><summary>阻塞点</summary><pre class="out">${esc(f.blockers)}</pre></details>` : ''}
    ${f.next_steps ? `<details class="io"><summary>下一轮建议方向</summary><pre class="out">${esc(f.next_steps)}</pre></details>` : ''}
  </div>`;
}

function attemptBlock(a, expanded = false) {
  const steps = a.steps || a.path || [];
  // 一个想法一个会话；轮次归属想法，据此定位会话
  const ideaId = a.idea_id ?? a.ideaId;
  const sessionId = a.sessionId || (ideaId ? `zian-idea-${ideaId}` : null);
  return `<div class="attempt" data-attempt="${a.id}">
    <div class="attempt-head">
      <span class="attempt-seq">第 ${a.seq} 轮</span>
      ${pill(a.status, ATTEMPT_LABEL[a.status] || a.status)}
      <span class="small muted">${(a.approach || '').slice(0, 90)}${(a.approach || '').length > 90 ? '…' : ''}</span>
      <span class="spacer"></span>
      <span class="xsmall dim nowrap">${fmtDur(a.duration_ms)}</span>
      ${evChipHtml('sources', a.id, '⌕', '<b class="ev-n">–</b> 个来源', '本轮检索到的来源（从会话记录里抽）')}
      ${evChipHtml('artifacts', a.id, '❐', '查看所有产物 (<b class="ev-n">–</b>) ›', '本轮写出的文件（从会话记录里抽）')}
      <span class="dim xsmall nowrap">${fmtTime(a.started_at)}</span>
    </div>
    <div class="attempt-body" ${expanded ? '' : 'hidden'}>
      ${a.hypothesis ? `<dl class="kv"><dt>假设</dt><dd>${esc(a.hypothesis)}</dd></dl>` : ''}
      ${a.approach ? `<dl class="kv"><dt>方法路径</dt><dd>${esc(a.approach)}</dd></dl>` : ''}
      ${a.conclusion ? `<div class="kv-block"><div class="kv-label">结论</div>${mdConclusion(a.conclusion)}</div>` : ''}
      ${a.confidence != null ? `<dl class="kv"><dt>置信度</dt><dd>${(a.confidence * 100).toFixed(0)}%</dd></dl>` : ''}
      <div class="row" style="margin:12px 0 8px">
        <span class="xsmall dim">独立记录</span>
        ${a.run_id ? `<a class="xsmall" href="#/run/${a.run_id}">执行批次 #${a.run_id}</a>` : ''}
        ${ideaId ? `<a class="xsmall" href="#/idea/${ideaId}">想法 #${ideaId}</a>` : ''}
        ${sessionId ? `<a class="xsmall attempt-link" href="#/session/${encodeURIComponent(sessionId)}">查看该想法的 CodeBuddy 会话 →</a>` : ''}
      </div>
      ${steps.length ? `<div class="steps">${steps.map(stepHtml).join('')}</div>` : '<div class="dim small">正在加载步骤…</div>'}
    </div>
  </div>`;
}

function stepHtml(s) {
  const kind = s.type || 'note';
  const cls = `step s-${esc(s.status === 'ok' ? 'ok' : s.status || 'ok')}`;
  return `<div class="${cls}">
    <div class="step-top">
      <span class="step-type">${esc(STEP_LABEL[kind] || kind)}</span>
      <span class="step-title">${esc(s.title || '')}</span>
      ${s.duration_ms ? `<span class="step-dur">${fmtDur(s.duration_ms)}</span>` : ''}
      ${s.status && s.status !== 'ok' ? `<span class="tag" style="color:var(--bad)">${esc(s.status)}</span>` : ''}
    </div>
    ${s.detail ? `<div class="step-detail">${esc(s.detail)}</div>` : ''}
    ${s.output ? `<details class="io"><summary>查看输出 (${bytes((s.output || '').length)})</summary><pre class="out ${s.status === 'error' || s.status === 'blocked' ? 'err' : 'ok'}">${esc(s.output)}</pre></details>` : ''}
  </div>`;
}

function toggleAttempt(el) {
  const body = el.querySelector('.attempt-body');
  if (!body) return; // 结构不含正文容器时直接跳过，别崩整页
  const hidden = body.hasAttribute('hidden');
  if (hidden) {
    body.removeAttribute('hidden');
    if (body.dataset.loaded !== '1') loadAttemptDetail(el.dataset.attempt, body);
  } else body.setAttribute('hidden', '');
}

async function loadAttemptDetail(attemptId, container) {
  try {
    // 轮次详情（步骤/失败）与轮次证据（来源/产物）并行取
    const [d, ev] = await Promise.all([
      api(`/api/attempts/${attemptId}`),
      ensureEvidence(attemptId).catch(() => null),
    ]);
    container.dataset.loaded = '1';
    const head = container.querySelector('.kv')?.outerHTML || '';
    container.innerHTML = `
      ${head}
      <div class="steps">${(d.steps || []).map(stepHtml).join('')}</div>
      ${renderEvidenceLine(ev, attemptId)}
      ${renderExperimentBlock(d, ev, attemptId)}
      ${(d.failures || []).length ? `<div class="card-title" style="margin-top:16px">失败记录</div>${d.failures.map(failureBlock).join('')}` : ''}
    `;
    container.querySelectorAll('details[data-path]').forEach((el) => {
      el.addEventListener('toggle', () => loadArtifactInto(el));
    });
    fillChips(document);
  } catch (err) {
    container.innerHTML = `<div class="banner bad">加载失败：${esc(err.message)}</div>`;
  }
}

/** 取某个产物的内容（root 指明按 data 还是实验目录解析，由服务端校验越界） */
const artifactUrl = (attemptId, a) =>
  `/api/attempts/${attemptId}/file?root=${encodeURIComponent(a.root || 'data')}&path=${encodeURIComponent(a.path)}`;

/** 展开某个产物文件时再取内容（避免一次性把所有实验源码都拉下来） */
async function loadArtifactInto(el) {
  if (!el.open || el.dataset.loaded === '1') return;
  el.dataset.loaded = '1';
  // <details> 里不一定有 <pre>（结构变化时就会是 null），先兜一层再操作
  const pre = el.querySelector('pre');
  if (!pre) { el.dataset.loaded = '0'; return; }
  pre.textContent = '加载中…';
  try {
    const r = await api(artifactUrl(el.dataset.attempt, { root: el.dataset.root, path: el.dataset.path }));
    if (r.dataUrl) {
      // 图片预览：用 DOM 建节点，SVG 只经 <img>.src 加载，绝不把源码拼进 innerHTML
      const img = document.createElement('img');
      img.src = r.dataUrl;
      img.alt = el.dataset.path || '';
      img.style.maxWidth = '100%';
      img.style.borderRadius = 'var(--radius-sm)';
      img.style.border = '1px solid var(--line)';
      const meta = document.createElement('div');
      meta.className = 'xsmall dim';
      meta.style.marginTop = '6px';
      meta.textContent = `${el.dataset.path || ''} · ${bytes(r.bytes)}`;
      pre.replaceWith(img, meta);
      return;
    }
    pre.textContent = r.binary
      ? `（二进制文件 ${bytes(r.bytes)}，不做文本预览）`
      : (r.content || '（空文件）') + (r.truncated ? '\n\n……（内容过长，仅显示前 200KB）' : '');
  } catch (err) {
    pre.textContent = `读取失败：${err.message}`;
  }
}

/** 轮次正文里的一行证据摘要：来源/产物数量 + 归属说明 */
function renderEvidenceLine(ev, attemptId) {
  if (!ev) return '';
  const note = (ev.notes || []).length
    ? `<div class="drawer-note" style="margin-top:10px">${ev.notes.map(esc).join('<br>')}</div>`
    : '';
  return `<div class="row" style="margin-top:14px">
      <span class="xsmall dim">本轮证据</span>
      ${evChipHtml('sources', attemptId, '⌕', '<b class="ev-n">–</b> 个来源', '本轮检索到的来源')}
      ${evChipHtml('artifacts', attemptId, '❐', '查看所有产物 (<b class="ev-n">–</b>) ›', '本轮写出的文件')}
      <span class="xsmall dim">${esc(ATTR_LABEL[ev.attribution] || ev.attribution)}</span>
    </div>
    ${note}`;
}

function renderExperimentBlock(d, ev, attemptId) {
  const runs = (d.steps || []).filter((s) => s.type === 'run');
  // 文件清单优先用会话抽取结果（含会话真写过的文件）；没有证据时退回实验目录枚举
  const files = ev
    ? (ev.artifacts || []).filter((a) => a.exists)
    : (d.experimentFiles || []).map((f) => ({ path: `experiments/${f.dir}/${f.path}`, root: 'data', size: f.size }));
  if (!runs.length && !files.length) return '';
  return `<div class="card-title" style="margin-top:16px">实验与运行结果 <span class="hint">${runs.length} 次运行 · ${files.length} 个文件</span></div>
    ${runs.length ? runs.map((s) => `<div class="source">
      <div class="source-head"><span class="tag">$ ${esc((() => { try { return JSON.parse(s.input || '{}').command || ''; } catch { return ''; } })())}</span>
      <span class="spacer"></span><span class="xsmall" style="color:${s.status === 'ok' ? 'var(--ok)' : 'var(--bad)'}">${s.status === 'ok' ? '✓ 通过' : s.status === 'timeout' ? '超时' : '✗ 失败'} · ${fmtDur(s.duration_ms)}</span></div>
      <pre class="out ${s.status === 'ok' ? 'ok' : 'err'}">${esc(s.output || '(无输出)')}</pre>
    </div>`).join('') : ''}
    ${files.length ? `<div class="card-title" style="margin-top:12px">本轮写出的文件 <span class="hint">点开看内容</span></div>
      ${files.map((f) => `<details class="io" data-attempt="${esc(attemptId)}" data-root="${esc(f.root || 'data')}" data-path="${esc(f.path)}"><summary class="mono">${esc(f.path)} <span class="dim">(${bytes(f.size)})</span></summary><pre class="out">展开即加载…</pre></details>`).join('')}` : ''}`;
}

/* ========================= 轮次证据（来源 / 产物） ======================== */

/**
 * 说明：新引擎（CodeBuddy CLI）自己联网检索、自己写文件，
 * 这些过程不落数据库，只落在会话 transcript 里。
 * 所以这里展示的来源与产物，全部按「轮次时间窗」从会话记录里实时抽出来，只读、不改库。
 */

const SOURCE_PROVIDER_LABEL = { WebSearch: '搜索', WebFetch: '读网页' };

function evChipHtml(kind, attemptId, icon, labelHtml, title) {
  return `<button class="ev-chip" data-ev="${esc(kind)}" data-attempt="${esc(attemptId)}" title="${esc(title || '')}">${icon} ${labelHtml}</button>`;
}

/** 一个想法的全部轮次证据（一次请求覆盖所有轮，避免逐轮重复解析会话文件） */
async function loadIdeaEvidence(ideaId) {
  try {
    const d = await api(`/api/ideas/${ideaId}/evidence`);
    for (const r of d.rounds || []) state.evidence[r.attemptId] = r;
    return d;
  } catch { return null; }
}

/** 单轮证据（想法页之外的场景，例如执行详情页） */
async function ensureEvidence(attemptId) {
  if (state.evidence[attemptId]) return state.evidence[attemptId];
  const d = await api(`/api/attempts/${attemptId}/evidence`);
  state.evidence[attemptId] = d.round;
  return d.round;
}

/** 把缓存里的数量回填到页面上所有 chip（未取到的保持占位符） */
function fillChips(root = document) {
  root.querySelectorAll('.ev-chip').forEach((el) => {
    const ev = state.evidence[el.dataset.attempt];
    if (!ev) return;
    const n = el.dataset.ev === 'sources' ? ev.sources.length : ev.artifacts.length;
    const num = el.querySelector('.ev-n');
    if (num) num.textContent = String(n);
    el.classList.toggle('is-empty', n === 0);
  });
}

async function onEvChip(el) {
  const attemptId = el.dataset.attempt;
  let ev = state.evidence[attemptId];
  if (!ev) {
    try { ev = await ensureEvidence(attemptId); } catch (err) { toast(err.message, 'err'); return; }
    fillChips(document);
  }
  openDrawer(el.dataset.ev === 'artifacts' ? artifactsView(ev) : sourcesView(ev));
}

/* ------------------------------- 抽屉容器 -------------------------------- */

const drawer = { stack: [] };

function openDrawer(view) {
  drawer.stack = [view];
  paintDrawer();
  $('#drawer-root').classList.remove('hidden');
}

function pushDrawer(view) {
  drawer.stack.push(view);
  paintDrawer();
}

function backDrawer() {
  drawer.stack.pop();
  if (!drawer.stack.length) return closeDrawer();
  paintDrawer();
  return undefined;
}

function closeDrawer() {
  drawer.stack = [];
  $('#drawer-root').classList.add('hidden');
  $('#drawer-body').innerHTML = '';
}

function paintDrawer() {
  const view = drawer.stack[drawer.stack.length - 1];
  if (!view) return;
  $('.drawer-title').textContent = view.title || '证据';
  $('#drawer-back').classList.toggle('hidden', drawer.stack.length < 2);
  const body = $('#drawer-body');
  body.innerHTML = view.html;
  body.scrollTop = 0;
  view.mount?.(body);
}

const notesHtml = (ev) => ((ev.notes || []).length
  ? `<div class="drawer-note">${ev.notes.map(esc).join('<br>')}</div>` : '');

const evHeaderHtml = (ev) =>
  `<div class="xsmall dim" style="margin-bottom:10px">第 ${ev.seq} 轮 · 会话 <span class="mono">${esc(ev.sessionId)}</span>`
  + ` · ${esc(ATTR_LABEL[ev.attribution] || ev.attribution)}</div>`;

/* --------------------------------- 视图 ---------------------------------- */

function sourcesView(ev) {
  const list = ev.sources || [];
  const html = `
    ${evHeaderHtml(ev)}
    ${notesHtml(ev)}
    ${list.length ? list.map((s, i) => `
      <button class="drawer-item" data-src="${i}">
        <div class="drawer-item-top">
          <span class="tag">${esc(SOURCE_PROVIDER_LABEL[s.provider] || s.provider)}</span>
          <span class="drawer-item-title">${esc(s.title || s.url || '(无标题)')}</span>
        </div>
        ${s.url ? `<div class="drawer-item-sub">${esc(s.url)}</div>` : ''}
        ${s.snippet ? `<div class="drawer-item-snip">${esc(s.snippet)}</div>` : ''}
      </button>`).join('')
      : '<div class="empty"><span class="empty-mark">⌕</span>这一轮没有检索记录。</div>'}
  `;
  return {
    title: `本轮来源（${list.length}）`,
    html,
    mount: (body) => body.querySelectorAll('[data-src]').forEach((b) => b.addEventListener('click', () => {
      pushDrawer(sourceDetailView(list[Number(b.dataset.src)]));
    })),
  };
}

function sourceDetailView(s) {
  const html = `
    <dl class="drawer-kv">
      <dt>来源</dt><dd>${esc(SOURCE_PROVIDER_LABEL[s.provider] || s.provider)}</dd>
      ${s.query ? `<dt>检索词</dt><dd>${esc(s.query)}</dd>` : ''}
      ${s.at ? `<dt>时间</dt><dd>${esc(fmtTime(s.at))}</dd>` : ''}
      <dt>标题</dt><dd>${esc(s.title || '(无)')}</dd>
    </dl>
    ${s.url ? `<div class="drawer-actions"><a class="btn btn-sm" href="${esc(s.url)}" target="_blank" rel="noopener">↗ 打开原链接</a></div>
      <div class="drawer-item-sub" style="margin-bottom:14px">${esc(s.url)}</div>` : ''}
    <div class="drawer-sec">检索结果摘要</div>
    <div class="md-body">${s.snippet ? md(s.snippet) : '<span class="dim">（没有正文，只有链接）</span>'}</div>
  `;
  return { title: s.title || '来源详情', html };
}

function artifactsView(ev) {
  const list = ev.artifacts || [];
  const scopeLabel = { experiment: '实验目录', data: 'data 目录', external: '系统外，不可预览' };
  const html = `
    ${evHeaderHtml(ev)}
    ${notesHtml(ev)}
    ${list.length ? list.map((a, i) => `
      <button class="drawer-item" data-art="${i}"${a.readable && a.exists ? '' : ' disabled'}>
        <div class="drawer-item-top">
          <span class="tag">${esc(a.op === 'write' ? '写入' : '修改')}</span>
          <span class="drawer-item-title mono">${esc(a.path)}</span>
        </div>
        <div class="drawer-item-sub">${a.exists ? bytes(a.size) : '文件已不存在'} · ${esc(scopeLabel[a.scope] || a.scope)}${a.readable && a.exists ? ' · 点击预览' : ''}</div>
      </button>`).join('')
      : '<div class="empty"><span class="empty-mark">❐</span>这一轮没有写出文件。</div>'}
  `;
  return {
    title: `本轮产物（${list.length}）`,
    html,
    mount: (body) => body.querySelectorAll('[data-art]').forEach((b) => b.addEventListener('click', async () => {
      const a = list[Number(b.dataset.art)];
      try {
        const r = await api(artifactUrl(ev.attemptId, a));
        pushDrawer(fileView(a, r));
      } catch (err) { toast(err.message, 'err'); }
    })),
  };
}

function fileView(a, r) {
  const meta = (side) => `<div class="xsmall dim" style="margin-${side}:10px">${esc(a.path)} · ${bytes(r.bytes)}</div>`;
  // 图片：data URL 直接进 <img> 的 src（含 SVG），不经过 innerHTML
  if (r.dataUrl) {
    return {
      title: a.path,
      html: `<img src="${esc(r.dataUrl)}" alt="${esc(a.path)}" style="max-width:100%;border-radius:var(--radius-sm);border:1px solid var(--line)">${meta('top')}`,
    };
  }
  const body = r.binary
    ? `<div class="dim small">二进制文件 ${bytes(r.bytes)}，不做文本预览。</div>`
    : `<pre class="out">${esc(r.content || '（空文件）')}</pre>
       ${r.truncated ? '<div class="xsmall dim" style="margin-top:6px">内容过长，仅显示前 200KB。</div>' : ''}`;
  return {
    title: a.path,
    html: `${meta('bottom')}${body}`,
  };
}

/* ================================ sessions =============================== */

const SESSION_KIND_LABEL = {
  user: '用户输入', reasoning: '思考', tool: '工具调用', tool_result: '工具结果', assistant: '回答', other: '其他',
};

async function renderSessions(view) {
  const d = await api('/api/sessions');
  state.ideas = await api('/api/ideas').then((r) => r.ideas);
  renderNav();

  view.innerHTML = `
    <div class="card">
      <h3 class="card-title">CodeBuddy 会话 <span class="hint">一个想法对应一个会话，所有轮次都累积在同一会话里</span></h3>
      <div class="small muted">
        会话目录：<code class="mono xsmall">${esc(d.dir)}</code>
      </div>
      <div class="banner" style="margin:12px 0 0">
        <div class="small">探究由 <b>CodeBuddy CLI</b> 驱动。会话在这里回放：思考 → 工具调用 → 结果 → 结论。
        这些会话<b>不会</b>出现在 Workbuddy 桌面客户端的会话列表里（实测 GUI 只登记它自己创建的会话），
        所以本页就是它们的查看入口。</div>
      </div>
    </div>

    ${d.sessions.length ? d.sessions.map((s) => `
      <div class="idea" data-session="${esc(s.sessionId)}">
        <div class="idea-head">
          <span class="idea-title mono">${esc(s.sessionId)}</span>
          ${s.ideaStatus ? pill(s.ideaStatus) : '<span class="tag">非本系统</span>'}
        </div>
        ${s.ideaTitle ? `<div class="idea-body small">${esc(s.ideaTitle)}</div>` : ''}
        <div class="idea-meta">
          <span>${bytes(s.bytes)}</span>
          <span>最后活动 ${fmtTime(s.mtime)}</span>
          ${s.ideaId ? `<span>想法 #${s.ideaId}</span>` : ''}
        </div>
      </div>`).join('')
      : `<div class="empty"><span class="empty-mark">❯</span>还没有任何会话。<br /><br />
         点「立即运行探究」后，每个想法都会新建一个会话，然后就能在这里回放。</div>`}
  `;

  view.querySelectorAll('[data-session]').forEach((el) => {
    el.addEventListener('click', () => go(`#/session/${encodeURIComponent(el.dataset.session)}`));
  });
}

/** 渲染一个会话的完整回放 */
async function renderSession(view, sessionId) {
  if (!sessionId) { view.innerHTML = '<div class="empty">缺少会话 ID</div>'; return; }
  const d = await api(`/api/sessions/${encodeURIComponent(sessionId)}`);

  if (!d.exists) {
    view.innerHTML = `
      <div class="card">
        <div class="row" style="margin-bottom:8px">
          <span class="mono">${esc(sessionId)}</span>
          <span class="spacer"></span>
          <a class="btn btn-sm btn-ghost" href="#/sessions">← 返回会话列表</a>
        </div>
        <div class="banner warn" style="margin:0">
          <div>这个会话还没有建立（${esc(d.error || '记录不存在')}）。<br />
          <span class="small">${d.ideaId ? `点下面的按钮开始探究想法 #${d.ideaId}，会话会被创建。` : ''}</span></div>
        </div>
        ${d.ideaId ? `<div class="row" style="margin-top:14px">
          <button class="btn btn-primary btn-sm" id="run-idea">▶ 探究这个想法</button>
          <a class="btn btn-sm btn-ghost" href="#/idea/${d.ideaId}">打开想法 #${d.ideaId}</a>
        </div>` : ''}
      </div>`;
    $('#run-idea', view)?.addEventListener('click', () => triggerRun({ idea_ids: [d.ideaId] }));
    return;
  }

  const toolRows = d.tools.map((t) => `<span class="tag">${esc(t)} ×${d.toolsUsed[t]}</span>`).join('');

  view.innerHTML = `
    <div class="card">
      <div class="row" style="margin-bottom:10px">
        <span class="mono" style="font-size:15px">${esc(sessionId)}</span>
        ${d.ideaStatus ? pill(d.ideaStatus) : ''}
        <span class="spacer"></span>
        <a class="btn btn-sm btn-ghost" href="#/sessions">← 会话列表</a>
        ${d.ideaId ? `<a class="btn btn-sm" href="#/idea/${d.ideaId}">想法 #${d.ideaId}</a>` : ''}
      </div>
      ${d.ideaTitle ? `<div style="font-size:15px;font-weight:600;margin-bottom:10px">${esc(d.ideaTitle)}</div>` : ''}
      <div class="idea-meta" style="margin-bottom:10px">
        <span>${d.stats.total} 条目</span>
        <span>${d.stats.tool} 次工具调用</span>
        ${d.stats.toolFailures ? `<span style="color:var(--bad)">${d.stats.toolFailures} 次工具失败</span>` : ''}
        <span>${bytes(d.stats.bytes)}</span>
        ${d.startedAt ? `<span>${fmtTime(d.startedAt)} → ${fmtTime(d.endedAt)}</span>` : ''}
        ${d.models.map((m) => `<span class="tag">${esc(m)}</span>`).join('')}
      </div>
      <div class="row">${toolRows || '<span class="dim small">未使用工具</span>'}</div>
      <div class="xsmall dim mono" style="margin-top:10px">${esc(d.file)}</div>
    </div>

    <div class="card">
      <h3 class="card-title">结论 <span class="hint">会话最后一条回答（已渲染）</span></h3>
      ${mdConclusion(d.finalText)}
    </div>

    ${collapsible('full-session',
    '完整会话回放',
    `${d.stats.total} 条目 · 思考 ${d.stats.reasoning} · 工具 ${d.stats.tool} · 点击展开`,
    `<div class="steps">${d.entries.map(sessionEntryHtml).join('')}</div>`,
    { cls: 'collapse-lg' })}
  `;
}

/** 一条会话记录 */
function sessionEntryHtml(e) {
  const t = e.at ? e.at.slice(11, 19) : '';
  const label = SESSION_KIND_LABEL[e.kind] || e.kind;

  if (e.kind === 'user') {
    return `<div class="step s-note">
      <div class="step-top"><span class="step-type">${esc(label)}</span><span class="step-dur">${esc(t)}</span></div>
      <details class="io"><summary>本轮注入的完整 prompt（${bytes((e.text || '').length)}）</summary>
        <div class="md-body">${md(e.text)}</div></details>
    </div>`;
  }

  if (e.kind === 'reasoning') {
    // 思考内容直接展示（不折叠），CSS 限高，避免展开整段会话时页面过长
    return `<div class="step s-note">
      <div class="step-top"><span class="step-type">${esc(label)}</span><span class="step-dur">${esc(t)}</span>
        <span class="xsmall dim">${bytes((e.text || '').length)}</span></div>
      <div class="md-body reasoning-body">${md(e.text)}</div>
    </div>`;
  }

  if (e.kind === 'tool') {
    const args = (() => { try { return JSON.stringify(e.args, null, 2); } catch { return String(e.args); } })();
    return `<div class="step s-ok">
      <div class="step-top">
        <span class="step-type">${esc(label)}</span>
        <span class="step-title">${esc(e.name)}</span>
        <span class="step-dur">${esc(t)}</span>
        <span class="xsmall dim">${esc(toolArgsBrief(e.args))}</span>
      </div>
      <details class="io"><summary>调用参数</summary><pre class="out">${esc(args)}</pre></details>
    </div>`;
  }

  if (e.kind === 'tool_result') {
    const bad = e.status && e.status !== 'completed';
    const text = e.output || '';
    return `<div class="step s-${bad ? 'error' : 'ok'}">
      <div class="step-top">
        <span class="step-type">${esc(label)}</span>
        <span class="step-title">${esc(e.name)}</span>
        <span class="step-dur">${esc(t)}</span>
        ${bad ? `<span class="tag" style="color:var(--bad)">${esc(e.status)}</span>` : ''}
        <span class="xsmall dim">${bytes(text.length)}</span>
      </div>
      <details class="io" ${bad ? 'open' : ''}><summary>结果输出</summary>
        <pre class="out ${bad ? 'err' : 'ok'}">${esc(text.slice(0, 30000))}${text.length > 30000 ? '\n…(已截断)' : ''}</pre>
      </details>
    </div>`;
  }

  if (e.kind === 'assistant') {
    // 回答是结论载体，直接渲染 Markdown
    return `<div class="step s-ok">
      <div class="step-top">
        <span class="step-type">${esc(label)}</span>
        <span class="step-dur">${esc(t)}</span>
        ${e.model ? `<span class="tag">${esc(e.model)}</span>` : ''}
        ${e.usage ? `<span class="xsmall dim">tokens ${e.usage.prompt || '?'}→${e.usage.completion || '?'}</span>` : ''}
      </div>
      <div class="md-body">${md(e.text)}</div>
    </div>`;
  }

  return `<div class="step">
    <div class="step-top"><span class="step-type">${esc(e.type || 'other')}</span><span class="step-dur">${esc(t)}</span></div>
  </div>`;
}

/** 工具调用的一行摘要（让条目即使收起也能看出在干什么） */
function toolArgsBrief(args) {
  if (!args || typeof args !== 'object') return '';
  const key = ['command', 'file_path', 'path', 'query', 'pattern', 'url', 'prompt'].find((k) => args[k]);
  if (!key) return '';
  const v = String(args[key]).replace(/\s+/g, ' ');
  return `${key}: ${v.length > 70 ? `${v.slice(0, 70)}…` : v}`;
}



/* =================================== runs ================================ */

async function renderRuns(view) {
  const { runs } = await api('/api/runs?limit=50');
  view.innerHTML = `
    <h3 class="card-title">执行记录 <span class="hint">每次 agent 运行都留痕，可回放完整过程</span></h3>
    ${runs.length ? runs.map((r) => {
      const stats = (() => { try { return JSON.parse(r.stats || '{}'); } catch { return {}; } })();
      return `<div class="idea" data-run="${r.id}" style="cursor:pointer">
        <div class="idea-head">
          ${pill(r.status, { running: '进行中', done: '已完成', error: '异常', interrupted: '被中断' }[r.status] || r.status)}
          <span class="idea-title">#${r.id} 批次</span>
          <span class="tag">${esc(r.trigger)}</span>
        </div>
        ${r.summary ? `<div class="idea-body small">${esc(r.summary.slice(0, 400))}</div>` : ''}
        <div class="idea-meta">
          <span>开始 ${fmtTime(r.started_at)}</span>
          ${r.finished_at ? `<span>结束 ${fmtTime(r.finished_at)}</span>` : ''}
          ${stats.durationMs ? `<span>耗时 ${fmtDur(stats.durationMs)}</span>` : ''}
          ${stats.ideas ? `<span>处理 ${stats.ideas} 想法</span>` : ''}
          ${stats.solved ? `<span style="color:var(--ok)">已解决 ${stats.solved}</span>` : ''}
          ${stats.unsolved ? `<span style="color:var(--bad)">未解决 ${stats.unsolved}</span>` : ''}
          ${stats.sources ? `<span>来源 ${stats.sources}</span>` : ''}
          ${stats.experiments ? `<span>实验 ${stats.experiments}</span>` : ''}
        </div>
        ${r.error ? `<div class="small" style="color:var(--bad);margin-top:6px">${esc(r.error)}</div>` : ''}
      </div>`;
    }).join('') : '<div class="empty"><span class="empty-mark">⟳</span>还没有执行记录</div>'}
  `;
  view.querySelectorAll('[data-run]').forEach((el) => el.addEventListener('click', () => go(`#/run/${el.dataset.run}`)));
}

async function renderRunDetail(view, id) {
  const d = await api(`/api/runs/${id}`);
  const r = d.run;
  const stats = d.stats || {};
  view.innerHTML = `
    <div class="card">
      <div class="row" style="margin-bottom:8px">
        ${pill(r.status, { running: '进行中', done: '已完成', error: '异常', interrupted: '被中断' }[r.status] || r.status)}
        <span class="tag">${esc(r.trigger)}</span>
        <span class="xsmall dim">批次 #${r.id} · ${fmtTime(r.started_at)}${r.finished_at ? ` → ${fmtTime(r.finished_at)}` : ''}</span>
        <span class="spacer"></span>
        ${r.status === 'running' ? '<a class="btn btn-sm" href="#/current">查看实时过程</a>' : ''}
      </div>
      ${r.summary ? `<pre class="out">${esc(r.summary)}</pre>` : ''}
      ${r.error ? `<div class="banner bad" style="margin:12px 0 0">${esc(r.error)}</div>` : ''}
      <div class="grid grid-4" style="margin-top:14px">
        <div class="stat"><div class="stat-num">${stats.ideas || 0}</div><div class="stat-label">处理想法</div></div>
        <div class="stat"><div class="stat-num" style="color:var(--ok)">${stats.solved || 0}</div><div class="stat-label">已解决</div></div>
        <div class="stat"><div class="stat-num" style="color:var(--bad)">${stats.unsolved || 0}</div><div class="stat-label">未解决</div></div>
        <div class="stat"><div class="stat-num">${stats.sources || 0}</div><div class="stat-label">来源 / ${stats.experiments || 0} 实验</div></div>
      </div>
    </div>
    ${d.attempts.length ? d.attempts.map((a) => attemptBlock(a, true)).join('') : '<div class="dim small">该批次没有产生探究轮次。</div>'}
  `;
  for (const el of view.querySelectorAll('.attempt')) {
    el.querySelector('.attempt-head')?.addEventListener('click', () => toggleAttempt(el));
    loadAttemptDetail(el.dataset.attempt, el.querySelector('.attempt-body'));
  }
}

/* ================================ failures =============================== */

async function renderFailures(view) {
  const { failures } = await api('/api/failures?limit=200');
  const byCat = {};
  for (const f of failures) byCat[f.category] = (byCat[f.category] || 0) + 1;

  view.innerHTML = `
    <div class="card">
      <h3 class="card-title">失败路径与原因 <span class="hint">agent 未解决时写下的：卡在哪、为什么、下一步</span></h3>
      <div class="row">${Object.entries(byCat).map(([c, n]) => `<span class="pill" style="color:${CATEGORY_COLOR[c] || 'var(--fg-2)'}"><span class="dot" style="background:currentColor"></span>${esc(CATEGORY_LABEL[c] || c)} ${n}</span>`).join('') || '<span class="dim small">暂无</span>'}</div>
    </div>
    ${failures.length ? failures.map((f) => `<div class="card">
      <div class="row" style="margin-bottom:8px">
        <span class="tag" style="color:${CATEGORY_COLOR[f.category] || 'var(--fg-2)'}">${esc(CATEGORY_LABEL[f.category] || f.category)}</span>
        <a class="small" href="#/idea/${f.idea_id}">#${f.idea_id} ${esc(f.idea_title || '')}</a>
        <span class="spacer"></span>
        <span class="xsmall dim">${fmtTime(f.created_at)}</span>
      </div>
      <div style="margin-bottom:8px"><b>未解决原因：</b>${esc(f.reason)}</div>
      <dl class="kv">
        <dt>根因</dt><dd>${esc(f.root_cause)}</dd>
        ${f.blockers ? `<dt>阻塞点</dt><dd>${esc(f.blockers)}</dd>` : ''}
        ${f.next_steps ? `<dt>下一步</dt><dd>${esc(f.next_steps)}</dd>` : ''}
      </dl>
    </div>`).join('') : '<div class="empty"><span class="empty-mark">✓</span>没有失败记录</div>'}
  `;
}

/* ================================ settings =============================== */

async function renderSettings(view) {
  const [s, h, e, sess] = await Promise.all([
    api('/api/settings'),
    api('/api/health'),
    api('/api/engine').catch(() => ({ models: [], efforts: [], permissionModes: [], current: {} })),
    api('/api/sessions').catch(() => ({ dir: null })),
  ]);
  state.settings = s;
  state.sessionDir = sess.dir;
  view.innerHTML = `
    <div class="grid grid-2">
      <div class="card">
        <h3 class="card-title">探究参数</h3>
        <label class="field"><span>每次运行最多处理几个想法 (${s.maxIdeasPerRun})</span>
          <input class="input" type="number" id="set-ideas" value="${s.maxIdeasPerRun}" min="1" max="20" /></label>
        <label class="field"><span>GitHub Token（可选，${s.githubTokenSet ? '<span style="color:var(--ok)">已配置</span>' : '未配置 — 匿名调用 GitHub API 每小时仅 60 次'}）</span>
          <input class="input" type="password" id="set-gh" placeholder="ghp_… 留空则不改动" autocomplete="off" /></label>
        <div class="xsmall dim" style="margin:-6px 0 12px">限流时系统会自动改用仓库压缩包继续分析代码，但拿不到 star/描述等元信息。填 Token 可彻底避免限流。</div>
        <button class="btn btn-primary btn-sm" id="save-agent">保存参数</button>
      </div>

      <div class="card">
        <h3 class="card-title">探究引擎</h3>
        <dl class="kv">
          <dt>引擎</dt><dd>${h.engineReady ? '<span style="color:var(--ok)">' : '<span style="color:var(--bad)">'}${esc(h.engineLabel || h.engine || '')}${h.engineReady ? ' 已就绪' : ' 不可用'}</span></dd>
          <dt>说明</dt><dd class="small">${esc(h.engineDetail || '')}</dd>
          <dt>一个想法</dt><dd class="small">对应一个会话（<code class="mono">zian-idea-&lt;id&gt;</code>），可在「会话」页回放</dd>
          <dt>数据库</dt><dd class="mono small">${esc(h.db)}</dd>
          <dt>版本</dt><dd class="mono">v${esc(h.version)}</dd>
        </dl>
        <div class="xsmall dim" style="margin-top:8px">
          已按要求移除直连 DeepSeek API 的推理实现（原 <code class="mono">src/llm.js</code>），
          系统不再读取 <code class="mono">DEEPSEEK_API_KEY</code>；探究由 CodeBuddy 会话驱动。
        </div>
      </div>
    </div>

    <div class="card">
      <h3 class="card-title">会话参数 <span class="hint">翻译成 CodeBuddy 的启动参数，只影响本系统发起的会话，不改动你的全局 CodeBuddy 配置</span></h3>
      <div class="grid grid-2">
        <label class="field"><span>模型 <code class="mono xsmall">--model</code></span>
          <select class="select" id="set-model">
            ${e.models.map((m) => `<option value="${esc(m.id)}" ${e.current.model === m.id ? 'selected' : ''}>${esc(m.name)}${m.id ? ` (${esc(m.id)})` : ''}${m.note ? ` — ${esc(m.note)}` : ''}</option>`).join('')}
          </select></label>
        <label class="field"><span>推理强度 <code class="mono xsmall">--effort</code></span>
          <select class="select" id="set-effort">
            ${e.efforts.map((m) => `<option value="${esc(m.id)}" ${e.current.effort === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
          </select></label>
        <label class="field"><span>权限模式 <code class="mono xsmall">--permission-mode</code></span>
          <select class="select" id="set-perm">
            ${e.permissionModes.map((m) => `<option value="${esc(m.id)}" ${e.current.permissionMode === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
          </select></label>
        <label class="field"><span>上下文自动压缩 <code class="mono xsmall">--autocompact</code>（留空 = 用 CLI 默认压缩窗口，不等于关闭压缩；可填 auto 或 100k-1M 的 token 数）</span>
          <input class="input" id="set-autocompact" value="${esc(e.current.autocompact || '')}" placeholder="留空或 auto / 100k-1M" /></label>
        <label class="field"><span>主 agent <code class="mono xsmall">--agent</code>（留空=默认）</span>
          <input class="input" id="set-agent" value="${esc(e.current.agent || '')}" placeholder="留空 = 用 CodeBuddy 默认 agent" /></label>
        <label class="field"><span>兜底模型 <code class="mono xsmall">--fallback-model</code>（过载时切换）</span>
          <select class="select" id="set-fallback">
            ${e.models.map((m) => `<option value="${esc(m.id)}" ${e.current.fallbackModel === m.id ? 'selected' : ''}>${esc(m.name)}${m.id ? ` (${esc(m.id)})` : ''}</option>`).join('')}
          </select></label>
        <label class="field"><span>单想法探究时限（秒，0 = 不限制）</span>
          <input class="input" type="number" id="set-engine-timeout" value="${Math.round((e.current.timeoutMs || 0) / 1000)}" min="0" max="86400" /></label>
      </div>
      <div class="row" style="margin-top:4px">
        <button class="btn btn-primary btn-sm" id="save-engine">保存会话参数</button>
        <span class="xsmall dim">保存后**下一次**探究生效（已建会话的模型不会回改）。</span>
      </div>
      <div class="xsmall dim" style="margin-top:10px">
        当前会传给 CodeBuddy 的参数：
        <code class="mono">${esc((e.cliArgsPreview?.args || []).join(' ')) || '(仅默认)'}</code>
      </div>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <h3 class="card-title">Workbuddy 定时任务</h3>
        <div class="small" style="color:var(--fg-1)">
          用下面这个接口触发每日探究：<br />
          <pre class="out">POST http://127.0.0.1:8787/api/jobs/run
Content-Type: application/json

{ "trigger": "workbuddy-daily" }</pre>
          <div class="xsmall dim" style="margin-top:8px">
            异步触发立即返回 202；引擎未就绪时返回 <code class="mono">503</code>（含原因）；<br />
            只跑指定想法：<code class="mono">"idea_ids": [1,2]</code>；<br />
            查询状态：<code class="mono">GET /api/jobs/status</code>
          </div>
        </div>
      </div>
      <div class="card">
        <h3 class="card-title">会话 <span class="hint">一个想法一个会话</span></h3>
        <div class="small">当前项目会话目录：</div>
        <div class="xsmall mono dim" style="word-break:break-all;margin:4px 0 10px">${esc(state.sessionDir || '(未加载)')}</div>
        <div class="row">
          <a class="btn btn-sm" href="#/sessions">查看全部会话 →</a>
        </div>
        <div class="xsmall dim" style="margin-top:8px">
          会话记录落在 CodeBuddy 自己的数据目录，不在本项目数据库内；备份时需一并拷贝。
        </div>
      </div>
    </div>
  `;

  on('#save-agent', 'click', async () => {
    const body = {
      maxIdeasPerRun: Number(val('#set-ideas', view)),
    };
    const gh = val('#set-gh', view).trim();
    if (gh) body.githubToken = gh;
    await api('/api/settings', { method: 'PUT', body });
    toast('参数已保存', 'ok');
    render();
  }, view);

  on('#save-engine', 'click', async () => {
    const timeoutSec = Number(val('#set-engine-timeout', view)) || 0;
    await api('/api/settings', {
      method: 'PUT',
      body: {
        engine: {
          model: val('#set-model', view),
          effort: val('#set-effort', view),
          permissionMode: val('#set-perm', view),
          autocompact: val('#set-autocompact', view).trim(),
          agent: val('#set-agent', view).trim(),
          fallbackModel: val('#set-fallback', view),
        },
        engineTimeoutMs: timeoutSec > 0 ? timeoutSec * 1000 : 0,
      },
    });
    toast('会话参数已保存，下次探究生效', 'ok');
    render();
  }, view);
}

/* =============================== live / current ========================== */

async function renderCurrent(view) {
  const status = await api('/api/jobs/status');
  state.running = status.running;
  updateRunButton();

  if (!status.running && !state.liveEvents.length) {
    view.innerHTML = `<div class="empty"><span class="empty-mark">◎</span>当前没有正在运行的探究。<br /><br /><button class="btn btn-primary" id="start">▶ 立即运行探究</button></div>`;
    on('#start', 'click', () => triggerRun({}), view);
    return;
  }

  view.innerHTML = `
    <div class="card">
      <div class="row" style="margin-bottom:10px">
        ${status.running ? '<span class="spinner"></span><b>Agent 正在探究</b>' : '<b>上次运行的过程</b>'}
        <span class="spacer"></span>
        <span class="xsmall dim">批次 #${status.run?.id ?? (state.liveRun || '—')} · 触发方式 ${esc(status.run?.trigger || '—')}</span>
        <button class="btn btn-sm" id="clear">清空</button>
      </div>
      ${status.running ? '<div class="prog"><i></i></div>' : ''}
      <div class="live" id="live-box">${state.liveEvents.map(liveLine).join('') || '<div class="dim">等待事件…</div>'}</div>
    </div>
  `;
  on('#clear', 'click', () => { state.liveEvents = []; render(); }, view);
  scrollLive();
}

function liveLine(e) {
  const t = (e.at || '').slice(11, 19);
  const cls = { tool: 'live-tool', run_start: 'live-ok', run_end: 'live-ok', idea_start: 'live-think', attempt_start: 'live-think', attempt_end: 'live-ok', error: 'live-err', failure: 'live-err', agent_message: 'live-think' }[e.type] || 'live-think';
  const bodyByType = {
    tool: `${e.tool} ${e.queries ? JSON.stringify(e.queries) : e.url || e.command || ''}`,
    attempt_end: `${e.message}（${fmtDur(e.durationMs)}，来源 ${e.sources ?? 0}，实验 ${e.experiments ?? 0}）`,
  };
  const text = bodyByType[e.type] ?? e.message ?? '';
  if (e.type === 'token') return ''; // token 流太碎，不单独展示
  return `<div class="live-line"><span class="t">${esc(t)}</span><span class="${cls}">${esc(String(text).slice(0, 400))}</span></div>`;
}

function scrollLive() {
  const box = $('#live-box');
  if (box) box.scrollTop = box.scrollHeight;
}

/* ================================== SSE ================================== */

function connectStream() {
  if (state.sse) state.sse.close();
  const sse = new EventSource('/api/stream');
  state.sse = sse;

  sse.onmessage = () => {};
  const handle = (e) => {
    let data;
    try { data = JSON.parse(e.data); } catch { return; }
    onLiveEvent(data);
  };
  ['run_start', 'run_end', 'idea_start', 'attempt_start', 'attempt_end', 'tool', 'failure', 'error', 'warning', 'idea_updated', 'agent_message', 'token'].forEach((t) => sse.addEventListener(t, handle));
  sse.onopen = () => { if (!state.health) refreshHealth(); };
  sse.onerror = () => { /* EventSource 自动重连 */ };
}

async function onLiveEvent(e) {
  if (e.type === 'token') return;
  const wasRunning = state.running;
  if (e.type === 'run_start') { state.running = true; state.liveEvents = []; state.liveRun = e.runId; }
  if (e.type === 'run_end' || e.type === 'error') { state.running = false; }
  if (e.type === 'run_end') await refreshHealth();

  state.liveEvents.push(e);
  if (state.liveEvents.length > 400) state.liveEvents.splice(0, state.liveEvents.length - 400);

  updateRunButton();
  const box = $('#live-box');
  if (box && (e.type !== 'token')) {
    box.insertAdjacentHTML('beforeend', liveLine(e));
    scrollLive();
  }
  if (e.type === 'run_end' && wasRunning) {
    toast('探究任务完成，看板已更新', 'ok');
    await loadCoreState();
    if (['dashboard', 'ideas', 'runs', 'current', 'failures', 'sources'].includes(state.route.name)) render();
  }
  if (e.type === 'idea_updated' && state.route.name === 'ideas') {
    await loadCoreState();
    render();
  }
}

/* ------------------------------- 抽屉交互 -------------------------------- */

/**
 * 轮次证据的点击统一定义在捕获阶段：
 * 轮次头自己有一个「点哪都展开/收起」的监听，若在冒泡阶段处理，
 * 点 chip 会顺带把轮次折叠起来 —— 所以必须抢在它之前拦住。
 */
function wireDrawer() {
  document.addEventListener('click', (e) => {
    const chip = e.target.closest?.('.ev-chip');
    if (chip) {
      e.preventDefault();
      e.stopPropagation();
      onEvChip(chip);
      return;
    }
    if (e.target.closest?.('[data-drawer-close]')) {
      e.preventDefault();
      closeDrawer();
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || $('#drawer-root').classList.contains('hidden')) return;
    if (drawer.stack.length > 1) backDrawer(); else closeDrawer();
  });

  on('#drawer-back', 'click', backDrawer);
}

/* ================================ modals ================================= */
function openIdeaModal(idea = null) {
  const root = $('#modal-root');
  root.innerHTML = `
    <div class="modal-back">
      <div class="modal">
        <h3>${idea ? `编辑想法 #${idea.id}` : '新建想法'}</h3>
        <label class="field"><span>标题（一句话说清要探究什么）</span>
          <input class="input" id="m-title" value="${esc(idea?.title || '')}" placeholder="例如：Agent 长期记忆的写入时压缩方案是否可行" /></label>
        <label class="field"><span>详细描述（背景、关注点、你希望得到什么答案）</span>
          <textarea id="m-body" placeholder="写下你想探究的具体问题、约束条件、以及你认为重要的线索…">${esc(idea?.body || '')}</textarea></label>
        <div class="row">
          <label class="field" style="flex:1"><span>标签（逗号分隔）</span>
            <input class="input" id="m-tags" value="${esc(idea?.tags || '')}" placeholder="agent, memory" /></label>
          <label class="field" style="width:130px"><span>优先级</span>
            <select class="select" id="m-pri">
              <option value="1" ${idea?.priority === 1 ? 'selected' : ''}>高</option>
              <option value="2" ${!idea || idea?.priority === 2 ? 'selected' : ''}>中</option>
              <option value="3" ${idea?.priority === 3 ? 'selected' : ''}>低</option>
            </select></label>
        </div>
        <div class="modal-actions">
          <button class="btn btn-ghost" id="m-cancel">取消</button>
          <button class="btn btn-primary" id="m-save">${idea ? '保存' : '创建'}</button>
        </div>
      </div>
    </div>`;
  const close = () => { root.innerHTML = ''; };
  on('#m-cancel', 'click', close, root);
  on('.modal-back', 'click', (e) => { if (e.target.classList.contains('modal-back')) close(); }, root);
  on('#m-save', 'click', async () => {
    const payload = {
      title: val('#m-title', root).trim(),
      body: val('#m-body', root),
      tags: val('#m-tags', root).trim(),
      priority: Number(val('#m-pri', root)),
    };
    if (!payload.title) { toast('标题不能为空', 'err'); return; }
    try {
      if (idea) await api(`/api/ideas/${idea.id}`, { method: 'PUT', body: payload });
      else await api('/api/ideas', { method: 'POST', body: payload });
      close();
      toast(idea ? '已保存' : '已创建', 'ok');
      await loadCoreState();
      render();
    } catch (err) { toast(err.message, 'err'); }
  }, root);
  $('#m-title', root).focus();
}

/* ============================== 重启服务 ================================ */

/** 重启期间锁住按钮，避免连点（同时也防止"已有任务"的 409 被反复撞） */
function setRestartBusy(busy, text = '⟲ 重启') {
  const btn = $('#btn-restart');
  if (!btn) return;
  btn.disabled = busy;
  btn.innerHTML = busy ? '<span class="spinner"></span> 重启中…' : text;
}

/**
 * 等新实例起来。
 *
 * 判据不能只用"HTTP 通了"：重启期间旧进程还有可能应答（正在关但还没关完），
 * 只看连通性会在旧实例上"立刻成功"，页面一刷新又连回马上就要死的进程。
 * 所以拿 /api/health 的 `now` 跟发起重启的时刻比——必须是**重启之后**的应答才算数。
 */
async function waitForServerBack(startedAt, { timeoutMs = 60000, intervalMs = 700 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`/api/health?_=${Date.now()}`, { cache: 'no-store' });
      if (r.ok) {
        const d = await r.json();
        if (d && d.now && new Date(d.now).getTime() > startedAt) return d;
      }
    } catch { /* 服务还没起来，继续等 */ }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return null;
}

function openRestartModal() {
  const root = $('#modal-root');
  root.innerHTML = `
    <div class="modal-back">
      <div class="modal" style="max-width:520px">
        <h3>重启服务</h3>
        <div class="small" style="line-height:1.8;color:var(--fg-1)">
          将重启本机服务进程（由它派出新实例接管 <code>8787</code> 端口）：
          <ul style="margin:8px 0 0;padding-left:18px">
            <li>当前进程先退出，随后新实例启动（约 1–3 秒）</li>
            <li>页面会自动等待服务回来，然后刷新</li>
            <li>正在查看的实时过程会断开</li>
          </ul>
        </div>
        <div id="restart-warn" class="banner warn hidden" style="margin:14px 0 0"></div>
        <div class="modal-actions">
          <button class="btn btn-ghost" id="rs-cancel">取消</button>
          <button class="btn btn-danger" id="rs-go">重启</button>
        </div>
      </div>
    </div>`;
  const close = () => { root.innerHTML = ''; };
  on('#rs-cancel', 'click', close, root);
  on('.modal-back', 'click', (e) => { if (e.target.classList.contains('modal-back')) close(); }, root);
  on('#rs-go', 'click', () => { close(); doRestart({ force: false }); }, root);
}

async function doRestart({ force = false } = {}) {
  setRestartBusy(true);
  const startedAt = Date.now();
  let next = null;
  try {
    next = await api('/api/system/restart', { method: 'POST', body: { force } });
  } catch (err) {
    // 有任务在跑时服务端回 409 并说明原因：这里再确认一次，避免误伤正在跑的探究
    if (String(err.message).includes('正在运行')) {
      setRestartBusy(false);
      const ok = window.confirm(`${err.message}\n\n仍要重启吗？本轮探究会被中断，标记为「中断」。`);
      if (ok) return doRestart({ force: true });
      return;
    }
    setRestartBusy(false);
    toast(err.message, 'err');
    return;
  }

  const title = $('#page-title');
  if (title) title.textContent = '重启中…';
  toast(`正在重启（旧进程 ${next?.pid ?? '—'} → 新实例）…`, 'ok');

  const back = await waitForServerBack(startedAt);
  if (back) {
    toast('服务已重启，页面即将刷新', 'ok');
    setTimeout(() => location.reload(), 600);
    return;
  }
  setRestartBusy(false);
  if (title) title.textContent = '重启超时';
  toast('等了 60 秒仍未见新实例，请检查 data\\logs\\server.log 与 launcher.log', 'err');
}

/* ================================= actions =============================== */

async function triggerRun(body) {
  try {
    const r = await api('/api/jobs/run', { method: 'POST', body: { trigger: 'manual', ...body } });
    if (r.alreadyRunning || r.error) { toast(r.error || '已有任务在运行', 'err'); return; }
    state.running = true;
    state.liveEvents = [];
    updateRunButton();
    toast('探究任务已启动，可在「实时过程」查看', 'ok');
    go('#/current');
  } catch (err) {
    if (String(err.message).includes('已有任务')) { toast('已有任务在运行中', 'err'); go('#/current'); return; }
    toast(err.message, 'err');
  }
}

function wireRunButtons() {
  $('#btn-run2')?.addEventListener('click', () => triggerRun({}));
}

/* ================================= bootstrap ============================= */

async function refreshHealth() {
  try {
    state.health = await api('/api/health');
    if (state.health.jobRunning && !state.running) state.running = true;
  } catch { state.health = null; }
  refreshHealthLine();
  updateRunButton();
}

async function loadCoreState() {
  const [ideas, providers] = await Promise.all([
    api('/api/ideas').then((r) => r.ideas),
    api('/api/providers').then((r) => r.providers),
  ]);
  state.ideas = ideas;
  state.providers = providers;
}

async function boot() {
  await Promise.all([refreshHealth(), loadCoreState()]);
  wireDrawer();
  on('#btn-run', 'click', () => {
    const scope = val('#run-scope');
    if (scope === 'all_open') {
      const ids = state.ideas.filter((i) => i.status !== 'solved').map((i) => i.id);
      if (!ids.length) { toast('没有未解决的想法', 'err'); return; }
      triggerRun({ idea_ids: ids, max_ideas: 20 });
    } else triggerRun({});
  });
  connectStream();
  on('#btn-restart', 'click', openRestartModal);
  window.addEventListener('hashchange', render);
  setInterval(refreshHealth, 30000);
  await render();
}

document.addEventListener('DOMContentLoaded', boot);
