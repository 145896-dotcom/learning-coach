// F3 等效复测卷：按匿名编号确定性地分配一套卷，提交锁定后不可换卷。
// 每套卷目前 1 道题（结构支持多题），题目来自同课程已发布题包里的 role='retest'。

import { createHash } from 'node:crypto';
import { nowIso } from '../db.mjs';

function hashIndex(seed, count) {
  const digest = createHash('sha256').update(seed).digest();
  return digest.readUInt32BE(0) % count;
}

/** 课程是否有可用卷。 */
export function activeForms(db, courseCode) {
  return db.prepare(`
    SELECT f.* FROM retest_forms f WHERE f.course_id = ? AND f.active = 1 ORDER BY f.code
  `).all(courseCode).map((form) => ({
    ...form,
    items: db.prepare(`
      SELECT i.exercise_id, i.sort_order, e.code, e.title, e.kind, e.role
      FROM retest_form_items i JOIN exercises e ON e.id = i.exercise_id
      WHERE i.form_id = ? ORDER BY i.sort_order, i.exercise_id
    `).all(form.id),
  }));
}

/** 按匿名编号哈希分配一套卷；同一学生同一课程永远拿到同一套。 */
export function assignForm(db, { courseCode, anonCode }) {
  const forms = activeForms(db, courseCode).filter((form) => form.items.length > 0);
  if (!forms.length) return null;
  const form = forms[hashIndex(`retest-form:${courseCode}:${String(anonCode).toUpperCase()}`, forms.length)];
  return form;
}

/** 创建/更新一套卷（按题号解析到最新发布题包里的题）。 */
export function upsertForm(db, { courseCode, code, label, exerciseCodes = [], active = true }) {
  const pack = db.prepare(`
    SELECT * FROM pack_versions WHERE course_id = ? AND status = 'published' ORDER BY version_no DESC LIMIT 1
  `).get(courseCode);
  if (!pack) throw new Error(`课程 ${courseCode} 没有已发布题包`);
  const ids = [];
  for (const exerciseCode of exerciseCodes) {
    const row = db.prepare("SELECT id FROM exercises WHERE pack_version_id = ? AND code = ? AND role = 'retest'").get(pack.id, exerciseCode);
    if (!row) throw new Error(`已发布题包里没有复测题 ${exerciseCode}`);
    ids.push(row.id);
  }
  const existing = db.prepare('SELECT * FROM retest_forms WHERE course_id = ? AND code = ?').get(courseCode, code);
  let formId;
  if (existing) {
    formId = existing.id;
    db.prepare('UPDATE retest_forms SET label = ?, active = ? WHERE id = ?').run(label, active ? 1 : 0, formId);
  } else {
    const info = db.prepare('INSERT INTO retest_forms (course_id, code, label, active, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(courseCode, code, label, active ? 1 : 0, nowIso());
    formId = Number(info.lastInsertRowid);
  }
  db.prepare('DELETE FROM retest_form_items WHERE form_id = ?').run(formId);
  ids.forEach((exerciseId, index) => {
    db.prepare('INSERT INTO retest_form_items (form_id, exercise_id, sort_order) VALUES (?, ?, ?)').run(formId, exerciseId, index + 1);
  });
  return formId;
}

export function listForms(db, courseCode) {
  return activeForms(db, courseCode).map((form) => ({
    id: form.id,
    code: form.code,
    label: form.label,
    active: Boolean(form.active),
    items: form.items,
  }));
}
