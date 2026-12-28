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
  await desk.save(p);
  await desk.save({...p,id:1,version:'2.0'});
  await desk.save({action:'plan',id:1,body:'demo'});
  await desk.save({action:'finish',id:1,plan:1});
  assert.equal(desk.state().projects[0].plans[0].done,1);
  assert.equal(desk.state().projects[0].history.length,2);
  assert.deepEqual(desk.state().candidates,[]);
  await desk.save({action:'removeProject',id:1});
  assert.equal(db.prepare('SELECT count(*) n FROM plans').get().n,0);

  // 本地文件夹一键导入（自动读取文件夹名、README、独立 Git 最新版本与 GitHub 远端）
  const sampleProj=path.join(dir,'MyLocalTool');
  fs.mkdirSync(sampleProj,{recursive:true});
  fs.writeFileSync(path.join(sampleProj,'README.md'),'# MyLocalTool\n\n这是一个纯本地优先维护的项目检索工具。\n\n## 安装\n运行 start.cmd','utf8');
  fs.writeFileSync(path.join(sampleProj,'.env'),'SECRET=123','utf8');
  const {execFileSync}=require('node:child_process');
  execFileSync('git',['-C',sampleProj,'init'],{stdio:'ignore'});
  execFileSync('git',['-C',sampleProj,'config','user.email','test@users.noreply.github.com'],{stdio:'ignore'});
  execFileSync('git',['-C',sampleProj,'config','user.name','Test'],{stdio:'ignore'});
  execFileSync('git',['-C',sampleProj,'add','README.md'],{stdio:'ignore'});
  execFileSync('git',['-C',sampleProj,'commit','-m','feat: init'],{stdio:'ignore'});
  execFileSync('git',['-C',sampleProj,'tag','v0.4.2'],{stdio:'ignore'});
  execFileSync('git',['-C',sampleProj,'remote','add','origin','https://github.com/K-An23/MyLocalTool.git'],{stdio:'ignore'});

  const inspected=(await desk.save({action:'inspectFolder',location:sampleProj})).folderInfo;
  assert.equal(inspected.title,'MyLocalTool');
  assert.equal(inspected.version,'v0.4.2');
  assert.equal(inspected.github,'https://github.com/K-An23/MyLocalTool');
  assert.equal(inspected.published,'已发布');
  assert(inspected.body.includes('纯本地优先维护'));

  const imported=await desk.save({action:'project',location:sampleProj});
  const projRow=desk.state().projects.find(x=>x.id===imported.id);
  assert.equal(projRow.title,'MyLocalTool');
  assert.equal(projRow.version,'v0.4.2');
  assert.equal(projRow.published,'已发布');

  // Git 同步预检与隐私文件告警（识别 .env）
  const prev=(await desk.save({action:'gitPreview',id:imported.id})).preview;
  assert.equal(prev.hasGit,true);
  assert(prev.privacyWarnings.some(w=>w.includes('.env')));

  // 项目批量移除与一键撤销恢复
  const rmBatch=await desk.save({action:'batchProjects',op:'remove',ids:[imported.id]});
  assert.equal(rmBatch.removed,1);
  assert.equal(desk.state().projects.length,0);
  await desk.save({action:'restoreProjects',snapshot:rmBatch.snapshot});
  assert.equal(desk.state().projects.length,1);
  await desk.save({action:'removeProject',id:desk.state().projects[0].id});

  // Obsidian Markdown 双向导入导出与批量标签管理
  const obsVault=path.join(dir,'ObsidianIdeas');
  fs.mkdirSync(obsVault,{recursive:true});
  fs.writeFileSync(path.join(obsVault,'本地代码检索构思.md'),'---\ntags:\n  - 待开发构思\n  - 检索\n---\n\n## 核心思路\n- [ ] 支持本地 AST 与 README 联合检索\n','utf8');
  const scanned=await desk.save({action:'obsidianScan',dir:obsVault});
  assert.equal(scanned.files.length,1);
  assert.deepEqual(scanned.files[0].tags,['待开发构思','检索']);
  const impRes=await desk.save({action:'obsidianImport',files:[scanned.files[0].filepath],defaultTag:'日常灵感'});
  assert.equal(impRes.imported,1);
  const storeMod=require('../src/store');
  const allIdeas=storeMod.listIdeas();
  assert.equal(allIdeas.length,1);
  assert.equal(allIdeas[0].title,'本地代码检索构思');
  assert.equal(allIdeas[0].tags,'待开发构思, 检索');

  await desk.save({action:'batchIdeas',op:'addTag',ids:[allIdeas[0].id],tags:'重点项目'});
  assert(storeMod.getIdea(allIdeas[0].id).tags.includes('重点项目'));
  const expRes=await desk.save({action:'obsidianExport',ids:[allIdeas[0].id],dir:obsVault,subdir:'导出验证'});
  assert.equal(expRes.exported,1);
  assert(fs.readFileSync(expRes.files[0].filepath,'utf8').includes('重点项目'));
  const rmIdeas=await desk.save({action:'batchIdeas',op:'remove',ids:[allIdeas[0].id]});
  assert.equal(storeMod.listIdeas().length,0);
  await desk.save({action:'restoreIdeas',snapshot:rmIdeas.snapshot});
  assert.equal(storeMod.listIdeas().length,1);

  // Markdown 扩展语法验证（待办复选框、Obsidian 双链、Callout）
  const mdSrc=fs.readFileSync(path.join(__dirname,'..','public','markdown.js'),'utf8');
  const g={};
  new Function('window','globalThis',mdSrc)(g,g);
  const rendered=g.ZianMarkdown.renderMarkdown('- [ ] 待开发\n- [x] 已完成\n\n> [!IDEA] 构思\n> 见 [[本地检索]] 与 ==重点==');
  assert(rendered.includes('md-task') && rendered.includes('is-done'));
  assert(rendered.includes('md-callout-idea') && rendered.includes('md-wikilink') && rendered.includes('md-mark'));

  // gitSync 端到端真实推送验证（无 .git 普通文件夹 -> 自动 git init -> 生成 .gitignore -> 提交 -> push 到本地 bare 远端）
  const plainProj=path.join(dir,'PlainToPush');
  const bareRemote=path.join(dir,'remote-bare.git');
  fs.mkdirSync(plainProj,{recursive:true});
  fs.mkdirSync(bareRemote,{recursive:true});
  execFileSync('git',['-C',bareRemote,'init','--bare'],{stdio:'ignore'});
  fs.writeFileSync(path.join(plainProj,'README.md'),'# PlainToPush\n\n测试一键初始化并推送远端。','utf8');
  fs.writeFileSync(path.join(plainProj,'index.js'),'console.log("ok");\n','utf8');
  const p2=await desk.save({action:'project',location:plainProj});
  process.env.ZIAN_TEST_GIT_REMOTE=bareRemote;
  try{
    const syncOut=(await desk.save({
      action:'gitSync',id:p2.id,initGit:true,commitChanges:true,
      commitMessage:'feat: first sync test',createRepo:false,
      remoteUrl:'https://github.com/K-An23/PlainToPush'
    })).syncResult;
    assert.equal(syncOut.github,'https://github.com/K-An23/PlainToPush');
    assert(fs.existsSync(path.join(plainProj,'.gitignore')));
    const remoteLog=execFileSync('git',['-C',bareRemote,'log','--all','--oneline'],{encoding:'utf8'}).trim();
    assert(remoteLog.includes('feat: first sync test'));
    const syncedCard=desk.state().projects.find(x=>x.id===p2.id);
    assert.equal(syncedCard.gitSyncState,'synced');

    // 验证 2：当前分支存在未提交的已追踪修改（" M README.md"）与新文件时，gitPreview 文件名不丢首字符，且 gitSync 默认先自动提交再推送
    fs.writeFileSync(path.join(plainProj,'README.md'),'# PlainToPush\n\n测试未提交改动默认先自动提交。','utf8');
    fs.writeFileSync(path.join(plainProj,'helper.js'),'module.exports = 1;\n','utf8');
    const dirtyPrev=(await desk.save({action:'gitPreview',id:p2.id})).preview;
    assert(dirtyPrev.changedFiles.some(f=>f.file==='README.md'),'porcelain 首行文件名不应丢失首字母');
    assert(dirtyPrev.changedFiles.some(f=>f.file==='helper.js'));
    const syncDirty=(await desk.save({
      action:'gitSync',id:p2.id,
      commitMessage:'feat: auto commit dirty changes before sync',
      remoteUrl:'https://github.com/K-An23/PlainToPush'
    })).syncResult;
    assert.equal(syncDirty.autoCommitted,true);
    assert(execFileSync('git',['-C',bareRemote,'log','--all','--oneline'],{encoding:'utf8'}).includes('auto commit dirty changes before sync'));

    // 验证 3：远端同分支已有新提交（模拟 non-fast-forward / not have locally）且本地还有未提交修改 -> 批量同步先提交本地、再自动 pull --rebase 整合远端并成功推送
    const otherClone=path.join(dir,'OtherClone');
    const mainBranch=execFileSync('git',['-C',plainProj,'symbolic-ref','--short','HEAD'],{encoding:'utf8'}).trim();
    execFileSync('git',['clone','-b',mainBranch,bareRemote,otherClone],{stdio:'ignore'});
    execFileSync('git',['-C',otherClone,'config','user.email','test@users.noreply.github.com'],{stdio:'ignore'});
    execFileSync('git',['-C',otherClone,'config','user.name','Test'],{stdio:'ignore'});
    fs.writeFileSync(path.join(otherClone,'remote-update.md'),'from another repo\n','utf8');
    execFileSync('git',['-C',otherClone,'add','remote-update.md'],{stdio:'ignore'});
    execFileSync('git',['-C',otherClone,'commit','-m','feat: remote commit from another machine'],{stdio:'ignore'});
    execFileSync('git',['-C',otherClone,'push','origin','HEAD'],{stdio:'ignore'});

    // 本地未拉取远端新提交，且工作区又有未提交改动
    fs.writeFileSync(path.join(plainProj,'helper.js'),'module.exports = 2;\n','utf8');
    const batchPushRes=await desk.save({action:'batchProjects',op:'gitPush',ids:[p2.id]});
    assert.equal(batchPushRes.results[0].ok,true,batchPushRes.results[0].detail);
    assert(batchPushRes.results[0].detail.includes('已自动提交、整合远端并推送'));
    assert(fs.existsSync(path.join(plainProj,'remote-update.md')),'应已自动拉取整合远端新增文件');
    assert.equal(fs.readFileSync(path.join(plainProj,'helper.js'),'utf8').trim(),'module.exports = 2;');
    assert.equal(execFileSync('git',['-C',plainProj,'status','--porcelain'],{encoding:'utf8'}).trim(),'');

    // 验证 4：批量同步前自动拦截未忽略的敏感本地数据库文件，防止静默上传
    fs.writeFileSync(path.join(plainProj,'secret.sqlite'),'sqlite-bytes','utf8');
    const blockedBatch=await desk.save({action:'batchProjects',op:'gitPush',ids:[p2.id]});
    assert.equal(blockedBatch.results[0].ok,false);
    assert(blockedBatch.results[0].detail.includes('敏感或大文件'));
    fs.unlinkSync(path.join(plainProj,'secret.sqlite'));

    // 验证 5：远端与本地未提交改动发生真实内容冲突时，本地改动仍先行提交保存，且变基自动安全回滚不留半截状态
    const curBranch=execFileSync('git',['-C',plainProj,'symbolic-ref','--short','HEAD'],{encoding:'utf8'}).trim();
    execFileSync('git',['-C',otherClone,'pull','--rebase','origin',curBranch],{stdio:'ignore'});
    fs.writeFileSync(path.join(otherClone,'index.js'),'console.log("from-remote-conflict");\n','utf8');
    execFileSync('git',['-C',otherClone,'add','index.js'],{stdio:'ignore'});
    execFileSync('git',['-C',otherClone,'commit','-m','feat: conflicting remote edit'],{stdio:'ignore'});
    execFileSync('git',['-C',otherClone,'push','origin','HEAD'],{stdio:'ignore'});

    fs.writeFileSync(path.join(plainProj,'index.js'),'console.log("from-local-uncommitted");\n','utf8');
    await assert.rejects(
      desk.save({action:'gitSync',id:p2.id,commitMessage:'feat: local edit before conflict',remoteUrl:'https://github.com/K-An23/PlainToPush'}),
      /远端分支存在冲突修改.*本地未提交改动已先行保存为本地提交/
    );
    assert(!fs.existsSync(path.join(plainProj,'.git','rebase-merge')) && !fs.existsSync(path.join(plainProj,'.git','rebase-apply')),'冲突后应自动回滚变基状态');
    assert(execFileSync('git',['-C',plainProj,'log','-1','--oneline'],{encoding:'utf8'}).includes('local edit before conflict'));
  }finally{
    delete process.env.ZIAN_TEST_GIT_REMOTE;
  }
  await desk.save({action:'removeProject',id:p2.id});

  // 前端 desk.js 类 Obsidian 想法编辑器 DOM 运行与快捷工具栏实测（防 createElement 标签名报错回归）
  {
    const vm=require('node:vm');
    const els=new Map();
    function mkNode(tag){
      if(!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(tag)) throw Error('非法 HTML 标签名: '+tag);
      const n={
        tagName:tag.toUpperCase(),className:'',textContent:'',innerHTML:'',value:'',hidden:false,disabled:false,
        style:{},dataset:{},children:[],open:false,selectionStart:0,selectionEnd:0,
        append(c){if(typeof c==='object')this.children.push(c);},
        replaceChildren(){this.children=[];this.innerHTML='';},
        querySelectorAll(){return [];},
        querySelector(){return null;},
        showModal(){this.open=true;},
        close(){this.open=false;},
        focus(){},
        setRangeText(rep,s,e){this.value=this.value.slice(0,s)+rep+this.value.slice(e);},
        classList:{add(){},remove(){},toggle(){},contains(){return false;}},
      };
      return n;
    }
    for(const id of ['app-version','tabs','date','title','intro','hero-actions','toolbar','filters','search','batch-btn','settings','add','banner-slot','batch-slot','error','view','editor','form','caption','subcaption','modal-x','fields','invalid','cancel','save','drawer','drawer-kicker','close','detail']){
      els.set(id,mkNode(id==='editor'||id==='drawer'?'dialog':id==='form'?'form':'div'));
    }
    const ctx={
      window:{ZianMarkdown:g.ZianMarkdown},ZianMarkdown:g.ZianMarkdown,
      location:{hash:'#ideas'},
      document:{hidden:false,getElementById:id=>els.get(id)||null,createElement:mkNode,createTextNode:s=>({text:s}),querySelector:()=>null},
      fetch:async u=>({ok:true,status:200,json:async()=>u.includes('/api/ideas')?{obsidianDir:'',ideas:[{id:1,title:'测试想法',body:'初始内容',tags:'待开发构思',updated_at:new Date().toISOString()}]}:desk.state()}),
      requestAnimationFrame:fn=>{fn();return 1;},cancelAnimationFrame:()=>{},
      setInterval:()=>({unref(){}}),clearInterval:()=>{},confirm:()=>true,prompt:()=>'新标签',
      FormData:function(){return [];},URL,Date,Math,Set,Map,Error,Number,String,Boolean,Object,Array,JSON,Promise,encodeURIComponent,
    };
    ctx.globalThis=ctx;
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','public','desk.js'),'utf8'),ctx);
    await new Promise(r=>setTimeout(r,30));
    assert.equal(els.get('error').textContent,'');
    assert.equal(els.get('app-version').textContent,'v0.4.2');
    // 点击「＋ 新增想法」进入类 Obsidian 编辑器，验证工具栏按钮（B 粗体 / I 斜体 / ~~ 删除线 / / 分割线）与预设标签点击无报错
    els.get('add').onclick();
    assert.equal(els.get('error').textContent,'');
    const studio=els.get('view').children[0];
    assert(studio && studio.className==='obsidian-studio');
    const findButtons=(root,out=[])=>{
      if(root.tagName==='BUTTON') out.push(root);
      for(const c of root.children||[]) findButtons(c,out);
      return out;
    };
    const findTag=(root,t)=>{
      if(root.tagName===t) return root;
      for(const c of root.children||[]){const f=findTag(c,t);if(f)return f;}
      return null;
    };
    const btns=findButtons(studio);
    for(const expected of ['B 粗体','I 斜体','~~ 删除线','/ 分割线','H1','• 列表','☑ 待办','代码块','🔗 链接','[[双链]]']){
      assert(btns.some(b=>b.textContent===expected),'缺少快捷按钮: '+expected);
    }
    const ta=findTag(studio,'TEXTAREA');
    btns.find(b=>b.textContent==='B 粗体').onclick();
    assert(ta.value.includes('**重点文字**'));
    ta.selectionStart=ta.selectionEnd=ta.value.length;
    btns.find(b=>b.textContent==='I 斜体').onclick();
    assert(ta.value.includes('*斜体文字*'));
    const tagBtn=btns.find(b=>b.textContent.includes('待开发构思'));
    assert(tagBtn);
    tagBtn.onclick();
    assert.equal(els.get('error').textContent,'');
  }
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
  const check=async()=>{await desk.save({action:'check',id:1});await wait();};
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
  await desk.save({action:'rate',report:1,url:JSON.parse(desk.state().bulletins[1].refs)[0].url,useful:false});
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
  await desk.save({action:'removeTopic',id:1});
  assert.equal(desk.state().feedback.length,0);
  assert.equal(desk.state().reports.length,0);
  console.log('项目版本、清单、官方基线、匹配、去重、故障、反馈及到期判定通过');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
  db.close();
  for(const file of ['test.db','test.db-wal','test.db-shm']) fs.rmSync(path.join(dir,file),{force:true});
});
