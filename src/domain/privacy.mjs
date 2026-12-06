// 学生数据导出 / 删除 / 保留期清理（PIPL：可查询、可撤回、可删除；保留最小必要审计）。

import { nowIso } from '../db.mjs';
import { config } from '../config.mjs';
import { getPublicLearnerAiConfig } from './learner-ai-config.mjs';

function learnerByCodeOrId(db, { learnerId }) {
  return db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId) || null;
}

/** 导出某个学习者的全部数据（JSON 可序列化）。 */
export function exportLearnerData(db, learnerId) {
  const learner = learnerByCodeOrId(db, { learnerId });
  if (!learner) return null;
  const attempts = db.prepare('SELECT * FROM attempts WHERE learner_id = ? ORDER BY id').all(learnerId);
  const scores = db.prepare(`
    SELECT s.* FROM scores s JOIN attempts a ON a.id = s.attempt_id
    WHERE a.learner_id = ? AND s.locked_at IS NOT NULL ORDER BY s.id
  `).all(learnerId);
  const turns = db.prepare(`
    SELECT t.* FROM coach_turns t JOIN attempts a ON a.id = t.attempt_id WHERE a.learner_id = ? ORDER BY t.id
  `).all(learnerId);
  const mastery = db.prepare(`
    SELECT m.*, k.name AS kp_name, k.course_id FROM mastery m JOIN knowledge_points k ON k.id = m.kp_id
    WHERE m.learner_id = ? ORDER BY m.kp_id
  `).all(learnerId);
  const events = db.prepare('SELECT * FROM mastery_events WHERE learner_id = ? ORDER BY id').all(learnerId);
  const favorites = db.prepare('SELECT * FROM favorites WHERE learner_id = ? ORDER BY id').all(learnerId);
  const shelf = db.prepare('SELECT * FROM book_shelf WHERE learner_id = ? ORDER BY id').all(learnerId);
  const notes = db.prepare('SELECT * FROM book_notes WHERE learner_id = ? ORDER BY id').all(learnerId);
  const loans = db.prepare('SELECT * FROM book_loans WHERE learner_id = ? ORDER BY id').all(learnerId);
  const consentEvents = db.prepare('SELECT * FROM consent_events WHERE learner_id = ? ORDER BY id').all(learnerId);
  const attemptMetrics = db.prepare(`
    SELECT m.* FROM attempt_metrics m JOIN attempts a ON a.id = m.attempt_id WHERE a.learner_id = ? ORDER BY m.attempt_id
  `).all(learnerId);
  const review = hasTable(db, 'review_items')
    ? db.prepare('SELECT * FROM review_items WHERE learner_id = ? ORDER BY id').all(learnerId)
    : [];
  const reviewLogs = hasTable(db, 'review_logs')
    ? db.prepare(`SELECT l.* FROM review_logs l JOIN review_items r ON r.id = l.review_item_id WHERE r.learner_id = ? ORDER BY l.id`).all(learnerId)
    : [];
  const notifications = hasTable(db, 'notifications')
    ? db.prepare('SELECT * FROM notifications WHERE learner_id = ? ORDER BY id').all(learnerId)
    : [];
  const customQuestions = hasTable(db, 'custom_questions')
    ? db.prepare(`
      SELECT cq.id, cq.course_id, cq.kp_id, kp.code AS kp_code, cq.prompt, cq.first_try, cq.turns_json, cq.correction, cq.resolved, cq.created_at, cq.updated_at
      FROM custom_questions cq
      LEFT JOIN knowledge_points kp ON kp.id = cq.kp_id
      WHERE cq.learner_id = ? ORDER BY cq.id
    `).all(learnerId)
      .map((row) => ({
        id: row.id,
        courseId: row.course_id,
        kpId: row.kp_id || null,
        kpCode: row.kp_code || '',
        prompt: row.prompt,
        firstTry: row.first_try,
        turns: (() => { try { return JSON.parse(row.turns_json || '[]'); } catch { return []; } })(),
        correction: row.correction || '',
        resolved: Boolean(row.resolved),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }))
    : [];
  const exerciseNotes = hasTable(db, 'exercise_notes')
    ? db.prepare(`
      SELECT en.exercise_id, e.code, p.course_id, en.note, en.updated_at
      FROM exercise_notes en
      LEFT JOIN exercises e ON e.id = en.exercise_id
      LEFT JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE en.learner_id = ? ORDER BY en.id
    `).all(learnerId).map((row) => ({
      exerciseId: row.exercise_id,
      courseId: row.course_id || '',
      code: row.code || '',
      note: row.note,
      updatedAt: row.updated_at,
    }))
    : [];
  const courseMilestones = hasTable(db, 'course_milestones')
    ? db.prepare('SELECT course_id, completed_count, completed_at, retest_attempt_id, updated_at FROM course_milestones WHERE learner_id = ? ORDER BY course_id').all(learnerId)
      .map((row) => ({
        courseId: row.course_id,
        completedCount: row.completed_count,
        completedAt: row.completed_at,
        retestAttemptId: row.retest_attempt_id,
        updatedAt: row.updated_at,
      }))
    : [];
  // 仅导出脱敏后的 AI API 配置摘要，绝不包含明文或密文密钥
  const aiConfig = hasTable(db, 'learner_ai_configs') ? getPublicLearnerAiConfig(db, learnerId) : null;
  return {
    exportedAt: nowIso(),
    learner: {
      code: learner.anon_code,
      consentShare: Boolean(learner.consent_share),
      consentModel: Boolean(learner.consent_model),
      consentAt: learner.consent_at,
      createdAt: learner.created_at,
      lastSeenAt: learner.last_seen_at,
    },
    attempts: attempts.map((row) => ({
      id: row.id, courseId: row.course_id, exerciseId: row.exercise_id, stage: row.stage,
      body: row.body, explanation: row.explanation, mode: row.mode, early: row.early, late: row.late,
      errorTag: row.error_tag || '', confidence: row.confidence || '', createdAt: row.created_at,
    })),
    scores: scores.map((row) => ({ attemptId: row.attempt_id, verdict: row.verdict, k: row.k, l: row.l, m: row.m, evidence: row.evidence, source: row.source, createdAt: row.created_at })),
    coachTurns: turns.map((row) => ({ attemptId: row.attempt_id, kind: row.kind, content: row.content, source: row.source, createdAt: row.created_at })),
    mastery: mastery.map((row) => ({
      kpId: row.kp_id, kpName: row.kp_name, courseId: row.course_id,
      independentTheta: row.independent_theta, scaffoldTheta: row.scaffold_theta,
      independentCount: row.independent_count, scaffoldCount: row.scaffold_count, mastered: Boolean(row.independently_mastered),
    })),
    masteryEvents: events.map((row) => ({ kpId: row.kp_id, attemptId: row.attempt_id, kind: row.kind, score: row.score, createdAt: row.created_at })),
    attemptMetrics: attemptMetrics.map((row) => ({ attemptId: row.attempt_id, verdict: row.verdict, hintCount: row.hint_count, rounds: row.rounds, durationSec: row.duration_sec })),
    favorites: favorites.map((row) => ({ text: row.text, courseId: row.course_id, createdAt: row.created_at })),
    library: { shelf, notes, loans },
    consentEvents: consentEvents.map((row) => ({ purpose: row.purpose, granted: Boolean(row.granted), textVersion: row.text_version, actor: row.actor, at: row.at })),
    review,
    reviewLogs,
    notifications,
    customQuestions,
    exerciseNotes,
    courseMilestones,
    examSessions: db.prepare(`
      SELECT course_id, exercise_ids, started_at_ms, deadline_at_ms, drafts_json, result_json
      FROM exam_sessions WHERE learner_id = ? ORDER BY id
    `).all(learnerId).map((row) => ({
      courseId: row.course_id,
      exerciseIds: JSON.parse(row.exercise_ids),
      startedAt: new Date(row.started_at_ms).toISOString(),
      deadlineAt: new Date(row.deadline_at_ms).toISOString(),
      drafts: JSON.parse(row.drafts_json),
      result: JSON.parse(row.result_json),
    })),
    aiConfig,
  };
}

