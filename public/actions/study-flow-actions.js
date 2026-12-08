import { state, api, toast, clearDraft } from '../lib/core.js';
import { burstSparkles } from '../lib/motion.js';

let examTick = null;

export function stopExamTimer() {
  if (examTick) {
    clearInterval(examTick);
    examTick = null;
  }
}

export function examAnswers(drafts) {
  return Object.entries(drafts || {}).map(([exerciseId, body]) => ({ exerciseId: Number(exerciseId), body }));
}

export function startExamTimer({ render, withBusy, loadProgress, loadReviewQueue, loadWeeklyReport }) {
  stopExamTimer();
  examTick = setInterval(() => {
    const ex = state.examSession;
    if (!ex || ex.result || state.nav !== 'courses' || state.subview !== 'exam') {
      stopExamTimer();
      return;
    }
    ex.timerLeftSec = Math.max(0, Math.ceil((ex.deadline - performance.now()) / 1000));
    const el = document.getElementById('exam-timer');
    if (el) {
      const m = String(Math.floor(ex.timerLeftSec / 60)).padStart(2, '0');
      const s = String(ex.timerLeftSec % 60).padStart(2, '0');
      el.textContent = `${m}:${s}`;
    }
    if (ex.timerLeftSec === 0 && !state.pending) {
      stopExamTimer();
      render();
      void submitExam(null, { render, withBusy, loadProgress, loadReviewQueue, loadWeeklyReport });
    }
  }, 250);
}

export async function submitExam(button, { render, withBusy, loadProgress, loadReviewQueue, loadWeeklyReport }) {
  const exam = state.examSession;
  if (!exam || exam.result || state.pending) return;
  const expired = performance.now() >= exam.deadline;
  const answered = Object.values(exam.drafts || {}).filter((body) => String(body || '').trim()).length;
  if (!expired && answered < exam.items.length && !window.confirm(`还有 ${exam.items.length - answered} 题未作答，确认交卷吗？`)) return;
  await withBusy(button, async () => {
    const result = await api('/api/student/exam', {
      method: 'POST',
      body: { examId: exam.id, ...(expired ? {} : { answers: examAnswers(exam.drafts) }) },
    });
    exam.result = result;
    if (state.examSession !== exam) return;
    stopExamTimer();
    render();
    await Promise.allSettled([
      loadProgress(),
      loadReviewQueue(),
      loadWeeklyReport(),
      api('/api/student/bootstrap').then((data) => {
        if (data.courses) state.courses = data.courses;
      }),
    ]);
  });
}

export async function resumeExamSession(courseCode, deps) {
  if (!courseCode || !state.learner?.consentShare) return;
  const data = await api('/api/student/exam/start', {
    method: 'POST', body: { course: courseCode, count: 10, restart: false },
  });
  state.course = courseCode;
  state.nav = 'courses';
  state.subview = 'exam';
  state.examSession = {
    id: data.examId,
    course: courseCode,
    items: data.items || [],
    deadline: performance.now() + data.remainingMs,
    timerLeftSec: Math.ceil(data.remainingMs / 1000),
    drafts: data.drafts,
    pendingDrafts: {},
    result: data.result,
  };
  if (!data.result) startExamTimer(deps);
}

export async function saveExamDrafts(exam) {
  if (exam.saving || exam.result || performance.now() >= exam.deadline) return;
  exam.saving = true;
  const updates = exam.pendingDrafts;
  exam.pendingDrafts = {};
  try {
    await api('/api/student/exam', { method: 'PATCH', body: { examId: exam.id, answers: examAnswers(updates) } });
  } catch (error) {
    exam.pendingDrafts = { ...updates, ...exam.pendingDrafts };
    if (!exam.result && error.code !== 'exam_closed') toast('作答暂未保存。请保持页面打开，或直接交卷保存。', 'error');
    return;
  } finally {
    exam.saving = false;
  }
  if (Object.keys(exam.pendingDrafts).length) void saveExamDrafts(exam);
}

