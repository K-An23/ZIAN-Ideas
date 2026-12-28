'use strict';

/**
 * 类 Obsidian 文件树笔记与单标签色彩同步引擎（零外部依赖）
 *
 * 设计要点：
 *  1. 一篇笔记严格只归属 1 个标签（对应文件树顶层的一个带专属颜色的标签目录）。
 *  2. 未绑定 Obsidian 路径时，该标签下的文件树存放在本机 `data/notes/<标签安全目录名>/`。
 *  3. 绑定到某个本机 Obsidian 文件夹路径时：
 *     - 先将该标签在 `data/notes/<标签>/` 下已有的 `.md` 笔记（含子目录）并集考入目标 Obsidian 路径：
 *       · 目标不存在 -> 直接考入；
 *       · 目标存在且正文相同 -> 跳过；
 *       · 目标存在但内容不同 -> 保存为 `<原名> (本地合并).md`，绝不覆盖两边任何一篇笔记；
 *       · 目标 Obsidian 路径下原有的其他 `.md` 笔记完整保留。
 *     - 随后直接以该 Obsidian 文件夹作为该标签的真实读写根目录（两边操作同一份 `.md` 文件，零延迟同步）。
 *  4. 解绑时默认可将当前目录内的 `.md` 笔记快照留存回本地目录，防止笔记从工作台消失。
 */

const fs = require('node:fs');
const path = require('node:path');
const store = require('./store');
const { config } = require('./config');

const TAG_PALETTE = [
  { key: 'green', label: '森林绿', hex: '#1f7a53', soft: '#e3f3eb' },
  { key: 'blue', label: '湖青蓝', hex: '#1d6fa5', soft: '#e5f1fa' },
  { key: 'indigo', label: '靛青蓝', hex: '#4b50b8', soft: '#ececfa' },
  { key: 'amber', label: '暖琥珀', hex: '#b86b19', soft: '#fbf0df' },
  { key: 'plum', label: '烟粉紫', hex: '#8d4678', soft: '#f6eaf2' },
  { key: 'teal', label: '松石青', hex: '#16797d', soft: '#e2f3f3' },
  { key: 'coral', label: '陶土红', hex: '#b84a39', soft: '#faeae7' },
  { key: 'olive', label: '橄榄绿', hex: '#587828', soft: '#eef4e3' },
  { key: 'slate', label: '石板灰', hex: '#4d5e6d', soft: '#eaeff3' },
];

const DEFAULT_TAGS = [
  { id: 'tag-project', name: '项目构思', color: 'green', obsidianPath: '' },
  { id: 'tag-dev', name: '待开发构思', color: 'blue', obsidianPath: '' },
  { id: 'tag-tech', name: '技术笔记', color: 'indigo', obsidianPath: '' },
  { id: 'tag-daily', name: '日常灵感', color: 'amber', obsidianPath: '' },
  { id: 'tag-essay', name: '感触随笔', color: 'plum', obsidianPath: '' },
];

const SKIP_DIRS = new Set(['.obsidian', '.git', '.trash', '.workbuddy', '.copilot', '.opencode', 'node_modules']);
const MAX_MD_BYTES = 4 * 1024 * 1024;

