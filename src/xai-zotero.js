'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function readLibrary(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;');
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('快照不完整');
    const roots = db
      .prepare(
        `SELECT child.collectionID AS id FROM collections child
      JOIN collections parent ON child.parentCollectionID=parent.collectionID
      WHERE parent.parentCollectionID IS NULL AND parent.libraryID=1 AND child.libraryID=1
        AND lower(trim(parent.collectionName))='xai' AND lower(trim(child.collectionName))='llm'
        AND parent.collectionID NOT IN (SELECT collectionID FROM deletedCollections)
        AND child.collectionID NOT IN (SELECT collectionID FROM deletedCollections)`,
      )
      .all();
    if (roots.length !== 1) throw Error('未能唯一定位 XAI → LLM');
    return db
      .prepare(
        `WITH RECURSIVE tree(id) AS (
        SELECT ? UNION SELECT c.collectionID FROM collections c JOIN tree ON c.parentCollectionID=tree.id
        WHERE c.collectionID NOT IN (SELECT collectionID FROM deletedCollections)
      ), selected(id) AS (
        SELECT DISTINCT i.itemID FROM tree JOIN collectionItems ci ON ci.collectionID=tree.id
        JOIN items i ON i.itemID=ci.itemID JOIN itemTypes t ON t.itemTypeID=i.itemTypeID
        WHERE i.itemID NOT IN (SELECT itemID FROM deletedItems)
        AND t.typeName NOT IN ('note','attachment','annotation')
      ), related(id,itemID) AS (
        SELECT id,id FROM selected UNION ALL SELECT s.id,a.itemID FROM selected s
        JOIN itemAttachments a ON a.parentItemID=s.id WHERE a.itemID NOT IN (SELECT itemID FROM deletedItems)
      )
      SELECT r.id,
        max(CASE WHEN f.fieldName='title' AND r.id=r.itemID THEN v.value END) title,
        group_concat(CASE WHEN f.fieldName IN ('url','extra','DOI') THEN v.value END,char(10)) links
      FROM related r JOIN itemData d ON d.itemID=r.itemID JOIN fields f ON f.fieldID=d.fieldID
      JOIN itemDataValues v ON v.valueID=d.valueID GROUP BY r.id`,
      )
      .all(roots[0].id);
  } finally {
    db.close();
  }
}

async function stamp(file) {
  const s = await fs.stat(file, { bigint: true }).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  });
  return s ? s.size + ':' + s.mtimeNs : '';
}

// Zotero may hold an exclusive lock. SQLite only opens a private, disposable copy.
async function library(tmp, env = process.env) {
  const dir =
    env.ZOTERO_IMPORT_DATA_DIR ||
    env.ZOTERO_DATA_DIR ||
    (env.ZIAN_DATA_DIR || env.ZIAN_DB ? '' : 'D:/zotero_data');
  if (!dir) throw Error('未配置 Zotero 目录');
  const file = path.join(dir, 'zotero.sqlite');
  const state = () => Promise.all(['', '-wal', '-journal'].map((ext) => stamp(file + ext)));
  for (let i = 0; i < 3; i++) {
    const copy = await fs.mkdtemp(path.join(tmp, 'xai-zotero-'));
    const dest = path.join(copy, 'zotero.sqlite');
    try {
      const before = await state();
      if (before[2] && !before[2].startsWith('0:')) continue;
      await fs.copyFile(file, dest);
      if (before[1]) await fs.copyFile(file + '-wal', dest + '-wal');
      if (String(before) !== String(await state())) continue;
      return readLibrary(dest);
    } catch (e) {
      if (i === 2 || (e.code === 'ENOENT' && !(await stamp(file)))) throw e;
    } finally {
      await fs.rm(copy, { recursive: true, force: true });
    }
  }
  throw Error('Zotero 正在写入');
}
module.exports = { library, readLibrary };
