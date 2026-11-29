// 题包判定入口：把学生的一次作答交给与该题绑定的检查器。
// 三种检查器：english（写作证据定位）、program（限定比较表达式 + 预置用例）、choice（单选）。
// 任何情况下都不会执行学生代码。

import { ExpressionError, parseCondition, runCases } from './expression.mjs';
import { analyzeEnglish } from './english.mjs';

const VERDICTS = new Set(['accept', 'deny', 'ask']);

function normalize(verdict) {
  return VERDICTS.has(verdict) ? verdict : 'ask';
}

function programAssess(body, checker) {
  const source = String(body ?? '').trim();
  const fields = checker.fields || (checker.field ? [checker.field] : []);
  if (!source) {
    return {
      verdict: 'ask',
      kind: 'program',
      findings: [{ code: 'empty', message: '还没有看到条件表达式，先写出你认为正确的判断条件。' }],
      detail: {},
    };
  }
  let program;
  try {
    program = parseCondition(source, { allowedFields: fields });
  } catch (error) {
    const message = error instanceof ExpressionError ? error.message : '这个条件无法解析';
    return {
      verdict: 'ask',
      kind: 'program',
      findings: [{ code: error instanceof ExpressionError ? error.code : 'parse_error', message }],
      detail: { source },
      needsClarification: true,
    };
  }

  const cases = Array.isArray(checker.cases) ? checker.cases : [];
  const lists = Array.isArray(checker.lists) ? checker.lists : [];
  const run = runCases(program, cases);
  const findings = [];

  const listResults = lists.map((list) => {
    const rows = Array.isArray(list.rows) ? list.rows : [];
    let count = 0;
    let error = null;
    const perRow = [];
    for (const row of rows) {
      try {
        const hit = program.evaluate(row);
        if (hit) count += 1;
        perRow.push({ row, hit });
      } catch (err) {
        error = err instanceof ExpressionError ? err.message : String(err && err.message ? err.message : err);
        break;
      }
    }
    const expected = Number(list.expectedCount);
    const matched = error === null && count === expected;
    return { label: list.label || '名单', rows, count, expectedCount: expected, matched, error, perRow };
  });

  const failedLists = listResults.filter((r) => !r.matched);

  if (run.failed.length > 0) {
    const first = run.failed[0];
    findings.push({
      code: first.error ? 'case_error' : 'case_mismatch',
      message: first.error
        ? `用例「${first.label}」无法求值：${first.error}`
        : `用例「${first.label}」应判为${first.expected ? '成立' : '不成立'}，你的条件算出${first.actual ? '成立' : '不成立'}。`,
      case: { label: first.label, expected: first.expected, actual: first.actual, row: first.row, note: first.note },
    });
  }

  if (failedLists.length > 0) {
    const first = failedLists[0];
    findings.push({
      code: first.error ? 'list_error' : 'list_mismatch',
      message: first.error
        ? `名单「${first.label}」无法求值：${first.error}`
        : `名单「${first.label}」应当数出 ${first.expectedCount} 件，你的条件数出 ${first.count} 件。`,
      list: { label: first.label, expectedCount: first.expectedCount, count: first.count },
    });
  }

  for (const warning of program.warnings) {
    findings.push({ code: 'style_warning', message: warning });
  }

  const allPassed = run.passed && failedLists.length === 0;

  return {
    verdict: normalize(allPassed ? 'accept' : 'deny'),
    kind: 'program',
    findings,
    detail: {
      source,
      normalized: program.describe(),
      operators: program.operators,
      fields: program.fields,
      results: run.results,
      lists: listResults,
      passed: allPassed,
      total: run.total,
      failedCount: run.failed.length + failedLists.length,
    },
    needsClarification: false,
  };
}

function choiceAssess(body, checker) {
  const answer = String(body ?? '').trim();
  const upper = answer.toUpperCase();
  const options = Array.isArray(checker.options) ? checker.options : [];
  const chosen = options.find((o) => o.id === answer || String(o.id).toUpperCase() === upper);
  if (!chosen) {
    return {
      verdict: 'ask',
      kind: 'choice',
      findings: [{ code: 'no_choice', message: '请先在选项里选一个，再进行判断。' }],
      detail: { options: options.map((o) => ({ id: o.id, text: o.text })) },
    };
  }
  const correct = chosen.id === checker.answer || String(chosen.id).toUpperCase() === String(checker.answer ?? '').toUpperCase();
  // 答错时只说“这一项对不上”，绝不在这里给出正确项或解析——那是直接给答案
  return {
    verdict: correct ? 'accept' : 'deny',
    kind: 'choice',
    findings: correct
      ? []
      : [{ code: 'wrong_choice', message: '你选的这一项与题目条件对不上。回到题干，把标出的那一处重新判断一次。' }],
    detail: { chosen: chosen.id, text: chosen.text },
  };
}

