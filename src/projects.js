'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {db}=require('./store');
const {config}=require('./config');
const root=path.dirname(config.root);
db.exec("CREATE TABLE IF NOT EXISTS plans(id INTEGER PRIMARY KEY, project INTEGER REFERENCES projects ON DELETE CASCADE, body TEXT, done INTEGER DEFAULT 0, stamp INTEGER);"+
  "CREATE TABLE IF NOT EXISTS versions(project INTEGER REFERENCES projects ON DELETE CASCADE, source TEXT, version TEXT, stamp INTEGER, github TEXT DEFAULT '');"+
  "CREATE TABLE IF NOT EXISTS inventory(project INTEGER PRIMARY KEY REFERENCES projects ON DELETE CASCADE, deployment TEXT DEFAULT '', sync INTEGER DEFAULT 0, status TEXT DEFAULT '')");
if(!db.prepare('PRAGMA table_info(inventory)').all().some(c=>c.name==='category'))
  db.exec("ALTER TABLE inventory ADD COLUMN category TEXT DEFAULT ''");
const folder=p=>{try{return !!p && /^[A-Za-z]:[\\/]/.test(p) && fs.statSync(p).isDirectory();}catch{return false;}};
function version(dir){
  if(!folder(dir)) return '';
  for(const name of ['manifest.json','package.json','addon/manifest.json','src/manifest.json','pyproject.toml','VERSION']){
    try{
      const file=path.join(dir,name);
      if(fs.statSync(file).size>500000) continue;
      const s=fs.readFileSync(file,'utf8').trim();
      const v=name.endsWith('.json')?JSON.parse(s).version:name==='VERSION'?s:s.match(/^version\s*=\s*["']([^"']+)/m)?.[1];
      if(typeof v==='string' && /^v?\d[\w.+-]{0,48}$/.test(v)) return v;
    }catch{}
  }
  return '';
}
function discover(records){
  const known=new Set(records.filter(x=>x.location).map(x=>path.resolve(x.location).toLowerCase()));
  const candidates=[];
  function scan(base){
    let dirs;
    try{dirs=fs.readdirSync(base,{withFileTypes:true});}catch{return;}
    for(const d of dirs){
      if(!d.isDirectory() || /^[._]|^node_modules$/.test(d.name)) continue;
      const location=path.join(base,d.name);
      if(known.has(location.toLowerCase())) continue;
      if(base===root && ['Zotero_plugins','RSI','ASI'].includes(d.name)){scan(location);continue;}
      candidates.push({location,title:d.name,version:version(location)});
    }
  }
  scan(root);
  return candidates;
}
function record(p,source,value,github=''){
  if(!value) return;
  const last=db.prepare('SELECT version FROM versions WHERE project=? AND source=? AND github=? ORDER BY rowid DESC LIMIT 1').get(p.id,source,github);
  if(last?.version!==value) db.prepare('INSERT INTO versions VALUES(?,?,?,?,?)').run(p.id,source,value,Date.now(),github);
}
function list(){
  const projects=db.prepare('SELECT p.*,i.deployment,i.sync,i.status,i.category FROM projects p LEFT JOIN inventory i ON i.project=p.id ORDER BY updated DESC,id').all();
  for(const p of projects){
    p.category=p.category||(p.location?'独立项目':'构思');
    p.exists=p.location?folder(p.location):null;
    p.local=version(p.location);
    p.plans=db.prepare('SELECT * FROM plans WHERE project=? ORDER BY done,id DESC').all(p.id);
    p.history=db.prepare('SELECT * FROM versions WHERE project=? ORDER BY rowid DESC LIMIT 60').all(p.id);
    p.release=p.history.find(v=>v.github && v.github===p.github)?.version;
  }
  return {projects,candidates:discover(projects)};
}
function inspect(){
  for(const p of db.prepare('SELECT * FROM projects').all()){
    record(p,'登记',p.version);
    record(p,'本地',version(p.location));
  }
}
let running;
async function synchronize(){
  if(running) return running;
  running=(async()=>{
    inspect();
    for(const p of db.prepare("SELECT * FROM projects WHERE github LIKE 'https://github.com/%'").all()){
      const repo=p.github.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/?$/)?.[1];
      if(!repo||repo.split('/').some(s=>/^\.+$/.test(s))) continue;
      let status='暂未核实，保留上次结果',release;
      try{
        const base='https://api.github.com/repos/'+repo;
        // An unauthenticated release list also confirms public access, even if empty.
        const data=await require('./network').json(base+'/releases?per_page=10');
        if(!Array.isArray(data)) throw Error();
        release=data.find(r=>!r.draft&&!r.prerelease)?.tag_name;
        status=release?'已核实公开仓库':'已公开，近期无正式版';
      }catch(err){
        if(/\b(403|429)\b/.test(err.stderr||'')) status='GitHub 访问受限，稍后重试';
      }
      if(!db.prepare('SELECT 1 FROM projects WHERE id=? AND github=?').get(p.id,p.github)) continue;
      record(p,'GitHub',release,p.github);
      db.prepare('INSERT INTO inventory(project,sync,status) VALUES(?,?,?) ON CONFLICT(project) DO UPDATE SET sync=excluded.sync,status=excluded.status').run(p.id,Date.now(),status);
    }
  })().finally(()=>{running=null;});
  return running;
}
function save(b){
  if(b.action==='sync') return synchronize();
  const title=String(b.title||'').trim();
  const p=db.prepare('SELECT * FROM projects WHERE id=?').get(b.id||0);
  if(b.action==='project' && title && ['已完成','未完成'].includes(b.stage)){
    if(b.github && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(b.github)) throw Error('请填写 GitHub 仓库链接');
    if(b.id && !p) throw Error('项目已移除');
    const fields=[title,b.body||'',b.location||'',b.version||'',b.github||'',b.published||'待核实',b.stage,Date.now()];
    if(p) db.prepare('UPDATE projects SET title=?,body=?,location=?,version=?,github=?,published=?,stage=?,updated=? WHERE id=?').run(...fields,p.id);
    const id=p?.id||db.prepare('INSERT INTO projects VALUES(NULL,?,?,?,?,?,?,?,?)').run(...fields).lastInsertRowid;
    db.prepare('INSERT INTO inventory(project,deployment) VALUES(?,?) ON CONFLICT(project) DO UPDATE SET deployment=excluded.deployment').run(id,b.deployment||'');
    if(['独立项目','子模块','研究','构思'].includes(b.category)) db.prepare('UPDATE inventory SET category=? WHERE project=?').run(b.category,id);
    if(p?.github!==fields[4]) db.prepare("UPDATE inventory SET sync=0,status='' WHERE project=?").run(id);
    inspect();
    return;
  }
  if(!p) throw Error('项目不存在');
  if(b.action==='removeProject') return db.prepare('DELETE FROM projects WHERE id=?').run(p.id);
  if(b.action==='open' && folder(p.location)){
    execFile('explorer.exe',[path.resolve(p.location)],{windowsHide:true},()=>{});
    return;
  }
  if(b.action==='plan' && b.body?.trim()) return db.prepare('INSERT INTO plans(project,body,stamp) VALUES(?,?,?)').run(p.id,b.body.trim(),Date.now());
  if(b.action==='finish') return db.prepare('UPDATE plans SET done=1-done WHERE id=? AND project=?').run(b.plan,p.id);
  throw Error('请检查输入或路径');
}
function start(){
  inspect();
  setInterval(inspect,300000).unref();
  const check=()=>{
    if(db.prepare("SELECT 1 FROM projects p LEFT JOIN inventory i ON p.id=i.project WHERE p.github<>'' AND coalesce(sync,0)<? - CASE WHEN i.status LIKE '已%' THEN 86400000 ELSE 3600000 END").get(Date.now()))
      synchronize().catch(()=>console.warn('版本同步暂不可用'));
  };
  check();
  setInterval(check,3600000).unref();
}
module.exports={save,list,start,inspect};
