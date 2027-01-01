'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const store = require('./store');
const notes = require('./notes');
const projects = require('./projects');
const mobileProjects = require('./mobile-projects');
const { config } = require('./config');

const limit = 32 * 1024 * 1024;
const hash = text => createHash('sha256').update(text).digest('hex');
const stateKey = 'nutstore.v1';

function client(account, password) {
  if (!account || !password || account.includes(':')) throw Error('请提供坚果云账号和应用密码。');
  const authorization = 'Basic ' + Buffer.from(account + ':' + password).toString('base64');
  return async (side, payload) => {
    const body = payload && JSON.stringify(payload);
    if (body && Buffer.byteLength(body) > limit) throw Error('同步文件超过 32 MiB，请缩小同步范围。');
    const directory = 'https://dav.jianguoyun.com/dav/ZIAN-Ideas/';
    if (side === 'init') {
      const folder = await fetch(directory, { method: 'MKCOL', headers: { authorization },
        redirect: 'error', signal: AbortSignal.timeout(30000) });
      if (!folder.ok && folder.status !== 405) throw Error('无法创建坚果云目录，HTTP ' + folder.status);
      return;
    }
    const response = await fetch(directory + side + '-v1.json', {
      method: body ? 'PUT' : 'GET', redirect: 'error', signal: AbortSignal.timeout(90000),
      headers: { authorization, 'Content-Type': 'application/json; charset=utf-8' }, body
    });
    if (!body && response.status === 404) return null;
    if (!response.ok) throw Error('坚果云 HTTP ' + response.status + '，请检查账号、应用密码和配额。');
    if (body) return;
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > limit) throw Error('坚果云文件超过 32 MiB。');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
}

function collectTags() {
  function collect(children) {
    return children.flatMap(node => {
      if (node.type === 'folder') return collect(node.children);
      const { title, tagId, relPath, body, updatedAt } = notes.readNote(node);
      return [{ title, tagId, relPath, body, updatedAt, revision: hash(body) }];
    });
  }
  return notes.tree().tags.map(({ id, name, color, children, obsidianMissing }) => {
    if (obsidianMissing) throw Error('请先恢复标签目录：' + name);
    return { id, name, color, items: collect(children) };
  });
}

async function collectProjects() {
  const result = [];
  for (const row of mobileProjects.list()) {
    const project = projects.readmeProject(row.id);
    const { content, exists, truncated } = await projects.readme(project);
    result.push({ ...row, readme: { content, exists, truncated, repoUrl: project.repoUrl } });
  }
  return result;
}

