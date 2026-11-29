// 题包版本工具：新建草稿 = 复制上一版题目 + 复制知识点标签（不复制签认与验证结果）。

import { nowIso } from '../db.mjs';

function copyExerciseTags(db, sourceId, targetId) {
  const rows = db.prepare(`
    SELECT ek.kp_id, ek.weight, ek.rubric_key, oldEx.code
    FROM exercise_kc ek JOIN exercises oldEx ON oldEx.id = ek.exercise_id
    WHERE oldEx.pack_version_id = ?
  `).all(sourceId);
  for (const tag of rows) {
    const target = db.prepare('SELECT id FROM exercises WHERE pack_version_id = ? AND code = ?').get(targetId, tag.code);
    if (!target) continue;
    db.prepare(`INSERT INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, ?, ?)
                ON CONFLICT(exercise_id, kp_id) DO UPDATE SET weight = excluded.weight, rubric_key = excluded.rubric_key`)
      .run(target.id, tag.kp_id, tag.weight, tag.rubric_key);
  }
}

/**
 * 在事务里新建草稿版本（调用方负责 BEGIN/COMMIT 或直接用 transaction 包裹）。
 * @returns {number} 新版本 id
 */
export function createDraftVersionTx(db, courseCode, { label, createdBy = 'seed', note = '由上一版复制而来，可自由编辑，发布后不可修改' } = {}) {
  const latest = db.prepare('SELECT * FROM pack_versions WHERE course_id = ? ORDER BY version_no DESC LIMIT 1').get(courseCode);
  const versionNo = (latest?.version_no || 0) + 1;
  const info = db.prepare(`INSERT INTO pack_versions
    (course_id, version_no, status, label, rubric_json, requires_signoff, created_by, created_at, note)
    VALUES (?, ?, 'draft', ?, ?, 1, ?, ?, ?)`)
    .run(courseCode, versionNo, label || `第 ${versionNo} 版（草稿）`, latest?.rubric_json || '{}', createdBy, nowIso(), note);
  const id = Number(info.lastInsertRowid);
  if (latest) {
    const rows = db.prepare('SELECT * FROM exercises WHERE pack_version_id = ? ORDER BY sort_order').all(latest.id);
    for (const ex of rows) {
      db.prepare(`INSERT INTO exercises
        (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json,
         insufficient_json, commentary, checker_json, pair_code, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, ex.code, ex.role, ex.kind, ex.title, ex.material, ex.question, ex.requirement,
          ex.rubric_json, ex.hints_json, ex.insufficient_json, ex.commentary, ex.checker_json, ex.pair_code, ex.sort_order);
    }
    copyExerciseTags(db, latest.id, id);
  }
  return { id, versionNo };
}

/** 最新版本（任意状态）。 */
export function latestPackVersion(db, courseCode) {
  return db.prepare('SELECT * FROM pack_versions WHERE course_id = ? ORDER BY version_no DESC LIMIT 1').get(courseCode) || null;
}