function hasTable(db, name) {
  return Boolean(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function deleteLearnerRows(db, learner) {
  // 书架的 FK 没有 ON DELETE CASCADE，先显式清理，再删 learner（其余子表走级联）
  db.prepare('DELETE FROM book_loans WHERE learner_id = ?').run(learner.id);
  db.prepare('DELETE FROM book_notes WHERE learner_id = ?').run(learner.id);
  db.prepare('DELETE FROM book_shelf WHERE learner_id = ?').run(learner.id);
  if (hasTable(db, 'notifications')) db.prepare('DELETE FROM notifications WHERE learner_id = ?').run(learner.id);
  if (hasTable(db, 'review_logs')) {
    db.prepare('DELETE FROM review_logs WHERE review_item_id IN (SELECT id FROM review_items WHERE learner_id = ?)').run(learner.id);
  }
  if (hasTable(db, 'review_items')) db.prepare('DELETE FROM review_items WHERE learner_id = ?').run(learner.id);
  if (hasTable(db, 'ai_usage')) db.prepare('UPDATE ai_usage SET learner_id = NULL WHERE learner_id = ?').run(learner.id);
  const counts = {
    attempts: db.prepare('SELECT COUNT(*) AS n FROM attempts WHERE learner_id = ?').get(learner.id).n,
  };
  if (learner.participant_id) {
    // 受试者位置匿名化：保留席位计数，但清掉能关联到人的认领码/练习时间/复测记录
    db.prepare(`UPDATE participants SET claim_code = '', allocation = 'withdrawn' WHERE id = ?`).run(learner.participant_id);
    db.prepare(`UPDATE pilot_sessions SET training_end_at = NULL, retest_at = NULL, missing_reason = '学生已删除数据', note = '', updated_at = ? WHERE participant_id = ?`)
      .run(nowIso(), learner.participant_id);
  }
  db.prepare('DELETE FROM learners WHERE id = ?').run(learner.id);
  return counts;
}

/**
 * 删除某个学习者的全部个人数据。
 * @returns {{ok:boolean, deletedAttempts:number}}
 */
export function deleteLearnerData(db, learnerId, { actor = 'student' } = {}) {
  const learner = learnerByCodeOrId(db, { learnerId });
  if (!learner) return { ok: false, deletedAttempts: 0 };
  let result;
  db.exec('BEGIN');
  try {
    result = deleteLearnerRows(db, learner);
    db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), actor, 'student', 'delete_learner_data', 'learner', JSON.stringify({
        deletedAttempts: result.attempts,
        hadParticipant: Boolean(learner.participant_id),
        note: '个人数据已删除；保留最小审计，不含作答正文与匿名编号',
      }));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ok: true, deletedAttempts: result.attempts };
}

