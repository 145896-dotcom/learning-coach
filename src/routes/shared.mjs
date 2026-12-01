import { HttpError } from '../http.mjs';
import { nowIso } from '../db.mjs';

export function parseExercise(row, extra = {}) {
  if (!row) return null;
  const safe = (text, fallback) => {
    try { return JSON.parse(text); } catch { return fallback; }
  };
  return {
    id: row.id,
    code: row.code,
    role: row.role,
    kind: row.kind,
    title: row.title,
    material: row.material,
    question: row.question,
    requirement: row.requirement,
    commentary: row.commentary,
    rubric: safe(row.rubric_json, {}),
    rubric_json: safe(row.rubric_json, {}),
    hints: safe(row.hints_json, {}),
    hints_json: safe(row.hints_json, {}),
    insufficient: safe(row.insufficient_json, {}),
    insufficient_json: safe(row.insufficient_json, {}),
    checker: safe(row.checker_json, {}),
    checker_json: safe(row.checker_json, {}),
    pairCode: row.pair_code,
    sortOrder: row.sort_order,
    packVersionId: row.pack_version_id,
    ...extra,
  };
}

export function loadCourse(db, code) {
  const course = db.prepare('SELECT * FROM courses WHERE code = ?').get(code);
  if (!course) throw new HttpError(404, 'course_not_found', '没有这门课程');
  return course;
}

export function activePack(db, courseCode) {
  return db.prepare(`
    SELECT * FROM pack_versions
    WHERE course_id = ? AND status IN ('published', 'paused')
    ORDER BY version_no DESC LIMIT 1
  `).get(courseCode) || null;
}

export function packExercises(db, versionId) {
  return db.prepare('SELECT * FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id')
    .all(versionId)
    .map((row) => parseExercise(row));
}

export function requireCourseAccess(user, courseCode) {
  if (!user) throw new HttpError(401, 'unauthenticated', '请先登录');
  if (user.role === 'admin' || user.role === 'assistant') return user;
  if (user.role === 'teacher') {
    if (user.courseCode && user.courseCode !== courseCode) {
      throw new HttpError(403, 'forbidden', '只能管理本人负责的课程');
    }
    return user;
  }
  throw new HttpError(403, 'forbidden', '没有该操作权限');
}

/** 本机 cookie 验签失败时，统一给一个能指导用户下一步的错误。 */
export function assertLearnerCookieUsable(ctx) {
  if (ctx.learnerCookieInvalid) {
    throw new HttpError(401, 'learner_cookie_invalid', '本机保存的编号已失效（可能是系统轮换了签名密钥），请重新输入你的匿名编号；留空会生成新的编号。');
  }
}

export function getLearner(ctx, { required = true } = {}) {
  if (ctx.learner) return ctx.learner;
  if (!required) return null;
  assertLearnerCookieUsable(ctx);
  throw new HttpError(401, 'no_learner', '请先输入或生成一个匿名编号');
}