function isValidFolder(p) {
  try {
    return Boolean(p) && /^[A-Za-z]:[\\/]/.test(p) && fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function sanitizeSegment(raw, fallback = '未命名') {
  const clean = String(raw || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, 96);
  return clean || fallback;
}

function toPosix(rel) {
  return String(rel || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function localNotesBase() {
  const base = path.join(config.dataDir, 'notes');
  fs.mkdirSync(base, { recursive: true });
  return base;
}

function localDirForTag(tag) {
  const dir = path.join(localNotesBase(), sanitizeSegment(tag.name, tag.id));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function activeDirForTag(tag) {
  if (tag.obsidianPath && isValidFolder(tag.obsidianPath)) {
    return path.resolve(tag.obsidianPath);
  }
  return localDirForTag(tag);
}

/** 路径越界守卫：确保目标始终落在 tagRoot 内部且不触碰隐藏系统目录 */
function safeResolve(tagRoot, relPath, { allowRoot = false } = {}) {
  const root = path.resolve(tagRoot);
  const normRel = toPosix(relPath);
  if (!normRel) {
    if (allowRoot) return { full: root, rel: '' };
    throw Error('文件路径不能为空');
  }
  const segments = normRel.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '.' || seg === '..') throw Error('非法相对路径');
    if (seg.startsWith('.') || SKIP_DIRS.has(seg.toLowerCase())) {
      throw Error(`不允许访问隐藏或系统目录：${seg}`);
    }
  }
  const full = path.resolve(root, ...segments);
  const relCheck = path.relative(root, full);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    throw Error('路径超出当前标签根目录范围');
  }
  return { full, rel: segments.join('/') };
}

function loadTags() {
  const raw = store.getSettingString('notes.tags.v1', '');
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) {
        return parsed.map((t, i) => ({
          id: String(t.id || `tag-${i + 1}`),
          name: sanitizeSegment(t.name, `标签${i + 1}`),
          color: TAG_PALETTE.some((c) => c.key === t.color) ? t.color : TAG_PALETTE[i % TAG_PALETTE.length].key,
          obsidianPath: String(t.obsidianPath || '').trim(),
        }));
      }
    } catch { /* fallback to default */ }
  }
  saveTags(DEFAULT_TAGS);
  return DEFAULT_TAGS.map((t) => ({ ...t }));
}

function saveTags(tags) {
  store.setSettingString('notes.tags.v1', JSON.stringify(tags));
}

function parseFirstLegacyTag(raw) {
  const parts = String(raw || '').split(/[,，;；]+/);
  for (const p of parts) {
    const clean = String(p || '').trim().replace(/^#+/, '').trim();
    if (clean) return sanitizeSegment(clean, '');
  }
  return '';
}

/** 解析 Obsidian Markdown：剥离 YAML frontmatter，保留自定义属性以便回写时不丢字段 */
function splitFrontmatter(rawText) {
  const text = String(rawText ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) {
    return { hasFrontmatter: false, otherLines: [], body: text };
  }
  const body = text.slice(m[0].length).replace(/^\n/, '');
  const fmLines = m[1].split('\n');
  const otherLines = [];
  let skippingTagsList = false;
  for (const line of fmLines) {
    if (/^tags?\s*:/i.test(line)) {
      const rest = line.replace(/^tags?\s*:/i, '').trim();
      skippingTagsList = !rest;
      continue;
    }
    if (skippingTagsList) {
      if (/^\s*-\s+/.test(line)) continue;
      if (/^\S/.test(line)) skippingTagsList = false;
    }
    otherLines.push(line);
  }
  return { hasFrontmatter: true, otherLines, body };
}

/** 构造带唯一标签的 Obsidian Markdown 文本（保留该笔记原有的其他 YAML 属性如 aliases/created 等） */
function composeNoteMarkdown(bodyText, tagName, prevRawText = '') {
  const prev = prevRawText ? splitFrontmatter(prevRawText) : { hasFrontmatter: false, otherLines: [] };
  const cleanBody = String(bodyText ?? '').replace(/\r\n?/g, '\n');
  const fm = ['---', 'tags:', `  - ${tagName}`];
  for (const l of prev.otherLines) {
    if (l.trim()) fm.push(l);
  }
  fm.push('---', '');
  if (!cleanBody.trim()) return fm.join('\n');
  return fm.join('\n') + cleanBody.replace(/^\n/, '') + (cleanBody.endsWith('\n') ? '' : '\n');
}

function uniqueMdPath(dirPath, desiredBaseName) {
  const stem = sanitizeSegment(String(desiredBaseName || '').replace(/\.md$/i, ''), '未命名笔记');
  let candidate = path.join(dirPath, `${stem}.md`);
  let n = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dirPath, `${stem} ${n}.md`);
    n++;
  }
  return candidate;
}

