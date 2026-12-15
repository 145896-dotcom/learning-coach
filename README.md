# 新生多学科学习陪练 · Learning Coach

> 面向大学新生的**零依赖、离线优先**多学科 AI 自主学习陪练与教学评估平台（Node.js ≥ 22.5 原生 `node:sqlite` + 原生 ES Module，无需 `npm install` 与前端构建）。

<p align="left">
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A522.5-339933?logo=node.js&logoColor=white" alt="Node.js >= 22.5">
  <img src="https://img.shields.io/badge/Dependencies-Zero-5b5bd6" alt="Zero Dependencies">
  <img src="https://img.shields.io/badge/Tests-150%2B%20passed%20%2B%20UI%20Smoke-18794e" alt="150+ Tests Passed">
  <img src="https://img.shields.io/badge/PWA-Offline%20First-0070f3" alt="Offline First PWA">
</p>

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/145896-dotcom/learning-coach)

---

## 界面预览

| 学生端 · AI 导师今日学习台 | 多学科动态公式与原理交互沙盒 |
| :---: | :---: |
| ![学生端今日学习台](docs/screenshots/student-today.png) | ![动态公式与原理交互沙盒](docs/screenshots/interactive-lab.png) |
| **教学端 · 课程概览与投屏讲评** | **运维端 · AI 账单与系统审计** |
| ![教学控制台](docs/screenshots/staff-console.png) | ![系统运维看板](docs/screenshots/ops-dashboard.png) |

---

## 核心亮点

- **苏格拉底式陪练闭环**：学生先写尝试，系统先做确定性规则核对，再由 AI 老师**一次只问一个问题**；订正后解锁参考答案，满 **48 小时**后进入无提示等效卷复测，区分「支架掌握」与「独立掌握」双轨证据。
- **8 套跨学科动态交互原理沙盒**：在数学、物理、化学、程序设计、数据结构、概率统计、英语、日语等题目中，点击公式或代码片即可就地展开交互画布（参数滑块、单步演示、波形/能量可视化），**复测与未交卷自测期间自动防泄密静默**。
- **元认知与防卡死学习机制**：支持首答**自信度校准**（高自信错题触发 Hyper-Correction 优先复习）、**零剧透分步列式核对**、**FSRS 错题间隔复习**、「问自己的题」归档关联知识点自动入复习队列。
- **学生自配 AI API（BYOK）**：内置 **22 家主流 AI 供应商**（国产主流 / 国际主流 / 聚合平台 / 本机 Ollama & LM Studio），支持 OpenAI 与 Anthropic 原生协议、三步连通性检验、推理过程折叠展示、AES-256-GCM 加密与 SSRF 防护。
- **完整教学与运维三端**：支持 **17 门大学公共课**与 36 本教材库（含 13 本开放获取教材）；教师端支持草稿完整出题、AI 验算变式一键采纳、逐题签认质量门与**课堂 5 分钟匿名投屏讲评**；运维端提供 7 天 AI 账单、Maker-Checker 验算日志、自动每日备份与实时审计检索。
- **离线优先 PWA**：本地托管 KaTeX 离线渲染公式，内置 `manifest.webmanifest` 与静态壳 Service Worker，断网时草稿不丢失。

---

## 系统架构

```mermaid
flowchart LR
  subgraph UI["三端 Web 界面（Paper & Ink · 原生 ES Modules · PWA）"]
    S["学生端 /<br/>今日台 · 动态沙盒 · 复测 · BYOK"]
    T["教学端 /staff.html<br/>题包签认 · 盲评 · 课堂投屏"]
    O["运维端 /ops.html<br/>AI 账单 · 备份 · 审计日志"]
  end

  subgraph Core["零依赖 Node.js 服务端（src/）"]
    R["HTTP 路由与安全层<br/>HMAC Cookie · scrypt · CSP · 限流"]
    D["核心教学域层<br/>规则判定 · 48h 复测 · 双轨掌握度<br/>FSRS 复习 · Maker-Checker · 统计"]
    AI["AI 网关（可选 / BYOK）<br/>OpenAI & Anthropic · SSRF 防护"]
  end

  subgraph Store["本地持久化（data/）"]
    DB[("SQLite (node:sqlite)<br/>WAL + 自动每日完整性备份")]
  end

  S --> R
  T --> R
  O --> R
  R --> D
  D --> DB
  D -. "仅学生明确同意时调用" .-> AI
```

---

## 一键部署在线体验（Render 免费层）

