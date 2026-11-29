// 知识点/难度 CSV 导入 CLI：npm run import-kcs -- <file.csv> [--course=english] [--replace] [--new-version] [--publish]
//
// 设计：
// - 只写草稿版本；已发布题包请加 --new-version 自动新建草稿后再导入。
// - --publish 会先跑质量门，再逐题写签认、发布（演示/试点同一套规则；试点未签认不允许发布）。
// - 默认只补空缺；--replace 覆盖该题包全部标签。

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDatabase, nowIso } from '../db.mjs';
import { transaction } from '../db.mjs';
import { createDraftVersionTx, latestPackVersion } from '../domain/packs.mjs';
import { applyKcsCsv } from '../domain/kcs-import.mjs';
import { validatePack, signoffStatus, exerciseContentHash, packContentHash } from '../domain/signoff.mjs';
import { config } from '../config.mjs';

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith('--'));
const flag = (name) => args.includes(`--${name}`);
const valueOf = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1];

if (!file) {
  console.error('用法：npm run import-kcs -- <file.csv> [--course=english] [--replace] [--new-version] [--publish]');
  process.exit(1);
}
const csv = readFileSync(resolve(file), 'utf8');
const explicitCourse = valueOf('course');
const db = openDatabase();

const courseCodes = explicitCourse
  ? [explicitCourse]
  : [...new Set(csv.split(/\r?\n/).slice(1).map((line) => line.split(',')[0]?.trim()).filter(Boolean))];
if (!courseCodes.length) {
  console.error('CSV 里没有课程列数据；请用 --course 指定。');
  process.exit(1);
}

for (const courseCode of courseCodes) {
  const course = db.prepare('SELECT * FROM courses WHERE code = ?').get(courseCode);
  if (!course) { console.error(`跳过：没有课程 ${courseCode}`); continue; }
  let pack = latestPackVersion(db, courseCode);
  if (flag('new-version')) {
    const created = transaction(db, (tx) => createDraftVersionTx(tx, courseCode, { label: `${course.name} · 内容整理草稿`, createdBy: 'import-kcs' }));
    pack = db.prepare('SELECT * FROM pack_versions WHERE id = ?').get(created.id);
    console.log(`[${courseCode}] 新建草稿 v${created.versionNo}（id=${created.id}）`);
  } else if (!pack || pack.status !== 'draft') {
    console.error(`[${courseCode}] 最新版本不是草稿（${pack?.status || '无'}），请加 --new-version 或先在界面新建草稿。`);
    continue;
  }

  const report = applyKcsCsv(db, {
    course: courseCode, csv, replace: flag('replace'), packId: pack.id,
    actor: { kind: 'system', name: 'import-kcs' },
  });
  console.log(`[${courseCode}] 导入完成：行 ${report.rows}，写入标签 ${report.tagsWritten}，跳过已标注 ${report.skippedExercises}，错误 ${report.errors.length}`);
  for (const error of report.errors.slice(0, 10)) console.error(`  ! ${error}`);
  const coverage = report.coverage;
  console.log(`  覆盖：知识点 ${coverage.kpCount} 个 · 标签 ${coverage.tagged}/${coverage.total}（${Math.round(coverage.tagRatio * 1000) / 10}%）· 难度 ${coverage.weighted}/${coverage.total}（${Math.round(coverage.difficultyRatio * 1000) / 10}%）· 综合练习占比 ${Math.round(coverage.fallbackRatio * 1000) / 10}%`);

  if (flag('publish')) {
    const pilotKcs = Boolean(courseCode && db.prepare('SELECT 1 AS ok FROM knowledge_points WHERE course_id = ? LIMIT 1').get(courseCode));
    const validation = validatePack(db, pack.id, { pilotKcs });
    if (validation.severe.length) {
      console.error(`[${courseCode}] 质量门阻断，不发布：`);
      for (const item of validation.severe.slice(0, 20)) console.error(`  - ${item.code}: ${item.message}`);
      continue;
    }
    const status = signoffStatus(db, pack.id);
    transaction(db, (tx) => {
      const signer = 'import-kcs';
      const insert = tx.prepare(`INSERT INTO signoff_items (pack_version_id, exercise_id, signed_off_by, signed_off_at, content_hash)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(pack_version_id, exercise_id) DO UPDATE SET signed_off_by=excluded.signed_off_by, signed_off_at=excluded.signed_off_at, content_hash=excluded.content_hash`);
      for (const row of tx.prepare('SELECT * FROM exercises WHERE pack_version_id = ?').all(pack.id)) insert.run(pack.id, row.id, signer, nowIso(), exerciseContentHash(tx, row));
      const next = signoffStatus(tx, pack.id);
      if (config.mode === 'pilot' && next.signed < next.total) throw new Error('试点模式签认不完整');
      tx.prepare("UPDATE pack_versions SET status = 'archived' WHERE course_id = ? AND status IN ('published','paused')").run(courseCode);
      tx.prepare(`UPDATE pack_versions SET status = 'published', published_at = ?, published_by = 'import-kcs', content_hash = ?, validation_json = ?, signed_off_by = ?, signed_off_at = ? WHERE id = ?`)
        .run(nowIso(), packContentHash(tx, pack.id), JSON.stringify({ ...validation, checkedAt: nowIso() }), signer, nowIso(), pack.id);
      tx.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
        .run(nowIso(), 'system', 'import-kcs', 'publish_pack', String(pack.id), JSON.stringify({ versionNo: pack.version_no, contentHash: status.packHash, source: 'import-kcs' }));
    });
    console.log(`[${courseCode}] 质量门通过（警告 ${validation.warnings.length}），已逐题签认并发布。`);
  }
}
db.close();
