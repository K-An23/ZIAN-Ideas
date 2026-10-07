'use strict';

const zlib = require('node:zlib');
const { decodeEntities, UA, bilibiliVideoInfo } = require('./sources');

const MAX_BYTES = 3 * 1024 * 1024;

/** Fetch a URL following redirects, transparently gunzipping, with a size cap. */
async function fetchRaw(url, { timeout = 30000, headers = {}, maxBytes = MAX_BYTES } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Encoding': 'gzip, deflate',
        ...headers,
      },
    });
    const contentType = res.headers.get('content-type') || '';
    const buffer = Buffer.from(await res.arrayBuffer());
    let body = buffer;
    const encoding = (res.headers.get('content-encoding') || '').toLowerCase();
    try {
      if (encoding.includes('gzip')) body = zlib.gunzipSync(buffer);
      else if (encoding.includes('deflate')) body = zlib.inflateSync(buffer);
      else if (encoding.includes('br')) body = zlib.brotliDecompressSync(buffer);
    } catch { body = buffer; }

    let text = body.subarray(0, maxBytes).toString('utf8');
    // Some Chinese sites still serve GBK.
    if (/charset=["']?(gb2312|gbk|gb18030)/i.test(text.slice(0, 2000)) && !/charset=["']?utf-?8/i.test(text.slice(0, 2000))) {
      try { text = new TextDecoder('gb18030').decode(body.subarray(0, maxBytes)); } catch { /* keep utf8 */ }
    }
    return {
      ok: res.ok,
      status: res.status,
      url: res.url,
      contentType,
      text,
      bytes: body.length,
      truncated: body.length > maxBytes,
    };
  } catch (err) {
    return { ok: false, status: 0, url, contentType: '', text: '', bytes: 0, error: err.name === 'AbortError' ? `超时(${timeout}ms)` : err.message };
  } finally {
    clearTimeout(timer);
  }
}

const STRIP_TAGS = ['script', 'style', 'noscript', 'svg', 'iframe', 'nav', 'footer', 'header', 'form', 'aside', 'template', 'button'];

