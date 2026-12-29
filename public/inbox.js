'use strict';

// Shared desk helpers use textContent for all remote metadata.
function paperInbox(view){
  const root=node(view,'div');
  root.id='paper-inbox';
  const rail=node(root,'div','','pi-rail');
  const heading=node(rail,'h1','论文收件箱');
  hotIcon(heading,'inbox');
  const nav=node(rail,'div','','pi-nav');
  const paperTopics=node(rail,'div','','pi-topics');
  const stage=node(root,'div','','pi-stage');
  const head=node(stage,'div','','pi-head');
  const metrics=node(head,'div','','pi-metrics');
  const archive=node(head,'div','','pi-archive');
  const details=node(stage,'div','','pi-notice');
  details.setAttribute('role','status');
  const controls=node(stage,'div','','pi-controls');
  const search=node(controls,'label','','pi-search');
  hotIcon(search,'search');
  const input=node(search,'input');
  input.type='search';
  input.placeholder='关键词或 arXiv ID';
  input.maxLength=240;
  input.setAttribute('aria-label',input.placeholder);
  const filters={view:'matched',kind:'',category:'',topic:'',q:'',sort:'relevance'};
  const expanded=new Set();
  const views={matched:'主题匹配',all:'全部归档',saved:'我的收藏',today:'今日新增',backfill:'离线补收',unread:'未读论文'};
  const kinds={new:'新稿',cross:'仅跨类',replace:'修订'};
  let timer,ticket=0,lastStatus='',saving=false,manual=false,papers=[];
  const select=(key,title,values)=>{
    const s=node(controls,'select','','pi-'+key);
    s.setAttribute('aria-label',title);
    for(const [value,label] of Object.entries(values))node(s,'option',label).value=value;
    s.onchange=()=>change({[key]:s.value});
    return s;
  };
  const scope=select('view','收件范围',views);
  const topic=select('topic','研究主题',{'':'全部主题'});
  select('kind','公告类型',{'':'全部公告',...kinds});
  const category=select('category','归档分类',{'':'全部分类'});
  select('sort','排序方式',{relevance:'相关性',date:'最新发布'});
  const toolbar=node(stage,'div','','pi-tools');
  const total=node(toolbar,'span');
  const readAll=hotButton(toolbar,'check','将筛选结果全部标为已读',async()=>{
    if(confirm('将当前筛选结果全部标为已读？包括尚未加载的论文。'))await write({action:'readAll',filters});
  },'','全部已读');
  const feed=node(stage,'div','正在读取本机论文…','pi-feed');
  feed.setAttribute('aria-label','论文列表');
  input.oninput=()=>{
    clearTimeout(timer);
    timer=setTimeout(()=>change({q:input.value}),220);
  };
  input.onkeydown=e=>{if(e.key==='Enter'){clearTimeout(timer);change({q:input.value});}};
  function change(values){
    Object.assign(filters,values);
    expanded.clear();
    load(true);
  }
  function options(s,first,values){
    const data=JSON.stringify(values);
    if(s.dataset.values===data)return;
    s.dataset.values=data;
    s.replaceChildren();
    node(s,'option',first).value='';
    for(const [value,title] of values)node(s,'option',title).value=value;
  }
  function summary(s){
    lastStatus=JSON.stringify(s);
    const c=s.counts;
    nav.replaceChildren();
    for(const [key,pic,count] of [['matched','bolt',c.matched],['saved','save',c.saved],['all','box',c.total]]){
      const b=hotButton(nav,pic,views[key],()=>change({view:key,topic:''}),filters.view===key&&!filters.topic?'on':'',views[key]);
      node(b,'span',String(count));
    }
    paperTopics.replaceChildren();
    node(paperTopics,'h3','研究主题 · '+s.topics.length);
    for(const t of s.topics){
      const active=String(t.id)===filters.topic;
      const b=button(paperTopics,'',()=>change({topic:active?'':String(t.id),view:'matched'}),active?'on':'');
      node(b,'span',t.title,'cut');
      if(t.query!==t.title)node(b,'small',t.query,'cut');
      b.title=t.title+' · '+t.query;
    }
    if(!s.topics.length)node(paperTopics,'small','在热点时间线新增或启用主题');
    options(topic,'全部主题',s.topics.map(t=>[t.id,t.title]));
    options(category,'全部分类',s.categories.map(v=>[v,v]));
    scope.value=filters.view;
    topic.value=filters.topic;
    category.value=filters.category;
    metrics.replaceChildren();
    const hints={today:'最新归档日的主题匹配，不含补收',backfill:'首次入库时来自旧日或补传分类的匹配',unread:'全部主题匹配中尚未标为已读的论文'};
    for(const k of ['today','backfill','unread']){
      const active=filters.view===k;
      const b=button(metrics,'',()=>change({view:active?'matched':k,topic:''}),active?'on':'');
      b.title=hints[k];
      b.setAttribute('aria-pressed',String(active));
      node(b,'span',views[k]);
      node(b,'strong',String(c[k]));
    }
    archive.replaceChildren();
    const info=node(archive,'div');
    const day=s.archives.find(d=>d.day===s.latest);
    node(info,'b',day?s.latest+' · '+day.received+'/5 类':'等待手机归档');
    node(info,'small',s.success?'上次同步 '+when(s.success):'尚未成功同步');
    const busy=manual||s.busy;
    const sync=button(archive,busy?'同步中…':'立即同步',async()=>{
      manual=true;
      summary(s);
      let error='';
      try{await api('/api/inbox','POST',{action:'sync'});}
      catch(e){error=e.message;}
      finally{manual=false;}
      await load();
      if(error && !details.textContent)details.textContent=error;
    });
    sync.disabled=busy;
    details.replaceChildren();
    if(s.error)node(details,'div','同步失败 · '+s.error+'。已保留本机数据。');
    const gaps=s.archives.filter(d=>!d.complete);
    const describe=d=>d.day+' · '+d.received+'/5'+
      (d.missing.length?'　手机归档缺口 '+d.missing.join('、'):'')+
      (d.pending.length?'　本机待核验 '+d.pending.join('、'):'');
    if(gaps.length){
      node(details,'div',describe(gaps[0]));
      if(gaps.length>1){
        const more=node(details,'details');
        node(more,'summary','另有 '+(gaps.length-1)+' 天存在缺口');
        for(const d of gaps.slice(1))node(more,'div',describe(d));
      }
    }
    if(day?.complete && !c.latestMatched)
      node(details,'div','最新日五类归档已收齐，没有匹配主题的论文。可切换到「全部归档」。');
  }
  function article(p,topics){
    const card=node(feed,'article','',p.read?'is-read':'');
    const meta=node(card,'div','','pi-meta');
    if(!p.read)node(meta,'i','','dot').title='未读';
    node(meta,'span',kinds[p.kind],'pi-tag '+p.kind);
    node(meta,'span',p.categories.join(' · '),'cut').title=p.categories.join('、');
    node(meta,'time',p.day);
    hotButton(meta,'save',p.saved?'取消收藏':'收藏',()=>write({action:'saved',id:p.id,value:!p.saved}),'icon save'+(p.saved?' on':''));
    node(card,'h2',p.title);
    const authors=node(card,'div',p.authors,'pi-authors');
    const abstract=node(card,'p',p.abstract);
    const foot=node(card,'footer');
    const toggle=button(foot,'',()=>{
      if(expanded.has(p.id))expanded.delete(p.id);else expanded.add(p.id);
      fold();
      if(!expanded.has(p.id) && card.getBoundingClientRect().top<feed.getBoundingClientRect().top)card.scrollIntoView({block:'start'});
    },'pi-toggle');
    function fold(){
      const open=expanded.has(p.id);
      toggle.textContent=open?'收起摘要':'展开摘要';
      toggle.setAttribute('aria-expanded',String(open));
      authors.classList.toggle('cut',!open);
      abstract.classList.toggle('pi-short',!open);
    }
    fold();
    const source=link(foot,'arXiv '+p.id,p.url);
    source.title='打开 arXiv 原文';
    hotIcon(source,'out');
    const hits=topics.filter(t=>p.matches[t.id]).map(t=>t.query);
    const why=node(foot,'span',hits.join(' · '),'pi-hits cut');
    why.title=hits.join(' · ');
    hotButton(foot,p.read?'eye':'check',p.read?'标为未读':'标为已读',()=>write({action:'read',id:p.id,value:!p.read}),'pi-read',p.read?'标为未读':'标为已读');
  }
  async function write(body){
    if(saving)return;
    saving=true;
    try{await api('/api/inbox','POST',body);await load();}
    catch(e){details.textContent='保存失败 · '+e.message;}
    finally{saving=false;}
  }
  async function load(reset=false,more=false){
    const current=++ticket;
    const want=reset?30:Math.max(30,papers.length);
    const query=new URLSearchParams({...filters,offset:more?papers.length:0,limit:more?30:Math.min(100,want)});
    try{
      const data=await api('/api/inbox?'+query);
      // Keep the reader's place after marking a paper beyond the first page.
      while(!more && current===ticket && data.items.length<Math.min(want,data.total)){
        query.set('offset',data.items.length);
        query.set('limit',Math.min(100,want-data.items.length));
        const next=await api('/api/inbox?'+query);
        if(!next.items.length)break;
        data.items.push(...next.items);
      }
      if(!root.isConnected || current!==ticket)return;
      const s=data.status;
      if(filters.topic && !s.topics.some(t=>String(t.id)===filters.topic))return change({topic:''});
      if(more && !data.items.length)return load();
      summary(s);
      const y=reset?0:feed.scrollTop;
      if(more){
        feed.lastElementChild?.remove();
        papers.push(...data.items);
      }else{
        feed.replaceChildren();
        papers=data.items;
      }
      total.textContent=views[filters.view]+' · '+data.total+' 篇';
      readAll.disabled=!data.total;
      for(const p of data.items)article(p,s.topics);
      if(!data.total){
        const message=!s.counts.total?'本机暂无可读归档':filters.view==='today'?'最新归档日暂无新增匹配':'当前筛选下没有论文';
        node(feed,'div',message,'empty');
      }
      if(papers.length<data.total) button(feed,'加载更多',()=>load(false,true),'pi-more');
      feed.scrollTop=y;
    }catch(e){
      if(current===ticket){details.textContent='读取失败 · '+e.message; if(!papers.length)feed.replaceChildren();}
    }
  }
  async function poll(){
    if(!root.isConnected)return;
    if(!document.hidden&&!manual&&!saving){
      try{
        const s=await api('/api/inbox?status=1');
        if(JSON.stringify(s)!==lastStatus)await load();
      }catch(e){details.textContent='无法更新归档状态 · '+e.message;lastStatus='';}
    }
    if(root.isConnected)setTimeout(poll,6000);
  }
  load(true);
  setTimeout(poll,6000);
}
