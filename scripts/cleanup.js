'use strict';

/**
 * Remove test-only runs (and everything derived from them) plus throwaway
 * probe files the agent used to check the sandbox, leaving real research
 * history intact.
 *
 *   node scripts/cleanup.js            # dry run, shows what would go
 *   node scripts/cleanup.js --apply
 */

const fs = require('node:fs');
const path = require('node:path');
const store = require('../src/store');
const { config } = require('../src/config');

const apply = process.argv.includes('--apply');
const TEST_TRIGGERS = ['acceptance', 'workbuddy-probe', 'workbuddy-probe2', 'smoke', 'test'];

const runs = store.listRuns(100).filter((r) => TEST_TRIGGERS.includes(r.trigger));
console.log(`测试批次: ${runs.length ? runs.map((r) => `#${r.id}(${r.trigger})`).join(', ') : '(无)'}`);

let attempts = [];
for (const r of runs) {
  attempts.push(...store.db.prepare('SELECT * FROM attempts WHERE run_id = ?').all(r.id));
}
console.log(`关联探究轮次: ${attempts.length ? attempts.map((a) => `#${a.id}(idea ${a.idea_id})`).join(', ') : '(无)'}`);

// 只清理没有任何产物的小探针文件，真正的实验代码保留
const probeFiles = [];
for (const dir of fs.existsSync(config.experimentsDir) ? fs.readdirSync(config.experimentsDir) : []) {
  const full = path.join(config.experimentsDir, dir);
  if (!fs.statSync(full).isDirectory()) continue;
  for (const f of fs.readdirSync(full)) {
    if (f !== 'probe.js') continue;
    const size = fs.statSync(path.join(full, f)).size;
    if (size < 500) probeFiles.push({ dir, file: f, size });
  }
}
console.log(`可删除的探针文件: ${probeFiles.length ? probeFiles.map((p) => `${p.dir}/${p.file}(${p.size}B)`).join(', ') : '(无)'}`);

if (!apply) {
  console.log('\n这是预演。加 --apply 真正执行删除。');
  process.exit(0);
}

const del = (sql, ...p) => store.db.prepare(sql).run(...p);
let removed = { events: 0, sources: 0, steps: 0, failures: 0, attempts: 0, runs: 0 };

for (const a of attempts) {
  removed.events += del('DELETE FROM events WHERE attempt_id = ?', a.id).changes;
  removed.sources += del('DELETE FROM sources WHERE attempt_id = ?', a.id).changes;
  removed.steps += del('DELETE FROM steps WHERE attempt_id = ?', a.id).changes;
  removed.failures += del('DELETE FROM failures WHERE attempt_id = ?', a.id).changes;
  removed.attempts += del('DELETE FROM attempts WHERE id = ?', a.id).changes;
  // 清掉这些轮次留下的实验目录
  for (const dir of fs.readdirSync(config.experimentsDir)) {
    if (dir.startsWith(`attempt-${a.id}-`)) fs.rmSync(path.join(config.experimentsDir, dir), { recursive: true, force: true });
  }
}
for (const r of runs) {
  removed.events += del('DELETE FROM events WHERE run_id = ?', r.id).changes;
  removed.runs += del('DELETE FROM runs WHERE id = ?', r.id).changes;
}

// 轮次被删掉后，重算每个想法的计数，避免统计与实际不符
for (const idea of store.listIdeas()) {
  const row = store.db.prepare('SELECT COUNT(*) AS n, MAX(started_at) AS last FROM attempts WHERE idea_id = ?').get(idea.id);
  const status = idea.status === 'solved' ? 'solved' : row.n > 0 ? 'exploring' : 'open';
  store.db.prepare('UPDATE ideas SET attempts = ?, last_run_at = ?, status = ? WHERE id = ?')
    .run(row.n, row.last || null, status, idea.id);
}

for (const p of probeFiles) {
  fs.rmSync(path.join(config.experimentsDir, p.dir, p.file), { force: true });
}
console.log(`\n已删除: ${JSON.stringify(removed)}，探针文件 ${probeFiles.length} 个`);
console.log('剩余批次:');
for (const r of store.listRuns(10)) console.log(`  #${r.id} [${r.status}] ${r.trigger}`);
console.log('剩余轮次:');
for (const a of store.db.prepare('SELECT id, idea_id, seq, status FROM attempts').all()) console.log(`  #${a.id} idea=${a.idea_id} seq=${a.seq} [${a.status}]`);
