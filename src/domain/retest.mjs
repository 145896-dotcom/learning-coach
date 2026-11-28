// 48 个自然小时复测门槛。全部判定在服务端完成，前端只展示结论。

import { addHours, parseTime } from './time.mjs';
import { config } from '../config.mjs';

export function retestGate({ trainingEndAt, delayHours = config.retestDelayHours, now = new Date() } = {}) {
  const end = parseTime(trainingEndAt);
  if (!end) {
    return { dueAt: null, open: false, reason: '助教尚未登记练习结束时间，复测入口暂不开放', remainingMs: null };
  }
  const dueAt = addHours(end, delayHours);
  const dueMs = new Date(dueAt).getTime();
  const remaining = dueMs - now.getTime();
  return {
    dueAt,
    open: remaining <= 0,
    reason: remaining <= 0 ? '已到 48 小时复测时点' : `距复测开放还有 ${Math.ceil(remaining / 3600000)} 小时`,
    remainingMs: remaining,
    delayHours,
  };
}

/**
 * 判定一次复测提交属于按时、提前。
 */
export function classifyRetest({ submittedAt, dueAt }) {
  const at = parseTime(submittedAt);
  const due = parseTime(dueAt);
  if (!at || !due) return { early: false, onTime: false, reason: '时间信息不完整' };
  const early = at.getTime() < due.getTime();
  return {
    early,
    onTime: !early,
    reason: early ? '早于 48 小时门槛，记为提前作答（待核）' : '在 48 小时门槛之后提交',
  };
}