function applyChange(change, state, tags, settingsKey = stateKey) {
  const { id, seq, body, title } = change;
  if (!/^[a-f0-9]{32}$/.test(id) || !Number.isSafeInteger(seq) || seq < 1 ||
      typeof body !== 'string' || Buffer.byteLength(body) > 4 * 1024 * 1024 - 4096 ||
      typeof title !== 'string' || !title.trim() || title.trim().startsWith('.')) throw Error('手机笔记格式无效。');
  const last = state.ack[id];
  if (last && last.seq >= seq) return false;
  const { tagId, relPath, revision } = last || change;
  const tag = tags.find(t => t.id === tagId);
  if (!tag) throw Error('手机笔记的标签已移除，请恢复标签后同步：' + title);
  const toTagId = change.toTagId || tagId;
  if (!tags.some(t => t.id === toTagId)) throw Error('目标标签已移除，请恢复标签后同步：' + title);
  const existing = tag.items.find(n => n.relPath === relPath);
  let note;
  let conflict = false;
  if (existing) {
    const current = notes.readNote({ tagId, relPath });
    if (current.title === title && toTagId === tagId &&
        current.body === notes.splitFrontmatter(notes.composeNoteMarkdown(body, tag.name)).body) {
      note = current;
    } else if (hash(current.body) === revision) {
      try {
        note = notes.saveMobileNote(current, { title, toTagId, body });
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
  }
  if (!note) {
    conflict = Boolean(revision);
    const name = conflict ? title.slice(0, 66) + '（手机冲突 ' + id.slice(0, 8) + '）' : title;
    note = notes.createNote({ tagId: toTagId, title: name, body }).note;
  }
  state.ack[id] = { seq, tagId: note.tagId, relPath: note.relPath, revision: hash(note.body), conflict };
  store.setSetting(settingsKey, state);
  return true;
}

async function synchronize(account, dav, initialize = false, options = {}) {
  const settingsKey = options.stateKey || stateKey;
  const planKey = options.planKey || 'nutstore.planAck';
  const statusKey = options.statusKey || 'nutstore.status';
  const lock = new DatabaseSync(path.join(config.dataDir, options.lockFile || 'nutstore-lock.db'));
  try {
    lock.exec('BEGIN IMMEDIATE');
    const accountHash = hash(account.trim().toLowerCase());
    let state = store.getSetting(settingsKey);
    if (state && state.accountHash !== accountHash) throw Error('当前工作台已绑定其他同步账户或仓库。');
    const remote = await dav('desktop');
    if (!state) {
      if (remote !== null) throw Error('云端已有其他工作台的数据，已停止。');
      if (!initialize) throw Error('首次上传需要确认同步项目、README 和全部标签笔记。');
      state = { workspace: randomUUID(), accountHash, ack: {} };
    }
    if (remote !== null && remote?.workspace !== state.workspace) throw Error('云端工作台标识不匹配。');
    if (remote === null) await dav('init');
    const phone = await dav('phone');
    if (phone !== null && (phone?.workspace !== state.workspace || !Array.isArray(phone.changes))) {
      throw Error('手机同步文件不匹配，请核对云端文件。');
    }
    const aliases = new Map();
    for (const tag of phone?.newTags || []) {
      const known = notes.tree().tags;
      if (known.some(t => t.id === tag.id)) continue;
      const same = known.find(t => t.name.toLowerCase() === tag.name.toLowerCase());
      if (same) aliases.set(tag.id, same.id);
      else notes.addMobileTag(tag);
    }
    const tags = collectTags();
    store.setSetting(settingsKey, state);
    let applied = 0;
    const conflicts = [];
    for (const input of phone?.changes || []) {
      const change = { ...input, tagId: aliases.get(input.tagId) || input.tagId,
        toTagId: aliases.get(input.toTagId) || input.toTagId };
      if (applyChange(change, state, tags, settingsKey)) applied++;
      const ack = state.ack[change.id];
      if (ack.conflict) conflicts.push(ack.relPath);
    }
    const plans = mobileProjects.applyPlans(phone?.planChanges ?? [], planKey);
    const snapshot = { workspace: state.workspace, mobileSchema: 2, ack: state.ack, planAck: plans.ack, tags: applied ? collectTags() : tags,
      projects: await collectProjects() };
    if (JSON.stringify(snapshot) !== JSON.stringify(remote)) await dav('desktop', snapshot);
    const status = { at: new Date().toISOString(), applied, plans: plans.applied, planConflicts: plans.conflicts,
      conflicts, projects: snapshot.projects.length,
      notes: snapshot.tags.reduce((total, tag) => total + tag.items.length, 0) };
    store.setSetting(statusKey, status);
    return status;
  } finally {
    lock.close();
  }
}

module.exports = { client, synchronize };
if (require.main === module) {
  const account = process.env.ZIAN_NUTSTORE_ACCOUNT?.trim();
  const password = process.env.ZIAN_NUTSTORE_PASSWORD;
  delete process.env.ZIAN_NUTSTORE_PASSWORD;
  async function run() {
    const command = process.argv[2];
    if (command === 'status') return store.getSetting('nutstore.status', { at: null });
    if (!['sync', 'init'].includes(command)) throw Error('使用 init、sync 或 status。');
    return synchronize(account, client(account, password), command === 'init');
  }
  run().then(result => console.log(JSON.stringify(result))).catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
