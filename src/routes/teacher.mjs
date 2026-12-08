import { networkInterfaces } from 'node:os';
import { HttpError } from '../http.mjs';
import { config } from '../config.mjs';
import { nowIso, transaction } from '../db.mjs';
import { requireUser } from '../auth.mjs';
import { courseStats, adjudicateParticipant } from '../domain/stats.mjs';
import { assess, sampleResult } from '../domain/checker.mjs';
import { trainingInsights, exerciseDrilldown } from '../domain/metrics.mjs';
import { teacherMastery, recordIndependentEvidence, syncExerciseKcEvidence } from '../domain/mastery.mjs';
import { teacherReviewDue, unblockReviewItemsForKp } from '../domain/review.mjs';
import { resolveLearnerAiConfig } from '../domain/learner-ai-config.mjs';
import { testChannels } from '../domain/notifications.mjs';
import { withAiContext } from '../ai/client.mjs';
import { listForms, listAllForms, upsertForm, deleteForm, syncFormsToPack } from '../domain/retest-forms.mjs';
import { validatePack, signoffStatus, exerciseContentHash, packContentHash } from '../domain/signoff.mjs';
import { createDraftVersionTx, latestPackVersion } from '../domain/packs.mjs';
import { applyKcsCsv, exportKcsCsv, knowledgeCoverage } from '../domain/kcs-import.mjs';
import { PILOT_KNOWLEDGE } from '../seed/knowledge-points.mjs';
import { autoGrade } from '../domain/scoring.mjs';
import { graderStatus } from '../ai/grader.mjs';
import { reserveAiCall } from '../ai/budget.mjs';
import { parseExercise, requireCourseAccess, loadCourse, activePack, rubricItemsFor, courseRetestRubric } from './shared.mjs';

function detectLanUrls() {
  const port = Number(config.port || 5178);
  const urls = [];
  try {
    const nets = networkInterfaces();
    for (const ifaces of Object.values(nets)) {
      for (const info of ifaces || []) {
        if (info && info.family === 'IPv4' && !info.internal && info.address) {
          urls.push(`http://${info.address}:${port}`);
        }
      }
    }
  } catch { /* ignore */ }
  return [...new Set(urls)];
}

function teacherCourses(ctx) {
  const user = requireUser(ctx, ['teacher', 'admin']);
  if (user.role === 'admin') return ctx.db.prepare('SELECT * FROM courses ORDER BY sort_order').all().map((c) => c.code);
  if (user.courseCode) return [user.courseCode];
  return ctx.db.prepare('SELECT * FROM courses ORDER BY sort_order').all().map((c) => c.code);
}

function packRow(db, id) {
  const row = db.prepare('SELECT * FROM pack_versions WHERE id = ?').get(Number(id));
  if (!row) throw new HttpError(404, 'pack_not_found', '没有这个题包版本');
  return row;
}

function signoffName(user) {
  return `${user.displayName}（${user.username}）`;
}

/** 草稿或暂停题包内容发生增删改后，自动失效整包签认与质量门快照，防止旧绿灯误导发布。 */
function invalidatePackMeta(db, packId) {
  db.prepare("UPDATE pack_versions SET content_hash = NULL, signed_off_by = NULL, signed_off_at = NULL, validation_json = '{}' WHERE id = ?")
    .run(packId);
}

/** 题包列表/详情的签认摘要：没有签认记录时不做逐题哈希，避免大课程列表变慢。 */
export function packSignoffSummary(db, packId) {
  const total = db.prepare('SELECT COUNT(*) AS n FROM exercises WHERE pack_version_id = ?').get(packId).n;
  const signedRows = db.prepare('SELECT COUNT(*) AS n FROM signoff_items WHERE pack_version_id = ?').get(packId).n;
  if (signedRows === 0) return { total, signed: 0, invalid: total, pending: total };
  const status = signoffStatus(db, packId);
  return { total: status.total, signed: status.signed, invalid: status.invalid, pending: status.invalid };
}

function packValidationSummary(db, pack) {
  let parsed = {};
  try { parsed = JSON.parse(pack.validation_json || '{}'); } catch { parsed = {}; }
  return {
    ok: parsed.ok ?? null,
    severe: (parsed.severe || []).length,
    warnings: (parsed.warnings || []).length,
    checkedAt: parsed.checkedAt || null,
  };
}

