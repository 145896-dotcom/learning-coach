// 知识点种子 CLI：npm run seed-kcs [--course=english] [--reset-mappings]
// 幂等；只写知识点与“题 × 知识点”，不动作答、评分与掌握度。

import { openDatabase } from '../db.mjs';
import { seedKnowledge } from '../seed/knowledge-run.mjs';

const args = process.argv.slice(2);
const courseArgIndex = args.findIndex((arg) => arg === '--course');
const courseArg = args.find((arg) => arg.startsWith('--course='))?.split('=')[1]
  || (courseArgIndex >= 0 ? args[courseArgIndex + 1] : null);
const resetMappings = args.includes('--reset-mappings');

const db = openDatabase();
const results = seedKnowledge(db, { courses: courseArg ? [courseArg] : null, resetMappings });

for (const result of results) {
  const pack = db.prepare(`
    SELECT id FROM pack_versions WHERE course_id = ? AND status IN ('published','paused')
    ORDER BY version_no DESC LIMIT 1
  `).get(result.course);
  const taggedExercises = pack
    ? db.prepare(`
      SELECT COUNT(DISTINCT ek.exercise_id) AS n FROM exercise_kc ek
      JOIN exercises e ON e.id = ek.exercise_id
      JOIN knowledge_points k ON k.id = ek.kp_id
      WHERE e.pack_version_id = ? AND k.course_id = ?
    `).get(pack.id, result.course).n
    : 0;
  const ratio = result.total ? Math.round((taggedExercises / result.total) * 1000) / 10 : 0;
  console.log(`[${result.course}] ${result.mode} · 知识点 ${result.kps} 个 · 已标注 ${taggedExercises}/${result.total} 题（${ratio}%）${result.skipped ? ` · 跳过已有标签 ${result.skipped} 条` : ''}`);
}
if (!results.length) console.log('没有可处理的课程（可能还没有已发布题包）。');
else console.log(`\n共处理 ${results.length} 门课${resetMappings ? '（已重置题目标签后重建）' : ''}。`);
db.close();
