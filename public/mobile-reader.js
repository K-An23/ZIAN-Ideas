'use strict';

function initializeTypography() {
  let values = [16, 0, 0, 0];
  try {
    const stored = device?.typography?.() || localStorage.getItem('ideas-type');
    if (/^(1[4-9]|2[0-2]),[0-2],[0-2],[0-3]$/.test(stored)) values = stored.split(',').map(Number);
  } catch { /* Browser storage may be disabled. */ }
  const rows = ['paper', 'font', 'ink'];
  function apply(save) {
    const root = document.documentElement;
    root.style.setProperty('--reading', values[0] + 'px');
    el('fontSize').textContent = values[0] + ' px';
    el('smaller').disabled = values[0] <= 14;
    el('larger').disabled = values[0] >= 22;
    rows.forEach((key, index) => {
      const selected = values[index + 1];
      root.dataset[key] = selected;
      [...el(key).children].forEach((button, i) => button.setAttribute('aria-pressed', String(i === selected)));
    });
    if (!save) return;
    pulse();
    if (device) device.setTypography(values.join(','));
    else {
      try { localStorage.setItem('ideas-type', values.join(',')); } catch {}
    }
  }
  rows.forEach((key, index) => {
    [...el(key).children].forEach((button, i) => {
      button.onclick = () => { values[index + 1] = i; apply(true); };
    });
  });
  el('smaller').onclick = () => { values[0]--; apply(true); };
  el('larger').onclick = () => { values[0]++; apply(true); };
  el('resetType').onclick = () => { values = [16, 0, 0, 0]; apply(true); };
  if (el('type')) el('type').onclick = () => panel('sizes', '阅读排版');
  apply(false);
}

function sameNote(a, b) {
  return a && b && a.tagId === b.tagId && a.relPath === b.relPath;
}

function updatePager() {
  const index = sequence.findIndex(n => sameNote(n, current));
  el('pager').hidden = index < 0 || sequence.length < 2;
  el('previous').disabled = index <= 0;
  el('next').disabled = index >= sequence.length - 1;
  el('position').textContent = (index + 1) + ' / ' + sequence.length;
}

function jumpToNote(item, section = '') {
  return run(async () => {
    if (!item) throw Error('没有找到关联的笔记');
    const note = await request('/api/notes', { action: 'read', tagId: item.tagId, relPath: item.relPath });
    sheet.close();
    if (!sequence.some(n => sameNote(n, item))) sequence = [...items];
    displayNote(note);
    if (section) {
      const heading = [...el('content').querySelectorAll('.md-h')].find(h => h.textContent.trim() === section);
      heading?.scrollIntoView();
    }
    pulse();
  });
}

function listEntry(container, text, handler) {
  const button = add(container, 'button', text);
  button.type = 'button';
  button.className = 'entry';
  button.onclick = handler;
  return button;
}

function targetName(key) {
  return key.trim().split('#')[0].replace(/\.md$/i, '').toLowerCase();
}

function isTarget(note, target) {
  const name = targetName(target);
  return note.title.toLowerCase() === name || targetName(note.relPath) === name;
}

function openOutline(focusQuotes = false) {
  const list = el('contents');
  list.replaceChildren();
  const headings = [...el('content').querySelectorAll('h1,h2,h3,h4,h5,h6')];
  const marks = current ? ZianMarkdown.extractHighlights(current.body) : [];
  const nodes = el('content').querySelectorAll('.md-mark,.md-underline');
  const spans = marks.flatMap(m => m.spans).sort((a, b) => a.start - b.start);
  function renderQuotes() {
    if (marks.length) add(list, 'h3', '划线与批注');
    else if (focusQuotes) add(list, 'p', '暂无摘录，长按正文文字即可高亮、下划线或写批注。');
    for (const mark of marks) {
      const node = nodes[spans.indexOf(mark.spans[0])] || [...nodes].find(n => n.textContent === mark.text);
      listEntry(list, mark.text + (mark.note ? ' · ' + mark.note : ''), () => {
        sheet.close();
        node?.scrollIntoView({ block: 'center' });
      });
    }
  }
  if (focusQuotes) {
    renderQuotes();
    panel('contents', '摘录与批注');
    return;
  }
  for (const heading of headings) {
    const button = listEntry(list, heading.textContent, () => {
      sheet.close();
      heading.scrollIntoView();
    });
    button.dataset.level = heading.tagName;
  }
  if (!headings.length) add(list, 'p', '暂无章节标题');
  if (current) {
    renderQuotes();
    const backlinks = items.filter(n => {
      if (sameNote(n, current)) return false;
      const links = n.body != null ? [...n.body.replace(/\x60{3}[\s\S]*?\x60{3}/g, '').matchAll(/\[\[([^\]|\n]+)(?:\|[^\]]+)?\]\]/g)].map(m => m[1]) : n.wikilinks || [];
      return links.some(key => isTarget(current, key));
    });
    if (backlinks.length) add(list, 'h3', '反向链接');
    for (const n of backlinks) listEntry(list, n.title + ' · ' + n.tagName, () => jumpToNote(n));
  }
  panel('contents', '目录与链接');
}

