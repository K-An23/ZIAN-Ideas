'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { config } = require('./config');
const store = require('./store');

/** Files produced by an attempt's experiments live in data/experiments/attempt-<id>-<stamp>/ */
function experimentDirsFor(attemptId) {
  let entries = [];
  try { entries = fs.readdirSync(config.experimentsDir); } catch { return []; }
  const prefix = `attempt-${attemptId}-`;
  return entries
    .filter((name) => name.startsWith(prefix))
    .map((name) => {
      const full = path.join(config.experimentsDir, name);
      const files = [];
      const walk = (dir) => {
        let items = [];
        try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const it of items) {
          if (it.name === '.tmp' || it.name === 'node_modules') continue;
          const p = path.join(dir, it.name);
          if (it.isDirectory()) walk(p);
          else {
            let size = 0;
            try { size = fs.statSync(p).size; } catch { /* ignore */ }
            files.push({ path: path.relative(full, p).replace(/\\/g, '/'), size });
          }
        }
      };
      walk(full);
      return { dir: name, files };
    });
}

const hasExperiment = (attemptId) => experimentDirsFor(attemptId).length > 0;

/** Full detail payload for one attempt: path, sources, failures, artifacts. */
function attemptDetail(attempt) {
  const dirs = experimentDirsFor(attempt.id);
  return {
    ...attempt,
    steps: store.listSteps(attempt.id),
    sources: store.listSources(attempt.id),
    failures: store.listFailures(attempt.idea_id).filter((f) => f.attempt_id === attempt.id),
    experiments: dirs,
    experimentFiles: dirs.flatMap((d) => d.files.map((f) => ({ ...f, dir: d.dir }))),
  };
}

/** The attempt's exploration path condensed to one line, for list views. */
function pathSummary(attempt) {
  const steps = store.listSteps(attempt.id);
  return steps
    .filter((s) => ['search', 'fetch', 'repo', 'run'].includes(s.type))
    .map((s) => ({ type: s.type, status: s.status, title: s.title }));
}

module.exports = { experimentDirsFor, hasExperiment, attemptDetail, pathSummary };
