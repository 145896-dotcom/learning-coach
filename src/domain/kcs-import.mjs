// 知识点/困难度批量导入导出（CSV，零依赖；Excel 另存 CSV 即可）。
//
// CSV 列：course,exercise_code,kp_code,kp_name,weight,rubric_key
// - 默认只补空缺（已有标签的题整题跳过，保护教师手工标注）
// - replace=true 覆盖该题包的全部标签
// - 只允许写入草稿版本；发布/暂停版本由调用方先新建版本（CLI 可用 --new-version）

import { nowIso } from '../db.mjs';
import { latestPackVersion } from './packs.mjs';
import { syncExerciseKcEvidence } from './mastery.mjs';
import { PILOT_KNOWLEDGE } from '../seed/knowledge-points.mjs';

export function parseCsv(text) {
  const rows = [];
  let field = '';
  let row = [];
  let inQuotes = false;
  const input = String(text || '');
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      continue;
    }
    field += ch;
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

function recordsFromCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) return { header: [], records: [] };
  const header = rows[0].map((cell) => cell.trim().toLowerCase());
  const required = ['course', 'exercise_code', 'kp_code', 'kp_name'];
  for (const key of required) {
    if (!header.includes(key)) throw new Error(`CSV 缺少列：${key}（需要 ${required.join(', ')} + weight/rubric_key 可选）`);
  }
  const records = rows.slice(1).map((cells) => {
    const record = {};
    header.forEach((key, index) => { record[key] = String(cells[index] ?? '').trim(); });
    return record;
  });
  return { header, records };
}

function fallbackKpCodes(courseCode) {
  const pilot = PILOT_KNOWLEDGE[courseCode];
  const codes = new Set();
  if (pilot?.fallbackKp) codes.add(pilot.fallbackKp);
  return codes;
}

/** 计算题包的知识点/难度覆盖情况（教师看板与质量门共用）。 */
export function knowledgeCoverage(db, courseCode, packId = null) {
  const pack = packId
    ? db.prepare('SELECT * FROM pack_versions WHERE id = ?').get(packId)
    : latestPackVersion(db, courseCode);
  if (!pack) return { available: false, reason: '没有题包版本', kpCount: 0, total: 0, tagged: 0, weighted: 0, untagged: 0, fallback: 0 };
  const exercises = db.prepare('SELECT id, code, role FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id').all(pack.id);
  const tagRows = db.prepare(`
    SELECT ek.exercise_id, ek.weight, k.code AS kp_code, k.name AS kp_name, k.source
    FROM exercise_kc ek JOIN knowledge_points k ON k.id = ek.kp_id
    WHERE k.course_id = ? AND ek.exercise_id IN (SELECT id FROM exercises WHERE pack_version_id = ?)
  `).all(courseCode, pack.id);
  const byExercise = new Map();
  for (const row of tagRows) {
    if (!byExercise.has(row.exercise_id)) byExercise.set(row.exercise_id, []);
    byExercise.get(row.exercise_id).push(row);
  }
  const fallbackCodes = fallbackKpCodes(courseCode);
  const isFallback = (tag) => fallbackCodes.has(tag.kp_code) || /综合练习/.test(tag.kp_name);
  let tagged = 0;
  let weighted = 0;
  let fallback = 0;
  for (const exercise of exercises) {
    const tags = byExercise.get(exercise.id) || [];
    if (tags.length) {
      tagged += 1;
      if (tags.some((tag) => Number(tag.weight) >= 1 && Number(tag.weight) <= 5)) weighted += 1;
      if (tags.every(isFallback)) fallback += 1;
    }
  }
  const kpCount = db.prepare('SELECT COUNT(*) AS n FROM knowledge_points WHERE course_id = ?').get(courseCode).n;
  const total = exercises.length;
  return {
    available: true,
    packId: pack.id,
    packStatus: pack.status,
    versionNo: pack.version_no,
    kpCount,
    total,
    tagged,
    weighted,
    untagged: total - tagged,
    fallback,
    tagRatio: total ? Math.round((tagged / total) * 1000) / 1000 : 0,
    difficultyRatio: total ? Math.round((weighted / total) * 1000) / 1000 : 0,
    fallbackRatio: total ? Math.round((fallback / total) * 1000) / 1000 : 0,
  };
}

/**
 * 应用 CSV 到题包（默认最新版本）。
 * @returns {{packId:number, rows:number, kps:number, tagsWritten:number, skippedExercises:number, errors:Array, coverage:object}}
 */
