/**
 * Create a group, or edit one with ?edit=<groupId> (creator only).
 */
import { api, getCatalog } from './api.js';
import { initPage } from './app.js';
import { icon } from './icons.js';
import { $, $$, IMPORTANCE, confirmDialog, errorState, esc, flash, loadingBlock, param, setFieldError, showFormError, withLoading } from './ui.js';

const root = $('#form-root');
const editId = param('edit');
const mode = editId ? 'edit' : 'create';

let user;
let catalog;
let group = null; // edit mode
let maxMembers = 4;
const selectedFaculties = new Set();
const selectedSupervisors = new Set();

// ---------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------
function courseOptions() {
  return (
    `<option value="">Choose a course</option>` +
    catalog.courses.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')
  );
}

function termOptions() {
  return `<option value="">Choose a semester</option>` + catalog.terms.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
}

function chip(item, selected, kind) {
  return `<button type="button" class="chip" data-chip="${kind}" data-id="${item.id}" aria-pressed="${selected.has(item.id)}">${icon('check')}<span>${esc(item.name)}</span></button>`;
}

/** A list of people to pick from. Long lists scroll and can be searched by name or short code. */
function chipPicker(items, selected, kind, emptyText) {
  const label = kind === 'faculty' ? 'faculty' : 'supervisors';
  const chips = items.map((item) => chip(item, selected, kind)).join('');
  if (!chips) return `<span class="muted small">${emptyText}</span>`;
  return `
    <div class="input-wrap">
      ${icon('search')}
      <input class="input" type="search" data-chip-search="${kind}" placeholder="Search by name or short code" aria-label="Search ${label}" autocomplete="off" />
    </div>
    <div class="chip-select chip-select--scroll" role="group" aria-labelledby="${kind}-label" data-chip-list="${kind}">
      ${chips}
      <span class="muted small" data-chip-empty hidden>No match. Try another spelling.</span>
    </div>`;
}

/** Selected people stay visible, so nobody is picked without being seen. */
function filterChips(kind, text) {
  const term = text.trim().toLowerCase();
  const list = $(`[data-chip-list="${kind}"]`);
  let matches = 0;
  for (const el of list.querySelectorAll('[data-chip]')) {
    const match = el.textContent.toLowerCase().includes(term);
    if (match) matches += 1;
    el.hidden = !match && el.getAttribute('aria-pressed') !== 'true';
  }
  list.querySelector('[data-chip-empty]').hidden = matches > 0;
}

function importanceChoices(current) {
  return Object.entries(IMPORTANCE)
    .map(
      ([value, info]) => `
      <label class="choice">
        <input type="radio" name="projectImportance" value="${value}" ${current === value ? 'checked' : ''} />
        <span class="choice__body">
          <span class="choice__title">${icon(info.icon)}${esc(info.label)}</span>
          <span class="choice__desc">${esc(info.desc)}</span>
        </span>
      </label>`
    )
    .join('');
}

function memberRow(member = { name: '', studentId: '' }) {
  return `
    <div class="member-row" data-member-row>
      <div class="field member-row__name">
        <input class="input" name="memberName" placeholder="Groupmate's full name" maxlength="100" aria-label="Groupmate name" value="${esc(member.name)}" />
      </div>
      <div class="field member-row__id">
        <input class="input mono" name="memberId" placeholder="Student ID" maxlength="24" autocapitalize="characters" spellcheck="false" aria-label="Groupmate Student ID" value="${esc(member.studentId)}" />
      </div>
      <button type="button" class="btn btn-ghost btn-icon" data-remove-member aria-label="Remove groupmate">${icon('x')}</button>
    </div>`;
}

