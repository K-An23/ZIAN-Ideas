'use strict';

if (window.GitHub && location.origin === 'https://ideas.invalid') {
  window.offline = (() => {
    const database = new Promise((resolve, reject) => {
      const open = indexedDB.open('zian-ideas', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('files');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });

    async function storage(value, key = 'workspace') {
      const db = await database;
      return new Promise((resolve, reject) => {
        const transaction = db.transaction('files', value === undefined ? 'readonly' : 'readwrite');
        const files = transaction.objectStore('files');
        const request = value === undefined ? files.get(key) : value === null ? files.delete(key) : files.put(value, key);
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(Error('手机存储失败，请检查剩余空间。'));
      });
    }

    const initial = { tags: [{ id: 'tag-daily', name: '日常灵感', items: [] }], projects: [], ack: {} };
    let state;
    const ready = storage().then(saved => {
      state = saved || { desktop: initial, changes: [], account: '', time: 0 };
      status();
    });

    function status() {
      const count = state.changes.length + (state.planChanges?.length || 0) + (state.newTags?.length || 0);
      const time = state.time ? new Date(state.time).toLocaleString('zh-CN') : '尚未同步';
      document.getElementById('cloud').classList.toggle('pending', count > 0);
      document.getElementById('syncHint').hidden = Boolean(state.time);
      document.getElementById('syncStatus').textContent = (state.time ? '上次同步 ' : '') + time +
        (count ? ' · ' + count + ' 项待电脑接收' : '');
    }

    function merged() {
      const tags = state.desktop.tags.map(t => ({ ...t, items: [...t.items] }));
      for (const tag of state.newTags || []) tags.push({ ...tag, items: [] });
      for (const change of state.changes) {
        let tag = tags.find(t => t.id === change.tagId);
        if (!tag) {
          tag = { id: change.tagId, name: change.tagName, items: [] };
          tags.push(tag);
        }
        tag.items = tag.items.filter(n => n.relPath !== change.relPath);
        const destination = tags.find(t => t.id === change.toTagId) || tag;
        destination.items.push({ ...change, tagId: destination.id, tagName: destination.name,
          relPath: destination === tag ? change.relPath : 'local:' + change.id, snippet: change.body.slice(0, 130) });
      }
      return tags;
    }

    function newId() {
      return [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, '0')).join('');
    }

    function projectList() {
      return state.desktop.projects.map(project => {
        if (!project.plans) return project;
        const plans = [...project.plans];
        for (const change of state.planChanges || []) {
          if (change.projectKey !== project.projectKey) continue;
          const index = plans.findIndex(plan => plan.id === change.planId);
          const task = { id: change.planId ?? change.id, stamp: change.stamp, body: change.body,
            done: change.done, changeId: change.id };
          if (index < 0) plans.unshift(task);
          else plans[index] = task;
        }
        return { ...project, plans, pending: plans.filter(p => !p.done).map(p => p.body) };
      });
    }

    async function request(path, input) {
      await ready;
      if (path === '/api/projects') return { projects: projectList() };
      if (path === '/api/plans') {
        const changes = state.planChanges || [];
        const last = changes.find(c => c.id === input.id);
        const change = last ? { ...last, done: input.done, seq: last.seq + 1 } : input;
        const next = { ...state, planChanges: [...changes.filter(c => c.id !== change.id), change] };
        await storage(next);
        state = next;
        status();
        return { projects: projectList() };
      }
      if (path.startsWith('/api/projects/')) {
        return state.desktop.projects.find(p => String(p.id) === path.split('/')[3]).readme;
      }
      const tags = merged();
      if (input.action === 'tag') {
        const { id, name, color } = input;
        const tag = { id, name, color };
        const next = { ...state, newTags: [...(state.newTags || []), tag] };
        await storage(next);
        state = next;
        status();
        return tag;
      }
      if (input.action === 'list') return { tags, mobileSchema: state.desktop.mobileSchema || (state.time ? 1 : 2) };
      const tag = tags.find(t => t.id === input.tagId);
      const existing = tag.items.find(n => n.relPath === input.relPath);
      if (input.action === 'read') return existing;
      if (input.action === 'save' && !existing) throw Error('笔记已更新，请重新打开。');
      const title = input.title?.trim() || existing?.title;
      if (!title || title.startsWith('.')) throw Error('请输入有效标题。');
      if (new Blob([input.body]).size > 4 * 1024 * 1024 - 4096) throw Error('正文过长，请缩短后保存。');
      const id = existing?.id || newId();
      const source = state.changes.find(c => c.id === id) || existing;
      const change = { id, seq: (existing?.seq || 0) + 1, tagId: source?.tagId || tag.id,
        toTagId: input.toTagId || tag.id, tagName: source?.tagName || tag.name, title,
        relPath: source?.relPath || 'local:' + id, revision: existing?.revision || '',
        body: input.body, updatedAt: Date.now() };
      const next = { ...state, changes: [...state.changes.filter(c => c.id !== id), change] };
      await storage(next);
      state = next;
      status();
      return merged().flatMap(t => t.items).find(n => n.id === id);
    }

    function dav(side, upload) {
      const password = document.getElementById('appPassword').value.trim();
      if (!password && !window.GitHub.hasToken()) throw Error('请输入 GitHub 令牌。');
      return new Promise((resolve, reject) => {
        window.finishGithub = error => {
          if (error) return reject(Error(error));
          try { resolve(JSON.parse(window.GitHub.take())); }
          catch { reject(Error('GitHub 同步文件格式错误。')); }
        };
        window.GitHub.request(password, side, upload ? JSON.stringify(upload) : '');
      });
    }

    async function sync() {
      await ready;
      const desktop = await dav('desktop');
      if (!desktop) throw Error('请先在电脑顶部「GitHub 同步」执行一次同步。');
      if (typeof desktop.workspace !== 'string' || !desktop.workspace || !Array.isArray(desktop.tags) ||
          !desktop.tags.every(tag => typeof tag.id === 'string' && Array.isArray(tag.items) &&
            tag.items.every(n => typeof n.body === 'string' && typeof n.relPath === 'string')) ||
          !Array.isArray(desktop.projects) || !desktop.projects.every(p => Array.isArray(p.pending) && p.readme) ||
          !desktop.ack || (state.provider === 'github' && state.desktop.workspace && desktop.workspace !== state.desktop.workspace)) {
        throw Error('云端工作台不匹配。');
      }
      const remote = await dav('phone');
      if (remote !== null && (remote.workspace !== desktop.workspace || !Array.isArray(remote.changes))) {
        throw Error('手机同步文件不匹配。');
      }
      const newTags = [];
      const aliases = new Map();
      for (const tag of [...(remote?.newTags || []), ...(state.newTags || [])]) {
        if (desktop.tags.some(t => t.id === tag.id) || newTags.some(t => t.id === tag.id)) continue;
        if (desktop.mobileSchema !== 2) throw Error('请先使用新版电脑同步入口。');
        const same = desktop.tags.find(t => t.name.toLowerCase() === tag.name.toLowerCase());
        if (same) aliases.set(tag.id, same.id);
        else newTags.push(tag);
      }
      const pending = new Map();
      for (const change of [...(remote?.changes || []), ...state.changes]) {
        if (!/^[a-f0-9]{32}$/.test(change.id) || typeof change.body !== 'string' ||
            !Number.isSafeInteger(change.seq) || change.seq < 1) throw Error('手机同步文件损坏，已停止。');
        const ack = desktop.ack[change.id];
        if (ack && change.seq <= ack.seq) continue;
        const previous = pending.get(change.id);
        if (previous && previous.seq === change.seq && previous.body !== change.body) {
          throw Error('检测到另一部手机同时修改，请先在电脑同步。');
        }
        if (!previous || change.seq > previous.seq) {
          pending.set(change.id, ack ? { ...change, tagId: ack.tagId, revision: ack.revision, relPath: ack.relPath } : change);
        }
      }
      const changes = [...pending.values()].map(change => ({ ...change }));
      for (const change of changes) {
        change.tagId = aliases.get(change.tagId) || change.tagId;
        change.toTagId = aliases.get(change.toTagId) || change.toTagId;
        if (![...desktop.tags, ...newTags].some(t => t.id === change.tagId)) {
          const tag = desktop.tags.find(t => t.name === change.tagName);
          if (!tag) throw Error('电脑缺少标签「' + change.tagName + '」，请恢复标签后再同步。');
          if (change.toTagId === change.tagId) change.toTagId = tag.id;
          change.tagId = tag.id;
        }
      }
      const plans = new Map();
      for (const task of [...(remote?.planChanges || []), ...(state.planChanges || [])]) {
        if (!desktop.planAck) throw Error('请先使用新版电脑同步入口。');
        const ack = desktop.planAck[task.id];
        if (!ack?.reason && ack?.seq >= task.seq) continue;
        const last = plans.get(task.id);
        if (!last || last.seq < task.seq) plans.set(task.id, task);
      }
      for (const task of plans.values()) {
        const ack = desktop.planAck[task.id];
        if (ack?.reason && !confirm(ack.reason + '。\n' + task.body + '\n\n确定放弃这项待办修改并继续同步？取消可保留手机修改。')) {
          throw Error('同步已暂停，手机修改已保留。');
        }
        if (ack?.reason) plans.delete(task.id);
      }
      const planChanges = [...plans.values()];
      const next = { desktop, changes, planChanges, newTags, provider: 'github', time: Date.now() };
      if (JSON.stringify(changes) !== JSON.stringify(remote?.changes || []) ||
          JSON.stringify(newTags) !== JSON.stringify(remote?.newTags || []) ||
          JSON.stringify(planChanges) !== JSON.stringify(remote?.planChanges || [])) {
        await dav('phone', { workspace: desktop.workspace, changes, planChanges, newTags });
      }
      await storage(next);
      const conflicts = state.changes.filter(c => desktop.ack[c.id]?.conflict);
      state = next;
      status();
      return conflicts.length ? '已同步，电脑保留了 ' + conflicts.length + ' 篇冲突副本。' :
        changes.length || planChanges.length || newTags.length ? '已上传，等待电脑下次同步接收。' : '同步完成。';
    }

    return { request, sync, draft: value => storage(value, 'draft') };
  })();
}
