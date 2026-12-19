'use strict';

/**
 * Server smoke test: boots the real HTTP server on a test port against a
 * temporary database and exercises every API route the frontend depends on.
 *
 *   node scripts/smoke.js
 */

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

// Hermetic run: own database AND own experiments directory, so leftover state
// from real runs can never affect the assertions.
const TMP = path.join(os.tmpdir(), `zian-smoke-${Date.now()}`);
process.env.ZIAN_DB = path.join(TMP, 'zian.db');
process.env.ZIAN_EXPERIMENTS_DIR = path.join(TMP, 'experiments');
process.env.ZIAN_PORT = '8799';
fs.mkdirSync(process.env.ZIAN_EXPERIMENTS_DIR, { recursive: true });

const { server } = require('../src/server');
const store = require('../src/store');

const BASE = 'http://127.0.0.1:8799';
let pass = 0;
let fail = 0;

function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${detail ? `— ${detail}` : ''}`); }
}

async function req(method, p, body) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 200) }; }
  return { status: res.status, data, headers: res.headers };
}

(async () => {
  await new Promise((resolve) => server.listen(8799, '127.0.0.1', resolve));
  console.log(`\n服务已启动于 ${BASE}\n`);

  try {
    console.log('[1] 健康检查与静态资源');
    const health = await req('GET', '/api/health');
    check('GET /api/health 返回 ok', health.status === 200 && health.data.ok === true, JSON.stringify(health.data));
    check('报告探究引擎状态', typeof health.data.engineReady === 'boolean' && typeof health.data.engine === 'string',
      JSON.stringify({ engine: health.data.engine, ready: health.data.engineReady }));
    check('已移除直连 LLM（不再暴露 model / API key）', health.data.hasApiKey === undefined && health.data.model === undefined);
    check('无 "运行中" 任务', health.data.jobRunning === false);

    for (const f of ['/', '/app.js', '/app.css']) {
      const r = await fetch(`${BASE}${f}`);
      check(`GET ${f} -> 200`, r.status === 200, `got ${r.status}`);
    }
    const html = await (await fetch(`${BASE}/`)).text();
    check('index.html 含挂载点', html.includes('id="view"') && html.includes('/desk.js'));
    const js = await (await fetch(`${BASE}/app.js`)).text();
    check('app.js 能取到且非空', js.length > 5000, `${js.length} bytes`);

    console.log('\n[2] 想法 CRUD');
    const created = await req('POST', '/api/ideas', { title: '冒烟测试想法', body: '用于验证接口', tags: 'test', priority: 1 });
    check('POST /api/ideas 创建成功', created.status === 201 && created.data.id > 0, JSON.stringify(created.data));
    const id = created.data.id;

    const badCreate = await req('POST', '/api/ideas', { body: '没有标题' });
    check('空标题被拒绝 (400)', badCreate.status === 400);

    const list = await req('GET', '/api/ideas');
    check('GET /api/ideas 返回列表', list.status === 200 && Array.isArray(list.data.ideas) && list.data.ideas.length === 1);
    check('列表项带 lastAttempt/openFailures 字段', 'lastAttempt' in list.data.ideas[0] && 'openFailures' in list.data.ideas[0]);

    const updated = await req('PUT', `/api/ideas/${id}`, { title: '改过的标题', body: '改过的正文' });
    check('PUT /api/ideas/:id 更新成功', updated.status === 200 && updated.data.title === '改过的标题');

    const badStatus = await req('PUT', `/api/ideas/${id}`, { status: 'nonsense' });
    check('非法 status 被拒绝 (400)', badStatus.status === 400);

    const solved = await req('POST', `/api/ideas/${id}/solve`, { note: '测试解决' });
    check('标记已解决', solved.status === 200 && solved.data.status === 'solved' && solved.data.solved_at);
    check('已解决时记录 note', solved.data.solved_note === '测试解决');

    const unsolved = await req('POST', `/api/ideas/${id}/solve`, { unsolve: true });
    check('可恢复为未解决', unsolved.data.status === 'open' && !unsolved.data.solved_at);

    console.log('\n[3] 已解决的想法不再被选中');
    await req('POST', `/api/ideas/${id}/solve`, {});
    check('已解决想法被排除在候选之外', store.pickIdeasForRun(10).every((i) => i.id !== id));
    await req('POST', `/api/ideas/${id}/solve`, { unsolve: true });
    check('恢复后重新进入候选', store.pickIdeasForRun(10).some((i) => i.id === id));

    console.log('\n[4] 检索源与设置');
    const providers = await req('GET', '/api/providers');
    check('GET /api/providers 返回检索源目录', providers.status === 200 && providers.data.providers.length >= 10,
      `${providers.data.providers?.length} 个`);
    check('检索源带 enabled 标记', providers.data.providers.every((p) => typeof p.enabled === 'boolean'));
    check('包含知乎/B站/arXiv/GitHub', ['zhihu', 'bilibili', 'arxiv', 'github'].every((k) => providers.data.providers.some((p) => p.id === k)));

    const settings = await req('GET', '/api/settings');
    check('GET /api/settings 返回参数与引擎状态', settings.status === 200
      && typeof settings.data.engineReady === 'boolean'
      && typeof settings.data.maxIdeasPerRun === 'number', JSON.stringify(Object.keys(settings.data || {})));

    const putSettings = await req('PUT', '/api/settings', {
      sources: { sogou: { enabled: true }, bilibili: { enabled: false } },
      maxStepsPerIdea: 12,
    });
    check('PUT /api/settings 保存成功', putSettings.status === 200);
    check('检索源开关生效', putSettings.data.sources.sogou.enabled === true && putSettings.data.sources.bilibili.enabled === false);
    check('参数生效', putSettings.data.agent.maxStepsPerIdea === 12);
    const reread = await req('GET', '/api/settings');
    check('设置在重启后仍保留 (持久化)', reread.data.sources.bilibili.enabled === false);
    // 恢复为「不限制步数」（0 = 不限制）
    await req('PUT', '/api/settings', { sources: { bilibili: { enabled: true }, sogou: { enabled: false } }, maxStepsPerIdea: 0 });

    console.log('\n[5] 轮次/任务/失败/来源接口');
    const run = store.createRun('smoke');
    const attempt = store.createAttempt({ idea_id: id, run_id: run.id, seq: 1, question: '测试' });
    store.addStep({ attempt_id: attempt.id, idx: 1, type: 'search', title: '检索测试', output: '结果', status: 'ok', duration_ms: 100 });
    store.addStep({ attempt_id: attempt.id, idx: 2, type: 'run', title: '运行测试', output: 'PASS', status: 'ok', duration_ms: 50 });
    store.addSource({ attempt_id: attempt.id, provider: 'arxiv', kind: 'paper', title: '论文 A', url: 'https://arxiv.org/abs/1234.5678', relevance: 80, fetched: 1, content: '正文内容' });
    store.addFailure({ attempt_id: attempt.id, idea_id: id, reason: '测试原因', root_cause: '测试根因', category: 'technical-blocker', blockers: '阻塞A', next_steps: '下一步A' });
    store.finishAttempt(attempt.id, { status: 'unsolved', approach: '测试方法', conclusion: '测试结论' });
    store.finishRun(run.id, { status: 'done', summary: '测试', stats: { ideas: 1 } });

    const attemptsRes = await req('GET', `/api/ideas/${id}/attempts`);
    check('GET /api/ideas/:id/attempts', attemptsRes.status === 200 && attemptsRes.data.attempts.length === 1);
    check('轮次带路径摘要与来源数', attemptsRes.data.attempts[0].path.length === 2 && attemptsRes.data.attempts[0].sourceCount === 1);

    const ideaDetail = await req('GET', `/api/ideas/${id}`);
    check('GET /api/ideas/:id 含轮次与失败', ideaDetail.status === 200 && ideaDetail.data.attempts.length === 1 && ideaDetail.data.failures.length === 1);

    const attemptDetail = await req('GET', `/api/attempts/${attempt.id}`);
    check('GET /api/attempts/:id 含步骤+来源+失败', attemptDetail.status === 200
      && attemptDetail.data.steps.length === 2
      && attemptDetail.data.sources.length === 1
      && attemptDetail.data.failures.length === 1
      && Array.isArray(attemptDetail.data.experimentFiles), JSON.stringify(Object.keys(attemptDetail.data)).slice(0, 160));

    const runsRes = await req('GET', '/api/runs');
    check('GET /api/runs', runsRes.status === 200 && runsRes.data.runs.length === 1);

    const runDetail = await req('GET', `/api/runs/${run.id}`);
    check('GET /api/runs/:id 含轮次与统计', runDetail.status === 200 && runDetail.data.attempts.length === 1 && runDetail.data.stats.ideas === 1);

    const failuresRes = await req('GET', '/api/failures');
    check('GET /api/failures 带想法标题', failuresRes.status === 200 && failuresRes.data.failures[0].idea_title === '改过的标题');

    const sourcesRes = await req('GET', '/api/sources');
    check('GET /api/sources', sourcesRes.status === 200 && sourcesRes.data.sources.length === 1);

    const stats = await req('GET', '/api/stats');
    check('GET /api/stats 统计正确', stats.status === 200 && stats.data.ideas.total === 1 && stats.data.failures.total === 1);

    console.log('\n[6] 实验文件读取与越权防护');
    const expDir = path.join(require('../src/config').config.experimentsDir, `attempt-${attempt.id}-smoke`);
    fs.mkdirSync(expDir, { recursive: true });
    fs.writeFileSync(path.join(expDir, 'verify.js'), 'console.log("PASS");', 'utf8');
    const filesRes = await req('GET', `/api/attempts/${attempt.id}`);
    check('实验文件被识别', filesRes.data.experimentFiles.length === 1 && filesRes.data.experimentFiles[0].path === 'verify.js');
    const fileRes = await req('GET', `/api/attempts/${attempt.id}/files/attempt-${attempt.id}-smoke/verify.js`);
    check('可读取实验代码内容', fileRes.status === 200 && fileRes.data.content.includes('PASS'));
    const escapeRes = await req('GET', `/api/attempts/${attempt.id}/files/attempt-${attempt.id}-smoke/..%2F..%2F..%2Fpackage.json`);
    check('路径穿越被拒绝', escapeRes.status === 400 || escapeRes.status === 404, `got ${escapeRes.status}`);
    const missingRes = await req('GET', `/api/attempts/${attempt.id}/files/nope-${attempt.id}/x.js`);
    check('不存在的实验目录返回 404', missingRes.status === 404);

    console.log('\n[6b] 轮次证据：来源与产物（只读解析会话）');
    const evIdea = await req('GET', `/api/ideas/${id}/evidence`);
    check('GET /api/ideas/:id/evidence 按轮次返回', evIdea.status === 200
      && evIdea.data.rounds.length === 1
      && Array.isArray(evIdea.data.rounds[0].sources)
      && Array.isArray(evIdea.data.rounds[0].artifacts), JSON.stringify(evIdea.data).slice(0, 160));
    check('会话不存在时明确标注归属方式', evIdea.data.rounds[0].attribution === 'no-session'
      && evIdea.data.rounds[0].notes.length > 0, evIdea.data.rounds[0].attribution);
    check('会话不可用时仍从实验目录兜底列出产物',
      evIdea.data.rounds[0].artifacts.some((a) => a.path.endsWith('verify.js') && a.readable),
      JSON.stringify(evIdea.data.rounds[0].artifacts.map((a) => a.path)));

    const evOne = await req('GET', `/api/attempts/${attempt.id}/evidence`);
    check('GET /api/attempts/:id/evidence 返回单轮证据',
      evOne.status === 200 && evOne.data.round.attemptId === attempt.id && evOne.data.round.seq === 1);

    const evFile = await req('GET', `/api/attempts/${attempt.id}/file?root=experiments&path=${encodeURIComponent(path.basename(expDir) + '/verify.js')}`);
    check('可按 data 相对路径预览产物内容', evFile.status === 200 && evFile.data.content.includes('PASS'),
      JSON.stringify(evFile.data).slice(0, 140));
    const evEscape = await req('GET', `/api/attempts/${attempt.id}/file?path=${encodeURIComponent('../../package.json')}`);
    check('产物预览拒绝越出 data 目录', evEscape.status === 403, `got ${evEscape.status}`);
    const evBadRoot = await req('GET', `/api/attempts/${attempt.id}/file?root=system&path=x`);
    check('未知 root 被拒绝', evBadRoot.status === 400, `got ${evBadRoot.status}`);
    const evMissing = await req('GET', `/api/attempts/${attempt.id}/file?path=nope.txt`);
    check('预览不存在的文件返回 404', evMissing.status === 404);
    const evNoAttempt = await req('GET', '/api/attempts/999999/evidence');
    check('不存在的轮次取证据返回 404', evNoAttempt.status === 404);

    fs.rmSync(expDir, { recursive: true, force: true });

    console.log('\n[7] Workbuddy 触发接口');
    const jobStatus = await req('GET', '/api/jobs/status');
    check('GET /api/jobs/status', jobStatus.status === 200 && jobStatus.data.running === false);

    const badRoute = await req('GET', '/api/does-not-exist');
    check('未知接口返回 404 JSON', badRoute.status === 404 && Boolean(badRoute.data.error));

    const badJson = await fetch(`${BASE}/api/ideas`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops',
    });
    check('非法 JSON 返回 500 而非崩溃', badJson.status === 500);
    check('服务在非法请求后仍存活', (await req('GET', '/api/health')).status === 200);

    console.log('\n[8] SSE 事件流');
    const sseOk = await new Promise((resolve) => {
      const controller = new AbortController();
      const timer = setTimeout(() => { controller.abort(); resolve(false); }, 4000);
      fetch(`${BASE}/api/stream`, { signal: controller.signal }).then(async (res) => {
        check('GET /api/stream 返回 text/event-stream', (res.headers.get('content-type') || '').includes('text/event-stream'));
        const reader = res.body.getReader();
        const { value } = await reader.read();
        clearTimeout(timer);
        controller.abort();
        resolve(Boolean(value) && Buffer.from(value).toString().includes('retry'));
      }).catch(() => { clearTimeout(timer); resolve(false); });
    });
    check('SSE 建连并推送初始帧', sseOk);

    console.log('\n[9] 删除清理');
    const delRes = await req('DELETE', `/api/ideas/${id}`);
    check('DELETE /api/ideas/:id', delRes.status === 200);
    const afterDel = await req('GET', `/api/ideas/${id}`);
    check('删除后返回 404', afterDel.status === 404);
    check('级联删除了轮次', store.listAttempts(id).length === 0);
    check('级联删除了失败记录', store.listFailures(id).length === 0);
  } catch (err) {
    fail++;
    console.error('\n冒烟测试异常:', err.stack || err.message);
  } finally {
    server.close();
    console.log(`\n${'='.repeat(46)}`);
    console.log(`  通过 ${pass} / 失败 ${fail}`);
    console.log('='.repeat(46));
    try { fs.rmSync(process.env.ZIAN_DB, { force: true }); } catch { /* ignore */ }
    try { fs.rmSync(`${process.env.ZIAN_DB}-wal`, { force: true }); } catch { /* ignore */ }
    try { fs.rmSync(`${process.env.ZIAN_DB}-shm`, { force: true }); } catch { /* ignore */ }
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
    process.exit(fail ? 1 : 0);
  }
})();
