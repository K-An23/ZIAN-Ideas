'use strict';
const $ = (selector) => document.querySelector(selector);
const icons = {
  tune: 'M3 7h5m4 0h9M3 17h10m4 0h4M8 5h4v4H8zM13 15h4v4h-4z',
  papers: 'M3 8v12a1 1 0 0 0 1 1h12 M8 3h10l3 3v10a1 1 0 0 1-1 1H8z M11 8h6m-6 4h4',
  sunrise: 'M2 17h20M5 21h14M6 17a6 6 0 0 1 12 0M12 3v4M4 8l2 2m14-2-2 2M1 13h2m18 0h2',
  chart: 'M3 17l6-6 4 4 8-9m-6 0h6v6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
  keys: 'M2 5h20v14H2zM5.5 9h.3m3 0h.3m3 0h.3m3 0h.3m3 0h.1M6 12h.2m3 0h.2m3 0h.2m3 0h.2M8 15h8',
  star: 'M12 2.5l2.9 6 6.7 1-4.85 4.7 1.15 6.7-5.9-3.1-5.9 3.1 1.15-6.7-4.85-4.7 6.7-1z',
  inbox: 'M6 4h12l4 10v5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-5zM2 14h6l1.5 2h5l1.5-2h6',
  bookmark: 'M6 3.5Q12 2 18 3.5V21l-6-4-6 4Z',
  unread: 'M20 12v7H3V6h10M3 7l8.5 6L16 10M22 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  bulb: 'M9 18a4 4 0 0 0-1-3 7 7 0 1 1 8 0 4 4 0 0 0-1 3zM10 21h4',
  plus: 'M12 4v16M4 12h16',
  x: 'M6 6l12 12M18 6 6 18',
  right: 'M9 6l6 6-6 6',
  left: 'M15 6l-6 6 6 6',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  cloud: 'M6 18a4.5 4.5 0 0 1-1-8.9A7 7 0 0 1 18.5 9a4.5 4.5 0 0 1 .5 9M9 16l2 2 4-5',
  filter: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z',
  sort: 'M4 5h10M4 10h7M4 15h4m10-10v15m-4-4 4 4 4-4',
  check: 'M4 12l5 5L20 6',
  multi: 'M14 4H4v16h16V10M9 10l3 3 9-9',
  expand: 'M9 4H4v5M15 4h5v5M9 20H4v-5m11 5h5v-5',
  shrink: 'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5',
  out: 'M14 3h7v7M21 3 10 14M10 5H4v15h15v-6',
  copy: 'M8 8h12v13H8zM15 5V3H4v13h1',
  read: 'M3 5q5-1 9 2 4-3 9-2v14q-5-1-9 2-4-3-9-2zM12 7v14',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  side: 'M3 5h18v14H3zM9 5v14',
  note: 'M5 3h14v13l-5 5H5zM14 21v-5h5M8 8h8M8 12h5',
  spark: 'M10 3q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9M19 2v6m-3-3h6',
  edit: 'M5 15 17 3l4 4L9 19l-6 2zM14 6l4 4',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  font: 'M2 19 8 4l6 15M5 13h6M16 12c7-4 6 2 6 7m0-4c-9-1-7 7 0 3',
  tag: 'M3 3h9l10 10-9 9L3 12zM8 8h.3',
  minus: 'M4 12h16',
};
const esc = (s) =>
  String(s ?? '').replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c],
  );
const icon = (name, size = 18) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
const btn = (act, label, name = '', cls = '', data = '', disabled = false) =>
  `<button type="button" class="${cls}" data-act="${act}" data-id="${esc(data)}" ${disabled ? 'disabled' : ''} title="${esc(label)}" aria-label="${esc(label)}">${name ? icon(name) : ''}${cls.split(' ').includes('square') ? '' : esc(label)}</button>`;
const square = (a, label, i, id = '', cls = '', off = false) => btn(a, label, i, 'square ' + cls, id, off);
const fmt = (n) => n.toLocaleString('en-US');
const short = (d) => (!d ? '暂无归档' : `${+d.slice(5, 7)} 月 ${+d.slice(8)} 日`);
const kind = { new: '新稿', cross: '跨类', replace: '修订' };
const groups = ['cs.AI', 'cs.LG', 'cs.CL', 'cs.CV', 'cs.CR'];
const colors = ['#43886f', '#a17142', '#687cac', '#98668a', '#5b8597', '#9d7547'];
const initial = [
  ['机器遗忘', 'unlearning, concept erasure, machine forgetting'],
  [
    '机制可解释性',
    'mechanistic interpretability, activation patching, sparse autoencoder, sparse autoencoders',
  ],
  ['成员推断', 'membership inference, membership privacy'],
  ['模型评测', 'LLM benchmark task evaluation, coding benchmark, agent benchmark'],
  ['参数高效微调', 'parameter efficient fine tuning, LoRA'],
].map(([name, terms], i) => ({
  id: 't' + i,
  name,
  terms,
  mode: i === 3 ? 'words' : 'phrase',
  color: colors[i],
}));
const defaults = () => ({
  tab: 'papers',
  view: 'pick',
  filter: {},
  sort: 'recommended',
  search: '',
  size: 16,
  read: [],
  saved: [],
  notes: {},
  topics: initial,
  selected: '',
  day: '',
  folded: [],
  refinements: {},
});
const storageKey = 'zian.inbox.reader.v1';
let state = defaults(),
  persistent = true;
try {
  Object.assign(state, JSON.parse(localStorage.getItem(storageKey) || '{}'));
} catch {
  persistent = false;
}
const save = () => {
  try {
    localStorage.setItem(
      storageKey,
      JSON.stringify(state, (key, value) => (['ids', 'read', 'saved'].includes(key) ? undefined : value)),
    );
  } catch {
    persistent = false;
    notify('浏览器存储不可用，本次更改只在当前窗口有效');
  }
};
let papers, ideas, files, latest, success, imported, downloaded, guides, days, byId;
let shown = [],
  visible = 40,
  batch = false,
  selection = new Set(),
  activeTab = 'guide',
  focus = false,
  opened = false;
let undoAction,
  toastTimer,
  editId = '',
  targetIds = [];

const guide = (p) => p.guide;
const terms = (s) =>
  s
    .split(/[,，、;\n]/)
    .map((t) => t.trim())
    .filter(Boolean);