export function applyKcsCsv(db, { course, csv, replace = false, packId = null, actor = null } = {}) {
  const courseCode = String(course || '').trim();
  const courseRow = db.prepare('SELECT * FROM courses WHERE code = ?').get(courseCode);
  if (!courseRow) throw new Error(`没有这门课程：${courseCode}`);
  const pack = packId
    ? db.prepare('SELECT * FROM pack_versions WHERE id = ?').get(packId)
    : latestPackVersion(db, courseCode);
  if (!pack) throw new Error('这门课还没有题包版本');
  if (pack.status !== 'draft') throw new Error(`只能写入草稿版本（当前是 ${pack.status}）；请先新建版本`);
  const { records } = recordsFromCsv(csv);
  const rows = records.filter((record) => !record.course || record.course === courseCode);
  if (!rows.length) throw new Error('CSV 里没有这门课的行');

  const errors = [];
  const exercises = new Map(db.prepare('SELECT id, code FROM exercises WHERE pack_version_id = ?').all(pack.id).map((row) => [row.code, row.id]));
  const kpIdByCode = new Map();
  let tagsWritten = 0;
  let skippedExercises = 0;
  const affectedExercises = new Set();

  db.exec('BEGIN');
  try {
    if (replace) {
      db.prepare('DELETE FROM exercise_kc WHERE exercise_id IN (SELECT id FROM exercises WHERE pack_version_id = ?)').run(pack.id);
    }
    const hadTags = new Set();
    for (const row of db.prepare('SELECT DISTINCT exercise_id FROM exercise_kc WHERE exercise_id IN (SELECT id FROM exercises WHERE pack_version_id = ?)').all(pack.id)) {
      hadTags.add(row.exercise_id);
    }
    const upsertKp = db.prepare(`INSERT INTO knowledge_points (course_id, code, name, sort_order, source, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'teacher', ?, ?)
      ON CONFLICT(course_id, code) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`);
    const findKp = db.prepare('SELECT * FROM knowledge_points WHERE course_id = ? AND code = ?');
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM knowledge_points WHERE course_id = ?').get(courseCode).n;
    let sortSeq = maxSort;

    for (const record of rows) {
      const exerciseId = exercises.get(record.exercise_code);
      if (!exerciseId) { errors.push(`题号不存在：${record.exercise_code}`); continue; }
      if (!record.kp_code || !record.kp_name) { errors.push(`缺少知识点：${record.exercise_code}`); continue; }
      const weight = record.weight === '' || record.weight === undefined ? 0 : Number(record.weight);
      if (record.weight !== '' && !(weight >= 1 && weight <= 5)) { errors.push(`权重不是 1–5：${record.exercise_code} ${record.kp_code} ${record.weight}`); continue; }
      const rubricKey = record.rubric_key && ['k', 'l', 'm'].includes(record.rubric_key) ? record.rubric_key : '';
      if (hadTags.has(exerciseId) && !replace) { skippedExercises += 1; continue; }
      let kp = findKp.get(courseCode, record.kp_code);
      if (!kp) {
        sortSeq += 1;
        upsertKp.run(courseCode, record.kp_code, record.kp_name, sortSeq, nowIso(), nowIso());
        kp = findKp.get(courseCode, record.kp_code);
      } else if (kp.name !== record.kp_name && kp.source !== 'teacher') {
        db.prepare('UPDATE knowledge_points SET name = ?, updated_at = ? WHERE id = ?').run(record.kp_name, nowIso(), kp.id);
      }
      kpIdByCode.set(record.kp_code, kp.id);
      db.prepare(`INSERT INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, ?, ?)
                  ON CONFLICT(exercise_id, kp_id) DO UPDATE SET weight = excluded.weight, rubric_key = excluded.rubric_key`)
        .run(exerciseId, kp.id, weight, rubricKey);
      tagsWritten += 1;
      affectedExercises.add(exerciseId);
    }

    for (const exerciseId of affectedExercises) syncExerciseKcEvidence(db, exerciseId);
    if (actor) {
      db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
        .run(nowIso(), actor.kind || 'teacher', actor.name || 'teacher', 'import_kcs', String(pack.id), JSON.stringify({
          course: courseCode, rows: rows.length, tagsWritten, skippedExercises, errors: errors.length, replace,
        }));
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return {
    packId: pack.id,
    rows: rows.length,
    kps: kpIdByCode.size || db.prepare('SELECT COUNT(*) AS n FROM knowledge_points WHERE course_id = ?').get(courseCode).n,
    tagsWritten,
    skippedExercises,
    errors,
    coverage: knowledgeCoverage(db, courseCode, pack.id),
  };
}

/** 导出当前题包标签为 CSV 文本。 */
export function exportKcsCsv(db, courseCode, packId = null) {
  const pack = packId
    ? db.prepare('SELECT * FROM pack_versions WHERE id = ?').get(packId)
    : latestPackVersion(db, courseCode);
  if (!pack) return 'course,exercise_code,kp_code,kp_name,weight,rubric_key\n';
  const rows = db.prepare(`
    SELECT e.code AS exercise_code, k.code AS kp_code, k.name AS kp_name, ek.weight, ek.rubric_key
    FROM exercises e
    JOIN exercise_kc ek ON ek.exercise_id = e.id
    JOIN knowledge_points k ON k.id = ek.kp_id
    WHERE e.pack_version_id = ?
    ORDER BY e.sort_order, e.id, k.sort_order
  `).all(pack.id);
  const escCell = (value) => {
    const text = String(value ?? '');
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = ['course,exercise_code,kp_code,kp_name,weight,rubric_key'];
  for (const row of rows) {
    lines.push([courseCode, row.exercise_code, row.kp_code, row.kp_name, row.weight, row.rubric_key].map(escCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}
