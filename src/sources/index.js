'use strict';

const { config } = require('../config');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEFAULT_TIMEOUT = 25000;

/** Fetch with timeout + browser-ish headers, always returning text. */
async function fetchText(url, { headers = {}, timeout = DEFAULT_TIMEOUT, method = 'GET', body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      redirect: 'follow',
      body,
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        ...headers,
      },
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, finalUrl: res.url };
  } catch (err) {
    return { ok: false, status: 0, text: '', error: err.name === 'AbortError' ? `超时(${timeout}ms)` : err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, opts = {}) {
  const r = await fetchText(url, { ...opts, headers: { Accept: 'application/json, text/plain, */*', ...(opts.headers || {}) } });
  if (!r.ok) return { ok: false, status: r.status, error: r.error || `HTTP ${r.status}` };
  try {
    return { ok: true, status: r.status, data: JSON.parse(r.text) };
  } catch (err) {
    return { ok: false, status: r.status, error: `JSON 解析失败: ${err.message}` };
  }
}

const NAMED_ENTITIES = {
  nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '', zwj: '',
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ldquo: '“', rdquo: '”',
  lsquo: '‘', rsquo: '’', hellip: '…', mdash: '—', ndash: '–', middot: '·',
  times: '×', divide: '÷', deg: '°', copy: '©', reg: '®', trade: '™',
  bull: '•', dagger: '†', permil: '‰', prime: '′', Prime: '″',
};

const decodeEntities = (s = '') =>
  String(s)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&([a-zA-Z][a-zA-Z0-9]{1,31});/g, (m, name) => NAMED_ENTITIES[name] ?? m)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const cp = Number.parseInt(h, 16);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, d) => {
      const cp = Number(d);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/[\u00a0\u2000-\u200b\u2028\u2029\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Resolve redirect-style result URLs (360 so.com/link?m=..., sogou /link?...) */
async function resolveRedirect(url, { timeout = 12000 } = {}) {
  if (!url) return url;
  const isRedirect = /so\.com\/link\?|sogou\.com\/link\?|bing\.com\/ck\/|google\.com\/url\?/.test(url);
  if (!isRedirect) return url;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: controller.signal, headers: { 'User-Agent': UA } });
    const final = res.url;
    if (final && !/so\.com\/link|sogou\.com\/link|bing\.com\/ck/.test(final)) {
      await res.body?.cancel?.();
      return final;
    }
    // Some engines return an HTML interstitial containing a meta refresh.
    const text = await res.text();
    const meta = text.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]+url=([^"'>\s]+)/i)
      || text.match(/URL=['"]?([^'"\s>]+)/i);
    if (meta) return meta[1];
    return final || url;
  } catch {
    return url;
  } finally {
    clearTimeout(timer);
  }
}

/** Bing wraps links in /ck/a?...&u=a1<base64url> redirects; unwrap them. */
function unwrapBingUrl(href) {
  if (!href) return '';
  if (href.startsWith('http') && !href.includes('bing.com/ck/')) return href;
  try {
    const u = new URL(href, 'https://www.bing.com');
    const raw = u.searchParams.get('u');
    if (raw && raw.startsWith('a1')) {
      const b64 = raw.slice(2).replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      return Buffer.from(padded, 'base64').toString('utf8');
    }
  } catch { /* ignore */ }
  return href;
}

function normalizeUrl(url = '') {
  return String(url).replace(/[#?&]utm_[^&]*/g, '').replace(/\/$/, '');
}

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/;

/**
 * Domains that match query keywords but carry no research value
 * (aggregator shells, transliteration tools, video portals, tool directories).
 */
const JUNK_DOMAINS = [
  'tv.360kan.com', 'fanyi.so.com', 'fanyi.baidu.com', 'translate.google',
  'ai-bot.cn', 'ai-bot.com', 'baike.baidu.com', 'zhihu.com/search',
  'so.com/link', 'bing.com/search', 'baidu.com/s', 'sogou.com/web',
  'zhidao.baidu.com/question', 'wenku.baidu.com', 'docin.com', 'doc88.com',
  'taobao.com', 'tmall.com', 'jd.com', 'pinduoduo.com', '1688.com',
  'kanzhun.com', 'zhipin.com', 'lagou.com', '51job.com',
  'douyin.com/search', 'kuaishou.com/search', 'weibo.com/search',
  'csdn.net/download', 'download.csdn.net', '52pojie.cn/thread',
  'xueshu.baidu.com', 'wanfangdata.com.cn', 'cnki.net',
];

function isJunkUrl(url = '') {
  const u = String(url).toLowerCase();
  if (!u.startsWith('http')) return true;
  return JUNK_DOMAINS.some((d) => u.includes(d));
}

/** Tokenize for relevance scoring: CJK bigrams + latin words. */
function tokenize(text = '') {
  const s = String(text).toLowerCase();
  const tokens = [];
  const latin = s.match(/[a-z0-9][a-z0-9+.#-]{1,}/g) || [];
  tokens.push(...latin);
  const cjkRuns = s.match(/[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff]{2,}/g) || [];
  for (const run of cjkRuns) {
    if (run.length <= 3) { tokens.push(run); continue; }
    for (let i = 0; i < run.length - 1; i++) tokens.push(run.slice(i, i + 2));
  }
  return [...new Set(tokens)].filter((t) => t.length >= 2);
}

/** 0-100 lexical overlap between query and a search result. */
function relevanceScore(query, item) {
  const qTokens = tokenize(query);
  if (!qTokens.length) return 50;
  const haystack = [item.title, item.snippet, item.url, item.meta?.description, item.meta?.full_name, (item.meta?.topics || []).join(' ')]
    .filter(Boolean).join(' ').toLowerCase();
  if (!haystack) return 10;
  const cjkTokens = qTokens.filter((t) => CJK_RE.test(t));
  const latinTokens = qTokens.filter((t) => !CJK_RE.test(t));
  const ratio = (tokens) => (tokens.length ? tokens.filter((t) => haystack.includes(t)).length / tokens.length : null);
  const cjkRatio = ratio(cjkTokens);
  const latinRatio = ratio(latinTokens);
  let score;
  if (latinRatio !== null && cjkRatio !== null) score = latinRatio * 60 + cjkRatio * 40;
  else if (latinRatio !== null) score = latinRatio * 100;
  else score = (cjkRatio ?? 0) * 100;
  return Math.max(0, Math.min(100, Math.round(score)));
}

/* --------------------------- HTML search engines ------------------------- */

/** Parse Bing result page: title/url from <h2><a>, snippet from <p class="b_lineclamp..."> */
function parseBing(html) {
  const out = [];
  const blocks = html.split(/<li class="b_algo"/i).slice(1);
  for (const block of blocks) {
    const h2 = block.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!h2) continue;
    const url = unwrapBingUrl(decodeEntities(h2[1]));
    const title = decodeEntities(h2[2]);
    const snippetMatch =
      block.match(/<p class="b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/i) ||
      block.match(/<p[^>]*class="[^"]*b_paractl[^"]*"[^>]*>([\s\S]*?)<\/p>/i) ||
      block.match(/<div class="b_caption"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i) ||
      block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    if (!title || !url.startsWith('http')) continue;
    out.push({ title, url, snippet: snippetMatch ? decodeEntities(snippetMatch[1]) : '' });
  }
  return out;
}

/** Parse 360 so.com results (urls are so.com/link redirects, resolved later). */
function parseSo360(html) {
  const out = [];
  const blocks = html.split(/<li class="res-list/i).slice(1);
  for (const block of blocks) {
    const a = block.match(/<h3[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    let url = decodeEntities(a[1]);
    if (url.startsWith('//')) url = `https:${url}`;
    if (!url.startsWith('http')) continue;
    const snip = block.match(/<p class="res-desc"[^>]*>([\s\S]*?)<\/p>/i)
      || block.match(/<div class="res-rich[^"]*"[^>]*>([\s\S]*?)<\/div>/i)
      || block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    out.push({ title: decodeEntities(a[2]), url, snippet: snip ? decodeEntities(snip[1]) : '' });
  }
  return out;
}

function parseSogou(html) {
  const out = [];
  const blocks = html.split(/<div class="vrwrap|<div class="rb"/i).slice(1);
  for (const block of blocks) {
    const a = block.match(/<h3[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    let url = decodeEntities(a[1]);
    if (url.startsWith('/link')) url = `https://www.sogou.com${url}`;
    const snip = block.match(/<div class="text-layout"[^>]*>([\s\S]*?)<\/div>/i) || block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    out.push({ title: decodeEntities(a[2]), url, snippet: snip ? decodeEntities(snip[1]) : '' });
  }
  return out;
}

async function searchBing(query, limit) {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${Math.min(limit * 2, 30)}&setlang=zh-CN`;
  const r = await fetchText(url, { headers: { Referer: 'https://www.bing.com/' } });
  if (!r.ok) return { provider: 'bing', ok: false, error: r.error || `HTTP ${r.status}`, results: [] };
  const results = parseBing(r.text).slice(0, limit);
  return { provider: 'bing', ok: true, results };
}

async function searchSo360(query, limit) {
  const url = `https://www.so.com/s?q=${encodeURIComponent(query)}&pn=1`;
  const r = await fetchText(url, { headers: { Referer: 'https://www.so.com/' } });
  if (!r.ok) return { provider: 'so360', ok: false, error: r.error || `HTTP ${r.status}`, results: [] };
  return { provider: 'so360', ok: true, results: parseSo360(r.text).slice(0, limit) };
}

async function searchSogou(query, limit) {
  const url = `https://www.sogou.com/web?query=${encodeURIComponent(query)}`;
  const r = await fetchText(url, { headers: { Referer: 'https://www.sogou.com/' } });
  if (!r.ok) return { provider: 'sogou', ok: false, error: r.error || `HTTP ${r.status}`, results: [] };
  return { provider: 'sogou', ok: true, results: parseSogou(r.text).slice(0, limit) };
}

/** 站点定向检索：知乎/小红书等无公开 API，用搜索引擎的 site: 语法降级检索。 */
async function searchSite(query, limit, site, provider = 'bing') {
  const engine = provider === 'so360' ? searchSo360 : searchBing;
  const r = await engine(`${query} site:${site}`, limit);
  return { ...r, provider: `${provider}:${site}`, site };
}

/* ------------------------------ Bilibili -------------------------------- */

async function searchBilibili(query, limit) {
  const url = `https://api.bilibili.com/x/web-interface/wbi/search/type?search_type=video&keyword=${encodeURIComponent(query)}&page=1`;
  const r = await fetchJson(url, { headers: { Referer: 'https://www.bilibili.com/' } });
  if (!r.ok) return { provider: 'bilibili', ok: false, error: r.error, results: [] };
  const list = r.data?.data?.result || [];
  const results = list.slice(0, limit).map((v) => ({
    title: decodeEntities(v.title),
    url: v.arcurl || `https://www.bilibili.com/video/${v.bvid}`,
    snippet: decodeEntities(v.description || ''),
    meta: {
      author: v.author,
      play: v.play,
      danmaku: v.video_review,
      duration: v.duration,
      bvid: v.bvid,
      pubdate: v.pubdate ? new Date(v.pubdate * 1000).toISOString().slice(0, 10) : '',
    },
  }));
  return { provider: 'bilibili', ok: true, results, total: r.data?.data?.numResults };
}

/** B站视频详情：用于抓取简介、分P、字幕线索。 */
async function bilibiliVideoInfo(bvid) {
  const r = await fetchJson(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`, {
    headers: { Referer: 'https://www.bilibili.com/' },
  });
  if (!r.ok || r.data?.code !== 0) return null;
  const d = r.data.data;
  return {
    bvid: d.bvid,
    title: d.title,
    desc: d.desc,
    duration: d.duration,
    owner: d.owner?.name,
    stat: d.stat,
    pubdate: d.pubdate ? new Date(d.pubdate * 1000).toISOString().slice(0, 10) : '',
    pages: (d.pages || []).map((p) => ({ cid: p.cid, part: p.part })),
  };
}

/* -------------------------------- arXiv --------------------------------- */

function parseArxivXml(xml) {
  const out = [];
  const entries = xml.split(/<entry>/i).slice(1);
  for (const e of entries) {
    const pick = (tag) => {
      const m = e.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
      return m ? decodeEntities(m[1]) : '';
    };
    const id = pick('id');
    const links = [...e.matchAll(/<link[^>]*href="([^"]+)"[^>]*/gi)].map((m) => m[1]);
    const pdf = links.find((l) => l.includes('/pdf/')) || (id ? id.replace('/abs/', '/pdf/') : '');
    out.push({
      title: pick('title'),
      url: id,
      pdf,
      snippet: pick('summary').slice(0, 1200),
      authors: [...e.matchAll(/<name>([\s\S]*?)<\/name>/gi)].map((m) => decodeEntities(m[1])).slice(0, 8),
      published: pick('published').slice(0, 10),
      updated: pick('updated').slice(0, 10),
      categories: [...e.matchAll(/<category[^>]*term="([^"]+)"/gi)].map((m) => m[1]),
    });
  }
  return out;
}

async function searchArxiv(query, limit, { sortBy = 'relevance' } = {}) {
  const q = query.replace(/[^\w\u3400-\u9fff\s:"+\-().]/g, ' ').trim();
  const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(`all:${q}`)}`
    + `&start=0&max_results=${limit}&sortBy=${sortBy}&sortOrder=descending`;
  const r = await fetchText(url, { headers: { Accept: 'application/atom+xml' } });
  if (!r.ok) return { provider: 'arxiv', ok: false, error: r.error || `HTTP ${r.status}`, results: [] };
  const results = parseArxivXml(r.text).map((p) => ({
    title: p.title,
    url: p.url,
    snippet: p.snippet,
    meta: { pdf: p.pdf, authors: p.authors, published: p.published, categories: p.categories },
  }));
  return { provider: 'arxiv', ok: true, results };
}

/* -------------------------------- GitHub -------------------------------- */

async function searchGithub(query, limit, { language } = {}) {
  let q = query;
  if (language) q += ` language:${language}`;
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${limit}`;
  const r = await fetchJson(url, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) return { provider: 'github', ok: false, error: r.error, results: [] };
  const results = (r.data.items || []).map((repo) => ({
    title: `${repo.full_name} — ${repo.description || ''}`.trim(),
    url: repo.html_url,
    snippet: repo.description || '',
    meta: {
      full_name: repo.full_name,
      stars: repo.stargazers_count,
      forks: repo.forks_count,
      language: repo.language,
      topics: repo.topics || [],
      updated: repo.pushed_at ? repo.pushed_at.slice(0, 10) : '',
      open_issues: repo.open_issues_count,
      license: repo.license?.spdx_id || '',
      homepage: repo.homepage || '',
    },
  }));
  return { provider: 'github', ok: true, results, total: r.data.total_count };
}

/* ----------------------------- Hacker News ------------------------------ */

async function searchHackerNews(query, limit) {
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=${limit}`;
  const r = await fetchJson(url);
  if (!r.ok) return { provider: 'hackernews', ok: false, error: r.error, results: [] };
  const results = (r.data.hits || []).map((h) => ({
    title: h.title || h.story_title || '',
    url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
    snippet: (h.story_text || h.comment_text || '').replace(/<[^>]+>/g, ' ').slice(0, 600),
    meta: { points: h.points, comments: h.num_comments, author: h.author, created: (h.created_at || '').slice(0, 10), hn_url: `https://news.ycombinator.com/item?id=${h.objectID}` },
  })).filter((x) => x.title);
  return { provider: 'hackernews', ok: true, results };
}

/* --------------------------------- RSS ---------------------------------- */

function parseRss(xml, limit) {
  const out = [];
  // Protect CDATA from the tag scanner, including literal </item> in article text.
  xml = xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text) =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
  const chunks = xml.split(/<item[\s>]/i).slice(1);
  const entries = chunks.length ? chunks : xml.split(/<entry[\s>]/i).slice(1);
  for (const c of entries.slice(0, limit)) {
    const pick = (tag) => {
      const m = c.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
      return m ? decodeEntities(m[1]) : '';
    };
    let link = pick('link');
    if (!link) {
      const links = c.match(/<link\b[^>]*>/gi) || [];
      const alt = links.find(tag => !/\brel\s*=/i.test(tag) || /\brel\s*=\s*["']alternate["']/i.test(tag));
      link = decodeEntities(alt?.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1]);
    }
    const title = pick('title');
    if (!title || !link) continue;
    const snippet = decodeEntities(pick('description') || pick('summary')).slice(0, 600);
    out.push({ title, url: link, snippet, meta: { published: pick('pubDate') || pick('published') || pick('updated') } });
  }
  return out;
}

async function searchRss(feedUrl, limit, providerId = 'rss') {
  const r = await fetchText(feedUrl);
  if (!r.ok) return { provider: providerId, ok: false, error: r.error || `HTTP ${r.status}`, results: [] };
  return { provider: providerId, ok: true, results: parseRss(r.text, limit) };
}

/* ---------------------------- registry / entry -------------------------- */

const REGISTRY = {
  bing: { label: 'Bing 网页搜索', kind: 'web', search: (q, n) => searchBing(q, n) },
  so360: { label: '360 搜索', kind: 'web', search: (q, n) => searchSo360(q, n) },
  sogou: { label: '搜狗搜索', kind: 'web', search: (q, n) => searchSogou(q, n) },
  bilibili: { label: 'B站视频', kind: 'video', search: (q, n) => searchBilibili(q, n) },
  zhihu: { label: '知乎', kind: 'community', search: (q, n) => searchSite(q, n, 'zhihu.com') },
  xiaohongshu: { label: '小红书', kind: 'community', search: (q, n) => searchSite(q, n, 'xiaohongshu.com') },
  csdn: { label: 'CSDN', kind: 'community', search: (q, n) => searchSite(q, n, 'blog.csdn.net') },
  juejin_site: { label: '掘金站内', kind: 'community', search: (q, n) => searchSite(q, n, 'juejin.cn') },
  arxiv: { label: 'arXiv 论文', kind: 'paper', search: (q, n) => searchArxiv(q, n) },
  github: { label: 'GitHub 仓库', kind: 'code', search: (q, n) => searchGithub(q, n) },
  hackernews: { label: 'Hacker News', kind: 'community', search: (q, n) => searchHackerNews(q, n) },
  infoq: { label: 'InfoQ 中文 RSS', kind: 'rss', search: (q, n) => searchRss('https://www.infoq.cn/feed', n, 'infoq') },
  juejin: { label: '掘金 RSS', kind: 'rss', search: (q, n) => searchRss('https://juejin.cn/rss', n, 'juejin') },
  hnfront: { label: 'HN 首页 RSS', kind: 'rss', search: (q, n) => searchRss('https://hnrss.org/frontpage', n, 'hnfront') },
};

function providerCatalog() {
  return Object.entries(REGISTRY).map(([id, def]) => ({
    id,
    label: def.label,
    kind: def.kind,
    enabled: Boolean(config.sources[id]?.enabled),
  }));
}

function enabledProviders(ids) {
  const want = ids?.length ? ids : Object.keys(REGISTRY);
  return want.filter((id) => REGISTRY[id] && (ids?.length ? true : config.sources[id]?.enabled));
}

/** Search one named provider, resolving redirect URLs and scoring relevance. */
async function search(providerId, query, limit = 8) {
  const def = REGISTRY[providerId];
  if (!def) return { provider: providerId, ok: false, error: `未知检索源: ${providerId}`, results: [] };
  const started = Date.now();
  try {
    const r = await def.search(query, limit);
    let results = (r.results || []).map((x) => ({
      ...x,
      provider: r.provider || providerId,
      kind: def.kind,
      relevance: relevanceScore(query, x),
    }));

    // Unwrap search-engine redirect links so stored URLs are the real targets.
    const redirects = results.filter((x) => /so\.com\/link\?|sogou\.com\/link\?|bing\.com\/ck\//.test(x.url));
    if (redirects.length) {
      const resolved = await Promise.all(redirects.map((x) => resolveRedirect(x.url)));
      const map = new Map(redirects.map((x, i) => [x.url, resolved[i]]));
      results = results.map((x) => (map.has(x.url) ? { ...x, url: map.get(x.url) } : x));
    }

    results = results
      .filter((x) => x.title && x.url && !isJunkUrl(x.url))
      .sort((a, b) => b.relevance - a.relevance)
      .slice(0, limit);
    return { ...r, ms: Date.now() - started, results };
  } catch (err) {
    return { provider: providerId, ok: false, error: err.message, results: [], ms: Date.now() - started };
  }
}

/** Fan out across providers in parallel; never rejects. */
async function searchMany(queries, providers, limitPer = 6, { minRelevance = 0 } = {}) {
  const list = enabledProviders(providers);
  const jobs = [];
  for (const q of [].concat(queries)) {
    for (const p of list) jobs.push(search(p, q, limitPer));
  }
  const settled = await Promise.allSettled(jobs);
  const byProvider = new Map();
  const seen = new Map();
  const results = [];
  for (const s of settled) {
    if (s.status !== 'fulfilled') continue;
    const r = s.value;
    const entry = byProvider.get(r.provider) || { provider: r.provider, ok: r.ok, error: '', count: 0, ms: r.ms };
    entry.count += r.results.length;
    if (!r.ok) { entry.ok = false; entry.error = r.error; }
    byProvider.set(r.provider, entry);
    for (const item of r.results) {
      const key = normalizeUrl(item.url);
      if (!key || isJunkUrl(key) || item.relevance < minRelevance) continue;
      // Same URL from a stronger provider wins; keep highest relevance.
      const prev = seen.get(key);
      if (prev !== undefined && results[prev].relevance >= item.relevance) continue;
      if (prev !== undefined) results[prev] = { ...item, url: key };
      else { seen.set(key, results.length); results.push({ ...item, url: key }); }
    }
  }
  results.sort((a, b) => b.relevance - a.relevance);
  return { results, providers: [...byProvider.values()] };
}

module.exports = {
  REGISTRY, providerCatalog, enabledProviders, search, searchMany,
  searchBing, searchSo360, parseBing, parseSo360, parseRss, parseArxivXml,
  searchBilibili, bilibiliVideoInfo, searchArxiv, searchGithub, searchHackerNews,
  fetchText, fetchJson, decodeEntities, unwrapBingUrl, normalizeUrl, resolveRedirect,
  tokenize, relevanceScore, isJunkUrl, UA,
};