const normalize = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .trim();
const prepare = (s) => ' ' + normalize(s) + ' ';
function findTopic(t, source = papers) {
  const patterns = terms(t.terms).map(normalize).filter(Boolean);
  if (!patterns.length) return [];
  const hit = (text, q) => (/[\u3400-\u9fff]/u.test(q) ? text.includes(q) : text.includes(' ' + q + ' '));
  return source.filter((p) =>
    patterns.some((q) =>
      t.mode === 'phrase' ? hit(p.words, q) : q.split(' ').every((w) => hit(p.words, w)),
    ),
  );
}
function applyRefinements() {
  for (const p of papers) p.matches = p.initialMatches.slice();
  for (const i of ideas) {
    const terms = state.refinements[i.id];
    if (!terms) continue;
    const ids = new Set(findTopic({ terms, mode: 'phrase' }, i.base).map((p) => p.id));
    for (const p of i.base) if (!ids.has(p.id)) p.matches = p.matches.filter((id) => id !== i.id);
  }
}
function recalc() {
  for (const topic of state.topics) {
    topic.ids = new Set(findTopic(topic).map((p) => p.id));
  }
}
const topicBy = (id) => state.topics.find((t) => t.id === id);
const ideaBy = (id) => ideas.find((t) => 'i' + t.id === id);
const mainViews = {
  pick: ['优先阅读', 'spark'],
  match: ['主题匹配', 'inbox'],
  today: ['最新匹配', 'clock'],
  backfill: ['离线补收', 'download'],
  unread: ['匹配未读', 'unread'],
  saved: ['我的收藏', 'bookmark'],
  notes: ['阅读笔记', 'note'],
  all: ['全部归档', 'archive'],
};
function pool(view) {
  const t = topicBy(view),
    i = ideaBy(view);
  if (t) return papers.filter((p) => t.ids.has(p.id));
  if (i) return i.base.filter((p) => p.matches.includes(i.id));
  switch (view) {
    case 'pick':
      return guides.map((g) => byId.get(g[0]));
    case 'match':
      return papers.filter((p) => p.matches.length);
    case 'today':
      return papers.filter((p) => p.matches.length && p.day === latest && !p.backfill);
    case 'backfill':
      return papers.filter((p) => p.matches.length && p.backfill);
    case 'unread':
      return papers.filter((p) => p.matches.length && !state.read.includes(p.id));
    case 'saved':
      return state.saved.map((id) => byId.get(id)).filter(Boolean);
    case 'notes':
      return papers.filter((p) => state.notes[p.id]);
    default:
      return papers;
  }
}
function titleOf(id) {
  return mainViews[id]?.[0] || topicBy(id)?.name || ideaBy(id)?.title || '全部归档';
}
const isRead = (p) => state.read.includes(p.id);
const isSaved = (p) => state.saved.includes(p.id);
function query() {
  // Keep the nearest neighbour when a read or saved filter removes the active result.
  const previousIndex = shown.findIndex((p) => p.id === state.selected);
  const f = state.filter;
  const keywords = state.search
    .trim()
    .toLowerCase()
    .replace(/^arxiv:\s*/, '')
    .split(/\s+/)
    .filter(Boolean);
  shown = pool(state.view).filter(
    (p) =>
      (!f.kind || p.kind === f.kind) &&
      (!f.group || p.categories.includes(f.group)) &&
      (!f.day || p.day === f.day) &&
      (!f.unread || !isRead(p)) &&
      keywords.every((q) => p.searchable.includes(q) || state.notes[p.id]?.toLowerCase().includes(q)),
  );
  if (state.sort === 'date') shown.sort((a, b) => b.day.localeCompare(a.day) || b.id.localeCompare(a.id));
  if (state.sort === 'unread') shown.sort((a, b) => Number(isRead(a)) - Number(isRead(b)));
  if (state.sort === 'recommended') {
    // Curated order first. Remaining papers use title matches, then existing idea matches.
    const t = topicBy(state.view);
    const patterns = t ? terms(t.terms).map(normalize).filter(Boolean) : [];
    const score = (p) =>
      p.guide && p.recommended
        ? guides.length + 3 - p.rank
        : patterns.some((q) => p.head.includes(' ' + q + ' '))
          ? 2
          : p.matches.length
            ? 1
            : 0;
    shown.sort((a, b) => score(b) - score(a));
  }
  if (!shown.some((p) => p.id === state.selected)) {
    const fallback = Math.max(0, Math.min(previousIndex, shown.length - 1));
    state.selected = shown[fallback]?.id || '';
  }
  visible = Math.max(visible, shown.findIndex((p) => p.id === state.selected) + 10);
}
function notify(message, undo = null) {
  clearTimeout(toastTimer);
  undoAction = undo;
  const toast = $('#toast');
  toast.innerHTML = esc(message) + (undo ? btn('undo', '撤销') : '');
  toast.classList.add('show');
  toastTimer = setTimeout(() => toast.classList.remove('show'), undo ? 7500 : 3000);
}
function landscape() {
  const canvas = $('canvas');
  canvas.width = 840;
  canvas.height = 570;
  const c = canvas.getContext('2d');
  let seed = 461;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const sky = c.createLinearGradient(0, 0, 0, 570);
  ['#f1f4ed', '#f7eeda', '#f2d5ae', '#c4d7c1'].forEach((color, i) => sky.addColorStop(i / 3, color));
  c.fillStyle = sky;
  c.fillRect(0, 0, 840, 570);
  c.fillStyle = '#eeaf77';
  c.beginPath();
  c.arc(564, 189, 50, 0, 7);
  c.fill();
  const tree = (x, y, h) => {
    c.beginPath();
    c.moveTo(x, y - h);
    for (let i = 2; i <= 12; i++) {
      const w = h * i * 0.018;
      c.lineTo(x - w * (0.6 + rand() * 0.7), y - h + (i * h) / 12);
      c.lineTo(x - w * 0.36, y - h + ((i - 0.8) * h) / 12);
    }
    for (let i = 12; i > 1; i--) {
      c.lineTo(x + h * i * 0.016 * (0.65 + rand() * 0.7), y - h + (i * h) / 12);
      c.lineTo(x + h * i * 0.005, y - h + ((i - 1.8) * h) / 12);
    }
    c.fill();
  };
  const layers = [
    ['#bfc8ae', 0, [194, 201, 156, 222, 233, 253, 218, 250, 200, 192]],
    ['#93b4a0', 0, [138, 216, 228, 264, 258, 304, 283, 248, 229, 202]],
    ['#769e90', 7, [286, 274, 320, 355, 322, 301, 273, 285, 221, 189]],
    ['#527e6e', 19, [208, 245, 299, 324, 370, 383, 353, 343, 318, 344]],
    ['#396354', 38, [367, 385, 403, 432, 408, 380, 393, 341, 332, 256]],
    ['#204e43', 84, [334, 385, 450, 476, 483, 500, 481, 464, 427, 410]],
  ];
  for (const [color, trees, ys] of layers) {
    const grad = c.createLinearGradient(0, Math.min(...ys), 0, Math.max(...ys) + 80);
    grad.addColorStop(0, color);
    grad.addColorStop(1, '#dbe3cb');
    c.fillStyle = trees > 20 ? color : grad;
    let noise = 0;
    for (let x = 0; x < 840; x++) {
      const i = (x / 840) * 9,
        n = Math.floor(i);
      noise = noise * 0.95 + (rand() - 0.5) * 4;
      const y = ys[n] + (ys[n + 1] - ys[n]) * (i - n) + noise + 5 * Math.sin(x / 16);
      c.fillRect(x, Math.round(y), 1, 570);
      if (trees && rand() < 0.31) tree(x, y + 5, trees * (0.2 + rand()));
    }
  }
  c.strokeStyle = '#465c51';
  c.lineWidth = 3;
  for (const [x, y, r] of [
    [360, 139, 17],
    [304, 112, 12],
    [398, 103, 10],
  ]) {
    c.beginPath();
    c.moveTo(x - r, y - 4);
    c.quadraticCurveTo(x - 4, y - 3, x, y + 5);
    c.quadraticCurveTo(x + 3, y - 2, x + r, y - 6);
    c.stroke();
  }
  const pixels = c.getImageData(0, 0, 840, 570);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const tint = (rand() - 0.5) * 24;
    for (let j = 0; j < 3; j++) pixels.data[i + j] += tint;
  }
  c.putImageData(pixels, 0, 0);
}

function renderRail() {
  const heading = (id, label, tools = '') => `<div class="sectionLabel">
    <button class="fold" data-act="fold" data-id="${id}" aria-expanded="${!state.folded.includes(id)}">${label}${icon(state.folded.includes(id) ? 'right' : 'down', 13)}</button>${tools}</div>`;
  const group = (id, body) => (state.folded.includes(id) ? '' : body);
  const row = (id, mark, n, cls = '') =>
    `<button data-act="view" data-id="${id}" class="row ${cls} ${state.tab === 'papers' && state.view === id ? 'active' : ''}" title="${esc(titleOf(id))} · ${n} 篇">${mark}<span class="cut">${esc(titleOf(id))}</span><small>${fmt(n)}</small></button>`;
  $('#rail').innerHTML = `${heading('library', '资料库', square('closeSide', '收起侧栏', 'x', '', 'narrow'))}
    ${group(
      'library',
      Object.entries(mainViews)
        .filter(([id]) => id !== 'backfill' || pool(id).length)
        .map(([id, [, pic]]) => row(id, icon(pic), pool(id).length))
        .join(''),
    )}
    ${heading('topics', '研究方向', square('new', '新建研究方向', 'plus'))}
    ${group('topics', state.topics.map((t) => row(t.id, `<i class="dot" style="--dot:${colors.includes(t.color) ? t.color : colors[0]}"></i>`, t.ids.size)).join(''))}
    ${heading('ideas', '主题与想法', `<small>${short(latest)}匹配</small>`)}
    ${group('ideas', ideas.map((t) => row('i' + t.id, icon(t.note ? 'bulb' : 'chart', 16), pool('i' + t.id).filter((p) => p.day === latest).length, 'idea')).join(''))}`;
  const warn = syncState.error || syncState.archives.some((a) => !a.complete);
  $('#sync').classList.toggle('warn', !!warn);
  $('#sync').innerHTML =
    `${icon('cloud', 21)} <span>${syncState.busy ? '同步中…' : warn ? '检查归档' : latest ? '归档状态' : '等待归档'}<small>${esc(latest.replaceAll('-', '.'))} · ${files.filter((f) => f.day === latest).length}/5 类</small></span>${icon('right', 16)}`;
}
function header() {
  parent.paperDesk?.select(
    state.tab === 'topics' ? 'directions' : state.tab === 'papers' ? 'inbox' : 'brief',
    ideaBy(state.view)?.id,
  );
  $('#work').classList.toggle('other', state.tab !== 'papers');
  $('#work').classList.toggle('focus', focus);
  $('#work').classList.toggle('opened', opened);
  $('#other').hidden = state.tab === 'papers';
}
const sideButton = () => square('side', '打开侧栏', 'side', '', 'narrow');
const filterLabels = () =>
  Object.entries(state.filter)
    .filter(([, v]) => v)
    .map(([k, v]) =>
      btn(
        'clearOne',
        k === 'kind' ? kind[v] : k === 'day' ? short(v) : k === 'unread' ? '未读' : v,
        'x',
        'chip',
        k,
      ),
    )
    .join('');
