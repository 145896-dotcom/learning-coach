// AI 老师核心域：
// 1. 知识点 3 分钟微讲义（AI 生成 + 本地缓存 + 无模型时结构化兜底）
// 2. L3 孪生例题破局（不泄露原题答案，用同构简化例题带学生一步步走通）
// 3. 自主里程碑计时（完成 >= 2 道训练题自动开启 48h 独立复测，不再依赖助教手工登记）
// 4. Maker-Checker 双重盲测验算自动补题（答对一致才入库，防止幻觉废题）
// 5. 学生复测 AI 复议申诉 + 每周 AI 学情诊断书 + 入课摸底诊断

import { config } from '../config.mjs';
import { nowIso, transaction } from '../db.mjs';
import { requestJson, modelStatus } from '../ai/client.mjs';
import { gradeWithAi } from '../ai/grader.mjs';
import { assess } from './checker.mjs';
import { retestGate, rollingRetestGate } from './retest.mjs';
import { recordIndependentEvidence } from './mastery.mjs';
import { unblockReviewItemsForKp } from './review.mjs';
import { rubricItemsFor } from '../routes/shared.mjs';

function safeJson(text, fallback) {
  try { return text ? JSON.parse(text) : fallback; } catch { return fallback; }
}

/* ---------------- 1. 知识点 3 分钟微讲义 ---------------- */

const GUIDE_SYSTEM = `你是大学本科课程的 AI 老师，请为指定知识点编写一份「3 分钟练前微讲义」。
要求：
1. 语言清晰克制，直击核心定义与解题抓手，不废话。
2. 数学公式一律用 LaTeX 包在 $...$ 内。
3. 必须包含 1 道极简示范题（与题库原题不同），展示「思路拆解 → 结论」。
只输出 JSON：
{"summary":"2-3句核心概念精讲","keyPoints":["要点1","要点2","要点3"],"commonPitfalls":["易错点1","易错点2"],"workedExample":{"prompt":"示范例题题干","steps":["第1步...","第2步..."],"conclusion":"结论"}}`;

function buildFallbackGuide(db, kp, courseName) {
  const sampleEx = db.prepare(`
    SELECT e.title, e.question, e.requirement, e.commentary, e.kind
    FROM exercise_kc ek JOIN exercises e ON e.id = ek.exercise_id
    JOIN pack_versions p ON p.id = e.pack_version_id
    WHERE ek.kp_id = ? AND p.status = 'published' AND e.role = 'training'
    ORDER BY e.sort_order, e.id LIMIT 3
  `).all(kp.id);
  const keyPoints = [
    `先圈出题干里决定「${kp.name}」成立的关键限定词、边界条件或已知量`,
    '把题目条件翻译成可核对的表达式或逐条依据，不要凭直觉跳步',
    '写完后反向代入边界值或原文原句自查一遍，确认没有偷换范围',
  ];
  const commonPitfalls = [
    '把「部分/局部成立」扩大成「全部/总是成立」（以偏概全）',
    '忽略等号、开闭区间、正负号或单位换算等临界条件',
  ];
  const sampleTitles = sampleEx.map((e) => e.title).filter(Boolean);
  return {
    summary: `「${kp.name}」是《${courseName}》的核心考点${sampleTitles.length ? `，常见考查形式包括：${sampleTitles.slice(0, 2).join('、')}` : ''}。先理清判定边界，再进题库练习并自己订正。`,
    keyPoints,
    commonPitfalls,
    workedExample: {
      prompt: `思考示例：面对一道考查「${kp.name}」的题目，动手前应先核对哪两件事？`,
      steps: [
        '第一步：标出题干给出的精确范围、数量或已知条件，不脑补未给出的信息。',
        '第二步：用一句话写出你的初步判断，再挑一个边界情形检验它是否仍然成立。',
      ],
      conclusion: '先定边界、再给结论、最后代入反例检验，是最稳的解题节奏。',
    },
  };
}

export async function getOrBuildConceptGuide(db, { kpId, allowModel = false, fetchImpl } = {}) {
  const kp = db.prepare(`
    SELECT k.*, c.name AS course_name FROM knowledge_points k
    JOIN courses c ON c.code = k.course_id WHERE k.id = ?
  `).get(Number(kpId));
  if (!kp) return null;

  const books = db.prepare(`
    SELECT id, title, authors, chapters FROM books
    WHERE (',' || courses || ',') LIKE ? ORDER BY sort_order, id LIMIT 2
  `).all(`%,${kp.course_id},%`);

  const cached = db.prepare('SELECT * FROM concept_guides WHERE kp_id = ?').get(kp.id);
  if (cached && (cached.source === 'ai' || !allowModel || !modelStatus().configured)) {
    return {
      kpId: kp.id,
      courseId: kp.course_id,
      courseName: kp.course_name,
      title: cached.title,
      summary: cached.summary,
      keyPoints: safeJson(cached.key_points_json, []),
      commonPitfalls: safeJson(cached.common_pitfalls_json, []),
      workedExample: safeJson(cached.worked_example_json, {}),
      source: cached.source,
      books,
    };
  }

  let data = null;
  let source = 'rule';
  if (allowModel && modelStatus().configured) {
    try {
      const payload = await requestJson({
        system: GUIDE_SYSTEM,
        user: `课程：《${kp.course_name}》\n知识点：${kp.name}\n请生成 3 分钟练前微讲义 JSON。`,
        timeoutMs: config.ai.timeoutMs,
        fetchImpl,
      });
      if (payload && typeof payload.summary === 'string' && payload.summary.trim()) {
        data = {
          summary: payload.summary.trim().slice(0, 600),
          keyPoints: Array.isArray(payload.keyPoints) ? payload.keyPoints.slice(0, 5).map((s) => String(s).trim()).filter(Boolean) : [],
          commonPitfalls: Array.isArray(payload.commonPitfalls) ? payload.commonPitfalls.slice(0, 4).map((s) => String(s).trim()).filter(Boolean) : [],
          workedExample: payload.workedExample && typeof payload.workedExample === 'object' ? payload.workedExample : {},
        };
        source = 'ai';
      }
    } catch {
      // 模型不可用时回退到本地结构化微讲义
    }
  }
  if (!data) data = buildFallbackGuide(db, kp, kp.course_name);

  const now = nowIso();
  db.prepare(`
    INSERT INTO concept_guides (kp_id, course_id, title, summary, key_points_json, common_pitfalls_json, worked_example_json, source, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(kp_id) DO UPDATE SET
      summary = excluded.summary,
      key_points_json = excluded.key_points_json,
      common_pitfalls_json = excluded.common_pitfalls_json,
      worked_example_json = excluded.worked_example_json,
      source = excluded.source,
      updated_at = excluded.updated_at
  `).run(
    kp.id, kp.course_id, kp.name, data.summary,
    JSON.stringify(data.keyPoints), JSON.stringify(data.commonPitfalls), JSON.stringify(data.workedExample),
    source, now, now,
  );

  return {
    kpId: kp.id,
    courseId: kp.course_id,
    courseName: kp.course_name,
    title: kp.name,
    ...data,
    source,
    books,
  };
}

