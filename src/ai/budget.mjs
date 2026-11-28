// 公开演示环境的限额：防止别人把站点当成免费模型代理刷掉额度
import { config } from '../config.mjs';

const state = {
  day: '',
  total: 0,
  byIp: new Map(),
};

function today() {
  return new Date().toISOString().slice(0, 10);
}

function rollover() {
  const d = today();
  if (state.day !== d) {
    state.day = d;
    state.total = 0;
    state.byIp.clear();
  }
}

/**
 * 申请一次模型调用额度。
 * @returns {{ok: boolean, reason?: string, remaining?: number}}
 */
export function reserveAiCall(ip = 'unknown') {
  rollover();
  if (config.aiDailyCalls > 0 && state.total >= config.aiDailyCalls) {
    return { ok: false, reason: 'daily_cap' };
  }
  const used = state.byIp.get(ip) || 0;
  if (config.aiPerIpCalls > 0 && used >= config.aiPerIpCalls) {
    return { ok: false, reason: 'ip_cap', remaining: 0 };
  }
  state.total += 1;
  state.byIp.set(ip, used + 1);
  return { ok: true, remaining: config.aiPerIpCalls > 0 ? config.aiPerIpCalls - used - 1 : null };
}

export function aiBudgetSnapshot() {
  rollover();
  return {
    day: state.day,
    used: state.total,
    dailyCap: config.aiDailyCalls,
    perIpCap: config.aiPerIpCalls,
    ips: state.byIp.size,
  };
}
