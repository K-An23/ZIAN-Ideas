#!/usr/bin/env node
'use strict';
// Local client only. Keeps the same validation, queue and permissions as the GUI.
const {setTimeout: sleep}=require('node:timers/promises');
const help=`ZIAN-Ideas | node bin/cli.js COMMAND
  status                     服务版本、调度与调研状态
  projects                   项目清单
  topics                     热点与想法的来源进度
  reports [ID] [--all]       最近的日报及优先推荐，--all 包括其余来源
  research ID|ideas [--recheck]  触发并等待，ideas 串行调研全部启用的想法
  rate REPORT URL yes|no|clear   评价来源，合并的来源使用 reportId
返回 JSON。--recheck 仅用于想法，重查上个日报周期至今。调研会联网并保存结果。
退出码 0 成功，1 服务或调研失败，2 参数错误。ZIAN_PORT 默认为 8787。`;
function invalid(){process.exitCode=2;throw Error(help);}
function id(s){if(!/^[1-9][0-9]*$/.test(s)||!Number.isSafeInteger(+s)) invalid();return +s;}
const port=process.env.ZIAN_PORT||8787;
async function desk(body) {
  if(!/^\d{1,5}$/.test(port))invalid();
  const options={redirect:'error',signal:AbortSignal.timeout(20000)};
  if(body)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const response=await fetch('http://127.0.0.1:'+port+'/api/desk',options);
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'HTTP '+response.status);
  const state=body?data.deskState:data;
  if(!Array.isArray(state?.topics))throw Error('无法识别 ZIAN-Ideas 服务');
  return state;
}
function topic(t){
  return {id:t.id,title:t.title,idea:!!t.note,active:!!t.active,query:t.query,
    busy:t.busy,checked:t.checked,status:t.status,progress:t.progress};
}
async function run(args) {
  const [cmd,arg,...rest]=args;
  if(!cmd||cmd==='--help'||cmd==='help')return console.log(help);
  const output=data=>console.log(JSON.stringify(data));
  if(args.length===1 && ['status','projects','topics'].includes(cmd)){
    const s=await desk();
    if(cmd==='topics')return output(s.topics.map(topic));
    if(cmd==='projects')return output(s.projects.map(({id,title,stage,version})=>({id,title,stage,version})));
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
