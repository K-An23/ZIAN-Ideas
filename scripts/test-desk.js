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
  assert.equal(g.ZianMarkdown.splitBlocks('```尚未完成的语言标记')[0].raw, '```尚未完成的语言标记');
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
    assert(syncOut.status.includes('推送'));
    const generatedLicense=fs.readFileSync(path.join(plainProj,'LICENSE'),'utf8');
    assert(generatedLicense.includes('MIT License') && generatedLicense.includes('K-An23'));
    assert.equal(execFileSync('git',['-C',bareRemote,'show','main:LICENSE'],{encoding:'utf8'}),generatedLicense);
    const again = await desk.save({action:'gitSync',id:p2.id,remoteUrl:'https://github.com/K-An23/PlainToPush'});
    assert(again.syncResult.status.includes('远端已是最新'));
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

    // 验证 5：冲突时若显式指定 conflictStrategy='manual'，本地未提交改动仍先提交保存并安全回滚变基；默认策略则自动以本地优先合并推送
    const curBranch=execFileSync('git',['-C',plainProj,'symbolic-ref','--short','HEAD'],{encoding:'utf8'}).trim();
    execFileSync('git',['-C',otherClone,'pull','--rebase','origin',curBranch],{stdio:'ignore'});
    fs.writeFileSync(path.join(otherClone,'index.js'),'console.log("from-remote-conflict");\n','utf8');
    execFileSync('git',['-C',otherClone,'add','index.js'],{stdio:'ignore'});
    execFileSync('git',['-C',otherClone,'commit','-m','feat: conflicting remote edit'],{stdio:'ignore'});
    execFileSync('git',['-C',otherClone,'push','origin','HEAD'],{stdio:'ignore'});

    fs.writeFileSync(path.join(plainProj,'index.js'),'console.log("from-local-uncommitted");\n','utf8');
    await assert.rejects(
      desk.save({action:'gitSync',id:p2.id,conflictStrategy:'manual',commitMessage:'feat: local edit before conflict',remoteUrl:'https://github.com/K-An23/PlainToPush'}),
      /远端分支存在冲突修改.*本地未提交改动已先行保存为本地提交/
    );
    assert(!fs.existsSync(path.join(plainProj,'.git','rebase-merge')) && !fs.existsSync(path.join(plainProj,'.git','rebase-apply')),'冲突后应自动回滚变基状态');
    assert(execFileSync('git',['-C',plainProj,'log','-1','--oneline'],{encoding:'utf8'}).includes('local edit before conflict'));

    // 默认策略（conflictStrategy='ours'）可直接合并冲突并以本地最新文件为准完成推送
    const autoMerged=(await desk.save({action:'gitSync',id:p2.id,remoteUrl:'https://github.com/K-An23/PlainToPush'})).syncResult;
    assert.equal(autoMerged.integratedMode,'merged-ours');
    assert(fs.readFileSync(path.join(plainProj,'index.js'),'utf8').includes('from-local-uncommitted'));

    // 验证 6：复现 ClipLeaf 场景——远端仓库与本地仓库分别独立 git init（无共同祖先 root 冲突 + 二进制文件冲突 + 远端独有 LICENSE）
    const unrelatedRemote=path.join(dir,'unrelated-bare.git');
    const remoteSeed=path.join(dir,'UnrelatedSeed');
    const localIndep=path.join(dir,'ClipLeafSim');
    fs.mkdirSync(unrelatedRemote,{recursive:true});
    fs.mkdirSync(remoteSeed,{recursive:true});
    fs.mkdirSync(localIndep,{recursive:true});
    execFileSync('git',['-C',unrelatedRemote,'init','--bare','-b','main'],{stdio:'ignore'});
    execFileSync('git',['-C',remoteSeed,'init','-b','main'],{stdio:'ignore'});
    execFileSync('git',['-C',remoteSeed,'config','user.email','t@e.com'],{stdio:'ignore'});
    execFileSync('git',['-C',remoteSeed,'config','user.name','T'],{stdio:'ignore'});
    fs.writeFileSync(path.join(remoteSeed,'README.md'),'# Old Public Release\n','utf8');
    fs.writeFileSync(path.join(remoteSeed,'LICENSE'),'MIT License\n','utf8');
    fs.writeFileSync(path.join(remoteSeed,'app.ico'),Buffer.from([0,1,2,3,0,9]));
    execFileSync('git',['-C',remoteSeed,'add','-A'],{stdio:'ignore'});
    execFileSync('git',['-C',remoteSeed,'commit','-m','Prepare public release'],{stdio:'ignore'});
    execFileSync('git',['-C',remoteSeed,'remote','add','origin',unrelatedRemote],{stdio:'ignore'});
    execFileSync('git',['-C',remoteSeed,'push','-u','origin','main'],{stdio:'ignore'});

    execFileSync('git',['-C',localIndep,'init','-b','main'],{stdio:'ignore'});
    execFileSync('git',['-C',localIndep,'config','user.email','t@e.com'],{stdio:'ignore'});
    execFileSync('git',['-C',localIndep,'config','user.name','T'],{stdio:'ignore'});
    fs.writeFileSync(path.join(localIndep,'README.md'),'# ClipLeaf v1.4.0 Latest\n','utf8');
    fs.writeFileSync(path.join(localIndep,'app.ico'),Buffer.from([0,7,8,9,0,5]));
    execFileSync('git',['-C',localIndep,'add','-A'],{stdio:'ignore'});
    execFileSync('git',['-C',localIndep,'commit','-m','chore: local independent root'],{stdio:'ignore'});
    fs.writeFileSync(path.join(localIndep,'VERSION'),'1.4.0\n','utf8'); // 还有未提交本地文件

    const pUnrel=await desk.save({action:'project',location:localIndep});
    process.env.ZIAN_TEST_GIT_REMOTE=unrelatedRemote;
    await assert.rejects(desk.save({action:'gitSync',id:pUnrel.id,remoteUrl:'https://github.com/K-An23/ClipLeafSim'}), /远端已有许可证/);
    assert(!fs.existsSync(path.join(localIndep,'LICENSE')));
    fs.writeFileSync(path.join(localIndep,'LICENSE'),'MIT License\n','utf8');
    const unrelSync=(await desk.save({
      action:'gitSync',id:pUnrel.id,commitMessage:'chore: add VERSION',
      remoteUrl:'https://github.com/K-An23/ClipLeafSim'
    })).syncResult;
    assert.equal(unrelSync.autoCommitted,true);
    assert.equal(unrelSync.integratedMode,'merged-ours');
    assert(fs.existsSync(path.join(localIndep,'LICENSE')),'应保留远端独有 LICENSE 文件');
    assert.equal(fs.readFileSync(path.join(localIndep,'LICENSE'),'utf8'),'MIT License\n');
    assert(fs.readFileSync(path.join(localIndep,'README.md'),'utf8').includes('v1.4.0 Latest'),'冲突文件应以本地最新代码为准');
    assert.equal(fs.readFileSync(path.join(localIndep,'app.ico'))[1],7,'二进制冲突应保留本地最新版本');
    await desk.save({action:'removeProject',id:pUnrel.id});
  }finally{
    delete process.env.ZIAN_TEST_GIT_REMOTE;
  }
  await desk.save({action:'removeProject',id:p2.id});

  // 单标签彩色文件树 + 按标签并集直连 Obsidian 路径 + 双链/大纲/回收站验证
  {
    require('../src/notes').ensureMigrated(true);
    const tree0=desk.state().noteTree;
    const projTag=tree0.tags.find(t=>t.name==='项目构思');
    const devTag=tree0.tags.find(t=>t.name==='待开发构思');
    assert(projTag && projTag.color==='green','「项目构思」默认必须为绿色');
    // 此前在 store 中留存的一条多标签想法（待开发构思, 检索, 重点项目）应已自动单标迁移至首标签「待开发构思」
    assert(devTag.noteCount>=1,'历史多标签想法应自动取首标签迁移进文件树');

    // 在「项目构思」下新建子文件夹与笔记，校验单标签落盘与双链提取
    await desk.save({action:'noteCreateFolder',tagId:projTag.id,name:'核心模块'});
    const createdNote=(await desk.save({
      action:'noteCreate',tagId:projTag.id,folder:'核心模块',title:'工作台架构设计',
      body:'# 总体方案\n\n关联参考 [[本地代码检索构思]]\n\n- [ ] 完成文件树同步\n'
    })).note;
    assert.equal(createdNote.tagName,'项目构思');
    assert.equal(createdNote.relPath,'核心模块/工作台架构设计.md');
    const blocksSplit=g.ZianMarkdown.splitBlocks(createdNote.body);
    assert.equal(blocksSplit.length,3);
    assert.equal(g.ZianMarkdown.extractHeadings(createdNote.body)[0].text,'总体方案');

    // 将「项目构思」绑定到一个已含有其他 Obsidian 笔记的外部目录，验证「取并集 + 原地直连读写」
    const extObsDir=path.join(dir,'ObsidianProjectVault');
    fs.mkdirSync(extObsDir,{recursive:true});
    fs.writeFileSync(path.join(extObsDir,'Obsidian原有笔记.md'),'# 原有内容\n来自 Obsidian 侧已存在的文档。\n','utf8');
    fs.writeFileSync(path.join(extObsDir,'核心模块_同名测试.md'),'obsidian version','utf8');
    await desk.save({action:'noteCreate',tagId:projTag.id,title:'核心模块_同名测试',body:'local different version'});

    const bindRes=await desk.save({action:'noteTagBind',id:projTag.id,obsidianPath:extObsDir});
    assert.equal(bindRes.obsidianPath,extObsDir);
    // 并集校验：1) 本地「核心模块/工作台架构设计.md」已考入 Obsidian 目录；2) Obsidian 原有笔记保留并在树中可见；3) 同名异文笔记安全合并另存
    assert(fs.existsSync(path.join(extObsDir,'核心模块','工作台架构设计.md')));
    assert(fs.existsSync(path.join(extObsDir,'Obsidian原有笔记.md')));
    assert.equal(bindRes.unionStats.conflictMerged,1);
    assert(bindRes.totalInTag>=4);

    // 原地直连读写校验：在工作台修改正文后，Obsidian 磁盘文件立即同步更新（零延迟同一文件）
    await desk.save({action:'noteSave',tagId:projTag.id,relPath:'Obsidian原有笔记.md',body:'# 原有内容\n已从工作台原地更新。'});
    assert(fs.readFileSync(path.join(extObsDir,'Obsidian原有笔记.md'),'utf8').includes('已从工作台原地更新'));

    // 跨标签移动笔记（单笔记单标签切换）：从「项目构思」移到「待开发构思」，原 Obsidian 目录移除、新标签目录落盘且 YAML 标签更新
    const moved=await desk.save({action:'noteMove',fromTagId:projTag.id,relPath:'Obsidian原有笔记.md',toTagId:devTag.id});
    assert.equal(moved.tagName,'待开发构思');
    assert(!fs.existsSync(path.join(extObsDir,'Obsidian原有笔记.md')));
    assert(fs.readFileSync(moved.filepath,'utf8').includes('- 待开发构思'));

    // 回收站识别旧文件，恢复原目录，并且只彻底删除经确认的项目。
    const delRes=await desk.save({action:'noteDelete',tagId:devTag.id,relPath:moved.relPath});
    assert(fs.existsSync(delRes.trashedTo));
    const trashFixture=(await desk.save({
      action:'noteCreate',tagId:projTag.id,folder:'核心模块',title:'嵌套回收示例',body:'trash test fixture'
    })).note;
    await desk.save({action:'noteDelete',tagId:projTag.id,relPath:trashFixture.relPath});
    const legacyFile=path.join(extObsDir,'.trash','旧回收站笔记.md');
    fs.writeFileSync(legacyFile,'legacy note','utf8');
    const {trash}=await desk.save({action:'noteTrashList'});
    const nested=trash.find(item=>item.name==='嵌套回收示例');
    const legacy=trash.find(item=>item.name==='旧回收站笔记');
    assert.equal(nested.originalFolder,'核心模块');
    assert.equal(nested.tagName,'项目构思');
    assert(nested.deletedAt>0);
    assert.equal(legacy.deletedAt,null);
    assert(!('file' in nested));
    assert(!('relPath' in nested));
    const activeFile=path.join(extObsDir,'核心模块','嵌套回收示例.md');
    fs.writeFileSync(activeFile,'active version','utf8');
    const restored=await desk.save({action:'noteTrashRestore',id:nested.id});
    assert.equal(restored.restored.name,'嵌套回收示例 (恢复 2).md');
    assert.equal(fs.readFileSync(activeFile,'utf8'),'active version');
    assert(fs.existsSync(path.join(path.dirname(activeFile),restored.restored.name)));
    await assert.rejects(()=>desk.save({action:'noteTrashPurge',ids:[legacy.id]}),/确认/);
    await assert.rejects(()=>desk.save({action:'noteTrashPurge',ids:[legacy.id,'stale'],confirmed:true}),/内容已变化/);
    assert(fs.existsSync(legacyFile));
    const purged=await desk.save({action:'noteTrashPurge',ids:[legacy.id],confirmed:true});
    assert.equal(purged.removed,1);
    assert(!fs.existsSync(legacyFile));
    assert(fs.existsSync(delRes.trashedTo));
    assert(fs.existsSync(activeFile));
  }

  // 无文件树刊物与单篇编辑。事件驱动真实 desk.save，所有文件和 SQLite 都在临时目录。
  {
    const vm = require('node:vm');
    const els = new Map();
    const events = {};
    const requests = [];
    const pause = () => new Promise(resolve => setImmediate(resolve));
    let rejectSave = false;
    let holdSave;
    function walk(root) { return [root, ...root.children.flatMap(walk)]; }
    function mkNode(tag) {
      const n = {
        tagName: tag.toUpperCase(), className: '', textContent: '', value: '', hidden: false, disabled: false,
        style: { setProperty() {} }, dataset: {}, children: [], open: false, selectionStart: 0, selectionEnd: 0,
        scrollTop: 0, isConnected: true,
        get firstChild() { return this.children[0]; },
        set innerHTML(html) {
          this.html = html;
          // 只还原测试用的双链与待办节点，实际渲染的 HTML 另行断言。
          for (const [, cls, attr, value] of html.matchAll(/<span class="(md-task-box[^"]*|md-wikilink)" (data-line|data-wiki)="([^"]+)"/g)) {
            const span = mkNode('span');
            span.className = cls;
            span.setAttribute(attr, value);
            this.append(span);
          }
        },
        get innerHTML() { return this.html || ''; },
        append(c) { c.parentNode = this; this.children.push(c); },
        appendChild(c) { this.append(c); return c; },
        insertBefore(c, next) { c.parentNode = this; this.children.splice(this.children.indexOf(next), 0, c); },
        setAttribute(k, v) { this[k] = v; },
        getAttribute(k) { return this[k]; },
        removeChild(c) { this.children = this.children.filter(x => x !== c); c.isConnected = false; },
        remove() { this.parentNode?.removeChild(this); },
        replaceChildren() { this.children = []; this.html = ''; },
        querySelectorAll(sel) {
          return walk(this).filter(x => sel.startsWith('.') ? x.classList.contains(sel.slice(1)) : x.tagName === sel.toUpperCase());
        },
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
        getBoundingClientRect() {
          return { left: 10, top: 0, bottom: 500, width: 620, height: 30 * Math.max(1, Math.ceil(this.textContent.length / 36)) };
        },
        showModal() { this.open = true; },
        close() { this.open = false; },
        focus() { ctx.document.activeElement = this; },
        select() { this.setSelectionRange(0, this.value.length); },
        setSelectionRange(s, e) { this.selectionStart = s; this.selectionEnd = e; },
        setRangeText(rep, s, e) {
          this.value = this.value.slice(0, s) + rep + this.value.slice(e);
          this.setSelectionRange(s + rep.length, s + rep.length);
        },
      };
      n.classList = {
        contains: cls => n.className.split(/\s+/).includes(cls),
        add: cls => { if (!n.classList.contains(cls)) n.className += ' ' + cls; },
        remove: cls => { n.className = n.className.split(/\s+/).filter(x => x !== cls).join(' '); },
        toggle: (cls, on) => on ? n.classList.add(cls) : n.classList.remove(cls),
      };
      return n;
    }
    for(const id of ['app-version','tabs','date','desk-chrome','hero-box','title','intro','hero-actions','toolbar','filters','search','batch-btn','settings','add','banner-slot','batch-slot','error','view','editor','form','caption','subcaption','modal-x','fields','invalid','cancel','save','drawer','drawer-kicker','close','detail']){
      els.set(id,mkNode(id==='editor'||id==='drawer'?'dialog':id==='form'?'form':'div'));
    }
    const bodyNode=mkNode('body');
    const newNoteDialog=mkNode('dialog');
    const newNoteForm=mkNode('form');
    newNoteDialog.querySelector=() => newNoteForm;
    newNoteForm.reset=() => { els.get('new-note-link').value=''; };
    els.set('new-note-dialog',newNoteDialog);
    for(const name of ['title','tag','link','file','notice','submit','cancel','folder','drop','drop-text','remove-file',
      'component-tools','install-video','video-tools']){
      els.set('new-note-'+name,mkNode('div'));
    }
    const settingsDialog=mkNode('dialog');
    const settingsForm=mkNode('form');
    settingsDialog.querySelector=() => settingsForm;
    els.set('video-settings-dialog',settingsDialog);
    for(const name of ['provider','codebuddy','deepseek','codebuddy-field','deepseek-field','key','notice','save','cancel',
      'transcription','transcription-info','install','tools-status','key-field','secret']){
      els.set('video-settings-'+name,mkNode('div'));
    }
    const videoRequests=[];
    const toolRequests=[];
    const ctx={
      window:{ZianMarkdown:g.ZianMarkdown,innerWidth:1440,innerHeight:900,addEventListener(){}},
      ZianMarkdown:g.ZianMarkdown,
      navigator:{clipboard:{writeText(){}}},
      location:{hash:'#ideas'},
      document:{hidden:false,body:bodyNode,getElementById:id=>els.get(id)||walk(els.get('view')).find(n=>n.id===id)||null,createElement:mkNode,createElementNS:(_,tag)=>mkNode(tag),createTextNode:s=>({text:s}),querySelector:()=>null,addEventListener(name,fn){events[name]=fn;}},
      fetch:async(u,opts)=>{
        if(u==='/api/video-tools'){
          if(opts?.body)toolRequests.push(JSON.parse(opts.body));
          return {ok:true,json:async()=>({ready:true,canTranscribe:true,canExtractAudio:true,canDownload:true})};
        }
        if(u==='/api/video-settings'){
          const video=require('../src/video-notes');
          return {ok:true,json:async()=>({
            ...video.modelSettings(opts?.body ? JSON.parse(opts.body) : undefined), hasDeepSeekKey:false,
          })};
        }
        if(u.startsWith('/api/video-notes')){
          if(opts?.method==='POST')videoRequests.push({url:u,body:opts.body});
          return {ok:true,status:200,json:async()=>({jobs:[]})};
        }
        if(opts?.method==='POST'){
          const b=JSON.parse(opts.body||'{}');
          requests.push(b);
          if (b.action === 'noteSave') {
            if (rejectSave) return {ok:false,status:400,json:async()=>({error:'测试写入失败'})};
            if (holdSave) await holdSave;
          }
          const out=await desk.save(b);
          return {ok:true,status:200,json:async()=>({ok:true,...out})};
        }
        return {ok:true,status:200,json:async()=>desk.state()};
      },
      requestAnimationFrame:fn=>{fn();return 1;},cancelAnimationFrame:()=>{},
      setTimeout:(fn,ms)=>ms>1000?null:setTimeout(fn,ms),clearTimeout,
      setInterval:()=>({unref(){}}),clearInterval:()=>{},queueMicrotask,confirm:()=>true,prompt:()=>'子目录测试',
      FormData:function(){return [];},URL,URLSearchParams,Date,Math,Set,Map,Error,Number,String,Boolean,Object,Array,JSON,Promise,encodeURIComponent,
    };
    ctx.globalThis=ctx;
    const script = fs.readFileSync(path.join(__dirname, '..', 'public', 'desk.js'), 'utf8');
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'desk.html'), 'utf8');
    vm.runInNewContext(script, ctx);
    await pause();
    const view = els.get('view');
    const fields = els.get('fields');
    const byClass = (cls, root = view) => root.querySelectorAll('.' + cls);
    const one = (cls, root) => {
      const hit = byClass(cls, root)[0];
      assert(hit, '找不到 ' + cls);
      return hit;
    };
    const text = n => n.textContent + n.children.map(text).join('');
    const find = (label, root = view) => {
      const hit = root.querySelectorAll('button').find(b => text(b) === label);
      assert(hit, '找不到按钮 ' + label);
      return hit;
    };
    const click = async b => {
      assert(!b.disabled);
      await b.onclick({ stopPropagation() {} });
      await pause();
    };
    const press = async (key, target, ctrlKey = false) => {
      const e = { key, ctrlKey, preventDefault() { this.defaultPrevented = true; } };
      if (target) await target.onkeydown(e);
      else await events.keydown(e);
      await pause();
    };
    const menu = label => {
      const b = byClass('obs-menu-item', bodyNode).find(b => text(b).includes(label));
      assert(b, '缺少菜单项 ' + label);
      return b;
    };
    const type = (ta, value, pos = value.length) => {
      ta.focus();
      ta.value = value;
      ta.setSelectionRange(pos, pos);
      ta.oninput();
    };
    const submit = () => els.get('form').onsubmit({ preventDefault() {} });
    const save = () => press('s', null, true);
    const title = () => ctx.document.getElementById('obs-inline-title');
    const cards = () => byClass('obs-digest-card');
    const chip = name => byClass('obs-gchip').find(b => text(b).startsWith(name));
    const current = () => vm.runInNewContext('notesUi.currentNote', ctx);
    assert.equal(els.get('error').textContent, '');
    const expectedVersion = 'v' + require('../package.json').version;
    assert.equal(els.get('app-version').textContent, expectedVersion);
    assert(html.includes('id="app-version">' + expectedVersion + '</span>'));
    for (const id of ['desk-chrome', 'hero-box', 'toolbar']) assert(els.get(id).hidden);
    assert(!byClass('obs-sidebar').length && !byClass('tree-row').length);
    assert.equal(requests.length, 0, '进入刊物不应自动读取正文');
    assert.equal(cards().length, desk.state().noteTree.totalNotes);
    assert(!/\.style\.height\s*=\s*['"]auto['"]/.test(script));
    assert.match(html, /\.obs-canvas-scroll\s*\{[^}]*overflow-anchor:\s*none[^}]*scrollbar-gutter:\s*stable/);
    assert.doesNotMatch(html.match(/\.lp-block\.is-editing\s*\{[^}]*\}/)[0], /padding|margin|border-width/);
    assert.match(script, /mirror\.getBoundingClientRect\(\)/);

    await click(chip('项目构思'));
    const tag = desk.state().noteTree.tags.find(t => t.name === '项目构思');
    assert.equal(cards().length, tag.noteCount);
    await click(find('＋ 新建笔记'));
    assert(newNoteDialog.open);
    assert.equal(els.get('new-note-tag').value,tag.id);
    assert.equal(els.get('new-note-title').value,'');
    els.get('new-note-cancel').onclick();
    assert(!newNoteDialog.open);
    assert(!requests.some(request=>request.action==='noteCreate'));
    await click(find('模型设置'));
    assert(settingsDialog.open);
    assert.equal(els.get('video-settings-provider').value,'codebuddy');
    const transcription=els.get('video-settings-transcription');
    assert.equal(transcription.value,'local');
    assert(els.get('video-settings-key-field').hidden);
    assert.equal(els.get('video-settings-install').textContent,'下载本地转写模型');
    transcription.value='deepseek';
    transcription.onchange();
    assert.equal(els.get('video-settings-install').textContent,'安装音轨工具');
    assert(!els.get('video-settings-key-field').hidden);
    assert.equal(els.get('video-settings-provider').value,'codebuddy');
    await els.get('video-settings-install').onclick();
    assert.equal(toolRequests[0].profile,'media');
    els.get('video-settings-provider').value='deepseek';
    els.get('video-settings-provider').onchange();
    assert(!els.get('video-settings-deepseek-field').hidden);
    els.get('video-settings-deepseek').value='deepseek-v4-pro';
    await settingsForm.onsubmit({preventDefault(){}});
    assert.equal(require('../src/video-notes').modelSettings().deepseekModel,'deepseek-v4-pro');
    assert.equal(require('../src/video-notes').modelSettings().transcriptionProvider,'deepseek');
    assert(!settingsDialog.open);
    await click(find('＋ 新建笔记'));
    const localVideo={name:'测试.mp4',size:100};
    const urlInput=els.get('new-note-link');
    assert.equal(els.get('new-note-submit').textContent,'创建笔记');
    els.get('new-note-drop').ondrop({preventDefault(){},dataTransfer:{files:[localVideo]}});
    assert.equal(els.get('new-note-drop-text').textContent,localVideo.name);
    assert.equal(els.get('new-note-submit').textContent,'开始整理');
    els.get('new-note-title').value='视频笔记验收';
    urlInput.value='https://www.bilibili.com/video/BV1b2UezSEBR/?p=2';
    await newNoteForm.onsubmit({preventDefault(){}});
    assert.match(els.get('new-note-notice').textContent,/保留.*一项/);
    assert.equal(videoRequests.length,0);
    els.get('new-note-remove-file').onclick();
    await newNoteForm.onsubmit({preventDefault(){}});
    const linkTask=JSON.parse(videoRequests[0].body);
    assert.equal(linkTask.link,urlInput.value);
    assert.equal(linkTask.tagId,tag.id);
    assert(!('provider' in linkTask) && !('model' in linkTask));
    await click(find('＋ 新建笔记'));
    els.get('new-note-title').value='文件笔记验收';
    els.get('new-note-drop').ondrop({preventDefault(){},dataTransfer:{files:[localVideo]}});
    await newNoteForm.onsubmit({preventDefault(){}});
    assert.match(els.get('new-note-notice').textContent,/填写 DeepSeek API 密钥/);
    assert.equal(videoRequests.length,1);
    require('../src/video-notes').modelSettings({transcriptionProvider:'local'});
    await newNoteForm.onsubmit({preventDefault(){}});
    assert.equal(videoRequests[1].body,localVideo);
    assert.equal(new URL(videoRequests[1].url,'http://localhost').searchParams.get('file'),localVideo.name);
    await click(find('标题'));
    const titles = byClass('obs-digest-title').map(text);
    assert.deepEqual(titles, [...titles].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true })));
    const search = one('shelf-search').children[0];
    type(search, '工作台架构');
    assert.equal(cards().length, 1);
    type(search, '');
    await click(cards()[0]);
    assert.equal(title().value, titles[0]);
    assert.equal(title().tagName, 'TEXTAREA');
    assert.equal(text(one('reader-dock').children[1]), '1 / ' + titles.length);
    await click(find('下一篇 →'));
    assert.equal(title().value, titles[1]);
    await click(find('← 上一篇'));
    assert.equal(title().value, titles[0]);
    await click(find('← 返回刊物'));
    assert.equal(cards().length, titles.length);
    await click(one('shelf-rescan'));
    assert.equal(requests.at(-1).action, 'noteTree');

    await click(find('管理标签'));
    await click(menu('项目构思'));
    await click(menu('编辑标签与颜色'));
    assert(byClass('color-swatch', fields).length >= 5);
    els.get('editor').close();
    await click(find('＋ 标签'));
    fields.querySelectorAll('input')[0].value = '测试分类';
    await submit();
    assert(chip('测试分类'));
    await click(find('管理标签'));
    await click(menu('测试分类'));
    await click(menu('绑定 Obsidian'));
    const vault = path.join(dir, 'TemporaryVault');
    fields.querySelectorAll('input')[0].value = vault;
    await submit();
    assert.equal(requests.at(-1).action, 'noteTagBind');
    await click(find('管理标签'));
    await click(menu('测试分类'));
    await click(menu('管理子文件夹'));
    await click(menu('标签根目录'));
    await click(menu('新建子文件夹'));
    assert(fs.statSync(path.join(vault, '子目录测试')).isDirectory());
    await click(find('＋ 新建笔记'));
    assert(newNoteDialog.open);
    assert.equal(current(),null);
    els.get('new-note-title').value='测试初始标题';
    await newNoteForm.onsubmit({preventDefault(){}});
    assert.equal(current().tagName, '测试分类');
    const longTitle = '长标题与换行'.repeat(9);
    type(title(), longTitle);
    const shell = one('obs-workspace');
    await press('Enter', title());
    assert.equal(title().value, longTitle);
    assert.equal(requests.filter(b => b.action === 'noteRename').length, 1);
    const editor = ctx.document.activeElement;
    assert(editor.classList.contains('lp-textarea'));
    assert.equal(one('obs-workspace'), shell);
    type(editor, '/');
    await click(menu('待办清单'));
    assert.equal(editor.value, '- [ ] ');
    type(editor, '[[工作台架');
    await click(menu('工作台架构设计'));
    assert.equal(editor.value, '[[工作台架构设计]]');
    const para = '这是一段用于测试编辑器稳定性的长文字。'.repeat(200);
    const canvas = one('obs-canvas-scroll');
    canvas.scrollTop = 1200;
    type(editor, para, 1800);
    const height = parseFloat(editor.style.height);
    type(editor, para.slice(0, 2200), 1790);
    assert(parseFloat(editor.style.height) < height, '删字后应能收缩');
    type(editor, para, 1810);
    const savesBefore = requests.filter(b => b.action === 'noteSave').length;
    await new Promise(resolve => setTimeout(resolve, 450));
    assert.equal(requests.filter(b => b.action === 'noteSave').length, savesBefore + 1);
    assert.equal(editor.selectionStart, 1810);
    assert.equal(ctx.document.activeElement, editor);
    assert.equal(one('lp-container').children[0].firstChild, editor);
    assert.equal(canvas.scrollTop, 1200);
    assert.equal(one('obs-workspace'), shell);
    assert(fs.readFileSync(current().filepath, 'utf8').includes(para));
    await press('Enter', editor);
    assert.equal(byClass('lp-block').length, 2);
    await press('Backspace', ctx.document.activeElement);
    assert.equal(byClass('lp-block').length, 1);
    assert.equal(one('obs-canvas-scroll'), canvas);
    const pasted = '# 新标题\n\n正文\n\n- [ ] 待办\n';
    const merged = ctx.document.activeElement;
    type(merged, pasted);
    await press('Escape', merged);
    assert.equal(byClass('lp-block').length, 3);
    assert.equal(current().body, pasted);
    assert.equal(one('obs-canvas-scroll'), canvas);
    await click(find('大纲'));
    await click(find('Aa'));
    await click(find('夜读'));
    assert.equal(shell.dataset.edTheme, 'night');
    await press('e', null, true);
    const source = one('obs-doc-body').querySelectorAll('textarea')[0];
    const mixed = ['# 第一节', para, '## 第二节', '```js\n- [ ] 示例\n```', '- [ ] 完成测试', '[[工作台架构设计]]'].join('\n\n');
    type(source, mixed, 1640);
    const heading = one('outline-item');
    type(source, mixed + '。', 1641);
    assert.equal(one('outline-item'), heading);
    assert.equal(one('obs-doc-body').querySelectorAll('textarea')[0], source);
    assert.equal(source.selectionStart, 1641);
    assert.equal(canvas.scrollTop, 1200);
    await press('e', null, true);
    assert(one('editorial-read').innerHTML.includes('md-wikilink'));
    await click(one('md-task-box'));
    await save();
    const saved = fs.readFileSync(current().filepath, 'utf8');
    assert(saved.includes('- [ ] 示例') && saved.includes('- [x] 完成测试'));
    await click(one('md-wikilink'));
    assert.equal(title().value, '工作台架构设计');
    await click(find('大纲'));
    assert(text(one('backlink-card')).includes(longTitle));
    await click(one('backlink-card'));
    assert.equal(title().value, longTitle);

    for (const k of ['k', 'p']) {
      await press(k, null, true);
      assert(els.get('editor').open);
      const input = fields.querySelectorAll('input')[0];
      type(input, '工作台架构设计');
      assert(byClass('obs-menu-item', fields).length);
      if (k === 'p') await press('Enter', input);
      else els.get('editor').close();
    }
    assert.equal(title().value, '工作台架构设计');
    await press('n', null, true);
    assert(newNoteDialog.open);
    els.get('new-note-title').value='自动保存回归';
    await newNoteForm.onsubmit({preventDefault(){}});
    assert.equal(requests.at(-1).action, 'noteCreate');
    const live = ctx.document.activeElement;
    rejectSave = true;
    type(live, '保存失败不能丢失正文');
    await click(find('← 返回刊物'));
    assert.equal(ctx.document.activeElement, live);
    assert.match(ctx.document.getElementById('obs-save-indicator').textContent, /保存失败/);
    rejectSave = false;
    let release;
    holdSave = new Promise(resolve => { release = resolve; });
    await save();
    type(live, '保存途中继续输入');
    const pending = click(find('下一篇 →'));
    await pause();
    const previous = current().filepath;
    assert.equal(current().body, live.value);
    release();
    await pending;
    assert(fs.readFileSync(previous, 'utf8').includes('保存途中继续输入'));
    assert.notEqual(current().filepath, previous);
    await press('k', null, true);
    const query = fields.querySelectorAll('input')[0];
    type(query, longTitle);
    await press('Enter', query);
    await click(one('obs-tag-pill'));
    await click(menu('技术笔记'));
    assert.equal(current().tagName, '技术笔记');
    await click(find('⋯'));
    for (const name of ['重命名', 'Obsidian', '资源管理器', '移动到文件夹']) menu(name);
    const deleted = current().filepath;
    const deleting = click(menu('移入回收站'));
    await pause();
    els.get('confirm-ok')?.onclick?.();
    await deleting;
    assert(!fs.existsSync(deleted));
    assert.equal(requests.at(-1).action, 'noteDelete');
    assert(cards().length);
    await click(find('管理标签'));
    await click(menu('测试分类'));
    await click(menu('更改 / 解绑'));
    await click(find('解除绑定（保留本地副本）', fields));
    await click(find('管理标签'));
    await click(menu('测试分类'));
    await click(menu('编辑标签与颜色'));
    await click(find('删除此空标签', fields));
    assert(!chip('测试分类'));
    assert.equal(els.get('error').textContent, '');
    console.log('刊物、翻篇、标签与目录、双链、待办、长文编辑、自动保存和故障恢复通过');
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
    if(name==='DEV 文章') throw Error('timeout');
    return {rows:[{title:'Cross link',url:'https://example.org/item?utm_source='+name,source:name}],raw:1};
  };
  let entries=['old'];
  net.text=async()=>'<feed>'+entries.map(tag=>'<entry><title>'+tag+'</title><link href="'+t.link+'/releases/tag/'+tag+'"/></entry>').join('')+'</feed>';
  const check=async()=>{await desk.save({action:'check',id:1});await wait();};
  await check();
  assert.equal(desk.state().topics[0].baseline,1);
  assert.equal(desk.state().topics[0].progress['DEV 文章'].tries,1);
  assert.equal(desk.state().bulletins.length,1);
  assert.equal(JSON.parse(desk.state().bulletins[0].refs).length,1);
  entries.push('new','rc-deleted');
  net.json=async u=>{
    if(u.includes('/releases/tags/rc-deleted')){const e=Error('404');e.stderr='404';throw e;}
    return [{html_url:url,published_at:new Date(now).toISOString()}];
  };
  await check();
  await check();
  assert.equal(desk.state().bulletins.length,1);
  const dailyRefs=JSON.parse(desk.state().bulletins[0].refs);
  assert.equal(dailyRefs.length,3);
  assert.equal(db.prepare('SELECT count(*) n FROM notices WHERE topic=1').get().n,1);
  await desk.save({action:'rate',report:1,url:dailyRefs[0].url,useful:false});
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

  // 五段调研之间经历一次失败，未完成的分段不得提前通知。
  const started=Date.now()-86400000;
  const dailyId=db.prepare('INSERT INTO topics(title,query,link,started) VALUES(?,?,?,?)')
    .run('demo','demo','',started).lastInsertRowid;
  const refresh=async()=>{await desk.save({action:'check',id:dailyId});await wait();};
  const count=table=>db.prepare('SELECT count(*) n FROM '+table+' WHERE topic=?').get(dailyId).n;
  feeds.identify=async()=>'';
  let phase=0;
  feeds.collect=async name=>{
    if(name!=='GitHub') return {raw:0,rows:[]};
    if(phase===2) throw Error('offline');
    return {raw:1,until:phase<6?started+phase*10000:Date.now(),
      rows:[{title:'demo '+phase,source:name,url:'https://example.org/demo/'+phase}]};
  };
  for(phase=1;phase<=5;phase++){
    await refresh();
    assert.equal(count('digest_parts'),1);
    assert.equal(count('bulletins'),0);
    assert.equal(count('notices'),0);
  }
  await refresh();
  assert.equal(count('digest_parts'),0);
  assert.equal(count('seen_links'),5);
  db.prepare('DELETE FROM digest_editions WHERE topic=?').run(dailyId);
  phase++;
  await refresh();
  await refresh();
  assert.equal(count('seen_links'),6);
  assert.equal(count('bulletins'),1);
  assert.equal(count('notices'),1);
  await desk.save({action:'removeTopic',id:dailyId});

  const recommend=require('../src/recommend');
  const plan=recommend.profile({title:'白板学习助手',query:'whiteboard'},'语音教学');
  const candidates=[
    {title:'demo/whiteboard',snippet:'',source:'GitHub'},
    {title:'road planning whiteboard',snippet:'Design city streets and roads with others.',source:'GitHub'},
    {title:'demo/tutor',snippet:'Voice tutor with shared whiteboard and stylus input',source:'GitHub'},
  ];
  for(const scores of [null,[0.99,0.95,0.8]]){
    const ranked=recommend.rank(plan,candidates,scores);
    assert.deepEqual(ranked.filter(r=>r.recommended).map(r=>r.title),['demo/tutor']);
    assert(recommend.brief(ranked).includes('[1]'));
    assert.equal(ranked.length,candidates.length);
  }
  const research=recommend.profile({title:'论文复现流程',query:'reproducibility'},'自动化验证');
  const tools=recommend.rank(research,[
    {title:'demo/fund',source:'GitHub',snippet:'Fixed income research toolkit with reproducible tests.'},
    {title:'demo/papers',source:'GitHub',snippet:'Research toolkit for paper reproduction with executable checks.'},
  ],[0.97,0.81]);
  assert.deepEqual(tools.filter(r=>r.recommended).map(r=>r.title),['demo/papers']);
  const idea=db.prepare("INSERT INTO topics(title,query,link,started) VALUES('白板学习助手','whiteboard','',?)")
    .run(started).lastInsertRowid;
  db.prepare('INSERT INTO note_topics VALUES(?,?,1,NULL)').run(idea,'[1,"missing.md"]');
  const add=db.prepare("INSERT INTO bulletins(topic,stamp,kind,summary,refs) VALUES(?,?,'日报','old',?)");
  const oldUrl='https://example.org/old';
  const old=add.run(idea,Date.now(),'[{"url":"https://example.org/old","title":"old"}]').lastInsertRowid;
  add.run(idea,Date.now(),'[{"url":"https://example.org/another","title":"another"}]');
  watch.advance({id:idea},'GitHub',Date.now()-5000,true,'');
  const queries=[];
  recommend.semantic=async()=>null;
  feeds.collect=async(name,params,from)=>{
    if(name!=='GitHub')return {raw:0,rows:[]};
    queries.push({from,phrases:params.phrases});
    return {raw:1,rows:[{...candidates[2],url:'https://example.org/tutor'}]};
  };
  for(let i=0;i<2;i++){
    await desk.save({action:'check',id:idea,replay:true});
    await wait();
  }
  assert.equal(queries.length,2);
  assert.equal(queries[0].from,started);
  assert(queries[0].phrases.includes('AI tutor'));
  const merged=desk.state().bulletins.filter(b=>b.topic===idea);
  assert.equal(merged.length,1);
  const refs=JSON.parse(merged[0].refs);
  assert.equal(refs.length,3);
  assert(refs[0].recommended);
  assert.equal(refs.find(r=>r.url===oldUrl).reportId,old);
  assert.equal(db.prepare('SELECT count(*) n FROM notices WHERE topic=?').get(idea).n,0);
  assert.equal(desk.state().reports.length,0);
  console.log('项目版本、清单、官方基线、匹配、去重、故障、反馈及到期判定通过');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
  db.close();
  for(const file of ['test.db','test.db-wal','test.db-shm']) fs.rmSync(path.join(dir,file),{force:true});
});
