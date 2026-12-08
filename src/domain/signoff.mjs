// 签认与发布质量门：内容哈希、逐题签认状态、发布前校验。
//
// 设计：
// - 每题一个规范化哈希（题目正文字段 + rubric/hints/checker + 知识点标签与难度），
//   知识点标签属于教学内容，一并进哈希；改标签也会让签认失效。
// - 签认按题存 signoff_items；判断“当前是否有效”靠 hash 比对，所以编辑不需要显式删签认。
// - 整包哈希 = 各题哈希按 order 拼接再 sha256，发布时落库，便于审计与回滚比对。

import { createHash } from 'node:crypto';
import { parseCondition } from './expression.mjs';

/** 稳定序列化：对象键排序、数组保持顺序，保证同一内容哈希稳定。 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function safeParse(text, fallback) {
  try { return text === undefined || text === null || text === '' ? fallback : JSON.parse(text); } catch { return fallback; }
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function tagsForExercise(db, exerciseId) {
  return db.prepare(`
    SELECT ek.kp_id, ek.weight, ek.rubric_key, k.code AS kp_code
    FROM exercise_kc ek JOIN knowledge_points k ON k.id = ek.kp_id
    WHERE ek.exercise_id = ?
    ORDER BY ek.kp_id
  `).all(exerciseId).map((row) => ({ kpId: row.kp_id, kpCode: row.kp_code, weight: Number(row.weight) || 0, rubricKey: row.rubric_key || '' }));
}

/** 单题内容哈希（含知识点标签）。 */
export function exerciseContentHash(db, exerciseRow) {
  const payload = {
    code: exerciseRow.code,
    role: exerciseRow.role,
    kind: exerciseRow.kind,
    title: exerciseRow.title,
    material: exerciseRow.material || '',
    question: exerciseRow.question || '',
    requirement: exerciseRow.requirement || '',
    rubric: safeParse(exerciseRow.rubric_json, {}),
    hints: safeParse(exerciseRow.hints_json, {}),
    insufficient: safeParse(exerciseRow.insufficient_json, {}),
    commentary: exerciseRow.commentary || '',
    checker: safeParse(exerciseRow.checker_json, {}),
    pairCode: exerciseRow.pair_code || '',
    sortOrder: Number(exerciseRow.sort_order) || 0,
    tags: tagsForExercise(db, exerciseRow.id),
  };
  return sha256(canonicalJson(payload));
}

/** 整包哈希：题按 sort_order,id 排序后拼接。 */
export function packContentHash(db, packVersionId) {
  const rows = db.prepare('SELECT * FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id').all(packVersionId);
  const hash = createHash('sha256');
  for (const row of rows) hash.update(`${row.id}:${exerciseContentHash(db, row)}\n`);
  return hash.digest('hex');
}

/** 当前签认状态：只有 signoff_items.content_hash 与当前内容哈希一致才算有效签认。 */
export function signoffStatus(db, packVersionId) {
  const rows = db.prepare('SELECT * FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id').all(packVersionId);
  const signoffs = new Map(
    db.prepare('SELECT * FROM signoff_items WHERE pack_version_id = ?').all(packVersionId).map((row) => [row.exercise_id, row]),
  );
  const items = rows.map((row) => {
    const currentHash = exerciseContentHash(db, row);
    const signoff = signoffs.get(row.id) || null;
    const valid = Boolean(signoff && signoff.content_hash === currentHash);
    return {
      exerciseId: row.id,
      code: row.code,
      title: row.title,
      contentHash: currentHash,
      signed: valid,
      signedBy: signoff?.signed_off_by || null,
      signedAt: signoff?.signed_off_at || null,
    };
  });
  return {
    total: items.length,
    signed: items.filter((item) => item.signed).length,
    invalid: items.filter((item) => !item.signed).length,
    items,
    packHash: packContentHash(db, packVersionId),
  };
}

const REQUIRED_FIELDS = ['title', 'question'];

