// Central Brain UI — framework-free. All server data is escaped with esc() before rendering.
// One shell, two overviews of the same goals: a board of lit tiles on phones, and on wide screens a
// map where each goal is a line with one point per success criterion. Decisions are made in place.
import { renderMarkdown } from './markdown.js';
import { ACTIVE_RUN, GROUPS, TERMINAL, approvalTitle, groupOf, grouped, latestEvidence, requestText, stateIcon, stateText, waits } from './state.js';

const $ = id => document.getElementById(id);
const view = $('view');
const needsEl = $('needs');
const banner = $('banner');
const sideNav = $('side-nav');
const sidebar = $('sidebar');
const scrim = $('scrim');
const scopeTitle = $('scope-title');
const sideSearch = $('side-search');
const phone = window.matchMedia('(max-width: 860px)');

let current = { page: 'home', goalId: null, project: 'all' };
let reloadTimer = null;
let renderSeq = 0;               // a render writes the view only if no newer render started
const stale = seq => seq !== renderSeq;
// Checked right before a render replaces the page: text typed while the data was loading must survive.
const superseded = seq => {
  if (stale(seq)) return true;
  if (discardDraft || !hasDraft()) { if (carryDraft) keepDrafts(); return false; }
  markStale();
  return true;
};
let carryDraft = false;           // true while that refresh must keep the text typed on this page
let discardDraft = false;         // true while a refresh the user asked for runs
let allGoals = [];
let needsCount = 0;
let audit = null;                 // night audit: reports and proposals, null until loaded
let lastGroup = new Map();       // goal id -> group at the last render, to mark what changed

const RUN_LABEL = {
  queued: 'Worker queued', starting: 'Worker starting', working: 'Worker running',
  waiting_answers: 'Worker waits for your answers', waiting_approval: 'Worker waits for your approval',
  stopped: 'Worker stopped', completed: 'Worker finished', failed: 'Worker failed',
};
const FILTERS = [['active', 'Active'], ['needs', 'Needs you'], ['done', 'Finished'], ['all', 'All']];
const BOARD_CAP = 6;             // tiles shown above waiting decisions, so a decision stays on the first screen
const DECISION_CAP = 5;