仓库根目录已提供 [`render.yaml`](render.yaml) 与 [`deploy/Dockerfile`](deploy/Dockerfile)：
1. 点击上方 **Deploy to Render** 按钮（或登录 [Render](https://render.com) → **New → Blueprint** 并关联本仓库）；
2. Render 会自动读取 `render.yaml`，拉起 Node 24 Docker 容器、自动生成随机管理员口令并初始化演示题库；
3. 约 2 分钟后即可获得 `https://learning-coach-xxxx.onrender.com` 公网体验网址（免费层闲置自动休眠，演示数据在容器重启后重置）。

## 中国大陆网络运行与一键部署（零代理 / 新电脑全自动开箱）

本项目全栈**零海外 CDN、零 Google Fonts、零 npm 第三方依赖**（KaTeX 与字体均本地打包）：
- **零提问一键部署（推荐）**：解压后直接双击根目录唯一脚本 **`一键部署.cmd`**——自动检测或从阿里镜像下载便携版 Node.js 24（SHA-256 校验，无需管理员权限）、自动初始化 17 门课程题库与知识点、创建桌面快捷图标，并默认开启本机与局域网扫码共享；
- **网页内醒目「🚀 一键部署」专属按钮**：学生端、教学端与运维台顶栏均提供视觉独立的一键部署胶囊按钮，点一下自动完成自检、生成纯本地手机扫码二维码与一键复制链接，并内置**一键开启公网临时分享链接**（无需手动敲命令）；
- **旧版分项脚本**：原 `setup.cmd`、`start.cmd`、`start-lan.cmd`、`start-public.cmd`、`stop.cmd` 已归档至 `scripts/legacy/`；
- **国内云服务器 / Mac / Linux Docker 一键部署**：支持 `--build-arg NODE_IMAGE=m.daocloud.io/docker.io/library/node:24-alpine` 或推送至阿里云 ACR 镜像仓库后单行启动（`docker compose -f deploy/docker-compose.yml up -d`），详见 [`deploy/DEPLOY-CN.md`](deploy/DEPLOY-CN.md)；
- **一键发布打包**：运行 `npm run release` 自动串联静态检查 → 全量测试 → UTF-8 兼容压缩包生成 → 临时目录解压复测，避免发布旧包；
- **AI 模型国内直连**：内置 DeepSeek、通义千问、智谱 GLM、Kimi、豆包、硅基流动等 11 家国内直连平台及本机 Ollama 离线模式。

---

## 一、本地依赖与运行

**运行环境**：Node.js ≥ 22.5（内置 `node:sqlite`）。**没有任何 npm 依赖**，不需要 `npm install`，也不需要下载数据库或前端框架。

```bash
# 1) 初始化数据库与演示数据（首次）
npm run seed

# 2) 写入知识点与掌握度（F1；幂等，已有数据可重复执行）
npm run seed-kcs
npm run backfill-learning

# 3) 启动
npm start
```

Windows 下推荐直接在资源管理器里双击项目根目录唯一的 **`一键部署.cmd`**（自动检测/配置便携版 Node.js、初始化 17 门课题库、创建桌面快捷图标并拉起浏览器。旧版分项脚本 `start.cmd` / `stop.cmd` 等已归档至 `scripts/legacy/`。`一键部署.cmd` 本身为纯 ASCII 批处理，避免 `cmd.exe` 代码页差异导致乱码）。

其他命令：

| 命令 | 作用 |
| --- | --- |
| `npm start` | 启动服务（默认 `http://127.0.0.1:5178`） |
| `npm run dev` | 启动并在文件变化时重启 |
| `npm run seed` | 初始化数据库与演示数据（已初始化则跳过） |
| `npm run seed -- --force` | 清空并重建数据库与演示数据 |
| `npm run scrape -- <source>` | 抓取题库：`408` / `japanese` / `computer` / `calculus` / `military` / `history`，输出 `data/scraped/*.json` |
| `npm run generate -- --course <课程> --topic "<章节>"` | **用 AI 按大纲命题**：生成题干/选项/答案/解析，自动校验后落成草稿 |
| `npm run import -- <文件.json> [--publish]` | 导入题库：默认落成**草稿**；加 `--publish` 直接上线（签认人留空，界面仍标“待签认”） |
| `npm run passwd -- <账号> [新口令]` | 改某个账号的口令，**不重建数据**；不带参数时列出全部账号 |
| `npm run reset` | 删除本地数据库，回到未初始化状态 |
| `npm run backup` | 备份数据库到 `data/backups/` |
| `npm run restore -- "data/backups/xxx.db"` | 从备份恢复（先停服务） |
| `npm run seed-kcs [--course=english]` | 幂等写入知识点与“题 × 知识点”（试点课手工标签，其余课按标题前缀派生） |
| `npm run backfill-learning` | 幂等回填历史训练指标与掌握度证据（内部先回填 late） |
| `npm run backfill-late [--dry-run]` | 按当前复测口径回填历史 `attempts.late`，幂等 |
| `npm run import-kcs -- <csv> [--course=课程] [--replace] [--new-version] [--publish]` | 知识点/难度 CSV 导入；只写草稿，`--publish` 会跑质量门 + 逐题签认 + 发布 |
| `npm run seed-pilot-retest` | 在试点两科草稿中补齐 EN-R2/R3、PG-R2/R3 复测题 |
| `npm run seed-retest-forms` | 创建试点两科等效复测卷（EN-A/B/C、PG-A/B/C） |
| `npm run expand-bank` | 从开源基准（CMMLU / AGIEval）补充各薄弱学科训练题与复测题（幂等） |
| `npm run enrich-kps` | 为大题库单章课程拆分知识点章节，并为全部 17 门课补齐 A/B/C 等效复测卷（幂等） |
| `npm run notify [--dry-run]` | 生成复测到期/迟测/缺测站内提醒；配置了企微/SMTP 时一并外发 |
| `npm run purge-data [--apply] [--days=90]` | 保留期清理：默认 dry-run，`--apply` 才删除过期学习者个人数据 |
| `npm run rotate-secrets` | 轮换后台口令与学生编号 cookie 签名密钥 |
| `npm run ebook-checklist` / `ebook-import` | 正版电子版人工核对表：生成 / 导回 |
| `npm test` | 运行全部自动化测试 |
| `npm run test:exam-browser` | 用已安装的 Chrome 或 Edge 验证限时自测，使用隔离的内存数据库。可通过 `LEARNING_COACH_BROWSER` 指定浏览器文件的绝对路径 |

## 二、启动地址与账号

| 入口 | 地址 |
| --- | --- |
| 学生端（主入口） | `http://127.0.0.1:5178/` |
| 极简运维状态页 | `http://127.0.0.1:5178/ops.html` |
| 教师 / 助教 / 管理端（保留） | `http://127.0.0.1:5178/staff.html` |

**账号**由环境变量提供，**代码里没有任何硬编码口令**。若 `.env` 里没写口令，`npm run seed` 会为每个账号生成随机口令，打印在终端并写入 `data/demo-credentials.txt`（已加入 `.gitignore`）：

| 角色 | 默认账号 | 能做什么 |
| --- | --- | --- |
| 管理员 | `admin` | 全部课程 + 运行状态、审计、在线备份、匿名导出 |
| 任课教师 | `teacher.english` | 只能管理英语：题包版本、发布/暂停/回滚、盲评、质量样例 |
| 任课教师 | `teacher.programming` | 只能管理程序设计 |
| 试点助教 | `assistant` | 受试者名单、分层随机分组、练习结束时间与复测登记 |

**更换口令**有两种方式：

1. 改 `.env` 里的 `*_PASSWORD` 再执行 `npm run seed -- --force`；
2. （推荐）直接在 `.env` 写新口令后重建。注意：口令以 `scrypt` 加盐散列存储，**不能**直接改数据库里的明文。

**配置项**（复制 `.env.example` 为 `.env`）：

| 变量 | 说明 |
| --- | --- |
| `APP_MODE` | `demo` 显示“演示数据”横幅；`pilot` 用于真实试点（未逐题签认禁止发布） |
| `PORT` / `HOST` | 监听端口与地址，默认 `5178` / `127.0.0.1` |
| `DATA_DIR` | 数据目录，默认 `data` |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` 等 | 四个初始账号 |
| `RETEST_DELAY_HOURS` | 复测门槛，默认 **48** |
| `RETEST_ON_TIME_GRACE_HOURS` | 应测时刻后的“按时”宽限，默认 **24**（48h～72h 提交仍算按时） |
| `RETEST_LATE_HOURS` | 迟测窗口终点（相对应测时刻），默认 **72**；窗口内提交照常判分只标“迟测”；设 0 关闭迟测窗口 |
| `PASS_GAP_POINTS` | 扩样参考线，默认 **15** 个百分点 |
| `LEARNER_COOKIE_SECRET` | 选填。学生匿名编号 cookie 的 HMAC 签名密钥；留空则自动生成并存进数据库 `meta` 表。生产多实例部署建议显式设置 |
| `AI_API_KEY` | 模型密钥；只填它就会默认走 DeepSeek |
| `AI_BASE_URL` / `AI_MODEL` | 默认 `https://api.deepseek.com` / `deepseek-chat` |
| `AI_TIMEOUT_MS` | 单次调用超时，默认 20000 |
| `AI_PRICE_IN_PER_M` / `AI_PRICE_OUT_PER_M` | 成本估算单价（元/百万 token），默认 0 表示只统计 token |
| `SPOT_CHECK_PERCENT` | 复测随机抽检比例，默认 10 |
| `DATA_RETENTION_DAYS` | 个人数据保留期（天），默认 **90**，配合 `npm run purge-data` 使用 |
| `NOTIFY_WECOM_WEBHOOK` | 可选企微机器人 webhook；留空则不外发 |
| `NOTIFY_SMTP_HOST/PORT/USER/PASS/TO` | 可选 SMTP；默认关闭，未配置时不会产生外部请求 |

## 三、功能

### 题型与判定
| kind | 判据 | 用在哪 |
| --- | --- | --- |
| `program` | 自写表达式解析器 + 预置输入/名单 | 程序设计 |
| `numeric` | 从作答里取数，与期望值按容差比对 | 高数、物理、线代、概率、化学 |
| `choice` | 选项 id 比对 | 范围词、错误定位 |
| `english` | 数字 / 范围词 / 建议动作的证据定位 | 英语写作 |
| `open` | 无客观判据，训练期只追问，判分交 AI | 日语、数据结构、学术写作、阅读 |

**公式渲染**：题库里有 917 道题含 LaTeX（数据结构 343、高数 185、计组 181、计网 104、操作系统 104），前端用本地 KaTeX 渲染 `$...$` / `$$...$$`；没有 KaTeX 时退回等宽文本，不会把反斜杠当乱码显示。KaTeX 是本地副本，运行期不连 CDN。

### 电子图书馆

学生端左侧「教材库」是一个电子图书馆：**只收书目与章节元数据，不存教材正文**（正文有版权）。

- **馆藏检索**：按书名 / 作者 / ISBN / 出版社 / 章节 / 简介全字段匹配，支持课程、分类、类型三重筛选
- **我的书架**：想读 / 在读 / 读完三种状态，按组展示，带阅读进度条
- **阅读笔记**：按书 + 章节记录，可删除，仅本人可见
- **借阅**：演示借期 14 天，同一本书不能重复借，逾期在书架顶部告警
- **获取途径**：按「校园网 / CARSI → 出版社官方 → 开放获取 → 馆藏检索」分组给出官方入口

获取途径的来源分四类，能否打开取决于所在学校是否订购：

| 类别 | 平台 |
| --- | --- |
| 校园网 / CARSI | 文泉学堂、可知电子书平台、爱教材（itext）、超星数字图书馆；校外用 CARSI 联邦认证（不需要 VPN） |
| 出版社官方 | 高教书苑、云创数字教材（高教社）、电子工业出版社、机械工业出版社、科学文库、中国人民大学出版社 |
| 开放获取 | Open Textbook Library、OpenStax、LibreTexts、DOAB、维基教科书 |
| 馆藏检索 | 国家图书馆书目检索、豆瓣读书 |

### 开放获取替代教材

14 门课各配了 1–2 本免费正版教材（`category = 开放获取`、`kind = 开放教材`），学生端参考书单与图书馆检索都能看到。

| 课程 | 替代教材 | 授权 |
| --- | --- | --- |
| 高等数学 | OpenStax *Calculus Volume 1*（第 1–3 章） | CC BY-NC-SA |
| 线性代数 | Hefferon *Linear Algebra*（第 1–4 章） | GFDL / CC |
| 概率论 | OpenStax *Introductory Statistics*（第 3 章） | CC BY |
| 大学物理 | OpenStax *University Physics Vol 1*（第 5 / 8 / 9 章） | CC BY |
| 大学化学 | OpenStax *Chemistry 2e*（第 3–4 章） | CC BY |
| 数据结构 | *Open Data Structures* | CC BY |
| 计算机组成原理 | nand2tetris 课程材料 | 免费开放 |
| 操作系统 | *OSTEP* | 免费 PDF |
| 计算机网络 | *Computer Networks: A Systems Approach* | CC BY |
| 程序设计 | Wikibooks *C Programming* | CC BY-SA |
| 大学日语 | Tae Kim 语法指南 | CC BY-NC-SA |
| 学术写作 / 英语 | Purdue OWL | 免费 |
| 人文通识阅读 | ctext.org 古籍全文 | 公版 |

思政与军事两门没有合适的开放教材，明确标注为无开放替代。

### 正版电子版核对

高教书苑、科学文库、文泉学堂都要登录，而且是前端渲染，没有可自动查询的公开接口，因此不做爬取，改为人工核对流程：

```bash
npm run ebook-checklist     # 生成 data/ebook-checklist.csv（23 本书 + 国图检索直链 + 三平台入口）
# 打开 CSV 逐行核对，把「电子版」列填 Y 或 N，备注写平台名
npm run ebook-import -- data/ebook-checklist.csv
```

导回后书目带 `ebook_status`（yes / no / unknown），卡片上显示「有电子版 / 无电子版」标记。

匹配规则在 `src/seed/channels.mjs`：先按出版社命中，再叠加通用平台。**只登记入口，不提供任何正文或绕过授权的下载方式。**

接口：

```
GET  /api/books?q=&course=&category=&kind=   检索
GET  /api/books/:id                          详情（含书架状态、借阅、笔记、阅读入口）
GET  /api/books/shelf                        我的书架
PUT  /api/books/:id/shelf                    加入/更新书架
POST /api/books/:id/notes                    写笔记
POST /api/books/:id/borrow | /return         借阅 / 归还
```

书目数据在 `src/seed/books.mjs`，`npm run seed-books` 可幂等重灌（按「书名 + 版次」更新或插入）。
### AI 命题（按大纲生成同类题）

```bash
npm run generate -- --course calculus --topic "微分中值定理（罗尔、拉格朗日、柯西）" --count 8
npm run generate -- --course probability --topic "条件概率与全概率公式" --count 10
npm run generate -- --course physics --topic "动量守恒" --count 6 --kind open
```

参数：`--count` 数量、`--kind choice|open` 题型、`--difficulty` 难度描述、`--batch` 每批数量、`--publish` 生成后直接发布。

生成后自动做五道校验，不合格直接丢掉并统计原因：题干够长、选项 A-D 齐全、选项不重复、答案在 A-D 内、解析不少于 20 字、与已有题目去重。模型少给时会自动补生成。

产物写进 `data/generated/`，**默认导入成草稿题包**，需在教师端「课程与题包」里发布后才对学生可见。生成题在解析末尾带「—— AI 按大纲生成，未经教师审核」。

### 学生端（手机 / 电脑同一套页面）

- **匿名编号进入**：可生成新编号，也可输入原编号继续。编号和 cookie 都由服务端校验：cookie 带 HMAC 签名（`src/domain/learner-session.mjs`），请求方手改编号会被当成未登录；签名密钥轮换后旧 cookie 失效，页面会明确提示重新输入编号。
- **首次作答不可覆盖**：数据库唯一索引 + 请求前查重，刷新、重试、重复点击都只留一条；订正另存，界面左侧原稿、右侧订正对照。
- **一次只问一个问题**：按题包规则指出可核对的位置（引用学生原句里的词 / 学生写的条件），再给**一个**追问；追问下方有回复框，学生可以就最后一个追问连续往返（服务端按顺序留痕），两级提示按需索取。
- **选择题不会把自由文本当选项**：训练与复测的单选只接受一个选项 id（大小写不敏感，存入时规范化），“A，因为……”这类文本返回 400；选择题复测会把选项下发给前端（不含答案），学生点选后提交。
- **订正后才给答案**：第一次提交时只给追问，不给答案；提交订正后出现「参考答案」（选项内容 / 数值 / 解析），下次练习仍然先自己判断。**复测永远不给答案**。
- **程序题安全解析**：只解析“字段 + 比较符 + 数字”，支持 `and / or / not` 与括号；**不执行任何学生代码**（无 `eval` / `new Function` / `vm`），越界输入返回解释与追问。
- **信息不足**：连续两轮仍未定位时可生成**求助摘要**，由学生自己决定是否交给助教。
- **收藏自查问题**：跨课程调用，但材料与评分标准始终用当前课程的。
- **清除本机草稿**：清掉这台设备记住的匿名编号与未提交草稿；已提交的匿名记录仍在，用原编号可继续。
- **48 小时复测**：服务端按练习结束时刻 + 48 自然小时判定；提前提交记为“提前作答（待核）”，不计达标；首次复测结果锁定，重复提交只作补记。复测页会明确写出“本次是否会把作答交给外部模型”。应测后 24 小时内仍算按时，24–72 小时为**迟测窗口**：照常判分、只标“迟测”，不计入按时达标率分子；超过 72 小时拒绝提交。
- **掌握度**：每个知识点两条进度条——**独立轨**只来自“按时、非提前、非迟测、已锁定”的复测证据；**支架轨**来自训练首答与订正。独立证据不足 3 条时显示“证据不足”，不伪造掌握；页面同时给出“推荐下一题”（优先没做过、掌握度最低的知识点）。
- **错题本＋间隔复习（F2）**：首次答错（或依赖提示才订正）会按知识点进入「复习」；到期后系统换一道**同知识点、没做过**的训练题（优先 `pair_code` 兄弟题），答对拉长间隔（1/3/7/14/30 天），又错回到 1 天；题池耗尽会顺延 7 天并提示教师补题；可暂停/恢复单个知识点，复习作答不计入首答基线。
- **站内提醒（F12）**：复测到期、进入迟测窗口、超过迟测窗口会在「提醒」页出现，可标已读；可在「隐私与同意」关闭非必要提醒。企微/SMTP 通道需服务端显式配置，未配置时不会产生任何外部请求。
- **隐私与同意**：单独页面查看当前同意、撤回、导出自己的 JSON 数据、永久删除自己的数据（删除后编号失效、受试者席位匿名化，只保留不含正文与编号的最小审计）。
- **等效复测卷（F3）**：按匿名编号哈希确定性分配一套卷（试点两科各 3 套），同一学生每次进入拿到同一套；提交后卷号随记录锁定，重复提交只作补记。
- **进度**：区分首次作答、提示后订正、独立复测三种状态。

### 教师端

- 题包**版本管理**：草稿可改、发布后不可变（新建草稿版本再发布）、暂停、回滚；历史记录始终指向对应版本。新建版本会按题号复制知识点标签。
- **逐题签认＋内容哈希**：每题一个内容哈希（含题目正文、评分标准、提示、解析、知识点标签与难度），签认按题落 `signoff_items`；编辑任何内容都会让该题签认失效，界面显示“有效签认 X/Y”。已发布题包不能直接改标签（409），必须新建版本或暂停后重签。
- **发布质量门**：缺选项、选项 id/文本重复、答案越界、题干内容重复、缺评分项等严重问题**阻断发布**；解析过短、未标注知识点、试点课覆盖率不足等给警告。发布时把 `content_hash` 与 `validation_json` 落库并写审计；演示模式允许未签认发布，但会记录 `demoRelease` 警告。
- **盲评**：只显示盲评码与作答内容，锁定前**不返回组别**；英语三项（建议清楚 / 数据准确 / 结论范围）、程序设计两项（全部预置测试通过 / 能解释临界值），锁定后不可改。
- **质量样例**：每科 20 个预留位（8 正确 / 8 典型错误 / 4 信息不足），可一键跑系统判定，结果按台账规则落为“一致 / 错误接受 / 错误否定 / 追问不符 / 待补录 / 类型待核”。
- **结果汇总**：达标率、百分点差值、缺测、待结案、迟测单列；缺测计入分母，全部结案才出达标率。
- **训练卡点**：课程页“训练卡点”按题聚合首答通过/否定、提示率、平均提示与追问轮次、平均耗时（前端计时，仅供参考）、订正率、需关注人数；可下钻到匿名编号，**不暴露训练作答正文**；复习作答不计入首答统计。
- **掌握度与知识点**：课程页“掌握度”按知识点给班级热力图（少于 5 名学生只显示计数）；“知识点”页可新建/改名知识点、给任意题打标签、设难度 1–5，并显示**知识点数/标签覆盖/难度覆盖/综合练习占比**；支持**导出/导入 CSV**（导入只写草稿，覆盖前需勾选），所有改动写审计并触发定向掌握度重算。
- **复习与提醒**：课程页顶部显示复习到期/近期到期/暂停与等题池人数；“提醒通道自检”可验证企微/SMTP 配置是否可用。
- **等效复测卷**：`GET /api/teacher/retest-forms?course=` 可查看每套卷的题目构成。
- **补判重跑**：复核页对 `pending` 复测提供“重跑自动判分”，未同意模型的学生返回 409 且不产生外部请求；已锁定评分幂等返回。
- **导出**：分科 CSV（UTF-8 BOM，Excel 可直接打开，含“迟测窗口截止”、复测卷号）与全量匿名 JSON。

### 助教端

- 受试者名单（每科 24 个席位）、前测分层、分配状态。
- **分层随机分组**：层内随机、组间平衡，**记录随机种子与结果**；助教自己不能锁组，需老师确认后才能锁定，锁定后不可再生成。
- 练习结束时刻、实际复测时刻、缺测原因、提前作答核实；名单会显示“迟测”与迟测窗口截止时间。
- **待办清单**：缺测、提前待核、迟测待评、复习到期汇总；只列匿名编号与原因，不含作答正文。

### 管理端

运行状态、账号与各表行数、模型接口状态、审计日志、在线备份、匿名导出、**AI 调用账**（按用途/按天的 token、延迟、成本估算，不含 prompt 与作答正文）与观测指标（迟测复测、模型降级次数、复习到期、未读提醒）。匿名导出默认不含作答正文；`/api/admin/export?full=1` 才含正文，且会写审计。

## 四、AI 老师、自动判分与抽检

日常流程不需要老师在场：**追问由 AI 生成，判分由 AI 按评分标准做，老师只抽检 10%**。

| 环节 | 谁来做 | 说明 |
| --- | --- | --- |
| 题包（材料、评分标准、两级提示） | 人（一次性） | AI 不自己编材料；这是唯一需要人准备的东西 |
| 逐级追问 | AI | 模型不可用时回退到教师审核过的固定追问，界面会标注 |
| 程序题「全部测试通过」 | 规则 | 用预置输入跑，确定性判定，不交给模型 |
| 程序题「能解释临界值」 | AI | 读学生提交的那一句解释 |
| 英语写作三项 | AI | 按评分标准逐项判 0/1，必须引用学生原句作为依据 |
| 抽检复核 | 人 | 按盲评码确定性抽 10%，老师确认或改判；改判后计入人工判定 |

判分结果落库时带 `source`（`ai` / `mixed` / `human` / `unavailable`）与模型名；**判不了就标 `pending` 转人工，不猜**。抽检比例用 `SPOT_CHECK_PERCENT` 调整。

**同意闸门（隐私硬约束）**：只有学生明确同意“交给外部模型”时，作答才会进入模型；复习侧的复测原先漏了这个检查，现已补上（`autoGrade` 的 `allowModel` 参数）。未同意时只做规则能判的部分，其余标 `pending` 并在判分依据里写明原因，复测页也会提前告知“本次不会发送给外部模型”。此外，模型评分引用的依据必须是学生原文里的子串，编造的依据会被拒绝并重试一次，仍不可核对则转人工。

> 注意：写作达标改由 AI 判定后，试点里那个"15 个百分点"的结论就变成"AI 判分口径下的差异"。要看抽检一致率来判断这个口径是否可信——教师端「复核」页会显示已复核条数。

**启用方式**：只填一个 key 就行。

```bash
# 编辑项目根目录的 .env，把 AI_API_KEY 填上
AI_API_KEY=sk-xxxxxxxx
# 默认已是 https://api.deepseek.com + deepseek-chat，可不动
```

改完重启服务，教师端「系统」页会显示模型名；「复核」页开始出现 `AI 判定` 标签。

**已实测（DeepSeek `deepseek-chat`，2026-11-27）**：

| 场景 | 实测结果 |
| --- | --- |
| 学生提交 `Everyone needs the library to stay open all night.` | 约 0.9–1.4 秒返回，AI 指出 `everyone`、`all night` 超出调查范围，并追问"你写 everyone 时，是想指'所有学生'，还是想指'这 20 名受访学生'？" |
| 英语复测自动判分 | 约 0.9 秒，三项全 1 判 `pass`，逐项给出理由并引用原句 |
| 程序题复测（规则 + AI） | 约 1.2 秒，`k` 由预置用例确定性判定，`l` 由 AI 读解释，`source=mixed` |
| 模型偶发返回结构不全 | 自动重试一次；仍失败则标 `pending` 转人工，不会写入错误结论 |

自动化测试里不联网：`tests/api.test.mjs` 会先把 `AI_*` 置空，再用假 fetch 覆盖模型响应，用来验证判分、抽检、确认与改判的全链路。

## 五、数据与隐私

- 作品默认本地保存草稿；**勾选同意后**才写入试点记录，未同意时可用“本机自查”（计算但不落库）。
- 学生匿名编号的 cookie 由服务端 HMAC 签名，手改编号无法冒用他人记录；`npm run rotate-secrets` 会同时轮换该密钥，学生需重新输入一次编号。
- 教师默认只看汇总；个别作品要经学生生成摘要并自己交给助教。
- 匿名导出不含姓名与联系方式；导出结果带题包版本，可与原记录核对。
- 演示数据与真实数据用 `is_demo` 标记区分，`APP_MODE=demo` 时页面顶部有**常驻演示横幅**。
- 口令用 `scrypt` 加盐散列；登录有按 IP + 账号的限流；会话 12 小时过期。
- 备份/恢复：`npm run backup` / `npm run restore -- <file>`，或管理端“立即备份”。恢复前会自动留一份 `.before-restore`。

## 六、自动化测试

```bash
npm test
```

当前结果：**119 个自动化测试全部通过**（`node --test`，覆盖 `tests/domain.test.mjs`、`tests/api.test.mjs`、`tests/ai-teacher.test.mjs` 与 `tests/frontend.test.mjs`），并配有真实浏览器多视口冒烟验收 `npm run test:ui`。CI 在 GitHub Actions 跑：`npm test` → `node scripts/check-state.mjs` → 起服务跑 `scripts/smoke.mjs`（配置见 `.github/workflows/ci.yml`）。

- `public/app.js` 的 `state.xxx` 引用有静态检查（`scripts/check-state.mjs`），防止再出现“字段没定义导致 `.length` 崩溃”的问题。
- 冒烟脚本用真实 HTTP 走学生、教师、助教、管理端主流程；可用 `SMOKE_PASSWORD` / `SMOKE_ASSISTANT_PASSWORD` / `SMOKE_ADMIN_PASSWORD` 覆盖登录口令。

| 覆盖项 | 位置 |
| --- | --- |
| 比较表达式解析、临界值、空名单、连续比较、类型不匹配、危险输入不执行 | `tests/domain.test.mjs` |
| 程序题用例/名单两种模式，英语接受/否定/追问三类，样例六种结果映射 | `tests/domain.test.mjs` |
| 同种子可复现、组间平衡 | `tests/domain.test.mjs` |
| 48 小时门槛、“提前作答”与按时/迟测/逾期四态 | `tests/domain.test.mjs`、`tests/api.test.mjs` |
| 缺测计入分母、迟测通过单列不计入按时达标率、百分点差值 | `tests/domain.test.mjs` |
| 首次提交幂等（重复提交只有一条） | `tests/api.test.mjs` |
| 题包版本隔离（旧版本只读、历史仍指向原版本、新版本独立） | `tests/api.test.mjs` |
| 角色与课程权限分离（教师跨课、助教越权、未登录） | `tests/api.test.mjs` |
| 盲评锁定前不返回组别、锁定后不可改 | `tests/api.test.mjs` |
| 分组必须由老师确认后才锁定 | `tests/api.test.mjs` |
| 匿名导出不含口令、CSV 可下载 | `tests/api.test.mjs` |
| 学生编号 cookie 签名：篡改编号/签名、旧格式 cookie 一律 401；密钥轮换后旧 cookie 失效（domain + API 两层） | `tests/api.test.mjs`、`tests/domain.test.mjs` |
| 选择题不接受自由文本；复测单选题下发选项（不含答案）且可提交 | `tests/api.test.mjs` |
| 追问可连续两轮回复、按顺序留痕；选择题回理由是反思而不是新选项 | `tests/api.test.mjs` |
| 复测模型同意闸门：未同意时不发外部请求、判分转人工；同意后正常调用 | `tests/domain.test.mjs`、`tests/api.test.mjs` |
| AI 评分依据必须是学生原文子串，编造依据被拒并重试 | `tests/domain.test.mjs` |
| 迟到窗口：迟测只标注不改判、超窗 409、统计/CSV 单列 | `tests/domain.test.mjs`、`tests/api.test.mjs` |
| 训练卡点：指标聚合、缺指标回退、下钻不含正文、权限 | `tests/domain.test.mjs`、`tests/api.test.mjs` |
| 补判重跑：未同意 409 零外部请求、已锁定幂等、不新增评分行 | `tests/api.test.mjs` |
| 知识点派生：标题前缀归一化、噪声回退、复测 rubric 映射 | `tests/domain.test.mjs` |
| 双轨掌握度：支架不推动独立轨、≥3 条独立证据才掌握、改判幂等 | `tests/domain.test.mjs`、`tests/api.test.mjs` |
| 知识点种子幂等、教师改标签权限、版本复制标签、小样本口径、回填幂等、掌握度不泄露答案 | `tests/api.test.mjs` |
| 迟测不进独立轨、旧 `late=0` 时间口径识别、`backfill-late` 幂等、回填只删该题失效事件 | `tests/domain.test.mjs`、`tests/api.test.mjs` |
| 签认/质量门：未签认不能发布（试点）、编辑使签认失效、缺选项/答案越界/内容重复阻断、发布写内容哈希 | `tests/api.test.mjs` |
| 知识点 CSV：解析/覆盖/难度/只写草稿/导出回灌、掌握度定向重算 | `tests/domain.test.mjs`、`tests/api.test.mjs` |
| 同意生命周期：事件留痕、撤回、导出仅本人、删除需确认且清 cookie/数据 | `tests/api.test.mjs` |
| F2 复习：错题建项、到期换题、复习作答更新间隔与日志、统计排除复习作答、暂停 | `tests/api.test.mjs`、`tests/domain.test.mjs` |
| F12 提醒：到期生成、去重、关闭不生成、已读、通道自检 | `tests/api.test.mjs` |
| F3 等效卷：确定性分卷、重复进入固定、提交锁卷号、按卷题产生独立证据 | `tests/api.test.mjs` |
| AI 用量账：token 提取与按用途/按天汇总、成本估算、不含正文 | `tests/api.test.mjs`、`tests/domain.test.mjs` |
| 管理员导出：默认不含正文、`full=1` 写审计、系统观测计数 | `tests/api.test.mjs` |
| 保留期清理：dry-run 不删、`--apply` 只删过期并写审计 | `tests/domain.test.mjs` |

另有一个开发期冒烟脚本，用真实 HTTP 走一遍主流程：

```bash
node scripts/smoke.mjs
# 带上口令可覆盖教师/助教/管理端登录：
#   SMOKE_PASSWORD=... SMOKE_ASSISTANT_PASSWORD=... SMOKE_ADMIN_PASSWORD=... node scripts/smoke.mjs
```

## 七、演示数据（重要）

`npm run seed` 写入的是**开发验证用演示数据**，不是试点结果：

- 英语 24 个席位已分组并带有演示评分：陪练组 8/12 达标、讲评组 6/12 达标，差值 **+16.7 个百分点**（正好是方案里的演算示例）。
- 程序设计 24 个席位只做了分层，**未分组、未训练**，留给助教现场演示分组流程。
- 40 份质量样例由开发阶段编写，`复核人` 为空，界面显示“待教师复核”。
- 演示受试者的 `consent_model` 是 0（没有同意交给外部模型）。按新的同意闸门，演示复测提交后不会自动调模型，会在「复核」页显示 `pending` 并写明原因——这是预期行为，不是故障。想演示 AI 判分，用学生端在首次作答前勾选“开启 AI 模型灵活追问”，或用真实同意流程重新走一遍。
- 掌握度演示数据来自 `npm run seed-kcs` + `npm run backfill-learning`：演示受试者的复测会按 rubric 项生成独立证据，但每个知识点最多 1–3 条，所以状态多为“证据不足”；学生端「掌握度」页和教师端热力图都能看到这些真实口径的数字。
- 本机演示库在补充方案落地后还有：试点两科 **v3 已发布题包**（24 题全标注、100% 难度、3 套等效复测卷、逐题签认）、E-T12/E-C12 两条 **F12 缺测提醒**、E-C12 的 **F2 复习项与 1 条复习日志**。

**这些数字不能当作试点结论**。真实使用前请 `npm run reset && npm run seed`，再按下面的流程由真实教师与助教填写。

## 八、仍需人工完成的事项

| 事项 | 说明 |
| --- | --- |
| 题包签认 | 两科题包目前是**示例**（`requires_signoff = 1`）。任课教师需逐题确认材料、两级提示、讲评、复测题与评分标准，再发布正式版本；发布会被质量门检查，严重问题不能上线 |
| 题包补足 | 试点要求每科 **6 项训练 + ≥1 项复测**；当前英语、程序设计都已按 6+3（三套等效卷）组织，但内容需教师按本班学情替换 |
| 知识点与难度 | 两门试点课的 CSV 在 `src/seed/kcs/`，教师可改后走「新建草稿 → 导入 CSV → 质量门 → 签认 → 发布」 |
| 40 份质量样例核验 | 需教师逐条填写预期、复核实际输出与证据；`复核人` 留空即"待审核" |
| 真实招募与试点 | 每科 24 人、前测分层、48 小时复测、盲评，都需要真实师生参与 |
| 实际结果 | 达标率、差值、缺测、迟测都要在试点后由助教登记，系统只做计算与汇总 |
| 模型服务 | 已在 `.env` 配好 DeepSeek。若要换模型或换学校指定服务，改 `AI_BASE_URL` / `AI_MODEL` / `AI_API_KEY` 即可；密钥在对话里出现过，正式使用前建议轮换 |
| 抽检一致率 | AI 判分是否可信，要用抽检结果说话；试运行后统计「复核」页的改判率，再决定是否扩大 |
| 备份演练 | 要求在测试记录上真实演练一次“从备份恢复”，本项目提供了命令，但演练需要人工执行并留痕 |
| 移动端真机 | 已在 390px 宽度下核对布局；正式发布前仍需在目标机型上实测 |
| 提醒通道 | 站内提醒已可用；企微 webhook / SMTP 需要在真实环境配置并各发一条自检验证 |

## 九、目录结构

```
learning-coach/
├─ src/
│  ├─ server.mjs            启动入口（监听、优雅退出）
│  ├─ app.mjs               路由装配与请求上下文
│  ├─ config.mjs            环境变量与默认值
│  ├─ schema.sql            数据表结构
│  ├─ db.mjs                SQLite 连接、迁移、事务、审计
│  ├─ http.mjs              路由/JSON/静态文件/错误
│  ├─ auth.mjs              scrypt 口令、会话、盲评码
│  ├─ backup.mjs            备份与恢复
│  ├─ domain/
│  │  ├─ expression.mjs     限定比较表达式（自写解析器，不执行代码）
│  │  ├─ english.mjs        英语证据定位规则
│  │  ├─ learner-session.mjs 学生编号 cookie 的签名 / 验签 / 密钥轮换
│  │  ├─ checker.mjs        题包判定入口与样例结果映射
│  │  ├─ coach.mjs          陪练对话（规则 + 可选模型 + 回退）
│  │  ├─ retest.mjs         48 小时门槛 + 按时宽限 + 迟测窗口
│  │  ├─ metrics.mjs        训练卡点指标写入与教师报表聚合
│  │  ├─ mastery.mjs        知识点双轨掌握度（证据、快照、推荐）
│  │  ├─ backfill.mjs       历史指标/掌握度回填（先回填 late）
│  │  ├─ late-backfill.mjs  按当前口径回填历史 attempts.late
│  │  ├─ signoff.mjs        内容哈希、逐题签认状态、发布质量门
│  │  ├─ kcs-import.mjs     知识点/难度 CSV 导入导出与覆盖率
│  │  ├─ packs.mjs          新建草稿版本（复制题目与知识点标签）
│  │  ├─ consent.mjs        同意文本与版本
│  │  ├─ privacy.mjs        个人数据导出/删除/保留期清理
│  │  ├─ review.mjs         F2 错题本与 FSRS 间隔复习
│  │  ├─ retest-forms.mjs   F3 等效复测卷分配
│  │  ├─ notifications.mjs  F12 站内提醒与可选外发通道
│  │  ├─ stats.mjs          达标率 / 百分点 / 缺测与迟测口径
│  │  ├─ groups.mjs         分层随机分组
│  │  ├─ ai-usage.mjs       AI 调用账与成本估算
│  │  └─ time.mjs           时间工具（UTC 存储、本地显示）
│  ├─ routes/               student / student-review / student-notifications / student-privacy / teacher / assistant / admin / auth
│  ├─ seed/                 题包内容、40 份样例、知识点树与派生、初始化逻辑；试点知识点 CSV 在 seed/kcs/
│  └─ scripts/              seed / seed-kcs / backfill-learning / backfill-late / import-kcs / seed-pilot-retest / seed-retest-forms / notify / purge-data / reset / backup / restore
├─ public/                  学生端与教学端（原生 ES 模块，无构建步骤）
│  └─ vendor/katex/         KaTeX 0.16.11（MIT，本地副本，离线渲染公式）
├─ docs/                    方案、题库来源核查、导入模板、任务矩阵
├─ tests/                   自动化测试（85 个）
├─ .github/workflows/       GitHub Actions CI
└─ data/                    运行期数据（不入库）
```

## 十、常见问题

**页面打不开（连接被拒绝）。** 说明本地服务没在运行。在项目目录执行 `npm start`，或双击 `start.cmd`；窗口不能关。应用/编辑器里的文件预览点开 `.cmd` 会失败，那不是文件损坏，`.cmd` 属于可执行脚本、不能内嵌预览——请在资源管理器里双击。

**端口 5178 被占用。** 多半是上一个服务还在跑。找到那个窗口关掉，或改 `.env` 里的 `PORT` 后重启。

**忘记口令。** 先看 `data/demo-credentials.txt`。想换成自己记得住的，用 `npm run passwd -- teacher.english 你的新口令`（不重建数据）；彻底忘了又有哪些账号，直接 `npm run passwd` 会列出来。原始口令只以散列形式存在，无法反推。

**想从头再来。** `npm run reset` 删掉数据库，再 `npm run seed`。

**Node 版本不够。** 报 `node:sqlite` 相关错误时，确认 `node -v` ≥ 22.5。

## 十一、已知限制

1. **匿名编号仍是“半凭证”**：cookie 已由服务端 HMAC 签名，手改 cookie 不能冒用他人记录；但在新设备上直接输入一个**未绑定受试者**的编号仍会进入该记录（这是“用同一编号换机续用”的代价）。绑定受试者的编号必须配合助教发放的激活码。正式试点建议再加一次性口令或学校统一身份。
2. **`node:sqlite` 的特性**：需要 Node ≥ 22.5。开发用单进程，未做多实例并发设计。
3. **规则引擎是保守的**：英语只做“数字 / 范围词 / 建议动作”的可核对定位，不做语法或文采判断；写作是否达标一律交教师。
4. **演示评分是造出来的**：见第七节，界面有横幅，但截图时仍需口头说明。
5. **掌握度的独立轨仍然稀疏**：试点两科各有 3 道复测题组成 3 套等效卷，单个知识点最多 3 条独立证据，多数知识点仍会显示“证据不足”，这是诚实口径而不是故障。支架轨来自训练首答与订正，演示数据里已有回填。
6. **自动派生知识点是启发式的**：408 类课程按章节标题前缀派生效果最好；日语/军事/高数等课程大量题目标题只有“题库/填空计算”，会回退成“综合练习（待教师整理）”。教师可在「知识点」页改名、重打标签。
7. **迟测口径是项目约定**：应测后 24 小时内仍算按时、24–72 小时为迟测；如需更严格，把 `RETEST_ON_TIME_GRACE_HOURS=0`、`RETEST_LATE_HOURS=0` 即回到严格 48 小时。
8. **等效复测卷每套目前 1 题**：表结构支持一题以卷，多题卷留待内容扩充；题池耗尽时 F2 复习会顺延并提示教师补题。
9. **提醒通道默认关闭**：站内提醒可用；企微 webhook / SMTP 已实现但需真实环境配置验证，未配置时不会产生外部请求。
10. **未做**：正式的 TLS 部署、跨设备同步、多语言界面；F5 教师内容工作台（PDF/网页导入、草稿多版本对比）不在本轮范围。

---

如需继续开发，建议的顺序是：教师签认题包 → 补齐 40 份样例的复核证据 → 真机走查 → 小样本试点 → 按台账 T12 决策是否扩样。
