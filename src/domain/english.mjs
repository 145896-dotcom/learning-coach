// 大学英语建议写作的确定性检查器。
// 它只做“可核对的证据定位”，不替代教师评分：开放式写作是否达标始终由教师盲评决定。

const WORD_NUMBERS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
};

const ABSOLUTE_MARKERS = [
  { token: 'everyone', note: 'everyone 覆盖了所有人' },
  { token: 'everybody', note: 'everybody 覆盖了所有人' },
  { token: 'all students', note: 'all students 覆盖了全体学生' },
  { token: 'all the students', note: 'all the students 覆盖了全体学生' },
  { token: 'every student', note: 'every student 覆盖了每一位学生' },
  { token: 'nobody', note: 'nobody 否定了所有人' },
  { token: 'no one', note: 'no one 否定了所有人' },
  { token: 'all night', note: 'all night 指通宵，问卷没有问到这点' },
  { token: '24 hours', note: '24 hours 指全天开放，超出了问卷问的范围' },
  { token: 'always', note: 'always 把结论说成了永远' },
];

const SUGGESTION_RE = /\b(should|suggest|suggests|recommend|recommends|propose|proposes|hope|hopes|would like|would be (?:good|better|helpful)|it would be|ought to|must|need to|we ask|i ask|please)\b/i;
const SENTENCE_SPLIT = /(?<=[.!?])\s+/;

function sentencesOf(text) {
  return text.split(SENTENCE_SPLIT).map((s) => s.trim()).filter(Boolean);
}

function cites(sentences, token) {
  const lower = token.toLowerCase();
  const hit = sentences.find((s) => s.toLowerCase().includes(lower));
  return hit || sentences[0] || '';
}

export function extractNumbers(text) {
  const found = new Set();
  for (const m of text.matchAll(/\d+(?:\.\d+)?/g)) found.add(Number(m[0]));
  for (const word of text.toLowerCase().matchAll(/[a-z]+(?:-[a-z]+)?/g)) {
    const raw = word[0];
    const key = raw.replace(/-/g, '');
    if (Object.prototype.hasOwnProperty.call(WORD_NUMBERS, key)) found.add(WORD_NUMBERS[key]);
  }
  return [...found].sort((a, b) => a - b);
}

/**
 * @param {string} text 学生原句
 * @param {object} spec checker_json，例如 { expect: { count: 12, total: 20 } }
 */
export function analyzeEnglish(text, spec = {}) {
  const raw = String(text ?? '');
  const trimmed = raw.trim();
  const sentences = sentencesOf(trimmed);
  const words = trimmed.split(/\s+/).filter(Boolean);
  const findings = [];

  if (!trimmed) {
    return {
      verdict: 'ask',
      findings: [{ code: 'empty', severity: 'block', message: '还没有看到你的句子，先写一句你自己的建议。', quote: '' }],
      numbers: [],
      wordCount: 0,
      sentences: [],
    };
  }

  const expect = spec.expect || {};
  const numbers = extractNumbers(trimmed);
  const hasCount = expect.count == null ? false : numbers.includes(Number(expect.count));
  const hasTotal = expect.total == null ? false : numbers.includes(Number(expect.total));
  const dataCited = hasCount || (hasCount && hasTotal);

  const lower = trimmed.toLowerCase();
  const overreach = ABSOLUTE_MARKERS.filter((m) => new RegExp(`\\b${m.token.replace(/\s+/g, '\\s+')}\\b`, 'i').test(lower));
  for (const marker of overreach) {
    findings.push({
      code: 'scope_overreach',
      severity: 'warn',
      message: `${marker.note}，但材料里的调查只覆盖了一部分人。`,
      quote: cites(sentences, marker.token),
      token: marker.token,
    });
  }

  if (expect.count != null && !hasCount) {
    findings.push({
      code: 'data_missing',
      severity: 'warn',
      message: `材料给的是${expect.label || `${expect.total ?? '?'} 人中有 ${expect.count} 人`}，你的句子里没有出现 ${expect.count} 这个调查结果。`,
      quote: sentences[0] || trimmed,
    });
  }

  if (!SUGGESTION_RE.test(trimmed)) {
    findings.push({
      code: 'no_suggestion',
      severity: 'warn',
      message: '题目要求“提出建议”，但句子里没有看到 should / suggest / recommend / hope 这类提出建议的说法。',
      quote: sentences[0] || trimmed,
    });
  }

  if (words.length < 6) {
    findings.push({
      code: 'too_short',
      severity: 'warn',
      message: '句子太短，难以看出建议、数据与结论范围三部分。',
      quote: trimmed,
    });
  }

  const hasSuggestion = SUGGESTION_RE.test(trimmed);
  const blocking = !hasSuggestion || trimmed.length === 0;

  // 判定顺序：范围明显超出材料且没有数据支撑 → 否定；缺建议或缺数据 → 追问。
  let verdict;
  if (!trimmed) verdict = 'ask';
  else if (overreach.length > 0 && !dataCited) verdict = 'deny';
  else if (blocking) verdict = 'ask';
  else if (!dataCited) verdict = 'ask';
  else if (overreach.length > 0) verdict = 'ask';
  else verdict = 'accept';

  return {
    verdict,
    findings,
    numbers,
    wordCount: words.length,
    sentences,
    expect,
    hasCount,
    hasTotal,
    dataCited,
    overreachTokens: overreach.map((m) => m.token),
  };
}

export function englishFirstTurn(analysis, exercise) {
  const hints = exercise?.hints_json || {};
  const level1 = hints.level1;
  const overreach = analysis.overreachTokens || [];
  const quote = analysis.findings.find((f) => f.quote)?.quote || '';
  const parts = [];

  if (quote) {
    const short = quote.length > 120 ? `${quote.slice(0, 117)}…` : quote;
    parts.push(`你写的是“${short}”。`);
  }

  if (overreach.length > 0) {
    const tokens = overreach.map((t) => `「${t}」`).join('、');
    parts.push(`${tokens}把范围说成了全部；材料里的调查只问了 ${analysis.expect.total ?? '其中一部分'} 人。`);
  } else if (!analysis.dataCited) {
    parts.push(`材料给出的调查结果是 ${analysis.expect.label || '一组数字'}，你的句子里还没有用上这个数字。`);
  } else if (analysis.findings.some((f) => f.code === 'no_suggestion')) {
    parts.push('这句话里有数据，但还没有看出“向图书馆提建议”的动作。');
  } else {
    parts.push('这句话用上了调查数据，也没有把范围说成全部学生。');
  }

  const packQuestion = level1 && typeof level1 === 'object' ? level1.question : null;
  let question = packQuestion;
  if (!question) {
    if (overreach.length > 0) question = '问卷问的是哪些人？他们希望延长到几点？';
    else if (!analysis.dataCited) question = '你打算用哪个数字、放进哪一句？';
    else question = '这句话里哪一部分来自调查，哪一部分是你的提议？';
  }

  return { observation: parts.join(''), question };
}