function controls() {
  const t = topicBy(state.view),
    i = ideaBy(state.view);
  const badges = filterLabels();
  const clean = Object.keys(state.filter).length === 0 && !state.search;
  $('#controls').innerHTML =
    `<div class="line listHead">${sideButton()}<h2 class="cut" title="${esc(titleOf(state.view))}">${esc(titleOf(state.view))}</h2><span class="total">${fmt(shown.length)}</span><div class="push"></div>
    ${t ? square('edit', '编辑方向', 'edit', t.id) : i ? square('refine', '细化想法匹配', 'edit', i.id, state.refinements[i.id] ? 'tinted' : '') : ''}${square('filters', '筛选', 'filter', '', badges ? 'tinted' : '')}${square('sort', '排序', 'sort', '', state.sort === 'recommended' ? '' : 'tinted')}${square('batch', batch ? '退出批量管理' : '批量管理', 'multi', '', batch ? 'tinted' : '')}</div>
    <div class="searchbox">${icon('search', 17)}<input type="search" id="local" placeholder="搜索${state.view === 'all' ? '全部论文' : '当前列表'}" aria-label="搜索当前列表" value="${esc(state.search)}"></div>
    ${!batch ? commands() : ''}
    ${badges ? `<div class="line badges">${badges}</div>` : ''}
    ${clean && i ? `<button class="context cut" data-act="latest" title="查看 ${latest} 的匹配论文">${esc(i.query)}${state.refinements[i.id] ? ' · 已细化' : ''} · ${short(latest)}命中 ${shown.filter((p) => p.day === latest).length} 篇 ${icon('right', 12)}</button>` : ''}
    ${i && !batch ? `<div class="ai-bar">${i.note ? btn('note', '打开想法', 'note', '', i.id) : ''}${btn('timeline', '查看动态', 'chart', '', i.id)}</div>` : ''}
    ${batch ? `<div class="line batch">${square('recommend', '推荐所选论文', 'spark', '', '', !selection.size)} ${btn('selectAll', selection.size === shown.length ? '取消全选' : '全选')}<span>已选 ${selection.size}</span><div class="push"></div>${square('batchSave', '批量收藏', 'bookmark', '', '', !selection.size)}${square('batchRead', '批量已读', 'check', '', '', !selection.size)}${square('batchRIS', '导入 Zotero 或导出 RIS', 'download', '', '', !selection.size)}${square('batch', '退出批量管理', 'x')}</div>` : ''}`;
}
function subject(p) {
  const currentTopic = topicBy(state.view);
  if (currentTopic) return currentTopic.name;
  return (
    p.guide?.[1] ||
    state.topics.find((t) => t.ids.has(p.id))?.name ||
    ideaBy('i' + p.matches[0])?.title ||
    p.categories[0]
  );
}
function meta(p) {
  const tag = subject(p);
  const color = state.topics.find((t) => t.name === tag)?.color;
  return `<span class="subject cut" style="color:${colors.includes(color) ? color : tag === '模型专属测试' ? '#98668a' : '#58736d'}">${esc(tag)}</span><span class="sep">·</span><span>${kind[p.kind]}</span><time>${p.day.slice(5).replace('-', ' / ')}</time>`;
}
function paperRow(p) {
  return `<div class="paper ${state.selected === p.id ? 'chosen' : ''} ${isRead(p) ? 'seen' : ''}" data-paper="${p.id}">
    <button data-act="choose" data-id="${p.id}" class="preview" aria-pressed="${batch ? selection.has(p.id) : state.selected === p.id}" title="${esc(p.title)}">
    ${batch ? `<span class="box ${selection.has(p.id) ? 'yes' : ''}">${selection.has(p.id) ? icon('check', 13) : ''}</span>` : ''}
    <span class="paperTitle">${esc(p.title)}</span>
    <span class="secondary cut">${esc(state.view === 'notes' ? state.notes[p.id] : p.guide?.[2] || p.authors)}</span>
    <span class="line metadata">${meta(p)}</span></button>
    ${batch ? '' : square('save', isSaved(p) ? '取消收藏' : '收藏', 'bookmark', p.id, 'quick ' + (isSaved(p) ? 'marked' : ''))}
    </div>`;
}
function feed(reset = false) {
  const list = $('#feed');
  const y = reset ? 0 : list.scrollTop;
  list.classList.toggle('bulk', batch);
  list.innerHTML = shown.length
    ? shown.slice(0, visible).map(paperRow).join('') +
      (shown.length > visible
        ? btn('more', `再显示 ${Math.min(40, shown.length - visible)} 篇`, 'down', 'more')
        : `<small class="end">共 ${fmt(shown.length)} 篇</small>`)
    : `<div class="blank">${icon('inbox', 32)}<h3>这里暂时没有论文</h3>${state.search || filterLabels() ? btn('clear', '清除搜索与筛选', '', 'soft') : btn('view', '浏览全部归档', '', 'soft', 'all')}</div>`;
  list.scrollTop = y;
}
function reveal() {
  const selected = $('#feed .chosen');
  if (selected) selected.scrollIntoView({ block: 'nearest' });
}
const external = (p, pdf = false) =>
  `<a class="external" href="https://arxiv.org/${pdf ? 'pdf' : 'abs'}/${p.id}" target="_blank" rel="noopener noreferrer">${pdf ? 'PDF' : 'arXiv'} ${icon('out', 15)}</a>`;
