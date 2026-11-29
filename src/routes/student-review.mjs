// 学生端复习队列（F2）：到期列表、开始复习、暂停/恢复。

import { HttpError } from '../http.mjs';
import { getLearner } from './shared.mjs';
import { studentReviewQueue, startReview, setReviewPaused } from '../domain/review.mjs';

export default register;

function register(router) {
  router.get('/api/student/review', async (ctx) => {
    const learner = getLearner(ctx);
    return studentReviewQueue(ctx.db, learner.id);
  });

  router.post('/api/student/review/:id/start', async (ctx) => {
    const learner = getLearner(ctx);
    const result = startReview(ctx.db, { learnerId: learner.id, itemId: Number(ctx.params.id) });
    if (!result.ok) throw new HttpError(409, result.blocked ? 'review_blocked' : 'review_locked', result.reason);
    return {
      review: { id: result.item.id, kpId: result.item.kp_id, dueAt: result.item.due_at },
      exercise: { id: result.exercise.id, code: result.exercise.code, title: result.exercise.title },
    };
  });

  router.post('/api/student/review/:id/pause', async (ctx) => {
    const learner = getLearner(ctx);
    const paused = ctx.body?.paused === undefined ? true : Boolean(ctx.body.paused);
    const result = setReviewPaused(ctx.db, { learnerId: learner.id, itemId: Number(ctx.params.id), paused });
    if (!result.ok) throw new HttpError(404, 'review_not_found', result.reason);
    return result;
  });
}
