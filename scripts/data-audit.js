'use strict';

/**
 * 数据溯源报告：区分「真实探究产出」与「测试残留」，用于清理前核对。
 *   node scripts/data-audit.js
 */

const fs = require('node:fs');
const path = require('node:path');
const store = require('../src/store');
const { config } = require('../src/config');

const B = (n) => (n < 1024 ? `${n}B` : n < 1048576 ? `${(n / 1024).toFixed(1)}KB` : `${(n / 1048576).toFixed(2)}MB`);

console.log('='.repeat(78));
console.log('1. 数据实际落盘位置');
console.log('='.repeat(78));
for (const f of ['data/zian.db', 'data/zian.db-wal', 'data/zian.db-shm']) {
  if (fs.existsSync(f)) console.log(`  ${f.padEnd(22)} ${B(fs.statSync(f).size).padStart(9)}   ${fs.statSync(f).mtime.toISOString()}`);
}
console.log(`  ${'data/experiments/'.padEnd(22)} ${String(fs.readdirSync(config.experimentsDir).length).padStart(9)} 个目录`);
console.log(`  ${'data/logs/'.padEnd(22)} ${String(fs.readdirSync(path.join(config.dataDir, 'logs')).length).padStart(9)} 个文件`);

console.log('\n' + '='.repeat(78));
console.log('2. 数据库各表行数（全部是真实 SQLite 行，无内存模拟）');
console.log('='.repeat(78));
for (const t of ['ideas', 'runs', 'attempts', 'steps', 'sources', 'failures', 'events', 'settings']) {
  console.log(`  ${t.padEnd(12)} ${String(store.db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c).padStart(7)}`);
}

console.log('\n' + '='.repeat(78));
console.log('3. 任务批次（trigger 字段可用于区分来源）');
console.log('='.repeat(78));
for (const r of store.listRuns(20)) {
  const stats = (() => { try { return JSON.parse(r.stats || '{}'); } catch { return {}; } })();
  console.log(`  #${r.id} [${r.status}] trigger=${r.trigger.padEnd(16)} 想法=${stats.ideas ?? '-'} 来源=${stats.sources ?? '-'} 实验=${stats.experiments ?? '-'}`);
}

console.log('\n' + '='.repeat(78));
console.log('4. 探究轮次逐条溯源');
console.log('='.repeat(78));
for (const a of store.db.prepare(`
  SELECT a.id, a.idea_id, a.seq, a.status, a.duration_ms, i.title
  FROM attempts a JOIN ideas i ON i.id = a.idea_id ORDER BY a.id`).all()) {
  const steps = store.listSteps(a.id);
  const srcs = store.listSources(a.id);
  const runs = steps.filter((s) => s.type === 'run');
  console.log(`  轮次 #${a.id} 想法#${a.idea_id} 第${a.seq}轮 [${a.status}] ${Math.round(a.duration_ms / 1000)}s`);
  console.log(`     标题: ${a.title.slice(0, 60)}`);
  console.log(`     步骤 ${steps.length} · 来源 ${srcs.length}(精读 ${srcs.filter((s) => s.fetched).length}) · 实验 ${runs.length}`);
  console.log(`     → ${runs.length ? '真实执行过代码' : '未执行代码（可能未跑完）'}`);
}

console.log('\n' + '='.repeat(78));
console.log('5. 实验目录逐目录溯源');
console.log('='.repeat(78));
/**
 * 两类目录：
 *  - attempt-<轮次id>-<时间戳>：由旧的 executor 沙箱按轮次创建
 *  - 其他名字：由 CodeBuddy 会话自己在工作目录里创建的（agent 的真实产物）
 * 判断真实/残留的依据是「能否归属到一个存在的轮次」；attempt-0-* 是测试脚本写的，必然残留。
 */
const dirs = fs.readdirSync(config.experimentsDir);
for (const d of dirs) {
  const full = path.join(config.experimentsDir, d);
  if (!fs.statSync(full).isDirectory()) continue;
  const m = d.match(/^attempt-(\d+)-/);
  const attemptId = m ? Number(m[1]) : null;
  const attempt = attemptId ? store.getAttempt(attemptId) : null;
  const files = [];
  const walk = (p, rel = '') => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(p, e.name), `${rel}${e.name}/`);
      else files.push({ path: `${rel}${e.name}`, size: fs.statSync(path.join(p, e.name)).size });
    }
  };
  walk(full);

  const isTestResidue = d.startsWith('attempt-0-');
  const kind = isTestResidue
    ? '测试残留'
    : attempt
      ? '真实探究（有归属轮次）'
      : '会话产物（CodeBuddy 自己创建的工作目录）';

  console.log(`  [${kind}]  ${d}`);
  console.log(`     归属轮次: ${attempt ? `#${attempt.id}（想法 #${attempt.idea_id}，状态 ${attempt.status}）` : isTestResidue ? '无（测试脚本写入）' : '无（由会话直接创建，不挂在轮次上）'}`);
  console.log(`     文件: ${files.map((f) => `${f.path}(${B(f.size)})`).join(', ') || '(空)'}`);
}

console.log('\n' + '='.repeat(78));
console.log('6. 清理建议');
console.log('='.repeat(78));
const testResidue = dirs.filter((d) => d.startsWith('attempt-0-'));
const sessionArtifacts = dirs.filter((d) => {
  const m = d.match(/^attempt-(\d+)-/);
  return !d.startsWith('attempt-0-') && (!m || !store.getAttempt(Number(m[1])));
});
console.log(`  测试残留（可删）: ${testResidue.length} 个  ${testResidue.join(', ') || '(无)'}`);
console.log(`  agent 真实产物（建议保留）: ${sessionArtifacts.length} 个  ${sessionArtifacts.join(', ') || '(无)'}`);
console.log(`  测试批次: ${store.listRuns(50).filter((r) => ['acceptance', 'smoke', 'test', 'workbuddy-probe', 'session-demo', 'heal-test'].some((t) => r.trigger.startsWith(t))).map((r) => `#${r.id}(${r.trigger})`).join(', ') || '(无)'}`);
console.log(`  真实保留: ${store.listRuns(50).filter((r) => r.trigger === 'workbuddy-daily' || r.trigger === 'manual').map((r) => `#${r.id}(${r.trigger})`).join(', ') || '(无)'}`);
console.log(`  会话文件: ${sessions.listProjectSessions().sessions.map((s) => `${s.sessionId}(${B(s.bytes)})`).join(', ') || '(无)'}`);