function guideContent(p) {
  const g = guide(p);
  return `<section class="why"><h4>${icon('spark', 17)}推荐理由</h4><p>${esc(g[4])}</p></section>
    ${[5, 6, 7].map((index, i) => `<h3>${['研究问题', '方法与实验', '值得关注'][i]}</h3><p>${esc(g[index])}</p>`).join('')}
    <div class="line reference">${p.provider ? esc(p.provider) + ' · ' : ''}根据 arXiv 摘要整理 ${btn('evidence', '核对原句', 'right', 'link')}</div>`;
}
function original(p, highlight) {
  const start = highlight && p.guide ? p.abstract.indexOf(p.guide[8]) : -1;
  let text = esc(p.abstract);
  if (start < 0) {
    const topic = topicBy(state.view),
      idea = ideaBy(state.view);
    const raw = state.search || topic?.terms || state.refinements[idea?.id] || idea?.query || '';
    const keywords = terms(raw)
      .flatMap((word) => (topic?.mode === 'phrase' ? [word] : word.split(/\s+/)))
      .filter(Boolean);
    if (keywords.length) {
      const tokens = keywords
        .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .sort((a, b) => b.length - a.length);
      const pattern = new RegExp('(' + tokens.join('|') + ')', 'ig');
      text = p.abstract
        .split(pattern)
        .map((s, i) => (i % 2 ? '<mark>' + esc(s) + '</mark>' : esc(s)))
        .join('');
    }
  }
  if (start >= 0) {
    const after = p.abstract.slice(start);
    const stop = after.search(/\.(?=\s|$)/);
    const end = stop === -1 ? p.abstract.length : start + stop + 1;
    text =
      esc(p.abstract.slice(0, start)) +
      '<mark>' +
      esc(p.abstract.slice(start, end)) +
      '</mark>' +
      esc(p.abstract.slice(end));
  }
  return `<p class="original" lang="en">${text}</p>`;
}
function reader(reset = false, highlight = false) {
  const r = $('#reader');
  const p = byId.get(state.selected);
  if (!p) {
    focus = false;
    opened = false;
    header();
    r.innerHTML = `<div class="blank">${icon('read', 38)}<h3>选择一篇论文开始阅读</h3></div>`;
    return;
  }
  const scroll = reset ? 0 : $('#document')?.scrollTop || 0;
  const expanded = !reset && !!$('.authors details[open]');
  const idx = shown.indexOf(p),
    g = guide(p);
  const tab = activeTab === 'guide' && !g ? 'original' : activeTab;
  const title = tab === 'notes' ? '阅读笔记' : '论文';
  const links = p.matches.map((id) => ideaBy('i' + id)).filter(Boolean);
  const tags = state.topics.filter((t) => t.ids.has(p.id));
  const source = state.view.startsWith('i') ? ideaBy(state.view) : null;
  r.innerHTML = `<div class="line readerHead">
    ${square('back', '返回列表', 'left', '', 'mobile')}${square('prev', '上一篇', 'left', '', '', idx === 0)}
    <small>${idx + 1} / ${fmt(shown.length)}</small>${square('next', '下一篇', 'right', '', '', idx === shown.length - 1)}
    <div class="push"></div>${square('font', '阅读字号', 'font')}${square('copy', '复制引用', 'copy', p.id)}
    ${square('save', isSaved(p) ? '取消收藏' : '收藏', 'bookmark', p.id, isSaved(p) ? 'marked' : '')}
    ${square('focus', focus ? '退出专注阅读' : '专注阅读', focus ? 'shrink' : 'expand', '', 'desktop')}
    </div>
    <div id="document" tabindex="0" aria-label="${title}"><div class="sheet" style="--size:${state.size}px">
    <div class="line byline"><span>${p.categories.join(' · ')}</span><span>${kind[p.kind]}</span><time>${p.day.replaceAll('-', '.')}</time></div>
    <h1>${esc(p.title)}</h1>${g ? `<div class="zh">${esc(g[2]).replace('：', '：<wbr>')}</div>` : ''}
    <div class="authors">${p.authors.length > 145 ? `<details ${expanded ? 'open' : ''}><summary><span>${esc(p.authors.split(', ').slice(0, 3).join(', '))} 等 </span> <b>全部作者</b></summary>${esc(p.authors)}</details>` : esc(p.authors)}</div>
    <div class="tabs line" id="readingTabs">${[...(g ? [['guide', '中文导读']] : []), ['original', '原始摘要'], ['notes', '阅读笔记' + (state.notes[p.id] ? ' ·' : '')]].map(([v, label]) => btn('readTab', label, '', v === tab ? 'current' : '', v)).join('')}${btn('generate', g ? '重新生成' : '生成导读', 'spark', 'generate')}</div>
    <div class="prose">${tab === 'guide' ? guideContent(p) : tab === 'notes' ? `<textarea id="memo" aria-label="阅读笔记" placeholder="记下疑问、实验想法或值得复查的结论…">${esc(state.notes[p.id])}</textarea><small id="memoStatus">${persistent ? '仅保存在此浏览器' : '当前窗口临时保存'}</small>` : original(p, highlight)}</div>
    ${
      tags.length || links.length
        ? `<div class="related"><h4>关联方向与想法</h4><div class="line">
    ${[...tags.map((t) => btn('view', t.name, 'tag', 'chip', t.id)), ...links.map((i) => btn('view', i.title, 'bulb', 'chip', 'i' + i.id))].join('')}</div>
    ${source ? `<small>标题和摘要命中技术词 ${esc(source.query)}</small>` : ''}</div>`
        : ''
    }
    <small class="cite">arXiv:${p.id} · 归档于 ${p.day}</small></div></div>
    <footer class="line">${btn('read', isRead(p) ? '已读' : '标为已读', 'check', isRead(p) ? 'done' : '', p.id)}<div class="push"></div>${external(p)}${external(p, true)}${importButton(p.id)}</footer>`;
  $('#document').scrollTop = scroll;
  if (highlight) $('#document mark')?.scrollIntoView({ block: 'center' });
}

