'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { config } = require('./config');

const isWindows = process.platform === 'win32';

/** Absolute path guard: nothing may be written outside the attempt directory. */
function safeJoin(baseDir, relPath) {
  const base = path.resolve(baseDir);
  const target = path.resolve(base, String(relPath || ''));
  const rel = path.relative(base, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`路径越界，禁止写入实验目录之外: ${relPath}`);
  }
  return target;
}

function newExperimentDir(attemptId) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = path.join(config.experimentsDir, `attempt-${attemptId}-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Write one file inside the experiment sandbox. */
function writeFile(dir, relPath, content) {
  const target = safeJoin(dir, relPath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, String(content ?? ''), 'utf8');
  const stat = fs.statSync(target);
  return { path: path.relative(dir, target).replace(/\\/g, '/'), bytes: stat.size };
}

/**
 * Interpreter allowlist. The agent may only run these binaries, and never with
 * a command string it composed itself — see runCommand for the split rules.
 */
const ALLOWED_BINARIES = new Set(['node', 'npm', 'npx', 'deno', 'bun', 'tsc', 'python', 'python3', 'pip', 'pytest', 'go', 'cargo', 'java', 'javac', 'dotnet']);

/** Split a command string, respecting single/double quotes. */
function tokenizeCommand(raw) {
  const tokens = [];
  let current = '';
  let quote = null;
  for (const ch of String(raw)) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) { tokens.push(current); current = ''; }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

const GLOBAL_FLAGS_WITH_VALUE = new Set([
  '--prefix', '--registry', '--cache', '--userconfig', '--cwd', '--dir', '--python', '--target',
]);

/**
 * Validate tokens from the model: no shell metacharacters, no absolute paths,
 * no directory escapes, and only allowlisted binaries at the front.
 */
function validateCommand(raw) {
  if (!raw || !String(raw).trim()) throw new Error('命令为空');
  const cmd = String(raw).trim();
  if (cmd.length > 500) throw new Error('命令过长');
  const forbidden = /[;&|`$><\n\r]|\$\(|\|\|/;
  if (forbidden.test(cmd)) throw new Error(`命令包含禁止的 shell 元字符: ${cmd}`);
  if (/\.\.[\\/]/.test(cmd)) throw new Error('命令包含目录穿越片段 (..)');

  const tokens = tokenizeCommand(cmd);
  const bin = (tokens[0] || '').toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
  if (!ALLOWED_BINARIES.has(bin)) {
    throw new Error(`不允许执行 ${tokens[0]}；仅允许: ${[...ALLOWED_BINARIES].join(', ')}`);
  }
  for (const t of tokens.slice(1)) {
    if (/^[A-Za-z]:\\/.test(t) || t.startsWith('/') || t.startsWith('\\\\')) {
      throw new Error(`不允许绝对路径参数: ${t}`);
    }
    if (/\.\.[\\/]/.test(t)) throw new Error(`不允许目录穿越参数: ${t}`);
  }
  return { bin, args: tokens.slice(1), cmd };
}

/** Reject npm/npx flags that point at a different directory or registry. */
function guardPackageManager(dir, args) {
  for (const a of args) {
    const flag = a.split('=')[0].toLowerCase();
    if (GLOBAL_FLAGS_WITH_VALUE.has(flag)) {
      if (a.includes('=') && !a.toLowerCase().startsWith(`${flag}=.`)) {
        throw new Error(`不允许 ${flag} 指向实验目录之外`);
      }
      if (!a.includes('=')) throw new Error(`不允许使用 ${flag}`);
    }
  }
  if (args.some((a) => /^(ci|install|i|add)$/i.test(a))) {
    const hasManifest = fs.existsSync(path.join(dir, 'package.json'));
    if (!hasManifest) throw new Error('npm install 前必须先写入 package.json');
  }
}

const SECRET_ENV = /^(DEEPSEEK|OPENAI|ANTHROPIC|AWS|AZURE|GCP|GOOGLE|GITHUB|GH|NPM|HF|HUGGING)_?(API)?_?(KEY|TOKEN|SECRET|PASSWORD)/i;

