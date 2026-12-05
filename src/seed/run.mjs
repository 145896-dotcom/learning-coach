// 可复用的初始化逻辑：CLI（src/scripts/seed.mjs）与自动化测试共用。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from '../config.mjs';
import { nowIso, setMeta, getMeta, audit } from '../db.mjs';
import { hashPassword, randomPassword, blindCode, claimCode } from '../auth.mjs';
import { COURSES, PACK_SEEDS } from './content.mjs';
import { SAMPLES } from './samples.mjs';
import { assess, sampleResult } from '../domain/checker.mjs';
import { stratifiedAssign } from '../domain/groups.mjs';
import { seedBooks } from './books-run.mjs';

const TABLES = ['coach_turns', 'scores', 'attempts', 'favorites', 'learners', 'pilot_sessions', 'participants',
  'assignment_runs', 'samples', 'exercises', 'pack_versions', 'courses', 'auth_sessions', 'users', 'audits', 'meta'];

function readExistingCredentials(file) {
  const map = new Map();
  if (!existsSync(file)) return map;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const parts = line.split('\t');
    if (parts.length >= 3 && parts[2].trim()) map.set(parts[1].trim(), parts[2].trim());
  }
  return map;
}

export function seedDatabase(db, { force = false, withDemoResults = true, passwordOverrides = {} } = {}) {
  const existing = getMeta(db, 'seeded_at');
  if (existing && !force) {
    return { skipped: true, seededAt: existing };
  }
  if (force) {
    for (const table of TABLES) db.exec(`DELETE FROM ${table}`);
  }

  const known = readExistingCredentials(config.credentialsFile);
  const generated = [];
  const credentials = [];
  const accounts = { ...config.bootstrapAccounts };
  for (const [key, spec] of Object.entries(accounts)) {
    const override = passwordOverrides[key] || passwordOverrides[spec.username];
    let password;
    let origin;
    if (spec.password) { password = spec.password; origin = 'env'; }
    else if (override) { password = override; origin = 'override'; }
    else if (known.has(spec.username)) { password = known.get(spec.username); origin = 'file'; }
    else { password = randomPassword(); origin = 'generated'; generated.push({ username: spec.username, password, role: spec.role }); }
    db.prepare(`INSERT INTO users (username, password_hash, role, display_name, course_code, active, is_demo, created_at)
                VALUES (?, ?, ?, ?, ?, 1, 1, ?)`)
      .run(spec.username, hashPassword(password), spec.role, spec.displayName || spec.username, spec.course || null, nowIso());
    credentials.push({ username: spec.username, role: spec.role, displayName: spec.displayName || spec.username, password, origin, generated: origin === 'generated' });
  }

  for (const course of COURSES) {
    db.prepare('INSERT INTO courses (code, name, status, summary, owner_role, sort_order) VALUES (?, ?, ?, ?, ?, ?)')
      .run(course.code, course.name, course.status, course.summary, course.ownerRole, course.sortOrder);
  }

  const exerciseIndex = new Map();

  for (const pack of PACK_SEEDS) {
    const info = db.prepare(`INSERT INTO pack_versions
      (course_id, version_no, status, label, rubric_json, requires_signoff, created_by, created_at, published_at, published_by, note)
      VALUES (?, ?, ?, ?, ?, ?, 'seed', ?, ?, ?, ?)`)
      .run(
        pack.course, pack.versionNo, pack.status, pack.label, JSON.stringify(pack.rubric || {}),
        pack.requiresSignoff ? 1 : 0, nowIso(),
        pack.status === 'published' ? nowIso() : null,
        pack.status === 'published' ? 'seed' : null,
        pack.note || '',
      );
    const versionId = Number(info.lastInsertRowid);

    for (const ex of pack.exercises) {
      const row = db.prepare(`INSERT INTO exercises
        (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json,
         insufficient_json, commentary, checker_json, pair_code, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(
          versionId, ex.code, ex.role, ex.kind, ex.title, ex.material, ex.question, ex.requirement,
          JSON.stringify(ex.rubric || {}), JSON.stringify(ex.hints || {}), JSON.stringify(ex.insufficient || {}),
          ex.commentary || '', JSON.stringify(ex.checker || {}), ex.pairCode || null, ex.sortOrder || 0,
        );
      exerciseIndex.set(`${pack.course}:${ex.code}`, { id: Number(row.lastInsertRowid), versionId, exercise: ex });
    }
  }

  const sampleStats = {};
  for (const [courseCode, list] of Object.entries(SAMPLES)) {
    const stats = { total: 0, consistent: 0, wrongAccept: 0, wrongDeny: 0, askMismatch: 0 };
    for (const sample of list) {
      const ref = exerciseIndex.get(`${courseCode}:${sample.exerciseCode}`);
      if (!ref) continue;
      const exercise = {
        checker: ref.exercise.checker,
        hints_json: ref.exercise.hints,
        title: ref.exercise.title,
        requirement: ref.exercise.requirement,
      };
      const assessment = assess(exercise, sample.body);
      const result = sampleResult(sample.expectedType, null, assessment.verdict);
      stats.total += 1;
      if (result === '一致') stats.consistent += 1;
      else if (result === '错误接受') stats.wrongAccept += 1;
      else if (result === '错误否定') stats.wrongDeny += 1;
      else if (result === '追问不符') stats.askMismatch += 1;

      const pack = PACK_SEEDS.find((p) => p.course === courseCode);
      db.prepare(`INSERT INTO samples
        (course_id, code, expected_type, pack_version_id, exercise_code, material_ref, sample_body,
         expected_verdict, actual_verdict, reviewer, evidence, result, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)`)
        .run(
          courseCode, sample.code, sample.expectedType, ref.versionId, sample.exerciseCode,
          `${sample.exerciseCode}@v${pack.versionNo}`, sample.body,
          sample.expectedType === 'correct' ? 'accept' : sample.expectedType === 'typical_error' ? 'deny' : 'ask',
          assessment.verdict,
          `自动检查：${(assessment.findings || []).map((f) => f.message).join(' / ') || '未发现问题'}`.slice(0, 500),
          result, nowIso(),
        );
    }
    sampleStats[courseCode] = stats;
  }

  function createParticipants(courseCode, prefix, { assigned, withResults }) {
    const now = new Date();
    const trainingEnd = new Date(now.getTime() - 6 * 24 * 3600 * 1000).toISOString();
    const trainingCode = courseCode === 'english' ? 'EN-T1' : 'PG-T4';
    const retestCode = courseCode === 'english' ? 'EN-R1' : 'PG-R1';
    const retestExercise = exerciseIndex.get(`${courseCode}:${retestCode}`);
    const participants = [];

    for (let i = 1; i <= 24; i += 1) {
      const isCoach = i <= 12;
      const code = `${prefix}-${isCoach ? 'T' : 'C'}${String(isCoach ? i : i - 12).padStart(2, '0')}`;
      const stratum = i % 2 === 0 ? 'B' : 'A';
      const info = db.prepare(`INSERT INTO participants
        (course_id, anon_code, claim_code, group_code, stratum, allocation, is_demo, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`)
        .run(courseCode, code, claimCode(), assigned ? (isCoach ? 'coach' : 'commentary') : null, stratum, assigned ? 'assigned' : 'unassigned', nowIso());
      participants.push({ id: Number(info.lastInsertRowid), code, group: isCoach ? 'coach' : 'commentary', stratum, slot: (i - 1) % 12 });
    }

    if (!assigned || !retestExercise) return participants;

    for (const p of participants) {
      db.prepare(`INSERT INTO pilot_sessions
        (participant_id, training_exercise_id, retest_exercise_id, training_end_at, retest_at, early_verified, missing_reason, note, updated_at)
        VALUES (?, ?, ?, ?, NULL, 0, '', '', ?)`)
        .run(p.id, exerciseIndex.get(`${courseCode}:${trainingCode}`).id, retestExercise.id, trainingEnd, nowIso());

      if (!withResults) continue;

      const isCoach = p.group === 'coach';
      const missing = p.slot === 11;
      if (missing) {
        db.prepare('UPDATE pilot_sessions SET missing_reason = ? WHERE participant_id = ?')
          .run('演示数据：超过 48 小时仍未复测', p.id);
        continue;
      }
      const passSlots = isCoach ? [0, 1, 2, 3, 4, 5, 6, 7] : [0, 1, 2, 3, 4, 5];
      const passed = passSlots.includes(p.slot);

      const learner = db.prepare(`INSERT INTO learners
        (anon_code, participant_id, consent_share, consent_model, consent_at, is_demo, created_at, last_seen_at)
        VALUES (?, ?, 1, 0, ?, 1, ?, ?)`).run(p.code, p.id, nowIso(), nowIso(), nowIso());

      const body = courseCode === 'english'
        ? 'Fifteen of the 25 students we surveyed wanted the library to open earlier at the weekend, so I suggest opening at 8:00 on Saturdays.'
        : 'stock <= 3';

      const attempt = db.prepare(`INSERT INTO attempts
        (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, mode, early, created_at)
        VALUES (?, ?, ?, ?, ?, 'retest_first', ?, 'rule', 0, ?)`)
        .run(
          Number(learner.lastInsertRowid), p.id, courseCode, retestExercise.versionId, retestExercise.id, body,
          new Date(now.getTime() - 3 * 24 * 3600 * 1000).toISOString(),
        );
      const attemptId = Number(attempt.lastInsertRowid);
      const spot = p.slot % 5 === 0 ? 1 : 0;
      const reviewed = spot && p.slot === 0 ? nowIso() : null;
      db.prepare(`INSERT INTO scores
        (attempt_id, blind_code, reviewer_id, k, l, m, verdict, evidence, source, model, ai_detail,
         spot_check, reviewed_at, locked_at, created_at)
        VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'ai', '演示数据', ?, ?, ?, ?, ?)`)
        .run(
          attemptId, blindCode(`${courseCode}-${p.code}`),
          1, passed ? 1 : 0, courseCode === 'english' ? (passed ? 1 : 0) : null,
          passed ? 'pass' : 'fail',
          `演示数据（非真实模型输出）：${passed ? '三项均满足' : '数据准确未满足'}`,
          JSON.stringify({ notes: ['演示数据：这条判定不是真实模型输出'], scores: { k: 1, l: passed ? 1 : 0, m: courseCode === 'english' ? (passed ? 1 : 0) : null } }),
          spot,
          reviewed,
          new Date(now.getTime() - 2 * 24 * 3600 * 1000).toISOString(), nowIso(),
        );
    }
    return participants;
  }

  const english = createParticipants('english', 'E', { assigned: true, withResults: withDemoResults });
  const programming = createParticipants('programming', 'P', { assigned: false, withResults: false });

  function recordRun(courseCode, participants, seed, locked) {
    const result = stratifiedAssign(participants.map((p) => ({ code: p.code, stratum: p.stratum })), seed);
    db.prepare(`INSERT INTO assignment_runs (course_id, seed, created_by, created_at, locked, locked_by, locked_at, result_json)
                VALUES (?, ?, 'seed', ?, ?, ?, ?, ?)`)
      .run(courseCode, seed, nowIso(), locked ? 1 : 0, locked ? 'seed' : null, locked ? nowIso() : null, JSON.stringify(result));
    if (!locked) return;
    for (const item of result.assignments) {
      db.prepare('UPDATE participants SET group_code = ?, allocation = ? WHERE course_id = ? AND anon_code = ?')
        .run(item.group, 'assigned', courseCode, item.code);
    }
  }

  // 英语组席位已经按组建立，这里如实登记“实际分组”，不再重新洗牌
  function recordActualRun(courseCode, participants, seed) {
    const assignments = participants.map((p) => ({ code: p.code, stratum: p.stratum, group: p.group }));
    const totals = {
      coach: assignments.filter((a) => a.group === 'coach').length,
      commentary: assignments.filter((a) => a.group === 'commentary').length,
    };
    db.prepare(`INSERT INTO assignment_runs (course_id, seed, created_by, created_at, locked, locked_by, locked_at, result_json)
                VALUES (?, ?, 'seed', ?, 1, 'seed', ?, ?)`)
      .run(courseCode, seed, nowIso(), nowIso(), JSON.stringify({ seed, assignments, totals }));
  }

  recordActualRun('english', english, 'DEMO-EN-01');
  recordRun('programming', programming, 'DEMO-PG-01', false);

  setMeta(db, 'seeded_at', nowIso());
  setMeta(db, 'app_mode', config.mode);
  audit(db, { actorKind: 'system', actorName: 'seed', action: 'seed', target: 'database', detail: { courses: COURSES.length, sampleStats } });

  const books = seedBooks(db);
  return { skipped: false, generated, credentials, sampleStats, books, seededAt: getMeta(db, 'seeded_at') };
}

/** 将演示初始化生成的随机口令写入本地凭据文件（来自 .env 的口令不落盘）。 */
export function writeCredentialsFile(credentials, file = config.credentialsFile) {
  const list = Array.isArray(credentials) ? credentials : [];
  const writable = list.filter((cred) => cred.origin === 'generated' || cred.origin === 'file');
  if (writable.length === 0) return { written: false, count: 0, file };
  mkdirSync(dirname(file), { recursive: true });
  const lines = ['# 本次初始化生成的账号（请立即修改口令，并把本文件排除在版本库外）', ''];
  for (const cred of list) {
    lines.push(`${cred.displayName}\t${cred.username}\t${cred.origin === 'env' || cred.origin === 'override' ? '' : cred.password}`);
  }
  writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return { written: true, count: writable.length, file };
}
