'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash,randomUUID} = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const unzip = promisify(require('node:zlib').gunzip);
const exec = promisify(execFile);
const repo = 'K-An23/ZIAN-arXiv-Daily';
const branch = 'phone-rss';
const categories = ['cs.AI','cs.LG','cs.CL','cs.CV','cs.CR'];
const os = require('node:os');
const cache = process.env.ZIAN_RSS_CACHE || path.join(os.homedir(), '.cache', 'zian-ideas', 'phone-rss');
const sha = /^[0-9a-f]{40}$/;
const maxBytes = 8*1024*1024;

// Only fixed messages cross the API / persistence boundary. gh stderr can include credentials.
class ArchiveError extends Error {}
function check(ok,message) { if(!ok) throw new ArchiveError(message); }
async function github(endpoint,raw=false) {
  const args=['api','--hostname','github.com','--method','GET','repos/'+repo+endpoint];
  if(raw) args.push('-H','Accept: application/vnd.github.raw+json');
  for(const bin of [process.env.ZIAN_GH,'gh'].filter(Boolean)){
    try {
      const {stdout}=await exec(bin,args,{windowsHide:true,encoding:'buffer',timeout:60000,maxBuffer:32*1024*1024,
        env:{...process.env,GH_PROMPT_DISABLED:'1',GH_NO_UPDATE_NOTIFIER:'1',GH_DEBUG:''}});
      return raw ? stdout : JSON.parse(stdout.toString());
    }catch(e){
      if(e.code==='ENOENT') continue;
      const err=String(e.stderr||'');
      if(e.killed) throw new ArchiveError('GitHub 请求超时');
      if(/401|403|404|login|authenticat/i.test(err)) throw new ArchiveError('GitHub 拒绝访问或仓库 / 分支不存在，请检查 gh 登录、权限与限流');
      if(e instanceof SyntaxError) throw new ArchiveError('GitHub 清单格式异常');
      throw new ArchiveError('gh 请求失败，请检查网络、代理和 GitHub 可用性');
    }
  }
  throw new ArchiveError('找不到 GitHub CLI，请安装 gh 或设置 ZIAN_GH');
}

async function manifest(get=github,now=Date.now()) {
  const info=await get('');
  check(info.full_name===repo && info.private===true,'仓库名称或私有状态不符，已停止');
  const ref=await get('/branches/'+branch);
  const tree=ref.commit?.commit?.tree?.sha;
  check(ref.name===branch && sha.test(ref.commit?.sha) && sha.test(tree),'phone-rss 分支校验失败');
  const data=await get('/git/trees/'+tree+'?recursive=1');
  check(data.sha===tree && data.truncated===false && Array.isArray(data.tree),'Git tree 不完整或与分支不一致');
  const files=[];
  for(const f of data.tree){
    const match=/^mobile\/v1\/((\d{4}-\d\d-\d\d)-(cs\.[A-Z]{2})\.xml\.gz)$/.exec(f.path);
    if(!match || !categories.includes(match[3])) continue;
    const [,name,day,category]=match;
    check(f.type==='blob' && f.mode==='100644' && sha.test(f.sha) && Number.isInteger(f.size)
      && f.size>0 && f.size<=maxBytes && day<=new Date(now).toISOString().slice(0,10)
      && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day),'归档文件信息异常');
    files.push({day,category,name,size:f.size,sha:f.sha});
  }
  check(files.length || data.tree.some(f=>f.type==='tree' && f.path==='mobile/v1'),'缺少 mobile/v1 归档目录');
  return files.sort((a,b)=>b.day.localeCompare(a.day)||a.category.localeCompare(b.category));
}

function blobSha(bytes){
  return createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
}
function verify(bytes,file){
  check(bytes.length===file.size,'归档字节数不符');
  check(blobSha(bytes)===file.sha,'Git blob SHA-1 校验失败');
}

