'use strict';

const { DatabaseSync } = require('node:sqlite');
const { config, ensureDirs } = require('./config');

ensureDirs();

const db = new DatabaseSync(config.dbPath);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS ideas (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  body          TEXT NOT NULL DEFAULT '',
  tags          TEXT NOT NULL DEFAULT '',
  priority      INTEGER NOT NULL DEFAULT 2,
  status        TEXT NOT NULL DEFAULT 'open',
  solved_note   TEXT NOT NULL DEFAULT '',
  solved_at     TEXT,
  attempts      INTEGER NOT NULL DEFAULT 0,
  last_run_at   TEXT,
  cooldown_days INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  trigger     TEXT NOT NULL DEFAULT 'manual',
  status      TEXT NOT NULL DEFAULT 'running',
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  summary     TEXT NOT NULL DEFAULT '',
  error       TEXT NOT NULL DEFAULT '',
  stats       TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS attempts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  idea_id         INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
  run_id          INTEGER REFERENCES runs(id) ON DELETE SET NULL,
  seq             INTEGER NOT NULL DEFAULT 1,
  status          TEXT NOT NULL DEFAULT 'running',
  question        TEXT NOT NULL DEFAULT '',
  hypothesis      TEXT NOT NULL DEFAULT '',
  approach        TEXT NOT NULL DEFAULT '',
  conclusion      TEXT NOT NULL DEFAULT '',
  confidence      REAL,
  started_at      TEXT NOT NULL,
  finished_at     TEXT,
  duration_ms     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS steps (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id  INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  idx         INTEGER NOT NULL,
  type        TEXT NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  detail      TEXT NOT NULL DEFAULT '',
  input       TEXT NOT NULL DEFAULT '{}',
  output      TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'ok',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sources (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id  INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  provider    TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'web',
  title       TEXT NOT NULL DEFAULT '',
  url         TEXT NOT NULL DEFAULT '',
  snippet     TEXT NOT NULL DEFAULT '',
  fetched     INTEGER NOT NULL DEFAULT 0,
  content     TEXT NOT NULL DEFAULT '',
  analysis    TEXT NOT NULL DEFAULT '',
  relevance   INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS failures (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id   INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  idea_id      INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
  reason       TEXT NOT NULL DEFAULT '',
  root_cause   TEXT NOT NULL DEFAULT '',
  category     TEXT NOT NULL DEFAULT 'unknown',
  blockers     TEXT NOT NULL DEFAULT '',
  next_steps   TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id     INTEGER,
  idea_id    INTEGER,
  attempt_id INTEGER,
  kind       TEXT NOT NULL,
  message    TEXT NOT NULL DEFAULT '',
  data       TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attempts_idea   ON attempts(idea_id, seq);
CREATE INDEX IF NOT EXISTS idx_steps_attempt   ON steps(attempt_id, idx);
CREATE INDEX IF NOT EXISTS idx_sources_attempt ON sources(attempt_id);
CREATE INDEX IF NOT EXISTS idx_failures_idea   ON failures(idea_id);
CREATE INDEX IF NOT EXISTS idx_events_run      ON events(run_id, id);
`);

const now = () => new Date().toISOString();

/* ------------------------------- ideas ---------------------------------- */

function listIdeas(filter = {}) {
  const clauses = [];
  const params = [];
  if (filter.status) { clauses.push('status = ?'); params.push(filter.status); }
  if (filter.tag) { clauses.push('tags LIKE ?'); params.push(`%${filter.tag}%`); }
  if (filter.q) { clauses.push('(title LIKE ? OR body LIKE ?)'); params.push(`%${filter.q}%`, `%${filter.q}%`); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.prepare(`
    SELECT * FROM ideas ${where}
    ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'exploring' THEN 1 WHEN 'blocked' THEN 2 ELSE 3 END,
             priority ASC, COALESCE(last_run_at,'') ASC, id DESC
  `).all(...params);
}

const getIdea = (id) => db.prepare('SELECT * FROM ideas WHERE id = ?').get(Number(id));

function createIdea({ title, body = '', tags = '', priority = 2 }) {
  const ts = now();
  const info = db.prepare(`
    INSERT INTO ideas (title, body, tags, priority, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'open', ?, ?)
  `).run(String(title).trim(), String(body), String(tags), Number(priority) || 2, ts, ts);
  return getIdea(info.lastInsertRowid);
}

function updateIdea(id, patch) {
  const fields = [];
  const params = [];
  for (const key of ['title', 'body', 'tags', 'priority', 'status', 'solved_note', 'cooldown_days']) {
    if (patch[key] !== undefined) { fields.push(`${key} = ?`); params.push(patch[key]); }
  }
  if (patch.status === 'solved') {
    fields.push('solved_at = ?');
    params.push(patch.solved_at || now());
  } else if (patch.status && patch.status !== 'solved') {
    fields.push('solved_at = NULL');
  }
  if (!fields.length) return getIdea(id);
  fields.push('updated_at = ?');
  params.push(now(), Number(id));
  db.prepare(`UPDATE ideas SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  return getIdea(id);
}

function deleteIdea(id) {
  db.prepare('DELETE FROM ideas WHERE id = ?').run(Number(id));
}

/** 跳过冷却期未到或已解决的想法 */
function pickIdeasForRun(limit) {
  const rows = db.prepare(`
    SELECT * FROM ideas
    WHERE status IN ('open', 'blocked', 'exploring')
    ORDER BY priority ASC, COALESCE(last_run_at, '0') ASC, id ASC
  `).all();
  const out = [];
  const today = Date.now();
  for (const idea of rows) {
    if (idea.cooldown_days > 0 && idea.last_run_at) {
      const elapsed = (today - Date.parse(idea.last_run_at)) / 86400000;
      if (elapsed < idea.cooldown_days) continue;
    }
    out.push(idea);
    if (out.length >= limit) break;
  }
  return out;
}

/* -------------------------------- runs ---------------------------------- */

function createRun(trigger = 'manual') {
  const info = db.prepare('INSERT INTO runs (trigger, status, started_at) VALUES (?, ?, ?)')
    .run(String(trigger), 'running', now());
  return getRun(info.lastInsertRowid);
}

const getRun = (id) => db.prepare('SELECT * FROM runs WHERE id = ?').get(Number(id));

function finishRun(id, { status = 'done', summary = '', error = '', stats = {} } = {}) {
  db.prepare('UPDATE runs SET status = ?, summary = ?, error = ?, stats = ?, finished_at = ? WHERE id = ?')
    .run(status, summary, error, JSON.stringify(stats), now(), Number(id));
  return getRun(id);
}

function listRuns(limit = 30) {
  return db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT ?').all(Number(limit));
}

function activeRun() {
  return db.prepare("SELECT * FROM runs WHERE status = 'running' ORDER BY id DESC LIMIT 1").get();
}

/* ------------------------------ attempts -------------------------------- */

function createAttempt({ idea_id, run_id, seq = 1, question = '' }) {
  const info = db.prepare(`
    INSERT INTO attempts (idea_id, run_id, seq, status, question, started_at)
    VALUES (?, ?, ?, 'running', ?, ?)
  `).run(Number(idea_id), run_id ? Number(run_id) : null, Number(seq), question, now());
  db.prepare("UPDATE ideas SET attempts = attempts + 1, last_run_at = ?, status = CASE WHEN status = 'open' THEN 'exploring' ELSE status END, updated_at = ? WHERE id = ?")
    .run(now(), now(), Number(idea_id));
  return getAttempt(info.lastInsertRowid);
}

const getAttempt = (id) => db.prepare('SELECT * FROM attempts WHERE id = ?').get(Number(id));

function updateAttempt(id, patch) {
  const fields = [];
  const params = [];
  for (const key of ['status', 'question', 'hypothesis', 'approach', 'conclusion', 'confidence', 'duration_ms']) {
    if (patch[key] !== undefined) { fields.push(`${key} = ?`); params.push(patch[key]); }
  }
  if (!fields.length) return getAttempt(id);
  params.push(Number(id));
  db.prepare(`UPDATE attempts SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  return getAttempt(id);
}

function finishAttempt(id, patch = {}) {
  const attempt = getAttempt(id);
  const duration = attempt ? Date.now() - Date.parse(attempt.started_at) : 0;
  return updateAttempt(id, { ...patch, duration_ms: duration });
}

const listAttempts = (ideaId) =>
  db.prepare('SELECT * FROM attempts WHERE idea_id = ? ORDER BY seq DESC, id DESC').all(Number(ideaId));

const nextSeq = (ideaId) => {
  const row = db.prepare('SELECT COALESCE(MAX(seq), 0) AS s FROM attempts WHERE idea_id = ?').get(Number(ideaId));
  return (row?.s || 0) + 1;
};

/* -------------------------------- steps --------------------------------- */

function addStep({ attempt_id, idx, type, title = '', detail = '', input = {}, output = '', status = 'ok', duration_ms = 0 }) {
  const info = db.prepare(`
    INSERT INTO steps (attempt_id, idx, type, title, detail, input, output, status, duration_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    Number(attempt_id), Number(idx), String(type), String(title), String(detail),
    typeof input === 'string' ? input : JSON.stringify(input ?? {}),
    String(output), String(status), Number(duration_ms) || 0, now()
  );
  return db.prepare('SELECT * FROM steps WHERE id = ?').get(info.lastInsertRowid);
}

const listSteps = (attemptId) =>
  db.prepare('SELECT * FROM steps WHERE attempt_id = ? ORDER BY idx ASC, id ASC').all(Number(attemptId));

/* ------------------------------- sources -------------------------------- */

function addSource(s) {
  const info = db.prepare(`
    INSERT INTO sources (attempt_id, provider, kind, title, url, snippet, fetched, content, analysis, relevance, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    Number(s.attempt_id), String(s.provider || 'unknown'), String(s.kind || 'web'),
    String(s.title || ''), String(s.url || ''), String(s.snippet || ''),
    s.fetched ? 1 : 0, String(s.content || ''), String(s.analysis || ''),
    Number(s.relevance) || 0, now()
  );
  return db.prepare('SELECT * FROM sources WHERE id = ?').get(info.lastInsertRowid);
}

function updateSource(id, patch) {
  const fields = [];
  const params = [];
  for (const key of ['title', 'snippet', 'fetched', 'content', 'analysis', 'relevance']) {
    if (patch[key] !== undefined) {
      fields.push(`${key} = ?`);
      params.push(key === 'fetched' ? (patch[key] ? 1 : 0) : patch[key]);
    }
  }
  if (!fields.length) return null;
  params.push(Number(id));
  db.prepare(`UPDATE sources SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  return db.prepare('SELECT * FROM sources WHERE id = ?').get(Number(id));
}

const listSources = (attemptId) =>
  db.prepare('SELECT * FROM sources WHERE attempt_id = ? ORDER BY relevance DESC, id ASC').all(Number(attemptId));

function dedupeSource(attemptId, url) {
  if (!url) return null;
  return db.prepare('SELECT * FROM sources WHERE attempt_id = ? AND url = ?').get(Number(attemptId), String(url));
}

/* ------------------------------- failures ------------------------------- */

function addFailure(f) {
  const info = db.prepare(`
    INSERT INTO failures (attempt_id, idea_id, reason, root_cause, category, blockers, next_steps, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    Number(f.attempt_id), Number(f.idea_id), String(f.reason || ''), String(f.root_cause || ''),
    String(f.category || 'unknown'), String(f.blockers || ''), String(f.next_steps || ''), now()
  );
  return db.prepare('SELECT * FROM failures WHERE id = ?').get(info.lastInsertRowid);
}

const listFailures = (ideaId) =>
  db.prepare('SELECT * FROM failures WHERE idea_id = ? ORDER BY id DESC').all(Number(ideaId));

const listAllFailures = (limit = 100) =>
  db.prepare('SELECT f.*, i.title AS idea_title FROM failures f JOIN ideas i ON i.id = f.idea_id ORDER BY f.id DESC LIMIT ?')
    .all(Number(limit));

/* -------------------------------- events -------------------------------- */

function addEvent({ run_id = null, idea_id = null, attempt_id = null, kind, message = '', data = {} }) {
  const info = db.prepare(`
    INSERT INTO events (run_id, idea_id, attempt_id, kind, message, data, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    run_id ? Number(run_id) : null, idea_id ? Number(idea_id) : null, attempt_id ? Number(attempt_id) : null,
    String(kind), String(message), JSON.stringify(data ?? {}), now()
  );
  return db.prepare('SELECT * FROM events WHERE id = ?').get(info.lastInsertRowid);
}

const listEvents = (runId, afterId = 0) =>
  db.prepare('SELECT * FROM events WHERE run_id = ? AND id > ? ORDER BY id ASC').all(Number(runId), Number(afterId));

/* ------------------------------- settings ------------------------------- */

function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(String(key));
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(String(key), JSON.stringify(value));
  return value;
}

/**
 * 写「裸字符串」设置。
 *
 * 为什么需要单独一个函数：setSetting 会 JSON.stringify，于是存字符串 "high"
 * 得到 `"high"`（带引号），读回来仍是 `"high"` 字面量——把这种值当模型 ID
 * 传给 CodeBuddy 就是非法参数（实测踩过这个坑）。
 * 凡是「值本身就是字符串」的设置（模型名、权限模式、GitHub Token）都用这个函数存。
 */
function setSettingString(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(String(key), String(value ?? ''));
  return value;
}

/** 读「裸字符串」设置；兼容历史上被 JSON 编码成 `"x"` 的旧值（自动脱一层引号） */
function getSettingString(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(String(key));
  if (!row) return fallback;
  let v = String(row.value ?? '');
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    try { v = JSON.parse(v); } catch { v = v.slice(1, -1); }
  }
  return v;
}

/* -------------------------------- stats --------------------------------- */

function systemStats() {
  const ideas = db.prepare(`
    SELECT COUNT(*) AS total,
           SUM(CASE WHEN status = 'open'      THEN 1 ELSE 0 END) AS open,
           SUM(CASE WHEN status = 'exploring' THEN 1 ELSE 0 END) AS exploring,
           SUM(CASE WHEN status = 'solved'    THEN 1 ELSE 0 END) AS solved,
           SUM(CASE WHEN status = 'blocked'   THEN 1 ELSE 0 END) AS blocked
    FROM ideas
  `).get() || {};
  const scalar = (sql) => db.prepare(sql).get() || {};
  return {
    ideas: {
      total: ideas.total || 0,
      open: ideas.open || 0,
      exploring: ideas.exploring || 0,
      solved: ideas.solved || 0,
      blocked: ideas.blocked || 0,
    },
    runs: scalar('SELECT COUNT(*) AS total FROM runs'),
    attempts: scalar('SELECT COUNT(*) AS total FROM attempts'),
    sources: {
      total: scalar('SELECT COUNT(*) AS total FROM sources').total || 0,
      fetched: scalar('SELECT COUNT(*) AS fetched FROM sources WHERE fetched = 1').fetched || 0,
    },
    failures: scalar('SELECT COUNT(*) AS total FROM failures'),
  };
}

module.exports = {
  db, now,
  listIdeas, getIdea, createIdea, updateIdea, deleteIdea, pickIdeasForRun,
  createRun, getRun, finishRun, listRuns, activeRun,
  createAttempt, getAttempt, updateAttempt, finishAttempt, listAttempts, nextSeq,
  addStep, listSteps,
  addSource, updateSource, listSources, dedupeSource,
  addFailure, listFailures, listAllFailures,
  addEvent, listEvents,
  getSetting, setSetting, getSettingString, setSettingString,
  systemStats,
};
