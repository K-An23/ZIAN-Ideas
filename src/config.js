'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function envInt(name, fallback) {
  const n = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(n) ? n : fallback;
}

const config = {
  root: ROOT,
  dataDir: process.env.ZIAN_DATA_DIR || path.join(ROOT, 'data'),
  experimentsDir: process.env.ZIAN_EXPERIMENTS_DIR || path.join(process.env.ZIAN_DATA_DIR || path.join(ROOT, 'data'), 'experiments'),
  publicDir: path.join(ROOT, 'public'),
  dbPath: process.env.ZIAN_DB || path.join(process.env.ZIAN_DATA_DIR || path.join(ROOT, 'data'), 'zian.db'),

  host: process.env.ZIAN_HOST || '127.0.0.1',
  port: envInt('ZIAN_PORT', 8787),
  triggerToken: process.env.ZIAN_TRIGGER_TOKEN || '',

  /**
   * 探究引擎。
   * 原先这里是直连 DeepSeek API（src/llm.js），已按要求彻底移除，
   * 探究引擎不读取 DEEPSEEK_API_KEY，视频笔记的成文通道单独配置。
   * 现在由一个「引擎」驱动探究，默认目标是 CodeBuddy CLI：
   * 一个想法 = 一个 CodeBuddy 会话，输出可在 Workbuddy 客户端里看到。
   */
  engine: {
    kind: process.env.ZIAN_ENGINE || 'codebuddy',
    cliPath: process.env.ZIAN_CODEBUDDY_CLI || path.join(
      process.env.USERPROFILE || process.env.HOME || '',
      '.local', 'codebuddy-cli', 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy'
    ),
    permissionMode: process.env.ZIAN_CODEBUDDY_PERMISSION || 'bypassPermissions',
    /**
     * 会话参数。这些会被翻译成 CodeBuddy CLI 的启动参数（只作用于本系统发起的会话，
     * 不修改你的全局 CodeBuddy 配置）。
     *   model        -> --model        模型 ID（空 = 用 CodeBuddy 默认）
     *   effort       -> --effort       推理强度 minimal|low|medium|high|xhigh|max
     *   autocompact  -> --autocompact  auto 或 token 数（100k-1M）
     *   agent        -> --agent        主 agent 名（空 = 不传）
     *   fallbackModel-> --fallback-model 主模型过载时的兜底（仅 --print 模式有效）
     */
    model: process.env.ZIAN_CODEBUDDY_MODEL || '',
    effort: process.env.ZIAN_CODEBUDDY_EFFORT || '',
    autocompact: process.env.ZIAN_CODEBUDDY_AUTOCOMPACT || '',
    agent: process.env.ZIAN_CODEBUDDY_AGENT || '',
    fallbackModel: process.env.ZIAN_CODEBUDDY_FALLBACK_MODEL || '',
    /**
     * 单个想法的探究总时限。
     * 「不限制执行步数」不等于「永不超时」——完全没有上限会让一个卡住的会话
     * 永久占住任务队列。所以这里给一个很大的安全上限（默认 2 小时），
     * 实际执行不会被步数限制。设成 0 才表示真正不限制（不推荐）。
     */
    timeoutMs: envInt('ZIAN_ENGINE_TIMEOUT_MS', 2 * 60 * 60 * 1000),
  },

  agent: {
    /** 0 = 不限制步数（按要求取消最大执行步数） */
    maxStepsPerIdea: envInt('ZIAN_MAX_STEPS', 0),
    maxIdeasPerRun: envInt('ZIAN_MAX_IDEAS', 3),
    maxExperimentMs: envInt('ZIAN_EXPERIMENT_TIMEOUT_MS', 120000),
    maxOutputBytes: envInt('ZIAN_MAX_OUTPUT_BYTES', 20000),
  },

  /** 检索源开关，前端「设置」页可改 */
  sources: {
    bing: { enabled: true, label: 'Bing 网页搜索', kind: 'web', region: 'CN' },
    so360: { enabled: true, label: '360 搜索', kind: 'web' },
    sogou: { enabled: false, label: '搜狗搜索', kind: 'web' },
    bilibili: { enabled: true, label: 'B站', kind: 'video' },
    zhihu: { enabled: true, label: '知乎', kind: 'community', via: 'bing' },
    xiaohongshu: { enabled: true, label: '小红书', kind: 'community', via: 'bing' },
    arxiv: { enabled: true, label: 'arXiv 论文', kind: 'paper' },
    github: { enabled: true, label: 'GitHub 仓库', kind: 'code' },
    hackernews: { enabled: true, label: 'Hacker News', kind: 'community' },
    infoq: { enabled: true, label: 'InfoQ 中文', kind: 'rss', url: 'https://www.infoq.cn/feed' },
    juejin: { enabled: true, label: '掘金', kind: 'rss', url: 'https://juejin.cn/rss' },
    hnfront: { enabled: true, label: 'HN 首页 RSS', kind: 'rss', url: 'https://hnrss.org/frontpage' },
  },
};

/**
 * 从数据库恢复用户在设置页保存过的配置。
 *
 * 放在 config 模块里（而不是只在 server.js 启动时做），是为了让**任何**入口
 * ——服务、脚本、测试——看到一致的配置；否则只有服务进程会恢复，
 * 脚本里跑同一套逻辑却拿到默认值，容易造成"配置没生效"的误判（实测踩过）。
 *
 * 注意用 require 延迟加载 store，避免 config ←→ store 的循环依赖。
 */
function loadSavedSettings() {
  try {
    const store = require('./store');
    // 数字型参数（0 是合法值，表示不限制）
    for (const [key, target] of [
      ['maxStepsPerIdea', 'agent'], ['maxIdeasPerRun', 'agent'], ['maxExperimentMs', 'agent'],
    ]) {
      const v = store.getSetting(key, null);
      if (v !== null && Number.isFinite(Number(v))) config[target][key] = Number(v);
    }
    const engineTimeout = store.getSetting('engine.timeoutMs', null);
    if (engineTimeout !== null && Number.isFinite(Number(engineTimeout))) config.engine.timeoutMs = Number(engineTimeout);

    // 字符串型参数：必须用 getSettingString，否则会读到带引号的 `"deepseek-v4-pro"`
    for (const k of ['model', 'effort', 'autocompact', 'agent', 'fallbackModel', 'permissionMode']) {
      const v = store.getSettingString(`engine.${k}`, null);
      if (v !== null && v !== '') config.engine[k] = v;
      else if (v === '') config.engine[k] = '';
    }

    // 检索源开关
    const savedSources = store.getSetting('sources', null);
    if (savedSources && typeof savedSources === 'object') {
      for (const [id, s] of Object.entries(savedSources)) {
        if (config.sources[id] && typeof s?.enabled === 'boolean') config.sources[id].enabled = s.enabled;
      }
    }

    // GitHub Token
    const token = store.getSettingString('githubToken', '');
    if (token) require('./extract').setGithubToken(token);
  } catch {
    // 数据库还没就绪时（例如首次运行建表前）静默跳过
  }
  return config;
}

function ensureDirs() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.experimentsDir, { recursive: true });
}

module.exports = { config, ensureDirs, loadSavedSettings };
