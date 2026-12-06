// 48 个自然小时复测门槛 + 迟到窗口。全部判定在服务端完成，前端只展示结论。
//
// 时间口径（全部相对“练习结束时刻 + 48 小时”的应测时刻 dueAt）：
//   - 提前：submittedAt < dueAt，记为“提前作答（待核）”
//   - 按时：dueAt <= submittedAt < dueAt + onTimeGraceHours（默认 24 小时宽限）
//   - 迟测：dueAt + onTimeGraceHours <= submittedAt <= dueAt + lateHours（默认 72 小时）
//     迟测照常判分，只打 late 标记；按时达标率不把它算进分子
//   - 逾期：submittedAt > dueAt + lateHours，窗口关闭，拒绝提交并记缺测

import { HOUR_MS, addHours, parseTime } from './time.mjs';
import { config } from '../config.mjs';

function normalizeWindows({ onTimeGraceHours = config.retestOnTimeGraceHours, lateHours = config.retestLateHours } = {}) {
  const grace = Math.max(0, Number(onTimeGraceHours) || 0);
  // 迟测窗口不可能短于按时宽限；lateHours=0 表示关闭迟测窗口，窗口在 dueAt 截止
  const late = Math.max(0, Number(lateHours) || 0);
  return { grace, late };
}

export function retestGate({
  trainingEndAt,
  delayHours = config.retestDelayHours,
  onTimeGraceHours = config.retestOnTimeGraceHours,
  lateHours = config.retestLateHours,
  now = new Date(),
} = {}) {
  const end = parseTime(trainingEndAt);
  if (!end) {
    return {
      dueAt: null,
      onTimeUntil: null,
      lateUntil: null,
      open: false,
      inLateWindow: false,
      remainingMs: null,
      delayHours,
      onTimeGraceHours,
      lateHours,
      reason: '助教尚未登记练习结束时间，复测入口暂不开放',
    };
  }
  const { grace, late } = normalizeWindows({ onTimeGraceHours, lateHours });
  const dueAt = addHours(end, delayHours);
  const dueMs = new Date(dueAt).getTime();
  const onTimeUntil = addHours(dueAt, grace);
  const lateUntil = addHours(dueAt, Math.max(grace, late));
  const onTimeUntilMs = new Date(onTimeUntil).getTime();
  const lateUntilMs = new Date(lateUntil).getTime();
  const nowMs = now.getTime();
  const remaining = dueMs - nowMs;

  let open = false;
  let inLateWindow = false;
  let reason;
  if (nowMs < dueMs) {
    reason = `距复测开放还有 ${Math.ceil(remaining / HOUR_MS)} 小时`;
  } else if (nowMs <= onTimeUntilMs) {
    open = true;
    reason = '已到 48 小时复测时点';
  } else if (nowMs <= lateUntilMs) {
    open = true;
    inLateWindow = true;
    reason = `已超过应测时刻，处于迟测窗口内（提交会标注迟测，判定规则不变）`;
  } else {
    reason = late > 0 ? `已超过迟测窗口（${late} 小时），不再接收复测提交` : '已超过 48 小时应测时刻，不再接收复测提交';
  }

  return {
    dueAt,
    onTimeUntil,
    lateUntil,
    open,
    inLateWindow,
    remainingMs: remaining,
    delayHours,
    onTimeGraceHours: grace,
    lateHours: late,
    reason,
  };
}

/**
 * 判定一次复测提交属于提前、按时、迟测还是逾期。
 * onTimeGraceHours / lateHours 不传时按 config 默认值。
 */
export function classifyRetest({ submittedAt, dueAt, onTimeGraceHours = config.retestOnTimeGraceHours, lateHours = config.retestLateHours } = {}) {
  const at = parseTime(submittedAt);
  const due = parseTime(dueAt);
  if (!at || !due) return { early: false, onTime: false, late: false, expired: false, reason: '时间信息不完整' };
  const { grace, late } = normalizeWindows({ onTimeGraceHours, lateHours });
  const dueMs = due.getTime();
  const onTimeUntilMs = dueMs + grace * HOUR_MS;
  const lateUntilMs = dueMs + Math.max(grace, late) * HOUR_MS;
  const atMs = at.getTime();

  if (atMs < dueMs) {
    return { early: true, onTime: false, late: false, expired: false, reason: '早于 48 小时门槛，记为提前作答（待核）' };
  }
  if (atMs <= onTimeUntilMs) {
    return { early: false, onTime: true, late: false, expired: false, reason: '在 48 小时门槛之后按时提交' };
  }
  if (atMs <= lateUntilMs) {
    return { early: false, onTime: false, late: true, expired: false, reason: '超过按时宽限，记为迟测（判定规则不变）' };
  }
  return { early: false, onTime: false, late: false, expired: true, reason: '超过迟测窗口，提交无效' };
}

/**
 * 滚动周期复测门禁：若已超过本轮迟测截止时间，自动滚动到下一个周期，避免首页与复测页永久卡死在过去日期。
 */
export function rollingRetestGate(anchorTime, now = new Date(), options = {}) {
  const first = retestGate({ ...options, trainingEndAt: anchorTime, now });
  if (!first.lateUntil) return { ...first, missedRounds: 0 };
  const firstClosesAt = Date.parse(first.lateUntil);
  if (!(now.getTime() > firstClosesAt)) return { ...first, missedRounds: 0 };
  const anchor = Date.parse(anchorTime);
  const cycleMs = firstClosesAt - anchor;
  if (!(cycleMs > 0)) return { ...first, missedRounds: 1 };
  const missedRounds = Math.ceil((now.getTime() - firstClosesAt) / cycleMs);
  const nextAnchor = new Date(anchor + cycleMs * missedRounds).toISOString();
  return { ...retestGate({ ...options, trainingEndAt: nextAnchor, now }), missedRounds };
}
