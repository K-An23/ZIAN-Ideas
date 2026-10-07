'use strict';

/** 清理进程被终止后残留的 running 批次与轮次。 */

const store = require('../src/store');

const run = store.activeRun();
if (run) {
  console.log(`清理残留批次 #${run.id}（${run.trigger}）`);
  store.finishRun(run.id, { status: 'interrupted', summary: '进程被终止，任务未完成' });
} else {
  console.log('无残留批次');
}

const stale = store.db.prepare("SELECT id, idea_id, seq FROM attempts WHERE status = 'running'").all();
for (const a of stale) {
  console.log(`清理残留轮次 #${a.id}（想法 #${a.idea_id} 第 ${a.seq} 轮）`);
  store.finishAttempt(a.id, { status: 'error', conclusion: '进程被终止，本轮未完成（无结论）' });
  store.addFailure({
    attempt_id: a.id,
    idea_id: a.idea_id,
    reason: '探究进程被终止，本轮未产出结论',
    root_cause: '服务进程在探究过程中退出（重启或被杀），会话未跑到输出结论 JSON 的阶段。',
    category: 'technical-blocker',
    blockers: '进程被中断',
    next_steps: '重新运行该想法，会 --resume 续接同一会话继续推进。',
  });
  store.updateIdea(a.idea_id, { status: 'blocked' });
}
if (!stale.length) console.log('无残留轮次');

console.log(`\n剩余 running 轮次: ${store.db.prepare("SELECT COUNT(*) AS c FROM attempts WHERE status = 'running'").get().c}`);
console.log(`剩余 running 批次: ${store.db.prepare("SELECT COUNT(*) AS c FROM runs WHERE status = 'running'").get().c}`);
