import { HttpError } from '../http.mjs';
import { nowIso, transaction } from '../db.mjs';
import { requireUser } from '../auth.mjs';
import { stratifiedAssign, newSeed } from '../domain/groups.mjs';
import { claimCode } from '../auth.mjs';
import { retestGate } from '../domain/retest.mjs';
import { loadCourse, requireCourseAccess } from './shared.mjs';
import { teacherReviewDue } from '../domain/review.mjs';
import { courseStats } from '../domain/stats.mjs';

function assistantCourses(ctx) {
  requireUser(ctx, ['assistant', 'admin']);
  return ctx.db.prepare('SELECT * FROM courses ORDER BY sort_order').all();
}

function sessionSummary(db, participant) {
  const session = db.prepare('SELECT * FROM pilot_sessions WHERE participant_id = ?').get(participant.id);
  const gate = retestGate({ trainingEndAt: session?.training_end_at });
  const retest = db.prepare("SELECT late, created_at FROM attempts WHERE participant_id = ? AND stage = 'retest_first'").get(participant.id);
  return {
    participantId: participant.id,
    code: participant.anon_code,
    claimCode: participant.claim_code || '',
    courseId: participant.course_id,
    group: participant.group_code,
    stratum: participant.stratum,
    allocation: participant.allocation,
    trainingEndAt: session?.training_end_at || null,
    dueAt: gate.dueAt,
    onTimeUntil: gate.onTimeUntil || null,
    lateUntil: gate.lateUntil || null,
    inLateWindow: Boolean(gate.inLateWindow),
    late: Boolean(retest?.late),
    retestAt: session?.retest_at || null,
    earlyVerified: Boolean(session?.early_verified),
    missingReason: session?.missing_reason || '',
    note: session?.note || '',
    gateReason: gate.reason,
  };
}

function assertGroupingUnlocked(db, courseCode) {
  const lockedRun = db.prepare('SELECT id FROM assignment_runs WHERE course_id = ? AND locked = 1 LIMIT 1').get(courseCode);
  if (lockedRun) {
    throw new HttpError(409, 'grouping_locked', '该课程分组已锁定，禁止再新增受试者编号');
  }
}

