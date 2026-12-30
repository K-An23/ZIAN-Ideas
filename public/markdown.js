/* 极简 Markdown 渲染器（零依赖，XSS 安全）
 *
 * 为什么要自己写：本项目坚持零依赖、可离线运行，不能引入 marked/markdown-it，
 * 也不方便引 CDN（离线会失效）。
 *
 * 安全策略（重要）：
 *   1. 默认先 escape 整个输入。项目 README 在行内分词后分别转义文本及白名单属性。
 *      因此任何原始 HTML（<script>、<img onerror>）都已经变成实体字符，不可能被执行。
 *   2. 链接与图片的 href 做协议白名单（只允许 http/https/mailto），
 *      防止 javascript: 之类的伪协议。
 *   3. 代码块与行内代码先抽成占位符，避免后续正则误伤其内容。
 */
(function (global) {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

  /** 只允许安全协议；返回 null 表示拒绝该链接 */
  function safeUrl(raw) {
    let u = String(raw || '').trim();
    // 去掉 Markdown 链接标题语法： url "title"
    u = u.replace(/\s+["'(].*$/, '').trim();
    if (!u) return null;
    // 协议相对 //example.com 视为 https
    if (u.startsWith('//')) return `https:${u}`;
    if (/^https?:\/\//i.test(u) || /^mailto:/i.test(u)) return u;
    // 相对路径/锚点允许（本站内部跳转）
    if (/^[#/]/.test(u) && !u.startsWith('//')) return u;
    // 其他一律拒绝（javascript:、data:、vbscript: 等）
    return null;
  }

  function renderInline(text) {
    let s = String(text);
    // 行内代码（先处理，保护其内容不被后续规则破坏）
    const codes = [];
    s = s.replace(/`([^`\n]+)`/g, (_, code) => {
      codes.push(`<code>${code}</code>`);
      return `\u0000C${codes.length - 1}\u0000`;
    });

    // 图片 ![alt](url)
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g, (m, alt, url) => {
      const safe = safeUrl(url);
      return safe ? `<img src="${safe}" alt="${alt}" loading="lazy" />` : m;
    });

    // 链接 [text](url)
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g, (m, label, url) => {
      const safe = safeUrl(url);
      if (!safe) return m;
      const external = /^https?:/i.test(safe);
      return `<a href="${safe}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`;
    });

    // 裸 URL（不在 href 里的）
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<>"')]+)/g, (m, pre, url) =>
      `${pre}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);

    // Obsidian 双链 [[文档名]] 或 [[文档名|显示名]]
    s = s.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, target, alias) =>
      `<span class="md-wikilink" data-wiki="${target.trim()}">${(alias || target).trim()}</span>`);

    // Obsidian 兼容的行内文字颜色：<span style="color:#rrggbb">文字</span>（严格白名单防 XSS）
    s = s.replace(/&lt;span\s+style=(?:&quot;|&#39;)color\s*:\s*(#[0-9a-fA-F]{3,8})\s*;?(?:&quot;|&#39;)&gt;([\s\S]*?)&lt;\/span&gt;/g,
      (_, color, inner) => `<span class="md-color" style="color:${color}">${inner}</span>`);

    // 粗体 / 斜体 / 删除线（先于高亮/划线处理，避免 ==**粗体**...== 标签交叉截断）
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    // 高亮 ==文本==（此时内部粗体/斜体已是 <strong>/<em>，可安全跨多个粗体词高亮）
    s = s.replace(/==([^=\n]+)==/g, '<mark class="md-mark">$1</mark>');

    // 自由划线：仅允许无属性的 <u>...</u>（防 XSS）
    s = s.replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g, '<u class="md-underline">$1</u>');

    // 隐藏批注/分组元数据注释（在左侧高亮批注栏展示，正文阅读保持干净）
    s = s.replace(/&lt;!--\s*(?:gid:|note:)[\s\S]*?--&gt;/g, '');

    // 还原行内代码
    s = s.replace(/\u0000C(\d+)\u0000/g, (_, i) => codes[Number(i)]);
    return s;
  }

  // README 的行内语法只在原文上匹配。先隔离代码、图片和链接，避免后续强调语法改写属性。
  function readmeInline(raw, project) {
    const tokens = [];
    const save = html => `\0T${tokens.push(html) - 1}\0`;
    const format = s => esc(s)
      .replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, '<strong>$1$2</strong>')
      .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
      .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,，。])/g, '$1<em>$2</em>')
      .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    const relative = value => {
      let name;
      try { name = decodeURIComponent(value.split(/[?#]/)[0]).replace(/\\/g, '/').replace(/^(?:\.\/)+/, ''); }
      catch { return ''; }
      return /[:\x00-\x1f]/.test(name) || name.split('/').some(p => !p || p === '..') ? '' : name;
    };
    function image(url, alt, width) {
      let src = url;
      if (!/^https?:\/\/[^\s\\]+$/i.test(url)) {
        const name = relative(url);
        if (!/\.(?:png|jpe?g|gif|webp|bmp|ico|svg)$/i.test(name)) return save(esc(alt));
        src = `/api/projects/${project.id}/readme-asset?path=${encodeURIComponent(name)}`;
      }
      const size = /^[1-9]\d{0,3}$/.test(width) ? ` width="${width}"` : '';
      return save(`<img src="${esc(src)}" alt="${esc(alt)}"${size} referrerpolicy="no-referrer">`);
    }
    function anchor(label, url) {
      if (/^#[^\s]+$/.test(url)) return save(`<a href="#projects/${esc(project.id)}/readme" data-section="${esc(url.slice(1))}">${label}</a>`);
      if (!/^(?:https?:\/\/|mailto:)[^\s\\]+$/i.test(url)) {
        const name = relative(url);
        if (!name || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(project.repoUrl)) return label;
        url = project.repoUrl + '/blob/HEAD/' + name.split('/').map(encodeURIComponent).join('/');
      }
      return save(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    }
    let s = raw.replace(/`([^`\n]+)`/g, (_, code) => save(`<code>${esc(code)}</code>`));
    s = s.replace(/<img\s+([^<>\n]+)>/gi, (_, attrs) => {
      const fields = Object.create(null);
      for (const pair of attrs.matchAll(/(?:^|\s)(src|alt|width)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
        fields[pair[1].toLowerCase()] = pair[2] ?? pair[3] ?? pair[4];
      }
      return image(fields.src || '', fields.alt || '', fields.width);
    });
    s = s.replace(/!\[([^\[\]\n]*)\]\((<[^>\n]+>|(?:[^\s()]|\([^\s()]*\))+)(?:\s+["'][^"'\n]*["'])?\)/g,
      (_, alt, url) => image(url.replace(/^<|>$/g, ''), alt));
    s = s.replace(/\[([^\[\]\n]+)\]\(((?:[^\s()]|\([^\s()]*\))+)(?:\s+["'][^"'\n]*["'])?\)/g, (_, label, url) => {
      // 只在标签正文中展开此前生成的代码/图片，属性内永不展开占位符。
      const body = format(label).replace(/\0T(\d+)\0/g, (_, i) => tokens[i]);
      return anchor(body, url);
    });
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<>"')]+)/g, (_, pre, url) => pre + anchor(esc(url), url));
    return format(s).replace(/\0T(\d+)\0/g, (_, i) => tokens[i]);
  }

  /** 默认保留笔记和旧会话的语法。README 共用块解析，使用独立的行内转义和只读列表。 */
  function renderMarkdown(src, { project } = {}) {
    let text = String(src ?? '').replace(/\r\n?/g, '\n');
    if (!text.trim()) return '';
    const inline = project ? line => readmeInline(line, project) : renderInline;
    const quotePrefix = project ? /^\s*>\s?/ : /^\s*&gt;\s?/;
    if (project) text = text.replace(/\0/g, '\uFFFD');

    // 1) 抽出围栏代码块
    const blocks = [];
    const codeBlock = (lang, body) => {
      const cls = lang ? ` class="language-${esc(lang)}"` : '';
      blocks.push(`<pre class="md-code"><code${cls}>${esc(body.replace(/\n$/, ''))}</code></pre>`);
      return `\u0000B${blocks.length - 1}\u0000`;
    };
    if (project) {
      // 即使读取上限截在代码中间，余下的内容也仍按代码转义。
      text = text.replace(/^ {0,3}(`{3,}|~{3,})[ \t]*([\w+#.-]*)[^\n]*\n([\s\S]*?)(?:^ {0,3}\1[ \t]*$|(?![\s\S]))/gm,
        (_, fence, lang, body) => codeBlock(lang, body));
    } else {
      // 保留笔记原文行号，避免代码块之后的待办勾选错行。
      text = esc(text.replace(/```([\w+#.-]*)\n?([\s\S]*?)```/g, (match, lang, body) =>
        codeBlock(lang, body) + '\n'.repeat((match.match(/\n/g) || []).length)));
    }

    const lines = text.split('\n');
    const out = [];
    let i = 0;
    let para = [];
    const listStack = [];
    const inlineLines = rows => project ? rows.map(inline).join('<br />') : inline(rows.join('\n')).replace(/\n/g, '<br />');
    const tableRow = row => project ? row.includes('|') : /^\s*\|.*\|\s*$/.test(row);
    const cells = row => row.trim().replace(/^\||\|$/g, '').split(project ? /(?<!\\)\|/ : '|')
      .map(c => project ? c.trim().replace(/\\\|/g, '|') : c.trim());

    const flushPara = () => {
      if (!para.length) return;
      out.push(`<p>${inlineLines(para)}</p>`);
      para = [];
    };
    const closeLists = (indent = -1) => {
      while (listStack.length && (!project || listStack.at(-1).indent > indent)) {
        const list = listStack.pop();
        out.push(project ? `</li></${list.type}>` : `</${list}>`);
      }
    };

    while (i < lines.length) {
      const line = lines[i];

      // 代码块占位符（独占一行）
      const blockRef = line.match(/^\u0000B(\d+)\u0000$/);
      if (blockRef) {
        flushPara(); closeLists();
        out.push(blocks[Number(blockRef[1])]);
        i += 1; continue;
      }

      // 空行
      if (!line.trim()) { flushPara(); closeLists(); i += 1; continue; }

      // 标题
      const h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        flushPara(); closeLists();
        const lvl = h[1].length;
        out.push(`<h${lvl} class="md-h">${inline(h[2])}</h${lvl}>`);
        i += 1; continue;
      }

      // 水平线
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
        flushPara(); closeLists();
        out.push('<hr class="md-hr" />');
        i += 1; continue;
      }

      // 引用与 Obsidian Callout (> [!NOTE] 标题)
      if (quotePrefix.test(line)) {
        flushPara(); closeLists();
        const quote = [];
        while (i < lines.length && quotePrefix.test(lines[i])) {
          quote.push(lines[i].replace(quotePrefix, ''));
          i += 1;
        }
        const calloutM = quote[0] && quote[0].match(/^\[!([A-Za-z]+)\][+-]?\s*(.*)$/);
        if (calloutM && !project) {
          const kind = calloutM[1].toLowerCase();
          const cTitle = calloutM[2].trim() || calloutM[1].toUpperCase();
          const rest = quote.slice(1).join('\n');
          out.push(`<blockquote class="md-quote md-callout md-callout-${kind}"><div class="md-callout-title">${renderInline(cTitle)}</div>${rest ? `<div class="md-callout-body">${renderInline(rest).replace(/\n/g, '<br />')}</div>` : ''}</blockquote>`);
        } else {
          out.push(`<blockquote class="md-quote">${inlineLines(quote)}</blockquote>`);
        }
        continue;
      }

      // 表格（| a | b |  + |---|---|）
      const divider = lines[i + 1];
      if (tableRow(line) && divider && (project
        ? tableRow(divider) && cells(divider).every(c => /^:?-+:?$/.test(c))
        : /^\s*\|[\s:|-]+\|\s*$/.test(divider))) {
        flushPara(); closeLists();
        const head = cells(line);
        i += 2;
        const body = [];
        while (i < lines.length && tableRow(lines[i])) { body.push(cells(lines[i])); i += 1; }
        if (project) out.push('<div class="readme-table" tabindex="0">');
        out.push('<table class="md-table"><thead><tr>'
          + head.map((c) => `<th>${inline(c)}</th>`).join('')
          + '</tr></thead><tbody>'
          + body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')
          + '</tbody></table>');
        if (project) out.push('</div>');
        continue;
      }

      const item = project && line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
      if (item) {
        flushPara();
        const indent = item[1].replace(/\t/g, '    ').length;
        const type = /^\d/.test(item[2]) ? 'ol' : 'ul';
        closeLists(indent);
        if (listStack.at(-1)?.indent === indent && listStack.at(-1).type !== type) closeLists(indent - 1);
        if (listStack.at(-1)?.indent !== indent) {
          listStack.push({ indent, type });
          out.push(`<${type} class="md-list">`);
        } else out.push('</li>');
        const task = item[3].match(/^\[([ xX])\]\s+(.*)$/);
        out.push(task ? `<li class="md-task"><input type="checkbox" disabled${task[1] === ' ' ? '' : ' checked'}> ${inline(task[2])}`
          : `<li>${inline(item[3])}`);
        i += 1; continue;
      }

      // 有序列表
      const ol = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
      if (ol) {
        flushPara();
        if (listStack[listStack.length - 1] !== 'ol') { closeLists(); out.push('<ol class="md-list">'); listStack.push('ol'); }
        out.push(`<li>${renderInline(ol[2])}</li>`);
        i += 1; continue;
      }

      // 无序列表（含 GFM / Obsidian 待办复选框 - [ ] / - [x]）
      const ul = line.match(/^\s*[-*+]\s+(.*)$/);
      if (ul) {
        flushPara();
        if (listStack[listStack.length - 1] !== 'ul') { closeLists(); out.push('<ul class="md-list">'); listStack.push('ul'); }
        const taskM = ul[1].match(/^\[([ xX])\]\s+(.*)$/);
        if (taskM) {
          const done = taskM[1].toLowerCase() === 'x';
          out.push(`<li class="md-task${done ? ' is-done' : ''}"><span class="md-task-box${done ? ' is-done' : ''}" data-line="${i}">${done ? '☑' : '☐'}</span><span>${renderInline(taskM[2])}</span></li>`);
        } else {
          out.push(`<li>${renderInline(ul[1])}</li>`);
        }
        i += 1; continue;
      }

      // 普通段落
      para.push(line);
      i += 1;
    }
    flushPara(); closeLists();

    // 还原可能残留在段落里的代码块占位符（防御性）
    return out.join('\n').replace(/\u0000B(\d+)\u0000/g, (_, n) => blocks[Number(n)] || '');
  }

  /** 把「结论 JSON 块」从正文里摘出来，正文与结构化结论分开渲染 */
  function splitConclusion(text) {
    const src = String(text ?? '');
    const m = src.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (!m) return { prose: src, json: null, jsonRaw: null };
    let json = null;
    try {
      const obj = JSON.parse(m[1].trim());
      if (obj && typeof obj === 'object') json = obj;
    } catch { /* 不是合法 JSON，就只当普通代码块 */ }
    const prose = src.replace(m[0], '').trim();
    return { prose, json, jsonRaw: m[1].trim() };
  }

  /**
   * 将 Markdown 文本拆分为逻辑块（供类 Obsidian Live Preview 逐块原地展开源码/渲染排版使用）。
   * 返回 [{ raw, kind, level?, startLine }]，通过 blocks.map(b => b.raw).join('\n\n') 可稳定还原标准 Markdown。
   */
  function splitBlocks(src) {
    const text = String(src ?? '').replace(/\r\n?/g, '\n');
    if (!text.trim()) return [{ raw: '', kind: 'paragraph', startLine: 0 }];

    const lines = text.split('\n');
    const blocks = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // 跳过块间空行
      if (!line.trim()) {
        i += 1;
        continue;
      }

      const startLine = i;

      // 1) 围栏代码块 ```
      const fenceM = line.match(/^(\s*`{3,})([\w+#.-]*)\s*$/);
      if (fenceM) {
        const fence = fenceM[1].trim();
        const buf = [line];
        i += 1;
        while (i < lines.length) {
          buf.push(lines[i]);
          if (lines[i].trim().startsWith(fence)) { i += 1; break; }
          i += 1;
        }
        blocks.push({ raw: buf.join('\n'), kind: 'code', startLine });
        continue;
      }

      // 2) 标题 # ~ ######
      const hM = line.match(/^(#{1,6})\s+(.*)$/);
      if (hM) {
        blocks.push({ raw: line, kind: 'heading', level: hM[1].length, startLine });
        i += 1;
        continue;
      }

      // 3) 水平分割线 --- / ***
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
        blocks.push({ raw: line, kind: 'hr', startLine });
        i += 1;
        continue;
      }

      // 4) 引用块 / Obsidian Callout (> [!IDEA] ...)
      if (/^\s*>\s?/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          buf.push(lines[i]);
          i += 1;
        }
        blocks.push({ raw: buf.join('\n'), kind: 'quote', startLine });
        continue;
      }

      // 5) Markdown 表格
      if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
        const buf = [line, lines[i + 1]];
        i += 2;
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
          buf.push(lines[i]);
          i += 1;
        }
        blocks.push({ raw: buf.join('\n'), kind: 'table', startLine });
        continue;
      }

      // 6) 列表与待办清单（连续列表项归为同一逻辑块，便于回车续写与 Tab 缩进）
      if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) {
        const buf = [];
        while (i < lines.length && (/^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[i]) || (buf.length && /^\s{2,}\S/.test(lines[i])))) {
          buf.push(lines[i]);
          i += 1;
        }
        blocks.push({ raw: buf.join('\n'), kind: 'list', startLine });
        continue;
      }

      // 7) 普通段落（直到空行或遇到特殊块起始行）
      const buf = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(\s*`{3,}|#{1,6}\s+|\s*([-*_])\2{2,}\s*$|\s*>\s?|\s*(?:[-*+]|\d+[.)])\s+)/.test(lines[i]) &&
        !(/^\s*\|.*\|\s*$/.test(lines[i]) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1]))
      ) {
        buf.push(lines[i]);
        i += 1;
      }
      // 不完整的围栏（例如正在输入的语言提示）也必须推进游标。
      if (i === startLine) buf.push(lines[i++]);
      blocks.push({ raw: buf.join('\n'), kind: 'paragraph', startLine });
    }

    return blocks.length ? blocks : [{ raw: '', kind: 'paragraph', startLine: 0 }];
  }

  /** 提取文档大纲（跳过围栏代码块中的 # 注释） */
  function extractHeadings(src) {
    const blocks = splitBlocks(src);
    const out = [];
    blocks.forEach((b, idx) => {
      if (b.kind === 'heading') {
        const m = b.raw.match(/^(#{1,6})\s+(.*)$/);
        if (m) {
          const clean = m[2]
            .replace(/<\/?(?:u|span)(?:\s+[^>]*)?>/gi, '')
            .replace(/[*_~`=]/g, '')
            .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, a) => a || t)
            .trim();
          if (clean) out.push({ level: m[1].length, text: clean, blockIndex: idx, line: b.startLine });
        }
      }
    });
    return out;
  }

  /** 提取正文中的高亮（==...==）与自由划线（<u>...</u>）及其批注/跨段分组，跳过代码块 */
  function extractHighlights(src) {
    const rawItems = [];
    const textAll = String(src ?? '').replace(/\r\n?/g, '\n');
    const blocks = splitBlocks(textAll);
    const linesAll = textAll.split('\n');
    const lineOffsets = [0];
    for (let i = 0; i < linesAll.length; i++) {
      lineOffsets.push(lineOffsets[i] + linesAll[i].length + 1);
    }
    for (const b of blocks) {
      if (b.kind === 'code') continue;
      const lines = b.raw.split('\n');
      lines.forEach((ln, offset) => {
        const lineNo = b.startLine + offset;
        const base = lineOffsets[lineNo] ?? 0;
        const re = /(==([^=\n]+)==|<u>([\s\S]*?)<\/u>)(?:<!--([\s\S]*?)-->)?/g;
        for (const m of ln.matchAll(re)) {
          const isMark = m[2] !== undefined;
          const innerRaw = isMark ? m[2] : m[3];
          const text = innerRaw.replace(/\*\*/g, '').replace(/\n/g, ' ').trim();
          const meta = m[4] || '';
          const gidM = meta.match(/(?:^|\s)gid:([a-zA-Z0-9_-]+)/);
          const noteM = meta.match(/(?:^|\s)note:([\s\S]*)$/);
          const gid = gidM ? gidM[1] : '';
          const note = noteM ? noteM[1].trim() : '';
          if (text) {
            rawItems.push({
              kind: isMark ? 'mark' : 'underline',
              text,
              innerRaw,
              note,
              gid,
              line: lineNo,
              start: base + m.index,
              end: base + m.index + m[0].length,
            });
          }
        }
      });
    }
    // 合并具有相同 gid 的跨段标记为同一张卡片
    const out = [];
    const byGid = new Map();
    for (const item of rawItems) {
      const span = { kind: item.kind, innerRaw: item.innerRaw, start: item.start, end: item.end };
      if (item.gid && byGid.has(item.gid)) {
        const group = byGid.get(item.gid);
        group.text += '\n' + item.text;
        if (!group.note && item.note) group.note = item.note;
        group.spans.push(span);
      } else {
        const entry = {
          kind: item.kind,
          text: item.text,
          innerRaw: item.innerRaw,
          note: item.note,
          gid: item.gid,
          line: item.line,
          start: item.start,
          end: item.end,
          spans: [span],
        };
        if (item.gid) byGid.set(item.gid, entry);
        out.push(entry);
      }
    }
    return out;
  }

  global.ZianMarkdown = { renderMarkdown, renderInline, safeUrl, splitConclusion, splitBlocks, extractHeadings, extractHighlights, escapeHtml: esc };
})(typeof window !== 'undefined' ? window : globalThis);
