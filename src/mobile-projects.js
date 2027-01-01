'use strict';

const { createHash } = require('node:crypto');
const { db, getSetting, setSetting } = require('./store');
const projects = require('./projects');

function projectKey(project) {
  return createHash('sha256').update(JSON.stringify([project.id, project.location, project.title])).digest('hex');
}

function list() {
  return projects.list().projects.map(project => {
    const { id, title, body, displayVersion, plans, history, release, gitSyncState, category } = project;
    return {
      id, title, body, version: displayVersion, projectKey: projectKey(project), category,
      github: projects.readmeProject(id)?.repoUrl || '', release, gitSyncState,
      history: history.map(({ source, version, stamp }) => ({ source, version, stamp })),
      plans: plans.map(({ id, stamp, body, done }) => ({ id, stamp, body, done: Boolean(done) })),
      pending: plans.filter(p => !p.done).map(p => p.body)
    };
  });
}

// Acknowledgements and plan mutations commit together. Retries set the requested state, never toggle.
function applyPlans(changes, key) {
  if (!Array.isArray(changes)) throw Error('待办同步数据有误');
  db.exec('BEGIN IMMEDIATE');
  try {
    const ack = getSetting(key, {});
    let applied = 0;
    const conflicts = [];
    function conflict(change, reason) {
      if (key === 'mobile.planAck') throw Error(reason);
      conflicts.push(reason);
      ack[change.id] = { seq: change.seq, reason };
    }
    for (const change of changes) {
      const { id, seq, projectId, projectKey: expected, body, done, planId, stamp } = change;
      if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) || !Number.isSafeInteger(seq) || seq < 1 ||
          !Number.isSafeInteger(projectId) || typeof done !== 'boolean' || typeof body !== 'string' ||
          !body.trim() || body.length > 10000) throw Error('待办内容或标识无效');
      const last = ack[id];
      if (last && last.seq >= seq) continue;
      const project = db.prepare('SELECT id,location,title FROM projects WHERE id=?').get(projectId);
      if (!project || projectKey(project) !== expected) {
        conflict(change, '项目已变更，待办未写入');
        continue;
      }
      let taskId = last?.planId ?? planId;
      let created = last?.stamp ?? stamp;
      if (taskId == null) {
        created = Date.now();
        taskId = db.prepare('INSERT INTO plans(project,body,done,stamp) VALUES(?,?,?,?)')
          .run(projectId, body, +done, created).lastInsertRowid;
      } else {
        const result = db.prepare('UPDATE plans SET done=? WHERE project=? AND id=? AND body=? AND stamp IS ?')
          .run(+done, projectId, taskId, body, created);
        if (!result.changes) {
          conflict(change, '待办已移除或变更，无法更新');
          continue;
        }
      }
      ack[id] = { seq, planId: taskId, stamp: created };
      applied++;
    }
    if (applied || conflicts.length) setSetting(key, ack);
    db.exec('COMMIT');
    return { ack, applied, conflicts };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { list, applyPlans };
