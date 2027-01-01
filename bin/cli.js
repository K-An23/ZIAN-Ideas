#!/usr/bin/env node
'use strict';
// Local client only. Keeps the same validation, queue and permissions as the GUI.
const {setTimeout: sleep}=require('node:timers/promises');
const help=`ZIAN-Ideas | node bin/cli.js COMMAND
  status                     服务版本、调度与调研状态
  doctor                     诊断服务可达性、端口与本机数据库只读状态
  projects                   项目清单
  mobile status | start [IP] | stop   手机入口、一次性配对码及关闭
  project readme ID          读取登记项目的 README 正文、文件信息与截断状态
  trash list | restore ID    查看回收站或恢复一项
  trash purge ID ... --confirm  彻底删除选定项目
  video status               查询视频整理进度与已保存笔记
  video tags                 查询可用的笔记标签 ID
  video tools [install [media]]  查询组件，或仅安装音轨工具
  video asr [local|deepseek]     查询或保存语音转写方式
  video model [codebuddy|deepseek [MODEL]]  查询或保存视频成文默认模型
  video link TAG TITLE URL [MODEL] [--provider codebuddy|deepseek]  提交 B 站公开视频
  video file TAG TITLE PATH [MODEL] [--provider codebuddy|deepseek] 提交本地视频
  topics                     热点与想法的来源进度
  reports [ID] [--all]       最近的日报及优先推荐，--all 包括其余来源
  xai sync                   创建或同步可解释性订阅，本机比对 Zotero XAI → LLM
  research ID|ideas [--recheck]  触发并等待，ideas 串行调研全部启用的想法
  rate REPORT URL yes|no|clear   评价来源，合并的来源使用 reportId
  inbox jobs | guide ID [codebuddy|deepseek] [MODEL] | result ID
  inbox recommend [codebuddy|deepseek] [ID ...]  自选最多 12 篇，默认从最近匹配中选
  inbox zotero 分类路径 ID ...    通过 Quick Import 导入 PDF，最多 30 篇
  inbox status | sync        查询每日缺口与统计，或等待 phone-rss 只读同步
  inbox list [--view matched|today|backfill|unread|saved|all]
    [--topic ID] [--kind new|cross|replace] [--category cs.AI|cs.LG|cs.CL|cs.CV|cs.CR]
    [--q 关键词或arXiv编号] [--sort relevance|date] [--limit 1..100] [--offset N]
    默认主题匹配，today 今日新增，backfill 离线补收，unread 未读，saved 收藏，all 全部归档。
返回 JSON。--recheck 仅用于想法，重查上个日报周期至今。调研会联网并保存结果。
退出码 0 成功，1 服务或调研失败，2 参数错误。ZIAN_PORT 默认为 8787。`;
function invalid(){process.exitCode=2;throw Error(help);}
function id(s){if(!/^[1-9][0-9]*$/.test(s)||!Number.isSafeInteger(+s)) invalid();return +s;}
const port=process.env.ZIAN_PORT||8787;
async function request(path,body) {
  if(!/^\d{1,5}$/.test(port))invalid();
  const options={redirect:'error',signal:AbortSignal.timeout(20000)};
  if(body)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const response=await fetch('http://127.0.0.1:'+port+path,options);
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'HTTP '+response.status);
  return data;
}
async function desk(body) {
  const data=await request('/api/desk',body);
  const state=body?data.deskState:data;
  if(!Array.isArray(state?.topics))throw Error('无法识别 ZIAN-Ideas 服务');
  return state;
}
function topic(t){
  return {id:t.id,title:t.title,idea:!!t.note,active:!!t.active,query:t.query,
    busy:t.busy,checked:t.checked,status:t.status,progress:t.progress};
}
async function inbox(cmd,args){
  if(cmd==='jobs' && !args.length)return request('/api/papers');
  if(cmd==='result' && args.length===1)return request('/api/papers?id='+encodeURIComponent(args[0]));
  if(cmd==='guide' && args.length>=1 && args.length<=3)
    return request('/api/papers',{action:'guide',ids:[args[0]],provider:args[1],model:args[2]});
  if(cmd==='recommend') {
    const provider=['codebuddy','deepseek'].includes(args[0])?args.shift():'codebuddy';
    return request('/api/papers',{action:'recommend',provider,ids:args.length?args:undefined});
  }
  if(cmd==='zotero' && args.length>=2)
    return request('/api/papers',{action:'zotero',collection:args[0],ids:args.slice(1)});
  if(!['list','sync','status'].includes(cmd)||!/^\d{1,5}$/.test(port)||args.length%2||cmd!=='list'&&args.length)invalid();
  const params=new URLSearchParams();
  if(cmd==='status')params.set('status','1');
  for(let i=0;i<args.length;i+=2){
    const key=args[i].slice(2),value=args[i+1];
    if(!args[i].startsWith('--')||!['topic','category','kind','view','q','sort','offset','limit'].includes(key)
      ||params.has(key)||!value||value.startsWith('--'))invalid();
    if(key==='topic'||key==='limit')id(value);
    if(key==='offset'&&!/^\d+$/.test(value))invalid();
    params.set(key,value);
  }
  const options={redirect:'error',signal:AbortSignal.timeout(cmd==='sync'?1800000:30000)};
  if(cmd==='sync')Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:'{"action":"sync"}'});
  const r=await fetch('http://127.0.0.1:'+port+'/api/inbox?'+params,options);
  const data=await r.json();
  if(r.status===400)process.exitCode=2;
  if(!r.ok)throw Error(data.error||'HTTP '+r.status);
  if(!Array.isArray((data.status||data).archives))throw Error('无法识别论文收件箱服务');
  return data;
}
async function run(args) {
  const [cmd,arg,...rest]=args;
  if(!cmd||cmd==='--help'||cmd==='help')return console.log(help);
  const output=data=>console.log(JSON.stringify(data));
  if (cmd === 'mobile') {
    if (!['status', 'start', 'stop'].includes(arg) || rest.length > (arg === 'start' ? 1 : 0)) invalid();
    return output(await request('/api/mobile', arg === 'status' ? undefined : { action: arg, host: rest[0] }));
  }
  if (cmd === 'trash') {
    if (arg === 'list' && !rest.length) return output(await request('/api/desk', { action: 'noteTrashList' }));
    const ids = arg === 'purge' && rest.at(-1) === '--confirm' ? rest.slice(0, -1) : rest;
    if (!ids.length || ids.some(value => !/^[a-f0-9]{64}$/.test(value))) invalid();
    if (arg === 'restore' && ids.length === 1) return output(await request('/api/desk', { action: 'noteTrashRestore', id: ids[0] }));
    if (arg === 'purge' && rest.at(-1) === '--confirm') {
      return output(await request('/api/desk', { action: 'noteTrashPurge', ids, confirmed: true }));
    }
    invalid();
  }
  if (cmd === 'video') {
    if (arg === 'asr') {
      if (!rest.length) return output(await request('/api/video-settings'));
      if (rest.length !== 1 || !['local', 'deepseek'].includes(rest[0])) invalid();
      return output(await request('/api/video-settings', { transcriptionProvider: rest[0] }));
    }
    if (arg === 'model') {
      if (!rest.length) return output(await request('/api/video-settings'));
      const [provider, model] = rest;
      if (rest.length > 2 || !['codebuddy', 'deepseek'].includes(provider)) invalid();
      return output(await request('/api/video-settings', { provider, [provider + 'Model']: model }));
    }
    if (arg === 'tools' && !rest.length) return output(await request('/api/video-tools'));
    if (arg === 'tools' && rest[0] === 'install' &&
      (rest.length === 1 || rest.length === 2 && rest[1] === 'media')) {
      return output(await request('/api/video-tools', { action: 'install', profile: rest[1] || 'local' }));
    }
    if (arg === 'status' && !rest.length) return output(await request('/api/video-notes'));
    if (arg === 'tags' && !rest.length) return output((await desk()).noteTree.tags.map(({ id, name }) => ({ id, name })));
    const provider = rest.at(-2) === '--provider' ? rest.splice(-2)[1] : undefined;
    if (!['link', 'file'].includes(arg) || (provider !== undefined && !['codebuddy', 'deepseek'].includes(provider)) || rest.length < 3 || rest.length > 4) invalid();
    const [tagId, title, source, model = ''] = rest;
    if (arg === 'link') return output(await request('/api/video-notes', { tagId, title, link: source, model, provider }));
    if (!/^\d{1,5}$/.test(port)) invalid();
    const fs = require('node:fs');
    const info = fs.statSync(source);
    if (!info.isFile() || !info.size || info.size > 1024 ** 3) throw Error('请选择 1 GB 以内的实际视频文件。');
    const params = new URLSearchParams({ tagId, title, file: require('node:path').basename(source), model });
    if (provider) params.set('provider', provider);
    const response = await fetch('http://127.0.0.1:' + port + '/api/video-notes?' + params, {
      method: 'POST', redirect: 'error', duplex: 'half', body: fs.createReadStream(source),
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(info.size) },
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'HTTP ' + response.status);
    return output(data);
  }
  if(cmd==='doctor' && args.length===1){
    const fs=require('node:fs'), path=require('node:path');
    const dbPath=path.join(__dirname,'..','data','zian.db');
    const notesDir=path.join(__dirname,'..','data','notes');
    const dbExists=fs.existsSync(dbPath);
    const notesExists=fs.existsSync(notesDir);
    let server={ok:false,port:+port};
    try{
      const s=await desk();
      server={ok:true,port:+port,version:s.appVersion,topics:s.topics.length,projects:s.projects.length,busy:s.topics.filter(t=>t.busy).length};
    }catch(e){server.error=e.cause?.code||e.message;}
    const result={ok:server.ok&&dbExists,server,db:{path:dbPath,exists:dbExists},notes:{path:notesDir,exists:notesExists}};
    if(!server.ok)process.exitCode=1;
    return output(result);
  }
  if(cmd==='project' && arg==='readme' && rest.length===1){
    const projectId=id(rest[0]);
    const data=await request('/api/projects/'+projectId+'/readme');
    if(data.project?.id!==projectId || typeof data.content!=='string')throw Error('无法识别项目 README');
    return output(data);
  }
  if(cmd==='inbox')return output(await inbox(arg,rest));
  if(cmd==='xai' && arg==='sync' && args.length===2) {
    const t=(await desk({action:'xai'})).topics.find(t=>t.xai);
    if(!t?.active)throw Error('请在热点追踪中恢复可解释性订阅');
    return run(['research',String(t.id)]);
  }
  if(args.length===1 && ['status','projects','topics'].includes(cmd)){
    const s=await desk();
    if(cmd==='topics')return output(s.topics.map(topic));
    if(cmd==='projects')return output(s.projects.map(({id,title,stage,version,displayVersion})=>({id,title,stage,version:displayVersion||version})));
    return output({version:s.appVersion,port:+port,clock:s.settings.clock,ai:!!s.settings.ai,
      topics:s.topics.length,busy:s.topics.filter(t=>t.busy).map(t=>t.id),
      ideas:s.topics.filter(t=>t.note && t.active).length,reports:s.bulletins.length});
  }
  if(cmd==='reports' && args.length<=3) {
    const all=args.at(-1)==='--all';
    const target=arg && arg!=='--all'?id(arg):null;
    if(rest.length && (!all||!target))invalid();
    const s=await desk();
    return output(s.bulletins.filter(b=>!target||b.topic===target).map(b=>{
      const refs=JSON.parse(b.refs);
      return {id:b.id,topic:b.topic,date:new Date(b.stamp).toISOString(),summary:b.summary,total:refs.length,
        refs:refs.filter(r=>all||r.recommended!==false)};
    }));
  }
  if(cmd==='rate' && args.length===4 && ['yes','no','clear'].includes(rest[1])) {
    await desk({action:'rate',report:id(arg),url:rest[0],useful:rest[1]==='clear'?null:rest[1]==='yes'});
    return output({ok:true});
  }
  if(cmd!=='research'||!arg||rest.length>1||(rest.length && rest[0]!=='--recheck'))invalid();
  const replay=rest.length===1;
  const target=arg==='ideas'?null:id(arg);
  const initial=await desk();
  const selected=initial.topics.filter(t=>t.active && t.query && (target?t.id===target:t.note));
  if(!selected.length || replay && selected.some(t=>!t.note)) throw Error('未找到满足条件的启用主题');
  const results=[];
  for (const t of selected) {
    try {
      const get=s=>s.topics.find(x=>x.id===t.id);
      const deadline=Date.now()+600000;
      let x=get(await desk({action:'check',id:t.id,replay}));
      while(x?.busy && Date.now()<deadline){await sleep(2400);x=get(await desk());}
      if(!x||x.busy||x.checked<=t.checked)throw Error('调研未完成，请用 topics 核对');
      const ok=!/检查失败|分段补查中|返回受限/.test(x.status) && !Object.values(x.progress).some(p=>p.tries);
      results.push({ok,...topic(x)});
    }catch(e){results.push({id:t.id,ok:false,error:e.message});}
  }
  if(results.some(r=>!r.ok))process.exitCode=1;
  output(results);
}
run(process.argv.slice(2)).catch(e=>{console.error(JSON.stringify({error:e.cause?.code||e.message}));process.exitCode ||= 1;});
