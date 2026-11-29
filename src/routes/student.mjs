import registerSession from './student-session.mjs';
import registerTraining from './student-training.mjs';
import registerRetest from './student-retest.mjs';
import registerLearning from './student-learning.mjs';

export default function register(router) {
  registerSession(router);
  registerTraining(router);
  registerRetest(router);
  registerLearning(router);
}