/** Very small readability heuristic: score candidate containers by text density. */
function extractReadable(html = '') {
  let body = String(html);
  const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]) : '';
  const descMatch = body.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
  const description = descMatch ? decodeEntities(descMatch[1]) : '';

  for (const tag of STRIP_TAGS) {
    body = body.replace(new RegExp(`<${tag}[\\s\\S]*?<\\/${tag}>`, 'gi'), ' ');
  }
  body = body.replace(/<!--[\s\S]*?-->/g, ' ');

  const candidates = [];
  const containerRe = /<(article|main|div|section)([^>]*)>([\s\S]{200,200000}?)<\/\1>/gi;
  let m;
  while ((m = containerRe.exec(body))) {
    const attrs = m[2] || '';
    const inner = m[3];
    const text = decodeEntities(inner);
    if (text.length < 150) continue;
    const linkLen = (inner.match(/<a[\s\S]*?<\/a>/gi) || []).join('').length;
    const density = text.length / Math.max(1, inner.length);
    const penalty = linkLen / Math.max(1, inner.length);
    let score = text.length * density * (1 - Math.min(0.9, penalty));
    if (/id=["'](content|article|main|post|entry)[^"']*["']/i.test(attrs)) score *= 1.5;
    if (/class=["'][^"']*(content|article|post|entry|markdown|rich_media|article-content)[^"']*["']/i.test(attrs)) score *= 1.4;
    if (/class=["'][^"']*(comment|sidebar|footer|nav|ad|recommend|related|share)[^"']*["']/i.test(attrs)) score *= 0.25;
    candidates.push({ text, score });
  }

  let best = candidates.sort((a, b) => b.score - a.score)[0]?.text || '';
  if (best.length < 300) {
    // Fallback: strip everything and take the body text.
    const bodyOnly = body.match(/<body[^>]*>([\s\S]*)<\/body>/i);
    best = decodeEntities(bodyOnly ? bodyOnly[1] : body);
  }

  const cleaned = best
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 1 && !/^(广告|登录|注册|分享|点赞|收藏|关注|评论|上一篇|下一篇|版权声明)$/.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, description, text: cleaned, length: cleaned.length };
}

/* --------------------------------- GitHub -------------------------------- */

const GH_HEADERS = { Accept: 'application/vnd.github+json' };

/** Optional token, settable at runtime from the settings page. */
let githubToken = process.env.GITHUB_TOKEN || '';
function setGithubToken(token) { githubToken = String(token || '').trim(); }
function getGithubToken() { return githubToken; }

async function githubApi(path, { timeout = 25000 } = {}) {
  const headers = { ...GH_HEADERS };
  if (githubToken) headers.Authorization = `Bearer ${githubToken}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(`https://api.github.com${path}`, { headers, signal: controller.signal });
    if (res.status === 403 || res.status === 429) {
      const remaining = res.headers.get('x-ratelimit-remaining');
      const reset = res.headers.get('x-ratelimit-reset');
      const when = reset ? new Date(Number(reset) * 1000).toISOString().slice(11, 16) : '?';
      return {
        ok: false,
        rateLimited: true,
        error: `GitHub API 限流 (HTTP ${res.status}, 剩余 ${remaining ?? '?'}, ${when} UTC 重置)。`
          + '可在「设置」页填入 GitHub Token 提升额度。',
      };
    }
    if (!res.ok) return { ok: false, error: `GitHub HTTP ${res.status}` };
    return { ok: true, data: await res.json() };
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? 'GitHub 请求超时' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fallback that needs no API quota: codeload tarball for the file tree and
 * raw.githubusercontent for important files. Used when the REST API is
 * rate-limited so repo analysis still works without a token.
 */
async function analyzeRepoViaTarball(parsed, { maxFiles = 8, maxFileBytes = 12000 } = {}) {
  const { owner, repo } = parsed;
  const branches = ['main', 'master'];
  let buf = null;
  let usedBranch = null;
  const errors = [];

  for (const branch of branches) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    try {
      const res = await fetch(`https://codeload.github.com/${owner}/${repo}/tar.gz/refs/heads/${branch}`, {
        signal: controller.signal,
        headers: { 'User-Agent': UA, Accept: 'application/x-gzip' },
      });
      if (!res.ok) { errors.push(`${branch}: HTTP ${res.status}`); continue; }
      const ab = await res.arrayBuffer();
      if (ab.byteLength > 0) {
        buf = Buffer.from(ab);
        usedBranch = branch;
        break;
      }
      errors.push(`${branch}: 空响应`);
    } catch (err) {
      errors.push(`${branch}: ${err.name === 'AbortError' ? '超时' : err.message}`);
    } finally {
      clearTimeout(timer);
    }
  }
  if (!buf) {
    return { ok: false, error: `无法下载仓库压缩包（${errors.join('; ')}）` };
  }

  let tar;
  try {
    tar = zlib.gunzipSync(buf);
  } catch (err) {
    return { ok: false, error: `解压仓库压缩包失败: ${err.message}` };
  }

  // Minimal tar reader: 512-byte headers, name at 0, size as octal at 124.
  const files = new Map();
  let offset = 0;
  const prefixName = `${repo}-${usedBranch}/`;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    const nameRaw = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '').trim();
    if (!nameRaw) break;
    const sizeStr = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = Number.parseInt(sizeStr, 8) || 0;
    const typeFlag = String.fromCharCode(header[156] || 48);
    const dataStart = offset + 512;
    const name = nameRaw.startsWith(prefixName) ? nameRaw.slice(prefixName.length) : nameRaw.replace(/^[^/]+\//, '');
    if (typeFlag === '0' || typeFlag === '\0' || typeFlag === '') {
      if (name && size < 400000) files.set(name, tar.subarray(dataStart, dataStart + size));
    }
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  if (!files.size) return { ok: false, error: '仓库压缩包内未解析到文件' };

  const ranked = [...files.keys()]
    .map((p) => ({ path: p, size: files.get(p).length, score: scoreRepoFile(p) }))
    .sort((a, b) => b.score - a.score);

  const picked = ranked
    .filter((f) => f.score > -20)
    .map((f) => ({ ...f, score: f.score + substantiveBonus(f) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, maxFiles);
  const contents = picked.map((f) => {
    const text = files.get(f.path).toString('utf8');
    return { path: f.path, size: f.size, truncated: text.length > maxFileBytes, content: text.slice(0, maxFileBytes) };
  });

  const dirSummary = {};
  for (const p of files.keys()) {
    const top = p.includes('/') ? p.split('/')[0] : '(root)';
    dirSummary[top] = (dirSummary[top] || 0) + 1;
  }

  return {
    ok: true,
    viaTarball: true,
    owner,
    repo,
    fullName: `${owner}/${repo}`,
    description: '(REST API 限流，已改用仓库压缩包分析，无 star/描述等元信息)',
    url: `https://github.com/${owner}/${repo}`,
    language: '',
    stars: null,
    forks: null,
    openIssues: null,
    license: '',
    topics: [],
    createdAt: '',
    pushedAt: '',
    defaultBranch: usedBranch,
    totalFiles: files.size,
    dirSummary,
    treeSample: ranked.slice(0, 300).map((f) => f.path),
    readme: contents.find((c) => /^readme/i.test(c.path.split('/').pop()))?.content || '',
    files: contents,
    fetchedAt: new Date().toISOString(),
  };
}

function parseRepoUrl(url = '') {
  const m = String(url).match(/github\.com\/([^/]+)\/([^/?#]+)/i);
  if (!m) return null;
  return { owner: m[1], repo: m[2].replace(/\.git$/, '') };
}

/** Per-site request headers; several CN sites reject requests without a Referer. */
function siteHeaders(url = '') {
  const u = String(url).toLowerCase();
  if (u.includes('zhihu.com')) {
    return {
      Referer: 'https://www.zhihu.com/',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'Upgrade-Insecure-Requests': '1',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'same-origin',
    };
  }
  if (u.includes('juejin.cn')) return { Referer: 'https://juejin.cn/' };
  if (u.includes('csdn.net')) return { Referer: 'https://blog.csdn.net/' };
  if (u.includes('bilibili.com')) return { Referer: 'https://www.bilibili.com/' };
  if (u.includes('xiaohongshu.com')) return { Referer: 'https://www.xiaohongshu.com/' };
  if (u.includes('weixin.qq.com') || u.includes('mp.weixin')) return { Referer: 'https://mp.weixin.qq.com/' };
  return {};
}

/** Rank files by how informative they are for understanding a repo. */
function scoreRepoFile(path) {
  const p = path.toLowerCase();
  const base = p.split('/').pop();
  const depth = p.split('/').length;
  let score = 0;

  if (/^readme/.test(base)) score += depth === 1 ? 130 : 55;
  if (/^(package\.json|pyproject\.toml|requirements\.txt|cargo\.toml|go\.mod|pom\.xml|build\.gradle|setup\.py|composer\.json)$/.test(base)) score += 70;
  if (/^(dockerfile|docker-compose\.ya?ml|makefile|justfile)$/.test(base)) score += 40;
  if (/^(index|main|app|server|cli|__init__)\.(js|ts|mjs|cjs|py|go|rs|java)$/.test(base)) score += 65;
  if (/^(architecture|design|contributing|changelog|api|docs?)\.md$/.test(base)) score += 45;
  if (/\.(js|ts|tsx|jsx|py|go|rs|java|c|cpp|h|hpp|rb|php|sh|sql)$/.test(base)) score += 22;
  if (/^(config|settings|constants)\./.test(base)) score += 18;
  // Docs deeper in the tree are usually less about architecture than code is.
  if (/\.(md|mdx|rst|txt)$/.test(base)) score += depth === 1 ? 10 : -5;
  if (/test|spec|fixture|sample|\.min\.|lock|\.svg|\.png|\.jpg|vendor|node_modules|dist\/|build\/|\.github\//.test(p)) score -= 45;
  score -= depth * 2;
  return score;
}

/**
 * Deep-analyze a GitHub repository: metadata + file tree + key file contents.
 * Returns a structured digest ready to hand to the LLM.
 */
async function analyzeGithubRepo(url, { maxFiles = 8, maxFileBytes = 12000, treeLimit = 300 } = {}) {
  const parsed = parseRepoUrl(url);
  if (!parsed) return { ok: false, error: '不是合法的 GitHub 仓库地址' };
  const { owner, repo } = parsed;

  const meta = await githubApi(`/repos/${owner}/${repo}`);
  if (!meta.ok) {
    // Rate-limited (or API unavailable): fall back to the public tarball so
    // code analysis still works without a token.
    if (meta.rateLimited || !meta.error?.includes('404')) {
      const fallback = await analyzeRepoViaTarball(parsed, { maxFiles, maxFileBytes });
      if (fallback.ok) {
        fallback.note = meta.error;
        return fallback;
      }
      return { ok: false, error: `${meta.error}；兜底方案也失败: ${fallback.error}`, owner, repo };
    }
    return { ok: false, error: meta.error, owner, repo };
  }
  const info = meta.data;
  const branch = info.default_branch || 'main';

  const tree = await githubApi(`/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`);
  const files = tree.ok ? (tree.data.tree || []).filter((n) => n.type === 'blob') : [];
  const ranked = files
    .map((f) => ({ path: f.path, size: f.size, score: scoreRepoFile(f.path) }))
    .sort((a, b) => b.score - a.score);

  const picked = ranked.filter((f) => f.score > -20 && f.size < 200000).slice(0, maxFiles);
  const contents = [];
  for (const f of picked) {
    const res = await githubApi(`/repos/${owner}/${repo}/contents/${encodeURI(f.path)}?ref=${branch}`);
    if (!res.ok) continue;
    const d = res.data;
    if (d.encoding === 'base64' && d.content) {
      let text = Buffer.from(d.content, 'base64').toString('utf8');
      const truncated = text.length > maxFileBytes;
      contents.push({ path: f.path, size: f.size, truncated, content: text.slice(0, maxFileBytes) });
    }
    if (contents.length >= maxFiles) break;
  }

  const dirSummary = {};
  for (const f of files) {
    const top = f.path.includes('/') ? f.path.split('/')[0] : '(root)';
    dirSummary[top] = (dirSummary[top] || 0) + 1;
  }

  const languages = await githubApi(`/repos/${owner}/${repo}/languages`);

  return {
    ok: true,
    owner,
    repo,
    fullName: info.full_name,
    description: info.description,
    url: info.html_url,
    homepage: info.homepage,
    stars: info.stargazers_count,
    forks: info.forks_count,
    openIssues: info.open_issues_count,
    language: info.language,
    languages: languages.ok ? languages.data : null,
    license: info.license?.spdx_id || '',
    topics: info.topics || [],
    createdAt: (info.created_at || '').slice(0, 10),
    pushedAt: (info.pushed_at || '').slice(0, 10),
    defaultBranch: branch,
    totalFiles: files.length,
    dirSummary,
    treeSample: ranked.slice(0, treeLimit).map((f) => f.path),
    readme: contents.find((c) => /^readme/i.test(c.path.split('/').pop()))?.content || '',
    files: contents,
    fetchedAt: new Date().toISOString(),
  };
}

/* --------------------------------- arXiv --------------------------------- */

/**
 * Reward files that actually contain logic. Package `__init__.py` re-export
 * stubs and tiny files carry almost no architectural signal, so a README plus
 * a pile of empty __init__.py files is a bad digest of a repo.
 */
function substantiveBonus(file) {
  const p = file.path.toLowerCase();
  const base = p.split('/').pop();
  const size = file.size || 0;

  if (/^readme/i.test(base) || /\.(md|mdx|rst)$/.test(base)) {
    // Docs are useful but the page-type signal is in the code.
    return /^(architecture|design|how-it-works)/.test(base) ? 20 : 0;
  }

  // Package init stubs almost never carry the architecture, at any size.
  if (/^__init__\.(py|js|ts|tsx)$/.test(base)) return -70;

  // Directory-level signal: core implementation dirs beat adapters/drivers.
  let dirBonus = 0;
  if (/(^|\/)(src|lib|core|internal|engine|kernel|runtime|server|api)\//.test(p) || /^(src|lib|core)\//.test(p)) dirBonus += 30;
  if (/(^|\/)(driver|adapters?|vendor|third_party|migrations?|locale|i18n|__pycache__)\//.test(p)) dirBonus -= 30;
  if (/(^|\/)(tests?|spec|fixtures?|benchmarks?)\//.test(p)) dirBonus -= 40;

  // Domain-meaningful filenames: prefer files named after the concepts.
  let nameBonus = 0;
  if (/^(edges?|nodes?|graph|schema|models?|memory|search|store|storage|client|processor|pipeline|planner|agent|retriev|index|embed|cache|chunk|parse|router|scheduler|executor)\./.test(base)) {
    nameBonus += 35;
  }

  let sizeBonus;
  if (size < 400) sizeBonus = -35;
  else if (size < 1200) sizeBonus = -12;
  else if (size > 8000) sizeBonus = 28;
  else if (size > 4000) sizeBonus = 30;
  else if (size > 1500) sizeBonus = 20;
  else sizeBonus = 8;

  return dirBonus + nameBonus + sizeBonus - (p.split('/').length - 1) * 3;
}

/**
 * Fetch an arXiv paper. Prefers the HTML rendering (full text) and falls back
 * to the abstract page when only a PDF is available.
 */
async function fetchArxivPaper(arxivUrl, { maxChars = 60000 } = {}) {
  const idMatch = String(arxivUrl).match(/(\d{4}\.\d{4,5})(v\d+)?/);
  if (!idMatch) return { ok: false, error: '无法解析 arXiv ID' };
  const id = idMatch[1];
  const version = idMatch[2] || '';

  const out = { ok: true, id, url: `https://arxiv.org/abs/${id}${version}`, fullText: '', abstract: '', sections: [] };

  const absRes = await fetchRaw(out.url, { timeout: 25000 });
  if (absRes.ok) {
    const h1 = absRes.text.match(/<h1 class="title[^"]*">([\s\S]*?)<\/h1>/i);
    const absBlock = absRes.text.match(/<blockquote class="abstract[^"]*">([\s\S]*?)<\/blockquote>/i);
    const authors = absRes.text.match(/<div class="authors">([\s\S]*?)<\/div>/i);
    const comments = absRes.text.match(/<td class="tablecell comments[^"]*">([\s\S]*?)<\/td>/i);
    out.title = h1 ? decodeEntities(h1[1]).replace(/^Title:\s*/i, '') : '';
    out.abstract = absBlock ? decodeEntities(absBlock[1]).replace(/^Abstract:\s*/i, '') : '';
    out.authors = authors ? decodeEntities(authors[1]).replace(/^Authors:\s*/i, '') : '';
    out.comments = comments ? decodeEntities(comments[1]) : '';
  }

  // Full text via the arXiv HTML build (available for most recent papers).
  const htmlRes = await fetchRaw(`https://arxiv.org/html/${id}${version}`, { timeout: 35000, maxBytes: 4 * 1024 * 1024 });
  if (htmlRes.ok && htmlRes.text.length > 2000 && !/no HTML/i.test(htmlRes.text.slice(0, 3000))) {
    const readable = extractReadable(htmlRes.text);
    if (readable.length > 1500) {
      out.fullText = readable.text.slice(0, maxChars);
      out.source = 'arxiv-html';
      const secRe = /<h2[^>]*>([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2|$)/gi;
      let m;
      while ((m = secRe.exec(htmlRes.text)) && out.sections.length < 25) {
        const heading = decodeEntities(m[1]);
        const body = decodeEntities(m[2]).slice(0, 2500);
        if (heading && body.length > 80) out.sections.push({ heading, body });
      }
    }
  }
  if (!out.fullText) {
    out.source = 'arxiv-abs';
    out.note = '仅有 PDF 全文或无 HTML 版本，已抓取摘要与元数据';
  }
  out.pdf = `https://arxiv.org/pdf/${id}${version}`;
  return out;
}

/* ------------------------------ generic fetch ---------------------------- */

/** Fetch any URL and return page-type-aware extracted content. */
async function fetchContent(url, { maxChars = 40000 } = {}) {
  if (/github\.com\/[^/]+\/[^/?#]+/.test(url) && !/\/(issues|pull|blob|tree|releases)\//.test(url)) {
    const repo = await analyzeGithubRepo(url, { maxFiles: 6 });
    if (repo.ok) {
      return {
        ok: true, type: 'github-repo', url,
        title: repo.fullName, text: renderRepoDigest(repo).slice(0, maxChars), meta: repo,
      };
    }
  }
  if (/arxiv\.org\/(abs|pdf|html)\//.test(url)) {
    const paper = await fetchArxivPaper(url, { maxChars });
    if (paper.ok) {
      return {
        ok: true, type: 'paper', url,
        title: paper.title || `arXiv ${paper.id}`,
        text: [paper.abstract && `【摘要】${paper.abstract}`, paper.fullText && `【全文】\n${paper.fullText}`]
          .filter(Boolean).join('\n\n').slice(0, maxChars),
        meta: paper,
      };
    }
  }
  if (/bilibili\.com\/video\//.test(url)) {
    const bv = url.match(/(BV[0-9A-Za-z]+|av\d+)/);
    if (bv) {
      const info = await bilibiliVideoInfo(bv[1]);
      if (info) {
        const text = [
          `【视频标题】${info.title}`,
          `【UP主】${info.owner}  时长 ${info.duration}s  播放 ${info.stat?.view}  发布 ${info.pubdate}`,
          `【分P】${info.pages.map((p) => p.part).join(' / ')}`,
          `【简介】\n${info.desc}`,
        ].join('\n');
        return { ok: true, type: 'bilibili-video', url, title: info.title, text: text.slice(0, maxChars), meta: info };
      }
    }
  }

  const res = await fetchRaw(url, { timeout: 30000, headers: siteHeaders(url) });
  if (!res.ok) return { ok: false, error: res.error || `HTTP ${res.status}`, url, status: res.status };
  if (/application\/pdf/i.test(res.contentType)) {
    return { ok: false, error: '内容是 PDF，无法直接解析文本（论文请用 arXiv 链接）', url };
  }
  const readable = extractReadable(res.text);
  return {
    ok: true,
    type: 'article',
    url: res.url || url,
    title: readable.title,
    text: readable.text.slice(0, maxChars),
    meta: { description: readable.description, length: readable.length, contentType: res.contentType, truncated: res.truncated },
  };
}

/** Render a repo digest into compact text for the LLM. */
function renderRepoDigest(repo, { maxFileChars = 6000 } = {}) {
  const lines = [
    `仓库: ${repo.fullName}`,
    `描述: ${repo.description || '(无)'}`,
    `语言: ${repo.language || '?'}  主语言分布: ${repo.languages ? Object.entries(repo.languages).map(([k, v]) => `${k}:${v}`).join(', ') : '?'}`,
    `Star: ${repo.stars}  Fork: ${repo.forks}  Issues: ${repo.openIssues}  协议: ${repo.license || '?'}`,
    `最近推送: ${repo.pushedAt}  创建: ${repo.createdAt}`,
    `Topics: ${(repo.topics || []).join(', ') || '(无)'}`,
    `文件总数: ${repo.totalFiles}`,
    `顶层目录文件数: ${Object.entries(repo.dirSummary).slice(0, 20).map(([k, v]) => `${k}(${v})`).join(', ')}`,
    '',
    '--- 文件树（按信息量排序的前若干项）---',
    repo.treeSample.slice(0, 120).join('\n'),
    '',
  ];
  if (repo.readme) {
    lines.push('--- README ---', repo.readme.slice(0, 12000), '');
  }
  for (const f of repo.files) {
    if (/^readme/i.test(f.path.split('/').pop())) continue;
    lines.push(`--- 文件: ${f.path}${f.truncated ? ' (截断)' : ''} ---`, f.content.slice(0, maxFileChars), '');
  }
  return lines.join('\n');
}

module.exports = {
  fetchRaw, extractReadable, fetchContent, fetchArxivPaper, siteHeaders,
  analyzeGithubRepo, analyzeRepoViaTarball, parseRepoUrl, renderRepoDigest,
  scoreRepoFile, githubApi, setGithubToken, getGithubToken,
};
