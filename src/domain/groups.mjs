// 分层随机分组：记录随机种子与结果，教师确认后可锁定。

function xmur3(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i += 1) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  };
}

export function makeRng(seed) {
  const seedFn = xmur3(String(seed));
  let a = seedFn();
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(list, rng) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function newSeed() {
  return Math.random().toString(36).slice(2, 8).toUpperCase() + '-2026';
}

/**
 * 层内随机、组间人数平衡。
 * @param {Array<{code:string, stratum:string}>} participants
 * @param {string} seed
 */
export function stratifiedAssign(participants, seed) {
  const rng = makeRng(seed);
  const byStratum = new Map();
  for (const p of participants) {
    const key = p.stratum || '未分层';
    if (!byStratum.has(key)) byStratum.set(key, []);
    byStratum.get(key).push(p);
  }

  const strata = [...byStratum.keys()].sort();
  const result = [];

  // 总体人数较少的层先分，交替起点让两组总量尽量接近
  let coachCount = 0;
  let commentaryCount = 0;

  for (const stratum of strata) {
    const members = shuffle(byStratum.get(stratum), rng);
    for (const member of members) {
      let group;
      if (coachCount < commentaryCount) group = 'coach';
      else if (commentaryCount < coachCount) group = 'commentary';
      else group = rng() < 0.5 ? 'coach' : 'commentary';
      if (group === 'coach') coachCount += 1;
      else commentaryCount += 1;
      result.push({ code: member.code, stratum, group });
    }
  }

  return {
    seed,
    assignments: result,
    totals: { coach: coachCount, commentary: commentaryCount },
  };
}
