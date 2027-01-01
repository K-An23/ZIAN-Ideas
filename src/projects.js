'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const runAsync = promisify(execFile);
const store = require('./store');
const { db } = store;
const network = require('./network');

db.exec(
  "CREATE TABLE IF NOT EXISTS projects(id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, location TEXT, version TEXT, github TEXT, published TEXT, stage TEXT, updated INTEGER);" +
  "CREATE TABLE IF NOT EXISTS plans(id INTEGER PRIMARY KEY, project INTEGER REFERENCES projects ON DELETE CASCADE, body TEXT, done INTEGER DEFAULT 0, stamp INTEGER);" +
  "CREATE TABLE IF NOT EXISTS versions(project INTEGER REFERENCES projects ON DELETE CASCADE, source TEXT, version TEXT, stamp INTEGER, github TEXT DEFAULT '');" +
  "CREATE TABLE IF NOT EXISTS inventory(project INTEGER PRIMARY KEY REFERENCES projects ON DELETE CASCADE, deployment TEXT DEFAULT '', sync INTEGER DEFAULT 0, status TEXT DEFAULT '')"
);
if (!db.prepare('PRAGMA table_info(inventory)').all().some((c) => c.name === 'category')) {
  db.exec("ALTER TABLE inventory ADD COLUMN category TEXT DEFAULT ''");
}
// 清理历史遗留的「待核实」文案，统一收敛为 已发布 / 未发布
db.exec("UPDATE projects SET published = CASE WHEN github LIKE 'https://github.com/%' THEN '已发布' ELSE '未发布' END WHERE published = '待核实' OR published IS NULL OR published = ''");

const folder = (p) => {
  try { return !!p && /^[A-Za-z]:[\\/]/.test(p) && fs.statSync(p).isDirectory(); } catch { return false; }
};

const resolveGitDir = (dir) => {
  try {
    if (!folder(dir)) return '';
    const dot = path.join(dir, '.git');
    const st = fs.statSync(dot);
    if (st.isDirectory()) return dot;
    if (st.isFile()) {
      const m = fs.readFileSync(dot, 'utf8').match(/^gitdir:\s*(.+)$/m);
      if (m) {
        const target = path.resolve(dir, m[1].trim());
        if (fs.statSync(target).isDirectory()) return target;
      }
    }
  } catch { /* ignore */ }
  return '';
};

/** 仅当该目录自身存在 .git 时才视为独立 Git 仓库，防止向上误命中父目录仓库 */
const hasOwnGit = (dir) => Boolean(resolveGitDir(dir));

function gitSyncCmd(dir, args) {
  try {
    return execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

/** 读取 git status --porcelain 行（保留行首第一列空格状态位，避免 .trim() 截断首行文件名首字符） */
function gitPorcelainLines(dir, extraArgs = ['-uall']) {
  try {
    const out = execFileSync('git', ['-C', dir, 'status', '--porcelain', ...extraArgs], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).replace(/[\r\n]+$/, '');
    if (!out) return [];
    return out.split(/\r?\n/).filter((l) => l.length >= 3);
  } catch {
    return [];
  }
}

function parsePorcelainFile(line) {
  const raw = line.slice(3).trim();
  const arrowIdx = raw.indexOf(' -> ');
  return (arrowIdx >= 0 ? raw.slice(arrowIdx + 4) : raw).replace(/^["']|["']$/g, '');
}

function normalizeGithubUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i);
  if (!m) return '';
  const slug = m[1];
  if (slug.split('/').some((seg) => /^\.+$/.test(seg))) return '';
  return `https://github.com/${slug}`;
}

const metaCache = new Map();
function invalidateMetaCache(dir) {
  if (!dir) metaCache.clear();
  else metaCache.delete(path.resolve(dir).toLowerCase());
}

/**
 * 纯 fs 直接读取 .git 元数据（0 子进程开销，单项目耗时 < 0.2ms）。
 * 避免在列表渲染/轮询时反复 spawn 数十个 git.exe 阻塞事件循环（Windows 下原本耗时 ~3.2s）。
 */
function readGitMeta(dir, { bypassCache = false } = {}) {
  const gitDir = resolveGitDir(dir);
  if (!gitDir) {
    return { hasGit: false, branch: '', headSha: '', headDate: '', headSubject: '', latestTag: '', github: '', published: '未发布' };
  }
  const cacheKey = path.resolve(dir).toLowerCase();
  const now = Date.now();
  let headMtime = 0;
  try { headMtime = fs.statSync(path.join(gitDir, 'HEAD')).mtimeMs; } catch { /* ignore */ }
  const hit = !bypassCache && metaCache.get(cacheKey);
  if (hit && hit.headMtime === headMtime && now - hit.at < 8000) return hit.val;

  let packedRefs = null;
  const getPacked = () => {
    if (packedRefs !== null) return packedRefs;
    packedRefs = new Map();
    try {
      const txt = fs.readFileSync(path.join(gitDir, 'packed-refs'), 'utf8');
      for (const line of txt.split(/\r?\n/)) {
        if (!line || line.startsWith('#') || line.startsWith('^')) continue;
        const sp = line.indexOf(' ');
        if (sp > 0) packedRefs.set(line.slice(sp + 1).trim(), line.slice(0, sp).trim());
      }
    } catch { /* no packed-refs */ }
    return packedRefs;
  };

  let branch = 'main';
  let headSha = '';
  try {
    const headRaw = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    const refM = headRaw.match(/^ref:\s*(.+)$/);
    if (refM) {
      const refRel = refM[1].trim();
      branch = refRel.replace(/^refs\/heads\//, '');
      const refFile = path.join(gitDir, ...refRel.split('/'));
      if (fs.existsSync(refFile)) {
        headSha = fs.readFileSync(refFile, 'utf8').trim().slice(0, 7);
      } else {
        headSha = (getPacked().get(refRel) || '').slice(0, 7);
      }
    } else if (/^[0-9a-f]{7,40}$/i.test(headRaw)) {
      branch = 'HEAD';
      headSha = headRaw.slice(0, 7);
    }
  } catch { /* unborn or unreadable HEAD */ }

  // 读取标签（合并 refs/tags 目录与 packed-refs，优先按创建时间/自然版本号取最新）
  let latestTag = '';
  const tagItems = [];
  try {
    const tagsDir = path.join(gitDir, 'refs', 'tags');
    if (fs.existsSync(tagsDir)) {
      for (const e of fs.readdirSync(tagsDir, { withFileTypes: true })) {
        if (!e.isFile()) continue;
        let mtime = 0;
        try { mtime = fs.statSync(path.join(tagsDir, e.name)).mtimeMs; } catch { /* ignore */ }
        tagItems.push({ name: e.name, mtime });
      }
    }
  } catch { /* ignore */ }
  for (const refName of getPacked().keys()) {
    if (refName.startsWith('refs/tags/')) {
      const tName = refName.slice('refs/tags/'.length);
      if (tName && !tagItems.some((x) => x.name === tName)) tagItems.push({ name: tName, mtime: 0 });
    }
  }
  if (tagItems.length) {
    tagItems.sort((a, b) => (b.mtime - a.mtime) || b.name.localeCompare(a.name, undefined, { numeric: true, sensitivity: 'base' }));
    latestTag = tagItems[0].name;
  }

  // 解析 .git/config 中的 remote URL
  let github = '';
  try {
    const cfgText = fs.readFileSync(path.join(gitDir, 'config'), 'utf8');
    let curRemote = '';
    const remotes = [];
    for (const rawLine of cfgText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith(';')) continue;
      const sec = line.match(/^\[([^\]]+)\]$/);
      if (sec) {
        const rm = sec[1].match(/^remote\s+"([^"]+)"$/i);
        curRemote = rm ? rm[1] : '';
        continue;
      }
      if (curRemote) {
        const kv = line.match(/^url\s*=\s*(.+)$/i);
        if (kv) {
          const norm = normalizeGithubUrl(kv[1].trim());
          if (norm) remotes.push({ name: curRemote, url: norm });
        }
      }
    }
    github = remotes.find((r) => r.name === 'origin')?.url || remotes[0]?.url || '';
  } catch { /* ignore */ }

  // 读取远端追踪分支 origin/<branch> 的 SHA，零进程判断本地是否有未推送的新提交
  let originSha = '';
  if (branch && branch !== 'HEAD') {
    const remoteRefRel = `refs/remotes/origin/${branch}`;
    const remoteRefFile = path.join(gitDir, ...remoteRefRel.split('/'));
    try {
      if (fs.existsSync(remoteRefFile)) {
        originSha = fs.readFileSync(remoteRefFile, 'utf8').trim().slice(0, 7);
      } else {
        originSha = (getPacked().get(remoteRefRel) || '').slice(0, 7);
      }
    } catch { /* ignore */ }
  }
  const gitSyncState = !headSha
    ? 'local-only'
    : (originSha && originSha === headSha)
      ? 'synced'
      : (originSha || github)
        ? 'ahead'
        : 'local-only';

  const val = {
    hasGit: true,
    branch,
    headSha,
    originSha,
    gitSyncState,
    headDate: '',
    headSubject: '',
    latestTag,
    github,
    published: github ? '已发布' : '未发布',
  };
  metaCache.set(cacheKey, { at: now, headMtime, val });
  return val;
}

