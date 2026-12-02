import { state, PAGE_SIZE, ICONS, api, esc, richText, toast, setRenderHook, setDraft, clearDraft, clearAllDrafts } from './lib/core.js';
import { themeToggleButton } from './lib/theme.js';
import { mountHeroWaveCanvas, stopHeroWaveCanvas, animateTelemetry, burstSparkles, runWithViewTransition } from './lib/motion.js';
import { openLabFromTrigger, mountLabCanvas, stopLabCanvas } from './lib/interactive-lab.js';
import { renderTodayView } from './views/today.js';
import { renderCourseGrid, renderCourseCards, renderExerciseList, renderExerciseItems, filteredExercises, renderExercise, renderAttempt, renderGuideModal, renderExamView } from './views/courses.js';
import {
  renderLibraryView, renderBookModal, renderAllNotesItems, loadLibrary, loadShelf, loadAllBookNotes,
  openBook, closeBook, setShelfStatus, setShelfProgress, removeFromShelf,
  borrowBook, returnBook, addBookNote, deleteBookNote, refreshLibraryResults,
} from './views/library.js';
import { renderProgressView, renderMasteryView } from './views/mastery.js';
import {
  renderRetestView, renderFavoritesView, renderReviewView, renderNotificationsView, renderPrivacyView,
} from './views/review.js';
import { renderAiConfigView } from './views/ai-config.js';
import { renderAskView } from './views/ask.js';

const root = document.getElementById('root');

/* ---------------- 数据加载 ---------------- */

async function loadFavorites() {
  try { state.favorites = (await api('/api/student/favorites')).favorites || []; } catch { state.favorites = []; }
}

async function loadProgress() {
  try {
    const data = await api('/api/student/progress');
    state.progress = data.courses || [];
    state.activity = data.activity || [];
    state.streakDays = data.streakDays || 0;
  } catch {
    state.progress = [];
    state.activity = [];
    state.streakDays = 0;
  }
}

async function loadPrivacy() {
  try { state.privacy = await api('/api/student/consent-state'); } catch { state.privacy = null; }
}

async function loadReviewQueue() {
  try { state.reviewQueue = await api('/api/student/review'); } catch { state.reviewQueue = null; }
}

async function loadNotifications() {
  try { state.notifications = await api('/api/student/notifications'); } catch { state.notifications = null; }
}

async function loadMasteryOverview() {
  try {
    const data = await api('/api/student/mastery');
    state.masteryOverview = data.courses || [];
    if (!state.masteryCourse) {
      const preferred = state.learner?.participant?.courseId
        || state.masteryOverview.find((c) => c.evidenceCount > 0)?.code
        || state.masteryOverview.find((c) => c.configured)?.code
        || state.courses[0]?.code || '';
      state.masteryCourse = preferred;
    }
  } catch { state.masteryOverview = []; }
}

async function loadMasteryDetail(courseCode) {
  const target = courseCode || state.masteryCourse;
  if (!target) { state.masteryDetail = null; return; }
  state.masteryCourse = target;
  try { state.masteryDetail = await api(`/api/student/mastery?course=${encodeURIComponent(target)}`); }
  catch { state.masteryDetail = null; }
}

async function loadRetest(courseCode) {
  const target = courseCode || state.retestCourse || state.learner?.participant?.courseId || state.courses[0]?.code || 'english';
  state.retestCourse = target;
  try { state.retest = await api(`/api/student/retest?course=${encodeURIComponent(target)}`); } catch { state.retest = null; }
}

function totalMasteredCount() {
  return (state.masteryOverview || []).reduce((sum, c) => sum + (c.masteredCount || 0), 0);
}

function totalProgressCount() {
  return state.progress.reduce((sum, c) => sum + c.items.filter((i) => i.first).length, 0);
}

async function loadWeeklyReport() {
  try { state.weeklyReport = await api('/api/student/ai-teacher/weekly-report'); } catch { state.weeklyReport = null; }
}

async function loadAiConfig() {
  try { state.aiConfigData = await api('/api/student/ai-config'); } catch { state.aiConfigData = null; }
}

async function loadCustomQuestions() {
  try { state.customQuestions = (await api('/api/student/custom-questions')).items || []; } catch { state.customQuestions = []; }
}

async function openGuide(kpId) {
  state.conceptGuide = null;
  state.conceptGuideLoading = true;
  render();
  try {
    const data = await api(`/api/student/ai-teacher/guide/${kpId}`);
    state.conceptGuide = data.guide;
  } catch (err) {
    toast(err.message || '打开微讲义失败', 'error');
  } finally {
    state.conceptGuideLoading = false;
    render();
  }
}

function closeGuide() {
  state.conceptGuide = null;
  state.conceptGuideLoading = false;
  render();
}

async function loadDashboardData() {
  await Promise.all([
    loadFavorites(),
    loadProgress(),
    loadMasteryOverview(),
    loadReviewQueue(),
    loadNotifications(),
    loadRetest(),
    loadWeeklyReport(),
    loadAiConfig(),
  ]);
  if (state.masteryCourse) await loadMasteryDetail(state.masteryCourse);
}

let examTick = null;
function stopExamTimer() {
  if (examTick) { clearInterval(examTick); examTick = null; }
}
function startExamTimer() {
  stopExamTimer();
  examTick = setInterval(() => {
    const ex = state.examSession;
    if (!ex || ex.result || state.nav !== 'courses' || state.subview !== 'exam') { stopExamTimer(); return; }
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
      void submitExam();
    }
  }, 250);
}

function examAnswers(drafts) {
  return Object.entries(drafts).map(([exerciseId, body]) => ({ exerciseId: Number(exerciseId), body }));
}

async function submitExam(button) {
  const exam = state.examSession;
  if (!exam || exam.result || state.pending) return;
  const expired = performance.now() >= exam.deadline;
  const answered = Object.values(exam.drafts).filter((body) => body.trim()).length;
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
    await Promise.allSettled([loadProgress(), loadReviewQueue(), loadWeeklyReport(), api('/api/student/bootstrap').then((data) => {
      if (data.courses) state.courses = data.courses;
    })]);
  });
}

async function resumeExamSession(courseCode) {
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
  if (!data.result) startExamTimer();
}

function clearSessionStoragePreservePrefs() {
  try {
    const keepTheme = localStorage.getItem('lc_theme');
    const keepRail = localStorage.getItem('lc_rail_collapsed');
    localStorage.clear();
    if (keepTheme) localStorage.setItem('lc_theme', keepTheme);
    if (keepRail) localStorage.setItem('lc_rail_collapsed', keepRail);
  } catch { /* ignore */ }
}

function resetLearnerSessionState() {
  stopExamTimer();
  state.learner = null;
  state.privacy = null;
  state.nav = 'today';
  state.subview = 'grid';
  state.course = null;
  state.exercises = [];
  state.books = [];
  state.retest = null;
  state.examSession = null;
  state.customQuestions = [];
  state.activeCustomId = null;
  state.aiDraft = null;
  state.aiTestResult = null;
  state.aiFetchedModels = [];
  state.aiKeyVisible = false;
  state.activity = [];
  state.streakDays = 0;
  state.railOpen = false;
  state.focusMode = false;
  state.cmdkOpen = false;
  state.lab = { open: false, engine: '', mode: '', raw: '', playing: true, step: 0, p1: 50, p2: 50 };
  stopLabCanvas();
  stopHeroWaveCanvas();
}

function syncAiDraftFromDom() {
  const saved = state.aiConfigData?.config;
  const prev = state.aiDraft || {
    provider: saved?.provider || 'deepseek',
    protocol: saved?.protocol || 'openai',
    baseUrl: saved?.baseUrl || '',
    model: saved?.model || '',
    apiKey: '',
    enabled: saved ? saved.enabled : true,
  };
  const baseEl = document.getElementById('ai-base-url');
  const modelEl = document.getElementById('ai-model');
  const keyEl = document.getElementById('ai-api-key');
  const enEl = document.getElementById('ai-enabled');
  state.aiDraft = {
    ...prev,
    baseUrl: baseEl ? baseEl.value : prev.baseUrl,
    model: modelEl ? modelEl.value : prev.model,
    apiKey: keyEl ? keyEl.value : (prev.apiKey || ''),
    enabled: enEl ? Boolean(enEl.checked) : prev.enabled,
  };
  return state.aiDraft;
}

