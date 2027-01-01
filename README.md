# ZIAN Ideas · 0.9.1

![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20Android%20APK-176448?style=flat-square)
![Android](https://img.shields.io/badge/Android-v0.15.3-2d7d5e?style=flat-square)
![Sync](https://img.shields.io/badge/Sync-GitHub%20Private%20Repo-3d6b8e?style=flat-square)
![Runtime](https://img.shields.io/badge/Node.js-22.5%2B%20%C2%B7%20Zero%20Deps-5f7d4e?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-6c757d?style=flat-square)

![使用示例记录的项目手册](docs/images/projects.png)

本机优先的项目维护工作台、类 Obsidian 灵感笔记和独立的公开热点订阅。Windows 下双击根目录 **`ZIAN-Ideas.exe`**（带定制图标，后台静默启动后端并自动打开浏览器，已运行则直接复用现有服务），或运行 `bin/start.cmd` 后打开 [工作台](http://127.0.0.1:8787/)。依赖 Node.js 22.5 以上版本，无需安装任何 npm 依赖。

- 重新编译启动器：`powershell -NoProfile -ExecutionPolicy Bypass -File bin/build-exe.ps1`（使用系统自带 .NET Framework `csc.exe` 与 `bin/zian-ideas.ico`）。
- 命令行自检（不弹窗）：`ZIAN-Ideas.exe --no-open`。

## LLM 可解释性追踪

在热点追踪的新增窗口选择「订阅 LLM 可解释性」，或执行 `node bin/cli.js xai sync`。每天检查 OpenAI RSS、Transformer Circuits、Anthropic Research 可解释性团队和 Alignment Blog（含 Fellows、Reports）。首次同步包含早期漏收的文章，摘要单列最近 30 天的篇数。打开日报的引用来源可按站点筛选。已有订阅可在「管理追踪」里立即调研、暂停或恢复。

只读核对本机 Zotero 个人库的 XAI → LLM 及其子分类，不自动导入。若无法读取，暂缓发布并重试。自定义数据目录可设 `ZOTERO_IMPORT_DATA_DIR` 或 `ZOTERO_DATA_DIR`，指向含 `zotero.sqlite` 的目录。用 `node bin/cli.js reports 主题ID --all` 查看文章日期、标题和原文链接。

## 手机访问（Android APK）

Android 8.0 及以上可安装 **`ZIAN-Ideas-0.15.3.apk`**（默认输出到 `D:/ZIAN-Ideas-Android/`），使用新版 Android 系统 WebView，默认**锁定竖屏**。升级时直接覆盖安装，保留原有离线数据。打开后直接进入想法列表，底部切换想法和项目，右下角写笔记；右上角云朵打开 **GitHub 同步**，旁边的调节按钮管理触感反馈和局域网连接。按住面板标题往下滑可收起。

- **番茄小说式沉浸阅读**：下滑正文自动收起顶栏与底栏，轻触正文随时呼出。顶栏仅保留简洁的「返回」；底栏集中放置 **目录 / 摘录 / 排版（Aa）/ 编辑**。点「Aa」预览 14–22 px 字号、字体、暖纸/清爽/夜读和文字颜色。
- **阅读态直接摘录与批注**：在想法阅读页长按选中同一段文字，底部自动弹出 **高亮 / 下划线 / 写批注**，保存后写入正文并可随同步传回电脑；点底栏「摘录」可一键跳回原文位置。目录按钮支持跳转章节、反向链接，文末按筛选顺序翻篇。
- **离线整理与项目浏览**：想法列表支持排序、筛选子目录、新建标签，离线编辑意外中断后回列表点「继续上次编辑」。项目可按待办和 GitHub 状态筛选，展开「待办事项」即可添加或勾选；离线模式下，已关联 GitHub 仓库的项目 README 相对图片自动从 `raw.githubusercontent.com` 加载，纯本地图片不可用时显示文字占位。仓库发布、Obsidian 目录绑定和本地视频处理仍在电脑上操作，手机不含热点。

Android 源码位于 `android/`。使用 JDK 17、Android SDK 36 和 Build Tools 36.0.0，在仓库根目录运行 `powershell -NoProfile -ExecutionPolicy Bypass -File android/build.ps1`。默认输出到 `D:/ZIAN-Ideas-Android`。更新安装时沿用原签名，保留该目录的 `ideas.p12` 和当前 Windows 用户加密的 `signing-password.dpapi`。

手机独立视频笔记可在「想法 → 排序与管理 → 视频笔记」填写 B 站链接、标题和 DeepSeek API 密钥。手机联网获取可用字幕并生成文章，保存到手机后可通过同步回传电脑。字幕不可用时手机尝试读取音频，分段调用 DeepSeek 转写。获取受限时可粘贴文字稿。密钥仅在当前页面使用。生成期间请保持应用打开。

### GitHub 私有仓库同步（当前默认）

电脑与手机默认通过独立的私有仓库 **`K-An23/ZIAN-Ideas-Sync`**（与热点 RSS 仓库分开）进行双向手动同步：

1. **电脑端**：顶栏点击 **「GitHub 同步」**（自动读取本机已登录的 `gh` CLI 登录态，无需另填密码），首次执行同步后会在私有仓库写入 `desktop-v1.json`。也可用 `node src/github-sync.js status|sync`。
2. **手机端**：在 GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens** 生成一个最小权限令牌（`Only select repositories` 仅选 `K-An23/ZIAN-Ideas-Sync`，权限仅开 `Contents: Read and write`）。打开手机 App 右上角云朵图标粘贴令牌，勾选 **「在手机加密保存令牌」**（经 Android Keystore AES/GCM 加密），点「立即同步」即可。
3. **安全与限制**：两端均强校验仓库为私有，单文件上限 20 MiB；认证请求常规上限为每小时 5,000 次，适合个人手动低频同步（两端错时修改、冲突时电脑保留手机副本）。

### 坚果云离线工作台（备用，代码保留）

1. 在坚果云的「账户信息 → 安全选项 → 第三方应用管理」生成应用密码。电脑和手机使用同一账号，可以分别创建密码。[坚果云官方设置说明](https://help.jianguoyun.com/?p=2064)
2. 双击项目根目录的 `坚果云同步.cmd`，确认上传范围后输入账号和应用密码。首次同步会在坚果云创建 `ZIAN-Ideas` 目录。可选择让 Windows 加密保存密码。换密码时在确认同步范围时按住 Shift 点击确定。
3. 手机点右上角云朵，输入账号和应用密码，点「立即同步」。手机仅在本次打开期间使用密码。
4. 手机可离线阅读项目、待办、README 文字和笔记，编辑后点「保存」写入手机。联网后再点「立即同步」。电脑下次运行同步入口时接收修改并更新云端，手机再次同步即可看到接收结果。两端可错时上线。若同一篇笔记两边都有修改，电脑会保留手机冲突副本。

升级后先在电脑运行一次新版 `坚果云同步.cmd`，再在手机点「立即同步」，即可启用待办编辑、新建标签、改标题和换标签。手动同步适合一台电脑和一部手机。云端以明文 JSON 保存项目简介、版本记录、GitHub 链接、Git 状态、全部待办（含已完成）、README 文本和全部可见标签的笔记正文，包括绑定的 Obsidian 目录。图片和附件不随快照上传。每份同步文件上限 32 MiB。清除 App 数据或卸载会移除手机本地草稿，先确认电脑已接收。

CLI 使用 `node src/nutstore.js status` 查看最近一次成功同步。设置进程环境变量 `ZIAN_NUTSTORE_ACCOUNT` 和 `ZIAN_NUTSTORE_PASSWORD` 后执行 `node src/nutstore.js init` 确认首次上传，后续执行 `node src/nutstore.js sync`。

### 局域网直连

1. 电脑运行 v0.8.0，手机和电脑连接同一可信 Wi-Fi。在电脑上打开「项目 → 手机访问」，选中 WLAN 地址，点击「开启手机访问」。
2. 在 App 右上角「偏好与连接 → 局域网直连」或手机浏览器输入面板显示的完整 HTTP 地址（端口 8788），输入 8 位配对码。配对码五分钟内有效，只能用一次。局域网直连使用明文 HTTP。
3. 直连时，保存笔记和修改待办直接写入电脑。需要电脑在线。启动手机访问时可勾选「允许手机提交 B 站视频笔记」，手机在「想法 → 排序与管理 → 视频笔记」提交公开链接，使用电脑选定的成文模型和额度。默认关闭。
4. 在电脑面板点击「关闭手机访问」即可断开连接。换手机、配对码失效或浏览器丢失会话时，关闭再开启即可重新配对。电脑服务重启后默认关闭手机访问。

命令行使用 `node bin/cli.js mobile status` 查看入口和配对状态，`node bin/cli.js mobile start` 开启（可追加本机局域网 IPv4 地址），`node bin/cli.js mobile stop` 关闭。

## 项目

点击项目卡片，或用 Tab 聚焦标题后按 Enter，即可阅读项目根目录的 `README.md`。点击「返回项目」可回到原来的筛选和滚动位置。卡片上的待办、目录、GitHub、更多菜单和批量选择仍可单独操作。

阅读页支持复制路径、打开文件夹和访问已关联的 GitHub 仓库。表格与代码块可以左右滚动，清单为只读。正文超过 512 KiB 时会提示截断。项目内的相对图片从本机加载，外部图片需要网络。

运行 `node bin/cli.js projects` 查看项目 ID，再用 `node bin/cli.js project readme 1` 查询指定项目的文件状态和正文。命令返回 JSON。

点击「打开目录」会在资源管理器中打开登记的本地源码目录。已打开的窗口会优先复用，最小化时会还原，并尝试切换到前台。打开成功时不显示提示条，失败时仍显示错误。

- **一键导入本地项目**：点击「＋ 导入项目」选择本机已有的项目文件夹，自动填充文件夹名、提取 `README` 概述、读取独立 `.git` 最新标签或提交版本，并自动识别 GitHub 远端状态；未准备公开的项目可纯粹在本地整理维护。
- **待办筛选与批量管理**：提供「筛除有待办 / 仍有待办 / 仅本地 / 已上 GitHub」快捷筛选，支持进入「批量管理」多选刷新、推送或可撤销地移除记录。
- **远端版本核对与一键同步到 GitHub**：「核对远端版本」用于只读比对远端 Release 版本；需要上传代码时，可在「GitHub 设置」配置账号与本地 Token，通过卡片「同步到 GitHub」或批量同步经隐私预检后一键新建私有/公开仓库、若当前分支有本地未提交改动则自动先行提交；远端同分支有新提交时优先线性变基，若远端与本地为两次独立 `git init` 的无共同祖先历史或存在冲突改动，默认自动合并并以本地最新文件为准（保留远端独有文件、无需强推）。
  同步时保留项目根目录现有许可证；缺少时添加 MIT 许可证，版权持有人为 K-An23。已关联远端时先检查目标分支，若远端已有许可证而本地没有，需先将其同步到本地。

同步完成后会核对远端分支的提交编号。提示会显示分支和短提交号，并自动淡出。若显示「远端已是最新」，本次没有新增提交。推送代码不会创建 GitHub Release。

## 想法

「新建笔记」先填写标题和标签，当前筛选的标签会自动带入。视频是可选项，可以拖放或点击选择文件，也可以填写一个 B 站公开视频链接。两项留空时直接创建空白笔记。添加视频后提交，后台会整理成可编辑的 Markdown。

视频链接支持 B 站公开视频完整链接。本地文件支持 MP4、MOV、M4V、MKV、WebM 和 AVI，最大 1 GB。后台优先使用可取得的字幕，否则用 FFmpeg 和本机 SenseVoice 转写。成文可选 CodeBuddy 或 DeepSeek API，提交后在「视频整理记录」查看进度、错误及生成的笔记。

链接视频笔记的正文以可点击的标题开头，点击标题打开原视频。访谈、圆桌和问答按实录排版，每次换人标注说话人，保留提问、回应、数字和例子。首次出现的关键术语可加简短括注。仅能确认身份类别时使用「主持人」「嘉宾」「观众」等标签，归属不确定时标记待核。

在「想法 → 模型设置」分别配置语音转文字和文章整理。B 站有可用字幕时直接使用字幕。需要转写时，默认使用本地 SenseVoiceSmall，可在设置里下载模型和依赖，也可以选 DeepSeek 语音转文字 API，它会接收切分后的音轨。文章整理可用本机登录的 CodeBuddy 或 DeepSeek API。转写和成文任一项选 DeepSeek，都会显示共用的 API 密钥输入框。Windows 下密钥由当前用户的 DPAPI 加密保存，保存后即可使用。也支持服务进程环境变量 `DEEPSEEK_API_KEY`。成文通道接收字幕或转写文本，链接任务还会附上公开视频标题和简介。

Windows x64 可在模型设置里点击「下载本地转写模型」，安装缺少的 Python、yt-dlp、FFmpeg、FunASR、SenseVoiceSmall 和 FSMN-VAD。选用 DeepSeek 转写时，「安装音轨工具」仅补 FFmpeg 和 yt-dlp 等需要的工具。程序复用现有组件，将缺项安装到独立环境。有 D 盘时默认使用 `D:/ZIAN_Cache/ZIAN-Ideas/video-tools`，否则用项目数据目录。可用 `ZIAN_VIDEO_TOOLS_DIR` 指定安装目录，或用 `ZIAN_VIDEO_PYTHON`、`ZIAN_FFMPEG`、`ZIAN_ASR_MODELS` 指定已有组件。已有 CUDA 环境空闲显存至少 3 GiB 时使用 GPU，也可用 `ZIAN_ASR_DEVICE` 指定设备。

Agent 可用 `node bin/cli.js video asr [local|deepseek]` 设置语音转写，用 `video model [codebuddy|deepseek [MODEL]]` 设置文章整理，用 `video tools` 检查组件或加 `install [media]` 安装，用 `video tags` 查看标签 ID，用 `video status` 查看进度。提交用 `video link TAG TITLE URL [MODEL]` 或 `video file TAG TITLE PATH [MODEL]`，末尾可加 `--provider deepseek`，显式参数仅覆盖该任务的成文通道。

进入「想法」先看刊物。按彩色标签筛选，用标题、路径或摘要搜索，也可以按最近更新或标题排序。点开卡片即可在纸面上编辑。底部的「上一篇 / 下一篇」沿用打开时的列表顺序，保存不会打乱翻篇顺序。按 `Ctrl+\` 可返回刊物，重新扫描磁盘。

- 按 `Ctrl+N` 新建笔记，按 `F2` 或从「⋯」重命名。长标题会自动折行，按回车保存文件名并进入正文。正文停止输入 360 毫秒后自动保存，失败时保留草稿，按 `Ctrl+S` 重试。「⋯」还可以定位文件、在 Obsidian 打开或移入回收站。
- 在「想法 → 回收站」查看已移入的笔记和文件夹。可以恢复、彻底删除单项，或清空列表。彻底删除前会确认要删除的项目。
- 按 `Ctrl+E` 在实时预览、源码和阅读之间切换。实时预览里点哪一段就编辑哪一段。行首输入 `/` 选择命令，输入 `[[` 补全双链，点击待办框直接勾选。按 `Ctrl+K`、`Ctrl+P` 或 `Ctrl+O` 跨标签跳转，插入 Markdown 外链用 `Ctrl+Shift+K`。
- 点「Aa」切换暖纸、清爽、夜读，选择宋体、文楷、黑体和 14–22px 字号。「大纲」可跳到章节或打开反向链接。
- 每篇笔记只归属一个标签。点击页头标签或拖动卡片到标签即可移动 `.md` 文件。通过「管理标签」或右键标签可修改名称与颜色、打开目录、管理子文件夹、删除空标签，以及绑定、更改或解除 Obsidian 路径。绑定时合并两个目录中的笔记，同名异文另存，随后直接读写同一套文件。解绑保留本地副本。

## 热点

### 论文收件箱

「项目、想法、热点」仍是三个主入口。打开[热点时间线](http://127.0.0.1:8787/#topics)可以继续查看来源、追踪和管理热点。想法笔记已开启追踪并设有检索词时，可从「相关论文」进入匹配列表，也可以从论文列表回到笔记或时间线。

- [每日速览](http://127.0.0.1:8787/#topics/brief)按归档日看新增材料、匹配和优先阅读。点击统计或标题可进入对应论文。
- [方向追踪](http://127.0.0.1:8787/#topics/directions)按检索词查看各研究方向的变化，点击日期格子查看命中的论文。
- [论文收件箱](http://127.0.0.1:8787/#topics/inbox)支持按分类、公告、日期、标题、摘要和 arXiv 编号筛选。按 `Ctrl+K` 搜索全部归档。「最新匹配」不含补收，「离线补收」保留首次补齐的记录。已读、收藏和生成的导读保存在本机 SQLite。阅读笔记、自定义方向、筛选偏好和论文模型设置保存在当前浏览器。

**中文导读与推荐**　选中单篇点击「生成导读」，或点「AI 推荐」从至多 12 篇候选里选出至多 3 篇加入优先阅读。也可批量勾选候选。导读依据摘要生成，点击「核对原句」可定位英文证据。预置 16 篇导读仅在归档中有对应论文和摘要原句时显示。模型按需调用，发送论文编号、标题、摘要、学科及命中的检索词。可在「模型与导入」选择本机 CodeBuddy 或设置了 `DEEPSEEK_API_KEY` 的 DeepSeek，后者默认使用 `ZIAN_DEEPSEEK_MODEL` 或 `deepseek-flash`。

**Zotero**　打开装有 Quick Import 的 Zotero，点击导入并指定分类，默认存到 `ZIAN Ideas/论文待读`。每次最多 30 篇。工作台下载并检查 arXiv PDF，收到插件返回的条目键和附件键后才显示入库成功。插件未启动时可在「模型与导入」查看等待中的任务，也可单独导出 RIS。

**数据来源**　启动时和之后每四小时由已登录的 GitHub CLI 只读核验私有仓库 `K-An23/ZIAN-arXiv-Daily` 的 `phone-rss` 分支，按日期和分类补齐五类公开 RSS。可从归档状态查看缺口或点击「立即同步」。无网时仍可阅读已有论文。归档同步不会调用模型或导入 Zotero。

```sh
node bin/cli.js inbox status
node bin/cli.js inbox sync
node bin/cli.js inbox list --view today --kind new --category cs.LG
node bin/cli.js inbox list --view all --q 2612.41482
node bin/cli.js inbox recommend codebuddy 2612.47085 2612.44359 2612.47509
node bin/cli.js inbox guide 2612.49111 codebuddy
node bin/cli.js inbox jobs
node bin/cli.js inbox result 2612.49111
node bin/cli.js inbox zotero "ZIAN Ideas/论文待读" 2612.49111
```

`--view` 还可选 `matched`、`backfill`、`unread`、`saved`。服务启动后可运行 `node bin/cli.js --help` 查看筛选和分页参数。

### 热点时间线

在「新增热点」中填写公开信息，尽量使用明确的产品名。官方来源支持 GitHub 仓库或同域 HTTPS RSS / Atom。首次成功读取只建立基线。Windows 提醒可点击，进入「消息与来源」查看原文和标记相关性。

```mermaid
flowchart LR
    A[公开话题] --> B{确认官方来源}
    B -->|已确认| C[约两分钟检查一次]
    C --> D[新声明提醒]
    A --> E[项目、讨论和文章]
    I[手机归档的 arXiv RSS] --> J[本机核验与主题匹配]
    J --> K[论文收件箱]
    E --> F[去重与相关性筛选]
    F --> G[本地时间 09:00 日报]
    D --> H[侧栏查看来源]
    G --> H
```

- 在「日报设置」修改时间，或关闭 CBC 改用标题。错过执行时间后，启动时补查。各来源分别保存进度，检索有上限，离线期间可能漏报。
- 热点日报向 GitHub、HN 和 DEV 发送公开关键词。启用 CBC 时，可用本机登录额度处理公开描述和来源片段。请勿在热点、订阅或仓库链接中填写隐私信息。
- 数据和通知队列保存在本机 `data/zian.db`。不要发布数据目录、个人配置或包含真实记录的截图。上图使用演示数据。

当前功能以本节和[技术文档](docs/技术文档.md)开头的说明为准。

## 历史版本

# 想法探究系统 (ZIAN Ideas)

一个**零依赖**的本地系统：你写下技术想法，agent 每天联网检索论文/仓库/博客、真正读进去、写代码跑实验验证，
然后把「探究路径、真实测试结果、失败原因」全部摊在前端给你看。你觉得解决了就打勾，agent 不再碰它。

```
┌──────────────┐   每日触发    ┌──────────────────────────────────────────────┐
│  Workbuddy   │ ───────────▶ │  一个想法 = 一个 CodeBuddy 会话               │
│  定时任务     │  POST /api/  │  检索 → 精读 → 分析代码 → 写实验 → 运行        │
└──────────────┘   jobs/run   └───────────────┬──────────────────────────────┘
                                              │ 结论回写 + SSE 推送
┌──────────────┐                             ▼
│   前端看板    │ ◀────── SQLite (data/zian.db) ──────────────────────
│  想法/路径/   │
│  失败/来源    │
└──────────────┘
```

> **探究引擎**使用 CodeBuddy，视频笔记与论文阅读可另选 DeepSeek API。
> 探究由 **CodeBuddy CLI**（Workbuddy 客户端的 agent 运行时）驱动，
> 一个想法固定对应一个会话 `zian-idea-<id>`，后续轮次用 `--resume` 续接同一会话。
> 会话内容可在本系统的**「会话」页**完整回放（思考 → 工具调用 → 结果 → 结论）。

## 快速开始

```bash
cd D:\ZIAN-Ideas
node scripts/seed.js      # 可选：写入几个初始想法
node src/server.js        # 启动
```

然后打开 **http://127.0.0.1:8787**。

只要 Node.js ≥ 22.5（本机 v24），**不需要 npm install** —— 存储用内置 `node:sqlite`，HTTP 用内置 `node:http`。

探究引擎需要一个**已登录**的 CodeBuddy CLI。若未登录，前端会直接显示「探究引擎不可用」并说明原因，
点「立即运行探究」会被服务端以 `HTTP 503` 拒绝（而不是静默无反应）。

## 开机自启（已配置）

已注册为**登录时自动启动**，隐藏窗口，无需管理员权限：

```
HKCU\Software\Microsoft\Windows\CurrentVersion\Run
  ZIAN Ideas Server = wscript.exe "D:\ZIAN-Ideas\bin\start-hidden.vbs"
```

日常运维：

```cmd
bin\start.cmd                 :: 手动启动（幂等，重复执行不会起重复实例）
bin\stop.cmd                  :: 停止
type data\logs\server.log     :: 服务日志（启动横幅、报错）
type data\logs\launcher.log   :: 启动器日志（started / skipped）
```

取消自启：

```powershell
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ZIAN Ideas Server'
```

> 只在**登录时**触发一次，进程崩溃不会自动拉起。需要崩溃自愈请用 `nssm`
> 注册为 Windows 服务（需管理员权限）。细节见[技术文档 §9.4](docs/技术文档.md)。

## 它每天做什么

对每个未解决的想法，跑一轮「探究」，并在过程中留下完整痕迹。
这一轮是在**该想法专属的 CodeBuddy 会话**里进行的（会话 ID `zian-idea-<id>`）：

| 阶段 | 做的事 | 你会看到 |
|---|---|---|
| 建会话 | 首次为 `zian-idea-<id>` 新建会话；之后每轮 `--resume` 续接同一会话 | 会话 ID + 是新建还是续接 |
| 注入历史 | 把前几轮的假设/方法/结论、以及未解决原因写进 prompt | 会话能接着上次继续，不重复走死路 |
| 检索 | 并行查 Bing / 360 / 知乎 / B站 / arXiv / GitHub / HN / RSS | 每条来源（含相关度、来源站） |
| 精读 | 真正抓正文：arXiv 拿全文、GitHub 拉文件树+核心源码 | 「已精读」标记 + 正文快照 |
| 验证 | 写代码并真实运行，拿到 stdout/退出码 | 真实运行输出（PASS/FAIL） |
| 回写结论 | 解析会话输出的结论 JSON，写入轮次/失败记录 | 结论 / 置信度 / 失败路径 |

**关键设计：结论必须结构化** —— 大会话结束时要求输出一段约定格式的 JSON
（`status` / `hypothesis` / `approach` / `conclusion` / `failure` …），
系统据此回写数据库。若会话没给出结论，系统保留原始输出并标记为 `error`，
同时把完整输出落到 `data/logs/engine.log` 便于排查。

**关键设计：未解决必须带原因** —— `status` 不是 `solved` 时，系统会确保
`failures` 表里有一条记录（原因、根因、阻塞点、下一步）。所以「未解决」不会是一句空话。

## 前端能看到什么

- **看板** — 待探究/探究中/未解决/已解决统计，最近执行、未解决原因汇总
- **想法** — 列表 + 详情；可直接编辑、打勾标记已解决（打勾后不再探究）、删除
- **会话** — **CodeBuddy 会话查看器**：一个想法一个会话，完整回放
  用户输入 → 思考 → 工具调用 → 工具结果 → 回答；整段回放可折叠，
  **结论用 Markdown 渲染**（标题/列表/代码块/链接/表格都在），并附一张结构化「结论卡」
- **探究轮次** — 每轮可展开看**完整步骤回放**：会话 ID、新建/续接、引擎输出、实验输出；
  轮次头还带两个入口：**⌕ N 个来源** 与 **❐ 查看所有产物 (N)**，点开在右侧抽屉里看来源原文与文件内容
  （来源与产物都按轮次从会话记录里实时抽出，见下）
- **实验与运行结果** — 真实跑过的代码文件 + stdout/退出码/耗时
- **失败路径** — 聚合所有「未解决」记录：原因、根因、阻塞点、下一步建议
- **检索来源** — 命中的全部材料，「已精读」表示真的抓了正文
- **设置** — 检索源开关、探究参数、**会话参数（模型/推理强度/权限模式等）**、引擎状态

## 会话参数（模型选择等）

在「设置 → 会话参数」里可选，保存后**下次探究生效**：

| 参数 | 对应 CLI | 可选值 |
|---|---|---|
| 模型 | `--model` | 18 个，含 `hy4-preview`（默认）、`deepseek-v4-pro`、`glm-5.3`、`kimi-k2.7`、`minimax-m3` 等 |
| 推理强度 | `--effort` | `minimal` / `low` / `medium` / `high` / `xhigh` / `max` |
| 权限模式 | `--permission-mode` | `bypassPermissions`（探究需要）/ `acceptEdits` / `default` / `plan` / … |
| 上下文压缩 | `--autocompact` | 留空（默认）或 `auto` / `200k` / `1m` |
| 主 agent | `--agent` | 留空 = 用 CodeBuddy 默认 |
| 兜底模型 | `--fallback-model` | 主模型过载时切换 |
| 探究时限 | — | 秒；`0` = 不限制 |

**只影响本系统发起的会话，不会修改你的全局 CodeBuddy 配置。**

实测验证：设 `model=deepseek-v4-pro` + `effort=high` 后跑一轮真实会话，
transcript 里记录的模型就是 `deepseek-v4-pro`。

## 关于会话与 Workbuddy 客户端

探究确实是通过 CodeBuddy 跑的，会话记录也真实落盘在
`~/.codebuddy/projects/<项目>/zian-idea-<id>.jsonl`。

但**这些 CLI 会话不会出现在 Workbuddy 桌面客户端的会话列表里**
（实测：GUI 只登记它自己创建的会话，`~/.codebuddy/history.jsonl` 里没有 CLI 会话）。
所以本系统自己做了会话查看器 —— 「会话」页就是它们的查看入口，
效果等同于「在一个会话窗口里看到该探究的全部内容」。

## 会话相关接口

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/api/sessions` | 列出本项目全部会话（含所属想法） |
| GET | `/api/sessions/by-idea?idea_id=1` | 取某想法的会话（不存在时给出说明） |
| GET | `/api/sessions/zian-idea-1` | 解析后的会话视图（含统计与完整条目） |
| GET | `/api/sessions/zian-idea-1/raw` | 原始 JSONL（排查用） |

## 每轮的来源与产物从哪来

数据库里**没有**新引擎的检索记录（`sources` 表是上一代内置检索管线的遗留，当前编排不再写入）。
检索与写文件都由 CodeBuddy 会话自己完成，过程只落在会话记录里，所以「这一轮看了哪些来源、
产出了哪些文件」是按**轮次时间窗**从 transcript 里实时抽出来的，**只读、不改库**：

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/api/ideas/:id/evidence` | 该想法全部轮次的来源与产物 |
| GET | `/api/attempts/:id/evidence` | 单轮的证据 |
| GET | `/api/attempts/:id/file?root=data&path=...` | 产物内容预览（只允许 `data` 与实验目录两个根） |

来源取 `WebSearch` / `WebFetch` 的调用与结果；产物取写入类工具的 `file_path` 与会话自己维护的
文件快照。若某轮在会话里找不到对应记录（常见于会话被重建或该轮由旧引擎跑过），
接口会明确标注原因，而不是给出空数据。细节见[技术文档 §5C](docs/技术文档.md)。
| GET | `/api/engine` | 引擎状态 + 可选的会话参数目录 + 当前 CLI 参数预览 |

## Workbuddy 定时任务

用这个接口触发每日探究（异步，立即返回 202）：

```bash
curl -X POST http://127.0.0.1:8787/api/jobs/run \
  -H "Content-Type: application/json" \
  -d '{"trigger":"workbuddy-daily"}'
```

变体：

```jsonc
{ "trigger": "workbuddy-daily", "wait": true }        // 等跑完再返回（可能数分钟）
{ "trigger": "manual", "idea_ids": [1, 3] }           // 只跑指定想法
{ "trigger": "manual", "max_ideas": 5 }               // 限制本轮处理数量
```

其他：`GET /api/jobs/status` 查状态 · `GET /api/stream` 订阅实时进度(SSE) · `GET /api/runs/<id>` 取结果。

想加一层保护就设 `ZIAN_TRIGGER_TOKEN`，然后请求时带 `X-Trigger-Token` 头。

## 配置（环境变量）

| 变量 | 默认 | 说明 |
|---|---|---|
| `ZIAN_PORT` | `8787` | 服务端口 |
| `ZIAN_HOST` | `127.0.0.1` | 监听地址（只本机访问） |
| `ZIAN_DB` | `data/zian.db` | SQLite 路径 |
| `ZIAN_ENGINE` | `codebuddy` | 探究引擎 |
| `ZIAN_CODEBUDDY_CLI` | `~/.local/codebuddy-cli/.../bin/codebuddy` | CodeBuddy CLI 路径 |
| `ZIAN_CODEBUDDY_PERMISSION` | `bypassPermissions` | 传给 CLI 的权限模式 |
| `ZIAN_ENGINE_TIMEOUT_MS` | `7200000` | 单想法探究安全时限（2 小时，0 = 真正不限制） |
| `ZIAN_MAX_STEPS` | `0` | 单轮最大步数，**0 = 不限制** |
| `ZIAN_MAX_IDEAS` | `3` | 每次运行处理几个想法 |
| `ZIAN_EXPERIMENT_TIMEOUT_MS` | `120000` | 单个实验超时 |
| `GITHUB_TOKEN` | 无 | 可选，提升 GitHub API 额度 |
| `ZIAN_TRIGGER_TOKEN` | 无 | 可选，触发接口令牌 |

> **不限制步数 ≠ 不超时**：步数已按要求取消上限，但仍保留一道很大的安全时限
> （`ZIAN_ENGINE_TIMEOUT_MS`，默认 2 小时），否则一个卡死的会话会永久占住任务队列。

## 检索源

| 源 | 类型 | 接入方式 |
|---|---|---|
| Bing / 360 / 搜狗 | 网页 | HTML 解析（已处理跳转链接还原） |
| 知乎 / 小红书 / CSDN / 掘金 | 社区 | 搜索引擎 `site:` 定向检索 |
| B站 | 视频 | 官方搜索 API + 视频详情 API |
| arXiv | 论文 | 官方 API + **HTML 全文抓取** |
| GitHub | 代码 | 官方 API：仓库检索 + 文件树 + 核心源码 |
| Hacker News | 社区 | Algolia API |
| InfoQ / 掘金 / HN | RSS | RSS 解析 |

结果会做**域名黑名单过滤**（翻译站、聚合壳、下载站等）和**相关度打分**（中文 bigram + 英文词重叠），
避免「关键词命中但毫无信息量」的结果污染上下文。

## 实验沙箱

机器生成的代码在 `data/experiments/attempt-<id>-<时间>/` 里运行，限制如下：

- 命令必须在**白名单**内（`node`/`npm`/`npx`/`tsc`/`python`/`go`/`cargo`…），本机实际只有 Node 可用
- 禁止 shell 元字符（`&&` `;` `|` `` ` `` `$` `>` 等），禁止绝对路径与 `..` 穿越
- 写文件只能落在本次实验目录内（越界直接抛错）
- `npm install` 前必须先有 `package.json`；禁止指向实验目录外的 `--prefix`/`--registry`
- 超时强制杀进程树；输出有大小上限；**API Key 等敏感环境变量从子进程环境中剔除**

> 这是「防误伤」级别的隔离，不是对抗恶意代码的强沙箱。请把它当作本地可信环境使用。

## 目录结构

```
src/
  server.js       HTTP 服务：REST API + SSE + 静态资源
  engine.js       探究引擎抽象：可用性探测 / 派发 / 明确报错
  engine/
    codebuddy.js  CodeBuddy CLI 适配器：一个想法 = 一个会话
  agent/
    run.js        探究编排：选题 → 驱动会话 → 结论回写数据库
  sources/        检索源适配器（Bing/360/B站/arXiv/GitHub/HN/RSS）
  extract.js      正文提取、GitHub 仓库深度分析、arXiv 全文抓取
  evidence.js     轮次证据：从会话记录里切出每轮的来源与产物（只读）
  executor.js     实验沙箱：命令白名单、路径守卫、超时、输出捕获
  store.js        SQLite 表结构与数据访问
  bus.js          事件总线（驱动 SSE 实时推送）
  artifacts.js    实验产物定位
  config.js       配置与环境变量
public/           前端（原生 JS SPA，无构建）
scripts/
  seed.js         写入初始想法
  smoke.js        服务端 60 项接口冒烟测试
  test-*.js       引擎/提取/沙箱/前端 分项测试
  verify-docs.js  核对文档与代码是否一致
```

## 测试

```bash
node scripts/test-paper-library.js  # 论文标记、导读、推荐及 Quick Import 回执
node scripts/test-desk.js      # 临时笔记库、刊物和编辑器交互、项目与热点回归
node scripts/test-project-readme.js  # README、图片边界、Markdown 转义与命令行
node scripts/smoke.js          # 60 项 HTTP/API/沙箱守卫测试（用临时库，不污染数据）
node scripts/test-frontend.js  # 147 项前端渲染与 DOM 契约测试（无需浏览器）
node scripts/test-sessions.js  # 34 项会话解析测试（transcript 格式、坏行容错、统计）
node scripts/test-evidence.js  # 42 项轮次证据抽取测试（来源解析、产物抽取、时间窗、路径归类）
node scripts/acceptance.js     # 35 项需求验收（需要服务已在 8787 运行）
node scripts/test-executor.js  # 沙箱：超时杀进程、路径穿越、命令白名单
node scripts/test-extract.js   # 正文提取、GitHub 仓库分析、arXiv 全文
node scripts/test-frontend-engine.js # 6 项「引擎不可用」时的 UI 行为
node scripts/test-engine.js    # 引擎链路：会话新建/resume、结论回写（会真实消耗额度）
node scripts/test-run.js       # 真实跑一轮完整探究
node scripts/verify-docs.js    # 核对《技术文档》里引用的事实/行数是否与代码一致
```

## 运维脚本

```bash
node scripts/cleanup-stale.js          # 清理进程被终止后残留的 running 批次/轮次
node scripts/cleanup-test-artifacts.js # 清理测试批次与其轮次、来源、失败记录
node scripts/data-audit.js             # 数据溯源：区分真实探究产出与测试残留
node scripts/inspect.js                # 打印完整证据链（路径、来源、实验输出、失败原因）
```

## 文档

- **[技术文档.md](docs/技术文档.md)** —— 完整技术说明书：功能清单、架构分层、时序、
  **每个接口的作用与触发机制**、数据模型、核心实现原理（引擎会话机制、相关度算法、
  GitHub 文件打分、沙箱隔离）、部署配置、测试与已知限制。

## 数据与备份

所有状态都在 `data/zian.db`（SQLite，WAL 模式）。想备份直接复制这个文件；
想清空就删掉它（连同 `-wal`/`-shm`）。实验产物在 `data/experiments/`。

```bash
node scripts/cleanup.js           # 预演：找出测试批次
node scripts/cleanup.js --apply   # 删除测试批次及其轮次/来源/实验产物
node scripts/inspect.js           # 打印完整证据链（路径、来源、实验输出、失败原因）
node scripts/seed.js              # 写入 3 个初始想法（已有想法时跳过）
```

## 实测环境与已知限制

这套系统在本机实测跑通了两个真实想法（都得到 `solved`，各带可运行验证代码）。
以下是实测中确认的环境限制，**不是 bug**，但会影响 agent 的效率：

| 现象 | 原因 | 现状 |
|---|---|---|
| `raw.githubusercontent.com` 经常超时 | 本机网络对 raw CDN 不稳定 | agent 会自动换用别的来源；失败也会如实记在路径里 |
| GitHub API 每小时 60 次（匿名） | GitHub 限流 | 自动降级为下载仓库压缩包分析代码；填 Token 可根治 |
| 知乎正文 403 | 反爬 | 仅拿得到搜索摘要；URL 仍保留可点开 |
| 小红书正文抓不到 | 反爬 + 需登录 | 同知乎 |
| `ai-sdk.dev`、部分文档站 403/超时 | 站点策略 | agent 会换来源 |
| Google / DuckDuckGo / 维基百科 不可达 | 本机网络 | 已默认不启用，用 Bing + 360 替代 |
| 只有 Node.js 可用（无 Python） | 本机环境 | agent 已知晓，实验统一用 Node 写 |

**判断「已解决」的证据强度**：`solved` 表示 agent 写出了可运行代码并跑出 PASS，或有明确来源支撑的落地方案。
但请注意——**它验证的是机制是否成立，不等于生产可用性**。真正上线前仍需你自己复核（前端会把
实验源码和原始输出都摊开，方便你核对）。最终是否「解决」由你打勾决定，agent 不会自己改状态。

## 交互成本提示

一轮探究约消耗 2-5 分钟、几十次模型调用与上百条检索；每轮会真实抓取正文并运行代码。
如果想控制用量，可以在「设置」页调低「单轮最大工具步数」和「每次运行最多处理几个想法」。

## Agent CLI

服务运行时执行 `node bin/cli.js status` 查看状态，`node bin/cli.js reports` 查看优先来源，`node bin/cli.js research ideas` 联网执行想法调研。支持 JSON 输出，详细参数见 `node bin/cli.js --help` 和 [技术文档](docs/技术文档.md)。
