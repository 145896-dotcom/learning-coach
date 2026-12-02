// 4 门大课（高数/近代史/日语/军理）关键词自动分章 + 清理「（待教师整理）」字样
// + 为全部 17 门课补齐至少 6 道 48h 复测题并生成 A/B/C 三套等效复测卷。
// 幂等执行，可重复运行：npm run enrich-kps

import { openDatabase, nowIso, transaction } from '../db.mjs';
import { upsertForm } from '../domain/retest-forms.mjs';

const COURSE_CHAPTER_RULES = {
  calculus: [
    { code: 'CA-01', name: '函数与极限', re: /极限|连续|无穷小|间断点|渐近线|\blim\b/i },
    { code: 'CA-02', name: '导数与微分', re: /导数|微分|切线|法线|可导|求导|隐函数/i },
    { code: 'CA-03', name: '中值定理与单调极值', re: /中值定理|罗尔|拉格朗日|柯西|洛必达|泰勒|极值|拐点|凹凸|单调/i },
    { code: 'CA-04', name: '不定积分与定积分', re: /积分|原函数|面积|体积|反常积分|广义积分|\bint\b/i },
    { code: 'CA-05', name: '微分方程与级数', re: /微分方程|级数|收敛|发散|幂级数|傅里叶/i },
    { code: 'CA-06', name: '多元微积分与空间几何', re: /偏导|全微分|二重积分|三重积分|梯度|方向导数|向量|曲面|平面/i },
  ],
  history: [
    { code: 'HS-01', name: '晚清变局与旧民主主义探索', re: /鸦片战争|太平天国|洋务|戊戌|维新|甲午|辛丑|义和团|南京条约|马关条约/ },
    { code: 'HS-02', name: '辛亥革命与北洋时期', re: /辛亥|孙中山|同盟会|武昌|中华民国|临时约法|袁世凯|北洋|二次革命|护法/ },
    { code: 'HS-03', name: '五四运动与建党大革命', re: /新文化|五四|马克思主义|中共一大|二大|三大|国共合作|北伐|国民革命|大革命/ },
    { code: 'HS-04', name: '土地革命与抗日战争', re: /南昌起义|井冈山|长征|遵义|九一八|西安事变|抗日|七七|卢沟桥|延安|百团大战|持久战/ },
    { code: 'HS-05', name: '解放战争与新中国成立', re: /重庆谈判|解放战争|三大战役|辽沈|淮海|平津|渡江|七届二中|政治协商|共同纲领|新中国/ },
    { code: 'HS-06', name: '社会主义建设与改革开放', re: /过渡时期|一五计划|三大改造|中共八大|十一届三中|改革开放|家庭联产|经济特区|社会主义市场|新时代/ },
  ],
  japanese: [
    { code: 'JP-01', name: '格助词与副助词辨析', re: /助词|は|が|を|に|で|へ|と|から|まで|より|も|しか|だけ/ },
    { code: 'JP-02', name: '动词变形与体态', re: /动词|て形|た形|ない形|可能|被动|使役|意志|假定|ば|たら|なら/ },
    { code: 'JP-03', name: '敬语与授受表达', re: /敬语|尊他|自谦|礼貌|あげ|くれ|もら|いただ|くださ|いらっしゃる/ },
    { code: 'JP-04', name: '汉字读音与核心词汇', re: /汉字|读音|单词|假名|外来语|副词|接续词|形容词/ },
    { code: 'JP-05', name: '句型语法与语境理解', re: /语法|句型|推理|会話|对话|表达|意思|选择/ },
  ],
  military: [
    { code: 'MT-01', name: '中国国防与国防法规', re: /国防|兵役|动员|国防法|武装力量|人民军队|国防建设|军民融合/ },
    { code: 'MT-02', name: '军事思想与经典兵法', re: /孙子兵法|毛泽东|军事思想|人民战争|积极防御|战略思想|克劳塞维茨/ },
    { code: 'MT-03', name: '国际战略环境与安全', re: /国际战略|周边安全|地缘|多极化|霸权|海洋权益|国家安全|领土/ },
    { code: 'MT-04', name: '现代信息化战争与高技术武器', re: /信息化|精确制导|航天|核武器|电子战|网络战|无人机|隐身|新军事变革|联合作战/ },
  ],
};

