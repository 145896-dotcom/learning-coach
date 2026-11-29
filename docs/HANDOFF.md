# 交接说明（给下一个会话）

> 在新对话里发一句：**「读 docs/HANDOFF.md，接着做」**，就能从这份状态继续。

## 一、这是什么

面向大一学生的**多学科学习陪练**：学生带着自己的作业尝试进来，系统按教师确认的规则指出**可核对的具体位置**，一次只问**一个问题**，学生自己订正，48 小时后做一道**无提示新题**测留存。

- 本地地址：`http://127.0.0.1:5178/`（学生端）· `/staff.html`（教师端）
- 仓库：`D:\工作区4\learning-coach`（git，分支 `master`，已推送到 GitHub 私有仓库 `145896-dotcom/learning-coach`）
- 项目文档来源：实施方案 / 执行台账 / 开发提示词 / 智能体场景设计书（在 `D:\Codex\SW\` 下）
- 改进提案：[`docs/创新功能与环境方案-2026-11-29.md`](创新功能与环境方案-2026-11-29.md)（v1.1，第 13 节是 Phase 0／1-A 的完成记录）

## 二、当前状态（2026-11-29 晚间，Phase 1-A 完成）

| 项 | 数值 |
| --- | --- |
| 课程 / 已发布题包 | 17 / 17 |
| 已发布题目 | 4,063 训练 + 17 复测 |
| 知识点 | 64 个（english 7、programming 5，其余 15 门课自动派生 1–8 个） |
| 题×知识点标注 | 11,203 条（当前发布版本 100% 覆盖） |
| 书目 | 36 本（含 13 本开放获取替代教材） |
| 学习者 | 44 个（演示数据） |
| 测试 | **68 个，全过** |
| 掌握度证据（演示库） | 66 条独立 + 18 条支架，75 条掌握度快照 |
| 最新提交 | 最新功能提交 `b698098 feat: F1 知识点图谱与双轨掌握度`；Phase 1-A 文档同步提交紧随其后 |

### 已完成的三轮

| 轮次 | 提交 | 内容 |
| --- | --- | --- |
| Phase 0（3 个 P0） | `c0b9303` | 学生编号 cookie HMAC 签名（伪造/旧格式 401 + 重新进入提示 + 密钥轮换）；追问回复框与两轮往返、选择题复测下发选项、选择题只接受选项 id；复测模型同意闸门 + AI 依据原文子串校验 |
| Phase 1-A ①（P1-2） | `f323d27` | `attempt_metrics` 训练指标与教师「训练卡点」报表（可下钻、不含正文）；`POST /api/teacher/grading/retry` 补判重跑（未同意 409 且零外部请求、已锁定幂等）；复测按时宽限 24h + 迟测窗口 72h（迟测只标注、统计与 CSV 单列、超窗 409） |
| Phase 1-A ②（F1） | `b698098` | 知识点四表、试点手工树 + 自动派生、`npm run seed-kcs`；双轨掌握度（独立轨只吃按时非提前已锁定的复测、按 rubric k/l/m 映射；支架轨吃训练首答与订正；≥3 条独立证据才算掌握；改判幂等重算）；学生「掌握度」页 + 推荐下一题；教师「掌握度」热力图 + 「知识点」标签编辑器；`npm run backfill-learning` 历史回填 |

## 三、技术栈与硬约束

| 项 | 值 |
| --- | --- |
| 运行时 | Node.js ≥ 22.5（`node:sqlite`） |
| 依赖 | **零 npm 运行时依赖**，无构建步骤 |
| 服务端 | 原生 `node:http`，入口 `src/server.mjs` |
| 数据库 | SQLite `data/learning-coach.db`（git 忽略），schema 在 `src/schema.sql`，增量迁移在 `src/db.mjs` 的 `ensureColumns`（只增列/表，不改 CHECK） |
| 前端 | 原生 ES 模块，`public/index.html` + `app.js`（学生端）、`staff.html` + `staff.js`（教师端），Obsidian 深色主题 |
| 公式 | KaTeX 0.16.11 本地副本 `public/vendor/katex/`，离线可用 |
| 测试 | `npm test`（node:test） |

**不许破坏的约定**：零依赖、无构建步骤、迁移只增列/表、`.env` 与 `data/*.db` 不入库、学生输入永不执行。

## 四、常用命令

```bash
npm start                    # 起服务（127.0.0.1:5178）
npm test                     # 68 个测试
npm run seed                 # 建库 + 演示数据（--force 会清空）
npm run seed-kcs             # 幂等写入知识点与题×知识点（可 --course=english）
npm run backfill-learning    # 幂等回填历史训练指标与掌握度证据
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
6. **48 小时复测门槛在服务端**，不在前端；应测后 24h 内算按时，24–72h 为迟测（只标注不改判），超过 72h 拒绝。
7. **学生输入永不执行**：`src/domain/expression.mjs` 是手写解析器，禁止 `eval`/`new Function`/`vm`。
8. **受试者编号要激活码**，防冒用；cookie 必须服务端签名。
9. **交给外部模型必须有学生明确同意**（训练与复测都查 `consent_model`）。
10. **掌握度两条轨不能混**：独立轨只吃按时、非提前、已锁定的复测证据；训练首答/订正只进支架轨；独立证据 <3 条只显示“证据不足”。
11. **教材库只存书目元数据，不存正文**；获取途径只登记正版平台。
12. **不加盗版站**（Z-Library / 淘链客 / 鸠摩搜书等）。这条被要求过 3 次，已明确拒绝；不要再讨论。

## 六、已知问题与待办

**已知问题**
- 演示数据是编的，横幅已标注；演示受试者 `consent_model=0`，复测不会自动调模型，会以 `pending` 进人工复核（预期行为）。
- **独立掌握度证据稀疏**：每科只有 1 道复测题，独立轨每个知识点最多 1 条证据，多数会显示“证据不足”，等 F3 等效复测卷补齐（不伪造证据）。
- **自动派生知识点是启发式的**：408 类课程按章节标题前缀派生效果最好；日语/军事/历史/高数大量题目标题只有“题库/填空计算”，会回退成“综合练习（待教师整理）”。教师可在「知识点」页改名、重打标签。
- 抓取题库（408 真题、校内卷）有版权风险，`docs/题库来源.md` 有说明，不建议公开分发。
- 高教书苑/科学文库/文泉学堂是 SPA + 需登录，**无法自动查电子版**，目前走人工核对表。
- `public/app.js` 已 1700+ 行；`src/routes/` 已拆但 `teacher.mjs` 仍偏大。
- 在新设备输入一个**未绑定受试者**的匿名编号仍会进入该记录（半凭证）；绑定受试者的编号必须带激活码。正式试点建议再上一次性口令或学校身份。

**下一步（按提案顺序）**
- **Phase 1-B：F2 错题本＋FSRS 间隔复习**。设计约束：`attempts.stage` 的 CHECK 不能用“只加列”扩展，计划用 `review_items`/`review_logs` 新表 + `attempts.review_item_id` 加列；到期复习优先选“同知识点下未做过的训练题”（优先 `pair_code` 兄弟题），走现有首答→追问→订正流；题池耗尽时给出明确提示，等 F3 变式题。
- **Phase 2：F3 等效复测卷、F5 教师内容工作台、P1-1 签认内容哈希与发布质量门**。
- 旧交接里的小功能仍可做：按渠道浏览电子书、文献传递请求单、荐购清单、课程列表分组搜索、ebook-checklist 核对导回。

## 七、环境与账号

- 后台账号口令在 `data/demo-credentials.txt`（git 忽略）
- DeepSeek Key 在 `.env`（git 忽略），未配置时自动降级为纯规则模式
- `LEARNER_COOKIE_SECRET` 选填；不填就用数据库里的自动密钥。轮换它（或跑 `rotate-secrets`）会让所有学生 cookie 失效，需要重新输入一次编号
- 复测窗口：`RETEST_DELAY_HOURS=48`、`RETEST_ON_TIME_GRACE_HOURS=24`、`RETEST_LATE_HOURS=72`；设后两者为 0 即回到严格 48 小时
- 服务默认只监听 `127.0.0.1`；要局域网访问改 `.env` 的 `HOST=0.0.0.0`
- 当前服务由会话外启动：`node src/server.mjs`（日志 `data/server.log`）；重启时先停旧进程再起

## 八、工作区当前状态

- 最新功能提交：`b698098 feat: F1 知识点图谱与双轨掌握度`；Phase 1-A 文档同步提交紧随其后（均推送到 `origin/master`）
- 工作区应保持干净；`data/` 下数据库、备份、日志与 `data/upload` 不入库
- 本轮迁移前已备份：`data/backups/learning-coach-2026-11-29T13-23-27-923Z.db`
- 演示库已执行 `seed-kcs` + `backfill-learning`，并有真实口径的掌握度数据

## 九、新会话怎么开场

```
读 docs/HANDOFF.md，接着做。当前服务在 http://127.0.0.1:5178/。
我想继续 [具体任务，例如：Phase 1-B F2 错题本＋FSRS]。
```