function setReaderChrome(hidden) {
  const reader = el('reader');
  if (!reader) return;
  reader.classList.toggle('chrome-hidden', Boolean(hidden));
}

let pendingQuote = '';
function findSnippetRange(source, snippet) {
  if (!snippet) return -1;
  const idx = source.indexOf(snippet);
  if (idx >= 0) return idx;
  const trimmed = snippet.trim();
  if (!trimmed) return -1;
  return source.indexOf(trimmed);
}

async function applyReadingHighlight(mode, noteText = '') {
  if (!current || !pendingQuote) return;
  const targetText = pendingQuote.trim();
  if (!targetText || targetText.includes('\n')) {
    notify('请选中同一段内的文字进行摘录。');
    return;
  }
  const source = current.body;
  const idx = findSnippetRange(source, targetText);
  if (idx < 0) {
    notify('这段文字含格式符号，请点「编辑」后操作。');
    return;
  }
  let wrapped = '';
  if (mode === 'mark') wrapped = '==' + targetText + '==';
  else if (mode === 'underline') wrapped = '<u>' + targetText + '</u>';
  else if (mode === 'comment') {
    const cleanNote = noteText.replace(/[\r\n]/g, ' ').replace(/-->/g, '—>').trim();
    if (!cleanNote) return;
    wrapped = '==' + targetText + '==<!--note:' + cleanNote + '-->';
  }
  const nextBody = source.slice(0, idx) + wrapped + source.slice(idx + targetText.length);
  const top = window.scrollY;
  const saved = await request('/api/notes', {
    action: 'save', tagId: current.tagId, relPath: current.relPath, revision: current.revision,
    body: nextBody, draftId: operationId()
  });
  window.getSelection?.()?.removeAllRanges();
  el('selectionBar').hidden = true;
  pendingQuote = '';
  replaceNote(saved);
  displayNote(saved);
  window.scrollTo(0, top);
  pulse('confirm');
  notify(mode === 'comment' ? '已保存摘录与批注' : mode === 'underline' ? '已添加下划线' : '已高亮摘录');
}

function initializeReaderChrome() {
  const dock = el('readerDock');
  const selBar = el('selectionBar');
  if (!dock || !selBar) return;
  el('dockOutline').onclick = () => openOutline(false);
  el('dockQuotes').onclick = () => openOutline(true);
  el('dockType').onclick = () => panel('sizes', '阅读排版');
  el('dockEdit').onclick = () => { readerTop = window.scrollY; edit(current); };

  let lastScroll = 0;
  let ticking = false;
  window.addEventListener('scroll', () => {
    if (el('reader').hidden) return;
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const y = window.scrollY;
      if (y > 48 && y - lastScroll > 14) setReaderChrome(true);
      else if (y <= 12) setReaderChrome(false);
      lastScroll = y;
    });
  }, { passive: true });

  el('content').addEventListener('click', event => {
    if (el('reader').hidden) return;
    if (event.target.closest('a,button,input,textarea,summary,details')) return;
    const sel = window.getSelection?.()?.toString().trim();
    if (sel) return;
    setReaderChrome(!el('reader').classList.contains('chrome-hidden'));
  });

  function updateSelection() {
    if (el('reader').hidden || !current) {
      selBar.hidden = true;
      return;
    }
    const sel = window.getSelection?.();
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      selBar.hidden = true;
      return;
    }
    const text = sel.toString().trim();
    const anchor = sel.anchorNode;
    const inside = anchor && el('content').contains(anchor.nodeType === 1 ? anchor : anchor.parentElement);
    if (!inside || !text || text.includes('\n')) {
      selBar.hidden = true;
      return;
    }
    pendingQuote = text;
    selBar.hidden = false;
  }
  document.addEventListener('selectionchange', updateSelection);
  selBar.onpointerdown = event => event.preventDefault();
  selBar.onclick = event => {
    const mode = event.target.closest('button')?.dataset.mark;
    if (!mode || !pendingQuote) return;
    if (mode === 'comment') {
      el('quotePreview').textContent = pendingQuote;
      el('quoteNote').value = '';
      panel('quoteForm', '写批注');
      el('quoteNote').focus();
      return;
    }
    run(() => applyReadingHighlight(mode));
  };
  el('quoteForm').onsubmit = event => {
    event.preventDefault();
    run(async () => {
      await applyReadingHighlight('comment', el('quoteNote').value);
      sheet.close();
    });
  };
}