const ICONS = {
  plus: '<path d="M10 4v12M4 10h12"/>',
  close: '<path d="M5 5l10 10M15 5L5 15"/>',
  back: '<path d="M12 4l-6 6 6 6"/>',
  check: '<path d="M4 10.5l4 4 8-9"/>',
  board: '<rect x="3" y="3" width="6" height="6"/><rect x="11" y="3" width="6" height="6"/><rect x="3" y="11" width="6" height="6"/><rect x="11" y="11" width="6" height="6"/>',
  folder: '<path d="M3 5h5l2 2h7v9H3z"/>',
  hand: '<path d="M10 3v8M10 15v1.5"/><circle cx="10" cy="10" r="8"/>',
  needs: '<path d="M10 3.5v8M10 15.5v1"/>',
  running: '<path d="M6 4l9 6-9 6z" fill="currentColor"/>',
  stuck: '<path d="M7 4v12M13 4v12"/>',
  idle: '<circle cx="10" cy="10" r="5.5"/>',
  done: '<path d="M4 10.5l4 4 8-9"/>',
  failed: '<path d="M5 5l10 10M15 5L5 15"/>',
  cancelled: '<circle cx="10" cy="10" r="7"/><path d="M5.5 14.5l9-9"/>',
  search: '<circle cx="8.5" cy="8.5" r="5"/><path d="M12.5 12.5L17 17"/>',
  alert: '<path d="M10 3L18 17H2z"/><path d="M10 8v4M10 14.5v.3"/>',
  offline: '<path d="M3 3l14 14M5 9a8 8 0 0 1 3-1.7M12.5 7.5A8 8 0 0 1 15 9M8 12.5a3.5 3.5 0 0 1 4 0M10 16v.2"/>',
  question: '<path d="M7 7.5a3 3 0 1 1 4.2 2.7c-.8.4-1.2 1-1.2 1.8M10 15v1"/>',
  decision: '<path d="M4 10h5l5-5M9 10l5 5"/>',
  audit: '<path d="M15.5 12.5A7 7 0 0 1 7.5 4.5a7 7 0 1 0 8 8z"/>',
  memory: '<path d="M4 3h10a2 2 0 0 1 2 2v12H6a2 2 0 0 1-2-2zM4 14h12M7.5 7h5"/>',
  learning: '<path d="M7 13.5a5 5 0 1 1 6 0V15H7zM8 18h4"/>',
  knowledge: '<path d="M5 3h10v14H5zM8 7h4M8 10.5h4"/>',
  down: '<path d="M10 4v12M5 11l5 5 5-5"/>',
};
const icon = (name, size = 18) => `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true">${ICONS[name]}</svg>`;

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const goalHref = id => `#/goal/${encodeURIComponent(id)}`;
const clock = ts => (ts ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
const dayOf = ts => (ts ? new Date(ts).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) : '');
function ago(ts) {
  if (!ts) return '';
  const s = (Date.now() - new Date(ts).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return dayOf(ts);
}

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, body === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch { throw new Error('Central Brain did not answer. Check that the Mac is awake and on the network'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (HTTP ${res.status})`), { status: res.status });
  return data;
}

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  if (kind === 'bad') el.insertAdjacentHTML('afterbegin', icon('alert', 20));
  $('toasts').replaceChildren(el);   // only the newest message, so toasts never cover the page
  setTimeout(() => el.remove(), kind === 'bad' ? 7000 : 3500);
}

// ---------- shell: static icons, project drawer ----------
document.querySelectorAll('[data-icon]').forEach(el => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon, 20)));
$('close-side').innerHTML = icon('close', 20);
$('back').innerHTML = icon('back', 20);

function syncDrawer() {          // a closed drawer must not take focus on phones
  const open = sidebar.classList.contains('open');
  sidebar.inert = phone.matches && !open;
  $('open-side').setAttribute('aria-expanded', String(open));
  scrim.hidden = !(open && phone.matches);
}
function openSide() { sidebar.classList.add('open'); syncDrawer(); $('close-side').focus(); }
function closeSide(restore = false) {
  if (!sidebar.classList.contains('open')) return;
  sidebar.classList.remove('open'); syncDrawer();
  if (restore) $('open-side').focus();
}
phone.addEventListener('change', () => { syncDrawer(); if (current.page === 'home' && !hasDraft()) refresh(); });
$('open-side').addEventListener('click', openSide);
$('close-side').addEventListener('click', () => closeSide(true));
scrim.addEventListener('click', () => closeSide(true));
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSide(true); });
sidebar.addEventListener('click', e => { if (e.target.closest('a')) closeSide(); });
$('skip').addEventListener('click', e => { e.preventDefault(); view.focus(); });
sideSearch.addEventListener('change', () => {
  sessionStorage.q = sideSearch.value.trim();
  if (current.page !== 'home') location.hash = `#/p/${encodeURIComponent(current.project)}`; else refresh();
  closeSide();
});
$('reload-now').addEventListener('click', () => refresh({ discard: true, carry: true }));

function renderSidebar() {
  const by = new Map();
  for (const g of allGoals) {
    const key = g.project?.id ?? 'unassigned';
    const e = by.get(key) ?? { key, name: g.project?.name ?? 'No project', count: 0, waits: 0 };
    e.count += 1; e.waits += waits(g); by.set(key, e);
  }
  const projects = [...by.values()].filter(e => e.key !== 'unassigned')
    .sort((a, b) => b.waits - a.waits || b.count - a.count || a.name.localeCompare(b.name));
  const un = by.get('unassigned');
  const sel = current.page === 'home' ? current.project : null;
  const item = (href, name, count, w, on) => `<a class="side-item" href="${href}" ${on ? 'aria-current="page"' : ''}>
    <span class="name">${esc(name)}</span>${w ? `<span class="side-waits">${w}<span class="sr"> ${w === 1 ? 'decision' : 'decisions'} waiting on you</span></span>` : ''}<span class="count">${count}<span class="sr"> goals in total</span></span></a>`;
  const proj = p => item(`#/p/${encodeURIComponent(p.key)}`, p.name, p.count, p.waits, sel === p.key);
  sideNav.innerHTML = [
    `<a class="side-item" href="#/needs" ${current.page === 'needs' ? 'aria-current="page"' : ''}><span class="name">Needs you</span>${needsCount ? `<span class="side-waits">${plural(needsCount, 'decision')}</span>` : '<span class="count">0</span>'}</a>`,
    audit ? `<a class="side-item" href="#/audit" ${current.page === 'audit' ? 'aria-current="page"' : ''}><span class="name">Night audit</span>${audit.open ? `<span class="side-waits">${plural(audit.open, 'proposal')}</span>` : '<span class="count">0</span>'}</a>` : '',
    `<a class="side-item" href="#/memory" ${current.page === 'memory' ? 'aria-current="page"' : ''}><span class="name">Memory</span></a>`,
    item('#/p/all', 'All goals', allGoals.length, 0, sel === 'all'),
    projects.length || un ? '<h2 class="side-group">Projects</h2>' : '',
    ...projects.map(proj), un ? proj(un) : '',
  ].join('');
  document.querySelectorAll('#tabs [data-tab]').forEach(t => {
    if (t.dataset.tab === current.page) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
}

async function loadGoals() {
  [allGoals, audit] = await Promise.all([api('/api/goals'), api('/api/night-audit').catch(() => audit)]);
  document.querySelector('[data-tab="audit"]').classList.toggle('lit', Boolean(audit?.open));
  renderSidebar();
}

// ---------- decisions: the same cards on the board, on "Needs you" and on the goal page ----------
const projectOf = goalId => allGoals.find(g => g.id === goalId)?.project?.name;
const goalLine = (goalId, title) => `<p class="from">${goalId ? `<a href="${goalHref(goalId)}">${esc(title || goalId)}</a>` : ''}${projectOf(goalId) ? `<span>${esc(projectOf(goalId))}</span>` : ''}</p>`;

function approvalCard(a, showGoal = true) {
  const text = requestText(a.requestJson);
  const risky = ['HIGH', 'IRREVERSIBLE'].includes(a.riskLevel);
  return `<article class="decision" data-approval="${esc(a.id)}">
    <h3>${esc(approvalTitle(a))}</h3>
    ${showGoal ? goalLine(a.goalId, a.goalTitle) : ''}
    <p class="meta"><span>${esc(a.toolName || 'Action')}</span><span class="risk ${risky ? 'high' : ''}">${risky ? icon('needs', 14) : ''}${esc(String(a.riskLevel ?? 'unknown').toLowerCase())} risk</span></p>
    ${text ? `<pre tabindex="0" aria-label="Full request">${esc(text)}</pre>` : ''}
    <button type="button" class="link-btn add-note" data-open-note>Add a note to the worker</button>
    <label class="note-field" hidden>Note to the worker <input class="field" data-note autocomplete="off"></label>
    <div class="pair">
      <button class="btn primary" data-decide="allow">Allow</button>
      <button class="btn" data-decide="deny">Deny</button>
    </div></article>`;
}

const AS = ['constraint', 'scope', 'success_criterion', 'exclusion', 'assumption', 'permission'];
function questionBlock(q) {
  return `<div class="question" data-q="${esc(q.id)}">
    <h3 id="q-${esc(q.id)}" class="${q.question.length > 120 ? 'long' : ''}">${esc(q.question)}</h3>
    ${q.recommended ? `<p class="recommended"><span>Recommended</span> <span data-recommended>${esc(q.recommended)}</span></p>` : ''}
    <div class="pair">
      ${q.recommended ? '<button class="btn primary" data-send-recommended>Accept</button>' : ''}
      <button class="btn" data-write>Answer or dismiss</button>
    </div>
    <div class="write" hidden>
      <label>Your answer <textarea class="field" data-answer rows="2" aria-describedby="q-${esc(q.id)}"></textarea></label>
      <div class="write-more">
        <label>Record as <select class="field" data-as><option value="">An answer only</option>
          ${AS.map(t => `<option value="${t}">${esc(t[0].toUpperCase() + t.slice(1).replace('_', ' '))}</option>`).join('')}</select></label>
        <div class="dismiss"><label>Or dismiss it, with a reason <input class="field" data-reason autocomplete="off"></label><button class="btn" data-dismiss>Dismiss</button></div>
      </div>
    </div></div>`;
}

function questionCard(goalId, title, qs, { showGoal = true, cap = Infinity } = {}) {
  const shown = qs.slice(0, cap);
  return `<article class="decision" data-questions>
    ${showGoal ? goalLine(goalId, title) : ''}
    ${shown.map(q => questionBlock(q)).join('')}
    <button class="btn primary send" data-send hidden>${shown.length > 1 ? 'Send answers' : 'Send answer'}</button>
    ${qs.length > shown.length ? `<p class="more"><a href="${goalHref(goalId)}">See all ${qs.length} questions for this goal</a></p>` : ''}</article>`;
}

function decisionCards(needs, opts = {}) {
  const byGoal = new Map();
  for (const q of needs.questions) { const e = byGoal.get(q.goalId) ?? { title: q.goalTitle, qs: [] }; e.qs.push(q); byGoal.set(q.goalId, e); }
  return [...needs.approvals.map(a => approvalCard(a)), ...[...byGoal].map(([id, e]) => questionCard(id, e.title, e.qs, opts))];
}

async function answer(id, text, as) { await api(`/api/questions/${id}/answer`, { answer: text, as: as || undefined }); }

function bindDecisions() {
  view.querySelectorAll('[data-approval]').forEach(card => {
    const note = card.querySelector('[data-note]');
    card.querySelector('[data-open-note]').addEventListener('click', e => {
      e.target.hidden = true; note.parentElement.hidden = false; note.focus();
    });
    const buttons = card.querySelectorAll('[data-decide]');
    buttons.forEach(btn => btn.addEventListener('click', async () => {
      buttons.forEach(b => { b.disabled = true; });
      try {
        await api(`/api/approvals/${card.dataset.approval}`, { decision: btn.dataset.decide, note: note.value.trim() || undefined });
        toast(btn.dataset.decide === 'allow' ? 'Allowed' : 'Denied');
        note.value = '';
        settle(card);
      } catch (e) { toast(e.message, 'bad'); buttons.forEach(b => { b.disabled = false; }); }
    }));
  });
  view.querySelectorAll('[data-questions]').forEach(group => {
    const send = group.querySelector('[data-send]');
    const blocks = [...group.querySelectorAll('[data-q]')];
    const finish = block => {       // one question is settled: keep the others, and any text typed in them
      block.dataset.sent = '1'; block.hidden = true;
      block.querySelectorAll('[data-answer], [data-reason]').forEach(el => { el.value = ''; });
      if (blocks.every(b => b.dataset.sent)) settle(group); else settle(null);
    };
    for (const block of blocks) {
      const box = block.querySelector('[data-answer]');
      block.querySelector('[data-write]').addEventListener('click', e => {
        e.target.hidden = true; block.querySelector('.write').hidden = false; send.hidden = false; box.focus();
      });
      block.querySelector('[data-send-recommended]')?.addEventListener('click', async e => {
        e.target.disabled = true;
        try { await answer(block.dataset.q, block.querySelector('[data-recommended]').textContent, block.querySelector('[data-as]').value); toast('Answer sent'); finish(block); }
        catch (err) { toast(err.message, 'bad'); e.target.disabled = false; }
      });
      block.querySelector('[data-dismiss]').addEventListener('click', async e => {
        const reason = block.querySelector('[data-reason]');
        if (!reason.value.trim()) { toast('Give a reason to dismiss the question.', 'bad'); reason.focus(); return; }
        e.target.disabled = true;
        try { await api(`/api/questions/${block.dataset.q}/dismiss`, { reason: reason.value }); toast('Dismissed'); finish(block); }
        catch (err) { toast(err.message, 'bad'); e.target.disabled = false; }
      });
    }
    send.addEventListener('click', async () => {
      // Only blocks not yet sent: a retry after a mid-batch failure never re-posts accepted answers.
      const ready = [...group.querySelectorAll('[data-q]:not([data-sent])')].filter(b => b.querySelector('[data-answer]').value.trim());
      if (!ready.length) { toast('Type an answer first, or dismiss the question.', 'bad'); return; }
      send.disabled = true;
      try {
        for (const block of ready) {
          const box = block.querySelector('[data-answer]');
          await answer(block.dataset.q, box.value.trim(), block.querySelector('[data-as]').value);
          box.value = ''; box.disabled = true; block.dataset.sent = '1'; block.hidden = true;
        }
        toast(ready.length > 1 ? 'Answers sent' : 'Answer sent');
        settle(blocks.every(b => b.dataset.sent) ? group : null);
      } catch (e) { toast(e.message, 'bad'); }
      send.disabled = false;
    });
  });
}

/** After a decision: reload now, unless that would wipe text typed elsewhere on the page. */
function settle(card) {
  if (card) card.hidden = true;
  if (document.activeElement && view.contains(document.activeElement)) document.activeElement.blur();
  if (hasDraft()) markStale(); else refresh();
}

// ---------- home: the board (phone) or the map (wide) ----------
const projectName = key => (key === 'all' ? 'All goals' : key === 'unassigned' ? 'No project'
  : allGoals.find(g => g.project?.id === key)?.project.name ?? key);

const criteriaText = g => (g.criteria.total ? `${g.criteria.passed} of ${g.criteria.total} criteria met` : 'No criteria yet');

function tile(g) {
  const k = groupOf(g);
  return `<li><a class="tile t-${k} ${changed(g) ? 'changed' : ''}" href="${goalHref(g.id)}">
    <span class="tile-top"><b>${g.criteria.total ? `${g.criteria.passed}/${g.criteria.total}` : '–'}</b>${icon(stateIcon(g), 18)}</span><span class="sr">${esc(criteriaText(g))}.</span>
    <span class="tile-title">${esc(g.title)}</span>
    <span class="tile-state">${esc(stateText(g))}</span></a></li>`;
}

const changed = g => lastGroup.has(g.id) && lastGroup.get(g.id) !== groupOf(g);

function mapRow(g, last) {
  const { passed, total } = g.criteria;
  const points = Math.min(total, 24);   // beyond 24 the count in words carries the detail
  const lit = total ? Math.round((passed / total) * points) : 0;
  return `<li class="row ${last ? 'last' : ''} ${changed(g) ? 'changed' : ''}"><a href="${goalHref(g.id)}">
    <svg class="branch" viewBox="0 0 64 76" width="64" height="76" aria-hidden="true"><path class="trunk" d="M14 0V${last ? 27 : 76}"/><path d="M14 0V27L36 49H64"/></svg>
    <span class="row-body">
      <span class="row-title">${esc(g.title)}</span>
      <span class="line ${total ? '' : 'none'}" style="--lit:${points > 1 ? Math.max(0, lit - 1) / (points - 1) : lit ? 1 : 0}" aria-hidden="true">${Array.from({ length: points }, (_, i) => `<i class="${i < lit ? 'met' : ''}"></i>`).join('')}</span>
      <span class="row-facts">${current.project === 'all' ? `<span>${esc(g.project?.name ?? 'No project')}</span>` : ''}<span>${esc(criteriaText(g))}</span></span>
    </span>
    <span class="row-side"><b>${esc(stateText(g))}</b><span>${esc(ago(g.updatedAt))}</span></span></a></li>`;
}

const mapGroup = x => `<section class="group g-${x.key}" aria-label="${esc(x.label)}">
  <h2><span class="ring">${icon(x.key, 16)}</span>${esc(x.label)} <span class="n">${plural(x.goals.length, 'goal')}</span></h2>
  <ol>${x.goals.map((g, i) => mapRow(g, i === x.goals.length - 1)).join('')}</ol></section>`;

async function renderHome(seq) {
  const filter = sessionStorage.filter || 'active';
  const q = sessionStorage.q || '';
  sideSearch.value = q;
  const params = new URLSearchParams();
  if (current.project !== 'all') params.set('project', current.project);
  if (q) params.set('q', q);
  const [rowsAll, needs] = await Promise.all([api(`/api/goals${params.size ? `?${params}` : ''}`), api('/api/needs-you'), loadGoals()]);
  if (superseded(seq)) return;
  scopeTitle.textContent = projectName(current.project);
  const keep = { all: () => true, done: g => TERMINAL.includes(g.status), needs: g => waits(g) > 0, active: g => !TERMINAL.includes(g.status) };
  const match = keep[filter] ?? keep.active;
  const groups = grouped(rowsAll.filter(match));
  const rows = groups.flatMap(x => x.goals);
  // Decisions follow the project and the search, and hide under "Done".
  const inScope = new Set(rowsAll.map(g => g.id));
  const scoped = current.project !== 'all' || q;
  const mine = x => !scoped || inScope.has(x.goalId);
  const here = { questions: needs.questions.filter(mine), approvals: needs.approvals.filter(mine) };
  const cards = filter === 'done' ? [] : decisionCards(here, { cap: 2 });
  const all = `<a href="#/needs">See all ${plural(needs.count, 'decision')}</a>`;
  const more = cards.length > DECISION_CAP || needs.count > here.questions.length + here.approvals.length;
  const newHref = `#/new${current.project !== 'all' && current.project !== 'unassigned' ? `?project=${encodeURIComponent(current.project)}` : ''}`;

  const capped = phone.matches && cards.length && rows.length > BOARD_CAP && sessionStorage.board !== 'open';
  const tiles = capped ? rows.slice(0, BOARD_CAP - 1) : rows;
  const overview = !rows.length ? emptyHome(filter, q, newHref, needs.count)
    : phone.matches ? `<ul class="board">${tiles.map(tile).join('')}${capped ? `<li><button class="tile t-more" id="more-tiles"><span class="tile-top"><b>+${rows.length - tiles.length}</b></span><span class="tile-title">Show all goals</span></button></li>` : ''}</ul>`
      : `<div class="map">${groups.map(mapGroup).join('')}</div>`;
  view.innerHTML = `
    <div class="overview">
      <div class="filters" role="group" aria-label="Filter goals">
        ${FILTERS.map(([k, label]) => `<button data-filter="${k}" aria-pressed="${k === filter}">${label} <span>${rowsAll.filter(keep[k]).length}</span></button>`).join('')}
      </div>
      ${q ? `<p class="searching">Goals that match “${esc(q)}” <button class="link-btn" id="clear-q">Clear search</button></p>` : ''}
      ${overview}
    </div>
    ${cards.length ? `<section class="decisions" aria-labelledby="stopped"><h2 id="stopped">Stopped for you</h2>${cards.slice(0, DECISION_CAP).join('')}
      ${more ? `<p class="more">${all}</p>` : ''}</section>`
      : filter === 'done' || !rows.length ? '' : needs.count ? `<p class="clear">Nothing here waits on you. ${all}</p>` : `<p class="clear">${icon('check')} Nothing waits on you.</p>`}`;
  view.classList.toggle('with-decisions', cards.length > 0);
  for (const g of rowsAll) lastGroup.set(g.id, groupOf(g));
  view.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => {
    sessionStorage.filter = b.dataset.filter;
    if (hasDraft()) { markStale(); return; }
    refresh().then(() => view.querySelector(`[data-filter="${b.dataset.filter}"]`)?.focus());
  }));
  $('clear-q')?.addEventListener('click', () => { sessionStorage.q = ''; refresh(); });
  $('more-tiles')?.addEventListener('click', () => {
    sessionStorage.board = 'open';
    // Only the board changes, so text typed in a decision below stays.
    view.querySelector('.board').innerHTML = rows.map(tile).join('');
    view.querySelectorAll('.tile')[BOARD_CAP - 1]?.focus();
  });
  bindDecisions();
}

function emptyHome(filter, q, newHref, waiting) {
  const text = q ? ['No goal matches this search.', 'Try another word, or clear the search.']
    : !allGoals.length ? ['No goals yet.', 'A goal says what must be true when the work is done. A worker then carries it out and stops only when it needs you.']
    : filter === 'needs' && waiting ? ['Nothing here waits on you.', `${plural(waiting, 'decision')} in other goals ${waiting === 1 ? 'waits' : 'wait'} for you.`]
    : filter === 'needs' ? ['Nothing waits on you.', 'Workers carry on by themselves. A question or an approval appears here.']
    : filter === 'done' ? ['No finished goals here yet.', 'A goal finishes when every criterion has evidence.']
    : ['No active goals here.', 'Every goal in this view is finished.'];
  return `<div class="empty"><h2>${text[0]}</h2><p>${text[1]}</p>${waiting && filter !== 'done' ? `<a class="btn" href="#/needs">See all ${plural(waiting, 'decision')}</a>` : ''}${filter === 'needs' || q ? '' : `<a class="btn primary" href="${newHref}">${icon('plus')}Start a goal</a>`}</div>`;
}

// ---------- needs you: every decision across goals ----------
async function renderNeeds(seq) {
  const [needs] = await Promise.all([api('/api/needs-you'), loadGoals()]);
  if (superseded(seq)) return;
  scopeTitle.textContent = 'Needs you';
  const running = allGoals.filter(g => groupOf(g) === 'running').length;
  view.innerHTML = needs.count ? `<div class="decisions">${decisionCards(needs).join('')}</div>`
    : `<div class="empty"><h2>Nothing waits on you.</h2><p>${running ? `${plural(running, 'worker')} ${running === 1 ? 'carries' : 'carry'} on without you.` : 'No worker runs now.'} A question or an approval appears here.</p><a class="btn" href="#/">See the goals</a></div>`;
  bindDecisions();
}

// ---------- night audit: proposals from the day's conversations ----------
const KIND = { improve: 'Improve', automate: 'Automate', optimize: 'Optimize' };
const SIZE = { small: 'Small', medium: 'Medium', large: 'Large' };
const LEVEL = { high: 'High', medium: 'Medium', low: 'Low' };
const span = r => `${dayOf(r.from)} ${clock(r.from)} to ${dayOf(r.to)} ${clock(r.to)}`;

function findingCard(f) {
  return `<article class="decision finding" data-finding="${esc(f.id)}">
    <h3>${esc(f.title)}</h3>
    <p class="facts"><span>${esc(f.project || 'Several projects')}</span><span>${KIND[f.kind] ?? ''}</span><span>${LEVEL[f.impact] ?? ''} impact</span><span>${SIZE[f.effort] ?? ''} effort</span></p>
    <p>${esc(f.problem)}</p>
    <p><b>Change:</b> ${esc(f.proposal)}</p>
    <details><summary>${plural(f.evidence.length, 'example')} from your conversations</summary>
      <ul>${f.evidence.map(e => `<li>${esc(e.detail)} <span class="where">${esc(e.project)}, conversation ${esc(e.sessionId.slice(0, 8))}</span></li>`).join('')}</ul></details>
    <div class="pair"><button class="btn primary" data-audit="approved">Approve</button><button class="btn" data-audit="rejected">Reject</button></div></article>`;
}

function decidedRow(f) {
  const yes = f.decision.decision === 'approved';
  return `<li data-finding="${esc(f.id)}">${icon(yes ? 'check' : 'close', 18)}<div><p>${esc(f.title)}</p>
    <p class="where">${yes ? 'Approved' : 'Rejected'} ${esc(ago(f.decision.at))}</p></div>
    ${yes ? (f.decision.goalId ? `<a class="btn" href="${goalHref(f.decision.goalId)}">Open goal</a>` : '') : '<button class="btn" data-audit="approved">Approve</button>'}</li>`;
}

async function renderAudit(seq) {
  const [data] = await Promise.all([api('/api/night-audit'), loadGoals()]);
  if (superseded(seq)) return;
  scopeTitle.textContent = 'Night audit';
  const last = data.reports[0];
  if (!last) {
    view.innerHTML = `<div class="empty"><h2>No audit yet.</h2><p>Each night at 01:00, Claude reads the conversations of the day and proposes what to improve. The proposals appear here. Nothing changes until you approve it.</p><a class="btn" href="#/">See the goals</a></div>`;
    return;
  }
  const all = data.reports.flatMap(r => r.findings);
  const open = all.filter(f => !f.decision);
  const decided = all.filter(f => f.decision).sort((a, b) => b.decision.at.localeCompare(a.decision.at));
  const failed = last.status === 'failed';
  const s = last.stats;
  view.innerHTML = `<div class="audit">
    <section class="audit-last ${failed ? 'failed' : ''}" aria-label="Last audit">
      ${failed ? `<h2>${icon('alert', 20)}The last audit failed.</h2><p>${esc(last.error)}</p><p>The next audit covers the same period again.</p>` : `<p>${esc(last.summary)}</p>`}
      <p class="where">${esc(span(last))}${s ? `. ${plural(s.sessions, 'conversation')}, ${plural(s.userMessages, 'message')} from you, ${plural(s.toolErrors, 'tool error')}.` : ''}</p></section>
    ${open.length ? `<section aria-label="Proposals"><h2>${plural(open.length, 'proposal')} for you</h2><p class="hint">Approve creates a draft goal. No work starts until you start it. A rejected proposal does not come back.</p><div class="decisions">${open.map(findingCard).join('')}</div></section>`
      : failed ? '' : '<p class="quiet">No proposal waits for your decision.</p>'}
    ${decided.length ? `<section aria-label="Decided"><h2>Decided</h2><ul class="rows">${decided.map(decidedRow).join('')}</ul></section>` : ''}
    ${data.reports.length > 1 ? `<section aria-label="Earlier audits"><h2>Earlier audits</h2><ul class="rows">${data.reports.slice(1).map(r => `<li>${icon(r.status === 'failed' ? 'alert' : 'check', 18)}<div><p>${esc(dayOf(r.createdAt))} ${esc(clock(r.createdAt))}</p><p class="where">${r.status === 'failed' ? `Failed. ${esc(r.error)}` : `${plural(r.findings.length, 'proposal')}. ${esc(r.summary)}`}</p></div></li>`).join('')}</ul></section>` : ''}</div>`;
  view.querySelectorAll('[data-audit]').forEach(btn => btn.addEventListener('click', async () => {
    const card = btn.closest('[data-finding]');
    const buttons = card.querySelectorAll('[data-audit]');
    buttons.forEach(b => { b.disabled = true; });
    try {
      await api(`/api/night-audit/${encodeURIComponent(card.dataset.finding)}`, { decision: btn.dataset.audit });
      toast(btn.dataset.audit === 'approved' ? 'Approved. The draft goal is ready.' : 'Rejected');
      settle(card);
    } catch (e) { toast(e.message, 'bad'); buttons.forEach(b => { b.disabled = false; }); }
  }));
}

// ---------- memory: what every agent can recall ----------
const MEMORY = { learning: ['Learning', 'Learnings'], knowledge: ['Knowledge', 'Knowledge'], decision: ['Decision', 'Decisions'], failure: ['Failure', 'Failures'] };
const FIX = { verified: 'Verified fix', partial: 'Fix, partly verified', failed: 'Tried, did not work' };
const PAGE = 50;
const mem = { q: '', type: '', project: '', shown: PAGE };   // stays while the tab is open, so Back returns to the same list
let memSeq = 0;
let memTimer = null;

const memoryPath = () => `/api/memory?${new URLSearchParams({ ...(mem.q && { q: mem.q }), ...(mem.type && { type: mem.type }), ...(mem.project && { project: mem.project }), limit: mem.shown })}`;
const line = (label, text) => (text ? `<p class="clip"><b>${label}:</b> ${esc(text)}</p>` : '');

function memoryRow(e) {
  const facts = [
    `<b>${icon(e.type === 'failure' ? 'alert' : e.type, 16)}${MEMORY[e.type][0]}</b>`,
    e.type === 'failure' ? `<span class="${e.resolved ? 'fixed' : 'unfixed'}">${icon(e.resolved ? 'check' : 'stuck', 16)}${e.resolved ? 'Solved' : 'Not solved'}</span>` : '',
    `<span>${esc(e.project?.name ?? (e.global ? 'For all projects' : 'No project'))}</span>`,
    `<time datetime="${esc(e.createdAt)}">${esc(new Date(e.createdAt).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }))}</time>`,
    e.type === 'learning' ? `<span>${e.timesUsed ? `Used ${plural(e.timesUsed, 'time')}` : 'Not used yet'}</span>` : '',
    e.type === 'knowledge' && e.confidence < 1 ? `<span>${Math.round(e.confidence * 100)}% confidence</span>` : '',
  ].join('');
  const fixes = (e.fixes ?? []).map(f => line(FIX[f.verdict] ?? 'Fix, not verified', f.text)).join('');
  return `<li class="entry" tabindex="-1"><p class="facts">${facts}</p><p class="clip said">${esc(e.text)}</p>
    ${line('Use it when', e.trigger)}${line('Reason', e.reason)}${line('Alternatives', e.alternatives)}${fixes || line('Result', e.resolutionNote)}
    <button class="link-btn" data-all aria-expanded="false" hidden>Show all</button>
    ${e.goal ? `<p class="from"><span>Goal: <a href="${goalHref(e.goal.id)}">${esc(e.goal.title)}</a></span></p>` : ''}</li>`;
}

/** Offers "Show all" only where the text is really cut, which depends on the width of the page. */
function markClipped() {
  for (const b of view.querySelectorAll('[data-all][aria-expanded="false"]')) {
    b.hidden = ![...b.parentElement.querySelectorAll('.clip')].some(p => p.scrollHeight > p.clientHeight + 1);
  }
}
window.addEventListener('resize', () => { if (current.page === 'memory') markClipped(); });

function showMemory(data, from = 0) {
  const filtered = mem.q || mem.type || mem.project;
  const sum = Object.values(data.counts).reduce((a, b) => a + b, 0);
  view.querySelectorAll('[data-type]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.type === mem.type));
    b.querySelector('span').textContent = b.dataset.type ? data.counts[b.dataset.type] : sum;
  });
  $('mem-status').textContent = !data.total ? 'No entries' : `${plural(data.total, 'entry', 'entries')}, ${mem.q ? 'best match' : 'newest'} first`;
  const rows = data.entries.slice(from).map(memoryRow).join('');
  if (from) $('mem-list').insertAdjacentHTML('beforeend', rows); else $('mem-list').innerHTML = rows;
  $('mem-empty').hidden = data.total > 0;
  $('mem-empty').innerHTML = data.total ? '' : filtered
    ? '<h2>Nothing matches.</h2><p>Try other words, or clear the search and the filters.</p><button class="btn" id="mem-clear">Clear search and filters</button>'
    : '<h2>No memory yet.</h2><p>Agents save learnings, knowledge, decisions and failures here while they work on goals.</p>';
  $('mem-clear')?.addEventListener('click', () => {
    clearTimeout(memTimer);
    Object.assign(mem, { q: '', type: '', project: '' });
    $('mem-q').value = ''; $('mem-project').value = '';
    loadMemory(); $('mem-q').focus();
  });
  const left = data.total - data.entries.length;
  $('mem-more').hidden = left <= 0;
  $('mem-more').textContent = `Show ${Math.min(left, PAGE)} more`;
  markClipped();
}

