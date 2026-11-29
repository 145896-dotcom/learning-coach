// 创建两门试点课的等效复测卷：npm run seed-retest-forms
// 前置：新版本已发布，且题包里已有 EN-R1/R2/R3、PG-R1/R2/R3。

import { openDatabase } from '../db.mjs';
import { upsertForm, listForms } from '../domain/retest-forms.mjs';

const db = openDatabase();
const plans = {
  english: [
    ['EN-A', '等效复测卷 A（周末提早开门）', ['EN-R1']],
    ['EN-B', '等效复测卷 B（24 小时自习室）', ['EN-R2']],
    ['EN-C', '等效复测卷 C（笔记本电脑借阅）', ['EN-R3']],
  ],
  programming: [
    ['PG-A', '等效复测卷 A（库存不超过 3 件）', ['PG-R1']],
    ['PG-B', '等效复测卷 B（年龄不小于 18 岁）', ['PG-R2']],
    ['PG-C', '等效复测卷 C（分数不低于 60 分）', ['PG-R3']],
  ],
};

for (const [courseCode, forms] of Object.entries(plans)) {
  for (const [code, label, exerciseCodes] of forms) {
    try {
      upsertForm(db, { courseCode, code, label, exerciseCodes });
      console.log(`[${courseCode}] ${code} 就绪（${exerciseCodes.join('、')}）`);
    } catch (error) {
      console.error(`[${courseCode}] ${code} 失败：${error.message}`);
    }
  }
  const listed = listForms(db, courseCode);
  console.log(`[${courseCode}] 当前 ${listed.length} 套卷：${listed.map((form) => form.code).join(' / ')}`);
}
db.close();
