'use strict';
// Local data and queue only. No model, GitHub or Zotero connections.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'zian-reader-'));
process.env.ZIAN_DATA_DIR = dir;
process.env.ZIAN_DB = path.join(dir, 'desk.db');
process.env.ZOTERO_IMPORT_DATA_DIR = dir;
process.env.ZIAN_PAPER_CACHE = path.join(dir, 'pdf');
const outbox = path.join(dir, 'quick-import', 'outbox');
for (const name of [outbox, path.join(dir, 'quick-import', 'inbox')]) fs.mkdirSync(name, { recursive: true });

const { db } = require('../src/store');
const inbox = require('../src/inbox').createInbox(db, () => [
  { id: 10, title: 'Private note name', query: 'deep learning', active: true },
]);
const { handle } = require('../src/paper-library');
const get = (query = '') => handle(new URLSearchParams(query), null, inbox);
const post = (body) => handle(null, body, inbox);
const A = '2612.00001',
  B = '2612.00002';
const guide = (id) => ({
  id,
  topic: '测试',
  title: '译题',
  question: '问题',
  reason: '理由',
  problem: '背景',
  method: '方法',
  finding: '发现',
  evidence: 1,
});
let response,
  request,
  finish = 'stop';
global.fetch = async (url, options) => {
  assert.equal(options.headers.Authorization, 'Bearer fixture');
  request = JSON.parse(options.body);
  return {
    ok: true,
    json: async () => ({
      choices: [{ message: { content: JSON.stringify(response) }, finish_reason: finish }],
    }),
  };
};
async function model(action, ids, items) {
  response = items;
  const job = post({ action, ids, provider: 'deepseek', model: 'test-model' });
  assert.equal(job.state, 'running');
  assert.throws(() => post({ action, ids }), /正在进行/);
  await new Promise((resolve) => setImmediate(resolve));
  return get().job;
}
async function run() {
  const entry = db.prepare(
    "INSERT INTO inbox_entries(day,category,id,announcement,title,authors,abstract) VALUES('2026-12-31','cs.AI',?,'new','Deep learning','A','First. Evidence.')",
  );
  const paper = db.prepare(
    `INSERT INTO inbox_papers(id,entry,kind,categories,matches,backfill) VALUES(?,?,'new','["cs.AI"]','{}',0)`,
  );
  db.exec('BEGIN');
  for (let i = 1; i <= 601; i++) {
    const id = '2612.' + String(i).padStart(5, '0');
    paper.run(id, entry.run(id).lastInsertRowid);
  }
  db.exec('COMMIT');
  const first = get('cursor=');
  assert.equal(first.papers.length, 600);
  assert.equal(first.next, '2612.00600');
  assert.deepEqual(first.papers[0].matches, [10]);
  assert.deepEqual(
    get('cursor=' + first.next).papers.map((p) => p.id),
    ['2612.00601'],
  );
  assert.throws(() => get('cursor=bad'));
  const mark = (ids) => post({ action: 'mark', field: 'saved', ids, value: true });
  assert.throws(() => mark([A, '2612.99999']));
  assert.equal(inbox.status().counts.saved, 0);
  assert.equal(mark([A, A, B]).changed, 2);
  assert.equal(inbox.status().counts.saved, 2);

  delete process.env.DEEPSEEK_API_KEY;
  assert.throws(() => post({ action: 'guide', provider: 'deepseek', ids: [A] }), /DEEPSEEK_API_KEY/);
  process.env.DEEPSEEK_API_KEY = 'fixture';
  assert.deepEqual((await model('recommend', [A, B], [guide(B), guide(A)])).results, [B, A]);
  assert.equal(request.model, 'test-model');
  assert.match(request.messages[0].content, /deep learning/);
  assert.doesNotMatch(request.messages[0].content, /Private note name/);
  assert.equal(get('id=' + B).guide[8], 'Evidence.');
  assert.equal(get('cursor=').papers[1].priority, 0);
  assert.equal((await model('guide', [B], [guide(A)])).state, 'failed');
  assert.equal((await model('recommend', [A, B], [guide(B), guide(B)])).state, 'failed');
  assert.equal((await model('guide', [B], [{ ...guide(B), evidence: 8 }])).state, 'failed');
  finish = 'length';
  assert.equal((await model('guide', [B], [guide(B)])).state, 'failed');
  assert.equal(get('id=' + B).guide[8], 'Evidence.');
  finish = 'stop';
  assert.equal((await model('guide', [B], [guide(B)])).state, 'done');
  assert.equal(get('cursor=').papers[1].recommended, 1);
  db.prepare('UPDATE inbox_entries SET abstract=? WHERE id=?').run('Changed.', B);
  assert.equal(get('id=' + B).guide, null);
  assert.equal(get('cursor=').papers[1].recommended, 0);

  assert.throws(() => post({ action: 'zotero', ids: [A], collection: 'a//b' }), /分类/);
  const pending = db.prepare("INSERT INTO paper_imports(id,ticket,state) VALUES(?,?,'waiting')");
  pending.run(A, 'one');
  pending.run(B, 'two');
  assert(get().zotero.items.every((i) => i.state === 'waiting'));
  const receipt = (name, item) =>
    fs.writeFileSync(path.join(outbox, name + '.json'), JSON.stringify({ results: [item] }));
  receipt('one', { key: 'key1' });
  receipt('two', { key: 'key2', attachment: 'file2', created: false });
  const { items } = get().zotero;
  assert.equal(items.find((i) => i.id === A).state, 'failed');
  assert.equal(items.find((i) => i.id === B).state, 'done');
  assert.equal(items.find((i) => i.id === B).attachment, 'file2');
  console.log(
    'PASS paper pagination, atomic marks, recommendation, evidence, cache invalidation and PDF receipts',
  );
}
run()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
