'use strict';

/**
 * Markdown 渲染器测试（含 XSS 安全），不依赖浏览器。
 *   node scripts/test-markdown.js
 */

const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'markdown.js'), 'utf8');
const g = {};
new Function('window', 'globalThis', src)(g, g);
const M = g.ZianMarkdown;

let pass = 0; let fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};
const render = (s) => M.renderMarkdown(s);

console.log('\n[1] 基本语法');
let o = render('# 标题一\n## 标题二');
check('标题 h1/h2', o.includes('<h1') && o.includes('<h2'), o.slice(0, 80));

o = render('这是**粗体**和*斜体*与~~删除~~');
check('粗体', o.includes('<strong>粗体</strong>'));
check('斜体', o.includes('<em>斜体</em>'));
check('删除线', o.includes('<del>删除</del>'));

o = render('用 `node verify.js` 运行');
check('行内代码', o.includes('<code>node verify.js</code>'));

o = render('```js\nconst a = 1;\nconsole.log(a);\n```');
check('代码块 pre.md-code', o.includes('class="md-code"'));
check('代码块语言标记', o.includes('language-js'));
check('代码块内容保留', o.includes('const a = 1;'));
check('代码块内不被当 Markdown', !o.includes('<strong>'));

o = render('- 一\n- 二');
check('无序列表', o.includes('<ul class="md-list"') && (o.match(/<li>/g) || []).length === 2);

o = render('1. 甲\n2. 乙');
check('有序列表', o.includes('<ol class="md-list"') && (o.match(/<li>/g) || []).length === 2);

o = render('> 引用内容');
check('引用', o.includes('<blockquote') && o.includes('引用内容'));

o = render('| A | B |\n|---|---|\n| 1 | 2 |');
check('表格', o.includes('<table') && o.includes('<th>A</th>') && o.includes('<td>1</td>'));

o = render('---');
check('水平线', o.includes('<hr'));

o = render('第一段\n\n第二段');
check('段落拆分', (o.match(/<p>/g) || []).length === 2);

o = render('第一行\n第二行');
check('段内换行转 <br>', o.includes('<br />'));

console.log('\n[2] 链接');
o = render('[文档](https://example.com/a)');
check('Markdown 链接', o.includes('href="https://example.com/a"') && o.includes('>文档</a>'));
check('外链带 rel=noopener', o.includes('rel="noopener noreferrer"'));
check('外链 target=_blank', o.includes('target="_blank"'));

o = render('见 https://bare.example.com/x');
check('裸 URL 自动链接', o.includes('<a href="https://bare.example.com/x"'));

o = render('[标题](https://example.com/a "带标题")');
check('链接标题语法被剥离', o.includes('href="https://example.com/a"') && !o.includes('带标题"'));

o = render('[同站](#/ideas)');
check('锚点链接允许', o.includes('href="#/ideas"'));

console.log('\n[3] XSS 安全（关键）');
/**
 * 真正的危险条件是「HTML 层面可执行」：
 *   ① 出现未转义的标签起始（<script、<img、<svg …）
 *   ② 出现「标签内」的事件处理属性（<x onerror=）
 *   ③ 出现 javascript:/data: 之类的可执行协议出现在 href/src 里
 * 注意：`&lt;img src=x onerror=alert(1)&gt;` 里的 onerror= 只是纯文本，不构成危险，
 * 所以不能简单地用 /onerror=/ 来判断（第一版断言就是这么写错的）。
 */
