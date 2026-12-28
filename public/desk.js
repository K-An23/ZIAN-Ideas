'use strict';
const el = (id) => document.getElementById(id);
const esc = (s) => (window.ZianMarkdown ? window.ZianMarkdown.escapeHtml(s) : String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
const mdHtml = (s) => (window.ZianMarkdown ? window.ZianMarkdown.renderMarkdown(s) : `<p>${esc(s)}</p>`);

const pages = {
  projects: ['项目', '本地项目工作台', '在本地集中整理所有开发项目、Git 版本与待办事项，按需一键同步至个人 GitHub。'],
  ideas: ['想法', '灵感与构思笔记', '用类 Obsidian 的 Markdown 工作区记录待开发项目构思、技术思路与日常感触，支持双向导入导出。'],
  topics: ['热点', '公开热点追踪', '独立订阅公开技术话题，查看每日汇总、引用溯源与官方动态。'],
};

const PRESET_IDEA_TAGS = ['待开发构思', '项目思路', '日常灵感', '感触随笔', '技术笔记'];

let page = 'projects';
let filter = '';
let state = {};
let generation = 0;

// 批量管理与撤销状态
let batchMode = false;
const selectedIds = new Set();
let bannerInfo = null; // { text, kind: 'ok'|'warn', undoLabel?, onUndo? }

// 类 Obsidian 沉浸式想法编辑器状态
let studioIdea = null; // null | { id?, title, body, tags: string[], obsidianPath?, dirty, savedText, mode: 'split'|'edit'|'preview' }

function parseTags(raw) {
  const arr = Array.isArray(raw) ? raw : String(raw || '').split(/[,，;；]+/);
  const seen = new Set();
  const out = [];
  for (const t of arr) {
    const clean = String(t || '').trim().replace(/^#+/, '').trim();
    if (!clean) continue;
    const k = clean.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(clean);
  }
  return out;
}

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
  if (autoRefresh) {
    if (page === 'ideas' || !out.deskState) await refresh();
    else {
      el('error').textContent = '';
      render();
    }
  }
  return out;
}

function showBanner(text, kind = 'ok', undoLabel = '', onUndo = null) {
  bannerInfo = { text, kind, undoLabel, onUndo };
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
  button(right, '关闭', () => { bannerInfo = null; renderBanner(); }, 'ghost');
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
        createRepo: createRepoCheck ? createRepoCheck.checked && !remoteUrlInput?.value.trim() : false,
        repoName: repoNameInput ? repoNameInput.value.trim() : '',
        visibility: visSelect ? visSelect.value : 'private',
        remoteUrl: remoteUrlInput ? remoteUrlInput.value.trim() : preview.remoteUrl,
      });
      el('editor').close();
      showBanner(`✓ 已成功同步到 GitHub：${res.syncResult.github}（${res.syncResult.status}）`, 'ok');
    } catch (e) {
      el('invalid').textContent = e.message;
    } finally {
      el('save').disabled = false;
      el('save').textContent = origText;
    }
  };
  el('editor').showModal();
}

/* ========================= 想法：Obsidian 目录配置、导入与导出 ========================= */

function openObsidianSettingsModal(afterSave = null) {
  const curDir = state.obsidianDir || '';
  const box = openModal(
    'Obsidian 同步目录设置',
    '绑定本机 Obsidian 知识库中的目标文件夹（配置仅保存在本地数据库，不写入公开代码）。'
  );
  el('save').textContent = '保存目录设置';

  const drop = node(box, 'div', '', 'import-dropzone');
  const top = node(drop, 'div', '', 'line');
  node(top, 'strong', '🟣 选择 Obsidian 笔记存放位置');
  const row = node(drop, 'div', '', 'import-path-row');
  const dirInput = node(row, 'input', '');
  dirInput.placeholder = '例如 D:\\ObsidianVault\\灵感与项目构思';
  dirInput.value = curDir;

  button(top, '浏览选择文件夹…', async (btn) => {
    const orig = btn.textContent;
    btn.textContent = '等待选择…';
    try {
      const r = await action({ action: 'pickFolder', dialogTitle: '选择 Obsidian 知识库目标文件夹', initialDir: dirInput.value.trim(), inspect: false }, false);
      if (!r.cancelled && r.path) dirInput.value = r.path;
    } catch (e) { el('invalid').textContent = e.message; }
    finally { btn.textContent = orig; }
  }, 'obsidian-btn push');

  const createWrap = node(box, 'label', '', 'line');
  const createCheck = node(createWrap, 'input', '');
  createCheck.type = 'checkbox';
  createCheck.checked = true;
  createCheck.className = 'card-check';
  node(createWrap, 'small', '若最后一级子文件夹尚不存在，自动创建它');

  el('form').onsubmit = async (ev) => {
    ev.preventDefault();
    el('invalid').textContent = '';
    el('save').disabled = true;
    try {
      await action({ action: 'obsidianSettings', dir: dirInput.value.trim(), createIfMissing: createCheck.checked });
      el('editor').close();
      if (afterSave) await afterSave();
      else showBanner(dirInput.value.trim() ? `已绑定 Obsidian 目录：${dirInput.value.trim()}` : '已清除 Obsidian 默认目录', 'ok');
    } catch (e) {
      el('invalid').textContent = e.message;
    } finally {
      el('save').disabled = false;
    }
  };
  el('editor').showModal();
}

