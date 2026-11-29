// 试点统计口径：与《执行台账》保持一致。
// 达标率 = 首次无提示达标人数 ÷ 实际分配人数；缺测计入分母并单列。

import { config } from '../config.mjs';

export function rateOf(pass, assigned) {
  if (!assigned) return null;
  return pass / assigned;
}

export function gpDiffPoints(rateCoach, rateCommentary) {
  if (rateCoach == null || rateCommentary == null) return null;
  return (rateCoach - rateCommentary) * 100;
}

/**
 * 判定一名受试者当前的复测状态。
 * 状态：excluded（未分配/退出）、pending（未到点或待评分）、missing（缺测）、pass、fail。
 * @param {object} [preloaded] 可选批量预加载数据 { sessionsByPid, retestsByPid }，避免 N+1 查询
 */
export function adjudicateParticipant(db, participant, now = new Date(), preloaded = null) {
  const base = {
    participantId: participant.id,
    code: participant.anon_code,
    courseId: participant.course_id,
    group: participant.group_code,
    stratum: participant.stratum,
    allocation: participant.allocation,
  };

  if (participant.allocation !== 'assigned') {
    return { ...base, state: 'excluded' };
  }

  const session = preloaded
    ? preloaded.sessionsByPid.get(participant.id) || null
    : db.prepare('SELECT * FROM pilot_sessions WHERE participant_id = ?').get(participant.id);
  const trainingEndAt = session?.training_end_at || null;
  const dueAt = trainingEndAt ? new Date(new Date(trainingEndAt).getTime() + config.retestDelayHours * 3600 * 1000).toISOString() : null;

  const retest = preloaded
    ? preloaded.retestsByPid.get(participant.id) || null
    : db.prepare(`
      SELECT a.*, s.verdict AS score_verdict, s.locked_at, s.blind_code
      FROM attempts a LEFT JOIN scores s ON s.attempt_id = a.id
      WHERE a.participant_id = ? AND a.stage = 'retest_first'
      ORDER BY a.id DESC LIMIT 1
    `).get(participant.id);

  const common = { ...base, dueAt, trainingEndAt, blindCode: retest?.blind_code || null };

  if (!retest) {
    if (!dueAt) return { ...common, state: 'pending', reason: '未登记练习结束时间' };
    if (now.getTime() < new Date(dueAt).getTime()) {
      return { ...common, state: 'pending', reason: '尚未到 48 小时复测时点' };
    }
    return { ...common, state: 'missing', reason: session?.missing_reason || '已到复测时点但无复测作答' };
  }

  const early = dueAt ? new Date(retest.created_at).getTime() < new Date(dueAt).getTime() : false;
  if (early) {
    if (session?.early_verified) {
      return { ...common, state: 'fail', early: true, reason: '提前作答且已核实，按未达标结案' };
    }
    return { ...common, state: 'pending', early: true, reason: '提前作答，待助教核实' };
  }

  if (!retest.locked_at) {
    return { ...common, state: 'pending', reason: '已提交复测，待盲评' };
  }
  if (retest.score_verdict === 'pass') {
    return { ...common, state: 'pass', retestAt: retest.created_at };
  }
  return { ...common, state: 'fail', retestAt: retest.created_at };
}

export function courseStats(db, courseCode, now = new Date()) {
  const course = db.prepare('SELECT * FROM courses WHERE code = ?').get(courseCode);
  if (!course) return null;

  const participants = db.prepare('SELECT * FROM participants WHERE course_id = ? ORDER BY anon_code').all(courseCode);

  // 批量预加载 pilot_sessions 与最新 retest_first，避免每名受试者触发 2 次查询（N+1）
  const sessionsByPid = new Map();
  const retestsByPid = new Map();
  if (participants.length > 0) {
    const pids = participants.map((p) => p.id);
    const placeholders = pids.map(() => '?').join(',');
    for (const s of db.prepare(`SELECT * FROM pilot_sessions WHERE participant_id IN (${placeholders})`).all(...pids)) {
      sessionsByPid.set(s.participant_id, s);
    }
    const retestRows = db.prepare(`
      SELECT a.*, s.verdict AS score_verdict, s.locked_at, s.blind_code
      FROM attempts a LEFT JOIN scores s ON s.attempt_id = a.id
      WHERE a.participant_id IN (${placeholders}) AND a.stage = 'retest_first'
      ORDER BY a.id DESC
    `).all(...pids);
    for (const r of retestRows) {
      if (!retestsByPid.has(r.participant_id)) retestsByPid.set(r.participant_id, r);
    }
  }
  const preloaded = { sessionsByPid, retestsByPid };
  const rows = participants.map((p) => adjudicateParticipant(db, p, now, preloaded));

  const groups = {
    coach: { key: 'coach', label: '陪练组', assigned: 0, pass: 0, fail: 0, missing: 0, pending: 0, rate: null },
    commentary: { key: 'commentary', label: '讲评组', assigned: 0, pass: 0, fail: 0, missing: 0, pending: 0, rate: null },
  };

  for (const row of rows) {
    if (row.state === 'excluded') continue;
    const bucket = groups[row.group];
    if (!bucket) continue;
    bucket.assigned += 1;
    if (row.state === 'pass') bucket.pass += 1;
    else if (row.state === 'fail') bucket.fail += 1;
    else if (row.state === 'missing') bucket.missing += 1;
    else bucket.pending += 1;
  }

  for (const bucket of Object.values(groups)) {
    bucket.rate = bucket.pending === 0 ? rateOf(bucket.pass, bucket.assigned) : null;
    bucket.ratePercent = bucket.rate == null ? null : Math.round(bucket.rate * 1000) / 10;
  }

  const diffPoints = gpDiffPoints(groups.coach.rate, groups.commentary.rate);

  const sampleRows = db.prepare('SELECT * FROM samples WHERE course_id = ?').all(courseCode);
  const sampleCounts = { total: sampleRows.length, done: 0, consistent: 0, wrongAccept: 0, wrongDeny: 0, askMismatch: 0, pending: 0 };
  for (const s of sampleRows) {
    if (!s.result || s.result === '待补录') { sampleCounts.pending += 1; continue; }
    sampleCounts.done += 1;
    if (s.result === '一致') sampleCounts.consistent += 1;
    else if (s.result === '错误接受') sampleCounts.wrongAccept += 1;
    else if (s.result === '错误否定') sampleCounts.wrongDeny += 1;
    else if (s.result === '追问不符') sampleCounts.askMismatch += 1;
  }

  const pack = db.prepare(`
    SELECT * FROM pack_versions WHERE course_id = ? AND status IN ('published','paused')
    ORDER BY version_no DESC LIMIT 1
  `).get(courseCode);

  return {
    course: { code: course.code, name: course.name, status: course.status, summary: course.summary },
    packVersion: pack ? { id: pack.id, versionNo: pack.version_no, status: pack.status, label: pack.label } : null,
    groups,
    diffPoints: diffPoints == null ? null : Math.round(diffPoints * 10) / 10,
    gapTarget: config.passGapPoints,
    rows,
    samples: sampleCounts,
  };
}

export function allCourseStats(db, now = new Date()) {
  const courses = db.prepare('SELECT * FROM courses ORDER BY sort_order').all();
  return courses.map((c) => courseStats(db, c.code, now)).filter(Boolean);
}