function renderOther() {
  const page = $('#other');
  if (!days.length) {
    page.innerHTML = `<div class="blank">${btn('archive', '查看归档并同步', 'cloud', 'soft')}</div>`;
    return;
  }
  if (state.tab === 'brief') {
    const day = days.includes(state.day) ? state.day : latest;
    const dayRows = papers.filter((p) => p.day === day);
    const picks = dayRows.filter((p) => p.guide && p.recommended).sort((a, b) => a.rank - b.rank);
    const matched = dayRows.filter((p) => p.matches.length);
    const index = days.indexOf(day);
    page.innerHTML = `<div class="edition"><div class="line">${sideButton()}<h2>每日速览</h2><div class="push"></div>
      ${square('day', '前一天', 'left', days[index + 1], '', index === days.length - 1)}
      <strong>${short(day)}</strong>${square('day', '后一天', 'right', days[index - 1], '', index === 0)}</div>
      <div class="summary">${[
        ['all', '归档论文', dayRows],
        ['match', '主题匹配', matched],
        ['pick', '优先阅读', picks],
      ]
        .map(
          ([id, label, rows]) =>
            `<button data-act="dayView" data-id="${id}"><b>${fmt(rows.length)}</b>${label}${icon('right', 16)}</button>`,
        )
        .join('')}</div>
      <h3>本期选读</h3>${picks.map((p) => `<button class="story" data-act="story" data-id="${p.id}"><small>${esc(p.guide[1])}　·　${kind[p.kind]}</small><h2>${esc(p.guide[3])}</h2><p>${esc(p.guide[4])}</p><div class="cut">${esc(p.title)}</div></button>`).join('') || '此日未整理导读'}
      <h3>关联主题与想法</h3>${ideas
        .filter((i) => matched.some((p) => p.matches.includes(i.id)))
        .map(
          (i) =>
            `<button data-act="dayView" data-id="i${i.id}" class="line simple">${icon('bulb')}<span class="cut">${esc(i.title)}</span><div class="push"></div>${matched.filter((p) => p.matches.includes(i.id)).length} 篇 ${icon('right')}</button>`,
        )
        .join('')}
      <small>按每篇论文最后一次归档的日期统计，同一篇可关联多个想法。</small></div>`;
  } else {
    const recent = days.slice(0, 3).reverse();
    page.style.setProperty('--days', recent.length);
    const rows = [
      ...state.topics,
      ...ideas.map((i) => ({
        id: 'i' + i.id,
        name: i.title,
        terms: i.query + (state.refinements[i.id] ? ' · ' + state.refinements[i.id] : ''),
      })),
    ];
    page.innerHTML = `<div class="edition tracker"><div class="line">${sideButton()}<h2>方向追踪</h2><div class="push"></div>${btn('new', '新建方向', 'plus', 'primary')}</div>
    <p>选择日期下的数字，查看当日匹配。每篇论文只计入它最近一次归档的日期。</p>
    ${['研究方向', '主题与想法']
      .map(
        (name, k) => `<div class="matrix"><div class="matrixRow top"><b>${name}</b>${recent
          .map((d) => `<span>${d.slice(5).replace('-', '/')}</span>`)
          .join('')}<span>合计</span><span></span></div>
    ${rows
      .filter((t) => k === Number(t.id.startsWith('i')))
      .map((t) => {
        const set = pool(t.id);
        return `<div class="matrixRow"><button data-act="view" data-id="${t.id}" title="${esc(t.name)} · ${esc(t.terms)}"><b class="cut">${esc(t.name)}</b><small class="cut">${esc(t.terms)}</small></button>
      ${recent
        .map((day) => {
          const n = set.filter((p) => p.day === day).length;
          return `<button data-act="cell" data-id="${t.id}|${day}" style="background:rgba(69,139,102,${Math.min(0.24, n * 0.014)})" ${n ? '' : 'disabled'}>${n}</button>`;
        })
        .join(
          '',
        )}${btn('view', String(set.length), '', '', t.id)}${k ? square('refine', '细化想法匹配', 'edit', t.id.slice(1)) : square('edit', '编辑方向', 'edit', t.id)}</div>`;
      })
      .join('')}</div>`,
      )
      .join('')}</div>`;
  }
}
function resetModes() {
  batch = false;
  selection.clear();
  focus = false;
  opened = false;
  visible = 40;
  activeTab = 'guide';
  document.body.classList.remove('sideOpen');
}
function render(reset = false) {
  header();
  renderRail();
  if (state.tab === 'papers') {
    query();
    controls();
    feed(reset);
    reader(reset);
  } else {
    renderOther();
    if (reset) $('#other').scrollTop = 0;
  }
  save();
}
function view(id, day = '', target = '', searchText = '') {
  resetModes();
  if (id === 'notes') activeTab = 'notes';
  const group = mainViews[id] ? 'library' : topicBy(id) ? 'topics' : 'ideas';
  state.folded = state.folded.filter((g) => g !== group);
  Object.assign(state, {
    view: id,
    tab: 'papers',
    filter: day ? { day } : {},
    search: searchText,
    selected: target,
    sort: 'recommended',
  });
  opened = !!target;
  render(true);
  $('#rail .active')?.scrollIntoView({ block: 'nearest' });
  if (target) reveal();
}
function choose(id) {
  if (batch) {
    if (selection.has(id)) selection.delete(id);
    else selection.add(id);
    controls();
    feed();
    return;
  }
  state.selected = id;
  opened = true;
  if (activeTab === 'notes' && state.view !== 'notes') activeTab = 'guide';
  header();
  if (shown.findIndex((p) => p.id === id) >= visible) {
    visible += 40;
    feed();
  }
  for (const row of document.querySelectorAll('.paper.chosen, .paper[data-paper="' + id + '"]')) {
    const current = row.dataset.paper === id;
    row.classList.toggle('chosen', current);
    row.querySelector('.preview')?.setAttribute('aria-pressed', String(current));
  }
  reader(true);
  save();
  reveal();
}
function step(n) {
  const p = shown[shown.findIndex((p) => p.id === state.selected) + n];
  if (p) choose(p.id);
}
async function mark(key, ids, add, allowUndo = true) {
  if (savingFlags || !ids.length) return;
  const changed = ids.filter((id) => state[key].includes(id) !== add);
  if (!changed.length) return notify('所选论文已经标记');
  savingFlags = true;
  try {
    await request({ action: 'mark', field: key, ids: changed, value: add });
  } catch (e) {
    notify(e.message);
    return;
  } finally {
    savingFlags = false;
  }
  const previous = state[key].slice(),
    oldId = state.selected;
  const target = new Set(ids);
  state[key] = add ? [...new Set([...ids, ...previous])] : previous.filter((id) => !target.has(id));
  selection.clear();
  batch = false;
  render();
  if (oldId !== state.selected || state.sort === 'unread') {
    reveal();
    reader(true);
  }
  const action = key === 'saved' ? (add ? '已收藏' : '已取消收藏') : add ? '已标为已读' : '已恢复未读';
  notify(`${changed.length} 篇${action}`, allowUndo ? () => mark(key, changed, !add, false) : null);
}
const modal = $('#dialog');
const close = () => modal.close();
function openDialog(title, html) {
  modal.innerHTML = `<div class="line modalHead"><h2 id="dialogTitle">${esc(title)}</h2><div class="push"></div>${square('close', '关闭', 'x')}</div>${html}`;
  modal.setAttribute('aria-labelledby', 'dialogTitle');
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
function archive() {
  const time = success ? new Date(success).toLocaleString('zh-CN', { hour12: false }) : '无记录';
  openDialog(
    '归档与同步',
    `<p>去重后 ${fmt(papers.length)} 篇，来自 ${fmt(files.reduce((s, f) => s + f.items, 0))} 条分类记录。下表按原始归档文件统计。</p>
    <table><thead><tr><th>日期</th>${groups.map((g) => `<th>${g}</th>`).join('')}</tr></thead><tbody>${days.map((d) => `<tr><td>${d.slice(5)}</td>${groups.map((g) => `<td>${files.find((f) => f.day === d && f.category === g)?.items ?? '缺失'}</td>`).join('')}</tr>`).join('')}</tbody></table>
    <p>上次同步 ${esc(time)}<br>当轮下载 ${downloaded || 0} 份文件，导入 ${imported || 0} 份归档。</p>
    <p class="ai-error">${esc(syncState.error || '')}${syncState.archives
      .filter((a) => !a.complete)
      .map((a) => esc(a.day + ' 缺少 ' + [...a.missing, ...a.pending].join('、')))
      .join('<br>')}</p>
    <div class="line actions">${btn('keys', '快捷键', 'keys')}<div class="push"></div>${btn('sync', syncState.busy ? '同步中…' : '立即同步', 'cloud', 'primary', '', syncState.busy)}</div>`,
  );
}
function filterDialog() {
  const options = (key, label, values) =>
    `<label>${label}<select id="${key}"><option value="">全部</option>${values.map(([id, title]) => `<option value="${id}" ${state.filter[key] === id ? 'selected' : ''}>${title}</option>`).join('')}</select></label>`;
  openDialog(
    '筛选当前列表',
    `<form id="filters">
  ${options(
    'day',
    '归档日期',
    days.map((d) => [d, d]),
  )}${options(
    'group',
    '学科分类',
    groups.map((g) => [g, g]),
  )}${options('kind', '公告类型', Object.entries(kind))}
  <label class="line"><input type="checkbox" id="onlyUnread" ${state.filter.unread ? 'checked' : ''}>只显示未读</label>
  <div class="line actions">${btn('resetFilter', '重置')}<div class="push"></div><button class="primary">应用筛选</button></div></form>`,
  );
  $('#filters').onsubmit = (e) => {
    e.preventDefault();
    const next = {};
    for (const key of ['day', 'group', 'kind']) if ($('#' + key).value) next[key] = $('#' + key).value;
    if ($('#onlyUnread').checked) next.unread = true;
    state.filter = next;
    applyList();
  };
}
function applyList() {
  close();
  selection.clear();
  visible = 40;
  state.selected = '';
  activeTab = 'guide';
  render(true);
}
function search() {
  openDialog(
    '搜索全部论文',
    `<div class="searchbox">${icon('search')}<input type="search" autofocus id="global" placeholder="标题、摘要、作者、arXiv ID 或笔记" aria-label="全库检索"></div><div id="hits"></div>`,
  );
  const input = $('#global');
  function update() {
    const q = input.value
      .trim()
      .toLowerCase()
      .replace(/^arxiv:\s*/, '');
    const results = q
      ? papers.filter((p) =>
          q
            .split(/\s+/)
            .every((t) => p.searchable.includes(t) || state.notes[p.id]?.toLowerCase().includes(t)),
        )
      : pool('pick');
    $('#hits').innerHTML =
      `<p>${q ? `找到 ${fmt(results.length)} 篇` : '优先阅读'}</p>` +
      results
        .slice(0, 7)
        .map(
          (p) =>
            `<button data-act="hit" data-id="${p.id}">${esc(p.title)}<small>${p.id} · ${p.day}</small></button>`,
        )
        .join('') +
      (q && results.length ? btn('results', `查看全部 ${fmt(results.length)} 篇`, 'right', 'link') : '');
  }
  input.oninput = update;
  input.focus();
  update();
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) $('#hits button')?.click();
  };
}
function refineIdea(id) {
  const idea = ideaBy('i' + id);
  const presets = [
    [/编程|程序员|写代码/i, 'coding, software engineering, programming'],
    [/产品技术|工作流/i, 'workflow, workflows, productivity, product design'],
    [
      /模型专属测|模型评测/i,
      'coding agent, coding agents, real-world, software, engineering, research tasks',
    ],
  ];
  const preset = presets.find(([re]) => re.test(idea.title))?.[1];
  openDialog(
    '细化想法匹配',
    `<form id="refine">
    <p>${esc(idea.title)}<br>原检索词 ${esc(idea.query)} · 共 ${idea.base.length} 篇</p>
    <label>在原有结果中保留以下任一短语<textarea id="refineWords" maxlength="500" placeholder="用逗号分隔多个英文短语，留空可恢复全部">${esc(state.refinements[id])}</textarea></label>
    ${preset ? btn('preset', '试用建议词', 'spark', 'link', preset) : ''}
    <small>仅细化当前浏览器里的论文列表，保留原技术词。</small>
    <div id="sample"></div>
    <div class="line actions">${btn('preset', '恢复全部')}<div class="push"></div><button class="primary">保存并查看</button></div></form>`,
  );
  const field = $('#refineWords');
  const preview = () => {
    const value = field.value.trim();
    const rows = value ? findTopic({ terms: value, mode: 'phrase' }, idea.base) : idea.base;
    $('#sample').innerHTML =
      `<b>保留 ${rows.length} 篇 · 筛去 ${idea.base.length - rows.length} 篇</b>` +
      rows
        .slice(0, 4)
        .map((p) => `<div class="cut" title="${esc(p.title)}">${esc(p.title)}</div>`)
        .join('');
  };
  field.oninput = preview;
  preview();
  field.focus();
  $('#refine').onsubmit = (e) => {
    e.preventDefault();
    const value = field.value.trim();
    const old = state.refinements[id];
    state.refinements[id] = value;
    applyRefinements();
    close();
    view('i' + id);
    notify(value ? '已细化想法匹配' : '已恢复全部匹配', () => {
      state.refinements[id] = old;
      applyRefinements();
      render(true);
    });
  };
}
function topicEditor(id) {
  editId = id;
  const t = topicBy(id);
  openDialog(
    t ? '编辑研究方向' : '新建研究方向',
    `<form id="editor"><label>方向名称<input id="topicName" required maxlength="40" value="${esc(t?.name)}" placeholder="例如 多模态遗忘"></label>
    <label>检索词组<textarea id="words" required maxlength="800" placeholder="machine unlearning, concept erasure">${esc(t?.terms)}</textarea></label>
    <small>用逗号或换行分隔，标题或摘要命中任一组即可。建议用英文检索原始摘要。</small>
    <label>组内匹配<select id="mode"><option value="phrase">连续短语</option><option value="words" ${t?.mode === 'words' ? 'selected' : ''}>所有单词都出现</option></select></label>
    <div id="sample"></div>
    <div class="line actions">${t ? btn('remove', '移除方向', '', 'danger', id) : ''}<div class="push"></div><button class="primary">保存并查看</button></div></form>`,
  );
  const readInput = () => ({
    name: $('#topicName').value.trim(),
    terms: $('#words').value.trim(),
    mode: $('#mode').value,
  });
  function preview() {
    const rows = findTopic(readInput());
    $('#sample').innerHTML = `<b>预览 · 匹配 ${fmt(rows.length)} 篇</b>${rows
      .slice(0, 3)
      .map((p) => `<div class="cut" title="${esc(p.title)}">${esc(p.title)}</div>`)
      .join('')}`;
  }
  const name = $('#topicName');
  name.oninput = () => name.setCustomValidity('');
  $('#words').oninput = () => {
    $('#words').setCustomValidity('');
    preview();
  };
  $('#mode').onchange = preview;
  preview();
  name.focus();
  $('#editor').onsubmit = (e) => {
    e.preventDefault();
    const obj = readInput();
    if (
      !obj.name ||
      state.topics.some((item) => item.id !== editId && item.name.toLowerCase() === obj.name.toLowerCase())
    ) {
      name.setCustomValidity('请填写未使用的方向名称');
      name.reportValidity();
      return;
    }
    if (!terms(obj.terms).some((term) => normalize(term))) {
      $('#words').setCustomValidity('请填写有效检索词');
      $('#words').reportValidity();
      return;
    }
    const next = t || { id: 't' + Date.now(), color: colors[state.topics.length % colors.length] };
    Object.assign(next, obj);
    if (!t) state.topics.push(next);
    next.ids = new Set(findTopic(next).map((p) => p.id));
    close();
    view(next.id);
  };
}
let syncState = {},
  jobs = {},
  lastJob,
  polling = false,
  savingFlags = false,
  loading = false;
