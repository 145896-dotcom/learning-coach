import { HttpError } from '../http.mjs';
import { nowIso, getMeta } from '../db.mjs';
import { requireUser } from '../auth.mjs';
import { createBackup, listBackups } from '../backup.mjs';
import { modelStatus } from '../ai/client.mjs';
import { courseStats } from '../domain/stats.mjs';
import { config } from '../config.mjs';

export default function register(router) {
  router.get('/api/admin/system', async (ctx) => {
    requireUser(ctx, ['admin']);
    const counts = {};
    for (const table of ['users', 'courses', 'pack_versions', 'exercises', 'participants', 'learners', 'attempts', 'scores', 'samples', 'audits']) {
      counts[table] = ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    }
    return {
      mode: config.mode,
      seededAt: getMeta(ctx.db, 'seeded_at'),
      dbFile: config.dbFile,
      retestDelayHours: config.retestDelayHours,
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
      counts,
      backups: listBackups().slice(0, 5),
      now: nowIso(),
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

  // 匿名结果导出（JSON）：保留题目与规则版本，便于与原记录核对
  router.get('/api/admin/export', async (ctx) => {
    requireUser(ctx, ['admin']);
    const courses = ctx.db.prepare('SELECT * FROM courses ORDER BY sort_order').all();
    const payload = {
      exportedAt: nowIso(),
      mode: config.mode,
      note: '匿名导出：不含姓名与联系方式；与《执行台账》口径一致的字段已按列名标注。',
      courses: courses.map((course) => {
        const stats = courseStats(ctx.db, course.code);
        const samples = ctx.db.prepare('SELECT code, expected_type, expected_verdict, actual_verdict, result, reviewer, evidence FROM samples WHERE course_id = ? ORDER BY code').all(course.code);
        const participants = ctx.db.prepare('SELECT anon_code, group_code, stratum, allocation FROM participants WHERE course_id = ? ORDER BY anon_code').all(course.code);
        return {
          code: course.code,
          name: course.name,
          status: course.status,
          stats,
          participants,
          samples,
        };
      }),
    };
    return payload;
  });
}
