'use strict';

const e = require('../src/extract');

(async () => {
  console.log('=== article (zhihu zhuanlan) ===');
  let r = await e.fetchContent('https://zhuanlan.zhihu.com/p/1999160608529072176');
  console.log(`ok=${r.ok} type=${r.type} title=${(r.title || '').slice(0, 60)} len=${(r.text || '').length}`);
  console.log((r.text || r.error || '').slice(0, 400).replace(/\n/g, ' | '));

  console.log('\n=== github repo ===');
  r = await e.fetchContent('https://github.com/modelcontextprotocol/servers');
  console.log(`ok=${r.ok} type=${r.type} title=${r.title} len=${(r.text || '').length}`);
  if (r.meta) {
    console.log(`stars=${r.meta.stars} files=${r.meta.totalFiles} langs=${JSON.stringify(r.meta.languages)}`);
    console.log(`picked=${JSON.stringify(r.meta.files.map((f) => f.path))}`);
    console.log(`treeSample(5)=${JSON.stringify(r.meta.treeSample.slice(0, 5))}`);
  }

  console.log('\n=== arxiv ===');
  r = await e.fetchContent('https://arxiv.org/abs/2606.24322');
  console.log(`ok=${r.ok} type=${r.type} title=${(r.title || '').slice(0, 80)} len=${(r.text || '').length}`);
  if (r.meta) console.log(`source=${r.meta.source} abstractLen=${(r.meta.abstract || '').length} fullTextLen=${(r.meta.fullText || '').length} sections=${(r.meta.sections || []).length}`);
  console.log((r.text || r.error || '').slice(0, 300).replace(/\n/g, ' | '));

  console.log('\n=== bilibili video ===');
  r = await e.fetchContent('https://www.bilibili.com/video/BV1GJ411x7h7');
  console.log(`ok=${r.ok} type=${r.type} title=${(r.title || '').slice(0, 60)}`);
  console.log((r.text || r.error || '').slice(0, 300).replace(/\n/g, ' | '));
})();