function bindNoteControls() {
  for (const link of el('content').querySelectorAll('.md-wikilink')) {
    const key = link.dataset.wiki;
    const [name, section] = key.split('#');
    const button = document.createElement('button');
    button.className = 'wiki';
    button.textContent = link.textContent;
    button.onclick = () => {
      const matches = name ? items.filter(n => isTarget(n, name)) : [current];
      if (matches.length <= 1) return jumpToNote(matches[0], section);
      const list = el('contents');
      list.replaceChildren();
      for (const n of matches) listEntry(list, n.tagName + ' / ' + n.relPath, () => jumpToNote(n, section));
      panel('contents', '选择关联笔记');
    };
    link.replaceWith(button);
  }
  for (const box of el('content').querySelectorAll('.md-task-box')) {
    const button = document.createElement('button');
    button.textContent = box.textContent;
    button.className = 'note-check';
    button.setAttribute('aria-pressed', String(box.classList.contains('is-done')));
    button.setAttribute('aria-label', box.nextElementSibling?.textContent || '待办');
    button.onclick = () => run(async () => {
      const lines = current.body.replace(/\r\n?/g, '\n').split('\n');
      const index = Number(box.dataset.line);
      const match = lines[index]?.match(/^(\s*[-*+]\s+\[)([ xX])(\]\s+.*)$/);
      if (!match) throw Error('无法定位待办，请在编辑页修改');
      lines[index] = match[1] + (match[2] === ' ' ? 'x' : ' ') + match[3];
      const top = window.scrollY;
      const saved = await request('/api/notes', {
        action: 'save', tagId: current.tagId, relPath: current.relPath, revision: current.revision,
        body: lines.join('\n'), draftId: operationId()
      });
      replaceNote(saved);
      displayNote(saved);
      window.scrollTo(0, top);
      pulse('confirm');
    });
    box.replaceWith(button);
  }
}

function operationId() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, '0')).join('');
}

function renderProject(item) {
  const box = el('projectPanel');
  box.hidden = false;
  box.replaceChildren();
  const info = [item.category, { synced: '已同步远端', ahead: '本地有更新', 'local-only': '仅本地' }[item.gitSyncState],
    item.release && 'Release ' + item.release].filter(Boolean);
  if (info.length) add(box, 'p', info.join(' · '));
  if (item.body) add(box, 'p', item.body);
  const tasks = add(box, 'details', '');
  tasks.open = Boolean(item.pending.length);
  add(tasks, 'summary', '待办事项 · ' + item.pending.length + ' 项未完成');
  if (!item.plans || !item.projectKey) {
    for (const task of item.pending) add(tasks, 'div', '☐ ' + task);
    add(tasks, 'small', '电脑更新同步数据后即可管理待办。');
  } else {
    const form = add(tasks, 'form', '');
    form.className = 'row';
    const input = add(form, 'input', '');
    input.placeholder = '添加项目待办';
    input.maxLength = 500;
    const submit = add(form, 'button', '添加');
    submit.className = 'tint';
    let addId = operationId();
    input.oninput = () => { addId = operationId(); };
    function update(task) {
      return run(async () => {
        const body = task ? task.body : input.value.trim();
        if (!body) throw Error('请填写待办内容');
        tasks.inert = true;
        try {
          const result = await request('/api/plans', {
            projectId: item.id, projectKey: item.projectKey, body, done: task ? !task.done : false,
            planId: task?.id, stamp: task?.stamp, seq: 1, id: task ? task.changeId || operationId() : addId
          });
          items = result.projects;
          const updated = items.find(p => p.id === item.id);
          if (!updated) throw Error('项目已移除，请刷新列表');
          cards();
          renderProject(updated);
          box.querySelector('details')?.setAttribute('open', '');
          pulse('confirm');
        } finally { tasks.inert = false; }
      });
    }
    form.onsubmit = event => { event.preventDefault(); update(); };
    for (const task of [...item.plans].sort((a, b) => Number(a.done) - Number(b.done))) {
      const button = listEntry(tasks, (task.done ? '☑  ' : '☐  ') + task.body, () => update(task));
      button.classList.toggle('completed', task.done);
      if (task.changeId) add(button, 'small', '待同步');
    }
  }
  if (item.history?.length) {
    const history = add(box, 'details', '');
    add(history, 'summary', '版本记录 · ' + item.history.length);
    for (const entry of item.history) add(history, 'p', [stamp(entry.stamp), entry.source, entry.version].join(' · '));
  }
}