/* ---------------- 2. L3 孪生例题分步拆解（替代找真人助教） ---------------- */

const WORKED_EXAMPLE_SYSTEM = `你是 AI 老师。学生在做一道练习题时卡住了，请你出一道「结构相同、数字/场景更简单」的孪生示范例题，带着学生一步步拆解思路。
硬性红线：
1. 绝对不能泄露原题的答案、正确选项字母、或直接替学生改写原题。
2. 必须构造一个全新的简单例子来演示解题方法，最后用 1 句迁移提问把学生拉回原题自己订正。
3. 数学公式用 LaTeX 包在 $...$ 里。
只输出 JSON：
{"title":"同构简化例题标题","examplePrompt":"简化例题的题干","steps":["步骤1...","步骤2...","步骤3..."],"takeaway":"核心方法一句话总结","transferQuestion":"回到原题：你现在打算先改哪一处？"}`;

function fallbackWorkedExample(exercise) {
  const templates = {
    program: {
      title: '同构例题：判断「至少 10 分（含 10 分）」',
      examplePrompt: '某活动规定「积分不少于 10 分即可兑换」。如果写成 `points > 10`，当 `points = 10` 时会算出不成立，漏掉了临界值 10。',
      steps: [
        '第 1 步：把中文「不少于 / 至少 / 不超过」先拆成两问：大于还是小于？等于本身算不算？',
        '第 2 步：代入临界值本身（如 `points = 10`）手工验算一次。',
        '第 3 步：确认需要包含临界值后，把 `>` 改为 `>=`（或 `<` 改为 `<=`）。',
      ],
      takeaway: '每次写比较条件，先拿「刚好等于边界值」测试真假。',
      transferQuestion: '回到你的原题：把题目里的临界数值代入你刚才写的条件，结果符合题意吗？',
    },
    english: {
      title: '同构例题：避免「以偏概全」的改写示范',
      examplePrompt: '调查了 10 名同学，有 6 人希望食堂晚间延长 1 小时。原句写「All students want the cafeteria open 24 hours」有两处夸大：All 夸大了人数，24 hours 夸大了时长。',
      steps: [
        '第 1 步：把绝对词（All / Everyone）换成调查中的真实比例（6 of the 10 surveyed students）。',
        '第 2 步：把夸大的范围（24 hours）收回材料给出的具体方案（stay open one hour later）。',
        '第 3 步：补上明确的建议动词（I suggest / recommend...），让句意完整克制。',
      ],
      takeaway: '每个数字和范围词都要能在材料里找到出处。',
      transferQuestion: '回到你的原题：检查你原句里有没有超出调查人数或时间范围的词，先改掉哪一个？',
    },
    numeric: {
      title: '同构例题：数值题三步核对法',
      examplePrompt: '已知匀速运动 $v = 2\\text{ m/s}$、时间 $t = 3\\text{ s}$，求位移 $s$。若误算成 $v / t$，先检查量纲：$\\text{m/s} \\div \\text{s} = \\text{m/s}^2$ 显然不是米。',
      steps: [
        '第 1 步：先列出已知量与目标量，统一成国际单位制（SI）。',
        '第 2 步：写出核心公式并做量纲核对，确认左右单位一致。',
        '第 3 步：代入数值估算数量级，再保留题目要求的小数位。',
      ],
      takeaway: '先核对公式和单位，再算具体数字。',
      transferQuestion: '回到你的原题：你用的公式和已知量单位都对齐了吗？哪一步最容易出偏差？',
    },
    choice: {
      title: '同构例题：选择题「逐项排除」示范',
      examplePrompt: '面对概念辨析单选，不要凭第一印象选「看起来最顺眼」的选项，而是给每个选项找一句题干依据或反例。',
      steps: [
        '第 1 步：圈出题干里的限定条件（如「一定」「错误的是」「在某条件下」）。',
        '第 2 步：先划掉明显与定义矛盾的 2 个干扰项。',
        '第 3 步：在剩下 2 项里对比它们的唯一差别，回到题干逐词核对。',
      ],
      takeaway: '找到干扰项错在哪个词，比记住正确字母更有用。',
      transferQuestion: '回到你的原题：刚才你选的选项里，哪一个词最难从题干里找到直接支撑？',
    },
  };
  return templates[exercise.kind] || templates.choice;
}

export async function generateWorkedExample({ exercise, attempt, turns = [], allowModel = false, fetchImpl } = {}) {
  if (allowModel && modelStatus().configured) {
    try {
      const payload = await requestJson({
        system: WORKED_EXAMPLE_SYSTEM,
        user: [
          `【原题标题】${exercise.title}`,
          `【原题类型】${exercise.kind}`,
          `【原题材料】${String(exercise.material || '').slice(0, 600)}`,
          `【原题问题】${String(exercise.question || '').slice(0, 400)}`,
          `【学生首次尝试】${String(attempt?.body || '').slice(0, 400)}`,
          turns.length ? `【已追问轮数】${turns.length}` : '',
          '请构造一道全新的简化同构例题并分步讲解，严禁泄露原题答案。',
        ].filter(Boolean).join('\n'),
        timeoutMs: config.ai.timeoutMs,
        fetchImpl,
      });
      if (payload && payload.examplePrompt && Array.isArray(payload.steps) && payload.steps.length) {
        return {
          title: String(payload.title || 'AI 老师同构例题拆解').slice(0, 80),
          examplePrompt: String(payload.examplePrompt).slice(0, 600),
          steps: payload.steps.slice(0, 5).map((s) => String(s).trim()).filter(Boolean),
          takeaway: String(payload.takeaway || '').slice(0, 200),
          transferQuestion: String(payload.transferQuestion || '看完这个简化例子，回到原题你打算先改哪一处？').slice(0, 200),
          source: 'ai',
        };
      }
    } catch {
      // 回退到规则同构例题
    }
  }
  return { ...fallbackWorkedExample(exercise), source: 'rule' };
}

