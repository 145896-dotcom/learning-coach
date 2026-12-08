import { createReadStream, existsSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { HttpError } from '../http.mjs';
import { nowIso, getMeta } from '../db.mjs';
import { requireUser } from '../auth.mjs';
import { createBackup, listBackups, verifyBackupFile } from '../backup.mjs';
import { modelStatus } from '../ai/client.mjs';
import { courseStats } from '../domain/stats.mjs';
import { config } from '../config.mjs';
import { usageSummary } from '../domain/ai-usage.mjs';
import { purgeExpiredLearners } from '../domain/privacy.mjs';

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function countIf(db, name) {
  return tableExists(db, name) ? db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get().n : 0;
}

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

export default function register(router) {
  router.get('/api/admin/usage', async (ctx) => {
    requireUser(ctx, ['admin']);
    const days = Math.min(Number(ctx.query.get('days') || 7), 90);
    return usageSummary(ctx.db, { days });
  });

  router.get('/api/admin/system', async (ctx) => {
    requireUser(ctx, ['admin']);
    const counts = {};
    for (const table of ['users', 'courses', 'pack_versions', 'exercises', 'participants', 'learners', 'attempts', 'scores', 'samples', 'audits',
      'knowledge_points', 'exercise_kc', 'mastery_events', 'mastery', 'attempt_metrics', 'consent_events', 'signoff_items',
      'review_items', 'review_logs', 'notifications', 'ai_usage']) {
      if (tableExists(ctx.db, table)) counts[table] = ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    }
    const observability = {
      pendingGrading: ctx.db.prepare("SELECT COUNT(*) AS n FROM scores WHERE verdict = 'pending'").get().n,
      lateRetests: ctx.db.prepare("SELECT COUNT(*) AS n FROM attempts WHERE stage = 'retest_first' AND late = 1").get().n,
      modelFallbacks: ctx.db.prepare("SELECT COUNT(*) AS n FROM audits WHERE action = 'model_fallback'").get().n,
      reviewDue: countIf(ctx.db, 'review_items') > 0 ? ctx.db.prepare("SELECT COUNT(*) AS n FROM review_items WHERE due_at <= ? AND state != 'paused'").get(nowIso()).n : 0,
      notifUnread: countIf(ctx.db, 'notifications') > 0 ? ctx.db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL').get().n : 0,
      consentEvents: countIf(ctx.db, 'consent_events'),
    };
    return {
      mode: config.mode,
      seededAt: getMeta(ctx.db, 'seeded_at'),
      dbFile: config.dbFile,
      retestDelayHours: config.retestDelayHours,
      retestOnTimeGraceHours: config.retestOnTimeGraceHours,
      retestLateHours: config.retestLateHours,
      dataRetentionDays: config.dataRetentionDays,
      passGapPoints: config.passGapPoints,
      spotCheckPercent: config.spotCheckPercent,
      model: modelStatus(),
      grading: {
        auto: ctx.db.prepare("SELECT COUNT(*) AS n FROM scores WHERE source IN ('ai','mixed')").get().n,
        human: ctx.db.prepare("SELECT COUNT(*) AS n FROM scores WHERE source = 'human'").get().n,
        pending: ctx.db.prepare("SELECT COUNT(*) AS n FROM scores WHERE verdict = 'pending'").get().n,
        spotCheck: ctx.db.prepare('SELECT COUNT(*) AS n FROM scores WHERE spot_check = 1').get().n,
        reviewed: ctx.db.prepare('SELECT COUNT(*) AS n FROM scores WHERE reviewed_at IS NOT NULL').get().n,
      },
      observability,
      aiUsage: tableExists(ctx.db, 'ai_usage') ? usageSummary(ctx.db, { days: 7 }) : { totals: { calls: 0 }, byDay: [], byPurpose: [] },
      aiTeacher: {
        conceptGuides: countIf(ctx.db, 'concept_guides'),
        milestones: countIf(ctx.db, 'course_milestones'),
        generatedAccepted: tableExists(ctx.db, 'ai_generated_log') ? ctx.db.prepare("SELECT COUNT(*) AS n FROM ai_generated_log WHERE verdict = 'accepted'").get().n : 0,
        generatedRejected: tableExists(ctx.db, 'ai_generated_log') ? ctx.db.prepare("SELECT COUNT(*) AS n FROM ai_generated_log WHERE verdict = 'rejected'").get().n : 0,
        recentGenerated: tableExists(ctx.db, 'ai_generated_log')
          ? ctx.db.prepare('SELECT id, course_id, kp_id, exercise_id, verdict, reason, created_at FROM ai_generated_log ORDER BY id DESC LIMIT 10').all()
          : [],
      },
      counts,
      backups: listBackups().slice(0, 8),
      retentionPreview: (() => {
        const r = purgeExpiredLearners(ctx.db, { apply: false });
        return { days: r.days, cutoff: r.cutoff, expiredCount: r.candidates.length };
      })(),
      lanUrls: detectLanUrls(),
      port: config.port,
      now: nowIso(),
    };
  });

  // 只读干跑预览：展示超期未活跃学习者数量（绝不执行删除）
  router.get('/api/admin/retention-preview', async (ctx) => {
    requireUser(ctx, ['admin']);
    const rawDays = ctx.query.get('days');
    const days = rawDays !== null && rawDays !== '' ? Number(rawDays) : config.dataRetentionDays;
    const res = purgeExpiredLearners(ctx.db, { days, apply: false });
    return {
      days: res.days,
      cutoff: res.cutoff,
      dryRun: true,
      expiredCount: res.candidates.length,
      sample: res.candidates.slice(0, 10).map((c) => ({ anonCode: c.anon_code, lastSeenAt: c.last_seen_at })),
    };
  });

  router.post('/api/admin/backup', async (ctx) => {
    const user = requireUser(ctx, ['admin']);
    const result = createBackup(ctx.db, { label: user.username });
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'backup', 'database', JSON.stringify({ name: result.name }));
    if (!result.ok) throw new HttpError(500, 'backup_failed', result.reason || '备份失败');
    return { backup: result };
  });

  router.get('/api/admin/backups', async (ctx) => {
    requireUser(ctx, ['admin']);
    return { backups: listBackups() };
  });

  router.post('/api/admin/backups/verify', async (ctx) => {
    const user = requireUser(ctx, ['admin']);
    const items = listBackups().map((item) => {
      const check = verifyBackupFile(item.path);
      return {
        name: item.name,
        size: item.size,
        modifiedAt: item.modifiedAt,
        integrityOk: Boolean(check.ok),
        integrityMessage: check.message || '',
      };
    });
    const okCount = items.filter((i) => i.integrityOk).length;
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'verify_backups', 'database', JSON.stringify({ total: items.length, ok: okCount }));
    return { total: items.length, okCount, failedCount: items.length - okCount, backups: items };
  });

  router.get('/api/admin/backups/:name/download', async (ctx) => {
    const user = requireUser(ctx, ['admin']);
    const name = String(ctx.params.name || '').trim();
    if (!/^[A-Za-z0-9._-]+\.db$/.test(name) || name.includes('..')) {
      throw new HttpError(400, 'invalid_backup_name', '非法备份文件名');
    }
    const baseDir = resolve(config.backupDir);
    const abs = resolve(join(baseDir, name));
    if (!abs.startsWith(baseDir + sep) || !existsSync(abs)) {
      throw new HttpError(404, 'backup_not_found', '备份文件不存在');
    }
    const stat = statSync(abs);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'download_backup', name, JSON.stringify({ size: stat.size }));
    ctx.res.writeHead(200, {
      'content-type': 'application/vnd.sqlite3',
      'content-disposition': `attachment; filename="${name}"`,
      'content-length': stat.size,
      'cache-control': 'no-store',
    });
    await new Promise((resolveStream, rejectStream) => {
      const stream = createReadStream(abs);
      stream.on('error', rejectStream);
      ctx.res.on('finish', resolveStream);
      ctx.res.on('close', resolveStream);
      stream.pipe(ctx.res);
    });
    return null;
  });

  router.get('/api/admin/audit', async (ctx) => {
    requireUser(ctx, ['admin']);
    const limit = Math.min(Number(ctx.query.get('limit') || 100), 500);
    const rows = ctx.db.prepare('SELECT * FROM audits ORDER BY id DESC LIMIT ?').all(limit);
    return {
      audits: rows.map((r) => ({
        id: r.id,
        at: r.at,
        actorKind: r.actor_kind,
        actorName: r.actor_name,
        action: r.action,
        target: r.target,
        detail: (() => { try { return JSON.parse(r.detail_json); } catch { return {}; } })(),
      })),
    };
  });

  // 匿名结果导出（JSON）：默认不含作答正文；full=1 才含正文，且写审计、只允许管理员
  router.get('/api/admin/export', async (ctx) => {
    const user = requireUser(ctx, ['admin']);
    const full = String(ctx.query.get('full') || '') === '1';
    const courses = ctx.db.prepare('SELECT * FROM courses ORDER BY sort_order').all();
    const attemptRows = ctx.db.prepare(`
      SELECT a.id, a.course_id, a.exercise_id, a.stage, a.mode, a.early, a.late, a.created_at,
             l.anon_code, a.participant_id, a.body
      FROM attempts a JOIN learners l ON l.id = a.learner_id ORDER BY a.id
    `).all().map((row) => {
      const item = {
        id: row.id, courseId: row.course_id, exerciseId: row.exercise_id, learner: row.anon_code,
        stage: row.stage, mode: row.mode, early: row.early, late: row.late, createdAt: row.created_at,
      };
      return item;
    });
    const scoreRows = ctx.db.prepare(`
      SELECT s.attempt_id, s.verdict, s.k, s.l, s.m, s.source, s.model, s.spot_check, s.reviewed_at, a.course_id
      FROM scores s JOIN attempts a ON a.id = s.attempt_id ORDER BY s.attempt_id
    `).all();
    const masteryRows = countIf(ctx.db, 'mastery_events') ? ctx.db.prepare(`
      SELECT m.learner_id, l.anon_code, m.kp_id, k.course_id, k.name AS kp_name,
             m.independent_theta, m.scaffold_theta, m.independent_count, m.scaffold_count, m.independently_mastered
      FROM mastery m JOIN learners l ON l.id = m.learner_id JOIN knowledge_points k ON k.id = m.kp_id
      ORDER BY m.learner_id, m.kp_id
    `).all() : [];
    const metricsRows = countIf(ctx.db, 'attempt_metrics') ? ctx.db.prepare(`
      SELECT m.attempt_id, a.course_id, m.verdict, m.hint_count, m.rounds, m.duration_sec
      FROM attempt_metrics m JOIN attempts a ON a.id = m.attempt_id ORDER BY m.attempt_id
    `).all() : [];
    const knowledge = countIf(ctx.db, 'knowledge_points') ? ctx.db.prepare(`
      SELECT k.id, k.course_id, k.code, k.name, k.source,
             (
               SELECT COUNT(*) FROM exercise_kc ek
               JOIN exercises e ON e.id = ek.exercise_id
               WHERE ek.kp_id = k.id
                 AND e.pack_version_id = (
                   SELECT p.id FROM pack_versions p
                   WHERE p.course_id = k.course_id
                   ORDER BY CASE WHEN p.status IN ('published', 'paused') THEN 0 ELSE 1 END, p.version_no DESC
                   LIMIT 1
                 )
             ) AS tagged
      FROM knowledge_points k ORDER BY k.course_id, k.sort_order
    `).all() : [];
    const signoffs = countIf(ctx.db, 'signoff_items') ? ctx.db.prepare(`
      SELECT pack_version_id, exercise_id, signed_off_by, signed_off_at, content_hash FROM signoff_items ORDER BY pack_version_id, exercise_id
    `).all() : [];
    const payload = {
      exportedAt: nowIso(),
      mode: config.mode,
      full,
      note: full
        ? '完整匿名导出：含作答正文与评分明细；仅管理员可导出，已写审计。'
        : '匿名导出：不含作答正文；需要正文时用 full=1（仅管理员，会写审计）。',
      courses: courses.map((course) => {
        const stats = courseStats(ctx.db, course.code);
        const samples = ctx.db.prepare('SELECT code, expected_type, expected_verdict, actual_verdict, result, reviewer, evidence FROM samples WHERE course_id = ? ORDER BY code').all(course.code);
        const participants = ctx.db.prepare('SELECT anon_code, group_code, stratum, allocation FROM participants WHERE course_id = ? ORDER BY anon_code').all(course.code);
        return { code: course.code, name: course.name, status: course.status, stats, participants, samples };
      }),
      attempts: attemptRows,
      scores: scoreRows,
      mastery: masteryRows,
      attemptMetrics: metricsRows,
      knowledgePoints: knowledge,
      signoffs,
    };
    if (full) {
      const reason = String(ctx.query.get('reason') || '').trim().slice(0, 200);
      if (reason.length < 4) {
        throw new HttpError(400, 'reason_required', '完整明文导出必须提供至少 4 个字的导出用途说明（reason）');
      }
      // 正文单独走 audit 字段，默认导出里连字段名都不出现
      payload.attemptBodies = ctx.db.prepare('SELECT id, body, explanation FROM attempts ORDER BY id').all();
      ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
        .run(nowIso(), user.role, user.username, 'admin_export_full', 'database', JSON.stringify({ attempts: payload.attemptBodies.length, reason }));
    }
    return payload;
  });
}
