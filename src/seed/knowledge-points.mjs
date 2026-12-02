// 知识点种子：试点课程手工标注，其余课程按题目标题前缀自动派生（教师可在界面改）。
//
// 只放“课程 → 知识点 / 题 → 知识点”的静态数据，不碰作答与评分。
// 自动派生是启发式的：抓取题库的标题通常形如「章节 / 小节 · 第 3 题」，
// 取「·」前的第一段、再去掉「一、」这类序号，就是一个可用的章节名；
// 派生质量不足的课程会退化成单一「综合练习」，并在界面标为“待教师整理”。

export const PILOT_KNOWLEDGE = {
  english: {
    kps: [
      { code: 'EN-KC1', name: '建议表达' },
      { code: 'EN-KC2', name: '调查数据转述' },
      { code: 'EN-KC3', name: '结论范围限定' },
      { code: 'EN-KC4', name: '证据定位' },
      { code: 'EN-KC5', name: '改写与简洁' },
      { code: 'EN-KC6', name: '数字与比例' },
      { code: 'EN-KC7', name: '语气与礼貌' },
      { code: 'EN-KC8', name: '论证与因果关系' },
      { code: 'EN-KC9', name: '综合练习' },
    ],
    // 难度 1–5：1 基础概念，3 期末中等，5 综合／易错
    weights: {
      'EN-T1': 2, 'EN-T2': 2, 'EN-T3': 3, 'EN-T4': 3, 'EN-T5': 3, 'EN-T6': 4, 'EN-R1': 4,
    },
    defaultWeight: 3,
    tag: {
      'EN-T1': ['EN-KC1', 'EN-KC7'],
      'EN-T2': ['EN-KC2', 'EN-KC6'],
      'EN-T3': ['EN-KC5', 'EN-KC3'],
      'EN-T4': ['EN-KC3', 'EN-KC4'],
      'EN-T5': ['EN-KC1', 'EN-KC2'],
      'EN-T6': ['EN-KC4', 'EN-KC8'],
    },
    retest: {
      'EN-R1': [
        { code: 'EN-KC1', rubricKey: 'k' },
        { code: 'EN-KC2', rubricKey: 'l' },
        { code: 'EN-KC3', rubricKey: 'm' },
      ],
    },
    fallbackKp: 'EN-KC9',
  },
  programming: {
    kps: [
      { code: 'PG-KC1', name: '边界与比较符' },
      { code: 'PG-KC2', name: '空集与短路' },
      { code: 'PG-KC3', name: '解释临界值' },
      { code: 'PG-KC4', name: '循环与数组边界' },
      { code: 'PG-KC5', name: '条件组合与优先级' },
      { code: 'PG-KC6', name: '整数与浮点边界' },
      { code: 'PG-KC7', name: '输入校验' },
      { code: 'PG-KC8', name: '综合练习' },
    ],
    weights: {
      'PG-T1': 2, 'PG-T2': 2, 'PG-T3': 3, 'PG-T4': 4, 'PG-T5': 3, 'PG-T6': 4, 'PG-R1': 4,
    },
    defaultWeight: 3,
    tag: {
      'PG-T1': ['PG-KC1'],
      'PG-T2': ['PG-KC1', 'PG-KC3'],
      'PG-T3': ['PG-KC1', 'PG-KC4'],
      'PG-T4': ['PG-KC1', 'PG-KC3'],
      'PG-T5': ['PG-KC2', 'PG-KC7'],
      'PG-T6': ['PG-KC1', 'PG-KC6'],
    },
    retest: {
      'PG-R1': [
        { code: 'PG-KC1', rubricKey: 'k' },
        { code: 'PG-KC3', rubricKey: 'l' },
      ],
    },
    fallbackKp: 'PG-KC8',
  },
};

const NOISE_PREFIXES = new Set([
  '题库', '综合', '综合练习', '（无标题）', '无标题', '单项选择题', '判断正误题',
  '填空/计算', '填空计算', '填空题', '计算题', '第一套', '第二套', '第三套', '第四套',
  '本节试题精选', '本节习题精选',
]);

