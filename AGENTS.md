# AGENTS.md — ZIAN-Ideas 项目工程约定

> 给在本目录下工作的执行代理（dsh / CodeBuddy 等），会被自动加载为项目指令。
> 最后更新 2026-10-07。

## 项目是什么

零依赖的本地 Node.js 应用：原生 JS 前端 SPA + `node:http` 服务 + `node:sqlite` 存储。仓库根即工作目录。
**不引入任何 npm 依赖**，`package.json` 的 `dependencies` 必须始终为空。
服务端口 8787，`bin/start.cmd` 启动。

## 运行时

- Node：`D:\WorkBuddyData\binaries\node\versions\22.22.2-6\node.exe`
- Python（如需）：`E:\syn_anaconda\envs\agent\python.exe`

## 执行环境限制（先看，能省很多时间）

**本目录下无法执行需要写文件的命令**——bash 沙箱默认 `read-only`，跑测试脚本会因为建不了临时库而失败。
因此：**不要尝试运行 `scripts/*.js`**，也不要自己起服务实例。改完把清单交给负责人，由他统一验收与回归。

## 改动纪律

1. **只做被指派的那几项**，不要顺手改别的文件。发现别处也有问题，写进简报，不要自己动手。
2. 不扩大范围：不改服务端行为、不动数据库内容、不删接口，除非任务里明确要求。
3. 改动要精确到行为，不要"顺便优化一下"——本项目对越权改动敏感。

## 改完必须同步的两件事

1. **`docs/技术文档.md` 顶部的文件行数索引表**：改了哪个源文件就更新对应行数，误差超过 12 行会让 `scripts/verify-docs.js` 失败。
   文档里还有几处正文引用了行数（如「（N 行）」），一并同步。
2. **`docs/待做清单.md`**：已完成的项移到「已实施」表，新发现的问题记为待确认项。

## 前端硬规矩（踩过坑，务必遵守）

- 轮次容器**只用类名 `.attempt`** 取。`[data-attempt]` 是**数据属性**，证据 chip 也带它；
  拿它当容器选择器会命中 chip，随后取 `.attempt-head` 时抛错，导致整页空白。
- `querySelector(...)` 的结果一律加 `?.` 再访问属性。
- 动态内容进 `innerHTML` 前必须过 `esc()`。

## 测试套件（由负责人运行）

`smoke.js` → `test-frontend.js` → `test-sessions.js` → `test-evidence.js` → `verify-docs.js`。
它们各自建临时库，不污染真实数据。

## 待做清单

未落地的改动与待定夺项统一记在 `docs/待做清单.md`，开工前先读它。