function normalizedQuestion(text) {
  return String(text || '').replace(/\s+/g, '').replace(/[，。！？；、,.!?;:："'“”‘’（）()]/g, '').toLowerCase();
}

function analysisText(row) {
  const checker = safeParse(row.checker_json, {});
  return String(checker.explain || row.commentary || '').trim();
}

/**
 * 发布前质量门。
 * @returns {{ok:boolean, severe:Array, warnings:Array, stats:object}}
 */
export function validatePack(db, packVersionId, { courseCode = null, pilotKcs = false } = {}) {
  const rows = db.prepare('SELECT * FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id').all(packVersionId);
  const severe = [];
  const warnings = [];
  const seenQuestions = new Map();

  let choiceCount = 0;
  let taggedCount = 0;
  let weightedCount = 0;

  for (const row of rows) {
    const label = `${row.code}「${String(row.title || '').slice(0, 24)}」`;
    for (const field of REQUIRED_FIELDS) {
      if (!String(row[field] || '').trim()) severe.push({ code: 'missing_field', message: `${label} 缺少 ${field === 'question' ? '题干' : '标题'}` });
    }
    const checker = safeParse(row.checker_json, {});
    if (row.kind === 'choice') {
      choiceCount += 1;
      const options = Array.isArray(checker.options) ? checker.options : [];
      if (options.length < 2) severe.push({ code: 'options_missing', message: `${label} 是选择题但选项少于 2 个` });
      const ids = options.map((option) => String(option.id));
      const texts = options.map((option) => String(option.text || '').trim());
      if (new Set(ids).size !== ids.length) severe.push({ code: 'options_duplicate_id', message: `${label} 选项 id 重复` });
      if (new Set(texts).size !== texts.length) severe.push({ code: 'options_duplicate_text', message: `${label} 选项内容重复` });
      if (texts.some((text) => !text)) severe.push({ code: 'options_empty', message: `${label} 有空选项` });
      if (!ids.includes(String(checker.answer || ''))) severe.push({ code: 'answer_out_of_range', message: `${label} 答案不在选项内` });
    }
    if (row.kind === 'numeric') {
      const rawExp = checker.expected;
      if (rawExp === undefined || rawExp === null || String(rawExp).trim() === '' || !Number.isFinite(Number(rawExp))) {
        severe.push({ code: 'numeric_expected_missing', message: `${label} 数值题缺少合法的 expected 数值` });
      }
      if (checker.tolerance !== undefined && checker.tolerance !== null && String(checker.tolerance).trim() !== '') {
        const tol = Number(checker.tolerance);
        if (!Number.isFinite(tol) || tol < 0) {
          severe.push({ code: 'numeric_tolerance_invalid', message: `${label} 数值题容差 tolerance 必须为非负数字` });
        }
      }
    }
    if (row.kind === 'program') {
      const fields = checker.fields || (checker.field ? [checker.field] : []);
      if (!fields.length) severe.push({ code: 'program_fields_missing', message: `${label} 程序题缺少 fields` });
      const hasCases = (Array.isArray(checker.cases) && checker.cases.length > 0) || (Array.isArray(checker.lists) && checker.lists.length > 0);
      const expectedExpr = typeof checker.expected === 'string' ? checker.expected.trim() : '';
      if (!hasCases && !expectedExpr) {
        severe.push({ code: 'program_checker_empty', message: `${label} 程序题缺少测试用例或参考条件表达式 expected` });
      } else if (!hasCases && expectedExpr && fields.length) {
        try {
          parseCondition(expectedExpr, { allowedFields: fields });
        } catch (err) {
          severe.push({ code: 'program_expected_invalid', message: `${label} 参考条件表达式无法解析：${err.message}` });
        }
      }
    }
    const rubric = safeParse(row.rubric_json, {});
    const items = Array.isArray(rubric.items) ? rubric.items.filter((item) => item && item.key) : [];
    if (!items.length) severe.push({ code: 'rubric_missing', message: `${label} 缺少评分项` });
    if (analysisText(row).length < 20) {
      warnings.push({ code: 'analysis_short', message: `${label} 解析少于 20 字` });
    }
    const key = normalizedQuestion([row.question, row.material, row.title, ...(checker.options || []).map((option) => option.text)].join('|'));
    if (key) {
      if (seenQuestions.has(key)) severe.push({ code: 'duplicate_question', message: `${label} 与其他题题干重复（${seenQuestions.get(key)}）` });
      else seenQuestions.set(key, row.code);
    }
    const tags = tagsForExercise(db, row.id);
    if (tags.length === 0) {
      warnings.push({ code: 'untagged', message: `${label} 没有知识点标签` });
    } else {
      taggedCount += 1;
      if (tags.some((tag) => tag.weight >= 1 && tag.weight <= 5)) weightedCount += 1;
    }
  }

  const total = rows.length || 1;
  if (pilotKcs && taggedCount < rows.length) {
    severe.push({ code: 'kc_coverage', message: `知识点标注覆盖 ${taggedCount}/${rows.length}，试点课要求 100%` });
  }
  if (pilotKcs && weightedCount / total < 0.9) {
    severe.push({ code: 'kc_difficulty', message: `难度填写覆盖 ${weightedCount}/${rows.length}，试点课要求 ≥90%` });
  }

  return {
    ok: severe.length === 0,
    severe,
    warnings,
    stats: { exercises: rows.length, choice: choiceCount, tagged: taggedCount, weighted: weightedCount, generatedAt: new Date().toISOString() },
  };
}
