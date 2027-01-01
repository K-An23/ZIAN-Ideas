'use strict';

const http = require('node:http');
const os = require('node:os');
const crypto = require('node:crypto');

function interfaces() {
  const result = [];
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const { family, address, internal } of entries) {
      if (internal || family !== 'IPv4') continue;
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(address)) {
        result.push({ name, address });
      }
    }
  }
  const priority = item => /wlan|wi-fi|无线/i.test(item.name) ? 0 : /virtual|vethernet|vmware/i.test(item.name) ? 2 : 1;
  return result.sort((a, b) => priority(a) - priority(b));
}

function flatten(children) {
  return children.flatMap(n => n.type === 'folder' ? flatten(n.children) : [n]);
}

function snapshot({ title, tagId, relPath, body, updatedAt }) {
  const revision = crypto.createHash('sha256').update(body).digest('hex');
  return { title, tagId, relPath, body, updatedAt, revision };
}

function processNotes(input) {
  const notes = require('./notes');
  const tags = notes.tree().tags.map(({ id, name, color, obsidianMissing, children }) => ({
    id, name, color, obsidianMissing, items: flatten(children).map(({ title, relPath, updatedAt, snippet, wikilinks }) =>
      ({ title, relPath, updatedAt, snippet, wikilinks }))
  }));
  const { action, tagId, title, relPath, body, revision } = input;
  if (action === 'list') return { tags, mobileSchema: 2 };
  if (action === 'tag') {
    const { id, name, color } = notes.addMobileTag(input);
    return { id, name, color };
  }
  const tag = tags.find(t => t.id === tagId);
  if (!tag || tag.obsidianMissing) throw Error('标签目录不可用，请在电脑上检查绑定。');
  if (action === 'save' || action === 'create') {
    if (typeof body !== 'string' || Buffer.byteLength(body) > 4 * 1024 * 1024 - 4096) throw Error('笔记正文过长，请缩短后保存。');
  }
  if (action === 'create') {
    if (typeof title !== 'string' || !title.trim() || title.trim().startsWith('.')) throw Error('请填写有效标题。');
    return snapshot(notes.createNote({ title: title.trim(), tagId, body }).note);
  }
  if (!tag.items.some(item => item.relPath === relPath)) throw Error('笔记已移动或不可用，请刷新。');
  const current = notes.readNote({ tagId, relPath });
  if (action === 'read') return snapshot(current);
  if (action !== 'save') throw Error('不支持此操作');
  if (revision !== snapshot(current).revision) throw Error('电脑上的内容已经变化。请复制当前草稿，重新打开笔记后合并。');
  if (input.toTagId && !tags.some(t => t.id === input.toTagId && !t.obsidianMissing)) throw Error('目标标签不可用');
  return snapshot(notes.saveMobileNote(current, input));
}

