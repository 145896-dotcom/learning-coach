# 交接说明（给下一个会话）

> 在新对话里发一句：**「读 docs/HANDOFF.md，接着做」**，就能从这份状态继续。

## 一、这是什么

面向大一学生的**「学生 + AI 老师」线上自学系统**：学生自带任意主流 AI API Key（收录国产/国际/聚合/本地共 22 家平台，AES-256-GCM 加密存储，支持三步配置检验与一键拉取模型列表），先看 3 分钟考点微讲义再带着自己的尝试进题库（或粘贴自己课本里的题开启苏格拉底陪练）；AI 老师一次只问一个问题，卡住时提供 L3 同构例题拆解，订正后解锁解析；完成 2 题自动开启 48 小时无提示留存测验与 Maker-Checker 双重盲测变式补题。

- 本地地址：`http://127.0.0.1:5178/`（学生 AI 学习台）· `/ops.html`（极简系统运维台）· `/staff.html`（传统教师/助教控制台保留兼容）
- 仓库：`D:\工作区4\learning-coach`（git，分支 `master`，已推送到 GitHub 私有仓库 `145896-dotcom/learning-coach`）
- 改进提案：[`docs/创新功能与环境方案-2026-11-29.md`](创新功能与环境方案-2026-11-29.md)（v1.1）
- 本轮执行的方案：[`docs/项目补充方案-2026-11-29.md`](项目补充方案-2026-11-29.md)、[`docs/项目补充方案-一次性执行版-2026-11-29.md`](项目补充方案-一次性执行版-2026-11-29.md)（附 DOCX/PDF 与任务矩阵 CSV）

## 二、当前状态（2026-11-29 深夜，补充方案 WP1–WP5 完成）

| 项 | 数值 |
| --- | --- |
| 课程 / 已发布题包 | 17 / 17 |
| 已发布题目 | 4,063 训练 + 21 复测（试点两科各 3 道复测，组成 3 套等效卷） |
| 知识点 | 67 个（english 8、programming 7，其余 15 门课自动派生） |
| 当前版本题×知识点标注 | 4,127 条（英语、程序设计两门试点课 100% 覆盖、100% 有难度 1–5、综合练习占比 0%） |
| 教材库 | 36 本（含 13 本开放获取替代教材） |
| 学习者 / 受试者 | 46 / 48 |
| 掌握度证据（演示库） | 78 条掌握度快照、88 条证据（独立 + 支架） |
| F2 复习（演示库） | 2 个复习项、1 条复习日志 |
| F12 提醒（演示库） | 2 条站内提醒（E-T12 / E-C12“复测已超过迟测窗口”） |
| 等效复测卷 | 6 套（english EN-A/B/C、programming PG-A/B/C） |
| 签认记录 | 48 条（两门试点课 × 24 题） |
| 测试 | **85 个，全过** |

### 本轮完成内容（按块）

| 块 | 内容 |
| --- | --- |
| A 数据正确性 | 迟测/提前不再产生独立掌握度证据；`npm run backfill-late` 按当前口径幂等回填历史 `attempts.late`；`stats` 修掉 `late=0` 盖住时间口径的 bug；`backfill-learning` 只精确删除“该题已不挂该知识点”的事件，教师改标签会做定向重算并写审计 |
| B 治理与合规 | 题包内容哈希（含知识点标签）、逐题签认 `signoff_items`、发布前质量门（缺选项/选项重复/答案越界/题干内容重复/缺评分项阻断，解析过短、未标注等警告）；已发布题包改标签 409，必须新建版本；发布写 `content_hash`/`validation_json` 与审计。同意事件落 `consent_events`；新增隐私页（查看/撤回/导出 JSON/删除数据）；删除个人数据硬删 + 受试者席位匿名化 + 最小审计；`npm run purge-data` 按 `DATA_RETENTION_DAYS=90` 清理；管理员导出默认不含正文，`?full=1` 含正文且写审计 |
| C 内容质量 | `npm run import-kcs -- <csv> [--new-version] [--replace] [--publish]`（只写草稿，导入即重算掌握度）；教师知识点页显示知识点数/标签覆盖/难度覆盖/综合练习占比，支持导出/导入 CSV；两门试点课各 8/7 个知识点、24 题全部标注并填难度，CSV 在 `src/seed/kcs/` |
| D 学习闭环 | F2 错题本＋简化 FSRS（1/3/7/14/30 天阶梯；错题按知识点聚合，到期换一道没做过的同知识点题，题池耗尽顺延并提示；学生「复习」页可开始/暂停/恢复，复习作答不计入首答基线；教师/助教可见复习到期）。F12 站内提醒（48h 到期、迟测、缺测；去重、可关闭、已读；可选企微 webhook / SMTP，默认关闭；服务启动及每 10 分钟跑一次，`npm run notify` 可手动）。F3 等效复测卷（按匿名编号哈希确定性分卷，3 套/科，提交锁卷号，`attempts.retest_form_id`；复测入口与统计兼容旧单题） |
| E 工程保障 | GitHub Actions CI（测试 + 静态状态检查 + 起服务冒烟）；`/api/health`；AI 调用账 `ai_usage`（用途/模型/token/延迟/成本估算，不含 prompt 与正文，管理端可按用途/按天查看）；管理端系统页增加迟测、模型降级、复习到期、未读提醒等观测指标；`scripts/smoke.mjs` 兼容 17 门课程；新版非 AI 接口 40 次实测 p95 全部 <41ms（目标 <200ms）；文档同步（README、HANDOFF、方案 DOCX/PDF） |