/** Loads the list only. The search field stays in place, so typing is never interrupted. */
async function loadMemory({ more = false } = {}) {
  const from = more ? mem.shown : 0;
  mem.shown = more ? mem.shown + PAGE : PAGE;
  const seq = ++memSeq;
  const page = renderSeq;
  const old = () => seq !== memSeq || stale(page);
  const before = $('mem-status').textContent;
  $('mem-status').textContent = mem.q ? 'Searching' : 'Loading';
  try {
    const data = await api(memoryPath());
    if (old()) return;
    showMemory(data, from);
    if (more) $('mem-list').children[from]?.focus();
  } catch (e) {
    if (old()) return;
    if (more) mem.shown = from;
    $('mem-status').textContent = before;
    toast(e.message, 'bad');
  }
}

async function renderMemory(seq) {
  const [data] = await Promise.all([api(memoryPath()), loadGoals()]);
  if (superseded(seq)) return;
  scopeTitle.textContent = 'Memory';
  const option = (v, name) => `<option value="${esc(v)}" ${v === mem.project ? 'selected' : ''}>${esc(name)}</option>`;
  view.innerHTML = `<div class="memory">
    <p class="quiet intro">Claude Code, Codex and their workers share these entries. They recall them in every project.</p>
    <form class="mem-find" id="mem-form" role="search">
      <label>Search memory<input class="field" id="mem-q" type="search" autocomplete="off" enterkeyhint="search" value="${esc(mem.q)}"></label>
      <label>Project<select class="field" id="mem-project">${option('', 'Every project')}${option('none', 'Not tied to a project')}${data.projects.map(p => option(p.id, p.name)).join('')}</select></label></form>
    <div class="filters" role="group" aria-label="Type">${[['', 'All'], ...Object.entries(MEMORY).map(([k, v]) => [k, v[1]])].map(([k, name]) => `<button type="button" data-type="${k}">${name} <span></span></button>`).join('')}</div>
    <p class="quiet" id="mem-status" role="status"></p>
    <ul class="entries" id="mem-list"></ul>
    <div class="empty" id="mem-empty" hidden></div>
    <button class="btn" id="mem-more" hidden></button></div>`;
  showMemory(data);
  const find = () => {
    clearTimeout(memTimer);
    const q = $('mem-q')?.value.trim();
    if (q === undefined || q === mem.q) return;
    mem.q = q; loadMemory();
  };
  $('mem-q').addEventListener('input', () => { clearTimeout(memTimer); memTimer = setTimeout(find, 300); });
  $('mem-form').addEventListener('submit', e => { e.preventDefault(); find(); });
  $('mem-project').addEventListener('change', e => { mem.project = e.target.value; loadMemory(); });
  view.querySelectorAll('[data-type]').forEach(b => b.addEventListener('click', () => { mem.type = b.dataset.type; loadMemory(); }));
  $('mem-more').addEventListener('click', () => loadMemory({ more: true }));
  $('mem-list').addEventListener('click', e => {
    const b = e.target.closest('[data-all]');
    if (!b) return;
    const open = b.closest('.entry').classList.toggle('all');
    b.setAttribute('aria-expanded', String(open));
    b.textContent = open ? 'Show less' : 'Show all';
  });
}

