'use strict';

const el = id => document.getElementById(id);
let tab = 'projects';
let items = [];
let tags = [];
let filter = '';
let folder = '';
let alphabetical = false;
let visible = [];
let sequence = [];
let canOrganize = false;
let current = null;
let scrollTop = 0;
let busy = false;
let dirty = false;
let draftId;
let readerTop = 0;
let noticeTimer;
const shelfState = { ideas: {}, projects: {} };
const device = window.IdeasDevice;
const sheet = el('sheet');
history.scrollRestoration = 'manual';

function pulse(kind = 'tap') {
  device?.pulse(kind);
}

function notify(text, error = false) {
  clearTimeout(noticeTimer);
  const message = el('message');
  message.textContent = text;
  message.classList.toggle('error', error);
  noticeTimer = setTimeout(() => { message.textContent = ''; }, error ? 5400 : 2300);
}

function panel(id, title) {
  el('sheetMessage').textContent = '';
  el('sheetTitle').textContent = title;
  for (const key of ['syncPanel', 'prefs', 'sizes', 'contents', 'quoteForm', 'orderPanel', 'videoPanel']) el(key).hidden = key !== id;
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  pulse();
}

function closePanel() {
  if (!busy) sheet.close();
}

const handle = el('sheetHead');
let dragStart = null;
handle.onpointerdown = event => {
  if (busy || !event.isPrimary || event.target.closest('button')) return;
  handle.setPointerCapture(event.pointerId);
  dragStart = event.clientY;
};
handle.onpointermove = event => {
  if (dragStart === null || !event.isPrimary) return;
  sheet.style.transform = 'translateY(' + Math.max(0, event.clientY - dragStart) + 'px)';
};
handle.onpointerup = handle.onpointercancel = event => {
  if (dragStart === null || !event.isPrimary) return;
  const distance = event.clientY - dragStart;
  dragStart = null;
  sheet.style.transform = '';
  if (event.type === 'pointerup' && distance > 64) closePanel();
  else if (distance > 0 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    sheet.animate([{ transform: 'translateY(' + distance + 'px)' }, { transform: 'none' }], { duration: 150 });
  }
};
sheet.onclose = () => {
  dragStart = null;
  sheet.style.transform = '';
};

el('close').onclick = closePanel;
sheet.oncancel = event => { if (busy) event.preventDefault(); };
sheet.onclick = event => {
  if (event.target === sheet && event.clientY < sheet.getBoundingClientRect().top) closePanel();
};
el('cloud').hidden = !window.offline;
el('refresh').hidden = !!window.offline;
el('cloud').onclick = () => {
  if (window.GitHub) {
    const saved = window.GitHub.hasToken();
    el('appPassword').placeholder = saved ? '已保存，留空使用' : '输入令牌';
    el('forgetGithub').hidden = !saved;
  }
  panel('syncPanel', 'GitHub 同步');
};
el('forgetGithub').onclick = () => {
  window.GitHub?.forgetToken();
  el('forgetGithub').hidden = true;
  el('appPassword').placeholder = '输入令牌';
  notify('已删除保存的令牌');
};
el('emptyCloud').onclick = el('cloud').onclick;
el('settings').onclick = () => panel('prefs', '偏好与连接');
el('settings').hidden = !device;
el('touchRow').hidden = !device;
if (device) {
  el('touch').checked = device.enabled();
  el('touch').onchange = () => {
    device.setEnabled(el('touch').checked);
    pulse();
  };
  el('lan').hidden = !window.offline;
  if (window.offline) {
    el('address').value = device.address();
    el('lan').onsubmit = event => {
      event.preventDefault();
      if (!device.connect(el('address').value)) el('sheetMessage').textContent = '请输入电脑面板上的局域网 IPv4 地址，端口为 8788。';
    };
  } else {
    for (const button of document.querySelectorAll('.localMode')) {
      button.hidden = false;
      button.onclick = () => device.local();
    }
  }
}