### 关键提交

- `c0b9303` Phase 0 三个 P0（cookie 签名、追问回复框、复测同意闸门）
- `f323d27` P1-2 训练可观测 + 迟测窗口
- `b698098` F1 知识点图谱与双轨掌握度
- `803b3c7` Phase 1-A 文档同步
- `13f1230` 补充方案 WP1–WP5 一次性落地（A 数据、B 治理、C 内容、D 学习闭环、E 工程，85 测试全过）

## 三、技术栈与硬约束

| 项 | 值 |
| --- | --- |
| 运行时 | Node.js ≥ 22.5（`node:sqlite`） |
| 依赖 | **零 npm 运行时依赖**，无构建步骤 |
| 服务端 | 原生 `node:http`，入口 `src/server.mjs` |
| 数据库 | SQLite `data/learning-coach.db`（git 忽略），schema 在 `src/schema.sql`，增量迁移在 `src/db.mjs` 的 `COLUMN_ADDITIONS`（只增列/表，不改 CHECK） |
| 前端 | 原生 ES 模块，`public/index.html` + `app.js`（学生端）、`staff.html` + `staff.js`（教师端），Obsidian 深色主题 |
| 公式 | KaTeX 0.16.11 本地副本 `public/vendor/katex/`，离线可用 |
| 测试 | `npm test`（node:test），当前 **85 个** |

**不许破坏的约定**：零依赖、无构建步骤、迁移只增列/表、`.env` 与 `data/*.db` 不入库、学生输入永不执行、复测不给答案、一次只问一个问题。

## 四、常用命令

```bash
npm start                    # 起服务（127.0.0.1:5178）
npm test                     # 85 个测试
npm run seed                 # 建库 + 演示数据（--force 会清空）
npm run seed-kcs             # 幂等写入知识点与题×知识点（可 --course=english）
npm run backfill-learning    # 幂等回填历史训练指标与掌握度证据（内部先回填 late）
npm run backfill-late        # 按当前口径回填历史复测 attempts.late（--dry-run 可预览）
npm run import-kcs -- src/seed/kcs/english.csv --course=english --replace --publish
npm run seed-pilot-retest    # 试点两科草稿里补齐 EN-R2/R3、PG-R2/R3
npm run seed-retest-forms    # 创建 6 套等效复测卷（要求新版已发布）
npm run notify               # 生成复测到期/迟测/缺测站内提醒（可选外发）
npm run purge-data           # 保留期清理（默认 dry-run，--apply 才删）
npm run seed-books           # 幂等重灌书目
npm run generate -- --course physics --topic "动量守恒" --count 12 --kind choice --include-existing --publish
npm run import -- data/xxx.json [--publish]
npm run scrape -- --source 408|japanese|...
npm run ebook-checklist / ebook-import
npm run rotate-secrets       # 轮换后台口令 + 学生编号 cookie 签名密钥（学生需重输编号）
npm run backup / restore     # 数据库备份还原
```

## 五、关键产品决策（别推翻，除非有充分理由）

1. **AI 老师，不用真人**：判分由 AI 完成，教师只抽检 10% 校准；抽检改判率是质量指标。
2. **先规则后模型**：规则能判的（选择/数值/程序）绝不用模型；模型只补追问与开放题判分。
3. **答不出来就标 `pending`，不猜**。
4. **订正后才给参考答案**；**复测永远不给答案**。
5. **一次只问一个问题**。
6. **48 小时复测门槛在服务端**；应测后 24h 内算按时，24–72h 为迟测（只标注不改判、不进按时率分子），超过 72h 拒绝（409 `retest_window_closed`）。
7. **学生输入永不执行**：`src/domain/expression.mjs` 是手写解析器，禁止 `eval`/`new Function`/`vm`。
8. **受试者编号要激活码**，防冒用；cookie 必须服务端签名。
9. **交给外部模型必须有学生明确同意**（训练与复测都查 `consent_model`）；撤回后立即生效。
10. **掌握度两条轨不能混**：独立轨只吃按时、非提前、非迟测、已锁定的复测证据；训练首答/订正只进支架轨；独立证据 <3 条只显示“证据不足”。
11. **知识点标签属于签认内容**：已发布题包不能直接改标签（必须新建版本或暂停后重签）；任何改动都让对应题的签认失效。
12. **发布质量门严重问题一律阻断**；演示模式允许“未完成逐题签认先发布”，但会把 `demoRelease` 警告写进 `validation_json`。
13. **个人数据可导出、可删除、有保留期**：删除硬删并匿名化受试者席位，只留不含正文/编号的最小审计。
14. **提醒默认只站内**；企微/SMTP 必须由环境变量显式配置，未配置时不会产生任何外部请求。
15. **教材库只存书目元数据，不存正文**；获取途径只登记正版平台。
16. **不加盗版站**（Z-Library / 淘链客 / 鸠摩搜书等）。这条被要求过 3 次，已明确拒绝；不要再讨论。