function sandboxEnv(dir) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (SECRET_ENV.test(k)) continue;
    env[k] = v;
  }
  env.PATH = process.env.PATH || '';
  env.HOME = dir;
  env.USERPROFILE = dir;
  env.TMP = path.join(dir, '.tmp');
  env.TEMP = path.join(dir, '.tmp');
  env.NODE_OPTIONS = '';
  env.CI = '1';
  return env;
}

/**
 * Run one command inside the experiment directory.
 * Captures stdout/stderr, exit code, duration; kills on timeout.
 */
function runCommand(dir, rawCommand, { timeoutMs, maxOutputBytes } = {}) {
  const timeout = timeoutMs || config.agent.maxExperimentMs;
  const limit = maxOutputBytes || config.agent.maxOutputBytes;
  const { bin, args, cmd } = validateCommand(rawCommand);
  guardPackageManager(dir, args);
  ensureDir(path.join(dir, '.tmp'));

  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let killed = false;
    let spawnError = null;

    const child = spawn(bin, args, {
      cwd: dir,
      env: sandboxEnv(dir),
      shell: false,
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      killed = true;
      try {
        if (isWindows && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
        else child.kill('SIGKILL');
      } catch { /* ignore */ }
    }, timeout);

    const append = (buf, which) => {
      const text = buf.toString('utf8');
      if (which === 'out') { if (stdout.length < limit) stdout += text; }
      else if (stderr.length < limit) stderr += text;
    };

    child.stdout?.on('data', (b) => append(b, 'out'));
    child.stderr?.on('data', (b) => append(b, 'err'));
    child.on('error', (err) => { spawnError = err.message; });
    child.on('close', (code) => {
      clearTimeout(timer);
      const durationMs = Date.now() - started;
      const truncated = stdout.length >= limit || stderr.length >= limit;
      resolve({
        command: cmd,
        bin,
        args,
        exitCode: code,
        ok: code === 0 && !killed && !spawnError,
        killed,
        timedOut: killed,
        spawnError,
        durationMs,
        stdout: stdout.slice(0, limit),
        stderr: stderr.slice(0, limit),
        truncated,
        outputTruncated: truncated,
      });
    });
  });
}

/** Environment capability probe, reported to the agent and to the UI. */
async function probeEnvironment(dir) {
  const tmp = dir || config.experimentsDir;
  ensureDir(tmp);
  const checks = [['node', ['--version']], ['npm', ['--version']], ['python', ['--version']], ['python3', ['--version']], ['go', ['version']], ['cargo', ['--version']]];
  const out = {};
  await Promise.all(checks.map(async ([bin, args]) => {
    out[bin] = await new Promise((resolve) => {
      let done = false;
      try {
        const child = spawn(bin, args, { cwd: tmp, shell: false, windowsHide: true });
        let text = '';
        child.stdout?.on('data', (b) => { text += b.toString(); });
        child.stderr?.on('data', (b) => { text += b.toString(); });
        child.on('error', () => { if (!done) { done = true; resolve(null); } });
        child.on('close', (code) => { if (!done) { done = true; resolve(code === 0 ? text.trim().split('\n')[0] : null); } });
        setTimeout(() => { if (!done) { done = true; try { child.kill(); } catch {} resolve(null); } }, 8000);
      } catch { resolve(null); }
    });
  }));
  return out;
}

/** Recursively list files in the experiment dir (for the UI). */
function listDir(dir, { maxFiles = 200 } = {}) {
  const files = [];
  const walk = (d) => {
    if (files.length >= maxFiles) return;
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (files.length >= maxFiles) return;
      if (e.name === '.tmp' || e.name === 'node_modules' || e.name === '.git') continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else {
        let size = 0;
        try { size = fs.statSync(full).size; } catch { /* ignore */ }
        files.push({ path: path.relative(dir, full).replace(/\\/g, '/'), size });
      }
    }
  };
  walk(dir);
  return files;
}

function readFile(dir, relPath, maxChars = 20000) {
  const target = safeJoin(dir, relPath);
  const text = fs.readFileSync(target, 'utf8');
  return { path: relPath, content: text.slice(0, maxChars), truncated: text.length > maxChars, bytes: Buffer.byteLength(text) };
}

module.exports = {
  newExperimentDir, ensureDir, safeJoin, writeFile, runCommand, probeEnvironment,
  listDir, readFile, validateCommand, tokenizeCommand, ALLOWED_BINARIES,
};
