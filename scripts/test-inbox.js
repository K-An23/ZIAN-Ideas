'use strict';
// Offline integration test, including CLI requests through the real loopback server.
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {gzipSync}=require('node:zlib');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const {DatabaseSync}=require('node:sqlite');
const rss=require('../src/phone-rss');
const {createInbox}=require('../src/inbox');
const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'zian-inbox-'));
const file=path.join(dir,'papers.db');
process.env.ZIAN_DATA_DIR=dir;
process.env.ZIAN_DB=path.join(dir,'desk.db');
const {server}=require('../src/server');
const desk=require('../src/desk');
const {config}=require('../src/config');
const treeSha='a'.repeat(40);
const d1='2026-12-29',d2='2026-12-30',d3='2026-12-31';
let now=Date.parse(d1+'T13:00Z'),offline=false,downloads=0;
const blobs=new Map(),files=new Map();
const repo={full_name:'K-An23/ZIAN-arXiv-Daily',private:true};
const branch={name:'phone-rss',commit:{sha:'b'.repeat(40),commit:{tree:{sha:treeSha}}}};
const tree={sha:treeSha,truncated:false};
async function get(endpoint,raw){
  if(offline)throw Object.assign(Error('untrusted stderr'),{code:'ENETUNREACH'});
  if(endpoint==='')return repo;
  if(endpoint==='/branches/phone-rss')return branch;
  if(endpoint==='/git/trees/'+treeSha+'?recursive=1')return {...tree,tree:[...files.values()]};
  assert.match(endpoint,/^\/git\/blobs\/[a-f0-9]{40}$/);
  assert.equal(raw,true);
  downloads++;
  return blobs.get(endpoint.slice(-40));
}
function item(n,type,title='Deep learning'){
  const id='2612.0000'+n;
  return '<item><title>'+title+'</title><guid>oai:arXiv.org:'+id+'v1</guid>'+
    '<link>https://arxiv.org/abs/'+id+'</link><arxiv:announce_type>'+type+'</arxiv:announce_type>'+
    '<dc:creator>A &amp; B</dc:creator><description>Abstract: Local learning &#x26; testing.</description></item>';
}
function feed(day,cat,items){
  return '<rss xmlns:dc="urn:dc" xmlns:arxiv="urn:arxiv"><channel><title>'+cat+' updates on arXiv.org</title>'+
    '<pubDate>'+new Date(day).toUTCString()+'</pubDate>'+items+'</channel></rss>';
}
function put(day,category,items,bad=false){
  const body=feed(day,category,items);
  const bytes=gzipSync(bad?body.replace('</channel>','</feed>'):body);
  const name=day+'-'+category+'.xml.gz';
  const f={type:'blob',mode:'100644',path:'mobile/v1/'+name,size:bytes.length,sha:rss.blobSha(bytes)};
  files.set(name,f);blobs.set(f.sha,bytes);
  return f;
}
async function cli(args,code=0){
  try{
    const {stdout}=await exec(process.execPath,[path.resolve(__dirname,'../bin/cli.js'),'inbox',...args],{windowsHide:true});
    assert.equal(code,0);
    return JSON.parse(stdout);
  }catch(e){
    if(!e.stderr)throw e;
    assert.equal(e.code,code);
    return JSON.parse(e.stderr);
  }
}
const active=[{id:2,title:'本机研究',query:'absent',active:1}];
const setup=()=>createInbox(db,()=>active,{get,dir,now:()=>now});
let db=new DatabaseSync(file);
async function run(){
  assert.equal(rss.blobSha(Buffer.from('hello\n')),'ce013625030ba8dba906f756967f9e9ca394464a');
  const ai=put(d1,'cs.AI',item(1,'new')+item(2,'replace-cross'));
  put(d1,'cs.LG',item(1,'cross')+item(2,'replace'));
  put(d1,'cs.CL',item(3,'cross','Language'));
  put(d1,'cs.CV',item(4,'replace','Vision'));
  const valid=blobs.get(ai.sha);
  assert.throws(()=>rss.verify(Buffer.alloc(ai.size),ai),/SHA-1/);
  assert.throws(()=>rss.verify(valid.subarray(1),ai),/字节数/);
  for(const [obj,key,value] of [[repo,'private',false],[repo,'full_name','another'],[branch,'name','main'],[tree,'truncated',true],[tree,'sha','0'.repeat(40)]]){
    const old=obj[key];obj[key]=value;
    await assert.rejects(rss.manifest(get,now),rss.ArchiveError);
    obj[key]=old;
  }
  const xml=feed(d1,'cs.AI',item(5,'new'));
  for(const malformed of ['<!DOCTYPE rss>'+xml,xml+'<bad>',xml.replace('A &amp;','A &'),xml.replace('cs.AI','cs.CR'),xml.replace('29 Dec','30 Dec'),xml.replace('</item>','')]){
    assert.throws(()=>rss.parse(malformed,{day:d1,category:'cs.AI'}),rss.ArchiveError);
  }
  let box=setup();
  assert.equal(downloads,0);
  await Promise.all([box.sync(),box.sync()]);
  let s=box.status();
  assert.equal(downloads,4);
  assert.deepEqual(s.archives[0],{day:d1,received:4,missing:['cs.CR'],pending:[],complete:false});
  assert.equal(s.counts.matched,0);
  assert.deepEqual(s.types,{new:1,cross:1,replace:2});
  const one=box.list({view:'all',q:'arXiv:2612.00001'}).items[0];
  assert.deepEqual(one.categories,['cs.AI','cs.LG']);
  assert.equal(one.authors,'A & B');
  assert.equal(one.abstract,'Local learning & testing.');
  assert.equal(one.announcements.length,2);
  put(d1,'cs.CR',item(5,'new'));
  await box.sync();
  assert.equal(box.status().archives[0].complete,true);
  assert.equal(box.status().counts.latestMatched,0);
  active[0].query='learning';
  assert.equal(box.list({view:'today'}).total,4);
  assert.equal(box.list({view:'backfill'}).total,1);
  assert.equal(box.list({category:'cs.CR',topic:'2',kind:'new'}).total,1);
  assert.equal(box.list().items[0].score,3);
  box.mark({action:'read',id:one.id,value:true});
  box.mark({action:'saved',id:one.id,value:true});
  db.close();
  db=new DatabaseSync(file);
  box=setup();
  assert.equal(box.list({view:'saved'}).items[0].read,1);
  assert.equal(box.list({view:'unread'}).total,4);
  await box.sync();
  assert.equal(box.status().imported,0);
  assert.equal(downloads,5);
  const cached=path.join(dir,d1,d1+'-cs.AI.xml.gz');
  fs.unlinkSync(cached);
  await box.sync();
  assert.equal(downloads,6);
  assert.deepEqual(fs.readFileSync(cached),valid);
  assert.equal(box.list({view:'saved'}).total,1);

  // A fully absent day, then a late category with a duplicate and a new paper.
  now=Date.parse(d3+'T13:00Z');
  put(d3,'cs.AI',item(6,'new'));
  await box.sync();
  assert.equal(box.status().archives[1].missing.length,5);
  put(d2,'cs.LG',item(7,'new')+item(6,'cross'));
  await box.sync();
  assert.equal(box.status().imported,1);
  assert.equal(box.status().counts.today,1);
  assert.equal(box.status().counts.backfill,2);
  assert.equal(box.status().counts.total,7);
  assert.equal(box.list({view:'today'}).items[0].day,d3);
  const damaged=put(d1,'cs.AI',item(1,'new'),true);
  await box.sync();
  assert.match(box.status().error,/XML/);
  assert.deepEqual(box.status().archives.at(-1).pending,['cs.AI']);
  assert.deepEqual(fs.readFileSync(cached),valid);
  assert.equal(box.status().counts.total,7);
  blobs.set(damaged.sha,Buffer.alloc(damaged.size));
  await box.sync();
  assert.match(box.status().error,/SHA-1/);
  assert.deepEqual(fs.readFileSync(cached),valid);
  assert(!fs.readdirSync(path.dirname(cached)).some(f=>f.endsWith('.part')));
  files.set(d1+'-cs.AI.xml.gz',ai);
  await box.sync();
  const success=box.status().success;
  offline=true;
  await box.sync();
  assert.match(box.status().error,/网络/);
  assert.equal(box.status().success,success);
  assert.equal(box.status().counts.total,7);
  assert(!JSON.stringify(box.status()).includes('untrusted stderr'));

  desk.inbox=box;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  process.env.ZIAN_PORT=String(config.port=server.address().port);
  assert.match((await cli(['sync'],1)).error,/网络/);
  assert.equal((await cli(['status'])).counts.saved,1);
  offline=false;
  assert.equal((await cli(['sync'])).error,'');
  for(const view of ['today','backfill','unread','saved','all']){
    assert.equal((await cli(['list','--view',view,'--limit','1'])).total,box.list({view}).total);
  }
  assert.equal((await cli(['list','--q','2612.00001','--topic','2','--kind','new','--category','cs.AI'])).total,1);
  assert((await cli(['list','--bad'],2)).error);
  assert((await cli(['list','--kind','none'],2)).error);
  assert.equal(box.mark({action:'readAll',filters:{view:'backfill'}}),2);
  assert.equal(box.list({view:'unread'}).total,4);
  box.mark({action:'read',value:false,id:one.id});
  box.mark({action:'saved',value:false,id:one.id});
  assert.equal(box.status().counts.saved,0);
  assert.equal(box.status().counts.unread,5);
  console.log('PASS phone-rss integrity, gaps, deduplication, persistence, offline recovery, HTTP and CLI');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
  server.close();db.close();require('../src/store').db.close();
  fs.rmSync(dir,{recursive:true,force:true});
});
