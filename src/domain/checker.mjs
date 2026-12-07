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

  // 当教师新建草稿程序题仅填写参考条件 checker.expected 而未手写 cases/lists 时，
  // 自动从参考式常数生成临界采样网格做真值表等价比对，杜绝无用例时的 100% 真空假通过。
  let syntheticCases = [];
  if (cases.length === 0 && lists.length === 0 && typeof checker.expected === 'string' && checker.expected.trim()) {
    try {
      const refProg = parseCondition(checker.expected.trim(), { allowedFields: fields });
      const activeFields = (refProg.fields && refProg.fields.length) ? refProg.fields : (fields.length ? fields : ['x']);
      const nums = [...checker.expected.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0])).filter(Number.isFinite);
      const baseVals = new Set([0, 1, -1]);
      for (const n of nums.slice(0, 6)) {
        baseVals.add(n - 1);
        baseVals.add(n);
        baseVals.add(n + 1);
      }
      const valArr = [...baseVals].sort((a, b) => a - b).slice(0, 8);
      const rows = [];
      const buildGrid = (idx, cur) => {
        if (rows.length >= 64) return;
        if (idx >= activeFields.length) { rows.push({ ...cur }); return; }
        for (const v of valArr) {
          cur[activeFields[idx]] = v;
          buildGrid(idx + 1, cur);
          if (rows.length >= 64) return;
        }
      };
      buildGrid(0, {});
      syntheticCases = rows.map((row) => ({
        label: activeFields.map((f) => `${f}=${row[f]}`).join(', '),
        row,
        expected: Boolean(refProg.evaluate(row)),
      }));
    } catch {
      // 参考表达式无法解析时保留空数组
    }
  }

  const effectiveCases = cases.length > 0 ? cases : syntheticCases;
  const run = runCases(program, effectiveCases);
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

function normalizeSuperscripts(s) {
  return String(s || '')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁻¹/g, '^-1')
    .replace(/⁻²/g, '^-2')
    .replace(/×/g, '*')
    .replace(/−/g, '-');
}

function escapeRegExp(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildUnitRegex(normUnit, flags = 'gi') {
  const unit = String(normUnit || '').trim();
  if (!unit) return null;
  const escaped = escapeRegExp(unit);
  if (/^[a-z]/i.test(unit)) {
    // 保护科学计数法里的 e/E（如 1.6e-19），避免预期单位为 e 时误匹配或劈裂指数
    if (unit.toLowerCase() === 'e') {
      return new RegExp(`(?<![a-z])${escaped}(?![a-z]|\\s*[+-]?\\d)`, flags);
    }
    const trail = /[a-z]$/i.test(unit) ? '(?![a-z])' : '';
    return new RegExp(`(?<![a-z])${escaped}${trail}`, flags);
  }
  return new RegExp(escaped, flags);
}

function stripExpectedUnit(cleaned, expectedUnit = '') {
  if (!expectedUnit) return cleaned;
  const normUnit = normalizeSuperscripts(expectedUnit).trim();
  const re = buildUnitRegex(normUnit, 'gi');
  if (!re) return cleaned;
  return cleaned.replace(re, ' ');
}

function hasExpectedUnit(normText, normUnit = '') {
  const unit = String(normUnit || '').trim();
  if (!unit) return true;
  const re = buildUnitRegex(unit, 'i');
  return re ? re.test(normText) : true;
}

function extractNumericCandidates(scope, expectedUnit = '') {
  let cleaned = normalizeSuperscripts(scope);
  // 先剥离预期单位（例如 m/s^2、cm^3），避免单位中的指数被误提取为答案数值
  cleaned = stripExpectedUnit(cleaned, expectedUnit);
  // 同时剥离常见物理/化学复合单位幂次后缀（如 m/s^2, cm^3, s^-1, kg·m^2）
  cleaned = cleaned.replace(/\b(?:m\/s|km\/h|cm|mm|dm|km|m|s|kg|g|mol|L)\s*\^\s*-?\d+/gi, ' ');

  const out = [];
  // 依次匹配：a*10^b 科学计数法、e 科学计数法、分数 a/b、百分数 a%、普通小数/整数
  const tokenRe = /(-?\d+(?:\.\d+)?)\s*\*\s*10\s*\^\s*\(?(-?\d+)\)?|(-?\d+(?:\.\d+)?)[eE]([+-]?\d+)|(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)|(-?\d+(?:\.\d+)?)\s*%|(-?\d+(?:\.\d+)?)/g;
  for (const m of cleaned.matchAll(tokenRe)) {
    let val = NaN;
    if (m[1] !== undefined && m[2] !== undefined) {
      val = Number(m[1]) * (10 ** Number(m[2]));
    } else if (m[3] !== undefined && m[4] !== undefined) {
      val = Number(`${m[3]}e${m[4]}`);
    } else if (m[5] !== undefined && m[6] !== undefined) {
      const den = Number(m[6]);
      if (den !== 0) val = Number(m[5]) / den;
    } else if (m[7] !== undefined) {
      val = Number(m[7]) / 100;
    } else if (m[8] !== undefined) {
      val = Number(m[8]);
    }
    if (Number.isFinite(val)) out.push(val);
  }
  return out;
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
  const marker = /答\s*案\s*[：:=]\s*([^\n]{0,80})/.exec(text);
  const scope = marker ? marker[1] : text;
  const numbers = extractNumericCandidates(scope, checker.unit || '');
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
  const normText = normalizeSuperscripts(text).toLowerCase();
  const normUnit = normalizeSuperscripts(checker.unit || '').toLowerCase();
  const unitOk = hasExpectedUnit(normText, normUnit);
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
  const kind = checker.kind || exercise.kind || 'english';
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
