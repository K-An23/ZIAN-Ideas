'use strict';
const el = (id) => document.getElementById(id);
const esc = (s) => (window.ZianMarkdown ? window.ZianMarkdown.escapeHtml(s) : String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
const mdHtml = (s) => (window.ZianMarkdown ? window.ZianMarkdown.renderMarkdown(s) : `<p>${esc(s)}</p>`);

const pages = {
  projects: ['项目', '本地项目工作台', '在本地集中整理所有开发项目、Git 版本与待办事项，按需一键同步至个人 GitHub。'],
  ideas: ['想法', '灵感与构思笔记', '基于彩色单标签文件树的类 Obsidian 实时预览工作区，各标签可直连本机 Obsidian 路径共享笔记。'],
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

// 批量管理与撤销状态（用于项目与热点页）
let batchMode = false;
const selectedIds = new Set();
let bannerInfo = null; // { text, kind: 'ok'|'warn', undoLabel?, onUndo? }

// 类 Obsidian 文件树 + Live Preview 实时预览工作台状态
const notesUi = {
  selectedTagId: '',
  selectedFolder: '',
  currentNote: null, // { tagId, tagName, tagColor, relPath, filepath, folder, title, body, updatedAt, obsidianSynced }
  loadingKey: '',
  mode: 'live', // 'live' | 'source' | 'preview' | 'gallery'
  galleryTagFilter: 'all',
  prefsOpen: false,
  edTheme: (() => { try { return localStorage.getItem('zian-ed-theme') || 'paper'; } catch { return 'paper'; } })(),
  edFont: (() => { try { return localStorage.getItem('zian-ed-font') || 'serif'; } catch { return 'serif'; } })(),
  edFontSize: (() => { try { const v = Number(localStorage.getItem('zian-ed-font-size')); return Number.isFinite(v) && v >= 14 && v <= 22 ? v : 16.5; } catch { return 16.5; } })(),
  activeBlockIdx: -1,
  focusCursor: null, // null | 'start' | 'end' | number
  collapsedTags: new Set(),
  collapsedFolders: new Set(),
  treeQuery: '',
  hideLeft: false,
  hideRight: true,
  renaming: null, // null | { kind: 'note'|'folder', tagId, relPath, name }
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
  locInput.placeholder = '例如 E:\\personel_projects\\MyProject';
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

  const statusLine = node(box, 'div', '', 'detect-banner');
  node(statusLine, 'span', preview.hasGit ? `分支: ${preview.branch}${preview.headSha ? ' @ ' + preview.headSha : '（尚无提交）'}` : '尚未初始化独立 Git 仓库', 'pill ' + (preview.hasGit ? '' : 'warm'));
  node(statusLine, 'span', preview.changedCount > 0 ? `未提交改动: ${preview.changedCount} 项（同步前将先提交）` : '未提交文件: 0', 'pill ' + (preview.changedCount > 0 ? 'warm' : 'muted'));
  if (preview.hasGit) node(statusLine, 'span', `待推送提交: ${preview.unpushedCount}`, 'pill muted');
  if (preview.behindCount > 0) node(statusLine, 'span', `远端新提交: ${preview.behindCount}（将自动拉取整合）`, 'pill warm');

  if (preview.privacyWarnings?.length) {
    const warn = node(box, 'div', '', 'warn-box');
    node(warn, 'strong', '⚠️ 隐私与大文件预检提示（同步前请核对 .gitignore）：');
    for (const w of preview.privacyWarnings) node(warn, 'div', '• ' + w);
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

/* ========================= 想法：类 Obsidian 单标签彩色文件树 + Live Preview 实时预览工作台 ========================= */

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

async function flushNoteSave() {
  if (notesUi.saveTimer) {
    clearTimeout(notesUi.saveTimer);
    notesUi.saveTimer = null;
  }
  const cur = notesUi.currentNote;
  if (!cur || !notesUi.dirty) return;
  notesUi.dirty = false;
  notesUi.saveStatus = '正在保存…';
  try {
    const res = await action({
      action: 'noteSave',
      tagId: cur.tagId,
      relPath: cur.relPath,
      body: cur.body,
    }, false);
    const tStr = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    notesUi.saveStatus = `已自动保存 ${tStr}`;
    cur.updatedAt = res.saved?.updatedAt || Date.now();
    syncNoteMetaIntoTree(cur.tagId, cur.relPath, res.saved);
    const statusEl = el('obs-save-indicator');
    if (statusEl) statusEl.textContent = notesUi.saveStatus;
  } catch (err) {
    notesUi.dirty = true;
    notesUi.saveStatus = '保存失败';
    el('error').textContent = err.message || String(err);
  }
}

function scheduleNoteSave() {
  notesUi.dirty = true;
  notesUi.saveStatus = '编辑中…';
  const statusEl = el('obs-save-indicator');
  if (statusEl) statusEl.textContent = '● 编辑中…';
  if (notesUi.saveTimer) clearTimeout(notesUi.saveTimer);
  notesUi.saveTimer = setTimeout(() => { flushNoteSave(); }, 360);
}

async function openNoteByRef(tagId, relPath, { focusBody = false } = {}) {
  await flushNoteSave();
  const key = `${tagId}:${relPath}`;
  notesUi.loadingKey = key;
  try {
    const res = await action({ action: 'noteRead', tagId, relPath }, false);
    if (notesUi.loadingKey !== key) return;
    notesUi.currentNote = res.note;
    notesUi.selectedTagId = res.note.tagId;
    notesUi.selectedFolder = res.note.folder || '';
    notesUi.activeBlockIdx = focusBody ? 0 : -1;
    notesUi.focusCursor = focusBody ? 'end' : null;
    notesUi.dirty = false;
    notesUi.saveStatus = '已自动保存';
    notesUi.collapsedTags.delete(res.note.tagId);
    if (res.note.folder) {
      const parts = res.note.folder.split('/');
      let acc = '';
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        notesUi.collapsedFolders.delete(`${res.note.tagId}:${acc}`);
      }
    }
    el('error').textContent = '';
    render();
  } catch (err) {
    el('error').textContent = err.message || String(err);
  }
}

async function createNewNoteInTree(tagId = '', folder = '', initialTitle = '未命名笔记', focusTitle = true) {
  await flushNoteSave();
  const tags = state.noteTree?.tags || [];
  const targetTagId = tagId || notesUi.selectedTagId || notesUi.currentNote?.tagId || tags[0]?.id;
  if (!targetTagId) return;
  const targetFolder = tagId ? folder : (notesUi.selectedTagId === targetTagId ? notesUi.selectedFolder : '');
  const res = await action({
    action: 'noteCreate',
    tagId: targetTagId,
    folder: targetFolder,
    title: initialTitle,
    body: '',
  }, false);
  notesUi.currentNote = res.note;
  notesUi.selectedTagId = res.note.tagId;
  notesUi.selectedFolder = res.note.folder || '';
  notesUi.collapsedTags.delete(res.note.tagId);
  if (targetFolder) notesUi.collapsedFolders.delete(`${res.note.tagId}:${targetFolder}`);
  notesUi.activeBlockIdx = focusTitle ? -1 : 0;
  notesUi.dirty = false;
  notesUi.saveStatus = '新建笔记已落盘';
  render();
  if (focusTitle) {
    const titleEl = el('obs-inline-title');
    if (titleEl) { titleEl.focus(); titleEl.select?.(); }
  }
}

async function createSubfolderPrompt(tagId = '', parentFolder = '') {
  const tags = state.noteTree?.tags || [];
  const targetTag = tags.find((t) => t.id === (tagId || notesUi.selectedTagId || notesUi.currentNote?.tagId)) || tags[0];
  if (!targetTag) return;
  const name = prompt(`在标签「${targetTag.name}」${parentFolder ? ` / ${parentFolder}` : ''} 下新建子文件夹：`, '子目录');
  if (!name || !name.trim()) return;
  await action({ action: 'noteCreateFolder', tagId: targetTag.id, parentFolder, name: name.trim() }, false);
  notesUi.collapsedTags.delete(targetTag.id);
  if (parentFolder) notesUi.collapsedFolders.delete(`${targetTag.id}:${parentFolder}`);
  render();
}

async function commitRenameEntry(tagId, relPath, newName, isNote) {
  await flushNoteSave();
  const clean = String(newName || '').trim();
  if (!clean) { notesUi.renaming = null; render(); return; }
  const res = await action({ action: 'noteRename', tagId, relPath, newName: clean }, false);
  notesUi.renaming = null;
  if (isNote && notesUi.currentNote && notesUi.currentNote.tagId === tagId && notesUi.currentNote.relPath === relPath) {
    notesUi.currentNote.relPath = res.newRelPath;
    notesUi.currentNote.title = res.title;
    notesUi.currentNote.filepath = res.filepath;
  } else if (!isNote && notesUi.currentNote && notesUi.currentNote.tagId === tagId && notesUi.currentNote.relPath.startsWith(relPath + '/')) {
    const rest = notesUi.currentNote.relPath.slice(relPath.length);
    await openNoteByRef(tagId, res.newRelPath + rest);
    return;
  }
  render();
}

async function moveNoteToTarget(fromTagId, relPath, toTagId, toFolder = '') {
  await flushNoteSave();
  const wasCurrent = notesUi.currentNote && notesUi.currentNote.tagId === fromTagId && notesUi.currentNote.relPath === relPath;
  const res = await action({ action: 'noteMove', fromTagId, relPath, toTagId, toFolder }, false);
  notesUi.collapsedTags.delete(toTagId);
  if (toFolder) notesUi.collapsedFolders.delete(`${toTagId}:${toFolder}`);
  if (wasCurrent) {
    await openNoteByRef(res.tagId, res.relPath);
  } else {
    render();
  }
}

async function deleteTreeEntry(tagId, relPath, labelText) {
  await flushNoteSave();
  if (!confirm(`确定将「${labelText}」移入当前目录的 .trash 回收站吗？`)) return;
  await action({ action: 'noteDelete', tagId, relPath }, false);
  if (notesUi.currentNote && notesUi.currentNote.tagId === tagId && (notesUi.currentNote.relPath === relPath || notesUi.currentNote.relPath.startsWith(relPath + '/'))) {
    notesUi.currentNote = null;
  }
  render();
}

/* ---- 弹窗：新建 / 编辑标签与专属颜色 ---- */

function openTagEditModal(tag = null) {
  const isEdit = Boolean(tag?.id);
  const palette = getTagPalette();
  let chosenColor = tag?.color || palette[(state.noteTree?.tags?.length || 0) % palette.length].key;

  const box = openModal(
    isEdit ? `编辑标签「${tag.name}」` : '新建标签分类',
    '每篇笔记只归属一个唯一标签，每个标签在文件树中以独立色彩区分并可单独直连一个 Obsidian 目录。'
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
      notesUi.selectedTagId = res.tag.id;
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

/* ---- 弹窗：标签绑定 Obsidian 路径（并集考入 + 原地直连读写） ---- */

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
  node(explain, 'span', '• 并集规则：本地现有笔记自动考入目标目录，Obsidian 目录里原有的其他笔记全部保留并在本树中可见；同名异文笔记自动另存，绝不覆盖丢失。');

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
      showBanner(`✓ 标签「${tag.name}」已并集同步至 ${res.obsidianPath}：当前共 ${res.totalInTag} 篇笔记（新考入 ${st.copied || 0} 篇）${extra}`, 'ok');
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
  const allNotes = getAllFlatNotes();
  const box = openModal('快速打开笔记 (Ctrl+P)', '在所有彩色标签文件树中搜索标题、路径或摘要，回车立即切换。');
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
      node(listBox, 'p', '未找到匹配笔记，按回车可直接用该标题新建笔记。', 'sub').style.padding = '10px';
      return;
    }
    filtered.slice(0, 40).forEach((n, idx) => {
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
      row.onclick = () => {
        el('editor').close();
        openNoteByRef(n.tagId, n.relPath);
      };
    });
  }

  qInput.oninput = () => { activeIdx = 0; drawList(); };
  qInput.onkeydown = async (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); activeIdx = Math.min(activeIdx + 1, Math.max(0, filtered.length - 1)); drawList(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); activeIdx = Math.max(0, activeIdx - 1); drawList(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      el('editor').close();
      if (filtered[activeIdx]) {
        await openNoteByRef(filtered[activeIdx].tagId, filtered[activeIdx].relPath);
      } else if (qInput.value.trim()) {
        await createNewNoteInTree('', '', qInput.value.trim(), false);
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
    await createNewNoteInTree(notesUi.currentNote?.tagId || '', notesUi.currentNote?.folder || '', cleanTitle, false);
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
        ta.focus();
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
          ta.focus();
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
          ta.focus();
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
      onToggleTaskLine(lineAttr, taskIdx);
    };
  });
  containerEl.querySelectorAll?.('.md-wikilink')?.forEach((wEl) => {
    wEl.onclick = (e) => {
      e.stopPropagation();
      const target = wEl.getAttribute('data-wiki') || wEl.textContent;
      navigateWikilink(target);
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

/* ---- 渲染整个类 Obsidian 笔记工作台 ---- */

function ensureActiveNoteSelected() {
  const treeData = state.noteTree;
  if (!treeData?.tags?.length) return;

  // 若当前已打开某篇笔记，校验其仍在树中
  if (notesUi.currentNote) {
    const t = treeData.tags.find((x) => x.id === notesUi.currentNote.tagId);
    if (t) {
      notesUi.currentNote.tagName = t.name;
      notesUi.currentNote.tagColor = t.color;
      notesUi.currentNote.obsidianSynced = t.obsidianSynced;
      return;
    }
    notesUi.currentNote = null;
  }

  if (!notesUi.selectedTagId || !treeData.tags.some((t) => t.id === notesUi.selectedTagId)) {
    notesUi.selectedTagId = treeData.tags[0].id;
  }

  // 自动打开最近更新的一篇笔记
  const all = getAllFlatNotes();
  if (all.length && !notesUi.loadingKey) {
    all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    openNoteByRef(all[0].tagId, all[0].relPath);
  }
}

function renderNotesWorkspace(rootContainer) {
  ensureActiveNoteSelected();
  const treeData = state.noteTree || { palette: FALLBACK_TAG_PALETTE, tags: [], totalNotes: 0 };

  const wsCls = ['obs-workspace'];
  if (notesUi.hideLeft) wsCls.push('hide-left');
  if (notesUi.hideRight) wsCls.push('hide-right');
  const ws = node(rootContainer, 'div', '', wsCls.join(' '));
  ws.dataset.edTheme = notesUi.edTheme;
  ws.dataset.edFont = notesUi.edFont;
  ws.style.setProperty('--ed-font-size', `${notesUi.edFontSize}px`);

  /* ==================== 1. 左侧：彩色单标签文件树 ==================== */
  const sidebar = node(ws, 'aside', '', 'obs-sidebar');
  const sideHead = node(sidebar, 'div', '', 'obs-side-head');
  const sideTools = node(sideHead, 'div', '', 'obs-side-tools');
  node(sideTools, 'span', `文件树 · ${treeData.totalNotes || 0}`, 'obs-side-title');

  const iconBar = node(sideTools, 'div', '', 'obs-icon-bar');
  const mkIconBtn = (d, tip, fn) => {
    const b = node(iconBar, 'button', '', 'obs-icon-btn');
    b.setAttribute('aria-label', tip);
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
    b.appendChild(svg);
    b.type = 'button';
    b.title = tip;
    b.onclick = async (e) => {
      e.stopPropagation();
      try { await fn(); } catch (err) { el('error').textContent = err.message || String(err); }
    };
    return b;
  };
  mkIconBtn('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8L14 2v6h6M9 14h6m-3-3v6', '在当前标签下新建 Markdown 笔记 (Ctrl+N)', () => createNewNoteInTree());
  mkIconBtn('M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM9 13h6m-3-3v6', '在当前标签下新建子文件夹', () => createSubfolderPrompt());
  mkIconBtn('M3 3h9l10 10-9 9L3 12ZM8 7a1 1 0 1 0 0 2 1 1 0 1 0 0-2M11 14h5m-2.5-2.5v5', '新增彩色标签分类', () => openTagEditModal(null));
  mkIconBtn('M21 4v6h-6M3 20v-6h6M21 10a9 9 0 0 0-17-2M3 14a9 9 0 0 0 17 2', '重新扫描磁盘与 Obsidian 同步目录', async () => {
    await flushNoteSave();
    await action({ action: 'noteTree' }, false);
    if (notesUi.currentNote) {
      await openNoteByRef(notesUi.currentNote.tagId, notesUi.currentNote.relPath);
    } else {
      render();
    }
  });

  const searchIn = node(sideHead, 'input', '', 'obs-tree-search');
  searchIn.placeholder = '搜索笔记标题或正文片段…';
  searchIn.value = notesUi.treeQuery;

  const treeScroll = node(sidebar, 'div', '', 'obs-tree-scroll');

  function drawTreeNodes() {
    treeScroll.replaceChildren();
    const q = notesUi.treeQuery.toLowerCase().trim();

    const itemMatches = (it) => {
      if (!q) return true;
      if (it.type === 'note') return `${it.title} ${it.snippet || ''} ${it.relPath}`.toLowerCase().includes(q);
      if (it.type === 'folder') return it.name.toLowerCase().includes(q) || (it.children || []).some(itemMatches);
      return false;
    };

    for (const tag of treeData.tags || []) {
      const visibleChildren = q ? (tag.children || []).filter(itemMatches) : (tag.children || []);
      if (q && !visibleChildren.length && !tag.name.toLowerCase().includes(q)) continue;

      const group = node(treeScroll, 'div', '', 'tree-tag-group');
      applyTagVars(group, tag.color);

      const isCollapsed = !q && notesUi.collapsedTags.has(tag.id);
      const tagRow = node(group, 'div', '', 'tree-row tree-tag-row' + (notesUi.selectedTagId === tag.id && !notesUi.currentNote ? ' is-active' : ''));
      node(tagRow, 'span', isCollapsed ? '▸' : '▾', 'tree-chev');
      node(tagRow, 'span', '', 'tag-dot');
      const tLabel = node(tagRow, 'span', tag.name, 'tree-label');
      tLabel.title = tag.obsidianPath ? `已直连 Obsidian：${tag.obsidianPath}` : `本地存储：${tag.activeRoot || ''}`;

      if (tag.obsidianSynced) {
        const badge = node(tagRow, 'span', 'Obsidian', 'tree-sync-badge');
        badge.title = `与 Obsidian 路径实时共享并集：${tag.obsidianPath}`;
      } else if (tag.obsidianMissing) {
        const badge = node(tagRow, 'span', '路径离线', 'tree-sync-badge warn');
        badge.title = `绑定的路径暂不可用：${tag.obsidianPath}`;
      }

      node(tagRow, 'span', String(tag.noteCount || 0), 'tree-count');
      const acts = node(tagRow, 'span', '', 'tree-hover-acts');
      const addBtn = node(acts, 'button', '＋', 'tree-act-btn');
      addBtn.type = 'button';
      addBtn.title = `在「${tag.name}」下新建笔记`;
      addBtn.onclick = (e) => { e.stopPropagation(); createNewNoteInTree(tag.id, ''); };

      const syncBtn = node(acts, 'button', '⇄', 'tree-act-btn');
      syncBtn.type = 'button';
      syncBtn.title = tag.obsidianPath ? `管理 Obsidian 同步路径 (${tag.obsidianPath})` : `将「${tag.name}」绑定同步至 Obsidian 路径`;
      syncBtn.onclick = (e) => { e.stopPropagation(); openTagObsidianSyncModal(tag); };

      const moreBtn = node(acts, 'button', '⋯', 'tree-act-btn');
      moreBtn.type = 'button';
      moreBtn.title = '标签更多操作';
      const showTagContext = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        openFloatingMenu(ev.clientX || 180, ev.clientY || 140, [
          { label: '在此标签下新建笔记', hint: 'Ctrl+N', onClick: () => createNewNoteInTree(tag.id, '') },
          { label: '在此标签下新建子文件夹', onClick: () => createSubfolderPrompt(tag.id, '') },
          '---',
          { label: tag.obsidianPath ? '更改 / 解绑 Obsidian 同步路径…' : '绑定 Obsidian 同步路径（取并集）…', onClick: () => openTagObsidianSyncModal(tag) },
          { label: '修改标签名称与专属颜色…', onClick: () => openTagEditModal(tag) },
          { label: '在资源管理器中打开目录', onClick: () => action({ action: 'openNotePath', targetPath: tag.activeRoot }, false) },
          ...(tag.noteCount === 0 && (treeData.tags?.length || 0) > 1
            ? ['---', { label: '删除此空标签', danger: true, onClick: async () => { await action({ action: 'noteTagDelete', id: tag.id }, false); render(); } }]
            : []),
        ]);
      };
      moreBtn.onclick = showTagContext;
      tagRow.oncontextmenu = showTagContext;

      tagRow.onclick = () => {
        notesUi.selectedTagId = tag.id;
        notesUi.selectedFolder = '';
        if (notesUi.collapsedTags.has(tag.id)) notesUi.collapsedTags.delete(tag.id);
        else notesUi.collapsedTags.add(tag.id);
        drawTreeNodes();
      };

      // 支持拖拽笔记到标签行 -> 直接变更该笔记的唯一标签并移动底层文件
      tagRow.ondragover = (e) => { e.preventDefault(); tagRow.classList.add('is-drop-target'); };
      tagRow.ondragleave = () => tagRow.classList.remove('is-drop-target');
      tagRow.ondrop = async (e) => {
        e.preventDefault();
        tagRow.classList.remove('is-drop-target');
        try {
          const payload = JSON.parse(e.dataTransfer.getData('text/plain'));
          if (payload?.tagId && payload?.relPath) {
            await moveNoteToTarget(payload.tagId, payload.relPath, tag.id, '');
          }
        } catch { /* ignore invalid drag */ }
      };

      if (isCollapsed) continue;

      const renderSubItems = (items, depth) => {
        for (const it of items) {
          if (q && !itemMatches(it)) continue;
          if (it.type === 'folder') {
            const fKey = `${tag.id}:${it.relPath}`;
            const fCollapsed = !q && notesUi.collapsedFolders.has(fKey);
            const fRow = node(group, 'div', '', 'tree-row');
            fRow.style.paddingLeft = `${16 + depth * 15}px`;
            node(fRow, 'span', fCollapsed ? '▸' : '▾', 'tree-chev');

            if (notesUi.renaming && notesUi.renaming.kind === 'folder' && notesUi.renaming.tagId === tag.id && notesUi.renaming.relPath === it.relPath) {
              const rIn = node(fRow, 'input', '', 'tree-inline-input');
              rIn.value = it.name;
              rIn.onclick = (e) => e.stopPropagation();
              rIn.onkeydown = (e) => {
                if (e.key === 'Enter') { e.preventDefault(); commitRenameEntry(tag.id, it.relPath, rIn.value, false); }
                else if (e.key === 'Escape') { notesUi.renaming = null; drawTreeNodes(); }
              };
              rIn.onblur = () => commitRenameEntry(tag.id, it.relPath, rIn.value, false);
              setTimeout(() => { rIn.focus(); rIn.select?.(); }, 0);
            } else {
              node(fRow, 'span', `📁 ${it.name}`, 'tree-label');
              const fActs = node(fRow, 'span', '', 'tree-hover-acts');
              const fAdd = node(fActs, 'button', '＋', 'tree-act-btn');
              fAdd.type = 'button';
              fAdd.title = '在此文件夹内新建笔记';
              fAdd.onclick = (e) => { e.stopPropagation(); createNewNoteInTree(tag.id, it.relPath); };
              const fMore = node(fActs, 'button', '⋯', 'tree-act-btn');
              fMore.type = 'button';
              const showFolderMenu = (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                openFloatingMenu(ev.clientX || 200, ev.clientY || 180, [
                  { label: '在此文件夹新建笔记', onClick: () => createNewNoteInTree(tag.id, it.relPath) },
                  { label: '新建子文件夹', onClick: () => createSubfolderPrompt(tag.id, it.relPath) },
                  { label: '重命名文件夹', onClick: () => { notesUi.renaming = { kind: 'folder', tagId: tag.id, relPath: it.relPath }; drawTreeNodes(); } },
                  '---',
                  { label: '移入 .trash 回收站', danger: true, onClick: () => deleteTreeEntry(tag.id, it.relPath, it.name) },
                ]);
              };
              fMore.onclick = showFolderMenu;
              fRow.oncontextmenu = showFolderMenu;
            }

            fRow.onclick = () => {
              notesUi.selectedTagId = tag.id;
              notesUi.selectedFolder = it.relPath;
              if (notesUi.collapsedFolders.has(fKey)) notesUi.collapsedFolders.delete(fKey);
              else notesUi.collapsedFolders.add(fKey);
              drawTreeNodes();
            };
            fRow.ondragover = (e) => { e.preventDefault(); fRow.classList.add('is-drop-target'); };
            fRow.ondragleave = () => fRow.classList.remove('is-drop-target');
            fRow.ondrop = async (e) => {
              e.preventDefault();
              fRow.classList.remove('is-drop-target');
              try {
                const payload = JSON.parse(e.dataTransfer.getData('text/plain'));
                if (payload?.tagId && payload?.relPath) {
                  await moveNoteToTarget(payload.tagId, payload.relPath, tag.id, it.relPath);
                }
              } catch { /* ignore */ }
            };

            if (!fCollapsed && it.children?.length) {
              renderSubItems(it.children, depth + 1);
            }
          } else if (it.type === 'note') {
            const isActive = notesUi.currentNote && notesUi.currentNote.tagId === tag.id && notesUi.currentNote.relPath === it.relPath;
            const nRow = node(group, 'div', '', 'tree-row' + (isActive ? ' is-active' : ''));
            nRow.style.paddingLeft = `${20 + depth * 15}px`;
            nRow.draggable = true;
            nRow.ondragstart = (e) => {
              e.dataTransfer?.setData('text/plain', JSON.stringify({ tagId: tag.id, relPath: it.relPath }));
            };

            if (notesUi.renaming && notesUi.renaming.kind === 'note' && notesUi.renaming.tagId === tag.id && notesUi.renaming.relPath === it.relPath) {
              const rIn = node(nRow, 'input', '', 'tree-inline-input');
              rIn.value = it.title;
              rIn.onclick = (e) => e.stopPropagation();
              rIn.onkeydown = (e) => {
                if (e.key === 'Enter') { e.preventDefault(); commitRenameEntry(tag.id, it.relPath, rIn.value, true); }
                else if (e.key === 'Escape') { notesUi.renaming = null; drawTreeNodes(); }
              };
              rIn.onblur = () => commitRenameEntry(tag.id, it.relPath, rIn.value, true);
              setTimeout(() => { rIn.focus(); rIn.select?.(); }, 0);
            } else {
              const lbl = node(nRow, 'span', it.title, 'tree-label');
              if (it.snippet) lbl.title = it.snippet;
              const nActs = node(nRow, 'span', '', 'tree-hover-acts');
              const nMore = node(nActs, 'button', '⋯', 'tree-act-btn');
              nMore.type = 'button';

              const showNoteMenu = (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                const otherTags = (treeData.tags || []).filter((x) => x.id !== tag.id);
                const fullPath = `${tag.activeRoot}\\${it.relPath.replace(/\//g, '\\')}`;
                openFloatingMenu(ev.clientX || 200, ev.clientY || 200, [
                  { label: '重命名笔记 (F2)', onClick: () => { notesUi.renaming = { kind: 'note', tagId: tag.id, relPath: it.relPath }; drawTreeNodes(); } },
                  { label: '在 Obsidian 中打开', onClick: () => { if (typeof window !== 'undefined') window.open?.('obsidian://open?path=' + encodeURIComponent(fullPath)); } },
                  { label: '在资源管理器中定位', onClick: () => action({ action: 'openNotePath', targetPath: fullPath }, false) },
                  ...(otherTags.length ? ['---', ...otherTags.map((ot) => ({
                    label: `更改标签为「${ot.name}」`,
                    dotColor: getColorInfo(ot.color).hex,
                    onClick: () => moveNoteToTarget(tag.id, it.relPath, ot.id, ''),
                  }))] : []),
                  '---',
                  { label: '移入 .trash 回收站', danger: true, onClick: () => deleteTreeEntry(tag.id, it.relPath, it.title) },
                ]);
              };
              nMore.onclick = showNoteMenu;
              nRow.oncontextmenu = showNoteMenu;
              nRow.ondblclick = (e) => {
                e.stopPropagation();
                notesUi.renaming = { kind: 'note', tagId: tag.id, relPath: it.relPath };
                drawTreeNodes();
              };
            }

            nRow.onclick = () => {
              if (!isActive) openNoteByRef(tag.id, it.relPath);
            };
          }
        }
      };

      renderSubItems(visibleChildren, 1);
    }
  }

  searchIn.oninput = () => {
    notesUi.treeQuery = searchIn.value;
    drawTreeNodes();
  };
  drawTreeNodes();

  /* ==================== 2. 中央：Obsidian 编辑画布 ==================== */
  const mainPane = node(ws, 'section', '', 'obs-main');
  const cur = notesUi.currentNote;
  const curTag = (treeData.tags || []).find((t) => t.id === (cur?.tagId || notesUi.selectedTagId)) || treeData.tags?.[0];
  if (curTag) applyTagVars(mainPane, curTag.color);

  // 顶部标签栏 / 面包屑 + 视图切换
  const topbar = node(mainPane, 'div', '', 'obs-topbar');
  const toggleLeftBtn = node(topbar, 'button', '☰', 'obs-icon-btn');
  toggleLeftBtn.type = 'button';
  toggleLeftBtn.title = '折叠/展开左侧文件树 (Ctrl+\\)';
  toggleLeftBtn.onclick = () => { notesUi.hideLeft = !notesUi.hideLeft; render(); };

  const crumbs = node(topbar, 'div', '', 'obs-crumbs');
  if (cur && curTag) {
    const tagCrumb = node(crumbs, 'span', '', 'obs-crumb-tag');
    applyTagVars(tagCrumb, curTag.color);
    node(tagCrumb, 'span', '', 'tag-dot');
    node(tagCrumb, 'span', curTag.name);
    tagCrumb.title = '点击切换此笔记的唯一归属标签';
    tagCrumb.onclick = (e) => {
      e.stopPropagation();
      const rect = tagCrumb.getBoundingClientRect ? tagCrumb.getBoundingClientRect() : { left: 320, bottom: 100 };
      openFloatingMenu(rect.left, rect.bottom + 6, (treeData.tags || []).map((t) => ({
        label: t.name,
        dotColor: getColorInfo(t.color).hex,
        active: t.id === cur.tagId,
        hint: t.obsidianSynced ? '已连 Obsidian' : '',
        onClick: () => { if (t.id !== cur.tagId) moveNoteToTarget(cur.tagId, cur.relPath, t.id, ''); },
      })));
    };
    if (cur.folder) {
      node(crumbs, 'span', '/');
      node(crumbs, 'span', cur.folder);
    }
    node(crumbs, 'span', '/');
    node(crumbs, 'span', `${cur.title}.md`, 'obs-crumb-file');
  } else {
    node(crumbs, 'span', curTag ? `当前分类：${curTag.name}` : '笔记工作区');
  }

  const topRight = node(topbar, 'div', '', 'line push');
  const saveInd = node(topRight, 'small', notesUi.saveStatus);
  saveInd.id = 'obs-save-indicator';

  const quickBtn = node(topRight, 'button', '⌕ 快速跳转', 'obs-icon-btn');
  quickBtn.type = 'button';
  quickBtn.title = '快速搜索切换笔记 (Ctrl+P)';
  quickBtn.onclick = () => openQuickSwitcherModal();

  const modeSeg = node(topRight, 'div', '', 'mode-seg');
  for (const [mKey, mLabel, mTip] of [
    ['gallery', '刊物', '双列刊物卡片流浏览全部或指定标签的想法笔记'],
    ['live', '实时预览', '像 Obsidian 一样原地混排：光标块展开 Markdown 源码，失焦块即时渲染排版 (Ctrl+E)'],
    ['source', '源码', '整篇 Markdown 纯源码编辑模式 (Ctrl+E)'],
    ['preview', '阅读', '杂志纸感只读排版阅读视图，支持直接勾选待办与点击双链跳转'],
  ]) {
    const mb = node(modeSeg, 'button', mLabel, notesUi.mode === mKey ? 'active' : '');
    mb.type = 'button';
    mb.title = mTip;
    mb.onclick = () => {
      notesUi.mode = mKey;
      notesUi.prefsOpen = false;
      notesUi.activeBlockIdx = -1;
      render();
    };
  }

  const aaBtn = node(topRight, 'button', 'Aa', 'obs-icon-btn');
  aaBtn.type = 'button';
  aaBtn.title = '阅读纸色、字体与字号设置';
  aaBtn.style.fontWeight = '600';
  aaBtn.onclick = (e) => {
    e.stopPropagation();
    notesUi.prefsOpen = !notesUi.prefsOpen;
    render();
  };

  const toggleRightBtn = node(topRight, 'button', '大纲', 'obs-icon-btn');
  toggleRightBtn.type = 'button';
  toggleRightBtn.title = '显示/隐藏右侧大纲与反向链接面板';
  toggleRightBtn.onclick = () => { notesUi.hideRight = !notesUi.hideRight; render(); };

  if (notesUi.prefsOpen) {
    const pop = node(topbar, 'div', '', 'ed-prefs-pop');
    pop.onclick = (e) => e.stopPropagation();
    const mkRow = (label, options, currentVal, onPick) => {
      const row = node(pop, 'div', '', 'ed-prefs-row');
      node(row, 'span', label);
      const seg = node(row, 'div', '', 'ed-seg');
      for (const [val, txt] of options) {
        const b = node(seg, 'button', txt, currentVal === val ? 'active' : '');
        b.type = 'button';
        b.onclick = () => onPick(val);
      }
    };
    mkRow('纸色', [['paper', '暖纸'], ['pure', '清爽'], ['night', '夜读']], notesUi.edTheme, (v) => {
      notesUi.edTheme = v;
      try { localStorage.setItem('zian-ed-theme', v); } catch {}
      render();
    });
    mkRow('字体', [['serif', '宋体'], ['kai', '文楷'], ['sans', '黑体']], notesUi.edFont, (v) => {
      notesUi.edFont = v;
      try { localStorage.setItem('zian-ed-font', v); } catch {}
      render();
    });
    const sizeRow = node(pop, 'div', '', 'ed-prefs-row');
    node(sizeRow, 'span', '字号');
    const sizeSeg = node(sizeRow, 'div', '', 'ed-seg');
    const decB = node(sizeSeg, 'button', 'A-');
    decB.type = 'button';
    decB.onclick = () => {
      notesUi.edFontSize = Math.max(14, Number((notesUi.edFontSize - 1).toFixed(1)));
      try { localStorage.setItem('zian-ed-font-size', String(notesUi.edFontSize)); } catch {}
      render();
    };
    node(sizeSeg, 'span', `${notesUi.edFontSize}px`).style.cssText = 'padding:3px 8px;font-size:11.8px;color:var(--ed-ink);font-variant-numeric:tabular-nums;';
    const incB = node(sizeSeg, 'button', 'A+');
    incB.type = 'button';
    incB.onclick = () => {
      notesUi.edFontSize = Math.min(22, Number((notesUi.edFontSize + 1).toFixed(1)));
      try { localStorage.setItem('zian-ed-font-size', String(notesUi.edFontSize)); } catch {}
      render();
    };
  }

  // 刊物卡片流浏览视图
  if (notesUi.mode === 'gallery') {
    const galleryScroll = node(mainPane, 'div', '', 'obs-canvas-scroll');
    const wrap = node(galleryScroll, 'div', '', 'obs-gallery-wrap');
    const head = node(wrap, 'div', '', 'obs-gallery-head');
    const headLeft = node(head, 'div');
    node(headLeft, 'h2', '想法刊物', 'obs-gallery-title');
    node(headLeft, 'p', '点开任意卡片即可进入杂志纸感视图阅读与编辑', 'obs-gallery-sub');
    button(head, '＋ 新建笔记', () => createNewNoteInTree(), 'primary');

    const filters = node(wrap, 'div', '', 'obs-gallery-filters');
    const mkFilterChip = (id, label, colorHex) => {
      const ch = node(filters, 'button', '', 'obs-gchip' + (notesUi.galleryTagFilter === id ? ' active' : ''));
      ch.type = 'button';
      if (colorHex) {
        const d = node(ch, 'span', '', 'tag-dot');
        d.style.background = notesUi.galleryTagFilter === id ? '#fff' : colorHex;
      }
      node(ch, 'span', label);
      ch.onclick = () => { notesUi.galleryTagFilter = id; render(); };
    };
    mkFilterChip('all', `全部 · ${treeData.totalNotes || 0}`, '');
    for (const t of treeData.tags || []) {
      mkFilterChip(t.id, `${t.name} · ${t.noteCount || 0}`, getColorInfo(t.color).hex);
    }

    const q = notesUi.treeQuery.toLowerCase().trim();
    const cards = getAllFlatNotes()
      .filter((n) => notesUi.galleryTagFilter === 'all' || n.tagId === notesUi.galleryTagFilter)
      .filter((n) => !q || `${n.title} ${n.snippet || ''} ${n.tagName || ''}`.toLowerCase().includes(q))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    if (!cards.length) {
      const emp = node(wrap, 'div', '', 'obs-empty-pane');
      node(emp, 'p', '当前筛选下暂无想法笔记，点右上角新建一篇吧。', 'sub');
    } else {
      const grid = node(wrap, 'div', '', 'obs-gallery-grid');
      for (const n of cards) {
        const tagObj = (treeData.tags || []).find((t) => t.id === n.tagId);
        const card = node(grid, 'button', '', 'obs-digest-card');
        card.type = 'button';
        applyTagVars(card, n.tagColor);

        const cov = node(card, 'div', '', 'obs-digest-cover');
        const tBadge = node(cov, 'span', '', 'obs-digest-tag');
        node(tBadge, 'span', '', 'tag-dot');
        node(tBadge, 'span', n.tagName || '未分类');
        if (tagObj?.obsidianSynced) {
          node(cov, 'small', 'Obsidian').style.color = 'var(--ed-ink-3)';
        }

        const bd = node(card, 'div', '', 'obs-digest-body');
        node(bd, 'h3', n.title, 'obs-digest-title');
        node(bd, 'p', n.snippet || '暂无摘要，点击进入阅读或补充正文…', 'obs-digest-excerpt');
        const ft = node(bd, 'div', '', 'obs-digest-foot');
        const dt = n.updatedAt ? new Date(n.updatedAt).toLocaleDateString('zh-CN') : '最近';
        node(ft, 'span', dt);
        node(ft, 'span', '打开阅读 →');

        card.onclick = async () => {
          notesUi.mode = 'preview';
          await openNoteByRef(n.tagId, n.relPath);
        };
      }
    }

    node(ws, 'aside', '', 'obs-aside');
    return;
  }

  // 无打开笔记时的空白引导页
  if (!cur) {
    const emptyPane = node(mainPane, 'div', '', 'obs-empty-pane');
    node(emptyPane, 'h2', '选择左侧笔记或直接新建一篇构思');
    node(emptyPane, 'p', '每篇笔记按唯一彩色标签归入文件树；任意标签均可绑定本机 Obsidian 路径实现并集直连同步。', 'sub');
    const actLine = node(emptyPane, 'div', '', 'line');
    actLine.style.marginTop = '12px';
    button(actLine, '＋ 新建笔记 (Ctrl+N)', () => createNewNoteInTree(), 'primary');
    if (curTag) {
      button(actLine, `⇄ 绑定「${curTag.name}」到 Obsidian 路径`, () => openTagObsidianSyncModal(curTag), 'soft');
    }
    node(ws, 'aside', '', 'obs-aside');
    return;
  }

  // 主滚动文档画布（杂志纸感：淡色渐变页头 + 暖纸正文容器）
  const canvasScroll = node(mainPane, 'div', '', 'obs-canvas-scroll');
  const doc = node(canvasScroll, 'div', '', 'obs-doc');
  const docHero = node(doc, 'div', '', 'obs-doc-hero');
  if (curTag) applyTagVars(docHero, curTag.color);

  // A) Obsidian 内联大标题（对应磁盘 .md 文件名）
  const titleInput = node(docHero, 'input', '', 'obs-inline-title');
  titleInput.id = 'obs-inline-title';
  titleInput.value = cur.title;
  titleInput.placeholder = '无标题笔记';
  titleInput.readOnly = notesUi.mode === 'preview';
  const applyTitleRename = async () => {
    const nextTitle = titleInput.value.trim();
    if (!nextTitle || nextTitle === cur.title) {
      titleInput.value = cur.title;
      return;
    }
    try {
      await commitRenameEntry(cur.tagId, cur.relPath, nextTitle, true);
    } catch (err) {
      el('error').textContent = err.message;
      titleInput.value = cur.title;
    }
  };
  titleInput.onblur = applyTitleRename;
  titleInput.onkeydown = async (e) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      await applyTitleRename();
      notesUi.activeBlockIdx = 0;
      notesUi.focusCursor = 'start';
      render();
    }
  };

  // B) Obsidian 文档属性栏（单标签彩色选择 + Obsidian 同步状态直连）
  const props = node(docHero, 'div', '', 'obs-props');
  const tagPropRow = node(props, 'div', '', 'obs-prop-row');
  node(tagPropRow, 'span', '唯一标签', 'obs-prop-key');
  const tagSelector = node(tagPropRow, 'button', '', 'obs-tag-pill');
  tagSelector.type = 'button';
  if (curTag) applyTagVars(tagSelector, curTag.color);
  node(tagSelector, 'span', '', 'tag-dot');
  node(tagSelector, 'span', `${curTag ? curTag.name : cur.tagName} ▾`);
  tagSelector.onclick = (e) => {
    e.stopPropagation();
    const rect = tagSelector.getBoundingClientRect ? tagSelector.getBoundingClientRect() : { left: 360, bottom: 180 };
    openFloatingMenu(rect.left, rect.bottom + 6, [
      ...(treeData.tags || []).map((t) => ({
        label: t.name,
        dotColor: getColorInfo(t.color).hex,
        active: t.id === cur.tagId,
        hint: t.id === cur.tagId ? '当前标签' : (t.obsidianSynced ? '移入并同步 Obsidian' : '移入此分类'),
        onClick: () => { if (t.id !== cur.tagId) moveNoteToTarget(cur.tagId, cur.relPath, t.id, ''); },
      })),
      '---',
      { label: '＋ 新建标签分类…', onClick: () => openTagEditModal(null) },
    ]);
  };

  const syncPropRow = node(props, 'div', '', 'obs-prop-row');
  node(syncPropRow, 'span', '同步位置', 'obs-prop-key');
  if (curTag?.obsidianSynced) {
    node(syncPropRow, 'small', `已直连 Obsidian 目录：${curTag.obsidianPath}`, 'mono');
    const obsLink = node(syncPropRow, 'a', '在 Obsidian 打开 ↗');
    obsLink.href = 'obsidian://open?path=' + encodeURIComponent(cur.filepath);
    obsLink.style.fontSize = '12px';
    button(syncPropRow, '同步设置', () => openTagObsidianSyncModal(curTag), 'obs-icon-btn');
  } else {
    node(syncPropRow, 'small', '本地文件树存储（未绑定外部 Obsidian 路径）');
    if (curTag) {
      button(syncPropRow, '⇄ 绑定此标签到 Obsidian 路径…', () => openTagObsidianSyncModal(curTag), 'obs-icon-btn');
    }
  }

  // 右侧大纲与底部统计联动刷新器
  const aside = node(ws, 'aside', '', 'obs-aside');
  const statusBar = node(mainPane, 'div', '', 'obs-statusbar');
  const statusLeft = node(statusBar, 'span', '');
  const statusRight = node(statusBar, 'span', '');

  function updateStatsAndOutline() {
    const raw = cur.body || '';
    const chars = raw.replace(/\s/g, '').length;
    const lines = raw ? raw.split('\n').length : 0;
    const todosAll = (raw.match(/^\s*[-*+]\s+\[[ xX]\]\s+/gm) || []).length;
    const todosDone = (raw.match(/^\s*[-*+]\s+\[[xX]\]\s+/gm) || []).length;

    const allNotes = getAllFlatNotes();
    const backlinks = allNotes.filter((n) => !(n.tagId === cur.tagId && n.relPath === cur.relPath)
      && (n.wikilinks || []).some((w) => w.toLowerCase() === cur.title.toLowerCase()));

    statusLeft.textContent = `${curTag?.name || ''} / ${cur.relPath}` + (curTag?.obsidianSynced ? ' · Obsidian 实时直连' : '');
    statusRight.textContent = [
      backlinks.length ? `反向链接 ${backlinks.length}` : '',
      todosAll ? `待办 ${todosDone}/${todosAll}` : '',
      `${chars} 字 · ${lines} 行`,
    ].filter(Boolean).join(' · ');

    if (notesUi.hideRight) return;
    aside.replaceChildren();

    const outSec = node(aside, 'div', '', 'obs-aside-sec');
    node(outSec, 'div', '文档大纲 (OUTLINE)', 'obs-aside-head');
    const headings = window.ZianMarkdown?.extractHeadings ? window.ZianMarkdown.extractHeadings(raw) : [];
    if (!headings.length) {
      node(outSec, 'small', '使用 # 标题 自动生成章节目录');
    } else {
      for (const h of headings) {
        const hb = node(outSec, 'button', h.text, 'outline-item');
        hb.type = 'button';
        hb.style.paddingLeft = `${6 + (h.level - 1) * 11}px`;
        hb.onclick = () => {
          if (notesUi.mode === 'live') {
            notesUi.activeBlockIdx = h.blockIndex;
            notesUi.focusCursor = 'end';
            render();
          }
        };
      }
    }

    const blSec = node(aside, 'div', '', 'obs-aside-sec');
    node(blSec, 'div', `反向链接 (${backlinks.length})`, 'obs-aside-head');
    if (!backlinks.length) {
      node(blSec, 'small', `在其他笔记中输入 [[${cur.title}]] 即可建立双向关联`);
    } else {
      for (const bl of backlinks) {
        const card = node(blSec, 'div', '', 'backlink-card');
        const head = node(card, 'div', '', 'line');
        const dot = node(head, 'span', '', 'tag-dot');
        dot.style.background = getColorInfo(bl.tagColor).hex;
        node(head, 'strong', bl.title);
        if (bl.snippet) node(card, 'small', bl.snippet);
        card.onclick = () => openNoteByRef(bl.tagId, bl.relPath);
      }
    }
  }

  const docBody = node(doc, 'div', '', 'obs-doc-body');

  // C) 正文编辑区：1. 实时预览 (Live Preview) / 2. 源码模式 (Source) / 3. 阅读视图 (Preview)
  if (notesUi.mode === 'preview') {
    const readBox = node(docBody, 'div', '', 'md-render editorial-read');
    readBox.innerHTML = cur.body?.trim() ? mdHtml(cur.body) : '<p class="sub">暂无正文内容，按 Ctrl+E 切换到实时预览开始撰写。</p>';
    bindRenderedMarkdownInteractions(readBox, (lineIdx) => {
      const srcLines = (cur.body || '').split('\n');
      if (Number.isFinite(lineIdx) && srcLines[lineIdx] && /\[[ xX]\]/.test(srcLines[lineIdx])) {
        srcLines[lineIdx] = srcLines[lineIdx].replace(/\[([ xX])\]/, (_, c) => (c === ' ' ? '[x]' : '[ ]'));
        cur.body = srcLines.join('\n');
        scheduleNoteSave();
        render();
      }
    });
  } else if (notesUi.mode === 'source') {
    const ta = node(docBody, 'textarea', '', 'obs-source-textarea');
    ta.placeholder = '输入 Markdown 正文（支持 [[双链]]、行首 / 斜杠命令、- [ ] 待办、> [!IDEA] Callout）…';
    ta.value = cur.body || '';
    const autoHeight = () => {
      if (ta.scrollHeight) ta.style.height = `${Math.max(460, ta.scrollHeight)}px`;
    };
    const syncSource = () => {
      cur.body = ta.value;
      autoHeight();
      scheduleNoteSave();
      updateStatsAndOutline();
    };
    ta.oninput = () => {
      syncSource();
      checkEditorSuggest(ta, syncSource);
    };
    ta.onkeydown = (e) => handleCommonMarkdownKeys(e, ta, syncSource);
    setTimeout(autoHeight, 0);
  } else {
    // 默认：类 Obsidian Live Preview 逐块原地展开编辑器
    const lpWrap = node(docBody, 'div', '', 'lp-container');
    let blocks = window.ZianMarkdown?.splitBlocks
      ? window.ZianMarkdown.splitBlocks(cur.body || '')
      : [{ raw: cur.body || '', kind: 'paragraph', startLine: 0 }];

    const syncBlocksToNote = () => {
      cur.body = blocks.map((b) => b.raw).join('\n\n');
      scheduleNoteSave();
      updateStatsAndOutline();
    };

    const drawLiveBlocks = () => {
      lpWrap.replaceChildren();
      blocks.forEach((blk, idx) => {
        const isEditing = notesUi.activeBlockIdx === idx;
        const bRow = node(lpWrap, 'div', '', 'lp-block' + (isEditing ? ' is-editing' : ''));

        if (isEditing) {
          const ta = node(bRow, 'textarea', '', 'lp-textarea');
          ta.value = blk.raw;
          ta.placeholder = idx === 0 && blocks.length === 1
            ? '直接开始写作，输入 / 唤起命令菜单，输入 [[ 插入笔记双链…'
            : '';

          const applyHeadingStyle = () => {
            ta.classList.toggle('lp-h1', /^#\s+/.test(ta.value));
            ta.classList.toggle('lp-h2', /^##\s+/.test(ta.value));
            ta.classList.toggle('lp-h3', /^###\s+/.test(ta.value));
            ta.classList.toggle('lp-mono', /^`{3,}|^\s*\|/.test(ta.value));
            ta.rows = Math.max(1, ta.value.split('\n').length);
            if (ta.scrollHeight) ta.style.height = `${ta.scrollHeight}px`;
          };

          const onBlockMutate = () => {
            blk.raw = ta.value;
            applyHeadingStyle();
            syncBlocksToNote();
          };

          ta.oninput = () => {
            onBlockMutate();
            checkEditorSuggest(ta, onBlockMutate);
          };

          ta.onkeydown = (e) => {
            if (e.isComposing) return;

            // Escape 收起当前块预览
            if (e.key === 'Escape') {
              if (activeFloatingMenu) { closeFloatingMenu(); return; }
              e.preventDefault();
              closeFloatingMenu();
              blocks = window.ZianMarkdown.splitBlocks(blocks.map((b) => b.raw).join('\n\n'));
              notesUi.activeBlockIdx = -1;
              drawLiveBlocks();
              return;
            }

            // 首行按 ArrowUp 跳到上一块末尾
            if (e.key === 'ArrowUp' && !activeFloatingMenu && ta.selectionStart === ta.selectionEnd) {
              const beforeCaret = ta.value.slice(0, ta.selectionStart);
              if (!beforeCaret.includes('\n')) {
                e.preventDefault();
                if (idx > 0) {
                  notesUi.activeBlockIdx = idx - 1;
                  notesUi.focusCursor = 'end';
                  drawLiveBlocks();
                } else {
                  notesUi.activeBlockIdx = -1;
                  drawLiveBlocks();
                  titleInput.focus();
                }
                return;
              }
            }

            // 末行按 ArrowDown 跳到下一块开头
            if (e.key === 'ArrowDown' && !activeFloatingMenu && ta.selectionStart === ta.selectionEnd) {
              const afterCaret = ta.value.slice(ta.selectionStart);
              if (!afterCaret.includes('\n') && idx < blocks.length - 1) {
                e.preventDefault();
                notesUi.activeBlockIdx = idx + 1;
                notesUi.focusCursor = 'start';
                drawLiveBlocks();
                return;
              }
            }

            // 块开头按 Backspace 与上一块无缝合并
            if (e.key === 'Backspace' && ta.selectionStart === 0 && ta.selectionEnd === 0 && idx > 0) {
              e.preventDefault();
              const prevRaw = blocks[idx - 1].raw;
              const joinOffset = prevRaw.length + (prevRaw && ta.value ? 1 : 0);
              blocks[idx - 1].raw = prevRaw && ta.value ? `${prevRaw}\n${ta.value}` : (prevRaw + ta.value);
              blocks.splice(idx, 1);
              syncBlocksToNote();
              notesUi.activeBlockIdx = idx - 1;
              notesUi.focusCursor = joinOffset;
              drawLiveBlocks();
              return;
            }

            // Enter 智能分块与列表/引用/代码块续写
            if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
              const isCodeFence = /^\s*`{3,}/.test(ta.value);
              if (isCodeFence) {
                // 代码块内正常换行；若已在闭合 ``` 之后回车则新建下一块
                const trimmed = ta.value.trimEnd();
                const fenceCount = (trimmed.match(/^\s*`{3,}/gm) || []).length;
                if (fenceCount >= 2 && ta.selectionStart === ta.value.length) {
                  e.preventDefault();
                  blocks.splice(idx + 1, 0, { raw: '', kind: 'paragraph', startLine: 0 });
                  syncBlocksToNote();
                  notesUi.activeBlockIdx = idx + 1;
                  notesUi.focusCursor = 'start';
                  drawLiveBlocks();
                  return;
                }
                return;
              }

              const pos = ta.selectionStart;
              const lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
              const curLine = ta.value.slice(lineStart, pos);

              // 引用块 / Callout 内回车自动续写 > ，空 > 行回车退出引用块
              if (/^\s*>\s?/.test(curLine)) {
                e.preventDefault();
                if (/^\s*>\s*$/.test(curLine)) {
                  ta.setRangeText('', lineStart, pos, 'end');
                  blk.raw = ta.value.replace(/\n+$/, '');
                  blocks.splice(idx + 1, 0, { raw: '', kind: 'paragraph', startLine: 0 });
                  syncBlocksToNote();
                  notesUi.activeBlockIdx = idx + 1;
                  notesUi.focusCursor = 'start';
                  drawLiveBlocks();
                } else {
                  ta.setRangeText('\n> ', pos, ta.selectionEnd, 'end');
                  onBlockMutate();
                }
                return;
              }

              // 列表与待办项回车续写，空列表项回车退出列表并新建普通段落块
              const taskM = curLine.match(/^(\s*[-*+]\s+)\[[ xX]\]\s*(.*)$/);
              const ulM = !taskM && curLine.match(/^(\s*[-*+]\s+)(.*)$/);
              const olM = curLine.match(/^(\s*)(\d+)([.)]\s+)(.*)$/);
              if (taskM || ulM || olM) {
                e.preventDefault();
                const contentPart = taskM ? taskM[2] : (ulM ? ulM[2] : olM[4]);
                if (!contentPart.trim()) {
                  ta.setRangeText('', lineStart, pos, 'end');
                  blk.raw = ta.value.replace(/\n+$/, '');
                  if (!blk.raw.trim()) {
                    blk.raw = '';
                    blk.kind = 'paragraph';
                    onBlockMutate();
                  } else {
                    blocks.splice(idx + 1, 0, { raw: '', kind: 'paragraph', startLine: 0 });
                    syncBlocksToNote();
                    notesUi.activeBlockIdx = idx + 1;
                    notesUi.focusCursor = 'start';
                    drawLiveBlocks();
                  }
                } else {
                  const nextPrefix = taskM
                    ? `\n${taskM[1]}[ ] `
                    : ulM
                      ? `\n${ulM[1]}`
                      : `\n${olM[1]}${Number(olM[2]) + 1}${olM[3]}`;
                  ta.setRangeText(nextPrefix, pos, ta.selectionEnd, 'end');
                  onBlockMutate();
                }
                return;
              }

              // 表格块内按回车自动补下一行单元格
              if (/^\s*\|/.test(curLine)) {
                const pipeCount = (curLine.match(/\|/g) || []).length;
                if (pipeCount >= 2) {
                  e.preventDefault();
                  if (/^\s*\|(\s*\|)+\s*$/.test(curLine)) {
                    ta.setRangeText('', lineStart, pos, 'end');
                    blk.raw = ta.value.replace(/\n+$/, '');
                    blocks.splice(idx + 1, 0, { raw: '', kind: 'paragraph', startLine: 0 });
                    syncBlocksToNote();
                    notesUi.activeBlockIdx = idx + 1;
                    notesUi.focusCursor = 'start';
                    drawLiveBlocks();
                  } else {
                    const emptyRow = '\n|' + Array(pipeCount - 1).fill('  ').join('|') + '|';
                    ta.setRangeText(emptyRow, pos, ta.selectionEnd, 'end');
                    ta.selectionStart = ta.selectionEnd = pos + 3;
                    onBlockMutate();
                  }
                  return;
                }
              }

              // 普通段落 / 标题按回车：在光标处拆分成上下两个独立块，光标自然落入新块
              e.preventDefault();
              closeFloatingMenu();
              const beforeText = ta.value.slice(0, pos);
              const afterText = ta.value.slice(ta.selectionEnd);
              blk.raw = beforeText;
              blocks.splice(idx + 1, 0, { raw: afterText, kind: 'paragraph', startLine: 0 });
              syncBlocksToNote();
              notesUi.activeBlockIdx = idx + 1;
              notesUi.focusCursor = 'start';
              drawLiveBlocks();
              return;
            }

            handleCommonMarkdownKeys(e, ta, onBlockMutate);
          };

          ta.onblur = () => {
            setTimeout(() => {
              if (activeFloatingMenu) return;
              if (notesUi.activeBlockIdx === idx) {
                const joined = blocks.map((b) => b.raw).join('\n\n');
                blocks = window.ZianMarkdown.splitBlocks(joined);
                notesUi.activeBlockIdx = -1;
                drawLiveBlocks();
              }
            }, 130);
          };

          applyHeadingStyle();
          setTimeout(() => {
            applyHeadingStyle();
            ta.focus();
            if (typeof notesUi.focusCursor === 'number') {
              const p = Math.min(notesUi.focusCursor, ta.value.length);
              ta.selectionStart = ta.selectionEnd = p;
            } else if (notesUi.focusCursor === 'start') {
              ta.selectionStart = ta.selectionEnd = 0;
            } else {
              ta.selectionStart = ta.selectionEnd = ta.value.length;
            }
            notesUi.focusCursor = null;
          }, 0);
        } else {
          // 非焦点块：渲染为原生 Obsidian 视觉排版
          const rendered = node(bRow, 'div', '', 'lp-block-render md-render');
          rendered.innerHTML = blk.raw.trim()
            ? mdHtml(blk.raw)
            : '<p class="sub" style="margin:4px 0;opacity:0.65">点击输入正文（支持 / 命令与 [[双链]]）…</p>';

          bindRenderedMarkdownInteractions(rendered, (_lineAttr, taskIdx) => {
            let hit = -1;
            blk.raw = blk.raw.replace(/^(\s*[-*+]\s+)\[([ xX])\]/gm, (m, pre, c) => {
              hit += 1;
              if (hit !== taskIdx) return m;
              return `${pre}[${c === ' ' ? 'x' : ' '}]`;
            });
            syncBlocksToNote();
            drawLiveBlocks();
          });

          bRow.onclick = () => {
            notesUi.activeBlockIdx = idx;
            notesUi.focusCursor = 'end';
            drawLiveBlocks();
          };
        }
      });

      // 底部留白点击区：像 Obsidian 一样点击页面下方空白即可接着末尾继续写
      const tailZone = node(lpWrap, 'div', '', 'lp-tail-zone');
      tailZone.onclick = () => {
        const lastIdx = blocks.length - 1;
        if (!blocks[lastIdx].raw.trim()) {
          notesUi.activeBlockIdx = lastIdx;
        } else {
          blocks.push({ raw: '', kind: 'paragraph', startLine: 0 });
          notesUi.activeBlockIdx = blocks.length - 1;
        }
        notesUi.focusCursor = 'end';
        drawLiveBlocks();
      };
    };

    drawLiveBlocks();
  }

  updateStatsAndOutline();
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
  if (mod && k === 'k') {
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
      if (!confirm(`将对选中的 ${ids.length} 个项目中已关联 GitHub 远端的仓库执行同步（若当前分支有本地未提交改动将先自动提交，远端有新提交时自动拉取整合后再推送），确认继续？`)) return;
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
    if (!t.busy) items.push({label:'配置官方源…',onClick:()=>{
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
    hotIcon(meta,({项目:'code',评论:'chat',官方:'link',论文:'paper',文章:'book'})[type]);
    let host=r.source;
    try { host=new URL(r.url).hostname; } catch {}
    node(meta,'span','['+(i+1)+'] '+type+' · '+(host||''),'cut');
    hotIcon(node(meta,'i','','right'),'out');
    const anchor=link(item,'',r.url);
    node(anchor||item,'b',r.title||r.url);
    if (r.recommended) node(item,'p',r.reason?'匹配功能 · '+r.reason:'语义与实现线索匹配');
    if (r.published) node(item,'small',when(r.published));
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
  node(intro,'div',status,'muted cut').title=status;
  const tabs=el('hot-tabs');
  tabs.replaceChildren();
  hotButton(tabs,'menu','选择追踪主题',()=>{hot.drawer=true;hot.selected=null;renderHot()}).id='hot-menu';
  if(current) {
    node(tabs,'small',current.checked?'上次检查 '+when(current.checked):'等待首次调研','cut').title=current.status||'';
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

function renderHeroActions() {
  const box = el('hero-actions');
  if (!box) return;
  box.replaceChildren();
  if (page === 'projects') {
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
      const rawVer = String(item.local || item.version || '').trim();
      if (rawVer) {
        const shortVer = rawVer.replace(/\s*\([0-9a-f]{6,12}\)\s*$/i, '').trim();
        const cleanVer = /^v/i.test(shortVer) ? shortVer : (/^\d/.test(shortVer) ? 'v' + shortVer : shortVer);
        const vEl = node(head, 'span', cleanVer, 'ver-pill');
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
    if (page==='topics' && bootstrapped && el('hot-workspace') && sameHot(state,deskData)) return;
    state = { ...state, ...deskData };
    bootstrapped = true;
  } else {
    const out = await api('/api/desk', 'POST', { action: 'noteTree' });
    if (ticket !== generation) return;
    if (out.noteTree) state = { ...state, noteTree: out.noteTree };
  }
  el('error').textContent = '';
  render();
}

async function route() {
  const [tab, id] = location.hash.slice(1).split('/');
  const nextTab = Object.hasOwn(pages, tab) ? tab : 'projects';
  if (nextTab !== page) {
    await flushNoteSave();
    exitBatchMode();
  }
  page = nextTab;
  filter = '';
  el('search').value = '';
  el('tabs').replaceChildren();
  for (const [key, [label]] of Object.entries(pages)) {
    button(el('tabs'), label, () => { location.hash = key; }, key === page ? 'active' : '');
  }
  el('title').textContent = pages[page][1];
  el('intro').textContent = pages[page][2];
  el('add').textContent = page === 'projects' ? '＋ 导入项目' : '＋ 新增' + pages[page][0];
  el('settings').hidden = page !== 'topics';
  if (bootstrapped) render();
  try {
    await refresh();
    const topic = state.topics?.find((x) => x.id === Number(id));
    if (topic && page==='topics') hotPick(topic.id);
  } catch (e) { el('error').textContent = e.message; }
}

document.addEventListener?.('click', () => closeFloatingMenu());
document.addEventListener?.('keydown', (e) => {
  if (page !== 'ideas') return;
  const mod = e.ctrlKey || e.metaKey;
  const k = (e.key || '').toLowerCase();
  if (mod && k === 's') {
    e.preventDefault();
    flushNoteSave();
  } else if (mod && k === 'e') {
    e.preventDefault();
    notesUi.mode = notesUi.mode === 'live' ? 'source' : (notesUi.mode === 'source' ? 'preview' : 'live');
    notesUi.activeBlockIdx = -1;
    render();
  } else if (mod && (k === 'p' || k === 'o')) {
    e.preventDefault();
    openQuickSwitcherModal();
  } else if (mod && k === 'n') {
    e.preventDefault();
    createNewNoteInTree();
  } else if (mod && e.key === '\\') {
    e.preventDefault();
    notesUi.hideLeft = !notesUi.hideLeft;
    render();
  } else if (e.key === 'F2' && notesUi.currentNote && !el('editor')?.open) {
    e.preventDefault();
    notesUi.renaming = { kind: 'note', tagId: notesUi.currentNote.tagId, relPath: notesUi.currentNote.relPath };
    render();
  }
});
window.addEventListener?.('focus', () => {
  if (page === 'ideas' && !notesUi.dirty && !el('editor')?.open) {
    action({ action: 'noteTree' }, false).then(() => {
      if (notesUi.currentNote) {
        action({ action: 'noteRead', tagId: notesUi.currentNote.tagId, relPath: notesUi.currentNote.relPath }, false)
          .then((r) => {
            if (!notesUi.dirty && r.note && r.note.updatedAt !== notesUi.currentNote.updatedAt) {
              notesUi.currentNote = r.note;
              render();
            }
          }).catch(() => {});
      }
    }).catch(() => {});
  }
});

el('date').textContent = new Date().toLocaleDateString('zh-CN', { dateStyle: 'full' });
el('cancel').onclick = () => el('editor').close();
if (el('modal-x')) el('modal-x').onclick = () => el('editor').close();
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
  else if (page === 'ideas') createNewNoteInTree();
  else openTopicOrSettingsModal('topics');
};
el('settings').onclick = () => openTopicOrSettingsModal('settings', state.settings);
window.onhashchange = route;
window.addEventListener('keydown', e=>{
  if (e.key==='Escape' && page==='topics' && !batchMode && !document.querySelector('dialog[open]') && !activeFloatingMenu) closeHotPanel();
});
window.matchMedia?.('(max-width:1100px)')?.addEventListener?.('change', e=>{
  if(page==='topics' && el('hot-workspace')) {
    hot.drawer=false;
    if(e.matches) hot.selected=null;
    renderHot();
  }
});
setInterval(() => {
  if (page === 'topics' && !activeFloatingMenu && document.activeElement?.id!=='hot-query' && !document.hidden && !document.querySelector('dialog[open]')) {
    refresh().catch((e) => { el('error').textContent = e.message; });
  }
}, 5000);
route();
