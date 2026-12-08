import { state, api, esc, toast, fmtTime, fmtDate, triggerRender, ensureShareConsent } from '../lib/core.js';

const SHELF_LABELS = { want: '想读', reading: '在读', done: '读完' };
const SHELF_ORDER = ['reading', 'want', 'done'];

const ACCESS_GROUPS = [
  { key: 'campus', title: '校园网 / CARSI', hint: '需在校园网 IP 内，或用学校 VPN / CARSI 账号认证' },
  { key: 'publisher', title: '出版社官方', hint: '出版社自建平台，部分可在线阅读或需购买' },
  { key: 'open', title: '开放获取（免费）', hint: '不限 IP，可直接阅读或下载，多为英文' },
  { key: 'public', title: '公共图书馆', hint: '免费注册可用，馆内终端能访问更多库' },
  { key: 'search', title: '馆藏与版本检索', hint: '查全国馆藏、版本与定价' },
];

export async function loadLibrary() {
  try {
    const data = await api('/api/books');
    state.library = data.books || [];
    state.libraryFacets = data.facets || { categories: [], kinds: [], courses: [] };
    state.libraryLoaded = true;
  } catch {
    state.library = [];
    state.libraryLoaded = true;
  }
}

export async function loadShelf() {
  try {
    state.shelf = await api('/api/books/shelf');
  } catch {
    state.shelf = { items: [], counts: { want: 0, reading: 0, done: 0 }, notes: 0, loans: [] };
  }
}

export function filteredLibrary() {
  const q = state.libraryQuery.trim().toLowerCase();
  return state.library.filter((b) => {
    if (state.libraryCourse && !(b.courses || []).includes(state.libraryCourse)) return false;
    if (state.libraryCategory && b.category !== state.libraryCategory) return false;
    if (state.libraryKind && b.kind !== state.libraryKind) return false;
    if (!q) return true;
    const hay = [b.title, b.subtitle, b.authors, b.publisher, b.isbn, b.chapters, b.summary, ...(b.courseNames || [])]
      .filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  });
}

function shelfEntryFor(bookId) {
  return (state.shelf?.items || []).find((item) => item.book.id === bookId) || null;
}

function renderLibraryAlerts() {
  const loans = state.shelf?.loans || [];
  if (!loans.length) return '';
  const overdue = loans.filter((l) => l.overdue);
  return `
  <div class="lib-alert ${overdue.length ? 'lib-alert-danger' : ''}">
    <span>${overdue.length ? `有 ${overdue.length} 本书超过 14 天阅读计划期限` : `正在进行的 14 天阅读计划：${loans.length} 本`}</span>
    <span class="lib-alert-items">${loans.map((l) => `<button class="chip chip-btn" data-action="open-book" data-id="${l.bookId}">${esc(l.title)} · 截止 ${fmtDate(l.dueAt)}</button>`).join('')}</span>
  </div>`;
}

function renderBookCard(book) {
  const palette = book.category.includes('开放获取') ? 'oer' : book.category.includes('408') ? 'pro' : book.category.includes('通识') ? 'gen' : 'base';
  const entry = shelfEntryFor(book.id);
  const badgeClass = book.kind === '参考书' ? 'badge-warn' : book.kind === '开放教材' ? 'badge-info' : 'badge-ok';
  return `
  <article class="book-card" data-palette="${palette}" data-action="open-book" data-id="${book.id}" tabindex="0" role="button" aria-label="查看《${esc(book.title)}》">
    <div class="book-cover" aria-hidden="true"><span>${esc(book.title.slice(0, 2))}</span></div>
    <div class="book-body">
      <div class="book-top">
        <h3 class="book-title">${esc(book.title)}</h3>
        <span class="badge ${badgeClass}">${esc(book.kind)}</span>
      </div>
      <div class="book-sub">${esc([book.edition, book.publisher, book.year].filter(Boolean).join(' · '))}</div>
      <div class="book-authors">${esc(book.authors)}</div>
      ${book.chapters ? `<div class="book-chapters">${esc(book.chapters)}</div>` : ''}
      <div class="book-tags">
        ${entry ? `<span class="chip chip-shelf">${SHELF_LABELS[entry.status]}${entry.progress ? ` ${entry.progress}%` : ''}</span>` : ''}
        ${book.ebookStatus === 'yes' ? '<span class="chip chip-shelf">有电子版</span>' : ''}
        ${(book.courseNames || []).slice(0, 2).map((n) => `<span class="chip">${esc(n)}</span>`).join('')}
        ${(book.courseNames || []).length > 2 ? `<span class="chip">+${book.courseNames.length - 2}</span>` : ''}
      </div>
    </div>
  </article>`;
}

