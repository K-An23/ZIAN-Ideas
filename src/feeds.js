'use strict';
const net=require('./network');
const {parseRss,parseArxivXml}=require('./sources');
const enc=encodeURIComponent;
const day=t=>new Date(t).toISOString().slice(0,10);
const clean=s=>String(s||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim().slice(0,600);
function canonical(raw){
  const u=new URL(raw);
  if(!['https:','http:'].includes(u.protocol)||u.username||u.password) throw Error('链接无效');
  u.hash='';
  for(const k of [...u.searchParams.keys()]) if(/^(utm_|fbclid|gclid|ref_src)/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  if(u.hostname==='arxiv.org'){u.protocol='https:';u.pathname=u.pathname.replace(/v\d+$/,'');}
  return u.href.replace(/\/$/,'');
}
function matcher(text){
  const tokens=new Set(text.toLowerCase().match(/[\p{L}\p{N}+#]+/gu));
  return query=>{
    const terms=query.toLowerCase().match(/[\p{L}\p{N}+#]+/gu)||[];
    return terms.length>0 && terms.every(t=>/[\u3400-\u9fff]/.test(t)?text.includes(t):tokens.has(t));
  };
}
function relevant(query,text){return matcher(text)(query);}
function officialSource(link){
  if(!link) return '';
  const u=new URL(link);
  if(u.protocol!=='https:'||u.port||u.search||u.hash||u.username||u.password) return '';
  const repo=u.pathname.match(/^\/([\w.-]+\/[\w.-]+)(?:\/|$)/);
  if(u.hostname==='github.com' && repo) return 'https://github.com/'+repo[1]+'/releases.atom';
  return /(?:feed|rss|atom|\.xml)(?:\/|$)/i.test(u.pathname)?u.href:'';
}
async function officialEntries(link){
  const url=new URL(officialSource(link));
  const xml=await net.text(url.href);
  if(!/<(rss|feed)\b/i.test(xml)) throw Error('无效订阅');
  const rows=parseRss(xml,100).filter(x=>{
    try{
      const u=new URL(x.url);
      return u.origin===url.origin && (u.hostname!=='github.com'||u.pathname.startsWith(url.pathname.replace('releases.atom','releases/tag/')));
    }catch{return false;}
  });
  if(!rows.length && /<(item|entry)\b/i.test(xml)) throw Error('未解析到同域声明');
  return rows.map(x=>({...x,published:Date.parse(x.meta.published)||0,source:url.hostname}));
}
async function identify(t){
  if(t.link && new URL(t.link).hostname==='openai.com') return 'https://openai.com/news/rss.xml';
  if(t.link || !/发布|声明|宣称|后续|公布|开源|release|announce/i.test(t.title)) return '';
  const known=[['OpenAI Codex','openai/codex'],['Ollama','ollama/ollama'],['LangChain','langchain-ai/langchain'],['VS Code','microsoft/vscode'],['Node.js','nodejs/node']];
  const match=known.filter(([q])=>relevant(q,t.title+' '+t.query)||t.title.toLowerCase().includes(q.toLowerCase()));
  if(match.length===1) return 'https://github.com/'+match[0][1];
  if(/\bOpenAI\b/i.test(t.title)) return 'https://openai.com/news/rss.xml';
  const data=await net.json('https://api.github.com/search/repositories?q='+enc(t.query+' in:name')+'&per_page=10');
  const matches=data.items.filter(x=>!x.fork && x.name.toLowerCase()===t.query.toLowerCase() && relevant(x.owner.login,t.title));
  if(matches.length!==1) return '';
  const repo=matches[0];
  const org=await net.json('https://api.github.com/orgs/'+enc(repo.owner.login));
  return org.is_verified?repo.html_url:'';
}
async function projects(q,since,end,phrases=[q]){
  const term=phrases.map(p=>'"'+p.replace(/["\r\n]/g,' ')+'"').join(' OR ');
  const search=term+' in:name,description created:'+(end?'':'>=')+new Date(since).toISOString().slice(0,19)+'Z'+(end?'..'+new Date(end).toISOString().slice(0,19)+'Z':'')+' fork:false';
  const items=[];
  let limited=false,total=0;
  for(let page=1;page<=3;page++){
    const data=await net.json('https://api.github.com/search/repositories?q='+enc(search)+'&sort=stars&order=desc&per_page=100&page='+page);
    total=data.total_count||0;
    items.push(...data.items);
    const more=data.incomplete_results||total>items.length;
    if(end){
      limited=more;
      if(!more||!data.items.length||total>300) break;
      continue;
    }
    if(!more||!data.items.length||(total>60&&!(data.items.at(-1)?.stargazers_count>0))) break;
    if(page===3) limited=true;
  }
  let selected=items,note='';
  if(!end&&total>60){
    const starred=items.filter(r=>r.stargazers_count>0);
    const described=items.filter(r=>!r.stargazers_count&&clean(r.description).length>=24).slice(0,20);
    selected=[...starred,...described];
    if(selected.length<total) note='已筛除零星简略新仓';
  }
  return {limited,note,rows:selected.map(r=>({
    title:r.stargazers_count>0?r.full_name+' (★'+r.stargazers_count+')':r.full_name,
    url:r.html_url,stars:r.stargazers_count||0,snippet:clean(r.description),published:Date.parse(r.created_at)
  }))};
}
async function discussion(q,since,end){
  const rows=[];
  let limited=false;
  for(let page=0;page<10;page++){
    const data=await net.json('https://hn.algolia.com/api/v1/search_by_date?query='+enc(q)+'&tags=(story,comment)&numericFilters=created_at_i%3E='+Math.floor(since/1000)+(end?',created_at_i%3C='+Math.floor(end/1000):'')+'&hitsPerPage=100&page='+page);
    for(const r of data.hits){
      const comment=r.comment_text!=null;
      rows.push({
        title:clean(r.title||r.story_title||r.comment_text),url:'https://news.ycombinator.com/item?id='+r.objectID,
        snippet:clean(r.comment_text||r.story_text),published:r.created_at_i*1000,
        section:comment?'评价与评论':'热点进展',group:r.story_id?'hn/'+r.story_id:'hn/'+r.objectID
      });
    }
    limited=data.nbHits>rows.length;
    if(!limited||!data.hits.length||data.nbHits>1000) break;
  }
  return {limited,rows};
}
async function blogs(q,since){
  const tag=q.toLowerCase().replace(/[^a-z0-9]/g,'');
  if(!tag) return {rows:[]};
  const rows=[];
  let limited=false;
  for(let page=1;page<=10;page++){
    const items=await net.json('https://dev.to/api/articles?tag='+enc(tag)+'&per_page=100&page='+page);
    rows.push(...items.map(r=>({title:r.title,snippet:clean(r.description),url:r.url,published:Date.parse(r.published_at)})));
    limited=items.length===100&&items.every(i=>Date.parse(i.published_at)>=since);
    if(!limited) break;
  }
  return {limited,rows};
}
async function papers(q,since){
  try{
    const xml=await net.text('https://export.arxiv.org/api/query?search_query='+enc('all:"'+q+'"')+'&start=0&max_results=40&sortBy=submittedDate&sortOrder=descending');
    if(!xml.includes('<feed') || /<title>Error<\/title>/.test(xml)) throw Error();
    const times=[...xml.matchAll(/<published>([^<]+)<\/published>/g)];
    return {limited:times.length===40 && Date.parse(times.at(-1)[1])>=since,rows:parseArxivXml(xml).map((r,i)=>({...r,published:Date.parse(times[i]?.[1]||r.published)}))};
  }catch{
    const data=await net.json('https://api.openalex.org/works?search='+enc(q)+'&filter=from_publication_date:'+day(since)+'&sort=publication_date:desc&per_page=40&select=title,doi,publication_date,id');
    return {fallback:'OpenAlex',limited:data.meta.count>40,rows:data.results.map(r=>({title:r.title,url:r.doi||r.id,published:Date.parse(r.publication_date),dayOnly:true}))};
  }
}
const sources={'GitHub':projects,'HN 讨论':discussion,'DEV 文章':blogs,'论文':papers};
async function collect(name,t,since){
  let data;
  const phrases=name==='GitHub' && t.phrases?.length?t.phrases:[t.query];
  if(t.daily && (name==='GitHub'||name==='HN 讨论')){
    // Narrow a saturated search to the oldest unprocessed interval first.
    let end=Date.now();
    for(let attempt=0;attempt<8;attempt++){
      data=await sources[name](t.query,since,end,phrases);
      if(!data.limited){data.until=end;break;}
      if(end-since<=2000) break;
      end=since+Math.floor((end-since)/2);
    }
  }else data=await sources[name](t.query,since);
  const rows=[];
  for(const r of data.rows){
    if(!r.title || !(r.published>=(r.dayOnly?Date.parse(day(since)):since)) || r.published>Date.now()) continue;
    if(!phrases.some(p=>relevant(p,r.title+' '+(r.snippet||'')))) continue;
    try{rows.push({...r,url:canonical(r.url),source:data.fallback||name});}catch{}
  }
  return {...data,rows,raw:data.rows.length};
}
function cluster(rows){
  const groups=new Map();
  for(const r of rows){
    const key=r.group||r.title.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    const group=key.length>12||r.group?key:r.url;
    if(!groups.has(group)) groups.set(group,[]);
    groups.get(group).push(r);
  }
  // Round-robin across source types so a busy code feed cannot crowd out discussion.
  const bins=new Map();
  for(const group of groups.values()){
    const name=group[0].source;
    if(!bins.has(name)) bins.set(name,[]);
    bins.get(name).push(group);
  }
  const ordered=[];
  while(ordered.length<groups.size) for(const bin of bins.values()) if(bin.length) ordered.push(bin.shift());
  return ordered;
}
module.exports={collect,names:Object.keys(sources),identify,officialEntries,officialSource,canonical,cluster,relevant,matcher};