function manifestVersion(dir) {
  if (!folder(dir)) return '';
  for (const name of ['manifest.json', 'package.json', 'addon/manifest.json', 'src/manifest.json', 'pyproject.toml', 'VERSION']) {
    try {
      const file = path.join(dir, name);
      if (fs.statSync(file).size > 500000) continue;
      const s = fs.readFileSync(file, 'utf8').trim();
      const v = name.endsWith('.json')
        ? JSON.parse(s).version
        : name === 'VERSION'
          ? s
          : s.match(/^version\s*=\s*["']([^"']+)/m)?.[1];
      if (typeof v === 'string' && /^v?\d[\w.+-]{0,48}$/.test(v)) return v;
    } catch { /* ignore */ }
  }
  return '';
}

/** 优先使用 Git 最新标签或最新提交版本，结合清单版本号 */
function version(dir) {
  if (!folder(dir)) return '';
  const git = readGitMeta(dir);
  const mVer = manifestVersion(dir);
  if (git.latestTag) return git.latestTag;
  if (mVer && git.headSha) return `${mVer} (${git.headSha})`;
  if (mVer) return mVer;
  if (git.headSha) return git.headSha;
  return '';
}

// 工作台自己的最新 Git 标签可能落后于正在运行的版本。只调整展示，不改登记和同步记录。
function displayVersion(dir, registered) {
  return dir && path.resolve(dir) === path.resolve(__dirname, '..') ? require('../package.json').version : registered;
}

// 详情与导入概述分开。读取时只信任数据库中的本机目录，不触发版本扫描或写回。
function readmeProject(id) {
  const project = db.prepare('SELECT id,title AS name,version,location AS path,github AS repoUrl FROM projects WHERE id=?').get(id);
  if (!project) return null;
  project.repoUrl = normalizeGithubUrl(project.repoUrl);
  project.version = displayVersion(project.path, project.version);
  return project;
}

async function projectRoot(project) {
  const dir = project.path;
  if (!dir || !path.isAbsolute(dir) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(dir))) return null;
  if (!(await fs.promises.lstat(dir)).isDirectory()) return null;
  return fs.promises.realpath(dir);
}

function inside(root, file) {
  const rel = path.relative(root, file);
  return rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

// 拒绝每一级链接（含 Windows junction）、设备名、备用数据流及尾部点/空格别名。
async function openProjectFile(root, relative) {
  const parts = relative.split(/[\\/]/);
  if (!root || parts.some(s => !s || /[:\x00-\x1f]|[. ]$/.test(s)
    || /^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s))) return null;
  const file = path.resolve(root, ...parts);
  if (!inside(root, file)) return null;
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    if ((await fs.promises.lstat(current)).isSymbolicLink()) return null;
  }
  const before = await fs.promises.stat(file, { bigint: true });
  if (!before.isFile() || !inside(root, await fs.promises.realpath(file))) return null;
  const handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const after = await handle.stat({ bigint: true });
    if (after.dev === before.dev && after.ino === before.ino && inside(root, await fs.promises.realpath(file))) return handle;
  } catch (err) {
    await handle.close();
    throw err;
  }
  await handle.close();
  return null;
}

async function readmeImage(project, relative) {
  return openProjectFile(await projectRoot(project), relative);
}

