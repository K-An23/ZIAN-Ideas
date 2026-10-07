'use strict';

/**
 * 探究编排：选题 -> 驱动引擎（CodeBuddy 会话）-> 把结论回写数据库。
 *
 * 注意：这里**不再有任何 LLM 调用**。原先是 DeepSeek API，已按要求移除。
 * 现在「思考」由 CodeBuddy CLI 负责，一个想法对应一个 CodeBuddy 会话。
 */

const store = require('../store');
const { config } = require('../config');
const { bus } = require('../bus');
const engine = require('../engine');
const artifacts = require('../artifacts');

const today = () => new Date().toISOString().slice(0, 10);

/** 汇总某想法最近几轮的结论与来源，作为新会话的历史上下文。 */
function buildIdeaContext(idea) {
  const attempts = store.listAttempts(idea.id).slice(0, 3).map((a) => ({
    ...a,
    sources: store.listSources(a.id).slice(0, 8).map((s) => `${s.title || s.url} <${s.url}>`),
  }));
  const failures = store.listFailures(idea.id);
  return { attempts, failures, hasHistory: attempts.length > 0 };
}

/**
 * 探究一个想法：一个想法 = 一个 CodeBuddy 会话。
 * 结论回写到 attempts / steps / failures。
 */
async function runAttempt(idea, { runId, onEvent } = {}) {
  // 必须先取历史再建轮次：createAttempt 会给本想法加一条记录，
  // 若顺序反了，第一次探究也会被误判为「有历史」而走去 resume 一个不存在的会话。
  const context = buildIdeaContext(idea);
  const seq = store.nextSeq(idea.id);
  const attempt = store.createAttempt({ idea_id: idea.id, run_id: runId, seq, question: idea.title });

  const emit = (type, payload = {}) => {
    const event = { runId, ideaId: idea.id, attemptId: attempt.id, ...payload };
    store.addEvent({
      run_id: runId, idea_id: idea.id, attempt_id: attempt.id,
      kind: type, message: payload.message || '', data: event,
    });
    bus.publish(type, event);
    onEvent?.(event);
    return event;
  };

  const sessionId = engine.engines.codebuddy.sessionIdForIdea(idea.id);
  // 用「会话 transcript 是否真的存在」决定新建还是续接，而不是猜。
  // 若会话不存在却传 --resume，CLI 会以 exit 0 + 空输出失败
  // （stderr: No conversation found with session ID），很难排查。
  const resume = engine.engines.codebuddy.sessionExists(sessionId);

  emit('attempt_start', {
    message: `开始第 ${seq} 轮探究：${idea.title}`,
    seq, ideaTitle: idea.title, sessionId, resume,
    workbuddyHint: `在 Workbuddy 客户端打开会话 ${sessionId} 可实时看到本次探究`,
  });

  // 该想法的每一轮都复用同一个 CodeBuddy 会话，历史在会话里自然累积
  let stepIdx = 0;
  const addStep = (type, title, detail, input, output, status = 'ok', durationMs = 0) => {
    stepIdx += 1;
    return store.addStep({
      attempt_id: attempt.id, idx: stepIdx, type, title, detail,
      input, output: String(output || '').slice(0, 4000), status, duration_ms: durationMs,
    });
  };

  addStep('session', `CodeBuddy 会话 ${sessionId}${resume ? '（续接）' : '（新建）'}`,
    '该想法的所有轮次都在同一个会话中进行，可在「会话」页回放完整过程',
    { sessionId, resume }, '', 'ok', 0);

  // 先把 prompt 原文构建出来：既要传给会话，也要原样落盘留档（见 writeRoundArchive），
  // 否则事后无从核对「这一轮到底问过什么」。
  const promptText = engine.engines.codebuddy.buildPrompt(idea, { ...context, resumed: resume });

  let result;
  try {
    result = await engine.engines.codebuddy.runIdea(idea, {
      sessionId,
      resume,
      cwd: config.dataDir,
      promptOverride: promptText,
      // 把数据库里的历史与失败原因喂进 prompt；resumed 让 prompt 知道
      // 历史已在本会话上下文中，不必重复长篇注入。
      context: { ...context, resumed: resume },
      onEvent: (e) => {
        if (e.type === 'stderr') return;
        if (e.type === 'progress') {
          emit('engine_progress', { message: `CodeBuddy 输出中（已接收 ${Math.round(e.bytes / 1024)}KB）` });
          return;
        }
        if (e.type === 'done' && e.result) {
          // 把引擎实际用到的工具留成步骤，前端可看到「探究路径」
          for (const t of (e.result.toolEvents || []).slice(0, 60)) {
            addStep('tool', `工具：${t.name}`, '由 CodeBuddy 会话调用',
              t.input || {}, '', 'ok', 0);
          }
        }
      },
    });
  } catch (err) {
    result = { ok: false, error: err.message, sessionId, conclusion: null, rawOutput: '' };
  }

  const c = result.conclusion || {};

  // 排错用：把引擎的原始输出写到 data/logs/engine.log，失败时能查真实原因
  try {
    const fs = require('node:fs');
    const path = require('node:path');
    const logDir = path.join(config.dataDir, 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(
      path.join(logDir, 'engine.log'),
      [
        `\n===== ${new Date().toISOString()} 想法#${idea.id} 轮次#${attempt.id} 会话 ${sessionId} (resume=${resume}) =====`,
        `ok=${result.ok} exit=${result.exitCode} turns=${result.numTurns} cost=${result.costUsd} duration=${result.durationMs}ms killed=${result.killed}`,
        result.error || result.cliError ? `ERROR: ${result.error || result.cliError}` : '',
        result.permissionDenials?.length ? `PERMISSION DENIALS: ${JSON.stringify(result.permissionDenials)}` : '',
        `--- rawOutput (${(result.rawOutput || '').length} 字) ---`,
        (result.rawOutput || '').slice(0, 20000),
        result.stderr ? `--- stderr ---\n${result.stderr.slice(0, 5000)}` : '',
        '',
      ].filter(Boolean).join('\n'),
      'utf8',
    );
  } catch { /* 日志写失败不影响主流程 */ }

  // 完整留档：本轮发给 CodeBuddy 的原文与它返回的原文，都不截断。
  // engine.log 只截 20000 字且不含 prompt，核对「到底发了什么」时不够用。
  let archivePath = '';
  try {
    archivePath = writeRoundArchive(attempt, idea, { sessionId, resume, promptText, result });
  } catch { /* 留档失败不影响主流程 */ }

  // 把引擎的真实输出留成步骤，便于前端回放
  const stepTitle = result.ok
    ? `CodeBuddy 会话完成（耗时 ${Math.round((result.durationMs || 0) / 1000)}s，${result.numTurns ?? '?'} 轮）`
    : `CodeBuddy 会话失败：${result.error || result.cliError || `退出码 ${result.exitCode}`}`;
  addStep(
    'engine',
    stepTitle,
    [
      result.conclusion ? '已解析出结构化结论' : '未解析出结构化结论，保留原始输出',
      result.costUsd != null ? `成本 $${result.costUsd}` : '',
      result.usage ? `tokens in=${result.usage.input_tokens ?? '?'} out=${result.usage.output_tokens ?? '?'}` : '',
      (result.permissionDenials || []).length ? `权限被拒 ${result.permissionDenials.length} 次` : '',
      result.killed ? '已被超时终止' : '',
    ].filter(Boolean).join(' · '),
    { sessionId, exitCode: result.exitCode, resumed: resume },
    result.rawOutput || result.stderr || result.error || '',
    result.ok ? 'ok' : 'error',
    result.durationMs || 0,
  );

  // 落结论
  const status = ['solved', 'partial', 'unsolved'].includes(c.status) ? c.status : (result.ok ? 'partial' : 'error');
  const conclusionText = c.conclusion
    || (result.ok
      ? (result.rawOutput || '').slice(0, 4000)
      : `CodeBuddy 会话未产出结论：${result.error || result.cliError || `退出码 ${result.exitCode}`}`
        + (result.stderr ? `\nstderr: ${result.stderr.slice(0, 800)}` : '')
        + `\n排查：原始输出见 data/logs/engine.log`);

  const finished = store.finishAttempt(attempt.id, {
    status,
    hypothesis: c.hypothesis || '',
    approach: c.approach || `通过 CodeBuddy 会话 ${sessionId} 探究`,
    conclusion: conclusionText,
    confidence: typeof c.confidence === 'number' ? c.confidence : null,
  });

  // 未解决则记录失败路径
  if (status !== 'solved') {
    const f = c.failure || {};
    store.addFailure({
      attempt_id: attempt.id,
      idea_id: idea.id,
      reason: f.reason || (result.ok ? '本轮未得出可落地的解决方案' : `CodeBuddy 会话失败：${result.error || result.exitCode}`),
      root_cause: f.root_cause || conclusionText.slice(0, 1000),
      category: f.category || (result.ok ? 'unknown' : 'technical-blocker'),
      blockers: Array.isArray(f.blockers) ? f.blockers.join('\n') : (f.blockers || ''),
      next_steps: f.next_steps || '下一轮在同一会话中继续推进。',
    });
    // 'partial' 表示本轮有实质进展、会话里留了上下文，应回到「探究中」而不是「未解决」；
    // 只有真正卡住（unsolved/error）才标记 blocked。误标 blocked 会让用户以为没进展，
    // 也会让下次选题时错误地把它排在前面。
    store.updateIdea(idea.id, { status: status === 'partial' ? 'exploring' : 'blocked' });
  }

  emit('attempt_end', {
    message: `第 ${seq} 轮结束：${finished.status}`,
    status: finished.status,
    durationMs: finished.duration_ms,
    sessionId,
    experiments: 0,
    sources: 0,
  });

  return { attempt: finished, result, sessionId };
}

/**
 * 跑一次任务：选题 -> 逐个探究。
 * 引擎不可用时**立即失败并给出明确原因**，而不是静默什么都不做。
 */
async function runJob({ trigger = 'manual', ideaIds = null, maxIdeas, onEvent, onRunCreated } = {}) {
  const running = store.activeRun();
  if (running) return { skipped: true, reason: '已有任务在运行中', runId: running.id };

  // 先确认引擎可用，避免建了批次才发现跑不了。
  // 注意这一步是 await：调用方不能靠 activeRun() 立刻拿到 runId
  // （批次记录还没建），所以用 onRunCreated 回调把 id 同步交出去。
  const engineStatus = await engine.status({ deep: true });
  if (!engineStatus.ok) {
    const detail = engineStatus.detail || '探究引擎不可用';
    bus.publish('error', { message: detail });
    return { error: detail, engine: engineStatus };
  }

  const run = store.createRun(trigger);
  onRunCreated?.(run.id);
  const emit = (type, payload = {}) => {
    const event = { runId: run.id, ...payload };
    store.addEvent({
      run_id: run.id, idea_id: payload.ideaId || null, attempt_id: payload.attemptId || null,
      kind: type, message: payload.message || '', data: event,
    });
    bus.publish(type, event);
    onEvent?.(event);
  };

  emit('run_start', { message: `任务开始 (${trigger})，引擎: ${engineStatus.label}` });

  let ideas;
  if (Array.isArray(ideaIds) && ideaIds.length) {
    ideas = ideaIds.map((id) => store.getIdea(id)).filter(Boolean);
  } else {
    ideas = store.pickIdeasForRun(Number(maxIdeas) || config.agent.maxIdeasPerRun);
  }

  const results = [];
  try {
    if (!ideas.length) {
      emit('run_end', { message: '没有需要探究的想法（可能都已解决或在冷却期内）' });
      store.finishRun(run.id, { status: 'done', summary: '没有待探究的想法', stats: { ideas: 0 } });
      return { runId: run.id, results: [], summary: '没有需要探究的想法' };
    }

    for (const idea of ideas) {
      emit('idea_start', { ideaId: idea.id, message: `开始处理想法 #${idea.id}：${idea.title}` });
      const r = await runAttempt(idea, { runId: run.id, onEvent });
      results.push({
        ideaId: idea.id,
        title: idea.title,
        status: r.attempt.status,
        seq: r.attempt.seq,
        sessionId: r.sessionId,
        conclusion: (r.attempt.conclusion || '').slice(0, 500),
      });
    }

    const stats = {
      ideas: results.length,
      solved: results.filter((r) => r.status === 'solved').length,
      partial: results.filter((r) => r.status === 'partial').length,
      unsolved: results.filter((r) => r.status !== 'solved' && r.status !== 'partial').length,
      durationMs: Date.now() - Date.parse(run.started_at),
    };
    const summary = results.map((r) => `#${r.ideaId} ${r.title.slice(0, 40)} → ${r.status}（会话 ${r.sessionId}）`).join('\n');
    store.finishRun(run.id, { status: 'done', summary, stats });
    emit('run_end', { message: `任务结束：处理 ${stats.ideas} 个想法`, stats });
    return { runId: run.id, results, stats, summary };
  } catch (err) {
    store.finishRun(run.id, { status: 'error', summary: '任务异常终止', error: err.message });
    emit('run_end', { message: `任务异常终止：${err.message}`, error: err.message });
    return { runId: run.id, results, error: err.message };
  }
}

/**
 * 完整留档一轮探究：prompt 原文 + 模型输出原文 + stderr，全部不截断。
 * 落到 data/logs/rounds/attempt-<id>.md，便于事后核对本轮输入与输出。
 * 返回相对 data 的路径，可直接用 /api/attempts/:id/file?root=data&path=... 读取。
 */
function writeRoundArchive(attempt, idea, { sessionId, resume, promptText, result }) {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(config.dataDir, 'logs', 'rounds');
  fs.mkdirSync(dir, { recursive: true });
  // 用四反引号包裹，避免 prompt 自带的 ```json 块把外层代码块提前闭合
  const body = [
    `# 轮次 #${attempt.id} 完整留档`,
    '',
    `- 想法：#${idea.id} ${idea.title}`,
    `- 会话：${sessionId}（${resume ? '续接' : '新建'}）`,
    `- 开始：${attempt.started_at}`,
    `- 留档时间：${new Date().toISOString()}`,
    `- 结果：ok=${result.ok} · 退出码=${result.exitCode} · 耗时=${result.durationMs || 0}ms · 轮数=${result.numTurns ?? '?'}`,
    `- CLI 参数：${JSON.stringify(result.cliArgs || [])}`,
    `- 实际生效参数：${JSON.stringify(result.appliedParams || {})}`,
    '',
    '## 一、发给 CodeBuddy 的完整输入（prompt 原文）',
    '',
    '````text',
    promptText,
    '````',
    '',
    '## 二、CodeBuddy 的完整输出（stdout 原文）',
    '',
    '````text',
    result.rawOutput || '(空)',
    '````',
    '',
    '## 三、stderr（原文）',
    '',
    '````text',
    result.stderrFull || result.stderr || '(空)',
    '````',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, `attempt-${attempt.id}.md`), body, 'utf8');
  return `logs/rounds/attempt-${attempt.id}.md`;
}

module.exports = { runJob, runAttempt, buildIdeaContext, writeRoundArchive, today, artifacts };
