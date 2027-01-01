'use strict';
const el = (id) => document.getElementById(id);
const esc = (s) => (window.ZianMarkdown ? window.ZianMarkdown.escapeHtml(s) : String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
const mdHtml = (s) => (window.ZianMarkdown ? window.ZianMarkdown.renderMarkdown(s) : `<p>${esc(s)}</p>`);

const pages = {
  projects: ['项目', '本地项目工作台', '在本地集中整理所有开发项目、Git 版本与待办事项，按需一键同步至个人 GitHub。'],
  ideas: ['想法', '灵感与构思笔记', '按标签浏览想法刊物，打开笔记即可阅读与编辑。'],
  topics: ['热点', '每日调研', '按日汇总热点进展和社区评论，离线后从上次成功调研处补查。'],
};

const FALLBACK_TAG_PALETTE = [
  { key: 'green', label: '森林绿', hex: '#1f7a53', soft: '#e3f3eb' },
  { key: 'blue', label: '湖青蓝', hex: '#1d6fa5', soft: '#e5f1fa' },
  { key: 'indigo', label: '靛青蓝', hex: '#4b50b8', soft: '#ececfa' },
  { key: 'amber', label: '暖琥珀', hex: '#b86b19', soft: '#fbf0df' },
  { key: 'plum', label: '烟粉紫', hex: '#8d4678', soft: '#f6eaf2' },
  { key: 'teal', label: '松石青', hex: '#16797d', soft: '#e2f3f3' },
  { key: 'coral', label: '陶土红', hex: '#b84a39', soft: '#faeae7' },
  { key: 'olive', label: '橄榄绿', hex: '#587828', soft: '#eef4e3' },
  { key: 'slate', label: '石板灰', hex: '#4d5e6d', soft: '#eaeff3' },
];

let page = 'projects';
let filter = '';
let state = {};
let generation = 0;
let readmeId = null;
let projectScroll = 0;

// 批量管理与撤销状态（用于项目与热点页）
let batchMode = false;
const selectedIds = new Set();
let bannerInfo = null; // { text, kind: 'ok'|'warn', undoLabel?, onUndo? }

// 未打开笔记时显示刊物，浏览顺序与编辑模式分别保存。
const notesUi = {
  currentNote: null,
  lastNoteRef: null,
  reader: null,
  ticket: 0,
  order: [],
  tag: '',
  query: '',
  sort: 'recent',
  batchMode: false,
  batchSelected: new Set(),
  shelfTop: 0,
  mode: 'live',
  titleDraft: '',
  renamePending: false,
  saving: null,
  edTheme: (() => { try { return localStorage.getItem('zian-ed-theme') || 'paper'; } catch { return 'paper'; } })(),
  edFont: (() => { try { return localStorage.getItem('zian-ed-font') || 'serif'; } catch { return 'serif'; } })(),
  edFontSize: (() => { try { const v = Number(localStorage.getItem('zian-ed-font-size')); return Number.isFinite(v) && v >= 14 && v <= 22 ? v : 16.5; } catch { return 16.5; } })(),
  edColor: (() => { try { return localStorage.getItem('zian-ed-color') || ''; } catch { return ''; } })(),
  asideTab: (() => { try { const v = localStorage.getItem('zian-aside-tab'); return v === 'marks' || v === 'outline' ? v : 'outline'; } catch { return 'outline'; } })(),
  asideSearchOpen: false,
  asideQuery: '',
  scrollByNote: (() => {
    try {
      const raw = JSON.parse(localStorage.getItem('zian-note-scrolls') || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch { return {}; }
  })(),
  dirty: false,
  saveStatus: '已自动保存',
  saveTimer: null,
};

let activeFloatingMenu = null;

function node(parent, tag, text = '', cls = '') {
  const child = document.createElement(tag);
  if (text !== '' && text !== null && text !== undefined) child.textContent = text;
  if (cls) child.className = cls;
  parent.append(child);
  return child;
}

function button(parent, text, fn, cls = '') {
  const b = node(parent, 'button', text, cls);
  b.type = 'button';
  b.onclick = async (ev) => {
    ev.stopPropagation();
    b.disabled = true;
    try { await fn(b, ev); } catch (e) { el('error').textContent = e.message || String(e); }
    finally { b.disabled = false; }
  };
  return b;
}

function link(parent, text, url, cls = '') {
  if (!/^https?:\/\//i.test(url)) return null;
  const a = node(parent, 'a', text, cls);
  a.href = url;
  a.target = '_blank';
  a.rel = 'noreferrer';
  a.onclick = (e) => e.stopPropagation();
  return a;
}

const when = (stamp) => {
  if (!stamp) return '';
  const d = new Date(stamp);
  return Number.isNaN(d.getTime()) ? String(stamp) : d.toLocaleString('zh-CN', { hour12: false });
};

async function api(url, method = 'GET', body) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body !== undefined) opts.body = JSON.stringify(body);
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) throw Error(data.error || `请求失败 (${res.status})`);
  return data;
}

async function action(data, autoRefresh = true) {
  const out = await api('/api/desk', 'POST', data);
  if (out.deskState) {
    state = { ...state, ...out.deskState };
  }
  if (out.noteTree) {
    state = { ...state, noteTree: out.noteTree };
  }
  if (autoRefresh) {
    if (!out.deskState && !out.noteTree) await refresh();
    else {
      el('error').textContent = '';
      render();
    }
  }
  return out;
}

let bannerTimer;
function showBanner(text, kind = 'ok', undoLabel = '', onUndo = null) {
  clearTimeout(bannerTimer);
  const info = bannerInfo = { text, kind, undoLabel, onUndo };
  bannerTimer = setTimeout(() => {
    if (bannerInfo !== info) return;
    const bar = el('banner-slot')?.firstElementChild;
    const finish = () => {
      if (bannerInfo === info) { bannerInfo = null; renderBanner(); }
    };
    if (!bar?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return finish();
    bar.animate([{opacity:1}, {opacity:0, transform:'translateY(-12px)'}],
      {duration:240, easing:'ease-out', fill:'forwards'}).finished.then(finish, finish);
  }, onUndo ? 12000 : kind === 'ok' ? 4200 : 8000);
  renderBanner();
}

function renderBanner() {
  const slot = el('banner-slot');
  if (!slot) return;
  slot.replaceChildren();
  if (!bannerInfo) return;
  const bar = node(slot, 'div', '', `notice-bar ${bannerInfo.kind === 'ok' ? 'ok' : ''}`);
  node(bar, 'span', bannerInfo.text);
  const right = node(bar, 'div', '', 'line push');
  if (bannerInfo.undoLabel && bannerInfo.onUndo) {
    button(right, bannerInfo.undoLabel, async () => {
      const fn = bannerInfo.onUndo;
      bannerInfo = null;
      renderBanner();
      await fn();
    }, 'primary');
  }
  bar.setAttribute('role', 'status');
}

function exitBatchMode() {
  batchMode = false;
  selectedIds.clear();
  const btn = el('batch-btn');
  if (btn) {
    btn.textContent = '批量管理';
    btn.classList.remove('primary');
    btn.classList.add('soft');
  }
}

function drawer(title, kicker = '详情面板') {
  const k = el('drawer-kicker');
  if (k) k.textContent = kicker;
  const box = el('detail');
  box.replaceChildren();
  node(box, 'h2', title);
  if (!el('drawer').open) el('drawer').showModal();
  return box;
}

function openModal(title, subtitle = '') {
  el('caption').textContent = title;
  const sub = el('subcaption');
  if (sub) sub.textContent = subtitle;
  el('invalid').textContent = '';
  el('save').hidden = false;
  el('save').textContent = '保存';
  const box = el('fields');
  box.replaceChildren();
  return box;
}

function confirmDialog({ title = '确认操作', message = '', confirmText = '确认', cancelText = '取消', danger = false } = {}) {
  const dialog = el('confirm-dialog');
  if (!dialog || typeof dialog.showModal !== 'function' || document.querySelector('dialog[open]')) {
    return Promise.resolve(confirm(message));
  }
  const titleEl = el('confirm-title');
  const msgEl = el('confirm-message');
  const okBtn = el('confirm-ok');
  const cancelBtn = el('confirm-cancel');
  if (titleEl) titleEl.textContent = title;
  if (msgEl) msgEl.textContent = message;
  if (okBtn) {
    okBtn.textContent = confirmText;
    okBtn.className = danger ? 'danger-solid' : 'primary';
  }
  if (cancelBtn) cancelBtn.textContent = cancelText;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      dialog.oncancel = null;
      dialog.onclose = null;
      dialog.onclick = null;
      if (okBtn) okBtn.onclick = null;
      if (cancelBtn) cancelBtn.onclick = null;
      if (dialog.open) dialog.close();
      resolve(result);
    };
    if (okBtn) okBtn.onclick = () => finish(true);
    if (cancelBtn) cancelBtn.onclick = () => finish(false);
    dialog.oncancel = (ev) => { ev.preventDefault(); finish(false); };
    dialog.onclose = () => finish(false);
    dialog.onclick = (ev) => { if (ev.target === dialog) finish(false); };
    dialog.showModal();
    cancelBtn?.focus();
  });
}

/* ========================= 项目：待办与版本历史抽屉 ========================= */

function plans(id) {
  const p = (state.projects || []).find((x) => x.id === id);
  if (!p) return;
  const box = drawer(p.title, '项目待办与版本记录');
  if (p.location) node(box, 'div', p.location, 'path-line');

  const todoSec = node(box, 'section', '');
  const pendingCount = (p.plans || []).filter((x) => !x.done).length;
  const head = node(todoSec, 'div', '', 'line');
  node(head, 'strong', `待办清单（未完成 ${pendingCount} / 共 ${p.plans.length}）`);

  const addRow = node(todoSec, 'div', '', 'import-path-row');
  const input = node(addRow, 'input', '');
  input.placeholder = '输入下一步待办事项，按回车添加…';
  input.style.fontFamily = 'var(--font-sans)';
  const submitPlan = async () => {
    if (!input.value.trim()) return;
    await action({ action: 'plan', id, body: input.value.trim() });
    plans(id);
  };
  input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submitPlan(); } };
  button(addRow, '＋ 添加待办', submitPlan, 'primary');

  if (!p.plans.length) {
    node(todoSec, 'p', '当前没有待办事项。', 'sub');
  } else {
    const listWrap = node(todoSec, 'div', '');
    listWrap.style.marginTop = '12px';
    for (const task of p.plans) {
      const row = node(listWrap, 'div', '', 'line');
      row.style.padding = '7px 10px';
      row.style.borderRadius = '10px';
      row.style.background = task.done ? 'transparent' : 'var(--surface-soft)';
      row.style.marginBottom = '6px';
      button(row, task.done ? '✓ 已完成' : '☐ 待完成', async () => {
        await action({ action: 'finish', id, plan: task.id });
        plans(id);
      }, task.done ? 'ghost' : 'soft');
      const txt = node(row, task.done ? 's' : 'span', task.body);
      txt.style.flex = '1';
      button(row, '删除', async () => {
        await action({ action: 'removePlan', id, plan: task.id });
        plans(id);
      }, 'ghost');
    }
  }

  const verSec = node(box, 'section', '');
  node(verSec, 'strong', '版本与同步轨迹');
  const verMeta = node(verSec, 'div', '', 'line');
  verMeta.style.marginTop = '8px';
  if (p.local || p.version) node(verMeta, 'span', `本地版本 ${p.local || p.version}`, 'pill');
  if (p.gitSyncState === 'ahead') node(verMeta, 'span', '本地有新提交待推送', 'pill warm');
  else if (p.gitSyncState === 'synced') node(verMeta, 'span', 'Git 代码已同步远端', 'pill');
  else if (p.hasGit) node(verMeta, 'span', '仅本地 Git', 'pill muted');
  if (p.release) {
    node(verMeta, 'span', p.releaseDiff ? `GitHub Release 仍停在 ${p.release}` : `GitHub Release ${p.release}`, p.releaseDiff ? 'pill muted' : 'pill');
  }
  node(verSec, 'p', p.sync ? `${when(p.sync)} · ${p.status || '已记录'}` : (p.github ? '尚未执行远端版本核对' : '本地维护项目（未绑定远端 GitHub）'), 'sub');
  if (!p.history.length) {
    node(verSec, 'small', '暂无历史版本变化记录。');
  } else {
    for (const v of p.history) {
      node(verSec, 'p', `${when(v.stamp)} · [${v.source}] ${v.version}`, 'sub mono');
    }
  }
}

/* ========================= 项目：导入本地文件夹与编辑弹窗 ========================= */

function openProjectModal(item = {}) {
  const isEdit = Boolean(item.id);
  const box = openModal(
    isEdit ? '编辑本地项目' : '导入本地项目',
    isEdit ? '更新项目的本地路径、Git 版本、GitHub 地址或概述。' : '选择本机已有的项目文件夹，自动读取文件夹名、README 概述、Git 最新版本与 GitHub 状态。'
  );
  el('save').textContent = isEdit ? '保存修改' : '确认导入项目';

  let fullReadmeCache = '';

  const drop = node(box, 'div', '', 'import-dropzone');
  const dropTop = node(drop, 'div', '', 'line');
  const dropInfo = node(dropTop, 'div', '');
  node(dropInfo, 'strong', isEdit ? '📂 项目本地文件夹' : '📂 第一步：选择已有项目文件夹');
  node(dropInfo, 'div', '点击右侧按钮打开系统资源管理器选目录，或直接粘贴文件夹路径后点击「读取目录」', 'sub');

  const pathRow = node(drop, 'div', '', 'import-path-row');
  const locInput = node(pathRow, 'input', '');
  locInput.name = 'location';
  locInput.placeholder = '例如 D:\\Projects\\MyProject';
  locInput.value = item.location || '';

  const detectBanner = node(drop, 'div', '', 'detect-banner');
  detectBanner.hidden = true;

  // 表单字段（不再包含进度与类型！）
  const titleLabel = node(box, 'label', '项目名称（默认使用文件夹名，可自由修改）', 'field-block');
  const titleInput = node(titleLabel, 'input', '');
  titleInput.name = 'title';
  titleInput.required = true;
  titleInput.placeholder = '导入文件夹后自动填充…';
  titleInput.value = item.title || '';

  const grid = node(box, 'div', '', 'field-grid');
  const verLabel = node(grid, 'label', '登记版本（默认读取 Git 最新版本）', 'field-block');
  const verInput = node(verLabel, 'input', '');
  verInput.name = 'version';
  verInput.placeholder = '如 v0.3.0 或提交号';
  verInput.value = item.version || '';

  const pubLabel = node(grid, 'label', 'GitHub 发布状态（从 Git 自动识别）', 'field-block');
  const pubSelect = node(pubLabel, 'select', '');
  pubSelect.name = 'published';
  for (const opt of ['未发布', '已发布']) node(pubSelect, 'option', opt);
  pubSelect.value = item.github || item.published === '已发布' ? '已发布' : '未发布';

  const ghLabel = node(box, 'label', 'GitHub 仓库链接（选填，暂不放上 GitHub 的本地项目留空即可）', 'field-block');
  const ghInput = node(ghLabel, 'input', '');
  ghInput.name = 'github';
  ghInput.type = 'url';
  ghInput.placeholder = 'https://github.com/用户名/仓库名（可从本地 Git 自动带出）';
  ghInput.value = item.github || '';
  ghInput.oninput = () => {
    if (ghInput.value.trim()) pubSelect.value = '已发布';
  };

  const bodyWrap = node(box, 'div', '');
  bodyWrap.style.margin = '11px 0';
  const bodyHead = node(bodyWrap, 'div', '', 'field-label-row');
  node(bodyHead, 'span', '项目概述（选填，默认提取项目 README，无 README 则留空）').style.cssText = 'font-size:13.2px;font-weight:600;color:var(--ink-2)';
  const bodyBtns = node(bodyHead, 'div', '', 'line');
  const fullReadmeBtn = button(bodyBtns, '载入完整 README', () => {
    if (fullReadmeCache) bodyInput.value = fullReadmeCache;
  }, 'soft');
  fullReadmeBtn.hidden = true;
  button(bodyBtns, '清空', () => { bodyInput.value = ''; }, 'ghost');

  const bodyInput = node(bodyWrap, 'textarea', '');
  bodyInput.name = 'body';
  bodyInput.rows = 5;
  bodyInput.style.cssText = 'display:block;width:100%;margin-top:5px;background:#fbfcfa';
  bodyInput.placeholder = '选填：项目定位、核心功能或架构备忘…';
  bodyInput.value = item.body || '';

  function applyInspected(info) {
    if (!info) return;
    locInput.value = info.location || locInput.value;
    if (!isEdit || !titleInput.value.trim()) titleInput.value = info.title || titleInput.value;
    if (info.version) verInput.value = info.version;
    if (info.github) {
      ghInput.value = info.github;
      pubSelect.value = '已发布';
    } else if (!isEdit) {
      ghInput.value = '';
      pubSelect.value = '未发布';
    }
    fullReadmeCache = info.readmeFull || '';
    fullReadmeBtn.hidden = !fullReadmeCache || fullReadmeCache === info.body;
    if (!isEdit || !bodyInput.value.trim()) {
      bodyInput.value = info.body || '';
    }
    detectBanner.hidden = false;
    detectBanner.replaceChildren();
    node(detectBanner, 'span', info.hasGit ? `✓ Git: ${info.branch || 'HEAD'}${info.headSha ? ' @ ' + info.headSha : ''}${info.latestTag ? ' (' + info.latestTag + ')' : ''}` : '• 未初始化独立 Git 仓库', 'pill ' + (info.hasGit ? '' : 'muted'));
    node(detectBanner, 'span', info.hasReadme ? `✓ 已提取 ${info.readmeFile}` : '• 无 README（概述留空）', 'pill muted');
    node(detectBanner, 'span', info.github ? '✓ 已识别 GitHub 远端' : '• 本地项目（未关联 GitHub）', 'pill ' + (info.github ? '' : 'warm'));
    if (!isEdit && info.existingId) {
      node(detectBanner, 'span', `提示：该路径已存在记录「${info.existingTitle}」`, 'pill warm');
    }
  }

  button(dropTop, '浏览选择文件夹…', async (btn) => {
    el('invalid').textContent = '';
    const orig = btn.textContent;
    btn.textContent = '等待选择目录…';
    try {
      const res = await action({ action: 'pickFolder', initialDir: locInput.value.trim() }, false);
      if (!res.cancelled && res.folderInfo) applyInspected(res.folderInfo);
    } catch (e) {
      el('invalid').textContent = e.message;
    } finally {
      btn.textContent = orig;
    }
  }, 'primary push');

  button(pathRow, '读取目录', async () => {
    el('invalid').textContent = '';
    if (!locInput.value.trim()) throw Error('请先粘贴或选择本地文件夹路径');
    const res = await action({ action: 'inspectFolder', location: locInput.value.trim() }, false);
    applyInspected(res.folderInfo);
  }, 'soft');

  locInput.onchange = async () => {
    const val = locInput.value.trim();
    if (!val || isEdit) return;
    try {
      const res = await action({ action: 'inspectFolder', location: val }, false);
      applyInspected(res.folderInfo);
    } catch { /* wait for manual click if still typing */ }
  };

  el('form').onsubmit = async (ev) => {
    ev.preventDefault();
    el('invalid').textContent = '';
    el('save').disabled = true;
    try {
      const payload = {
        action: 'project',
        id: item.id,
        location: locInput.value.trim(),
        title: titleInput.value.trim(),
        version: verInput.value.trim(),
        published: pubSelect.value,
        github: ghInput.value.trim(),
        body: bodyInput.value.trim(),
      };
      if (!payload.title && !payload.location) throw Error('请选择本地项目文件夹或填写项目名称');
      await action(payload);
      el('editor').close();
      showBanner(isEdit ? `已更新项目「${payload.title}」` : `已导入本地项目「${payload.title || payload.location}」`, 'ok');
    } catch (e) {
      el('invalid').textContent = e.message;
    } finally {
      el('save').disabled = false;
    }
  };
  el('editor').showModal();
}

/* ========================= 项目：GitHub 账号设置与一键同步到 GitHub ========================= */

function openGithubSettingsModal() {
  const cfg = state.githubConfig || {};
  const box = openModal(
    'GitHub 同步设置',
    '配置个人 GitHub 账号与 Personal Access Token 后，可将本地整理好的项目一键建仓（默认私有）并推送到你的 GitHub。'
  );
  el('save').textContent = '保存 GitHub 设置';

  const note = node(box, 'div', '', 'detect-banner');
  note.innerHTML = '<span>• <b>已有远端仓库推送</b>：可直接使用本机已登录的 Git 凭据管理器，无需 Token 也能推送。</span>'
    + '<span>• <b>本地新项目一键建仓并首次推送</b>：需填写具有 <code>repo</code> 权限的 GitHub Personal Access Token（仅保存在本机忽略库 <code>data/zian.db</code>，绝不入库上传）。</span>';

  const ownerLabel = node(box, 'label', '你的 GitHub 用户名（如 K-An23）', 'field-block');
  const ownerInput = node(ownerLabel, 'input', '');
  ownerInput.placeholder = 'GitHub 用户名或组织名';
  ownerInput.value = cfg.owner || '';

  const visLabel = node(box, 'label', '一键新建 GitHub 仓库时的默认可见性', 'field-block');
  const visSelect = node(visLabel, 'select', '');
  const optPriv = node(visSelect, 'option', '🔒 私有仓库 Private（推荐，保护尚未公开的本地项目）');
  optPriv.value = 'private';
  const optPub = node(visSelect, 'option', '🌐 公开仓库 Public');
  optPub.value = 'public';
  visSelect.value = cfg.defaultVisibility === 'public' ? 'public' : 'private';

  const tokenWrap = node(box, 'div', '');
  tokenWrap.style.margin = '12px 0';
  const tokenHead = node(tokenWrap, 'div', '', 'field-label-row');
  node(tokenHead, 'span', `GitHub Personal Access Token ${cfg.tokenSet ? `（当前已配置：${cfg.tokenMask}）` : '（当前未配置）'}`)
    .style.cssText = 'font-size:13.2px;font-weight:600;color:var(--ink-2)';
  const testResult = node(box, 'div', '', 'sub');

  const tokenRow = node(tokenWrap, 'div', '', 'import-path-row');
  const tokenInput = node(tokenRow, 'input', '');
  tokenInput.type = 'password';
  tokenInput.placeholder = cfg.tokenSet ? '留空保持原 Token 不变，输入新值则覆盖…' : 'ghp_... 或 github_pat_...（需勾选 repo 权限）';

  button(tokenRow, '测试连接', async () => {
    el('invalid').textContent = '';
    testResult.textContent = '正在连接 GitHub API 验证身份…';
    try {
      const r = await action({ action: 'githubTest', token: tokenInput.value.trim() }, false);
      ownerInput.value = r.login || ownerInput.value;
      testResult.textContent = `✓ 验证通过：已连接账号 @${r.login}（${r.name} · 公开仓 ${r.publicRepos}${r.privateRepos ? ' / 私有仓 ' + r.privateRepos : ''}）`;
      testResult.style.color = 'var(--brand)';
    } catch (e) {
      testResult.textContent = '';
      el('invalid').textContent = e.message;
    }
  }, 'soft');

  let clearToken = false;
  if (cfg.tokenSet) {
    button(tokenHead, '清除已存 Token', () => {
      clearToken = true;
      tokenInput.value = '';
      tokenInput.placeholder = '保存后将清除已存 Token';
      testResult.textContent = '已标记清除 Token，点击「保存 GitHub 设置」生效。';
    }, 'ghost');
  }

  el('form').onsubmit = async (ev) => {
    ev.preventDefault();
    el('invalid').textContent = '';
    el('save').disabled = true;
    try {
      await action({
        action: 'githubSettings',
        owner: ownerInput.value.trim(),
        defaultVisibility: visSelect.value,
        token: tokenInput.value.trim(),
        clearToken,
      });
      el('editor').close();
      showBanner('GitHub 同步设置已保存在本机。', 'ok');
    } catch (e) {
      el('invalid').textContent = e.message;
    } finally {
      el('save').disabled = false;
    }
  };
  el('editor').showModal();
}

