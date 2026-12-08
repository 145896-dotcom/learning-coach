// 自动评分：能确定性判定的用规则，需要读文字的交给 AI；判不了就标“待人工”，不猜。

import { createHash } from 'node:crypto';
import { assess } from './checker.mjs';
import { gradeWithAi, graderStatus } from '../ai/grader.mjs';
import { ModelUnavailable } from '../ai/client.mjs';
import { config } from '../config.mjs';
import { nowIso } from '../db.mjs';
import { rubricItemsFor } from '../routes/shared.mjs';

/** 抽检比例：按盲评码做确定性抽样，同一条记录每次结果都一样 */
export function isSpotCheck(blindCode, percent = config.spotCheckPercent) {
  const digest = createHash('sha256').update(`spot:${blindCode}`).digest();
  return digest[0] % 100 < percent;
}

function keysOf(rubric) {
  return (rubric.items || []).map((item) => item.key);
}

/**
 * 给一次复测作答自动判分并写回 scores。
 * @param {object} options
 * @param {boolean} [options.allowModel=false] 学生是否同意把作答交给外部模型；未同意时只做规则判定
 * @param {Function} [options.fetchImpl] 仅测试注入：替换模型请求的 fetch
 * @returns {Promise<{source:string, verdict:string, scores:object, note:string}>}
 */
export async function autoGrade(db, { attempt, exercise, courseCode, allowModel = false, fetchImpl }) {
  const rawRubric = exercise.rubric || {};
  const effectiveItems = rubricItemsFor(exercise, courseCode);
  const rubric = { ...rawRubric, items: effectiveItems };
  const keys = effectiveItems.map((item) => item.key);
  const kind = exercise.checker?.kind || exercise.kind || 'english';
  const spotCheck = isSpotCheck(
    db.prepare('SELECT blind_code FROM scores WHERE attempt_id = ?').get(attempt.id)?.blind_code || String(attempt.id),
  );

  // 同意闸门：没有学生明确同意，一律不得把作答内容发给外部模型
  const graderReady = graderStatus().configured;
  const modelAllowed = Boolean(allowModel) && graderReady;
  const skipReason = !allowModel ? '学生未同意把作答交给外部模型' : '未配置模型';

  const scores = {};
  const notes = [];
  let source = 'ai';

  async function judgeWithAi(subset, body, explanation) {
    if (!modelAllowed) return null;
    const graded = await gradeWithAi({ exercise, rubric: subset, body, explanation, fetchImpl });
    for (const item of subset.items) {
      scores[item.key] = graded.scores[item.key];
      notes.push(`${item.key}：${graded.reasons[item.key] || (graded.scores[item.key] ? '满足' : '不满足')}`);
    }
    if (graded.evidence) notes.push(`依据：${graded.evidence}`);
    return graded;
  }

  if (kind === 'program' || kind === 'numeric' || kind === 'choice') {
    // 有客观判据的部分先确定性判掉
    const result = assess(exercise, attempt.body);
    scores.k = result.verdict === 'accept' ? 1 : 0;
    const kLabel = rubric.items?.find((i) => i.key === 'k')?.label || '第 1 项';
    notes.push(`${kLabel}：${result.verdict === 'accept' ? '满足' : (result.findings?.[0]?.message || '不满足')}`);
    source = 'rule';

    const rest = keys.filter((key) => key !== 'k');
    if (rest.length > 0) {
      const subset = { items: rubric.items.filter((i) => rest.includes(i.key)), note: rubric.note };
      if (!modelAllowed) {
        for (const key of rest) scores[key] = null;
        source = 'unavailable';
        notes.push(`${skipReason}，这部分留待人工`);
      } else {
        try {
          const explanation = String(attempt.explanation || '').trim();
          const body = kind === 'program' ? `学生写的条件：${attempt.body}` : attempt.body;
          await judgeWithAi(subset, body, explanation);
          source = 'mixed';
        } catch (error) {
          for (const key of rest) scores[key] = null;
          source = 'unavailable';
          const detail = error instanceof ModelUnavailable && error.detail?.content ? `，原始返回：${error.detail.content}` : '';
          notes.push(`自动判分失败（${error instanceof ModelUnavailable ? error.code : 'error'}：${error.message}${detail}），转人工`);
        }
      }
    }
  } else {
    // 写作/开放题：全部交给 AI 按标准判
    if (!modelAllowed) {
      for (const key of keys) scores[key] = null;
      source = 'unavailable';
      notes.push(`${skipReason}，无法自动判分，留待人工复核`);
    } else {
      try {
        await judgeWithAi({ items: rubric.items || [], note: rubric.note }, attempt.body, String(attempt.explanation || ''));
      } catch (error) {
        for (const key of keys) scores[key] = null;
        source = 'unavailable';
        const detail = error instanceof ModelUnavailable && error.detail?.content ? `，原始返回：${error.detail.content}` : '';
        notes.push(`自动判分失败（${error instanceof ModelUnavailable ? error.code : 'error'}：${error.message}${detail}），转人工`);
      }
    }
  }

  const allScored = keys.length > 0 && keys.every((key) => scores[key] === 0 || scores[key] === 1);
  const verdict = allScored ? (keys.every((key) => scores[key] === 1) ? 'pass' : 'fail') : 'pending';

  db.prepare(`UPDATE scores SET k = ?, l = ?, m = ?, verdict = ?, evidence = ?, source = ?, model = ?,
              ai_detail = ?, spot_check = ?, locked_at = ? WHERE attempt_id = ?`)
    .run(
      scores.k ?? null,
      scores.l ?? null,
      scores.m ?? null,
      verdict,
      notes.join('；').slice(0, 800),
      source,
      graderStatus().model,
      JSON.stringify({ scores, notes, spotCheck }),
      spotCheck ? 1 : 0,
      allScored ? nowIso() : null,
      attempt.id,
    );

  return { source, verdict, scores, note: notes.join('；'), spotCheck };
}
