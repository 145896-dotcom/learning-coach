// 学生隐私与同意：查看当前状态、导出我的数据、删除我的数据。
// 同意文本与版本号统一在 src/domain/consent.mjs。

import { HttpError, clearCookie } from '../http.mjs';
import { LEARNER_COOKIE } from '../domain/learner-session.mjs';
import { consentSnapshot } from '../domain/consent.mjs';
import { exportLearnerData, deleteLearnerData, importLearnerStudyPack } from '../domain/privacy.mjs';
import { nowIso } from '../db.mjs';
import { getLearner } from './shared.mjs';

export default function register(router) {
  router.get('/api/student/consent-state', async (ctx) => {
    const learner = getLearner(ctx);
    const history = ctx.db.prepare('SELECT purpose, granted, text_version, actor, at FROM consent_events WHERE learner_id = ? ORDER BY id DESC LIMIT 20').all(learner.id);
    return {
      ...consentSnapshot(learner),
      history: history.map((row) => ({ purpose: row.purpose, granted: Boolean(row.granted), textVersion: row.text_version, actor: row.actor, at: row.at })),
    };
  });

  router.get('/api/student/export', async (ctx) => {
    const learner = getLearner(ctx);
    const data = exportLearnerData(ctx.db, learner.id);
    if (!data) throw new HttpError(404, 'learner_not_found', '没有可以导出的数据');
    const body = JSON.stringify(data, null, 2);
    ctx.res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="learning-coach-data-${encodeURIComponent(learner.anon_code)}.json"`,
      'cache-control': 'no-store',
    });
    ctx.res.end(body);
    return null;
  });

  router.delete('/api/student/data', async (ctx) => {
    const learner = getLearner(ctx);
    const confirm = String(ctx.body?.confirm || '').trim().toUpperCase();
    if (confirm !== 'DELETE') throw new HttpError(400, 'confirm_required', '删除不可恢复：请在确认框里输入 DELETE 再提交');
    const result = deleteLearnerData(ctx.db, learner.id, { actor: 'student' });
    clearCookie(ctx.res, LEARNER_COOKIE);
    return {
      ok: true,
      deletedAttempts: result.deletedAttempts,
      note: '你的个人数据已删除，本机编号也已清除。审计只保留“曾删除数据”这一条，不含作答正文与匿名编号。',
    };
  });

  router.post('/api/student/data/import', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_share) {
      throw new HttpError(409, 'consent_required', '请先开启「记入学习记录」同意，再导入个人学习包');
    }
    const pack = ctx.body?.pack && typeof ctx.body.pack === 'object' ? ctx.body.pack : ctx.body;
    const result = importLearnerStudyPack(ctx.db, learner.id, pack);
    if (!result.ok) throw new HttpError(400, 'invalid_pack', result.reason || '学习包格式无效');
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'student', learner.anon_code, 'import_study_pack', 'learner', JSON.stringify(result.imported));
    return {
      ok: true,
      imported: result.imported,
      note: '仅恢复自查收藏、自带题、书架、读书笔记与随题备忘贴；为保证真实掌握度口径，复测成绩与掌握度证据不会从外部文件导入。',
    };
  });
}
