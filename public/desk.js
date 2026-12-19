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
function showDetail(t){
  const target=el('detail');
  target.replaceChildren();
  node(target,'h2',t.title);
  node(target,'p',t.status,'sub');
  const reports=state.bulletins.filter(x=>x.topic===t.id);
  if(!reports.length) node(target,'p','还没有新增消息。');
  for(const report of reports){
    const section=node(target,'section','');
    node(section,'small',report.kind+' · '+when(report.stamp));
    node(section,'p',report.summary);
    JSON.parse(report.refs).forEach((r,i)=>link(node(section,'p',''),(i+1)+'. '+r.title,r.url));
  }
  el('drawer').showModal();
}
function render(){
  const view=el('view');
  view.replaceChildren();
  const list=state[page]||[];
  const filters=el('filters');
  filters.replaceChildren();
  if(page==='projects'){
    for(const name of ['','已完成','未完成']){
      const n=list.filter(x=>!name||x.stage===name).length;
      button(filters,(name||'全部')+' '+n,()=>{filter=name;render();},filter===name?'active':'');
    }
  }
  const query=el('search').value.toLowerCase().trim();
  for(const item of list){
    if(filter && item.stage!==filter) continue;
    if(!Object.values(item).join(' ').toLowerCase().includes(query)) continue;
    const card=node(view,'article','');
    const line=node(card,'div','','line');
    node(line,'h2',item.title);
    const id=item.id;
    if(page==='projects'){
      node(line,'span',item.stage,item.stage==='已完成'?'pill push':'pill warm push');
      const meta=node(card,'div','','line');
      node(meta,'small',item.version||'版本未登记');
      if(item.github) link(meta,'GitHub ↗',item.github);
      else node(meta,'small',item.published);
      node(card,'p',item.body||'暂无记录');
      node(card,'small',(item.exists===false?'路径待核对 · ':'')+(item.location||'尚未建立本地目录'));
    }else if(page==='ideas'){
      node(card,'p',item.body);
      node(card,'small',[item.tags,when(item.updated_at)].filter(Boolean).join(' · '));
    }else{
      node(line,'span',item.active?(item.busy?'检查中':'追踪中'):'已暂停','pill push');
      node(card,'small',item.query+' · '+(item.official?'官方源每 5 分钟检查':'每日汇总'));
      if(item.link) link(card,'查看原始链接 ↗',item.link);
      const report=state.bulletins.find(x=>x.topic===id);
      node(card,'p',report?.summary||'等待新增信息');
      node(card,'small',(item.checked?when(item.checked)+' · ':'')+item.status);
    }
    const foot=node(card,'footer','');
    if(page==='topics'){
      button(foot,'消息与来源',()=>showDetail(item),'primary');
      if(item.active&&!item.busy) button(foot,'立即检查',()=>action({action:'check',id}));
      if(!item.busy) button(foot,'官方源',async()=>{
        const link=prompt('指定官方 GitHub 仓库或 HTTPS RSS / Atom 地址。留空只收日报。',item.link);
        if(link!==null) await action({action:'source',id,link:link.trim()});
      });
      button(foot,item.active?'暂停':'继续',()=>action({action:'toggle',id}));
    }else button(foot,'编辑',()=>edit(page,item));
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
    field('body','项目构思与待改进思路','textarea');
    field('location','本地路径');
    field('version','当前版本');
    field('published','GitHub 发布状态','select',['待核实','未发布','已发布']);
    field('github','GitHub 仓库链接','url');
  }else if(type==='topics'){
    field('query','检索关键词（选填，建议使用项目名）');
    field('link','官方 GitHub 仓库或 HTTPS RSS / Atom（选填）','url');
    node(box,'small','只填写公开信息。默认用 CBC 提取长描述的关键词并汇总公开条目，可在日报设置关闭。指定官方源后推送动态，首次读取建立基线。');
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
