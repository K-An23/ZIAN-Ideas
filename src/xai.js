'use strict';
const { parseRss, decodeEntities } = require('./sources');
const network = require('./network');
const zotero = require('./xai-zotero');

const sources = {
  OpenAI: ['https://openai.com/news/rss.xml'],
  'Transformer Circuits': ['https://transformer-circuits.pub/feed.xml'],
  'Anthropic Research': ['https://www.anthropic.com/listing/team-interpretability/default/1'],
  'Alignment Blog': [
    'https://alignment.anthropic.com/',
    'https://alignment.anthropic.com/fellows/',
    'https://alignment.anthropic.com/reports/',
  ],
};
const names = Object.keys(sources);

async function download(url) {
  try {
    return await network.text(url);
  } catch {
    // Some Windows installations cannot check the issuer via Schannel.
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw Error('HTTP ' + r.status);
    let size = 0;
    const parts = [];
    for await (const chunk of r.body) {
      size += chunk.length;
      if (size > 5900000) throw Error('页面过大');
      parts.push(chunk);
    }
    return Buffer.concat(parts).toString('utf8');
  }
}

async function research(url, request) {
  // Same public JSON pagination as "See more" on the Interpretability team page.
  const rows = [];
  for (let page = 1; page <= 30; page++) {
    const data = JSON.parse(await request(new URL(String(page), url).href));
    if (!data.posts?.length || typeof data.hasNextPage !== 'boolean') throw Error('分页格式变化');
    for (const x of data.posts) {
      const slug = x.slug?.current;
      if (
        x.articleType !== 'research' ||
        !slug ||
        !/^[a-z0-9-]+$/.test(slug) ||
        !x.title ||
        !Date.parse(x.publishedOn)
      )
        throw Error('文章信息不完整');
      rows.push({
        title: decodeEntities(x.title),
        url: 'https://www.anthropic.com/research/' + slug,
        published: Date.parse(x.publishedOn),
        snippet: decodeEntities(x.seoDescription || '').slice(0, 600),
        source: 'Anthropic Research',
        official: true,
      });
    }
    if (!data.hasNextPage) return rows;
  }
  throw Error('超出分页上限');
}

