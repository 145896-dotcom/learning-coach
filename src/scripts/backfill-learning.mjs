// 学习闭环历史回填 CLI：npm run backfill-learning
// 幂等；让升级前已有的作答也出现在训练卡点与掌握度里。

import { openDatabase } from '../db.mjs';
import { backfillLearning } from '../domain/backfill.mjs';

const db = openDatabase();
const stats = backfillLearning(db);
console.log(`训练指标：回填 ${stats.metricsWritten} 条作答`);
console.log(`掌握度证据：支架 ${stats.scaffoldEvents} 条，独立 ${stats.independentEvents} 条（${stats.skippedRetests} 次复测因未锁定/提前跳过）`);
console.log(`掌握度快照：${stats.masteryRows} 条（${stats.ranAt}）`);
console.log('提示：如果知识点还没写入，先运行 npm run seed-kcs，再跑本命令。');
db.close();