## 六、已知问题与待办

**已知问题**
- 演示数据是编的，横幅已标注；演示受试者 `consent_model=0`，复测不会自动调模型，会以 `pending` 进人工复核（预期行为）。
- 独立证据仍偏少：试点两科各 3 道复测题组成 3 套卷，单个知识点最多 3 条独立证据，大多数知识点仍会显示“证据不足”；这是诚实口径。
- 自动派生知识点是启发式的：408 类课程按章节标题前缀派生效果最好；日语/军事/历史/高数大量题目标题只有“题库/填空计算”，会回退成“综合练习（待教师整理）”。
- 等效复测卷目前每套 1 道题（结构支持多题）；F3 验收口径是“每门 2–3 套卷”，已满足；多题卷留待内容扩充。
- SMTP 通道实现了 465 隐式 TLS 与基础 AUTH LOGIN，尚未在真实邮箱上验证；企微 webhook 也只做了发送自检。
- 已发布题包不能用“暂停→改标签→回滚”绕过签认：改标签后整包 `signed_off_by` 会被清空，必须重新签认；若想保留旧签认请直接新建版本。
- `public/app.js` 已 2100+ 行；`src/routes/` 已拆但 `teacher.mjs` 仍偏大。
- 抓取题库（408 真题、校内卷）有版权风险，`docs/题库来源.md` 有说明，不建议公开分发。
- 新设备输入“未绑定受试者”的匿名编号仍会进入该记录（半凭证）；绑定受试者的编号必须带激活码。正式试点建议再上一次性口令或学校身份。

**下一步（建议顺序）**
- 真实试点前：用真实教师替换两门试点课内容，走“新建版本 → 导入知识点 CSV → 逐题签认 → 质量门 → 发布”全流程；配置 `AI_*` 与提醒通道并各做一次真实环境验证。
- F5 教师内容工作台（PDF/网页导入、复用检查、草稿多版本对比）尚未做。
- 多题等效卷、复习题池扩充（F2 题池耗尽目前会顺延并提示教师补题）。
- 小功能：按渠道浏览电子书、文献传递请求单、荐购清单、ebook-checklist 核对导回。

## 七、环境与账号

- 后台账号口令在 `data/demo-credentials.txt`（git 忽略）
- DeepSeek Key 在 `.env`（git 忽略），未配置时自动降级为纯规则模式
- `LEARNER_COOKIE_SECRET` 选填；不填就用数据库里的自动密钥。轮换它（或跑 `rotate-secrets`）会让所有学生 cookie 失效，需要重新输入一次编号
- 复测窗口：`RETEST_DELAY_HOURS=48`、`RETEST_ON_TIME_GRACE_HOURS=24`、`RETEST_LATE_HOURS=72`；设后两者为 0 即回到严格 48 小时
- 保留期：`DATA_RETENTION_DAYS=90`；提醒通道：`NOTIFY_WECOM_WEBHOOK` / `NOTIFY_SMTP_*`（默认空=关闭）
- AI 成本估算：`AI_PRICE_IN_PER_M` / `AI_PRICE_OUT_PER_M`（元/百万 token，默认 0 只统计 token）
- 服务默认只监听 `127.0.0.1`；要局域网访问改 `.env` 的 `HOST=0.0.0.0`

## 八、工作区当前状态

- 服务正在 `5178` 端口运行（`node src/server.mjs`，日志 `data/server.log`）；重启时先停旧进程再起
- 最新功能提交：`13f1230 feat: 一次性落地补充方案 WP1–WP5（数据/治理/内容/闭环/工程）`，已推送到 `origin/master`
- 本轮迁移前备份：`data/backups/learning-coach-pre-supplement-2026-11-29T14-34-30-247Z.db`
- 演示库已执行：新版本发布（english/programming v3）→ 知识点 CSV 全量导入 → 6 套复测卷 → `backfill-late` → `backfill-learning`；演示库另有 E-T12/E-C12 的 F12 提醒与 F2 复习项
- 工作区应保持干净；`data/` 下数据库、备份、日志与 `data/upload` 不入库
- 截图证据在 `D:\工作区4\shots\2026-11-29-*.jpg`（学生复习/提醒/隐私、教师签认质量门/知识点覆盖、助教待办、管理端系统与用量）
- 方案 DOCX/PDF 可用 `python -B scripts/build-docx.py <md> <docx> --pdf` 重新生成（Windows 下 LibreOffice headless 转 PDF）

## 九、新会话怎么开场

```
读 docs/HANDOFF.md，接着做。当前服务在 http://127.0.0.1:5178/。
我想继续 [具体任务，例如：真实试点前内容替换 / F5 内容工作台]。
```
