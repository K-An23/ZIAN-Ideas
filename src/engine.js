'use strict';

/**
 * 探究引擎抽象层。
 *
 * 背景：系统原先直连 DeepSeek API（src/llm.js）做「思考」。该实现已按要求彻底移除，
 * 现在探究由 CodeBuddy CLI（Workbuddy 的 agent 运行时）驱动：
 *
 *   一个想法  ===  一个 CodeBuddy 会话（固定 session-id）
 *   点击「开始探究」 -> 在 Workbuddy 客户端里能看到该会话的实时输出
 *   会话产出的结论 -> 回写到本系统的 attempts / steps / failures
 *
 * 本文件只做「能力探测 + 派发」，不假设 CLI 一定可用。
 * 未登录/未安装时 available() 返回具体原因，调用方据此给出明确报错，
 * 而不是静默失败。
 */

const fs = require('node:fs');
const path = require('node:path');
const { config } = require('./config');
const codebuddy = require('./engine/codebuddy');

const ENGINES = {
  codebuddy,
};

const getEngine = () => ENGINES[config.engine.kind] || null;

/** 引擎自检：返回 { ok, kind, label, detail, sessionSupport, loggedIn } */
async function status({ deep = false } = {}) {
  const engine = getEngine();
  if (!engine) {
    return {
      ok: false,
      kind: config.engine.kind,
      label: config.engine.kind,
      detail: `未知引擎 "${config.engine.kind}"。可用: ${Object.keys(ENGINES).join(', ')}`,
    };
  }
  try {
    return await engine.status({ deep });
  } catch (err) {
    return { ok: false, kind: config.engine.kind, label: engine.label, detail: `探测失败: ${err.message}` };
  }
}

/** 供 /api/health 与前端展示的简短描述（轻量、带缓存，不阻塞健康检查） */
async function describe({ deep = false } = {}) {
  const s = await status({ deep });
  return {
    engine: s.kind,
    engineLabel: s.label || s.kind,
    engineReady: Boolean(s.ok),
    engineDetail: s.detail || '',
    engineVersion: s.version || null,
    /** true/false = 已验证登录状态；null = 尚未做慢探测 */
    engineLoggedIn: s.loggedIn ?? null,
    /** 引擎是否支持「一个想法一个会话」 */
    sessionSupport: Boolean(s.sessionSupport),
  };
}

/**
 * 未配置可用引擎时抛出的错误。调用方应把它转成
 * HTTP 503 + 可直接展示给用户的中文说明。
 */
class EngineUnavailableError extends Error {
  constructor(detail) {
    super(detail);
    this.name = 'EngineUnavailableError';
    this.code = 'ENGINE_UNAVAILABLE';
  }
}

/** 取得可用引擎；不可用直接抛 EngineUnavailableError。
 *  这里用 deep 探测（真的起一个最小会话）确认已登录——只在要跑任务时付出这个代价。 */
async function requireEngine() {
  const s = await status({ deep: true });
  if (!s.ok) throw new EngineUnavailableError(s.detail || `${s.label} 不可用`);
  return getEngine();
}

/* --------------------------- 想法 ↔ 会话 映射 ---------------------------- */

/** 一个想法固定对应一个会话 ID */
function sessionIdFor(ideaId) {
  const engine = getEngine();
  if (engine?.sessionIdForIdea) return engine.sessionIdForIdea(ideaId);
  return `zian-idea-${Number(ideaId)}`;
}

/** 从会话 ID 反查想法 ID（非本系统建的会话返回 null） */
function ideaIdFromSession(sessionId) {
  const m = String(sessionId || '').match(/^zian-idea-(\d+)$/);
  return m ? Number(m[1]) : null;
}

/** 引擎参数目录（模型下拉等），供前端设置页使用 */
function parameterCatalog() {
  const engine = getEngine();
  if (engine?.parameterCatalog) return engine.parameterCatalog();
  return { models: [], efforts: [], permissionModes: [], current: {} };
}

/** 当前一次会话会带上哪些 CLI 参数（预览用） */
function previewArgs() {
  const engine = getEngine();
  if (engine?.sessionArgs) return engine.sessionArgs();
  return { args: [], applied: {} };
}

/** 该想法是否已有会话（决定新建 vs 续接） */
function hasSession(ideaId) {
  const engine = getEngine();
  if (engine?.sessionExists) return engine.sessionExists(sessionIdFor(ideaId));
  return false;
}

module.exports = {
  status, describe, requireEngine, getEngine,
  sessionIdFor, ideaIdFromSession, hasSession,
  parameterCatalog, previewArgs,
  EngineUnavailableError,
  engines: ENGINES,
  cliExists: () => fs.existsSync(config.engine.cliPath),
  cliPath: () => config.engine.cliPath,
};
