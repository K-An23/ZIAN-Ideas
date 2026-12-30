'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'zian-readme-'));
process.env.ZIAN_DATA_DIR = dir;
process.env.ZIAN_DB = path.join(dir, 'test.db');
const { config } = require('../src/config');
const { server } = require('../src/server');
const { db } = require('../src/store');
require('../src/projects');
require('../public/markdown');

async function test() {
  const root = path.join(dir, 'sample');
  const docs = path.join(root, 'docs');
  fs.mkdirSync(docs, { recursive: true });
  const add = db.prepare("INSERT INTO projects (title,body,location,version,github) VALUES ('Test','','' || ?,'1.0','https://github.com/demo/repo')");
  add.run(root);
  add.run(path.join(dir, 'gone'));
  add.run(path.resolve(__dirname, '..'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  process.env.ZIAN_PORT = String(config.port = server.address().port);
  const get = (suffix, options) => fetch(`http://127.0.0.1:${config.port}/api/projects/${suffix}`, options);
  const image = name => get('1/readme-asset?path=' + encodeURIComponent(name));
  const read = async id => (await get(id + '/readme')).json();
  const cli = (...args) => exec(process.execPath, [path.resolve(__dirname, '../bin/cli.js'), ...args], { windowsHide: true });
  assert.equal((await get('9/readme')).status, 404);
  assert.equal((await get('1/readme?path=C:/README.md')).status, 400);
  assert.equal((await get('1/readme', { method: 'POST' })).status, 405);
  fs.writeFileSync(path.join(root, 'README.txt'), 'ignore');
  fs.writeFileSync(path.join(docs, 'README.md'), 'ignore');
  assert.equal((await read(1)).status, 'missing');
  assert.equal((await read(2)).status, 'directory_unavailable');
  assert.equal((await read(3)).content, fs.readFileSync(path.resolve(__dirname, '../README.md'), 'utf8'));
  const name = 'ReAdMe.MD';
  const file = path.join(root, name);
  const raw = '# 你好\n\n![图](docs/a%20b.PNG)\n\n<img width="360" src="./docs/icon.svg" onerror="bad()">';
  fs.writeFileSync(file, raw);
  const data = await read(1);
  assert.equal(data.fileName, name);
  assert.equal(data.content, raw);
  assert.equal(data.size, Buffer.byteLength(raw));
  assert(data.exists && !data.truncated && Date.parse(data.updatedAt));
  assert.deepEqual(JSON.parse((await cli('project', 'readme', '1')).stdout), data);
  assert.match((await cli('--help')).stdout, /project readme ID/);
  await assert.rejects(cli('project', 'readme', '../1'), { code: 2 });
  await assert.rejects(cli('project', 'readme', '999'), { code: 1 });
  fs.writeFileSync(file, '文'.repeat(200000));
  const large = await read(1);
  assert(large.truncated && large.size === 600000 && !large.content.includes('�'));
  assert.equal(large.content.length, Math.floor(512 * 1024 / 3));

  const png = fs.readFileSync(path.resolve(__dirname, '../docs/images/projects.png'));
  fs.writeFileSync(path.join(docs, 'a b.PNG'), png);
  const pic = await image('docs/a b.PNG');
  assert.equal(pic.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await pic.arrayBuffer()), png);
  fs.writeFileSync(path.join(docs, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>bad()</script></svg>');
  const svg = await image('docs/icon.svg');
  assert.equal(svg.headers.get('content-type'), 'image/svg+xml');
  assert.equal(svg.headers.get('x-content-type-options'), 'nosniff');
  assert.match(svg.headers.get('content-security-policy'), /sandbox; default-src 'none'/);
  await svg.text();
  const direct = await get('1/readme-asset?path=docs/icon.svg', { headers: { 'sec-fetch-dest': 'document' } });
  assert.equal(direct.status, 403);
  const other = path.join(dir, 'sample-other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'private.png'), png);
  fs.symlinkSync(other, path.join(root, 'shortcut'), 'junction');
  for (const bad of ['../sample-other/private.png', '..\\sample-other\\private.png', 'docs/../docs/icon.svg',
    'C:\\private.png', '/private.png', path.join(other, 'private.png'), 'C:private.png', '\\\\host\\x.png',
    'docs/icon.svg:stream.png', 'README.txt', name, 'shortcut/private.png', 'docs/.. /docs/icon.svg']) {
    assert([400, 403, 404].includes((await image(bad)).status), bad);
  }
  fs.unlinkSync(file);
  fs.symlinkSync(other, file, 'junction');
  assert.equal((await read(1)).status, 'unreadable');

  const render = s => globalThis.ZianMarkdown.renderMarkdown(s, { project: data.project });
  const html = render(raw + '\n\n<script>alert(1)</script>\n[x](javascript:bad) [ok](https://example.org)\n'
    + '![no](../private.png) <img src="data:text/html,bad" onload="bad()">\n'
    + '![x" onerror="bad](docs/icon.svg)\n`<img src="evil.png">`\n\n```html\n<img src="bad.png">\n```');
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script| on(?:load|error)="|href="javascript:|src="data:|private\.png|path=(?:evil|bad)\.png/);
  assert.match(html, /\/api\/projects\/1\/readme-asset\?path=docs%2Fa%20b.PNG/);
  assert.match(html, /path=docs%2Ficon.svg" alt="" width="360"/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  const blocks = render('1. step\n   - [x] yes\n   - [ ] no\n2. next\n\n|A|B|\n|---|---|\n|1|2|\n\n> ~~done~~');
  assert.match(blocks, /<ol[^>]*>\s*<li>step\s*<ul/);
  assert.match(blocks, /disabled checked/);
  assert.match(blocks, /readme-table/);
  assert.match(blocks, /<blockquote[^>]*><del>done/);
  assert.match(render('A | B\n--- | ---\nx\\|y | z'), /<td>x\|y<\/td>/);
  assert.match(render('~~~html\n<img src="bad.png">'), /<code class="language-html">&lt;img/);
  assert.match(render('[![badge](docs/a(2).png)](https://example.org)'), /<a [^>]+><img [^>]+a\(2\).png/);
  console.log('PASS README metadata, CLI, UTF-8 limit, image bytes, traversal, junctions, SVG, Markdown and XSS');
}

test().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => {
  server.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