const settings = () => ({
  provider: state.provider || 'codebuddy',
  model: state[state.provider === 'deepseek' ? 'deepseekModel' : 'codebuddyModel'] || '',
});
function currentImports() {
  return jobs.zotero?.items || [];
}
function importing() {
  return currentImports().some((item) => ['downloading', 'waiting'].includes(item.state));
}
async function request(body, url = '/api/papers') {
  const response = await fetch(
    url,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  );
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '请求失败');
  return data;
}
function commands() {
  const modelBusy = jobs.job?.state === 'running';
  const action = modelBusy ? (jobs.job.recommend ? '推荐处理中…' : '生成导读中…') : 'AI 推荐';
  const failed = jobs.job?.state === 'failed' || currentImports().some((t) => t.state === 'failed');
  return `<div class="ai-bar" id="paperCommands">${btn(modelBusy ? 'settings' : 'recommend', action, 'spark')}${btn('settings', importing() ? '导入中…' : failed ? '查看失败' : '模型与导入', 'tune', failed ? 'ai-error' : '')}${btn('archive', syncState.busy ? '同步中…' : '同步', 'cloud')}</div>`;
}
function modelFields() {
  const { provider } = settings();
  return `<label>论文模型<select id="provider">
    <option value="codebuddy" ${provider === 'codebuddy' ? 'selected' : ''}>CodeBuddy${jobs.providers.codebuddy ? '' : ' · 未安装'}</option>
    <option value="deepseek" ${provider === 'deepseek' ? 'selected' : ''}>DeepSeek${jobs.providers.deepseek ? '' : ' · 缺少 API Key'}</option>
    </select></label>
    <label>模型 ID<input maxlength="120" id="modelId" value="${esc(settings().model)}" placeholder="${esc(jobs.providers[provider + 'Model'] || '使用通道默认模型')}"></label>`;
}
function listenProvider() {
  $('#provider').onchange = (e) => {
    const key = e.target.value + 'Model';
    $('#modelId').value = state[key] || '';
    $('#modelId').placeholder = jobs.providers[key] || '使用通道默认模型';
  };
}
function saveModel() {
  const provider = $('#provider').value,
    model = $('#modelId').value.trim();
  if (!/^[\w./:@-]{0,120}$/.test(model)) throw Error('模型 ID 格式不正确');
  state.provider = provider;
  state[provider + 'Model'] = model;
  save();
}
function taskList() {
  const job = jobs.job;
  const ai = job
    ? `<div class="progress-item">${job.recommend ? '论文推荐' : '中文导读'} · ${esc(job.provider)} · ${job.state === 'running' ? '处理中' : job.state === 'done' ? '已完成' : '失败'}
    ${job.error ? `<small class="ai-error">${esc(job.error)}</small>` : ''}
    ${(job.results || []).map((id) => btn('jump', id, 'read', 'link', id)).join('')}</div>`
    : '';
  return (
    ai +
    currentImports()
      .map(
        (item) => `<div class="progress-item">
    <b>${esc(item.id)}</b> · ${esc(item.folder)}<small>${esc(item.detail)}</small>
    ${item.state === 'done' ? `<a class="external" href="zotero://select/library/items/${esc(item.item)}">在 Zotero 打开 ${icon('out', 14)}</a>` : item.state === 'failed' ? btn('retry', '重试', 'download', 'link', item.id) : ''}
    </div>`,
      )
      .join('')
  );
}
function preferences() {
  openDialog(
    '模型与导入',
    `${modelFields()}<p>仅在点击生成或推荐时调用模型，提交公开论文标题、摘要、学科和已匹配的公开技术词。</p>
    <label>Zotero 默认分类<input id="collection" maxlength="240" value="${esc(state.collection || 'ZIAN Ideas/论文待读')}"></label>
    <small>${jobs.zotero.available ? '已发现 Quick Import 队列，导入时请打开 Zotero' : '未发现 Quick Import 队列，请打开 Zotero 并启用插件'}</small>
    <div class="line actions">${btn('keys', '快捷键', 'keys')}<div class="push"></div>${btn('saveSettings', '保存设置', '', 'primary')}</div>
    <p class="ai-error" id="dialogError"></p><div id="taskList">${taskList()}</div>`,
  );
  listenProvider();
}
function recommend(single) {
  if (jobs.job?.state === 'running') return preferences();
  let candidates;
  if (single) candidates = [byId.get(state.selected)];
  else if (batch) candidates = [...selection].map((id) => byId.get(id));
  else {
    const source =
      state.view === 'pick' && !state.search && !filterLabels()
        ? papers.filter((p) => p.matches.length || state.topics.some((t) => t.ids.has(p.id)))
        : shown;
    candidates = source.filter((p) => !p.guide && !isRead(p)).slice(0, 12);
  }
  if (!candidates.length) return notify('没有待推荐的候选，可在列表批量勾选论文');
  if (candidates.length > 12) return notify('一次最多推荐 12 篇，请缩小选择范围');
  const ids = candidates.map((p) => p.id);
  openDialog(
    single ? '生成中文导读' : 'AI 论文推荐',
    `${modelFields()}
    <p>${single ? '根据原始摘要生成中文导读，核验成功后更新该篇导读。' : '从以下 ' + ids.length + ' 篇中选出最多 3 篇，生成中文导读并加入优先阅读。'}</p>
    <details><summary>候选论文 · ${ids.length}</summary>${candidates.map((p) => `<p>${esc(p.title)}</p>`).join('')}</details>
    <p>只发送论文标题、摘要、学科及已匹配的公开技术词。结果会缓存在工作台。</p>
    <div class="ai-error" id="dialogError"></div>
    <div class="line actions">${btn('close', '取消')}<div class="push"></div>${btn('runModel', '开始' + (single ? '生成' : '推荐'), 'spark', 'primary')}</div>`,
  );
  listenProvider();
  $('[data-act="runModel"]').onclick = async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      saveModel();
      const job = await request({ action: single ? 'guide' : 'recommend', ids, ...settings() });
      jobs.job = job;
      lastJob = job.started;
      close();
      batch = false;
      selection.clear();
      controls();
      feed();
      notify('已开始分析，可在「模型与导入」查看进度');
      poll();
    } catch (err) {
      if ($('#dialogError')) $('#dialogError').textContent = err.message;
      else notify(err.message);
    } finally {
      b.disabled = false;
    }
  };
}
function exportDialog(ids) {
  targetIds = ids;
  openDialog(
    '导入 Zotero',
    `<p>共 ${ids.length} 篇。Quick Import 将查重并导入 arXiv 原文 PDF。收到附件回执后才会显示已入库。</p>
    <label>分类路径<input id="collection" maxlength="240" value="${esc(state.collection || 'ZIAN Ideas/论文待读')}"></label>
    <p>${jobs.zotero.available ? '请保持 Zotero 打开，多级分类用 / 分隔。' : 'Quick Import 队列不可用，请打开 Zotero 并启用插件。'}每批最多 30 篇。</p>
    <div class="ai-error" id="dialogError"></div>
    <div class="line actions">${btn('download', '仅导出 RIS')}<div class="push"></div>${btn('send', '导入含 PDF', 'download', 'primary', '', ids.length > 30)}</div>`,
  );
}
async function sendImport(ids, folder) {
  jobs.zotero = await request({ action: 'zotero', ids, collection: folder });
  state.collection = folder;
  close();
  selection.clear();
  batch = false;
  render();
  notify('已提交，请在「模型与导入」查看回执');
  poll();
}
function importButton(id) {
  const item = currentImports().find((item) => item.id === id);
  if (item?.state === 'done')
    return `<a class="external done" href="zotero://select/library/items/${esc(item.item)}">${icon('check', 16)} PDF 已入库</a>`;
  if (item && item.state !== 'failed') return btn('settings', '导入中…', 'clock', '', id);
  return btn('ris', item ? '重试导入' : '导入 Zotero', 'download', 'primary', id);
}
async function poll() {
  if (polling) return;
  polling = true;
  try {
    const wasImporting = importing();
    jobs = await request();
    const job = jobs.job;
    if (job && job.started === lastJob && job.state !== 'running') {
      lastJob = null;
      if (job.state === 'done') {
        await loadLibrary(false);
        if (job.results.includes(state.selected) && activeTab !== 'notes') {
          activeTab = 'guide';
          reader(true);
        }
        notify(job.recommend ? '推荐已加入优先阅读' : '中文导读已生成');
      } else notify(job.error);
    }
    if (wasImporting && !importing()) {
      notify(
        currentImports().some((i) => i.state === 'failed')
          ? '有论文导入失败，请查看任务'
          : '已收到 Zotero PDF 回执',
      );
      if (activeTab !== 'notes') reader();
    }
    if ($('#taskList')) $('#taskList').innerHTML = taskList();
    const bar = $('#paperCommands');
    if (bar) bar.outerHTML = commands();
  } catch (e) {
    notify('任务状态更新失败，请重新打开模型与导入');
  } finally {
    polling = false;
    if (importing() || jobs.job?.state === 'running') setTimeout(poll, 3000);
  }
}
function navigate(section, id) {
  if (modal.open) close();
  if (section === 'inbox' && id && ideaBy('i' + id)) view('i' + id);
  else actions.tab(section === 'brief' ? 'brief' : section === 'directions' ? 'topics' : 'papers');
}
let activeLoad;
function loadLibrary(first) {
  if (loading) return activeLoad.then(() => loadLibrary(false));
  activeLoad = fetchLibrary(first);
  return activeLoad;
}
async function fetchLibrary(first) {
  loading = true;
  try {
    const data = await request(null, '/api/papers?cursor=');
    let page = data;
    const rows = [...data.papers];
    while (page.next) {
      page = await request(null, '/api/papers?cursor=' + encodeURIComponent(page.next));
      rows.push(...page.papers);
    }
    syncState = data.status;
    ({ files } = data);
    ({ success, imported, downloaded } = syncState);
    jobs = { job: data.job, providers: data.providers, zotero: data.zotero };
    papers = rows.sort((a, b) => b.day.localeCompare(a.day) || b.id.localeCompare(a.id));
    ideas = syncState.topics
      .map((t) => ({ ...t, note: !!parent.paperDesk?.hasNote(t.id) }))
      .sort((a, b) => Number(b.note) - Number(a.note));
    days = [...new Set(files.map((f) => f.day))];
    latest = days[0] || '';
    if (!days.includes(state.day) || state.lastDay !== latest) state.day = latest;
    state.lastDay = latest;
    byId = new Map(papers.map((p) => [p.id, p]));
    const picks = papers
      .filter((p) => p.guide && p.recommended)
      .sort((a, b) => b.updated - a.updated || a.priority - b.priority);
    guides = picks.map((p) => p.guide);
    picks.forEach((p, rank) => (p.rank = rank));
    state.read = [];
    state.saved = [];
    for (const p of papers) {
      if (p.read) state.read.push(p.id);
      if (p.saved) state.saved.push(p.id);
      p.head = prepare(p.title);
      p.words = p.head + prepare(p.abstract).slice(1);
      p.searchable = [p.title, p.id, p.authors, p.abstract, ...(p.guide || [])].join(' ').toLowerCase();
      p.initialMatches = p.matches;
      p.rank ??= guides.length;
    }
    for (const i of ideas) i.base = papers.filter((p) => p.matches.includes(i.id));
    applyRefinements();
    recalc();
    if (!Object.hasOwn(mainViews, state.view) && !topicBy(state.view) && !ideaBy(state.view))
      state.view = 'pick';
    if (first) {
      landscape();
      const [section, id] = location.hash.slice(1).split('/');
      window.paperTools = { search, archive, settings: preferences, navigate };
      navigate(section, id);
      if (data.job?.state === 'running') lastJob = data.job.started;
      if (importing() || lastJob) poll();
    } else if (document.activeElement?.id !== 'memo' && document.activeElement?.id !== 'local') render();
    else renderRail();
  } finally {
    loading = false;
  }
}
async function synchronize() {
  if (syncState.busy) return;
  close();
  syncState.busy = true;
  renderRail();
  controls();
  try {
    await request({ action: 'sync' }, '/api/inbox');
    notify('同步完成，正在更新论文列表');
  } catch (e) {
    notify(e.message);
  } finally {
    syncState.busy = false;
    await loadLibrary(false);
  }
}

