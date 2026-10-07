'use strict';

/** Inspect the evidence chain produced by a real run. */

const store = require('../src/store');
const artifacts = require('../src/artifacts');
const { systemStats } = store;

const stats = systemStats();
console.log('=== 系统统计 ===');
console.log(`想法: 共 ${stats.ideas.total} (未开始 ${stats.ideas.open}, 探究中 ${stats.ideas.exploring}, 未解决 ${stats.ideas.blocked}, 已解决 ${stats.ideas.solved})`);
console.log(`轮次: ${stats.attempts.total}   任务: ${stats.runs.total}   失败记录: ${stats.failures.total}`);
console.log(`来源: ${stats.sources.total} 条，其中精读 ${stats.sources.fetched} 条   实验目录: ${stats.experimentCount}`);

for (const idea of store.listIdeas()) {
  console.log(`\n${'='.repeat(70)}`);
  console.log(`想法 #${idea.id} [${idea.status}] ${idea.title}`);
  console.log(`优先级 ${idea.priority} | 已探究 ${idea.attempts} 轮 | 更新于 ${idea.updated_at}`);
  if (idea.solved_note) console.log(`解决说明: ${idea.solved_note}`);

  for (const a of store.listAttempts(idea.id)) {
    const steps = store.listSteps(a.id);
    const srcs = store.listSources(a.id);
    const dirs = artifacts.experimentDirsFor(a.id);
    console.log(`\n  ── 第 ${a.seq} 轮 [${a.status}] 用时 ${Math.round(a.duration_ms / 1000)}s ──`);
    console.log(`  置信度: ${a.confidence ?? '—'}`);
    if (a.hypothesis) console.log(`  假设: ${a.hypothesis.slice(0, 300)}`);
    if (a.approach) console.log(`  方法: ${a.approach.slice(0, 400)}`);
    console.log(`  结论: ${(a.conclusion || '').slice(0, 900)}`);

    console.log(`\n  探究路径 (${steps.length} 步):`);
    for (const s of steps) {
      console.log(`    [${String(s.idx).padStart(2)}] ${s.type.padEnd(10)} ${String(s.status).padEnd(8)} ${String(s.duration_ms).padStart(6)}ms  ${s.title.slice(0, 95)}`);
    }

    console.log(`\n  来源 (${srcs.length} 条, 精读 ${srcs.filter((s) => s.fetched).length}):`);
    const byProvider = {};
    for (const s of srcs) byProvider[s.provider] = (byProvider[s.provider] || 0) + 1;
    console.log(`    来源站分布: ${Object.entries(byProvider).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join(', ')}`);
    for (const s of srcs.filter((x) => x.fetched).slice(0, 10)) {
      console.log(`    ★ [${s.provider}/${s.kind}] ${(s.title || s.url).slice(0, 80)}  (正文 ${(s.content || '').length} 字)`);
    }

    const fails = store.listFailures(idea.id).filter((f) => f.attempt_id === a.id);
    if (fails.length) {
      console.log(`\n  失败记录 (${fails.length}):`);
      for (const f of fails) {
        console.log(`    [${f.category}] ${f.reason}`);
        console.log(`      根因: ${f.root_cause.slice(0, 300)}`);
        if (f.blockers) console.log(`      阻塞: ${f.blockers.slice(0, 250)}`);
        if (f.next_steps) console.log(`      下一步: ${f.next_steps.slice(0, 250)}`);
      }
    }

    if (dirs.length) {
      console.log(`\n  实验产物:`);
      for (const d of dirs) {
        console.log(`    目录 ${d.dir}: ${d.files.map((f) => `${f.path} (${f.size}B)`).join(', ')}`);
      }
      const runs = steps.filter((s) => s.type === 'run');
      for (const s of runs) {
        let cmd = '';
        try { cmd = JSON.parse(s.input || '{}').command || ''; } catch { /* ignore */ }
        console.log(`    $ ${cmd} → ${s.status} (${s.duration_ms}ms)`);
        const out = String(s.output || '');
        console.log(`      ${out.slice(0, 700).replace(/\n/g, '\n      ')}`);
      }
    }
  }
}