// Parse only the flat UTF-8 RSS dialect used by arXiv. Reject DTDs, external entities,
// mixed markup in metadata, malformed attributes and unbalanced or trailing markup.
function parse(xml,{day,category}){
  const invalid='RSS XML 格式无效';
  const entities={amp:'&',quot:'"',apos:"'",gt:'>',lt:'<'};
  const legal=/^[\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]*$/u;
  function decode(text){
    check(!text.includes(']]>'),invalid);
    return text.replace(/&(?:([a-z]+)|#(\d+)|#x([a-fA-F0-9]+));|&/g,(_,key,n,x)=>{
      if(Object.hasOwn(entities,key))return entities[key];
      const code=x?parseInt(x,16):Number(n);
      check(code<=0x10ffff && legal.test(String.fromCodePoint(code)),invalid);
      return String.fromCodePoint(code);
    });
  }
  check(legal.test(xml),invalid);
  const decl=/^<\?xml\s+version=(['"])1\.0\1(?:\s+encoding=(['"])UTF-8\2)?\s*\?>/i.exec(xml);
  let pos=decl?.[0].length||0,channel,root=false,item;
  const stack=[],rows=[];
  const tag=/<(\/?)([A-Za-z_][\w.:-]*)/y,attr=/\s+([A-Za-z_][\w.:-]*)\s*=\s*("[^"<]*"|'[^'<]*')/y,end=/\s*(\/?)>/y;
  function close(name){
    const top=stack.pop();
    check(top?.name===name,invalid);
    const parent=stack.at(-1)?.name;
    if(name==='item'){
      const id=/^https?:\/\/arxiv\.org\/abs\/(\d{4}\.\d{4,5}|[\w.-]+\/\d{7})(?:v\d+)?$/.exec(item.link)?.[1];
      const announcement=item['arxiv:announce_type'];
      const abstract=item.description?.replace(/^[\s\S]*?Abstract:\s*/,'').trim();
      check(id && item.title && abstract && ['new','cross','replace','replace-cross'].includes(announcement)
        && (!item.guid || item.guid.replace(/v\d+$/,'').endsWith(':'+id)),'论文元数据或公告类型异常');
      rows.push({id,title:item.title,authors:item['dc:creator']||'',abstract,announcement});
      item=null;
    }else if(parent==='item' || parent==='channel'){
      const target=parent==='item'?item:channel;
      if(['title','link','description','guid','arxiv:announce_type','dc:creator','pubDate'].includes(name)){
        check(!top.nested && !Object.hasOwn(target,name),invalid);
        target[name]=top.text.trim();
      }
    }
  }
  while(pos<xml.length){
    const top=stack.at(-1);
    if(xml[pos]!=='<'){
      let next=xml.indexOf('<',pos);
      if(next<0) next=xml.length;
      const text=decode(xml.slice(pos,next));
      if(top) top.text+=text;
      else check(!text.trim(),invalid);
      pos=next;
      continue;
    }
    if(xml.startsWith('<!--',pos)){
      const stop=xml.indexOf('--',pos+4);
      check(stop>=0 && xml[stop+2]==='>',invalid);
      pos=stop+3;
      continue;
    }
    if(xml.startsWith('<![CDATA[',pos)){
      const stop=xml.indexOf(']]>',pos+9);
      check(top && stop>=0,invalid);
      top.text+=xml.slice(pos+9,stop);
      pos=stop+3;
      continue;
    }
    tag.lastIndex=pos;
    const match=tag.exec(xml);
    check(match && stack.length<32,invalid);
    const [,closing,name]=match;
    pos=tag.lastIndex;
    const attrs=new Set();
    if(!closing) for(;;){
      attr.lastIndex=pos;
      const a=attr.exec(xml);
      if(!a)break;
      check(!attrs.has(a[1]),invalid);
      attrs.add(a[1]);
      decode(a[2]);
      pos=attr.lastIndex;
    }
    end.lastIndex=pos;
    const finish=end.exec(xml);
    check(finish && !(closing && finish[1]),invalid);
    pos=end.lastIndex;
    if(closing){close(name);continue;}
    if(!top){check(!root && name==='rss',invalid);root=true;}
    else top.nested=true;
    if(name==='rss')check(!top,invalid);
    if(name==='channel'){check(!channel && top?.name==='rss',invalid);channel={};}
    if(name==='item'){check(!item && top?.name==='channel',invalid);item={};}
    stack.push({name,text:''});
    if(finish[1])close(name);
  }
  check(!stack.length && channel && rows.length>0 && rows.length<2000 && new Set(rows.map(r=>r.id)).size===rows.length,invalid);
  // Match the date as published, before converting the timezone (collect.py).
  const date=Date.parse(channel.pubDate?.replace(/\s+(?:[+-]\d{4}|GMT|UTC)$/,' GMT'));
  check(channel.title?.split(/\s+/).includes(category) && Number.isFinite(date) &&
    new Date(date).toISOString().startsWith(day),'RSS 分类或发布日期与文件名不符');
  return rows;
}

async function readArchive(file,indexed,{get=github,dir=cache}={}){
  const target=path.join(dir,file.day,file.name);
  let bytes;
  try{
    const local=await fs.readFile(target);
    verify(local,file);
    if(indexed) return {downloaded:false};
    bytes=local;
  }catch(e){if(e.code!=='ENOENT' && !(e instanceof ArchiveError)) throw e;}
  const downloaded=!bytes;
  if(downloaded){
    bytes=await get('/git/blobs/'+file.sha,true);
    verify(bytes,file);
  }
  let rows;
  try{
    const xml=await unzip(bytes,{maxOutputLength:24*1024*1024});
    rows=parse(new TextDecoder('utf-8',{fatal:true}).decode(xml),file);
  }catch(e){
    if(e instanceof ArchiveError)throw e;
    throw new ArchiveError('gzip 解压或 RSS XML 解码失败');
  }
  if(downloaded){
    await fs.mkdir(path.dirname(target),{recursive:true});
    const part=target+'.'+randomUUID()+'.part';
    try{
      await fs.writeFile(part,bytes,{flag:'wx'});
      await fs.rename(part,target);
    }finally{await fs.rm(part,{force:true});}
  }
  return {downloaded,rows};
}
module.exports={manifest,readArchive,categories,ArchiveError,blobSha,verify,parse};