async function openGitSyncModal(project) {
  el('error').textContent = '';
  const { preview } = await action({ action: 'gitPreview', id: project.id }, false);
  const box = openModal(
    `同步「${preview.title}」到我的 GitHub`,
    `本地目录：${preview.location}`
  );
  el('save').textContent = '🚀 立即同步到 GitHub';

  node(box, 'p', preview.licenseFiles?.length
    ? `保留项目现有许可证：${preview.licenseFiles.join('、')}`
    : '项目缺少许可证，同步时将添加 MIT 许可证（版权所有者 K-An23）。', 'sub');

  const statusLine = node(box, 'div', '', 'detect-banner');
  node(statusLine, 'span', preview.hasGit ? `分支: ${preview.branch}${preview.headSha ? ' @ ' + preview.headSha : '（尚无提交）'}` : '尚未初始化独立 Git 仓库', 'pill ' + (preview.hasGit ? '' : 'warm'));
  node(statusLine, 'span', preview.changedCount > 0 ? `未提交改动: ${preview.changedCount} 项（同步前将先提交）` : '未提交文件: 0', 'pill ' + (preview.changedCount > 0 ? 'warm' : 'muted'));
  if (preview.hasGit) node(statusLine, 'span', `待推送提交: ${preview.unpushedCount}`, 'pill muted');
  if (preview.behindCount > 0) node(statusLine, 'span', `远端新提交: ${preview.behindCount}（将自动拉取整合）`, 'pill warm');

  if (preview.privacyWarnings?.length) {
    const warn = node(box, 'div', '', 'warn-box');
    node(warn, 'strong', '⚠️ 敏感凭据与大文件预检（请先处理或核对 .gitignore）：');
    for (const w of preview.privacyWarnings) node(warn, 'div', '• ' + w);
  }
  if (preview.portabilityWarnings?.length) {
    const tip = node(box, 'div', '', 'warn-box');
    node(tip, 'strong', 'ℹ️ 可移植性提醒（不阻断同步，请改写成相对路径/环境变量，勿直接忽略源码）：');
    for (const w of preview.portabilityWarnings) node(tip, 'div', '• ' + w);
  }

  let initCheck = null;
  if (!preview.hasGit) {
    const initRow = node(box, 'label', '', 'line');
    initRow.style.margin = '12px 0';
    initCheck = node(initRow, 'input', '');
    initCheck.type = 'checkbox';
    initCheck.checked = true;
    initCheck.className = 'card-check';
    node(initRow, 'span', '自动在该文件夹内初始化独立 Git 仓库（git init），并补充基础 .gitignore');
  }

  // 待提交文件勾选与提交说明（有未提交改动时始终默认勾选，确保同步前先完成本地提交）
  let commitCheck = null;
  let commitMsgInput = null;
  if (preview.changedCount > 0 || !preview.hasCommits) {
    const cBox = node(box, 'div', '');
    cBox.style.cssText = 'padding:12px 14px;background:var(--surface-soft);border-radius:14px;margin:10px 0';
    const cRow = node(cBox, 'label', '', 'line');
    commitCheck = node(cRow, 'input', '');
    commitCheck.type = 'checkbox';
    commitCheck.checked = true;
    commitCheck.className = 'card-check';
    node(cRow, 'strong', `同步前先暂存并提交当前 ${preview.changedCount} 项本地未提交改动`);

    if (preview.changedFiles?.length) {
      const sample = preview.changedFiles.slice(0, 8).map((f) => `${f.status} ${f.file}`).join(' · ');
      node(cBox, 'div', sample + (preview.changedCount > 8 ? ` 等共 ${preview.changedCount} 项` : ''), 'sub mono');
    }
    const msgLabel = node(cBox, 'label', 'Git 提交说明 (Commit Message)', 'field-block');
    commitMsgInput = node(msgLabel, 'input', '');
    commitMsgInput.value = preview.hasCommits ? 'chore: sync local updates' : `feat: initial import of ${preview.title}`;
  }

  // 远端仓库关联或一键建仓
  let createRepoCheck = null;
  let repoNameInput = null;
  let visSelect = null;
  let remoteUrlInput = null;

  const rBox = node(box, 'div', '');
  rBox.style.cssText = 'padding:12px 14px;background:#f7faf8;border:1px solid var(--border);border-radius:14px;margin:10px 0';
  if (preview.remoteUrl) {
    node(rBox, 'strong', '目标 GitHub 仓库（已关联）');
    const urlLabel = node(rBox, 'label', '远端地址', 'field-block');
    remoteUrlInput = node(urlLabel, 'input', '');
    remoteUrlInput.value = preview.remoteUrl;
  } else {
    const rTop = node(rBox, 'div', '', 'line');
    createRepoCheck = node(rTop, 'input', '');
    createRepoCheck.type = 'checkbox';
    createRepoCheck.checked = preview.tokenSet;
    createRepoCheck.className = 'card-check';
    node(rTop, 'strong', '自动在我的 GitHub 账号下创建新仓库并绑定推送');
    if (!preview.tokenSet) {
      const cfgHint = node(rBox, 'div', '', 'warn-box');
      cfgHint.textContent = '尚未配置 GitHub Token，无法自动调用 API 新建仓库。你可以点击下方「先去配置 Token」，或在最下方手动填入已在网页建好的空仓库地址。';
      button(cfgHint, '去配置 GitHub Token', () => { el('editor').close(); openGithubSettingsModal(); }, 'soft');
    }
    const grid = node(rBox, 'div', '', 'field-grid');
    const rnLabel = node(grid, 'label', `新建仓库名称${preview.owner ? ` (${preview.owner}/...)` : ''}`, 'field-block');
    repoNameInput = node(rnLabel, 'input', '');
    repoNameInput.value = preview.suggestedRepo;

    const vLabel = node(grid, 'label', '仓库可见性', 'field-block');
    visSelect = node(vLabel, 'select', '');
    const pOpt = node(visSelect, 'option', '🔒 私有 Private（默认）');
    pOpt.value = 'private';
    const pubOpt = node(visSelect, 'option', '🌐 公开 Public');
    pubOpt.value = 'public';
    visSelect.value = preview.defaultVisibility || 'private';

    const manualLabel = node(rBox, 'label', '或直接填写已有的 GitHub 仓库链接（不自动新建时使用）', 'field-block');
    remoteUrlInput = node(manualLabel, 'input', '');
    remoteUrlInput.placeholder = 'https://github.com/用户名/仓库名';
  }

  const preferLocalRow = node(box, 'label', '', 'line');
  preferLocalRow.style.margin = '10px 0 4px';
  const preferLocalCheck = node(preferLocalRow, 'input', '');
  preferLocalCheck.type = 'checkbox';
  preferLocalCheck.checked = true;
  preferLocalCheck.className = 'card-check';
  node(preferLocalRow, 'small', '远端分支有独立历史或冲突修改时，自动合并并以本地最新代码为准（同时保留远端独有文件）');

  el('form').onsubmit = async (ev) => {
    ev.preventDefault();
    el('invalid').textContent = '';
    el('save').disabled = true;
    const origText = el('save').textContent;
    el('save').textContent = '正在同步推送至 GitHub…';
    try {
      const res = await action({
        action: 'gitSync',
        id: preview.id,
        initGit: initCheck ? initCheck.checked : true,
        commitChanges: commitCheck ? commitCheck.checked : true,
        commitMessage: commitMsgInput ? commitMsgInput.value.trim() : '',
        conflictStrategy: preferLocalCheck.checked ? 'ours' : 'manual',
        createRepo: createRepoCheck ? createRepoCheck.checked && !remoteUrlInput?.value.trim() : false,
        repoName: repoNameInput ? repoNameInput.value.trim() : '',
        visibility: visSelect ? visSelect.value : 'private',
        remoteUrl: remoteUrlInput ? remoteUrlInput.value.trim() : preview.remoteUrl,
      });
      el('editor').close();
      showBanner(`✓ ${res.syncResult.github}（${res.syncResult.status}）`, 'ok');
    } catch (e) {
      el('invalid').textContent = e.message;
    } finally {
      el('save').disabled = false;
      el('save').textContent = origText;
    }
  };
  el('editor').showModal();
}

/* ========================= 想法：想法刊物和纸感编辑器 ========================= */

function getTagPalette() {
  return state.noteTree?.palette?.length ? state.noteTree.palette : FALLBACK_TAG_PALETTE;
}

function getColorInfo(colorKey) {
  const pal = getTagPalette();
  return pal.find((c) => c.key === colorKey) || pal[0];
}

function applyTagVars(domNode, colorKey) {
  const c = getColorInfo(colorKey);
  if (domNode?.style) {
    domNode.style.setProperty('--tag-color', c.hex);
    domNode.style.setProperty('--tag-soft', c.soft);
  }
  return c;
}

function getAllFlatNotes() {
  const list = [];
  for (const t of state.noteTree?.tags || []) {
    const walk = (items) => {
      for (const it of items || []) {
        if (it.type === 'folder') walk(it.children);
        else if (it.type === 'note') list.push({ ...it, tagColor: t.color, tagName: t.name, tagId: t.id });
      }
    };
    walk(t.children);
  }
  return list;
}

function closeFloatingMenu() {
  if (activeFloatingMenu) {
    try { activeFloatingMenu.remove?.(); } catch { /* ignore */ }
    if (activeFloatingMenu.parentNode) {
      try { activeFloatingMenu.parentNode.removeChild(activeFloatingMenu); } catch { /* ignore */ }
    }
    activeFloatingMenu = null;
  }
}

function openFloatingMenu(x, y, items) {
  closeFloatingMenu();
  const menu = document.createElement('div');
  if (page === 'ideas') menu.onmousedown = e => e.preventDefault();
  menu.className = 'obs-floating-menu';
  const safeX = Math.max(10, Math.min(x, (typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1200) - 230));
  const safeY = Math.max(10, Math.min(y, (typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 800) - 280));
  menu.style.left = `${safeX}px`;
  menu.style.top = `${safeY}px`;
  menu.onclick = (e) => e.stopPropagation();

  for (const it of items) {
    if (it === '---') {
      node(menu, 'div', '', 'obs-menu-sep');
      continue;
    }
    const btn = node(menu, 'button', '', 'obs-menu-item' + (it.danger ? ' danger' : '') + (it.active ? ' is-active' : ''));
    btn.type = 'button';
    const left = node(btn, 'span', '');
    left.style.display = 'inline-flex';
    left.style.alignItems = 'center';
    left.style.gap = '7px';
    if (it.dotColor) {
      const dot = node(left, 'span', '', 'tag-dot');
      dot.style.background = it.dotColor;
    }
    node(left, 'span', it.label);
    if (it.hint) node(btn, 'small', it.hint);
    btn.onclick = async (e) => {
      e.stopPropagation();
      closeFloatingMenu();
      try { await it.onClick(); } catch (err) { el('error').textContent = err.message || String(err); }
    };
  }

  (document.body || el('view')).append(menu);
  activeFloatingMenu = menu;
  return menu;
}

function syncNoteMetaIntoTree(tagId, relPath, savedMeta) {
  if (!savedMeta) return;
  const tag = (state.noteTree?.tags || []).find((t) => t.id === tagId);
  if (!tag) return;
  const walk = (items) => {
    for (const it of items || []) {
      if (it.type === 'folder') walk(it.children);
      else if (it.type === 'note' && it.relPath === relPath) {
        it.updatedAt = savedMeta.updatedAt || Date.now();
        it.charCount = savedMeta.charCount ?? it.charCount;
        it.snippet = savedMeta.snippet ?? it.snippet;
        it.wikilinks = savedMeta.wikilinks || it.wikilinks;
      }
    }
  };
  walk(tag.children);
}

function noteStatus(text) {
  notesUi.saveStatus = text;
  const indicator = el('obs-save-indicator');
  if (indicator && indicator.textContent !== text) indicator.textContent = text;
}

function noteError(err) {
  el('error').textContent = err.message || String(err);
}

// 正文和文件名共用串行写入队列。翻篇、移动、离开时也要等已发出的请求结束。
async function writeNote(cur) {
  while (notesUi.dirty || notesUi.renamePending) {
    noteStatus('正在保存…');
    if (notesUi.dirty) {
      const body = cur.body;
      const { saved } = await action({
        action: 'noteSave', tagId: cur.tagId, relPath: cur.relPath, body, expectedUpdate: cur.updatedAt,
      }, false);
      cur.updatedAt = saved.updatedAt;
      syncNoteMetaIntoTree(cur.tagId, cur.relPath, saved);
      notesUi.dirty = cur.body !== body;
      continue;
    }
    const draft = notesUi.titleDraft;
    notesUi.renamePending = false;
    const next = draft.trim();
    if (next && next !== cur.title) {
      if (next.length > 96) throw Error('笔记文件名最多 96 个字符，请缩短标题后重试。');
      const res = await action({ action: 'noteRename', tagId: cur.tagId, relPath: cur.relPath, newName: next }, false);
      const ref = notesUi.order.find(n => sameNote(n, cur));
      if (ref) ref.relPath = res.newRelPath;
      Object.assign(cur, { relPath: res.newRelPath, title: res.title, filepath: res.filepath });
    }
    if (draft === notesUi.titleDraft) {
      notesUi.titleDraft = cur.title;
      notesUi.reader?.syncTitle();
    }
  }
  el('error').textContent = '';
  noteStatus(notesUi.titleDraft === cur.title ? '已自动保存' : '标题编辑中…');
}

async function flushNoteSave(includeTitle = true) {
  clearTimeout(notesUi.saveTimer);
  notesUi.saveTimer = null;
  const cur = notesUi.currentNote;
  if (!cur) return;
  if (includeTitle && notesUi.titleDraft !== cur.title) notesUi.renamePending = true;
  if (!notesUi.saving && (notesUi.dirty || notesUi.renamePending)) {
    notesUi.saving = writeNote(cur).catch(err => {
      noteStatus('保存失败 · Ctrl+S 重试');
      noteError(err);
      throw err;
    }).finally(() => { notesUi.saving = null; });
  }
  await notesUi.saving;
  if (cur === notesUi.currentNote && (notesUi.dirty || notesUi.renamePending)) await flushNoteSave(includeTitle);
}

function scheduleNoteSave() {
  notesUi.dirty = true;
  noteStatus('编辑中…');
  clearTimeout(notesUi.saveTimer);
  notesUi.saveTimer = setTimeout(() => flushNoteSave(false).catch(noteError), 360);
}

function sameNote(a, b) {
  return a.tagId === b.tagId && a.relPath === b.relPath;
}

function shelfNotes() {
  const q = notesUi.query.toLowerCase().trim();
  return getAllFlatNotes().filter(n => (!notesUi.tag || n.tagId === notesUi.tag) &&
    (!q || `${n.title} ${n.tagName} ${n.relPath} ${n.snippet || ''}`.toLowerCase().includes(q)))
    .sort((a, b) => (notesUi.sort === 'recent' && b.updatedAt - a.updatedAt) ||
      a.title.localeCompare(b.title, 'zh-CN', { numeric: true }));
}

function showNote(note, mode, status = '已自动保存') {
  if (!notesUi.currentNote) notesUi.shelfTop = el('note-shelf')?.scrollTop || 0;
  // 浏览期间保持打开时的顺序，避免刚保存的文章跳到首位导致重读或漏读。
  if (!notesUi.order.some(n => sameNote(n, note))) {
    if (notesUi.tag && notesUi.tag !== note.tagId) notesUi.tag = '';
    if (!shelfNotes().some(n => sameNote(n, note))) notesUi.query = '';
    notesUi.order = shelfNotes();
  }
  notesUi.currentNote = note;
  notesUi.titleDraft = note.title;
  notesUi.mode = mode;
  notesUi.saveStatus = status;
  el('error').textContent = '';
  render();
}

async function openNoteByRef(tagId, relPath) {
  const ticket = ++notesUi.ticket;
  try {
    await flushNoteSave();
    if (ticket !== notesUi.ticket || page !== 'ideas') return;
    const { note } = await action({ action: 'noteRead', tagId, relPath }, false);
    if (ticket !== notesUi.ticket || page !== 'ideas') return;
    await flushNoteSave();
    if (ticket === notesUi.ticket && page === 'ideas') showNote(note, notesUi.currentNote ? notesUi.mode : 'live');
  } catch (err) { noteError(err); }
}

function resetReader() {
  ++notesUi.ticket;
  notesUi.reader?.dispose?.();
  notesUi.currentNote = null;
  notesUi.order = [];
  notesUi.reader = null;
}

async function backToShelf() {
  await flushNoteSave();
  notesUi.lastNoteRef = null;
  resetReader();
  render();
}

async function createNewNote(tagId, folder, title = '', confirmDetails = true) {
  const cur = notesUi.currentNote;
  const tags = state.noteTree?.tags || [];
  tagId = tagId || notesUi.tag || cur?.tagId || tags[0]?.id;
  if (!tags.length) return openTagEditModal();
  folder = folder ?? (cur?.tagId === tagId ? cur.folder : '');
  if (confirmDetails) return openNewNoteDialog(tags, tagId, folder, title);
  return saveNewNote(tagId, folder, title);
}

async function saveNewNote(tagId, folder, title) {
  const ticket = ++notesUi.ticket;
  await flushNoteSave();
  if (ticket !== notesUi.ticket || page !== 'ideas') return;
  const { note } = await action({ action: 'noteCreate', tagId, folder, title, body: '' }, false);
  if (ticket !== notesUi.ticket || page !== 'ideas') return;
  await flushNoteSave();
  if (ticket !== notesUi.ticket || page !== 'ideas') return;
  showNote(note, 'live', '新建笔记已落盘');
  notesUi.reader.focusBody();
}

function openNewNoteDialog(tags, tagId, folder, title) {
  if (document.querySelector('dialog[open]')) return;
  const dialog = el('new-note-dialog');
  const form = dialog?.querySelector('form');
  if (!form) return;
  const titleInput = el('new-note-title');
  const tagsInput = el('new-note-tag');
  const source = el('new-note-link');
  const video = el('new-note-file');
  const drop = el('new-note-drop');
  const removeFile = el('new-note-remove-file');
  const notice = el('new-note-notice');
  const save = el('new-note-submit');
  form.reset();
  tagsInput.replaceChildren();
  for (const tag of tags) node(tagsInput, 'option', tag.name).value = tag.id;
  tagsInput.value = tags.some(tag => tag.id === tagId) ? tagId : tags[0].id;
  titleInput.value = title;
  notice.textContent = '';
  let file = null;
  const hasVideo = () => Boolean(file || source.value.trim());
  function update() {
    el('new-note-drop-text').textContent = file?.name || '拖放要摘录的视频，或点击选择文件';
    removeFile.hidden = !file;
    el('new-note-folder').textContent = tagsInput.value === tagId ? folder : '';
    save.textContent = hasVideo() ? '开始整理' : '创建笔记';
  }
  function chooseFile(files) {
    if (save.disabled || !files?.length) return;
    if (files.length !== 1) { notice.textContent = '每篇笔记只能添加一个视频。'; return; }
    const selected = files[0];
    if (!/\.(mp4|mov|m4v|mkv|webm|avi)$/i.test(selected.name)) {
      notice.textContent = '请选择 MP4、MOV、M4V、MKV、WebM 或 AVI 文件。';
      return;
    }
    if (!selected.size || selected.size > 1024 ** 3) {
      notice.textContent = '请选择非空且不超过 1 GB 的视频文件。';
      return;
    }
    file = selected;
    notice.textContent = '';
    update();
  }
  tagsInput.onchange = update;
  source.oninput = () => { notice.textContent = ''; update(); };
  drop.onclick = () => { if (!save.disabled) video.click(); };
  video.onchange = () => { chooseFile(video.files); video.value = ''; };
  removeFile.onclick = () => {
    if (save.disabled) return;
    file = null;
    notice.textContent = '';
    update();
    drop.focus();
  };
  drop.ondragover = event => {
    event.preventDefault();
    if (!save.disabled) drop.classList.add('is-drop-target');
  };
  drop.ondragleave = event => {
    if (!event.relatedTarget || !drop.contains(event.relatedTarget)) drop.classList.remove('is-drop-target');
  };
  drop.ondrop = event => {
    event.preventDefault();
    drop.classList.remove('is-drop-target');
    chooseFile(event.dataTransfer?.files);
  };
  drop.classList.remove('is-drop-target');
  update();
  dialog.oncancel = event => { if (save.disabled) event.preventDefault(); };
  el('new-note-cancel').onclick = () => { if (!save.disabled) dialog.close(); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    const title = titleInput.value.trim();
    if (!title) { notice.textContent = '请输入标题。'; return; }
    const target = { title, tagId: tagsInput.value, folder: tagsInput.value === tagId ? folder : '' };
    save.disabled = true;
    notice.textContent = '';
    try {
      const link = source.value.trim();
      if (file && link) throw Error('请保留视频文件或 B 站链接中的一项。');
      if (!file && !link) {
        await saveNewNote(target.tagId, target.folder, target.title);
      } else {
        if (file) {
          const [settings, tools] = await Promise.all([api('/api/video-settings'), api('/api/video-tools')]);
          if (settings.transcriptionProvider === 'deepseek') {
            if (!settings.hasDeepSeekKey) throw Error('请在「想法 → 模型设置」填写 DeepSeek API 密钥。');
            if (!tools.canExtractAudio) throw Error('请在「想法 → 模型设置」安装音轨工具。');
          } else if (!tools.canTranscribe) {
            throw Error('请在「想法 → 模型设置」下载本地转写模型。');
          }
          notice.textContent = '正在上传到本机工作台…';
          const params = new URLSearchParams({ ...target, file: file.name });
          const response = await fetch('/api/video-notes?' + params, {
            method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
          });
          const data = await response.json();
          if (!response.ok) throw Error(data.error);
        } else {
          const url = new URL(link);
          const part = url.searchParams.get('p');
          url.search = /^\d+$/.test(part || '') ? '?p=' + part : '';
          url.hash = '';
          await api('/api/video-notes', 'POST', { ...target, link: url.href });
        }
        showBanner('视频已提交，后台整理完成后会保存为笔记');
        loadVideoJobs();
      }
      dialog.close();
    } catch (err) { notice.textContent = err.message; }
    finally { save.disabled = false; }
  };
  dialog.showModal();
  titleInput.focus();
}

async function openVideoModelSettings() {
  if (document.querySelector('dialog[open]')) return;
  const dialog = el('video-settings-dialog');
  const form = dialog?.querySelector('form');
  if (!form) return;
  const settings = await api('/api/video-settings');
  if (page !== 'ideas' || document.querySelector('dialog[open]')) return;
  const provider = el('video-settings-provider');
  const transcription = el('video-settings-transcription');
  const install = el('video-settings-install');
  const toolsStatus = el('video-settings-tools-status');
  const codebuddy = el('video-settings-codebuddy');
  const deepseek = el('video-settings-deepseek');
  const key = el('video-settings-key');
  const keyField = el('video-settings-key-field');
  const secret = el('video-settings-secret');
  const notice = el('video-settings-notice');
  const save = el('video-settings-save');
  provider.value = settings.provider;
  transcription.value = settings.transcriptionProvider;
  codebuddy.value = settings.codebuddyModel;
  deepseek.value = settings.deepseekModel;
  deepseek.placeholder = '留空使用 ' + settings.defaultDeepSeekModel;
  secret.value = '';
  secret.placeholder = settings.hasDeepSeekKey ? '留空保留已配置密钥' : '粘贴 DeepSeek API 密钥';
  notice.textContent = '';
  let checking = false;
  let startingInstall = false;
  async function refreshTools() {
    if (!dialog.open || checking || startingInstall) return;
    checking = true;
    try {
      const tools = await api('/api/video-tools');
      const cloud = transcription.value === 'deepseek';
      const ready = cloud ? tools.canDownload && tools.canExtractAudio : tools.ready;
      install.disabled = Boolean(ready || tools.state === 'installing');
      install.title = '安装位置：' + tools.directory;
      toolsStatus.textContent = tools.state === 'installing' ? tools.detail
        : ready ? (cloud ? '音轨工具已就绪' : '本地转写模型已就绪')
        : tools.state === 'failed' ? tools.detail
        : cloud ? '缺少音轨工具' : '缺少 ' + tools.missing.join('、');
    } catch {
      install.disabled = false;
      toolsStatus.textContent = '组件状态暂不可用';
    } finally { checking = false; }
  }
  install.onclick = async () => {
    startingInstall = true;
    install.disabled = true;
    try {
      const profile = transcription.value === 'deepseek' ? 'media' : 'local';
      const task = await api('/api/video-tools', 'POST', { action: 'install', profile });
      toolsStatus.textContent = task.detail;
    } catch (err) {
      toolsStatus.textContent = err.message;
      install.disabled = false;
    } finally { startingInstall = false; }
  };
  function update() {
    const useDeepSeek = provider.value === 'deepseek';
    const cloud = transcription.value === 'deepseek';
    el('video-settings-codebuddy-field').hidden = useDeepSeek;
    el('video-settings-deepseek-field').hidden = !useDeepSeek;
    keyField.hidden = !useDeepSeek && !cloud;
    key.textContent = settings.hasDeepSeekKey
      ? '密钥已配置，供 DeepSeek 转写和成文共用。'
      : '转写或成文选择 DeepSeek 时使用同一个密钥，保存后生效。';
    install.textContent = cloud ? '安装音轨工具' : '下载本地转写模型';
    el('video-settings-transcription-info').textContent = cloud
      ? '将音轨分段发送给 DeepSeek API，按识别音频时长计费。'
      : '可下载 SenseVoiceSmall 和所需组件，转写在本机完成。';
    refreshTools();
  }
  provider.onchange = transcription.onchange = update;
  update();
  el('video-settings-cancel').onclick = () => { if (!save.disabled) dialog.close(); };
  dialog.oncancel = event => { if (save.disabled) event.preventDefault(); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    notice.textContent = '';
    try {
      await api('/api/video-settings', 'POST', {
        provider: provider.value, codebuddyModel: codebuddy.value, deepseekModel: deepseek.value,
        transcriptionProvider: transcription.value,
        ...(!keyField.hidden && secret.value.trim() ? { deepSeekApiKey: secret.value.trim() } : {}),
      });
      dialog.close();
      showBanner('视频模型设置已保存');
    } catch (err) { notice.textContent = err.message; }
    finally { save.disabled = false; }
  };
  dialog.showModal();
  const toolsTimer = setInterval(refreshTools, 2000);
  dialog.onclose = () => { clearInterval(toolsTimer); secret.value = ''; };
  refreshTools();
  provider.focus();
}

let videoJobsLoading = false;
let videoJobStates = new Map();
async function loadVideoJobs() {
  if (page !== 'ideas' || videoJobsLoading) return;
  const slot = el('video-note-jobs');
  videoJobsLoading = true;
  try {
    const { jobs } = await api('/api/video-notes');
    const finished = jobs.some(job => job.state === 'done' && videoJobStates.get(job.id) === 'running');
    videoJobStates = new Map(jobs.map(job => [job.id, job.state]));
    if (finished && page === 'ideas' && !notesUi.currentNote) {
      await action({ action: 'noteTree' });
    }
    const list = el('video-note-jobs');
    if (!list) return;
    const snapshot = JSON.stringify(jobs);
    if (list.dataset.jobs === snapshot) return;
    list.dataset.jobs = snapshot;
    const expanded = list.querySelector('details')?.open;
    list.replaceChildren();
    if (!jobs.length) return;
    const details = node(list, 'details');
    details.open = expanded ?? jobs.some(job => job.state === 'running' || job.state === 'failed');
    node(details, 'summary', jobs.some(job => job.state === 'running') ? '视频整理进行中' : '视频整理记录');
    for (const job of jobs) {
      const row = node(details, 'div', '', 'video-job');
      if (job.state === 'done') button(row, job.title, () => openNoteByRef(job.tagId, job.relPath), 'ghost');
      else node(row, 'strong', job.title);
      node(row, 'small', job.detail);
    }
  } catch (err) {
    if (slot?.isConnected) {
      delete slot.dataset.jobs;
      slot.textContent = '视频整理状态暂不可用';
    }
  } finally { videoJobsLoading = false; }
}