// ---------- new goal ----------
const AGENT_NAME = { claude: 'Claude Code', codex: 'Codex' };
const agentOptions = selected => Object.entries(AGENT_NAME)
  .map(([id, name]) => `<option value="${id}" ${id === selected ? 'selected' : ''}>${name}</option>`).join('');
const projectOptions = (projects, selected) => `<option value="">No project</option>${projects.sort((a, b) => a.name.localeCompare(b.name))
  .map(p => `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}`;

async function renderNew(seq, preProject) {
  const [projects, { defaultAgent }] = await Promise.all([api('/api/projects'), api('/api/agents'), loadGoals()]);
  if (superseded(seq)) return;
  scopeTitle.textContent = 'New goal';
  view.innerHTML = `<form class="new-form" id="new-form" novalidate>
    <h2>What must be true when this is done?</h2>
    <label>Title <input class="field" id="title" autocomplete="off" placeholder="Search recipes by ingredient"></label>
    <label>Outcome <textarea class="field" id="objective" rows="5" placeholder="A cook finds every recipe that uses an ingredient they have."></textarea></label>
    <label>Project <select class="field" id="project">${projectOptions(projects, preProject)}</select></label>
    <label>Worker <select class="field" id="agent">${agentOptions(defaultAgent)}</select></label>
    <label class="check"><input type="checkbox" id="start" checked><span>Start a worker now<small>It runs in the project's folder on the Mac. It asks you before it changes anything you would notice.</small></span></label>
    <button class="btn primary" id="create" type="submit">Create goal</button></form>`;
  $('title').focus({ preventScroll: true });
  $('new-form').addEventListener('submit', async e => {
    e.preventDefault();
    const blank = ['title', 'objective'].map($).find(el => !el.value.trim());
    if (blank) { toast(blank.id === 'title' ? 'Give the goal a title.' : 'Describe the outcome.', 'bad'); blank.focus(); return; }
    const btn = $('create');
    btn.disabled = true; btn.textContent = 'Creating the goal…';
    try {
      const out = await api('/api/goals', {
        title: $('title').value, objective: $('objective').value,
        projectId: $('project').value || undefined, agent: $('agent').value, startWorker: $('start').checked,
      });
      if (out.workerError) toast(`Goal created. The worker did not start: ${out.workerError}`, 'bad');
      else toast('Goal created');
      location.hash = goalHref(out.goal.id);
    } catch (err) { toast(err.message, 'bad'); btn.disabled = false; btn.textContent = 'Create goal'; }
  });
}

// ---------- goal page: state, decisions, criteria with evidence, activity ----------
function threadItem(t) {
  const time = `<time>${esc(clock(t.ts))}</time>`;
  const text = esc(t.text);
  if (t.kind === 'question') {
    const reply = t.answer ? `<p class="reply"><b>You</b> ${esc(t.answer)}</p>`
      : t.note ? `<p class="reply">${esc(t.note)}</p>` : '<p class="reply wait">Waiting for your answer</p>';
    return `<div class="log q">${time}<div><b class="who">${icon('question', 16)}Question</b><p>${text}</p>${reply}</div></div>`;
  }
  // Chat messages render markdown (renderMarkdown escapes all input); events and notes stay plain text.
  if (t.kind === 'worker-user') return `<div class="log me">${time}<div><b class="who">You</b><div class="md">${renderMarkdown(t.text)}</div></div></div>`;
  if (t.kind.startsWith('worker-') && /assistant|text|message/.test(t.kind)) return `<div class="log worker">${time}<div><b class="who">Worker</b><div class="md">${renderMarkdown(t.text)}</div></div></div>`;
  if (t.kind === 'goal' || t.kind.startsWith('worker-')) return `<div class="log event">${time}<p>${text}</p></div>`;
  const [cls, tag, ic] = { decision: ['', 'Decided', 'decision'], verified: ['ok', 'Evidence recorded', 'check'], failure: ['bad', 'Failed', 'close'], 'verify-failed': ['bad', 'Check failed', 'close'] }[t.kind] ?? ['', '', 'idle'];
  return `<div class="log note ${cls}">${time}<button type="button" aria-expanded="false"><b class="who">${icon(ic, 16)}${esc(tag)}</b><span class="body">${text}</span></button></div>`;
}

function thread(items) {
  let lastDay = '';
  return items.map(t => {
    const d = dayOf(t.ts);
    const sep = d !== lastDay ? `<h3 class="day">${esc(d)}</h3>` : '';
    lastDay = d;
    return sep + threadItem(t);
  }).join('');
}

const CRIT = { PASSED: ['met', 'Met', 'check'], FAILED: ['failed', 'Failed', 'close'], NOT_APPLICABLE: ['na', 'Not applicable', 'check'] };
function criterion(r, verifications) {
  const [cls, label, ic] = CRIT[r.status] ?? ['open', 'No evidence yet', ''];
  const v = latestEvidence(verifications, r.id);
  return `<li class="crit ${cls}"><span class="point">${ic ? icon(ic, 14) : ''}</span><div>
    <p class="claim">${esc(r.description)}</p>
    <p class="verdict">${label}${v ? `, checked ${esc(dayOf(v.createdAt))} ${esc(clock(v.createdAt))}` : ''}${r.priority && r.priority !== 'required' ? `, ${esc(r.priority)}` : ''}</p>
    ${v?.actualResult ? `<div class="evidence"><p>${esc(v.actualResult)}</p></div>` : ''}</div></li>`;
}

const atBottom = () => window.innerHeight + window.scrollY >= document.body.scrollHeight - 40;
const toBottom = () => window.scrollTo({ top: document.body.scrollHeight });

async function renderGoal(seq, id, { first = false } = {}) {
  const [d, projects] = await Promise.all([api(`/api/goals/${encodeURIComponent(id)}`), api('/api/projects'), loadGoals()]);
  if (superseded(seq)) return;
  const g = d.goal;
  const keepBottom = !first && window.scrollY > 0 && atBottom();
  const keepTop = window.scrollY;
  scopeTitle.textContent = d.project?.name ?? 'No project';
  const run = d.runs[0];
  const active = run && ACTIVE_RUN.includes(run.status);
  const canResume = d.runs.find(r => r.sessionId)?.agent === d.agent;   // a session belongs to one agent
  const reqs = t => d.requirements.filter(r => r.requirementType === t);
  const open = d.questions.filter(q => d.openQuestions.includes(q.id));
  const pending = d.approvals.filter(a => a.status === 'pending' && a.runId);
  const crit = reqs('success_criterion');
  const met = crit.filter(r => r.status === 'PASSED').length;
  const failures = d.failures.filter(f => !f.resolved);
  const state = { status: g.status, openQuestions: open.length, pendingApprovals: pending.length, run };   // the same shape as on the board
  const k = groupOf(state);
  const finished = TERMINAL.includes(g.status);
  // What the worker does, unless the state beside it already says so.
  const runText = run ? RUN_LABEL[run.status] ?? run.status : '';
  const runNote = [runText === stateText(state) || run?.status === 'working' ? '' : runText, run?.exitReason].filter(Boolean).join(': ');
  const terms = (title, rows) => (rows.length ? `<h3>${title}</h3><ul>${rows.map(r => `<li>${esc(r.description)}</li>`).join('')}</ul>` : '');
  const waitingText = [pending.length ? plural(pending.length, 'approval') : '', open.length ? plural(open.length, 'question') : ''].filter(Boolean).join(' and ');
  view.innerHTML = `
    <header class="goal-head">
      <h2>${esc(g.title)}</h2>
      <p class="goal-state"><span class="state s-${k}">${icon(stateIcon(state), 16)}${esc(stateText(state))}</span>${runNote ? `<span>${esc(runNote)}</span>` : ''}</p>
    </header>
    ${waitingText ? `<section class="decisions" aria-label="Waiting for you"><h2>${waitingText} for you</h2>
      ${pending.map(a => approvalCard(a, false)).join('')}${open.length ? questionCard(g.id, g.title, open, { showGoal: false }) : ''}</section>` : ''}
    <div class="goal-tools">
      ${!active && !finished ? `<button class="btn ${k === 'needs' ? '' : 'primary'}" data-worker="${d.runs.some(r => r.sessionId) ? 'resume' : 'start'}">${canResume ? 'Resume worker' : 'Start worker'}</button>` : ''}
      ${active ? '<button class="btn" data-worker="stop">Stop worker</button>' : ''}
      ${finished ? '' : `<label class="inline"${active ? ' title="Stop the worker to change this"' : ''}>Worker <select class="field" id="goal-agent" ${active ? 'disabled' : ''}>${agentOptions(d.agent)}</select></label>`}
      <label class="inline">Project <select class="field" id="goal-project">${projectOptions(projects, d.project?.id)}</select></label>
      <button type="button" class="link-btn latest" id="latest">${icon('down', 16)}Latest activity</button>
    </div>
    <section class="contract l-${k}" aria-labelledby="crit-h">
      <h2 id="crit-h">Criteria <span class="n">${crit.length ? `${met} of ${crit.length} met` : ''}</span></h2>
      ${crit.length ? `<ol class="criteria">${crit.map(r => criterion(r, d.verifications)).join('')}</ol>` : '<p class="quiet">No criteria yet. The worker adds them while it prepares the contract.</p>'}
      ${failures.length ? `<div class="failures"><h3>Unresolved failures</h3><ul>${failures.map(f => `<li>${esc(f.errorMessage)}</li>`).join('')}</ul></div>` : ''}
      <h3>Objective</h3><p>${esc(g.objective)}</p>
      ${terms('Scope', reqs('scope'))}${terms('Constraints', reqs('constraint'))}${terms('Exclusions', reqs('exclusion'))}
      <p class="quiet id">${esc(g.id)}</p>
    </section>
    <section class="activity" aria-labelledby="act-h"><h2 id="act-h">Activity</h2>
      <div class="thread" id="timeline">${thread(d.timeline) || '<p class="quiet">Nothing has happened yet.</p>'}</div>
      <form class="chat" id="chat">
        <textarea class="field" id="chat-text" maxlength="4000" rows="1" placeholder="${active ? 'Message the worker' : run ? 'Message the worker to start it again' : 'Message a worker to start it'}" aria-label="Message to the worker"></textarea>
        <button class="btn primary" type="submit">Send</button>
      </form></section>`;

  $('goal-project').addEventListener('change', async e => {
    try {
      const out = await api(`/api/goals/${encodeURIComponent(g.id)}/project`, { projectId: e.target.value || null });
      toast(out.project ? `Moved to ${out.project.name}` : 'Project removed');
      e.target.blur();
      if (hasDraft()) markStale(); else refresh();
    } catch (err) { toast(err.message, 'bad'); }
  });
  $('goal-agent')?.addEventListener('change', async e => {
    try {
      const out = await api(`/api/goals/${encodeURIComponent(g.id)}/agent`, { agent: e.target.value });
      toast(`${AGENT_NAME[out.agent]} runs this goal from now on`);
      e.target.blur();
      if (hasDraft()) markStale(); else refresh();
    } catch (err) { toast(err.message, 'bad'); e.target.value = d.agent; }
  });
  const chat = $('chat');
  const chatText = $('chat-text');
  const DELIVERY = { sent: 'Sent', queued: 'Sent. The worker reads it when its current step ends.', resumed: 'Sent. The worker is starting again.', started: 'Sent. A worker is starting.' };
  chat.addEventListener('submit', async e => {
    e.preventDefault();
    const text = chatText.value.trim();
    if (!text) { toast('Type a message first', 'bad'); return; }
    const btn = chat.querySelector('button');
    btn.disabled = true;
    try {
      const out = await api(`/api/goals/${encodeURIComponent(g.id)}/message`, { text });
      chatText.value = '';
      chatText.blur();
      toast(DELIVERY[out.delivery] ?? 'Sent');
      if (hasDraft()) markStale(); else refresh().then(toBottom);
    } catch (err) { toast(err.message, 'bad'); }
    btn.disabled = false;
  });
  // Cmd/Ctrl+Enter sends on a keyboard; on the phone the Send button does.
  chatText.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) chat.requestSubmit(); });
  $('latest').addEventListener('click', toBottom);
  $('timeline').addEventListener('click', e => {
    const n = e.target.closest('.note button');
    if (n) n.setAttribute('aria-expanded', String(n.getAttribute('aria-expanded') !== 'true'));
  });
  view.querySelectorAll('.evidence').forEach(box => {       // long evidence starts cut, and says so
    const p = box.firstElementChild;
    if (p.scrollHeight <= p.clientHeight + 2) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'link-btn'; b.textContent = 'Show all evidence'; b.setAttribute('aria-expanded', 'false');
    b.addEventListener('click', () => {
      const all = box.classList.toggle('all');
      b.textContent = all ? 'Show less' : 'Show all evidence'; b.setAttribute('aria-expanded', String(all));
    });
    box.append(b);
  });
  view.querySelectorAll('[data-worker]').forEach(b => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await api(`/api/goals/${encodeURIComponent(g.id)}/worker`, { action: b.dataset.worker });
      if (hasDraft()) markStale(); else refresh();
    } catch (e) { toast(e.message, 'bad'); b.disabled = false; }
  }));
  bindDecisions();
  if (keepBottom) toBottom(); else window.scrollTo({ top: first ? 0 : keepTop });
}

// ---------- routing + live updates ----------
const decode = v => { try { return decodeURIComponent(v); } catch { return v; } };
function route() {
  const h = location.hash || '#/';
  const goal = h.match(/^#\/goal\/(.+)$/);
  const proj = h.match(/^#\/p\/([^?]+)/);
  const nw = h.match(/^#\/new(?:\?project=(.*))?$/);
  if (goal) current = { ...current, page: 'goal', goalId: decode(goal[1]) };
  else if (nw) current = { ...current, page: 'new', goalId: null, newProject: nw[1] ? decode(nw[1]) : '' };
  else if (h === '#/audit') current = { ...current, page: 'audit', goalId: null };
  else if (h === '#/memory') current = { ...current, page: 'memory', goalId: null };
  else if (h === '#/needs') current = { ...current, page: 'needs', goalId: null };
  else current = { ...current, page: 'home', goalId: null, project: proj ? decode(proj[1]) : (sessionStorage.project || 'all') };
  if (current.page === 'home') sessionStorage.project = current.project;
  document.body.dataset.page = current.page;
  $('back').hidden = current.page !== 'goal';
  view.className = 'view';
  view.innerHTML = skeleton();
  window.scrollTo({ top: 0 });
  refresh({ first: true });
}

const skeleton = () => `<div class="skeleton" role="status"><span class="sr">Loading</span>${'<i></i>'.repeat(current.page === 'home' ? 6 : 4)}</div>`;

function refresh(opts = {}) {
  $('stale').hidden = true;
  clearTimeout(reloadTimer);
  const seq = ++renderSeq;
  discardDraft = Boolean(opts.first || opts.discard);
  carryDraft = Boolean(opts.carry);
  const p = current.page === 'goal' ? renderGoal(seq, current.goalId, opts)
    : current.page === 'new' ? renderNew(seq, current.newProject)
    : current.page === 'audit' ? renderAudit(seq)
    : current.page === 'memory' ? renderMemory(seq)
    : current.page === 'needs' ? renderNeeds(seq) : renderHome(seq);
  return p.then(() => { if (!stale(seq)) restoreDrafts(opts.carry); renderSidebar(); bannerText(); }).catch(e => {
    if (stale(seq)) return;
    if (!opts.first && !view.querySelector('.skeleton')) { toast(e.message, 'bad'); return; }   // keep what is on screen
    const missing = e.status === 404 && current.page === 'goal';
    scopeTitle.textContent = missing ? 'Not found' : 'Not loaded';
    const again = `<button class="btn ${missing ? '' : 'primary'}" id="again">Try again</button>`;
    const home = `<a class="btn ${missing ? 'primary' : ''}" href="#/">See the goals</a>`;
    view.innerHTML = `<div class="empty load-error">${icon(missing ? 'search' : 'alert', 32)}<h2>${missing ? 'This goal does not exist.' : 'This page did not load.'}</h2>
      <p>${missing ? `Central Brain has no goal with the id ${esc(current.goalId)}.` : `${esc(e.message)}.`}</p><div class="pair">${missing ? home + again : again + home}</div></div>`;
    bannerText();
    $('again').addEventListener('click', () => route());
  });
}

// True while the user has unsent input on the page — a reload would wipe it.
function hasDraft() {
  if (view.querySelector('input:focus, textarea:focus, select:focus')) return true;
  return [...view.querySelectorAll('[data-answer], [data-note], [data-reason], #title, #objective, #chat-text')].some(el => el.value.trim() !== '');
}

const DRAFTS = '[data-answer], [data-note], [data-reason], #chat-text';
const kept = new Map();            // unsent text by field, from the moment a page is replaced until its field is back
function draftKey(el) {
  if (el.id === 'chat-text') return `chat ${current.goalId}`;
  const field = ['answer', 'note', 'reason'].find(k => k in el.dataset);
  return `${field} ${el.closest('[data-q]')?.dataset.q ?? el.closest('[data-approval]')?.dataset.approval}`;
}

/** Runs just before the page is replaced, so it also catches text typed while the new data loaded. */
function keepDrafts() {
  for (const el of view.querySelectorAll(DRAFTS)) {
    if (el.value.trim()) kept.set(draftKey(el), { value: el.value, as: el.closest('[data-q]')?.querySelector('[data-as]')?.value });
  }
}

function restoreDrafts(tell) {
  for (const el of view.querySelectorAll(DRAFTS)) {
    const d = kept.get(draftKey(el));
    if (!d) continue;
    kept.delete(draftKey(el));
    const block = el.closest('[data-q]');
    if (block?.querySelector('.write').hidden) {
      block.querySelector('.write').hidden = false;
      block.querySelector('[data-write]').hidden = true;
      block.closest('[data-questions]').querySelector('[data-send]').hidden = false;
    }
    if (block && d.as !== undefined) block.querySelector('[data-as]').value = d.as;
    const note = el.closest('.note-field');
    if (note) { note.hidden = false; el.closest('[data-approval]').querySelector('[data-open-note]').hidden = true; }
    el.value = d.value;
  }
  const lost = [...kept.values()].filter(d => !d.told);
  if (!tell || !lost.length) return;
  lost.forEach(d => { d.told = true; });      // say it once for each text
  toast('The item you wrote for left this page. Your text returns if you open that item again.', 'bad');
}

function markStale() { $('stale').hidden = false; }

function scheduleReload() {
  if (current.page === 'new') return;              // never wipe a half-typed form
  if (current.page === 'memory') {                 // keep the list and the search; only the sidebar follows goals
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => loadGoals().catch(() => {}), 300);
    return;
  }
  if (hasDraft()) { markStale(); return; }
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    if (current.page === 'new') return;
    if (hasDraft()) { markStale(); return; }
    refresh();
  }, 300);
}

/** "Last known state" is true only when the page shows one. */
function bannerText() {
  const shown = !view.querySelector('.skeleton, .load-error');
  $('banner-text').textContent = shown ? 'Connection lost. This page shows the last known state and reconnects by itself.' : 'Connection lost. This page reconnects by itself.';
}

let es = null;
function connect() {
  es?.close();
  es = new EventSource('/api/events');
  es.onopen = () => {
    if (!banner.hidden) scheduleReload();           // events were missed while the connection was down
    banner.hidden = true;
  };
  es.onerror = () => { bannerText(); banner.hidden = false; };
  es.addEventListener('needs-you', e => {
    const { count } = JSON.parse(e.data);
    needsCount = count;
    needsEl.hidden = !count;
    needsEl.textContent = plural(count, 'decision');
    document.title = count ? `(${count}) Central Brain` : 'Central Brain';
    document.querySelector('[data-tab="needs"]').classList.toggle('lit', count > 0);
    renderSidebar();
  });
  es.addEventListener('goal-changed', e => {
    const { goalId } = JSON.parse(e.data);
    if (current.page !== 'goal' || current.goalId === goalId) scheduleReload();
  });
  es.addEventListener('worker-event', e => {
    const { goalId, event } = JSON.parse(e.data);
    if (current.goalId !== goalId) return;
    const tl = $('timeline');
    if (!tl) return;
    const follow = window.scrollY > 0 && atBottom();
    tl.insertAdjacentHTML('beforeend', threadItem({ ts: event.ts, kind: `worker-${event.kind}`, text: ['text', 'user'].includes(event.kind) ? event.detail ?? event.summary : event.summary }));
    if (follow) toBottom();
  });
  es.addEventListener('run-changed', e => {
    const { goalId } = JSON.parse(e.data);
    if (current.page !== 'goal' || current.goalId === goalId) scheduleReload();
  });
}
$('retry-now').addEventListener('click', connect);

window.addEventListener('hashchange', route);
syncDrawer();
connect();
route();