function alignment(html) {
  const rows = [];
  for (const m of html.matchAll(/<a\s+[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const title = decodeEntities(m[2].match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1]);
    if (!title) continue;
    const field = (k) =>
      decodeEntities(m[2].match(new RegExp('<div class="' + k + '">([\\s\\S]*?)</div>', 'i'))?.[1]);
    const date = field('meta').match(/[A-Z][a-z]+ \d{1,2}(?:st|nd|rd|th)?, \d{4}/)?.[0];
    rows.push({
      url: m[1],
      title,
      snippet: field('description'),
      published: date ? Date.parse(date.replace(/(\d)(st|nd|rd|th)/, '$1') + ' UTC') : 0,
    });
  }
  return rows;
}

// The two broad feeds also carry unrelated announcements and safety news.
function relevant(r) {
  const core =
    /interpretabil|interpretable|mechanistic|neurons?\b|sparse circuits|dictionary learning|sparse autoencoder|feature steering|activation (atlas|oracle)|persona vectors?|monosemantic|superposition|introspect|model internals|\bprobes?\b|lie detect|influence functions?|chains?[- ]of[- ]thought|\bcot\b|faithfulness|scratchpad|hidden objectives?|alignment audit|auditing agents?/i;
  if (/grants?\b|model spec|fellowship|applications open|call for proposals/i.test(r.title)) return false;
  return (
    core.test(r.title) ||
    /microscope|extracting concepts|monitorability|model diffing/i.test(r.title) ||
    /mechanistic interpretability|interpretability tools|internal features?|sparse autoencoders?|chain[s]?[- ]of[- ]thought (monitor|reasoning)|monitoring chains?[- ]of[- ]thought|alignment auditing (methods|techniques)|progress in alignment auditing/i.test(
      r.snippet,
    ) ||
    /\/chain-of-thought-monitoring\/?$/.test(r.url)
  );
}

function parse(name, url, raw) {
  const candidates =
    name === 'Alignment Blog'
      ? alignment(raw)
      : parseRss(raw, 5000).map((r) => ({ ...r, published: Date.parse(r.meta.published) }));
  const rows = [];
  for (const r of candidates) {
    let u;
    try {
      u = new URL(r.url, url);
    } catch {
      continue;
    }
    if (u.username || u.password || !r.title || !r.published) continue;
    if (
      u.origin !== new URL(url).origin &&
      !(
        name === 'Alignment Blog' &&
        u.origin === 'https://www.anthropic.com' &&
        u.pathname.startsWith('/research/')
      )
    )
      continue;
    if (name === 'Transformer Circuits' && !/^\/20\d\d\/(?!exercises|videos|garcon)/.test(u.pathname))
      continue;
    rows.push({
      source: name,
      official: true,
      title: r.title,
      url: u.href,
      published: r.published,
      snippet: r.snippet.slice(0, 600),
    });
  }
  if (!rows.length) throw Error('未解析到有效文章');
  return name === 'OpenAI' || name === 'Alignment Blog' ? rows.filter(relevant) : rows;
}

const aliases = new Map([
  [
    'anthropic.com/research/scaling-laws-and-interpretability-of-learning-from-repeated-data',
    'arxiv:2205.10487',
  ],
  ['openai.com/index/interpretable-machine-learning-through-teaching', 'arxiv:1711.00694'],
  ['openai.com/index/interpretable-and-pedagogical-examples', 'arxiv:1711.00694'],
  ['openai.com/index/emergent-misalignment', 'arxiv:2506.19823'],
  ['openai.com/index/understanding-neural-networks-through-sparse-circuits', 'arxiv:2511.13653'],
  ['openai.com/index/extracting-concepts-from-gpt-4', 'arxiv:2406.04093'],
  ['transformer-circuits.pub/2026/workspace', 'arxiv:2607.15495'],
  [
    'anthropic.com/research/crosscoder-model-diffing',
    'transformer-circuits.pub/2025/crosscoder-diffing-update',
  ],
  ['anthropic.com/research/features-as-classifiers', 'transformer-circuits.pub/2024/features-as-classifiers'],
  [
    'anthropic.com/research/studying-large-language-model-generalization-with-influence-functions',
    'anthropic.com/research/influence-functions',
  ],
]);
function identities(r) {
  const keys = new Set(r.identities || []);
  const title = r.title
    ?.normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
  if (title) keys.add('title:' + title);
  const text = [r.links, r.url].join('\n');
  for (const m of text.matchAll(/(?:arxiv[:.]\s*|arxiv\.org\/(?:abs|pdf|html)\/)(\d{4}\.\d{4,5})/gi))
    keys.add('arxiv:' + m[1]);
  for (const m of text.matchAll(/https?:\/\/[^\s<>"\]]+/gi)) {
    try {
      const u = new URL(m[0]);
      const key = u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/(?:index\.html)?$/, '');
      keys.add(aliases.get(key) || key);
    } catch {}
  }
  return [...keys];
}

function compare(rows, library, history) {
  const index = (rs) => new Set(rs.flatMap(identities));
  const known = index(library),
    seen = index(history);
  // Join alternate titles and URLs before matching against Zotero or earlier reports.
  const groups = new Set(),
    byKey = new Map();
  for (const row of rows) {
    const keys = identities(row);
    const related = new Set(keys.map((k) => byKey.get(k)).filter(Boolean));
    const group = related.values().next().value || { row, keys: new Set() };
    groups.add(group);
    for (const other of related)
      if (other !== group) {
        groups.delete(other);
        for (const k of other.keys) keys.push(k);
      }
    for (const k of keys) {
      group.keys.add(k);
      byKey.set(k, group);
    }
  }
  const fresh = [];
  let matched = 0,
    reported = 0;
  for (const { row, keys } of groups) {
    if ([...keys].some((k) => known.has(k))) matched++;
    else if ([...keys].some((k) => seen.has(k))) reported++;
    else fresh.push({ ...row, identities: [...keys] });
  }
  return { fresh: fresh.sort((a, b) => b.published - a.published), unique: groups.size, matched, reported };
}

async function scan(tmp, history, selected = names, request = download, read = zotero.library) {
  const checks = await Promise.all(
    selected.map(async (name) => {
      const start = Date.now();
      const pages = await Promise.allSettled(
        sources[name].map(async (url) =>
          name === 'Anthropic Research' ? research(url, request) : parse(name, url, await request(url)),
        ),
      );
      const rows = pages.flatMap((p) => p.value || []);
      const failed = pages.filter((p) => p.status === 'rejected').length;
      return {
        name,
        start,
        rows,
        ok: !failed,
        detail: rows.length + ' 篇相关' + (failed ? ' · ' + failed + ' 页失败' : ''),
      };
    }),
  );
  let library;
  try {
    library = await read(tmp);
  } catch {
    for (const c of checks) {
      c.ok = false;
      c.detail += ' · 无法核对 Zotero';
    }
    return { checks, fresh: [], status: '无法核对 Zotero XAI → LLM，暂缓发布并重试' };
  }
  const result = compare(
    checks.flatMap((c) => c.rows),
    library,
    history,
  );
  const status =
    '来源 ' +
    checks.filter((c) => c.ok).length +
    '/' +
    checks.length +
    ' · 去重后 ' +
    result.unique +
    ' · Zotero 已有 ' +
    result.matched +
    ' · 已推送 ' +
    result.reported +
    ' · 新增 ' +
    result.fresh.length;
  return { ...result, checks, status };
}

function digest(rows, stamp) {
  const recent = rows.filter((r) => r.published >= stamp - 30 * 86400000).length;
  return (
    '近 30 天发布 ' +
    recent +
    ' 篇 · 更早发布 ' +
    (rows.length - recent) +
    ' 篇\n' +
    rows
      .slice(0, 3)
      .map(
        (r, i) => new Date(r.published).toISOString().slice(0, 10) + ' · ' + r.title + ' [' + (i + 1) + ']',
      )
      .join('\n')
  );
}
module.exports = { names, sources, parse, compare, scan, digest };