async function moveNoteToTarget(note, toTagId, toFolder = '') {
  await flushNoteSave();
  const res = await action({
    action: 'noteMove', fromTagId: note.tagId, relPath: note.relPath, toTagId, toFolder,
  }, false);
  if (note === notesUi.currentNote) await openNoteByRef(res.tagId, res.relPath);
  else render();
}

async function deleteEntry(tagId, entry) {
  await flushNoteSave();
  const ok = await confirmDialog({
    title: '移入回收站',
    message: `将「${entry.title || entry.name}」移入回收站？之后可以从「想法 → 回收站」恢复。`,
    confirmText: '移入回收站',
    cancelText: '取消',
    danger: true,
  });
  if (!ok) return;
  await action({ action: 'noteDelete', tagId, relPath: entry.relPath }, false);
  resetReader();
  render();
  showBanner(`「${entry.title || entry.name}」已移入回收站`);
}

async function openNotesTrash() {
  const box = drawer('回收站', '想法');
  const status = node(box, 'p', '正在读取回收站…', 'sub');
  status.setAttribute('role', 'status');
  const confirmation = node(box, 'div', '', 'note-trash-confirm');
  const area = node(box, 'div', '', 'note-trash-list');
  let items = [];
  let pending = null;
  let busy = false;

  async function applyChange(payload, message) {
    if (busy) return;
    busy = true;
    drawTrash();
    try {
      const result = await action(payload, false);
      items = result.trash;
      pending = null;
      status.textContent = typeof message === 'function' ? message(result) : message;
      if (result.noteTree) render();
    } catch (err) {
      status.textContent = err.message;
      pending = null;
      try { items = (await action({ action: 'noteTrashList' }, false)).trash; } catch {}
    } finally {
      busy = false;
      drawTrash();
    }
  }

  function drawTrash() {
    area.replaceChildren();
    confirmation.replaceChildren();
    confirmation.hidden = !pending;
    if (pending) {
      const names = pending.slice(0, 3).map(item => `「${item.name}」`).join('、');
      const more = pending.length > 3 ? `等 ${pending.length} 项` : '';
      node(confirmation, 'strong', pending.length === items.length && items.length > 1 ? '确认清空回收站' : '确认彻底删除');
      node(confirmation, 'p', `${names}${more}将从回收站彻底删除，无法恢复。`);
      const buttons = node(confirmation, 'div', '', 'line');
      button(buttons, '取消', () => { pending = null; drawTrash(); }, 'soft').disabled = busy;
      button(buttons, '彻底删除', () => applyChange({
        action: 'noteTrashPurge', ids: pending.map(item => item.id), confirmed: true,
      }, result => `已彻底删除 ${result.removed} 项`), 'danger-btn').disabled = busy;
    }
    if (!items.length) return;
    const bar = node(area, 'div', '', 'line note-trash-bar');
    node(bar, 'small', `共 ${items.length} 项`);
    button(bar, '清空回收站', () => { pending = [...items]; drawTrash(); }, 'danger-btn').disabled = busy;
    for (const item of items) {
      const row = node(area, 'div', '', 'note-trash-row');
      const summary = node(row, 'div', '', 'note-trash-summary');
      node(summary, 'strong', item.name);
      const type = item.kind === 'folder' ? '文件夹' : item.kind === 'note' ? '笔记' : '文件';
      node(summary, 'small', [type, item.tagName, item.originalFolder, item.deletedAt ? when(item.deletedAt) : ''].filter(Boolean).join(' · '));
      const controls = node(row, 'div', '', 'line');
      button(controls, '恢复', () => applyChange({ action: 'noteTrashRestore', id: item.id },
        result => `「${result.restored.name}」已恢复到「${result.restored.tagName}」`), 'soft').disabled = busy;
      button(controls, '彻底删除', () => { pending = [item]; drawTrash(); }, 'ghost').disabled = busy;
    }
  }

  try {
    items = (await action({ action: 'noteTrashList' }, false)).trash;
    if (el('detail') !== box || !el('drawer')?.open || !status.isConnected) return;
    status.textContent = items.length ? '可以恢复项目，或彻底删除不再需要的内容。' : '回收站是空的。';
    drawTrash();
  } catch (err) { status.textContent = err.message; }
}

/* ---- 弹窗：新建 / 编辑标签与专属颜色 ---- */

function openTagEditModal(tag = null) {
  const isEdit = Boolean(tag?.id);
  const palette = getTagPalette();
  let chosenColor = tag?.color || palette[(state.noteTree?.tags?.length || 0) % palette.length].key;

  const box = openModal(
    isEdit ? `编辑标签「${tag.name}」` : '新建标签分类',
    '每篇笔记只归属一个标签。可以为标签选择颜色，并单独绑定 Obsidian 目录。'
  );
  el('save').textContent = isEdit ? '保存标签' : '创建标签';

  const nameLabel = node(box, 'label', '标签名称', 'field-block');
  const nameInput = node(nameLabel, 'input', '');
  nameInput.placeholder = '例如：论文研读、架构方案、周记…';
  nameInput.value = tag?.name || '';
  nameInput.required = true;

  const previewRow = node(box, 'div', '', 'line');
  previewRow.style.margin = '12px 0 6px';
  node(previewRow, 'small', '显示效果预览：');
  const previewPill = node(previewRow, 'span', '', 'obs-tag-pill');

  const colorLabel = node(box, 'div', '');
  node(colorLabel, 'div', '选择标签专属颜色').style.cssText = 'font-size:13.2px;font-weight:600;color:var(--ink-2);margin-top:8px';
  const swatchRow = node(colorLabel, 'div', '', 'color-swatches');

  function refreshSwatches() {
    applyTagVars(previewPill, chosenColor);
    previewPill.replaceChildren();
    node(previewPill, 'span', '', 'tag-dot');
    node(previewPill, 'span', nameInput.value.trim() || '标签预览');

    swatchRow.replaceChildren();
    for (const c of palette) {
      const sw = node(swatchRow, 'button', '', 'color-swatch' + (chosenColor === c.key ? ' selected' : ''));
      sw.type = 'button';
      sw.style.background = c.hex;
      sw.title = `${c.label} (${c.hex})`;
      sw.onclick = () => { chosenColor = c.key; refreshSwatches(); };
    }
  }
  nameInput.oninput = refreshSwatches;
  refreshSwatches();

  if (isEdit && (tag.noteCount || 0) === 0 && (state.noteTree?.tags?.length || 0) > 1) {
    const delWrap = node(box, 'div', '', 'line');
    delWrap.style.marginTop = '16px';
    button(delWrap, '删除此空标签', async () => {
      if (!confirm(`确认删除空标签「${tag.name}」？`)) return;
      await action({ action: 'noteTagDelete', id: tag.id }, false);
      el('editor').close();
      render();
    }, 'danger-btn');
  }

  el('form').onsubmit = async (ev) => {
    ev.preventDefault();
    el('invalid').textContent = '';
    el('save').disabled = true;
    try {
      const res = await action({
        action: 'noteTagSave',
        id: tag?.id || '',
        name: nameInput.value.trim(),
        color: chosenColor,
      }, false);
      if (!notesUi.currentNote) notesUi.tag = res.tag.id;
      if (notesUi.currentNote && notesUi.currentNote.tagId === res.tag.id) {
        notesUi.currentNote.tagName = res.tag.name;
        notesUi.currentNote.tagColor = res.tag.color;
      }
      el('editor').close();
      render();
    } catch (err) {
      el('invalid').textContent = err.message;
    } finally {
      el('save').disabled = false;
    }
  };
  el('editor').showModal();
}

/* ---- 弹窗：标签绑定 Obsidian 路径（并集复制到 + 原地直连读写） ---- */

function openTagObsidianSyncModal(tag) {
  if (!tag) return;
  const box = openModal(
    `同步标签「${tag.name}」到 Obsidian 路径`,
    '绑定后，本地已有笔记与所选 Obsidian 文件夹中的笔记自动取并集，随后直接读写该目录（零延迟共享）。'
  );
  el('save').textContent = '确认并集同步此路径';

  const explain = node(box, 'div', '', 'detect-banner');
  applyTagVars(explain, tag.color);
  const tagBadge = node(explain, 'span', '', 'obs-tag-pill');
  node(tagBadge, 'span', '', 'tag-dot');
  node(tagBadge, 'span', tag.name);
  node(explain, 'span', '• 并集规则：本地现有笔记自动复制到目标目录，Obsidian 目录里原有的其他笔记全部保留并在刊物中可见；同名异文笔记自动另存，绝不覆盖丢失。');

  const drop = node(box, 'div', '', 'import-dropzone');
  const top = node(drop, 'div', '', 'line');
  node(top, 'strong', '目标 Obsidian 文件夹路径');
  const row = node(drop, 'div', '', 'import-path-row');
  const dirInput = node(row, 'input', '');
  dirInput.placeholder = `例如 D:\\ObsidianVault\\${tag.name}`;
  dirInput.value = tag.obsidianPath || '';

  button(top, '浏览选择文件夹…', async (btn) => {
    const orig = btn.textContent;
    btn.textContent = '等待选择…';
    try {
      const r = await action({
        action: 'pickFolder',
        dialogTitle: `为标签「${tag.name}」选择 Obsidian 同步目录`,
        initialDir: dirInput.value.trim(),
        inspect: false,
      }, false);
      if (!r.cancelled && r.path) dirInput.value = r.path;
    } catch (err) {
      el('invalid').textContent = err.message;
    } finally {
      btn.textContent = orig;
    }
  }, 'primary push');

  const createRow = node(box, 'label', '', 'line');
  const createCheck = node(createRow, 'input', '');
  createCheck.type = 'checkbox';
  createCheck.checked = true;
  createCheck.className = 'card-check';
  node(createRow, 'small', '若最后一级文件夹不存在，自动创建该文件夹');

  if (tag.obsidianPath) {
    const unbindRow = node(box, 'div', '', 'line');
    unbindRow.style.marginTop = '14px';
    button(unbindRow, '打开当前 Obsidian 目录', () => action({ action: 'openNotePath', targetPath: tag.obsidianPath }, false), 'soft');
    button(unbindRow, '解除绑定（保留本地副本）', async () => {
      await flushNoteSave();
      const res = await action({ action: 'noteTagBind', id: tag.id, obsidianPath: '', keepLocalSnapshot: true }, false);
      el('editor').close();
      if (notesUi.currentNote?.tagId === tag.id) {
        await openNoteByRef(tag.id, notesUi.currentNote.relPath);
      } else {
        render();
      }
      showBanner(`已解除标签「${tag.name}」的 Obsidian 路径绑定，共 ${res.unionStats?.copied || 0} 篇笔记已留存至本地目录。`, 'ok');
    }, 'ghost danger');
  }

  el('form').onsubmit = async (ev) => {
    ev.preventDefault();
    el('invalid').textContent = '';
    const targetPath = dirInput.value.trim();
    if (!targetPath) {
      el('invalid').textContent = '请选择或粘贴要同步的 Obsidian 文件夹路径（如需解绑请点击下方「解除绑定」）';
      return;
    }
    el('save').disabled = true;
    try {
      await flushNoteSave();
      const res = await action({
        action: 'noteTagBind',
        id: tag.id,
        obsidianPath: targetPath,
        createIfMissing: createCheck.checked,
      }, false);
      el('editor').close();
      if (notesUi.currentNote?.tagId === tag.id) {
        await openNoteByRef(tag.id, notesUi.currentNote.relPath);
      } else {
        render();
      }
      const st = res.unionStats || {};
      const extra = st.conflictMerged ? `（另有 ${st.conflictMerged} 篇同名异文笔记安全合并另存）` : '';
      showBanner(`✓ 标签「${tag.name}」已并集同步至 ${res.obsidianPath}：当前共 ${res.totalInTag} 篇笔记（新复制 ${st.copied || 0} 篇）${extra}`, 'ok');
    } catch (err) {
      el('invalid').textContent = err.message;
    } finally {
      el('save').disabled = false;
    }
  };
  el('editor').showModal();
}

/* ---- 弹窗：Obsidian 快速切换器 (Ctrl + P) ---- */

function openQuickSwitcherModal() {
  closeFloatingMenu();
  const allNotes = getAllFlatNotes();
  const box = openModal('快速跳转 (Ctrl+K / Ctrl+P)', '搜索全部标签下的标题、路径或摘要，按回车打开。');
  el('save').hidden = true;

  const qInput = node(box, 'input', '');
  qInput.placeholder = '输入笔记名称或关键词…';
  qInput.style.width = '100%';

  const listBox = node(box, 'div', '', 'file-checklist');
  let activeIdx = 0;
  let filtered = allNotes;

  function drawList() {
    listBox.replaceChildren();
    const q = qInput.value.toLowerCase().trim();
    filtered = allNotes.filter((n) => !q || `${n.title} ${n.tagName} ${n.relPath} ${n.snippet || ''}`.toLowerCase().includes(q));
    if (activeIdx >= filtered.length) activeIdx = Math.max(0, filtered.length - 1);
    if (!filtered.length) {
      node(listBox, 'p', '未找到匹配笔记，按回车可用该标题开始新建笔记。', 'sub').style.padding = '10px';
      return;
    }
    filtered.slice(0, Math.max(40, activeIdx + 1)).forEach((n, idx) => {
      const row = node(listBox, 'button', '', 'obs-menu-item' + (idx === activeIdx ? ' is-active' : ''));
      row.type = 'button';
      const left = node(row, 'span', '');
      left.style.cssText = 'display:inline-flex;align-items:center;gap:8px;min-width:0;overflow:hidden';
      const c = getColorInfo(n.tagColor);
      const dot = node(left, 'span', '', 'tag-dot');
      dot.style.background = c.hex;
      node(left, 'strong', n.title);
      if (n.folder) node(left, 'small', n.folder);
      node(row, 'small', n.tagName);
      if (idx === activeIdx) row.scrollIntoView?.({ block: 'nearest' });
      row.onclick = () => {
        el('editor').close();
        openNoteByRef(n.tagId, n.relPath);
      };
    });
  }

  qInput.oninput = () => { activeIdx = 0; drawList(); };
  qInput.onkeydown = async (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); activeIdx = Math.min(activeIdx + 1, Math.max(0, filtered.length - 1)); drawList(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); activeIdx = Math.max(0, activeIdx - 1); drawList(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      el('editor').close();
      if (filtered[activeIdx]) {
        await openNoteByRef(filtered[activeIdx].tagId, filtered[activeIdx].relPath);
      } else if (qInput.value.trim()) {
        await createNewNote('', '', qInput.value.trim()).catch(noteError);
      }
    }
  };

  drawList();
  el('editor').showModal();
  qInput.focus();
}

/* ---- 双链点击跳转（若目标笔记不存在则自动在当前标签下创建，同 Obsidian） ---- */

async function navigateWikilink(targetRaw) {
  const cleanTitle = String(targetRaw || '').split('#')[0].trim();
  if (!cleanTitle) return;
  const all = getAllFlatNotes();
  const hit = all.find((n) => n.title.toLowerCase() === cleanTitle.toLowerCase())
    || all.find((n) => n.relPath.replace(/\.md$/i, '').toLowerCase() === cleanTitle.toLowerCase());
  if (hit) {
    await openNoteByRef(hit.tagId, hit.relPath);
  } else {
    await createNewNote(notesUi.currentNote?.tagId || '', notesUi.currentNote?.folder || '', cleanTitle, false);
  }
}

/* ---- 编辑器通用快捷键、列表自动续写、[[双链]] 与 /斜杠 悬浮补全 ---- */

const SLASH_COMMANDS = [
  { label: 'H1 一级标题', hint: '# ', apply: '# ' },
  { label: 'H2 二级标题', hint: '## ', apply: '## ' },
  { label: 'H3 三级标题', hint: '### ', apply: '### ' },
  { label: '待办清单 (Task)', hint: '- [ ]', apply: '- [ ] ' },
  { label: '无序列表', hint: '- ', apply: '- ' },
  { label: '有序列表', hint: '1. ', apply: '1. ' },
  { label: '提示块 Callout (IDEA)', hint: '[!IDEA]', apply: '> [!IDEA] 核心构想\n> ' },
  { label: '说明块 Callout (NOTE)', hint: '[!NOTE]', apply: '> [!NOTE] 备注\n> ' },
  { label: '警告块 Callout (WARNING)', hint: '[!WARNING]', apply: '> [!WARNING] 注意事项\n> ' },
  { label: '代码块 (Code)', hint: '```', apply: '```python\n\n```', cursorOffset: -4 },
  { label: '引用块 (Quote)', hint: '> ', apply: '> ' },
  { label: '表格 (Table)', hint: '| A | B |', apply: '| 维度 | 内容 | 备注 |\n| --- | --- | --- |\n|  |  |  |', cursorOffset: -10 },
  { label: '水平分割线', hint: '---', apply: '---' },
];

const INLINE_COLOR_SWATCHES = [
  ['#c0392b', '红'],
  ['#d97706', '橙'],
  ['#1f5c48', '绿'],
  ['#2563eb', '蓝'],
  ['#7c3aed', '紫'],
  ['#64748b', '灰'],
];

let selFormatBar = null;
let selFormatCtx = null;

function closeSelectionFormatBar() {
  if (selFormatBar) selFormatBar.hidden = true;
}