function render() {
  const isEdit = mode === 'edit';
  const archived = isEdit && group.status !== 'open';

  root.innerHTML = `
    <form class="stack" id="group-form" novalidate>
      <section class="card">
        <div class="card-head"><h2>${icon('layers')}Basics</h2></div>
        <div class="form">
          <div class="field">
            <label class="label" for="groupName">Group name</label>
            <input class="input" id="groupName" name="groupName" maxlength="60" placeholder="e.g. Debugging Survivors" required value="${esc(group?.groupName || '')}" />
            <div class="hint">Have fun with it — names don't need to be unique.</div>
          </div>
          <div class="form-row">
            <div class="field">
              <label class="label" for="courseId">Course / subject</label>
              <select class="select" id="courseId" name="courseId" required ${isEdit ? 'disabled' : ''}>${courseOptions()}</select>
            </div>
            <div class="field">
              <label class="label" for="termId">Academic semester</label>
              <select class="select" id="termId" name="termId" required ${isEdit ? 'disabled' : ''}>${termOptions()}</select>
            </div>
          </div>
          ${isEdit ? `<div class="hint">Course and semester can't be changed after a group is created.</div>` : ''}
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>${icon('users')}Team</h2></div>
        <div class="form">
          ${
            archived
              ? `<div class="callout">${icon('archive')}<span>This group is archived, so its team size is fixed at ${group.maximumMembers}.</span></div>`
              : `<div class="field">
                  <span class="label" id="size-label">Maximum team size</span>
                  <div class="row" style="flex-wrap:wrap">
                    <div class="stepper" role="group" aria-labelledby="size-label">
                      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-step="-1" aria-label="Decrease team size">${icon('chevron-down')}</button>
                      <output id="size-output" aria-live="polite">${maxMembers}</output>
                      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-step="1" aria-label="Increase team size" style="transform:rotate(180deg)">${icon('chevron-down')}</button>
                    </div>
                    <span class="hint" data-size-hint></span>
                  </div>
                </div>`
          }
          ${
            isEdit
              ? `<div class="callout">${icon('info')}<span>Add or remove groupmates from the <a href="/group?id=${group.id}">group page</a>.</span></div>`
              : `<div class="field">
                  <span class="label">Current group members <span class="optional" data-member-count></span></span>
                  <div class="member-editor" id="member-editor">
                    <div class="member-row is-creator">
                      <div class="field member-row__name"><input class="input" value="${esc(user.fullName)} (you)" readonly aria-label="You" /></div>
                      <div class="field member-row__id"><input class="input mono" value="${esc(user.studentId)}" readonly aria-label="Your Student ID" /></div>
                      <span class="btn btn-icon" aria-hidden="true" title="Creator">${icon('crown')}</span>
                    </div>
                  </div>
                  <div><button type="button" class="btn btn-secondary btn-sm" data-add-member>${icon('user-plus')}<span>Add groupmate</span></button></div>
                  <div class="hint">You're added automatically. Groupmates don't need an account yet — when they register with the same Student ID, the group appears in their My Groups.</div>
                </div>`
          }
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>${icon('target')}Project importance</h2></div>
        <div class="choice-grid" role="radiogroup" aria-label="Project importance">${importanceChoices(group?.projectImportance)}</div>
      </section>

      <section class="card">
        <div class="card-head"><h2>${icon('graduation-cap')}Preferences <span class="optional muted small">Optional</span></h2></div>
        <div class="form">
          <div class="field">
            <span class="label" id="faculty-label">Preferred faculty</span>
            ${chipPicker(catalog.faculties, selectedFaculties, 'faculty', 'No faculty listed yet.')}
            <div class="hint">Select up to 10.</div>
          </div>
          <div class="field" data-supervisor-field hidden>
            <span class="label" id="supervisor-label"><span>Preferred supervisor <span class="badge badge-accent">FYDP</span></span></span>
            ${chipPicker(catalog.supervisors, selectedSupervisors, 'supervisor', 'No supervisors listed yet.')}
            <div class="hint">Select up to 10. Only shown for the Final Year Design Project.</div>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>${icon('lock')}Private details <span class="optional muted small">Optional</span></h2></div>
        <div class="form">
          <div class="field">
            <label class="label" for="projectIdea">Project idea <span class="counter" data-idea-count>0/2000</span></label>
            <textarea class="textarea" id="projectIdea" name="projectIdea" maxlength="2000" placeholder="What do you want to build? Only you can see this until you share it with members.">${esc(group?.private?.projectIdea || '')}</textarea>
            <div class="hint">Never shown publicly. Share it with accepted members from the group page whenever you're ready.</div>
          </div>
          <div class="field">
            <label class="label" for="whatsappNumber">WhatsApp number</label>
            <input class="input" id="whatsappNumber" name="whatsappNumber" type="tel" inputmode="tel" autocomplete="tel" maxlength="20" placeholder="e.g. 01712 345678" value="${esc(group?.private?.whatsappNumber || '')}" />
            <div class="hint">Only accepted group members can see this.</div>
          </div>
        </div>
      </section>

      <div class="form-error" id="form-error" role="alert" hidden></div>
      <div class="spread">
        <a class="btn btn-ghost" href="${isEdit ? `/group?id=${group.id}` : '/dashboard'}">Cancel</a>
        <button type="submit" class="btn btn-primary btn-lg" id="submit">${icon(isEdit ? 'check' : 'sparkles')}<span>${isEdit ? 'Save changes' : 'Publish group'}</span></button>
      </div>
    </form>`;

  // Initial values
  if (isEdit) {
    $('#courseId').value = String(group.course.id);
    $('#termId').value = String(group.term.id);
  } else {
    const course = param('course');
    const term = param('term') || String(catalog.terms.find((t) => t.isDefault)?.id || '');
    if (course && catalog.courses.some((c) => String(c.id) === course)) $('#courseId').value = course;
    if (term && catalog.terms.some((t) => String(t.id) === term)) $('#termId').value = term;
  }
  updateIdeaCount();
  onCourseChange();
  bindEvents();
}

// ---------------------------------------------------------------------
// Dynamic behaviour
// ---------------------------------------------------------------------
function currentCourse() {
  if (mode === 'edit') return catalog.courses.find((c) => c.id === group.course.id) || { maxGroupSize: group.courseMaxGroupSize, isFydp: group.course.isFydp };
  return catalog.courses.find((c) => String(c.id) === $('#courseId').value) || null;
}

function memberRows() {
  return $$('[data-member-row]');
}

/** Smallest allowed maximum size. */
function minSize() {
  if (mode === 'edit') return Math.max(2, group.memberCount + group.reservedCount);
  return Math.max(2, memberRows().length + 2); // creator + groupmates + at least one open seat
}

function maxSize() {
  const course = currentCourse();
  return course ? course.maxGroupSize : 5;
}

function updateSizeUi() {
  const output = $('#size-output');
  if (!output) return;
  maxMembers = Math.min(Math.max(maxMembers, minSize()), maxSize());
  output.textContent = maxMembers;
  $('[data-step="-1"]').disabled = maxMembers <= minSize();
  $('[data-step="1"]').disabled = maxMembers >= maxSize();
  const course = currentCourse();
  $('[data-size-hint]').textContent = course
    ? `Including you. Limit for ${course.code || 'this course'}: ${course.maxGroupSize}.`
    : 'Including you. Choose a course to see its limit.';

  if (mode === 'create') {
    const count = memberRows().length + 1;
    $('[data-member-count]').textContent = `${count} of ${maxMembers} · ${maxMembers - count} open`;
    $('[data-add-member]').disabled = count + 1 >= maxMembers;
  }
}

function onCourseChange() {
  const course = currentCourse();
  // New groups default to the largest team the course allows.
  if (course && mode === 'create') maxMembers = course.maxGroupSize;
  $('[data-supervisor-field]').hidden = !(course && course.isFydp);
  updateSizeUi();
}

function updateIdeaCount() {
  $('[data-idea-count]').textContent = `${$('#projectIdea').value.length}/2000`;
}

function bindEvents() {
  const form = $('#group-form');
  $('#courseId').addEventListener('change', () => onCourseChange());

  form.addEventListener('click', (event) => {
    const step = event.target.closest('[data-step]');
    if (step) {
      maxMembers += Number(step.dataset.step);
      updateSizeUi();
      return;
    }
    const chipBtn = event.target.closest('[data-chip]');
    if (chipBtn) {
      const set = chipBtn.dataset.chip === 'faculty' ? selectedFaculties : selectedSupervisors;
      const id = Number(chipBtn.dataset.id);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      chipBtn.setAttribute('aria-pressed', String(set.has(id)));
      return;
    }
    if (event.target.closest('[data-add-member]')) {
      $('#member-editor').insertAdjacentHTML('beforeend', memberRow());
      const rows = memberRows();
      rows[rows.length - 1].querySelector('input').focus();
      updateSizeUi();
      return;
    }
    const remove = event.target.closest('[data-remove-member]');
    if (remove) {
      remove.closest('[data-member-row]').remove();
      updateSizeUi();
    }
  });

  $$('[data-chip-search]').forEach((input) => {
    input.addEventListener('input', () => filterChips(input.dataset.chipSearch, input.value));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') event.preventDefault(); // don't publish the group
    });
  });

  $('#projectIdea').addEventListener('input', updateIdeaCount);
  form.addEventListener('submit', onSubmit);
}

// ---------------------------------------------------------------------
// Submit
// ---------------------------------------------------------------------
function collectMembers() {
  const members = [];
  const seen = new Set([user.studentId]);
  let problem = null;
  for (const row of memberRows()) {
    const nameInput = row.querySelector('[name="memberName"]');
    const idInput = row.querySelector('[name="memberId"]');
    const name = nameInput.value.trim();
    const studentId = idInput.value.replace(/\s+/g, '').toUpperCase();
    setFieldError(nameInput, '');
    setFieldError(idInput, '');
    if (!name && !studentId) continue; // ignore blank rows
    if (name.length < 2) {
      setFieldError(nameInput, 'Enter their name.');
      problem = problem || nameInput;
    }
    if (!/^[A-Z0-9-]{3,20}$/.test(studentId)) {
      setFieldError(idInput, 'Enter a valid Student ID.');
      problem = problem || idInput;
    } else if (seen.has(studentId)) {
      setFieldError(idInput, studentId === user.studentId ? "That's you — you're already added." : 'Listed twice.');
      problem = problem || idInput;
    }
    seen.add(studentId);
    members.push({ name, studentId });
  }
  return { members, problem };
}

async function onSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const errorBox = $('#form-error');
  showFormError(errorBox, '');

  const groupName = form.groupName.value.trim();
  const importance = form.querySelector('[name="projectImportance"]:checked')?.value;
  let firstProblem = null;

  setFieldError(form.groupName, groupName.length >= 2 ? '' : 'Give your group a name (at least 2 characters).');
  if (groupName.length < 2) firstProblem = form.groupName;

  const course = currentCourse();
  const body = {
    groupName,
    projectImportance: importance,
    facultyIds: [...selectedFaculties],
    supervisorIds: course?.isFydp ? [...selectedSupervisors] : [],
    projectIdea: form.projectIdea.value,
    whatsappNumber: form.whatsappNumber.value.trim(),
  };

  if (mode === 'create') {
    setFieldError(form.courseId, form.courseId.value ? '' : 'Choose a course.');
    setFieldError(form.termId, form.termId.value ? '' : 'Choose a semester.');
    if (!form.courseId.value) firstProblem = firstProblem || form.courseId;
    if (!form.termId.value) firstProblem = firstProblem || form.termId;
    const { members, problem } = collectMembers();
    firstProblem = firstProblem || problem;
    Object.assign(body, { courseId: Number(form.courseId.value), termId: Number(form.termId.value), maximumMembers: maxMembers, members });
    if (!problem && members.length + 1 >= maxMembers) {
      showFormError(errorBox, `Your group starts with ${members.length + 1} members. Increase the maximum team size so there's room to recruit.`);
      return;
    }
  } else if (group.status === 'open') {
    body.maximumMembers = maxMembers;
  }

  if (!importance) {
    showFormError(errorBox, 'Choose how important this project is to your group.');
    if (!firstProblem) form.querySelector('[name="projectImportance"]').focus();
    return;
  }
  if (firstProblem) {
    firstProblem.focus();
    return;
  }

  // Shrinking the team to its current members completes and archives the group.
  if (mode === 'edit' && group.status === 'open' && maxMembers !== group.maximumMembers && maxMembers <= group.memberCount) {
    const ok = await confirmDialog({
      title: 'Complete the team?',
      message: `Your group already has ${group.memberCount} members. Setting the size to ${maxMembers} marks the team as complete and removes it from public listings. This can't be undone.`,
      confirmLabel: 'Complete team',
    });
    if (!ok) return;
  }

  await withLoading($('#submit'), async () => {
    try {
      if (mode === 'create') {
        const { id } = await api.post('/api/groups', body);
        flash('Your group is live! Share it with classmates or wait for requests.');
        location.href = `/group?id=${id}`;
      } else {
        await api.put(`/api/groups/${group.id}`, body);
        flash('Group updated.');
        location.href = `/group?id=${group.id}`;
      }
    } catch (err) {
      showFormError(errorBox, err.message);
      errorBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
}

// ---------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------
async function init() {
  root.innerHTML = loadingBlock();
  ({ user } = await initPage({ page: null }));
  catalog = await getCatalog();

  if (mode === 'edit') {
    document.title = 'Edit group · ProjectMate';
    $('[data-title]').textContent = 'Edit group';
    $('[data-subtitle]').textContent = 'Update your group details. Changes are visible right away.';
    $('[data-back]').href = `/group?id=${encodeURIComponent(editId)}`;
    const data = await api.get(`/api/groups/${encodeURIComponent(editId)}`);
    group = data.group;
    if (!group.viewer.canManage) {
      root.innerHTML = errorState('Only the group creator can edit this group.', 'Back to group');
      root.querySelector('[data-retry]').addEventListener('click', () => (location.href = `/group?id=${group.id}`));
      return;
    }
    maxMembers = group.maximumMembers;
    group.faculties.forEach((f) => selectedFaculties.add(f.id));
    group.supervisors.forEach((s) => selectedSupervisors.add(s.id));
    // Drop selections that are no longer active (the server only accepts active ones).
    for (const f of group.faculties) if (!catalog.faculties.some((x) => x.id === f.id)) selectedFaculties.delete(f.id);
    for (const s of group.supervisors) if (!catalog.supervisors.some((x) => x.id === s.id)) selectedSupervisors.delete(s.id);
  }
  render();
}

init().catch((err) => {
  root.innerHTML = errorState(err.message);
  root.querySelector('[data-retry]')?.addEventListener('click', () => location.reload());
});