initializeTypography();
initializeReaderChrome();
initializeVideoPanel();
if (el('outline')) el('outline').onclick = () => openOutline(false);
for (const [id, delta] of [['previous', -1], ['next', 1]]) {
  el(id).onclick = () => jumpToNote(sequence[sequence.findIndex(note => sameNote(note, current)) + delta]);
}
function sortNotes() {
  items.sort((a, b) => (!alphabetical && b.updatedAt - a.updatedAt) ||
    a.title.localeCompare(b.title, 'zh-CN', { numeric: true }));
}
function replaceNote(saved) {
  const label = tags.find(t => t.id === saved.tagId)?.name;
  const entry = { ...saved, tagName: label, snippet: saved.body.slice(0, 130) };
  items = items.filter(n => !sameNote(n, current) && !sameNote(n, saved));
  items.push(entry);
  sortNotes();
  const index = sequence.findIndex(n => sameNote(n, current));
  if (index >= 0) sequence[index] = entry;
  if (!current || current.tagId !== saved.tagId) {
    scrollTop = 0;
    folder = '';
    el('search').value = '';
    if (filter) filter = saved.tagId;
    filters();
  }
  cards();
  if (index < 0) sequence = [...visible];
}
el('organize').onclick = () => {
  const list = el('folders');
  list.replaceChildren();
  const paths = new Set(items.filter(n => !filter || n.tagId === filter)
    .map(n => n.relPath.split('/').slice(0, -1).join('/')).filter(Boolean));
  if (paths.size || folder) {
    add(list, 'h3', '目录');
    for (const path of ['', ...paths]) {
      const button = listEntry(list, path || '所有目录', () => {
        folder = path;
        sheet.close();
        cards();
      });
      button.classList.toggle('selected', path === folder);
    }
  }
  el('alphabetic').setAttribute('aria-pressed', String(alphabetical));
  el('recent').setAttribute('aria-pressed', String(!alphabetical));
  el('newTag').hidden = !canOrganize;
  panel('orderPanel', '排序与管理');
};
el('newTag').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const name = el('tagName').value.trim().replace(/\s+/g, ' ');
    if (!name || /[<>:"/\\|?*\x00-\x1f]|^\.|\.$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) {
      throw Error('请使用有效的文件夹名称。');
    }
    if (tags.some(t => t.name.toLowerCase() === name.toLowerCase())) throw Error('这个标签已存在。');
    const tag = await request('/api/notes', { action: 'tag', id: 'phone-' + operationId(), name, color: el('tagColor').value });
    tags.push({ ...tag, items: [] });
    filter = tag.id;
    folder = '';
    el('search').value = '';
    el('newTag').reset();
    filters();
    cards();
    sheet.close();
    el('tags').lastElementChild?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    pulse('confirm');
    notify('已选中「' + tag.name + '」，点右下角写笔记。');
  });
};
for (const id of ['recent', 'alphabetic']) {
  el(id).onclick = () => {
    alphabetical = id === 'alphabetic';
    sortNotes();
    cards();
    sheet.close();
    pulse();
  };
}

function show(id) {
  for (const view of ['pair', 'shelf', 'reader', 'editor']) el(view).hidden = view !== id;
  document.body.dataset.view = id;
  el('retry').hidden = true;
  window.scrollTo(0, 0);
}

function add(parent, type, text) {
  const element = document.createElement(type);
  element.textContent = text;
  parent.append(element);
  return element;
}

async function run(task) {
  if (busy) return;
  busy = true;
  el('message').textContent = '';
  try {
    await task();
  } catch (err) {
    pulse('error');
    if (sheet.open) el('sheetMessage').textContent = err.message;
    else notify(err.message, true);
    if (!document.body.dataset.view) el('retry').hidden = false;
  } finally {
    busy = false;
  }
}

async function request(path, body) {
  if (window.offline) return window.offline.request(path, body);
  const options = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
  let response;
  try {
    response = await fetch(path, { ...options, signal: AbortSignal.timeout(30000) });
  } catch {
    throw Error('连接中断，请检查电脑和网络。若刚刚保存，请先核对电脑上的结果。');
  }
  if (response.status === 401 && !dirty) {
    show('pair');
    throw Error('输入电脑上显示的配对码');
  }
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '请求失败');
  return data;
}

function icon(parent, name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  parent.append(svg);
}

function stamp(value) {
  const date = new Date(value);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  return date.toLocaleDateString('zh-CN', { year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
    month: 'short', day: 'numeric' });
}