function applyInlineColor(ta, color, mutate, savedRange = null) {
  const s = savedRange ? savedRange.s : ta.selectionStart;
  const e = savedRange ? savedRange.e : ta.selectionEnd;
  if (s === e) return;
  const val = ta.value;
  const sel = val.slice(s, e);
  const openRe = /<span\s+style=["']color:\s*#[0-9a-fA-F]{3,8}\s*;?["']>$/;
  const closeStr = '</span>';
  const before = val.slice(0, s);
  const after = val.slice(e);
  const outerOpen = before.match(openRe);
  const outerWrapped = outerOpen && after.startsWith(closeStr);
  const innerWrapped = sel.match(/^<span\s+style=["']color:\s*#[0-9a-fA-F]{3,8}\s*;?["']>([\s\S]*)<\/span>$/);

  if (!color) {
    if (outerWrapped) {
      const from = s - outerOpen[0].length;
      ta.setRangeText(sel, from, e + closeStr.length, 'select');
      ta.setSelectionRange(from, from + sel.length);
    } else if (innerWrapped) {
      ta.setRangeText(innerWrapped[1], s, e, 'select');
      ta.setSelectionRange(s, s + innerWrapped[1].length);
    }
    mutate();
    return;
  }
  const openTag = `<span style="color:${color}">`;
  if (outerWrapped) {
    const from = s - outerOpen[0].length;
    const replacement = `${openTag}${sel}${closeStr}`;
    ta.setRangeText(replacement, from, e + closeStr.length, 'select');
    ta.setSelectionRange(from + openTag.length, from + openTag.length + sel.length);
  } else if (innerWrapped) {
    const inner = innerWrapped[1];
    const replacement = `${openTag}${inner}${closeStr}`;
    ta.setRangeText(replacement, s, e, 'select');
    ta.setSelectionRange(s + openTag.length, s + openTag.length + inner.length);
  } else {
    const replacement = `${openTag}${sel}${closeStr}`;
    ta.setRangeText(replacement, s, e, 'select');
    ta.setSelectionRange(s + openTag.length, s + openTag.length + sel.length);
  }
  mutate();
}

function ensureSelectionFormatBar() {
  if (selFormatBar) return selFormatBar;
  const bar = document.createElement('div');
  bar.className = 'sel-format-bar';
  bar.hidden = true;
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', '选中文字样式');
  bar.onmousedown = e => {
    if (e.target.tagName !== 'INPUT') e.preventDefault();
  };
  const mk = (text, title, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sf-btn';
    b.textContent = text;
    b.title = title;
    b.onmousedown = e => e.preventDefault();
    b.onclick = () => { if (selFormatCtx) fn(selFormatCtx.ta, selFormatCtx.mutate); };
    bar.append(b);
  };
  mk('B', '加粗 (**文本**)', (ta, m) => { toggleWrapSelection(ta, '**', '重点'); m(); });
  mk('I', '斜体 (*文本*)', (ta, m) => { toggleWrapSelection(ta, '*', '斜体'); m(); });
  mk('高亮', '高亮 (==文本==)', (ta, m) => { toggleWrapSelection(ta, '==', '高亮'); m(); });
  mk('划线', '划线 (<u>文本</u>)', (ta, m) => {
    const s = ta.selectionStart, e = ta.selectionEnd, val = ta.value;
    if (s >= 3 && val.slice(s - 3, s) === '<u>' && val.slice(e, e + 4) === '</u>') {
      ta.setRangeText(val.slice(s, e), s - 3, e + 4, 'select');
      ta.setSelectionRange(s - 3, e - 3);
    } else {
      const sel = val.slice(s, e) || '划线';
      ta.setRangeText(`<u>${sel}</u>`, s, e, 'select');
      ta.setSelectionRange(s + 3, s + 3 + sel.length);
    }
    m();
  });
  const sep = document.createElement('span');
  sep.className = 'sf-sep';
  bar.append(sep);
  for (const [hex, name] of INLINE_COLOR_SWATCHES) {
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 'ed-color-swatch';
    sw.style.background = hex;
    sw.title = `设为${name}色`;
    sw.setAttribute('aria-label', `选中文字设为${name}色`);
    sw.onmousedown = e => e.preventDefault();
    sw.onclick = () => { if (selFormatCtx) applyInlineColor(selFormatCtx.ta, hex, selFormatCtx.mutate); };
    bar.append(sw);
  }
  const picker = document.createElement('input');
  picker.type = 'color';
  picker.className = 'ed-color-picker';
  picker.value = '#c0392b';
  picker.title = '自定义选中文字颜色';
  picker.setAttribute('aria-label', '自定义选中文字颜色');
  let saved = null;
  picker.onmousedown = () => {
    if (selFormatCtx) saved = { ta: selFormatCtx.ta, s: selFormatCtx.ta.selectionStart, e: selFormatCtx.ta.selectionEnd, mutate: selFormatCtx.mutate };
  };
  picker.oninput = () => {
    if (!saved) return;
    applyInlineColor(saved.ta, picker.value, saved.mutate, { s: saved.s, e: saved.e });
    saved.s = saved.ta.selectionStart;
    saved.e = saved.ta.selectionEnd;
  };
  bar.append(picker);
  mk('清除', '清除选中文字颜色', (ta, m) => applyInlineColor(ta, '', m));
  document.body?.append?.(bar);
  selFormatBar = bar;
  return bar;
}

function updateSelectionFormatBar(ta, mutate) {
  if (!ta || typeof document.body?.append !== 'function') return;
  if (ta.selectionEnd <= ta.selectionStart) { closeSelectionFormatBar(); return; }
  const rect = ta.getBoundingClientRect?.();
  if (!rect) return;
  const bar = ensureSelectionFormatBar();
  selFormatCtx = { ta, mutate };
  bar.hidden = false;
  const bw = bar.offsetWidth || 320;
  const left = Math.max(8, Math.min(window.innerWidth - bw - 8, rect.left + (rect.width - bw) / 2));
  const top = rect.top > 56 ? rect.top - 44 : Math.min(window.innerHeight - 48, rect.bottom + 8);
  bar.style.left = `${left}px`;
  bar.style.top = `${top}px`;
}

function toggleWrapSelection(ta, marker, placeholder = '文本') {
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const val = ta.value;
  const mLen = marker.length;
  if (s >= mLen && val.slice(s - mLen, s) === marker && val.slice(e, e + mLen) === marker) {
    ta.setRangeText(val.slice(s, e), s - mLen, e + mLen, 'select');
    ta.selectionStart = s - mLen;
    ta.selectionEnd = e - mLen;
    return;
  }
  const sel = val.slice(s, e) || placeholder;
  ta.setRangeText(`${marker}${sel}${marker}`, s, e, 'select');
  ta.selectionStart = s + mLen;
  ta.selectionEnd = s + mLen + sel.length;
}

function toggleTaskOnCurrentLine(ta) {
  const pos = ta.selectionStart;
  const val = ta.value;
  const lineStart = val.lastIndexOf('\n', pos - 1) + 1;
  const nextNl = val.indexOf('\n', pos);
  const lineEnd = nextNl === -1 ? val.length : nextNl;
  const line = val.slice(lineStart, lineEnd);
  let nextLine;
  if (/^(\s*[-*+]\s+)\[ \]\s/.test(line)) {
    nextLine = line.replace(/^(\s*[-*+]\s+)\[ \]/, '$1[x]');
  } else if (/^(\s*[-*+]\s+)\[[xX]\]\s/.test(line)) {
    nextLine = line.replace(/^(\s*[-*+]\s+)\[[xX]\]/, '$1[ ]');
  } else if (/^(\s*[-*+]\s+)(.*)$/.test(line)) {
    nextLine = line.replace(/^(\s*[-*+]\s+)(.*)$/, '$1[ ] $2');
  } else {
    nextLine = `- [ ] ${line}`;
  }
  ta.setRangeText(nextLine, lineStart, lineEnd, 'end');
}

function checkEditorSuggest(ta, onTextMutated) {
  const pos = ta.selectionStart;
  if (pos !== ta.selectionEnd) { closeFloatingMenu(); return; }
  const before = ta.value.slice(0, pos);

  // 1) [[ 双链自动补全
  const wikiM = before.match(/\[\[([^\]\n|]{0,48})$/);
  if (wikiM) {
    const q = wikiM[1].toLowerCase().trim();
    const all = getAllFlatNotes();
    const matches = all.filter((n) => !q || n.title.toLowerCase().includes(q)).slice(0, 10);
    const rect = ta.getBoundingClientRect ? ta.getBoundingClientRect() : { left: 360, bottom: 220 };
    const menuItems = matches.map((n, idx) => ({
      label: n.title,
      hint: n.tagName,
      dotColor: getColorInfo(n.tagColor).hex,
      active: idx === 0,
      onClick: () => {
        const startPos = pos - wikiM[0].length;
        const afterHasClose = ta.value.slice(pos, pos + 2) === ']]';
        const insertText = `[[${n.title}]]`;
        ta.setRangeText(insertText, startPos, afterHasClose ? pos + 2 : pos, 'end');
        ta.focus({ preventScroll: true });
        onTextMutated();
      },
    }));
    if (wikiM[1].trim() && !matches.some((m) => m.title.toLowerCase() === q)) {
      menuItems.push({
        label: `新建双链 [[${wikiM[1].trim()}]]`,
        hint: '点击跳转时自动建档',
        active: menuItems.length === 0,
        onClick: () => {
          const startPos = pos - wikiM[0].length;
          ta.setRangeText(`[[${wikiM[1].trim()}]]`, startPos, pos, 'end');
          ta.focus({ preventScroll: true });
          onTextMutated();
        },
      });
    }
    if (menuItems.length) openFloatingMenu(rect.left + 24, Math.min(rect.bottom + 4, 620), menuItems);
    else closeFloatingMenu();
    return;
  }

  // 2) 行首 / 斜杠命令菜单
  const lineStart = before.lastIndexOf('\n') + 1;
  const lineBefore = before.slice(lineStart);
  const slashM = lineBefore.match(/^\/([a-zA-Z0-9\u4e00-\u9fa5]{0,16})$/);
  if (slashM) {
    const q = slashM[1].toLowerCase();
    const matches = SLASH_COMMANDS.filter((c) => !q || c.label.toLowerCase().includes(q) || c.hint.toLowerCase().includes(q));
    if (matches.length) {
      const rect = ta.getBoundingClientRect ? ta.getBoundingClientRect() : { left: 360, bottom: 220 };
      openFloatingMenu(rect.left + 16, Math.min(rect.bottom + 4, 620), matches.map((cmd, idx) => ({
        label: cmd.label,
        hint: cmd.hint,
        active: idx === 0,
        onClick: () => {
          ta.setRangeText(cmd.apply, lineStart, pos, 'end');
          if (cmd.cursorOffset) {
            ta.selectionStart = ta.selectionEnd = ta.selectionStart + cmd.cursorOffset;
          }
          ta.focus({ preventScroll: true });
          onTextMutated();
        },
      })));
      return;
    }
  }

  closeFloatingMenu();
}

/* ---- 绑定已渲染 Markdown 块中的复选框、双链与代码复制交互 ---- */

function bindRenderedMarkdownInteractions(containerEl, onToggleTaskLine) {
  containerEl.querySelectorAll?.('.md-task-box')?.forEach((boxEl, taskIdx) => {
    boxEl.onclick = (e) => {
      e.stopPropagation();
      const lineAttr = Number(boxEl.getAttribute('data-line'));
      onToggleTaskLine(lineAttr, taskIdx, boxEl);
    };
  });
  containerEl.querySelectorAll?.('.md-wikilink')?.forEach((wEl) => {
    wEl.onclick = (e) => {
      e.stopPropagation();
      const target = wEl.getAttribute('data-wiki') || wEl.textContent;
      navigateWikilink(target).catch(noteError);
    };
  });
  containerEl.querySelectorAll?.('a')?.forEach((aEl) => {
    aEl.onclick = (e) => e.stopPropagation();
  });
  containerEl.querySelectorAll?.('pre.md-code')?.forEach((preEl) => {
    const parent = preEl.parentNode;
    if (!parent || parent.className === 'lp-code-wrap') return;
    const wrap = document.createElement('div');
    wrap.className = 'lp-code-wrap';
    if (parent.replaceChild) {
      parent.replaceChild(wrap, preEl);
      wrap.append(preEl);
      const copyBtn = node(wrap, 'button', '复制', 'lp-copy-btn');
      copyBtn.type = 'button';
      copyBtn.onclick = (e) => {
        e.stopPropagation();
        const codeTxt = preEl.textContent || '';
        navigator?.clipboard?.writeText?.(codeTxt);
        copyBtn.textContent = '已复制';
        setTimeout(() => { copyBtn.textContent = '复制'; }, 1200);
      };
    }
  });
}

function noteMenu(anchor, items) {
  const rect = anchor.getBoundingClientRect();
  const menu = openFloatingMenu(rect.left, rect.bottom + 6, items);
  const bounds = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - bounds.width - 16))}px`;
  menu.style.top = `${Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - bounds.height - 12))}px`;
}

function folderPaths(tag) {
  const folders = [];
  function walk(items) {
    for (const item of items || []) {
      if (item.type !== 'folder') continue;
      folders.push(item);
      walk(item.children);
    }
  }
  walk(tag.children);
  return folders;
}

function folderMenu(anchor, tag, folder) {
  const rel = folder?.relPath || '';
  noteMenu(anchor, [
    { label: '在此新建笔记', onClick: () => createNewNote(tag.id, rel) },
    { label: '新建子文件夹', onClick: async () => {
      const name = prompt(`在「${tag.name}/${rel}」下新建子文件夹`, '子目录')?.trim();
      if (!name) return;
      await action({ action: 'noteCreateFolder', tagId: tag.id, parentFolder: rel, name });
    } },
    ...(folder ? [
      { label: '重命名文件夹', onClick: async () => {
        const newName = prompt('重命名文件夹', folder.name)?.trim();
        if (newName && newName !== folder.name) await action({ action: 'noteRename', tagId: tag.id, relPath: rel, newName });
      } },
      { label: '移入回收站', danger: true, onClick: () => deleteEntry(tag.id, folder) },
    ] : []),
  ]);
}

function tagMenu(anchor, tag) {
  noteMenu(anchor, [
    { label: '编辑标签与颜色', onClick: () => openTagEditModal(tag) },
    { label: tag.obsidianPath ? '更改 / 解绑 Obsidian 路径' : '绑定 Obsidian 路径（取并集）', onClick: () => openTagObsidianSyncModal(tag) },
    { label: '在资源管理器中打开目录', onClick: () => action({ action: 'openNotePath', targetPath: tag.activeRoot }, false) },
    { label: '管理子文件夹', onClick: () => noteMenu(anchor, [
      { label: '标签根目录', onClick: () => folderMenu(anchor, tag) },
      ...folderPaths(tag).map(f => ({ label: f.relPath, onClick: () => folderMenu(anchor, tag, f) })),
    ]) },
  ]);
}

function renderShelf(ws, tags) {
  if (!tags.some(t => t.id === notesUi.tag)) notesUi.tag = '';
  const shelf = node(ws, 'div', '', 'obs-gallery-wrap');
  shelf.id = 'note-shelf';
  const shell = node(shelf, 'section', '', 'obs-gallery-shell');
  const head = node(shell, 'div', '', 'obs-gallery-head');
  node(head, 'h1', '想法刊物', 'obs-gallery-title');
  const sort = node(head, 'div', '', 'mode-seg');
  for (const [id, name] of [['recent', '最近'], ['title', '标题']]) {
    const b = button(sort, name, () => { notesUi.sort = id; notesUi.shelfTop = 0; render(); }, notesUi.sort === id ? 'active' : '');
    b.setAttribute('aria-pressed', String(notesUi.sort === id));
  }

  const search = node(head, 'div', '', 'shelf-search');
  const input = node(search, 'input');
  input.type = 'search';
  input.placeholder = '搜索标题、标签或摘要';
  input.setAttribute('aria-label', input.placeholder);
  input.value = notesUi.query;
  const quick = button(search, 'Ctrl K', openQuickSwitcherModal, 'quick-trigger');
  quick.title = '快速跳转 (Ctrl+K / Ctrl+P)';
  quick.setAttribute('aria-label', quick.title);
  const scan = button(head, '', async () => {
    await action({ action: 'noteTree' });
    showBanner('已重新扫描本地笔记和 Obsidian 目录');
  }, 'shelf-rescan');
  scan.title = '重新扫描磁盘与 Obsidian 同步目录';
  scan.setAttribute('aria-label', scan.title);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M21 4v6h-6M3 20v-6h6M21 10a9 9 0 0 0-17-2M3 14a9 9 0 0 0 17 2');
  svg.append(path);
  scan.append(svg);
  const batchToggle = button(head, notesUi.batchMode ? '退出管理' : '批量管理', () => {
    notesUi.batchMode = !notesUi.batchMode;
    if (!notesUi.batchMode) notesUi.batchSelected.clear();
    render();
  }, notesUi.batchMode ? 'primary' : 'soft');
  batchToggle.title = '批量移动或删除笔记';
  button(head, '模型设置', openVideoModelSettings, 'soft').title = '视频转写与成文模型设置';
  button(head, '回收站', openNotesTrash, 'soft');
  button(head, '＋ 新建笔记', () => createNewNote(), 'primary').title = '新建笔记 (Ctrl+N)';
  queueMicrotask(loadVideoJobs);

  const filters = node(shell, 'div', '', 'obs-gallery-filters');
  const chip = (id, name, count, tag) => {
    const b = button(filters, '', () => {
      notesUi.tag = id;
      notesUi.shelfTop = 0;
      render();
    }, 'obs-gchip' + (notesUi.tag === id ? ' active' : ''));
    b.setAttribute('aria-pressed', String(notesUi.tag === id));
    b.title = name;
    if (tag) {
      applyTagVars(b, tag.color);
      node(b, 'span', '', 'tag-dot');
      b.oncontextmenu = e => { e.preventDefault(); tagMenu(b, tag); };
      b.ondragover = e => { e.preventDefault(); b.classList.add('is-drop-target'); };
      b.ondragleave = () => b.classList.remove('is-drop-target');
      b.ondrop = e => {
        e.preventDefault();
        b.classList.remove('is-drop-target');
        const key = e.dataTransfer.getData('application/x-zian-note');
        const note = cards.find(n => JSON.stringify([n.tagId, n.relPath]) === key);
        if (note && note.tagId !== id) moveNoteToTarget(note, id).catch(noteError);
      };
    }
    node(b, 'span', name, 'chip-name');
    node(b, 'span', String(count), 'chip-count');
  };
  chip('', '全部', state.noteTree?.totalNotes || 0);
  for (const tag of tags) chip(tag.id, tag.name, tag.noteCount, tag);
  const activeTag = tags.find(t => t.id === notesUi.tag);
  if (activeTag) {
    button(filters, `编辑「${activeTag.name}」`, () => openTagEditModal(activeTag), 'obs-icon-btn').title = '编辑当前标签名称、颜色或 Obsidian 目录';
  }
  button(filters, '＋ 标签', () => openTagEditModal(), 'obs-icon-btn').title = '新增标签';
  button(filters, '管理标签', b => noteMenu(b, tags.map(t => ({
    label: t.name, hint: t.obsidianMissing ? '路径离线' : t.obsidianSynced ? 'Obsidian' : '本地',
    dotColor: getColorInfo(t.color).hex, onClick: () => tagMenu(b, t),
  }))), 'obs-icon-btn').disabled = !tags.length;

  const batchSlot = node(shell, 'div', '');
  const grid = node(shelf, 'div', '', 'obs-gallery-grid');
  let cards;
  const noteRefKey = n => `${n.tagId}::${n.relPath}`;
  function drawBatchBar() {
    batchSlot.replaceChildren();
    if (!notesUi.batchMode) return;
    const bar = node(batchSlot, 'div', '', 'shelf-batch-bar');
    const selectedNotes = cards.filter(n => notesUi.batchSelected.has(noteRefKey(n)));
    node(bar, 'strong', `已选 ${selectedNotes.length} 篇`);
    button(bar, '全选当前', () => {
      for (const n of cards) notesUi.batchSelected.add(noteRefKey(n));
      drawCards();
    }, 'soft');
    button(bar, '清空', () => {
      notesUi.batchSelected.clear();
      drawCards();
    }, 'ghost').disabled = !selectedNotes.length;
    button(bar, '移动标签', b => {
      if (!selectedNotes.length) return;
      noteMenu(b, tags.map(t => ({
        label: t.name, dotColor: getColorInfo(t.color).hex,
        onClick: async () => {
          let moved = 0;
          for (const n of selectedNotes) {
            if (n.tagId === t.id) continue;
            await action({ action: 'noteMove', fromTagId: n.tagId, relPath: n.relPath, toTagId: t.id, toFolder: '' }, false);
            moved++;
          }
          notesUi.batchSelected.clear();
          notesUi.batchMode = false;
          showBanner(`已移动 ${moved} 篇笔记至「${t.name}」`, 'ok');
          render();
        },
      })));
    }, 'soft').disabled = !selectedNotes.length || tags.length < 2;
    button(bar, '批量删除', async () => {
      if (!selectedNotes.length) return;
      const ok = await confirmDialog({
        title: '批量移入回收站',
        message: `将选中的 ${selectedNotes.length} 篇笔记移入回收站？之后可以从「想法 → 回收站」恢复。`,
        confirmText: `移入回收站 (${selectedNotes.length})`,
        cancelText: '取消',
        danger: true,
      });
      if (!ok) return;
      for (const n of selectedNotes) {
        await action({ action: 'noteDelete', tagId: n.tagId, relPath: n.relPath }, false);
      }
      const nCount = selectedNotes.length;
      notesUi.batchSelected.clear();
      notesUi.batchMode = false;
      showBanner(`已将 ${nCount} 篇笔记移入回收站`, 'ok');
      render();
    }, 'danger-btn').disabled = !selectedNotes.length;
    button(bar, '退出管理', () => {
      notesUi.batchMode = false;
      notesUi.batchSelected.clear();
      render();
    }, 'ghost push');
  }
  function cardActionMenu(anchor, n) {
    noteMenu(anchor, [
      { label: '打开笔记', onClick: () => openNoteByRef(n.tagId, n.relPath) },
      { label: '移动到标签', onClick: () => noteMenu(anchor, tags.filter(t => t.id !== n.tagId).map(t => ({
        label: t.name, dotColor: getColorInfo(t.color).hex,
        onClick: () => moveNoteToTarget(n, t.id),
      }))) },
      '---',
      { label: '移入回收站', danger: true, onClick: () => deleteEntry(n.tagId, n) },
    ]);
  }
  function drawCards() {
    cards = shelfNotes();
    drawBatchBar();
    grid.replaceChildren();
    if (!cards.length) {
      const empty = node(grid, 'div', '', 'obs-empty-pane');
      node(empty, 'p', notesUi.query ? '没有匹配的笔记' : '这里还没有笔记');
      if (notesUi.query) button(empty, '清空搜索', () => { input.value = ''; input.oninput(); input.focus(); }, 'soft');
      else button(empty, '＋ 写下第一篇', () => createNewNote(), 'primary');
    }
    for (const n of cards) {
      const tag = tags.find(t => t.id === n.tagId);
      const rk = noteRefKey(n);
      const isSelected = notesUi.batchMode && notesUi.batchSelected.has(rk);
      const card = node(grid, 'div', '', 'obs-digest-card' + (isSelected ? ' is-selected' : ''));
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      card.title = n.relPath;
      card.draggable = !notesUi.batchMode;
      card.ondragstart = e => e.dataTransfer.setData('application/x-zian-note', JSON.stringify([n.tagId, n.relPath]));
      const toggleSelect = () => {
        if (notesUi.batchSelected.has(rk)) notesUi.batchSelected.delete(rk);
        else notesUi.batchSelected.add(rk);
        drawCards();
      };
      card.onclick = () => {
        if (notesUi.batchMode) toggleSelect();
        else openNoteByRef(n.tagId, n.relPath);
      };
      card.onkeydown = e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          card.click();
        }
      };
      card.oncontextmenu = e => {
        if (notesUi.batchMode) return;
        e.preventDefault();
        cardActionMenu(card, n);
      };
      applyTagVars(card, n.tagColor);
      const cover = node(card, 'div', '', 'obs-digest-cover');
      const leftMeta = node(cover, 'div', '');
      leftMeta.style.display = 'inline-flex';
      leftMeta.style.alignItems = 'center';
      if (notesUi.batchMode) {
        const chk = node(leftMeta, 'input');
        chk.type = 'checkbox';
        chk.className = 'obs-card-check';
        chk.checked = isSelected;
        chk.setAttribute('aria-label', `选择笔记 ${n.title}`);
        chk.onclick = e => { e.stopPropagation(); toggleSelect(); };
      }
      const badge = node(leftMeta, 'span', '', 'obs-digest-tag');
      node(badge, 'span', '', 'tag-dot');
      node(badge, 'span', n.tagName, 'chip-name');
      const rightMeta = node(cover, 'div', '');
      rightMeta.style.display = 'inline-flex';
      rightMeta.style.alignItems = 'center';
      rightMeta.style.gap = '4px';
      if (tag?.obsidianPath) node(rightMeta, 'small', tag.obsidianSynced ? 'Obsidian' : '路径离线', 'sync-badge').title = tag.obsidianPath;
      if (!notesUi.batchMode) {
        const moreBtn = button(rightMeta, '⋯', b => cardActionMenu(b, n), 'obs-card-more');
        moreBtn.setAttribute('aria-label', `更多操作：${n.title}`);
        moreBtn.title = '移动标签或移入回收站';
        moreBtn.onclick = e => { e.stopPropagation(); cardActionMenu(moreBtn, n); };
      }
      const body = node(card, 'div', '', 'obs-digest-body');
      node(body, 'h2', n.title, 'obs-digest-title');
      node(body, 'p', n.snippet || '暂无正文，点开写下你的想法…', 'obs-digest-excerpt');
      const foot = node(body, 'div', '', 'obs-digest-foot');
      node(foot, 'span', new Date(n.updatedAt).toLocaleDateString('zh-CN'));
      node(foot, 'span', notesUi.batchMode ? (isSelected ? '✓ 已选' : '点选') : '打开 →');
    }
  }
  input.oninput = () => { notesUi.query = input.value; drawCards(); };
  input.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing && cards.length) openNoteByRef(cards[0].tagId, cards[0].relPath);
  };
  drawCards();
  shelf.scrollTop = notesUi.shelfTop;
  shelf.onscroll = () => { notesUi.shelfTop = shelf.scrollTop; };
}

// 镜像脱离文档流。只在折行数改变时写入可见控件，保留真实选区、撤销栈和滚动位置。
function noteMeasurements(ws, canvas) {
  const mirror = node(ws, 'div', '', 'note-mirror');
  mirror.setAttribute('aria-hidden', 'true');
  function fit(ta, follow = false) {
    const rect = ta.getBoundingClientRect();
    if (!rect.width) return;
    const style = window.getComputedStyle?.(ta);
    if (style) {
      mirror.style.font = style.font;
      mirror.style.letterSpacing = style.letterSpacing;
    }
    mirror.style.width = `${rect.width}px`;
    mirror.textContent = ta.value + '\u200b';
    const bounds = mirror.getBoundingClientRect();
    const height = `${bounds.height}px`;
    if (ta.style.height !== height) ta.style.height = height;
    if (ta.scrollTop) ta.scrollTop = 0;
    if (!follow || document.activeElement !== ta || !mirror.firstChild) return;
    // 仅在光标将离开可见区域或被底部翻篇条遮住时，做最小幅度跟随。
    const range = document.createRange();
    range.setStart(mirror.firstChild, ta.selectionEnd);
    range.collapse(true);
    const caret = range.getBoundingClientRect();
    if (!caret.height) return;
    const view = canvas.getBoundingClientRect();
    const top = rect.top + caret.top - bounds.top;
    const bottom = top + caret.height;
    if (top < view.top + 8) canvas.scrollTop += top - view.top - 8;
    else if (bottom > view.bottom - 76) canvas.scrollTop += bottom - view.bottom + 76;
  }
  function refit() {
    for (const ta of ws.querySelectorAll('textarea')) fit(ta);
  }
  return { fit, refit };
}

// 用点击点之前的可见文本定位长段落，Markdown 标记和别名用最近的文本片段校准。
function blockClickOffset(e, rendered, raw) {
  if (!e || !document.createRange) return raw.length;
  const hit = document.caretPositionFromPoint?.(e.clientX, e.clientY);
  const range = document.createRange();
  if (hit) range.setStart(hit.offsetNode, hit.offset);
  else {
    const old = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (!old) return raw.length;
    range.setStart(old.startContainer, old.startOffset);
  }
  if (!rendered.contains(range.startContainer)) return raw.length;
  const before = document.createRange();
  before.selectNodeContents(rendered);
  before.setEnd(range.startContainer, range.startOffset);
  const pos = before.toString().length;
  const text = rendered.textContent;
  if (raw === text) return pos;
  const part = text.slice(pos, pos + 12);
  const match = part && raw.indexOf(part, Math.max(0, pos - 1));
  return part && match >= 0 ? match : Math.min(raw.length, pos);
}

function renderNotesWorkspace(root) {
  const ws = node(root, 'div', '', 'obs-workspace');
  const tags = state.noteTree?.tags || [];
  if (!notesUi.currentNote) return renderShelf(ws, tags);
  const cur = notesUi.currentNote;
  const tag = tags.find(t => t.id === cur.tagId);
  if (!tag) return;
  applyTagVars(ws, tag.color);
  ws.classList.add('note-reader');
  const topbar = node(ws, 'div', '', 'obs-topbar');
  // 在排版与大纲面板操作时保留原编辑控件、光标和撤销栈。
  topbar.onmousedown = e => {
    if (document.activeElement?.tagName === 'TEXTAREA' && e.target.closest('button')) e.preventDefault();
  };
  button(topbar, '← 返回刊物', backToShelf, 'obs-icon-btn');
  const status = node(topbar, 'span', notesUi.saveStatus);
  status.id = 'obs-save-indicator';
  status.setAttribute('role', 'status');
  const order = notesUi.order;
  const index = order.findIndex(n => sameNote(n, cur));
  const dock = node(topbar, 'div', '', 'reader-dock');
  function turn(step) {
    const next = order[(index + step + order.length) % order.length];
    return openNoteByRef(next.tagId, next.relPath);
  }
  button(dock, '← 上一篇', () => turn(-1)).disabled = order.length < 2;
  node(dock, 'span', `${index + 1} / ${order.length}`);
  button(dock, '下一篇 →', () => turn(1)).disabled = order.length < 2;
  button(topbar, '快速跳转', openQuickSwitcherModal, 'obs-icon-btn jump-note').title = '快速跳转 (Ctrl+K / Ctrl+P)';
  const seg = node(topbar, 'div', '', 'mode-seg');

  const canvas = node(ws, 'div', '', 'obs-canvas-scroll');
  const doc = node(canvas, 'article', '', 'obs-doc');
  const hero = node(doc, 'div', '', 'obs-doc-hero');
  const props = node(hero, 'div', '', 'obs-props');
  const selector = button(props, '', b => noteMenu(b, [
    ...tags.map(t => ({
      label: t.name, dotColor: getColorInfo(t.color).hex, active: t.id === cur.tagId,
      hint: t.id === cur.tagId ? '当前标签' : (t.obsidianSynced ? '移入 Obsidian' : '移入此分类'),
      onClick: () => t.id !== cur.tagId && moveNoteToTarget(cur, t.id),
    })),
    '---', { label: '＋ 新建标签', onClick: () => openTagEditModal() },
  ]), 'obs-tag-pill');
  selector.title = '切换唯一标签并移动 .md 文件';
  node(selector, 'span', '', 'tag-dot');
  node(selector, 'span', tag.name, 'chip-name');
  node(selector, 'span', '▾');
  const sync = button(props, tag.obsidianSynced ? '已直连 Obsidian · 设置' :
    tag.obsidianMissing ? '路径离线 · 同步设置' : '本地保存 · 绑定 Obsidian', () => openTagObsidianSyncModal(tag), 'sync-link');
  sync.title = tag.obsidianPath || tag.activeRoot;
  const related = state.topics?.find(t => t.active && t.query && t.note === JSON.stringify([cur.tagId,cur.relPath]));
  if (related) button(props, '相关论文', () => { location.hash = 'topics/inbox/' + related.id; }, 'sync-link');

  const title = node(hero, 'textarea', '', 'obs-inline-title');
  title.id = 'obs-inline-title';
  title.rows = 1;
  title.placeholder = '无标题笔记';
  title.setAttribute('aria-label', '笔记标题');
  title.value = notesUi.titleDraft;
  const meta = node(hero, 'div', '', 'note-meta');
  const file = node(meta, 'span', '', 'note-file');
  const stats = node(meta, 'span');
  const body = node(doc, 'div', '', 'obs-doc-body');
  const { fit, refit } = noteMeasurements(ws, canvas);
  const aside = node(ws, 'aside', '', 'obs-aside');
  const defaultOpen = typeof window.innerWidth === 'number' ? window.innerWidth >= 1080 : false;
  aside.hidden = !defaultOpen;
  ws.classList?.toggle?.('has-outline', defaultOpen);

  // Zotero 风格图标切换栏：批注与高亮 / 文档大纲 / 搜索
  const asideTabs = node(aside, 'div', '', 'obs-aside-tabs');
  asideTabs.setAttribute('role', 'tablist');
  asideTabs.setAttribute('aria-label', '侧栏视图');
  const svgIcon = (parent, pathD) => {
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', pathD);
    s.append(p);
    parent.append(s);
  };
  const tabMarks = button(asideTabs, '', () => switchAsideTab('marks'), 'aside-tab-btn');
  tabMarks.setAttribute('role', 'tab');
  tabMarks.title = '高亮与批注';
  tabMarks.setAttribute('aria-label', '高亮与批注');
  svgIcon(tabMarks, 'M6 4h9l4 4v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm8 0v5h5M8 13h8M8 17h5');
  const marksBadge = node(tabMarks, 'span', '', 'aside-tab-count');
  marksBadge.hidden = true;

  const tabOutline = button(asideTabs, '', () => switchAsideTab('outline'), 'aside-tab-btn');
  tabOutline.setAttribute('role', 'tab');
  tabOutline.title = '文档大纲';
  tabOutline.setAttribute('aria-label', '文档大纲');
  svgIcon(tabOutline, 'M4 6h2M9 6h11M4 12h2M9 12h11M4 18h2M9 18h11');

  const searchWrap = node(aside, 'div', '', 'aside-search-box');
  searchWrap.hidden = !notesUi.asideSearchOpen;
  const searchInput = node(searchWrap, 'input');
  searchInput.type = 'search';
  searchInput.placeholder = '筛选大纲或批注…';
  searchInput.setAttribute('aria-label', searchInput.placeholder);
  searchInput.value = notesUi.asideQuery;

  const tabSearch = button(asideTabs, '', () => {
    notesUi.asideSearchOpen = !notesUi.asideSearchOpen;
    searchWrap.hidden = !notesUi.asideSearchOpen;
    tabSearch.classList.toggle('active', notesUi.asideSearchOpen);
    if (notesUi.asideSearchOpen) searchInput.focus();
    else if (notesUi.asideQuery) {
      notesUi.asideQuery = '';
      searchInput.value = '';
      lastHeadings = '';
      lastMarks = '';
      updateStatsAndOutline();
    }
  }, 'aside-tab-btn push');
  tabSearch.title = '筛选当前侧栏';
  tabSearch.setAttribute('aria-label', '筛选当前侧栏');
  svgIcon(tabSearch, 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16-4.35-4.35');
  tabSearch.classList.toggle('active', notesUi.asideSearchOpen);

  const marksSec = node(aside, 'div', '', 'obs-aside-sec');
  const outline = node(aside, 'div', '', 'obs-aside-sec');
  const links = node(aside, 'div', '', 'obs-aside-sec');
  let lastHeadings = '';
  let lastMarks = '';
  let editor;

  function applyAsideTab() {
    const isMarks = notesUi.asideTab === 'marks';
    tabMarks.classList.toggle('active', isMarks);
    tabMarks.setAttribute('aria-selected', String(isMarks));
    tabOutline.classList.toggle('active', !isMarks);
    tabOutline.setAttribute('aria-selected', String(!isMarks));
    marksSec.hidden = !isMarks;
    outline.hidden = isMarks;
    links.hidden = !isMarks;
  }
  function switchAsideTab(tab) {
    notesUi.asideTab = tab;
    try { localStorage.setItem('zian-aside-tab', tab); } catch {}
    applyAsideTab();
    lastHeadings = '';
    lastMarks = '';
    updateStatsAndOutline();
  }
  searchInput.oninput = () => {
    notesUi.asideQuery = searchInput.value;
    lastHeadings = '';
    lastMarks = '';
    updateStatsAndOutline();
  };
  applyAsideTab();

  const noteKey = `${cur.tagId}::${cur.relPath}`;
  let scrollPersistTimer = null;
  function saveNoteScroll(top) {
    const y = Math.max(0, Math.round(top || 0));
    notesUi.scrollByNote[noteKey] = y;
    clearTimeout(scrollPersistTimer);
    scrollPersistTimer = setTimeout(() => {
      try {
        const keys = Object.keys(notesUi.scrollByNote);
        if (keys.length > 80) {
          for (const k of keys.slice(0, keys.length - 80)) delete notesUi.scrollByNote[k];
        }
        localStorage.setItem('zian-note-scrolls', JSON.stringify(notesUi.scrollByNote));
      } catch {}
    }, 180);
  }
  function restoreNoteScroll() {
    const y = Number(notesUi.scrollByNote[noteKey] || 0);
    if (y > 0) canvas.scrollTop = y;
  }
  canvas.onscroll = () => {
    if (notesUi.currentNote === cur) saveNoteScroll(canvas.scrollTop);
  };

  function syncTitle() {
    if (title.value !== cur.title) title.value = cur.title;
    fit(title);
    file.textContent = new Date(cur.updatedAt).toLocaleDateString('zh-CN') + (cur.folder ? ` · ${cur.folder}` : '');
    file.title = cur.filepath;
    const backlinks = getAllFlatNotes().filter(n => !sameNote(n, cur) &&
      n.wikilinks?.some(w => [cur.title, cur.relPath.replace(/\.md$/i, '')].some(s => s.toLowerCase() === w.toLowerCase())));
    links.replaceChildren();
    node(links, 'div', `反向链接 (${backlinks.length})`, 'obs-aside-head');
    if (!backlinks.length) node(links, 'small', `在其他笔记中输入 [[${cur.title}]] 即可关联。`);
    for (const n of backlinks) {
      const b = button(links, '', () => openNoteByRef(n.tagId, n.relPath), 'backlink-card');
      applyTagVars(b, n.tagColor);
      node(b, 'span', '', 'tag-dot');
      node(b, 'strong', n.title);
      if (n.snippet) node(b, 'small', n.snippet);
    }
  }

  function updateStatsAndOutline() {
    const raw = cur.body;
    const tasks = raw.replace(/```[\s\S]*?```/g, '').match(/^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]+/gm) || [];
    const text = `${raw.replace(/\s/g, '').length} 字 · ${raw ? raw.split('\n').length : 0} 行` +
      (tasks.length ? ` · 待办 ${tasks.filter(s => /\[x\]/i.test(s)).length}/${tasks.length}` : '');
    if (stats.textContent !== text) stats.textContent = text;
    if (aside.hidden) return;
    const q = (notesUi.asideQuery || '').trim().toLowerCase();
    const allMarks = window.ZianMarkdown.extractHighlights?.(raw) || [];
    marksBadge.textContent = String(allMarks.length);
    marksBadge.hidden = allMarks.length === 0;
    const marks = q ? allMarks.filter(m => m.text.toLowerCase().includes(q) || (m.note || '').toLowerCase().includes(q)) : allMarks;
    const markSig = JSON.stringify([q, marks.map(m => [m.kind, m.text, m.note, m.start, m.end])]);
    if (lastMarks !== markSig) {
      lastMarks = markSig;
      marksSec.replaceChildren();
      node(marksSec, 'div', `高亮与批注 (${marks.length})`, 'obs-aside-head');
      if (!marks.length) node(marksSec, 'small', q ? '没有匹配的批注或高亮。' : '选中文字可一键高亮或划线，在这里集中查看、加批注或一键清除。');
      marks.forEach(mk => {
        const card = node(marksSec, 'div', '', 'mark-card' + (mk.kind === 'underline' ? ' is-underline' : ''));
        const headRow = node(card, 'div', '', 'mark-card-head');
        const quote = button(headRow, mk.text, () => {
          editor.jump({ line: mk.line, text: mk.text, highlight: true }, -1);
          if (window.innerWidth < 1080) toggleOutline();
        }, 'mark-item');
        quote.title = (mk.kind === 'underline' ? '点击定位划线：' : '点击定位高亮：') + mk.text;

        const acts = node(headRow, 'div', '', 'mark-actions');
        const noteBtn = button(acts, '✎', () => openNoteEditor(), 'mark-act-btn');
        noteBtn.title = mk.note ? '编辑批注' : '添加批注';
        noteBtn.setAttribute('aria-label', noteBtn.title);

        const clearBtn = button(acts, '×', () => {
          let norm = cur.body.replace(/\r\n?/g, '\n');
          const spans = [...(mk.spans || [{ start: mk.start, end: mk.end, innerRaw: mk.innerRaw }])]
            .sort((a, b) => b.start - a.start);
          const top = canvas.scrollTop;
          for (const sp of spans) {
            if (norm.slice(sp.start, sp.end).includes(sp.innerRaw)) {
              norm = norm.slice(0, sp.start) + sp.innerRaw + norm.slice(sp.end);
            }
          }
          cur.body = norm;
          lastMarks = '';
          changed();
          editor?.rerender?.();
          canvas.scrollTop = top;
        }, 'mark-act-btn danger');
        clearBtn.title = mk.spans?.length > 1 ? `整体清除这 ${mk.spans.length} 段标记（保留原文）` : '清除此条高亮/划线（保留原文）';
        clearBtn.setAttribute('aria-label', '清除此条高亮/划线（保留原文）');

        const noteSlot = node(card, 'div', '');
        const renderNotePreview = () => {
          noteSlot.replaceChildren();
          if (mk.note) {
            const p = node(noteSlot, 'p', mk.note, 'mark-note-text');
            p.title = '点击编辑批注';
            p.style.cursor = 'pointer';
            p.onclick = openNoteEditor;
          }
        };
        const openNoteEditor = () => {
          noteSlot.replaceChildren();
          const box = node(noteSlot, 'div', '', 'mark-note-editor');
          const ta = node(box, 'textarea');
          ta.placeholder = '写下你的批注或想法…';
          ta.value = mk.note || '';
          const btns = node(box, 'div', '', 'mark-note-editor-btns');
          const save = () => {
            const clean = ta.value.replace(/-->/g, '—>').trim();
            const norm = cur.body.replace(/\r\n?/g, '\n');
            const wrapped = mk.kind === 'mark' ? `==${mk.innerRaw}==` : `<u>${mk.innerRaw}</u>`;
            const metaParts = [];
            if (mk.gid) metaParts.push(`gid:${mk.gid}`);
            if (clean) metaParts.push(`note: ${clean}`);
            const nextChunk = metaParts.length ? `${wrapped}<!-- ${metaParts.join(' ')} -->` : wrapped;
            const top = canvas.scrollTop;
            cur.body = norm.slice(0, mk.start) + nextChunk + norm.slice(mk.end);
            lastMarks = '';
            changed();
            editor?.rerender?.();
            canvas.scrollTop = top;
          };
          button(btns, '取消', renderNotePreview, 'ghost');
          button(btns, '保存', save, 'primary');
          ta.onkeydown = e => {
            if (e.key === 'Escape') { e.preventDefault(); renderNotePreview(); }
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); save(); }
          };
          ta.focus();
        };
        renderNotePreview();
      });
    }
    const allHeadings = window.ZianMarkdown.extractHeadings(raw);
    const headings = q ? allHeadings.filter(h => h.text.toLowerCase().includes(q)) : allHeadings;
    const signature = JSON.stringify([q, headings]);
    if (lastHeadings === signature) return;
    lastHeadings = signature;
    outline.replaceChildren();
    node(outline, 'div', '文档大纲', 'obs-aside-head');
    if (!headings.length) node(outline, 'small', q ? '没有匹配的章节标题。' : '使用 # 标题自动生成章节目录');
    headings.forEach((h, index) => {
      const b = button(outline, h.text, () => {
        for (const el of outline.querySelectorAll('.outline-item')) el.classList.remove('is-active');
        b.classList.add('is-active');
        editor.jump(h, index);
        if (window.innerWidth < 1080) toggleOutline();
      }, 'outline-item');
      b.dataset.level = String(h.level);
      b.title = h.text;
      b.style.paddingLeft = `${10 + (h.level - 1) * 12}px`;
    });
  }

  function changed() {
    scheduleNoteSave();
    updateStatsAndOutline();
  }

  function focusBody() { editor.focus?.(); }
  function rename() {
    if (notesUi.mode === 'preview') switchMode('live');
    title.focus({ preventScroll: true });
    title.select();
    canvas.scrollTop = 0;
  }
  title.oninput = () => {
    notesUi.titleDraft = title.value;
    fit(title, true);
    noteStatus(title.value === cur.title && !notesUi.dirty ? '已自动保存' : '标题编辑中…');
  };
  title.onblur = () => {
    if (notesUi.titleDraft !== cur.title) flushNoteSave().catch(noteError);
  };
  title.onkeydown = async e => {
    if (e.isComposing || title.readOnly) return;
    if (e.key === 'Escape') {
      notesUi.titleDraft = cur.title;
      notesUi.renamePending = false;
      syncTitle();
      el('error').textContent = '';
      if (!notesUi.dirty) noteStatus('已自动保存');
      flushNoteSave().catch(noteError);
      return;
    }
    if (e.key === 'Enter' || (e.key === 'ArrowDown' && title.selectionStart === title.value.length)) {
      e.preventDefault();
      try {
        await flushNoteSave();
        if (notesUi.currentNote === cur && document.activeElement === title) focusBody();
      } catch { /* 保存失败时保留选区与原始输入 */ }
    }
  };

  const modes = [['live', '实时预览'], ['source', '源码'], ['preview', '阅读']];
  const controls = modes.map(([key, label]) => {
    const b = button(seg, label, () => switchMode(key));
    b.title = label + ' (Ctrl+E)';
    return b;
  });
  function switchMode(mode) {
    if (editor && mode === notesUi.mode) return;
    editor?.dispose?.();
    closeFloatingMenu();
    const top = canvas.scrollTop;
    notesUi.mode = mode;
    title.readOnly = mode === 'preview';
    controls.forEach((b, i) => {
      b.classList.toggle('active', modes[i][0] === mode);
      b.setAttribute('aria-pressed', String(modes[i][0] === mode));
    });
    body.replaceChildren();
    editor = renderNoteBody(body, cur, canvas, fit, changed, title);
    canvas.scrollTop = top;
  }

  const prefs = node(topbar, 'div', '', 'ed-prefs-pop');
  prefs.hidden = true;
  const aa = button(topbar, 'Aa', () => {
    prefs.hidden = !prefs.hidden;
    aa.setAttribute('aria-expanded', String(!prefs.hidden));
  }, 'obs-icon-btn');
  aa.title = '阅读纸色、字体与字号';
  function toggleOutline() {
    aside.hidden = !aside.hidden;
    ws.classList?.toggle?.('has-outline', !aside.hidden);
    outlineBtn.setAttribute('aria-expanded', String(!aside.hidden));
    updateStatsAndOutline();
    refit();
  }
  const outlineBtn = button(topbar, '大纲', toggleOutline, 'obs-icon-btn');
  outlineBtn.setAttribute('aria-expanded', String(!aside.hidden));
  const more = button(topbar, '⋯', b => noteMenu(b, [
    { label: '重命名笔记', hint: 'F2', onClick: rename },
    { label: '在 Obsidian 中打开', onClick: () => window.open?.('obsidian://open?path=' + encodeURIComponent(cur.filepath)) },
    { label: '在资源管理器中定位', onClick: () => action({ action: 'openNotePath', targetPath: cur.filepath }, false) },
    { label: '移动到文件夹', onClick: () => noteMenu(b, [
      { label: '标签根目录', onClick: () => moveNoteToTarget(cur, tag.id) },
      ...folderPaths(tag).map(f => ({ label: f.relPath, onClick: () => moveNoteToTarget(cur, tag.id, f.relPath) })),
    ]) },
    '---', { label: '移入回收站', danger: true, onClick: () => deleteEntry(cur.tagId, cur) },
  ]), 'obs-icon-btn note-more');
  more.setAttribute('aria-label', '更多笔记操作');
  function closePrefs() {
    prefs.hidden = true;
    aa.setAttribute('aria-expanded', 'false');
  }
  ws.onpointerdown = e => {
    if (!prefs.contains(e.target) && !aa.contains(e.target)) closePrefs();
  };
  function applyPrefs() {
    ws.dataset.edTheme = notesUi.edTheme;
    ws.dataset.edFont = notesUi.edFont;
    ws.style.setProperty('--ed-font-size', `${notesUi.edFontSize}px`);
    if (/^#[0-9a-fA-F]{6}$/.test(notesUi.edColor)) {
      ws.style.setProperty('--ed-ink', notesUi.edColor);
      ws.style.setProperty('--ed-ink-2', `color-mix(in srgb, ${notesUi.edColor} 68%, var(--ed-paper))`);
    } else {
      ws.style.removeProperty?.('--ed-ink');
      ws.style.removeProperty?.('--ed-ink-2');
    }
    refit();
  }
  function pick(label, key, storage, options) {
    const row = node(prefs, 'div', '', 'ed-prefs-row');
    node(row, 'span', label);
    const buttons = node(row, 'div', '', 'ed-seg');
    for (const [value, name] of options) {
      button(buttons, name, b => {
        notesUi[key] = value;
        try { localStorage.setItem(storage, value); } catch {}
        for (const item of buttons.children) item.classList.toggle('active', item === b);
        applyPrefs();
      }, notesUi[key] === value ? 'active' : '');
    }
  }
  pick('纸色', 'edTheme', 'zian-ed-theme', [['paper', '暖纸'], ['pure', '清爽'], ['night', '夜读']]);
  pick('字体', 'edFont', 'zian-ed-font', [['serif', '宋体'], ['kai', '文楷'], ['sans', '黑体']]);
  const sizeRow = node(prefs, 'div', '', 'ed-prefs-row');
  node(sizeRow, 'span', '字号');
  const size = node(sizeRow, 'div', '', 'ed-seg');
  function resize(delta) {
    notesUi.edFontSize = Math.max(14, Math.min(22, notesUi.edFontSize + delta));
    sizeText.textContent = notesUi.edFontSize + 'px';
    try { localStorage.setItem('zian-ed-font-size', String(notesUi.edFontSize)); } catch {}
    applyPrefs();
  }
  button(size, 'A−', () => resize(-1));
  const sizeText = node(size, 'span', notesUi.edFontSize + 'px');
  button(size, 'A+', () => resize(1));

  const colorRow = node(prefs, 'div', '', 'ed-prefs-row');
  node(colorRow, 'span', '颜色');
  const colors = node(colorRow, 'div', '', 'ed-color-row');
  const presets = [
    ['', '默认', 'var(--ink)'],
    ['#1c2320', '墨黑', '#1c2320'],
    ['#1f5c48', '深林绿', '#1f5c48'],
    ['#5c4028', '暖褐', '#5c4028'],
    ['#2b4a78', '靛青', '#2b4a78'],
    ['#4f5b66', '岩灰', '#4f5b66'],
  ];
  const colorPicker = node(colors, 'input');
  colorPicker.type = 'color';
  colorPicker.className = 'ed-color-picker';
  colorPicker.title = '自定义字体颜色';
  colorPicker.setAttribute('aria-label', '自定义字体颜色');
  colorPicker.value = /^#[0-9a-fA-F]{6}$/.test(notesUi.edColor) ? notesUi.edColor : '#1c2320';
  const swatchBtns = [];
  const syncColorUi = () => {
    for (const [val, btn] of swatchBtns) btn.classList.toggle('active', notesUi.edColor === val);
    if (/^#[0-9a-fA-F]{6}$/.test(notesUi.edColor)) colorPicker.value = notesUi.edColor;
  };
  const setColor = val => {
    notesUi.edColor = val;
    try {
      if (val) localStorage.setItem('zian-ed-color', val);
      else localStorage.removeItem('zian-ed-color');
    } catch {}
    syncColorUi();
    applyPrefs();
  };
  for (const [val, label, bg] of presets) {
    if (!val) continue;
    const sw = button(colors, '', () => setColor(val), 'ed-color-swatch');
    sw.style.background = bg;
    sw.title = label;
    sw.setAttribute('aria-label', `字体颜色：${label}`);
    swatchBtns.push([val, sw]);
  }
  colors.append(colorPicker);
  colorPicker.oninput = () => setColor(colorPicker.value);
  const resetBtn = button(colors, '默认', () => setColor(''), 'ed-color-reset soft');
  resetBtn.title = '恢复当前纸色默认文字颜色';
  swatchBtns.push(['', resetBtn]);
  syncColorUi();

  notesUi.reader = { syncTitle, rename, focusBody, switchMode, closePrefs, refit, dispose: () => editor?.dispose?.() };
  applyPrefs();
  syncTitle();
  switchMode(notesUi.mode);
  updateStatsAndOutline();
  restoreNoteScroll();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(restoreNoteScroll);
}

function renderNoteBody(body, cur, canvas, fit, changed, title) {
  function bindTasks(rendered, read, write) {
    bindRenderedMarkdownInteractions(rendered, (line, _, box) => {
      const rows = read().split('\n');
      if (!/^\s*[-*+]\s+\[[ xX]\]\s/.test(rows[line])) return;
      const done = /^\s*[-*+]\s+\[ \]/.test(rows[line]);
      rows[line] = rows[line].replace(/\[[ xX]\]/, done ? '[x]' : '[ ]');
      box.textContent = done ? '☑' : '☐';
      box.classList.toggle('is-done', done);
      box.parentNode.classList.toggle('is-done', done);
      write(rows.join('\n'));
    });
  }

  function scrollToTop(target, offset = 22) {
    if (!target || !canvas) return;
    const cRect = canvas.getBoundingClientRect?.();
    const tRect = target.getBoundingClientRect?.();
    if (cRect && tRect) {
      canvas.scrollTop = Math.max(0, canvas.scrollTop + (tRect.top - cRect.top) - offset);
    } else {
      target.scrollIntoView?.({ block: 'start' });
    }
  }
  if (notesUi.mode === 'preview') {
    const read = node(body, 'div', '', 'md-render editorial-read');
    let previewBar = null;
    const hidePreviewBar = () => { if (previewBar) previewBar.hidden = true; };
    const paintRead = () => {
      const top = canvas.scrollTop;
      read.innerHTML = cur.body.trim() ? mdHtml(cur.body) : '<p class="sub">暂无正文，按 Ctrl+E 开始撰写。</p>';
      bindTasks(read, () => cur.body, text => { cur.body = text; changed(); });
      canvas.scrollTop = top;
    };
    paintRead();

    function applyPreviewMark(kind, text, occurrence) {
      if (!text) return false;
      const src = cur.body;
      // 跳过围栏代码块，避免误伤代码内容
      const fenceRe = /```[\s\S]*?```/g;
      const protectedRanges = [];
      for (const fm of src.matchAll(fenceRe)) protectedRanges.push([fm.index, fm.index + fm[0].length]);
      const inCode = idx => protectedRanges.some(([a, b]) => idx >= a && idx < b);

      const segments = text.split(/\r?\n+/).map(s => s.trim()).filter(Boolean);
      if (!segments.length) return false;

      if (kind === 'clear') {
        let next = src;
        for (const seg of segments) {
          const escTxt = seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const beforeClear = next;
          next = next.replace(new RegExp(`==(${escTxt})==|<u>(${escTxt})<\\/u>`), '$1$2');
          if (next === beforeClear) {
            const span = findSourceSpan(seg, 0);
            if (span) {
              const [sIdx, eIdx] = span;
              if (next.slice(0, sIdx).endsWith('==') && next.slice(eIdx).startsWith('==')) {
                next = next.slice(0, sIdx - 2) + next.slice(sIdx, eIdx) + next.slice(eIdx + 2);
              } else if (next.slice(0, sIdx).endsWith('<u>') && next.slice(eIdx).startsWith('</u>')) {
                next = next.slice(0, sIdx - 3) + next.slice(sIdx, eIdx) + next.slice(eIdx + 4);
              }
            }
          }
        }
        if (next === src) return false;
        cur.body = next;
        changed();
        paintRead();
        return true;
      }

      // 忽略行内 Markdown 语法（如 **粗体**、*斜体*）匹配渲染文字到原文区间
      function findSourceSpan(textToFind, fromPos) {
        let p = fromPos;
        while ((p = src.indexOf(textToFind, p)) !== -1) {
          if (!inCode(p)) return [p, p + textToFind.length];
          p += textToFind.length;
        }
        const stripped = [];
        const map = [];
        const tagRe = /(\*\*|~~|==|<\/?u>|\*)/g;
        let idx = fromPos;
        while (idx < src.length) {
          if (inCode(idx)) { idx++; continue; }
          tagRe.lastIndex = idx;
          const m = tagRe.exec(src);
          if (m && m.index === idx) { idx += m[0].length; continue; }
          stripped.push(src[idx]);
          map.push(idx);
          idx++;
        }
        const hay = stripped.join('');
        const hit = hay.indexOf(textToFind);
        if (hit === -1) return null;
        let s = map[hit];
        let e = map[hit + textToFind.length - 1] + 1;
        // 如果选区边界紧贴行内粗体/删除线标记（如 **Fireworks**），自动向外扩包以保持配对
        while (s >= 2 && (src.slice(s - 2, s) === '**' || src.slice(s - 2, s) === '~~')) {
          const innerSlice = src.slice(s, e);
          const m = src.slice(s - 2, s);
          if (innerSlice.includes(m)) s -= 2;
          else break;
        }
        while (e + 2 <= src.length && (src.slice(e, e + 2) === '**' || src.slice(e, e + 2) === '~~')) {
          const innerSlice = src.slice(s, e);
          const m = src.slice(e, e + 2);
          if (innerSlice.includes(m)) e += 2;
          else break;
        }
        return [s, e];
      }

      if (segments.length > 1) {
        // 跨段：逐段包裹并挂载同一 gid，左侧自动合并为同一张批注卡片
        const gid = Math.random().toString(36).slice(2, 8);
        const tag = `<!-- gid:${gid} -->`;
        let cursor = 0;
        let out = '';
        let matched = 0;
        for (const seg of segments) {
          const span = findSourceSpan(seg, cursor);
          if (!span) continue;
          const [start, end] = span;
          const inner = src.slice(start, end);
          const before = src.slice(cursor, start);
          const after = src.slice(end);
          const already = kind === 'mark'
            ? (before.endsWith('==') && after.startsWith('=='))
            : (before.endsWith('<u>') && after.startsWith('</u>'));
          out += before + (already ? inner : (kind === 'mark' ? `==${inner}==${tag}` : `<u>${inner}</u>${tag}`));
          cursor = end;
          matched++;
        }
        if (!matched) return false;
        out += src.slice(cursor);
        cur.body = out;
        changed();
        paintRead();
        return true;
      }

      const single = segments[0];
      let foundIdx = -1;
      let foundEnd = -1;
      let seen = 0;
      let pos = 0;
      while ((pos = src.indexOf(single, pos)) !== -1) {
        if (!inCode(pos)) {
          if (seen === occurrence) { foundIdx = pos; foundEnd = pos + single.length; break; }
          seen++;
        }
        pos += single.length;
      }
      if (foundIdx === -1) {
        const span = findSourceSpan(single, 0);
        if (!span) return false;
        [foundIdx, foundEnd] = span;
      }
      const matchedText = src.slice(foundIdx, foundEnd);
      const before = src.slice(0, foundIdx);
      const after = src.slice(foundEnd);
      if (kind === 'mark') {
        if (before.endsWith('==') && after.startsWith('==')) return true;
        cur.body = `${before}==${matchedText}==${after}`;
      } else {
        if (before.endsWith('<u>') && after.startsWith('</u>')) return true;
        cur.body = `${before}<u>${matchedText}</u>${after}`;
      }
      changed();
      paintRead();
      return true;
    }

    function ensurePreviewBar() {
      if (previewBar) return previewBar;
      const bar = document.createElement('div');
      bar.className = 'sel-format-bar';
      bar.hidden = true;
      bar.setAttribute('role', 'toolbar');
      bar.setAttribute('aria-label', '阅读标记工具条');
      bar.onmousedown = e => e.preventDefault();
      document.body?.append?.(bar);
      previewBar = bar;
      return bar;
    }

    function checkPreviewSelection() {
      const sel = window.getSelection?.();
      if (!sel || sel.isCollapsed || !sel.rangeCount) { hidePreviewBar(); return; }
      const range = sel.getRangeAt(0);
      if (!read.contains(range.commonAncestorContainer)) { hidePreviewBar(); return; }
      const text = sel.toString().trim();
      if (!text) { hidePreviewBar(); return; }
      const rect = range.getBoundingClientRect?.();
      if (!rect || (!rect.width && !rect.height)) { hidePreviewBar(); return; }

      // 计算选区在正文纯文本中第几次出现，避免误标同词
      let occ = 0;
      try {
        const pre = range.cloneRange();
        pre.selectNodeContents(read);
        pre.setEnd(range.startContainer, range.startOffset);
        const beforeText = pre.toString();
        let p = 0;
        while ((p = beforeText.indexOf(text, p)) !== -1) { occ++; p += text.length; }
      } catch {}

      const parentEl = range.commonAncestorContainer.nodeType === 1
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement;
      const isMarked = Boolean(parentEl?.closest?.('mark.md-mark, u.md-underline'));

      const bar = ensurePreviewBar();
      bar.replaceChildren();
      const mk = (label, title, action) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sf-btn';
        b.textContent = label;
        b.title = title;
        b.onmousedown = e => e.preventDefault();
        b.onclick = () => {
          applyPreviewMark(action, text, occ);
          sel.removeAllRanges();
          hidePreviewBar();
        };
        bar.append(b);
      };
      mk('高亮', '高亮选中内容 (==...==)', 'mark');
      mk('划线', '给选中内容加下划线 (<u>...</u>)', 'underline');
      if (isMarked) mk('清除', '清除此处高亮/划线', 'clear');
      bar.hidden = false;
      const bw = bar.offsetWidth || 160;
      bar.style.left = `${Math.max(8, Math.min(window.innerWidth - bw - 8, rect.left + (rect.width - bw) / 2))}px`;
      bar.style.top = `${rect.top > 56 ? rect.top - 44 : Math.min(window.innerHeight - 48, rect.bottom + 8)}px`;
    }

    read.addEventListener?.('mouseup', () => setTimeout(checkPreviewSelection, 0));
    read.addEventListener?.('keyup', () => setTimeout(checkPreviewSelection, 0));
    canvas.addEventListener?.('scroll', hidePreviewBar, { passive: true });
    const onDocDown = e => {
      if (!previewBar?.contains(e.target) && !read.contains(e.target)) hidePreviewBar();
    };
    document.addEventListener?.('mousedown', onDocDown);
    return {
      rerender: paintRead,
      jump: (h, index) => {
        if (h?.highlight && h.text) {
          const hits = [...read.querySelectorAll('.md-mark, .md-underline')];
          const hit = hits.find(el => (el.textContent || '').trim() === h.text) || hits[0];
          if (hit) {
            scrollToTop(hit, 28);
            hit.classList.remove('mark-flash');
            void hit.offsetWidth;
            hit.classList.add('mark-flash');
            return;
          }
        }
        scrollToTop(read.querySelectorAll('.md-h')[index], 22);
      },
      dispose: () => {
        hidePreviewBar();
        previewBar?.remove();
        document.removeEventListener?.('mousedown', onDocDown);
      },
    };
  }

  function focusAt(ta, pos) {
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(pos, pos);
    fit(ta, true);
  }
  function handleEditorPaste(e, ta, mutate) {
    const cd = e.clipboardData;
    if (!cd) return;
    const plain = String(cd.getData('text/plain') || '').trim();
    const html = String(cd.getData('text/html') || '');
    if (!html || !plain || /\[[^\]]+\]\(https?:\/\//.test(plain)) return;
    if (!/^https?:\/\/\S+$/i.test(plain)) return;
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const a = doc.querySelector('a[href]');
      if (!a) return;
      const href = (a.getAttribute('href') || '').trim();
      const label = (a.textContent || '').replace(/\s+/g, ' ').trim();
      if (!/^https?:\/\//i.test(href) || !label || label === href || label === plain) return;
      const safeLabel = label.replace(/\[/g, '\\[').replace(/\]/g, '\\]');
      const mdLink = `[${safeLabel}](${href})`;
      e.preventDefault();
      ta.setRangeText(mdLink, ta.selectionStart, ta.selectionEnd, 'end');
      mutate();
    } catch {}
  }
  function bindInput(ta, mutate) {
    ta.oninput = e => {
      mutate();
      if (!e?.isComposing) checkEditorSuggest(ta, mutate);
      if (ta.selectionEnd <= ta.selectionStart) closeSelectionFormatBar();
    };
    ta.onpaste = e => handleEditorPaste(e, ta, mutate);
    ta.onselect = () => updateSelectionFormatBar(ta, mutate);
    ta.onmouseup = () => setTimeout(() => updateSelectionFormatBar(ta, mutate), 0);
    ta.onkeyup = e => {
      if (['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) fit(ta, true);
      if (e.shiftKey || ta.selectionEnd > ta.selectionStart) updateSelectionFormatBar(ta, mutate);
      else closeSelectionFormatBar();
    };
    ta.onblur = () => setTimeout(() => {
      if (document.activeElement?.className !== 'ed-color-picker') closeSelectionFormatBar();
    }, 120);
  }
  if (notesUi.mode === 'source') {
    const ta = node(body, 'textarea', '', 'obs-source-textarea');
    ta.placeholder = '输入 Markdown 正文，支持 [[双链]]、行首 / 命令和待办…';
    ta.value = cur.body;
    const mutate = () => {
      cur.body = ta.value;
      fit(ta, true);
      changed();
    };
    bindInput(ta, mutate);
    ta.onkeydown = e => handleCommonMarkdownKeys(e, ta, mutate);
    fit(ta);
    return {
      focus: () => focusAt(ta, 0),
      jump: h => focusAt(ta, cur.body.split('\n').slice(0, h.line).reduce((n, s) => n + s.length + 1, 0)),
    };
  }

  const wrap = node(body, 'div', '', 'lp-container');
  const tail = node(wrap, 'div', '', 'lp-tail-zone');
  // 保留原始块间空白，编辑某一段不应顺带改写其他 Markdown 段落。
  function parse(text) {
    const parts = window.ZianMarkdown.splitBlocks(text);
    let end = 0;
    for (const block of parts) {
      const start = text.indexOf(block.raw, end);
      block.gap = text.slice(end, start);
      end = start + block.raw.length;
    }
    return { parts, rest: text.slice(end) };
  }
  const { parts: blocks, rest: trailing } = parse(cur.body);
  let active = null;

  function sync() {
    cur.body = blocks.map(b => b.gap + b.raw).join('') + trailing;
    changed();
  }
  function paint(b) {
    b.row.classList.remove('is-editing');
    b.row.replaceChildren();
    const rendered = node(b.row, 'div', '', 'lp-block-render md-render');
    rendered.innerHTML = b.raw.trim() ? mdHtml(b.raw) : '<p class="sub">点击输入正文，支持 / 命令与 [[双链]]</p>';
    bindTasks(rendered, () => b.raw, text => { b.raw = text; sync(); });
    b.row.onclick = e => {
      if (window.getSelection?.()?.type === 'Range') return;
      edit(b, blockClickOffset(e, rendered, b.raw));
    };
  }
  function mount(b, before = tail) {
    b.row = document.createElement('div');
    b.row.className = 'lp-block';
    wrap.insertBefore(b.row, before);
    paint(b);
  }
  function collapse() {
    if (!active) return;
    const old = active;
    active = null;
    // 粘贴整篇 Markdown 时，失焦只拆分本次编辑的块，避免重新创建其他段落。
    if (old.raw.includes('\n')) {
      const { parts, rest } = parse(old.raw);
      if (parts.length > 1) {
        const index = blocks.indexOf(old);
        const before = blocks[index + 1]?.row;
        const first = parts.shift();
        old.gap += first.gap;
        old.raw = first.raw;
        parts.at(-1).raw += rest;
        blocks.splice(index + 1, 0, ...parts);
        for (const part of parts) mount(part, before);
      }
    }
    paint(old);
  }
  function edit(b, pos) {
    if (active === b) return focusAt(b.row.firstChild, pos);
    const top = b.row.getBoundingClientRect().top;
    const scroll = canvas.scrollTop;
    collapse();
    active = b;
    b.row.onclick = null;
    b.row.classList.add('is-editing');
    b.row.replaceChildren();
    const ta = node(b.row, 'textarea', '', 'lp-textarea');
    ta.rows = 1;
    ta.value = b.raw;
    ta.placeholder = '输入正文，支持 / 命令与 [[双链]]';
    const styleBlock = () => {
      const level = !ta.value.includes('\n') && ta.value.match(/^(#{1,6})\s+/)?.[1].length;
      const cls = 'lp-textarea' + (level ? ' lp-h' + level : /^\s*(`{3,}|\|)/.test(ta.value) ? ' lp-mono' : '');
      if (ta.className !== cls) ta.className = cls;
    };
    function mutate() {
      b.raw = ta.value;
      styleBlock();
      fit(ta, true);
      sync();
    }
    function split(left, right = '') {
      const idx = blocks.indexOf(b);
      const next = { gap: '\n\n', raw: right };
      b.raw = left;
      blocks.splice(idx + 1, 0, next);
      mount(next, blocks[idx + 2]?.row);
      collapse();
      sync();
      edit(next, 0);
    }
    bindInput(ta, mutate);
    ta.onkeydown = e => {
      if (e.isComposing) return;
      const idx = blocks.indexOf(b);
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (activeFloatingMenu) closeFloatingMenu();
        else collapse();
        return;
      }
      // 自动折行的长段落也必须能用方向键在段内逐行移动。
      if (start === end && !activeFloatingMenu && !e.shiftKey) {
        if (e.key === 'ArrowUp' && start === 0) {
          e.preventDefault();
          if (idx) edit(blocks[idx - 1], blocks[idx - 1].raw.length);
          else focusAt(title, title.value.length);
          return;
        }
        if (e.key === 'ArrowDown' && end === ta.value.length && blocks[idx + 1]) {
          e.preventDefault();
          edit(blocks[idx + 1], 0);
          return;
        }
        if (e.key === 'Backspace' && !start && idx) {
          e.preventDefault();
          const prev = blocks[idx - 1];
          if (prev.raw && b.raw) prev.raw += '\n';
          const join = prev.raw.length;
          prev.raw += b.raw;
          blocks.splice(idx, 1);
          active = null;
          b.row.remove();
          sync();
          edit(prev, join);
          return;
        }
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        if (/^\s*`{3,}/.test(ta.value)) {
          if (start === ta.value.length && (ta.value.match(/^\s*`{3,}/gm) || []).length >= 2) {
            e.preventDefault();
            split(ta.value);
          }
          return;
        }
        e.preventDefault();
        closeFloatingMenu();
        const lineStart = ta.value.lastIndexOf('\n', start - 1) + 1;
        const line = ta.value.slice(lineStart, start);
        const quote = line.match(/^(\s*>\s?)(.*)$/);
        const task = line.match(/^(\s*[-*+]\s+)\[[ xX]\]\s*(.*)$/);
        const bullet = line.match(/^(\s*[-*+]\s+)(.*)$/);
        const ordered = line.match(/^(\s*)(\d+)([.)]\s+)(.*)$/);
        const pipes = /^\s*\|/.test(line) ? (line.match(/\|/g) || []).length : 0;
        if (quote || task || bullet || ordered || pipes >= 2) {
          const empty = pipes >= 2 ? /^\s*\|(\s*\|)+\s*$/.test(line)
            : !(ordered ? ordered[4] : (quote || task || bullet)[2]).trim();
          if (empty) {
            const left = ta.value.slice(0, lineStart).replace(/\n+$/, '');
            if (left) split(left, ta.value.slice(end));
            else { ta.setRangeText('', lineStart, end, 'end'); mutate(); }
          } else {
            const prefix = quote ? '> ' : task ? task[1] + '[ ] ' : bullet ? bullet[1]
              : ordered ? ordered[1] + (Number(ordered[2]) + 1) + ordered[3]
                : '|' + '  |'.repeat(pipes - 1);
            ta.setRangeText('\n' + prefix, start, end, 'end');
            if (pipes >= 2) ta.setSelectionRange(start + 3, start + 3);
            mutate();
          }
        } else split(ta.value.slice(0, start), ta.value.slice(end));
        return;
      }
      handleCommonMarkdownKeys(e, ta, mutate);
    };
    ta.onblur = () => {
      setTimeout(() => {
        if (active === b && b.row.firstChild === ta && ta.isConnected &&
            document.activeElement !== ta && !el('editor')?.open && !activeFloatingMenu) collapse();
      }, 0);
    };
    styleBlock();
    fit(ta);
    const shift = b.row.getBoundingClientRect().top - top + canvas.scrollTop - scroll;
    canvas.scrollTop = scroll + shift;
    focusAt(ta, pos);
  }

  for (const b of blocks) mount(b);
  tail.onclick = () => {
    let last = blocks.at(-1);
    if (last.raw.trim()) {
      last = { gap: '\n\n', raw: '' };
      blocks.push(last);
      mount(last);
    }
    edit(last, 0);
  };
  return {
    focus: () => edit(blocks[0], 0),
    rerender: () => {
      collapse();
      for (const b of blocks) b.row.remove();
      const next = parse(cur.body);
      blocks.splice(0, blocks.length, ...next.parts);
      for (const b of blocks) mount(b);
    },
    jump(h) {
      let line = 0;
      for (const b of blocks) {
        line += b.gap.split('\n').length - 1;
        const rows = b.raw.split('\n');
        if (h.line >= line && h.line < line + rows.length) {
          if (h.highlight) {
            collapse();
            scrollToTop(b.row, 28);
            b.row.classList.remove('mark-flash');
            void b.row.offsetWidth;
            b.row.classList.add('mark-flash');
          } else {
            edit(b, 0);
            scrollToTop(b.row, 22);
          }
          return;
        }
        line += rows.length - 1;
      }
    },
  };
}

