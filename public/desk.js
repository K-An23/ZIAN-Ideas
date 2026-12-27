'use strict';
const el=id=>document.getElementById(id);
const pages={
  projects:['项目','项目手册','维护每个项目的进度、版本和下一步计划。'],
  ideas:['想法','灵感小记','随手记下想法。内容只保存在本机。'],
  topics:['热点','热点追踪','独立订阅公开话题，查看每日汇总与官方更新。']
};
let page,filter='',state={},generation=0;
function node(parent,tag,text,cls=''){
  const child=document.createElement(tag);
  child.textContent=text;
  child.className=cls;
  parent.append(child);
  return child;
}
function button(parent,text,fn,cls=''){
  const b=node(parent,'button',text,cls);
  b.onclick=async()=>{
    b.disabled=true;
    try {await fn();} catch(e){el('error').textContent=e.message;}
    finally {b.disabled=false;}
  };
}
function link(parent,text,url){
  if(!/^https?:\/\//i.test(url)) return;
  const a=node(parent,'a',text);
  a.href=url;
  a.target='_blank';
  a.rel='noreferrer';
}
const when=stamp=>new Date(stamp).toLocaleString('zh-CN',{hour12:false});
async function api(url,method='GET',body){
  const res=await fetch(url,{method,body:JSON.stringify(body),headers:{'Content-Type':'application/json'}});
  const data=await res.json();
  if(!res.ok) throw Error(data.error);
  return data;
}
async function action(data){
  await api('/api/desk','POST',data);
  await refresh();
}
function drawer(title){
  const box=el('detail');
  box.replaceChildren();
  node(box,'h2',title);
  if(!el('drawer').open) el('drawer').showModal();
  return box;
}
function candidates(){
  const box=drawer('待确认的目录');
  node(box,'p','仅扫描项目根目录与插件、研究子目录。确认后才加入手册。','sub');
  for(const c of state.candidates){
    const section=node(box,'section','');
    node(section,'p',c.location);
    button(section,'登记项目',()=>{el('drawer').close();edit('projects',c);});
  }
}
function plans(id){
  const p=state.projects.find(x=>x.id===id);
  const box=drawer(p.title);
  node(box,'p','改进清单');
  const input=node(box,'textarea','');
  input.placeholder='下一步要做什么？';
  input.style.width='100%';
  button(box,'添加',async()=>{
    if(!input.value.trim()) return;
    await action({action:'plan',id,body:input.value});
    plans(id);
  },'primary');
  for(const task of p.plans){
    const row=node(box,'div','','line');
    button(row,task.done?'✓ 已完成':'待办',async()=>{await action({action:'finish',id,plan:task.id});plans(id);});
    node(row,task.done?'s':'p',task.body);
  }
  node(box,'section','版本记录');
  node(box,'small',p.sync?when(p.sync)+' · '+p.status:'只同步已填写的公开仓库。');
  for(const v of p.history) node(box,'p',when(v.stamp)+' · '+v.source+' · '+v.version,'sub');
}
function trialReport(box,r){
  const section=node(box,'section','');
  const head=node(section,'div','','line');
  node(head,'h2',r.ended?'七天验收报告':'七天实测中');
  button(head,'复核对照与报告',async()=>{
    await action({action:'reconcile',id:r.topic});
    const next=state.topics.find(x=>x.id===r.topic);
    if(next) showDetail(next);
  },'push');
  node(section,'small',when(r.begin)+' — '+when(r.finish));
  const ok=r.decision.startsWith('达标');
  node(section,'p',r.decision,ok?'pill':'pill warm');
  const covText=r.onlineCoverage==null?'待采样':r.onlineCoverage+'%'+(r.coverage!=null&&r.coverage!==r.onlineCoverage?'（总 '+r.coverage+'%）':'');
  const gapText=(r.onlineGap??r.gap)+' 分钟'+(r.offlineCount?'（离线 '+r.offlineMinutes+'m）':'');
  const stats=node(section,'div','','stats');
  for(const [name,value] of [
    ['官方成功 / 检查',r.success+' / '+r.polls],['在线覆盖率',covText],
    ['在线最长间隔',gapText],['95% 有效延迟',r.p95===null?'暂无样本':r.p95+' 秒'],
    ['对照发布',r.expected+(r.recovered?'（补 '+r.recovered+'）':'')],['可能漏报',r.missed.length],
    ['待核实 / 撤回',r.unmatched.length+' / '+(r.withdrawn?.length||0)],
    ['日报条目 / 上限',r.daily+' / '+r.truncations+' 次'],
    ['无关 / 已评',r.votes.bad+' / '+r.votes.n+(r.votes.n<10?'（需≥10）':'')]
  ]){
    const tile=node(stats,'div','');
    node(tile,'small',name);
    node(tile,'strong',String(value));
  }
  for(const u of r.missed) link(node(section,'p',''),'对照中有，订阅未报 · '+u.split('/').pop(),u);
  for(const u of r.unmatched) link(node(section,'p',''),'尚未匹配对照 · '+u.split('/').pop(),u);
  for(const u of r.withdrawn||[]) link(node(section,'p',''),'上游已撤回或仅标签 · '+u.split('/').pop(),u);
  for(const x of r.stats){
    node(section,'p',x.name+' · 成功 '+x.ok+'/'+x.n+' · 平均 '+(x.ms/1000).toFixed(1)+' 秒','sub');
    if(x.name==='CBC') node(section,'p','已计量 '+x.measured+' 次 · 输入 '+(x.input??'未知')+' / 输出 '+(x.output??'未知')+' tokens');
  }
  node(section,'small','每小时用 GitHub 发布接口核对订阅；本机正常关机离线单独计入补查，不作在线故障。日报可逐条标记相关性，满 10 条且误报 ≤10% 计入达标。');
}
function renderSummary(parent,text,maxRef,onJump){
  const p=node(parent,'p','');
  let last=0;
  for(const m of String(text||'').matchAll(/\[(\d{1,3})\]/g)){
    if(m.index>last) p.append(document.createTextNode(text.slice(last,m.index)));
    const idx=Number(m[1]);
    if(idx>=1&&idx<=maxRef){
      const b=node(p,'button','['+idx+']','cite');
      b.type='button';
      b.onclick=()=>onJump(idx);
    }else p.append(document.createTextNode(m[0]));
    last=m.index+m[0].length;
  }
  if(last<String(text||'').length) p.append(document.createTextNode(String(text||'').slice(last)));
}
function showDetail(t){
  const target=el('detail');
  target.replaceChildren();
  node(target,'h2',t.title);
  node(target,'p',t.status,'sub');
  const trialBox=node(target,'div','');
  const refreshTrial=()=>{
    trialBox.replaceChildren();
    const trial=state.reports.find(x=>x.topic===t.id);
    if(trial) trialReport(trialBox,trial);
  };
  refreshTrial();
  node(target,'p',state.network,'sub');
  for(const p of Object.values(t.progress)){
    node(target,'p',p.name+' · '+p.status+(p.tries?' · 重试 '+when(p.retry):' · '+when(p.cursor)),'sub');
  }
  const reports=state.bulletins.filter(x=>x.topic===t.id);
  if(!reports.length) node(target,'p','还没有新增消息。');
  for(const report of reports){
    const section=node(target,'section','');
    const refs=JSON.parse(report.refs);
    const cited=new Set([...String(report.summary||'').matchAll(/\[(\d{1,3})\]/g)].map(m=>Number(m[1])).filter(n=>n>=1&&n<=refs.length));
    node(section,'small',report.kind+' · '+when(report.stamp)+' · 共 '+refs.length+' 条来源');
    let srcFilter='all',expanded=refs.length<=15;
    const chipBar=report.kind==='日报'&&refs.length>8?node(section,'div','','chips'):null;
    const listBox=node(section,'div','');
    const jumpTo=idx=>{
      srcFilter='all';
      expanded=true;
      drawRefs(idx);
      const row=listBox.querySelector('[data-ref="'+idx+'"]');
      if(row){row.scrollIntoView({behavior:'smooth',block:'center'});row.classList.add('ref-hit');setTimeout(()=>row.classList.remove('ref-hit'),1600);}
    };
    renderSummary(section,report.summary,refs.length,jumpTo);
    if(chipBar) section.append(chipBar);
    section.append(listBox);
    const votedUrl=url=>state.feedback.find(x=>x.report===report.id&&x.url===url)?.useful;
    function drawChips(){
      if(!chipBar) return;
      chipBar.replaceChildren();
      const sources=[...new Set(refs.map(r=>r.source).filter(Boolean))];
      const unrated=refs.filter(r=>votedUrl(r.url)===undefined).length;
      const opts=[['all','全部 '+refs.length]];
      if(cited.size) opts.push(['cited','摘要引用 '+cited.size]);
      if(unrated&&unrated<refs.length) opts.push(['unrated','未评 '+unrated]);
      for(const s of sources) if(sources.length>1) opts.push(['src:'+s,s+' '+refs.filter(r=>r.source===s).length]);
      for(const [key,label] of opts){
        button(chipBar,label,()=>{srcFilter=key;expanded=key!=='all'||refs.length<=15;drawChips();drawRefs();},srcFilter===key?'primary':'');
      }
    }
    function drawRefs(highlightIdx=0){
      listBox.replaceChildren();
      const indexed=refs.map((r,i)=>({r,idx:i+1})).filter(({r,idx})=>{
        if(srcFilter==='cited') return cited.has(idx);
        if(srcFilter==='unrated') return votedUrl(r.url)===undefined;
        if(srcFilter.startsWith('src:')) return r.source===srcFilter.slice(4);
        return true;
      });
      const shown=expanded?indexed:indexed.slice(0,12);
      for(const {r,idx} of shown){
        const item=node(listBox,'div','','ref-item'+(highlightIdx===idx?' ref-hit':''));
        item.dataset.ref=String(idx);
        const row=node(item,'p','');
        link(row,idx+'. '+r.title,r.url);
        const meta=node(item,'div','','line vote');
        node(meta,'small',[r.source,cited.has(idx)?'摘要引用':'',r.published?when(r.published):''].filter(Boolean).join(' · '));
        if(report.kind!=='日报') continue;
        for(const [index,label] of ['无关','相关'].entries()){
          button(meta,label,async()=>{
            const cur=votedUrl(r.url);
            await action({action:'rate',report:report.id,url:r.url,useful:cur===index?null:index});
            [...meta.querySelectorAll('button')].forEach((b,i)=>b.classList.toggle('primary',votedUrl(r.url)===i));
            drawChips();
            refreshTrial();
          },votedUrl(r.url)===index?'primary':'');
        }
      }
      if(!expanded&&indexed.length>shown.length){
        button(listBox,'展开其余 '+(indexed.length-shown.length)+' 条来源',()=>{expanded=true;drawRefs();});
      }
    }
    drawChips();
    drawRefs();
  }
  if(!el('drawer').open) el('drawer').showModal();
}
function render(){
  const view=el('view');
  view.replaceChildren();
  const list=state[page]||[];
  if(page==='topics') el('intro').textContent=state.reports?.length?state.decision:pages.topics[2];
  const filters=el('filters');
  filters.replaceChildren();
  if(page==='projects'){
    button(filters,'待确认 '+state.candidates.length,candidates);
    button(filters,'同步版本',async()=>{el('error').textContent='正在核对已登记的公开仓库…';await action({action:'sync'});});
    for(const name of ['','已完成','未完成']){
      const n=list.filter(x=>!name||x.stage===name).length;
      button(filters,(name||'全部')+' '+n,()=>{filter=name;render();},filter===name?'active':'');
    }
  }
  const query=el('search').value.toLowerCase().trim();
  for(const item of list){
    if(filter && item.stage!==filter) continue;
    if(!JSON.stringify(Object.values(item)).toLowerCase().includes(query)) continue;
    const card=node(view,'article','');
    const line=node(card,'div','','line');
    node(line,'h2',item.title);
    const id=item.id;
    if(page==='projects'){
      node(line,'span',item.category+' · '+item.stage,item.stage==='已完成'?'pill push':'pill warm push');
      const meta=node(card,'div','','line');
      node(meta,'small',item.version?'登记 '+item.version:'版本未登记');
      if(item.local) node(meta,'small','本地 '+item.local);
      if(item.release) node(meta,'small','发布 '+item.release);
      if(new Set([item.local,item.version,item.release].filter(Boolean).map(x=>x.replace(/^v/,''))).size>1) node(meta,'span','版本有差异','pill warm');
      if(item.github) link(meta,(item.status||item.published)+' ↗',item.github);
      else node(meta,'small',item.published);
      node(card,'p',item.body||'暂无记录');
      node(card,'small',(item.exists===false?'路径待核对 · ':'')+(item.location||'尚未建立本地目录'));
      if(item.deployment) node(card,'small','部署目录 · '+item.deployment,item.deployment!==item.location?'pill warm':'');
    }else if(page==='ideas'){
      node(card,'p',item.body);
      node(card,'small',[item.tags,when(item.updated_at)].filter(Boolean).join(' · '));
    }else{
      node(line,'span',item.active?(item.busy?'检查中':'追踪中'):'已暂停','pill push');
      const trial=state.reports.find(r=>r.topic===id);
      if(trial) node(card,'small',(trial.ended?'七天观测结束':'七天观测至 '+when(trial.finish))+' · 官方检查成功 '+trial.success+'/'+trial.polls,'pill warm');
      node(card,'small',item.query+' · '+(item.official?'官方源约每 2 分钟检查':'每日汇总'));
      if(item.link) link(card,'查看原始链接 ↗',item.link);
      const report=state.bulletins.find(x=>x.topic===id);
      node(card,'p',report?.summary||'等待新增信息');
      node(card,'small',(item.checked?when(item.checked)+' · ':'')+item.status);
    }
    const foot=node(card,'footer','');
    if(page==='topics'){
      button(foot,'消息与来源',()=>showDetail(item),'primary');
      if(item.active&&!item.busy) button(foot,'立即检查',()=>action({action:'check',id}));
      if(!item.busy&&!state.reports.some(r=>r.topic===id&&!r.ended)) button(foot,'官方源',async()=>{
        const link=prompt('指定官方 GitHub 仓库或 HTTPS RSS / Atom 地址。留空只收日报。',item.link);
        if(link!==null) await action({action:'source',id,link:link.trim()});
      });
      button(foot,item.active?'暂停':'继续',()=>action({action:'toggle',id}));
    }else button(foot,'编辑',()=>edit(page,item));
    if(page==='projects'){
      button(foot,'改进与版本 · '+item.plans.filter(x=>!x.done).length,()=>plans(id));
      if(item.exists) button(foot,'打开目录',()=>action({action:'open',id}));
    }
    button(foot,'删除',async()=>{
      if(!confirm('删除「'+item.title+'」及其关联记录？项目源文件会保留。')) return;
      if(page==='ideas'){await api('/api/ideas/'+id,'DELETE');await refresh();}
      else await action({action:page==='projects'?'removeProject':'removeTopic',id});
    },'push danger');
  }
  if(!view.children.length) node(view,'article',query?'没有匹配记录。':'这里还没有记录。');
}
async function refresh(){
  const ticket=++generation;
  const data=await api(page==='ideas'?'/api/ideas':'/api/desk');
  if(ticket!==generation) return;
  state=data;
  el('error').textContent='';
  render();
}
function edit(type,item={}){
  const box=el('fields');
  box.replaceChildren();
  el('invalid').textContent='';
  el('caption').textContent=type==='settings'?'日报设置':(item.id?'编辑':'新增')+pages[type][0];
  function field(key,label,kind='input',options=[]){
    const row=node(box,'label',label);
    const input=node(row,options.length?'select':kind==='textarea'?'textarea':'input','');
    for(const text of options) node(input,'option',text);
    input.name=key;
    if(input.tagName==='INPUT') input.type=kind==='input'?'text':kind;
    if(kind==='textarea') input.rows=4;
    if(item[key]!=null) input.value=item[key];
    input.required=['title','clock'].includes(key);
    return input;
  }
  if(type!=='settings') field('title',type==='topics'?'热点描述（可含链接）':'名称');
  if(type==='ideas'){
    field('body','想法内容','textarea');
    field('tags','标签');
  }else if(type==='projects'){
    field('stage','进度','select',['未完成','已完成']);
    field('category','类型','select',['独立项目','子模块','研究','构思']).value=item.category||(item.location?'独立项目':'构思');
    field('body','项目构思与待改进思路','textarea');
    field('location','本地路径');
    field('deployment','实际部署目录（如与源码不同）');
    field('version','登记版本');
    field('published','GitHub 发布状态','select',['待核实','未发布','已发布']);
    field('github','公开 GitHub 仓库链接（将每日查询公开版本）','url');
  }else if(type==='topics'){
    field('query','检索关键词（选填，建议使用项目名）');
    field('link','官方 GitHub 仓库或 HTTPS RSS / Atom（选填）','url');
    node(box,'small','只填写公开信息。检索会访问 GitHub、HN、DEV、arXiv 或 OpenAlex。默认用 CBC 提取长描述的关键词并汇总公开条目，可在日报设置关闭。指定官方源后推送动态，首次读取建立基线。');
  }else{
    field('clock','本机每日汇总时间','time');
    field('mode','汇总方式','select',item.ai?['CBC 中文摘要','仅标题']:['仅标题','CBC 中文摘要']);
    node(box,'small','CBC 使用本机登录额度，可发送热点描述、公开来源的标题和摘要。');
  }
  el('form').onsubmit=async event=>{
    event.preventDefault();
    const data=Object.fromEntries([...new FormData(event.target)].map(([k,v])=>[k,v.trim()]));
    el('save').disabled=true;
    try{
      if(type!=='settings'&&!data.title) throw Error('名称不能为空');
      if(type==='ideas'){
        await api('/api/ideas'+(item.id?'/'+item.id:''),item.id?'PATCH':'POST',data);
      }else{
        await api('/api/desk','POST',{...data,id:item.id,ai:data.mode==='CBC 中文摘要',action:{topics:'topic',projects:'project',settings:'settings'}[type]});
      }
      el('editor').close();
      filter='';
      el('search').value='';
      await refresh();
    }catch(e){el('invalid').textContent=e.message;}
    finally{el('save').disabled=false;}
  };
  el('editor').showModal();
}
async function route(){
  const [tab,id]=location.hash.slice(1).split('/');
  page=Object.hasOwn(pages,tab)?tab:'projects';
  filter='';
  el('search').value='';
  el('tabs').replaceChildren();
  for(const [key,[label]] of Object.entries(pages)) button(el('tabs'),label,()=>location.hash=key,key===page?'active':'');
  el('title').textContent=pages[page][1];
  el('intro').textContent=pages[page][2];
  el('add').textContent='＋ 新增'+pages[page][0];
  el('settings').hidden=page!=='topics';
  el('view').replaceChildren();
  try{
    await refresh();
    const topic=state.topics?.find(x=>x.id===Number(id));
    if(topic) showDetail(topic);
  }catch(e){el('error').textContent=e.message;}
}
el('date').textContent=new Date().toLocaleDateString('zh-CN',{dateStyle:'full'});
el('cancel').onclick=()=>el('editor').close();
el('close').onclick=()=>el('drawer').close();
el('search').oninput=render;
el('add').onclick=()=>edit(page);
el('settings').onclick=()=>edit('settings',state.settings);
window.onhashchange=route;
setInterval(()=>{
  if(page==='topics'&&!document.hidden&&!document.querySelector('dialog[open]')) refresh().catch(e=>el('error').textContent=e.message);
},5000);
route();