function download() {
  const clean = (s) => s.replace(/[\r\n]+/g, ' ').trim();
  const entries = targetIds.map((id) => {
    const p = byId.get(id);
    return [
      'TY  - JOUR',
      'TI  - ' + clean(p.title),
      ...p.authors.split(/,\s+/).map((a) => 'AU  - ' + clean(a)),
      'JO  - arXiv',
      'PY  - ' +
        (Number(id.split('/').pop().slice(0, 2)) >= 91 ? '19' : '20') +
        id.split('/').pop().slice(0, 2),
      'AN  - arXiv:' + id,
      'UR  - https://arxiv.org/abs/' + id,
      'AB  - ' + clean(p.abstract),
      'ER  - ',
      '',
    ].join('\r\n');
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([entries.join('\r\n')], { type: 'application/x-research-info-systems;charset=utf-8' }),
  );
  link.download = `ZIAN-${targetIds.length === 1 ? targetIds[0] : targetIds.length + '-papers'}.ris`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 20000);
  close();
  selection.clear();
  batch = false;
  controls();
  feed();
  notify('已请求下载 RIS 文件');
}

function keyHelp() {
  openDialog(
    '键盘快捷键',
    `<div class="shortcuts">${[
      ['Ctrl K', '搜索全部论文'],
      ['/', '搜索当前列表'],
      ['↑  ↓', '切换论文'],
      ['S', '收藏或取消收藏'],
      ['R', '切换已读状态'],
      ['F', '专注阅读'],
      ['Esc', '返回或退出当前操作'],
      ['?', '查看快捷键'],
    ]
      .map(([k, s]) => `<div class="line"><span>${s}</span><kbd>${k}</kbd></div>`)
      .join('')}</div>`,
  );
}
const actions = {
  timeline: (id) => {
    parent.location.hash = 'topics/timeline/' + id;
  },
  note: (id) => parent.paperDesk?.note(Number(id)),
  jump: (id) => {
    close();
    view('all', '', id);
  },
  settings: preferences,
  generate: () => recommend(true),
  recommend: () => recommend(false),
  saveSettings: () => {
    saveModel();
    state.collection = $('#collection').value.trim();
    save();
    close();
    notify('已保存论文设置');
  },
  send: () => sendImport(targetIds, $('#collection').value.trim()),
  retry: (id) => sendImport([id], currentImports().find((item) => item.id === id).folder),
  sync: synchronize,
  tab: (id) => {
    resetModes();
    state.tab = id;
    render(true);
    if (id === 'papers') reveal();
  },
  side: () => document.body.classList.add('sideOpen'),
  closeSide: () => document.body.classList.remove('sideOpen'),
  view: (id) => view(id),
  day: (id) => {
    state.day = id;
    renderOther();
  },
  dayView: (id) => view(id, state.day || latest),
  cell: (key) => view(...key.split('|')),
  story: (id) => view('pick', state.day || latest, id),
  fold: (id) => {
    state.folded = state.folded.includes(id) ? state.folded.filter((x) => x !== id) : [...state.folded, id];
    renderRail();
    save();
  },
  archive,
  search,
  keys: keyHelp,
  close,
  filters: filterDialog,
  hit: (id) => {
    const q = $('#global').value.trim();
    close();
    view(q ? 'all' : 'pick', '', id, q);
  },
  results: () => {
    const q = $('#global').value;
    close();
    view('all', '', '', q);
  },
  sort: () =>
    openDialog(
      '排序方式',
      Object.entries({ recommended: '推荐顺序', date: '归档日期从新到旧', unread: '未读在前' })
        .map(([key, label]) => btn('order', label, state.sort === key ? 'check' : '', 'choice', key))
        .join(''),
    ),
  order: (id) => {
    state.sort = id;
    applyList();
  },
  latest: () => {
    state.filter = { day: latest };
    applyList();
  },
  resetFilter: () => {
    state.filter = {};
    applyList();
  },
  clearOne: (id) => {
    delete state.filter[id];
    applyList();
  },
  clear: () => {
    state.search = '';
    state.filter = {};
    applyList();
  },
  new: () => topicEditor(''),
  edit: topicEditor,
  refine: refineIdea,
  preset: (value) => {
    const field = $('#refineWords');
    field.value = value;
    field.oninput();
  },
  remove: (id) => {
    const prev = state.topics.slice();
    state.topics = state.topics.filter((t) => t.id !== id);
    close();
    if (state.view === id) state.view = 'pick';
    render(true);
    notify('已移除研究方向', () => {
      state.topics = prev;
      render();
    });
  },
  batch: () => {
    batch = !batch;
    selection.clear();
    controls();
    feed();
  },
  selectAll: () => {
    selection = new Set(selection.size === shown.length ? [] : shown.map((p) => p.id));
    controls();
    feed();
  },
  batchSave: () => mark('saved', [...selection], true),
  batchRead: () => mark('read', [...selection], true),
  batchRIS: () => exportDialog([...selection]),
  more: () => {
    visible += 40;
    feed();
  },
  choose,
  prev: () => step(-1),
  next: () => step(1),
  save: (id) => mark('saved', [id], !state.saved.includes(id)),
  read: (id) => mark('read', [id], !state.read.includes(id)),
  undo: () => {
    const undo = undoAction;
    undoAction = null;
    $('#toast').classList.remove('show');
    undo?.();
  },
  ris: (id) => exportDialog([id]),
  download,
  copy: async (id) => {
    const p = byId.get(id);
    const citation = `${p.authors}. ${p.title}. arXiv:${p.id}. https://arxiv.org/abs/${id}`;
    try {
      await navigator.clipboard.writeText(citation);
      notify('已复制引用');
    } catch {
      openDialog('复制引用', `<textarea readonly id="citation">${esc(citation)}</textarea>`);
      $('#citation').select();
    }
  },
  font: () =>
    openDialog(
      '阅读字号',
      [14, 16, 18, 20]
        .map((n) => btn('size', n + ' px', state.size === n ? 'check' : '', 'choice', n))
        .join(''),
    ),
  size: (n) => {
    state.size = Number(n);
    close();
    reader();
    save();
  },
  focus: () => {
    focus = !focus;
    header();
    if (!focus) reveal();
    reader();
  },
  back: () => {
    opened = false;
    focus = false;
    header();
    reveal();
  },
  readTab: (id) => {
    const deeper = $('#document').scrollTop > 90;
    activeTab = id;
    reader(true);
    if (deeper) $('#readingTabs').scrollIntoView({ block: 'start' });
    if (id === 'notes') $('#memo').focus();
  },
  evidence: () => {
    activeTab = 'original';
    reader(true, true);
  },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled || !Object.hasOwn(actions, b.dataset.act)) return;
  Promise.resolve()
    .then(() => actions[b.dataset.act](b.dataset.id))
    .catch((err) => {
      if (modal.open && $('#dialogError')) $('#dialogError').textContent = err.message;
      else notify(err.message);
    });
});
modal.addEventListener('click', (e) => {
  if (e.target !== modal) return;
  const r = modal.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
});
document.addEventListener('input', (e) => {
  const input = e.target;
  if (input.id === 'local') {
    state.search = input.value;
    state.selected = '';
    visible = 40;
    selection.clear();
    activeTab = 'guide';
    query();
    feed(true);
    reader(true);
    save();
    $('#controls .total').textContent = fmt(shown.length);
    if (batch) {
      $('.batch span').textContent = '已选 0';
      $('.batch [data-act="selectAll"]').textContent = '全选';
      for (const b of document.querySelectorAll('.batch .square:not(:last-child)')) b.disabled = true;
    }
    if ($('.context')) $('.context').hidden = !!input.value;
  }
  if (input.id === 'memo') {
    const tab = $('[data-act="readTab"][data-id="notes"]');
    tab.textContent = input.value.trim() ? '阅读笔记 ·' : '阅读笔记';
    if (state.view === 'notes') {
      const row = $('#feed .chosen .secondary');
      if (row) row.textContent = input.value;
    }
    if (input.value.trim()) state.notes[state.selected] = input.value;
    else delete state.notes[state.selected];
    save();
    renderRail();
    $('#memoStatus').textContent = persistent ? '已自动保存在此浏览器' : '本次更改仅在当前窗口有效';
  }
});
document.addEventListener('keydown', (e) => {
  if (e.isComposing || modal.open) return;
  const key = e.key.toLowerCase();
  if (key === 'escape') {
    if (document.body.classList.contains('sideOpen')) actions.closeSide();
    else if (e.target.matches('input,textarea')) e.target.blur();
    else if (focus) actions.focus();
    else if (batch) actions.batch();
    else if (opened) actions.back();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && key === 'k') {
    e.preventDefault();
    search();
    return;
  }
  if (e.target.matches('input,textarea,select') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (key === '?') {
    keyHelp();
    return;
  }
  if (state.tab !== 'papers' || batch || document.body.classList.contains('sideOpen')) return;
  if (key === '/' && !focus) {
    e.preventDefault();
    $('#local')?.focus();
    return;
  }
  if (!state.selected) return;
  const fn = {
    arrowdown: actions.next,
    arrowup: actions.prev,
    s: actions.save,
    r: actions.read,
    f: actions.focus,
  }[key];
  if (fn) {
    e.preventDefault();
    if (!e.repeat || key.startsWith('arrow')) fn(state.selected);
  }
});
$('#feed').addEventListener('scroll', (e) => {
  const list = e.target;
  if (shown.length > visible && list.scrollTop + list.clientHeight > list.scrollHeight - 350) {
    visible += 40;
    const end = $('#feed .more');
    if (end) {
      end.insertAdjacentHTML(
        'beforebegin',
        shown
          .slice(visible - 40, visible)
          .map(paperRow)
          .join(''),
      );
      if (visible >= shown.length) end.remove();
      else end.innerHTML = icon('down') + `再显示 ${Math.min(40, shown.length - visible)} 篇`;
    }
  }
});
// A background phone sync can complete while the reader is open. Leave an active edit alone.
async function checkArchive() {
  if (!loading && !document.hidden && !modal.open && !savingFlags && papers) {
    try {
      const info = await request(null, '/api/inbox?status=1');
      if (
        info.success !== syncState.success ||
        info.records !== syncState.records ||
        info.counts.total !== syncState.counts.total
      ) {
        if (!['memo', 'local'].includes(document.activeElement?.id) && !batch) await loadLibrary(false);
      } else if (info.busy !== syncState.busy || info.error !== syncState.error) {
        syncState = info;
        renderRail();
        const bar = $('#paperCommands');
        if (bar) bar.outerHTML = commands();
      }
    } catch {
      notify('同步状态读取失败，请检查工作台服务');
    }
  }
  setTimeout(checkArchive, syncState.busy ? 4000 : 60000);
}
loadLibrary(true)
  .then(() => setTimeout(checkArchive, syncState.busy ? 4000 : 60000))
  .catch((err) => {
    $('#controls').textContent = '论文加载失败 · ' + err.message;
    $('#controls').appendChild(
      Object.assign(document.createElement('button'), {
        textContent: '重试',
        onclick: () => location.reload(),
      }),
    );
  });
