'use strict';

// Only curated public search phrases may be used for retrieval. Personal context is
// consumed locally by the scorer. No network or model download on this path.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');

const modelDir = process.env.ZIAN_E5_DIR || path.join(os.homedir(), '.cache', 'zian-ideas', 'e5-small');
const python = process.env.ZIAN_E5_PYTHON || 'python';
const assets = [
  ['model_quantized.onnx','f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193'],
  ['tokenizer.json','0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39'],
];
let verified;
function available() {
  if (verified !== undefined) return verified;
  try {
    verified = fs.existsSync(python) && assets.every(([file,expected]) =>
      createHash('sha256').update(fs.readFileSync(path.join(modelDir,file))).digest('hex') === expected);
  } catch { verified = false; }
  return verified;
}

// Features describe possible implementation mechanisms. A topical word alone
// (e.g. "whiteboard") is deliberately not considered an implementation signal.
const profiles = {
  'file manager': {
    intent:/清理|临时|中间文件|垃圾|cleanup|temporary/i,
    searches:['disk cleanup','temporary files','workspace cleanup'],
    require:/clean|clear out|remov|delet|disk usage|storage analys|junk|清理|移除|空间分析/i,
    detail:/\bagents?\b|workspace|project|build artifacts?|temp(?:orary)? files?|developer|dry.run|工作区|项目|临时文件|中间文件/i,
    facets:[
      ['临时文件',/temp(?:orary)? files?|cache clean|build artifacts|临时文件|缓存清理/i],
      ['清理建议',/clean[- ]?up|clear out|junk|unused files|清理|垃圾文件/i],
      ['空间分析',/disk usage|storage analys|disk space|空间分析/i],
      ['安全删除',/recycle bin|quarantine|dry.run|回收站|可恢复/i],
    ],
  },
  'reproducibility': {
    intent:/论文|研究|zotero|paper|research/i,
    searches:['paper reproduction','research toolkit','reproducibility tools','zotero research'],
    require:/reproducibility|reproduc(?:e|ing|tion|ible) (?:research|papers?|experiment|agent|workflow)|(?:paper|research) (?:reproduction|replication)|replication pipeline|paper.to.code|experiment (?:tracking|verification)|复现/i,
    detail:/\bagents?\b|research (?:toolkit|workflow)|reproducibility (?:tool|platform|framework)|shared.pipeline|paper.to.code|experiment tracking|reproduce papers|复现工具|复现平台/i,
    facets:[
      ['文献管理',/zotero|bibtex|reference manager|文献管理/i],
      ['论文复现工具',/paper.to.code|reproducibility (?:tool|platform|framework)|reproduce papers|论文复现/i],
      ['自动化验证',/executable check|reproduction agent|verification workflow|replication pipeline|automated reproduc|experiment tracking/i],
      ['研究流程',/research agent|agent skills|shared.pipeline|research (?:toolkit|workflow)|citation audit|literature screening/i],
    ],
  },
  'whiteboard': {
    intent:/学习|课堂|教学|辅导|纠错|语音|Tutor|说边画/i,
    searches:['whiteboard','AI tutor'],
    facets:[
      ['语音交互',/\bvoice\b|speech|talks? you|语音/i],
      ['互动教学',/\btutor(?:ing)?\b|ai teacher|teaching|classroom|learning studio|教学|课堂|老師|学习助手/i],
      ['手写与批注',/annotat|stylus|agent draws|批注|标注|手写|電容筆|电容笔/i],
      ['纠错反馈',/correct(?:ion|ing)|feedback|纠错/i],
      ['智能画板',/ai (?:facilitator|agent|learning|teacher)|ai tutor|智能白板/i],
    ],
    require:/whiteboard|canvas|白板|画板/i,
  },
  'file sync': {
    intent:/跨设备|手机|个人云|同步|sync/i,
    searches:['file sync','folder sync'],
    facets:[
      ['跨设备同步',/cross.device|between .*devices|multiple devices|every device|multi.device|跨设备/i],
      ['文件夹与笔记',/markdown|obsidian|folder sync|知识库/i],
      ['增量或离线同步',/rsync|offline.first|incremental|delta sync|增量|离线/i],
      ['传输机制',/http relay|webdav|peer.to.peer|p2p|syncthing/i],
    ],
  },
  'news aggregator': {
    intent:/日报|趋势|汇总|聚合|trend/i,
    searches:['news aggregator','github trending','arxiv digest'],
    facets:[
      ['趋势比较',/trending|trend analys|weekly|monthly|趋势/i],
      ['多源聚合',/arxiv|hugging ?face|cross.source|multi.source|rss feed|多源/i],
      ['去重与聚类',/cluster|de.?duplicat|去重|聚类/i],
      ['自动摘要',/ai (?:brief|summar)|llm summar|digest|摘要/i],
    ],
  },
  'paper search': {
    intent:/综述|检索|论文|PRISMA|review/i,
    searches:['paper search','systematic review','literature search'],
    facets:[
      ['系统综述',/prisma|systematic (?:review|survey)|系统综述/i],
      ['文献筛选',/literature|academic|arxiv|peer review|citation|screening|文献/i],
      ['检索自动化',/automated.*paper|paper search.*(?:agent|api)|agent skills|检索流程/i],
      ['论文关系',/paper.*graph|graph.*paper|related papers|论文关系/i],
    ],
    require:/paper search|research paper|literature|academic|arxiv|prisma|systematic review|论文|文献/i,
  },
};
function profile(topic,body) {
  const p=profiles[topic.query];
  const context=(topic.title+'\n'+body).slice(0,1800);
  return {context, query:topic.query, spec:p && p.intent.test(context)?p:null};
}
function words(text) {
  return new Set((text.toLowerCase().match(/[a-z0-9]{3,}|[\u3400-\u9fff]{2,}/g)||[])
    .filter(w=>!['and','the','for','with','from','that','this','https','github','com'].includes(w)));
}
function scoreInput(r) {
  return (r.title+' '+(r.snippet||'')).replace(/https?:\/\/\S+|&#?\w+;|[-_]/g,' ').slice(0,900);
}
async function semantic(profile,rows) {
  if (!rows.length || !available()) return null;
  const payload={queries:[profile.context],docs:rows.map(scoreInput)};
  return new Promise(resolve=>{
    const child=execFile(python,['-I','-B',path.join(__dirname,'idea_embed.py'),modelDir],
      {timeout:90000,windowsHide:true,maxBuffer:2e6},(err,out)=>{
        try {
          if (err) throw err;
          const scores=JSON.parse(out).map(x=>x[0]);
          if(scores.length!==rows.length || !scores.every(Number.isFinite)) throw Error('scores');
          resolve(scores);
        } catch { resolve(null); }
      });
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify(payload));
  });
}

