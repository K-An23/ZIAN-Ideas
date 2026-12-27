'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'zian-desk-'));
process.env.ZIAN_DATA_DIR=dir;
process.env.ZIAN_DB=path.join(dir,'test.db');
const {db}=require('../src/store');
const desk=require('../src/desk');
const feeds=require('../src/feeds');
const watch=require('../src/watch');
const net=require('../src/network');
const wait=async()=>{
  for(let i=0;i<100;i++){
    if(!desk.state().topics.some(t=>t.busy)) return;
    await new Promise(r=>setTimeout(r,10));
  }
  throw Error('检查超时');
};
(async()=>{
  desk.save({action:'settings',clock:'09:00',ai:false});
  const p={action:'project',stage:'已完成',title:'测试',location:dir,version:'1.0'};
  desk.save(p);
  desk.save({...p,id:1,version:'2.0'});
  desk.save({action:'plan',id:1,body:'demo'});
  desk.save({action:'finish',id:1,plan:1});
  assert.equal(desk.state().projects[0].plans[0].done,1);
  assert.equal(desk.state().projects[0].history.length,2);
  desk.save({action:'removeProject',id:1});
  assert.equal(db.prepare('SELECT count(*) n FROM plans').get().n,0);
  assert.equal(feeds.canonical('https://example.org/a/?utm_medium=x#s'),'https://example.org/a');
  assert(feeds.relevant('Node.js','Node.js release'));
  assert(!feeds.relevant('uv','SUV driver'));
  assert.equal(await feeds.identify({title:'OpenAI Codex 发布',query:'Codex'}),'https://github.com/openai/codex');
  assert.equal(feeds.officialSource('https://news.example.org/post'),'');
  await assert.rejects(net.text('https://127.0.0.1/rss'));
  let ghPages=0;
  net.json=async()=>{
    ghPages++;
    const nowIso=new Date().toISOString();
    const items=[
      {full_name:'a/ollama-top',html_url:'https://github.com/a/ollama-top',description:'Ollama desktop agent',created_at:nowIso,stargazers_count:42},
      ...Array.from({length:5},(_,i)=>({full_name:'b/ollama-doc-'+i,html_url:'https://github.com/b/ollama-doc-'+i,description:'A detailed Ollama workflow tool for local inference '+i,created_at:nowIso,stargazers_count:0})),
      ...Array.from({length:94},(_,i)=>({full_name:'c/ollama-empty-'+i,html_url:'https://github.com/c/ollama-empty-'+i,description:'ollama',created_at:nowIso,stargazers_count:0})),
    ];
    return {total_count:450,incomplete_results:false,items};
  };
  const filtered=await feeds.collect('GitHub',{query:'Ollama'},Date.now()-3600000);
  assert.equal(ghPages,1);
  assert.equal(filtered.limited,false);
  assert.equal(filtered.note,'已筛除零星简略新仓');
  assert.equal(filtered.rows.length,6);
  assert(filtered.rows[0].title.includes('★42'));
  watch.enroll();
  db.exec('DELETE FROM topics WHERE id<>1');
  const t=desk.state().topics[0];
  const url=t.link+'/releases/tag/new';
  const now=Date.now();
  net.json=async()=>[{html_url:url,published_at:new Date(now).toISOString()}];
  feeds.collect=async name=>{
    if(name==='论文') throw Error('timeout');
    return {rows:[{title:'Cross link',url:'https://example.org/item?utm_source='+name,source:name}],raw:1};
  };
  let entries=['old'];
  net.text=async()=>'<feed>'+entries.map(tag=>'<entry><title>'+tag+'</title><link href="'+t.link+'/releases/tag/'+tag+'"/></entry>').join('')+'</feed>';
  const check=async()=>{desk.save({action:'check',id:1});await wait();};
  await check();
  assert.equal(desk.state().topics[0].baseline,1);
  assert.equal(desk.state().topics[0].progress['论文'].tries,1);
  assert.equal(desk.state().bulletins.length,1);
  assert.equal(JSON.parse(desk.state().bulletins[0].refs).length,1);
  entries.push('new','rc-deleted');
  net.json=async u=>{
    if(u.includes('/releases/tags/rc-deleted')){const e=Error('404');e.stderr='404';throw e;}
    return [{html_url:url,published_at:new Date(now).toISOString()}];
  };
  await check();
  await check();
  assert.equal(desk.state().bulletins.length,2);
  desk.save({action:'rate',report:1,url:JSON.parse(desk.state().bulletins[1].refs)[0].url,useful:false});
  assert.equal(desk.state().reports[0].votes.bad,1);
  const endMs=Date.now(),startMs=endMs-168*3600000,bootMs=endMs-5000;
  db.prepare('UPDATE trials SET begin=?,finish=?').run(startMs,endMs);
  db.prepare('INSERT INTO metrics VALUES(?,?,?,?,?,?,?,?,?)').run(1,startMs+60000,'官方',1,100,1,'',null,null);
  db.prepare('INSERT INTO metrics VALUES(?,?,?,?,?,?,?,?,?)').run(1,bootMs,'官方',1,100,1,'',null,null);
  await watch.tick();
  const r=desk.state().reports[0];
  assert.equal(r.ended,1);
  assert.equal(r.expected,1);
  assert.equal(r.withdrawn.length,1);
  assert.equal(r.missed.length+r.unmatched.length,0);
  assert(r.offlineCount>=1);
  assert.equal(r.onlineCoverage,100);
  const report=path.join(dir,'trial-'+r.begin+'.md');
  assert(fs.readFileSync(report,'utf8').includes('上游撤回或仅标签'));
  await desk.save({action:'reconcile',id:1});
  assert(fs.existsSync(report));
  fs.unlinkSync(report);
  assert(r.decision.includes('保持想法独立'));
  assert.equal(desk.state().topics[0].active,0);
  desk.save({action:'removeTopic',id:1});
  assert.equal(desk.state().feedback.length,0);
  assert.equal(desk.state().reports.length,0);
  console.log('项目版本、清单、官方基线、匹配、去重、故障、反馈及到期判定通过');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
  db.close();
  for(const file of ['test.db','test.db-wal','test.db-shm']) fs.rmSync(path.join(dir,file),{force:true});
});