export default function register(router) {
  router.get('/api/teacher/overview', async (ctx) => {
    const codes = teacherCourses(ctx);
    const courses = codes.map((code) => {
      const stats = courseStats(ctx.db, code);
      if (!stats) return null;
      const packs = ctx.db.prepare('SELECT id, version_no, status, label, published_at, requires_signoff FROM pack_versions WHERE course_id = ? ORDER BY version_no DESC').all(code);
      return { ...stats, packs };
    }).filter(Boolean);
    return { courses, now: nowIso() };
  });

  router.get('/api/teacher/course/:code', async (ctx) => {
    requireUser(ctx, ['teacher', 'admin']);
    requireCourseAccess(ctx.user, ctx.params.code);
    const stats = courseStats(ctx.db, ctx.params.code);
    if (!stats) throw new HttpError(404, 'course_not_found', '没有这门课程');
    const participants = ctx.db.prepare('SELECT * FROM participants WHERE course_id = ? ORDER BY anon_code').all(ctx.params.code)
      .map((p) => {
        const row = adjudicateParticipant(ctx.db, p);
        const session = ctx.db.prepare('SELECT * FROM pilot_sessions WHERE participant_id = ?').get(p.id);
        return {
          id: p.id,
          code: p.anon_code,
          group: p.group_code,
          stratum: p.stratum,
          allocation: p.allocation,
          state: row.state,
          reason: row.reason || null,
          early: Boolean(row.early),
          late: Boolean(row.late),
          dueAt: row.dueAt || null,
          lateUntil: row.lateUntil || null,
          trainingEndAt: session?.training_end_at || null,
          blindCode: row.blindCode || null,
        };
      });
    const packs = ctx.db.prepare('SELECT id, version_no, status, label, published_at, created_at, note, requires_signoff, signed_off_by, signed_off_at, content_hash, validation_json FROM pack_versions WHERE course_id = ? ORDER BY version_no DESC').all(ctx.params.code)
      .map((pack) => ({
        ...pack,
        signoff: ['published', 'draft', 'paused'].includes(pack.status) ? packSignoffSummary(ctx.db, pack.id) : { total: 0, signed: 0, invalid: 0, pending: 0 },
        validation: packValidationSummary(ctx.db, pack),
      }));
    const samples = ctx.db.prepare('SELECT * FROM samples WHERE course_id = ? ORDER BY code').all(ctx.params.code);
    const review = teacherReviewDue(ctx.db, ctx.params.code);
    const retestForms = listAllForms(ctx.db, ctx.params.code);
    return { stats, participants, packs, samples, review, retestForms };
  });

  // ---- 等效复测卷（A/B 卷）可视化管理 ----
  router.get('/api/teacher/retest-forms', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = String(ctx.query.get('course') || user.courseCode || '').trim();
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    loadCourse(ctx.db, courseCode);
    return { course: courseCode, ...listAllForms(ctx.db, courseCode) };
  });

  router.post('/api/teacher/retest-forms', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = String(ctx.body?.course || user.courseCode || '').trim();
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    loadCourse(ctx.db, courseCode);
    const code = String(ctx.body?.code || '').trim().toUpperCase().slice(0, 20);
    const label = String(ctx.body?.label || code).trim().slice(0, 40);
    const exerciseCodes = Array.isArray(ctx.body?.exerciseCodes)
      ? [...new Set(ctx.body.exerciseCodes.map((s) => String(s || '').trim()).filter(Boolean))]
      : [];
    const active = ctx.body?.active === undefined ? true : Boolean(ctx.body.active);
    if (!code || !/^[A-Z0-9_-]{1,20}$/.test(code)) {
      throw new HttpError(400, 'invalid_form_code', '卷号请使用 1–20 位字母、数字或短横线（如 A、B、F1）');
    }
    if (!exerciseCodes.length) throw new HttpError(400, 'empty_form_items', '请至少选择 1 道复测题');
    let formId;
    try {
      formId = upsertForm(ctx.db, { courseCode, code, label: label || code, exerciseCodes, active });
    } catch (error) {
      throw new HttpError(400, 'invalid_retest_form', error.message);
    }
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'upsert_retest_form', `${courseCode}:${code}`, JSON.stringify({ formId, exerciseCodes, active }));
    return { ok: true, formId, ...listAllForms(ctx.db, courseCode) };
  });

  router.delete('/api/teacher/retest-forms/:id', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const row = ctx.db.prepare('SELECT * FROM retest_forms WHERE id = ?').get(Number(ctx.params.id));
    if (!row) throw new HttpError(404, 'form_not_found', '没有这套等效复测卷');
    requireCourseAccess(user, row.course_id);
    deleteForm(ctx.db, { courseCode: row.course_id, formId: row.id });
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'delete_retest_form', `${row.course_id}:${row.code}`, JSON.stringify({ formId: row.id }));
    return { ok: true, deletedId: row.id };
  });

  // ---- 题包版本 ----
  router.post('/api/teacher/packs/:course/new-version', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    requireCourseAccess(user, ctx.params.course);
    loadCourse(ctx.db, ctx.params.course);
    const label = String(ctx.body?.label || '');
    const created = transaction(ctx.db, (db) => createDraftVersionTx(db, ctx.params.course, { label, createdBy: user.username }));
    return { pack: packRow(ctx.db, created.id) };
  });

  router.post('/api/teacher/packs/:id/signoff', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const pack = packRow(ctx.db, ctx.params.id);
    requireCourseAccess(user, pack.course_id);
    if (pack.status === 'published') throw new HttpError(409, 'already_published', '已发布的题包不能再次签认；请新建版本后再签认');
    const exercises = ctx.db.prepare('SELECT * FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id').all(pack.id);
    const requested = Array.isArray(ctx.body?.exerciseIds)
      ? ctx.body.exerciseIds.map(Number).filter(Number.isFinite)
      : exercises.map((row) => row.id);
    const validIds = new Set(exercises.map((row) => row.id));
    for (const id of requested) {
      if (!validIds.has(id)) throw new HttpError(400, 'invalid_exercise', '签认清单里有不属于这个题包的题');
    }
    if (!requested.length) throw new HttpError(409, 'empty_pack', '题包里还没有题目，不能签认');
    const signer = signoffName(user);
    const signedAt = nowIso();
    const status = transaction(ctx.db, (db) => {
      const insert = db.prepare(`INSERT INTO signoff_items (pack_version_id, exercise_id, signed_off_by, signed_off_at, content_hash)
                                 VALUES (?, ?, ?, ?, ?)
                                 ON CONFLICT(pack_version_id, exercise_id) DO UPDATE SET
                                   signed_off_by = excluded.signed_off_by,
                                   signed_off_at = excluded.signed_off_at,
                                   content_hash = excluded.content_hash`);
      for (const row of exercises) {
        if (!requested.includes(row.id)) continue;
        insert.run(pack.id, row.id, signer, signedAt, exerciseContentHash(db, row));
      }
      const next = signoffStatus(db, pack.id);
      const allSigned = next.total > 0 && next.signed === next.total;
      db.prepare('UPDATE pack_versions SET signed_off_by = ?, signed_off_at = ?, content_hash = ? WHERE id = ?')
        .run(allSigned ? signer : pack.signed_off_by || null, allSigned ? signedAt : pack.signed_off_at || null, allSigned ? next.packHash : null, pack.id);
      return next;
    });
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'signoff_pack', String(pack.id), JSON.stringify({
        versionNo: pack.version_no, signedNow: requested.length, signed: status.signed, total: status.total, allSigned: status.signed === status.total,
      }));
    return { pack: packRow(ctx.db, pack.id), signoff: status };
  });

  // ---- 发布前质量门 ----
  router.post('/api/teacher/packs/:id/validate', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const pack = packRow(ctx.db, ctx.params.id);
    requireCourseAccess(user, pack.course_id);
    const pilotKcs = Boolean(PILOT_KNOWLEDGE[pack.course_id]);
    const result = validatePack(ctx.db, pack.id, { pilotKcs });
    const payload = { ...result, checkedAt: nowIso() };
    ctx.db.prepare('UPDATE pack_versions SET validation_json = ? WHERE id = ?').run(JSON.stringify(payload), pack.id);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'validate_pack', String(pack.id), JSON.stringify({ ok: result.ok, severe: result.severe.length, warnings: result.warnings.length }));
    return { validation: payload, signoff: signoffStatus(ctx.db, pack.id) };
  });

  router.post('/api/teacher/packs/:id/publish', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const pack = packRow(ctx.db, ctx.params.id);
    requireCourseAccess(user, pack.course_id);
    if (pack.status === 'published') throw new HttpError(409, 'already_published', '这一版已经发布');
    const exerciseCount = ctx.db.prepare('SELECT COUNT(*) AS n FROM exercises WHERE pack_version_id = ?').get(pack.id).n;
    if (!exerciseCount) throw new HttpError(409, 'empty_pack', '题包里还没有题目，不能发布');

    const pilotKcs = Boolean(PILOT_KNOWLEDGE[pack.course_id]);
    const validation = validatePack(ctx.db, pack.id, { pilotKcs });
    const status = signoffStatus(ctx.db, pack.id);
    const unsignedRequired = pack.requires_signoff === 1 && status.signed < status.total;
    if (validation.severe.length > 0) {
      throw new HttpError(409, 'invalid_content', `质量门拦下 ${validation.severe.length} 个严重问题，不能发布`, {
        severe: validation.severe.slice(0, 20),
        warnings: validation.warnings.slice(0, 20),
      });
    }
    if (ctx.config.mode === 'pilot' && unsignedRequired) {
      throw new HttpError(409, 'signoff_required', `试点模式下必须逐题签认后才能发布（已签认 ${status.signed}/${status.total}）`, {
        signed: status.signed, total: status.total,
      });
    }
    const validationPayload = {
      ...validation,
      checkedAt: nowIso(),
      demoRelease: ctx.config.mode !== 'pilot' && unsignedRequired ? '演示模式：未完成逐题签认，已记录警告后发布' : null,
    };
    transaction(ctx.db, (db) => {
      db.prepare("UPDATE pack_versions SET status = 'archived' WHERE course_id = ? AND status IN ('published','paused')").run(pack.course_id);
      db.prepare(`UPDATE pack_versions SET status = 'published', published_at = ?, published_by = ?, content_hash = ?, validation_json = ? WHERE id = ?`)
        .run(nowIso(), user.username, status.packHash, JSON.stringify(validationPayload), pack.id);
      syncFormsToPack(db, pack.course_id, pack.id);
      unblockReviewItemsForKp(db, { courseCode: pack.course_id });
    });
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'publish_pack', String(pack.id), JSON.stringify({
        versionNo: pack.version_no,
        contentHash: status.packHash,
        signed: status.signed,
        total: status.total,
        severe: 0,
        warnings: validation.warnings.length,
        demoUnsignedRelease: Boolean(validationPayload.demoRelease),
      }));
    return { pack: packRow(ctx.db, pack.id), signoff: status, validation: validationPayload };
  });

  router.post('/api/teacher/packs/:id/pause', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const pack = packRow(ctx.db, ctx.params.id);
    requireCourseAccess(user, pack.course_id);
    if (pack.status !== 'published') throw new HttpError(409, 'not_published', '只有已发布的版本可以暂停');
    ctx.db.prepare("UPDATE pack_versions SET status = 'paused' WHERE id = ?").run(pack.id);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'pause_pack', String(pack.id), JSON.stringify({ reason: ctx.body?.reason || '' }));
    return { pack: packRow(ctx.db, pack.id) };
  });

  router.post('/api/teacher/packs/:id/rollback', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const target = packRow(ctx.db, ctx.params.id);
    requireCourseAccess(user, target.course_id);
    if (!['archived', 'paused'].includes(target.status)) {
      throw new HttpError(409, 'invalid_rollback_target', '只能回滚到历史已发布或已暂停的版本，草稿请走发布流程');
    }
    if (target.status === 'paused' && target.requires_signoff === 1) {
      const status = signoffStatus(ctx.db, target.id);
      if (!target.signed_off_by || (ctx.config.mode === 'pilot' && status.signed < status.total)) {
        throw new HttpError(409, 'signoff_required', `暂停期间内容或知识点标签已变更，需重新签认后才能恢复发布（已签认 ${status.signed}/${status.total}）`, {
          signed: status.signed, total: status.total,
        });
      }
    }
    transaction(ctx.db, (db) => {
      db.prepare("UPDATE pack_versions SET status = 'archived' WHERE course_id = ? AND status IN ('published','paused')").run(target.course_id);
      db.prepare("UPDATE pack_versions SET status = 'published', published_at = ?, published_by = ? WHERE id = ?")
        .run(nowIso(), user.username, target.id);
      syncFormsToPack(db, target.course_id, target.id);
      unblockReviewItemsForKp(db, { courseCode: target.course_id });
    });
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'rollback_pack', String(target.id), JSON.stringify({ versionNo: target.version_no }));
    return { pack: packRow(ctx.db, target.id) };
  });

  router.get('/api/teacher/packs/:id/exercises', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const pack = packRow(ctx.db, ctx.params.id);
    requireCourseAccess(user, pack.course_id);
    const rows = ctx.db.prepare('SELECT * FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id').all(pack.id);
    const sign = signoffStatus(ctx.db, pack.id);
    const signedSet = new Set(sign.items.filter((i) => i.signed).map((i) => i.exerciseId));
    return {
      pack: { id: pack.id, versionNo: pack.version_no, status: pack.status, label: pack.label, courseId: pack.course_id },
      signoff: { signed: sign.signed, total: sign.total },
      exercises: rows.map((r) => {
        const parsed = parseExercise(r);
        return {
          id: r.id,
          code: r.code,
          role: r.role,
          kind: r.kind,
          title: r.title,
          material: r.material || '',
          question: r.question || '',
          requirement: r.requirement || '',
          commentary: r.commentary || '',
          pairCode: r.pair_code || '',
          rubric: parsed.rubric,
          hints: parsed.hints,
          checker: parsed.checker,
          sortOrder: r.sort_order,
          signed: signedSet.has(r.id),
        };
      }),
    };
  });

  router.get('/api/teacher/packs/:id/diff', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const pack = packRow(ctx.db, ctx.params.id);
    requireCourseAccess(user, pack.course_id);
    const base = ctx.db.prepare(`
      SELECT * FROM pack_versions
      WHERE course_id = ? AND id <> ? AND status IN ('published', 'paused', 'archived')
      ORDER BY CASE WHEN status = 'published' THEN 0 WHEN status = 'paused' THEN 1 ELSE 2 END, version_no DESC
      LIMIT 1
    `).get(pack.course_id, pack.id);
    const curRows = ctx.db.prepare('SELECT * FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id').all(pack.id);
    if (!base) {
      return {
        packId: pack.id,
        versionNo: pack.version_no,
        baseVersionNo: null,
        baseStatus: null,
        added: curRows.map((r) => ({ exerciseId: r.id, code: r.code, title: r.title, role: r.role, kind: r.kind })),
        removed: [],
        modified: [],
        unchangedCount: 0,
      };
    }
    const baseRows = ctx.db.prepare('SELECT * FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id').all(base.id);
    const kpSigMap = (packVersionId) => {
      const rows = ctx.db.prepare(`
        SELECT ek.exercise_id, k.code AS kp_code, ek.weight, ek.rubric_key
        FROM exercise_kc ek
        JOIN exercises e ON e.id = ek.exercise_id
        JOIN knowledge_points k ON k.id = ek.kp_id
        WHERE e.pack_version_id = ?
        ORDER BY ek.exercise_id, k.code, ek.rubric_key
      `).all(packVersionId);
      const map = new Map();
      for (const row of rows) {
        if (!map.has(row.exercise_id)) map.set(row.exercise_id, []);
        map.get(row.exercise_id).push(`${row.kp_code}:${Number(row.weight) || 0}:${row.rubric_key || ''}`);
      }
      return map;
    };
    const curKps = kpSigMap(pack.id);
    const baseKps = kpSigMap(base.id);
    const baseByCode = new Map(baseRows.map((r) => [r.code, r]));
    const curByCode = new Map(curRows.map((r) => [r.code, r]));
    const added = [];
    const removed = [];
    const modified = [];
    let unchangedCount = 0;
    const fieldLabels = {
      title: '标题',
      material: '材料',
      question: '问题',
      requirement: '作答要求',
      commentary: '参考解析',
      checker_json: '判题器',
      hints_json: '分级提示',
      rubric_json: '评分标准',
      role: '题目角色',
      kind: '题型',
      kps: '知识点与权重',
    };
    const fieldsToCheck = ['title', 'material', 'question', 'requirement', 'commentary', 'checker_json', 'hints_json', 'rubric_json', 'role', 'kind'];
    for (const r of curRows) {
      const prev = baseByCode.get(r.code);
      if (!prev) {
        added.push({ exerciseId: r.id, code: r.code, title: r.title, role: r.role, kind: r.kind });
      } else {
        const changed = fieldsToCheck.filter((f) => String(prev[f] || '') !== String(r[f] || ''));
        const prevSig = (baseKps.get(prev.id) || []).join('|');
        const curSig = (curKps.get(r.id) || []).join('|');
        if (prevSig !== curSig) changed.push('kps');
        if (changed.length) {
          modified.push({
            exerciseId: r.id,
            code: r.code,
            title: r.title,
            changedFields: changed,
            changedLabels: changed.map((f) => fieldLabels[f] || f),
          });
        } else {
          unchangedCount += 1;
        }
      }
    }
    for (const prev of baseRows) {
      if (!curByCode.has(prev.code)) {
        removed.push({ exerciseId: prev.id, code: prev.code, title: prev.title, role: prev.role, kind: prev.kind });
      }
    }
    return {
      packId: pack.id,
      versionNo: pack.version_no,
      baseVersionNo: base.version_no,
      baseStatus: base.status,
      added,
      removed,
      modified,
      unchangedCount,
    };
  });

  router.post('/api/teacher/packs/:id/exercises', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const pack = packRow(ctx.db, ctx.params.id);
    requireCourseAccess(user, pack.course_id);
    if (pack.status !== 'draft') throw new HttpError(409, 'immutable', '只有草稿版本可以新增题目；请先新建草稿版本');
    const role = ctx.body?.role === 'retest' ? 'retest' : 'training';
    const allowedKinds = ['choice', 'numeric', 'program', 'english', 'open'];
    const kind = allowedKinds.includes(ctx.body?.kind) ? ctx.body.kind : 'choice';
    const title = String(ctx.body?.title || '').trim();
    const question = String(ctx.body?.question || '').trim();
    if (!title) throw new HttpError(400, 'missing_title', '请填写题目标题');
    if (!question) throw new HttpError(400, 'missing_question', '请填写题目问题');
    let code = String(ctx.body?.code || '').trim().toUpperCase();
    if (!code) {
      let seq = (ctx.db.prepare('SELECT COUNT(*) AS n FROM exercises WHERE pack_version_id = ?').get(pack.id)?.n || 0) + 1;
      const prefix = role === 'retest' ? 'RT' : 'T';
      code = `${prefix}-${String(seq).padStart(3, '0')}`;
      while (ctx.db.prepare('SELECT 1 FROM exercises WHERE pack_version_id = ? AND code = ?').get(pack.id, code)) {
        seq += 1;
        code = `${prefix}-${String(seq).padStart(3, '0')}`;
      }
    } else if (ctx.db.prepare('SELECT 1 FROM exercises WHERE pack_version_id = ? AND code = ?').get(pack.id, code)) {
      throw new HttpError(409, 'duplicate_code', `题号 ${code} 在当前草稿题包中已存在`);
    }
    const maxSort = ctx.db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM exercises WHERE pack_version_id = ?').get(pack.id)?.n || 0;
    const defaultChecker = kind === 'choice'
      ? { kind: 'choice', options: [{ id: 'A', text: '选项 A' }, { id: 'B', text: '选项 B' }, { id: 'C', text: '选项 C' }, { id: 'D', text: '选项 D' }], answer: 'A', explain: '' }
      : kind === 'numeric'
        ? { kind: 'numeric', expected: 0, tolerance: 0.01, unit: '' }
        : kind === 'program'
          ? { kind: 'program', fields: ['x'], expected: 'x >= 0' }
          : { kind };
    const checker = ctx.body?.checker && typeof ctx.body.checker === 'object'
      ? { ...ctx.body.checker, kind: ctx.body.checker.kind || kind }
      : defaultChecker;
    const rubric = ctx.body?.rubric && typeof ctx.body.rubric === 'object'
      ? ctx.body.rubric
      : { items: [{ key: 'k', label: '核心判断准确' }], passAll: true };
    const hints = ctx.body?.hints && typeof ctx.body.hints === 'object'
      ? ctx.body.hints
      : { level1: { text: '回到题干的核心概念与限定条件。', question: '最关键的条件是哪一句？' }, level2: { text: '对照边界情况逐项排除。', question: '你打算先改哪一处？' } };
    const info = ctx.db.prepare(`
      INSERT INTO exercises (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json, insufficient_json, commentary, checker_json, pair_code, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, '', ?)
    `).run(
      pack.id, code, role, kind, title,
      String(ctx.body?.material || '').trim(),
      question,
      String(ctx.body?.requirement || '').trim(),
      JSON.stringify(rubric),
      JSON.stringify(hints),
      String(ctx.body?.commentary || '').trim(),
      JSON.stringify(checker),
      maxSort + 1,
    );
    const exId = Number(info.lastInsertRowid);
    invalidatePackMeta(ctx.db, pack.id);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'create_exercise', String(exId), JSON.stringify({ packId: pack.id, code, kind, role }));
    return { exercise: parseExercise(ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(exId)) };
  });

  // ---- 题包标准 JSON 导出与草稿导入 ----
  router.get('/api/teacher/packs/:id/export', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const pack = packRow(ctx.db, ctx.params.id);
    requireCourseAccess(user, pack.course_id);
    const rows = ctx.db.prepare('SELECT * FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id').all(pack.id);
    const kcMap = new Map();
    for (const kr of ctx.db.prepare(`
      SELECT ek.exercise_id, k.code AS kp_code, ek.weight, ek.rubric_key
      FROM exercise_kc ek JOIN knowledge_points k ON k.id = ek.kp_id
      JOIN exercises e ON e.id = ek.exercise_id WHERE e.pack_version_id = ?
    `).all(pack.id)) {
      if (!kcMap.has(kr.exercise_id)) kcMap.set(kr.exercise_id, []);
      kcMap.get(kr.exercise_id).push({ kpCode: kr.kp_code, weight: kr.weight, rubricKey: kr.rubric_key });
    }
    const payload = {
      schemaVersion: 1,
      exportedAt: nowIso(),
      course: pack.course_id,
      versionNo: pack.version_no,
      label: pack.label,
      exercises: rows.map((r) => {
        const parsed = parseExercise(r);
        return {
          code: r.code,
          role: r.role,
          kind: r.kind,
          title: r.title,
          material: r.material || '',
          question: r.question || '',
          requirement: r.requirement || '',
          commentary: r.commentary || '',
          pairCode: r.pair_code || '',
          sortOrder: r.sort_order,
          rubric: parsed.rubric,
          hints: parsed.hints,
          checker: parsed.checker,
          kps: kcMap.get(r.id) || [],
        };
      }),
    };
    ctx.res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="pack-${pack.course_id}-v${pack.version_no}.json"`,
      'cache-control': 'no-store',
    });
    ctx.res.end(JSON.stringify(payload, null, 2));
    return null;
  });

  router.post('/api/teacher/packs/:id/import-exercises', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const pack = packRow(ctx.db, ctx.params.id);
    requireCourseAccess(user, pack.course_id);
    if (pack.status !== 'draft') throw new HttpError(409, 'immutable', '只能导入到草稿版本；请先新建草稿版本');
    const rawList = Array.isArray(ctx.body?.exercises) ? ctx.body.exercises : (Array.isArray(ctx.body?.pack?.exercises) ? ctx.body.pack.exercises : null);
    if (!rawList || rawList.length === 0) throw new HttpError(400, 'empty_import', 'JSON 中缺少 exercises 题目数组');
    if (rawList.length > 300) throw new HttpError(400, 'too_many', '单次最多导入 300 道题目');
    const replace = Boolean(ctx.body?.replace);
    const allowedKinds = new Set(['choice', 'numeric', 'program', 'english', 'open']);
    const kpByCode = new Map(
      ctx.db.prepare('SELECT id, code FROM knowledge_points WHERE course_id = ?').all(pack.course_id).map((k) => [k.code, k.id]),
    );
    const stats = transaction(ctx.db, (db) => {
      let added = 0;
      let updated = 0;
      let skipped = 0;
      let maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM exercises WHERE pack_version_id = ?').get(pack.id)?.n || 0;
      for (const item of rawList) {
        const code = String(item?.code || '').trim().toUpperCase();
        const title = String(item?.title || '').trim();
        const question = String(item?.question || '').trim();
        if (!code || !title || !question) { skipped += 1; continue; }
        const role = item?.role === 'retest' ? 'retest' : 'training';
        const kind = allowedKinds.has(item?.kind) ? item.kind : 'choice';
        const material = String(item?.material || '').trim();
        const requirement = String(item?.requirement || '').trim();
        const commentary = String(item?.commentary || '').trim();
        const pairCode = String(item?.pairCode || '').trim();
        const rubricJson = JSON.stringify(item?.rubric && typeof item.rubric === 'object' ? item.rubric : { items: [{ key: 'k', label: '核心判断准确' }], passAll: true });
        const hintsJson = JSON.stringify(item?.hints && typeof item.hints === 'object' ? item.hints : {});
        const checkerJson = JSON.stringify(
          item?.checker && typeof item.checker === 'object'
            ? { ...item.checker, kind: item.checker.kind || kind }
            : { kind },
        );
        const existing = db.prepare('SELECT id FROM exercises WHERE pack_version_id = ? AND code = ?').get(pack.id, code);
        let exId;
        if (existing) {
          if (!replace) { skipped += 1; continue; }
          db.prepare(`
            UPDATE exercises SET role = ?, kind = ?, title = ?, material = ?, question = ?, requirement = ?,
              rubric_json = ?, hints_json = ?, commentary = ?, checker_json = ?, pair_code = ?
            WHERE id = ?
          `).run(role, kind, title, material, question, requirement, rubricJson, hintsJson, commentary, checkerJson, pairCode, existing.id);
          exId = existing.id;
          updated += 1;
        } else {
          maxSort += 1;
          const info = db.prepare(`
            INSERT INTO exercises (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json, insufficient_json, commentary, checker_json, pair_code, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?)
          `).run(pack.id, code, role, kind, title, material, question, requirement, rubricJson, hintsJson, commentary, checkerJson, pairCode, maxSort);
          exId = Number(info.lastInsertRowid);
          added += 1;
        }
        if (Array.isArray(item?.kps)) {
          for (const tag of item.kps) {
            const kpId = kpByCode.get(String(tag?.kpCode || ''));
            if (!kpId) continue;
            db.prepare('INSERT OR REPLACE INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, ?, ?)')
              .run(exId, kpId, Number(tag?.weight) || 0, String(tag?.rubricKey || ''));
          }
        }
      }
      if (added > 0 || updated > 0) invalidatePackMeta(db, pack.id);
      return { added, updated, skipped };
    });
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'import_pack_exercises', String(pack.id), JSON.stringify({ ...stats, replace }));
    return { ok: true, packId: pack.id, ...stats };
  });

  // ---- 一键克隆草稿题（同考点姊妹题/变式题快速出题） ----
  router.post('/api/teacher/exercises/:id/duplicate', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const src = ctx.db.prepare(`
      SELECT e.*, p.course_id AS course_code, p.status AS pack_status
      FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id WHERE e.id = ?
    `).get(Number(ctx.params.id));
    if (!src) throw new HttpError(404, 'exercise_not_found', '没有这道题');
    requireCourseAccess(user, src.course_code);
    if (src.pack_status !== 'draft') {
      throw new HttpError(409, 'draft_required', '只能在草稿版本里克隆题目，请先点击「新建草稿」');
    }
    const prefix = src.role === 'retest' ? 'R-' : 'T-';
    let seq = 1;
    let code = '';
    while (!code) {
      const candidate = `${prefix}${String(seq).padStart(2, '0')}`;
      if (!ctx.db.prepare('SELECT 1 AS ok FROM exercises WHERE pack_version_id = ? AND code = ?').get(src.pack_version_id, candidate)) {
        code = candidate;
      }
      seq += 1;
    }
    const duplicated = transaction(ctx.db, (db) => {
      const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM exercises WHERE pack_version_id = ?').get(src.pack_version_id)?.n || 0;
      const newTitle = `${src.title}（副本）`.slice(0, 120);
      const info = db.prepare(`
        INSERT INTO exercises (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json, insufficient_json, commentary, checker_json, pair_code, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        src.pack_version_id, code, src.role, src.kind, newTitle,
        src.material || '', src.question || '', src.requirement || '',
        src.rubric_json || '{}', src.hints_json || '{}', src.insufficient_json || '{}',
        src.commentary || '', src.checker_json || '{}', src.pair_code || '', maxSort + 1,
      );
      const newId = Number(info.lastInsertRowid);
      const kcs = db.prepare('SELECT kp_id, weight, rubric_key FROM exercise_kc WHERE exercise_id = ?').all(src.id);
      for (const kc of kcs) {
        db.prepare('INSERT INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, ?, ?)')
          .run(newId, kc.kp_id, kc.weight || 0, kc.rubric_key || '');
      }
      invalidatePackMeta(db, src.pack_version_id);
      return db.prepare('SELECT * FROM exercises WHERE id = ?').get(newId);
    });
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'duplicate_exercise', String(duplicated.id), JSON.stringify({ fromId: src.id, fromCode: src.code, code }));
    return { exercise: parseExercise(duplicated) };
  });

  // ---- 调整草稿题顺序（上移 / 下移） ----
  router.post('/api/teacher/exercises/:id/move', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const src = ctx.db.prepare(`
      SELECT e.*, p.course_id AS course_code, p.status AS pack_status
      FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id WHERE e.id = ?
    `).get(Number(ctx.params.id));
    if (!src) throw new HttpError(404, 'exercise_not_found', '没有这道题');
    requireCourseAccess(user, src.course_code);
    if (src.pack_status !== 'draft') {
      throw new HttpError(409, 'draft_required', '只能在草稿版本中调整题目顺序');
    }
    const dir = ctx.body?.direction === 'down' ? 'down' : 'up';
    const moved = transaction(ctx.db, (db) => {
      const rows = db.prepare('SELECT id, sort_order FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id').all(src.pack_version_id);
      const idx = rows.findIndex((r) => r.id === src.id);
      const swapIdx = dir === 'up' ? idx - 1 : idx + 1;
      if (idx < 0 || swapIdx < 0 || swapIdx >= rows.length) return false;
      // 规范化为连续 1..N 顺序并交换相邻两题
      const ordered = rows.map((r) => r.id);
      [ordered[idx], ordered[swapIdx]] = [ordered[swapIdx], ordered[idx]];
      const stmt = db.prepare('UPDATE exercises SET sort_order = ? WHERE id = ?');
      ordered.forEach((exId, pos) => stmt.run(pos + 1, exId));
      invalidatePackMeta(db, src.pack_version_id);
      return true;
    });
    if (moved) {
      ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
        .run(nowIso(), user.role, user.username, 'move_exercise', String(src.id), JSON.stringify({ code: src.code, direction: dir }));
    }
    return { ok: true, moved };
  });

  // ---- AI 自动生成变式题审阅与一键采纳转正 ----
  router.get('/api/teacher/ai-variants', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = ctx.query.get('course') || user.courseCode;
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    loadCourse(ctx.db, courseCode);
    const rows = ctx.db.prepare(`
      SELECT e.id, e.code, e.title, e.material, e.question, e.commentary, e.pack_version_id,
             p.version_no, p.status AS pack_status,
             l.created_at AS generated_at, l.reason, k.id AS kp_id, k.name AS kp_name
      FROM exercises e
      JOIN pack_versions p ON p.id = e.pack_version_id
      LEFT JOIN ai_generated_log l ON l.exercise_id = e.id AND l.verdict = 'accepted'
      LEFT JOIN exercise_kc ek ON ek.exercise_id = e.id
      LEFT JOIN knowledge_points k ON k.id = ek.kp_id
      WHERE p.course_id = ? AND e.code LIKE 'AI-%'
      GROUP BY e.id
      ORDER BY e.id DESC LIMIT 40
    `).all(courseCode);
    const latestDraft = ctx.db.prepare("SELECT id FROM pack_versions WHERE course_id = ? AND status = 'draft' ORDER BY version_no DESC LIMIT 1").get(courseCode);
    const signedCodes = latestDraft
      ? new Set(ctx.db.prepare(`
        SELECT e.code FROM signoff_items si JOIN exercises e ON e.id = si.exercise_id
        WHERE si.pack_version_id = ?
      `).all(latestDraft.id).map((r) => r.code))
      : new Set();
    return {
      course: courseCode,
      items: rows.map((r) => ({
        exerciseId: r.id,
        code: r.code,
        title: r.title,
        material: r.material || '',
        question: r.question || '',
        commentary: r.commentary || '',
        kpId: r.kp_id || null,
        kpName: r.kp_name || '',
        packVersionNo: r.version_no,
        packStatus: r.pack_status,
        generatedAt: r.generated_at || null,
        reason: r.reason || 'Maker-Checker 双盲验算通过',
        adoptedInDraft: signedCodes.has(r.code),
      })),
    };
  });

  router.post('/api/teacher/ai-variants/:exerciseId/adopt', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const source = ctx.db.prepare(`
      SELECT e.*, p.course_id AS course_code
      FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE e.id = ?
    `).get(Number(ctx.params.exerciseId));
    if (!source) throw new HttpError(404, 'exercise_not_found', '没有这道变式题');
    requireCourseAccess(user, source.course_code);
    const signer = signoffName(user);
    const signedAt = nowIso();
    const result = transaction(ctx.db, (db) => {
      let draft = db.prepare("SELECT * FROM pack_versions WHERE course_id = ? AND status = 'draft' ORDER BY version_no DESC LIMIT 1").get(source.course_code);
      let createdDraft = false;
      if (!draft) {
        const created = createDraftVersionTx(db, source.course_code, { createdBy: user.username, note: '采纳 AI 变式题自动创建的草稿版本' });
        draft = db.prepare('SELECT * FROM pack_versions WHERE id = ?').get(created.id);
        createdDraft = true;
      }
      let target = db.prepare('SELECT * FROM exercises WHERE pack_version_id = ? AND code = ?').get(draft.id, source.code);
      if (!target) {
        const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM exercises WHERE pack_version_id = ?').get(draft.id)?.n || 0;
        const info = db.prepare(`
          INSERT INTO exercises (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json, insufficient_json, commentary, checker_json, pair_code, sort_order)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          draft.id, source.code, source.role, source.kind, source.title, source.material, source.question,
          source.requirement, source.rubric_json, source.hints_json, source.insufficient_json, source.commentary,
          source.checker_json, source.pair_code || '', maxSort + 1,
        );
        const newId = Number(info.lastInsertRowid);
        const tags = db.prepare('SELECT kp_id, weight, rubric_key FROM exercise_kc WHERE exercise_id = ?').all(source.id);
        for (const t of tags) {
          db.prepare('INSERT OR REPLACE INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, ?, ?)').run(newId, t.kp_id, t.weight, t.rubric_key);
        }
        target = db.prepare('SELECT * FROM exercises WHERE id = ?').get(newId);
      }
      db.prepare(`INSERT INTO signoff_items (pack_version_id, exercise_id, signed_off_by, signed_off_at, content_hash)
                  VALUES (?, ?, ?, ?, ?)
                  ON CONFLICT(pack_version_id, exercise_id) DO UPDATE SET
                    signed_off_by = excluded.signed_off_by,
                    signed_off_at = excluded.signed_off_at,
                    content_hash = excluded.content_hash`)
        .run(draft.id, target.id, signer, signedAt, exerciseContentHash(db, target));
      return { draftId: draft.id, draftVersionNo: draft.version_no, createdDraft, exerciseId: target.id, code: target.code };
    });
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'adopt_ai_variant', String(result.exerciseId), JSON.stringify(result));
    return { ok: true, ...result };
  });

  router.patch('/api/teacher/exercises/:id', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const row = ctx.db.prepare('SELECT e.*, p.status AS pack_status, p.course_id AS course_code FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id WHERE e.id = ?')
      .get(Number(ctx.params.id));
    if (!row) throw new HttpError(404, 'exercise_not_found', '没有这道题');
    requireCourseAccess(user, row.course_code);
    if (row.pack_status !== 'draft') throw new HttpError(409, 'immutable', '已发布版本不可修改；请先新建草稿版本');
    const fields = ['title', 'material', 'question', 'requirement', 'commentary'];
    const jsonFields = { rubric: 'rubric_json', hints: 'hints_json', insufficient: 'insufficient_json', checker: 'checker_json' };
    const updates = [];
    const values = [];
    for (const field of fields) {
      if (typeof ctx.body?.[field] === 'string') { updates.push(`${field} = ?`); values.push(ctx.body[field]); }
    }
    for (const [key, column] of Object.entries(jsonFields)) {
      if (ctx.body?.[key] && typeof ctx.body[key] === 'object') { updates.push(`${column} = ?`); values.push(JSON.stringify(ctx.body[key])); }
    }
    if (!updates.length) return { ok: true, unchanged: true };
    values.push(row.id);
    ctx.db.prepare(`UPDATE exercises SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    invalidatePackMeta(ctx.db, row.pack_version_id);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'edit_exercise', String(row.id), JSON.stringify({ fields: Object.keys(ctx.body || {}) }));
    return { exercise: parseExercise(ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(row.id)) };
  });

  // ---- 教师草稿实时试判沙盒（验证数值容差/单位/程序表达式与选项配置） ----
  router.post('/api/teacher/exercises/:id/try', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const row = ctx.db.prepare('SELECT e.*, p.course_id AS course_code FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id WHERE e.id = ?')
      .get(Number(ctx.params.id));
    if (!row) throw new HttpError(404, 'exercise_not_found', '没有这道题');
    requireCourseAccess(user, row.course_code);
    const parsed = parseExercise(row);
    const checkerOverride = ctx.body?.checker && typeof ctx.body.checker === 'object' ? ctx.body.checker : null;
    const targetEx = {
      ...parsed,
      ...(typeof ctx.body?.material === 'string' ? { material: ctx.body.material } : {}),
      ...(typeof ctx.body?.question === 'string' ? { question: ctx.body.question } : {}),
      ...(typeof ctx.body?.requirement === 'string' ? { requirement: ctx.body.requirement } : {}),
      ...(checkerOverride ? { checker: { ...parsed.checker, ...checkerOverride } } : {}),
    };
    const body = String(ctx.body?.body ?? '');
    const assessment = assess(targetEx, body);
    const findingMessages = (assessment.findings || []).map((f) => f.message);
    return {
      verdict: assessment.verdict,
      kind: assessment.kind,
      findings: findingMessages,
      feedback: findingMessages.length ? findingMessages.join('；') : '未发现可核对的差异',
      detail: assessment.detail || {},
    };
  });

  router.delete('/api/teacher/exercises/:id', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const row = ctx.db.prepare('SELECT e.*, p.status AS pack_status, p.course_id AS course_code FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id WHERE e.id = ?')
      .get(Number(ctx.params.id));
    if (!row) throw new HttpError(404, 'exercise_not_found', '没有这道题');
    requireCourseAccess(user, row.course_code);
    if (row.pack_status !== 'draft') throw new HttpError(409, 'immutable', '只能删除草稿版本里的题目');
    ctx.db.prepare('DELETE FROM signoff_items WHERE exercise_id = ?').run(row.id);
    ctx.db.prepare('DELETE FROM exercise_kc WHERE exercise_id = ?').run(row.id);
    ctx.db.prepare('DELETE FROM exercises WHERE id = ?').run(row.id);
    invalidatePackMeta(ctx.db, row.pack_version_id);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'delete_exercise', String(row.id), JSON.stringify({ packId: row.pack_version_id, code: row.code }));
    return { ok: true, deletedId: row.id, code: row.code };
  });

  // ---- 质量样例 ----
  function runOneSampleRow(db, sample) {
    const exerciseRow = sample.pack_version_id
      ? db.prepare('SELECT * FROM exercises WHERE pack_version_id = ? AND code = ?').get(sample.pack_version_id, sample.exercise_code)
      : null;
    const exercise = exerciseRow || db.prepare(`
      SELECT e.* FROM exercises e
      JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE p.course_id = ? AND e.code = ?
      ORDER BY CASE WHEN p.status = 'published' THEN 0 WHEN p.status = 'draft' THEN 1 WHEN p.status = 'paused' THEN 2 ELSE 3 END,
               p.version_no DESC, e.id DESC
      LIMIT 1
    `).get(sample.course_id, sample.exercise_code);
    if (!exercise) throw new HttpError(409, 'exercise_missing', '这份样例关联的题目在本课程中不存在');
    const parsed = parseExercise(exercise);
    const assessment = assess(parsed, sample.sample_body);
    const result = sampleResult(sample.expected_type, sample.expected_verdict, assessment.verdict);
    db.prepare('UPDATE samples SET actual_verdict = ?, result = ?, evidence = ?, updated_at = ? WHERE id = ?')
      .run(assessment.verdict, result, `自动检查：${(assessment.findings || []).map((f) => f.message).join(' / ') || '未发现问题'}`.slice(0, 500), nowIso(), sample.id);
    return {
      sample: db.prepare('SELECT * FROM samples WHERE id = ?').get(sample.id),
      findings: (assessment.findings || []).map((f) => f.message),
      verdict: assessment.verdict,
      result,
    };
  }

  router.post('/api/teacher/samples', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = String(ctx.body?.course || user.courseCode || '').trim();
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    loadCourse(ctx.db, courseCode);
    const exerciseCode = String(ctx.body?.exerciseCode || '').trim();
    const sampleBody = String(ctx.body?.sampleBody ?? '').trim();
    if (!exerciseCode) throw new HttpError(400, 'missing_exercise', '请指定样例关联的题号');
    if (!sampleBody) throw new HttpError(400, 'empty_body', '样例作答内容不能为空');
    const expectedType = ['correct', 'typical_error', 'insufficient'].includes(ctx.body?.expectedType)
      ? ctx.body.expectedType
      : 'correct';
    const expectedVerdict = ['accept', 'deny', 'ask'].includes(ctx.body?.expectedVerdict)
      ? ctx.body.expectedVerdict
      : (expectedType === 'correct' ? 'accept' : expectedType === 'insufficient' ? 'ask' : 'deny');
    let packVersionId = ctx.body?.packVersionId ? Number(ctx.body.packVersionId) : null;
    if (packVersionId) {
      const pack = ctx.db.prepare('SELECT id, course_id FROM pack_versions WHERE id = ?').get(packVersionId);
      if (!pack || pack.course_id !== courseCode) packVersionId = null;
    }
    let seq = (ctx.db.prepare('SELECT COUNT(*) AS n FROM samples WHERE course_id = ?').get(courseCode)?.n || 0) + 1;
    let code = `S-${String(seq).padStart(2, '0')}`;
    while (ctx.db.prepare('SELECT 1 FROM samples WHERE course_id = ? AND code = ?').get(courseCode, code)) {
      seq += 1;
      code = `S-${String(seq).padStart(2, '0')}`;
    }
    const info = ctx.db.prepare(`
      INSERT INTO samples (course_id, code, expected_type, pack_version_id, exercise_code, sample_body, expected_verdict, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(courseCode, code, expectedType, packVersionId, exerciseCode, sampleBody.slice(0, 2000), expectedVerdict, nowIso());
    const created = ctx.db.prepare('SELECT * FROM samples WHERE id = ?').get(Number(info.lastInsertRowid));
    let runOut = { sample: created, findings: [], verdict: null, result: '' };
    try {
      runOut = runOneSampleRow(ctx.db, created);
    } catch { /* 若草稿题尚未就绪则保留刚创建的样例 */ }
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'create_sample', String(created.id), JSON.stringify({ courseCode, code, exerciseCode, expectedType }));
    return runOut;
  });

  router.post('/api/teacher/samples/run-all', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = String(ctx.body?.course || ctx.query.get('course') || user.courseCode || '').trim();
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    loadCourse(ctx.db, courseCode);
    const rows = ctx.db.prepare('SELECT * FROM samples WHERE course_id = ? ORDER BY code').all(courseCode);
    let ran = 0;
    let matched = 0;
    let mismatched = 0;
    let skipped = 0;
    const items = [];
    for (const sample of rows) {
      try {
        const res = runOneSampleRow(ctx.db, sample);
        ran += 1;
        if (res.result === '一致') matched += 1;
        else mismatched += 1;
        items.push({ id: sample.id, code: sample.code, result: res.result, verdict: res.verdict });
      } catch (error) {
        skipped += 1;
        items.push({ id: sample.id, code: sample.code, result: '跳过', error: error.message });
      }
    }
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'run_all_samples', courseCode, JSON.stringify({ total: rows.length, ran, matched, mismatched, skipped }));
    return { ok: true, course: courseCode, total: rows.length, ran, matched, mismatched, skipped, items };
  });

  router.post('/api/teacher/samples/:id/run', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const sample = ctx.db.prepare('SELECT * FROM samples WHERE id = ?').get(Number(ctx.params.id));
    if (!sample) throw new HttpError(404, 'sample_not_found', '没有这份样例');
    requireCourseAccess(user, sample.course_id);
    return runOneSampleRow(ctx.db, sample);
  });

  router.patch('/api/teacher/samples/:id', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const sample = ctx.db.prepare('SELECT * FROM samples WHERE id = ?').get(Number(ctx.params.id));
    if (!sample) throw new HttpError(404, 'sample_not_found', '没有这份样例');
    requireCourseAccess(user, sample.course_id);
    const expected = ['accept', 'deny', 'ask', null].includes(ctx.body?.expectedVerdict) ? ctx.body.expectedVerdict : sample.expected_verdict;
    const reviewer = typeof ctx.body?.reviewer === 'string' ? ctx.body.reviewer : sample.reviewer;
    const evidence = typeof ctx.body?.evidence === 'string' ? ctx.body.evidence : sample.evidence;
    const actual = ctx.body?.actualVerdict === undefined ? sample.actual_verdict : ctx.body.actualVerdict;
    const result = sampleResult(sample.expected_type, expected, actual);
    ctx.db.prepare('UPDATE samples SET expected_verdict = ?, reviewer = ?, evidence = ?, actual_verdict = ?, result = ?, updated_at = ? WHERE id = ?')
      .run(expected, reviewer, evidence, actual, result, nowIso(), sample.id);
    return { sample: ctx.db.prepare('SELECT * FROM samples WHERE id = ?').get(sample.id) };
  });

  // ---- 盲评 ----
  router.get('/api/teacher/scoring', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = ctx.query.get('course') || user.courseCode;
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    const course = loadCourse(ctx.db, courseCode);
    const courseRubric = courseRetestRubric(ctx.db, courseCode);
    const rows = ctx.db.prepare(`
      SELECT a.id AS attempt_id, a.body, a.created_at, a.course_id,
             e.rubric_json,
             s.blind_code, s.verdict, s.k, s.l, s.m, s.evidence, s.locked_at,
             p.group_code
      FROM attempts a
      JOIN scores s ON s.attempt_id = a.id
      LEFT JOIN exercises e ON e.id = a.exercise_id
      LEFT JOIN participants p ON p.id = a.participant_id
      WHERE a.course_id = ? AND a.stage = 'retest_first'
      ORDER BY a.created_at DESC
    `).all(courseCode);
    return {
      course: { code: course.code, name: course.name },
      rubric: courseRubric,
      items: rows.map((r) => ({
        attemptId: r.attempt_id,
        blindCode: r.blind_code,
        body: r.body,
        submittedAt: r.created_at,
        verdict: r.verdict,
        k: r.k,
        l: r.l,
        m: r.m,
        evidence: r.evidence,
        lockedAt: r.locked_at,
        rubric: rubricItemsFor({ rubric_json: r.rubric_json }, courseCode),
        // 盲评：锁定前不返回组别
        group: r.locked_at ? r.group_code : null,
      })),
    };
  });

  router.post('/api/teacher/scores', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const attemptId = Number(ctx.body?.attemptId);
    const attempt = ctx.db.prepare('SELECT * FROM attempts WHERE id = ?').get(attemptId);
    if (!attempt) throw new HttpError(404, 'attempt_not_found', '没有这次复测');
    requireCourseAccess(user, attempt.course_id);
    const score = ctx.db.prepare('SELECT * FROM scores WHERE attempt_id = ?').get(attemptId);
    if (!score) throw new HttpError(404, 'score_not_found', '这一次还没有评分记录');
    if (score.locked_at) throw new HttpError(409, 'locked', '评分已锁定，不能再次修改');

    const exRow = ctx.db.prepare('SELECT rubric_json FROM exercises WHERE id = ?').get(attempt.exercise_id);
    const rubric = rubricItemsFor(exRow, attempt.course_id);
    const keys = rubric.map((item) => item.key);
    const num = (v) => (v === 0 || v === 1 ? v : undefined);
    const vals = { k: null, l: null, m: null };
    for (const item of rubric) {
      const v = num(ctx.body?.[item.key]);
      if (v === undefined) throw new HttpError(400, 'incomplete', `请给出「${item.label}」的评分`);
      vals[item.key] = v;
    }

    const pass = keys.length > 0 && keys.every((key) => vals[key] === 1);
    const lock = Boolean(ctx.body?.lock);
    ctx.db.prepare(`UPDATE scores SET k = ?, l = ?, m = ?, verdict = ?, evidence = ?, reviewer_id = ?,
                    locked_at = COALESCE(locked_at, ?) WHERE attempt_id = ?`)
      .run(vals.k, vals.l, vals.m, pass ? 'pass' : 'fail', String(ctx.body?.evidence || ''), user.id, lock ? nowIso() : null, attemptId);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, lock ? 'lock_score' : 'save_score', String(attemptId), JSON.stringify({ ...vals, pass }));
    if (lock) recordIndependentEvidence(ctx.db, attemptId);
    return { score: ctx.db.prepare('SELECT * FROM scores WHERE attempt_id = ?').get(attemptId) };
  });

  // ---- 自动判分 + 人工抽检 ----
  router.get('/api/teacher/review', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = ctx.query.get('course') || user.courseCode;
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    const course = loadCourse(ctx.db, courseCode);
    const rubrics = courseRetestRubric(ctx.db, courseCode);
    const rows = ctx.db.prepare(`
      SELECT a.id AS attempt_id, a.body, a.explanation, a.created_at,
             e.rubric_json,
             s.blind_code, s.verdict, s.k, s.l, s.m, s.evidence, s.source, s.model,
             s.ai_detail, s.spot_check, s.reviewed_at, s.locked_at, s.review_note, p.group_code
      FROM attempts a
      JOIN scores s ON s.attempt_id = a.id
      LEFT JOIN exercises e ON e.id = a.exercise_id
      LEFT JOIN participants p ON p.id = a.participant_id
      WHERE a.course_id = ? AND a.stage = 'retest_first'
      ORDER BY (s.verdict = 'pending') DESC, s.spot_check DESC, a.created_at DESC
    `).all(courseCode);

    const items = rows.map((r) => {
      let detail = {};
      try { detail = JSON.parse(r.ai_detail || '{}'); } catch { detail = {}; }
      const needsReview = r.verdict === 'pending' || (r.spot_check === 1 && !r.reviewed_at);
      return {
        attemptId: r.attempt_id,
        blindCode: r.blind_code,
        body: r.body,
        explanation: r.explanation,
        submittedAt: r.created_at,
        verdict: r.verdict,
        k: r.k,
        l: r.l,
        m: r.m,
        evidence: r.evidence,
        source: r.source,
        model: r.model,
        spotCheck: Boolean(r.spot_check),
        reviewedAt: r.reviewed_at,
        note: (detail.notes || []).join('；'),
        needsReview,
        rubric: rubricItemsFor({ rubric_json: r.rubric_json }, courseCode),
        group: r.locked_at ? r.group_code : null,
      };
    });

    return {
      course: { code: course.code, name: course.name },
      rubric: rubrics,
      stats: {
        total: items.length,
        auto: items.filter((i) => i.source === 'ai' || i.source === 'mixed').length,
        pending: items.filter((i) => i.verdict === 'pending').length,
        spotCheck: items.filter((i) => i.spotCheck).length,
        reviewed: items.filter((i) => i.reviewedAt).length,
      },
      items,
    };
  });

  router.post('/api/teacher/review', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const attemptId = Number(ctx.body?.attemptId);
    const attempt = ctx.db.prepare('SELECT * FROM attempts WHERE id = ?').get(attemptId);
    if (!attempt) throw new HttpError(404, 'attempt_not_found', '没有这次复测');
    requireCourseAccess(user, attempt.course_id);
    const score = ctx.db.prepare('SELECT * FROM scores WHERE attempt_id = ?').get(attemptId);
    if (!score) throw new HttpError(404, 'score_not_found', '这一次还没有评分记录');

    const confirmOnly = Boolean(ctx.body?.confirm);
    if (confirmOnly) {
      if (score.verdict === 'pending') throw new HttpError(409, 'nothing_to_confirm', '这一条还没有判定结果，请直接给出评分');
      ctx.db.prepare('UPDATE scores SET reviewed_at = ?, reviewer_id = ?, review_note = ? WHERE attempt_id = ?')
        .run(nowIso(), user.id, String(ctx.body?.note || '抽检通过：判定与依据一致'), attemptId);
      ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
        .run(nowIso(), user.role, user.username, 'confirm_score', String(attemptId), '{}');
      return { score: ctx.db.prepare('SELECT * FROM scores WHERE attempt_id = ?').get(attemptId) };
    }

    const exRow = ctx.db.prepare('SELECT rubric_json FROM exercises WHERE id = ?').get(attempt.exercise_id);
    const rubric = rubricItemsFor(exRow, attempt.course_id);
    const keys = rubric.map((item) => item.key);
    const num = (v) => (v === 0 || v === 1 ? v : undefined);
    const vals = { k: null, l: null, m: null };
    for (const item of rubric) {
      const v = num(ctx.body?.[item.key]);
      if (v === undefined) throw new HttpError(400, 'incomplete', `请给出「${item.label}」的评分`);
      vals[item.key] = v;
    }
    const pass = keys.length > 0 && keys.every((key) => vals[key] === 1);
    ctx.db.prepare(`UPDATE scores SET k = ?, l = ?, m = ?, verdict = ?, evidence = ?, source = 'human',
                    reviewer_id = ?, reviewed_at = ?, review_note = ?, locked_at = COALESCE(locked_at, ?)
                    WHERE attempt_id = ?`)
      .run(vals.k, vals.l, vals.m, pass ? 'pass' : 'fail',
        String(ctx.body?.evidence || score.evidence || ''), user.id, nowIso(),
        String(ctx.body?.note || '人工复核后改判'), nowIso(), attemptId);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'override_score', String(attemptId), JSON.stringify({ ...vals, pass }));
    // 人工改判会覆盖同一批独立证据并重算掌握度
    recordIndependentEvidence(ctx.db, attemptId);
    return { score: ctx.db.prepare('SELECT * FROM scores WHERE attempt_id = ?').get(attemptId) };
  });

  // ---- 知识点与掌握度 ----
  function knowledgePanel(db, courseCode) {
    // 知识点编辑面向“最新版本”（通常是刚新建的草稿）；不用 activePack，避免教师改到已发布版本
    const pack = latestPackVersion(db, courseCode);
    const kps = (pack
      ? db.prepare(`
          SELECT k.*, (
            SELECT COUNT(*) FROM exercise_kc ek
            JOIN exercises e ON e.id = ek.exercise_id
            WHERE ek.kp_id = k.id AND e.pack_version_id = ?
          ) AS exercise_count
          FROM knowledge_points k WHERE k.course_id = ? ORDER BY k.sort_order, k.id
        `).all(pack.id, courseCode)
      : db.prepare(`
          SELECT k.*, 0 AS exercise_count
          FROM knowledge_points k WHERE k.course_id = ? ORDER BY k.sort_order, k.id
        `).all(courseCode)
    ).map((kp) => ({
      id: kp.id,
      code: kp.code,
      name: kp.name,
      source: kp.source,
      sortOrder: kp.sort_order,
      exerciseCount: kp.exercise_count,
    }));
    const exercises = pack ? db.prepare('SELECT id, code, role, kind, title FROM exercises WHERE pack_version_id = ? ORDER BY sort_order, id').all(pack.id) : [];
    const tagRows = pack ? db.prepare(`
      SELECT ek.exercise_id, ek.kp_id, ek.weight, ek.rubric_key
      FROM exercise_kc ek
      JOIN knowledge_points k ON k.id = ek.kp_id
      WHERE k.course_id = ? AND ek.exercise_id IN (SELECT id FROM exercises WHERE pack_version_id = ?)
    `).all(courseCode, pack.id) : [];
    const tagsByExercise = new Map();
    for (const row of tagRows) {
      if (!tagsByExercise.has(row.exercise_id)) tagsByExercise.set(row.exercise_id, []);
      tagsByExercise.get(row.exercise_id).push(row);
    }
    const tagged = exercises.filter((ex) => (tagsByExercise.get(ex.id) || []).length > 0).length;
    return {
      kps,
      exercises: exercises.map((ex) => {
        const tags = tagsByExercise.get(ex.id) || [];
        return {
          id: ex.id,
          code: ex.code,
          role: ex.role,
          kind: ex.kind,
          title: ex.title,
          kpIds: tags.map((tag) => tag.kp_id),
          weights: Object.fromEntries(tags.map((tag) => [tag.kp_id, tag.weight])),
          rubricKeys: Object.fromEntries(tags.map((tag) => [tag.kp_id, tag.rubric_key])),
        };
      }),
      coverage: { tagged, total: exercises.length, ratio: exercises.length ? Math.round((tagged / exercises.length) * 1000) / 1000 : 0 },
    };
  }

  router.get('/api/teacher/knowledge', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = ctx.query.get('course') || user.courseCode;
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    const course = loadCourse(ctx.db, courseCode);
    return { course: { code: course.code, name: course.name }, ...knowledgePanel(ctx.db, courseCode), coverageDetail: knowledgeCoverage(ctx.db, courseCode) };
  });

  router.get('/api/teacher/knowledge/export', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = ctx.query.get('course') || user.courseCode;
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    const csv = exportKcsCsv(ctx.db, courseCode);
    ctx.res.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="kcs-${courseCode}.csv"`,
      'cache-control': 'no-store',
    });
    ctx.res.end(`\uFEFF${csv}`);
    return null;
  });

  router.post('/api/teacher/knowledge/import', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = String(ctx.body?.course || user.courseCode || '');
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    const csv = String(ctx.body?.csv || '');
    if (!csv.trim()) throw new HttpError(400, 'empty_csv', 'CSV 内容为空');
    const pack = ctx.db.prepare('SELECT * FROM pack_versions WHERE course_id = ? ORDER BY version_no DESC LIMIT 1').get(courseCode);
    if (!pack) throw new HttpError(409, 'no_pack', '这门课还没有题包');
    if (pack.status !== 'draft') {
      throw new HttpError(409, 'draft_required', '知识点标签属于签认内容：请先「新建草稿」版本，再导入 CSV');
    }
    let report;
    try {
      report = applyKcsCsv(ctx.db, {
        course: courseCode, csv, replace: Boolean(ctx.body?.replace), packId: pack.id,
        actor: { kind: user.role, name: user.username },
      });
    } catch (error) {
      throw new HttpError(400, 'import_failed', error.message);
    }
    return { report };
  });

  router.post('/api/teacher/knowledge', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = String(ctx.body?.course || user.courseCode || '');
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    loadCourse(ctx.db, courseCode);
    const name = String(ctx.body?.name || '').trim();
    if (!name) throw new HttpError(400, 'empty_name', '请填写知识点名称');
    if (name.length > 40) throw new HttpError(400, 'too_long', '知识点名称不要超过 40 字');
    let seq = 1;
    let code = '';
    while (!code) {
      const candidate = `T-${String(seq).padStart(2, '0')}`;
      if (!ctx.db.prepare('SELECT 1 AS ok FROM knowledge_points WHERE course_id = ? AND code = ?').get(courseCode, candidate)) code = candidate;
      seq += 1;
    }
    const sort = (ctx.db.prepare('SELECT MAX(sort_order) AS n FROM knowledge_points WHERE course_id = ?').get(courseCode).n || 0) + 1;
    const info = ctx.db.prepare(`INSERT INTO knowledge_points (course_id, code, name, sort_order, source, created_at, updated_at)
                                 VALUES (?, ?, ?, ?, 'teacher', ?, ?)`)
      .run(courseCode, code, name, sort, nowIso(), nowIso());
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'create_knowledge_point', String(Number(info.lastInsertRowid)), JSON.stringify({ courseCode, name }));
    return { kp: ctx.db.prepare('SELECT * FROM knowledge_points WHERE id = ?').get(Number(info.lastInsertRowid)) };
  });

  router.patch('/api/teacher/knowledge/:id', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const kp = ctx.db.prepare('SELECT * FROM knowledge_points WHERE id = ?').get(Number(ctx.params.id));
    if (!kp) throw new HttpError(404, 'kp_not_found', '没有这个知识点');
    requireCourseAccess(user, kp.course_id);
    const updates = [];
    const values = [];
    if (typeof ctx.body?.name === 'string') {
      const name = ctx.body.name.trim();
      if (!name) throw new HttpError(400, 'empty_name', '知识点名称不能为空');
      if (name.length > 40) throw new HttpError(400, 'too_long', '知识点名称不要超过 40 字');
      updates.push('name = ?'); values.push(name);
    }
    if (Number.isFinite(Number(ctx.body?.sortOrder))) {
      updates.push('sort_order = ?'); values.push(Number(ctx.body.sortOrder));
    }
    if (!updates.length) return { kp };
    // 教师改过的知识点保持 source=teacher，后续 seed 不再覆盖
    updates.push("source = 'teacher'", 'updated_at = ?');
    values.push(nowIso(), kp.id);
    ctx.db.prepare(`UPDATE knowledge_points SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'edit_knowledge_point', String(kp.id), JSON.stringify({ fields: Object.keys(ctx.body || {}) }));
    return { kp: ctx.db.prepare('SELECT * FROM knowledge_points WHERE id = ?').get(kp.id) };
  });

  router.patch('/api/teacher/exercises/:id/knowledge', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const row = ctx.db.prepare(`
      SELECT e.*, p.course_id AS course_code, p.status AS pack_status
      FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id WHERE e.id = ?
    `).get(Number(ctx.params.id));
    if (!row) throw new HttpError(404, 'exercise_not_found', '没有这道题');
    requireCourseAccess(user, row.course_code);
    // 知识点标签进签认哈希：已发布题包不能直接改标签，必须新建版本（或暂停后重签）
    if (row.pack_status === 'published') {
      throw new HttpError(409, 'published_tag_edit_forbidden', '知识点标签属于签认内容：已发布题包请先新建版本再改标签，或暂停题包并重新签认');
    }
    if (!['draft', 'paused'].includes(row.pack_status)) {
      throw new HttpError(409, 'immutable', '历史版本的题不能修改标签');
    }
    const rawIds = Array.isArray(ctx.body?.kpIds) ? ctx.body.kpIds.map(Number).filter(Number.isFinite) : [];
    const weights = ctx.body?.weights && typeof ctx.body.weights === 'object' ? ctx.body.weights : null;
    const rubricKeys = ctx.body?.rubricKeys && typeof ctx.body.rubricKeys === 'object' ? ctx.body.rubricKeys : null;
    const validKps = ctx.db.prepare('SELECT id FROM knowledge_points WHERE course_id = ?').all(row.course_code).map((kp) => kp.id);
    for (const id of rawIds) {
      if (!validKps.includes(id)) throw new HttpError(400, 'invalid_kp', '知识点不属于这门课程');
    }
    const sync = transaction(ctx.db, (db) => {
      const existingByKp = new Map(
        db.prepare('SELECT kp_id, weight, rubric_key FROM exercise_kc WHERE exercise_id = ?').all(row.id)
          .map((r) => [r.kp_id, r]),
      );
      db.prepare('DELETE FROM exercise_kc WHERE exercise_id = ?').run(row.id);
      for (const kpId of [...new Set(rawIds)]) {
        const prev = existingByKp.get(kpId) || null;
        const hasWeightInput = weights && (Object.hasOwn(weights, kpId) || Object.hasOwn(weights, String(kpId)));
        let weight = prev ? Number(prev.weight) || 0 : 0;
        if (hasWeightInput) {
          const rawWeight = Number(weights[kpId] ?? weights[String(kpId)] ?? 0);
          weight = rawWeight >= 1 && rawWeight <= 5 ? rawWeight : 0;
        }
        const hasRubricInput = rubricKeys && (Object.hasOwn(rubricKeys, kpId) || Object.hasOwn(rubricKeys, String(kpId)));
        const rubricKey = hasRubricInput
          ? String(rubricKeys[kpId] ?? rubricKeys[String(kpId)] ?? '')
          : String(prev?.rubric_key || '');
        db.prepare('INSERT INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, ?, ?)')
          .run(row.id, kpId, weight, rubricKey);
      }
      return syncExerciseKcEvidence(db, row.id);
    });
    if (row.pack_status === 'paused') {
      // 暂停版本改标签后，整体签认失效，需重新签认后才能再次发布
      ctx.db.prepare("UPDATE pack_versions SET content_hash = NULL, signed_off_by = NULL, signed_off_at = NULL, validation_json = '{}' WHERE id = (SELECT pack_version_id FROM exercises WHERE id = ?)")
        .run(row.id);
    }
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'tag_exercise', String(row.id), JSON.stringify({
        kpIds: rawIds,
        packStatus: row.pack_status,
        masterySync: '标签变更导致掌握度定向重算',
        ...sync,
      }));
    return { exercise: { id: row.id, kpIds: [...new Set(rawIds)] }, masterySync: sync };
  });

  router.get('/api/teacher/mastery', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = ctx.query.get('course') || user.courseCode;
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    const course = loadCourse(ctx.db, courseCode);
    const data = teacherMastery(ctx.db, courseCode);
    return { course: { code: course.code, name: course.name }, ...data };
  });

  router.get('/api/teacher/review-due', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = ctx.query.get('course') || user.courseCode;
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    loadCourse(ctx.db, courseCode);
    return { course: courseCode, ...teacherReviewDue(ctx.db, courseCode) };
  });

  router.get('/api/teacher/retest-forms', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = ctx.query.get('course') || user.courseCode;
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    return { course: courseCode, forms: listForms(ctx.db, courseCode) };
  });

  router.post('/api/teacher/notifications/test', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const result = await testChannels();
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'test_notify_channels', 'notifications', JSON.stringify(result.channels));
    return result;
  });

  // ---- 训练卡点报表 ----
  router.get('/api/teacher/training-insights', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = ctx.query.get('course') || user.courseCode;
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    const course = loadCourse(ctx.db, courseCode);

    const exerciseId = Number(ctx.query.get('exerciseId') || 0);
    if (exerciseId) {
      const row = ctx.db.prepare(`
        SELECT e.*, p.course_id AS course_code FROM exercises e
        JOIN pack_versions p ON p.id = e.pack_version_id WHERE e.id = ?
      `).get(exerciseId);
      if (!row || row.course_code !== courseCode) throw new HttpError(404, 'exercise_not_found', '没有这道训练题');
      return {
        course: { code: course.code, name: course.name },
        exercise: { id: row.id, code: row.code, title: row.title, kind: row.kind, role: row.role },
        rows: exerciseDrilldown(ctx.db, courseCode, exerciseId),
      };
    }

    const data = trainingInsights(ctx.db, courseCode);
    const stats = courseStats(ctx.db, courseCode);
    return {
      course: { code: course.code, name: course.name },
      ...data,
      late: stats?.late || { pass: 0, fail: 0, pending: 0 },
      retestWindow: stats?.retestWindow || null,
      lanUrls: detectLanUrls(),
    };
  });

  // ---- 补判：把 pending 的复测重新自动判一次（幂等，不新增评分行） ----
  router.post('/api/teacher/grading/retry', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const attemptId = Number(ctx.body?.attemptId);
    const attempt = ctx.db.prepare('SELECT * FROM attempts WHERE id = ?').get(attemptId);
    if (!attempt || attempt.stage !== 'retest_first') throw new HttpError(404, 'attempt_not_found', '没有这次复测作答');
    requireCourseAccess(user, attempt.course_id);
    const score = ctx.db.prepare('SELECT * FROM scores WHERE attempt_id = ?').get(attemptId);
    if (!score) throw new HttpError(404, 'score_not_found', '这一次还没有评分记录');
    if (score.locked_at) {
      return { unchanged: true, reason: '这条评分已锁定，重跑不会改变结果', score };
    }

    const exerciseRow = ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(attempt.exercise_id);
    if (!exerciseRow) throw new HttpError(404, 'exercise_not_found', '这次复测关联的题目不存在');
    const exercise = parseExercise(exerciseRow);
    const learner = ctx.db.prepare('SELECT * FROM learners WHERE id = ?').get(attempt.learner_id);
    if (!learner) throw new HttpError(404, 'learner_not_found', '这次复测关联的学习者不存在');

    const hasByok = Boolean(resolveLearnerAiConfig(ctx.db, attempt.learner_id));
    const graderReady = withAiContext({ db: ctx.db, learnerId: attempt.learner_id }, () => graderStatus().configured);
    const consentModel = Boolean(learner.consent_model);
    if (!consentModel) {
      throw new HttpError(409, 'consent_missing', '学生未同意把作答交给外部模型：只能保持待人工复核，不能重跑模型判分');
    }
    const allowModel = consentModel && graderReady;
    let note = null;
    if (!graderReady) note = '服务端与学生端均未配置模型：只重跑了规则可判部分';
    if (allowModel && !hasByok) {
      const budget = reserveAiCall(ctx.ipHash);
      if (!budget.ok) throw new HttpError(429, 'ai_budget_exhausted', '模型调用额度已用完，请稍后再试或人工评分');
    }

    const graded = await withAiContext({ db: ctx.db, purpose: 'teacher_retry_grade', learnerId: attempt.learner_id }, () => autoGrade(ctx.db, {
      attempt: { id: attemptId, body: attempt.body, explanation: attempt.explanation || '' },
      exercise,
      courseCode: attempt.course_id,
      allowModel,
    }));
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'retry_grade', String(attemptId), JSON.stringify({
        allowModel, graderReady, source: graded.source, verdict: graded.verdict,
      }));
    if (graded.verdict !== 'pending') recordIndependentEvidence(ctx.db, attemptId);
    const fresh = ctx.db.prepare('SELECT * FROM scores WHERE attempt_id = ?').get(attemptId);
    return {
      unchanged: false,
      note,
      autoGraded: { source: graded.source, verdict: graded.verdict, done: graded.verdict !== 'pending' },
      score: fresh,
    };
  });

  // ---- 导出 ----
  router.get('/api/teacher/export', async (ctx) => {
    const user = requireUser(ctx, ['teacher', 'admin']);
    const courseCode = ctx.query.get('course') || user.courseCode;
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    requireCourseAccess(user, courseCode);
    const course = loadCourse(ctx.db, courseCode);
    const pack = activePack(ctx.db, courseCode);
    const participants = ctx.db.prepare('SELECT * FROM participants WHERE course_id = ? ORDER BY anon_code').all(courseCode);
    const formByParticipant = new Map(ctx.db.prepare(`
      SELECT a.participant_id, f.code FROM attempts a JOIN retest_forms f ON f.id = a.retest_form_id
      WHERE a.course_id = ? AND a.stage = 'retest_first'
    `).all(courseCode).map((row) => [row.participant_id, row.code]));
    const header = ['课程', '匿名编号', '组别', '前测分层', '分配状态', '练习结束时刻', '48小时应测时刻', '实际复测时刻', '到测情况', '复测判定', '盲评码', '题包版本', '迟测窗口截止', '复测卷'];
    const rows = participants.map((p) => {
      const row = adjudicateParticipant(ctx.db, p);
      const session = ctx.db.prepare('SELECT * FROM pilot_sessions WHERE participant_id = ?').get(p.id);
      const arrival = row.state === 'missing'
        ? '缺测'
        : row.state === 'pending'
          ? (row.early ? '提前（待核）' : row.late ? '迟测（待评）' : '待结案')
          : row.early ? '提前（待核）' : row.late ? '迟测' : '按时';
      const verdictLabel = row.state === 'pass'
        ? (row.late ? '达标（迟测）' : '达标')
        : row.state === 'fail'
          ? (row.late ? '未达标（迟测）' : '未达标')
          : row.state === 'missing' ? '缺测' : '待定';
      return [
        course.name,
        p.anon_code,
        p.group_code === 'coach' ? '陪练组' : p.group_code === 'commentary' ? '讲评组' : '未分组',
        p.stratum,
        p.allocation === 'assigned' ? '已分配' : p.allocation === 'withdrawn' ? '退出' : '未分配',
        session?.training_end_at || '',
        row.dueAt || '',
        session?.retest_at || '',
        arrival,
        verdictLabel,
        row.blindCode || '',
        pack ? `v${pack.version_no}` : '',
        row.lateUntil || '',
        formByParticipant.get(p.id) || '',
      ];
    });
    // 防 CSV 公式注入：以 = + - @ 开头的单元格加前导单引号，Excel 不会当公式执行
    const csvCell = (value) => {
      let text = String(value ?? '');
      if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const csv = [header, ...rows].map((line) => line.map(csvCell).join(',')).join('\r\n');
    ctx.res.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${courseCode}-results.csv"`,
      'cache-control': 'no-store',
    });
    ctx.res.end(`\uFEFF${csv}`);
    return null;
  });
}