/** 一次性将历史 SQLite ideas 表中的记录自动迁移至单标签文件树（多标签取第 1 个，无标签归入「日常灵感」） */
let migratedChecked = false;
function ensureMigrated(force = false) {
  if (!force && migratedChecked) return;
  migratedChecked = true;
  if (!force && store.getSettingString('notes.migrated.v1', '') === '1') return;

  const tags = loadTags();
  const legacyIdeas = store.listIdeas();
  let tagsChanged = false;

  for (const idea of legacyIdeas) {
    const firstTagName = parseFirstLegacyTag(idea.tags) || '日常灵感';
    let tag = tags.find((t) => t.name.toLowerCase() === firstTagName.toLowerCase());
    if (!tag) {
      const nextColor = TAG_PALETTE[tags.length % TAG_PALETTE.length].key;
      tag = {
        id: `tag-${Date.now().toString(36)}-${tags.length + 1}`,
        name: firstTagName,
        color: firstTagName === '项目构思' ? 'green' : nextColor,
        obsidianPath: '',
      };
      tags.push(tag);
      tagsChanged = true;
    }
    const dir = activeDirForTag(tag);
    fs.mkdirSync(dir, { recursive: true });
    const dest = uniqueMdPath(dir, idea.title || `笔记-${idea.id}`);
    const extraFm = idea.created_at ? `---\ncreated: ${String(idea.created_at).slice(0, 16).replace('T', ' ')}\n---\n` : '';
    fs.writeFileSync(dest, composeNoteMarkdown(idea.body || '', tag.name, extraFm), 'utf8');
  }

  if (tagsChanged) saveTags(tags);
  store.setSettingString('notes.migrated.v1', '1');
}

