/**
 * Explore (dashboard): filter groups by course and semester, open details, request to join.
 */
import { api, getCatalog } from './api.js';
import { initPage } from './app.js';
import { groupCard, requestToJoin } from './cards.js';
import { icon } from './icons.js';
import { $, emptyState, errorState, esc, firstName, param, skeletonCards, withLoading } from './ui.js';

const PAGE_SIZE = 12;
const courseSelect = $('#course');
const termSelect = $('#term');
const results = $('#results');
const loadMoreBtn = $('#load-more');

let catalog;
let groups = [];
let offset = 0;
let requestToken = 0;

function savedFilters() {
  try {
    return JSON.parse(localStorage.getItem('pm.filters') || '{}');
  } catch {
    return {};
  }
}

function selectedCourse() {
  return catalog.courses.find((c) => String(c.id) === courseSelect.value) || null;
}

function selectedTerm() {
  return catalog.terms.find((t) => String(t.id) === termSelect.value) || null;
}

function populateFilters() {
  courseSelect.innerHTML =
    `<option value="">All courses</option>` +
    catalog.courses.map((c) => `<option value="${c.id}">${esc(c.name)}${c.isFydp ? '' : ` · ${esc(c.code)}`}</option>`).join('');
  termSelect.innerHTML =
    `<option value="">All semesters</option>` + catalog.terms.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');

  // Priority: URL > last used > default term.
  const saved = savedFilters();
  const defaultTerm = catalog.terms.find((t) => t.isDefault);
  const course = param('course') ?? saved.course ?? '';
  const term = param('term') ?? saved.term ?? (defaultTerm ? String(defaultTerm.id) : '');
  if ([...courseSelect.options].some((o) => o.value === String(course))) courseSelect.value = String(course);
  if ([...termSelect.options].some((o) => o.value === String(term))) termSelect.value = String(term);
  courseSelect.disabled = false;
  termSelect.disabled = false;
}

function updateFilterUi() {
  courseSelect.classList.toggle('is-active', Boolean(courseSelect.value));
  termSelect.classList.toggle('is-active', Boolean(termSelect.value));
  localStorage.setItem('pm.filters', JSON.stringify({ course: courseSelect.value, term: termSelect.value }));

  const params = new URLSearchParams();
  if (courseSelect.value) params.set('course', courseSelect.value);
  if (termSelect.value) params.set('term', termSelect.value);
  history.replaceState(null, '', params.toString() ? `/dashboard?${params}` : '/dashboard');

  // "Create group" pre-fills the current selection.
  $('[data-create-link]').href = `/create-group${params.toString() ? `?${params}` : ''}`;
  const course = selectedCourse();
  $('[data-results-title]').textContent = course ? course.name : 'Recruiting now';
}

function renderGroups(total) {
  if (!groups.length) {
    const params = new URLSearchParams();
    if (courseSelect.value) params.set('course', courseSelect.value);
    if (termSelect.value) params.set('term', termSelect.value);
    const course = selectedCourse();
    results.innerHTML = emptyState({
      iconName: 'users',
      title: course ? 'No groups found for this course yet.' : 'No groups found yet.',
      text: 'Be the first — create a group, add the teammates you already have, and let others request to join.',
      action: `<a class="btn btn-primary btn-lg" href="/create-group${params.toString() ? `?${params}` : ''}">${icon('plus')}<span>Create Your Own Group</span></a>`,
    });
    $('[data-results-count]').textContent = '';
    loadMoreBtn.hidden = true;
    return;
  }
  results.innerHTML = `<div class="grid-cards">${groups.map((g) => groupCard(g)).join('')}</div>`;
  $('[data-results-count]').textContent = `${total} group${total === 1 ? '' : 's'} recruiting`;
}

async function loadGroups({ append = false } = {}) {
  const token = ++requestToken;
  if (!append) {
    offset = 0;
    groups = [];
    results.innerHTML = `<div class="grid-cards">${skeletonCards(3)}</div>`;
    loadMoreBtn.hidden = true;
  }
  const params = new URLSearchParams({ limit: PAGE_SIZE, offset });
  if (courseSelect.value) params.set('courseId', courseSelect.value);
  if (termSelect.value) params.set('termId', termSelect.value);

  try {
    const data = await api.get(`/api/groups?${params}`);
    if (token !== requestToken) return; // a newer filter change won
    groups = append ? groups.concat(data.groups) : data.groups;
    offset = groups.length;
    renderGroups(data.total);
    loadMoreBtn.hidden = !data.hasMore;
  } catch (err) {
    if (token !== requestToken) return;
    results.innerHTML = errorState(err.message);
  }
}

results.addEventListener('click', async (event) => {
  if (event.target.closest('[data-retry]')) return loadGroups();
  const button = event.target.closest('[data-action="request"]');
  if (!button) return;
  const group = groups.find((g) => String(g.id) === button.dataset.groupId);
  if (!group) return;
  const request = await requestToJoin(group);
  if (request) {
    group.viewer.request = { id: request.id, status: request.status };
    const card = results.querySelector(`[data-group-card="${group.id}"]`);
    if (card) card.outerHTML = groupCard(group);
  }
});

loadMoreBtn.addEventListener('click', () => withLoading(loadMoreBtn, () => loadGroups({ append: true })));

for (const select of [courseSelect, termSelect]) {
  select.addEventListener('change', () => {
    updateFilterUi();
    loadGroups();
  });
}

async function init() {
  const { user } = await initPage({ page: 'explore' });
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  $('[data-greeting]').textContent = `${greeting}, ${firstName(user.fullName)}`;

  results.innerHTML = `<div class="grid-cards">${skeletonCards(3)}</div>`;
  catalog = await getCatalog();
  populateFilters();
  updateFilterUi();
  await loadGroups();
}

init().catch((err) => {
  results.innerHTML = errorState(err.message);
});