function handleCommonMarkdownKeys(e, ta, onMutate) {
  const mod = e.ctrlKey || e.metaKey;
  const k = (e.key || '').toLowerCase();
  if (mod && k === 'b') {
    e.preventDefault();
    toggleWrapSelection(ta, '**', '重点内容');
    onMutate();
    return;
  }
  if (mod && k === 'i') {
    e.preventDefault();
    toggleWrapSelection(ta, '*', '斜体文字');
    onMutate();
    return;
  }
  if (mod && e.shiftKey && k === 'k') {
    e.preventDefault();
    const s = ta.selectionStart;
    const end = ta.selectionEnd;
    const sel = ta.value.slice(s, end) || '链接描述';
    ta.setRangeText(`[${sel}](https://)`, s, end, 'end');
    ta.selectionStart = s + sel.length + 3;
    ta.selectionEnd = s + sel.length + 11;
    onMutate();
    return;
  }
  if (mod && (k === 'l' || e.key === 'Enter')) {
    e.preventDefault();
    toggleTaskOnCurrentLine(ta);
    onMutate();
    return;
  }
  if (e.key === 'Tab') {
    e.preventDefault();
    const s = ta.selectionStart;
    const end = ta.selectionEnd;
    if (!e.shiftKey && s === end) {
      ta.setRangeText('  ', s, end, 'end');
    } else {
      const lineStart = ta.value.lastIndexOf('\n', s - 1) + 1;
      const chunk = ta.value.slice(lineStart, end);
      const edited = e.shiftKey ? chunk.replace(/^ {1,2}/gm, '') : chunk.replace(/^/gm, '  ');
      ta.setRangeText(edited, lineStart, end, 'select');
    }
    onMutate();
    return;
  }
  // 源码模式下的列表回车自动续写
  if (notesUi.mode === 'source' && e.key === 'Enter' && !e.shiftKey && !mod && !e.isComposing) {
    const pos = ta.selectionStart;
    if (pos === ta.selectionEnd) {
      const lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
      const curLine = ta.value.slice(lineStart, pos);
      const taskM = curLine.match(/^(\s*[-*+]\s+)\[[ xX]\]\s+(.*)$/);
      const ulM = !taskM && curLine.match(/^(\s*[-*+]\s+)(.*)$/);
      const olM = curLine.match(/^(\s*)(\d+)([.)]\s+)(.*)$/);
      if (taskM || ulM || olM) {
        e.preventDefault();
        const content = taskM ? taskM[2] : (ulM ? ulM[2] : olM[4]);
        if (!content.trim()) ta.setRangeText('', lineStart, pos, 'end');
        else if (taskM) ta.setRangeText(`\n${taskM[1]}[ ] `, pos, pos, 'end');
        else if (ulM) ta.setRangeText(`\n${ulM[1]}`, pos, pos, 'end');
        else ta.setRangeText(`\n${olM[1]}${Number(olM[2]) + 1}${olM[3]}`, pos, pos, 'end');
        onMutate();
      }
    }
  }
}