async function openObsidianExportModal(ids = null, labelText = '') {
  const curDir = state.obsidianDir || '';
  const box = openModal(
    '导出 Markdown 到 Obsidian',
    labelText || (ids ? `将选中的 ${ids.length} 条想法导出为标准 Obsidian .md 文档（含 YAML 标签属性）。` : '将想法导出为标准 Obsidian .md 文档。')
  );
  el('save').textContent = '📤 立即导出 .md';

  const dirRowWrap = node(box, 'div', '', 'import-dropzone');
  const dirHead = node(dirRowWrap, 'div', '', 'line');
  node(dirHead, 'strong', '目标 Obsidian 文件夹');
  const dirRow = node(dirRowWrap, 'div', '', 'import-path-row');
  const dirInput = node(dirRow, 'input', '');
  dirInput.placeholder = '请选择或粘贴 Obsidian 目标目录路径…';
  dirInput.value = curDir;

  button(dirHead, '浏览目录…', async (btn) => {
    const orig = btn.textContent;
    btn.textContent = '选择中…';
    try {
      const r = await action({ action: 'pickFolder', dialogTitle: '选择导出到的 Obsidian 目录', initialDir: dirInput.value.trim(), inspect: false }, false);
      if (!r.cancelled && r.path) dirInput.value = r.path;
    } catch (e) { el('invalid').textContent = e.message; }
    finally { btn.textContent = orig; }
  }, 'obsidian-btn push');

  const subLabel = node(box, 'label', '可选子文件夹名称（留空则直接导出到上方目录内）', 'field-block');
  const subInput = node(subLabel, 'input', '');
  subInput.placeholder = '例如：待开发构思 或 灵感笔记（不存在会自动新建）';

  el('form').onsubmit = async (ev) => {
    ev.preventDefault();
    el('invalid').textContent = '';
    if (!dirInput.value.trim()) { el('invalid').textContent = '请先选择或填写 Obsidian 目标目录'; return; }
    el('save').disabled = true;
    try {
      const res = await action({
        action: 'obsidianExport',
        ids: ids || undefined,
        all: !ids,
        dir: dirInput.value.trim(),
        subdir: subInput.value.trim(),
      });
      if (studioIdea && ids && ids.length === 1 && res.files?.[0]) {
        studioIdea.obsidianPath = res.files[0].filepath;
      }
      el('editor').close();
      showBanner(`✓ 已导出 ${res.exported} 篇 Markdown 笔记至 ${res.dir}`, 'ok');
    } catch (e) {
      el('invalid').textContent = e.message;
    } finally {
      el('save').disabled = false;
    }
  };
  el('editor').showModal();
}

async function openObsidianImportModal() {
  const box = openModal(
    '从 Obsidian 导入 Markdown 笔记',
    '自动解析 Obsidian YAML frontmatter 标签与正文，支持按目录扫描或直接挑选 .md 文件导入。'
  );
  el('save').textContent = '📥 导入所选笔记';

  const topZone = node(box, 'div', '', 'import-dropzone');
  const topBar = node(topZone, 'div', '', 'line');
  node(topBar, 'strong', 'Obsidian 来源位置');
  const row = node(topZone, 'div', '', 'import-path-row');
  const dirInput = node(row, 'input', '');
  dirInput.placeholder = '选择 Obsidian 文件夹以扫描其中的 .md 文档…';
  dirInput.value = state.obsidianDir || '';

  const pickedSet = new Set();
  let scannedFiles = [];

  const filterInput = node(box, 'input', '');
  filterInput.placeholder = '筛选文件名、标签或内容摘要…';
  filterInput.style.width = '100%';

  const selActions = node(box, 'div', '', 'line');
  selActions.style.marginTop = '8px';
  const countText = node(selActions, 'small', '尚未选择文件');

  const checklist = node(box, 'div', '', 'file-checklist');

  const tagLabel = node(box, 'label', '若原 .md 笔记未带 YAML/内联标签，默认补充标签为：', 'field-block');
  const tagSelect = node(tagLabel, 'select', '');
  for (const t of PRESET_IDEA_TAGS) {
    const o = node(tagSelect, 'option', t);
    o.value = t;
  }
  const folderOpt = node(tagSelect, 'option', '使用笔记所在的子文件夹名作为标签');
  folderOpt.value = '__folder__';

  function renderFileList() {
    checklist.replaceChildren();
    const q = filterInput.value.toLowerCase().trim();
    const visible = scannedFiles.filter((f) => !q || `${f.relPath} ${f.title} ${(f.tags || []).join(' ')} ${f.snippet || ''}`.toLowerCase().includes(q));
    countText.textContent = `共发现 ${scannedFiles.length} 篇 .md · 已勾选 ${pickedSet.size} 篇`;
    if (!visible.length) {
      node(checklist, 'p', scannedFiles.length ? '没有匹配的 .md 文件' : '请选择 Obsidian 目录并点击「扫描目录」，或点击「直接选 .md 文件…」', 'sub').style.padding = '10px';
      return;
    }
    for (const f of visible) {
      const item = node(checklist, 'label', '', 'file-check-item');
      const cb = node(item, 'input', '');
      cb.type = 'checkbox';
      cb.className = 'card-check';
      cb.checked = pickedSet.has(f.filepath);
      cb.onchange = () => {
        if (cb.checked) pickedSet.add(f.filepath);
        else pickedSet.delete(f.filepath);
        countText.textContent = `共发现 ${scannedFiles.length} 篇 .md · 已勾选 ${pickedSet.size} 篇`;
      };
      const meta = node(item, 'div', '');
      meta.style.minWidth = '0';
      const line1 = node(meta, 'div', '', 'line');
      node(line1, 'strong', f.title);
      if (f.folder) node(line1, 'span', f.folder, 'pill muted');
      if (f.linkedIdeaId) node(line1, 'span', '已关联（导入将同步更新）', 'pill purple');
      if (f.tags?.length) {
        for (const t of f.tags) node(line1, 'span', '#' + t, 'pill');
      }
      if (f.snippet) node(meta, 'div', f.snippet, 'sub');
    }
  }

  async function doScan(dir) {
    if (!dir) return;
    el('invalid').textContent = '';
    const res = await action({ action: 'obsidianScan', dir }, false);
    scannedFiles = res.files || [];
    pickedSet.clear();
    renderFileList();
  }

  button(selActions, '全选可见项', () => {
    const q = filterInput.value.toLowerCase().trim();
    for (const f of scannedFiles) {
      if (!q || `${f.relPath} ${f.title} ${(f.tags || []).join(' ')} ${f.snippet || ''}`.toLowerCase().includes(q)) pickedSet.add(f.filepath);
    }
    renderFileList();
  }, 'soft push');
  button(selActions, '清空勾选', () => { pickedSet.clear(); renderFileList(); }, 'ghost');

  button(row, '扫描目录', () => doScan(dirInput.value.trim()), 'soft');
  button(topBar, '浏览目录…', async (btn) => {
    const orig = btn.textContent;
    btn.textContent = '选择中…';
    try {
      const r = await action({ action: 'pickFolder', dialogTitle: '选择要导入的 Obsidian 文件夹', initialDir: dirInput.value.trim(), inspect: false }, false);
      if (!r.cancelled && r.path) {
        dirInput.value = r.path;
        await action({ action: 'obsidianSettings', dir: r.path }, false);
        await doScan(r.path);
      }
    } catch (e) { el('invalid').textContent = e.message; }
    finally { btn.textContent = orig; }
  }, 'soft push');

  button(topBar, '直接挑选 .md 文件…', async (btn) => {
    const orig = btn.textContent;
    btn.textContent = '选择文件…';
    try {
      const r = await action({ action: 'pickFolder', mode: 'mdFiles', dialogTitle: '选择一个或多个 Obsidian Markdown 文件', initialDir: dirInput.value.trim() }, false);
      if (!r.cancelled && r.files?.length) {
        for (const fp of r.files) {
          pickedSet.add(fp);
          if (!scannedFiles.some((x) => x.filepath === fp)) {
            scannedFiles.unshift({ filepath: fp, relPath: fp.split(/[\\/]/).pop(), title: fp.split(/[\\/]/).pop().replace(/\.md$/i, ''), tags: [], snippet: fp });
          }
        }
        renderFileList();
      }
    } catch (e) { el('invalid').textContent = e.message; }
    finally { btn.textContent = orig; }
  }, 'obsidian-btn');

  filterInput.oninput = renderFileList;

  el('form').onsubmit = async (ev) => {
    ev.preventDefault();
    el('invalid').textContent = '';
    if (!pickedSet.size) { el('invalid').textContent = '请至少勾选一篇要导入的 .md 笔记'; return; }
    el('save').disabled = true;
    try {
      if (dirInput.value.trim()) await action({ action: 'obsidianSettings', dir: dirInput.value.trim() }, false).catch(() => {});
      const res = await action({ action: 'obsidianImport', files: [...pickedSet], defaultTag: tagSelect.value });
      el('editor').close();
      showBanner(`✓ 导入完成：新增 ${res.imported} 篇，同步更新 ${res.updated} 篇想法笔记`, 'ok');
    } catch (e) {
      el('invalid').textContent = e.message;
    } finally {
      el('save').disabled = false;
    }
  };

  el('editor').showModal();
  if (dirInput.value.trim()) doScan(dirInput.value.trim()).catch((e) => { el('invalid').textContent = e.message; });
  else renderFileList();
}

