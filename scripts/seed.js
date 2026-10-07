'use strict';

/**
 * Seed a few starter ideas so the console is not empty on first launch.
 * Idempotent: does nothing if any idea already exists.
 *
 *   node scripts/seed.js
 */

const store = require('../src/store');

const IDEAS = [
  {
    title: 'Agent 长期记忆的「写入时压缩与失效治理」是否有可落地的方案？',
    body: `问题：LLM agent 的长期记忆如果只做追加，上下文与成本会持续膨胀，且新旧事实冲突时容易检索到过时信息。
关注点：
1. 有没有成熟的「写入时就做冲突消解 / 失效标记」机制？具体算法与数据结构是什么？
2. 现有开源实现（如时序知识图谱类方案）到底怎么表示「这条记忆已过时」？
3. 能否用一个最小实验验证核心机制：写入「住北京」→ 更新为「住上海」→ 查询居住地必须返回上海，且旧条目不再参与检索。

希望得到的答案：一个能说清原理、有来源支撑、并且被我亲手跑通验证的方案。`,
    tags: 'agent, memory, 知识图谱',
    priority: 1,
  },
  {
    title: '在本地用 Node.js 做「可验证的检索质量评测」最小方案是否可行？',
    body: `问题：我很想知道一次检索改动到底有没有变好，但不想引入一整套评测平台。
关注点：
1. 有没有轻量的、可离线跑的相关性评测方法（如 recall@k、nDCG、或者用 LLM 当裁判）？
2. 这些指标各自的坑是什么（比如 LLM 裁判的偏差、样本量要求）？
3. 能否写一个最小评测脚本，用几组构造好的查询-文档对，真实跑出指标数字。

希望得到的答案：一套我能直接复用的最小评测脚本 + 指标解读方式。`,
    tags: 'rag, 评测, nodejs',
    priority: 2,
  },
  {
    title: '前端如何低成本呈现「Agent 的推理过程」而不让用户被信息淹没？',
    body: `问题：agent 跑一次会产生几十条工具调用、抓取、实验结果。全部平铺会让界面不可读，折叠太狠又看不到关键证据。
关注点：
1. 有没有已被验证的信息分层/渐进披露模式（先结论、再路径、再原始输出）？
2. 哪些状态必须一眼可见（失败原因、实验通过与否、成本/耗时）？
3. 能否给出一个具体的组件结构方案，并说清为什么这样分层。

希望得到的答案：一套可直接落地的信息架构，而不是泛泛的「做折叠」。`,
    tags: 'frontend, ux, agent',
    priority: 2,
  },
];

const existing = store.listIdeas();
if (existing.length) {
  console.log(`数据库中已有 ${existing.length} 个想法，跳过 seed。`);
  process.exit(0);
}

for (const idea of IDEAS) {
  const created = store.createIdea(idea);
  console.log(`+ #${created.id} ${created.title}`);
}
console.log(`\n已写入 ${IDEAS.length} 个初始想法。打开控制台后点「立即运行探究」即可让 agent 开始工作。`);