/* ---------------- 3. 自主学习里程碑：自动解锁 48h 独立复测 ---------------- */

export const AUTO_MILESTONE_THRESHOLD = 2;

/**
 * 每次训练提交/订正后自动检查：若该学生在本课已完成 >= 2 道不同训练题的首答，
 * 自动记录里程碑时刻，满 48h 后解锁独立复测（完全不需要真人助教手工登记）。
 */
export function recordCourseMilestone(db, { learnerId, courseCode, now = new Date(), threshold = AUTO_MILESTONE_THRESHOLD } = {}) {
  if (!learnerId || !courseCode) return null;
  const distinctCount = db.prepare(`
    SELECT COUNT(DISTINCT exercise_id) AS n FROM attempts
    WHERE learner_id = ? AND course_id = ? AND stage = 'first'
  `).get(learnerId, courseCode)?.n || 0;
  const iso = now.toISOString();
  const existing = db.prepare('SELECT * FROM course_milestones WHERE learner_id = ? AND course_id = ?').get(learnerId, courseCode);

  if (existing?.completed_at) {
    db.prepare('UPDATE course_milestones SET completed_count = ?, updated_at = ? WHERE id = ?')
      .run(distinctCount, iso, existing.id);
    return db.prepare('SELECT * FROM course_milestones WHERE id = ?').get(existing.id);
  }

  const reached = distinctCount >= threshold;
  const completedAt = reached ? iso : null;
  const retestDueAt = reached ? new Date(now.getTime() + config.retestDelayHours * 3600 * 1000).toISOString() : null;

  db.prepare(`
    INSERT INTO course_milestones (learner_id, course_id, completed_count, completed_at, retest_due_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(learner_id, course_id) DO UPDATE SET
      completed_count = excluded.completed_count,
      completed_at = COALESCE(course_milestones.completed_at, excluded.completed_at),
      retest_due_at = COALESCE(course_milestones.retest_due_at, excluded.retest_due_at),
      updated_at = excluded.updated_at
  `).run(learnerId, courseCode, distinctCount, completedAt, retestDueAt, iso);

  return db.prepare('SELECT * FROM course_milestones WHERE learner_id = ? AND course_id = ?').get(learnerId, courseCode);
}

export function getCourseMilestone(db, { learnerId, courseCode }) {
  return db.prepare('SELECT * FROM course_milestones WHERE learner_id = ? AND course_id = ?').get(learnerId, courseCode) || null;
}

/* ---------------- 4. Maker-Checker 双重盲测验算自动补题 ---------------- */

const MAKER_CHOICE_SYSTEM = `你是大学课程的 AI 命题教研员。请针对给定课程与知识点，出一道高质量原创单选题。
要求：题干自足不依赖图；A/B/C/D 四个选项齐全且互不重复；只有唯一正确答案；给出 2-3 句解析。数学公式用 $...$。
只输出 JSON：{"title":"简短标题","material":"题目背景或条件","question":"具体问题","options":[{"id":"A","text":"..."},{"id":"B","text":"..."},{"id":"C","text":"..."},{"id":"D","text":"..."}],"answer":"B","explain":"解析"}`;

const CHECKER_BLIND_SYSTEM = `你是独立的学科审题校验员。请独立解答下面这道单选题，不要猜测命题人意图，只根据学科知识推导。
只输出 JSON：{"answer":"A/B/C/D之一","reason":"简要推导"}`;

function validateMakerChoice(payload) {
  if (!payload || typeof payload !== 'object') return '返回结构不是对象';
  const title = String(payload.title || '').trim();
  const question = String(payload.question || '').trim();
  if (title.length < 2 || question.length < 6) return '标题或题干过短';
  const options = Array.isArray(payload.options) ? payload.options : [];
  if (options.length < 4) return '选项少于 4 个';
  const ids = options.map((o) => String(o?.id || '').trim().toUpperCase());
  const texts = options.map((o) => String(o?.text || '').trim());
  if (new Set(ids).size !== ids.length || new Set(texts).size !== texts.length) return '选项 ID 或内容重复';
  if (texts.some((t) => !t)) return '存在空选项';
  const answer = String(payload.answer || '').trim().toUpperCase();
  if (!ids.includes(answer)) return '答案不在选项内';
  if (String(payload.explain || '').trim().length < 15) return '解析过短';
  return null;
}

/**
 * Maker 出题 → 确定性校验 → Checker 独立盲做验算 → 答案一致才写入已发布题包并挂知识点。
 */
