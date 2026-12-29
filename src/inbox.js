'use strict';
const rss=require('./phone-rss');
const {matcher}=require('./feeds');

const firstDay='2026-12-29';
const date=t=>new Date(t).toISOString().slice(0,10);
function coverage(files,now){
  const days=new Map();
  for(const {day,category,sha} of files){
    if(!days.has(day)) days.set(day,{});
    days.get(day)[category]=sha;
  }
  // Allow time for the phone to upload. A missing weekday is a possible gap, not proof of a missed run.
  for(let t=Date.parse(firstDay);t+12*3600000<=now;t+=86400000){
    if(![0,6].includes(new Date(t).getUTCDay()) && !days.has(date(t))) days.set(date(t),{});
  }
  return [...days].sort(([a],[b])=>b.localeCompare(a)).map(([day,remote])=>({day,remote}));
}
function scores(paper,topics){
  if(!topics.length)return '{}';
  const title=matcher(paper.title),full=matcher(paper.title+' '+paper.abstract);
  const matched={};
  for(const {id,query} of topics){
    if(full(query)) matched[id]=title(query)?3:1;
  }
  return JSON.stringify(matched);
}
function createInbox(db,listTopics,options={}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS inbox_meta(id INTEGER PRIMARY KEY, state TEXT, queries TEXT);
    INSERT OR IGNORE INTO inbox_meta VALUES(1,'{}','');
    CREATE TABLE IF NOT EXISTS inbox_files(day TEXT, category TEXT, sha TEXT, items INTEGER,
      PRIMARY KEY(day,category));
    CREATE TABLE IF NOT EXISTS inbox_entries(entry INTEGER PRIMARY KEY, day TEXT, category TEXT,
      id TEXT, announcement TEXT, title TEXT, authors TEXT, abstract TEXT, UNIQUE(day,category,id));
    CREATE INDEX IF NOT EXISTS inbox_id ON inbox_entries(id,day DESC);
    CREATE TABLE IF NOT EXISTS inbox_papers(id TEXT PRIMARY KEY, entry INTEGER, kind TEXT,
      categories TEXT, matches TEXT, backfill INTEGER, read INTEGER DEFAULT 0, saved INTEGER DEFAULT 0);
  `);
  const prepare=sql=>db.prepare(sql);
  const meta=()=>JSON.parse(prepare('SELECT state FROM inbox_meta').get().state);
  const save=state=>prepare('UPDATE inbox_meta SET state=?').run(JSON.stringify(state));
  const topics=()=>listTopics().filter(t=>t.active && t.query?.trim()).map(({id,title,query})=>({id,title,query}));
  let running;
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try{fn();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
  }

  // Re-score existing papers only when enabled search terms change. No note body is needed.
  function refreshTopics(){
    const active=topics();
    const key=JSON.stringify(active.map(t=>[t.id,t.query]));
    if(prepare('SELECT queries FROM inbox_meta').get().queries!==key){
      const set=prepare('UPDATE inbox_papers SET matches=? WHERE id=?');
      transaction(()=>{
        for(const row of prepare('SELECT e.id,e.title,e.abstract FROM inbox_entries e JOIN inbox_papers p USING(entry)').iterate())
          set.run(scores(row,active),row.id);
        prepare('UPDATE inbox_meta SET queries=?').run(key);
      });
    }
    return active;
  }

  function ingest(file,rows,late){
    const active=refreshTopics();
    const {day,category,sha}=file;
    const insert=prepare(`INSERT INTO inbox_entries(day,category,id,announcement,title,authors,abstract)
      VALUES(?,?,?,?,?,?,?)`);
    const entries=prepare('SELECT entry,day,category,announcement FROM inbox_entries WHERE id=? ORDER BY day DESC,category');
    const paper=prepare('SELECT title,abstract FROM inbox_entries WHERE entry=?');
    const merge=prepare(`INSERT INTO inbox_papers(id,entry,kind,categories,matches,backfill) VALUES(?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET entry=excluded.entry,kind=excluded.kind,categories=excluded.categories,
      matches=excluded.matches`);
    // An archive replacement can also remove an ID. Retain its reading flags for future appearances.
    const remove=prepare("UPDATE inbox_papers SET entry=NULL,matches='{}' WHERE id=?");
    transaction(()=>{
      const touched=new Set(prepare('SELECT id FROM inbox_entries WHERE day=? AND category=?').all(day,category).map(x=>x.id));
      prepare('DELETE FROM inbox_entries WHERE day=? AND category=?').run(day,category);
      for(const row of rows){
        insert.run(day,category,row.id,row.announcement,row.title,row.authors,row.abstract);
        touched.add(row.id);
      }
      for(const id of touched){
        const all=entries.all(id);
        if(!all.length){remove.run(id);continue;}
        const latest=all[0];
        const types=all.filter(e=>e.day===latest.day).map(e=>e.announcement);
        const kind=types.includes('new')?'new':types.some(t=>t.startsWith('replace'))?'replace':'cross';
        const cats=rss.categories.filter(cat=>all.some(e=>e.category===cat));
        merge.run(id,latest.entry,kind,JSON.stringify(cats),scores(paper.get(latest.entry),active),Number(late));
      }
      prepare('INSERT OR REPLACE INTO inbox_files VALUES(?,?,?,?)').run(day,category,sha,rows.length);
    });
  }

  async function run(){
    const previous=meta();
    const now=options.now?.()??Date.now();
    const state={...previous,attempt:now,error:'',downloaded:0,imported:0};
    try{
      const files=await rss.manifest(options.get,now);
      const latest=files[0]?.day||'';
      state.days=coverage(files,now);
      state.latest=latest;
      state.checked=now;
      save(state);
      const prior=prepare('SELECT sha FROM inbox_files WHERE day=? AND category=?');
      const observed=new Set(prepare('SELECT DISTINCT day FROM inbox_files').all().map(d=>d.day));
      const failures=[];
      for(const f of files){
        const old=prior.get(f.day,f.category);
        try{
          const {downloaded,rows}=await rss.readArchive(f,old?.sha===f.sha,options);
          if(downloaded)state.downloaded++;
          if(rows && old?.sha!==f.sha){
            ingest(f,rows,f.day<latest || observed.has(f.day));
            state.imported++;
          }
        }catch(e){
          failures.push(f.name+' · '+reason(e));
          if(!(e instanceof rss.ArchiveError) || /GitHub|gh /.test(e.message))break;
        }
      }
      if(failures.length)state.error=failures.join('；');
      else state.success=options.now?.()??Date.now();
    }catch(e){state.error=reason(e);}
    save(state);
  }
  function reason(e){
    if(['ENETUNREACH','ECONNRESET','ETIMEDOUT','ENOTFOUND'].includes(e.code))return '无法连接 GitHub，请检查网络';
    return e instanceof rss.ArchiveError?e.message:'本机归档读取或写入失败，请检查磁盘和数据库';
  }
  function sync(){
    if(!running) running=run().finally(()=>{running=null;});
    return running;
  }
  function start(){
    const background=()=>sync().catch(()=>console.warn('论文收件箱同步失败，无法保存状态'));
    setImmediate(background);
    setInterval(background,4*3600000).unref();
  }

  const joined=' FROM inbox_papers p JOIN inbox_entries e USING(entry) ';
  function status(){
    const active=refreshTopics();
    const {days=[],...state}=meta();
    const local=new Map(prepare('SELECT * FROM inbox_files').all().map(f=>[f.day+f.category,f]));
    const archives=days.map(({day,remote})=>{
      const missing=rss.categories.filter(c=>!remote[c]);
      const pending=rss.categories.filter(c=>remote[c] && local.get(day+c)?.sha!==remote[c]);
      const received=5-missing.length-pending.length;
      return {day,received,missing,pending,complete:received===5};
    });
    const counts=prepare(`SELECT count(*) total,count(*) FILTER(WHERE matches!='{}') matched,
      count(*) FILTER(WHERE matches!='{}' AND day=?) latestMatched,
      count(*) FILTER(WHERE matches!='{}' AND day=? AND NOT backfill) today,
      count(*) FILTER(WHERE matches!='{}' AND backfill) backfill,
      count(*) FILTER(WHERE matches!='{}' AND NOT read) unread,
      count(*) FILTER(WHERE saved) saved`+joined).get(state.latest||'',state.latest||'');
    const types=prepare('SELECT kind,count(*) n'+joined+'GROUP BY kind').all();
    return {...state,busy:!!running,topics:active,categories:rss.categories,archives,counts,
      types:Object.fromEntries(types.map(t=>[t.kind,t.n])),records:[...local.values()].reduce((n,f)=>n+f.items,0)};
  }

  function selection(params,latest){
    const {view='matched',kind='',category='',topic='',q='',sort='relevance'}=params;
    const args=[],where=[];
    if(!['matched','all','today','backfill','unread','saved'].includes(view) ||
       !['','new','cross','replace'].includes(kind) || (category && !rss.categories.includes(category)) ||
       (topic && !/^[1-9]\d*$/.test(topic)) || typeof q!=='string'|| q.length>240 ||
       !['relevance','date'].includes(sort))throw Error('筛选参数无效');
    if(!['all','saved'].includes(view))where.push("matches!='{}'");
    if(view==='today'){where.push('day=? AND NOT backfill');args.push(latest||'');}
    if(view==='backfill')where.push('backfill');
    if(view==='unread')where.push('NOT read');
    if(view==='saved')where.push('saved');
    if(kind){where.push('kind=?');args.push(kind);}
    if(category){where.push('instr(categories,?)>0');args.push(category);}
    if(topic){where.push('json_extract(matches,?) IS NOT NULL');args.push('$."'+topic+'"');}
    const term=q.trim().replace(/^arxiv:\s*/i,'').toLowerCase();
    if(term){
      where.push("instr(lower(e.id||' '||title||' '||authors||' '||abstract),?)>0");
      args.push(term);
    }
    return {sql:joined+(where.length?'WHERE '+where.join(' AND '):''),args};
  }
  function list(params={}){
    const info=status();
    const {sql,args}=selection(params,info.latest);
    const limit=Number(params.limit??30),offset=Number(params.offset??0);
    if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0)throw Error('分页参数无效');
    const total=prepare('SELECT count(*) n'+sql).get(...args).n;
    const order=params.sort==='date'?'day DESC,score DESC':'score DESC,day DESC';
    const rows=prepare(`SELECT e.id,day,kind,title,authors,abstract,categories,read,saved,backfill,matches,
      coalesce((SELECT sum(value) FROM json_each(matches)),0) score`+sql+' ORDER BY '+order+',e.id DESC LIMIT ? OFFSET ?')
      .all(...args,limit,offset);
    const announcements=prepare('SELECT day,category,announcement FROM inbox_entries WHERE id=? ORDER BY day DESC,category');
    const items=rows.map(row=>({...row,categories:JSON.parse(row.categories),matches:JSON.parse(row.matches),
      announcements:announcements.all(row.id),url:'https://arxiv.org/abs/'+row.id}));
    return {status:info,total,offset,limit,items};
  }
  function mark({action,id,value,filters}){
    if(action==='readAll'){
      refreshTopics();
      if(!filters || typeof filters!=='object' || Array.isArray(filters))throw Error('请指定筛选范围');
      const {sql,args}=selection(filters,meta().latest);
      return prepare('UPDATE inbox_papers SET read=1 WHERE read=0 AND id IN (SELECT p.id'+sql+')').run(...args).changes;
    }
    if(!['read','saved'].includes(action)||typeof value!=='boolean'||typeof id!=='string')throw Error('标记参数无效');
    const n=prepare('UPDATE inbox_papers SET '+action+'=? WHERE id=? AND entry IS NOT NULL').run(+value,id).changes;
    if(!n)throw Error('未找到论文');
    return n;
  }
  return {start,sync,status,list,mark};
}
module.exports={createInbox};
