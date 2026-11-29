// 学生端学习闭环：双轨掌握度与推荐下一题。
// 只读自己的数据；不返回作答原文、答案或解析。

import { getLearner, loadCourse } from './shared.mjs';
import { studentMasteryDetail, studentMasteryOverview, MASTERY } from '../domain/mastery.mjs';

export default function register(router) {
  router.get('/api/student/mastery', async (ctx) => {
    const learner = getLearner(ctx);
    const courseCode = ctx.query.get('course');
    if (!courseCode) {
      return {
        courses: studentMasteryOverview(ctx.db, learner.id),
        independentMinEvidence: MASTERY.independentMinEvidence,
      };
    }
    const course = loadCourse(ctx.db, courseCode);
    const detail = studentMasteryDetail(ctx.db, learner.id, courseCode);
    return { course: { code: course.code, name: course.name }, ...detail };
  });
}
