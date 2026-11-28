// 40 份开发验证样例（每科 20 份：8 正确 / 8 典型错误 / 4 信息不足）。
// 这些样例由开发阶段编写，仅用于跑通核验流程；正式发布前必须由任课教师逐条复核并签认。

const EN = (code, type, body, note) => ({
  code,
  expectedType: type,
  exerciseCode: 'EN-T1',
  materialRef: 'EN-T1@v1',
  body,
  note,
});

const PG = (code, type, body, note) => ({
  code,
  expectedType: type,
  exerciseCode: 'PG-T4',
  materialRef: 'PG-T4@v1',
  body,
  note,
});

export const SAMPLES = {
  english: [
    EN('E-Q01', 'correct', 'Twelve of the 20 students we surveyed wanted longer evening hours, so I suggest keeping the library open later on weekdays.', '数据 + 建议 + 范围都齐'),
    EN('E-Q02', 'correct', 'I recommend that the library stay open until 22:00, because 12 of the 20 surveyed students asked for longer evening hours.', '建议在前，数据在后'),
    EN('E-Q03', 'correct', 'Twelve of the twenty students we surveyed want longer evening hours; I suggest opening the reading room until 22:00.', '数字写成英文'),
    EN('E-Q04', 'correct', 'I recommend extending evening hours, since 12 of the 20 surveyed students asked for it.', '简洁但三项齐'),
    EN('E-Q05', 'correct', 'Because 12 out of 20 students wanted longer evening hours, the library should close later on weekdays.', '因果句式'),
    EN('E-Q06', 'correct', 'Our survey of 20 students showed that 12 wanted longer evening hours, so I suggest opening until 22:00 on weekdays.', '复述调查'),
    EN('E-Q07', 'correct', 'Twelve students out of the 20 we surveyed support longer evening hours; I hope the library can stay open later.', 'hope 提出建议'),
    EN('E-Q08', 'correct', 'I would like to suggest longer evening hours: 12 of the 20 students we surveyed asked for them.', '建议 + 冒号数据'),
    EN('E-Q09', 'typical_error', 'Everyone needs the library to stay open all night.', '学生原句：范围与时长双重超范围'),
    EN('E-Q10', 'typical_error', 'All students want the library to stay open all night.', 'all students + all night'),
    EN('E-Q11', 'typical_error', 'Every student should be able to use the library 24 hours a day.', 'every student + 24 hours'),
    EN('E-Q12', 'typical_error', 'The library must stay open all night for everyone.', 'all night + everyone'),
    EN('E-Q13', 'typical_error', 'Everybody needs the library, so it should open 24 hours.', 'everybody + 24 hours'),
    EN('E-Q14', 'typical_error', 'The library should always stay open late for all students.', 'always + all students'),
    EN('E-Q15', 'typical_error', 'Nobody wants the library to close early.', 'nobody 否定全体'),
    EN('E-Q16', 'typical_error', 'We must keep the library open all night.', 'all night 超出问卷范围'),
    EN('E-Q17', 'insufficient', 'The library closes at 21:00.', '只有事实，没有建议'),
    EN('E-Q18', 'insufficient', 'Twelve of the 20 students answered yes.', '只有数据，没有建议'),
    EN('E-Q19', 'insufficient', 'Library hours.', '短语，信息不足'),
    EN('E-Q20', 'insufficient', 'I am not sure what to write.', '学生明确表示不知道'),
  ],
  programming: [
    PG('P-Q09', 'typical_error', 'score > 60', '临界值 60 被漏掉'),
    PG('P-Q10', 'typical_error', 'score >= 61', '把 60 排除'),
    PG('P-Q11', 'typical_error', 'score < 60', '方向写反'),
    PG('P-Q12', 'typical_error', 'score == 60', '只收 60，漏掉 61'),
    PG('P-Q13', 'typical_error', 'score <= 60', '把 59 也收进来'),
    PG('P-Q14', 'typical_error', 'score > 61', '两个及格值都被排除'),
    PG('P-Q15', 'typical_error', 'score >= 60 and score < 0', '条件互相矛盾'),
    PG('P-Q16', 'typical_error', 'score > 59 and score < 61', '只收 60，漏掉 61'),
    PG('P-Q17', 'insufficient', 'score', '只有字段名'),
    PG('P-Q18', 'insufficient', '> 60', '缺少左侧字段'),
    PG('P-Q19', 'insufficient', 'score >= ', '缺少右侧数字'),
    PG('P-Q20', 'insufficient', '+ 1', '符号不在允许范围'),
  ],
};

// 正确样例单独追加，保证 8 份且顺序稳定
SAMPLES.programming.unshift(
  PG('P-Q01', 'correct', 'score >= 60', '标准写法'),
  PG('P-Q02', 'correct', '60 <= score', '把数字写在左边'),
  PG('P-Q03', 'correct', 'score > 59', '等价写法'),
  PG('P-Q04', 'correct', 'not score < 60', '取反写法'),
  PG('P-Q05', 'correct', 'score >= 60.0', '带小数，等价'),
  PG('P-Q06', 'correct', 'score >= 60 and score <= 100', '加上上界，仍然覆盖全部用例'),
  PG('P-Q07', 'correct', '(score >= 60)', '括号包住单个条件'),
  PG('P-Q08', 'correct', 'not (score < 60)', '括号 + 取反'),
);