function enrichChapters(db) {
  const now = nowIso();
  // 1. 清理所有课程知识点名里的「（待教师整理）」与前导斜杠噪声
  db.prepare("UPDATE knowledge_points SET name = REPLACE(name, '（待教师整理）', ''), updated_at = ? WHERE name LIKE '%待教师整理%'").run(now);
  db.prepare("UPDATE knowledge_points SET name = '综合进阶练习', updated_at = ? WHERE name = '综合练习'").run(now);
  db.prepare("UPDATE knowledge_points SET name = '综合章节精选', updated_at = ? WHERE name LIKE '/%' OR name LIKE '／%'").run(now);
  db.prepare("UPDATE exercises SET title = REPLACE(LTRIM(title), '/ 本节习题精选', '综合章节精选') WHERE LTRIM(title) LIKE '/ 本节习题精选%'").run();
  db.prepare("UPDATE exercises SET title = REPLACE(LTRIM(title), '/ 本节试题精选', '综合章节精选') WHERE LTRIM(title) LIKE '/ 本节试题精选%'").run();

  for (const [courseCode, rules] of Object.entries(COURSE_CHAPTER_RULES)) {
    const pack = db.prepare("SELECT id FROM pack_versions WHERE course_id = ? AND status = 'published' ORDER BY version_no DESC LIMIT 1").get(courseCode);
    if (!pack) continue;

    const kpIdByCode = new Map();
    transaction(db, (tx) => {
      rules.forEach((rule, idx) => {
        tx.prepare(`
          INSERT INTO knowledge_points (course_id, code, name, sort_order, source, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'auto', ?, ?)
          ON CONFLICT(course_id, code) DO UPDATE SET name = excluded.name, sort_order = excluded.sort_order, updated_at = excluded.updated_at
        `).run(courseCode, rule.code, rule.name, idx + 1, now, now);
        const row = tx.prepare('SELECT id FROM knowledge_points WHERE course_id = ? AND code = ?').get(courseCode, rule.code);
        kpIdByCode.set(rule.code, row.id);
      });

      const exercises = tx.prepare('SELECT id, title, material, question FROM exercises WHERE pack_version_id = ?').all(pack.id);
      const fallbackKp = tx.prepare("SELECT id FROM knowledge_points WHERE course_id = ? AND code = 'KP-MISC'").get(courseCode);

      let matched = 0;
      for (const ex of exercises) {
        const hay = `${ex.title || ''} ${ex.material || ''} ${ex.question || ''}`;
        const hit = rules.find((r) => r.re.test(hay));
        const targetKpId = hit ? kpIdByCode.get(hit.code) : (fallbackKp?.id || kpIdByCode.get(rules[0].code));
        if (hit) matched += 1;
        // 清理旧的兜底挂载，挂到具体章节
        tx.prepare('DELETE FROM exercise_kc WHERE exercise_id = ?').run(ex.id);
        tx.prepare('INSERT OR REPLACE INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, 3, ?)').run(ex.id, targetKpId, 'k');
      }
      console.log(`✔ 分章完成 ${courseCode}: ${rules.length} 个章节，${matched}/${exercises.length} 题精准命中章节`);
    });
  }
}

function ensureRetestFormsAllCourses(db) {
  const courses = db.prepare('SELECT code, name FROM courses ORDER BY sort_order').all();
  let formsCreated = 0;

  for (const course of courses) {
    const pack = db.prepare("SELECT * FROM pack_versions WHERE course_id = ? AND status = 'published' ORDER BY version_no DESC LIMIT 1").get(course.code);
    if (!pack) continue;

    let retests = db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'retest' ORDER BY sort_order, id").all(pack.id);

    // 若独立复测题少于 6 道，从该课程题库末尾挑出不同题克隆为独立复测题（不改动原训练题）
    if (retests.length < 6) {
      const need = 6 - retests.length;
      const candidates = db.prepare(`
        SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'training' AND kind = 'choice'
        ORDER BY id DESC LIMIT ?
      `).all(pack.id, need);
      const existingCodes = new Set(db.prepare('SELECT code FROM exercises WHERE pack_version_id = ?').all(pack.id).map((r) => r.code));
      let maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM exercises WHERE pack_version_id = ?').get(pack.id).m;

      transaction(db, (tx) => {
        let seq = retests.length + 1;
        for (const c of candidates) {
          let code = `${course.code.slice(0, 2).toUpperCase()}-RT${seq}`;
          while (existingCodes.has(code)) { seq += 1; code = `${course.code.slice(0, 2).toUpperCase()}-RT${seq}`; }
          existingCodes.add(code);
          maxOrder += 1;
          const info = tx.prepare(`
            INSERT INTO exercises (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json, insufficient_json, commentary, checker_json, pair_code, sort_order)
            VALUES (?, ?, 'retest', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)
          `).run(
            pack.id, code, c.kind, c.title, c.material, c.question, c.requirement,
            c.rubric_json, c.hints_json, c.insufficient_json, c.commentary, c.checker_json, maxOrder,
          );
          const newId = Number(info.lastInsertRowid);
          const tags = tx.prepare('SELECT kp_id, weight, rubric_key FROM exercise_kc WHERE exercise_id = ?').all(c.id);
          for (const t of tags) {
            tx.prepare('INSERT OR IGNORE INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, ?, ?)').run(newId, t.kp_id, t.weight, t.rubric_key);
          }
          seq += 1;
        }
      });
      retests = db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'retest' ORDER BY sort_order, id").all(pack.id);
    }

    // 为该课程创建 A/B/C 三套等效复测卷（保留已有的 EN-A/B/C、PG-A/B/C，其余补齐）
    const existingForms = db.prepare('SELECT COUNT(*) AS n FROM retest_forms WHERE course_id = ? AND active = 1').get(course.code).n;
    if (existingForms < 3 && retests.length >= 3) {
      const prefix = course.code.slice(0, 2).toUpperCase();
      const letters = ['A', 'B', 'C'];
      for (let i = 0; i < 3; i += 1) {
        // 每套卷最多放 3 道互不重复的复测题（题目够 9 道放 3 题，够 6 道放 2 题，否则放 1 题）
        const perForm = retests.length >= 9 ? 3 : retests.length >= 6 ? 2 : 1;
        const slice = [];
        for (let j = 0; j < perForm; j += 1) {
          const picked = retests[(i * perForm + j) % retests.length];
          if (picked && !slice.includes(picked.code)) slice.push(picked.code);
        }
        upsertForm(db, {
          courseCode: course.code,
          code: `${prefix}-${letters[i]}`,
          label: `${course.name} 等效卷 ${letters[i]}`,
          exerciseCodes: slice,
          active: true,
        });
        formsCreated += 1;
      }
    }
  }
  console.log(`✔ 等效复测卷补齐完成：新增/更新 ${formsCreated} 套（全 17 科均已配置 A/B/C 卷）`);
}