const README_LIMIT = 512 * 1024;
async function readme(project) {
  const info = { project, fileName: null, exists: false, content: '', updatedAt: null, size: 0,
    truncated: false, status: 'directory_unavailable' };
  let handle;
  try {
    const root = await projectRoot(project);
    if (!root) return info;
    const names = await fs.promises.readdir(root);
    const name = names.includes('README.md') ? 'README.md' : names.find(n => /^readme\.md$/i.test(n));
    if (!name) return { ...info, status: 'missing' };
    info.status = 'unreadable';
    handle = await openProjectFile(root, name);
    if (!handle) return info;
    const { size, mtime } = await handle.stat();
    const buf = Buffer.alloc(Math.min(size, README_LIMIT));
    let offset = 0;
    while (offset < buf.length) {
      const { bytesRead } = await handle.read(buf, offset, buf.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const truncated = offset < size;
    // 流式解码丢弃上限处未读完的 UTF-8 字符。
    const content = new TextDecoder().decode(buf.subarray(0, offset), { stream: truncated });
    return { project, fileName: name, exists: true, status: 'ok', content, updatedAt: mtime.toISOString(), size, truncated };
  } catch {
    return info;
  } finally {
    await handle?.close();
  }
}

function extractReadme(dir) {
  if (!folder(dir)) return { hasReadme: false, readmeFile: '', readmeSummary: '', readmeFull: '' };
  const preferred = ['readme.md', 'readme.zh-cn.md', 'readme_cn.md', 'readme.txt', 'readme'];
  let foundName = '';
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile());
    for (const p of preferred) {
      const hit = entries.find((e) => e.name.toLowerCase() === p);
      if (hit) { foundName = hit.name; break; }
    }
    if (!foundName) {
      const fallback = entries.find((e) => /^readme/i.test(e.name));
      if (fallback) foundName = fallback.name;
    }
  } catch { /* ignore */ }
  if (!foundName) return { hasReadme: false, readmeFile: '', readmeSummary: '', readmeFull: '' };

  let raw = '';
  try {
    const fullPath = path.join(dir, foundName);
    const buf = fs.readFileSync(fullPath);
    if (buf.subarray(0, 4000).includes(0)) return { hasReadme: false, readmeFile: '', readmeSummary: '', readmeFull: '' };
    raw = buf.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  } catch {
    return { hasReadme: false, readmeFile: '', readmeSummary: '', readmeFull: '' };
  }
  if (!raw) return { hasReadme: false, readmeFile: foundName, readmeSummary: '', readmeFull: '' };

  const readmeFull = raw.slice(0, 12000);
  // 提取干净可读的项目概述：剔除徽章 HTML、纯图片行、mermaid 图表和首行重复大标题
  let cleaned = raw
    .replace(/```mermaid[\s\S]*?```/gi, '')
    .replace(/<p[^>]*>[\s\S]*?<\/p>/gi, (m) => (/<img\b/i.test(m) ? '' : m))
    .replace(/^\s*!\[[^\]]*\]\([^)]+\)\s*$/gm, '')
    .replace(/^\s*\[!\[[^\]]*\]\([^)]+\)\]\([^)]+\)\s*$/gm, '')
    .replace(/<[^>]+>/g, '')
    .trim();

  const lines = cleaned.split('\n');
  if (lines.length && /^#\s+/.test(lines[0])) lines.shift();

  const outLines = [];
  let sectionCount = 0;
  let charCount = 0;
  let inFence = false;
  for (const line of lines) {
    if (/^```/.test(line.trim())) { inFence = !inFence; continue; }
    if (inFence) continue;
    if (/^#{2,6}\s+/.test(line)) {
      sectionCount++;
      if (sectionCount > 1 && charCount >= 160) break;
      if (sectionCount > 2) break;
      continue;
    }
    const t = line.trim();
    if (!t) {
      if (outLines.length && outLines[outLines.length - 1] !== '') outLines.push('');
      continue;
    }
    outLines.push(t);
    charCount += t.length;
    if (charCount >= 900) break;
  }
  const readmeSummary = outLines.join('\n').trim().slice(0, 1200);
  return { hasReadme: true, readmeFile: foundName, readmeSummary: readmeSummary || readmeFull.slice(0, 600), readmeFull };
}

function inspectFolder(targetDir) {
  const raw = String(targetDir || '').trim().replace(/^["']|["']$/g, '');
  if (!folder(raw)) throw Error('所选路径不存在或不是有效的本地文件夹');
  const location = path.resolve(raw);
  invalidateMetaCache(location);
  const title = path.basename(location) || location;
  const git = readGitMeta(location, { bypassCache: true });
  const ver = version(location);
  const readme = extractReadme(location);
  const existing = db.prepare('SELECT id, title FROM projects WHERE lower(location) = lower(?)').get(location);
  return {
    location,
    title,
    version: ver,
    github: git.github,
    published: git.published,
    hasGit: git.hasGit,
    branch: git.branch,
    headSha: git.headSha,
    headDate: git.headDate,
    headSubject: git.headSubject,
    latestTag: git.latestTag,
    body: readme.readmeSummary,
    hasReadme: readme.hasReadme,
    readmeFile: readme.readmeFile,
    readmeFull: readme.readmeFull,
    existingId: existing?.id || null,
    existingTitle: existing?.title || null,
  };
}

/** 调用 Windows 原生文件夹/文件选择框（置顶前端，避免藏在浏览器背后） */
async function pickNativeDialog({ mode = 'folder', title = '选择本地文件夹', initialDir = '' } = {}) {
  if (process.platform !== 'win32' || process.env.ZIAN_NO_DIALOG) {
    throw Error('当前环境不支持原生文件对话框，请直接粘贴本地路径');
  }
  const startDir = folder(initialDir) ? path.resolve(initialDir) : '';
  const safeTitle = String(title).replace(/'/g, "''");
  const safeDir = startDir.replace(/'/g, "''");
  let script;
  if (mode === 'mdFiles') {
    script = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$owner = New-Object System.Windows.Forms.Form',
      '$owner.TopMost = $true',
      '$owner.ShowInTaskbar = $false',
      '$owner.Opacity = 0',
      '$owner.Width = 1; $owner.Height = 1',
      '$owner.StartPosition = "CenterScreen"',
      '$owner.Show(); $owner.Activate()',
      '$dlg = New-Object System.Windows.Forms.OpenFileDialog',
      `$dlg.Title = '${safeTitle}'`,
      '$dlg.Filter = "Markdown 文档 (*.md)|*.md|所有文件 (*.*)|*.*"',
      '$dlg.Multiselect = $true',
      safeDir ? `$dlg.InitialDirectory = '${safeDir}'` : '',
      '$res = $dlg.ShowDialog($owner)',
      '$owner.Close(); $owner.Dispose()',
      'if ($res -eq [System.Windows.Forms.DialogResult]::OK) { $dlg.FileNames | ConvertTo-Json -Compress } else { "[]" }',
    ].filter(Boolean).join('; ');
  } else {
    // 使用 OpenFileDialog 伪装或现代 FolderBrowserDialog（Win10/11 下 AutoUpgradeEnabled=true 即现代资源管理器地址栏样式）
    script = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$owner = New-Object System.Windows.Forms.Form',
      '$owner.TopMost = $true',
      '$owner.ShowInTaskbar = $false',
      '$owner.Opacity = 0',
      '$owner.Width = 1; $owner.Height = 1',
      '$owner.StartPosition = "CenterScreen"',
      '$owner.Show(); $owner.Activate()',
      '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
      `$dlg.Description = '${safeTitle}'`,
      '$dlg.UseDescriptionForTitle = $true',
      '$dlg.ShowNewFolderButton = $true',
      safeDir ? `$dlg.SelectedPath = '${safeDir}'` : '',
      '$res = $dlg.ShowDialog($owner)',
      '$owner.Close(); $owner.Dispose()',
      'if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }',
    ].filter(Boolean).join('; ');
  }
  const { stdout } = await runAsync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Sta', '-Command', script], {
    windowsHide: true,
    timeout: 180000,
  });
  const out = String(stdout || '').trim();
  if (mode === 'mdFiles') {
    let files = [];
    try {
      const parsed = JSON.parse(out || '[]');
      files = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
    } catch { files = []; }
    return { cancelled: files.length === 0, files };
  }
  return { cancelled: !out, path: out };
}

function record(p, source, value, github = '') {
  if (!value) return;
  const last = db.prepare('SELECT version FROM versions WHERE project=? AND source=? AND github=? ORDER BY rowid DESC LIMIT 1').get(p.id, source, github);
  if (last?.version !== value) db.prepare('INSERT INTO versions VALUES(?,?,?,?,?)').run(p.id, source, value, Date.now(), github);
}

/** 提取主版本号用于跨渠道差异判断（如 "0.3.0 (0614185)" vs "v0.3.0" 视为同一主版本） */
function baseVer(v) {
  if (!v) return '';
  const s = String(v).trim().replace(/^v/i, '');
  const sem = s.match(/^(\d+\.\d+(?:\.\d+)?(?:-[\w.]+)?)\b/);
  return sem ? sem[1] : s;
}

function getGithubConfig() {
  let owner = store.getSettingString('github.owner', '');
  if (!owner) {
    const sample = db.prepare("SELECT github FROM projects WHERE github LIKE 'https://github.com/%/%' LIMIT 1").get();
    owner = sample?.github?.match(/^https:\/\/github\.com\/([\w.-]+)\//)?.[1] || '';
  }
  const token = store.getSettingString('githubToken', '');
  const defaultVisibility = store.getSettingString('github.defaultVisibility', 'private') === 'public' ? 'public' : 'private';
  return {
    owner,
    tokenSet: Boolean(token),
    tokenMask: token && token.length >= 8 ? `${token.slice(0, 4)}••••${token.slice(-4)}` : (token ? '已配置' : ''),
    defaultVisibility,
  };
}

function list() {
  const projects = db.prepare('SELECT p.*,i.deployment,i.sync,i.status,i.category FROM projects p LEFT JOIN inventory i ON i.project=p.id ORDER BY updated DESC,id').all();
  for (const p of projects) {
    p.category = p.category || (p.location ? '独立项目' : '构思');
    p.published = p.github ? '已发布' : (p.published === '已发布' ? '已发布' : '未发布');
    p.exists = p.location ? folder(p.location) : null;
    const gm = p.location ? readGitMeta(p.location) : { hasGit: false };
    p.hasGit = gm.hasGit;
    p.gitSyncState = p.location ? (gm.hasGit ? gm.gitSyncState : 'no-git') : '';
    p.local = version(p.location);
    if (p.exists && p.local && p.local !== p.version) {
      db.prepare('UPDATE projects SET version=? WHERE id=?').run(p.local, p.id);
      p.version = p.local;
      record(p, '本地', p.local);
    }
    p.plans = db.prepare('SELECT * FROM plans WHERE project=? ORDER BY done,id DESC').all(p.id);
    p.pendingPlans = p.plans.filter((x) => !x.done).length;
    p.history = db.prepare('SELECT * FROM versions WHERE project=? ORDER BY rowid DESC LIMIT 60').all(p.id);
    p.release = p.history.find((v) => v.github && v.github === p.github)?.version;
    const curVer = p.local || p.version;
    p.displayVersion = displayVersion(p.location, curVer);
    p.releaseDiff = Boolean(p.release && curVer && baseVer(p.release) !== baseVer(curVer));
    p.versionDiff = p.releaseDiff;
  }
  return { projects, candidates: [], githubConfig: getGithubConfig() };
}

function inspect() {
  for (const p of db.prepare('SELECT * FROM projects').all()) {
    const localV = version(p.location);
    if (localV && folder(p.location) && localV !== p.version) {
      db.prepare('UPDATE projects SET version=? WHERE id=?').run(localV, p.id);
      p.version = localV;
    }
    record(p, '登记', p.version);
    record(p, '本地', localV);
  }
}

let running;
async function synchronize() {
  if (running) return running;
  running = (async () => {
    inspect();
    const token = store.getSettingString('githubToken', '');
    for (const p of db.prepare("SELECT * FROM projects WHERE github LIKE 'https://github.com/%'").all()) {
      const repo = p.github.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/?$/)?.[1];
      if (!repo || repo.split('/').some((s) => /^\.+$/.test(s))) continue;
      let status = '暂未连通，保留上次记录', release;
      try {
        const data = await githubApiRequest('GET', `/repos/${repo}/releases?per_page=10`, null, token);
        if (!Array.isArray(data)) throw Error('非预期响应');
        release = data.find((r) => !r.draft && !r.prerelease)?.tag_name;
        if (!release) {
          const repoMeta = await githubApiRequest('GET', `/repos/${repo}`, null, token).catch(() => null);
          status = repoMeta?.private ? '已关联私有仓库' : '已发布仓库，暂无 Release 标签';
        } else {
          status = `远端 Release ${release}`;
        }
      } catch (err) {
        if (/\b(404)\b/.test(err.message || '') && !token) status = '私有仓库或不存在（配置 Token 可核对私有仓）';
        else if (/\b(403|429)\b/.test(err.message || '')) status = 'GitHub API 限流，稍后自动重试';
      }
      if (!db.prepare('SELECT 1 FROM projects WHERE id=? AND github=?').get(p.id, p.github)) continue;
      record(p, 'GitHub', release, p.github);
      // 同步本地最新 Git 版本到登记版本（若为空）
      const localV = version(p.location);
      if (localV && !p.version) db.prepare('UPDATE projects SET version=? WHERE id=?').run(localV, p.id);
      db.prepare('INSERT INTO inventory(project,sync,status) VALUES(?,?,?) ON CONFLICT(project) DO UPDATE SET sync=excluded.sync,status=excluded.status').run(p.id, Date.now(), status);
    }
  })().finally(() => { running = null; });
  return running;
}

/** 通过 curl.exe 调用 GitHub REST API（支持本机系统代理与可选 Token 鉴权） */
async function githubApiRequest(method, apiPath, payload = null, token = '') {
  const url = `https://api.github.com${apiPath}`;
  const args = ['-q', '--globoff', '-sS', '--compressed', '-X', method, '-A', 'ZIAN-Ideas/0.4',
    '-H', 'Accept: application/vnd.github+json',
    '-H', 'X-GitHub-Api-Version: 2022-11-28',
    '--max-time', '20', '-w', '\n%{http_code}'];
  if (token) args.push('-H', `Authorization: Bearer ${token}`);
  const localProxy = await network.proxy();
  if (localProxy) args.push('--proxy', `http://${localProxy}`);
  let tmpFile = '';
  if (payload !== null) {
    tmpFile = path.join(require('node:os').tmpdir(), `zian-gh-${process.pid}-${Date.now()}.json`);
    fs.writeFileSync(tmpFile, JSON.stringify(payload), 'utf8');
    args.push('-H', 'Content-Type: application/json', '--data-binary', `@${tmpFile}`);
  }
  args.push(url);
  try {
    const { stdout } = await runAsync('curl.exe', args, { windowsHide: true, timeout: 25000, maxBuffer: 8 * 1024 * 1024 });
    const idx = stdout.lastIndexOf('\n');
    const bodyText = idx >= 0 ? stdout.slice(0, idx) : stdout;
    const code = Number(idx >= 0 ? stdout.slice(idx + 1).trim() : 0);
    let data = null;
    try { data = bodyText ? JSON.parse(bodyText) : null; } catch { data = { message: bodyText.slice(0, 200) }; }
    if (code < 200 || code >= 300) {
      const msg = data?.errors?.[0]?.message || data?.message || `HTTP ${code}`;
      const err = new Error(`GitHub API (${code}): ${msg}`);
      err.httpCode = code;
      err.payload = data;
      throw err;
    }
    return data;
  } finally {
    if (tmpFile) { try { fs.rmSync(tmpFile, { force: true }); } catch { /* ignore */ } }
  }
}

const SENSITIVE_PATTERNS = [
  /(^|[\\/])\.env(\.|$)/i,
  /\.(db|sqlite|sqlite3|pem|key|pfx|p12)$/i,
  /(^|[\\/])(id_rsa|id_ed25519|credentials\.json|secrets?\.(json|ya?ml))$/i,
  /(^|[\\/])data[\\/].*\.(db|jsonl|log)$/i,
];

const SECRET_CONTENT_PATTERNS = [
  ['GitHub Token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
  ['API Key', /\bsk-[A-Za-z0-9_-]{20,}\b/],
  ['AWS Access Key', /\bAKIA[0-9A-Z]{16}\b/],
  ['私钥内容', /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/],
];
const LOCAL_PATH_PATTERN = /\b[A-Za-z]:\\(?:Users\\[^\\\s"'`]+|Codex|ZIAN_KB|personel_projects)\b|[A-Za-z]:\/(?:Users\/[^\/\s"'`]+|Codex|ZIAN_KB|personel_projects)\b/i;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const BINARY_EXT = /\.(?:png|jpe?g|gif|webp|bmp|ico|pdf|zip|tar|gz|7z|exe|dll|so|dylib|apk|mp3|mp4|mov|wav|woff2?|ttf|otf|pyc|class)$/i;

function readTextSample(fullPath) {
  try {
    const st = fs.statSync(fullPath);
    if (!st.isFile() || st.size === 0 || st.size > 2 * 1024 * 1024) return null;
    const buf = fs.readFileSync(fullPath);
    if (buf.includes(0)) return null; // skip binary
    return buf.toString('utf8');
  } catch { return null; }
}

function detectPrivacyRisks(dir, relFiles) {
  const warnings = [];
  for (const rel of relFiles) {
    const clean = rel.replace(/^["']|["']$/g, '');
    if (SENSITIVE_PATTERNS.some((re) => re.test(clean))) {
      warnings.push(`敏感或本地数据文件: ${clean}`);
      continue;
    }
    try {
      const fullPath = path.join(dir, clean);
      const st = fs.statSync(fullPath);
      if (st.isFile() && st.size > 45 * 1024 * 1024) {
        warnings.push(`大文件 (${(st.size / 1048576).toFixed(1)} MB): ${clean}`);
        continue;
      }
      if (!BINARY_EXT.test(clean)) {
        const text = readTextSample(fullPath);
        if (text) {
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const hit = SECRET_CONTENT_PATTERNS.find(([, re]) => re.test(lines[i]));
            if (hit) {
              warnings.push(`疑似 ${hit[0]}（已脱敏，请勿直接提交）: ${clean}:${i + 1}`);
              break;
            }
          }
        }
      }
    } catch { /* ignore */ }
    if (warnings.length >= 12) break;
  }
  return warnings;
}

function detectPortabilityWarnings(dir, relFiles) {
  const warnings = [];
  for (const rel of relFiles) {
    const clean = rel.replace(/^["']|["']$/g, '');
    if (BINARY_EXT.test(clean) || SENSITIVE_PATTERNS.some((re) => re.test(clean))) continue;
    const text = readTextSample(path.join(dir, clean));
    if (!text) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (LOCAL_PATH_PATTERN.test(line)) {
        warnings.push(`本机绝对路径（建议改为相对路径或环境变量，勿直接忽略源码）: ${clean}:${i + 1}`);
        break;
      }
      const mail = line.match(EMAIL_PATTERN);
      if (mail && !/(?:example\.com|noreply\.github\.com|e\.com)/i.test(mail[0]) && !/user\.email/i.test(line)) {
        warnings.push(`疑似邮箱地址（可按需核对）: ${clean}:${i + 1}`);
        break;
      }
    }
    if (warnings.length >= 12) break;
  }
  return warnings;
}

function licenseFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => (e.isFile() || e.isSymbolicLink()) && /^(?:licen[sc]e|copying)(?:[._-].*)?$/i.test(e.name))
    .map((e) => e.name);
}

function previewGitSync(projectId) {
  const p = db.prepare('SELECT * FROM projects WHERE id=?').get(Number(projectId) || 0);
  if (!p) throw Error('项目不存在');
  if (!folder(p.location)) throw Error('该项目未绑定有效的本地文件夹，无法同步到 GitHub');
  const dir = path.resolve(p.location);
  const git = readGitMeta(dir);
  const ghCfg = getGithubConfig();
  const changedFiles = [];
  let unpushedCommits = [];
  let behindCommits = [];

  if (git.hasGit) {
    for (const line of gitPorcelainLines(dir)) {
      changedFiles.push({ status: line.slice(0, 2).trim() || '?', file: parsePorcelainFile(line) });
    }
    const upRaw = gitSyncCmd(dir, ['log', '@{u}..HEAD', '--oneline']);
    if (upRaw) unpushedCommits = upRaw.split(/\r?\n/).filter(Boolean).slice(0, 20);
    const behindRaw = gitSyncCmd(dir, ['log', 'HEAD..@{u}', '--oneline']);
    if (behindRaw) behindCommits = behindRaw.split(/\r?\n/).filter(Boolean).slice(0, 20);
  } else {
    try {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git') continue;
        changedFiles.push({ status: '新', file: e.isDirectory() ? `${e.name}/` : e.name });
      }
    } catch { /* ignore */ }
  }

  const rels = changedFiles.map((x) => x.file);
  const privacyWarnings = detectPrivacyRisks(dir, rels);
  const portabilityWarnings = detectPortabilityWarnings(dir, rels);
  const remoteUrl = git.github || p.github || '';
  const suggestedRepo = path.basename(dir).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || `project-${p.id}`;
  return {
    id: p.id,
    title: p.title,
    location: dir,
    hasGit: git.hasGit,
    hasCommits: Boolean(git.headSha),
    branch: git.branch || 'main',
    headSha: git.headSha,
    headSubject: git.headSubject,
    remoteUrl,
    suggestedRepo,
    owner: ghCfg.owner,
    tokenSet: ghCfg.tokenSet,
    defaultVisibility: ghCfg.defaultVisibility,
    hasGitignore: fs.existsSync(path.join(dir, '.gitignore')),
    licenseFiles: licenseFiles(dir),
    changedCount: changedFiles.length,
    changedFiles: changedFiles.slice(0, 40),
    unpushedCount: unpushedCommits.length,
    unpushedCommits,
    behindCount: behindCommits.length,
    behindCommits,
    privacyWarnings,
    portabilityWarnings,
  };
}

async function runGit(dir, args, extraEnv = {}) {
  try {
    const { stdout, stderr } = await runAsync('git', ['-C', dir, ...args], {
      windowsHide: true,
      timeout: 120000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, GIT_EDITOR: 'true', ...extraEnv },
    });
    return { stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() };
  } catch (err) {
    const detail = [err.stderr, err.stdout, err.message].filter(Boolean).map((x) => String(x).trim()).join('\n').trim();
    const lines = detail.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const nonHint = lines.filter((l) => !/^hint:/i.test(l));
    const picked = (nonHint.length ? nonHint : lines).slice(-5).join(' ');
    const e = new Error(picked || 'Git 命令执行失败');
    e.gitOutput = detail;
    throw e;
  }
}

async function syncProjectToGithub(b) {
  const p = db.prepare('SELECT * FROM projects WHERE id=?').get(Number(b.id) || 0);
  if (!p) throw Error('项目不存在');
  if (!folder(p.location)) throw Error('本地项目文件夹不存在');
  const dir = path.resolve(p.location);

  // 1) 初始化独立 Git 仓库（绝不触碰父目录）
  if (!hasOwnGit(dir)) {
    if (!b.initGit) throw Error('该目录尚未初始化 Git 仓库，请勾选“自动初始化独立 Git 仓库”');
    await runGit(dir, ['init', '-b', 'main']).catch(() => runGit(dir, ['init']));
    if (b.ensureGitignore !== false && !fs.existsSync(path.join(dir, '.gitignore'))) {
      fs.writeFileSync(
        path.join(dir, '.gitignore'),
        'node_modules/\n.env\n.env.*\n*.log\n__pycache__/\n.DS_Store\n.workbuddy/\ndata/*.db*\n',
        'utf8'
      );
    }
  }

  // 1.5) 检查未完成的合并/变基或游离 HEAD 状态，防止自动提交把冲突标记打进仓库
  const gitDir = resolveGitDir(dir);
  if (gitDir && (
    fs.existsSync(path.join(gitDir, 'MERGE_HEAD')) ||
    fs.existsSync(path.join(gitDir, 'rebase-merge')) ||
    fs.existsSync(path.join(gitDir, 'rebase-apply'))
  )) {
    throw Error('当前仓库存在尚未完成的合并或变基操作，请先在终端处理冲突后再同步');
  }
  const branch = gitSyncCmd(dir, ['symbolic-ref', '--short', '-q', 'HEAD']);
  if (!branch) {
    throw Error('当前仓库处于游离 HEAD 状态（不在具体分支上），请先切换到目标分支后再同步');
  }

  // 已关联的远端可能有本地尚未拉取的许可证，不能用新文件覆盖它。
  const existingLicenses = licenseFiles(dir);
  if (existingLicenses.length && existingLicenses.every((name) => gitSyncCmd(dir, ['check-ignore', name]))) {
    throw Error('项目许可证被 Git 忽略，请调整 .gitignore 后重试');
  }
  const existingTarget = normalizeGithubUrl(b.remoteUrl) || readGitMeta(dir, { bypassCache: true }).github || normalizeGithubUrl(p.github);
  if (!existingLicenses.length && existingTarget) {
    const slug = existingTarget.replace('https://github.com/', '');
    const token = store.getSettingString('githubToken', '');
    let entries;
    try {
      if (process.env.ZIAN_TEST_GIT_REMOTE) {
        const remote = process.env.ZIAN_TEST_GIT_REMOTE;
        const refs = execFileSync('git', ['-C', remote, 'show-ref', '--heads'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        entries = refs ? execFileSync('git', ['-C', remote, 'ls-tree', '--name-only', branch], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/).filter(Boolean).map((name) => ({ name })) : [];
      } else {
        entries = await githubApiRequest('GET', `/repos/${slug}/contents?ref=${encodeURIComponent(branch)}`, null, token);
      }
    } catch (err) {
      if (process.env.ZIAN_TEST_GIT_REMOTE && err.status === 1 && !err.stdout && !err.stderr) entries = [];
      else if (err.httpCode === 409 && /empty/i.test(err.message)) entries = [];
      else if (err.httpCode === 404 || err.httpCode === 409) throw Error('无法确认远端分支是否已有许可证，请先核对远端并同步许可证到本地');
      else throw err;
    }
    if (!Array.isArray(entries)) throw Error('无法核对远端许可证，请稍后重试');
    if (entries.some((e) => /^(?:licen[sc]e|copying)(?:[._-].*)?$/i.test(e.name))) {
      throw Error('远端已有许可证而本地没有，请先将远端许可证同步到本地后重试');
    }
  }
  if (!existingLicenses.length) {
    if (b.commitChanges === false) throw Error('项目缺少许可证，请允许同步前提交以添加 MIT 许可证');
    const text = `MIT License\n\nCopyright (c) ${new Date().getFullYear()} K-An23\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n`;
    fs.writeFileSync(path.join(dir, 'LICENSE'), text, { encoding: 'utf8', flag: 'wx' });
    if (gitSyncCmd(dir, ['check-ignore', 'LICENSE'])) throw Error('LICENSE 被 Git 忽略，请调整 .gitignore 后重试');
  }

  // 2) 若当前分支还有本地未提交改动，同步前默认先暂存并提交（仅显式传 commitChanges === false 时跳过）
  const shouldCommit = b.commitChanges !== false;
  const dirtyLines = gitPorcelainLines(dir);
  let autoCommitted = false;
  if (dirtyLines.length > 0) {
    if (dirtyLines.some((l) => /^(UU|AA|DD|AU|UA|DU|UD)/.test(l.slice(0, 2)))) {
      throw Error('当前分支存在未解决的 Git 冲突文件，请先解决冲突后再同步');
    }
    if (shouldCommit) {
      if (b.enforcePrivacyCheck) {
        const risks = detectPrivacyRisks(dir, dirtyLines.map(parsePorcelainFile));
        if (risks.length) {
          throw Error(`存在未忽略的敏感或大文件（${risks[0]}），请在卡片「同步到 GitHub」中核对 .gitignore`);
        }
      }
      const msg = String(b.commitMessage || 'chore: sync local project updates').trim() || 'chore: sync local project updates';
      await runGit(dir, ['add', '-A']);
      if (gitPorcelainLines(dir, []).length > 0) {
        await runGit(dir, ['commit', '-m', msg]);
        autoCommitted = true;
      }
    }
  }

  let headSha = gitSyncCmd(dir, ['rev-parse', '--short', 'HEAD']);
  if (!headSha) {
    throw Error('当前仓库还没有任何 Git 提交记录，请勾选“同步前先提交本地改动”并填写提交说明');
  }

  // 3) 确定或自动创建远端 GitHub 仓库
  const token = store.getSettingString('githubToken', '');
  const gitMeta = readGitMeta(dir, { bypassCache: true });
  let targetGithub = normalizeGithubUrl(b.remoteUrl) || gitMeta.github || normalizeGithubUrl(p.github);
  let visibilityLabel = '';

  if (b.createRepo && !targetGithub) {
    if (!token) throw Error('尚未配置 GitHub Token：请先在「GitHub 设置」中填入 Personal Access Token（需 repo 权限），或手动填写已有仓库链接');
    const repoName = String(b.repoName || path.basename(dir)).trim();
    if (!/^[\w.-]{1,100}$/.test(repoName)) throw Error('仓库名称仅支持字母、数字、点、下划线和连字符');
    const isPrivate = b.visibility !== 'public';
    visibilityLabel = isPrivate ? '（私有）' : '（公开）';
    const desc = String(p.body || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    try {
      const created = await githubApiRequest('POST', '/user/repos', {
        name: repoName,
        description: desc || undefined,
        private: isPrivate,
      }, token);
      targetGithub = normalizeGithubUrl(created.html_url);
      if (created.owner?.login) store.setSettingString('github.owner', created.owner.login);
    } catch (err) {
      if (err.httpCode === 422 && /already exists/i.test(err.message)) {
        throw Error('同名远端仓库已存在，请先关联并核对其许可证后重试');
      } else {
        throw err;
      }
    }
  }

  if (!targetGithub) {
    throw Error('未检测到关联的 GitHub 仓库：请选择“自动在 GitHub 创建仓库”或填写目标 GitHub 仓库地址');
  }

  // 配置 origin（只写入干净的 HTTPS URL，绝不把 Token 写入 .git/config；测试环境下允许指定本地 bare 远端实测 git push）
  const cleanCloneUrl = process.env.ZIAN_TEST_GIT_REMOTE || `${targetGithub}.git`;
  const existingOrigin = gitSyncCmd(dir, ['remote', 'get-url', 'origin']);
  if (!existingOrigin) {
    await runGit(dir, ['remote', 'add', 'origin', cleanCloneUrl]);
  } else if (process.env.ZIAN_TEST_GIT_REMOTE || normalizeGithubUrl(existingOrigin) !== targetGithub) {
    await runGit(dir, ['remote', 'set-url', 'origin', cleanCloneUrl]);
  }

  // 4) 执行 git push（若远端同分支已有新提交或独立初始提交导致 non-fast-forward，自动先尝试线性变基；遇到无共同祖先或冲突时默认采用本地优先合并，保留远端独有文件且无需强推）
  const netArgs = [];
  const localProxy = await network.proxy();
  if (localProxy) netArgs.push('-c', `http.proxy=http://${localProxy}`, '-c', `https.proxy=http://${localProxy}`);
  const extraEnv = {};
  if (token) {
    const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
    netArgs.push('-c', `http.https://github.com/.extraheader=AUTHORIZATION: basic ${basic}`);
    extraEnv.GIT_TERMINAL_PROMPT = '0';
  }

  let pushResult;
  let integratedMode = ''; // '' | 'rebased' | 'merged-ours'
  const preferLocal = b.conflictStrategy !== 'manual';

  try {
    pushResult = await runGit(dir, [...netArgs, 'push', '--porcelain', '-u', 'origin', branch], extraEnv);
  } catch (pushErr) {
    const rawOut = `${pushErr.gitOutput || ''}\n${pushErr.message || ''}`;
    const isNonFastForward = /(non-fast-forward|fetch first|not have locally|Updates were rejected)/i.test(rawOut);
    if (!isNonFastForward) throw pushErr;

    if (gitPorcelainLines(dir, ['-uno']).length > 0) {
      throw Error('远端分支包含本地尚无的新提交，且当前仍有未提交的本地修改；请勾选“同步前先提交本地改动”后再同步');
    }

    await runGit(dir, [...netArgs, 'fetch', 'origin', branch], extraEnv);
    const hasCommonBase = Boolean(gitSyncCmd(dir, ['merge-base', 'HEAD', 'FETCH_HEAD']));

    let resolved = false;
    if (hasCommonBase) {
      try {
        await runGit(dir, ['rebase', 'FETCH_HEAD'], extraEnv);
        integratedMode = 'rebased';
        resolved = true;
      } catch (rebaseErr) {
        await runGit(dir, ['rebase', '--abort']).catch(() => {});
        if (!preferLocal) {
          const savedNote = autoCommitted ? '（本地未提交改动已先行保存为本地提交）' : '';
          throw Error(`远端分支存在冲突修改，自动线性变基未通过，已安全回滚变基状态${savedNote}。可开启“冲突时以本地最新代码为准自动合并”或在终端手动处理：${rebaseErr.message}`);
        }
      }
    } else if (!preferLocal) {
      const savedNote = autoCommitted ? '（本地未提交改动已先行保存为本地提交）' : '';
      throw Error(`远端仓库与本地仓库为独立初始化的无共同祖先历史${savedNote}；请勾选“远端分叉或独立建仓时自动合并（本地优先）”后再同步`);
    }

    if (!resolved) {
      try {
        await runGit(dir, [
          'merge', '--allow-unrelated-histories', '--no-edit', '-X', 'ours',
          '-m', 'chore: merge remote history (prefer local updates)',
          'FETCH_HEAD',
        ], extraEnv);
      } catch (mergeErr) {
        const curGitDir = resolveGitDir(dir);
        const inMerge = curGitDir && fs.existsSync(path.join(curGitDir, 'MERGE_HEAD'));
        if (!inMerge) throw mergeErr;
        try {
          const unmerged = gitPorcelainLines(dir).filter((l) => /^(UU|AA|DD|AU|UA|DU|UD)/.test(l.slice(0, 2)));
          if (!unmerged.length) throw mergeErr;
          for (const line of unmerged) {
            const code = line.slice(0, 2);
            const relFile = parsePorcelainFile(line);
            if (code === 'DU' || code === 'DD') {
              await runGit(dir, ['rm', '-f', '--', relFile], extraEnv);
            } else {
              await runGit(dir, ['checkout', '--ours', '--', relFile], extraEnv);
              await runGit(dir, ['add', '--', relFile], extraEnv);
            }
          }
          await runGit(dir, ['commit', '--no-edit', '-m', 'chore: merge remote history (prefer local updates)'], extraEnv);
        } catch (fallbackErr) {
          await runGit(dir, ['merge', '--abort']).catch(() => {});
          throw Error(`自动合并远端历史失败（已安全回滚合并状态）：${fallbackErr.message}`);
        }
      }
      integratedMode = 'merged-ours';
    }

    pushResult = await runGit(dir, [...netArgs, 'push', '--porcelain', '-u', 'origin', branch], extraEnv);
    headSha = gitSyncCmd(dir, ['rev-parse', '--short', 'HEAD']) || headSha;
  }

  const ref = 'refs/heads/' + branch;
  const expected = gitSyncCmd(dir, ['rev-parse', 'HEAD']);
  const remote = await runGit(dir, [...netArgs, 'ls-remote', '--refs', 'origin', ref], extraEnv)
    .catch(() => { throw Error('推送命令已完成，但无法复核远端分支，请稍后重试。'); });
  if (!expected || remote.stdout !== expected + '\t' + ref) {
    throw Error('远端分支与本地提交不一致，未确认同步成功。');
  }
  const unchanged = /^=\t/m.test(pushResult.stdout);
  // 5) 回写数据库版本、发布状态与同步记录
  invalidateMetaCache(dir);
  const newVer = version(dir) || p.version;
  db.prepare('UPDATE projects SET github=?, published=?, version=?, updated=? WHERE id=?')
    .run(targetGithub, '已发布', newVer, Date.now(), p.id);
  const updatedProj = db.prepare('SELECT * FROM projects WHERE id=?').get(p.id);
  record(updatedProj, '登记', newVer);
  record(updatedProj, '本地', newVer);
  const integrateText = integratedMode === 'merged-ours'
    ? '合并远端历史（本地优先）'
    : (integratedMode === 'rebased' ? '整合远端' : '');
  const actionDesc = unchanged ? '远端已是最新，无新增推送' : autoCommitted && integrateText
    ? `已自动提交、${integrateText}并推送`
    : autoCommitted
      ? '已自动提交并推送'
      : integrateText
        ? `已${integrateText}并推送`
        : '已推送';
  const statusMsg = `${actionDesc} ${branch}@${headSha}${visibilityLabel}`;
  db.prepare('INSERT INTO inventory(project,sync,status) VALUES(?,?,?) ON CONFLICT(project) DO UPDATE SET sync=excluded.sync,status=excluded.status')
    .run(p.id, Date.now(), statusMsg);

  return {
    github: targetGithub,
    branch,
    commit: headSha,
    version: newVer,
    status: statusMsg,
    autoCommitted,
    integratedRemote: Boolean(integratedMode),
    integratedMode,
  };
}

async function save(b) {
  if (b.action === 'sync') return synchronize();
  if (b.action === 'pickFolder') {
    const picked = await pickNativeDialog({
      mode: b.mode === 'mdFiles' ? 'mdFiles' : 'folder',
      title: b.dialogTitle || '选择本地项目文件夹',
      initialDir: b.initialDir || '',
    });
    if (picked.cancelled) return { cancelled: true };
    if (b.mode === 'mdFiles') return { cancelled: false, files: picked.files };
    if (b.inspect === false) return { cancelled: false, path: picked.path };
    return { cancelled: false, path: picked.path, folderInfo: inspectFolder(picked.path) };
  }
  if (b.action === 'inspectFolder') {
    return { folderInfo: inspectFolder(b.location) };
  }
  if (b.action === 'githubSettings') {
    if (b.owner !== undefined) store.setSettingString('github.owner', String(b.owner || '').trim());
    if (b.defaultVisibility !== undefined) {
      store.setSettingString('github.defaultVisibility', b.defaultVisibility === 'public' ? 'public' : 'private');
    }
    if (b.clearToken) {
      store.setSettingString('githubToken', '');
    } else if (b.token && String(b.token).trim()) {
      store.setSettingString('githubToken', String(b.token).trim());
    }
    return { githubConfig: getGithubConfig() };
  }
  if (b.action === 'githubTest') {
    const token = String(b.token || '').trim() || store.getSettingString('githubToken', '');
    if (!token) throw Error('请先输入 GitHub Personal Access Token 再测试');
    const me = await githubApiRequest('GET', '/user', null, token);
    if (me?.login && !store.getSettingString('github.owner', '')) {
      store.setSettingString('github.owner', me.login);
    }
    return {
      login: me.login,
      name: me.name || me.login,
      publicRepos: me.public_repos ?? 0,
      privateRepos: me.total_private_repos ?? 0,
    };
  }
  if (b.action === 'gitPreview') {
    return { preview: previewGitSync(b.id) };
  }
  if (b.action === 'gitSync') {
    return { syncResult: await syncProjectToGithub(b) };
  }
  if (b.action === 'batchProjects') {
    const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter(Number.isFinite) : [];
    if (!ids.length) throw Error('请先选择要操作的项目');
    if (b.op === 'remove') {
      const snapshot = [];
      db.exec('BEGIN');
      try {
        for (const id of ids) {
          const row = db.prepare('SELECT * FROM projects WHERE id=?').get(id);
          if (!row) continue;
          const inv = db.prepare('SELECT * FROM inventory WHERE project=?').get(id);
          const pl = db.prepare('SELECT * FROM plans WHERE project=?').all(id);
          const vr = db.prepare('SELECT * FROM versions WHERE project=?').all(id);
          snapshot.push({ row, inv, plans: pl, versions: vr });
          db.prepare('DELETE FROM projects WHERE id=?').run(id);
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return { removed: snapshot.length, snapshot };
    }
    if (b.op === 'refreshLocal') {
      let updatedCount = 0;
      for (const id of ids) {
        const row = db.prepare('SELECT * FROM projects WHERE id=?').get(id);
        if (!row || !folder(row.location)) continue;
        const info = inspectFolder(row.location);
        const nextVer = info.version || row.version;
        const nextGh = row.github || info.github;
        const nextPub = nextGh ? '已发布' : '未发布';
        const nextBody = row.body && row.body.trim() ? row.body : (info.body || '');
        db.prepare('UPDATE projects SET version=?, github=?, published=?, body=?, updated=? WHERE id=?')
          .run(nextVer, nextGh, nextPub, nextBody, Date.now(), id);
        updatedCount++;
      }
      inspect();
      return { refreshed: updatedCount };
    }
    if (b.op === 'gitPush') {
      const results = [];
      for (const id of ids) {
        const row = db.prepare('SELECT * FROM projects WHERE id=?').get(id);
        if (!row) continue;
        try {
          const r = await syncProjectToGithub({
            id,
            initGit: false,
            commitChanges: b.commitChanges !== false,
            commitMessage: b.commitMessage || 'chore: sync local project updates',
            enforcePrivacyCheck: true,
            createRepo: false,
          });
          results.push({ id, title: row.title, ok: true, detail: r.status });
        } catch (err) {
          results.push({ id, title: row.title, ok: false, detail: err.message });
        }
      }
      return { results };
    }
    throw Error('未知的批量操作');
  }
  if (b.action === 'restoreProjects' && Array.isArray(b.snapshot)) {
    let restored = 0;
    db.exec('BEGIN');
    try {
      for (const item of b.snapshot) {
        const r = item.row;
        if (!r || !r.title) continue;
        const info = db.prepare('INSERT INTO projects(title,body,location,version,github,published,stage,updated) VALUES(?,?,?,?,?,?,?,?)')
          .run(r.title, r.body || '', r.location || '', r.version || '', r.github || '', r.published || '未发布', r.stage || '未完成', Date.now());
        const newId = info.lastInsertRowid;
        if (item.inv) {
          db.prepare('INSERT INTO inventory(project,deployment,sync,status,category) VALUES(?,?,?,?,?)')
            .run(newId, item.inv.deployment || '', item.inv.sync || 0, item.inv.status || '', item.inv.category || '独立项目');
        }
        for (const pl of item.plans || []) {
          db.prepare('INSERT INTO plans(project,body,done,stamp) VALUES(?,?,?,?)').run(newId, pl.body, pl.done || 0, pl.stamp || Date.now());
        }
        for (const vr of item.versions || []) {
          db.prepare('INSERT INTO versions(project,source,version,stamp,github) VALUES(?,?,?,?,?)').run(newId, vr.source, vr.version, vr.stamp, vr.github || '');
        }
        restored++;
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { restored };
  }

  const title = String(b.title || '').trim();
  const p = db.prepare('SELECT * FROM projects WHERE id=?').get(b.id || 0);
  if (b.action === 'project') {
    const loc = String(b.location || '').trim().replace(/^["']|["']$/g, '');
    const autoInfo = (!p && folder(loc)) ? inspectFolder(loc) : null;
    const finalTitle = title || autoInfo?.title || '';
    if (!finalTitle) throw Error('项目名称不能为空');
    const cleanGh = b.github ? normalizeGithubUrl(b.github) : (autoInfo?.github || '');
    if (b.github && !cleanGh) throw Error('请填写合法的 GitHub 仓库链接（如 https://github.com/用户名/仓库名）');
    if (b.id && !p) throw Error('项目已移除');

    const finalBody = b.body !== undefined && String(b.body) !== '' ? String(b.body) : (b.body === '' && p ? '' : (autoInfo?.body || ''));
    const finalVer = String(b.version || '').trim() || autoInfo?.version || (loc ? version(loc) : '');
    const finalPublished = cleanGh ? '已发布' : (b.published === '已发布' ? '已发布' : '未发布');
    const finalStage = ['已完成', '未完成'].includes(b.stage) ? b.stage : (p?.stage || '未完成');
    const fields = [finalTitle, finalBody, loc ? path.resolve(loc) : '', finalVer, cleanGh, finalPublished, finalStage, Date.now()];

    if (p) db.prepare('UPDATE projects SET title=?,body=?,location=?,version=?,github=?,published=?,stage=?,updated=? WHERE id=?').run(...fields, p.id);
    const id = p?.id || db.prepare('INSERT INTO projects VALUES(NULL,?,?,?,?,?,?,?,?)').run(...fields).lastInsertRowid;
    const deployVal = b.deployment !== undefined ? String(b.deployment || '').trim() : (db.prepare('SELECT deployment FROM inventory WHERE project=?').get(id)?.deployment || '');
    db.prepare('INSERT INTO inventory(project,deployment) VALUES(?,?) ON CONFLICT(project) DO UPDATE SET deployment=excluded.deployment').run(id, deployVal);
    const cat = ['独立项目', '子模块', '研究', '构思'].includes(b.category) ? b.category : (p ? undefined : '独立项目');
    if (cat) db.prepare('UPDATE inventory SET category=? WHERE project=?').run(cat, id);
    if (p && p.github !== fields[4]) db.prepare("UPDATE inventory SET sync=0,status='' WHERE project=?").run(id);
    inspect();
    return { id };
  }
  if (!p) throw Error('项目不存在');
  if (b.action === 'removeProject') return db.prepare('DELETE FROM projects WHERE id=?').run(p.id);
  if (b.action === 'open' && folder(p.location)) {
    if (!process.env.ZIAN_NO_DIALOG) {
      try {
        await runAsync('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
          '-File', path.join(__dirname, '..', 'bin', 'open-folder.ps1'),
        ], {
          windowsHide: true, timeout: 8500,
          env: { ...process.env, ZIAN_OPEN_FOLDER: path.resolve(p.location) },
        });
      } catch {
        await runAsync('explorer.exe', [path.resolve(p.location)], { timeout: 5000 })
          .catch(e => { if (e.code !== 1) throw Error('无法打开项目目录'); });
      }
    }
    return { opened: path.resolve(p.location) };
  }
  if (b.action === 'plan' && b.body?.trim()) return db.prepare('INSERT INTO plans(project,body,stamp) VALUES(?,?,?)').run(p.id, b.body.trim(), Date.now());
  if (b.action === 'finish') return db.prepare('UPDATE plans SET done=1-done WHERE id=? AND project=?').run(b.plan, p.id);
  if (b.action === 'removePlan') return db.prepare('DELETE FROM plans WHERE id=? AND project=?').run(b.plan, p.id);
  throw Error('请检查输入或路径');
}

function start() {
  inspect();
  setInterval(inspect, 300000).unref();
  const check = () => {
    if (db.prepare("SELECT 1 FROM projects p LEFT JOIN inventory i ON p.id=i.project WHERE p.github<>'' AND coalesce(sync,0)<? - CASE WHEN i.status LIKE '已%' OR i.status LIKE '远端%' THEN 86400000 ELSE 3600000 END").get(Date.now())) {
      synchronize().catch(() => console.warn('版本核对暂不可用'));
    }
  };
  check();
  setInterval(check, 3600000).unref();
}

module.exports = { save, list, start, inspect, inspectFolder, getGithubConfig, folder, readmeProject, readme, readmeImage };