function rank(plan,rows,scores=null) {
  const spec=plan.spec;
  const terms=words(plan.context);
  for(const word of words(plan.query)) terms.delete(word);
  const ranked=rows.map((r,i)=>{
    const text=scoreInput(r);
    const found=spec?spec.facets.filter(([,re])=>re.test(text)).map(([label])=>label):[];
    const matches=[...words(text)].filter(w=>terms.has(w));
    const sim=scores?.[i] ?? 0;
    const described=(r.snippet||'').trim().length>=18 || (r.source!=='GitHub' && r.title.length>=28);
    const anchored=(!spec?.require || spec.require.test(text)) && (!spec?.detail || spec.detail.test(text));
    // Cosine is a ranking feature, not an estimated probability of usefulness.
    const evidence=spec?found.length>0:matches.length>0 || sim>=0.84;
    const eligible=described && anchored && evidence;
    const score=(sim-0.80)*6+Math.min(3,found.length)*0.45+Math.min(3,matches.length)*0.18;
    return {r,score,eligible,found,sim};
  }).sort((a,b)=>Number(b.eligible)-Number(a.eligible)||b.score-a.score);
  return ranked.map(({r,eligible,found,sim},i)=>({
    ...r, recommended:eligible && i<5, reason:found.slice(0,3).join('、'),
    similarity:scores?sim:null,
  }));
}

function brief(rows) {
  const picks=rows.filter(r=>r.recommended);
  if (!picks.length) return '本轮未找到有足够实现细节的材料，候选链接已保留。';
  const leads=picks.slice(0,2);
  const features=[...new Set(leads.flatMap(r=>r.reason?r.reason.split('、'):[]))];
  const names=leads.map((r,i)=>{
    const name=r.source==='GitHub'?r.title.split('/').pop():r.title;
    const title=name.replace(/\s+\(★\d+\)$/,'');
    return (title.length>36?title.slice(0,35)+'…':title)+' ['+(i+1)+']';
  });
  return features.length?'可从 '+names.join(' 和 ')+' 了解'+features.slice(0,4).join('、')+'的实现思路。'
    :'可进一步查看 '+names.join(' 和 ')+'。';
}
module.exports={profile,semantic,rank,brief};