module.exports = function mobileAccess({ readBody, json, error, serveStatic, handleApi }) {
  let active;
  function status() {
    const networks = interfaces();
    if (!active) return { networks, running: false };
    const { origin, code, expires, token } = active;
    return { networks, running: true, origin, paired: !!token, code: Date.now() < expires ? code : null, expires };
  }

  async function route(session, req, res) {
    const { origin } = session;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    if (session !== active || 'http://' + req.headers.host !== origin ||
        (req.headers.origin && req.headers.origin !== origin)) return error(res, 403, '无效来源');
    const url = new URL(req.url, origin);
    if (url.origin !== origin) return error(res, 403, '无效来源');
    const path = url.pathname;
    if (req.method === 'GET' && ['/', '/mobile.js', '/mobile-reader.js', '/mobile.css', '/markdown.js'].includes(path)) {
      if (path === '/') url.pathname = '/mobile.html';
      return serveStatic(req, res, url);
    }
    const post = req.method === 'POST' && req.headers['content-type'] === 'application/json';
    if (post && path === '/pair') {
      const { code } = await readBody(req, 256);
      if (!session.code || Date.now() >= session.expires || session !== active) return error(res, 403, '配对码已失效，请在电脑上关闭再开启手机访问。');
      if (code !== session.code) {
        if (++session.failures >= 8) session.code = null;
        return error(res, 403, '配对码错误，请核对电脑上的配对码。');
      }
      session.code = null;
      session.token = crypto.randomBytes(32).toString('hex');
      res.setHeader('Set-Cookie', 'zianMobile=' + session.token + '; Path=/api/; HttpOnly; SameSite=Strict');
      return json(res, 200, { ok: true });
    }
    if (!session.token || !req.headers.cookie?.split(/;\s*/).includes('zianMobile=' + session.token)) {
      return error(res, 401, '请先配对');
    }
    if (req.method === 'GET' && path === '/api/projects') {
      return json(res, 200, { projects: require('./mobile-projects').list() });
    }
    if (path === '/api/video' && session.video && (req.method === 'GET' || post)) {
      const video = require('./video-notes');
      const { provider, codebuddyModel, deepseekModel, defaultDeepSeekModel } = video.modelSettings();
      if (post) {
        const { title, tagId, link } = await readBody(req, 8192);
        if (session !== active) return error(res, 401, '已断开');
        try {
          await video.submit({ title, tagId, link, provider });
        } catch (err) {
          return error(res, 400, err.message);
        }
      }
      const jobs = video.status().map(({ title, state, tagId, relPath }) => ({ title, state, tagId, relPath }));
      return json(res, 200, { jobs, provider, model: provider === 'deepseek' ? deepseekModel || defaultDeepSeekModel : codebuddyModel });
    }
    if (post && path === '/api/plans') {
      const input = await readBody(req, 65536);
      if (session !== active) return error(res, 401, '连接已关闭');
      const projects = require('./mobile-projects');
      projects.applyPlans([input], 'mobile.planAck');
      return json(res, 200, { projects: projects.list() });
    }
    const match = path.match(/^\/api\/projects\/([1-9]\d*)\/(readme|readme-asset)$/);
    if (req.method === 'GET' && match) {
      if (match[2] === 'readme-asset') return handleApi(req, res, url);
      const projects = require('./projects');
      const project = projects.readmeProject(Number(match[1]));
      if (!project) return error(res, 404, '项目已移除');
      const { content, truncated, exists } = await projects.readme(project);
      return json(res, 200, { content, truncated, exists, repoUrl: project.repoUrl });
    }
    if (post && path === '/api/notes') {
      const input = await readBody(req, 26 * 1024 * 1024);
      if (session !== active) return error(res, 401, '连接已关闭');
      try {
        const write = ['create', 'save'].includes(input.action);
        if (!write) {
          const result = processNotes(input);
          if (input.action === 'list') result.video = session.video;
          return json(res, 200, result);
        }
        if (typeof input.draftId !== 'string' || input.draftId.length > 64 || !input.draftId) {
          return error(res, 400, '请重新打开编辑器。');
        }
        // If the response was lost, replay the original result instead of creating a duplicate.
        const digest = crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex');
        const previous = session.writes.get(input.draftId);
        if (previous) {
          if (previous.digest !== digest) return error(res, 409, '此草稿已保存，请复制新修改后重新打开笔记。');
          const note = processNotes({ action: 'read', tagId: previous.tagId, relPath: previous.relPath });
          if (note.revision !== previous.revision) return error(res, 409, '笔记保存后又有更新，请重新打开核对。');
          return json(res, 200, note);
        }
        const saved = processNotes(input);
        const { tagId, relPath, revision } = saved;
        session.writes.set(input.draftId, { digest, tagId, relPath, revision });
        if (session.writes.size > 128) session.writes.delete(session.writes.keys().next().value);
        return json(res, 200, saved);
      } catch (err) {
        return error(res, 400, err.code ? '读写失败，请检查电脑上的笔记目录。' : err.message);
      }
    }
    return error(res, 404, '无此接口');
  }

  async function control({ action, host, video }) {
    if (action === 'stop') {
      active?.server.close();
      active?.server.closeAllConnections();
      active = null;
      return status();
    }
    if (action !== 'start') throw Error('未知指令');
    if (active) return status();
    const networks = interfaces();
    host ??= networks[0]?.address;
    if (!networks.some(item => item.address === host)) throw Error('请先连接局域网');
    const session = { origin: 'http://' + host + ':8788', failures: 0, writes: new Map(), video: video === true,
      code: String(crypto.randomInt(10000000, 100000000)), expires: Date.now() + 300000 };
    const server = http.createServer((req, res) => {
      route(session, req, res).catch(() => {
        if (res.headersSent) res.destroy();
        else error(res, 400, '请求失败，请检查输入或电脑端状态。');
      });
    });
    session.server = server;
    active = session;
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(8788, host, resolve);
      });
    } catch (err) {
      if (active === session) active = null;
      throw err;
    }
    return status();
  }
  return { status, control };
};