/* ========================= 想法：类 Obsidian 沉浸式 Markdown 工作区 ========================= */

function openIdeaStudio(item = null) {
  studioIdea = {
    id: item?.id || null,
    title: item?.title || '',
    body: item?.body || '',
    tags: parseTags(item?.tags || ''),
    obsidianPath: item?.obsidianPath || '',
    dirty: false,
    savedText: item?.id ? '已加载本地笔记' : '新建草稿（保存时需选择标签）',
    mode: 'split',
  };
  render();
}

function closeIdeaStudio() {
  if (studioIdea?.dirty && !confirm('当前 Markdown 笔记还有未保存的修改，确定放弃修改并返回列表吗？')) return;
  studioIdea = null;
  render();
}

function renderIdeaStudio(container) {
  const s = studioIdea;
  const allExistingTags = [...new Set([
    ...PRESET_IDEA_TAGS,
    ...(state.ideas || []).flatMap((i) => parseTags(i.tags)),
  ])];

  const wrap = node(container, 'div', '', 'obsidian-studio');

  // 1. 顶部操作栏
  const top = node(wrap, 'div', '', 'studio-top');
  button(top, '← 返回想法列表', () => closeIdeaStudio(), 'soft');
  const statusSpan = node(top, 'small', s.savedText);
  statusSpan.style.marginLeft = '4px';

  const seg = node(top, 'div', '', 'mode-seg push');
  for (const [mKey, mLabel] of [['split', '分栏实时预览'], ['edit', '专注编辑'], ['preview', '阅读视图']]) {
    const mb = node(seg, 'button', mLabel, s.mode === mKey ? 'active' : '');
    mb.type = 'button';
    mb.onclick = () => { s.mode = mKey; render(); };
  }

  if (s.obsidianPath) {
    const obsUri = 'obsidian://open?path=' + encodeURIComponent(s.obsidianPath);
    const a = node(top, 'a', '🟣 在 Obsidian 打开', 'pill purple');
    a.href = obsUri;
    a.style.padding = '6px 12px';
    button(top, '定位 .md', () => action({ action: 'openObsidianFile', filepath: s.obsidianPath }, false), 'ghost');
  }
  if (s.id) {
    button(top, '📤 导出至 Obsidian', async () => {
      if (s.dirty) await saveStudioIdea(false);
      if (s.id) openObsidianExportModal([s.id], `导出「${s.title}」到 Obsidian 对应目录`);
    }, 'obsidian-btn');
  }
  const saveBtn = button(top, '保存笔记 (Ctrl+S)', () => saveStudioIdea(false), 'primary');

  // 2. 内联大标题 + Obsidian Properties 标签栏（必填）
  const header = node(wrap, 'div', '', 'studio-header');
  const titleIn = node(header, 'input', '', 'studio-title-input');
  titleIn.placeholder = '无标题想法（输入项目构思、技术灵感或日常感触标题…）';
  titleIn.value = s.title;

  const props = node(header, 'div', '', 'studio-props');
  const propsLine = node(props, 'div', '', 'props-line');
  node(propsLine, 'span', '🏷️ 标签（必选）', 'props-label');
  const activeTagsBox = node(propsLine, 'div', '', 'line');
  const customTagIn = node(propsLine, 'input', '', 'tag-inline-input');
  customTagIn.placeholder = '输入新标签，回车添加…';

  const presetRow = node(props, 'div', '', 'preset-tags');
  node(presetRow, 'small', '点选标签：');

  function markDirty() {
    s.dirty = true;
    s.savedText = '● 有未保存的修改（按 Ctrl + S 保存）';
    statusSpan.textContent = s.savedText;
    statusSpan.style.color = 'var(--amber)';
  }

  function redrawTags() {
    activeTagsBox.replaceChildren();
    if (!s.tags.length) {
      node(activeTagsBox, 'small', '请从下方点选或输入至少 1 个分类标签', 'danger');
    } else {
      for (const t of s.tags) {
        const chip = node(activeTagsBox, 'span', '', 'tag-chip');
        node(chip, 'span', '#' + t);
        const x = node(chip, 'button', '×');
        x.type = 'button';
        x.title = '移除标签';
        x.onclick = () => {
          s.tags = s.tags.filter((item) => item !== t);
          markDirty();
          redrawTags();
        };
      }
    }
    presetRow.replaceChildren();
    node(presetRow, 'small', '快速归类：');
    for (const pt of allExistingTags) {
      const has = s.tags.some((x) => x.toLowerCase() === pt.toLowerCase());
      const pb = node(presetRow, 'button', (has ? '✓ ' : '+ ') + pt, has ? 'selected' : '');
      pb.type = 'button';
      pb.onclick = () => {
        if (has) s.tags = s.tags.filter((x) => x.toLowerCase() !== pt.toLowerCase());
        else s.tags.push(pt);
        markDirty();
        redrawTags();
      };
    }
  }

  customTagIn.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
      e.preventDefault();
      const added = parseTags(customTagIn.value);
      if (added.length) {
        for (const a of added) {
          if (!s.tags.some((x) => x.toLowerCase() === a.toLowerCase())) s.tags.push(a);
        }
        customTagIn.value = '';
        markDirty();
        redrawTags();
      }
    }
  };
  customTagIn.onblur = () => {
    const added = parseTags(customTagIn.value);
    if (added.length) {
      for (const a of added) {
        if (!s.tags.some((x) => x.toLowerCase() === a.toLowerCase())) s.tags.push(a);
      }
      customTagIn.value = '';
      markDirty();
      redrawTags();
    }
  };
  redrawTags();

  // 3. Markdown 工具栏 + 编辑/预览双栏画布
  const tb = node(wrap, 'div', '', 'md-toolbar');
  if (s.mode === 'preview') tb.hidden = true;

  const panes = node(wrap, 'div', '', `studio-panes mode-${s.mode}`);
  const ta = node(panes, 'textarea', '', 'studio-editor-textarea');
  ta.placeholder = [
    '在这里用 Markdown 自由书写（支持 Obsidian 双链、待办清单与 Callout）：',
    '',
    '## 核心构思 / 背景灵感',
    '- 解决什么痛点？最小可行路径（MVP）是什么？',
    '- [ ] 第一步验证计划',
    '',
    '> [!IDEA] 关键切入点',
    '> 支持实时预览、[[知识库双链]]、==重点高亮== 与代码块。',
  ].join('\n');
  ta.value = s.body;
  if (s.mode === 'preview') ta.hidden = true;

  const preview = node(panes, 'div', '', 'studio-preview-pane md-render');
  if (s.mode === 'edit') preview.hidden = true;

  const foot = node(wrap, 'div', '', 'studio-status');
  const statsLeft = node(foot, 'span', '');
  const statsRight = node(foot, 'span', s.obsidianPath ? `已关联 Obsidian：${s.obsidianPath}` : '存储于本机 SQLite（随时可导出为 Obsidian .md）');

  let previewRaf = 0;
  function updatePreviewAndStats(immediate = false) {
    s.body = ta.value;
    const raw = s.body;
    const linesCount = raw ? raw.split('\n').length : 0;
    const charsCount = raw.replace(/\s/g, '').length;
    const todosAll = (raw.match(/^\s*[-*+]\s+\[[ xX]\]\s+/gm) || []).length;
    const todosDone = (raw.match(/^\s*[-*+]\s+\[[xX]\]\s+/gm) || []).length;
    statsLeft.textContent = `${charsCount} 字 · ${linesCount} 行` + (todosAll ? ` · 待办 ${todosDone}/${todosAll}` : '');

    if (s.mode !== 'edit') {
      const drawPreview = () => {
        previewRaf = 0;
        preview.innerHTML = raw.trim()
          ? mdHtml(raw)
          : '<p class="sub" style="margin-top:24px">右侧实时呈现 Markdown 排版预览…</p>';
        preview.querySelectorAll('.md-task-box').forEach((boxEl) => {
          boxEl.onclick = () => {
            const lineIdx = Number(boxEl.getAttribute('data-line'));
            const srcLines = ta.value.split('\n');
            if (Number.isFinite(lineIdx) && srcLines[lineIdx] && /\[[ xX]\]/.test(srcLines[lineIdx])) {
              srcLines[lineIdx] = srcLines[lineIdx].replace(/\[([ xX])\]/, (_, c) => (c === ' ' ? '[x]' : '[ ]'));
              ta.value = srcLines.join('\n');
              markDirty();
              updatePreviewAndStats(true);
            }
          };
        });
      };
      if (immediate) {
        if (previewRaf) cancelAnimationFrame(previewRaf);
        drawPreview();
      } else if (!previewRaf) {
        previewRaf = requestAnimationFrame(drawPreview);
      }
    }
  }

  function insertMd(prefix, suffix = '', placeholder = '') {
    ta.focus();
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const sel = ta.value.slice(start, end) || placeholder;
    const rep = `${prefix}${sel}${suffix}`;
    ta.setRangeText(rep, start, end, 'select');
    ta.selectionStart = start + prefix.length;
    ta.selectionEnd = start + prefix.length + sel.length;
    markDirty();
    updatePreviewAndStats();
  }

  function insertLinePrefix(prefix) {
    ta.focus();
    const start = ta.selectionStart;
    const lineStart = ta.value.lastIndexOf('\n', start - 1) + 1;
    ta.setRangeText(prefix, lineStart, lineStart, 'end');
    markDirty();
    updatePreviewAndStats();
  }

  const tools = [
    ['B 粗体', () => insertMd('**', '**', '重点文字'), '加粗 (Ctrl+B)'],
    ['I 斜体', () => insertMd('*', '*', '斜体文字'), '斜体 (Ctrl+I)'],
    ['~~ 删除线', () => insertMd('~~', '~~', '删除文字'), '删除线'],
    ['== 高亮', () => insertMd('==', '==', '高亮内容'), '荧光高亮'],
    ['/ 分割线', () => insertMd('\n---\n', '', ''), '插入水平分割线'],
    '|',
    ['H1', () => insertLinePrefix('# '), '一级标题'],
    ['H2', () => insertLinePrefix('## '), '二级标题'],
    ['H3', () => insertLinePrefix('### '), '三级标题'],
    '|',
    ['• 列表', () => insertLinePrefix('- '), '无序列表'],
    ['1. 编号', () => insertLinePrefix('1. '), '有序列表'],
    ['☑ 待办', () => insertLinePrefix('- [ ] '), '可勾选待办项'],
    '|',
    ['> 引用', () => insertLinePrefix('> '), '引用块'],
    ['💡 Callout', () => insertMd('\n> [!IDEA] 核心思路\n> ', '\n', '写下关键构想…'), 'Obsidian 提示块'],
    ['🔗 链接', () => insertMd('[', '](https://)', '链接标题'), '网页超链接'],
    ['[[双链]]', () => insertMd('[[', ']]', '关联笔记标题'), 'Obsidian 双链'],
    ['`代码`', () => insertMd('`', '`', 'code'), '行内代码'],
    ['代码块', () => insertMd('\n```python\n', '\n```\n', '# 示例代码'), '多行代码块'],
    ['表格', () => insertMd('\n| 维度 | 方案 A | 方案 B |\n| --- | --- | --- |\n| 核心优势 | ', ' | 待补充 |\n', '本地优先'), '插入 Markdown 表格'],
  ];
  for (const t of tools) {
    if (t === '|') { node(tb, 'span', '', 'md-sep'); continue; }
    const b = node(tb, 'button', t[0]);
    b.type = 'button';
    if (t[2]) b.title = t[2];
    b.onclick = t[1];
  }

  titleIn.oninput = () => { s.title = titleIn.value; markDirty(); };
  ta.oninput = () => { markDirty(); updatePreviewAndStats(); };

  // Obsidian 手感键盘增强：Ctrl+S 保存、Ctrl+B 粗体、Ctrl+I 斜体、Tab 缩进、Enter 自动续写列表与待办
  const handleShortcut = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveStudioIdea(false);
      return;
    }
  };
  titleIn.onkeydown = handleShortcut;
  ta.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveStudioIdea(false);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      insertMd('**', '**', '粗体');
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      insertMd('*', '*', '斜体');
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      if (!e.shiftKey && start === end) {
        ta.setRangeText('  ', start, end, 'end');
      } else {
        const lineStart = ta.value.lastIndexOf('\n', start - 1) + 1;
        const chunk = ta.value.slice(lineStart, end);
        const edited = e.shiftKey
          ? chunk.replace(/^ {1,2}/gm, '')
          : chunk.replace(/^/gm, '  ');
        ta.setRangeText(edited, lineStart, end, 'select');
      }
      markDirty();
      updatePreviewAndStats();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.isComposing) {
      const pos = ta.selectionStart;
      if (pos === ta.selectionEnd) {
        const lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
        const currentLine = ta.value.slice(lineStart, pos);
        const taskMatch = currentLine.match(/^(\s*[-*+]\s+)\[[ xX]\]\s+(.*)$/);
        const ulMatch = !taskMatch && currentLine.match(/^(\s*[-*+]\s+)(.*)$/);
        const olMatch = currentLine.match(/^(\s*)(\d+)([.)]\s+)(.*)$/);
        if (taskMatch) {
          e.preventDefault();
          if (!taskMatch[2].trim()) ta.setRangeText('', lineStart, pos, 'end');
          else ta.setRangeText(`\n${taskMatch[1]}[ ] `, pos, pos, 'end');
          markDirty(); updatePreviewAndStats();
        } else if (ulMatch) {
          e.preventDefault();
          if (!ulMatch[2].trim()) ta.setRangeText('', lineStart, pos, 'end');
          else ta.setRangeText(`\n${ulMatch[1]}`, pos, pos, 'end');
          markDirty(); updatePreviewAndStats();
        } else if (olMatch) {
          e.preventDefault();
          if (!olMatch[4].trim()) ta.setRangeText('', lineStart, pos, 'end');
          else ta.setRangeText(`\n${olMatch[1]}${Number(olMatch[2]) + 1}${olMatch[3]}`, pos, pos, 'end');
          markDirty(); updatePreviewAndStats();
        }
      }
    }
  };

  async function saveStudioIdea(closeAfter = false) {
    el('error').textContent = '';
    // 收拢可能还在输入框未回车的标签
    if (customTagIn.value.trim()) {
      for (const a of parseTags(customTagIn.value)) {
        if (!s.tags.some((x) => x.toLowerCase() === a.toLowerCase())) s.tags.push(a);
      }
      customTagIn.value = '';
      redrawTags();
    }
    const cleanTitle = titleIn.value.trim();
    if (!cleanTitle) {
      el('error').textContent = '请填写想法标题';
      titleIn.focus();
      return;
    }
    if (!s.tags.length) {
      el('error').textContent = '每次记录想法都需要至少选择或输入 1 个标签（例如：待开发构思、项目思路、日常灵感）';
      customTagIn.focus();
      return;
    }
    saveBtn.disabled = true;
    try {
      const payload = {
        title: cleanTitle,
        body: ta.value,
        tags: s.tags.join(', '),
      };
      const saved = await api('/api/ideas' + (s.id ? '/' + s.id : ''), s.id ? 'PATCH' : 'POST', payload);
      s.id = saved.id;
      s.dirty = false;
      const nowTime = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      s.savedText = `✓ 已保存于 ${nowTime}`;
      // 若已绑定本地 Obsidian 文件，同步更新该文件保持一致
      if (s.obsidianPath && state.obsidianDir) {
        await action({ action: 'obsidianExport', ids: [s.id], dir: state.obsidianDir }, false).catch(() => {});
        s.savedText = `✓ 已保存并同步至 Obsidian (${nowTime})`;
      }
      const data = await api('/api/ideas');
      state = { ...state, ...data };
      if (closeAfter) {
        studioIdea = null;
      }
      render();
    } catch (err) {
      el('error').textContent = err.message;
    } finally {
      saveBtn.disabled = false;
    }
  }

  updatePreviewAndStats(true);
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
      drawRefs(idx);
      const row = listBox.querySelector('[data-ref="' + idx + '"]');
      if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); row.classList.add('ref-hit'); setTimeout(() => row.classList.remove('ref-hit'), 1600); }
    };
    renderSummary(section, report.summary, refs.length, jumpTo);
    if (chipBar) section.append(chipBar);
    section.append(listBox);
    const votedUrl = (url) => (state.feedback || []).find((x) => x.report === report.id && x.url === url)?.useful;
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
        node(meta, 'small', [r.source, cited.has(idx) ? '摘要引用' : '', r.published ? when(r.published) : ''].filter(Boolean).join(' · '));
        if (report.kind !== '日报') continue;
        for (const [index, label] of ['无关', '相关'].entries()) {
          button(meta, label, async () => {
            const cur = votedUrl(r.url);
            await action({ action: 'rate', report: report.id, url: r.url, useful: cur === index ? null : index });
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
    node(box, 'small', '只填写公开信息。检索会访问 GitHub、HN、DEV、arXiv 或 OpenAlex。指定官方源后推送动态，首次读取建立基线。');
  } else {
    field('clock', '本机每日汇总时间', 'time');
    field('mode', '汇总方式', 'select', item.ai ? ['CBC 中文摘要', '仅标题'] : ['仅标题', 'CBC 中文摘要']);
    node(box, 'small', 'CBC 使用本机登录额度，可发送热点描述、公开来源的标题和摘要。');
  }
  el('form').onsubmit = async (ev) => {
    ev.preventDefault();
    const data = Object.fromEntries([...new FormData(ev.target)].map(([k, v]) => [k, v.trim()]));
    el('save').disabled = true;
    try {
      if (type === 'topics' && !data.title) throw Error('名称不能为空');
      await action({ ...data, id: item.id, ai: data.mode === 'CBC 中文摘要', action: type === 'topics' ? 'topic' : 'settings' });
      el('editor').close();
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
  } else if (page === 'ideas') {
    button(actWrap, '🏷️ 批量加标签', async () => {
      if (!ids.length) throw Error('请先勾选想法');
      const t = prompt('输入要追加到所选想法的标签（多个标签用逗号分隔）：', '待开发构思');
      if (!t || !t.trim()) return;
      const r = await action({ action: 'batchIdeas', op: 'addTag', ids, tags: t });
      showBanner(`✓ 已为 ${r.updated} 条想法追加标签`, 'ok');
    }, 'soft');

    button(actWrap, '🏷️ 批量重设标签', async () => {
      if (!ids.length) throw Error('请先勾选想法');
      const t = prompt('将所选想法的标签统一重设为（必填）：', '待开发构思');
      if (!t || !t.trim()) return;
      const r = await action({ action: 'batchIdeas', op: 'setTags', ids, tags: t });
      showBanner(`✓ 已重设 ${r.updated} 条想法的标签`, 'ok');
    }, 'soft');

    button(actWrap, '📤 批量导出到 Obsidian', async () => {
      if (!ids.length) throw Error('请先勾选想法');
      openObsidianExportModal(ids);
    }, 'obsidian-btn');

    button(actWrap, '🗑️ 批量删除', async () => {
      if (!ids.length) throw Error('请先勾选要删除的想法');
      if (!confirm(`确认删除选中的 ${ids.length} 条想法记录？（已导出到 Obsidian 的 .md 文件不会被删）`)) return;
      const r = await action({ action: 'batchIdeas', op: 'remove', ids }, false);
      exitBatchMode();
      await refresh();
      showBanner(`已删除 ${r.removed} 条想法记录`, 'warn', '↩ 撤销删除', async () => {
        await action({ action: 'restoreIdeas', snapshot: r.snapshot });
        showBanner('已恢复刚才删除的想法记录', 'ok');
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
  } else if (page === 'ideas' && !studioIdea) {
    button(box, '📥 从 Obsidian 导入', () => openObsidianImportModal(), 'obsidian-btn');
    button(box, '📤 导出到 Obsidian', () => {
      const filteredIds = filter ? getFilteredIdeas().map((i) => i.id) : null;
      openObsidianExportModal(filteredIds, filter ? `导出当前标签「${filter}」下的 ${filteredIds.length} 篇想法` : '导出全部想法到 Obsidian 目录');
    }, 'soft');
    button(box, state.obsidianDir ? '⚙️ Obsidian 目录 (已绑定)' : '⚙️ 绑定 Obsidian 目录', () => openObsidianSettingsModal(), 'soft');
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

function getFilteredIdeas() {
  const list = state.ideas || [];
  const query = el('search').value.toLowerCase().trim();
  return list.filter((item) => {
    const tags = parseTags(item.tags);
    if (filter === '__untagged__' && tags.length > 0) return false;
    if (filter && filter !== '__untagged__' && !tags.some((t) => t.toLowerCase() === filter.toLowerCase())) return false;
    if (query) {
      const hay = [item.title, item.body, item.tags].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

function render() {
  if (state.appVersion && el('app-version')) {
    el('app-version').textContent = 'v' + String(state.appVersion).replace(/^v/i, '');
  }
  renderBanner();
  renderHeroActions();

  const view = el('view');
  view.replaceChildren();
  const toolbar = el('toolbar');

  // 想法沉浸式 Markdown 编辑工作区模式
  if (page === 'ideas' && studioIdea) {
    if (toolbar) toolbar.hidden = true;
    el('batch-slot')?.replaceChildren();
    view.classList.add('studio-mode');
    renderIdeaStudio(view);
    return;
  }

  if (toolbar) toolbar.hidden = false;
  view.classList.remove('studio-mode');

  if (page === 'topics') {
    el('intro').textContent = state.reports?.length ? state.decision : pages.topics[2];
  }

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
  } else if (page === 'ideas') {
    const all = state.ideas || [];
    const tagCounts = new Map();
    let untagged = 0;
    for (const item of all) {
      const ts = parseTags(item.tags);
      if (!ts.length) untagged++;
      for (const t of ts) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }
    button(filters, `全部 ${all.length}`, () => { filter = ''; render(); }, filter === '' ? 'active' : '');
    // 先展示已有数据的标签按钮（优先保持核心预设顺序）
    const orderedTags = [
      ...PRESET_IDEA_TAGS.filter((t) => tagCounts.has(t)),
      ...[...tagCounts.keys()].filter((t) => !PRESET_IDEA_TAGS.includes(t)),
    ];
    for (const t of orderedTags) {
      button(filters, `#${t} ${tagCounts.get(t)}`, () => { filter = t; render(); }, filter.toLowerCase() === t.toLowerCase() ? 'active' : '');
    }
    if (untagged > 0) {
      button(filters, `未设标签 ${untagged}`, () => { filter = '__untagged__'; render(); }, filter === '__untagged__' ? 'active' : '');
    }
  }

  let visibleList = [];
  if (page === 'projects') visibleList = getFilteredProjects();
  else if (page === 'ideas') visibleList = getFilteredIdeas();
  else {
    const q = el('search').value.toLowerCase().trim();
    visibleList = (state.topics || []).filter((item) => !q || JSON.stringify(Object.values(item)).toLowerCase().includes(q));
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

    const line = node(card, 'div', '', 'line');
    if (batchMode) {
      const cb = node(line, 'input', '', 'card-check');
      cb.type = 'checkbox';
      cb.checked = isSel;
      cb.onclick = (e) => {
        e.stopPropagation();
        if (cb.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        render();
      };
    }

      const titleEl = node(line, 'h2', item.title);
    if (page === 'projects') {
      const displayVer = item.local || item.version;
      if (displayVer) {
        const cleanVer = /^v/i.test(displayVer) ? displayVer : (/^\d/.test(displayVer) ? 'v' + displayVer : displayVer);
        node(line, 'span', cleanVer, 'ver-pill');
      }
    }
    if (page === 'ideas' && !batchMode) {
      titleEl.style.cursor = 'pointer';
      titleEl.onclick = () => openIdeaStudio(item);
    }

    if (page === 'projects') {
      const pendingN = (item.plans || []).filter((x) => !x.done).length;
      const badgeBox = node(line, 'div', '', 'line push');
      if (pendingN > 0) node(badgeBox, 'span', `待办 ${pendingN}`, 'pill warm');
      if (item.github) {
        link(badgeBox, '已上 GitHub ↗', item.github, 'pill');
      } else {
        node(badgeBox, 'span', '本地维护', 'pill muted');
      }

      const meta = node(card, 'div', '', 'line');
      meta.style.marginTop = '6px';
      node(meta, 'small', item.version ? `版本 ${item.version}` : '未标版本', 'mono');
      if (item.local && item.local !== item.version) node(meta, 'small', `· 本地 ${item.local}`, 'mono');
      if (item.release) node(meta, 'small', `· Release ${item.release}`, 'mono');
      if (item.gitSyncState === 'ahead') node(meta, 'span', '本地有新提交待推送', 'pill warm');
      else if (item.gitSyncState === 'synced') node(meta, 'span', 'Git 已同步远端', 'pill');
      else if (item.gitSyncState === 'local-only') node(meta, 'span', '仅本地 Git', 'pill muted');
      else if (item.location && item.gitSyncState === 'no-git') node(meta, 'span', '尚未建独立 Git', 'pill muted');
      if (item.versionDiff) node(meta, 'span', '版本有差异', 'pill warm');
      if (item.status && item.github) node(meta, 'small', `· ${item.status}`);

      if (item.body && item.body.trim()) {
        const bodyBox = node(card, 'div', '', 'card-body md-render');
        bodyBox.innerHTML = mdHtml(item.body);
      } else {
        node(card, 'p', '暂无 README 概述', 'sub');
      }

      if (item.location) {
        node(card, 'div', (item.exists === false ? '⚠️ 路径不存在 · ' : '📁 ') + item.location, 'path-line');
      } else {
        node(card, 'small', '尚未绑定本地文件夹', 'sub');
      }
    } else if (page === 'ideas') {
      const tags = parseTags(item.tags);
      if (item.obsidianPath) {
        node(line, 'span', 'Obsidian 已关联', 'pill purple push');
      }
      const tagRow = node(card, 'div', '', 'tag-row');
      if (tags.length) {
        for (const t of tags) {
          const chip = node(tagRow, 'span', '#' + t, 'tag-chip');
          chip.style.cursor = 'pointer';
          chip.onclick = (e) => { e.stopPropagation(); filter = t; render(); };
        }
      } else {
        node(tagRow, 'span', '未设标签（点击编辑补充）', 'pill warm');
      }

      const bodyBox = node(card, 'div', '', 'card-body md-render clickable');
      bodyBox.innerHTML = item.body?.trim() ? mdHtml(item.body) : '<p class="sub">点击进入 Markdown 编辑器撰写构思正文…</p>';
      if (!batchMode) bodyBox.onclick = () => openIdeaStudio(item);

      node(card, 'small', `更新于 ${when(item.updated_at)}`);
    } else {
      node(line, 'span', item.active ? (item.busy ? '检查中' : '追踪中') : '已暂停', 'pill push');
      const trial = (state.reports || []).find((r) => r.topic === id);
      if (trial) node(card, 'small', (trial.ended ? '七天观测结束' : '七天观测至 ' + when(trial.finish)) + ' · 官方检查成功 ' + trial.success + '/' + trial.polls, 'pill warm');
      node(card, 'small', item.query + ' · ' + (item.official ? '官方源约每 2 分钟检查' : '每日汇总'));
      if (item.link) link(card, '查看原始链接 ↗', item.link);
      const report = (state.bulletins || []).find((x) => x.topic === id);
      node(card, 'p', report?.summary || '等待新增信息');
      node(card, 'small', (item.checked ? when(item.checked) + ' · ' : '') + item.status);
    }

    const foot = node(card, 'footer', '', 'card-foot');
    if (page === 'topics') {
      button(foot, '消息与来源', () => showDetail(item), 'primary');
      if (item.active && !item.busy) button(foot, '立即检查', () => action({ action: 'check', id }), 'soft');
      if (!item.busy && !(state.reports || []).some((r) => r.topic === id && !r.ended)) {
        button(foot, '官方源', async () => {
          const linkVal = prompt('指定官方 GitHub 仓库或 HTTPS RSS / Atom 地址。留空只收日报。', item.link);
          if (linkVal !== null) await action({ action: 'source', id, link: linkVal.trim() });
        }, 'soft');
      }
      button(foot, item.active ? '暂停' : '继续', () => action({ action: 'toggle', id }), 'soft');
    } else if (page === 'projects') {
      const pendingN = (item.plans || []).filter((x) => !x.done).length;
      button(foot, `待办与版本 (${pendingN})`, () => plans(id), pendingN ? 'primary' : 'soft');
      if (item.exists) {
        button(foot, '☁️ 同步到 GitHub', () => openGitSyncModal(item), 'soft');
        button(foot, '打开目录', () => action({ action: 'open', id }, false), 'soft');
      }
      button(foot, '编辑', () => openProjectModal(item), 'ghost');
    } else if (page === 'ideas') {
      button(foot, '✎ Markdown 编辑', () => openIdeaStudio(item), 'primary');
      button(foot, '📤 导出 Obsidian', () => openObsidianExportModal([id], `导出「${item.title}」到 Obsidian`), 'obsidian-btn');
      if (item.obsidianPath) {
        const a = node(foot, 'a', '打开 Obsidian');
        a.href = 'obsidian://open?path=' + encodeURIComponent(item.obsidianPath);
        a.style.fontSize = '12.5px';
      }
    }

    button(foot, '移除', async () => {
      const msg = page === 'projects'
        ? `从工作台移除「${item.title}」？（本机硬盘上的项目文件会完整保留）`
        : `删除「${item.title}」记录？`;
      if (!confirm(msg)) return;
      if (page === 'ideas') { await api('/api/ideas/' + id, 'DELETE'); await refresh(); }
      else await action({ action: page === 'projects' ? 'removeProject' : 'removeTopic', id });
    }, 'ghost push danger');
  }

  if (!visibleList.length) {
    const empty = node(view, 'article', '', 'card');
    const hasQuery = Boolean(el('search').value.trim() || filter);
    node(empty, 'h2', hasQuery ? '没有符合当前筛选条件的记录' : `还没有${pages[page][0]}记录`);
    node(empty, 'p', hasQuery ? '可以点击上方「全部」或清空搜索词查看全部内容。' : (page === 'projects' ? '点击右上角「＋ 导入项目」，选择本机已有的项目文件夹即可一键导入。' : '点击右上角「＋ 新增想法」打开 Markdown 工作区记录灵感，或从 Obsidian 导入。'), 'sub');
  }
}

let bootstrapped = false;
async function refresh() {
  const ticket = ++generation;
  if (!bootstrapped) {
    const [deskData, ideasData] = await Promise.all([api('/api/desk'), api('/api/ideas')]);
    if (ticket !== generation) return;
    state = { ...deskData, ...ideasData };
    bootstrapped = true;
  } else {
    const data = await api(page === 'ideas' ? '/api/ideas' : '/api/desk');
    if (ticket !== generation) return;
    state = { ...state, ...data };
  }
  el('error').textContent = '';
  render();
}

async function route() {
  const [tab, id] = location.hash.slice(1).split('/');
  const nextTab = Object.hasOwn(pages, tab) ? tab : 'projects';
  if (nextTab !== page) {
    studioIdea = null;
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
  // 若本地已预加载状态，切页时 0ms 立即渲染，不清空屏幕闪烁，同时后台静默刷新最新数据
  if (bootstrapped) render();
  try {
    await refresh();
    const topic = state.topics?.find((x) => x.id === Number(id));
    if (topic) showDetail(topic);
  } catch (e) { el('error').textContent = e.message; }
}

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
  else if (page === 'ideas') openIdeaStudio(null);
  else openTopicOrSettingsModal('topics');
};
el('settings').onclick = () => openTopicOrSettingsModal('settings', state.settings);
window.onhashchange = route;
setInterval(() => {
  if (page === 'topics' && !document.hidden && !document.querySelector('dialog[open]')) {
    refresh().catch((e) => { el('error').textContent = e.message; });
  }
}, 5000);
route();
