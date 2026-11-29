# 交接说明（给下一个会话）

> 在新对话里发一句：**「读 docs/HANDOFF.md，接着做」**，就能从这份状态继续。

## 一、这是什么

面向大一学生的**多学科学习陪练**：学生带着自己的作业尝试进来，系统按教师确认的规则指出**可核对的具体位置**，一次只问**一个问题**，学生自己订正，48 小时后做一道**无提示新题**测留存。

- 本地地址：`http://127.0.0.1:5178/`（学生端）· `/staff.html`（教师端）
- 仓库：`D:\工作区4\learning-coach`（git，分支 `master`，已推送到 GitHub 私有仓库 `145896-dotcom/learning-coach`）
- 项目文档来源：实施方案 / 执行台账 / 开发提示词 / 智能体场景设计书（在 `D:\Codex\SW\` 下）
- 改进提案：[`docs/创新功能与环境方案-2026-11-29.md`](创新功能与环境方案-2026-11-29.md)（含功能矩阵 CSV 与 DOCX/PDF）。**本环节的第一优先级是它第 4.2 节的 Phase 0。**

## 二、当前状态（2026-11-29 第二轮）

| 项 | 数值 |
| --- | --- |
| 课程 | 17 门 |
| 已发布训练题 | 4063 道 |
| 已发布复测题 | 17 道（其中 7 道单选） |
| 已发布题包 | 17 个 |
| 书目 | 36 本（含 13 本开放获取替代教材） |
| 学习者 | 44 个（演示数据） |
| 测试 | **57 个，全过**（本轮从 50 增加 7 个回归测试） |

### 本轮已完成：Phase 0 的三个 P0

| ID | 修了什么 | 落点 |
| --- | --- | --- |
| P0-1 | 学生编号 cookie 改为 **HMAC 签名**（`编号.签名`）。手改编号/签名、旧格式 cookie 一律 401 `learner_cookie_invalid`，服务端顺手清 cookie；前端回到入口页提示重新输入。密钥优先取 `LEARNER_COOKIE_SECRET`，否则自动生成进 `meta` 表；`npm run rotate-secrets` 会一并轮换 | `src/domain/learner-session.mjs`（新）、`src/app.mjs`、`src/routes/shared.mjs`、`src/routes/student-session.mjs`、`src/scripts/rotate-secrets.mjs` |
| P0-2 | 追问下加**回复框**（连续两轮往返，按顺序留痕；选择题回理由时走“反思”规则，不会被判成没选选项）；**选择题复测下发选项**（不含答案）并按选项控件渲染；训练/复测/订正的选择题**只接受一个选项 id**，自由文本 400 `invalid_choice`，小写自动规范化 | `public/app.js`、`src/routes/student-training.mjs`、`src/routes/student-retest.mjs`、`src/domain/checker.mjs`（`chooseOption`）、`src/domain/coach.mjs` |
| P0-3 | 复测自动判分加**模型同意闸门**：`autoGrade(..., { allowModel })`，未同意时只规则判定、其余 `pending` 转人工，**不产生任何外部请求**；复测页提前写明“本次是否会用外部模型”；审计记录 `retest_autograde`。同时加 **AI 依据引文校验**：evidence 必须是学生原文（或临界值解释）子串，编造依据重试一次后转人工 | `src/domain/scoring.mjs`、`src/ai/grader.mjs`、`src/routes/student-retest.mjs`、`public/app.js` |

附带：README / `.env.example` / `deploy/.env.production.example` / `deploy/DEPLOY.md` 已同步；文档与提案一并入库。

## 三、技术栈与硬约束

| 项 | 值 |
| --- | --- |
| 运行时 | Node.js ≥ 22.5（`node:sqlite`） |
| 依赖 | **零 npm 运行时依赖**，无构建步骤 |
| 服务端 | 原生 `node:http`，入口 `src/server.mjs` |
| 数据库 | SQLite `data/learning-coach.db`（git 忽略），schema 在 `src/schema.sql`，增量迁移在 `src/db.mjs` 的 `ensureColumns` |
| 前端 | 原生 ES 模块，`public/index.html` + `app.js`（学生端）、`staff.html` + `staff.js`（教师端），Obsidian 深色主题 |
| 公式 | KaTeX 0.16.11 本地副本 `public/vendor/katex/`，离线可用 |
| 测试 | `npm test`（node:test） |

**不许破坏的约定**：零依赖、无构建步骤、迁移只能加列、`.env` 与 `data/*.db` 不入库、学生输入永不执行。

## 四、常用命令

```bash
npm start                    # 起服务（127.0.0.1:5178）
npm test                     # 57 个测试
npm run seed                 # 建库 + 演示数据（--force 会清空）
npm run seed-books           # 幂等重灌书目
npm run generate -- --course physics --topic "动量守恒" --count 12 --kind choice --include-existing --publish
npm run import -- data/xxx.json [--publish]
npm run scrape -- --source 408|japanese|...
npm run ebook-checklist      # 生成正版电子版核对表 CSV
npm run ebook-import -- data/ebook-checklist.csv
npm run rotate-secrets       # 轮换后台口令 + 学生编号 cookie 签名密钥（学生需重输编号）
npm run backup / restore     # 数据库备份还原
```

## 五、关键产品决策（别推翻，除非有充分理由）

1. **AI 老师，不用真人**：判分由 AI 完成，教师只抽检 10% 校准；抽检改判率是质量指标。
2. **先规则后模型**：规则能判的（选择/数值/程序）绝不用模型；模型只补追问与开放题判分。
3. **答不出来就标 `pending`，不猜**。
4. **订正后才给参考答案**；**复测永远不给答案**。
5. **一次只问一个问题**。
6. **48 小时复测门槛在服务端**，不在前端。
7. **学生输入永不执行**：`src/domain/expression.mjs` 是手写解析器，禁止 `eval`/`new Function`/`vm`。
8. **受试者编号要激活码**，防冒用；cookie 必须服务端签名。
9. **交给外部模型必须有学生明确同意**（训练与复测都查 `consent_model`）。
10. **教材库只存书目元数据，不存正文**；获取途径只登记正版平台。
11. **不加盗版站**（Z-Library / 淘链客 / 鸠摩搜书等）。这条被要求过 3 次，已明确拒绝；不要再讨论。

## 六、已知问题与待办

**已知问题**
- 演示数据是编的，横幅已标注；演示受试者 `consent_model=0`，复测不会自动调模型，会以 `pending` 进人工复核（预期行为）。
- 抓取题库（408 真题、校内卷）有版权风险，`docs/题库来源.md` 有说明，不建议公开分发。
- 高教书苑/科学文库/文泉学堂是 SPA + 需登录，**无法自动查电子版**，目前走人工核对表。
- `public/app.js` 已 1590+ 行，`src/routes/student-*.mjs` 拆过但仍有耦合。
- 在新设备输入一个**未绑定受试者**的匿名编号仍会进入该记录（半凭证）；绑定受试者的编号必须带激活码。正式试点建议再上一次性口令或学校身份。

**按提案可以接着做（Phase 0 之后的 P1）**
- **P1-1 签认内容哈希＋编辑失效＋发布前质量门**：`teacher.mjs:96-105`、`157-180`、`import.mjs:123-141`（编辑后签认失效；坏题不上线）。工作量 M。
- **P1-2 训练卡点报表＋补判队列＋迟到窗口**：`student-training.mjs:196-212`、`scoring.mjs:68-90`、`retest.mjs`、`stats.mjs:60`（报表可下钻；pending 可重跑；迟测单列）。工作量 M。
- 然后才是提案 4.3 的新功能：知识点双轨掌握度、错题本＋FSRS、教师内容工作台、等效复测题库、学习周报与课堂大屏。

**旧交接里的小功能（仍可做）**
- 按渠道浏览（点“文泉学堂”列出该平台有电子版的书）
- 文献传递请求单（生成 CSV 给图书馆）
- 荐购清单（学生“想读”汇总成采购建议）
- 课程列表分组 + 搜索（已有分类筛选与课程内搜索，可再强化）
- 把 `ebook-checklist.csv` 核对完导回，让卡片显示“有电子版”

## 七、环境与账号

- 后台账号口令在 `data/demo-credentials.txt`（git 忽略）
- DeepSeek Key 在 `.env`（git 忽略），未配置时自动降级为纯规则模式
- `LEARNER_COOKIE_SECRET` 选填；不填就用数据库里的自动密钥。轮换它（或跑 `rotate-secrets`）会让所有学生 cookie 失效，需要重新输入一次编号
- 服务默认只监听 `127.0.0.1`；要局域网访问改 `.env` 的 `HOST=0.0.0.0`

## 八、工作区当前状态

- 最后一次提交：见 `git log -1`（本轮提交含 Phase 0 代码、57 个测试与全部文档）
- 上一轮的 `docs/创新功能与环境方案-2026-11-29.md / .docx / .pdf` 与 `docs/feature-matrix-2026-11-29.csv` 已并入版本库（它们是提案与验收依据，后续按 Phase 推进时直接引用）
- 工作区应保持干净；`data/` 下数据库与备份仍不入库

## 九、新会话怎么开场

```
读 docs/HANDOFF.md，接着做。当前服务在 http://127.0.0.1:5178/。
我想继续 [具体任务，例如：P1-1 签认内容哈希与质量门]。
```

如果只是想继续某件事，把上面替换成具体任务即可。
