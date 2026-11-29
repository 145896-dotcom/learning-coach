// AI 调用账：只记 token / 延迟 / 用途，不记 prompt 与作答正文。

import { nowIso } from '../db.mjs';
import { config } from '../config.mjs';

export function estimateCost({ promptTokens = 0, completionTokens = 0 }) {
  const inCost = (Number(promptTokens) || 0) / 1_000_000 * (Number(config.ai.priceInPerM) || 0);
  const outCost = (Number(completionTokens) || 0) / 1_000_000 * (Number(config.ai.priceOutPerM) || 0);
  return Math.round((inCost + outCost) * 1_000_000) / 1_000_000;
}

export function recordAiUsage(db, { purpose = '', model = null, learnerId = null, promptTokens = 0, completionTokens = 0, latencyMs = 0 } = {}) {
  if (!db) return null;
  const cost = estimateCost({ promptTokens, completionTokens });
  const info = db.prepare(`INSERT INTO ai_usage (at, purpose, model, learner_id, prompt_tokens, completion_tokens, latency_ms, cost_estimate)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(nowIso(), String(purpose || 'unknown'), model || null, learnerId ?? null,
      Number(promptTokens) || 0, Number(completionTokens) || 0, Number(latencyMs) || 0, cost);
  return Number(info.lastInsertRowid);
}

/** 管理员用量汇总：按天 / 按用途。 */
export function usageSummary(db, { days = 7, now = new Date() } = {}) {
  const safeDays = Math.min(Math.max(Number(days) || 7, 1), 90);
  const since = new Date(now.getTime() - safeDays * 24 * 3600 * 1000).toISOString();
  const rows = db.prepare('SELECT * FROM ai_usage WHERE at >= ? ORDER BY at').all(since);
  const byDay = new Map();
  const byPurpose = new Map();
  let prompt = 0;
  let completion = 0;
  let cost = 0;
  const dayKey = (iso) => String(iso).slice(0, 10);
  for (const row of rows) {
    prompt += row.prompt_tokens;
    completion += row.completion_tokens;
    cost += row.cost_estimate;
    const day = dayKey(row.at);
    const d = byDay.get(day) || { day, calls: 0, promptTokens: 0, completionTokens: 0, cost: 0 };
    d.calls += 1;
    d.promptTokens += row.prompt_tokens;
    d.completionTokens += row.completion_tokens;
    d.cost += row.cost_estimate;
    byDay.set(day, d);
    const p = byPurpose.get(row.purpose) || { purpose: row.purpose, calls: 0, promptTokens: 0, completionTokens: 0, cost: 0 };
    p.calls += 1;
    p.promptTokens += row.prompt_tokens;
    p.completionTokens += row.completion_tokens;
    p.cost += row.cost_estimate;
    byPurpose.set(row.purpose, p);
  }
  return {
    days: safeDays,
    totals: {
      calls: rows.length,
      promptTokens: prompt,
      completionTokens: completion,
      cost: Math.round(cost * 1_000_000) / 1_000_000,
    },
    byDay: [...byDay.values()],
    byPurpose: [...byPurpose.values()].sort((a, b) => b.calls - a.calls),
    prices: { inputPerM: config.ai.priceInPerM, outputPerM: config.ai.priceOutPerM },
    note: '只记 token 与用途，不保存 prompt 与作答正文；单价默认 0（只统计 token）。',
  };
}