export function renderLibraryResults() {
  const list = filteredLibrary();
  if (!list.length) {
    return '<div class="empty">没有匹配的书目，试试换个关键词、作者、ISBN 或清空筛选。</div>';
  }
  return `
  <div class="lib-count tiny muted">共找到 ${list.length} 本${state.libraryQuery ? `，按与「${esc(state.libraryQuery)}」的相关度排列` : ''} · 点击任意一本书看阅读入口、进度与笔记</div>
  <div class="book-grid">
    ${list.map((b) => renderBookCard(b)).join('')}
  </div>`;
}

function renderShelfCard(item) {
  const book = item.book;
  const palette = book.category.includes('开放获取') ? 'oer' : book.category.includes('408') ? 'pro' : book.category.includes('通识') ? 'gen' : 'base';
  return `
  <article class="book-card" data-palette="${palette}" data-action="open-book" data-id="${book.id}" tabindex="0" role="button">
    <div class="book-cover" aria-hidden="true"><span>${esc(book.title.slice(0, 2))}</span></div>
    <div class="book-body">
      <div class="book-top">
        <h3 class="book-title">${esc(book.title)}</h3>
        <span class="badge badge-neutral">${SHELF_LABELS[item.status]}</span>
      </div>
      <div class="book-sub">${esc([book.edition, book.publisher].filter(Boolean).join(' · '))}</div>
      <div class="shelf-progress" aria-label="阅读进度 ${item.progress}%">
        <div class="shelf-progress-bar" style="width:${item.progress}%"></div>
      </div>
      <div class="book-tags">
        <span class="chip">${item.progress}%</span>
        ${item.noteCount ? `<span class="chip">笔记 ${item.noteCount}</span>` : ''}
        ${item.loan ? `<span class="chip ${item.loan.overdue ? 'chip-danger' : 'chip-warn'}">阅读计划${item.loan.overdue ? '·已到期' : ` · 剩 ${item.loan.daysLeft} 天`}</span>` : ''}
      </div>
    </div>
  </article>`;
}

function renderShelfBoard() {
  const shelf = state.shelf;
  if (!shelf) return '<div class="empty">正在加载书架…</div>';
  const items = shelf.items || [];
  if (!items.length) {
    return `<div class="empty">
      书架还是空的。去「馆藏检索」里点开一本书，选「想读 / 在读 / 读完」加进来。
      <div style="margin-top:12px"><button class="btn btn-sm btn-primary" data-action="lib-tab" data-tab="search">去检索</button></div>
    </div>`;
  }
  const groups = SHELF_ORDER
    .map((status) => ({ status, rows: items.filter((item) => item.status === status) }))
    .filter((group) => group.rows.length);

  return groups.map((group) => `
    <div class="shelf-group">
      <div class="shelf-group-head">
        <h2 class="shelf-title">${SHELF_LABELS[group.status]}</h2>
        <span class="tiny muted">${group.rows.length} 本</span>
      </div>
      <div class="book-grid">
        ${group.rows.map((item) => renderShelfCard(item)).join('')}
      </div>
    </div>`).join('');
}

let allNotesReqSeq = 0;

export async function loadAllBookNotes() {
  const seq = ++allNotesReqSeq;
  try {
    const q = state.allNotesQuery ? `?q=${encodeURIComponent(state.allNotesQuery)}` : '';
    const data = await api(`/api/books/notes${q}`);
    if (seq !== allNotesReqSeq) return;
    state.allBookNotes = data.notes || [];
  } catch {
    if (seq !== allNotesReqSeq) return;
    state.allBookNotes = [];
  }
}

