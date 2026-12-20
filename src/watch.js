'use strict';
const fs=require('node:fs');
const {db}=require('./store');
const net=require('./network');
const {config}=require('./config');
const path=require('node:path');
const {execFile}=require('node:child_process');
db.exec(`
 CREATE TABLE IF NOT EXISTS progress(topic INTEGER REFERENCES topics ON DELETE CASCADE, name TEXT,
 cursor INTEGER, tries INTEGER, retry INTEGER, status TEXT, PRIMARY KEY(topic,name));
 CREATE TABLE IF NOT EXISTS metrics(topic INTEGER REFERENCES topics ON DELETE CASCADE, stamp INTEGER, name TEXT,
 ok INTEGER, ms INTEGER, count INTEGER, detail TEXT, input INTEGER, output INTEGER);
 CREATE INDEX IF NOT EXISTS metrics_by_topic ON metrics(topic,name,stamp);
 CREATE TABLE IF NOT EXISTS notices(id INTEGER PRIMARY KEY, topic INTEGER REFERENCES topics ON DELETE CASCADE, title TEXT, retry INTEGER DEFAULT 0, tries INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS trials(topic INTEGER PRIMARY KEY REFERENCES topics ON DELETE CASCADE, repo TEXT, begin INTEGER, finish INTEGER, ended INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS reference(topic INTEGER REFERENCES topics ON DELETE CASCADE,url TEXT, stamp INTEGER, PRIMARY KEY(topic,url));
 CREATE TABLE IF NOT EXISTS feedback(report INTEGER REFERENCES bulletins ON DELETE CASCADE, url TEXT, useful INTEGER, PRIMARY KEY(report,url));
`);
const hour=3600000;
function log(id,name,ok,start,count=0,detail='',usage={},finish=Date.now()){
  if(db.prepare('SELECT 1 FROM topics WHERE id=?').get(id))
    db.prepare('INSERT INTO metrics VALUES(?,?,?,?,?,?,?,?,?)').run(id,Date.now(),name,+ok,finish-start,count,detail,usage.input_tokens??null,usage.output_tokens??null);
}
function progress(id){
  return Object.fromEntries(db.prepare('SELECT * FROM progress WHERE topic=?').all(id).map(p=>[p.name,p]));
}
function advance(t,name,stamp,ok,status){
  const prev=progress(t.id)[name];
  const tries=ok?0:(prev?.tries||0)+1;
  const retry=ok?0:Date.now()+Math.min(hour,60000*2**Math.min(tries-1,6));
  db.prepare('INSERT OR REPLACE INTO progress VALUES(?,?,?,?,?,?)').run(t.id,name,ok?stamp:prev?.cursor||t.started,tries,retry,status);
}
let displaying=false;
function drain(){
  if(displaying||process.platform!=='win32'||process.env.ZIAN_DB||process.env.ZIAN_DATA_DIR) return;
  const item=db.prepare('SELECT n.* FROM notices n JOIN topics t ON n.topic=t.id WHERE n.retry<=? AND n.tries<3 ORDER BY n.id LIMIT 1').get(Date.now());
  if(!item) return;
  displaying=true;
  const start=Date.now();
  const args=['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-File',path.join(config.root,'bin','notice.ps1'),String(item.topic),String(config.port)];
  execFile('powershell.exe',args,{timeout:25000,windowsHide:true,env:{...process.env,ZIAN_NOTICE:item.title}},err=>{
    displaying=false;
    log(item.topic,'桌面提醒',!err,start);
    if(err) db.prepare('UPDATE notices SET tries=tries+1,retry=? WHERE id=? AND topic=?').run(Date.now()+60000,item.id,item.topic);
    else db.prepare('DELETE FROM notices WHERE id=? AND topic=?').run(item.id,item.topic);
    drain();
  });
}
function notify(t,title){
  db.prepare('INSERT INTO notices(topic,title) VALUES(?,?)').run(t.id,title);
}
function rate(b){
  if(!db.prepare("SELECT 1 FROM bulletins WHERE id=? AND kind='日报' AND EXISTS(SELECT 1 FROM json_each(refs) WHERE json_extract(value,'$.url')=?)").get(b.report,b.url)) throw Error('找不到来源');
  if(b.useful===null) return db.prepare('DELETE FROM feedback WHERE report=? AND url=?').run(b.report,b.url);
  db.prepare('INSERT OR REPLACE INTO feedback VALUES(?,?,?)').run(b.report,b.url,+!!b.useful);
}
function feedback(){
  return db.prepare('SELECT * FROM feedback').all();
}
function trials(){
  return db.prepare('SELECT * FROM trials').all();
}
function enroll(){
  if(trials().length) return;
  const now=Date.now();
  db.exec('BEGIN');
  try{
    for(const [repo,query] of [['openai/codex','OpenAI Codex'],['ollama/ollama','Ollama'],['langchain-ai/langchain','LangChain']]){
      const id=db.prepare('INSERT INTO topics(title,query,link,started) VALUES(?,?,?,?)').run(query,query,'https://github.com/'+repo,now).lastInsertRowid;
      db.prepare('INSERT INTO trials(topic,repo,begin,finish) VALUES(?,?,?,?)').run(id,repo,now,now+168*hour);
    }
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}
const checking=new Set();
async function compare(s){
  if(checking.has(s.topic)) return;
  const now=Date.now();
  const last=db.prepare("SELECT stamp,ok FROM metrics WHERE topic=? AND name='对照' ORDER BY stamp DESC LIMIT 1").get(s.topic);
  if(now<s.finish && last && now-last.stamp<(last.ok?hour:120000)) return;
  checking.add(s.topic);
  try{
    let n=0,complete=false;
    for(let page=1;page<=5&&!complete;page++){
      const data=await net.json('https://api.github.com/repos/'+s.repo+'/releases?per_page=5&page='+page);
      if(!Array.isArray(data)) throw Error();
      for(const r of data){
        const stamp=Date.parse(r.published_at);
        if(stamp>=s.begin && stamp<=s.finish && !r.draft){
          db.prepare('INSERT OR IGNORE INTO reference VALUES(?,?,?)').run(s.topic,r.html_url,stamp);
          n++;
        }
      }
      complete=data.length<5||data.some(r=>Date.parse(r.published_at)<(last?.ok?last.stamp-hour:s.begin));
    }
    log(s.topic,'对照',complete,now,n,complete?'':'分页上限');
  }catch{log(s.topic,'对照',false,now);}
  finally{checking.delete(s.topic);}
}
function report(s){
  const id=s.topic;
  const polls=db.prepare("SELECT stamp,ok,ms FROM metrics WHERE topic=? AND name='官方' AND stamp<=? ORDER BY stamp").all(id,s.finish);
  const good=polls.filter(x=>x.ok);
  const end=Math.min(Date.now(),s.finish);
  const at=[s.begin,...good.map(x=>x.stamp),end];
  const gap=Math.max(...at.slice(1).map((x,i)=>x-at[i]));
  const refs=db.prepare('SELECT * FROM reference WHERE topic=?').all(id);
  const hits=new Map();
  let daily=0,duplicates=0;
  for(const b of db.prepare('SELECT * FROM bulletins WHERE topic=? AND stamp<=? ORDER BY stamp').all(id,s.finish)){
    for(const r of JSON.parse(b.refs)){
      if(b.kind==='日报') daily++;
      else if(b.kind==='官方动态'){
        if(hits.has(r.url)) duplicates++;
        else hits.set(r.url,b.stamp);
      }
    }
  }
  const delays=refs.filter(x=>hits.has(x.url)).map(x=>Math.max(0,hits.get(x.url)-x.stamp)).sort((a,b)=>a-b);
  const missed=refs.filter(x=>!hits.has(x.url)).map(r=>r.url);
  const unmatched=[...hits.keys()].filter(u=>!refs.some(r=>r.url===u));
  const stats=db.prepare('SELECT name,count(*) n,sum(ok) ok,round(avg(ms)) ms,sum(input) input,sum(output) output,count(input) measured FROM metrics WHERE topic=? AND stamp<=? GROUP BY name').all(id,s.finish);
  const votes=db.prepare('SELECT count(*) n,coalesce(sum(1-useful),0) bad FROM feedback f JOIN bulletins b ON b.id=f.report WHERE b.topic=? AND b.stamp<=?').get(id,s.finish);
  const latest=db.prepare("SELECT ok FROM metrics WHERE topic=? AND name='对照' ORDER BY stamp DESC LIMIT 1").get(id);
  const p95=delays.length?Math.ceil(delays[Math.ceil(delays.length*.95)-1]/1000):null;
  const scheduled=Math.floor((end-s.begin)/120000);
  const coverage=scheduled?Math.min(100,Math.round(good.length/scheduled*100)):null;
  const risks=[];
  if(end<s.finish) risks.push('未满七天');
  if(!latest?.ok||!refs.length||!stats.some(x=>x.name==='对照'&&x.ok>=156)) risks.push('对照样本不足');
  if(coverage<95||gap>15*60000) risks.push('检查覆盖不足');
  if(missed.length||unmatched.length||duplicates) risks.push('有漏报、重复或待核实推送');
  if(p95===null||p95>600) risks.push('时效待验证');
  if(votes.n<10||votes.bad>votes.n*.1) risks.push('相关性评价不足或误报偏多');
  const truncations=db.prepare("SELECT count(*) n FROM metrics WHERE topic=? AND stamp<=? AND detail LIKE '%上限%'").get(id,s.finish).n;
  const dailyStats=stats.filter(x=>require('./feeds').names.includes(x.name));
  if(dailyStats.length<4||dailyStats.some(x=>x.ok<7)) risks.push('日报采集覆盖不足');
  if(truncations) risks.push('部分来源达到检索上限');
  if(!stats.some(x=>x.name==='CBC'&&x.measured)) risks.push('模型计量不足');
  if(stats.some(x=>x.name==='CBC' && (x.ok!==x.n||x.measured!==x.n))) risks.push('模型调用或计量不完整');
  if(stats.some(x=>x.name==='桌面提醒'&&x.ok!==x.n)) risks.push('提醒异常');
  return {...s,polls:polls.length,success:good.length,coverage,gap:Math.ceil(gap/60000),expected:refs.length,truncations,missed,unmatched,duplicates,p95,stats,daily,votes,
    decision:risks.length?'保持想法独立 · '+risks.join('、'):'达标，可评估自愿开启关联，想法仍保持本地'};
}
function reports(){
  return trials().map(report);
}
function decision(rows){
  if(rows.length!==3||rows.some(r=>!r.ended)) return '七天观测尚未完成，想法仅在本机记录。';
  if(rows.some(r=>r.decision.startsWith('保持'))) return '本轮证据不足，暂不接入想法。各项原因见消息与来源。';
  return '三项观测均达标，建议试行用户主动选择的公开话题关联。现有想法仍仅在本机记录。';
}
function archive(){
  const rows=reports();
  if(!rows.length || rows.some(x=>!x.ended)) return;
  const lines=['# 热点七天验收','',decision(rows),''];
  for(const r of rows){
    lines.push('## '+r.repo,'',new Date(r.begin).toLocaleString('zh-CN')+' 至 '+new Date(r.finish).toLocaleString('zh-CN'),'',
      r.decision,'','- 官方检查成功 '+r.success+'/'+r.polls+'，覆盖约 '+(r.coverage??'未知')+'%，最长间隔 '+r.gap+' 分钟',
      '- 对照发布 '+r.expected+'，可能漏报 '+r.missed.length+'，待核实 '+r.unmatched.length+'，重复 '+r.duplicates+'，P95 延迟 '+(r.p95??'未知')+' 秒',
      '- 日报条目 '+r.daily+'，已评价 '+r.votes.n+'，其中无关 '+r.votes.bad+'，达到检索上限 '+r.truncations+' 次');
    for(const x of r.stats){
      lines.push('- '+x.name+' 成功 '+x.ok+'/'+x.n+'，平均 '+x.ms+' 毫秒'+(x.name==='CBC'?'，输入 '+(x.input??'未知')+'，输出 '+(x.output??'未知')+' tokens':''));
    }
    for(const url of r.missed) lines.push('- 可能漏报 '+url);
    for(const url of r.unmatched) lines.push('- 待核实 '+url);
    lines.push('');
  }
  fs.writeFileSync(path.join(config.dataDir,'trial-'+rows[0].begin+'.md'),lines.join('\n'));
}
async function tick(){
  drain();
  for(const s of trials()){
    if(s.ended||checking.has(s.topic)) continue;
    const t=db.prepare('SELECT * FROM topics WHERE id=?').get(s.topic);
    if(Date.now()<s.finish){
      if(t?.active) compare(s).catch(()=>{});
      continue;
    }
    await compare(s);
    if(!db.prepare('SELECT 1 FROM trials WHERE topic=? AND ended=0').get(s.topic)) continue;
    db.exec('BEGIN');
    try{
      db.prepare("UPDATE topics SET active=0,status='七天观测已结束，查看验收报告' WHERE id=?").run(s.topic);
      db.prepare('UPDATE trials SET ended=1 WHERE topic=?').run(s.topic);
      notify(t,t.title+' · 七天验收已完成，点击查看报告');
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    archive();
  }
}
module.exports={decision,log,progress,advance,notify,drain,feedback,rate,enroll,tick,reports};