/* ========================= 热点追踪（保持原有七天验证与侧栏能力） ========================= */

function trialReport(box, r) {
  const section = node(box, 'section', '');
  const head = node(section, 'div', '', 'line');
  node(head, 'h2', r.ended ? '七天验收报告' : '七天实测中');
  button(head, '复核对照与报告', async () => {
    await action({ action: 'reconcile', id: r.topic });
    const next = state.topics.find((x) => x.id === r.topic);
    if (next) showDetail(next);
  }, 'soft push');
  node(section, 'small', when(r.begin) + ' — ' + when(r.finish));
  const ok = r.decision.startsWith('达标');
  node(section, 'p', r.decision, ok ? 'pill' : 'pill warm');
  const covText = r.onlineCoverage == null ? '待采样' : r.onlineCoverage + '%' + (r.coverage != null && r.coverage !== r.onlineCoverage ? '（总 ' + r.coverage + '%）' : '');
  const gapText = (r.onlineGap ?? r.gap) + ' 分钟' + (r.offlineCount ? '（离线 ' + r.offlineMinutes + 'm）' : '');
  const stats = node(section, 'div', '', 'stats');
  for (const [name, value] of [
    ['官方成功 / 检查', r.success + ' / ' + r.polls], ['在线覆盖率', covText],
    ['在线最长间隔', gapText], ['95% 有效延迟', r.p95 === null ? '暂无样本' : r.p95 + ' 秒'],
    ['对照发布', r.expected + (r.recovered ? '（补 ' + r.recovered + '）' : '')], ['可能漏报', r.missed.length],
    ['未匹配 / 撤回', r.unmatched.length + ' / ' + (r.withdrawn?.length || 0)],
    ['日报条目 / 上限', r.daily + ' / ' + r.truncations + ' 次'],
    ['无关 / 已评', r.votes.bad + ' / ' + r.votes.n + (r.votes.n < 10 ? '（需≥10）' : '')],
  ]) {
    const tile = node(stats, 'div', '');
    node(tile, 'small', name);
    node(tile, 'strong', String(value));
  }
  for (const u of r.missed) link(node(section, 'p', ''), '对照中有，订阅未报 · ' + u.split('/').pop(), u);
  for (const u of r.unmatched) link(node(section, 'p', ''), '尚未匹配对照 · ' + u.split('/').pop(), u);
  for (const u of r.withdrawn || []) link(node(section, 'p', ''), '上游已撤回或仅标签 · ' + u.split('/').pop(), u);
  for (const x of r.stats) {
    node(section, 'p', x.name + ' · 成功 ' + x.ok + '/' + x.n + ' · 平均 ' + (x.ms / 1000).toFixed(1) + ' 秒', 'sub');
    if (x.name === 'CBC') node(section, 'p', '已计量 ' + x.measured + ' 次 · 输入 ' + (x.input ?? '未知') + ' / 输出 ' + (x.output ?? '未知') + ' tokens');
  }
  node(section, 'small', '每小时用 GitHub 发布接口核对订阅；本机正常关机离线单独计入补查，不作在线故障。日报可逐条标记相关性，满 10 条且误报 ≤10% 计入达标。');
}

function renderSummary(parent, text, maxRef, onJump) {
  const p = node(parent, 'p', '');
  p.style.whiteSpace = 'pre-line';
  let last = 0;
  for (const m of String(text || '').matchAll(/\[(\d{1,3})\]/g)) {
    if (m.index > last) p.append(document.createTextNode(text.slice(last, m.index)));
    const idx = Number(m[1]);
    if (idx >= 1 && idx <= maxRef) {
      const b = node(p, 'button', '[' + idx + ']', 'cite');
      b.type = 'button';
      b.onclick = () => onJump(idx);
    } else p.append(document.createTextNode(m[0]));
    last = m.index + m[0].length;
  }
  if (last < String(text || '').length) p.append(document.createTextNode(String(text || '').slice(last)));
}

function showDetail(t) {
  const target = drawer(t.title, '热点消息与来源核验');
  node(target, 'p', t.status, 'sub');
  if (t.daily) node(target, 'small', '各来源共同覆盖至 ' + when(t.daily));
  if (t.note) node(target, 'p', '想法概述 · 完整材料保存在本机。公开检索仅使用技术词。', 'sub');
  const trialBox = node(target, 'div', '');
  const refreshTrial = () => {
    trialBox.replaceChildren();
    const trial = (state.reports || []).find((x) => x.topic === t.id);
    if (trial) trialReport(trialBox, trial);
  };
  refreshTrial();
  node(target, 'p', state.network, 'sub');
  for (const p of Object.values(t.progress || {})) {
    node(target, 'p', p.name + ' · ' + p.status + (p.tries ? ' · 重试 ' + when(p.retry) : ' · ' + when(p.cursor)), 'sub');
  }
  const reports = (state.bulletins || []).filter((x) => x.topic === t.id);
  if (!reports.length) node(target, 'p', '还没有新增消息。');
  for (const report of reports) {
    const section = node(target, 'section', '');
    const refs = JSON.parse(report.refs);
    const cited = new Set([...String(report.summary || '').matchAll(/\[(\d{1,3})\]/g)].map((m) => Number(m[1])).filter((n) => n >= 1 && n <= refs.length));
    node(section, 'small', report.kind + ' · ' + when(report.stamp) + ' · 共 ' + refs.length + ' 条来源');
    let srcFilter = 'all', expanded = refs.length <= 15;
    const chipBar = report.kind === '日报' && refs.length > 8 ? node(section, 'div', '', 'chips') : null;
    const listBox = node(section, 'div', '');
    const jumpTo = (idx) => {
      srcFilter = 'all';
      expanded = true;
      listBox.hidden = false;
      drawRefs(idx);
      const row = listBox.querySelector('[data-ref="' + idx + '"]');
      if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); row.classList.add('ref-hit'); setTimeout(() => row.classList.remove('ref-hit'), 1600); }
    };
    renderSummary(section, report.summary, refs.length, jumpTo);
    if (t.note) {
      button(section, '查看来源', () => { listBox.hidden = !listBox.hidden; if (chipBar) chipBar.hidden = listBox.hidden; });
      listBox.hidden = true;
      if (chipBar) chipBar.hidden = true;
    }
    if (chipBar) section.append(chipBar);
    section.append(listBox);
    const voteIds = new Map(refs.map(r=>[r.url,r.reportId ?? report.id]));
    const votedUrl = (url) => (state.feedback || []).find((x) => x.report === voteIds.get(url) && x.url === url)?.useful;
    function drawChips() {
      if (!chipBar) return;
      chipBar.replaceChildren();
      const sources = [...new Set(refs.map((r) => r.source).filter(Boolean))];
      const unrated = refs.filter((r) => votedUrl(r.url) === undefined).length;
      const opts = [['all', '全部 ' + refs.length]];
      if (cited.size) opts.push(['cited', '摘要引用 ' + cited.size]);
      if (unrated && unrated < refs.length) opts.push(['unrated', '未评 ' + unrated]);
      for (const s of sources) if (sources.length > 1) opts.push(['src:' + s, s + ' ' + refs.filter((r) => r.source === s).length]);
      for (const [key, label] of opts) {
        button(chipBar, label, () => { srcFilter = key; expanded = key !== 'all' || refs.length <= 15; drawChips(); drawRefs(); }, srcFilter === key ? 'primary' : '');
      }
    }
    function drawRefs(highlightIdx = 0) {
      listBox.replaceChildren();
      const indexed = refs.map((r, i) => ({ r, idx: i + 1 })).filter(({ r, idx }) => {
        if (srcFilter === 'cited') return cited.has(idx);
        if (srcFilter === 'unrated') return votedUrl(r.url) === undefined;
        if (srcFilter.startsWith('src:')) return r.source === srcFilter.slice(4);
        return true;
      });
      const shown = expanded ? indexed : indexed.slice(0, 12);
      for (const { r, idx } of shown) {
        const item = node(listBox, 'div', '', 'ref-item' + (highlightIdx === idx ? ' ref-hit' : ''));
        item.dataset.ref = String(idx);
        const row = node(item, 'p', '');
        link(row, idx + '. ' + r.title, r.url);
        const meta = node(item, 'div', '', 'line vote');
        node(meta, 'small', [r.section, r.source, cited.has(idx) ? '摘要引用' : '', r.published ? when(r.published) : ''].filter(Boolean).join(' · '));
        if (report.kind !== '日报') continue;
        for (const [index, label] of ['无关', '相关'].entries()) {
          button(meta, label, async () => {
            const cur = votedUrl(r.url);
            await action({ action: 'rate', report: r.reportId ?? report.id, url: r.url, useful: cur === index ? null : index });
            [...meta.querySelectorAll('button')].forEach((b, i) => b.classList.toggle('primary', votedUrl(r.url) === i));
            drawChips();
            refreshTrial();
          }, votedUrl(r.url) === index ? 'primary' : '');
        }
      }
      if (!expanded && indexed.length > shown.length) {
        button(listBox, '展开其余 ' + (indexed.length - shown.length) + ' 条来源', () => { expanded = true; drawRefs(); });
      }
    }
    drawChips();
    drawRefs();
  }
}

