// F3 等效复测卷：按匿名编号确定性地分配一套卷，提交锁定后不可换卷。
// 每套卷目前 1 道题（结构支持多题），题目来自同课程已发布题包里的 role='retest'。

import { createHash } from 'node:crypto';
import { nowIso } from '../db.mjs';

function hashIndex(seed, count) {
  const digest = createHash('sha256').update(seed).digest();
  return digest.readUInt32BE(0) % count;
}

function activePackForCourse(db, courseCode) {
  return db.prepare(`
    SELECT * FROM pack_versions
    WHERE course_id = ? AND status IN ('published', 'paused')
    ORDER BY CASE WHEN status = 'published' THEN 0 ELSE 1 END, version_no DESC
    LIMIT 1
  `).get(courseCode) || null;
}

/**
 * 将课程下等效复测卷的题项外键同步映射到指定（或当前活跃）题包中的同题号复测题。
 * 避免题包升级发版或回滚后，复测卷永久指向已归档旧版本题目。
 */
export function syncFormsToPack(db, courseCode, packId = null) {
  const pack = packId
    ? db.prepare('SELECT * FROM pack_versions WHERE id = ?').get(packId)
    : activePackForCourse(db, courseCode);
  if (!pack) return { updated: 0 };
  const forms = db.prepare('SELECT id FROM retest_forms WHERE course_id = ?').all(courseCode);
  let updated = 0;
  for (const form of forms) {
    const items = db.prepare(`
      SELECT i.exercise_id, i.sort_order, e.code, e.pack_version_id
      FROM retest_form_items i JOIN exercises e ON e.id = i.exercise_id
      WHERE i.form_id = ? ORDER BY i.sort_order, i.exercise_id
    `).all(form.id);
    if (!items.length) continue;
    let changed = false;
    const mapped = [];
    const seenIds = new Set();
    for (const item of items) {
      let targetId = item.exercise_id;
      if (item.pack_version_id !== pack.id) {
        const fresh = db.prepare("SELECT id FROM exercises WHERE pack_version_id = ? AND code = ? AND role = 'retest'")
          .get(pack.id, item.code);
        if (fresh && fresh.id !== item.exercise_id) {
          targetId = fresh.id;
          changed = true;
          updated += 1;
        }
      }
      if (!seenIds.has(targetId)) {
        seenIds.add(targetId);
        mapped.push(targetId);
      }
    }
    if (changed) {
      db.prepare('DELETE FROM retest_form_items WHERE form_id = ?').run(form.id);
      mapped.forEach((exerciseId, idx) => {
        db.prepare('INSERT INTO retest_form_items (form_id, exercise_id, sort_order) VALUES (?, ?, ?)').run(form.id, exerciseId, idx + 1);
      });
    }
  }
  return { updated };
}

/** 课程是否有可用卷（读时按当前活跃题包优先映射最新同题号复测题）。 */
export function activeForms(db, courseCode) {
  const pack = activePackForCourse(db, courseCode);
  return db.prepare(`
    SELECT f.* FROM retest_forms f WHERE f.course_id = ? AND f.active = 1 ORDER BY f.code
  `).all(courseCode).map((form) => {
    const rawItems = db.prepare(`
      SELECT i.exercise_id, i.sort_order, e.code, e.title, e.kind, e.role, e.pack_version_id
      FROM retest_form_items i JOIN exercises e ON e.id = i.exercise_id
      WHERE i.form_id = ? ORDER BY i.sort_order, i.exercise_id
    `).all(form.id);
    const items = rawItems.map((item) => {
      if (pack && item.pack_version_id !== pack.id) {
        const fresh = db.prepare("SELECT id AS exercise_id, code, title, kind, role FROM exercises WHERE pack_version_id = ? AND code = ? AND role = 'retest'")
          .get(pack.id, item.code);
        if (fresh) return { ...fresh, sort_order: item.sort_order };
      }
      return {
        exercise_id: item.exercise_id,
        sort_order: item.sort_order,
        code: item.code,
        title: item.title,
        kind: item.kind,
        role: item.role,
      };
    });
    return { ...form, items };
  });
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

/** 教学端列出课程下全部等效复测卷（含已停用）以及当前已发布题包中可选的复测题。 */
export function listAllForms(db, courseCode) {
  const pack = activePackForCourse(db, courseCode);
  const forms = db.prepare('SELECT * FROM retest_forms WHERE course_id = ? ORDER BY code, id').all(courseCode).map((form) => {
    const rawItems = db.prepare(`
      SELECT i.exercise_id, i.sort_order, e.code, e.title, e.kind, e.role, e.pack_version_id
      FROM retest_form_items i JOIN exercises e ON e.id = i.exercise_id
      WHERE i.form_id = ? ORDER BY i.sort_order, i.exercise_id
    `).all(form.id);
    const items = rawItems.map((item) => {
      if (pack && item.pack_version_id !== pack.id) {
        const fresh = db.prepare("SELECT id AS exercise_id, code, title, kind, role FROM exercises WHERE pack_version_id = ? AND code = ? AND role = 'retest'")
          .get(pack.id, item.code);
        if (fresh) return { ...fresh, sort_order: item.sort_order };
      }
      return {
        exercise_id: item.exercise_id,
        sort_order: item.sort_order,
        code: item.code,
        title: item.title,
        kind: item.kind,
        role: item.role,
      };
    });
    return {
      id: form.id,
      code: form.code,
      label: form.label,
      active: Boolean(form.active),
      createdAt: form.created_at,
      items,
    };
  });
  const availableRetests = pack
    ? db.prepare("SELECT id, code, title, kind FROM exercises WHERE pack_version_id = ? AND role = 'retest' ORDER BY sort_order, id").all(pack.id)
    : [];
  return { forms, availableRetests };
}

/** 删除一套等效复测卷（解除历史作答外键引用后安全删除）。 */
export function deleteForm(db, { courseCode, formId }) {
  const row = db.prepare('SELECT * FROM retest_forms WHERE id = ? AND course_id = ?').get(Number(formId), courseCode);
  if (!row) return null;
  db.prepare('UPDATE attempts SET retest_form_id = NULL WHERE retest_form_id = ?').run(row.id);
  db.prepare('DELETE FROM retest_form_items WHERE form_id = ?').run(row.id);
  db.prepare('DELETE FROM retest_forms WHERE id = ?').run(row.id);
  return row;
}