async function restoreFromHash() {
  const h = window.location.hash.replace(/^#/, '');
  if (!h) return;
  const [seg, arg] = h.split('/');
  try {
    if (seg === 'course' && arg) { await openCourse(decodeURIComponent(arg)); return; }
    if (seg === 'exam' && arg) { await resumeExamSession(decodeURIComponent(arg)); return; }
    if (seg === 'exercise' && arg) { await openExercise(Number(arg)); return; }
    if (seg === 'attempt' && arg) { await openAttempt(Number(arg)); return; }
    const simple = ['today', 'ask', 'courses', 'progress', 'mastery', 'review', 'notifications', 'retest', 'favorites', 'library', 'ai-config', 'privacy'];
    if (simple.includes(seg)) {
      state.nav = seg;
      if (seg === 'courses') state.subview = 'grid';
      if (seg === 'ask') await loadCustomQuestions();
      if (seg === 'library') { if (!state.libraryLoaded) await loadLibrary(); if (!state.shelf) await loadShelf(); }
      if (seg === 'ai-config') await loadAiConfig();
      if (seg === 'privacy') await loadPrivacy();
    }
  } catch { /* 无效深链回退默认首页 */ }
}

async function boot() {
  try {
    let data;
    try {
      data = await api('/api/student/bootstrap');
    } catch (error) {
      if (error?.code === 'learner_cookie_invalid') {
        state.entryError = error.message;
        data = await api('/api/student/bootstrap');
      } else {
        throw error;
      }
    }
    state.learner = data.learner;
    state.courses = data.courses || [];
    state.demo = Boolean(data.demo);
    state.publicDemo = Boolean(data.publicDemo);
    state.consentTextVersion = data.consentTextVersion || '';
    if (state.learner) {
      state.retestCourse = state.learner.participant?.courseId || state.courses[0]?.code || 'english';
      await loadDashboardData();
      await restoreFromHash();
    }
    render();
  } catch (error) {
    root.innerHTML = `<div class="auth-stage"><div class="auth-panel"><p class="notice notice-danger">${esc(error.message)}</p></div></div>`;
  }
}

/* ---------------- 渲染 ---------------- */

function renderEntry() {
  const showClaim = state.claimNeeded || Boolean(state.claimValue);
  const showPin = state.pinNeeded || Boolean(state.pinValue);
  return `
  <main class="auth-stage student-entry">
    <div class="auth-topbar">
      <div class="row tight">
        <span class="brand-gem" aria-hidden="true">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17L12 5l7 12"/><path d="M8.5 14h7"/></svg>
        </span>
        <strong style="font-size:14px">学习陪练</strong>
      </div>
      <div class="row tight">
        ${themeToggleButton()}
        <a class="btn btn-sm btn-ghost" href="/ops.html">运维台</a>
        <a class="btn btn-sm btn-ghost" href="/staff.html">教学端</a>
      </div>
    </div>
    <section class="auth-panel" aria-labelledby="entry-title">
      <header class="entry-header">
        <span class="brand-gem" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17L12 5l7 12"/><path d="M8.5 14h7"/></svg>
        </span>
        <h1 id="entry-title">学习陪练</h1>
      </header>

      <form class="entry-form">
        ${state.entryError ? `<p class="notice notice-danger" role="alert">${esc(state.entryError)}</p>` : ''}
        <div class="entry-field">
          <label for="entry-code">匿名学习编号</label>
          <input id="entry-code" type="text" placeholder="例如 L-394021" value="${esc(state.entryCode)}" autocomplete="off" aria-describedby="entry-help">
          <p id="entry-help">已有编号可续用，首次进入请留空。</p>
        </div>
        ${showClaim ? `
        <div class="entry-field">
          <label for="entry-claim">激活码</label>
          <input id="entry-claim" type="text" placeholder="助教提供的 6 位激活码" value="${esc(state.claimValue)}" autocomplete="off">
        </div>` : ''}
        ${showPin ? `
        <div class="entry-field">
          <label for="entry-pin">保护口令</label>
          <input id="entry-pin" type="password" value="${esc(state.pinValue)}" autocomplete="current-password">
        </div>` : ''}
        <button type="submit" class="btn btn-primary btn-block" data-action="enter">${showPin || showClaim ? '验证并进入' : '进入学习台'}</button>
      </form>

      ${state.demo ? `<p class="entry-demo">${state.publicDemo ? '公网演示，数据可能重置。' : '演示模式。'}请勿填写真实个人信息。</p>` : ''}
    </section>
  </main>`;
}

function renderCmdBar() {
  const course = state.course ? state.courses.find((c) => c.code === state.course) : null;
  let crumbs = '';
  if (state.nav === 'courses') {
    crumbs = `<button class="crumb" data-action="back-home">探索课程</button>`;
    if (course && state.subview !== 'grid') {
      crumbs += `<span class="crumb-sep">/</span><button class="crumb ${state.subview === 'list' ? 'current' : ''}" data-action="back-course">${esc(course.name)}</button>`;
    }
    if ((state.subview === 'exercise' || state.subview === 'attempt') && state.exercise) {
      crumbs += `<span class="crumb-sep">/</span><span class="crumb current mono">${esc(state.exercise.code)}</span>`;
    }
  } else {
    const labels = {
      today: 'AI 导师学习台', ask: '问自己的一道题', progress: '我的进度', mastery: '掌握度', review: '复习',
      notifications: '提醒', retest: '48h 留存测验', favorites: '自查收藏',
      library: '电子图书馆', 'ai-config': 'AI 模型与 API 配置', privacy: '隐私与同意',
    };
    crumbs = `<span class="crumb current">${labels[state.nav] || ''}</span>`;
  }

  const unread = state.notifications?.unread || 0;
  const aiCfg = state.aiConfigData?.config;
  const aiConnected = Boolean(aiCfg && aiCfg.enabled);
  const aiVerified = Boolean(aiConnected && aiCfg.verifiedAt && aiCfg.lastTestOk);
  const aiPillCls = aiVerified ? 'is-on' : (aiConnected ? 'is-pending' : '');
  return `
  <header class="cmdbar">
    <button class="btn btn-icon btn-ghost mobile-menu-btn" data-action="toggle-rail" aria-label="展开菜单">${ICONS.menu}</button>
    <div class="crumbs">${crumbs}</div>
    <div class="cmd-actions">
      ${state.nav === 'courses' && (state.subview === 'exercise' || state.subview === 'attempt') && state.focusMode
        ? '<button class="btn btn-sm btn-primary" data-action="toggle-focus" title="按 Esc 也可退出专注模式">退出专注</button>'
        : ''}
      ${state.nav === 'courses' && (state.subview === 'exercise' || state.subview === 'attempt')
        ? '<button class="btn btn-sm" data-action="back-course">← 返回题单</button>'
        : ''}
      ${state.nav === 'courses' && state.subview === 'list' && state.retest?.available
        ? `<button class="btn btn-sm ${state.retest.open ? 'btn-primary' : ''}" data-action="go-nav" data-nav="retest">${state.retest.open ? '48h 复测已开放' : '复测状态'}</button>`
        : ''}
      <button class="btn btn-sm ai-pill ${aiPillCls} ${state.nav === 'ai-config' ? 'active' : ''}" data-action="go-nav" data-nav="ai-config" title="配置并检验你自己的 AI 模型与 API Key">
        <span class="ai-dot"></span><span>${aiVerified ? `${esc(aiCfg.model)} · 已检验` : (aiConnected ? `${esc(aiCfg.model)} · 待检验` : '配置 AI API')}</span>
      </button>
      <button class="btn btn-sm btn-ghost" data-action="open-cmdk" title="快速跳转课程与页面 (Ctrl+K / ⌘K)" aria-label="快速跳转">
        ${ICONS.search}<span class="cmdk-kbd" style="margin-left:4px">⌘K</span>
      </button>
      <button class="btn btn-sm btn-ghost notif-bell ${state.nav === 'notifications' ? 'active' : ''}" data-action="go-nav" data-nav="notifications" aria-label="站内提醒" title="站内提醒">
        ${ICONS.bell}${unread ? `<span class="bell-badge">${unread}</span>` : ''}
      </button>
      ${themeToggleButton()}
    </div>
  </header>`;
}

function renderMainView() {
  if (state.nav === 'today') return renderTodayView();
  if (state.nav === 'ask') return renderAskView();
  if (state.nav === 'progress') return renderProgressView();
  if (state.nav === 'mastery') return renderMasteryView();
  if (state.nav === 'review') return renderReviewView();
  if (state.nav === 'notifications') return renderNotificationsView();
  if (state.nav === 'retest') return renderRetestView();
  if (state.nav === 'favorites') return renderFavoritesView();
  if (state.nav === 'library') return renderLibraryView();
  if (state.nav === 'ai-config') return renderAiConfigView();
  if (state.nav === 'privacy') return renderPrivacyView();
  if (state.subview === 'list') {
    const course = state.courses.find((c) => c.code === state.course);
    return course ? renderExerciseList(course) : renderCourseGrid();
  }
  if (state.subview === 'exercise') return renderExercise();
  if (state.subview === 'attempt') return renderAttempt();
  if (state.subview === 'exam') return renderExamView();
  return renderCourseGrid();
}

function renderShell() {
  const isExerciseView = state.nav === 'courses' && (state.subview === 'exercise' || state.subview === 'attempt');
  const focusCls = isExerciseView && state.focusMode ? 'focus-mode' : '';
  const railCollapsedCls = state.railCollapsed && !focusCls ? 'rail-collapsed' : '';
  const dueCount = state.reviewQueue?.counts?.due || 0;
  return `
  <div class="workspace ${state.railOpen ? 'rail-open' : ''} ${railCollapsedCls} ${focusCls}">
    <div class="rail-backdrop" data-action="close-rail"></div>
    <aside class="rail">
      <div class="rail-brand">
        <button type="button" class="brand-gem" data-action="toggle-collapse" title="${state.railCollapsed ? '展开侧边栏' : '折叠侧边栏'}" aria-label="切换侧边栏宽度">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17L12 5l7 12"/><path d="M8.5 14h7"/></svg>
        </button>
        <div>
          <strong>学习陪练</strong>
          <span>Paper &amp; Ink</span>
        </div>
        <button type="button" class="btn btn-icon btn-ghost rail-collapse-btn" data-action="toggle-collapse" title="折叠侧边栏" aria-label="折叠侧边栏">${ICONS.sidebar}</button>
      </div>

      <div class="rail-section">日常学习</div>
      <nav class="rail-nav" aria-label="日常学习导航">
        <button class="nav-item ${state.nav === 'today' ? 'active' : ''}" data-action="go-nav" data-nav="today">
          ${ICONS.today}<span>今日任务</span><span class="nav-count">${dueCount || ''}</span>
        </button>
        <button class="nav-item ${state.nav === 'courses' ? 'active' : ''}" data-action="go-nav" data-nav="courses">
          ${ICONS.courses}<span>探索课程</span><span class="nav-count">${state.courses.length}</span>
        </button>
        <button class="nav-item ${state.nav === 'ask' ? 'active' : ''}" data-action="go-nav" data-nav="ask">
          ${ICONS.ask}<span>问自己的题</span>
        </button>
        <button class="nav-item ${state.nav === 'review' ? 'active' : ''}" data-action="go-nav" data-nav="review">
          ${ICONS.review}<span>复习</span><span class="nav-count">${dueCount || ''}</span>
        </button>
        <button class="nav-item ${state.nav === 'retest' ? 'active' : ''}" data-action="go-nav" data-nav="retest">
          ${ICONS.retest}<span>48h 复测</span>
        </button>
      </nav>

      <div class="rail-section" style="margin-top:12px">复盘与书库</div>
      <nav class="rail-nav" aria-label="复盘与书库导航">
        <button class="nav-item ${state.nav === 'mastery' ? 'active' : ''}" data-action="go-nav" data-nav="mastery">
          ${ICONS.mastery}<span>掌握度</span><span class="nav-count">${totalMasteredCount() || ''}</span>
        </button>
        <button class="nav-item ${state.nav === 'progress' ? 'active' : ''}" data-action="go-nav" data-nav="progress">
          ${ICONS.progress}<span>我的进度</span><span class="nav-count">${totalProgressCount()}</span>
        </button>
        <button class="nav-item ${state.nav === 'library' ? 'active' : ''}" data-action="go-nav" data-nav="library">
          ${ICONS.library}<span>教材库</span><span class="nav-count">${state.library.length || ''}</span>
        </button>
        <button class="nav-item ${state.nav === 'favorites' ? 'active' : ''}" data-action="go-nav" data-nav="favorites">
          ${ICONS.favorites}<span>自查收藏</span><span class="nav-count">${state.favorites.length}</span>
        </button>
      </nav>

      <div class="rail-spacer"></div>

      ${state.demo ? `
      <div class="rail-demo">
        <strong>演示环境</strong>
        统计与示例题包仅供体验${state.publicDemo ? '，数据随时可能清空' : ''}。
      </div>` : ''}

      <div class="rail-footer">
        <div class="identity-box">
          <span class="identity-dot"></span>
          <div class="grow" style="min-width:0">
            <div class="id-main">${esc(state.learner.code)}</div>
            <div class="id-sub">匿名学习编号</div>
          </div>
          <button class="btn btn-xs btn-ghost ${state.nav === 'privacy' ? 'active' : ''}" data-action="go-nav" data-nav="privacy" title="隐私与同意设置">隐私</button>
          <button class="btn btn-xs btn-ghost" data-action="clear-local" title="清除本机编号与草稿">切换</button>
        </div>
      </div>
    </aside>

    <div class="stage">
      ${renderCmdBar()}
      <main class="canvas ${isExerciseView ? 'canvas-focus' : ''}">
        ${renderMainView()}
      </main>
    </div>
    <nav class="mobile-tabbar" aria-label="移动端主导航">
      <button type="button" class="mobile-tab ${state.nav === 'today' ? 'active' : ''}" data-action="go-nav" data-nav="today">${ICONS.today}<span>今日</span></button>
      <button type="button" class="mobile-tab ${state.nav === 'courses' ? 'active' : ''}" data-action="go-nav" data-nav="courses">${ICONS.courses}<span>课程</span></button>
      <button type="button" class="mobile-tab ${state.nav === 'review' ? 'active' : ''}" data-action="go-nav" data-nav="review">${ICONS.review}<span>复习</span></button>
      <button type="button" class="mobile-tab ${state.nav === 'retest' ? 'active' : ''}" data-action="go-nav" data-nav="retest">${ICONS.retest}<span>复测</span></button>
      <button type="button" class="mobile-tab ${state.railOpen ? 'active' : ''}" data-action="toggle-rail" aria-label="展开更多功能菜单">${ICONS.menu}<span>更多</span></button>
    </nav>
  </div>`;
}

function syncHash() {
  if (!state.learner) return;
  let next = `#${state.nav}`;
  if (state.nav === 'courses') {
    if (state.subview === 'list' && state.course) next = `#course/${encodeURIComponent(state.course)}`;
    else if (state.subview === 'exam' && state.course) next = `#exam/${encodeURIComponent(state.course)}`;
    else if (state.subview === 'exercise' && state.exercise) next = `#exercise/${state.exercise.id}`;
    else if (state.subview === 'attempt' && state.attempt) next = `#attempt/${state.attempt.id}`;
  }
  if (window.location.hash !== next) {
    try { history.pushState(null, '', next); } catch { /* ignore */ }
  }
}

function renderCmdkItems() {
  const q = state.cmdkQuery.trim().toLowerCase();
  const navItems = [
    { label: '今日任务', hint: '首页与待办', action: 'go-nav', attr: 'data-nav="today"' },
    { label: '探索课程', hint: `全部 ${state.courses.length} 门课`, action: 'go-nav', attr: 'data-nav="courses"' },
    { label: '问自己的一道题', hint: 'AI 苏格拉底陪练', action: 'go-nav', attr: 'data-nav="ask"' },
    { label: '复习队列', hint: '到期错题间隔复习', action: 'go-nav', attr: 'data-nav="review"' },
    { label: '48h 留存测验', hint: '独立无提示复测', action: 'go-nav', attr: 'data-nav="retest"' },
    { label: '掌握度看板', hint: '知识点双轨证据', action: 'go-nav', attr: 'data-nav="mastery"' },
    { label: '我的进度', hint: '作答与订正记录', action: 'go-nav', attr: 'data-nav="progress"' },
    { label: '电子图书馆', hint: '教材检索与笔记', action: 'go-nav', attr: 'data-nav="library"' },
    { label: 'AI 模型与 API 配置', hint: '自配 Key 与连通测试', action: 'go-nav', attr: 'data-nav="ai-config"' },
    { label: '切换浅色 / 深色主题', hint: 'Alt + T', action: 'toggle-theme', attr: '' },
  ];
  const courseItems = state.courses
    .filter((c) => c.pack && c.pack.status === 'published' && c.trainingCount > 0)
    .map((c) => ({ label: c.name, hint: `${c.trainingCount} 道题 · ${c.code}`, action: 'pick-course', attr: `data-code="${esc(c.code)}"` }));
  const exItems = q ? (state.exercises || [])
    .filter((e) => `${e.code} ${e.title}`.toLowerCase().includes(q))
    .slice(0, 6)
    .map((e) => ({ label: `${e.code} · ${e.title}`, hint: e.attempted ? '继续订正/复盘' : '当前课程题目', action: 'open-exercise', attr: `data-id="${e.id}"` })) : [];
  const bookItems = q ? (state.library || [])
    .filter((b) => `${b.title} ${b.authors || ''}`.toLowerCase().includes(q))
    .slice(0, 4)
    .map((b) => ({ label: `《${b.title}》`, hint: b.authors || '教材库', action: 'open-book', attr: `data-id="${b.id}"` })) : [];

  const matched = [...exItems, ...bookItems, ...navItems, ...courseItems]
    .filter((it) => !q || `${it.label} ${it.hint}`.toLowerCase().includes(q))
    .slice(0, 12);
  if (!matched.length) return '<div class="empty" style="padding:24px 12px">没有匹配的页面或课程</div>';
  const activeIdx = Math.max(0, Math.min(state.cmdkIndex || 0, matched.length - 1));
  state.cmdkIndex = activeIdx;
  return matched.map((it, idx) => `
    <button type="button" class="cmdk-item ${idx === activeIdx ? 'is-active' : ''}" data-cmdk-idx="${idx}" data-action="${it.action}" ${it.attr}>
      <span>${esc(it.label)}</span>
      <span class="tiny muted">${esc(it.hint)}</span>
    </button>`).join('');
}

function renderCmdkModal() {
  if (!state.cmdkOpen) return '';
  return `
  <div class="cmdk-backdrop" data-action="close-cmdk">
    <div class="cmdk-panel" role="dialog" aria-modal="true" aria-label="快速跳转命令面板">
      <div class="cmdk-input-wrap">
        ${ICONS.search}
        <input id="cmdk-input" type="search" placeholder="搜索课程、功能页面或切换主题…" value="${esc(state.cmdkQuery)}" autocomplete="off">
        <span class="cmdk-kbd">ESC</span>
      </div>
      <div class="cmdk-list" id="cmdk-list">${renderCmdkItems()}</div>
    </div>
  </div>`;
}

function render() {
  const active = document.activeElement;
  const focusId = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') ? active.id : null;
  const selStart = focusId ? active.selectionStart : null;

  if (!state.learner) {
    root.innerHTML = renderEntry();
  } else {
    syncHash();
    root.innerHTML = renderShell() + renderBookModal() + renderGuideModal() + renderCmdkModal();
    if (state.nav === 'courses' && state.subview === 'list') renderExerciseItems();
  }

  if (focusId) {
    const next = document.getElementById(focusId);
    if (next) {
      next.focus();
      if (selStart != null && typeof next.setSelectionRange === 'function') {
        try { next.setSelectionRange(selStart, selStart); } catch { /* ignore */ }
      }
    }
  }

  mountHeroWaveCanvas();
  animateTelemetry();
  mountLabCanvas();
}

setRenderHook(render);

/* ---------------- 交互逻辑 ---------------- */

async function withBusy(btn, fn) {
  if (state.pending) return;
  state.pending = true;
  const origText = btn ? btn.textContent : '';
  const started = Date.now();
  let tick = null;
  if (btn) {
    btn.disabled = true;
    btn.classList.add('is-busy-ink');
    tick = setInterval(() => {
      if (!btn.isConnected) return;
      const sec = ((Date.now() - started) / 1000).toFixed(1);
      if (Date.now() - started >= 800) btn.textContent = `${origText} (${sec}s…)`;
    }, 400);
  }
  try { await fn(); } catch (error) { toast(error.message || '操作失败', 'error'); }
  finally {
    if (tick) clearInterval(tick);
    state.pending = false;
    if (btn && btn.isConnected) {
      btn.disabled = false;
      btn.classList.remove('is-busy-ink');
      btn.textContent = origText;
    }
  }
}

async function enter(code, claim = '', pin = '') {
  const payload = {};
  if (code) payload.code = code;
  if (claim) payload.claim = claim;
  if (pin) payload.pin = pin;
  const data = await api('/api/student/session', { method: 'POST', body: payload });
  state.learner = data.learner;
  state.entryError = '';
  state.claimNeeded = false;
  state.pinNeeded = false;
  state.pinValue = '';
  const bootData = await api('/api/student/bootstrap');
  state.courses = bootData.courses;
  state.retestCourse = state.learner.participant?.courseId || state.courses[0]?.code || 'english';
  state.nav = 'today';
  await loadDashboardData();
  render();
}

async function openCourse(code) {
  state.nav = 'courses';
  state.course = code;
  state.subview = 'list';
  state.railOpen = false;
  const [data, retest, diag] = await Promise.all([
    api(`/api/student/exercises?course=${encodeURIComponent(code)}`),
    api(`/api/student/retest?course=${encodeURIComponent(code)}`).catch(() => null),
    api(`/api/student/ai-teacher/diagnostic?course=${encodeURIComponent(code)}`).catch(() => null),
  ]);
  state.exercises = data.exercises;
  state.books = data.books || [];
  state.retest = retest;
  state.courseDiagnostic = diag;
  state.exerciseFilter = '';
  state.exerciseKpFilter = 0;
  state.exerciseStatusFilter = 'all';
  state.exerciseLimit = PAGE_SIZE;
  state.lab.open = false;
  stopLabCanvas();
  runWithViewTransition(render);
}

async function openExercise(id) {
  const hit = state.exercises.find((e) => e.id === Number(id));
  if (hit?.attempted && hit.attemptId) { await openAttempt(hit.attemptId); return; }
  const data = await api(`/api/student/exercise/${id}`);
  state.exercise = data.exercise;
  state.exerciseStartedAt = Date.now();
  state.attempt = null;
  state.turns = [];
  state.corrections = [];
  state.reference = null;
  state.summary = null;
  state.nav = 'courses';
  state.subview = 'exercise';
  state.railOpen = false;
  state.lab.open = false;
  stopLabCanvas();
  runWithViewTransition(render);
}

async function openAttempt(id) {
  const data = await api(`/api/student/attempts/${id}`);
  state.attempt = data.attempt;
  state.exercise = data.exercise;
  state.exerciseStartedAt = Date.now();
  state.turns = data.turns;
  state.assessment = data.assessment;
  state.corrections = data.corrections;
  state.reference = data.reference || null;
  state.summary = null;
  state.nav = 'courses';
  state.subview = 'attempt';
  state.railOpen = false;
  state.lab.open = false;
  stopLabCanvas();
  runWithViewTransition(render);
}

root.addEventListener('click', async (event) => {
  const el = event.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;

  if (action === 'toggle-rail') { state.railOpen = !state.railOpen; render(); return; }
  if (action === 'close-rail') { state.railOpen = false; render(); return; }
  if (action === 'toggle-collapse') {
    state.railCollapsed = !state.railCollapsed;
    try { localStorage.setItem('lc_rail_collapsed', state.railCollapsed ? '1' : '0'); } catch { /* ignore */ }
    render();
    return;
  }
  if (action === 'open-cmdk') {
    state.cmdkOpen = true;
    state.cmdkQuery = '';
    state.cmdkIndex = 0;
    render();
    document.getElementById('cmdk-input')?.focus();
    return;
  }
  if (action === 'close-cmdk') {
    if (event.target.closest('.cmdk-panel')) return;
    state.cmdkOpen = false;
    render();
    return;
  }
  if (action === 'exam-jump') {
    const idx = Number(el.dataset.idx);
    document.getElementById(`exam-q-${idx}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  if (action === 'exam-flag') {
    const exam = state.examSession;
    const id = el.dataset.id;
    if (exam && id) {
      exam.flagged = exam.flagged || {};
      exam.flagged[id] = !exam.flagged[id];
      render();
    }
    return;
  }
  if (state.cmdkOpen && ['go-nav', 'pick-course', 'open-exercise', 'open-book', 'toggle-theme'].includes(action)) {
    state.cmdkOpen = false;
    if (action === 'toggle-theme') {
      render();
      return;
    }
  }
  if (action === 'toggle-focus') { state.focusMode = !state.focusMode; render(); return; }
  if (action === 'open-lab') {
    event.preventDefault();
    event.stopPropagation();
    const courseCode = el.dataset.course || state.course || state.exercise?.courseId || '';
    if (openLabFromTrigger({ kind: el.dataset.labKind || '', raw: el.dataset.labRaw || '', courseCode })) {
      render();
      document.getElementById('interactive-lab-drawer')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    return;
  }
  if (action === 'toggle-lab') {
    if (state.lab?.open) {
      state.lab.open = false;
      stopLabCanvas();
      render();
    } else if (openLabFromTrigger({ kind: 'course', raw: '', courseCode: el.dataset.course || state.course || state.exercise?.courseId || '' })) {
      render();
      document.getElementById('interactive-lab-drawer')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    return;
  }
  if (action === 'close-lab') {
    state.lab.open = false;
    stopLabCanvas();
    render();
    return;
  }
  if (action === 'lab-mode') {
    state.lab.engine = el.dataset.engine || state.lab.engine;
    state.lab.mode = el.dataset.mode || state.lab.mode;
    state.lab.step = 0;
    state.lab.p1 = 50;
    state.lab.p2 = 50;
    render();
    return;
  }
  if (action === 'lab-play') {
    state.lab.playing = !state.lab.playing;
    render();
    return;
  }
  if (action === 'lab-step') {
    state.lab.playing = false;
    state.lab.step = (state.lab.step || 0) + 1;
    render();
    return;
  }
  if (action === 'lab-reset') {
    state.lab.p1 = 50;
    state.lab.p2 = 50;
    state.lab.step = 0;
    state.lab.playing = true;
    render();
    return;
  }
  if (action === 'lab-copy-tex') {
    const rawTex = state.lab?.raw || '';
    const box = document.getElementById('scratchpad-body');
    const drawer = box?.closest('.scratchpad-drawer');
    if (drawer) drawer.open = true;
    if (box && rawTex) {
      const wrapped = rawTex.includes('$') ? rawTex : `$${rawTex}$`;
      box.value = box.value.trim() ? `${box.value}\n${wrapped}` : wrapped;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      toast('已填入演算草稿纸');
    }
    return;
  }
  if (action === 'print-study-sheet') { window.print(); return; }
  if (action === 'open-guide') { await openGuide(Number(el.dataset.kp)); return; }
  if (action === 'close-guide') {
    if (event.target === el || el.classList.contains('modal')) closeGuide();
    return;
  }
  if (action === 'worked-example') {
    await withBusy(el, async () => {
      const data = await api(`/api/student/attempts/${state.attempt.id}/worked-example`, { method: 'POST', body: {} });
      if (data.turn) state.turns = [...state.turns, data.turn];
      toast('AI 老师已给出同构简化例题拆解');
      render();
    });
    return;
  }
  if (action === 'gen-variant') {
    await withBusy(el, async () => {
      const data = await api('/api/student/ai-teacher/generate-variant', {
        method: 'POST',
        body: { course: el.dataset.course, kpId: Number(el.dataset.kp) },
      });
      toast(`AI 老师已验算生成新题 ${data.exercise.code}，可直接开始复习`);
      await loadReviewQueue();
      render();
    });
    return;
  }
  if (action === 'course-gen-variant') {
    const courseCode = el.dataset.course || state.course;
    const kpId = Number(el.dataset.kp);
    await withBusy(el, async () => {
      const data = await api('/api/student/ai-teacher/generate-variant', {
        method: 'POST',
        body: { course: courseCode, kpId },
      });
      closeGuide();
      toast(`AI 老师已验算生成新题 ${data.exercise.code}，正在打开…`);
      await openCourse(courseCode);
      await openExercise(data.exercise.id);
    });
    return;
  }
  if (action === 'appeal-retest') {
    const reason = window.prompt('请简要说明你认为判分需要 AI 重新核对的理由（至少 4 个字）：');
    if (!reason || reason.trim().length < 4) { toast('已取消或理由过短'); return; }
    await withBusy(el, async () => {
      const data = await api(`/api/student/retest/${el.dataset.id}/appeal`, { method: 'POST', body: { reason: reason.trim() } });
      toast(data.message || 'AI 复议已完成');
      await loadRetest(state.retestCourse);
      render();
    });
    return;
  }

  if (action === 'open-book') { await openBook(Number(el.dataset.id)); return; }
  if (action === 'close-book') {
    if (event.target === el || el.classList.contains('modal')) closeBook();
    return;
  }
  if (action === 'lib-tab') {
    state.libraryTab = el.dataset.tab === 'shelf' ? 'shelf' : el.dataset.tab === 'notes' ? 'notes' : 'search';
    if (state.libraryTab === 'shelf' && !state.shelf) await loadShelf();
    if (state.libraryTab === 'notes') await loadAllBookNotes();
    render();
    return;
  }
  if (action === 'shelf-set') { await setShelfStatus(el.dataset.status); return; }
  if (action === 'shelf-remove') { await removeFromShelf(); return; }
  if (action === 'borrow-book') { await borrowBook(); return; }
  if (action === 'return-book') { await returnBook(); return; }
  if (action === 'add-note') { await addBookNote(); return; }
  if (action === 'delete-note') { await deleteBookNote(Number(el.dataset.id)); return; }

  if (action === 'go-nav') {
    if (state.nav === 'ai-config' && el.dataset.nav !== 'ai-config') {
      state.aiDraft = null;
      state.aiKeyVisible = false;
    }
    state.nav = el.dataset.nav;
    state.railOpen = false;
    state.focusMode = false;
    if (state.nav === 'today') await loadDashboardData();
    if (state.nav === 'ask') await loadCustomQuestions();
    if (state.nav === 'courses' && state.subview !== 'grid' && !state.course) state.subview = 'grid';
    if (state.nav === 'progress') await loadProgress();
    if (state.nav === 'mastery') { await loadMasteryOverview(); await loadMasteryDetail(); }
    if (state.nav === 'retest') await loadRetest();
    if (state.nav === 'favorites') await loadFavorites();
    if (state.nav === 'privacy') await loadPrivacy();
    if (state.nav === 'review') await loadReviewQueue();
    if (state.nav === 'notifications') await loadNotifications();
    if (state.nav === 'library') { if (!state.libraryLoaded) await loadLibrary(); if (!state.shelf) await loadShelf(); }
    if (state.nav === 'ai-config') { await loadAiConfig(); state.aiDraft = null; state.aiTestResult = null; state.aiFetchedModels = []; }
    render();
    return;
  }
  if (action === 'ai-toggle-key') {
    syncAiDraftFromDom();
    state.aiKeyVisible = !state.aiKeyVisible;
    render();
    return;
  }
  if (action === 'ai-fetch-models') {
    const draft = syncAiDraftFromDom();
    const payload = {
      provider: draft.provider,
      protocol: draft.protocol,
      baseUrl: draft.baseUrl.trim(),
      apiKey: (draft.apiKey || '').trim(),
    };
    await withBusy(el, async () => {
      const res = await api('/api/student/ai-config/models', { method: 'POST', body: payload });
      if (res.ok && Array.isArray(res.models)) {
        state.aiFetchedModels = res.models;
        toast(`已拉取 ${res.models.length} 个可用模型`);
      } else {
        toast(res.reason || '拉取模型列表失败', 'error');
      }
      render();
    });
    return;
  }
  if (action === 'save-pin') {
    const pin = document.getElementById('pin-input')?.value.trim() || '';
    const currentPin = document.getElementById('current-pin-input')?.value.trim() || '';
    if (state.learner?.hasPin && !currentPin) { toast('请先输入当前正在使用的保护口令', 'error'); return; }
    if (pin.length < 4) { toast('保护口令至少需要 4 位字符', 'error'); return; }
    await withBusy(el, async () => {
      const res = await api('/api/student/pin', { method: 'POST', body: { pin, currentPin } });
      state.learner = res.learner;
      toast('保护口令已更新');
      render();
    });
    return;
  }
  if (action === 'clear-pin') {
    const currentPin = document.getElementById('current-pin-input')?.value.trim() || '';
    if (state.learner?.hasPin && !currentPin) { toast('请先输入当前正在使用的保护口令', 'error'); return; }
    await withBusy(el, async () => {
      const res = await api('/api/student/pin', { method: 'POST', body: { pin: '', currentPin } });
      state.learner = res.learner;
      toast('已关闭保护口令');
      render();
    });
    return;
  }
  if (action === 'copy-recovery-card') {
    const code = state.learner?.code || '';
    if (!code) { toast('当前还没有通行码', 'error'); return; }
    const card = [
      '=== 大学新生 AI 陪练 · 通行码恢复卡 ===',
      `匿名通行码：${code}`,
      `保护口令状态：${state.learner?.hasPin ? '已开启（登录时需核对口令）' : '未开启（建议在隐私页设置）'}`,
      `访问地址：${window.location.origin}/`,
      `导出时间：${new Date().toLocaleString('zh-CN')}`,
      '提示：请妥善保存在备忘录或密码管理器中，切勿公开分享。',
    ].join('\n');
    try {
      await navigator.clipboard.writeText(card);
      toast('通行码恢复卡已复制到剪贴板');
    } catch {
      toast(`通行码：${code}`, 'info');
    }
    return;
  }
  if (action === 'ask-new') { state.activeCustomId = null; render(); return; }
  if (action === 'ask-open') { state.activeCustomId = Number(el.dataset.id); render(); return; }
  if (action === 'ask-create') {
    const prompt = document.getElementById('ask-prompt')?.value.trim() || '';
    const firstTry = document.getElementById('ask-first-try')?.value.trim() || '';
    const courseId = document.getElementById('ask-course')?.value || '';
    if (prompt.length < 5) { toast('请先粘贴完整题目内容', 'error'); return; }
    if (firstTry.length < 2) { toast('请先写下你的初步思路或卡点', 'error'); return; }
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
      await loadCustomQuestions();
      state.activeCustomId = res.item.id;
      toast('AI 老师已给出第一步引导');
      render();
    });
    return;
  }
  if (action === 'ask-send') {
    const text = document.getElementById('ask-reply')?.value.trim() || '';
    if (!text) { toast('请先写下你的回复', 'error'); return; }
    await withBusy(el, async () => {
      await api(`/api/student/custom-questions/${el.dataset.id}/message`, { method: 'POST', body: { text } });
      await loadCustomQuestions();
      render();
    });
    return;
  }
  if (action === 'ask-resolve') {
    const correction = document.getElementById('ask-correction')?.value.trim() || '';
    if (!correction) { toast('请写下你最终想通的解法或总结', 'error'); return; }
    await withBusy(el, async () => {
      await api(`/api/student/custom-questions/${el.dataset.id}/resolve`, { method: 'POST', body: { correction } });
      await loadCustomQuestions();
      toast('太棒了！已归档为已独立解决');
      render();
      burstSparkles(el);
    });
    return;
  }
  if (action === 'ai-group') {
    state.aiProviderGroup = el.dataset.group || 'all';
    render();
    return;
  }
  if (action === 'ai-pick-provider') {
    const p = (state.aiConfigData?.providers || []).find((item) => item.id === el.dataset.id);
    if (p) {
      const saved = state.aiConfigData?.config;
      const sameAsSaved = saved && saved.provider === p.id;
      state.aiDraft = {
        provider: p.id,
        protocol: p.protocol || 'openai',
        baseUrl: sameAsSaved ? saved.baseUrl : (p.baseUrl || ''),
        model: sameAsSaved ? saved.model : (p.models?.[0] || ''),
        enabled: true,
      };
      state.aiTestResult = null;
      render();
    }
    return;
  }
  if (action === 'ai-pick-model') {
    const m = el.dataset.model || '';
    const draft = syncAiDraftFromDom();
    draft.model = m;
    render();
    return;
  }
  if (action === 'ai-test') {
    const draft = syncAiDraftFromDom();
    const payload = {
      provider: draft.provider,
      protocol: draft.protocol,
      baseUrl: draft.baseUrl.trim(),
      model: draft.model.trim(),
      apiKey: (draft.apiKey || '').trim(),
    };
    await withBusy(el, async () => {
      const res = await api('/api/student/ai-config/test', { method: 'POST', body: payload });
      state.aiTestResult = res;
      if (res.config && state.aiConfigData) state.aiConfigData.config = res.config;
      toast(res.ok ? `检验通过（${res.latencyMs} ms）` : (res.message || '配置检验未通过'), res.ok ? '' : 'error');
      render();
    });
    return;
  }
  if (action === 'ai-save-and-test') {
    const payload = {
      provider: state.aiDraft?.provider || state.aiConfigData?.config?.provider || 'deepseek',
      protocol: state.aiDraft?.protocol || state.aiConfigData?.config?.protocol || 'openai',
      baseUrl: document.getElementById('ai-base-url')?.value.trim() || '',
      model: document.getElementById('ai-model')?.value.trim() || '',
      apiKey: document.getElementById('ai-api-key')?.value.trim() || '',
      enabled: Boolean(document.getElementById('ai-enabled')?.checked),
    };
    await withBusy(el, async () => {
      const savedRes = await api('/api/student/ai-config', { method: 'PUT', body: payload });
      if (savedRes.config?.enabled && state.learner) state.learner.consentModel = true;
      const testRes = await api('/api/student/ai-config/test', { method: 'POST', body: payload });
      state.aiTestResult = testRes;
      await loadAiConfig();
      state.aiDraft = null;
      toast(testRes.ok ? `已保存并检验通过（${testRes.latencyMs} ms）` : `已保存，但检验未通过：${testRes.message}`, testRes.ok ? '' : 'error');
      render();
    });
    return;
  }
  if (action === 'ai-save') {
    const payload = {
      provider: state.aiDraft?.provider || state.aiConfigData?.config?.provider || 'deepseek',
      protocol: state.aiDraft?.protocol || state.aiConfigData?.config?.protocol || 'openai',
      baseUrl: document.getElementById('ai-base-url')?.value.trim() || '',
      model: document.getElementById('ai-model')?.value.trim() || '',
      apiKey: document.getElementById('ai-api-key')?.value.trim() || '',
      enabled: Boolean(document.getElementById('ai-enabled')?.checked),
    };
    await withBusy(el, async () => {
      const res = await api('/api/student/ai-config', { method: 'PUT', body: payload });
      if (res.config?.enabled && state.learner) state.learner.consentModel = true;
      await loadAiConfig();
      state.aiDraft = null;
      toast('AI API 配置已加密保存并启用');
      render();
    });
    return;
  }
  if (action === 'ai-delete') {
    if (!window.confirm('确认清除已保存的个人 AI API 配置与密钥？')) return;
    await withBusy(el, async () => {
      await api('/api/student/ai-config', { method: 'DELETE' });
      await loadAiConfig();
      state.aiDraft = null;
      state.aiTestResult = null;
      toast('已清除个人 AI API 配置');
      render();
    });
    return;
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
    return;
  }
  if (action === 'resume-review') {
    await withBusy(el, async () => {
      await api(`/api/student/review/${el.dataset.id}/pause`, { method: 'POST', body: { paused: false } });
      await loadReviewQueue();
      render();
      toast('已恢复复习');
    });
    return;
  }
  if (action === 'read-notification') {
    await withBusy(el, async () => {
      await api(`/api/student/notifications/${el.dataset.id}/read`, { method: 'POST', body: {} });
      await loadNotifications();
      render();
    });
    return;
  }
  if (action === 'read-all-notifications') {
    await withBusy(el, async () => {
      await api('/api/student/notifications/read-all', { method: 'POST', body: {} });
      await loadNotifications();
      render();
    });
    return;
  }
  if (action === 'save-consent') {
    const share = Boolean(document.getElementById('privacy-share')?.checked);
    const model = Boolean(document.getElementById('privacy-model')?.checked);
    const notify = Boolean(document.getElementById('privacy-notify')?.checked);
    await withBusy(el, async () => {
      await api('/api/student/consent', {
        method: 'POST',
        body: { share, model, notify, textVersion: state.consentTextVersion || undefined },
      });
      state.learner.consentShare = share;
      state.learner.consentModel = model;
      await loadPrivacy();
      toast(share ? '同意设置已保存' : '已撤回“记入试点记录”的同意');
      render();
    });
    return;
  }
  if (action === 'delete-data') {
    const answer = window.prompt('删除不可恢复。请输入 DELETE 确认删除你的全部个人数据：');
    if (String(answer || '').trim().toUpperCase() !== 'DELETE') { toast('未删除：确认文字不匹配'); return; }
    await withBusy(el, async () => {
      const data = await api('/api/student/data', { method: 'DELETE', body: { confirm: 'DELETE' } });
      resetLearnerSessionState();
      clearSessionStoragePreservePrefs();
      clearAllDrafts();
      render();
      toast(data.note || '个人数据已删除');
    });
    return;
  }
  if (action === 'mastery-start') {
    const courseCode = state.masteryCourse || state.courses[0]?.code;
    state.course = courseCode;
    state.nav = 'courses';
    state.subview = 'exercise';
    await withBusy(el, async () => {
      if (courseCode) {
        const list = await api(`/api/student/exercises?course=${encodeURIComponent(courseCode)}`).catch(() => null);
        if (list) { state.exercises = list.exercises || []; state.books = list.books || []; }
      }
      await openExercise(Number(el.dataset.id));
    });
    return;
  }

  if (action === 'enter') {
    event.preventDefault();
    const code = document.getElementById('entry-code')?.value.trim() || '';
    const claim = document.getElementById('entry-claim')?.value.trim() || '';
    const pin = document.getElementById('entry-pin')?.value.trim() || '';
    state.entryCode = code;
    state.claimValue = claim;
    state.pinValue = pin;
    await withBusy(el, async () => {
      try {
        await enter(code, claim, pin);
      } catch (error) {
        if (error?.code === 'pin_required') {
          state.pinNeeded = true;
          state.entryError = error.message;
          render();
          document.getElementById('entry-pin')?.focus();
          return;
        }
        if (error?.code === 'claim_required' || error?.code === 'claim_not_issued') {
          state.claimNeeded = true;
          state.entryError = error.message;
          render();
          document.getElementById('entry-claim')?.focus();
          return;
        }
        throw error;
      }
    });
    return;
  }
  if (action === 'filter-cat') { state.courseCategory = el.dataset.cat || 'all'; render(); return; }
  if (action === 'filter-ex-kp') { state.exerciseKpFilter = Number(el.dataset.kp) || 0; state.exerciseLimit = PAGE_SIZE; render(); return; }
  if (action === 'filter-ex-status') { state.exerciseStatusFilter = el.dataset.status || 'all'; state.exerciseLimit = PAGE_SIZE; render(); return; }
  if (action === 'random-exercise') {
    const pool = filteredExercises().filter((e) => !e.attempted);
    const list = pool.length ? pool : filteredExercises();
    if (!list.length) { toast('当前筛选下没有可抽选的题目', 'error'); return; }
    const pick = list[Math.floor(Math.random() * list.length)];
    state.reviewItemId = null;
    state.reviewExerciseTitle = null;
    await withBusy(el, () => openExercise(pick.id));
    return;
  }
  if (action === 'pick-course') { await withBusy(el, () => openCourse(el.dataset.code)); return; }
  if (action === 'open-retest-course') {
    stopExamTimer();
    state.nav = 'retest';
    state.railOpen = false;
    state.focusMode = false;
    await loadRetest(el.dataset.course);
    render();
    return;
  }
  if (action === 'pick-error-tag') {
    const tag = el.dataset.tag || '';
    state.selectedErrorTag = state.selectedErrorTag === tag ? '' : tag;
    render();
    return;
  }
  if (action === 'start-exam') {
    const courseCode = el.dataset.course || state.course;
    if (!courseCode) return;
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
      if (!data.result) startExamTimer();
      render();
    });
    return;
  }
  if (action === 'submit-exam') {
    await submitExam(el);
    return;
  }
  if (action === 'back-home') { stopExamTimer(); state.nav = 'courses'; state.subview = 'grid'; state.course = null; state.exercises = []; state.books = []; state.focusMode = false; render(); return; }
  if (action === 'back-course') {
    stopExamTimer();
    state.focusMode = false;
    if (!state.course) { state.subview = 'grid'; render(); return; }
    if (!state.exercises.length) { await withBusy(el, () => openCourse(state.course)); return; }
    state.nav = 'courses';
    state.subview = 'list';
    render();
    return;
  }
  if (action === 'open-exercise') { state.reviewItemId = null; state.reviewExerciseTitle = null; await withBusy(el, () => openExercise(el.dataset.id)); return; }
  if (action === 'more-exercises') { state.exerciseLimit += PAGE_SIZE; renderExerciseItems(); return; }
  if (action === 'resume-attempt') { if (el.dataset.id) await withBusy(el, () => openAttempt(el.dataset.id)); return; }

  if (action === 'submit-first') {
    const isChoice = Array.isArray(state.exercise?.options) && state.exercise.options.length > 0;
    const body = isChoice
      ? (document.querySelector('input[name="choice"]:checked')?.value || '')
      : (document.getElementById('first-body')?.value || '');
    if (!body.trim()) { toast(isChoice ? '请先选一项' : '请先写下你的尝试', 'error'); return; }
    if (!state.learner.consentShare) {
      const share = document.getElementById('consent-share')?.checked;
      const model = document.getElementById('consent-model')?.checked;
      state.consentDraft = Boolean(share);
      state.modelDraft = Boolean(model);
      if (!share) { toast('请先勾选同意记入学习记录', 'error'); return; }
      await api('/api/student/consent', { method: 'POST', body: { share: true, model: Boolean(model), textVersion: state.consentTextVersion || undefined } });
      state.learner.consentShare = true;
      state.learner.consentModel = Boolean(model);
    }
    await withBusy(el, async () => {
      const elapsedSec = state.exerciseStartedAt ? Math.round((Date.now() - state.exerciseStartedAt) / 1000) : null;
      const data = await api('/api/student/attempts', {
        method: 'POST',
        body: {
          exerciseId: state.exercise.id,
          body,
          mode: state.learner.consentModel ? 'model' : 'rule',
          elapsedSec,
          ...(state.reviewItemId ? { reviewItemId: state.reviewItemId } : {}),
        },
      });
      if (data.alreadySubmitted) toast('展示已保存的首次记录');
      else {
        const hitEx = state.exercises.find((item) => item.id === state.exercise.id);
        if (hitEx) { hitEx.attempted = true; hitEx.attemptId = data.attempt.id; }
        const hitCourse = state.courses.find((c) => c.code === state.course);
        if (hitCourse) hitCourse.attemptedCount = Math.min(hitCourse.trainingCount || 999999, (hitCourse.attemptedCount || 0) + 1);
      }
      if (data.review?.updated) {
        toast(`复习完成：${data.review.intervalDays} 天后再复习`);
        state.reviewItemId = null;
        state.reviewExerciseTitle = null;
        loadReviewQueue().catch(() => {});
      }
      state.attempt = { ...data.attempt, body: data.attempt.body ?? body };
      clearDraft(`first:${state.exercise.id}`);
      state.assessment = data.assessment;
      state.turns = data.turns || (data.turn ? [data.turn] : []);
      state.corrections = [];
      state.reference = null;
      state.summary = null;
      state.subview = 'attempt';
      await loadProgress();
      render();
      if (!data.alreadySubmitted && data.assessment?.verdict === 'accept') burstSparkles(el);
    });
    return;
  }
  if (action === 'hint') {
    await withBusy(el, async () => {
      const data = await api(`/api/student/attempts/${state.attempt.id}/hint`, { method: 'POST', body: { level: Number(el.dataset.level) } });
      state.turns = [...state.turns, data.turn];
      render();
    });
    return;
  }
  if (action === 'send-message') {
    const text = document.getElementById('reply-text')?.value.trim() || '';
    if (!text) { toast('请先写下你的想法', 'error'); return; }
    await withBusy(el, async () => {
      const data = await api(`/api/student/attempts/${state.attempt.id}/message`, { method: 'POST', body: { text } });
      clearDraft(`reply:${state.attempt.id}`);
      if (data.turn) state.turns = [...state.turns, data.turn];
      if (data.assessment) {
        state.assessment = {
          ...(state.assessment || {}),
          verdict: data.assessment.verdict,
          findings: data.assessment.findings || [],
        };
      }
      if (data.suggestSummary) toast('连续几轮还没思路？可以点「看同构例题」让 AI 老师分步拆解');
      render();
    });
    return;
  }
  if (action === 'submit-correction') {
    const isChoice = Array.isArray(state.exercise?.options) && state.exercise.options.length > 0;
    const body = isChoice
      ? (document.querySelector('input[name="correction-choice"]:checked')?.value || '')
      : (document.getElementById('correction-body')?.value || '');
    if (!body.trim()) { toast(isChoice ? '请选一项作为订正' : '请先写下订正内容', 'error'); return; }
    await withBusy(el, async () => {
      const elapsedSec = state.exerciseStartedAt ? Math.round((Date.now() - state.exerciseStartedAt) / 1000) : null;
      const data = await api(`/api/student/attempts/${state.attempt.id}/correction`, {
        method: 'POST',
        body: { body, elapsedSec, errorTag: state.selectedErrorTag || '' },
      });
      state.selectedErrorTag = '';
      clearDraft(`corr:${state.attempt.id}`);
      state.corrections = [...state.corrections, data.correction];
      state.reference = data.reference || state.reference;
      toast(data.assessment.verdict === 'accept' ? '订正已满足可核对条件' : '订正已保存，参考答案已解锁');
      await loadProgress();
      render();
      if (data.reference) burstSparkles(el);
    });
    return;
  }
  if (action === 'make-summary') {
    await withBusy(el, async () => {
      const data = await api(`/api/student/attempts/${state.attempt.id}/summary`, { method: 'POST', body: {} });
      state.summary = data.text;
      render();
    });
    return;
  }
  if (action === 'copy-summary') {
    try { await navigator.clipboard.writeText(state.summary || ''); toast('已复制到剪贴板'); } catch { toast('复制失败', 'error'); }
    return;
  }
  if (action === 'favorite-question') {
    const latest = [...state.turns].reverse().find((t) => t.question)?.question;
    if (!latest) return;
    await withBusy(el, async () => {
      await api('/api/student/favorites', { method: 'POST', body: { text: latest, courseId: state.attempt.courseId || state.course || 'english' } });
      await loadFavorites();
      toast('已加入自查收藏');
      render();
    });
    return;
  }
  if (action === 'add-favorite') {
    const text = document.getElementById('favorite-text')?.value.trim();
    if (!text) { toast('请先输入自查问题', 'error'); return; }
    await withBusy(el, async () => {
      await api('/api/student/favorites', { method: 'POST', body: { text, courseId: state.course || 'english' } });
      await loadFavorites();
      toast('已收藏');
      render();
    });
    return;
  }
  if (action === 'del-favorite') {
    await withBusy(el, async () => {
      await api(`/api/student/favorites/${el.dataset.id}`, { method: 'DELETE' });
      await loadFavorites();
      render();
    });
    return;
  }
  if (action === 'clear-local') {
    if (!window.confirm('退出当前编号并清除本机草稿？（已提交记录保留在服务端，用原编号可续用）')) return;
    await withBusy(el, async () => {
      await api('/api/student/session/clear', { method: 'POST', body: {} });
      clearSessionStoragePreservePrefs();
      clearAllDrafts();
      resetLearnerSessionState();
      render();
      toast('已切换退出');
    });
    return;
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
        if (!body.trim()) { toast(`请先完成第 ${i + 1} 题`, 'error'); return; }
        answers.push({ exerciseId: exId, body, explanation });
      }
      payload = { course: state.retestCourse, answers };
    } else {
      const isChoice = Array.isArray(state.retest?.exercise?.options) && state.retest.exercise.options.length > 0;
      const body = isChoice
        ? (document.querySelector('input[name="retest-choice"]:checked')?.value || '')
        : (document.getElementById('retest-body')?.value || '');
      const explanation = document.getElementById('retest-explanation')?.value || '';
      if (!body.trim()) { toast(isChoice ? '请先选一项' : '请先写下复测作答', 'error'); return; }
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
      await loadRetest(state.retestCourse);
      await loadProgress();
      render();
    });
  }
});

/* ---------------- 键盘快捷键 ---------------- */

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (state.conceptGuide || state.conceptGuideLoading) { event.preventDefault(); closeGuide(); return; }
    if (state.bookDetail) { event.preventDefault(); closeBook(); return; }
    if (state.lab?.open) { event.preventDefault(); state.lab.open = false; stopLabCanvas(); render(); return; }
    if (state.focusMode) { event.preventDefault(); state.focusMode = false; render(); return; }
  }
  if ((event.key === 'Enter' || event.key === ' ') && document.activeElement?.classList?.contains('lab-token')) {
    event.preventDefault();
    document.activeElement.click();
    return;
  }
  if (state.bookDetail || !state.learner) return;

  const tag = (document.activeElement?.tagName || '').toUpperCase();
  const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  // Ctrl+Enter / Cmd+Enter 快速提交
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    if (document.activeElement?.id === 'reply-text') {
      event.preventDefault();
      root.querySelector('[data-action="send-message"]')?.click();
      return;
    }
    if (document.activeElement?.id === 'correction-body') {
      event.preventDefault();
      root.querySelector('[data-action="submit-correction"]')?.click();
      return;
    }
    if (state.nav === 'courses' && state.subview === 'exercise') {
      event.preventDefault();
      root.querySelector('[data-action="submit-first"]')?.click();
      return;
    }
  }

  if (isTyping) return;

  // 数字键 1-4 快选单选题
  if (/^[1-4]$/.test(event.key) && state.nav === 'courses') {
    const idx = Number(event.key) - 1;
    const selector = state.subview === 'exercise'
      ? 'input[name="choice"]'
      : state.subview === 'attempt' ? 'input[name="correction-choice"]' : null;
    if (selector) {
      const radios = root.querySelectorAll(selector);
      if (radios[idx]) { radios[idx].checked = true; event.preventDefault(); }
    }
    return;
  }

  // H 键快速请求一级提示
  if ((event.key === 'h' || event.key === 'H') && state.nav === 'courses' && state.subview === 'attempt') {
    event.preventDefault();
    root.querySelector('[data-action="hint"][data-level="1"]')?.click();
  }
});

let notesSearchTimer = null;
let notesSearchSeq = 0;

function triggerSearchUpdate(target) {
  if (!target) return;
  if (target.id === 'course-filter') {
    state.courseFilter = target.value;
    const box = document.getElementById('course-grid-cards');
    if (box) box.innerHTML = renderCourseCards();
    return;
  }
  if (target.id === 'lib-q') { state.libraryQuery = target.value; refreshLibraryResults(); return; }
  if (target.id === 'all-notes-q') {
    state.allNotesQuery = target.value;
    clearTimeout(notesSearchTimer);
    const seq = ++notesSearchSeq;
    notesSearchTimer = setTimeout(() => {
      loadAllBookNotes().then(() => {
        if (seq !== notesSearchSeq) return;
        const box = document.getElementById('all-notes-results');
        if (box) box.innerHTML = renderAllNotesItems();
      });
    }, 250);
    return;
  }
  if (target.id === 'exercise-filter') { state.exerciseFilter = target.value; state.exerciseLimit = PAGE_SIZE; renderExerciseItems(); }
}

root.addEventListener('compositionend', (event) => {
  triggerSearchUpdate(event.target);
});

root.addEventListener('input', (event) => {
  if (event.target.id === 'entry-code') { state.entryCode = event.target.value; return; }
  if (['course-filter', 'lib-q', 'all-notes-q', 'exercise-filter'].includes(event.target.id)) {
    if (event.isComposing) return;
    triggerSearchUpdate(event.target);
    return;
  }
  if (event.target.id === 'lab-p1') {
    state.lab.p1 = Number(event.target.value) || 0;
    const label = document.getElementById('lab-p1-val');
    if (label) label.textContent = String(state.lab.p1);
    return;
  }
  if (event.target.id === 'lab-p2') {
    state.lab.p2 = Number(event.target.value) || 0;
    const label = document.getElementById('lab-p2-val');
    if (label) label.textContent = String(state.lab.p2);
    return;
  }
  if (event.target.id === 'shelf-progress-range') {
    const label = document.getElementById('shelf-progress-label');
    if (label) label.textContent = `${event.target.value}%`;
    return;
  }
  if (event.target.id === 'first-body' && state.exercise) { setDraft(`first:${state.exercise.id}`, event.target.value); return; }
  if (event.target.id === 'scratchpad-body') {
    const exId = event.target.dataset.exId || state.exercise?.id;
    const val = event.target.value;
    if (exId) setDraft(`scratch:${exId}`, val);
    const prev = document.getElementById('scratchpad-preview');
    if (prev) prev.innerHTML = val.trim() ? richText(val) : '<span class="tiny muted">输入文字或 $LaTeX$ 公式后，此处实时渲染预览…</span>';
    return;
  }
  if (event.target.id === 'reply-text' && state.attempt) { setDraft(`reply:${state.attempt.id}`, event.target.value); return; }
  if (event.target.id === 'correction-body' && state.attempt) { setDraft(`corr:${state.attempt.id}`, event.target.value); }
});

window.addEventListener('hashchange', async () => {
  if (!state.learner) return;
  const h = window.location.hash.replace(/^#/, '');
  if (!h) return;
  const [seg, arg] = h.split('/');
  if (seg === 'course' && arg) { await openCourse(decodeURIComponent(arg)); return; }
  if (seg === 'exam' && arg) { await resumeExamSession(decodeURIComponent(arg)); render(); return; }
  if (seg === 'exercise' && arg) { await openExercise(Number(arg)); return; }
  if (seg === 'attempt' && arg) { await openAttempt(Number(arg)); return; }
  const simple = ['today', 'ask', 'courses', 'progress', 'mastery', 'review', 'notifications', 'retest', 'favorites', 'library', 'ai-config', 'privacy'];
  if (simple.includes(seg) && state.nav !== seg) {
    state.nav = seg;
    if (seg === 'courses') state.subview = 'grid';
    if (seg === 'ask') await loadCustomQuestions();
    if (seg === 'library') { if (!state.libraryLoaded) await loadLibrary(); if (!state.shelf) await loadShelf(); }
    if (seg === 'ai-config') await loadAiConfig();
    if (seg === 'privacy') await loadPrivacy();
    render();
  }
});

async function saveExamDrafts(exam) {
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

root.addEventListener('input', (event) => {
  if (event.target.id === 'cmdk-input') {
    state.cmdkQuery = event.target.value;
    state.cmdkIndex = 0;
    const list = document.getElementById('cmdk-list');
    if (list) list.innerHTML = renderCmdkItems();
    return;
  }
  const card = event.target.closest('.exam-q-card');
  const exam = state.examSession;
  if (!card || !exam || exam.result || performance.now() >= exam.deadline) return;
  const id = card.dataset.examExId;
  exam.drafts[id] = event.target.value;
  exam.pendingDrafts[id] = event.target.value;
  // 同步刷新题号导航的已答高亮与顶部已答计数
  const idx = exam.items.findIndex((it) => String(it.id) === String(id));
  if (idx >= 0) {
    const dot = document.querySelector(`.exam-dot[data-idx="${idx}"]`);
    if (dot && !dot.classList.contains('is-flagged')) {
      dot.classList.toggle('is-answered', Boolean(String(event.target.value || '').trim()));
    }
  }
  const countEl = document.getElementById('exam-answered-count');
  if (countEl) {
    countEl.textContent = String(Object.values(exam.drafts || {}).filter((v) => String(v || '').trim()).length);
  }
  clearTimeout(exam.saveDelay);
  if (event.target.type === 'radio' || exam.deadline - performance.now() < 1000) {
    void saveExamDrafts(exam);
  } else {
    exam.saveDelay = setTimeout(() => {
      if (Object.keys(exam.pendingDrafts).length) void saveExamDrafts(exam);
    }, 300);
  }
});

root.addEventListener('change', async (event) => {
  if (event.target.id === 'lib-course') { state.libraryCourse = event.target.value; refreshLibraryResults(); return; }
  if (event.target.id === 'lib-category') { state.libraryCategory = event.target.value; refreshLibraryResults(); return; }
  if (event.target.id === 'lib-kind') { state.libraryKind = event.target.value; refreshLibraryResults(); return; }
  if (event.target.id === 'lab-p1') {
    state.lab.p1 = Number(event.target.value) || 0;
    const label = document.getElementById('lab-p1-val');
    if (label) label.textContent = String(state.lab.p1);
    return;
  }
  if (event.target.id === 'lab-p2') {
    state.lab.p2 = Number(event.target.value) || 0;
    const label = document.getElementById('lab-p2-val');
    if (label) label.textContent = String(state.lab.p2);
    return;
  }
  if (event.target.id === 'shelf-progress-range') { await setShelfProgress(event.target.value); return; }
  if (event.target.id === 'retest-course-select') {
    await loadRetest(event.target.value);
    render();
    return;
  }
  if (event.target.id === 'mastery-course-select') {
    await loadMasteryDetail(event.target.value);
    render();
  }
});

document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    if (!state.learner) return;
    event.preventDefault();
    state.cmdkOpen = !state.cmdkOpen;
    state.cmdkQuery = '';
    state.cmdkIndex = 0;
    render();
    if (state.cmdkOpen) document.getElementById('cmdk-input')?.focus();
    return;
  }
  if (!state.cmdkOpen) return;
  if (event.key === 'Escape') {
    state.cmdkOpen = false;
    render();
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const items = Array.from(document.querySelectorAll('#cmdk-list .cmdk-item'));
    if (!items.length) return;
    event.preventDefault();
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    state.cmdkIndex = (state.cmdkIndex + delta + items.length) % items.length;
    items.forEach((el, i) => el.classList.toggle('is-active', i === state.cmdkIndex));
    items[state.cmdkIndex]?.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (event.key === 'Enter') {
    const active = document.querySelector('#cmdk-list .cmdk-item.is-active') || document.querySelector('#cmdk-list .cmdk-item');
    if (active) {
      event.preventDefault();
      active.click();
    }
  }
});

boot();