function openTopicOrSettingsModal(type, item = {}) {
  const box = openModal(
    type === 'settings' ? '日报设置' : (item.id ? '编辑热点' : '新增公开热点'),
    type === 'settings' ? '调整每日定时汇总时间与摘要模式。' : '订阅公开产品、仓库或技术话题。'
  );
  function field(key, label, kind = 'input', options = []) {
    const row = node(box, 'label', label, 'field-block');
    const input = node(row, options.length ? 'select' : kind === 'textarea' ? 'textarea' : 'input', '');
    for (const text of options) node(input, 'option', text);
    input.name = key;
    if (input.tagName === 'INPUT') input.type = kind === 'input' ? 'text' : kind;
    if (kind === 'textarea') input.rows = 4;
    if (item[key] != null) input.value = item[key];
    input.required = ['title', 'clock'].includes(key);
    return input;
  }
  if (type === 'topics') {
    field('title', '热点描述（可含链接）');
    field('query', '检索关键词（选填，建议使用项目名）');
    field('link', '官方 GitHub 仓库或 HTTPS RSS / Atom（选填）', 'url');
    node(box, 'small', '只填写公开信息。按日查询 GitHub、HN、DEV，官方源一并汇总。');
    if (!state.topics?.some(t=>t.xai)) {
      node(box,'small','可解释性专题跟踪 OpenAI、Transformer Circuits、Anthropic Research 和 Alignment Blog，在本机与 Zotero 的 XAI → LLM 去重。');
      button(box,'订阅 LLM 可解释性',async()=>{
        await action({action:'xai'});
        const t=state.topics.find(t=>t.xai);
        el('editor').close();
        hotPick(t.id);
        await action({action:'check',id:t.id});
      });
    }
  } else {
    field('clock', '本机每日汇总时间', 'time');
    field('mode', '汇总方式', 'select', item.ai ? ['CBC 中文摘要', '仅标题'] : ['仅标题', 'CBC 中文摘要']);
    node(box, 'small', 'CBC 使用本机登录额度。自定义热点可发送公开描述，想法只汇总公开材料，笔记正文不发送。');
  }
  el('form').onsubmit = async (ev) => {
    ev.preventDefault();
    const data = Object.fromEntries([...new FormData(ev.target)].map(([k, v]) => [k, v.trim()]));
    el('save').disabled = true;
    try {
      if (type === 'topics' && !data.title) throw Error('名称不能为空');
      if (type === 'topics') filter = '';
      await action({ ...data, id: item.id, ai: data.mode === 'CBC 中文摘要', action: type === 'topics' ? 'topic' : 'settings' });
      el('editor').close();
      if(type==='topics' && state.topics?.length) hotPick(state.topics[0].id);
    } catch (e) { el('invalid').textContent = e.message; }
    finally { el('save').disabled = false; }
  };
  el('editor').showModal();
}

/* ========================= 批量操作栏 ========================= */

function renderBatchBar(visibleItems) {
  const slot = el('batch-slot');
  if (!slot) return;
  slot.replaceChildren();
  if (!batchMode) return;

  const bar = node(slot, 'div', '', 'batch-bar');
  const visibleIds = visibleItems.map((x) => x.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  button(bar, allVisibleSelected ? '取消全选本页' : `全选本页 (${visibleIds.length})`, () => {
    if (allVisibleSelected) visibleIds.forEach((id) => selectedIds.delete(id));
    else visibleIds.forEach((id) => selectedIds.add(id));
    render();
  }, 'soft');

  node(bar, 'strong', `已选 ${selectedIds.size} 项`);

  const actWrap = node(bar, 'div', '', 'line push');
  const ids = [...selectedIds];

  if (page === 'projects') {
    button(actWrap, '🔄 刷新本地 Git/README', async () => {
      if (!ids.length) throw Error('请先勾选项目');
      const r = await action({ action: 'batchProjects', op: 'refreshLocal', ids });
      showBanner(`✓ 已刷新 ${r.refreshed} 个项目的本地 Git 版本与信息`, 'ok');
    }, 'soft');

    button(actWrap, '☁️ 批量同步已关联 GitHub', async () => {
      if (!ids.length) throw Error('请先勾选项目');
      if (!confirm(`将同步选中的 ${ids.length} 个项目中已关联 GitHub 的仓库。缺少许可证的项目将添加 MIT 许可证（K-An23），已有许可证予以保留；本地改动将先自动提交，远端新提交将先整合。确认继续？`)) return;
      const r = await action({ action: 'batchProjects', op: 'gitPush', ids });
      const okN = (r.results || []).filter((x) => x.ok).length;
      const failList = (r.results || []).filter((x) => !x.ok).map((x) => `${x.title}: ${x.detail}`).slice(0, 3);
      showBanner(
        `批量同步完成：成功 ${okN}/${r.results.length}` + (failList.length ? `（跳过/未推：${failList.join('；')}）` : ''),
        okN === r.results.length ? 'ok' : 'warn'
      );
    }, 'soft');

    button(actWrap, '🗑️ 批量移除记录', async () => {
      if (!ids.length) throw Error('请先勾选要移除的项目');
      if (!confirm(`确认从工作台移除选中的 ${ids.length} 条项目记录？（仅移除记录，本机硬盘上的项目源文件完好保留）`)) return;
      const r = await action({ action: 'batchProjects', op: 'remove', ids }, false);
      exitBatchMode();
      await refresh();
      showBanner(`已移除 ${r.removed} 条项目记录（本地源文件未受影响）`, 'warn', '↩ 撤销移除', async () => {
        await action({ action: 'restoreProjects', snapshot: r.snapshot });
        showBanner('已恢复刚才移除的项目记录', 'ok');
      });
    }, 'danger-btn');
  } else if (page === 'topics') {
    button(actWrap, '🗑️ 批量删除热点', async () => {
      if (!ids.length) throw Error('请先勾选热点');
      if (!confirm(`确认删除选中的 ${ids.length} 个热点订阅？`)) return;
      await action({ action: 'batchTopics', op: 'remove', ids }, false);
      exitBatchMode();
      await refresh();
      showBanner(`已删除 ${ids.length} 个热点订阅`, 'ok');
    }, 'danger-btn');
  }

  button(actWrap, '退出批量', () => { exitBatchMode(); render(); }, 'ghost');
}

const hotPaths={
 plus:'M12 5v14M5 12h14', close:'M6 6l12 12M6 18L18 6', search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
 bell:'M4 17h16l-2-4V9a6 6 0 0 0-12 0v4zM10 20q2 3 4 0M12 3V2',
 tune:'M3 6h8m4 0h6M3 18h3m4 0h11M15 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0M10 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
 inbox:'M3 13l3-9h12l3 9v7H3zM3 13h5l2 3h4l2-3h5', save:'M6 3h12v18l-6-4-6 4z',
 bolt:'M14 2 4 14h7l-1 8 10-12h-7z',chip:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
 book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14', code:'M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18',
 wave:'M3 10v4m4-9v14m5-17v20m5-16v12m4-8v4',box:'M2 7l10-5 10 5v10l-10 5-10-5zM2 7l10 5 10-5M12 12v10',
 link:'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
 out:'M14 3h7v7M21 3 10 14M10 5H4v15h15v-6', check:'M2 12l5 5 10-10m-6 8 2 2 9-10',
 clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',menu:'M3 5h18M3 12h18M3 19h18',
 paper:'M5 2h10l4 4v16H5zM14 2v5h5M9 12h6m-6 4h5',chat:'M3 4h18v13H9l-6 5zM7 9h10m-10 4h6',
 pause:'M8 5v14m8-14v14',play:'M6 4l14 8-14 8z',eye:'M2 12q10-16 20 0-10 16-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0'
};

// 热点时间线。阅读标记仅保存在本浏览器，调研记录以 /api/desk 为准。
const hot = { scope:0, tab:'全部', query:'', selected:null, source:'全部', limit:30, closed:false, drawer:false };
const hotFlags = {};
for (const name of ['read','saved']) {
  try { hotFlags[name] = new Set(JSON.parse(localStorage.getItem('zian.daily.'+name) || '[]')); }
  catch { hotFlags[name] = new Set(); }
}
function markHot(name, key, enabled = true) {
  const flags = hotFlags[name];
  if (enabled) flags.add(key); else flags.delete(key);
  try { localStorage.setItem('zian.daily.'+name, JSON.stringify([...flags])); }
  catch { el('error').textContent = '浏览器未允许保存阅读记录，本次标记只在当前页面有效。'; }
}
function hotIcon(parent, name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const path = document.createElementNS(ns,'path');
  path.setAttribute('d',hotPaths[name]);
  svg.append(path);
  parent.prepend(svg);
}
function hotButton(parent, name, label, fn, cls='icon', text='') {
  const b = button(parent,text,fn,cls);
  b.title = label;
  b.setAttribute('aria-label',label);
  if (name) hotIcon(b,name);
  return b;
}
function hotTile(parent,t) {
  const i = t.id%5;
  const tile = node(parent,'i','','tile');
  tile.style.setProperty('--bg', ['#deeee5','#f8ead5','#e9e7f6','#dfedf5','#f6e4de'][i]);
  tile.style.setProperty('--fg', ['#34725b','#98591f','#685a9b','#386b87','#a55442'][i]);
  hotIcon(tile,t.note?'book':['chip','box','code','wave','chat'][i]);
}
function hotMenu(b,t) {
  const id=t.id;
  const items=[{label:'调研记录与来源状态',onClick:()=>showDetail(t)}];
  if (t.active && !t.busy && t.query) items.push({label:'立即调研',onClick:()=>action({action:'check',id})});
  if (t.note) {
    items.push({label:'修改公开技术词…',onClick:()=>{
      const query=prompt('仅填写可发送到公开检索服务的技术词。',t.query);
      if (query!==null) return action({action:'ideaQuery',id,query});
    }});
  } else {
    if (t.link && /^https?:\/\//i.test(t.link)) items.push({label:'打开官方源 ↗',onClick:()=>window.open(t.link,'_blank','noopener')});
    if (!t.xai && !t.busy) items.push({label:'配置官方源…',onClick:()=>{
      const value=prompt('填写 GitHub 仓库或 HTTPS RSS / Atom 地址。留空取消官方源。',t.link||'');
      if (value!==null) return action({action:'source',id,link:value.trim()});
    }});
  }
  items.push({label:t.active?'暂停追踪':'恢复追踪',onClick:()=>action({action:'toggle',id})});
  if (!t.note) items.push('---',{label:'删除热点订阅',danger:true,onClick:async()=>{
    if (confirm('删除「'+t.title+'」及其全部调研记录？')) await action({action:'removeTopic',id});
  }});
  const rect=b.getBoundingClientRect();
  openFloatingMenu(rect.right-210,rect.bottom+5,items);
}
function hotPick(scope, tab='全部') {
  if(location.hash.startsWith('#topics/timeline/')) history.replaceState(null,'','#topics');
  Object.assign(hot,{scope,tab,query:'',selected:null,source:'全部',limit:30,drawer:false});
  renderHot(true);
}
function hotSources(panel, entry) {
  panel.replaceChildren();
  if (!entry) return;
  const {report,refs,t} = entry;
  const head=node(panel,'div','','sourcehead');
  const row=node(head,'div','','row');
  node(row,'h2','引用来源');
  node(row,'small',String(refs.length));
  hotButton(row,'close','关闭来源',()=>{hot.closed=true;hot.selected=null;renderHot()},'icon right');
  node(head,'p',t.title,'cut').title=t.title;
  node(head,'small',when(report.stamp));
  const voteIds=new Map(refs.map(r=>[r.url,r.reportId ?? report.id]));
  const votes=new Map((state.feedback||[]).filter(x=>x.report===voteIds.get(x.url)).map(x=>[x.url,x.useful]));
  const picks=refs.filter(r=>r.recommended).length;
  function kind(r) {
    if (t.xai) return r.source;
    if (r.official || report.kind==='官方动态') return '官方';
    if (r.section==='评价与评论'||r.source==='HN 讨论'&&!r.section) return '评论';
    if (r.source==='GitHub') return '项目';
    if (r.source==='论文'||r.source==='OpenAlex'||/arxiv\.org/i.test(r.url)) return '论文';
    return '文章';
  }
  const modes=node(head,'div','','modes');
  const types=[...(picks?['优先看']:[]),'全部',...new Set(refs.map(kind))];
  if(hot.source==='自动') hot.source=picks?'优先看':'全部';
  if (!types.includes(hot.source)) hot.source='全部';
  for(const type of types) button(modes,type,()=>{hot.source=type;hotSources(panel,entry)},type===hot.source?'active':'');
  const list=node(panel,'div','');
  list.id='hot-refs';
  refs.forEach((r,i)=>{
    const type=kind(r);
    if (hot.source==='优先看' ? !r.recommended : hot.source!=='全部'&&hot.source!==type) return;
    const item=node(list,'div','','source');
    item.id='hot-ref-'+(i+1);
    const meta=node(item,'div','','row');
    hotIcon(meta,({项目:'code',评论:'chat',官方:'link',论文:'paper',文章:'book'})[type]||'book');
    let host=r.source;
    try { host=new URL(r.url).hostname; } catch {}
    node(meta,'span','['+(i+1)+'] '+type+' · '+(host||''),'cut');
    hotIcon(node(meta,'i','','right'),'out');
    const anchor=link(item,'',r.url);
    node(anchor||item,'b',r.title||r.url);
    if (r.recommended) node(item,'p',r.reason?'匹配功能 · '+r.reason:'语义与实现线索匹配');
    if (r.published) node(item,'small',t.xai ? new Date(r.published).toISOString().slice(0,10) : when(r.published));
    if (report.kind==='日报') {
      const vote=node(item,'div','','vote');
      for (const [value,label] of ['无关','相关'].entries()) {
        button(vote,label,async()=>{
          const y=list.scrollTop;
          await action({action:'rate',report:r.reportId ?? report.id,url:r.url,useful:votes.get(r.url)===value?null:value},false);
          hotSources(panel,entry);
          const updated=el('hot-refs');
          if (updated) updated.scrollTop=y;
        },votes.get(r.url)===value?'active':'');
      }
    }
  });
  if (!refs.length) node(list,'p','这条记录没有来源链接。','empty');
  node(panel,'small','点击标题打开原文');
}
function renderHot(reset=false) {
  const root=el('hot-workspace');
  if (!root) return;
  const nav=el('hot-nav'), feed=el('hot-feed'), search=el('hot-query'), side=el('hot-source');
  const y=reset?0:feed.scrollTop, ny=nav.scrollTop;
  const topics=state.topics||[], map=new Map(topics.map(t=>[t.id,t]));
  if (typeof hot.scope==='number' && !map.has(hot.scope)) hot.scope=0;
  const current=map.get(hot.scope);
  const entries=[];
  for(const report of state.bulletins||[]) {
    const t=map.get(report.topic);
    if(!t) continue;
    let refs=[];
    try { refs=JSON.parse(report.refs); } catch {}
    const keys=(report.parts || [[report.id,report.stamp]]).map(([id,stamp])=>[t.id,id,stamp].join('/'));
    entries.push({t,report,refs:Array.isArray(refs)?refs:[],key:keys[0],keys});
  }
  const unread=e=>!hotFlags.read.has(e.key);
  const saved=e=>e.keys.some(k=>hotFlags.saved.has(k));
  const q=hot.query.trim().toLowerCase();
  const list=entries.filter(e=>
    (!hot.scope||(hot.scope==='saved'?saved(e):e.t.id===hot.scope)) &&
    (hot.tab==='全部'||(hot.tab==='想法线索'?!!e.t.note:!e.t.note)) &&
    (!q||[e.t.title,e.t.query,e.report.summary,...e.refs.map(r=>r.title+' '+r.url)].join(' ').toLowerCase().includes(q)));
  const narrow=window.innerWidth<=1100;
  let selected=list.find(e=>e.key===hot.selected);
  if (!selected && !narrow && !hot.closed && !list[0]?.t.note) selected=list[0];
  hot.selected=selected?.key||null;
  root.classList.toggle('closed',!selected);
  el('hot-aside').classList.toggle('open',hot.drawer);
  if(search.value!==hot.query)search.value=hot.query;
  nav.replaceChildren();
  function navItem(id,label,pic,count,t) {
    const b=button(nav,'',()=>hotPick(id),'topic'+(id===hot.scope?' active':''));
    b.title=label;
    if (t) hotTile(b,t);else hotIcon(b,pic);
    node(b,'span',label);
    if(count) node(b,'small',String(count),id==='saved'?'':'count');
  }
  navItem(0,'全部动态','inbox',entries.filter(unread).length);
  navItem('saved','我的收藏','save',entries.filter(saved).length);
  const unreadCounts=new Map();
  for(const e of entries.filter(unread)) unreadCounts.set(e.t.id,(unreadCounts.get(e.t.id)||0)+1);
  for(const [title,group] of [['自定义热点',topics.filter(t=>t.active&&!t.note)],['想法线索',topics.filter(t=>t.active&&t.note)],['已暂停',topics.filter(t=>!t.active)]]) {
    if(!group.length&&title==='已暂停')continue;
    const groupHead=node(nav,'div',title+' · '+group.length,'group');
    if(title==='自定义热点')hotButton(groupHead,'plus','新增热点',()=>openTopicOrSettingsModal('topics'));
    for(const t of group)navItem(t.id,t.title,'',unreadCounts.get(t.id),t);
  }
  nav.scrollTop=ny;
  const intro=el('hot-intro');
  intro.replaceChildren();
  const title=current?.title||(hot.scope==='saved'?'我的收藏':'全部动态');
  node(intro,'h1',title,'cut').title=title;
  const count=list.filter(unread).length;
  const status=current?[!current.active?'已暂停':current.busy?'调研中':current.note?'想法线索':'每日调研',current.query||'待设置技术词'].join(' · '):list.length+' 条动态 · '+(count?count+' 条未读':'已全部读完');
  const detail=current?.xai && current.active && !current.busy ? current.status||'每日同步 · Zotero XAI → LLM 去重' : status;
  node(intro,'div',detail,'muted cut').title=detail;
  const tabs=el('hot-tabs');
  tabs.replaceChildren();
  hotButton(tabs,'menu','选择追踪主题',()=>{hot.drawer=true;hot.selected=null;renderHot()}).id='hot-menu';
  if(current) {
    node(tabs,'small',current.checked?'上次检查 '+when(current.checked):'等待首次调研','cut').title=current.status||'';
    if(current.query && current.active) hotButton(tabs,'paper','查看相关论文',()=>{location.hash='topics/inbox/'+current.id});
    hotButton(tabs,'tune','管理追踪',b=>hotMenu(b,current),'right','管理追踪');
  } else {
    for (const k of ['全部','热点日报','想法线索']) button(tabs,k,()=>{
      Object.assign(hot,{tab:k,selected:null,source:'全部',limit:30});renderHot(true);
    },hot.tab===k?'active':'');
    hotButton(tabs,'check','当前列表全部已读',()=>{
      for(const e of list) hotFlags.read.add(e.key);
      if(list.length)markHot('read',list[0].key);
      renderHot();
    },'right','全部已读');
  }
  feed.replaceChildren();
  let previous='';
  const today=new Date(),yesterday=new Date();
  yesterday.setDate(today.getDate()-1);
  for(const entry of list.slice(0,hot.limit)){
    const {report,t,key,refs}=entry;
    const stamp=new Date(report.stamp),date=stamp.toDateString();
    if(date!==previous) {
      const day=date===today.toDateString()?'今天 · ':date===yesterday.toDateString()?'昨天 · ':'';
      node(feed,'div',day+stamp.toLocaleDateString('zh-CN',{year:stamp.getFullYear()!==today.getFullYear()?'numeric':undefined,month:'long',day:'numeric'}),'date');
      previous=date;
    }
    const post=node(feed,'article','');
    const by=node(post,'div','','by');
    const name=button(by,'',()=>hotPick(t.id));
    hotTile(name,t);
    node(name,'strong',t.title,'cut').title=t.title;
    node(by,'small',t.note?'想法线索':report.kind==='日报'?'每日汇总':'历史动态');
    node(by,'time',stamp.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}));
    if(unread(entry))node(by,'i','','dot').title='未读';
    function reveal(idx) {
      markHot('read',key);
      Object.assign(hot,{selected:key,source:idx?'全部':'自动',closed:false,drawer:false});
      renderHot();
      const ref=el('hot-ref-'+idx);
      if(ref){ref.classList.add('selected');ref.scrollIntoView({block:'nearest'});}
    }
    renderSummary(post,report.summary||'暂无摘要',refs.length,reveal);
    const foot=node(post,'footer','');
    const picks=refs.filter(r=>r.recommended).length;
    const caption=picks?'优先看 '+picks+' / '+refs.length:refs.length+' 个来源';
    hotButton(foot,'link','查看引用来源',()=>reveal(0),'cite'+(selected===entry?' active':''),caption);
    const chips=node(foot,'div','','chips');
    for (const source of [...new Set(refs.map(r=>r.source).filter(Boolean))].slice(0,3))node(chips,'i',source,'cut');
    hotButton(foot,unread(entry)?'check':'eye',unread(entry)?'标为已读':'标为未读',()=>{markHot('read',key,unread(entry));renderHot()},'icon right');
    hotButton(foot,'save',saved(entry)?'取消收藏':'收藏',()=>{const on=!saved(entry);for(const old of entry.keys) hotFlags.saved.delete(old);markHot('saved',key,on);renderHot()},'icon save'+(saved(entry)?' on':''));
  }
  if(list.length>hot.limit) button(feed,'加载更多',()=>{hot.limit+=30;renderHot()});
  if(!list.length) {
    const box=node(feed,'div','','empty');
    node(box,'p',q?'没有匹配的调研记录':hot.scope==='saved'?'还没有收藏的动态':current?.busy?'正在调研…':current?.status||'还没有新动态');
    if(q)button(box,'清空搜索',()=>{hot.query='';renderHot(true)},'cite');
    else if(current?.active && current.query && !current.busy)button(box,'立即调研',()=>action({action:'check',id:current.id}),'cite');
    else if(!topics.length)button(box,'新增热点',()=>openTopicOrSettingsModal('topics'),'cite');
  }
  feed.scrollTop=y;
  hotSources(side,selected);
}
function hotWorkspace(view) {
  const actions=el('hot-actions');
  actions.replaceChildren();
  const [,section,id]=location.hash.slice(1).split('/');
  const paperMode=['brief','directions','inbox'].includes(section);
  const sub=node(view,'div','','hot-switch');
  sub.setAttribute('aria-label','热点视图');
  for(const [key,title,icon] of [['timeline','热点时间线','wave'],['brief','每日速览','clock'],['directions','方向追踪','bolt'],['inbox','论文收件箱','paper']]){
    const active=paperMode?section===key:key==='timeline';
    const b=hotButton(sub,icon,title,()=>{location.hash=key==='timeline'?'topics':'topics/'+key},active?'current':'',title);
    b.dataset.section=key;
  }
  if(paperMode){
    const frame=node(view,'iframe');
    frame.id='paper-inbox';
    frame.title='论文阅读工作台';
    frame.src='/papers.html#'+section+(/^[1-9]\d*$/.test(id)?'/'+id:'');
    for(const [name,title,icon] of [['search','搜索全部论文','search'],['archive','同步与归档','inbox'],['settings','模型与导入','tune']]){
      hotButton(actions,icon,title,()=>frame.contentWindow?.paperTools?.[name]());
    }
    return;
  }
  if(section==='timeline' && /^[1-9]\d*$/.test(id) && hot.scope!==Number(id))
    Object.assign(hot,{scope:Number(id),query:'',tab:'全部',selected:null,source:'自动',drawer:false,limit:30});
  hotButton(actions,'tune','日报设置',()=>openTopicOrSettingsModal('settings',state.settings));
  hotButton(actions,'plus','新增热点',()=>openTopicOrSettingsModal('topics'),'primary','新增热点');
  const root=node(view,'div','');
  root.id='hot-workspace';
  const left=node(root,'aside','');
  left.id='hot-aside';
  const label=node(left,'label','','search');
  hotIcon(label,'search');
  const input=node(label,'input','');
  input.id='hot-query';
  input.type='search';
  input.placeholder='搜索动态与来源';
  input.setAttribute('aria-label',input.placeholder);
  input.oninput=()=>{Object.assign(hot,{query:input.value,limit:30,selected:null,source:'全部'});renderHot(true)};
  input.onkeydown=e=>{if(e.key==='Enter'){hot.drawer=false;renderHot(true)}};
  node(left,'div','').id='hot-nav';
  const foot=node(left,'div','','foot');
  hotButton(foot,'clock','设置日报时间',()=>openTopicOrSettingsModal('settings',state.settings),'','每日 '+(state.settings?.clock||'09:00'));
  hotButton(foot,'box','批量管理热点',()=>{hot.drawer=false;filter='';el('batch-btn').click()});
  const center=node(root,'section','');
  center.id='hot-center';
  const hero=node(center,'div','');
  hero.id='hot-hero';
  hero.append(el('hot-scene').content.cloneNode(true));
  node(hero,'div','','intro').id='hot-intro';
  node(center,'div','','tabs').id='hot-tabs';
  node(center,'div','').id='hot-feed';
  node(root,'div','','hot-mask').onclick=closeHotPanel;
  const side=node(root,'section','');
  side.id='hot-source';
  side.setAttribute('aria-label','引用来源');
  renderHot();
}
function closeHotPanel(){
  hot.drawer=false;
  hot.selected=null;
  hot.closed=true;
  renderHot();
}
function sameHot(a,b) {
  const before=a.bulletins||[], after=b.bulletins||[];
  if(before.length!==after.length || before.some((r,i)=>{
    const next=after[i];
    return r.id!==next.id || r.stamp!==next.stamp || r.summary!==next.summary || r.refs!==next.refs;
  })) return false;
  return JSON.stringify([a.topics,a.settings,a.feedback])===JSON.stringify([b.topics,b.settings,b.feedback]);
}

/* ========================= 主界面渲染 ========================= */

async function phonePanel() {
  const box = drawer('手机访问', '项目与想法');
  const panel = node(box, 'section', '');
  async function update(command) {
    try {
      const info = await api('/api/mobile', command ? 'POST' : 'GET', command);
      panel.replaceChildren();
      if (!info.running) {
        node(panel, 'p', '手机和电脑连到同一可信网络。HTTP 明文传输，配对后可查看项目、阅读和编辑笔记。');
        if (!info.networks.length) {
          node(panel, 'p', '未找到可用网络，请先连接 Wi-Fi。');
        } else {
          const select = node(panel, 'select', '');
          select.setAttribute('aria-label', '电脑网络地址');
          for (const net of info.networks) node(select, 'option', net.name + ' · ' + net.address).value = net.address;
          const label = node(panel, 'label', '', 'line');
          const video = node(label, 'input', '');
          video.type = 'checkbox';
          node(label, 'span', '允许手机提交 B 站视频笔记，使用电脑的模型和额度');
          button(panel, '开启手机访问', () => update({ action: 'start', host: select.value, video: video.checked }), 'primary');
        }
      } else {
        node(panel, 'p', '用手机浏览器打开');
        node(panel, 'strong', info.origin);
        if (info.code) {
          node(panel, 'h2', '配对码 ' + info.code);
          node(panel, 'p', '一次有效，截止 ' + new Date(info.expires).toLocaleTimeString() + '。');
        } else {
          node(panel, 'p', info.paired ? '已配对。关闭访问会断开手机连接。' : '配对码已失效，请关闭后重新开启。');
        }
        button(panel, '关闭手机访问', () => update({ action: 'stop' }), 'primary');
      }
      button(panel, '刷新状态', () => update(), 'soft');
    } catch (err) {
      node(panel, 'p', err.message);
    }
  }
  await update();
}