function extractNoteMeta(bodyText) {
  const clean = String(bodyText || '');
  const withoutCode = clean.replace(/```[\s\S]*?```/g, '');
  const wikilinks = [];
  for (const m of withoutCode.matchAll(/\[\[([^\]|\n#]+)(?:[|#][^\]\n]*)?\]\]/g)) {
    const target = m[1].trim();
    if (target && !wikilinks.includes(target)) wikilinks.push(target);
  }
  const snippet = withoutCode
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s*(\[![A-Za-z]+\][+-]?\s*)?/gm, '')
    .replace(/[*_~`=\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  const charCount = clean.replace(/\s/g, '').length;
  return { wikilinks, snippet, charCount };
}

/** 递归扫描单个标签根目录下的完整文件树（子文件夹 + .md 笔记） */
function scanTagTree(tag) {
  const obsidianBound = Boolean(tag.obsidianPath);
  const obsidianValid = obsidianBound && isValidFolder(tag.obsidianPath);
  const rootDir = obsidianValid ? path.resolve(tag.obsidianPath) : localDirForTag(tag);
  const notesList = [];

  function walk(absDir, relPrefix) {
    let entries = [];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const folders = [];
    const files = [];

    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name.toLowerCase())) continue;
        const childRel = relPrefix ? `${relPrefix}/${e.name}` : e.name;
        const children = walk(path.join(absDir, e.name), childRel);
        folders.push({
          type: 'folder',
          name: e.name,
          relPath: childRel,
          children,
        });
      } else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
        const full = path.join(absDir, e.name);
        try {
          const st = fs.statSync(full);
          if (st.size > MAX_MD_BYTES) continue;
          const raw = fs.readFileSync(full, 'utf8');
          const { body } = splitFrontmatter(raw);
          const meta = extractNoteMeta(body);
          const title = e.name.replace(/\.md$/i, '');
          const childRel = relPrefix ? `${relPrefix}/${e.name}` : e.name;
          const node = {
            type: 'note',
            tagId: tag.id,
            tagName: tag.name,
            title,
            name: e.name,
            relPath: childRel,
            folder: relPrefix,
            updatedAt: Math.round(st.mtimeMs),
            charCount: meta.charCount,
            snippet: meta.snippet,
            wikilinks: meta.wikilinks,
          };
          files.push(node);
          notesList.push(node);
        } catch { /* skip unreadable */ }
      }
    }

    folders.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    files.sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title, 'zh-CN', { numeric: true }));
    return [...folders, ...files];
  }

  const children = walk(rootDir, '');
  return {
    id: tag.id,
    name: tag.name,
    color: tag.color,
    obsidianPath: tag.obsidianPath || '',
    obsidianSynced: obsidianValid,
    obsidianMissing: obsidianBound && !obsidianValid,
    activeRoot: rootDir,
    noteCount: notesList.length,
    children,
    flatNotes: notesList,
  };
}

function tree() {
  ensureMigrated();
  const tags = loadTags();
  const tagTrees = tags.map((t) => scanTagTree(t));
  return {
    palette: TAG_PALETTE,
    tags: tagTrees.map(({ flatNotes, ...rest }) => rest),
    totalNotes: tagTrees.reduce((acc, t) => acc + t.noteCount, 0),
  };
}

function requireTag(tagId) {
  ensureMigrated();
  const tags = loadTags();
  const tag = tags.find((t) => t.id === tagId || t.name === tagId);
  if (!tag) throw Error('所选标签分类不存在');
  return { tags, tag, rootDir: activeDirForTag(tag) };
}

function readNote({ tagId, relPath }) {
  const { tag, rootDir } = requireTag(tagId);
  const { full, rel } = safeResolve(rootDir, relPath);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    throw Error('该笔记文件不存在或已被移动');
  }
  const st = fs.statSync(full);
  const raw = fs.readFileSync(full, 'utf8');
  const { body } = splitFrontmatter(raw);
  return {
    tagId: tag.id,
    tagName: tag.name,
    tagColor: tag.color,
    obsidianSynced: Boolean(tag.obsidianPath && isValidFolder(tag.obsidianPath)),
    filepath: full,
    relPath: rel,
    folder: path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel),
    title: path.basename(full).replace(/\.md$/i, ''),
    body,
    updatedAt: Math.round(st.mtimeMs),
  };
}

function saveNote({ tagId, relPath, body }) {
  const { tag, rootDir } = requireTag(tagId);
  const { full, rel } = safeResolve(rootDir, relPath);
  if (!fs.existsSync(full)) throw Error('目标笔记文件不存在，无法保存');
  const prevRaw = fs.readFileSync(full, 'utf8');
  const nextRaw = composeNoteMarkdown(body, tag.name, prevRaw);
  fs.writeFileSync(full, nextRaw, 'utf8');
  const st = fs.statSync(full);
  const meta = extractNoteMeta(body);
  return {
    tagId: tag.id,
    relPath: rel,
    filepath: full,
    updatedAt: Math.round(st.mtimeMs),
    charCount: meta.charCount,
    snippet: meta.snippet,
    wikilinks: meta.wikilinks,
  };
}

function createNote({ tagId, folder = '', title = '未命名笔记', body = '' }) {
  const { tag, rootDir } = requireTag(tagId);
  const { full: parentFull, rel: parentRel } = safeResolve(rootDir, folder, { allowRoot: true });
  fs.mkdirSync(parentFull, { recursive: true });
  const dest = uniqueMdPath(parentFull, title || '未命名笔记');
  fs.writeFileSync(dest, composeNoteMarkdown(body, tag.name), 'utf8');
  const fileName = path.basename(dest);
  const relPath = parentRel ? `${parentRel}/${fileName}` : fileName;
  return {
    note: readNote({ tagId: tag.id, relPath }),
    noteTree: tree(),
  };
}

function createFolder({ tagId, parentFolder = '', name }) {
  const { rootDir } = requireTag(tagId);
  const cleanName = sanitizeSegment(name, '');
  if (!cleanName) throw Error('文件夹名称不能为空');
  const targetRel = parentFolder ? `${toPosix(parentFolder)}/${cleanName}` : cleanName;
  const { full, rel } = safeResolve(rootDir, targetRel);
  if (fs.existsSync(full)) throw Error(`文件夹「${cleanName}」已存在`);
  fs.mkdirSync(full, { recursive: true });
  return { folderRel: rel, noteTree: tree() };
}

function renameEntry({ tagId, relPath, newName }) {
  const { tag, rootDir } = requireTag(tagId);
  const { full, rel } = safeResolve(rootDir, relPath);
  if (!fs.existsSync(full)) throw Error('要重命名的文件或文件夹不存在');
  const isDir = fs.statSync(full).isDirectory();
  const cleanBase = sanitizeSegment(isDir ? newName : String(newName || '').replace(/\.md$/i, ''), '');
  if (!cleanBase) throw Error('名称不能为空');

  const parentRel = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel);
  const targetFileName = isDir ? cleanBase : `${cleanBase}.md`;
  const nextRel = parentRel ? `${parentRel}/${targetFileName}` : targetFileName;
  const { full: nextFull, rel: safeNextRel } = safeResolve(rootDir, nextRel);

  if (full.toLowerCase() !== nextFull.toLowerCase() && fs.existsSync(nextFull)) {
    throw Error(`同目录下已存在同名${isDir ? '文件夹' : '笔记'}「${cleanBase}」`);
  }
  if (full !== nextFull) {
    fs.renameSync(full, nextFull);
  }
  return {
    tagId: tag.id,
    oldRelPath: rel,
    newRelPath: safeNextRel,
    title: cleanBase,
    filepath: nextFull,
    isDir,
    noteTree: tree(),
  };
}

/** 移动笔记（同标签跨子文件夹，或跨标签改变笔记的唯一标签分类） */
function moveNote({ fromTagId, relPath, toTagId, toFolder = '' }) {
  const src = requireTag(fromTagId);
  const dst = requireTag(toTagId);
  const { full: srcFull, rel: srcRel } = safeResolve(src.rootDir, relPath);
  if (!fs.existsSync(srcFull) || !fs.statSync(srcFull).isFile()) {
    throw Error('要移动的笔记不存在');
  }
  const { full: dstParentFull, rel: dstParentRel } = safeResolve(dst.rootDir, toFolder, { allowRoot: true });
  fs.mkdirSync(dstParentFull, { recursive: true });

  const baseTitle = path.basename(srcFull).replace(/\.md$/i, '');
  let dstFull = path.join(dstParentFull, `${baseTitle}.md`);
  if (srcFull.toLowerCase() === dstFull.toLowerCase() && src.tag.id === dst.tag.id) {
    return { tagId: dst.tag.id, relPath: srcRel, filepath: srcFull, noteTree: tree() };
  }
  if (fs.existsSync(dstFull)) {
    dstFull = uniqueMdPath(dstParentFull, baseTitle);
  }

  const raw = fs.readFileSync(srcFull, 'utf8');
  const { body } = splitFrontmatter(raw);
  const updatedRaw = composeNoteMarkdown(body, dst.tag.name, raw);
  fs.writeFileSync(dstFull, updatedRaw, 'utf8');
  if (srcFull.toLowerCase() !== dstFull.toLowerCase()) {
    fs.rmSync(srcFull, { force: true });
  }
  const dstName = path.basename(dstFull);
  const nextRel = dstParentRel ? `${dstParentRel}/${dstName}` : dstName;
  return {
    tagId: dst.tag.id,
    tagName: dst.tag.name,
    tagColor: dst.tag.color,
    relPath: nextRel,
    filepath: dstFull,
    noteTree: tree(),
  };
}

/** 安全删除：效仿 Obsidian 移入当前根目录下的 `.trash/` 回收站，避免误删不可恢复 */
function deleteEntry({ tagId, relPath }) {
  const { rootDir } = requireTag(tagId);
  const { full } = safeResolve(rootDir, relPath);
  if (!fs.existsSync(full)) throw Error('目标不存在或已被移除');
  const trashDir = path.join(rootDir, '.trash');
  fs.mkdirSync(trashDir, { recursive: true });
  const base = path.basename(full);
  let trashDest = path.join(trashDir, base);
  if (fs.existsSync(trashDest)) {
    const ext = path.extname(base);
    const stem = base.slice(0, base.length - ext.length);
    trashDest = path.join(trashDir, `${stem}-${Date.now()}${ext}`);
  }
  try {
    fs.renameSync(full, trashDest);
  } catch {
    fs.cpSync(full, trashDest, { recursive: true });
    fs.rmSync(full, { recursive: true, force: true });
  }
  return { trashedTo: trashDest, noteTree: tree() };
}

/** 递归将 srcDir 下的全部 .md 与子目录按「取并集」规则考入 dstDir（不覆盖已有异文笔记，不删目标目录原有其他笔记） */
function unionCopyMdTree(srcDir, dstDir, tagName) {
  if (!isValidFolder(srcDir)) return { copied: 0, skippedSame: 0, conflictMerged: 0 };
  fs.mkdirSync(dstDir, { recursive: true });
  if (path.resolve(srcDir).toLowerCase() === path.resolve(dstDir).toLowerCase()) {
    return { copied: 0, skippedSame: 0, conflictMerged: 0 };
  }

  let copied = 0;
  let skippedSame = 0;
  let conflictMerged = 0;

  function copyWalk(curSrc, curDst) {
    let entries = [];
    try { entries = fs.readdirSync(curSrc, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const sFull = path.join(curSrc, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name.toLowerCase())) continue;
        const dSub = path.join(curDst, e.name);
        fs.mkdirSync(dSub, { recursive: true });
        copyWalk(sFull, dSub);
      } else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
        const dFull = path.join(curDst, e.name);
        const sRaw = fs.readFileSync(sFull, 'utf8');
        const sBody = splitFrontmatter(sRaw).body.trim();
        const normalizedRaw = tagName ? composeNoteMarkdown(splitFrontmatter(sRaw).body, tagName, sRaw) : sRaw;

        if (!fs.existsSync(dFull)) {
          fs.mkdirSync(curDst, { recursive: true });
          fs.writeFileSync(dFull, normalizedRaw, 'utf8');
          copied++;
        } else {
          const dRaw = fs.readFileSync(dFull, 'utf8');
          const dBody = splitFrontmatter(dRaw).body.trim();
          if (sBody === dBody) {
            skippedSame++;
          } else {
            const stem = e.name.replace(/\.md$/i, '');
            const mergedPath = uniqueMdPath(curDst, `${stem} (本地合并)`);
            fs.writeFileSync(mergedPath, normalizedRaw, 'utf8');
            conflictMerged++;
          }
        }
      }
    }
  }

  copyWalk(srcDir, dstDir);
  return { copied, skippedSame, conflictMerged };
}

/** 新增或修改标签（名称、颜色） */
function saveTag({ id = '', name, color = 'green' }) {
  ensureMigrated();
  const tags = loadTags();
  const cleanName = sanitizeSegment(name, '');
  if (!cleanName) throw Error('标签名称不能为空');
  const validColor = TAG_PALETTE.some((c) => c.key === color) ? color : 'green';

  const dup = tags.find((t) => t.name.toLowerCase() === cleanName.toLowerCase() && t.id !== id);
  if (dup) throw Error(`标签「${cleanName}」已存在`);

  if (id) {
    const existing = tags.find((t) => t.id === id);
    if (!existing) throw Error('要编辑的标签不存在');
    const oldLocalDir = localDirForTag(existing);
    existing.name = cleanName;
    existing.color = validColor;
    const newLocalDir = path.join(localNotesBase(), sanitizeSegment(cleanName, existing.id));
    if (oldLocalDir.toLowerCase() !== newLocalDir.toLowerCase() && fs.existsSync(oldLocalDir) && !fs.existsSync(newLocalDir)) {
      try { fs.renameSync(oldLocalDir, newLocalDir); } catch { /* ignore */ }
    }
    saveTags(tags);
    return { tag: existing, noteTree: tree() };
  }

  const created = {
    id: `tag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    color: validColor,
    obsidianPath: '',
  };
  localDirForTag(created);
  tags.push(created);
  saveTags(tags);
  return { tag: created, noteTree: tree() };
}

function deleteTag({ id }) {
  ensureMigrated();
  const tags = loadTags();
  if (tags.length <= 1) throw Error('至少需要保留 1 个标签分类');
  const idx = tags.findIndex((t) => t.id === id);
  if (idx < 0) throw Error('标签不存在');
  const scanned = scanTagTree(tags[idx]);
  if (scanned.noteCount > 0) {
    throw Error(`标签「${tags[idx].name}」下还有 ${scanned.noteCount} 篇笔记，请先移动或清理笔记后再删除标签`);
  }
  tags.splice(idx, 1);
  saveTags(tags);
  return { noteTree: tree() };
}

/**
 * 绑定或解绑标签对应的 Obsidian 文件夹路径：
 *  - 绑定时：将当前活跃目录（如本地目录）已有的 .md 笔记并集考入目标 Obsidian 路径，随后直接切换到该路径原地读写。
 *  - 解绑时：默认将当前 Obsidian 路径下的笔记留存一份回本地目录，确保解绑后工作台内笔记不丢失。
 */
function bindTagObsidian({ id, obsidianPath = '', createIfMissing = true, keepLocalSnapshot = true }) {
  ensureMigrated();
  const tags = loadTags();
  const tag = tags.find((t) => t.id === id);
  if (!tag) throw Error('标签不存在');

  const rawTarget = String(obsidianPath || '').trim().replace(/^["']|["']$/g, '');
  const prevActiveDir = activeDirForTag(tag);
  const localDir = localDirForTag(tag);

  // 解绑路径
  if (!rawTarget) {
    let snapshotStats = { copied: 0, skippedSame: 0, conflictMerged: 0 };
    if (tag.obsidianPath && isValidFolder(tag.obsidianPath) && keepLocalSnapshot) {
      snapshotStats = unionCopyMdTree(path.resolve(tag.obsidianPath), localDir, tag.name);
    }
    tag.obsidianPath = '';
    saveTags(tags);
    return {
      unbound: true,
      tag,
      unionStats: snapshotStats,
      noteTree: tree(),
    };
  }

  if (!/^[A-Za-z]:[\\/]/.test(rawTarget)) {
    throw Error('请输入完整的本机绝对路径（例如 D:\\ObsidianVault\\项目构思）');
  }
  const resolvedTarget = path.resolve(rawTarget);
  if (!isValidFolder(resolvedTarget)) {
    if (createIfMissing && isValidFolder(path.dirname(resolvedTarget))) {
      fs.mkdirSync(resolvedTarget, { recursive: true });
    } else {
      throw Error('所选 Obsidian 文件夹不存在，请检查路径或先创建父目录');
    }
  }

  const otherUsingSame = tags.find((t) => t.id !== tag.id && t.obsidianPath && path.resolve(t.obsidianPath).toLowerCase() === resolvedTarget.toLowerCase());
  if (otherUsingSame) {
    throw Error(`该路径已绑定给标签「${otherUsingSame.name}」；由于一篇笔记只归属一个标签，请为不同标签指定不同的子目录`);
  }

  // 并集考入：把先前目录（本地或旧绑定目录）中的全部笔记合并进新 Obsidian 目录，同时保留 Obsidian 目录原有的全部其他笔记
  const unionStats = unionCopyMdTree(prevActiveDir, resolvedTarget, tag.name);
  tag.obsidianPath = resolvedTarget;
  saveTags(tags);

  const afterScan = scanTagTree(tag);
  return {
    unbound: false,
    tag,
    obsidianPath: resolvedTarget,
    unionStats,
    totalInTag: afterScan.noteCount,
    noteTree: tree(),
  };
}

module.exports = {
  TAG_PALETTE,
  DEFAULT_TAGS,
  ensureMigrated,
  tree,
  readNote,
  saveNote,
  createNote,
  createFolder,
  renameEntry,
  moveNote,
  deleteEntry,
  saveTag,
  deleteTag,
  bindTagObsidian,
  splitFrontmatter,
  composeNoteMarkdown,
};