export function appendTurn(db, attemptId, { kind, level = null, observation = '', question = '', source = 'rule', note = null, reasoning = '' }) {
  const content = [observation, question].filter(Boolean).join('\n\n');
  const last = db.prepare('SELECT COALESCE(MAX(turn_no), 0) AS n FROM coach_turns WHERE attempt_id = ?').get(attemptId);
  const turnNo = Number(last.n) + 1;
  const meta = { observation, question, note };
  if (reasoning) meta.reasoning = String(reasoning).slice(0, 4000);
  const createdAt = nowIso();
  const info = db.prepare(`INSERT INTO coach_turns (attempt_id, turn_no, kind, level, content, source, meta_json, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(attemptId, turnNo, kind, level, content, source, JSON.stringify(meta), createdAt);
  return {
    id: Number(info.lastInsertRowid),
    turnNo,
    kind,
    level,
    content,
    observation,
    question,
    reasoning: meta.reasoning || '',
    source,
    note,
    createdAt,
  };
}

export function listTurns(db, attemptId) {
  return db.prepare('SELECT * FROM coach_turns WHERE attempt_id = ? ORDER BY turn_no').all(attemptId)
    .map((row) => {
      let meta = {};
      try { meta = JSON.parse(row.meta_json); } catch { /* ignore */ }
      return {
        id: row.id,
        turnNo: row.turn_no,
        kind: row.kind,
        level: row.level,
        content: row.content,
        source: row.source,
        observation: meta.observation || '',
        question: meta.question || '',
        reasoning: meta.reasoning || '',
        note: meta.note || null,
        createdAt: row.created_at,
      };
    });
}

export function publicLearner(learner, db) {  if (!learner) return null;
  let participant = null;
  if (learner.participant_id) {
    const row = db.prepare('SELECT * FROM participants WHERE id = ?').get(learner.participant_id);
    if (row) participant = { id: row.id, code: row.anon_code, courseId: row.course_id, group: row.group_code, allocation: row.allocation };
  }
  return {
    code: learner.anon_code,
    consentShare: Boolean(learner.consent_share),
    consentModel: Boolean(learner.consent_model),
    consentAt: learner.consent_at,
    hasPin: Boolean(learner.pin_hash),
    participant,
    isDemo: Boolean(learner.is_demo),
  };
}

/**
 * 订正之后才允许下发的参考答案。
 * 训练阶段第一次提交时不给，避免学生一上来就要答案；复测永远不给。
 */
export function revealFor(exercise) {
  const checker = exercise.checker || {};
  const rawExplain = String(checker.explain || '').trim() || String(exercise.commentary || '').trim();
  // 来源、许可、AI 生成标记这些是给老师看的，学生端只留解析正文
  const explain = rawExplain
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      if (!t) return false;
      if (t.startsWith('——')) return false;
      if (/来源[:：]|https?:\/\//.test(t)) return false;
      return true;
    })
    .join('\n')
    .trim();
  if (exercise.kind === 'choice') {
    const picked = (checker.options || []).find((o) => o.id === checker.answer);
    return {
      kind: 'choice',
      answer: checker.answer || '',
      answerText: picked ? picked.text : '',
      explain,
    };
  }
  if (exercise.kind === 'numeric') {
    return {
      kind: 'numeric',
      answer: checker.expected === undefined ? '' : String(checker.expected),
      answerText: checker.unit ? `${checker.expected} ${checker.unit}` : String(checker.expected ?? ''),
      explain,
    };
  }
  return { kind: exercise.kind, answer: '', answerText: '', explain };
}

const VALID_RUBRIC_KEYS = new Set(['k', 'l', 'm']);

export function defaultRubricFor(courseCode) {
  if (courseCode === 'english') {
    return [
      { key: 'k', label: '建议清楚' },
      { key: 'l', label: '数据准确' },
      { key: 'm', label: '结论范围恰当' },
    ];
  }
  return [
    { key: 'k', label: '全部预置测试通过' },
    { key: 'l', label: '能正确解释临界值' },
  ];
}

/** 从题目 rubric_json 提取有效评分项（k/l/m）；缺省时按课程回退默认项 */
export function rubricItemsFor(exercise, courseCode) {
  let rubric = exercise?.rubric || exercise?.rubric_json || null;
  if (typeof rubric === 'string') {
    try { rubric = JSON.parse(rubric); } catch { rubric = null; }
  }
  const items = Array.isArray(rubric?.items)
    ? rubric.items
      .filter((item) => item && VALID_RUBRIC_KEYS.has(item.key) && typeof item.label === 'string' && item.label.trim())
      .map((item) => ({ key: item.key, label: item.label.trim() }))
    : [];
  return items.length > 0 ? items : defaultRubricFor(courseCode);
}

export function courseRetestRubric(db, courseCode) {
  const pack = activePack(db, courseCode);
  if (pack) {
    const ex = db.prepare("SELECT rubric_json FROM exercises WHERE pack_version_id = ? AND role = 'retest' ORDER BY sort_order LIMIT 1").get(pack.id);
    if (ex) return rubricItemsFor(ex, courseCode);
  }
  return defaultRubricFor(courseCode);
}