function renderHeroActions() {
  const box = el('hero-actions');
  if (!box) return;
  box.replaceChildren();
  if (page === 'projects') {
    button(box, '手机访问', phonePanel, 'soft');
    button(box, '核对远端版本', async (btn) => {
      const orig = btn.textContent;
      btn.textContent = '正在查询 GitHub 版本…';
      try {
        await action({ action: 'sync' });
        const ghCount = (state.projects || []).filter((p) => p.github).length;
        showBanner(
          ghCount
            ? `✓ 已完成 ${ghCount} 个已关联 GitHub 仓库的远端 Release 版本比对（注：核对版本只读取远端版本号做比对；若要上传本地代码到 GitHub，请点击项目卡片上的「☁️ 同步到 GitHub」）`
            : '当前还没有填写 GitHub 链接的项目；你可以通过项目卡片上的「☁️ 同步到 GitHub」一键建仓推送。',
          'ok'
        );
      } finally { btn.textContent = orig; }
    }, 'soft');
    button(box, '⚙️ GitHub 设置', () => openGithubSettingsModal(), 'soft');
  }
}

function getFilteredProjects() {
  const list = state.projects || [];
  const query = el('search').value.toLowerCase().trim();
  return list.filter((p) => {
    const todoN = (p.plans || []).filter((x) => !x.done).length;
    if (filter === 'no_todo' && todoN > 0) return false;
    if (filter === 'has_todo' && todoN === 0) return false;
    if (filter === 'local_only' && p.github) return false;
    if (filter === 'on_github' && !p.github) return false;
    if (query) {
      const hay = [p.title, p.body, p.location, p.version, p.local, p.github].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

function projectVersion(raw) {
  const short = String(raw || '').trim().replace(/\s*\([0-9a-f]{6,12}\)\s*$/i, '');
  return /^\d/.test(short) ? 'v' + short : short;
}

async function renderReadme(view, id) {
  const root = node(view, 'section', '', 'readme');
  const top = node(root, 'div', '', 'readme-top');
  const back = node(top, 'a', '← 返回项目', 'readme-back');
  back.href = '#projects';
  const panel = node(root, 'article', '', 'readme-panel');
  const message = node(panel, 'div', '正在读取 README…', 'readme-empty');
  message.setAttribute('role', 'status');
  window.scrollTo(0, 0);
  back.focus({ preventScroll: true });
  try {
    const data = await api(`/api/projects/${id}/readme`);
    if (!root.isConnected) return;
    const { project } = data;
    const info = node(top, 'div', '', 'readme-info');
    const title = node(info, 'div', '', 'readme-title');
    node(title, 'h1', project.name);
    if (project.version) node(title, 'span', projectVersion(project.version), 'ver-pill').title = project.version;
    if (project.path) {
      const copy = button(info, '', async () => {
        await navigator.clipboard.writeText(project.path);
        showBanner('已复制项目路径');
      }, 'readme-path');
      node(copy, 'span', project.path);
      node(copy, 'span', '复制');
      copy.title = '复制路径 · ' + project.path;
    }
    const tools = node(top, 'div', '', 'readme-tools');
    if (project.repoUrl) {
      const github = link(tools, '打开 GitHub ↗', project.repoUrl, 'readme-github');
      if (github) github.rel = 'noopener noreferrer';
    }
    if (project.path && data.status !== 'directory_unavailable') {
      button(tools, '打开文件夹', () => action({ action: 'open', id: project.id }, false), 'soft');
    }
    if (!data.exists || !data.content.trim()) {
      const empty = {
        directory_unavailable: project.path ? '项目目录不可访问，请检查路径和访问权限。' : '这个项目还没有绑定本地文件夹。',
        missing: '项目根目录下还没有 README.md。',
        unreadable: '无法读取 README.md，请确认它是可访问的普通文件。',
        ok: 'README.md 暂无内容。',
      };
      message.textContent = empty[data.status] || '暂时无法读取 README.md。';
      return;
    }
    message.remove();
    const bar = node(panel, 'div', '', 'readme-file');
    node(bar, 'strong', data.fileName);
    node(bar, 'small', '更新于 ' + when(data.updatedAt));
    if (data.truncated) node(panel, 'p', '文件较大，仅展示前 512 KiB。请打开文件夹查看全文。', 'readme-warning');
    const body = node(panel, 'div', '', 'readme-body');
    body.innerHTML = window.ZianMarkdown.renderMarkdown(data.content, { project });
    const sections = new Map();
    for (const heading of body.querySelectorAll('.md-h')) {
      const slug = heading.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
      if (!sections.has(slug)) sections.set(slug, heading);
    }
    for (const a of body.querySelectorAll('a[data-section]')) {
      a.onclick = event => {
        event.preventDefault();
        let key = a.dataset.section;
        try { key = decodeURIComponent(key); } catch { /* 保留原锚点 */ }
        sections.get(key.toLowerCase())?.scrollIntoView();
      };
    }
  } catch (err) {
    panel.replaceChildren(message);
    message.textContent = err.message || '读取 README 失败，请返回项目后重试。';
  }
}

function render() {
  closeFloatingMenu();
  if (state.appVersion && el('app-version')) {
    el('app-version').textContent = 'v' + String(state.appVersion).replace(/^v/i, '');
  }
  renderBanner();
  renderHeroActions();

  const view = el('view');
  const isHot = page === 'topics' && !batchMode;
  const scroll = isHot ? ['hot-nav','hot-feed','hot-refs'].map(id=>[id,el(id)?.scrollTop||0]) : [];
  view.replaceChildren();
  view.classList.toggle('hot-mode',isHot);
  if (el('hot-actions')) el('hot-actions').hidden=!isHot;
  el('date').hidden=isHot;
  const deskChrome = el('desk-chrome');
  const heroBox = el('hero-box');
  const toolbar = el('toolbar');
  const isNotes = page === 'ideas';

  document.body?.classList?.toggle('is-notes-workspace', isNotes);
  view.classList.toggle('projects-mode', page === 'projects');
  view.classList.toggle('readme-mode', !!readmeId);
  if (readmeId) {
    view.classList.remove('notes-mode');
    deskChrome.hidden = true;
    el('batch-slot')?.replaceChildren();
    renderReadme(view, readmeId);
    return;
  }

  if (isHot) {
    view.classList.remove('notes-mode');
    deskChrome.hidden=true;
    el('batch-slot')?.replaceChildren();
    hotWorkspace(view);
    for (const [id,top] of scroll) { const panel=el(id); if(panel) panel.scrollTop=top; }
    return;
  }
  // 「想法」页收起项目/热点顶栏外框，在同一 1360px 基准位置无缝切换为类 Obsidian 工作台
  if (isNotes) {
    if (deskChrome) deskChrome.hidden = true;
    if (heroBox) heroBox.hidden = true;
    if (toolbar) toolbar.hidden = true;
    el('batch-slot')?.replaceChildren();
    view.classList.add('notes-mode');
    renderNotesWorkspace(view);
    return;
  }

  if (deskChrome) deskChrome.hidden = false;
  if (heroBox) heroBox.hidden = false;
  if (toolbar) toolbar.hidden = false;
  view.classList.remove('notes-mode');

  el('batch-btn').hidden = false;
  if (page === 'topics') el('intro').textContent = '批量管理自定义热点。想法线索随笔记维护，可在追踪菜单中暂停。';

  const filters = el('filters');
  filters.replaceChildren();

  if (page === 'projects') {
    const all = state.projects || [];
    const noTodoN = all.filter((x) => !(x.plans || []).some((t) => !t.done)).length;
    const hasTodoN = all.length - noTodoN;
    const localOnlyN = all.filter((x) => !x.github).length;
    const ghN = all.length - localOnlyN;

    for (const [key, label, tip] of [
      ['', `全部 ${all.length}`, '显示所有本地登记项目'],
      ['no_todo', `筛除有待办 ${noTodoN}`, '隐藏仍有未完成待办事项的项目，只看无待办项目'],
      ['has_todo', `仍有待办 ${hasTodoN}`, '只看还有未完成待办事项的项目'],
      ['local_only', `仅本地 ${localOnlyN}`, '暂未上传到 GitHub 的本地维护项目'],
      ['on_github', `已上 GitHub ${ghN}`, '已关联 GitHub 仓库的项目'],
    ]) {
      const b = button(filters, label, () => { filter = key; render(); }, filter === key ? 'active' : '');
      b.title = tip;
    }
  }

  let visibleList = [];
  if (page === 'projects') visibleList = getFilteredProjects();
  else {
    const q = el('search').value.toLowerCase().trim();
    visibleList = (state.topics || []).filter(item => !item.note &&
      (!q || [item.title,item.query,item.status].join(' ').toLowerCase().includes(q)));
  }

  renderBatchBar(visibleList);

  for (const item of visibleList) {
    const id = item.id;
    const isSel = batchMode && selectedIds.has(id);
    const card = node(view, 'article', '', 'card' + (isSel ? ' is-selected' : ''));
    if (batchMode) {
      card.onclick = () => {
        if (selectedIds.has(id)) selectedIds.delete(id);
        else selectedIds.add(id);
        render();
      };
    }

    const head = node(card, 'div', '', 'card-head');
    if (batchMode) {
      const cb = node(head, 'input', '', 'card-check');
      cb.type = 'checkbox';
      cb.checked = isSel;
      cb.onclick = (e) => {
        e.stopPropagation();
        if (cb.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        render();
      };
    }

    const titleEl = node(head, 'h2', item.title, 'card-title');
    titleEl.title = item.title;

    if (page === 'projects') {
      if (!batchMode) {
        card.classList.add('project-card');
        titleEl.textContent = '';
        const entry = node(titleEl, 'a', item.title, 'readme-link');
        entry.href = `#projects/${id}/readme`;
        entry.setAttribute('aria-label', `阅读 ${item.title} 的 README`);
        entry.title = `阅读 ${item.title} 的 README`;
        card.onclick = event => {
          if (event.target.closest('a,button,input,label,select,textarea,[role="button"],.path-line.clickable')
            || !window.getSelection().isCollapsed) return;
          location.hash = entry.hash;
        };
      }
      const rawVer = String(item.displayVersion || item.local || item.version || '').trim();
      if (rawVer) {
        const vEl = node(head, 'span', projectVersion(rawVer), 'ver-pill');
        vEl.style.flexShrink = '0';
        vEl.title = `当前本地版本：${rawVer}` + (item.release ? ` · GitHub Release：${item.release}` : '');
      }

      // 顶栏右侧严格只放 1 个聚合状态胶囊，彻底消除多排重复徽章堆叠
      const statusSlot = node(head, 'div', '', 'card-status-slot');
      if (item.github) {
        const isAhead = item.gitSyncState === 'ahead';
        const ghLabel = isAhead
          ? '待推送 ↗'
          : (item.gitSyncState === 'synced' ? '已同步 ↗' : 'GitHub ↗');
        const ghTip = [
          isAhead ? '本地有新提交尚未推送到 GitHub' : '已关联 GitHub 远端仓库',
          item.status || '',
          item.release ? (item.releaseDiff ? `Releases 正式发行版仍为 ${item.release}` : `Release ${item.release}`) : '',
          '点击在新标签页打开 GitHub',
        ].filter(Boolean).join(' · ');
        const a = link(statusSlot, ghLabel, item.github, isAhead ? 'pill warm' : 'pill');
        if (a) a.title = ghTip;
      } else {
        node(statusSlot, 'span', item.hasGit ? '本地 Git' : '仅本地', 'pill muted');
      }

      const plainSummary = String(item.body || '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[*_~`>#]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      const descEl = node(card, 'p', plainSummary || '暂无 README 概述，可在更多菜单中编辑补充。', 'card-desc' + (plainSummary ? '' : ' is-empty'));
      if (plainSummary.length > 56) descEl.title = plainSummary;

      if (item.location) {
        const pathText = (item.exists === false ? '路径不存在 · ' : '') + item.location;
        const pLine = node(card, 'div', pathText, 'path-line' + (item.exists ? ' clickable' : ''));
        pLine.title = item.exists ? `点击打开本地目录：${item.location}` : `路径不存在：${item.location}`;
        if (item.exists && !batchMode) {
          pLine.onclick = (e) => {
            e.stopPropagation();
            action({ action: 'open', id }, false);
          };
        }
      } else {
        node(card, 'div', '尚未绑定本地文件夹', 'path-line');
      }
    } else {
      const statusSlot = node(head, 'div', '', 'card-status-slot');
      node(statusSlot, 'span', !item.active ? '已暂停' : !item.query ? '待设置' : item.busy ? '检查中' : '追踪中', item.active && item.query ? 'pill' : 'pill muted');

      const metaRow = node(card, 'div', '', 'line');
      metaRow.style.marginTop = '8px';
      const queryLine = node(metaRow, 'small', (item.query || '待设置公开技术词') + ' · 每日 ' + state.settings.clock);
      Object.assign(queryLine.style, { maxWidth:'100%', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' });
      queryLine.title = queryLine.textContent;

      const report = (state.bulletins || []).find((x) => x.topic === id);
      node(card, 'p', report ? when(report.stamp)+' · '+report.summary : '等待新增信息', 'card-desc');
      node(card, 'div', (item.checked ? when(item.checked) + ' · ' : '') + (item.status || '就绪'), 'path-line');
    }

    const foot = node(card, 'footer', '', 'card-foot');
    if (page === 'topics') {
      button(foot, '消息与来源', () => showDetail(item), 'primary');
      button(foot, '管理追踪', b=>hotMenu(b,item), 'soft');
    } else if (page === 'projects') {
      const pendingN = (item.plans || []).filter((x) => !x.done).length;
      button(foot, pendingN ? `待办 · ${pendingN}` : '待办', () => plans(id), pendingN ? 'primary' : 'soft');
      if (item.exists) {
        button(foot, '同步 GitHub', () => openGitSyncModal(item), 'soft');
        button(foot, '打开目录', () => action({ action: 'open', id }, false), 'soft');
      }
      const moreBtn = button(foot, '⋯', (_, ev) => {
        const rect = moreBtn.getBoundingClientRect ? moreBtn.getBoundingClientRect() : { right: ev?.clientX || 300, bottom: ev?.clientY || 300 };
        openFloatingMenu((rect.right || 320) - 185, (rect.bottom || 300) + 6, [
          { label: '编辑项目信息…', onClick: () => openProjectModal(item) },
          { label: '版本与同步记录', hint: item.release ? `Release ${item.release}` : '', onClick: () => plans(id) },
          ...(item.github ? [{ label: '打开 GitHub 仓库 ↗', onClick: () => window.open?.(item.github, '_blank') }] : []),
          '---',
          {
            label: '从工作台移除',
            danger: true,
            onClick: async () => {
              if (confirm(`从工作台移除「${item.title}」？（本机硬盘上的项目源文件会完整保留）`)) {
                await action({ action: 'removeProject', id });
              }
            },
          },
        ]);
      }, 'ghost card-more-btn');
      moreBtn.title = '编辑、版本记录与移除';
    }
  }

  if (!visibleList.length) {
    const empty = node(view, 'article', '', 'card');
    const hasQuery = Boolean(el('search').value.trim() || filter);
    node(empty, 'h2', hasQuery ? '没有符合当前筛选条件的记录' : `还没有${pages[page][0]}记录`);
    node(empty, 'p', page==='topics' ? '退出批量管理后，可在时间线查看其他动态。' : hasQuery ? '可以点击上方「全部」或清空搜索词查看全部内容。' : '点击右上角「＋ 导入项目」，选择本机已有的项目文件夹即可一键导入。', 'sub');
  }
}

let bootstrapped = false;
async function refresh() {
  const ticket = ++generation;
  if (!bootstrapped || page !== 'ideas') {
    const deskData = await api('/api/desk');
    if (ticket !== generation) return;
    if (page==='topics' && bootstrapped && (el('paper-inbox') || el('hot-workspace') && sameHot(state,deskData))) return;
    state = { ...state, ...deskData };
    bootstrapped = true;
  } else {
    const out = await api('/api/desk', 'POST', { action: 'noteTree' });
    if (ticket !== generation) return;
    if (notesUi.currentNote) return;
    if (out.noteTree) state = { ...state, noteTree: out.noteTree };
  }
  el('error').textContent = '';
  render();
}

window.paperDesk = {
  hasNote(id) { return !!state.topics?.some(t=>t.id===id && t.note); },
  select(section, topicId) {
    if (page !== 'topics' || !el('paper-inbox') || !['brief','directions','inbox'].includes(section)) return;
    const path='#topics/'+section+(section==='inbox' && topicId ? '/'+topicId : '');
    if(location.hash!==path)history.replaceState(null,'',path);
    for(const item of document.querySelectorAll('.hot-switch button')) item.classList.toggle('current',item.dataset.section===section);
  },
  note(id) {
    const topic=state.topics.find(t=>t.id===id && t.note);
    if(!topic)return;
    const [tagId,relPath]=JSON.parse(topic.note);
    notesUi.lastNoteRef={tagId,relPath};
    location.hash='ideas';
  }
};
async function route() {
  const [tab, id] = location.hash.slice(1).split('/');
  const nextTab = Object.hasOwn(pages, tab) ? tab : 'projects';
  if(nextTab==='topics' && page==='topics' && el('paper-inbox')?.contentWindow?.paperTools && ['brief','directions','inbox'].includes(id)){
    el('paper-inbox').contentWindow.paperTools.navigate(id,location.hash.split('/')[2]);
    return;
  }
  const nextReadme = /^#projects\/[1-9]\d*\/readme$/.test(location.hash) ? id : null;
  const returning = readmeId && nextTab === 'projects' && !nextReadme;
  if (page === 'ideas' && nextTab === page && notesUi.currentNote) return;
  if (nextTab !== page) {
    if (page === 'ideas') {
      try { await flushNoteSave(); }
      catch { location.hash = 'ideas'; return; }
      if (notesUi.currentNote) {
        const curScroll = el('view')?.querySelector?.('.obs-canvas-scroll')?.scrollTop;
        if (typeof curScroll === 'number') {
          notesUi.scrollByNote[`${notesUi.currentNote.tagId}::${notesUi.currentNote.relPath}`] = Math.max(0, Math.round(curScroll));
          try { localStorage.setItem('zian-note-scrolls', JSON.stringify(notesUi.scrollByNote)); } catch {}
        }
        notesUi.lastNoteRef = { tagId: notesUi.currentNote.tagId, relPath: notesUi.currentNote.relPath };
      }
      resetReader();
      notesUi.batchMode = false;
      notesUi.batchSelected.clear();
    }
    exitBatchMode();
  }
  if (nextReadme && !readmeId) {
    projectScroll = page === 'projects' ? window.scrollY : 0;
    exitBatchMode();
  }
  if (!returning && !(nextReadme && page === 'projects')) {
    filter = '';
    el('search').value = '';
  }
  const previous = readmeId;
  page = nextTab;
  readmeId = nextReadme;
  el('tabs').replaceChildren();
  for (const [key, [label]] of Object.entries(pages)) {
    button(el('tabs'), label, () => { location.hash = key; }, key === page ? 'active' : '');
  }
  el('title').textContent = pages[page][1];
  el('intro').textContent = pages[page][2];
  el('add').textContent = page === 'projects' ? '＋ 导入项目' : '＋ 新增' + pages[page][0];
  el('settings').hidden = page !== 'topics';
  if (readmeId) {
    generation++;
    el('error').textContent = '';
    render();
    return;
  }
  if (bootstrapped) render();
  try {
    await refresh();
    if (page === 'ideas' && !notesUi.currentNote && notesUi.lastNoteRef) {
      const ref = notesUi.lastNoteRef;
      await openNoteByRef(ref.tagId, ref.relPath);
    }
    if (returning && page === 'projects' && !readmeId) {
      window.scrollTo(0, projectScroll);
      document.querySelector(`.readme-link[href="#projects/${previous}/readme"]`)?.focus({ preventScroll: true });
    }
    const topic = state.topics?.find((x) => x.id === Number(id));
    if (topic && page==='topics') hotPick(topic.id);
  } catch (e) { el('error').textContent = e.message; }
}

document.addEventListener?.('click', () => closeFloatingMenu());
document.addEventListener?.('keydown', e => {
  if (page === 'topics' && !e.isComposing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    const tools=el('paper-inbox')?.contentWindow?.paperTools;
    if (tools) { e.preventDefault(); tools.search(); }
  }
  if (page !== 'ideas' || e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  const reader = notesUi.reader;
  if (mod && key === 's') {
    e.preventDefault();
    flushNoteSave().catch(noteError);
  } else if (mod && key === 'e' && reader) {
    e.preventDefault();
    reader.switchMode({ live: 'source', source: 'preview', preview: 'live' }[notesUi.mode]);
  } else if (mod && ['k', 'p', 'o'].includes(key)) {
    e.preventDefault();
    openQuickSwitcherModal();
  } else if (mod && key === 'n') {
    e.preventDefault();
    createNewNote().catch(noteError);
  } else if (mod && key === '\\' && reader) {
    e.preventDefault();
    backToShelf().catch(noteError);
  } else if (key === 'f2' && reader) {
    e.preventDefault();
    reader.rename();
  } else if (key === 'escape') {
    closeFloatingMenu();
    reader?.closePrefs();
  }
});
window.addEventListener?.('resize', () => notesUi.reader?.refit());
document.fonts?.ready.then(() => notesUi.reader?.refit());
window.addEventListener?.('beforeunload', e => {
  if (!notesUi.currentNote || (!notesUi.dirty && !notesUi.saving && notesUi.titleDraft === notesUi.currentNote.title)) return;
  e.preventDefault();
  e.returnValue = true;
  flushNoteSave().catch(noteError);
});
window.addEventListener?.('focus', async () => {
  const cur = notesUi.currentNote;
  const ticket = notesUi.ticket;
  const stamp = cur?.updatedAt;
  const idle = () => page === 'ideas' && ticket === notesUi.ticket && cur === notesUi.currentNote &&
    cur?.updatedAt === stamp && !notesUi.dirty && !notesUi.saving && !el('editor')?.open && (!cur || notesUi.titleDraft === cur.title);
  if (!idle()) return;
  try {
    const { noteTree } = await api('/api/desk', 'POST', { action: 'noteTree' });
    if (!idle()) return;
    state.noteTree = noteTree;
    if (!cur) {
      if (document.activeElement?.tagName !== 'INPUT') render();
      return;
    }
    const { note } = await action({ action: 'noteRead', tagId: cur.tagId, relPath: cur.relPath }, false);
    if (!idle() || note.updatedAt === cur.updatedAt) return;
    if (document.activeElement?.tagName === 'TEXTAREA') {
      showBanner('磁盘上的笔记已变化，请返回刊物后重新打开，避免覆盖外部修改。', 'warn');
      return;
    }
    showNote(note, notesUi.mode);
  } catch (err) { if (idle()) noteError(err); }
});

if (el('github-sync')) el('github-sync').onclick = async () => {
  const box = drawer('GitHub 同步', '电脑与手机');
  node(box, 'p', '私有仓库 K-An23/ZIAN-Ideas-Sync。同步项目、待办、README 与全部可见标签笔记正文，包含绑定目录。云端保留提交历史。');
  const status = node(box, 'p', '正在读取同步状态…');
  try {
    const info = await api('/api/github-sync');
    status.textContent = info.last.at ? '上次同步 ' + new Date(info.last.at).toLocaleString('zh-CN') : '尚未同步';
  } catch (err) { status.textContent = err.message; }
  button(box, '立即同步', async () => {
    status.textContent = '正在同步…';
    try {
      const data = await api('/api/github-sync', 'POST', { action: 'sync' });
      status.textContent = '同步完成，收到手机笔记 ' + data.applied + ' 篇、待办 ' + data.plans + ' 项。';
      await refresh();
    } catch (err) { status.textContent = err.message; }
  }, 'primary');
};
el('date').textContent = new Date().toLocaleDateString('zh-CN', { dateStyle: 'full' });
el('cancel').onclick = () => el('editor').close();
if (el('modal-x')) el('modal-x').onclick = () => el('editor').close();
setInterval(() => { if (!document.hidden) loadVideoJobs(); }, 3000);
el('close').onclick = () => el('drawer').close();
el('search').oninput = render;
el('batch-btn').onclick = () => {
  batchMode = !batchMode;
  selectedIds.clear();
  el('batch-btn').textContent = batchMode ? '退出批量' : '批量管理';
  el('batch-btn').classList.toggle('primary', batchMode);
  el('batch-btn').classList.toggle('soft', !batchMode);
  render();
};
el('add').onclick = () => {
  if (page === 'projects') openProjectModal();
  else if (page === 'ideas') createNewNote().catch(noteError);
  else openTopicOrSettingsModal('topics');
};
el('settings').onclick = () => openTopicOrSettingsModal('settings', state.settings);
window.onhashchange = route;
window.addEventListener('keydown', e=>{
  if (e.key==='Escape' && el('hot-workspace') && !document.querySelector('dialog[open]') && !activeFloatingMenu) closeHotPanel();
});
window.matchMedia?.('(max-width:1100px)')?.addEventListener?.('change', e=>{
  if(page==='topics' && el('hot-workspace')) {
    hot.drawer=false;
    if(e.matches) hot.selected=null;
    renderHot();
  }
});
setInterval(() => {
  if (el('paper-inbox')) return;
  if (page === 'topics' && !activeFloatingMenu && document.activeElement?.id!=='hot-query' && !document.hidden && !document.querySelector('dialog[open]')) {
    refresh().catch((e) => { el('error').textContent = e.message; });
  }
}, 5000);
route();
