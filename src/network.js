'use strict';
const run=require('node:util').promisify(require('node:child_process').execFile);
const opts={windowsHide:true,timeout:18000,maxBuffer:16000000};
const trusted=new Set(['github.com','api.github.com','dev.to','hn.algolia.com','export.arxiv.org','api.openalex.org','openai.com','blog.google','www.microsoft.com','www.anthropic.com']);
let cached,expires=0;
async function proxy(){
  if(process.platform!=='win32') return '';
  if(Date.now()<expires) return cached;
  try{
    const {stdout}=await run('reg.exe',['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],opts);
    cached=/ProxyEnable\s+REG_DWORD\s+0x1\b/.test(stdout) && stdout.match(/ProxyServer\s+REG_SZ\s+(127\.0\.0\.1:\d+)/)?.[1] || '';
    expires=Date.now()+60000;
    return cached;
  }catch{return '';}
}
async function text(input){
  const u=new URL(input);
  if(u.protocol!=='https:' || u.username || u.password || u.port || u.hostname.includes(':')) throw Error('仅支持公共 HTTPS');
  const args=['-q','--globoff','-fsS','--compressed','-A','ZIAN-Ideas/0.3','--max-time','14','--max-filesize','5900000'];
  const local=trusted.has(u.hostname) && await proxy();
  if(local){
    const {stdout}=await run('curl.exe',[...args,'--proxy','http://'+local,u.href],opts);
    return stdout;
  }
  const addr=await require('node:dns').promises.lookup(u.hostname,{family:4});
  if(/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|198\.1[89])\./.test(addr.address)
    || Number(addr.address.split('.')[0])>=224) throw Error('禁止非公开地址');
  const {stdout}=await run('curl.exe',[...args,'--noproxy','*','--resolve',u.hostname+':443:'+addr.address,u.href],opts);
  return stdout;
}
const json=async url=>JSON.parse(await text(url));
let lastRecovery=0,wifi='',clash='',state='按需检查网络';
const windows=process.platform==='win32'&&!process.env.ZIAN_DB&&!process.env.ZIAN_DATA_DIR;
async function remember(){
  if(!windows) return;
  try{
    const {stdout}=await run('netsh.exe',['wlan','show','interfaces'],opts);
    const profile=stdout.match(/^\s*(?:Profile|配置文件)\s*:\s*(.+)$/mi)?.[1].trim();
    if(profile) wifi=profile;
  }catch{}
  if(!clash && await proxy()){
    try{
      const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command','(Get-Process -Name clash-verge -ErrorAction SilentlyContinue | Select-Object -First 1).Path'],opts);
      if(/^[a-z]:\\.*\\clash-verge\.exe$/i.test(stdout.trim())) clash=stdout.trim();
    }catch{}
  }
}
function reachable(port){
  return new Promise(resolve=>{
    const s=require('node:net').connect(+port,'127.0.0.1');
    const done=ok=>{s.destroy();resolve(ok);};
    s.setTimeout(1500,()=>done(false)).once('connect',()=>done(true)).once('error',()=>done(false));
  });
}
async function recover(){
  if(!windows||Date.now()-lastRecovery<600000) return;
  lastRecovery=Date.now();
  try{
    await Promise.any(['https://api.github.com/zen','https://hn.algolia.com/api/v1/items/1'].map(text));
    state='网络可用，单个来源将单独重试';
    return;
  }catch{}
  state='外部来源暂不可达，将自动重试';
  try{
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      'if (Get-NetConnectionProfile | Where-Object { $_.IPv4Connectivity -eq "Internet" -or $_.IPv6Connectivity -eq "Internet" }) { "online" } else { "offline" }'],opts);
    if(stdout.trim()==='offline' && wifi){
      await run('netsh.exe',['wlan','connect','name='+wifi],opts);
      state='已请求重连上次使用的无线网络';
    }
    const address=await proxy();
    if(address && clash && !(await reachable(address.split(':')[1]))){
      const check=await run('tasklist.exe',['/FI','IMAGENAME eq clash-verge.exe','/NH'],opts);
      if(!/clash-verge\.exe/i.test(check.stdout)){
        const child=require('node:child_process').spawn(clash,[],{windowsHide:true,detached:true,stdio:'ignore'});
        child.on('error',()=>{state='代理客户端未能启动';});
        child.unref();
        state='已请求恢复原系统代理客户端';
      }
    }
  }catch{state='网络未恢复，稍后再试';}
}
function start(){
  remember().catch(()=>{});
  setInterval(()=>remember().catch(()=>{}),600000).unref();
}
module.exports={text,json,proxy,start,recover,status:()=>state};