export function renderAllNotesItems() {
  const notes = state.allBookNotes || [];
  if (!notes.length) {
    return '<div class="empty">还没有匹配的读书笔记。点开任意一本教材即可记录笔记。</div>';
  }
  return `
  <div class="stack">
    ${notes.map((n) => `
      <div class="panel" style="padding:14px 16px">
        <div class="row" style="justify-content:space-between;margin-bottom:6px">
          <div class="row tight">
            <button class="chip chip-btn" data-action="open-book" data-id="${n.bookId}">《${esc(n.bookTitle)}》↗</button>
            ${n.chapter ? `<span class="chip">${esc(n.chapter)}</span>` : ''}
          </div>
          <div class="row tight">
            <span class="tiny muted">${fmtTime(n.createdAt)}</span>
            <button class="btn btn-xs btn-ghost" data-action="delete-note" data-id="${n.id}" aria-label="删除笔记">删除</button>
          </div>
        </div>
        <div class="small" style="white-space:pre-wrap">${esc(n.body)}</div>
      </div>`).join('')}
  </div>`;
}

function renderAllNotesBoard() {
  return `
  <div class="lib-bar" style="margin-bottom:14px">
    <div class="search-box grow">
      <input type="text" id="all-notes-q" aria-label="检索全部读书笔记" placeholder="按书名、章节或笔记关键词检索…" value="${esc(state.allNotesQuery || '')}">
      <span class="search-kbd">/</span>
    </div>
    <button class="btn btn-sm" data-action="export-notes-md">导出 Markdown</button>
    <button class="btn btn-sm" data-action="print-study-sheet">打印 / PDF</button>
  </div>
  <div id="all-notes-results">${renderAllNotesItems()}</div>`;
}