/**
 * 保留期清理：删除 last_seen_at 早于 cutoff 的学习者。
 * @returns {{candidates:Array, deleted:number, dryRun:boolean, cutoff:string}}
 */
export function purgeExpiredLearners(db, { days = config.dataRetentionDays, now = new Date(), apply = false } = {}) {
  const safeDays = Math.max(1, Number(days) || 90);
  const cutoff = new Date(now.getTime() - safeDays * 24 * 3600 * 1000).toISOString();
  const candidates = db.prepare('SELECT id, anon_code, last_seen_at FROM learners WHERE last_seen_at < ? ORDER BY last_seen_at').all(cutoff);
  let deleted = 0;
  if (apply && candidates.length) {
    db.exec('BEGIN');
    try {
      for (const row of candidates) {
        const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(row.id);
        if (!learner) continue;
        deleteLearnerRows(db, learner);
        deleted += 1;
      }
      db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
        .run(nowIso(), 'system', 'retention', 'purge_expired_learners', 'learners', JSON.stringify({ cutoff, days: safeDays, deleted }));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return { candidates, deleted, dryRun: !apply, cutoff, days: safeDays };
}

/**
 * 个人学习成长包跨设备导入恢复（仅恢复可迁移的个人笔记、收藏、书架与自带题；
 * 严格禁止导入任何复测成绩、掌握度证据或首答记录，守住学术诚信边界）。
 */
export function importLearnerStudyPack(db, learnerId, pack) {
  if (!pack || typeof pack !== 'object') return { ok: false, reason: '导入包格式无效' };
  const now = nowIso();
  const validCourses = new Set(db.prepare('SELECT code FROM courses').all().map((r) => r.code));
  const validBooks = new Set(db.prepare('SELECT id FROM books').all().map((r) => r.id));
  const imported = { favorites: 0, customQuestions: 0, shelf: 0, bookNotes: 0, exerciseNotes: 0 };

  db.exec('BEGIN');
  try {
    if (Array.isArray(pack.favorites)) {
      const existing = new Set(
        db.prepare('SELECT course_id, text FROM favorites WHERE learner_id = ?').all(learnerId)
          .map((r) => `${r.course_id}::${r.text}`),
      );
      for (const f of pack.favorites.slice(0, 200)) {
        const text = String(f?.text || '').trim().slice(0, 300);
        if (!text || !validCourses.has(f?.courseId)) continue;
        const courseId = f.courseId;
        if (existing.has(`${courseId}::${text}`)) continue;
        db.prepare('INSERT INTO favorites (learner_id, course_id, text, created_at) VALUES (?, ?, ?, ?)')
          .run(learnerId, courseId, text, now);
        existing.add(`${courseId}::${text}`);
        imported.favorites += 1;
      }
    }

    if (Array.isArray(pack.customQuestions) && hasTable(db, 'custom_questions')) {
      const existing = new Set(
        db.prepare('SELECT prompt FROM custom_questions WHERE learner_id = ?').all(learnerId)
          .map((r) => r.prompt),
      );
      for (const q of pack.customQuestions.slice(0, 100)) {
        const prompt = String(q?.prompt || '').trim().slice(0, 3000);
        const firstTry = String(q?.firstTry || '').trim().slice(0, 2000);
        if (prompt.length < 5 || !firstTry || existing.has(prompt)) continue;
        const courseId = validCourses.has(q?.courseId) ? q.courseId : '';
        let kpId = null;
        if (courseId && q?.kpCode) {
          kpId = db.prepare('SELECT id FROM knowledge_points WHERE course_id = ? AND code = ?').get(courseId, String(q.kpCode))?.id || null;
        }
        if (!kpId && Number(q?.kpId)) {
          const kpRow = db.prepare('SELECT id, course_id FROM knowledge_points WHERE id = ?').get(Number(q.kpId));
          if (kpRow && (!courseId || kpRow.course_id === courseId)) kpId = kpRow.id;
        }
        const turns = Array.isArray(q?.turns) ? q.turns.slice(0, 30) : [];
        const correction = String(q?.correction || '').trim().slice(0, 3000);
        const resolved = q?.resolved && correction ? 1 : 0;
        db.prepare(`
          INSERT INTO custom_questions (learner_id, course_id, kp_id, prompt, first_try, turns_json, correction, resolved, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(learnerId, courseId, kpId, prompt, firstTry, JSON.stringify(turns), correction, resolved, now, now);
        existing.add(prompt);
        imported.customQuestions += 1;
      }
    }

    const shelfList = Array.isArray(pack.library?.shelf) ? pack.library.shelf : [];
    for (const s of shelfList.slice(0, 100)) {
      const bookId = Number(s?.book_id ?? s?.bookId);
      if (!validBooks.has(bookId)) continue;
      const status = ['want', 'reading', 'done'].includes(s?.status) ? s.status : 'want';
      const progress = Math.max(0, Math.min(100, Math.round(Number(s?.progress) || 0)));
      db.prepare(`
        INSERT INTO book_shelf (learner_id, book_id, status, progress, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(learner_id, book_id) DO UPDATE SET status = excluded.status, progress = excluded.progress, updated_at = excluded.updated_at
      `).run(learnerId, bookId, status, progress, now);
      imported.shelf += 1;
    }

    const notesList = Array.isArray(pack.library?.notes) ? pack.library.notes : [];
    if (notesList.length) {
      const existingNotes = new Set(
        db.prepare('SELECT book_id, body FROM book_notes WHERE learner_id = ?').all(learnerId)
          .map((r) => `${r.book_id}::${r.body}`),
      );
      for (const n of notesList.slice(0, 200)) {
        const bookId = Number(n?.book_id ?? n?.bookId);
        const body = String(n?.body || '').trim().slice(0, 2000);
        const chapter = String(n?.chapter || '').trim().slice(0, 120);
        if (!validBooks.has(bookId) || !body || existingNotes.has(`${bookId}::${body}`)) continue;
        db.prepare('INSERT INTO book_notes (learner_id, book_id, chapter, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(learnerId, bookId, chapter, body, now, now);
        existingNotes.add(`${bookId}::${body}`);
        imported.bookNotes += 1;
      }
    }

    if (Array.isArray(pack.exerciseNotes) && hasTable(db, 'exercise_notes')) {
      for (const en of pack.exerciseNotes.slice(0, 200)) {
        const note = String(en?.note || '').trim().slice(0, 500);
        if (!note) continue;
        let exId = 0;
        const courseId = validCourses.has(en?.courseId) ? en.courseId : '';
        // 优先按 (courseId, code) 精确匹配当前已发布题包中的题目，避免跨设备 ID 错位或跨课共用 T-01 串台
        if (courseId && en?.code) {
          exId = db.prepare(`
            SELECT e.id FROM exercises e
            JOIN pack_versions p ON p.id = e.pack_version_id
            WHERE p.course_id = ? AND p.status = 'published' AND e.code = ?
            ORDER BY p.version_no DESC, e.id DESC LIMIT 1
          `).get(courseId, String(en.code))?.id || 0;
        }
        if (!exId && Number(en?.exerciseId)) {
          const hit = db.prepare(`
            SELECT e.id, e.code, p.course_id FROM exercises e
            JOIN pack_versions p ON p.id = e.pack_version_id
            WHERE e.id = ?
          `).get(Number(en.exerciseId));
          if (hit && (!courseId || hit.course_id === courseId) && (!en?.code || hit.code === String(en.code))) {
            exId = hit.id;
          }
        }
        if (!exId && !courseId && en?.code) {
          // 兼容旧版导出包（无 courseId）：仅在已发布题包里匹配且唯一时恢复，绝不挂草稿题
          const hits = db.prepare(`
            SELECT e.id FROM exercises e
            JOIN pack_versions p ON p.id = e.pack_version_id
            WHERE p.status = 'published' AND e.code = ?
          `).all(String(en.code));
          if (hits.length === 1) exId = hits[0].id;
        }
        if (!exId) continue;
        db.prepare(`
          INSERT INTO exercise_notes (learner_id, exercise_id, note, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(learner_id, exercise_id) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at
        `).run(learnerId, exId, note, now);
        imported.exerciseNotes += 1;
      }
    }

    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ok: true, imported };
}
