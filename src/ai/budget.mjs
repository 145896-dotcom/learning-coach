// 公开演示环境的限额：全站按日封顶，单 IP 按滑动 1 小时窗口限额，防止被当成免费模型代理刷掉额度
import { config } from '../config.mjs';

const HOUR_MS = 3600 * 1000;
const MAX_TRACKED_IPS = 5000;

const state = {
  day: '',
  total: 0,
  byIp: new Map(), // ipHash -> number[] (timestamps within sliding 1h window)
};

function today(now) {
  return new Date(now).toISOString().slice(0, 10);
}

function rollover(now) {
  const d = today(now);
  if (state.day !== d) {
    state.day = d;
    state.total = 0;
  }
}

function pruneIp(ip, now) {
  const cutoff = now - HOUR_MS;
  const list = state.byIp.get(ip);
  if (!list || !list.length) return [];
  let idx = 0;
  while (idx < list.length && list[idx] <= cutoff) idx += 1;
  const active = idx > 0 ? list.slice(idx) : list;
  if (active.length === 0) state.byIp.delete(ip);
  else if (idx > 0) state.byIp.set(ip, active);
  return active;
}

function pruneMapIfLarge(now) {
  if (state.byIp.size <= MAX_TRACKED_IPS) return;
  const cutoff = now - HOUR_MS;
  for (const [key, list] of state.byIp.entries()) {
    if (!list.length || list[list.length - 1] <= cutoff) state.byIp.delete(key);
  }
  if (state.byIp.size > MAX_TRACKED_IPS) state.byIp.clear();
}

/**
 * 申请一次模型调用额度。
 * @returns {{ok: boolean, reason?: string, remaining?: number|null}}
 */
export function reserveAiCall(ip = 'unknown', now = Date.now()) {
  rollover(now);
  if (config.aiDailyCalls > 0 && state.total >= config.aiDailyCalls) {
    return { ok: false, reason: 'daily_cap', remaining: 0 };
  }
  const active = pruneIp(ip, now);
  if (config.aiPerIpCalls > 0 && active.length >= config.aiPerIpCalls) {
    return { ok: false, reason: 'ip_cap', remaining: 0 };
  }
  pruneMapIfLarge(now);
  state.total += 1;
  const next = active.concat(now);
  state.byIp.set(ip, next);
  return { ok: true, remaining: config.aiPerIpCalls > 0 ? config.aiPerIpCalls - next.length : null };
}

export function aiBudgetSnapshot(now = Date.now()) {
  rollover(now);
  let activeIps = 0;
  for (const key of [...state.byIp.keys()]) {
    if (pruneIp(key, now).length > 0) activeIps += 1;
  }
  return {
    day: state.day,
    used: state.total,
    dailyCap: config.aiDailyCalls,
    perIpHourlyCap: config.aiPerIpCalls,
    ips: activeIps,
  };
}

export function resetAiBudget() {
  state.day = '';
  state.total = 0;
  state.byIp.clear();
}