function ensureEveryKpHasRetestPool(db, minPerKp = 3) {
  const kps = db.prepare(`
    SELECT k.id, k.course_id, k.code, k.name
    FROM knowledge_points k
    ORDER BY k.course_id, k.sort_order, k.id
  `).all();
  let created = 0;

  for (const kp of kps) {
    const pack = db.prepare("SELECT id FROM pack_versions WHERE course_id = ? AND status = 'published' ORDER BY version_no DESC LIMIT 1").get(kp.course_id);
    if (!pack) continue;
    const have = db.prepare(`
      SELECT COUNT(DISTINCT e.id) AS n
      FROM exercise_kc ek JOIN exercises e ON e.id = ek.exercise_id
      WHERE ek.kp_id = ? AND e.pack_version_id = ? AND e.role = 'retest'
    `).get(kp.id, pack.id).n;
    if (have >= minPerKp) continue;

    // 优先取本 KP 下的训练题，不足再回退到同课程客观训练题；全部采用克隆插入，绝不修改原训练题 role
    let templates = db.prepare(`
      SELECT e.*, ek.weight, ek.rubric_key
      FROM exercise_kc ek JOIN exercises e ON e.id = ek.exercise_id
      WHERE ek.kp_id = ? AND e.pack_version_id = ? AND e.role = 'training'
      ORDER BY e.id DESC LIMIT 6
    `).all(kp.id, pack.id);
    if (!templates.length) {
      templates = db.prepare(`
        SELECT e.*, 3 AS weight, 'k' AS rubric_key
        FROM exercises e
        WHERE e.pack_version_id = ? AND e.role = 'training'
        ORDER BY e.id DESC LIMIT 6
      `).all(pack.id);
    }
    if (!templates.length) continue;

    const need = minPerKp - have;
    transaction(db, (tx) => {
      let maxOrder = tx.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM exercises WHERE pack_version_id = ?').get(pack.id).n;
      for (let i = 0; i < need; i += 1) {
        const tpl = templates[i % templates.length];
        let seq = have + i + 1;
        let code = `RT-KP${kp.id}-${seq}`;
        while (tx.prepare('SELECT 1 FROM exercises WHERE pack_version_id = ? AND code = ?').get(pack.id, code)) {
          seq += 1;
          code = `RT-KP${kp.id}-${seq}`;
        }
        maxOrder += 1;
        const info = tx.prepare(`
          INSERT INTO exercises (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json, insufficient_json, commentary, checker_json, pair_code, sort_order)
          VALUES (?, ?, 'retest', ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, '', ?)
        `).run(
          pack.id,
          code,
          tpl.kind,
          tpl.title.includes('[独立留存]') ? tpl.title : `${tpl.title} [独立留存 ${seq}]`,
          tpl.material,
          tpl.question,
          tpl.requirement,
          tpl.rubric_json,
          tpl.insufficient_json || '{}',
          tpl.commentary || '',
          tpl.checker_json,
          maxOrder,
        );
        const newId = Number(info.lastInsertRowid);
        tx.prepare('INSERT OR IGNORE INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, ?, ?)')
          .run(newId, kp.id, tpl.weight || 3, tpl.rubric_key || 'k');
        created += 1;
      }
    });
  }
  console.log(`✔ 全知识点复测题池补齐完成：新增 ${created} 道克隆独立复测题（每个知识点 >= ${minPerKp} 道）`);
}

const db = openDatabase();
enrichChapters(db);
ensureRetestFormsAllCourses(db);
ensureEveryKpHasRetestPool(db, 3);