export async function generateVerifiedVariant(db, { courseCode, kpId, allowModel = true, fetchImpl } = {}) {
  const course = db.prepare('SELECT * FROM courses WHERE code = ?').get(courseCode);
  const kp = db.prepare('SELECT * FROM knowledge_points WHERE id = ? AND course_id = ?').get(Number(kpId), courseCode);
  if (!course || !kp) return { ok: false, reason: '课程或知识点不存在' };
  const pack = db.prepare("SELECT * FROM pack_versions WHERE course_id = ? AND status = 'published' ORDER BY version_no DESC LIMIT 1").get(courseCode);
  if (!pack) return { ok: false, reason: '该课程尚无已发布题包' };
  if (config.mode === 'pilot' && pack.requires_signoff) {
    return { ok: false, reason: '当前为严格签认试点模式，暂不支持学生端直接向已签认题包追加自动变式题' };
  }
  const existingAiCount = db.prepare(`
    SELECT COUNT(*) AS n FROM exercises e
    JOIN exercise_kc ek ON ek.exercise_id = e.id
    WHERE e.pack_version_id = ? AND ek.kp_id = ? AND e.code LIKE 'AI-%'
  `).get(pack.id, kp.id)?.n || 0;
  if (existingAiCount >= 20) {
    return { ok: false, reason: '该知识点的自动变式题已达上限（20 道），请先练习现有题池' };
  }

  const log = (verdict, reason, exerciseId = null) => {
    const activeModel = modelStatus().model || config.ai.model || null;
    db.prepare(`
      INSERT INTO ai_generated_log (course_id, kp_id, exercise_id, maker_model, checker_model, verdict, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(courseCode, kp.id, exerciseId, activeModel, activeModel, verdict, reason, nowIso());
  };

  if (!allowModel || !modelStatus().configured) {
    log('skipped', '模型未配置或未开启 AI 命题');
    return { ok: false, reason: '当前未配置 AI 模型，暂无法自动生成变式题' };
  }

  let draft;
  try {
    draft = await requestJson({
      system: MAKER_CHOICE_SYSTEM,
      user: `课程：《${course.name}》\n知识点：${kp.name}\n请出 1 道中等难度原创单选题用于巩固复习。`,
      timeoutMs: config.ai.timeoutMs,
      fetchImpl,
    });
  } catch (error) {
    log('rejected', `Maker 调用失败：${error.message}`);
    return { ok: false, reason: `AI 命题暂时不可用：${error.message}` };
  }

  const structErr = validateMakerChoice(draft);
  if (structErr) {
    log('rejected', `质量门拦截：${structErr}`);
    return { ok: false, reason: `生成的题目未通过质量校验（${structErr}），已丢弃` };
  }

  const makerAnswer = String(draft.answer).trim().toUpperCase();
  const optionsText = draft.options.map((o) => `${String(o.id).toUpperCase()}. ${String(o.text).trim()}`).join('\n');

  let checked;
  try {
    checked = await requestJson({
      system: CHECKER_BLIND_SYSTEM,
      user: `课程：《${course.name}》\n材料：${draft.material || '（无）'}\n问题：${draft.question}\n选项：\n${optionsText}`,
      timeoutMs: config.ai.timeoutMs,
      fetchImpl,
    });
  } catch (error) {
    log('rejected', `Checker 盲测失败：${error.message}`);
    return { ok: false, reason: `独立审题校验失败：${error.message}` };
  }

  const checkerAnswer = String(checked?.answer || '').trim().toUpperCase();
  if (checkerAnswer !== makerAnswer) {
    log('rejected', `盲测验算不一致（Maker=${makerAnswer}, Checker=${checkerAnswer || '空'}）`);
    return { ok: false, reason: '独立审题验算与命题答案不一致，为防错题已自动拦截，请稍后再试' };
  }

  const cleanOptions = draft.options.map((o) => ({ id: String(o.id).trim().toUpperCase(), text: String(o.text).trim() }));
  const checkerJson = JSON.stringify({ kind: 'choice', options: cleanOptions, answer: makerAnswer, explain: String(draft.explain).trim() });
  const rubricJson = JSON.stringify({ items: [{ key: 'k', label: '准确判断并区分干扰项' }], note: 'AI Maker-Checker 双重验算入库' });
  const hintsJson = JSON.stringify({
    level1: { text: `回到知识点「${kp.name}」的核心定义，先排除两个明显不符的选项。`, question: '你觉得最先能排除的是哪一项？' },
    level2: { text: '对比剩下两个选项里的关键限定词，和题干条件逐字核对。', question: '哪个词直接决定了唯一答案？' },
  });

  const cleanTitle = String(draft.title || '')
    .replace(/\[?\s*AI\s*(生成|定制|命题|变式)\s*\]?\s*[:：·\-]?\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim() || `${kp.name} · 练习题`;

  // 用 BEGIN IMMEDIATE 原子事务完成选号、入库、挂知识点与唤醒复习，杜绝并发撞唯一索引 500 或产生孤儿题
  const { exerciseId, code } = transaction(db, (tx) => {
    let seq = (tx.prepare('SELECT COUNT(*) AS n FROM exercises WHERE pack_version_id = ?').get(pack.id)?.n || 0) + 1;
    let nextCode = `AI-${String(seq).padStart(3, '0')}`;
    while (tx.prepare('SELECT 1 FROM exercises WHERE pack_version_id = ? AND code = ?').get(pack.id, nextCode)) {
      seq += 1;
      nextCode = `AI-${String(seq).padStart(3, '0')}`;
    }
    const info = tx.prepare(`
      INSERT INTO exercises (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json, insufficient_json, commentary, checker_json, pair_code, sort_order)
      VALUES (?, ?, 'training', 'choice', ?, ?, ?, '选择一个最符合题意的选项', ?, ?, '{}', ?, ?, '', ?)
    `).run(
      pack.id, nextCode, cleanTitle, String(draft.material || '').trim(),
      String(draft.question).trim(), rubricJson, hintsJson, String(draft.explain).trim(), checkerJson, seq,
    );
    const id = Number(info.lastInsertRowid);
    tx.prepare('INSERT INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, 3, ?)').run(id, kp.id, 'k');
    unblockReviewItemsForKp(tx, { kpId: kp.id });
    log('accepted', `双模型验算一致（${makerAnswer}）`, id);
    return { exerciseId: id, code: nextCode };
  });

  return {
    ok: true,
    exercise: { id: exerciseId, code, title: cleanTitle, kind: 'choice' },
  };
}

/* ---------------- 5. 学生复测 AI 复议申诉 ---------------- */

export async function appealRetestGrade(db, { learnerId, attemptId, reason, allowModel = false, fetchImpl } = {}) {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id = ? AND learner_id = ?').get(Number(attemptId), learnerId);
  if (!attempt || attempt.stage !== 'retest_first') return { ok: false, code: 'not_found', message: '没有这次复测记录' };
  const score = db.prepare('SELECT * FROM scores WHERE attempt_id = ?').get(attempt.id);
  if (!score) return { ok: false, code: 'no_score', message: '暂无判分记录' };
  if (score.review_note && score.review_note.includes('[AI复议]')) {
    return { ok: false, code: 'already_appealed', message: '这次复测已经提交过 AI 复议，每题限申诉一次' };
  }
  const exRow = db.prepare('SELECT * FROM exercises WHERE id = ?').get(attempt.exercise_id);
  if (!exRow) return { ok: false, code: 'exercise_missing', message: '题目不存在' };
  const rawRubric = safeJson(exRow.rubric_json, {});
  const effectiveItems = rubricItemsFor({ rubric: rawRubric }, attempt.course_id);
  const exercise = {
    ...exRow,
    rubric: { ...rawRubric, items: effectiveItems },
    checker: safeJson(exRow.checker_json, {}),
  };

  const note = `[AI复议] 学生申诉：${String(reason || '').trim().slice(0, 200)}`;
  const isObjectiveKind = ['choice', 'numeric', 'program'].includes(exercise.kind);
  // 纯客观题直接由确定性规则复核，杜绝申诉套分
  if (isObjectiveKind && effectiveItems.length <= 1) {
    const check = assess(exercise, attempt.body);
    const verdict = check.verdict === 'accept' ? 'pass' : 'fail';
    const itemKey = effectiveItems[0]?.key || 'k';
    const passedBit = verdict === 'pass' ? 1 : 0;
    const dimCol = ['k', 'l', 'm'].includes(itemKey) ? itemKey : 'k';
    db.prepare(`UPDATE scores SET ${dimCol} = ?, verdict = ?, review_note = ?, reviewed_at = ?, locked_at = COALESCE(locked_at, ?) WHERE attempt_id = ?`)
      .run(passedBit, verdict, `${note}；规则复核：${verdict === 'pass' ? '通过' : '维持原判'}`, nowIso(), nowIso(), attempt.id);
    recordIndependentEvidence(db, attempt.id);
    return { ok: true, verdict, source: 'rule', message: verdict === 'pass' ? '规则复核通过，已更新结果' : '规则复核确认答案与客观条件不符，维持原判' };
  }

  // 复合客观+主观题（如程序题 k 预置测试 + l 临界值解释）：k 始终由确定性规则钉死，AI 仅允许复议主观项
  if (isObjectiveKind && effectiveItems.length > 1) {
    const check = assess(exercise, attempt.body);
    const kBit = check.verdict === 'accept' ? 1 : 0;
    const restItems = effectiveItems.filter((it) => it.key !== 'k');
    if (!allowModel || !modelStatus().configured) {
      const merged = { k: kBit, l: score.l ?? null, m: score.m ?? null };
      const allKnown = effectiveItems.every((it) => merged[it.key] === 0 || merged[it.key] === 1);
      const verdict = kBit === 0 ? 'fail' : (allKnown ? (effectiveItems.every((it) => merged[it.key] === 1) ? 'pass' : 'fail') : score.verdict);
      db.prepare('UPDATE scores SET k = ?, verdict = ?, review_note = ? WHERE attempt_id = ?')
        .run(kBit, verdict, `${note}；当前未配置外部模型，客观项已由规则核对（k=${kBit}）`, attempt.id);
      if (verdict === 'pass' || verdict === 'fail') recordIndependentEvidence(db, attempt.id);
      return { ok: true, verdict, source: 'rule', message: '已记录你的复议说明（客观项已按规则核对，当前未配置 AI 模型）' };
    }
    try {
      const graded = await gradeWithAi({
        exercise,
        rubric: { items: restItems, note: exercise.rubric.note },
        body: exercise.kind === 'program' ? `学生写的条件：${attempt.body}` : attempt.body,
        explanation: attempt.explanation || '',
        appealReason: String(reason || '').slice(0, 400),
        fetchImpl,
      });
      if (graded) {
        const merged = { k: kBit, l: score.l ?? null, m: score.m ?? null };
        for (const it of restItems) {
          if (graded.scores?.[it.key] === 0 || graded.scores?.[it.key] === 1) merged[it.key] = graded.scores[it.key];
        }
        const allPass = effectiveItems.every((it) => merged[it.key] === 1);
        const verdict = allPass ? 'pass' : 'fail';
        db.prepare(`
          UPDATE scores SET k = ?, l = ?, m = ?, verdict = ?, evidence = ?, source = 'mixed',
            review_note = ?, reviewed_at = ?, locked_at = COALESCE(locked_at, ?) WHERE attempt_id = ?
        `).run(
          merged.k, merged.l, merged.m,
          verdict, graded.evidence || score.evidence,
          `${note}；规则锁定客观项(k=${kBit})+AI复议主观项：${verdict === 'pass' ? '通过' : '维持未通过'}`,
          nowIso(), nowIso(), attempt.id,
        );
        recordIndependentEvidence(db, attempt.id);
        return {
          ok: true,
          verdict,
          source: 'mixed',
          message: verdict === 'pass' ? '客观项核对通过且 AI 复议采纳，已更新为达标' : (kBit === 0 ? '客观规则核对未通过（核心答案不符），维持未通过' : 'AI 复议核对主观解释项后维持原判'),
        };
      }
    } catch (error) {
      return { ok: false, code: 'ai_unavailable', message: `AI 复议暂时不可用：${error.message}` };
    }
    return { ok: false, code: 'ai_unavailable', message: 'AI 复议暂未返回结果，请稍后再试' };
  }

  if (!allowModel || !modelStatus().configured) {
    db.prepare('UPDATE scores SET review_note = ? WHERE attempt_id = ?').run(`${note}；当前未配置外部模型，已登记复议说明`, attempt.id);
    return { ok: true, verdict: score.verdict, source: 'rule', message: '已记录你的复议说明（当前未配置 AI 模型，暂维持原判）' };
  }

  try {
    const graded = await gradeWithAi({
      exercise,
      rubric: exercise.rubric,
      body: attempt.body,
      explanation: attempt.explanation || '',
      appealReason: String(reason || '').slice(0, 400),
      fetchImpl,
    });
    if (graded) {
      db.prepare(`
        UPDATE scores SET k = ?, l = ?, m = ?, verdict = ?, evidence = ?, source = 'ai',
          review_note = ?, reviewed_at = ?, locked_at = COALESCE(locked_at, ?) WHERE attempt_id = ?
      `).run(
        graded.scores.k ?? null, graded.scores.l ?? null, graded.scores.m ?? null,
        graded.verdict, graded.evidence || score.evidence,
        `${note}；AI 复议判定：${graded.verdict === 'pass' ? '通过' : '维持未通过'}`,
        nowIso(), nowIso(), attempt.id,
      );
      recordIndependentEvidence(db, attempt.id);
      return { ok: true, verdict: graded.verdict, source: 'ai', message: graded.verdict === 'pass' ? 'AI 复议已采纳并更新为达标' : 'AI 复议结合评分标准与原文核对后，维持原判' };
    }
  } catch (error) {
    return { ok: false, code: 'ai_unavailable', message: `AI 复议暂时不可用：${error.message}` };
  }
  return { ok: false, code: 'ai_unavailable', message: 'AI 复议暂未返回结果，请稍后再试' };
}

/* ---------------- 6. 每周 AI 学情诊断书 & 课程摸底 ---------------- */

export function buildWeeklyReport(db, { learnerId, now = new Date() }) {
  const since = new Date(now.getTime() - 7 * 24 * 3600 * 1000).toISOString();
  const weekAttempts = db.prepare(`
    SELECT stage, COUNT(*) AS n FROM attempts
    WHERE learner_id = ? AND created_at >= ? GROUP BY stage
  `).all(learnerId, since);
  const byStage = Object.fromEntries(weekAttempts.map((r) => [r.stage, r.n]));

  const masteryRows = db.prepare(`
    SELECT m.*, k.name AS kp_name, k.course_id, c.name AS course_name
    FROM mastery m
    JOIN knowledge_points k ON k.id = m.kp_id
    JOIN courses c ON c.code = k.course_id
    WHERE m.learner_id = ?
    ORDER BY m.updated_at DESC
  `).all(learnerId);

  const mastered = masteryRows.filter((r) => r.independently_mastered === 1);
  // 假性掌握预警：支架轨表现好（theta >= 0.3），但独立复测没过或尚未经独立验证
  const illusionWarnings = masteryRows
    .filter((r) => r.scaffold_count >= 2 && r.scaffold_theta >= 0.3 && (r.independent_count === 0 || r.independent_theta < 0))
    .slice(0, 4)
    .map((r) => ({
      kpId: r.kp_id,
      kpName: r.kp_name,
      courseId: r.course_id,
      courseName: r.course_name,
      reason: r.independent_count === 0 ? '练习时表现不错，但还缺 48h 无提示独立复测验证' : '有提示时能做对，独立复测出现回落，建议回看微讲义再练变式',
    }));

  const weakKps = masteryRows
    .filter((r) => r.scaffold_theta < 0 || (r.independent_count > 0 && r.independent_theta < 0))
    .sort((a, b) => (a.independent_theta + a.scaffold_theta) - (b.independent_theta + b.scaffold_theta))
    .slice(0, 4)
    .map((r) => ({ kpId: r.kp_id, kpName: r.kp_name, courseId: r.course_id, courseName: r.course_name }));

  const firstCount = byStage.first || 0;
  const corrCount = byStage.correction || 0;
  const retestCount = byStage.retest_first || 0;

  let overconfidentMistakes = [];
  try {
    overconfidentMistakes = db.prepare(`
      SELECT a.id AS attempt_id, a.exercise_id, a.course_id, e.code, e.title, c.name AS course_name, a.created_at
      FROM attempts a
      JOIN attempt_metrics am ON am.attempt_id = a.id
      JOIN exercises e ON e.id = a.exercise_id
      JOIN courses c ON c.code = a.course_id
      WHERE a.learner_id = ? AND a.stage = 'first' AND a.confidence = 'sure' AND am.verdict = 'deny'
      ORDER BY a.id DESC LIMIT 4
    `).all(learnerId).map((r) => ({
      attemptId: r.attempt_id,
      exerciseId: r.exercise_id,
      courseId: r.course_id,
      courseName: r.course_name,
      code: r.code,
      title: r.title,
      createdAt: r.created_at,
    }));
  } catch { /* 老库兼容 */ }

  let advice = '先选一门正在学的课程，看 3 分钟微讲义再做 2 道训练题，系统会自动为你安排 48 小时留存测评。';
  if (overconfidentMistakes.length > 0) {
    advice = `检测到 ${overconfidentMistakes.length} 道「笃定却答错」的高自信盲区题（如《${overconfidentMistakes[0].courseName}》${overconfidentMistakes[0].code}），已优先推入今日复习，建议立刻复盘纠偏。`;
  } else if (illusionWarnings.length > 0) {
    advice = `本周在「${illusionWarnings[0].kpName}」上存在「假性掌握」风险（练时顺手、独立留存待检验），建议按时完成 48h 无提示测验。`;
  } else if (weakKps.length > 0) {
    advice = `本周最值得攻克的薄弱点是《${weakKps[0].courseName}》的「${weakKps[0].kpName}」，建议先读微讲义再刷 2 道同考点题。`;
  } else if (firstCount > 0) {
    advice = `本周已完成 ${firstCount} 道训练与 ${corrCount} 次自主订正，保持每天 15 分钟节奏即可稳步点亮独立掌握。`;
  }

  const ERROR_TAG_LABELS = {
    scope_missed: '审题漏限定词',
    concept_confused: '概念公式记混',
    boundary_missed: '临界值漏检',
    calc_typo: '计算或拼写笔误',
  };
  const since30 = new Date(now.getTime() - 30 * 24 * 3600 * 1000).toISOString();
  let errorBreakdown = [];
  try {
    errorBreakdown = db.prepare(`
      SELECT error_tag AS tag, COUNT(*) AS count
      FROM attempts
      WHERE learner_id = ? AND stage = 'correction' AND error_tag != '' AND created_at >= ?
      GROUP BY error_tag ORDER BY count DESC LIMIT 4
    `).all(learnerId, since30).map((r) => ({
      tag: r.tag,
      label: ERROR_TAG_LABELS[r.tag] || r.tag,
      count: Number(r.count) || 0,
    }));
  } catch { /* 老库兼容 */ }

  // 跨全部 17 门课汇总复测待办（区分试点受试者与自学者，且跨题包版本按题号去重）
  const retestAlerts = [];
  try {
    const learnerRow = db.prepare('SELECT participant_id FROM learners WHERE id = ?').get(learnerId);
    const boundParticipant = learnerRow?.participant_id
      ? db.prepare('SELECT id, course_id FROM participants WHERE id = ?').get(learnerRow.participant_id)
      : null;
    if (boundParticipant) {
      const donePilotRetest = db.prepare(`
        SELECT 1 AS ok FROM attempts WHERE learner_id = ? AND course_id = ? AND stage = 'retest_first' LIMIT 1
      `).get(learnerId, boundParticipant.course_id);
      if (!donePilotRetest) {
        const session = db.prepare('SELECT training_end_at FROM pilot_sessions WHERE participant_id = ?').get(boundParticipant.id);
        if (session?.training_end_at) {
          const gate = retestGate({ trainingEndAt: session.training_end_at, now });
          if (gate.dueAt && !gate.expired) {
            const cRow = db.prepare('SELECT name FROM courses WHERE code = ?').get(boundParticipant.course_id);
            retestAlerts.push({
              courseCode: boundParticipant.course_id,
              courseName: cRow?.name || boundParticipant.course_id,
              open: Boolean(gate.open),
              inLateWindow: Boolean(gate.inLateWindow),
              dueAt: gate.dueAt,
              onTimeUntil: gate.onTimeUntil || null,
              lateUntil: gate.lateUntil || null,
            });
          }
        }
      }
    }
    const msRows = db.prepare(`
      SELECT cm.course_id, cm.completed_at, c.name AS course_name
      FROM course_milestones cm
      JOIN courses c ON c.code = cm.course_id
      WHERE cm.learner_id = ? AND cm.completed_at IS NOT NULL
    `).all(learnerId);
    for (const ms of msRows) {
      // 试点受试者所属课程只走上方单一正式复测口径，绝不推送滚动复测提醒
      if (boundParticipant && ms.course_id === boundParticipant.course_id) continue;
      const lastRetest = db.prepare(`
        SELECT created_at FROM attempts
        WHERE learner_id = ? AND course_id = ? AND stage = 'retest_first'
        ORDER BY id DESC LIMIT 1
      `).get(learnerId, ms.course_id);
      const baseTime = lastRetest ? lastRetest.created_at : ms.completed_at;
      const gate = rollingRetestGate(baseTime, now);
      if (!gate.dueAt || gate.expired) continue;
      if (lastRetest) {
        // 已有复测记录时，按 (exercise_id OR code) 跨题包版本确认还有未考复测题才提醒下一轮
        const pack = db.prepare("SELECT id FROM pack_versions WHERE course_id = ? AND status = 'published' ORDER BY version_no DESC LIMIT 1").get(ms.course_id);
        const remaining = pack ? db.prepare(`
          SELECT COUNT(*) AS n FROM exercises e
          WHERE e.pack_version_id = ? AND e.role = 'retest'
            AND NOT EXISTS (
              SELECT 1 FROM attempts a
              JOIN exercises ae ON ae.id = a.exercise_id
              WHERE a.learner_id = ? AND a.course_id = ? AND a.stage = 'retest_first'
                AND (a.exercise_id = e.id OR ae.code = e.code)
            )
        `).get(pack.id, learnerId, ms.course_id).n : 0;
        if (!remaining) continue;
      }
      retestAlerts.push({
        courseCode: ms.course_id,
        courseName: ms.course_name,
        open: Boolean(gate.open),
        inLateWindow: Boolean(gate.inLateWindow),
        dueAt: gate.dueAt,
        onTimeUntil: gate.onTimeUntil || null,
        lateUntil: gate.lateUntil || null,
      });
    }
    retestAlerts.sort((a, b) => Number(b.open) - Number(a.open) || String(a.dueAt).localeCompare(String(b.dueAt)));
  } catch { /* ignore */ }

  return {
    generatedAt: now.toISOString(),
    periodDays: 7,
    stats: { firstAttempts: firstCount, corrections: corrCount, retests: retestCount, totalMastered: mastered.length },
    illusionWarnings,
    overconfidentMistakes,
    weakKps,
    errorBreakdown,
    retestAlerts,
    advice,
  };
}

export function buildCourseDiagnostic(db, { learnerId, courseCode }) {
  const kps = db.prepare('SELECT id, code, name FROM knowledge_points WHERE course_id = ? ORDER BY sort_order, id').all(courseCode);
  const milestone = getCourseMilestone(db, { learnerId, courseCode });
  const gate = milestone?.completed_at ? retestGate({ trainingEndAt: milestone.completed_at }) : null;
  const exercises = [];
  for (const kp of kps.slice(0, 4)) {
    const ex = db.prepare(`
      SELECT e.id, e.code, e.title, e.kind FROM exercise_kc ek
      JOIN exercises e ON e.id = ek.exercise_id
      JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE ek.kp_id = ? AND p.status = 'published' AND e.role = 'training'
        AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.learner_id = ? AND a.exercise_id = e.id AND a.stage = 'first')
      ORDER BY e.sort_order, e.id LIMIT 1
    `).get(kp.id, learnerId);
    if (ex) exercises.push({ ...ex, kpId: kp.id, kpName: kp.name });
  }
  return {
    courseCode,
    kps: kps.map((k) => ({ id: k.id, code: k.code, name: k.name })),
    milestone: milestone ? {
      completedCount: milestone.completed_count,
      threshold: AUTO_MILESTONE_THRESHOLD,
      completedAt: milestone.completed_at,
      retestDueAt: milestone.retest_due_at,
      retestOpen: Boolean(gate?.open),
    } : { completedCount: 0, threshold: AUTO_MILESTONE_THRESHOLD, completedAt: null, retestDueAt: null, retestOpen: false },
    diagnosticExercises: exercises,
  };
}

/* ---------------- 6. 费曼反讲微挑战（Student-Teaches-AI） ---------------- */

const FEYNMAN_SYSTEM = `你是大学生的同桌，带着一个典型但看起来“挺有道理”的错误直觉来向学生请教这道题涉及的概念。
规则：
1. 绝对不要直接说出原题的正确选项或最终答案。
2. 用 1–2 句话陈述一个新生最容易掉进去的思维误区（例如漏掉等号临界值、把局部样本扩大成全体、混淆速度与速率、误解条件概率分母等）。
3. 提出 1 个简短反问，请学生用自己的话反驳你并讲懂核心原因。
只输出 JSON：{"misconception":"迷糊同桌的典型错误直觉（1-2句）","challengeQuestion":"请学生反驳纠偏的问题（1句）"}`;

export async function generateFeynmanChallenge({ exercise, attempt, allowModel = false, fetchImpl } = {}) {
  const title = exercise?.title || '这道题';
  const kind = exercise?.kind || 'open';
  const mat = String(exercise?.material || '').slice(0, 400);

  if (allowModel && modelStatus().configured) {
    try {
      const payload = await requestJson({
        system: FEYNMAN_SYSTEM,
        user: `题目：${title}\n题面：${mat}\n学生已写尝试：${String(attempt?.body || '').slice(0, 200)}\n请生成一个费曼反讲误区提问 JSON。`,
        timeoutMs: config.ai.timeoutMs,
        fetchImpl,
      });
      if (payload && typeof payload.misconception === 'string' && typeof payload.challengeQuestion === 'string') {
        return {
          misconception: payload.misconception.trim().slice(0, 400),
          challengeQuestion: payload.challengeQuestion.trim().slice(0, 240),
          source: 'ai',
        };
      }
    } catch { /* fallback */ }
  }

  const ruleMap = {
    program: {
      misconception: '迷糊同桌说：“写边界条件时，我觉得 `>` 和 `>=` 也就差一个数，大多数测试数据都能跑通，没必要专门测临界值和空数组吧？”',
      challengeQuestion: '如果你当小老师，怎么用 1 个具体的临界反例说服他必须严格区分等号或空集？',
    },
    english: {
      misconception: '迷糊同桌说：“既然调查里超过一半同学同意延长开放，那我直接写 Everyone wants the library open all night 更有说服力，不算夸大吧？”',
      challengeQuestion: '请用 1–2 句话指出他这句话里哪两处超出了原始调查数据的边界？',
    },
    numeric: {
      misconception: '迷糊同桌说：“只要把题里给的数字直接代进最熟的公式算出来就行，方向、正负号和单位换算大概差不多就够了。”',
      challengeQuestion: '结合「' + title + '」，怎么用一句话讲清楚忽略方向、符号或临界定义为什么会导致结果本质出错？',
    },
  };
  const fallback = ruleMap[kind] || {
    misconception: `迷糊同桌说：“关于「${title}」，我觉得只要记住一个表面结论就行，题干里那些限定条件或前提假设其实不影响判断。”`,
    challengeQuestion: '如果由你给他讲懂这道题，哪一个前提条件或反例最能一针见血地纠正他的误区？',
  };
  return { ...fallback, source: 'rule' };
}

/* ---------------- 7. 公式与多步推导「分步拆空微支架」（零剧透） ---------------- */

export function checkStepSetup({ exercise, stepText } = {}) {
  const text = String(stepText || '').trim();
  if (!text) return { ok: false, status: 'empty', feedback: '请先写下你的第一步列式、量纲或关键判断思路。' };
  const checker = exercise?.checker || {};
  const kind = exercise?.kind || 'open';
  const mat = `${exercise?.material || ''} ${exercise?.question || ''} ${exercise?.requirement || ''}`;

  if (kind === 'numeric') {
    const expectedUnit = String(checker.unit || '').trim();
    const hasFormulaOrNum = /[=+\-*/^\\]|\\frac|\\int|\\lim|\d/.test(text);
    if (!hasFormulaOrNum) {
      return { ok: true, status: 'refine', feedback: '建议先写出你打算使用的核心公式或代入的已知量（如位移、时间、质量等），再检查量纲。' };
    }
    if (expectedUnit) {
      const unitAliases = {
        'm/s': /m\/s|米\/秒|m\s*\*\s*s\^-1|m·s/i,
        'm/s^2': /m\/s\^?2|米\/秒/i,
        'J': /\bJ\b|焦|N·m/i,
        'V': /\bV\b|伏/i,
        'N': /\bN\b|牛/i,
        'mol/L': /mol\/L|mol·L/i,
        '%': /%|百分/i,
      };
      const pattern = unitAliases[expectedUnit] || new RegExp(expectedUnit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      if (!pattern.test(text)) {
        return {
          ok: true,
          status: 'check_unit',
          feedback: `列式方向已记录！提醒核对量纲：本题最终目标单位为「${expectedUnit}」，请确认各已知量已换算到同一单位制且正负方向一致。`,
        };
      }
    }
    return {
      ok: true,
      status: 'aligned',
      feedback: '第一步列式与单位制方向看起来合理！请继续化简并代入已知条件算出最终数值（本核对不会提前透露答案）。',
    };
  }

  if (kind === 'program') {
    const fields = Array.isArray(checker.fields) && checker.fields.length ? checker.fields : (checker.field ? [checker.field] : []);
    const missing = fields.filter((f) => !new RegExp(`\\b${String(f).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text));
    if (missing.length) {
      return {
        ok: true,
        status: 'missing_var',
        feedback: `变量名检查：题干要求的判断变量包含 ${missing.map((m) => `\`${m}\``).join('、')}，你当前的第一步式子里还没有出现。`,
      };
    }
    if (!/(<=|>=|==|!=|<|>)/.test(text)) {
      return { ok: true, status: 'refine', feedback: '已包含目标变量，下一步请明确写出比较运算符（如 `<`、`<=`、`>=`）并特别核对临界等号是否包含。' };
    }
    return { ok: true, status: 'aligned', feedback: '变量名与比较结构已对齐！请用临界值和临界值 ±1 各手算一遍，确认等号边界无误后再提交。' };
  }

  const needsTwoParts = /两条|两项|分别|一方面|不仅/.test(mat);
  if (needsTwoParts && text.length < 18) {
    return { ok: true, status: 'refine', feedback: '审题提醒：本题要求包含多个要点（如“有依据的判断”与“待查证的判断”），目前第一步偏短，建议把两部分框架先列齐。' };
  }
  return {
    ok: true,
    status: 'aligned',
    feedback: '思路框架清晰！提交前再回头核对一遍题干里的限定词（如时间、范围、主语或前提条件），防止过度推断。',
  };
}