const PREFIX_SPLIT = [' · ', '／', ' / ', '|'];

function firstSegment(title) {
  let base = String(title || '').replace(/^[/／\s·]+|[/／\s·]+$/g, '');
  for (const sep of PREFIX_SPLIT) {
    const idx = base.indexOf(sep);
    if (idx > 0) base = base.slice(0, idx);
  }
  base = base
    .replace(/^[/／\s·]+|[/／\s·]+$/g, '')
    .replace(/^[一二三四五六七八九十百]+、/, '')
    .replace(/^\d+[.、]\s*/, '')
    .trim();
  return base;
}

/** 标题前缀归一化：用于自动派生知识点（导出供测试）。 */
export function normalizePrefix(title) {
  const base = firstSegment(title).replace(/\s+/g, ' ').trim();
  if (!base || base.length < 2) return '';
  if (NOISE_PREFIXES.has(base)) return '';
  return base.slice(0, 40);
}

/**
 * 生成某门课的知识点计划。
 * @param {string} courseCode
 * @param {Array<{id:number, code:string, role:string, title:string}>} exercises 当前已发布题包里的题
 * @returns {{ mode:'pilot'|'derived', kps:Array<{code,name,sortOrder}>, assignments:Array<{exerciseId:number, kpCode:string, weight:number, rubricKey:string}> }}
 */
export function buildKnowledgePlan(courseCode, exercises) {
  const pilot = PILOT_KNOWLEDGE[courseCode] || null;
  if (pilot) {
    const kps = pilot.kps.map((kp, index) => ({ code: kp.code, name: kp.name, sortOrder: index + 1 }));
    const assignments = [];
    const weightFor = (exercise) => {
      const explicit = pilot.weights?.[exercise.code];
      return explicit >= 1 && explicit <= 5 ? explicit : (pilot.defaultWeight || 0);
    };
    for (const exercise of exercises) {
      const weight = weightFor(exercise);
      const retestTag = pilot.retest?.[exercise.code];
      if (retestTag) {
        for (const item of retestTag) assignments.push({ exerciseId: exercise.id, kpCode: item.code, weight, rubricKey: item.rubricKey });
        continue;
      }
      const codes = pilot.tag?.[exercise.code] || [pilot.fallbackKp];
      for (const code of codes) assignments.push({ exerciseId: exercise.id, kpCode: code, weight, rubricKey: '' });
    }
    return { mode: 'pilot', kps, assignments };
  }

  // 非试点课：按标题前缀派生
  const prefixToCode = new Map();
  const counts = new Map();
  for (const exercise of exercises) {
    const prefix = normalizePrefix(exercise.title);
    if (!prefix) continue;
    counts.set(prefix, (counts.get(prefix) || 0) + 1);
  }
  const meaningful = [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12);
  const covered = meaningful.reduce((sum, [, count]) => sum + count, 0);
  const useDerived = meaningful.length >= 2 && covered >= Math.max(3, Math.ceil(exercises.length * 0.6));
  const kps = [];
  if (useDerived) {
    meaningful.forEach(([name], index) => {
      const code = `KC-${String(index + 1).padStart(2, '0')}`;
      prefixToCode.set(name, code);
      kps.push({ code, name, sortOrder: index + 1 });
    });
  }
  kps.push({ code: 'KC-99', name: '综合练习', sortOrder: kps.length + 1 });
  const fallback = 'KC-99';

  const assignments = [];
  for (const exercise of exercises) {
    const prefix = normalizePrefix(exercise.title);
    const kpCode = (prefix && prefixToCode.get(prefix)) || fallback;
    assignments.push({ exerciseId: exercise.id, kpCode, weight: 0, rubricKey: '' });
  }
  return { mode: useDerived ? 'derived' : 'fallback', kps, assignments };
}
