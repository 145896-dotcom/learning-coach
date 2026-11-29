// 知识点写入逻辑（可被 CLI 与测试复用）。
// 幂等：已有教师标注不覆盖；--resetMappings 只重建该课题的标签，不动作答与掌握度。

import { nowIso } from '../db.mjs';
import { buildKnowledgePlan } from './knowledge-points.mjs';

function activePack(db, courseCode) {
  return db.prepare(`
    SELECT * FROM pack_versions WHERE course_id = ? AND status IN ('published','paused')
    ORDER BY version_no DESC LIMIT 1
  `).get(courseCode) || null;
}

/**
 * @returns {{course:string, mode:string, kps:number, tagged:number, skipped:number, total:number}|null}
 */
export function seedCourseKnowledge(db, courseCode, { resetMappings = false } = {}) {
  const pack = activePack(db, courseCode);
  if (!pack) return null;
  const exercises = db.prepare('SELECT id, code, role, title FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id').all(pack.id);
  if (!exercises.length) return null;
  const plan = buildKnowledgePlan(courseCode, exercises);
  const source = plan.mode === 'pilot' ? 'seed' : 'derived';

  const result = { course: courseCode, mode: plan.mode, kps: 0, tagged: 0, skipped: 0, total: exercises.length };
  db.exec('BEGIN');
  try {
    const kpIdByCode = new Map();
    for (const kp of plan.kps) {
      const existing = db.prepare('SELECT * FROM knowledge_points WHERE course_id = ? AND code = ?').get(courseCode, kp.code);
      if (existing) {
        if (existing.source !== 'teacher') {
          db.prepare('UPDATE knowledge_points SET name = ?, sort_order = ?, updated_at = ? WHERE id = ?')
            .run(kp.name, kp.sortOrder, nowIso(), existing.id);
        }
        kpIdByCode.set(kp.code, existing.id);
      } else {
        const info = db.prepare(`INSERT INTO knowledge_points (course_id, code, name, sort_order, source, created_at, updated_at)
                                 VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(courseCode, kp.code, kp.name, kp.sortOrder, source, nowIso(), nowIso());
        kpIdByCode.set(kp.code, Number(info.lastInsertRowid));
      }
    }

    if (resetMappings) {
      const ids = exercises.map((ex) => ex.id);
      const placeholders = ids.map(() => '?').join(',');
      db.prepare(`DELETE FROM exercise_kc WHERE exercise_id IN (${placeholders})`).run(...ids);
    }

    // 先统计每题“原本是否已有标签”，避免同一题的多条映射被第一条插入后的 existing>0 误判跳过
    const exerciseIds = exercises.map((ex) => ex.id);
    const hadTags = new Set();
    if (exerciseIds.length) {
      const placeholders = exerciseIds.map(() => '?').join(',');
      for (const row of db.prepare(`SELECT DISTINCT exercise_id FROM exercise_kc WHERE exercise_id IN (${placeholders})`).all(...exerciseIds)) {
        hadTags.add(row.exercise_id);
      }
    }

    for (const assignment of plan.assignments) {
      const kpId = kpIdByCode.get(assignment.kpCode);
      if (!kpId) continue;
      if (hadTags.has(assignment.exerciseId) && !resetMappings) {
        // 已有标签（可能是教师改过）不覆盖；只补 rubric_key 缺失的复测映射
        if (assignment.rubricKey) {
          db.prepare("UPDATE exercise_kc SET rubric_key = ? WHERE exercise_id = ? AND kp_id = ? AND rubric_key = ''")
            .run(assignment.rubricKey, assignment.exerciseId, kpId);
        }
        result.skipped += 1;
        continue;
      }
      db.prepare(`INSERT INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, ?, ?)
                  ON CONFLICT(exercise_id, kp_id) DO UPDATE SET rubric_key = excluded.rubric_key`)
        .run(assignment.exerciseId, kpId, assignment.weight, assignment.rubricKey);
      result.tagged += 1;
    }

    // 清理没有任何题挂靠、也没有掌握度证据的“派生”知识点；试点课程的知识点保留（可能等后续题挂靠）
    db.prepare(`
      DELETE FROM knowledge_points
      WHERE course_id = ? AND source = 'derived'
        AND NOT EXISTS (SELECT 1 FROM exercise_kc ek WHERE ek.kp_id = knowledge_points.id)
        AND NOT EXISTS (SELECT 1 FROM mastery_events me WHERE me.kp_id = knowledge_points.id)
    `).run(courseCode);

    // 历史版本回填：把当前题包的知识点按题号复制到同课程的其他版本，
    // 这样归档版本上的旧作答也能在回填时产生掌握度证据。
    const planByCode = new Map();
    for (const assignment of plan.assignments) {
      if (!planByCode.has(assignment.exerciseId)) planByCode.set(assignment.exerciseId, []);
      planByCode.get(assignment.exerciseId).push(assignment);
    }
    const codeAssignments = new Map();
    for (const exercise of exercises) {
      const list = planByCode.get(exercise.id);
      if (list) codeAssignments.set(exercise.code, list);
    }
    const siblings = db.prepare(`
      SELECT e.id, e.code FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE p.course_id = ? AND e.pack_version_id != ?
    `).all(courseCode, pack.id);
    for (const sibling of siblings) {
      const list = codeAssignments.get(sibling.code);
      if (!list) continue;
      const tagged = db.prepare('SELECT COUNT(*) AS n FROM exercise_kc WHERE exercise_id = ?').get(sibling.id).n;
      if (tagged > 0 && !resetMappings) continue;
      for (const assignment of list) {
        const kpId = kpIdByCode.get(assignment.kpCode);
        if (!kpId) continue;
        db.prepare(`INSERT INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, ?, ?)
                    ON CONFLICT(exercise_id, kp_id) DO UPDATE SET rubric_key = excluded.rubric_key`)
          .run(sibling.id, kpId, assignment.weight, assignment.rubricKey);
      }
    }
    result.kps = db.prepare('SELECT COUNT(*) AS n FROM knowledge_points WHERE course_id = ?').get(courseCode).n;
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return result;
}

/** 批量：不传 courses 时处理全部课程。 */
export function seedKnowledge(db, { courses = null, resetMappings = false } = {}) {
  const list = courses
    ? courses
    : db.prepare('SELECT code FROM courses ORDER BY sort_order').all().map((row) => row.code);
  const results = [];
  for (const code of list) {
    const result = seedCourseKnowledge(db, code, { resetMappings });
    if (result) results.push(result);
  }
  return results;
}
