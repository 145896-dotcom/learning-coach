import registerSession from './student-session.mjs';
import registerTraining from './student-training.mjs';
import registerExam from './student-exam.mjs';
import registerRetest from './student-retest.mjs';
import registerLearning from './student-learning.mjs';
import registerPrivacy from './student-privacy.mjs';
import registerReview from './student-review.mjs';
import registerNotifications from './student-notifications.mjs';
import registerAiTeacher from './student-ai-teacher.mjs';

export default function register(router) {
  registerSession(router);
  registerTraining(router);
  registerExam(router);
  registerRetest(router);
  registerLearning(router);
  registerPrivacy(router);
  registerReview(router);
  registerNotifications(router);
  registerAiTeacher(router);
}
