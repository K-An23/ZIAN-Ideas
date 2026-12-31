'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { promisify } = require('node:util');
const run = promisify(require('node:child_process').execFile);
const { config } = require('./config');
const network = require('./network');

async function download(id, dest) {
  const args = [
    '-q',
    '-fsSL',
    '--proto',
    '=https',
    '--proto-redir',
    '=https',
    '--max-redirs',
    '4',
    '--max-filesize',
    '104857600',
    '--max-time',
    '100',
    '--output',
    dest,
  ];
  const proxy = await network.proxy();
  if (proxy) args.push('--proxy', 'http://' + proxy);
  try {
    await run(process.platform === 'win32' ? 'curl.exe' : 'curl', [...args, 'https://arxiv.org/pdf/' + id], {
      windowsHide: true,
      timeout: 110000,
    });
  } catch {
    throw Error('arXiv PDF 下载失败，请检查网络后重试');
  }
  const file = await fs.promises.open(dest, 'r');
  try {
    const { size } = await file.stat();
    const head = Buffer.alloc(5),
      tail = Buffer.alloc(Math.min(4096, size));
    await file.read(head, 0, 5, 0);
    await file.read(tail, 0, tail.length, size - tail.length);
    if (head.toString() !== '%PDF-' || !tail.includes('%%EOF')) throw Error('未收到完整 PDF');
  } finally {
    await file.close();
  }
}

function arxivDate(id) {
  const digits = id.split('/').pop();
  const year = Number(digits.slice(0, 2));
  return String((year >= 91 ? 1900 : 2000) + year) + '-' + digits.slice(2, 4);
}

function creator(name) {
  const parts = name.trim().split(/\s+/);
  const lastName = parts.pop();
  return { creatorType: 'author', firstName: parts.join(' '), lastName };
}
module.exports = function quickImport(db) {
  const root =
    process.env.ZOTERO_IMPORT_DATA_DIR ||
    process.env.ZOTERO_DATA_DIR ||
    (process.env.ZIAN_DATA_DIR || process.env.ZIAN_DB ? '' : 'D:/zotero_data');
  const queue = path.join(root, 'quick-import');
  const cache = path.resolve(
    process.env.ZIAN_PAPER_CACHE ||
      (process.env.ZIAN_DATA_DIR || process.env.ZIAN_DB
        ? path.join(config.dataDir, 'paper-pdf')
        : 'D:/ZIAN_Cache/ZIAN-Ideas/paper-pdf'),
  );
  db.exec(
    'CREATE TABLE IF NOT EXISTS paper_imports(id TEXT PRIMARY KEY, ticket TEXT, folder TEXT, state TEXT, detail TEXT, item TEXT, attachment TEXT, updated INTEGER)',
  );
  const row = db.prepare('SELECT * FROM paper_imports WHERE id=?');
  const target = (box, ticket) => path.join(queue, box, ticket + '.json');
  const pdf = (ticket) => path.join(cache, ticket + '.pdf');
  const available = () => !!root && ['inbox', 'outbox'].every((box) => fs.existsSync(path.join(queue, box)));
  const update = db.prepare(
    'UPDATE paper_imports SET state=?,detail=?,item=?,attachment=?,updated=? WHERE ticket=?',
  );
  function finish(ticket, state, detail, item = '', attachment = '') {
    update.run(state, detail, item, attachment, Date.now(), ticket);
    if (state !== 'waiting') fs.promises.unlink(pdf(ticket)).catch(() => {});
  }
  // Publishing the queue file is the handoff. A crash after rename must not enqueue another copy.
  for (const r of db.prepare("SELECT ticket FROM paper_imports WHERE state='downloading'").all()) {
    if (root && (fs.existsSync(target('inbox', r.ticket)) || fs.existsSync(target('outbox', r.ticket)))) {
      finish(r.ticket, 'waiting', '等待 Quick Import 回执');
    } else finish(r.ticket, 'failed', '服务已重启，请重新下载');
  }
  function collect() {
    if (!available()) return;
    for (const { ticket } of db.prepare("SELECT ticket FROM paper_imports WHERE state='waiting'").all()) {
      try {
        const receipt = JSON.parse(fs.readFileSync(target('outbox', ticket), 'utf8').replace(/^\uFEFF/, ''));
        const result = receipt.results?.[0];
        if (receipt.error || result?.error || !result?.key || !result.attachment) {
          finish(
            ticket,
            'failed',
            String(receipt.error || result?.error || '未确认 PDF 附件，请重新导入').slice(0, 350),
            result?.key || '',
          );
        } else
          finish(
            ticket,
            'done',
            result.created ? '条目及 PDF 已入库' : '已复用条目并确认 PDF',
            result.key,
            result.attachment,
          );
      } catch (e) {
        if (e.code !== 'ENOENT') finish(ticket, 'failed', 'Quick Import 回执读取失败，请核对插件');
      }
    }
  }
  let chain = Promise.resolve();
  async function publish(p, ticket, folder) {
    const dest = pdf(ticket),
      request = target('inbox', ticket);
    try {
      await fs.promises.mkdir(cache, { recursive: true });
      await download(p.id, dest);
      const entry = {
        itemType: 'preprint',
        title: p.title,
        archiveID: 'arXiv:' + p.id,
        date: arxivDate(p.id),
        url: 'https://arxiv.org/abs/' + p.id,
        abstractNote: p.abstract,
        creators: p.authors.split(/,\s+/).filter(Boolean).map(creator),
        collection: folder.split('/'),
        pdf: dest,
        attachmentTitle: 'Full Text PDF',
      };
      await fs.promises.writeFile(request + '.tmp', JSON.stringify([entry]), { flag: 'wx' });
      await fs.promises.rename(request + '.tmp', request);
    } catch (e) {
      await fs.promises.unlink(request + '.tmp').catch(() => {});
      finish(ticket, 'failed', e.message);
      return;
    }
    finish(ticket, 'waiting', '请保持 Zotero 打开，等待 Quick Import 确认');
  }
  function status() {
    collect();
    return {
      available: available(),
      items: db
        .prepare(
          'SELECT id,state,detail,item,attachment,folder,updated FROM paper_imports ORDER BY updated DESC',
        )
        .all(),
    };
  }
  function submit(papers, collection = 'ZIAN Ideas/论文待读') {
    if (!available()) throw Error('找不到 Quick Import 队列，请打开 Zotero 并启用插件');
    if (typeof collection !== 'string' || collection.length > 240 || /[\x00-\x1f]/.test(collection))
      throw Error('分类路径无效');
    const names = collection.split('/').map((s) => s.trim());
    if (names.some((s) => !s) || names.length > 12) throw Error('用 / 分隔非空的 Zotero 分类名称');
    const folder = names.join('/');
    collect();
    const record = db.prepare(
      "INSERT OR REPLACE INTO paper_imports VALUES(?,?,?,'downloading','排队下载 PDF','','',?)",
    );
    for (const p of papers) {
      const previous = row.get(p.id);
      if (['downloading', 'waiting'].includes(previous?.state)) continue;
      const ticket = randomUUID();
      record.run(p.id, ticket, folder, Date.now());
      chain = chain.then(() => publish(p, ticket, folder)).catch(() => console.warn('论文导入状态写入失败'));
    }
    return status();
  }
  return { status, submit };
};