export async function ensureAskCourseKps(courseId) {
  if (!courseId) return;
  state.askCourseKps = state.askCourseKps || {};
  if (Array.isArray(state.askCourseKps[courseId])) return;
  try {
    const diag = await api(`/api/student/ai-teacher/diagnostic?course=${encodeURIComponent(courseId)}`);
    state.askCourseKps[courseId] = diag.kps || [];
  } catch {
    state.askCourseKps[courseId] = [];
  }
}

export async function handleStudyFlowAction(action, el, deps) {
  const {
    render,
    withBusy,
    openExercise,
    loadProgress,
    loadReviewQueue,
    loadRetest,
    loadCustomQuestions,
    loadWeeklyReport,
    loadMasteryOverview,
    loadMasteryDetail,
  } = deps;

  if (action === 'exam-jump') {
    const idx = Number(el.dataset.idx);
    const exam = state.examSession;
    if (exam && Number.isFinite(idx)) exam.activeIdx = idx;
    const card = document.getElementById(`exam-q-${idx}`);
    card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const focusable = card?.querySelector('input[type="text"], input[type="radio"]:checked, input[type="radio"]');
    focusable?.focus?.({ preventScroll: true });
    return true;
  }
  if (action === 'exam-next-pending') {
    const exam = state.examSession;
    if (!exam || !Array.isArray(exam.items) || !exam.items.length) return true;
    const n = exam.items.length;
    const start = ((Number.isFinite(exam.activeIdx) ? exam.activeIdx : -1) + 1) % n;
    let targetIdx = -1;
    for (let step = 0; step < n; step += 1) {
      const idx = (start + step) % n;
      const item = exam.items[idx];
      const unanswered = !String(exam.drafts?.[item.id] || '').trim();
      const flagged = Boolean(exam.flagged?.[item.id]);
      if (unanswered || flagged) { targetIdx = idx; break; }
    }
    if (targetIdx < 0) {
      toast('全部题目均已作答且无待回看标记，可直接交卷');
      return true;
    }
    exam.activeIdx = targetIdx;
    const card = document.getElementById(`exam-q-${targetIdx}`);
    card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const focusable = card?.querySelector('input[type="text"], input[type="radio"]:checked, input[type="radio"]');
    focusable?.focus?.({ preventScroll: true });
    return true;
  }
  if (action === 'exam-flag') {
    const exam = state.examSession;
    const id = el.dataset.id;
    if (exam && id) {
      exam.flagged = exam.flagged || {};
      exam.flagged[id] = !exam.flagged[id];
      render();
    }
    return true;
  }
  if (action === 'start-exam') {
    const courseCode = el.dataset.course || state.course;
    if (!courseCode) return true;
    await withBusy(el, async () => {
      if (!state.learner.consentShare) {
        const accepted = window.confirm('同意后，系统会保存匿名作答、自测成绩、订正与复测记录，用于生成掌握度、错题复习和周报。你可以在「隐私与同意」中撤回、导出或删除记录。是否同意保存学习记录并开始自测？');
        if (!accepted) return;
        const saved = await api('/api/student/consent', {
          method: 'POST', body: { share: true, textVersion: state.consentTextVersion || undefined },
        });
        state.learner = saved.learner;
      }
      const data = await api('/api/student/exam/start', {
        method: 'POST', body: { course: courseCode, count: 10, restart: el.dataset.restart === '1' },
      });
      state.course = courseCode;
      state.nav = 'courses';
      state.subview = 'exam';
      state.examSession = {
        id: data.examId,
        course: courseCode,
        items: data.items || [],
        deadline: performance.now() + data.remainingMs,
        timerLeftSec: Math.ceil(data.remainingMs / 1000),
        drafts: data.drafts,
        pendingDrafts: {},
        result: data.result,
      };
      if (!data.result) startExamTimer({ render, withBusy, loadProgress, loadReviewQueue, loadWeeklyReport });
      render();
    });
    return true;
  }
  if (action === 'submit-exam') {
    await submitExam(el, { render, withBusy, loadProgress, loadReviewQueue, loadWeeklyReport });
    return true;
  }
  if (action === 'open-retest-course') {
    stopExamTimer();
    state.nav = 'retest';
    state.railOpen = false;
    state.focusMode = false;
    await loadRetest(el.dataset.course);
    render();
    return true;
  }
  if (action === 'appeal-retest') {
    const reason = window.prompt('请简要说明你认为判分需要 AI 重新核对的理由（至少 4 个字）：');
    if (!reason || reason.trim().length < 4) { toast('已取消或理由过短'); return true; }
    await withBusy(el, async () => {
      const data = await api(`/api/student/retest/${el.dataset.id}/appeal`, { method: 'POST', body: { reason: reason.trim() } });
      toast(data.message || 'AI 复议已完成');
      await Promise.allSettled([
        loadRetest(state.retestCourse),
        loadProgress(),
        loadMasteryOverview?.(),
        loadMasteryDetail?.(),
        loadWeeklyReport?.(),
      ]);
      render();
    });
    return true;
  }
  if (action === 'copy-retest-md') {
    const r = state.retest;
    const items = Array.isArray(r?.existingItems) && r.existingItems.length
      ? r.existingItems
      : (r?.existing ? [{ id: r.existing.id, code: '', title: '独立复测', body: r.existing.body, createdAt: r.existing.createdAt, late: r.existing.late, verdict: r.existing.verdict || 'pending', criteria: [], evidence: '' }] : []);
    if (!items.length) { toast('当前课程暂无可导出的复测记录', 'error'); return true; }
    const courseName = (state.courses || []).find((c) => c.code === state.retestCourse)?.name || state.retestCourse || '';
    const verdictLabel = (v) => (v === 'pass' ? '已达标' : v === 'fail' ? '未达标' : '待评阅');
    const lines = [
      `# 48 小时独立复测成绩单 · ${courseName}`,
      '',
      `> 匿名编号：${state.learner?.code || ''} · 导出时间：${new Date().toLocaleString()} · 累计锁定：${items.length} 题`,
      '',
    ];
    for (const [idx, it] of items.entries()) {
      lines.push(`## ${idx + 1}. ${it.code ? `${it.code} ` : ''}${it.title || '独立复测题'}（${verdictLabel(it.verdict)}${it.late ? ' · 迟测' : ' · 按时'}）`);
      lines.push(`- 提交时间：${it.createdAt || ''}`);
      lines.push(`- 我的独立作答：${String(it.body || '').replace(/\r?\n/g, ' / ')}`);
      if (Array.isArray(it.criteria) && it.criteria.length) {
        lines.push(`- 分项达标：${it.criteria.map((c) => `${c.passed === true ? '✓' : c.passed === false ? '✕' : '·'} ${c.label}`).join('；')}`);
      }
      if (it.evidence) lines.push(`- 评分依据：${it.evidence}`);
      lines.push('');
    }
    const md = lines.join('\n');
    try {
      await navigator.clipboard.writeText(md);
      toast('复测成绩单 Markdown 已复制到剪贴板');
    } catch {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `learning-coach-retest-${state.retestCourse || 'report'}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      toast('已导出复测成绩单 Markdown');
    }
    return true;
  }
  if (action === 'submit-retest') {
    const cards = [...document.querySelectorAll('.retest-item-card')];
    const isMulti = cards.length > 1;
    let payload = null;
    if (isMulti) {
      const answers = [];
      for (let i = 0; i < cards.length; i += 1) {
        const card = cards[i];
        const exId = Number(card.dataset.retestExId);
        const isChoice = card.dataset.retestChoice === '1';
        const body = isChoice
          ? (card.querySelector(`input[name="retest-choice-${exId}"]:checked`)?.value || '')
          : (document.getElementById(`retest-body-${exId}`)?.value || '');
        const explanation = document.getElementById(`retest-exp-${exId}`)?.value || '';
        if (!body.trim()) { toast(`请先完成第 ${i + 1} 题`, 'error'); return true; }
        answers.push({ exerciseId: exId, body, explanation });
      }
      payload = { course: state.retestCourse, answers };
    } else {
      const isChoice = Array.isArray(state.retest?.exercise?.options) && state.retest.exercise.options.length > 0;
      const body = isChoice
        ? (document.querySelector('input[name="retest-choice"]:checked')?.value || '')
        : (document.getElementById('retest-body')?.value || '');
      const explanation = document.getElementById('retest-explanation')?.value || '';
      if (!body.trim()) { toast(isChoice ? '请先选一项' : '请先写下复测作答', 'error'); return true; }
      payload = { course: state.retestCourse, body, explanation };
    }
    await withBusy(el, async () => {
      if (!state.learner.consentShare) {
        const share = document.getElementById('retest-consent-share')?.checked;
        const model = document.getElementById('retest-consent-model')?.checked;
        if (!share) { toast('请先勾选同意把复测作答计入试点记录', 'error'); return; }
        await api('/api/student/consent', { method: 'POST', body: { share: true, model: Boolean(model) } });
        state.learner.consentShare = true;
        state.learner.consentModel = Boolean(model);
      }
      const data = await api('/api/student/retest', { method: 'POST', body: payload });
      toast(data.message);
      await Promise.allSettled([
        loadRetest(state.retestCourse),
        loadProgress(),
        loadMasteryOverview?.(),
        loadMasteryDetail?.(),
        loadWeeklyReport?.(),
      ]);
      render();
    });
    return true;
  }
  if (action === 'start-review') {
    await withBusy(el, async () => {
      const data = await api(`/api/student/review/${el.dataset.id}/start`, { method: 'POST', body: {} });
      const item = [...(state.reviewQueue?.due || []), ...(state.reviewQueue?.upcoming || [])].find((row) => row.id === Number(el.dataset.id));
      const courseCode = item?.courseId || state.reviewQueue?.due?.[0]?.courseId || state.course;
      const list = await api(`/api/student/exercises?course=${encodeURIComponent(courseCode)}`);
      state.course = courseCode;
      state.exercises = list.exercises;
      state.books = list.books || [];
      state.retest = null;
      state.reviewItemId = Number(el.dataset.id);
      state.reviewExerciseTitle = item?.kpName || '';
      await openExercise(data.exercise.id);
      toast(`开始复习：${item?.kpName || '这个知识点'}`);
    });
    return true;
  }
  if (action === 'resume-review') {
    await withBusy(el, async () => {
      await api(`/api/student/review/${el.dataset.id}/pause`, { method: 'POST', body: { paused: false } });
      await loadReviewQueue();
      render();
      toast('已恢复复习');
    });
    return true;
  }
  if (action === 'ask-new') {
    state.activeCustomId = null;
    render();
    return true;
  }
  if (action === 'ask-open') {
    const id = Number(el.dataset.id);
    state.activeCustomId = id;
    const active = (state.customQuestions || []).find((i) => i.id === id);
    if (active?.courseId && !active.resolved) await ensureAskCourseKps(active.courseId);
    render();
    return true;
  }
  if (action === 'ask-create') {
    const prompt = document.getElementById('ask-prompt')?.value.trim() || '';
    const firstTry = document.getElementById('ask-first-try')?.value.trim() || '';
    const courseId = document.getElementById('ask-course')?.value || '';
    if (prompt.length < 5) { toast('请先粘贴完整题目内容', 'error'); return true; }
    if (firstTry.length < 2) { toast('请先写下你的初步思路或卡点', 'error'); return true; }
    await withBusy(el, async () => {
      if (!state.learner?.consentShare) {
        const agreed = document.getElementById('ask-consent-share')?.checked;
        if (!agreed) { toast('请先勾选同意保存自带题与引导记录', 'error'); return; }
        const saved = await api('/api/student/consent', {
          method: 'POST', body: { share: true, textVersion: state.consentTextVersion || undefined },
        });
        state.learner = saved.learner;
      }
      const res = await api('/api/student/custom-questions', { method: 'POST', body: { prompt, firstTry, courseId } });
      clearDraft('ask:prompt');
      clearDraft('ask:firstTry');
      clearDraft('ask:course');
      await loadCustomQuestions();
      state.activeCustomId = res.item.id;
      if (courseId) await ensureAskCourseKps(courseId);
      toast('AI 老师已给出第一步引导');
      render();
    });
    return true;
  }
  if (action === 'ask-send') {
    const text = document.getElementById('ask-reply')?.value.trim() || '';
    if (!text) { toast('请先写下你的回复', 'error'); return true; }
    await withBusy(el, async () => {
      await api(`/api/student/custom-questions/${el.dataset.id}/message`, { method: 'POST', body: { text } });
      clearDraft(`ask-reply:${el.dataset.id}`);
      await loadCustomQuestions();
      render();
    });
    return true;
  }
  if (action === 'ask-resolve') {
    const correction = document.getElementById('ask-correction')?.value.trim() || '';
    if (!correction) { toast('请写下你最终想通的解法或总结', 'error'); return true; }
    const kpVal = document.getElementById('ask-resolve-kp')?.value || '';
    const kpId = kpVal ? Number(kpVal) : null;
    const addToReview = Boolean(document.getElementById('ask-add-review')?.checked);
    await withBusy(el, async () => {
      const res = await api(`/api/student/custom-questions/${el.dataset.id}/resolve`, {
        method: 'POST',
        body: { correction, ...(kpId ? { kpId, addToReview } : {}) },
      });
      clearDraft(`ask-corr:${el.dataset.id}`);
      await loadCustomQuestions();
      if (res.reviewQueued) {
        await loadReviewQueue();
        toast('太棒了！已归档并加入间隔复习队列');
      } else {
        toast('太棒了！已归档为已独立解决');
      }
      render();
      burstSparkles(el);
    });
    return true;
  }
  if (action === 'ask-delete') {
    const id = Number(el.dataset.id);
    if (!id) return true;
    if (!window.confirm('确认删除这道自带题目与引导记录吗？此操作不可撤销。')) return true;
    await withBusy(el, async () => {
      await api(`/api/student/custom-questions/${id}`, { method: 'DELETE' });
      if (state.activeCustomId === id) state.activeCustomId = null;
      await loadCustomQuestions();
      toast('已删除自带题目');
      render();
    });
    return true;
  }
  if (action === 'ask-export-md') {
    const id = Number(el.dataset.id);
    const item = (state.customQuestions || []).find((i) => i.id === id);
    if (!item) return true;
    const lines = [
      `# 自带题目复盘笔记（#${item.id}）`,
      '',
      `> 状态：${item.resolved ? '已独立解决' : '陪练中'}${item.kpName ? ` · 考点：${item.kpName}` : ''} · 导出时间：${new Date().toLocaleString()}`,
      '',
      '## 原题内容',
      '',
      item.prompt || '',
      '',
      '## 我的初步尝试',
      '',
      item.firstTry || '',
      '',
      '## AI 老师苏格拉底引导',
      '',
    ];
    for (const [idx, t] of (item.turns || []).entries()) {
      lines.push(`### 第 ${idx + 1} 轮`);
      if (t.studentText) lines.push(`- **我的回复**：${t.studentText}`);
      if (t.observation) lines.push(`- **定位反馈**：${t.observation}`);
      if (t.question) lines.push(`- **关键追问**：${t.question}`);
      lines.push('');
    }
    if (item.correction) {
      lines.push('## 我最终想通的解答', '', item.correction, '');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `learning-coach-ask-${item.id}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast('已导出自带题复盘 Markdown');
    return true;
  }
  if (action === 'drill-error-tag') {
    const tagFilter = state.progressTagFilter || 'all';
    const courseFilter = state.progressCourseFilter || 'all';
    const tagNames = {
      mistakes: '错题与待巩固',
      overconfident: '笃定却答错',
      scope_missed: '审题漏限定词',
      concept_confused: '概念公式记混',
      boundary_missed: '临界值漏检',
      calc_typo: '计算或拼写笔误',
    };
    const matchedCourses = (state.progress || [])
      .filter((c) => courseFilter === 'all' || c.code === courseFilter)
      .map((c) => ({
        ...c,
        items: (c.items || []).filter((item) => {
          if (tagFilter === 'all') return true;
          if (tagFilter === 'mistakes') return Boolean(item.errorTag) || item.first?.verdict === 'deny' || item.corrections > 0;
          if (tagFilter === 'overconfident') return item.first?.confidence === 'sure' && item.first?.verdict === 'deny';
          return item.errorTag === tagFilter;
        }),
      }))
      .filter((c) => c.items.length > 0);
    if (!matchedCourses.length) { toast('当前错因筛选下暂无可连练的题目', 'error'); return true; }
    await withBusy(el, async () => {
      const items = [];
      const seen = new Set();
      const label = tagNames[tagFilter] || '错因专项';
      for (const c of matchedCourses) {
        if (items.length >= 5) break;
        const list = await api(`/api/student/exercises?course=${encodeURIComponent(c.code)}`).catch(() => null);
        const courseEx = list?.exercises || [];
        const mistakeIds = new Set(c.items.map((it) => it.exerciseId).filter(Boolean));
        const mistakeCodes = new Set(c.items.map((it) => it.code).filter(Boolean));
        const targetKpIds = new Set();
        for (const ex of courseEx) {
          if (mistakeIds.has(ex.id) || mistakeCodes.has(ex.code)) {
            for (const kpId of (ex.kpIds || [])) {
              if (Number(kpId)) targetKpIds.add(Number(kpId));
            }
            for (const kp of (ex.kps || [])) {
              if (kp?.id) targetKpIds.add(Number(kp.id));
            }
          }
        }
        // 优先挑选同知识点下尚未作答的新训练题
        if (targetKpIds.size) {
          for (const ex of courseEx) {
            if (items.length >= 5) break;
            if (ex.attempted || seen.has(ex.id)) continue;
            const exKpIds = Array.isArray(ex.kpIds) ? ex.kpIds.map(Number) : (ex.kps || []).map((k) => Number(k?.id));
            if (exKpIds.some((id) => targetKpIds.has(id))) {
              seen.add(ex.id);
              items.push({ exerciseId: ex.id, courseCode: c.code, tag: `${label} · 同考点新题`, reviewItemId: null });
            }
          }
        }
        // 不足 5 题时用筛选命中的原错题补齐复盘
        for (const it of c.items) {
          if (items.length >= 5) break;
          if (!it.exerciseId || seen.has(it.exerciseId)) continue;
          seen.add(it.exerciseId);
          items.push({ exerciseId: it.exerciseId, courseCode: c.code, tag: `${label} · 错题复盘`, reviewItemId: null });
        }
      }
      if (!items.length) { toast('暂时没有可编排的专项连练题目', 'error'); return; }
      state.dailyMix = { items, index: 0 };
      const first = items[0];
      state.course = first.courseCode;
      state.reviewItemId = null;
      state.reviewExerciseTitle = null;
      const list = await api(`/api/student/exercises?course=${encodeURIComponent(first.courseCode)}`).catch(() => null);
      if (list) { state.exercises = list.exercises || []; state.books = list.books || []; }
      await openExercise(first.exerciseId);
      toast(`已开启「${label}」专项突破连练（共 ${items.length} 题）`);
    });
    return true;
  }
  if (action === 'practice-exam-mistakes') {
    const exam = state.examSession;
    const mistakes = (exam?.result?.results || []).filter((it) => it.verdict !== 'accept');
    if (!mistakes.length) { toast('本轮自测没有需要订正的错题'); return true; }
    await withBusy(el, async () => {
      const courseCode = exam.course;
      const items = mistakes.map((m) => ({
        exerciseId: m.exerciseId,
        courseCode,
        tag: m.verdict === 'unanswered' ? `自测未答 · ${m.code}` : `自测错题订正 · ${m.code}`,
        reviewItemId: null,
      }));
      state.dailyMix = { items, index: 0 };
      state.course = courseCode;
      state.reviewItemId = null;
      state.reviewExerciseTitle = null;
      const list = await api(`/api/student/exercises?course=${encodeURIComponent(courseCode)}`).catch(() => null);
      if (list) { state.exercises = list.exercises || []; state.books = list.books || []; }
      await openExercise(items[0].exerciseId);
      toast(`已开启自测错题连练（共 ${items.length} 题）`);
    });
    return true;
  }
  if (action === 'start-daily-mix') {
    await withBusy(el, async () => {
      const items = [];
      const seen = new Set();
      // 1. 优先编排 1 道到期复习题
      const dueItem = state.reviewQueue?.due?.[0];
      if (dueItem) {
        try {
          const started = await api(`/api/student/review/${dueItem.id}/start`, { method: 'POST', body: {} });
          if (started.exercise?.id) {
            seen.add(started.exercise.id);
            items.push({ exerciseId: started.exercise.id, courseCode: dueItem.courseId, tag: `到期复习 · ${dueItem.kpName}`, reviewItemId: dueItem.id });
          }
        } catch { /* 跳过无可用新题的复习项 */ }
      }
      // 2. 编排掌握度推荐薄弱题
      const rec = state.masteryDetail?.recommend;
      if (rec?.exerciseId && !seen.has(rec.exerciseId) && items.length < 3) {
        seen.add(rec.exerciseId);
        items.push({ exerciseId: rec.exerciseId, courseCode: state.masteryCourse || state.courses[0]?.code, tag: `薄弱考点 · ${rec.kpName}` });
      }
      // 3. 从活跃已发布课程补齐至 3 道未做新题
      const activeCourses = (state.courses || []).filter((c) => c.pack && c.pack.status === 'published' && c.trainingCount > 0);
      for (const c of activeCourses) {
        if (items.length >= 3) break;
        const list = await api(`/api/student/exercises?course=${encodeURIComponent(c.code)}`).catch(() => null);
        for (const ex of (list?.exercises || []).filter((e) => !e.attempted)) {
          if (seen.has(ex.id)) continue;
          seen.add(ex.id);
          items.push({ exerciseId: ex.id, courseCode: c.code, tag: `新题探索 · ${c.name}` });
          if (items.length >= 3) break;
        }
      }
      if (!items.length) { toast('暂时没有可编排的新题，去探索课程挑一题吧'); return; }
      state.dailyMix = { items, index: 0 };
      const first = items[0];
      state.course = first.courseCode;
      state.reviewItemId = first.reviewItemId || null;
      const list = await api(`/api/student/exercises?course=${encodeURIComponent(first.courseCode)}`).catch(() => null);
      if (list) { state.exercises = list.exercises || []; state.books = list.books || []; }
      await openExercise(first.exerciseId);
      toast(`已开启今日 ${items.length} 题智能连练`);
    });
    return true;
  }
  if (action === 'next-daily-mix') {
    const mix = state.dailyMix;
    if (!mix || mix.index + 1 >= mix.items.length) {
      state.dailyMix = null;
      state.reviewItemId = null;
      state.reviewExerciseTitle = null;
      toast('恭喜完成本轮今日智能连练！');
      burstSparkles(el);
      render();
      return true;
    }
    await withBusy(el, async () => {
      mix.index += 1;
      const next = mix.items[mix.index];
      state.course = next.courseCode;
      state.reviewItemId = next.reviewItemId || null;
      state.reviewExerciseTitle = next.reviewItemId ? (next.tag || '') : null;
      const list = await api(`/api/student/exercises?course=${encodeURIComponent(next.courseCode)}`).catch(() => null);
      if (list) { state.exercises = list.exercises || []; state.books = list.books || []; }
      await openExercise(next.exerciseId);
    });
    return true;
  }
  if (action === 'exit-daily-mix') {
    state.dailyMix = null;
    state.reviewItemId = null;
    state.reviewExerciseTitle = null;
    toast('已退出智能连练');
    render();
    return true;
  }
  return false;
}