function excerpt(text, title) {
  const lines = String(text || '').slice(0, 600).replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_~\x60]/g, '')
    .split('\n').map(line => line.replace(/^\s*(?:#+|>|-)\s*/, '').trim());
  if (lines[0] === title) lines.shift();
  return lines.filter(Boolean).join(' ').slice(0, 155);
}

function emptyState(query) {
  const filtered = Boolean(query || filter || (tab === 'ideas' && folder));
  const ideas = tab === 'ideas';
  const emptyTag = ideas && filter && !query && !folder && tags.find(t => t.id === filter);
  if (emptyTag) {
    el('emptyTitle').textContent = '在「' + emptyTag.name + '」里写第一篇笔记';
    el('emptyCloud').hidden = true;
    el('emptyAction').textContent = '新建笔记';
    el('emptyAction').onclick = () => el('create').click();
    return;
  }
  el('emptyTitle').textContent = filtered ? '没有匹配结果' : ideas ? '记下第一个想法' : '还没有项目';
  el('emptyCloud').hidden = filtered || !window.offline || !ideas;
  const action = el('emptyAction');
  action.textContent = filtered ? '清除筛选' : ideas ? '新建笔记' : window.offline ? '从 GitHub 同步' : '刷新项目';
  action.onclick = () => {
    if (filtered) {
      filter = '';
      folder = '';
      el('search').value = '';
      filters();
      cards();
    } else if (ideas) el('create').click();
    else el(window.offline ? 'cloud' : 'refresh').click();
  };
}

function cards() {
  const list = el('cards');
  list.replaceChildren();
  const query = el('search').value.trim().toLowerCase();
  const matches = item => {
    if (tab === 'ideas') return item.tagId === filter;
    if (filter === 'github' || filter === 'local') return Boolean(item.github || item.readme?.repoUrl) === (filter === 'github');
    return Boolean(item.pending.length) === (filter === 'pending');
  };
  visible = items.filter(item => {
    if (filter && !matches(item)) return false;
    if (tab === 'ideas' && folder && !item.relPath.startsWith(folder + '/')) return false;
    if (!query) return true;
    return [item.title, item.version, item.relPath, item.tagName, ...(item.pending || []), item.snippet, item.body]
      .some(text => text && String(text).toLowerCase().includes(query));
  });
  el('organize').classList.toggle('selected', Boolean(folder || alphabetical));
  el('count').textContent = visible.length + (tab === 'ideas' ? ' 篇' : ' 个');
  el('empty').hidden = visible.length > 0;
  el('finder').hidden = !items.length;
  el('tags').hidden = !items.length && !(tab === 'ideas' && tags.length > 1);
  if (!visible.length) emptyState(query);
  for (const item of visible) {
    const card = add(list, 'button', '');
    const ideas = tab === 'ideas';
    card.className = ideas ? 'card' : 'card project';
    const first = add(card, 'span', '');
    first.className = 'row';
    const tag = ideas ? tags.find(t => t.id === item.tagId) : null;
    const tones = { green: 0, teal: 0, blue: 1, indigo: 1, amber: 2, olive: 2, plum: 3, coral: 4, slate: 1 };
    const tone = ideas ? tones[tag?.color] ?? tags.indexOf(tag) : item.id;
    card.dataset.tone = tone % 5;
    if (!ideas) {
      const folder = add(first, 'span', '');
      folder.className = 'folder';
      icon(folder, 'folder');
    }
    add(first, 'strong', item.title);
    if (ideas) add(first, 'small', stamp(item.updatedAt)).className = 'stamp push';
    else if (item.version) add(first, 'small', item.version).className = 'version push';
    const snippet = excerpt(item.snippet || item.body, item.title);
    if (snippet) add(card, 'span', snippet).className = 'excerpt';
    const foot = add(card, 'small', '');
    foot.className = 'row foot';
    if (ideas) {
      add(foot, 'span', item.tagName).className = 'tagLabel';
      if (item.relPath.includes('/')) add(foot, 'span', item.relPath.split('/').slice(-2,-1)[0]).className = 'folderName';
      if (window.offline && item.seq) {
        const waiting = add(foot, 'span', '');
        waiting.className = 'awaiting push';
        icon(waiting, 'cloud');
        add(waiting, 'span', '待电脑接收');
      }
    } else {
      icon(foot, 'task');
      add(foot, 'span', item.pending.length ? item.pending.length + ' 项待办' : '暂无待办');
      if (item.github || item.readme?.repoUrl) add(foot, 'span', 'GitHub').className = 'push';
    }
    card.onclick = () => run(() => openItem(item));
  }
}

function filters() {
  const row = el('tags');
  row.replaceChildren();
  const choices = tab === 'ideas' ? tags : [{ id: 'pending', name: '有待办' }, { id: 'done', name: '无待办' },
    { id: 'local', name: '仅本地' }, { id: 'github', name: '已上 GitHub' }];
  for (const tag of [{ id: '', name: '全部' }, ...choices]) {
    const button = add(row, 'button', tag.name);
    button.setAttribute('aria-pressed', String(tag.id === filter));
    button.onclick = () => {
      if (filter === tag.id || busy) return;
      pulse();
      folder = '';
      filter = tag.id;
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      for (const child of row.children) child.setAttribute('aria-pressed', String(child === button));
      cards();
    };
  }
}

async function load(next) {
  const ideas = next === 'ideas';
  if (ideas) {
    const data = await request('/api/notes', { action: 'list' });
    tags = data.tags;
    canOrganize = data.mobileSchema >= 2;
    el('videos').hidden = !(data.video || window.MobileVideo);
    items = tags.flatMap(t => t.items.map(item => ({ ...item, tagId: t.id, tagName: t.name })));
    sortNotes();
  } else {
    items = (await request('/api/projects')).projects;
  }
  shelfState[tab] = { query: el('search').value, filter, top: window.scrollY, left: el('tags').scrollLeft };
  const position = shelfState[next];
  el('search').value = position.query || '';
  filter = position.filter || '';
  if (ideas && !tags.some(t => t.id === filter)) filter = '';
  tab = next;
  el('heading').textContent = ideas ? '想法' : '项目';
  el('search').placeholder = ideas ? '搜索标题、路径或摘要' : '搜索项目、版本或待办';
  el('organize').hidden = !ideas;
  el('backLabel').textContent = el('heading').textContent;
  for (const key of ['ideas', 'projects']) el(key).setAttribute('aria-pressed', String(key === tab));
  filters();
  cards();
  show('shelf');
  el('tags').scrollLeft = position.left || 0;
  window.scrollTo(0, position.top || 0);
}

function markdown(target, text, project) {
  // The shared renderer escapes input and validates links before emitting markup.
  target.innerHTML = ZianMarkdown.renderMarkdown(text, { project });
  const repoMatch = project?.repoUrl?.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)$/);
  for (const img of target.querySelectorAll('img')) {
    const rawSrc = img.getAttribute('src') || '';
    const match = rawSrc.match(/^\/api\/projects\/\d+\/readme-asset\?path=(.+)$/);
    if (match && window.offline) {
      if (repoMatch) {
        const rel = decodeURIComponent(match[1]).split('/').map(encodeURIComponent).join('/');
        img.src = `https://raw.githubusercontent.com/${repoMatch[1]}/${repoMatch[2]}/HEAD/${rel}`;
      } else {
        const fallback = document.createElement('div');
        fallback.className = 'img-fallback';
        fallback.textContent = (img.alt ? img.alt + ' · ' : '') + '离线模式暂不支持加载本地私有图片';
        img.replaceWith(fallback);
        continue;
      }
    }
    img.onerror = () => {
      const fallback = document.createElement('div');
      fallback.className = 'img-fallback';
      fallback.textContent = (img.alt ? img.alt + ' · ' : '') + '图片加载失败';
      img.replaceWith(fallback);
    };
  }
  for (const input of target.querySelectorAll('input')) input.disabled = true;
  for (const link of target.querySelectorAll('[data-section]')) {
    link.onclick = event => {
      event.preventDefault();
      const section = link.dataset.section.toLowerCase();
      const heading = [...target.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(h =>
        h.textContent.trim().toLowerCase().replace(/\s+/g, '-') === section);
      heading?.scrollIntoView();
    };
  }
}

function displayNote(note) {
  current = note;
  el('projectPanel').hidden = true;
  el('title').textContent = note.title;
  const label = tags.find(t => t.id === note.tagId)?.name;
  el('meta').textContent = [label, stamp(note.updatedAt), note.seq && '待电脑接收'].filter(Boolean).join(' · ');
  if (el('edit')) el('edit').hidden = false;
  el('dockQuotes').hidden = false;
  el('dockEdit').hidden = false;
  el('selectionBar').hidden = true;
  setReaderChrome(false);
  markdown(el('content'), note.body);
  const heading = el('content').firstElementChild;
  if (heading?.tagName === 'H1' && heading.textContent.trim() === note.title) heading.remove();
  updatePager();
  bindNoteControls();
  show('reader');
}

async function openItem(item) {
  pulse();
  scrollTop = window.scrollY;
  if (tab === 'ideas') {
    sequence = [...visible];
    const { tagId, relPath } = item;
    displayNote(await request('/api/notes', { action: 'read', tagId, relPath }));
  } else {
    const data = await request('/api/projects/' + item.id + '/readme');
    current = null;
    el('pager').hidden = true;
    el('title').textContent = item.title;
    if (el('edit')) el('edit').hidden = true;
    el('dockQuotes').hidden = true;
    el('dockEdit').hidden = true;
    el('selectionBar').hidden = true;
    setReaderChrome(false);
    const meta = el('meta');
    meta.textContent = item.version || '';
    if (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(data.repoUrl)) {
      const link = add(meta, 'a', '  GitHub ↗');
      link.href = data.repoUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    renderProject(item);
    if (data.truncated) add(meta, 'p', 'README 仅显示前 512 KiB');
    markdown(el('content'), data.exists ? data.content : '暂无可读取的 README', { id: item.id, repoUrl: data.repoUrl });
    show('reader');
  }
  history.pushState({ detail: true }, '');
}

let recovery;
let draftTimer;
function clearDraft() {
  clearTimeout(draftTimer);
  dirty = false;
  if (window.offline) window.offline.draft(null).catch(() => notify('草稿清理失败，请检查手机存储。', true));
  recovery = null;
  el('draft').hidden = true;
}

function storeDraft() {
  clearTimeout(draftTimer);
  if (!window.offline || !dirty || el('editor').hidden) return;
  const source = current && { tagId: current.tagId, relPath: current.relPath, revision: current.revision, updatedAt: current.updatedAt };
  const draft = { source, tagId: el('tag').value, title: el('name').value, body: el('body').value, cursor: el('body').selectionStart };
  window.offline.draft(draft).catch(() => notify('草稿写入失败，请手动保存。', true));
}

function changed() {
  dirty = true;
  if (!window.offline) return;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(storeDraft, 360);
}

document.addEventListener('visibilitychange', () => { if (document.hidden) storeDraft(); });
window.addEventListener('pagehide', storeDraft);

el('draft').onclick = () => run(async () => {
  if (!recovery) return;
  if (tab !== 'ideas') await load('ideas');
  const draft = recovery;
  const found = items.find(n => sameNote(n, draft.source));
  const match = found && found.revision === draft.source.revision && found.updatedAt === draft.source.updatedAt;
  if (match) await openItem(found);
  recovery = null;
  el('draft').hidden = true;
  edit(match ? found : null);
  if (tags.some(t => t.id === draft.tagId)) el('tag').value = draft.tagId;
  el('name').value = draft.title;
  el('body').value = draft.body;
  el('body').focus();
  el('body').setSelectionRange(draft.cursor, draft.cursor);
  changed();
  if (draft.source && !match) notify('原文有变化，草稿将另存为新笔记。');
});

function edit(note) {
  if (recovery) {
    notify('请先点「继续上次编辑」，保存或取消草稿。');
    return;
  }
  current = note;
  draftId = crypto.getRandomValues(new Uint32Array(4)).join('-');
  if (!note) {
    scrollTop = window.scrollY;
    history.pushState({ detail: true }, '');
  }
  const select = el('tag');
  select.replaceChildren();
  for (const tag of tags) {
    const option = add(select, 'option', tag.name);
    option.value = tag.id;
    option.disabled = tag.obsidianMissing;
    option.selected = tag.id === (note?.tagId || filter);
  }
  select.disabled = !!note && !canOrganize;
  el('name').value = note?.title || '';
  el('name').readOnly = !!note && !canOrganize;
  el('body').value = note?.body || '';
  el('body').hidden = false;
  el('rendered').hidden = true;
  el('format').hidden = false;
  el('preview').textContent = '预览';
  dirty = false;
  show('editor');
  el(note ? 'body' : 'name').focus();
  if (note) el('body').setSelectionRange(0, 0);
  el('body').scrollTop = 0;
  pulse();
}

function leave() {
  if (busy || (dirty && !confirm('放弃未保存的修改？'))) {
    history.pushState({ detail: true }, '');
    return;
  }
  if (!el('editor').hidden) clearDraft();
  el('message').textContent = '';
  if (!el('editor').hidden && current) {
    history.pushState({ detail: true }, '');
    displayNote(current);
    window.scrollTo(0, readerTop);
    return;
  }
  show('shelf');
  window.scrollTo(0, scrollTop);
}

window.onpopstate = leave;
window.handleSystemBack = () => {
  if (sheet.open) closePanel();
  else if (busy) return true;
  else if (!el('editor').hidden && !el('rendered').hidden) el('preview').click();
  else if (!el('editor').hidden || !el('reader').hidden) history.back();
  else if (!el('shelf').hidden && el('search').value) {
    el('search').value = '';
    cards();
  } else return false;
  return true;
};
window.onbeforeunload = event => {
  if (dirty) {
    event.preventDefault();
    event.returnValue = true;
  }
};
el('back').onclick = () => history.back();
el('cancel').onclick = () => {
  if (busy) return;
  if (!current) return history.back();
  if (dirty && !confirm('放弃未保存的修改？')) return;
  clearDraft();
  el('message').textContent = '';
  displayNote(current);
  window.scrollTo(0, readerTop);
};
el('editor').oninput = changed;
if (el('edit')) el('edit').onclick = () => {
  readerTop = window.scrollY;
  edit(current);
};
el('create').onclick = () => run(async () => {
  if (tab !== 'ideas') await load('ideas');
  edit(null);
});
let caret;
el('name').onkeydown = event => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    el('body').focus();
  }
};
el('preview').onclick = () => {
  const preview = el('rendered').hidden;
  const field = el('body');
  pulse();
  if (preview) {
    caret = { start: field.selectionStart, end: field.selectionEnd, top: field.scrollTop };
    field.blur();
    markdown(el('rendered'), field.value || '暂无正文');
  }
  field.hidden = el('format').hidden = preview;
  el('rendered').hidden = !preview;
  el('name').readOnly = preview || (!!current && !canOrganize);
  el('preview').textContent = preview ? '编辑' : '预览';
  if (preview) el('rendered').scrollTop = 0;
  else {
    field.focus();
    field.setSelectionRange(caret.start, caret.end);
    field.scrollTop = caret.top;
  }
};
const formats = { heading: '## ', list: '- ', task: '- [ ] ' };
el('format').onpointerdown = event => event.preventDefault();
el('format').onclick = event => {
  const format = event.target.closest('button')?.dataset.format;
  if (!format) return;
  const field = el('body');
  const { value, selectionStart: start, selectionEnd: end } = field;
  field.focus();
  if (format === 'wiki') {
    const list = el('contents');
    list.replaceChildren();
    const search = add(list, 'input', '');
    search.placeholder = '搜索笔记';
    const results = add(list, 'div', '');
    search.oninput = () => {
      results.replaceChildren();
      for (const item of items.filter(n => n.title.toLowerCase().includes(search.value.trim().toLowerCase()))) {
        listEntry(results, item.title + ' · ' + item.tagName, () => {
          sheet.close();
          field.focus();
          field.setRangeText('[[' + item.title + ']]', start, end, 'end');
          changed();
        });
      }
      if (!results.childElementCount) add(results, 'p', '没有匹配的笔记');
    };
    search.oninput();
    panel('contents', '插入双链');
    return;
  }
  if (format === 'comment') {
    const selected = value.slice(start, end);
    if (!selected.trim() || selected.includes('\n') || selected.includes('==')) {
      notify('请先选中一行内的文字。');
      return;
    }
    const comment = prompt('批注');
    if (!comment?.trim()) return;
    const text = comment.replace(/[\r\n]/g, ' ').replace(/-->/g, '—>');
    field.setRangeText('==' + selected + '==<!--note:' + text + '-->', start, end, 'end');
  } else if (formats[format]) {
    const line = start ? value.lastIndexOf('\n', start - 1) + 1 : 0;
    const prefix = formats[format];
    const remove = value.startsWith(prefix, line);
    field.setRangeText(remove ? '' : prefix, line, line + (remove ? prefix.length : 0));
    const offset = remove ? -prefix.length : prefix.length;
    field.setSelectionRange(Math.max(line, start + offset), Math.max(line, end + offset));
  } else {
    const [left, right] = { link: ['[', ']()'], bold: ['**', '**'], underline: ['<u>', '</u>'],
      mark: ['==', '=='], code: [String.fromCharCode(96), String.fromCharCode(96)] }[format];
    field.setRangeText(left + value.slice(start, end) + right, start, end);
    if (format === 'link' && start !== end) field.setSelectionRange(end + 3, end + 3);
    else field.setSelectionRange(start + left.length, end + left.length);
  }
  changed();
  pulse();
};
el('editor').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const title = el('name').value.trim();
    if (!title || (title !== current?.title && /(^\.|\.$|[<>:"/\\|?*\x00-\x1f]|\s{2,}|^(con|prn|aux|nul|com\d|lpt\d)(\.|$))/i.test(title))) {
      if (!el('rendered').hidden) el('preview').click();
      el('name').focus();
      throw Error('请填写有效标题，避免路径符号和连续空格');
    }
    const tagId = el('tag').value;
    const body = el('body').value;
    const input = current
      ? { action: 'save', tagId: current.tagId, toTagId: tagId, title, relPath: current.relPath, revision: current.revision, body }
      : { action: 'create', tagId, title, body };
    input.draftId = draftId;
    el('editor').inert = true;
    el('save').textContent = '保存中…';
    try {
      const saved = await request('/api/notes', input);
      clearDraft();
      replaceNote(saved);
      const editing = Boolean(current);
      displayNote(saved);
      if (editing) window.scrollTo(0, readerTop);
      pulse('confirm');
      notify(window.offline ? '已保存到手机' : '已保存到电脑');
    } finally {
      el('editor').inert = false;
      el('save').textContent = '保存';
    }
  });
};
el('pair').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    await request('/pair', { code: el('code').value });
    el('code').value = '';
    await load(tab);
    pulse('confirm');
  });
};
el('search').oninput = cards;
el('retry').onclick = el('refresh').onclick = () => run(async () => {
  await load(tab);
  pulse('confirm');
  notify('已刷新');
});
for (const key of ['projects', 'ideas']) {
  el(key).onclick = () => run(async () => {
    if (key === tab) {
      window.scrollTo(0, 0);
      return;
    }
    pulse();
    await load(key);
  });
}
if (window.offline) {
  el('syncPanel').onsubmit = event => {
    event.preventDefault();
    run(async () => {
      const button = el('syncNow');
      el('sheetMessage').textContent = '';
      button.textContent = '同步中…';
      el('appPassword').disabled = button.disabled = el('close').disabled = true;
      try {
        const result = await window.offline.sync();
        const tokenError = el('rememberGithub').checked && el('appPassword').value && !window.GitHub.saveToken(el('appPassword').value);
        el('appPassword').value = '';
        await load(tab);
        sheet.close();
        pulse('confirm');
        notify(tokenError ? result + '但无法加密保存令牌。' : result, Boolean(tokenError));
      } finally {
        el('appPassword').disabled = button.disabled = el('close').disabled = false;
        button.textContent = '立即同步';
      }
    });
  };
}
run(async () => {
  await load(window.offline ? 'ideas' : tab);
  if (window.offline) {
    recovery = await window.offline.draft();
    el('draft').hidden = !recovery;
  }
});
