'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'zian-xai-'));
process.env.ZIAN_DATA_DIR = dir;
process.env.ZIAN_DB = path.join(dir, 'test.db');
process.env.ZOTERO_IMPORT_DATA_DIR = dir;
const { parseRss } = require('../src/sources');
const xai = require('../src/xai');
const { db } = require('../src/store');
const desk = require('../src/desk');
const network = require('../src/network');
const { library } = require('../src/xai-zotero');

const file = path.join(dir, 'zotero.sqlite');
const z = new DatabaseSync(file);
const xml = `<rss><channel><item><title><![CDATA[Neurons & circuits]]></title>
<link><![CDATA[https://openai.com/index/example/]]></link>
<description><![CDATA[<div>One </item> <b>Two</b></div>]]></description><pubDate>2026-12-03</pubDate></item>
<item><title>Model Spec</title><link>https://openai.com/policy/</link><pubDate>2026-12-03</pubDate></item></channel></rss>`;
const atom = `<feed><entry><title>New circuits</title><published>2026-12-04</published>
<link rel="self" href="https://example.org/self"/><link rel="alternate" href="https://transformer-circuits.pub/2026/test/index.html"/>
<summary>&lt;p&gt;Test&lt;/p&gt;</summary></entry></feed>`;
const page = `<a href="/2026/test/" class="note"><h3>CoT faithfulness</h3><div class="meta">Published December 22nd, 2026</div></a>`;
const mock = async (url) => {
  if (url.includes('openai.com')) return xml;
  if (url.includes('transformer-circuits.pub')) return atom;
  if (url.includes('alignment.anthropic.com')) return page;
  const first = url.endsWith('/1');
  return JSON.stringify({
    posts: [
      {
        articleType: 'research',
        slug: { current: first ? 'a' : 'b' },
        title: first ? 'NEW — Circuits' : 'Old article',
        publishedOn: '2025-04-01',
      },
    ],
    hasNextPage: first,
  });
};
async function check(id) {
  await desk.save({ action: 'check', id });
  for (let i = 0; i < 200; i++) {
    const t = desk.state().topics.find((t) => t.id === id);
    if (!t.busy) return t;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error('调研超时');
}

(async () => {
  assert.equal(parseRss(xml, 10).length, 2);
  assert.deepEqual(parseRss(xml, 1)[0], {
    title: 'Neurons & circuits',
    url: 'https://openai.com/index/example/',
    snippet: 'One Two',
    meta: { published: '2026-12-03' },
  });
  assert.equal(parseRss(atom, 1)[0].snippet, 'Test');
  assert.equal(parseRss(atom, 1)[0].url, 'https://transformer-circuits.pub/2026/test/index.html');
  assert.equal(
    xai.compare(
      [{ title: 'OpenAI post', url: 'https://openai.com/index/emergent-misalignment/' }],
      [{ links: '10.48550/arXiv.2506.19823' }],
      [],
    ).matched,
    1,
  );
  z.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE collections(collectionID,parentCollectionID,libraryID,collectionName);
    INSERT INTO collections VALUES(1,NULL,1,'XAI'),(2,1,1,'LLM'),(3,2,1,'Sub'),(4,2,1,'Deleted'),(5,NULL,1,'LLM');
    CREATE TABLE deletedCollections(collectionID); INSERT INTO deletedCollections VALUES(4);
    CREATE TABLE collectionItems(collectionID,itemID); INSERT INTO collectionItems VALUES(3,1),(2,1),(3,2),(4,3),(5,4),(3,5);
    CREATE TABLE items(itemID,itemTypeID); INSERT INTO items VALUES(1,1),(2,1),(3,1),(4,1),(5,2);
    CREATE TABLE itemTypes(itemTypeID,typeName); INSERT INTO itemTypes VALUES(1,'document'),(2,'attachment');
    CREATE TABLE deletedItems(itemID); INSERT INTO deletedItems VALUES(2);
    CREATE TABLE itemAttachments(itemID,parentItemID); INSERT INTO itemAttachments VALUES(5,1);
    CREATE TABLE fields(fieldID,fieldName); INSERT INTO fields VALUES(1,'title'),(2,'extra'),(3,'url');
    CREATE TABLE itemData(itemID,fieldID,valueID); INSERT INTO itemData VALUES(1,1,1),(1,2,2),(5,3,3),(2,1,4),(3,1,4),(4,1,4);
    CREATE TABLE itemDataValues(valueID,value); INSERT INTO itemDataValues VALUES(1,'Old article'),(2,'OpenAI Blog: https://openai.com/index/example?utm_source=x'),(3,'https://arxiv.org/pdf/2512.12345v2.pdf'),(4,'New circuits');`);
  const lib = await library(dir);
  assert.equal(lib.length, 1);
  assert.equal(xai.compare([{ url: 'https://arxiv.org/abs/2512.12345' }], lib, []).matched, 1);
  assert.ok(!fs.readdirSync(dir).some((n) => n.startsWith('xai-zotero-')));
  const partial = await xai.scan(dir, [], xai.names, (u) => (u.includes('fellows') ? '' : mock(u)));
  assert.deepEqual(
    partial.checks.map((c) => c.ok),
    [true, true, true, false],
  );
  assert.equal(partial.matched, 2);
  assert.equal(partial.fresh.length, 2);
  assert.equal(xai.compare([{ url: 'https://www.anthropic.com/research/a' }], [], partial.fresh).reported, 1);
  const blocked = await xai.scan(dir, [], xai.names, mock, () => {
    throw Error('locked');
  });
  assert.equal(blocked.fresh.length, 0);
  assert.ok(blocked.checks.every((c) => !c.ok));
  network.text = mock;
  await desk.save({ action: 'xai' });
  await desk.save({ action: 'xai' });
  const topics = desk.state().topics.filter((t) => t.xai);
  assert.equal(topics.length, 1);
  const id = topics[0].id;
  assert.match((await check(id)).status, /新增 2$/);
  assert.match((await check(id)).status, /已推送 2 · 新增 0$/);
  const reports = desk.state().bulletins.filter((b) => b.topic === id);
  assert.equal(reports.length, 1);
  const refs = JSON.parse(reports[0].refs);
  assert.deepEqual(
    refs.map((r) => r.title),
    ['CoT faithfulness', 'New circuits'],
  );
  assert.ok(!JSON.stringify(reports).includes('Old article'));
  await assert.rejects(desk.save({ action: 'source', id, link: '' }));
  await desk.save({ action: 'removeTopic', id });
  assert.equal(db.prepare('SELECT * FROM xai_subscription').get(), undefined);
  console.log('PASS XAI feeds, Zotero WAL snapshot, identity matching, retry and idempotent reports');
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    z.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
