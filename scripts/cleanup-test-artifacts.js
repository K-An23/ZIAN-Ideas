'use strict';

/** 清理本轮测试留下的痕迹（默认 --dry-run 仅预览，需显式 --apply 才会执行删除）。 */

const store = require('../src/store');

const APPLY = process.argv.includes('--apply') || process.argv.includes('--yes');
const TEST_TRIGGERS = ['heal-test', 'session-demo', 'session-demo2', 'acceptance', 'smoke', 'test', 'workbuddy-probe'];

if (!APPLY) {
  console.log('[DRY-RUN] 当前为预览模式，不会删除或修改任何记录。确认无误后请加 --apply 执行。');
}

// 1) 测试批次 + 其轮次
const runs = store.listRuns(100).filter((r) => TEST_TRIGGERS.some((t) => r.trigger.startsWith(t)));
for (const r of runs) {
  const attempts = store.db.prepare('SELECT id FROM attempts WHERE run_id = ?').all(r.id);
  for (const a of attempts) {
    if (APPLY) {
      store.db.prepare('DELETE FROM failures WHERE attempt_id = ?').run(a.id);
      store.db.prepare('DELETE FROM steps WHERE attempt_id = ?').run(a.id);
      store.db.prepare('DELETE FROM sources WHERE attempt_id = ?').run(a.id);
      store.db.prepare('DELETE FROM attempts WHERE id = ?').run(a.id);
    }
    console.log(`  ${APPLY ? '删除' : '拟删除'}轮次 #${a.id}（批次 #${r.id} ${r.trigger}）`);
  }
  if (APPLY) {
    store.db.prepare('DELETE FROM events WHERE run_id = ?').run(r.id);
    store.db.prepare('DELETE FROM runs WHERE id = ?').run(r.id);
  }
  console.log(`  ${APPLY ? '删除' : '拟删除'}批次 #${r.id}（${r.trigger}）`);
}

// 2) 自愈测试造的轮次（seq=99）
for (const a of store.db.prepare('SELECT id, idea_id FROM attempts WHERE seq = 99').all()) {
  if (APPLY) {
    store.db.prepare('DELETE FROM failures WHERE attempt_id = ?').run(a.id);
    store.db.prepare('DELETE FROM steps WHERE attempt_id = ?').run(a.id);
    store.db.prepare('DELETE FROM attempts WHERE id = ?').run(a.id);
  }
  console.log(`  ${APPLY ? '删除' : '拟删除'}自愈测试轮次 #${a.id}`);
}

// 3) 测试想法
for (const i of store.listIdeas()) {
  if (i.tags && /self-test|probe|test/.test(i.tags)) {
    if (APPLY) store.deleteIdea(i.id);
    console.log(`  ${APPLY ? '删除' : '拟删除'}测试想法 #${i.id}`);
  }
}

// 4) 重算每个想法的计数与状态，避免与实际轮次不符
if (APPLY) {
  for (const idea of store.listIdeas()) {
    const row = store.db.prepare('SELECT COUNT(*) AS n, MAX(started_at) AS last FROM attempts WHERE idea_id = ?').get(idea.id);
    const hasRunning = store.db.prepare("SELECT COUNT(*) AS c FROM attempts WHERE idea_id = ? AND status = 'running'").get(idea.id).c;
    let status = idea.status;
    if (status !== 'solved' && !hasRunning) status = row.n > 0 ? (status === 'blocked' ? 'blocked' : 'exploring') : 'open';
    store.db.prepare('UPDATE ideas SET attempts = ?, last_run_at = ?, status = ? WHERE id = ?')
      .run(row.n, row.last || null, status, idea.id);
  }
}

console.log(`\n=== ${APPLY ? '清理后' : '当前（未修改）'} ===`);
const st = store.systemStats();
console.log(`想法 ${st.ideas.total} · 轮次 ${st.attempts.total} · 来源 ${st.sources.total} · 失败 ${st.failures.total}`);
for (const i of store.listIdeas()) console.log(`  #${i.id} [${i.status}] attempts=${i.attempts} ${i.title.slice(0, 42)}`);
console.log('批次:');
for (const r of store.listRuns(10)) console.log(`  #${r.id} [${r.status}] ${r.trigger}`);
