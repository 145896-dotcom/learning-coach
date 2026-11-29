// 学生端站内提醒（F12）：列表、已读、全部已读。

import { HttpError } from '../http.mjs';
import { getLearner } from './shared.mjs';
import { listNotifications, markNotificationsRead } from '../domain/notifications.mjs';

export default function register(router) {
  router.get('/api/student/notifications', async (ctx) => {
    const learner = getLearner(ctx);
    return listNotifications(ctx.db, learner.id, { limit: Math.min(Number(ctx.query.get('limit') || 30), 100) });
  });

  router.post('/api/student/notifications/:id/read', async (ctx) => {
    const learner = getLearner(ctx);
    const result = markNotificationsRead(ctx.db, learner.id, { id: Number(ctx.params.id) });
    if (!result.updated) throw new HttpError(404, 'notification_not_found', '没有这条提醒');
    return result;
  });

  router.post('/api/student/notifications/read-all', async (ctx) => {
    const learner = getLearner(ctx);
    return markNotificationsRead(ctx.db, learner.id, {});
  });
}