function initializeVideoPanel() {
  let generated = null;
  async function refreshJobs(input) {
    const { provider, model, jobs } = await request('/api/video', input);
    el('videoModel').textContent = '电脑将转写内容和公开视频信息提交给 ' +
      (provider === 'deepseek' ? 'DeepSeek' : 'CodeBuddy') + ' · ' + (model || '默认模型') + '，使用电脑端额度。';
    const list = el('jobs');
    list.replaceChildren();
    for (const job of jobs) {
      const text = ({ done: '已完成', running: '处理中', failed: '失败，请在电脑查看详情' }[job.state] || job.state) + ' · ' + job.title;
      if (job.state !== 'done') add(list, 'p', text);
      else listEntry(list, text, () => run(async () => {
        await load('ideas');
        const note = items.find(n => sameNote(n, job));
        if (!note) throw Error('笔记可能已移动');
        sheet.close();
        await openItem(note);
        sequence = [...items];
        updatePager();
      }));
    }
  }
  el('videos').onclick = () => run(async () => {
    const select = el('videoTag');
    select.replaceChildren();
    for (const tag of tags) {
      const option = add(select, 'option', tag.name);
      option.value = tag.id;
      option.selected = tag.id === filter;
      option.disabled = tag.obsidianMissing;
    }
    el('mobileVideoFields').hidden = !window.MobileVideo;
    el('videoRefresh').hidden = !!window.MobileVideo;
    el('videoForm').querySelector('button').textContent = window.MobileVideo ? '生成并保存笔记' : '提交给电脑整理';
    if (window.MobileVideo) {
      el('videoModel').textContent = '手机获取字幕，必要时转写音频，再调用 DeepSeek 生成笔记。';
      el('jobs').replaceChildren();
    } else await refreshJobs();
    panel('videoPanel', '视频笔记');
  });
  el('videoRefresh').onclick = () => run(() => refreshJobs());
  el('videoForm').onsubmit = event => {
    event.preventDefault();
    run(async () => {
      const url = new URL(el('videoLink').value.trim());
      const part = url.searchParams.get('p');
      url.search = part ? '?p=' + encodeURIComponent(part) : '';
      url.hash = '';
      el('videoForm').inert = true;
      try {
        if (window.MobileVideo) {
          el('videoModel').textContent = '正在获取文字并生成笔记，请保持应用打开…';
          const signature = JSON.stringify([url.href, el('videoTranscript').value]);
          if (!generated || generated.signature !== signature) {
            const content = await new Promise((resolve, reject) => {
              window.finishVideo = error => error ? reject(Error(error)) : resolve(window.MobileVideo.take());
              window.videoProgress = message => { el('videoModel').textContent = message; };
              window.MobileVideo.generate(url.href, el('videoTitle').value.trim(), el('videoKey').value, el('videoTranscript').value);
            });
            generated = { signature, content };
          }
          const saved = await request('/api/notes', { action: 'create', tagId: el('videoTag').value,
            title: el('videoTitle').value.trim(), body: generated.content, draftId: operationId() });
          generated = null;
          el('videoKey').value = '';
          el('videoTranscript').value = '';
          el('videoLink').value = el('videoTitle').value = '';
          await load('ideas');
          sheet.close();
          await openItem(saved);
          notify('视频笔记已保存到手机');
          pulse('confirm');
          return;
        }
        await refreshJobs({ title: el('videoTitle').value.trim(), link: url.href, tagId: el('videoTag').value });
        el('videoLink').value = el('videoTitle').value = '';
        pulse('confirm');
      } finally { el('videoForm').inert = false; }
    });
  };
}