function isDangerous(html) {
  const rawTagStart = /<\s*(script|iframe|svg|body|object|embed|form|meta|link|style|base)\b/i.test(html);
  const eventAttrInTag = /<\s*[a-z][^>]*?\son[a-z]+\s*=/i.test(html);
  const executableHref = /\b(?:href|src|xlink:href)\s*=\s*["']?\s*(?:javascript|data|vbscript):/i.test(html);
  return rawTagStart || eventAttrInTag || executableHref;
}

const attacks = [
  ['<script>alert(1)</script>', 'script 标签'],
  ['<img src=x onerror=alert(1)>', 'img onerror'],
  ['<iframe src="evil"></iframe>', 'iframe'],
  ['<svg/onload=alert(1)>', 'svg onload'],
  ['<a href="javascript:alert(1)">点我</a>', 'javascript: 伪协议'],
  ['[点我](javascript:alert(1))', 'Markdown javascript: 链接'],
  ['[点我](data:text/html,<script>alert(1)</script>)', 'Markdown data: 链接'],
  ['[点我](vbscript:msgbox)', 'Markdown vbscript: 链接'],
  ['<body onload=alert(1)>', 'body onload'],
  ['<style>body{display:none}</style>', 'style 注入'],
  ['<img src="x" onerror="alert(1)">', 'img 双引号 onerror'],
  ['[x](JaVaScRiPt:alert(1))', '大小写混写伪协议'],
  ['<object data="x"></object>', 'object 标签'],
  ['<embed src="x">', 'embed 标签'],
];
for (const [payload, label] of attacks) {
  const out = render(payload);
  check(`${label} 被阻断`, !isDangerous(out), out.slice(0, 110));
}

// 反向校验：确认 isDangerous 真的能识别危险（否则上面的测试是恒真）
check('自检：isDangerous 能识别未转义 <script>', isDangerous('<script>alert(1)</script>'));
check('自检：isDangerous 能识别标签内 onerror', isDangerous('<img src=x onerror=alert(1)>'));
check('自检：isDangerous 不误判转义文本', !isDangerous('<p>&lt;img src=x onerror=alert(1)&gt;</p>'));

// 载荷确实作为纯文本保留了下来（用户能看到自己输入的内容）
const shown = render('<img src=x onerror=alert(1)>');
check('危险载荷以转义文本形式可见', shown.includes('&lt;img') && shown.includes('&gt;'));

// 合法内容仍要能正常显示，别把功能一起杀掉了
o = render('[正常链接](https://ok.com/x)');
check('合法 https 链接未被误杀', o.includes('href="https://ok.com/x"'));
o = render('[邮件](mailto:a@b.com)');
check('mailto 允许', o.includes('href="mailto:a@b.com"'));

console.log('\n[4] 转义边界');
o = render('5 > 3 且 2 < 4');
check('裸比较符号被转义', o.includes('&gt;') && o.includes('&lt;'), o);
o = render('`<script>`');
check('行内代码里的标签也转义', !o.includes('<script>') && o.includes('&lt;script&gt;'), o);
o = render('```\n<script>alert(1)</script>\n```');
check('代码块里的标签转义', !o.includes('<script>'), o.slice(0, 120));
o = render('a & b');
check('& 被转义', o.includes('&amp;'));

console.log('\n[5] 结论 JSON 拆分 splitConclusion');
const full = [
  '结论：方案可行，已跑通验证。',
  '',
  '```json',
  '{"status":"solved","confidence":0.86,"hypothesis":"假设A","conclusion":"结论B","key_findings":["发现1","发现2"],"experiment_result":"20/20 PASS"}',
  '```',
].join('\n');
let sp = M.splitConclusion(full);
check('分离出正文', sp.prose.includes('方案可行') && !sp.prose.includes('"status"'));
check('解析出 JSON', sp.json && sp.json.status === 'solved');
check('保留原始 JSON 文本', typeof sp.jsonRaw === 'string' && sp.jsonRaw.includes('"status"'));

sp = M.splitConclusion('没有 JSON 块，只有正文');
check('无 JSON 时 json 为 null', sp.json === null);
check('无 JSON 时正文完整', sp.prose === '没有 JSON 块，只有正文');

sp = M.splitConclusion('```json\n{这不是合法JSON}\n```');
check('非法 JSON 不抛错且 json 为 null', sp.json === null);

sp = M.splitConclusion('```\n普通代码块\n```');
// 普通代码块不构成结论：json 为 null（不误判），且原始文本被保留下来供展示
check('非 JSON 代码块不误判为结论', sp.json === null);
check('非 JSON 代码块作为原始文本保留', sp.jsonRaw === '普通代码块');

sp = M.splitConclusion('```\n{"status":"solved"}\n```');
check('无 json 语言标记的 JSON 代码块也能解析', sp.json?.status === 'solved');

console.log('\n[6] 边界输入');
check('null 输入返回空串', render(null) === '');
check('undefined 输入返回空串', render(undefined) === '');
check('纯空白返回空串', render('   \n  ') === '');
check('只渲染一次不重复嵌套', (render('**a**').match(/<strong>/g) || []).length === 1);

console.log('\n[7] safeUrl 白名单');
check('https 允许', M.safeUrl('https://a.com') === 'https://a.com');
check('http 允许', M.safeUrl('http://a.com') === 'http://a.com');
check('协议相对转 https', M.safeUrl('//a.com/x') === 'https://a.com/x');
check('javascript: 拒绝', M.safeUrl('javascript:alert(1)') === null);
check('data: 拒绝', M.safeUrl('data:text/html,x') === null);
check('vbscript: 拒绝', M.safeUrl('vbscript:x') === null);
check('空值拒绝', M.safeUrl('') === null);

console.log(`\n${'='.repeat(46)}`);
console.log(`  通过 ${pass} / 失败 ${fail}`);
console.log('='.repeat(46));
process.exit(fail ? 1 : 0);
