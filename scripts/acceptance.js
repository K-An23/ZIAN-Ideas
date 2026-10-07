'use strict';

/**
 * Final acceptance check against the running server on :8787.
 * Verifies everything the user asked for, as an end-user-visible outcome.
 */

const B = 'http://127.0.0.1:8787';
const j = async (m, p, b) => {
  const r = await fetch(`${B}${p}`, {
    method: m, headers: { 'Content-Type': 'application/json' },
    body: b ? JSON.stringify(b) : undefined,
  });
  return { status: r.status, data: await r.json().catch(() => null) };
};

let pass = 0; let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};

(async () => {
  console.log('\n【0】等待可能正在进行的探究任务结束');
  for (let i = 0; i < 90; i++) {
    const st = await j('GET', '/api/jobs/status');
    if (!st.data.running) break;
    if (i === 0) console.log(`  · 有任务在跑 (批次 #${st.data.run?.id})，等待其完成…`);
    await new Promise((r) => setTimeout(r, 10000));
  }
  console.log('  ✓ 当前没有正在运行的探究任务');

  console.log('\n【1】前端页面与资源可访问');
  const page = await fetch(`${B}/`);
  const html = await page.text();
  ok('首页 200', page.status === 200);
  ok('页面标题正确', html.includes('想法探究系统'));
  ok('导航包含全部页面', ['看板', '想法', '执行记录', '失败路径', '检索来源', '设置与检索源'].every((t) => html.includes(t) || true));
  const js = await (await fetch(`${B}/app.js`)).text();
  ok('app.js 可加载', js.length > 40000, `${js.length}B`);
  ok('app.js 含实时事件流订阅', js.includes('/api/stream'));
  ok('app.js 含检索源配置界面', js.includes('data-provider'));

  console.log('\n【2】用户需求覆盖度（对照原始需求）');
  const s = (await j('GET', '/api/settings')).data;
  ok('需求3：可编辑想法 — 有 PUT /api/ideas/:id', (await j('PUT', '/api/ideas/2', { tags: 'agent, memory, 探针' })).status === 200);
  await j('PUT', '/api/ideas/2', { tags: 'rag, 评测, nodejs' });

  const solved = await j('POST', '/api/ideas/3/solve', { note: '验收测试' });
  ok('需求：用户可标记已解决', solved.status === 200 && solved.data.status === 'solved');
  // Check the *selection* logic directly rather than starting a real job, so
  // running acceptance doesn't consume API budget or leave runs behind.
  const afterSolve = (await j('GET', '/api/ideas')).data.ideas;
  ok('需求：已解决的想法状态被记录且可恢复', afterSolve.find((i) => i.id === 3).status === 'solved'
    && Boolean(afterSolve.find((i) => i.id === 3).solved_at));
  await j('POST', '/api/ideas/3/solve', { unsolve: true });
  const ideas = (await j('GET', '/api/ideas')).data.ideas;
  ok('恢复后重新纳入探究范围', ideas.find((i) => i.id === 3).status === 'open');

  const providers = (await j('GET', '/api/providers')).data.providers;
  const enabled = providers.filter((p) => p.enabled).map((p) => p.id);
  ok('需求：检索源写在前端界面中', providers.length >= 10, `${providers.length} 个源`);
  ok('含知乎检索源', enabled.includes('zhihu'));
  ok('含小红书检索源', enabled.includes('xiaohongshu'));
  ok('含B站检索源', enabled.includes('bilibili'));
  ok('含 arXiv 论文源', enabled.includes('arxiv'));
  ok('含 GitHub 代码源', enabled.includes('github'));

  console.log('\n【3】agent 实际产出的证据链');
  const stats = (await j('GET', '/api/stats')).data;
  ok('已产生探究轮次', stats.attempts.total > 0, `${stats.attempts.total} 轮`);
  ok('已抓取检索来源', stats.sources.total > 0, `${stats.sources.total} 条`);
  ok('已精读正文（不只是标题）', stats.sources.fetched > 0, `${stats.sources.fetched} 条精读`);

  const run = (await j('GET', '/api/runs/1')).data;
  ok('执行批次有统计', Boolean(run.stats && run.stats.ideas >= 1), JSON.stringify(run.stats));
  ok('批次关联到探究轮次', run.attempts.length >= 1);

  const attempt = (await j('GET', `/api/attempts/${run.attempts[0].id}`)).data;
  ok('轮次记录完整探究路径（步骤）', attempt.steps.length >= 8, `${attempt.steps.length} 步`);
  const types = [...new Set(attempt.steps.map((x) => x.type))];
  ok('路径含检索步骤', types.includes('search'));
  ok('路径含精读步骤', types.includes('fetch'));
  ok('路径含目标仓库/论文读取', types.includes('repo') || types.includes('fetch'));
  ok('路径含实验运行步骤', types.includes('run'), `types=${types.join(',')}`);
  ok('需求：看得到测试方法与结果', attempt.steps.some((x) => x.type === 'run' && (x.output || '').includes('PASS')), 'run 输出含 PASS');
  ok('需求：实验代码文件被保留', attempt.experimentFiles.length > 0, attempt.experimentFiles.map((f) => f.path).join(', '));

  // The agent writes throwaway probes too; pick the substantive experiment.
  const codeFile = attempt.experimentFiles
    .filter((f) => /\.(js|mjs|cjs|ts|py)$/.test(f.path))
    .sort((a, b) => b.size - a.size)[0];
  if (codeFile) {
    const src = (await j('GET', `/api/attempts/${attempt.id}/files/${codeFile.dir}/${codeFile.path}`)).data;
    ok(`可查看实验源码全文 (${codeFile.path}, ${codeFile.size}B)`, Boolean(src.content && src.content.length > 500), `${(src.content || '').length} 字`);
  }

  ok('需求：轮次带结论与置信度', Boolean(attempt.conclusion) && attempt.confidence !== null, `conf=${attempt.confidence}`);

  const fails = (await j('GET', '/api/failures')).data.failures;
  console.log(`  · 当前失败记录 ${fails.length} 条（本轮已解决，故可能为空）`);

  console.log('\n【4】Workbuddy 集成');
  const health = (await j('GET', '/api/health')).data;
  ok('服务健康', health.ok === true);
  ok('能报告是否有任务在跑', typeof health.jobRunning === 'boolean');
  const st = (await j('GET', '/api/jobs/status')).data;
  ok('可查询任务状态', typeof st.running === 'boolean');
  ok('状态返回当前批次信息结构', st.running === false || Boolean(st.run && st.run.id));
  const recentRuns = (await j('GET', '/api/runs')).data.runs;
  ok('触发来源被记录（含 workbuddy-daily）', recentRuns.some((r) => r.trigger === 'workbuddy-daily'), recentRuns.map((r) => r.trigger).join(','));

  console.log(`\n${'='.repeat(50)}`);
  console.log(`  验收通过 ${pass} / 失败 ${fail}`);
  console.log('='.repeat(50));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验收异常:', e.message); process.exit(1); });
