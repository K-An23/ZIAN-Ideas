'use strict';

const { spawnSync } = require('node:child_process');
const { synchronize } = require('./nutstore');
const store = require('./store');

const repo = 'K-An23/ZIAN-Ideas-Sync';
const maximum = 20 * 1024 * 1024;
const gh = process.env.ZIAN_GH || 'gh';

function credential() {
  const result = spawnSync(gh, ['auth', 'token', '--hostname', 'github.com'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  if (result.status || !result.stdout.trim()) throw Error('请先在电脑登录 GitHub CLI。');
  return result.stdout.trim();
}

function client(token, repository = repo, fetcher = fetch) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) throw Error('GitHub 仓库名称无效');
  const root = 'https://api.github.com/repos/' + repository;
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'ZIAN-Ideas' };
  async function get(path, init = {}) {
    return fetcher(root + path, { ...init, headers: { ...headers, ...init.headers },
      redirect: 'error', signal: AbortSignal.timeout(90000) });
  }
  return async (side, payload) => {
    if (side === 'init') return;
    if (!['desktop', 'phone'].includes(side)) throw Error('同步文件无效');
    const project = await get('');
    if (!project.ok || !(await project.json()).private) throw Error('GitHub 仓库不可访问或并非私有，已停止同步。');
    const path = '/contents/' + side + '-v1.json';
    const metadata = await get(path);
    if (metadata.status !== 404 && !metadata.ok) throw Error('GitHub 读取失败（HTTP ' + metadata.status + '）');
    const entry = metadata.status === 404 ? null : await metadata.json();
    if (payload !== undefined) {
      const bytes = Buffer.from(JSON.stringify(payload));
      if (bytes.length > maximum) throw Error('同步数据超过 20 MiB，请缩小同步范围。');
      const data = { message: 'sync: update ' + side, content: bytes.toString('base64') };
      if (entry) data.sha = entry.sha;
      const saved = await get(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      if (!saved.ok) throw Error('GitHub 写入失败（HTTP ' + saved.status + '），请重试。');
      return true;
    }
    if (!entry) return null;
    if (entry.type !== 'file' || !/^[0-9a-f]{40}$/.test(entry.sha) || entry.size > maximum) throw Error('GitHub 同步文件无效或过大');
    const blob = await get('/git/blobs/' + entry.sha);
    if (!blob.ok) throw Error('GitHub 文件读取失败（HTTP ' + blob.status + '）');
    const data = await blob.json();
    if (data.encoding !== 'base64') throw Error('GitHub 文件格式无效');
    const bytes = Buffer.from(data.content, 'base64');
    if (bytes.length > maximum || bytes.length !== entry.size) throw Error('GitHub 文件长度无效');
    return JSON.parse(bytes.toString('utf8'));
  };
}

async function sync() {
  return synchronize(repo, client(credential()), true, { stateKey: 'githubSync.v1', planKey: 'githubSync.planAck',
    statusKey: 'githubSync.status', lockFile: 'github-sync-lock.db' });
}
function status() { return { repo, last: store.getSetting('githubSync.status', { at: null }) }; }
module.exports = { client, sync, status, repo };
if (require.main === module) {
  const command = process.argv[2] || 'status';
  Promise.resolve().then(() => command === 'status' ? status() : command === 'sync' ? sync() : Promise.reject(Error('使用 status 或 sync')))
    .then(data => console.log(JSON.stringify(data))).catch(err => { console.error(err.message); process.exitCode = 1; });
}