function findGlobalCodeConflict(db, courseCode, code) {
  const inParticipants = db.prepare('SELECT course_id FROM participants WHERE UPPER(anon_code) = ? LIMIT 1').get(code);
  if (inParticipants) {
    return inParticipants.course_id === courseCode
      ? '这门课已经有这个匿名编号'
      : `该匿名编号已在其他课程（${inParticipants.course_id}）中使用，请换一个编号以避免激活冲突`;
  }
  const inLearners = db.prepare('SELECT id FROM learners WHERE UPPER(anon_code) = ? LIMIT 1').get(code);
  if (inLearners) {
    return '该匿名编号已被已有学习者使用，请换一个编号以避免认领冲突';
  }
  return null;
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export default function register(router) {
  router.get('/api/assistant/overview', async (ctx) => {
    const courses = assistantCourses(ctx).map((course) => {
      const participants = ctx.db.prepare('SELECT * FROM participants WHERE course_id = ?').all(course.code);
      const assigned = participants.filter((p) => p.allocation === 'assigned').length;
      const coach = participants.filter((p) => p.group_code === 'coach').length;
      const commentary = participants.filter((p) => p.group_code === 'commentary').length;
      const run = ctx.db.prepare('SELECT * FROM assignment_runs WHERE course_id = ? ORDER BY id DESC LIMIT 1').get(course.code);
      return {
        code: course.code,
        name: course.name,
        status: course.status,
        total: participants.length,
        assigned,
        coach,
        commentary,
        locked: Boolean(run?.locked),
        seed: run?.seed || null,
        runId: run?.id || null,
      };
    });
    return { courses, now: nowIso() };
  });

  router.get('/api/assistant/participants', async (ctx) => {
    requireUser(ctx, ['assistant', 'admin']);
    const courseCode = ctx.query.get('course');
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    loadCourse(ctx.db, courseCode);
    const participants = ctx.db.prepare('SELECT * FROM participants WHERE course_id = ? ORDER BY anon_code').all(courseCode);
    const run = ctx.db.prepare('SELECT * FROM assignment_runs WHERE course_id = ? ORDER BY id DESC LIMIT 1').get(courseCode);
    return {
      course: courseCode,
      participants: participants.map((p) => sessionSummary(ctx.db, p)),
      grouping: run ? { id: run.id, seed: run.seed, locked: Boolean(run.locked), createdAt: run.created_at, totals: JSON.parse(run.result_json || '{}').totals || null } : null,
    };
  });

  router.post('/api/assistant/participants', async (ctx) => {
    const user = requireUser(ctx, ['assistant', 'admin']);
    const courseCode = String(ctx.body?.course || '');
    const code = String(ctx.body?.code || '').trim().toUpperCase();
    const stratum = String(ctx.body?.stratum || '').trim();
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    loadCourse(ctx.db, courseCode);
    assertGroupingUnlocked(ctx.db, courseCode);
    if (!/^[A-Z0-9-]{2,20}$/.test(code)) throw new HttpError(400, 'invalid_code', '匿名编号只能包含字母、数字和短横线（2-20 位）');
    const conflict = findGlobalCodeConflict(ctx.db, courseCode, code);
    if (conflict) throw new HttpError(409, 'duplicate_code', conflict);
    const info = ctx.db.prepare(`INSERT INTO participants (course_id, anon_code, claim_code, stratum, allocation, is_demo, created_at)
                                 VALUES (?, ?, ?, ?, 'unassigned', 0, ?)`)
      .run(courseCode, code, claimCode(), stratum, nowIso());
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'add_participant', code, JSON.stringify({ courseCode }));
    const fresh = ctx.db.prepare('SELECT * FROM participants WHERE id = ?').get(Number(info.lastInsertRowid));
    return {
      participant: {
        id: fresh.id,
        code: fresh.anon_code,
        claimCode: fresh.claim_code,
        courseId: fresh.course_id,
        stratum: fresh.stratum,
        allocation: fresh.allocation,
      },
    };
  });

  // 批量导入受试者名单（支持多行文本 "编号,分层" 或数组，自动全局查重并生成 6 位激活码）
  router.post('/api/assistant/participants/batch', async (ctx) => {
    const user = requireUser(ctx, ['assistant', 'admin']);
    const courseCode = String(ctx.body?.course || '').trim();
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    loadCourse(ctx.db, courseCode);
    assertGroupingUnlocked(ctx.db, courseCode);

    const rawEntries = [];
    if (Array.isArray(ctx.body?.items)) {
      for (const it of ctx.body.items) {
        rawEntries.push({ code: String(it?.code || '').trim().toUpperCase(), stratum: String(it?.stratum || '').trim() });
      }
    } else if (typeof ctx.body?.text === 'string') {
      for (const rawLine of ctx.body.text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const parts = line.split(/[,，\t\s]+/).map((s) => s.trim()).filter(Boolean);
        if (!parts.length) continue;
        if (/^(anon_code|code|编号)$/i.test(parts[0])) continue;
        rawEntries.push({ code: parts[0].toUpperCase(), stratum: parts[1] || '' });
      }
    }
    if (!rawEntries.length) throw new HttpError(400, 'empty_batch', '请至少粘贴一行受试者编号（如 P-01,A）');
    if (rawEntries.length > 200) throw new HttpError(400, 'batch_too_large', '单次最多批量导入 200 名受试者');

    const added = [];
    const skipped = [];
    const seenInBatch = new Set();
    const now = nowIso();
    transaction(ctx.db, (db) => {
      const insert = db.prepare(`
        INSERT INTO participants (course_id, anon_code, claim_code, stratum, allocation, is_demo, created_at)
        VALUES (?, ?, ?, ?, 'unassigned', 0, ?)
      `);
      for (const entry of rawEntries) {
        const { code, stratum } = entry;
        if (!/^[A-Z0-9-]{2,20}$/.test(code)) {
          skipped.push({ code, reason: '编号格式不合法（需 2–20 位字母/数字/短横线）' });
          continue;
        }
        if (seenInBatch.has(code)) {
          skipped.push({ code, reason: '本次导入名单内重复' });
          continue;
        }
        const conflict = findGlobalCodeConflict(db, courseCode, code);
        if (conflict) {
          skipped.push({ code, reason: conflict });
          continue;
        }
        const claim = claimCode();
        const info = insert.run(courseCode, code, claim, stratum.slice(0, 20), now);
        seenInBatch.add(code);
        added.push({ id: Number(info.lastInsertRowid), code, claimCode: claim, stratum });
      }
    });
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'batch_add_participants', courseCode, JSON.stringify({ added: added.length, skipped: skipped.length }));
    return { ok: true, addedCount: added.length, skippedCount: skipped.length, added, skipped };
  });

  // 导出本课受试者激活码发放表（UTF-8 BOM CSV，Excel 双击不乱码）
  router.get('/api/assistant/participants/export-claims', async (ctx) => {
    const user = requireUser(ctx, ['assistant', 'admin']);
    const courseCode = String(ctx.query.get('course') || '').trim();
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    loadCourse(ctx.db, courseCode);
    const rows = ctx.db.prepare('SELECT anon_code, claim_code, stratum, group_code, allocation FROM participants WHERE course_id = ? ORDER BY anon_code')
      .all(courseCode);
    const lines = [
      'anon_code,claim_code,stratum,group_code,allocation',
      ...rows.map((r) => [r.anon_code, r.claim_code || '', r.stratum || '', r.group_code || '', r.allocation || ''].map(csvCell).join(',')),
    ];
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'export_participant_claims', courseCode, JSON.stringify({ count: rows.length }));
    ctx.res.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="claims-${encodeURIComponent(courseCode)}.csv"`,
      'cache-control': 'no-store',
    });
    ctx.res.end(`\uFEFF${lines.join('\r\n')}\r\n`);
    return null;
  });

  router.patch('/api/assistant/participants/:id', async (ctx) => {
    const user = requireUser(ctx, ['assistant', 'admin']);
    const participant = ctx.db.prepare('SELECT * FROM participants WHERE id = ?').get(Number(ctx.params.id));
    if (!participant) throw new HttpError(404, 'participant_not_found', '没有这名受试者');
    const stratum = typeof ctx.body?.stratum === 'string' ? ctx.body.stratum : participant.stratum;
    const allocation = ['unassigned', 'assigned', 'withdrawn'].includes(ctx.body?.allocation) ? ctx.body.allocation : participant.allocation;
    const group = ['coach', 'commentary', null].includes(ctx.body?.group) ? ctx.body.group : participant.group_code;
    const lockedRun = ctx.db.prepare('SELECT id FROM assignment_runs WHERE course_id = ? AND locked = 1 LIMIT 1').get(participant.course_id);
    if (lockedRun) {
      if (group !== participant.group_code || stratum !== participant.stratum) {
        throw new HttpError(409, 'grouping_locked', '该课程分组已锁定，禁止修改受试者组别或前测分层（仅允许标记退出）');
      }
      if (participant.allocation === 'withdrawn' && allocation !== 'withdrawn') {
        throw new HttpError(409, 'grouping_locked', '该课程分组已锁定，已退出的受试者不能重新激活分配');
      }
    }
    ctx.db.prepare('UPDATE participants SET stratum = ?, allocation = ?, group_code = ? WHERE id = ?')
      .run(stratum, allocation, group, participant.id);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'update_participant', participant.anon_code, JSON.stringify({ stratum, allocation, group }));
    return { participant: ctx.db.prepare('SELECT * FROM participants WHERE id = ?').get(participant.id) };
  });

  router.post('/api/assistant/grouping', async (ctx) => {
    const user = requireUser(ctx, ['assistant', 'admin']);
    const courseCode = String(ctx.body?.course || '');
    loadCourse(ctx.db, courseCode);
    const lockedRun = ctx.db.prepare('SELECT * FROM assignment_runs WHERE course_id = ? AND locked = 1').get(courseCode);
    if (lockedRun) throw new HttpError(409, 'grouping_locked', '分组已经由老师确认并锁定，不能再生成新的分组');
    const participants = ctx.db.prepare("SELECT * FROM participants WHERE course_id = ? AND allocation <> 'withdrawn' ORDER BY anon_code").all(courseCode);
    if (participants.length === 0) throw new HttpError(409, 'no_participants', '还没有可分配的受试者');
    const seed = String(ctx.body?.seed || '').trim() || newSeed();
    const result = stratifiedAssign(participants.map((p) => ({ code: p.anon_code, stratum: p.stratum })), seed);
    const info = ctx.db.prepare(`INSERT INTO assignment_runs (course_id, seed, created_by, created_at, locked, result_json)
                                 VALUES (?, ?, ?, ?, 0, ?)`)
      .run(courseCode, seed, user.username, nowIso(), JSON.stringify(result));
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'run_grouping', courseCode, JSON.stringify({ seed, totals: result.totals }));
    return { run: { id: Number(info.lastInsertRowid), seed, locked: false, result } };
  });

  router.post('/api/assistant/grouping/:id/lock', async (ctx) => {
    const user = requireUser(ctx, ['assistant', 'admin']);
    const run = ctx.db.prepare('SELECT * FROM assignment_runs WHERE id = ?').get(Number(ctx.params.id));
    if (!run) throw new HttpError(404, 'run_not_found', '没有这次分组');
    if (run.locked) throw new HttpError(409, 'already_locked', '这次分组已经锁定');
    const otherLocked = ctx.db.prepare('SELECT id FROM assignment_runs WHERE course_id = ? AND locked = 1 LIMIT 1').get(run.course_id);
    if (otherLocked) throw new HttpError(409, 'grouping_locked', '这门课程已有其他已锁定的分组批次，不能重复锁定');
    if (user.role === 'assistant' && !ctx.body?.confirmedByTeacher) {
      throw new HttpError(403, 'teacher_confirmation_required', '需要老师确认后才能锁定分组');
    }
    const result = JSON.parse(run.result_json || '{}');
    ctx.db.exec('BEGIN IMMEDIATE');
    try {
      for (const item of result.assignments || []) {
        ctx.db.prepare("UPDATE participants SET group_code = ?, allocation = 'assigned' WHERE course_id = ? AND anon_code = ? AND allocation <> 'withdrawn'")
          .run(item.group, run.course_id, item.code);
      }
      ctx.db.prepare('UPDATE assignment_runs SET locked = 1, locked_by = ?, locked_at = ? WHERE id = ?')
        .run(user.username, nowIso(), run.id);
      ctx.db.exec('COMMIT');
    } catch (error) {
      ctx.db.exec('ROLLBACK');
      throw error;
    }
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'lock_grouping', String(run.id), JSON.stringify({ seed: run.seed, confirmedByTeacher: Boolean(ctx.body?.confirmedByTeacher) }));
    return { ok: true, seed: run.seed, totals: result.totals };
  });

  router.patch('/api/assistant/session/:participantId', async (ctx) => {
    const user = requireUser(ctx, ['assistant', 'admin']);
    const participant = ctx.db.prepare('SELECT * FROM participants WHERE id = ?').get(Number(ctx.params.participantId));
    if (!participant) throw new HttpError(404, 'participant_not_found', '没有这名受试者');
    const body = ctx.body || {};
    const normalize = (value) => {
      if (value === null || value === undefined || value === '') return null;
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) throw new HttpError(400, 'invalid_time', `时间格式无法识别：${value}`);
      return d.toISOString();
    };
    const existing = ctx.db.prepare('SELECT * FROM pilot_sessions WHERE participant_id = ?').get(participant.id);
    const trainingEnd = body.trainingEndAt === undefined ? existing?.training_end_at ?? null : normalize(body.trainingEndAt);
    const retestAt = body.retestAt === undefined ? existing?.retest_at ?? null : normalize(body.retestAt);
    const missingReason = typeof body.missingReason === 'string' ? body.missingReason : existing?.missing_reason || '';
    const note = typeof body.note === 'string' ? body.note : existing?.note || '';
    const earlyVerified = body.earlyVerified === undefined ? (existing?.early_verified ? 1 : 0) : (body.earlyVerified ? 1 : 0);

    if (existing) {
      ctx.db.prepare(`UPDATE pilot_sessions SET training_end_at = ?, retest_at = ?, missing_reason = ?, note = ?,
                      early_verified = ?, updated_at = ? WHERE participant_id = ?`)
        .run(trainingEnd, retestAt, missingReason, note, earlyVerified, nowIso(), participant.id);
    } else {
      ctx.db.prepare(`INSERT INTO pilot_sessions (participant_id, training_end_at, retest_at, missing_reason, note, early_verified, updated_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(participant.id, trainingEnd, retestAt, missingReason, note, earlyVerified, nowIso());
    }
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'update_session', participant.anon_code, JSON.stringify({ trainingEnd, retestAt, missingReason, earlyVerified }));
    return { session: sessionSummary(ctx.db, ctx.db.prepare('SELECT * FROM participants WHERE id = ?').get(participant.id)) };
  });

  // 助教待办：缺测 / 提前待核 / 迟测待评 / 复习到期
  router.get('/api/assistant/todo', async (ctx) => {
    requireUser(ctx, ['assistant', 'admin']);
    const courses = ctx.query.get('course')
      ? [loadCourse(ctx.db, ctx.query.get('course'))]
      : ctx.db.prepare('SELECT * FROM courses ORDER BY sort_order').all();
    const items = [];
    const totals = { missing: 0, earlyPending: 0, latePending: 0, reviewDue: 0, blockedReview: 0 };
    for (const course of courses) {
      const stats = courseStats(ctx.db, course.code);
      const review = teacherReviewDue(ctx.db, course.code);
      for (const row of stats.rows) {
        if (row.state === 'missing') {
          totals.missing += 1;
          items.push({ course: course.code, type: 'missing', learnerCode: row.code, reason: row.reason || '缺测' });
        } else if (row.early && row.state === 'pending') {
          totals.earlyPending += 1;
          items.push({ course: course.code, type: 'early_pending', learnerCode: row.code, reason: '提前作答待核实' });
        } else if (row.late && row.state === 'pending') {
          totals.latePending += 1;
          items.push({ course: course.code, type: 'late_pending', learnerCode: row.code, reason: row.reason || '迟测待评' });
        }
      }
      totals.reviewDue += review.counts.due;
      totals.blockedReview += review.counts.blocked;
      if (review.counts.due) items.push({ course: course.code, type: 'review_due', count: review.counts.due, learners: review.learnersDue });
    }
    return { items: items.slice(0, 100), totals, now: nowIso() };
  });
}