function numericAssess(body, checker) {
  const text = String(body ?? '').trim();
  if (!text) {
    return {
      verdict: 'ask',
      kind: 'numeric',
      findings: [{ code: 'empty', message: '还没有写出结果，先把数值写下来（可以带单位）。' }],
      detail: {},
    };
  }

  // 只认“最终答案”：有“答案：”就取标记后的数，否则取最后一个数
  const marker = /答\s*案\s*[：:=]\s*([^\n]{0,60})/.exec(text);
  const scope = marker ? marker[1] : text;
  const numbers = [...scope.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  const expected = Number(checker.expected);
  const tolerance = Number(checker.tolerance ?? checker.tol ?? 0.01);
  const alternatives = (checker.alternatives || []).map(Number);
  const near = (n, target) => Math.abs(n - target) <= tolerance;

  if (numbers.length === 0) {
    return {
      verdict: 'ask',
      kind: 'numeric',
      findings: [{ code: 'no_number', message: '这句里没有可以核对的数值。题目要的是一个数，写出来再对一遍单位。' }],
      detail: { expectedUnit: checker.unit || '' },
    };
  }

  const candidate = numbers[numbers.length - 1];
  const unitOk = !checker.unit || text.includes(checker.unit);
  const matched = near(candidate, expected) || alternatives.some((a) => near(candidate, a));

  if (matched && unitOk) {
    return {
      verdict: 'accept',
      kind: 'numeric',
      findings: [],
      detail: { numbers, matched: candidate, unit: checker.unit || '' },
    };
  }

  if (matched && !unitOk) {
    return {
      verdict: 'deny',
      kind: 'numeric',
      findings: [{
        code: 'unit_missing',
        message: `数值对了，但没写单位。这道题的答案要带单位（${checker.unit}），补上再提交。`,
      }],
      detail: { numbers, matched: candidate, unit: checker.unit || '' },
    };
  }

  return {
    verdict: 'deny',
    kind: 'numeric',
    findings: [{
      code: 'value_mismatch',
      message: checker.hint
        || `你最后写下的答案是 ${candidate}${checker.unit || ''}，与题目的条件对不上。先回到中间那一步，别急着改最后的结果。`,
    }],
    detail: { numbers, last: candidate, unit: checker.unit || '' },
  };
}

function openAssess(body, checker) {
  const text = String(body ?? '').trim();
  if (text.length < 4) {
    return {
      verdict: 'ask',
      kind: 'open',
      findings: [{ code: 'too_short', message: checker.ask || '先把你的判断和依据写出来，哪怕只有一句。' }],
      detail: {},
    };
  }
  return {
    verdict: 'ask',
    kind: 'open',
    findings: [],
    detail: { length: text.length },
    needsAi: true,
  };
}

function englishAssess(body, checker) {
  const analysis = analyzeEnglish(body, checker);
  return {
    verdict: normalize(analysis.verdict),
    kind: 'english',
    findings: analysis.findings,
    detail: {
      numbers: analysis.numbers,
      wordCount: analysis.wordCount,
      overreachTokens: analysis.overreachTokens,
      hasCount: analysis.hasCount,
      hasTotal: analysis.hasTotal,
      expect: analysis.expect,
      sentences: analysis.sentences,
    },
    analysis,
  };
}

/**
 * 把学生提交的内容解析成“选项 id”。
 * 只接受恰好一个选项 id（大小写不敏感）；自由文本、多个字母或空内容都返回 null，
 * 由调用方按 400 拒绝——选择题不该把“A，因为……”这类文本存成作答。
 */
export function chooseOption(exercise, body) {
  const checker = exercise?.checker || exercise?.checker_json || {};
  const options = Array.isArray(checker.options) ? checker.options : [];
  if (options.length === 0) return null;
  const raw = String(body ?? '').trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();
  const found = options.find((option) => String(option.id) === raw || String(option.id).toUpperCase() === upper);
  return found ? String(found.id) : null;
}

/**
 * @param {object} exercise 数据库中的题目行（checker_json 已解析）
 * @param {string} body 学生输入
 */
export function assess(exercise, body) {
  const checker = exercise.checker || exercise.checker_json || {};
  const kind = checker.kind || 'english';
  if (kind === 'program') return programAssess(body, checker);
  if (kind === 'choice') return choiceAssess(body, checker);
  if (kind === 'numeric') return numericAssess(body, checker);
  if (kind === 'open') return openAssess(body, checker);
  return englishAssess(body, checker);
}

export function isPass(assessment) {
  return assessment.verdict === 'accept';
}

export const VERDICT_LABELS = {
  accept: '接受',
  deny: '否定',
  ask: '追问',
};

/** 题包验收用：把预期与实际离散值映射成台账里的六种核对结果。 */
export function sampleResult(expectedType, expectedVerdict, actualVerdict) {
  const expected = expectedVerdict || (expectedType === 'correct' ? 'accept' : expectedType === 'typical_error' ? 'deny' : 'ask');
  if (!actualVerdict) return '待补录';
  if (expectedType === 'correct' && expected !== 'accept') return '类型待核';
  if (expectedType === 'typical_error' && expected !== 'deny') return '类型待核';
  if (expectedType === 'insufficient' && expected !== 'ask') return '类型待核';
  if (expected === actualVerdict) return '一致';
  if (actualVerdict === 'accept') return '错误接受';
  if (actualVerdict === 'deny') return '错误否定';
  return '追问不符';
}