export function renderLibraryView() {
  const { categories = [], kinds = [], courses = [] } = state.libraryFacets;
  const shelfCount = state.shelf ? (state.shelf.items?.length || 0) : 0;
  const notesCount = state.shelf ? (state.shelf.notes || 0) : 0;
  const isShelf = state.libraryTab === 'shelf';
  const isNotes = state.libraryTab === 'notes';

  return `
  <div class="page-header">
    <div>
      <h1>电子图书馆</h1>
      <p>大一课程对应的标准教材、408 参考书与经典读物。只收书目元数据与合法阅读入口，支持个人书架、阅读进度与跨书笔记检索。</p>
    </div>
    <div class="seg-tabs" role="tablist">
      <button class="seg-tab ${!isShelf && !isNotes ? 'active' : ''}" data-action="lib-tab" data-tab="search" role="tab">馆藏检索 <span class="mono tiny">${state.library.length}</span></button>
      <button class="seg-tab ${isShelf ? 'active' : ''}" data-action="lib-tab" data-tab="shelf" role="tab">我的书架 <span class="mono tiny">${shelfCount}</span></button>
      <button class="seg-tab ${isNotes ? 'active' : ''}" data-action="lib-tab" data-tab="notes" role="tab">全部笔记 <span class="mono tiny">${notesCount}</span></button>
    </div>
  </div>

  ${renderLibraryAlerts()}

  ${isShelf ? renderShelfBoard() : isNotes ? renderAllNotesBoard() : `
  <div class="lib-bar">
    <div class="search-box grow">
      <input type="text" id="lib-q" aria-label="检索教材" placeholder="搜书名、作者、出版社、ISBN 或章节关键词…" value="${esc(state.libraryQuery)}">
      <span class="search-kbd">/</span>
    </div>
    <select id="lib-course" aria-label="按课程筛选">
      <option value="">全部课程</option>
      ${courses.map((c) => `<option value="${esc(c.code)}" ${state.libraryCourse === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
    </select>
    <select id="lib-category" aria-label="按分类筛选">
      <option value="">全部分类</option>
      ${categories.map((c) => `<option value="${esc(c)}" ${state.libraryCategory === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
    </select>
    <select id="lib-kind" aria-label="按类型筛选">
      <option value="">全部类型</option>
      ${kinds.map((k) => `<option value="${esc(k)}" ${state.libraryKind === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}
    </select>
  </div>

  <div id="lib-results">${state.libraryLoaded ? renderLibraryResults() : '<div class="empty">正在加载书目…</div>'}</div>`}`;
}

function renderAccessSection(access) {
  if (!access) return '<div class="tiny muted">暂无获取途径信息。</div>';
  const groups = ACCESS_GROUPS
    .map((group) => ({
      ...group,
      items: group.key === 'campus'
        ? [...(access.campus || []), access.agency].filter(Boolean)
        : (access[group.key] || []),
    }))
    .filter((group) => group.items.length);

  return groups.map((group) => `
    <div class="access-group">
      <div class="access-head">
        <span class="access-title">${esc(group.title)}</span>
        <span class="tiny muted">${esc(group.hint)}</span>
      </div>
      <div class="access-list">
        ${group.items.map((item) => `
          <a class="access-item" href="${esc(item.url || item.href)}" target="_blank" rel="noreferrer noopener">
            <span class="access-name">${esc(item.name || item.label)} ↗</span>
            ${item.note ? `<span class="access-note">${esc(item.note)}</span>` : ''}
          </a>`).join('')}
      </div>
    </div>`).join('');
}

export function renderBookModal() {
  const detail = state.bookDetail;
  if (!detail) return '';
  if (state.bookDetailLoading) {
    return '<div class="modal-backdrop" data-action="close-book"><div class="modal book-modal"><div class="empty">正在打开…</div></div></div>';
  }
  const { book, shelf, loan, notes = [] } = detail;
  const status = shelf?.status || '';
  return `
  <div class="modal-backdrop" data-action="close-book">
    <div class="modal book-modal" role="dialog" aria-modal="true" aria-label="《${esc(book.title)}》">
      <div class="modal-head">
        <div>
          <h2 class="book-modal-title">${esc(book.title)}</h2>
          <div class="book-sub">${esc([book.edition, book.publisher, book.year].filter(Boolean).join(' · '))}</div>
          <div class="book-authors">${esc(book.authors)}</div>
        </div>
        <button class="btn btn-sm btn-ghost" data-action="close-book" aria-label="关闭">✕</button>
      </div>

      <div class="book-modal-meta">
        ${book.isbn ? `<span class="mono tiny">ISBN ${esc(book.isbn)}</span>` : '<span class="tiny muted">ISBN 未收录</span>'}
        <span class="chip">${esc(book.category)}</span>
        <span class="badge ${book.kind === '参考书' ? 'badge-warn' : book.kind === '开放教材' ? 'badge-info' : 'badge-ok'}">${esc(book.kind)}</span>
        ${book.ebookStatus === 'yes' ? '<span class="chip chip-shelf">有电子版</span>' : book.ebookStatus === 'no' ? '<span class="chip">无电子版</span>' : ''}
        ${(book.courses || []).length
          ? book.courses.map((code, idx) => `<button type="button" class="chip chip-btn" data-action="book-go-course" data-code="${esc(code)}">📚 去练《${esc(book.courseNames?.[idx] || code)}》→</button>`).join('')
          : (book.courseNames || []).map((n) => `<span class="chip">${esc(n)}</span>`).join('')}
      </div>

      <div class="book-modal-section">
        <div class="section-label">我的书架与阅读进度</div>
        <div class="shelf-actions">
          ${SHELF_ORDER.map((key) => `
            <button class="btn btn-sm ${status === key ? 'btn-primary' : ''}" data-action="shelf-set" data-status="${key}">
              ${SHELF_LABELS[key]}
            </button>`).join('')}
          ${status ? '<button class="btn btn-sm btn-ghost" data-action="shelf-remove">移出书架</button>' : ''}
        </div>
        ${shelf ? `
        <div class="shelf-progress-ctrl" style="margin-top:12px">
          <div class="row" style="justify-content:space-between;margin-bottom:4px">
            <span class="tiny muted">手动拖动调整已读进度</span>
            <span class="tiny mono" id="shelf-progress-label">${shelf.progress}%</span>
          </div>
          <input type="range" id="shelf-progress-range" min="0" max="100" step="5" value="${shelf.progress}" aria-label="阅读进度百分比">
        </div>` : ''}
      </div>

      <div class="book-modal-section">
        <div class="section-label">14 天阅读计划（非实体借阅）</div>
        ${loan ? `
          <div class="loan-box ${loan.overdue ? 'loan-overdue' : ''}">
            <div><strong>进行中</strong> · 目标完成日 ${fmtDate(loan.dueAt)}${loan.overdue ? ' · <span class="danger-text">已超过计划日期</span>' : ` · 还剩 ${loan.daysLeft} 天`}${loan.renewals ? ` · 已续期 ${loan.renewals}/2 次` : ''}</div>
            <div class="row tight">
              <button class="btn btn-sm" data-action="renew-book" ${loan.renewals >= 2 ? 'disabled title="每轮最多续期 2 次"' : ''}>续期 +7 天</button>
              <button class="btn btn-sm btn-ghost" data-action="return-book">结束计划</button>
            </div>
          </div>` : `
          <div class="loan-box">
            <div>为这本书设一个 14 天阅读打卡目标（仅用于自我督促，不对接实体馆藏）。</div>
            <button class="btn btn-sm btn-primary" data-action="borrow-book">开启 14 天计划</button>
          </div>`}
      </div>

      ${book.chapters ? `
      <div class="book-modal-section">
        <div class="section-label">对应章节</div>
        <p class="small">${esc(book.chapters)}</p>
      </div>` : ''}

      ${book.summary ? `
      <div class="book-modal-section">
        <div class="section-label">简介</div>
        <p class="small muted">${esc(book.summary)}</p>
      </div>` : ''}

      <div class="book-modal-section">
        <div class="section-label">获取途径</div>
        <p class="tiny muted" style="margin:0 0 12px">
          本馆只收书目与章节信息，不提供教材正文。下面按「校园网 / CARSI → 出版社官方 → 开放获取 → 馆藏检索」排列，能否打开取决于你学校是否订购。
        </p>
        ${renderAccessSection(detail.access)}
      </div>

      <div class="book-modal-section">
        <div class="section-label">阅读笔记 ${notes.length ? `· ${notes.length} 条` : ''}</div>
        <textarea id="book-note-input" rows="3" placeholder="记下这一章的重点、疑问，或者你打算怎么用这本书…" aria-label="新增阅读笔记"></textarea>
        <div class="note-actions">
          <input id="book-note-chapter" type="text" placeholder="章节（可选，如：第3章）" aria-label="章节" maxlength="80">
          <button class="btn btn-sm btn-primary" data-action="add-note">添加笔记</button>
        </div>
        <div class="note-list">
          ${notes.length ? notes.map((note) => `
            <div class="note-item">
              <div class="note-head">
                ${note.chapter ? `<span class="chip">${esc(note.chapter)}</span>` : ''}
                <span class="tiny muted">${fmtTime(note.createdAt)}</span>
                <button class="btn btn-xs btn-ghost note-del" data-action="delete-note" data-id="${note.id}" aria-label="删除笔记">删除</button>
              </div>
              <div class="note-body">${esc(note.body)}</div>
            </div>`).join('') : '<div class="tiny muted">还没有笔记。</div>'}
        </div>
      </div>
    </div>
  </div>`;
}

export async function openBook(id) {
  state.bookDetail = { book: { title: '', id }, loading: true };
  state.bookDetailLoading = true;
  triggerRender();
  try {
    const data = await api(`/api/books/${id}`);
    state.bookDetail = data;
    state.bookDetailLoading = false;
    triggerRender();
  } catch (err) {
    state.bookDetail = null;
    state.bookDetailLoading = false;
    toast(err.message || '打开书目失败', 'error');
    triggerRender();
  }
}

export function closeBook() {
  state.bookDetail = null;
  state.bookDetailLoading = false;
  triggerRender();
}

async function refreshBookDetail() {
  const jobs = [loadShelf()];
  if (state.libraryTab === 'notes' || (state.allBookNotes && state.allBookNotes.length)) {
    jobs.push(loadAllBookNotes());
  }
  if (state.bookDetail?.book?.id) {
    const data = await api(`/api/books/${state.bookDetail.book.id}`);
    state.bookDetail = data;
  }
  await Promise.allSettled(jobs);
  triggerRender();
}

export async function setShelfStatus(status) {
  const id = state.bookDetail?.book?.id;
  if (!id) return;
  if (!(await ensureShareConsent('将教材加入书架'))) return;
  const progress = status === 'done' ? 100 : (state.bookDetail?.shelf?.progress ?? 10);
  await api(`/api/books/${id}/shelf`, { method: 'PUT', body: { status, progress } });
  toast(`已标记为「${SHELF_LABELS[status]}」`);
  await refreshBookDetail();
}

export async function setShelfProgress(progress) {
  const id = state.bookDetail?.book?.id;
  if (!id) return;
  if (!(await ensureShareConsent('更新阅读进度'))) return;
  const p = Math.max(0, Math.min(100, Number(progress) || 0));
  const curStatus = state.bookDetail?.shelf?.status || 'reading';
  const nextStatus = p >= 100 ? 'done' : (curStatus === 'done' ? 'reading' : curStatus);
  await api(`/api/books/${id}/shelf`, { method: 'PUT', body: { status: nextStatus, progress: p } });
  await refreshBookDetail();
}

export async function removeFromShelf() {
  const id = state.bookDetail?.book?.id;
  if (!id) return;
  await api(`/api/books/${id}/shelf`, { method: 'DELETE' });
  toast('已移出书架');
  await refreshBookDetail();
}

export async function borrowBook() {
  const id = state.bookDetail?.book?.id;
  if (!id) return;
  if (!(await ensureShareConsent('开启 14 天阅读计划'))) return;
  try {
    await api(`/api/books/${id}/borrow`, { method: 'POST', body: {} });
    toast('已开启 14 天阅读计划');
    await refreshBookDetail();
  } catch (err) {
    toast(err.message || '开启计划失败', 'error');
  }
}

export async function returnBook() {
  const id = state.bookDetail?.book?.id;
  if (!id) return;
  try {
    await api(`/api/books/${id}/return`, { method: 'POST', body: {} });
    toast('已结束阅读计划');
    await refreshBookDetail();
  } catch (err) {
    toast(err.message || '结束计划失败', 'error');
  }
}

export async function renewBook() {
  const id = state.bookDetail?.book?.id;
  if (!id) return;
  try {
    const res = await api(`/api/books/${id}/renew`, { method: 'POST', body: {} });
    toast(`已续期 7 天（已续 ${res.loan?.renewals || 1}/2 次）`);
    await refreshBookDetail();
  } catch (err) {
    toast(err.message || '续期失败', 'error');
  }
}

export async function addBookNote() {
  const id = state.bookDetail?.book?.id;
  const input = document.getElementById('book-note-input');
  const chapter = document.getElementById('book-note-chapter');
  const body = input?.value.trim() || '';
  if (!body) { toast('笔记内容不能为空', 'error'); return; }
  if (!(await ensureShareConsent('保存阅读笔记'))) return;
  try {
    await api(`/api/books/${id}/notes`, { method: 'POST', body: { body, chapter: chapter?.value.trim() || '' } });
    toast('笔记已保存');
    await refreshBookDetail();
  } catch (err) {
    toast(err.message || '保存笔记失败', 'error');
  }
}

export async function deleteBookNote(noteId) {
  try {
    await api(`/api/books/notes/${noteId}`, { method: 'DELETE' });
    toast('笔记已删除');
    await refreshBookDetail();
  } catch (err) {
    toast(err.message || '删除失败', 'error');
  }
}

export function refreshLibraryResults() {
  const box = document.getElementById('lib-results');
  if (box) box.innerHTML = renderLibraryResults();
}
