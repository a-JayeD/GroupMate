/**
 * Group details. What a student sees depends on their relationship to the group:
 *   visitor  -> public details + request to join / report
 *   invitee  -> accept or decline the invitation
 *   member   -> members' Student IDs, WhatsApp, shared project idea, leave
 *   creator  -> everything above + requests, members, idea sharing, edit, archive
 * The server decides what data is returned; this page only displays it.
 */
import { api, getPublicConfig } from './api.js';
import { initPage } from './app.js';
import { capacityBar, requestToJoin } from './cards.js';
import { icon } from './icons.js';
import {
  $,
  ARCHIVE_REASON,
  IMPORTANCE,
  avatar,
  badge,
  confirmDialog,
  emptyState,
  errorState,
  esc,
  flash,
  formatDate,
  groupStatusBadge,
  loadingBlock,
  openModal,
  param,
  timeAgo,
  timeUntil,
  toast,
  withLoading,
} from './ui.js';

const root = $('#group-root');
const groupId = param('id');
let group = null;
let incoming = { pending: [], invited: [] };
let expiryHours = 48;
getPublicConfig().then((c) => {
  if (c.invitationExpiryHours) expiryHours = c.invitationExpiryHours;
});

// ---------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------
function headerCard() {
  const v = group.viewer;
  const imp = IMPORTANCE[group.projectImportance];
  return `
    <section class="card card--accent" aria-labelledby="group-title">
      <div class="spread" style="align-items:flex-start;flex-wrap:wrap">
        <div class="cluster">
          ${group.course.code ? badge(group.course.code, 'accent') : ''}
          ${badge(group.term.name, 'outline', { iconName: 'calendar' })}
          ${groupStatusBadge(group)}
        </div>
        ${v.canReport ? `<button type="button" class="btn btn-ghost btn-sm" data-action="report">${icon('flag')}<span>Report</span></button>` : ''}
        ${v.hasReported ? `<span class="tiny muted">${icon('flag', 'icon-sm')} You reported this group</span>` : ''}
      </div>
      <h1 id="group-title" style="margin-top:14px;overflow-wrap:anywhere">${esc(group.groupName)}</h1>
      <p class="muted" style="margin-top:4px">${esc(group.course.name)}</p>

      <div class="row" style="margin-top:16px;flex-wrap:wrap;gap:16px 24px">
        <div class="group-card__creator">
          ${avatar(group.creator.name, group.creator.pictureUrl, 'sm')}
          <span>Created by <strong>${esc(group.creator.name)}</strong></span>
        </div>
      </div>

      <div style="margin-top:16px;max-width:520px">${capacityBar(group)}</div>
      <div class="cluster" style="margin-top:14px">
        ${badge(imp.label, 'outline', { iconName: imp.icon })}
        ${group.reservedCount ? badge(`${group.reservedCount} invitation${group.reservedCount > 1 ? 's' : ''} pending`, 'warning') : ''}
        <span class="tiny muted">Created ${formatDate(group.createdAt)}</span>
      </div>

      <div class="divider" style="margin:18px 0"></div>
      ${viewerActions()}
    </section>`;
}

function viewerActions() {
  const v = group.viewer;
  const req = v.request;

  if (v.canManage) {
    return `
      <div class="spread" style="flex-wrap:wrap">
        <span class="small muted">${icon('crown', 'icon-sm')} You manage this group.</span>
        <div class="cluster">
          ${group.status === 'open' && group.openSpots > 0 ? `<button type="button" class="btn btn-secondary btn-sm" data-action="add-members">${icon('user-plus')}<span>Add members</span></button>` : ''}
          <a class="btn btn-primary btn-sm" href="/create-group?edit=${group.id}">${icon('pencil')}<span>Edit group</span></a>
        </div>
      </div>`;
  }
  if (v.isMember) {
    return `
      <div class="spread" style="flex-wrap:wrap">
        <div class="callout callout-success" style="padding:10px 14px">${icon('user-check')}<span>You're a member of this group.</span></div>
        <button type="button" class="btn btn-danger btn-sm" data-action="leave">${icon('log-out')}<span>Leave group</span></button>
      </div>`;
  }
  if (req?.status === 'invited' && group.status === 'open') {
    return `
      <div class="stack-sm">
        <div class="callout callout-accent">${icon('sparkles')}<div><strong>You're invited to join!</strong><div class="small muted">Accept within ${esc(timeUntil(req.expiresAt))} to become a member. Joining cancels your other requests for this course and semester.</div></div></div>
        <div class="cluster">
          <button type="button" class="btn btn-success" data-action="accept-invite" data-id="${req.id}">${icon('check')}<span>Accept invitation</span></button>
          <button type="button" class="btn btn-secondary" data-action="decline-invite" data-id="${req.id}">Decline</button>
        </div>
      </div>`;
  }
  if (req?.status === 'pending') {
    return `
      <div class="spread" style="flex-wrap:wrap">
        <div class="callout" style="padding:10px 14px">${icon('clock')}<span>Your request is waiting for ${esc(group.creator.name)}.</span></div>
        <button type="button" class="btn btn-secondary btn-sm" data-action="withdraw" data-id="${req.id}">${icon('undo')}<span>Withdraw request</span></button>
      </div>`;
  }
  if (v.canRequest) {
    return `
      <div class="spread" style="flex-wrap:wrap">
        <span class="small muted">${group.openSpots} open spot${group.openSpots === 1 ? '' : 's'} · The creator reviews every request.</span>
        <button type="button" class="btn btn-primary btn-lg" data-action="request">${icon('send')}<span>Request to join</span></button>
      </div>`;
  }
  const link = v.otherGroupInCourseTerm ? ` <a href="/group?id=${v.otherGroupInCourseTerm.id}">Open your group</a>` : '';
  return `<div class="callout">${icon('info')}<span>${esc(v.blockedReason || 'You cannot request to join this group.')}${link}</span></div>`;
}

function requestsCard() {
  const pending = incoming.pending;
  const invited = incoming.invited;
  const full = group.openSpots <= 0;
  return `
    <section class="card" aria-labelledby="requests-title">
      <div class="card-head">
        <h2 id="requests-title">${icon('inbox')}Join requests</h2>
        ${pending.length ? `<span class="count-badge">${pending.length}</span>` : ''}
      </div>
      ${
        group.status !== 'open'
          ? `<p class="muted small">This group is archived and no longer accepts requests.</p>`
          : pending.length
            ? `<div class="stack">${pending.map(requestItem).join('')}</div>`
            : `<p class="muted small">No pending requests right now. New requests appear here and in your notifications.</p>`
      }
      ${full && pending.length ? `<div class="callout callout-warning" style="margin-top:14px">${icon('hourglass')}<span>All seats are taken or reserved. Wait for invitations to be answered, or increase the team size.</span></div>` : ''}
      ${
        invited.length
          ? `<div class="section-title" style="margin-top:20px">${icon('send', 'icon-sm')}Invitations sent</div>
             <div class="stack-sm">${invited
               .map(
                 (r) => `
               <div class="row">
                 ${avatar(r.requester.fullName, r.requester.pictureUrl, 'sm')}
                 <div class="grow"><div class="strong small">${esc(r.requester.fullName)}</div><div class="tiny muted">Waiting for them to accept</div></div>
                 ${badge(timeUntil(r.expiresAt), 'accent', { iconName: 'clock' })}
               </div>`
               )
               .join('')}</div>`
          : ''
      }
    </section>`;
}

function requestItem(r) {
  const p = r.requester;
  return `
    <article class="request-card">
      <div class="row" style="align-items:flex-start">
        ${avatar(p.fullName, p.pictureUrl, 'md')}
        <div class="grow">
          <div class="strong">${esc(p.fullName)}</div>
          <div class="small muted"><span class="mono">${esc(p.studentId)}</span> · ${esc(p.department)} · Batch ${esc(p.batch)}</div>
        </div>
        <span class="tiny muted">${esc(timeAgo(r.createdAt))}</span>
      </div>
      ${r.introductionMessage ? `<blockquote class="pre-wrap">${esc(r.introductionMessage)}</blockquote>` : ''}
      <div class="cluster">
        <button type="button" class="btn btn-success btn-sm" data-action="approve" data-id="${r.id}" ${group.openSpots <= 0 ? 'disabled' : ''}>${icon('check')}<span>Accept</span></button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="decline" data-id="${r.id}">${icon('x')}<span>Decline</span></button>
      </div>
    </article>`;
}

function membersCard() {
  const insider = group.viewer.isMember;
  const canManage = group.viewer.canManage;
  return `
    <section class="card" aria-labelledby="members-title">
      <div class="card-head">
        <h2 id="members-title">${icon('users')}Members</h2>
        <span class="small muted strong">${group.memberCount}/${group.maximumMembers}</span>
      </div>
      <div>
        ${group.members
          .map((m) => {
            const badges = [
              m.isCreator ? badge('Creator', 'accent', { iconName: 'crown' }) : '',
              m.isYou ? badge('You', 'info') : '',
              insider && !m.registered ? badge('Not on ProjectMate yet', 'neutral') : '',
            ].join('');
            const removable = canManage && !m.registered && !m.isCreator;
            return `
              <div class="member">
                ${avatar(m.name, m.pictureUrl, 'md')}
                <div class="grow">
                  <div class="member__name">${esc(m.name)} ${badges}</div>
                  ${insider && m.studentId ? `<div class="member__meta mono">${esc(m.studentId)}</div>` : ''}
                </div>
                ${removable ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-action="remove-member" data-id="${m.id}" data-name="${esc(m.name)}" aria-label="Remove ${esc(m.name)}" title="Remove (e.g. to fix a typo)">${icon('trash')}</button>` : ''}
              </div>`;
          })
          .join('')}
      </div>
      ${
        insider
          ? `<p class="hint" style="margin-top:12px">Members added by the creator are linked automatically when they register with the same Student ID.</p>`
          : ''
      }
    </section>`;
}

function ideaCard() {
  const p = group.private;
  if (group.viewer.canManage) {
    return `
      <section class="card" aria-labelledby="idea-title">
        <div class="card-head">
          <h2 id="idea-title">${icon('lightbulb')}Project idea</h2>
          ${p.ideaShared ? badge('Shared with members', 'success', { iconName: 'eye' }) : badge('Private', 'neutral', { iconName: 'lock' })}
        </div>
        ${
          p.projectIdea
            ? `<div class="private-box pre-wrap">${esc(p.projectIdea)}</div>`
            : `<p class="muted small">No idea added yet. <a href="/create-group?edit=${group.id}">Add one</a> — it stays private until you share it.</p>`
        }
        <div class="divider" style="margin:16px 0"></div>
        <label class="switch">
          <span>
            <span class="strong">Share Project Idea with Members</span>
            <span class="hint" style="display:block">Accepted members — including future ones — can read it while this is on.</span>
          </span>
          <input type="checkbox" data-share-toggle ${p.ideaShared ? 'checked' : ''} ${p.hasIdea ? '' : 'disabled'} />
          <span class="switch__track" aria-hidden="true"></span>
        </label>
      </section>`;
  }
  return `
    <section class="card" aria-labelledby="idea-title">
      <div class="card-head"><h2 id="idea-title">${icon('lightbulb')}Project idea</h2></div>
      ${
        p.projectIdea
          ? `<div class="private-box pre-wrap">${esc(p.projectIdea)}</div>`
          : `<div class="callout">${icon('lock')}<span>The creator hasn't shared the project idea yet.</span></div>`
      }
    </section>`;
}

function contactCard() {
  const number = group.private.whatsappNumber;
  const international = number && number.startsWith('+');
  return `
    <section class="card" aria-labelledby="contact-title">
      <div class="card-head"><h2 id="contact-title">${icon('message-circle')}Group contact</h2>${badge('Members only', 'neutral', { iconName: 'lock' })}</div>
      ${
        number
          ? `<div class="row" style="flex-wrap:wrap">
               <div class="grow"><div class="tiny muted">WhatsApp</div><div class="strong mono" style="font-size:1.05rem">${esc(number)}</div></div>
               <button type="button" class="btn btn-secondary btn-sm" data-action="copy-phone">${icon('check-check')}<span>Copy</span></button>
               ${international ? `<a class="btn btn-secondary btn-sm" href="https://wa.me/${esc(number.replace(/\D/g, ''))}" target="_blank" rel="noopener noreferrer">${icon('external-link')}<span>Open WhatsApp</span></a>` : ''}
             </div>`
          : `<p class="muted small">${group.viewer.canManage ? `No WhatsApp number yet. <a href="/create-group?edit=${group.id}">Add one</a> for your members.` : "The creator hasn't added a WhatsApp number."}</p>`
      }
    </section>`;
}

function preferencesCard() {
  const imp = IMPORTANCE[group.projectImportance];
  const tags = (items) =>
    items.length ? `<div class="tag-list">${items.map((i) => `<span class="tag">${esc(i.name)}</span>`).join('')}</div>` : `<span class="muted small">No preference</span>`;
  return `
    <section class="card" aria-labelledby="prefs-title">
      <div class="card-head"><h2 id="prefs-title">${icon('graduation-cap')}Preferences</h2></div>
      <div class="stack">
        <div>
          <div class="section-title">${icon(imp.icon, 'icon-sm')}Project importance</div>
          <div class="strong">${esc(imp.label)}</div>
          <p class="small muted">${esc(imp.desc)}</p>
        </div>
        <div><div class="section-title">Preferred faculty</div>${tags(group.faculties)}</div>
        ${group.course.isFydp ? `<div><div class="section-title">Preferred supervisor</div>${tags(group.supervisors)}</div>` : ''}
      </div>
    </section>`;
}

function privacyNote() {
  return `
    <div class="callout">${icon('shield')}<span>The project idea and WhatsApp contact are shared only with accepted members of this group.</span></div>`;
}

function manageCard() {
  const open = group.status === 'open';
  return `
    <section class="card" aria-labelledby="manage-title">
      <div class="card-head"><h2 id="manage-title">${icon('shield')}Manage</h2></div>
      <div class="stack">
        ${
          open
            ? `<div class="spread" style="flex-wrap:wrap">
                 <div class="grow"><div class="strong">Archive group</div><p class="small muted">Stops new requests and removes it from Explore. Members keep access.</p></div>
                 <button type="button" class="btn btn-danger btn-sm" data-action="archive">${icon('archive')}<span>Archive</span></button>
               </div>`
            : `<div class="callout">${icon('archive')}<span>Archived${group.archivedAt ? ` on ${esc(formatDate(group.archivedAt))}` : ''} · ${esc(ARCHIVE_REASON[group.archiveReason] || '')}. Members can still view it.</span></div>`
        }
        <div class="spread" style="flex-wrap:wrap">
          <div class="grow"><div class="strong">Leave group</div><p class="small muted">Ownership can't be transferred, so leaving also archives the group.</p></div>
          <button type="button" class="btn btn-ghost btn-sm" data-action="leave">${icon('log-out')}<span>Leave</span></button>
        </div>
      </div>
    </section>`;
}

function render() {
  document.title = `${group.groupName} · ProjectMate`;
  const v = group.viewer;
  const insider = v.isMember;
  root.innerHTML = `
    ${headerCard()}
    <div class="two-col" style="margin-top:20px">
      <div class="stack">
        ${v.canManage ? requestsCard() : ''}
        ${membersCard()}
      </div>
      <div class="stack">
        ${insider ? ideaCard() : ''}
        ${insider ? contactCard() : ''}
        ${preferencesCard()}
        ${insider ? '' : privacyNote()}
        ${v.canManage ? manageCard() : ''}
      </div>
    </div>`;
}

// ---------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------
async function load() {
  const data = await api.get(`/api/groups/${encodeURIComponent(groupId)}`);
  group = data.group;
  incoming = group.viewer.canManage ? await api.get(`/api/groups/${group.id}/requests`) : { pending: [], invited: [] };
  render();
}

async function reload() {
  try {
    await load();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/** Run an API action from a button, then refresh the page data. */
async function act(button, fn, successMessage) {
  await withLoading(button, async () => {
    try {
      await fn();
      if (successMessage) toast(successMessage);
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  await reload();
}

// ---------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------
function addMembersDialog() {
  const free = group.openSpots;
  const row = () => `
    <div class="member-row" data-member-row>
      <div class="field member-row__name"><input class="input" name="memberName" placeholder="Full name" maxlength="100" aria-label="Name" /></div>
      <div class="field member-row__id"><input class="input mono" name="memberId" placeholder="Student ID" maxlength="24" autocapitalize="characters" aria-label="Student ID" /></div>
      <button type="button" class="btn btn-ghost btn-icon" data-remove-row aria-label="Remove row">${icon('x')}</button>
    </div>`;
  const modal = openModal({
    title: 'Add groupmates',
    description: `Add people you're already working with. ${free} seat${free === 1 ? '' : 's'} free.`,
    iconName: 'user-plus',
    body: `
      <form id="add-form" class="stack" novalidate>
        <div class="member-editor" data-rows>${row()}</div>
        <div><button type="button" class="btn btn-secondary btn-sm" data-add-row>${icon('plus')}<span>Another groupmate</span></button></div>
        <p class="hint">They don't need an account. When they register with the same Student ID, the group appears in their My Groups.</p>
        <div class="form-error" data-error hidden></div>
      </form>`,
    footer: `
      <button type="button" class="btn btn-secondary" data-close>Cancel</button>
      <button type="submit" form="add-form" class="btn btn-primary" data-submit>${icon('user-plus')}<span>Add to group</span></button>`,
  });
  const rows = modal.$('[data-rows]');
  const updateAddButton = () => {
    modal.$('[data-add-row]').disabled = rows.children.length >= free;
  };
  updateAddButton();
  rows.querySelector('input').focus();

  modal.dialog.addEventListener('click', (event) => {
    if (event.target.closest('[data-add-row]')) {
      rows.insertAdjacentHTML('beforeend', row());
      rows.lastElementChild.querySelector('input').focus();
      updateAddButton();
    }
    const remove = event.target.closest('[data-remove-row]');
    if (remove && rows.children.length > 1) {
      remove.closest('[data-member-row]').remove();
      updateAddButton();
    }
  });

  modal.$('#add-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorBox = modal.$('[data-error]');
    errorBox.hidden = true;
    const members = [...rows.querySelectorAll('[data-member-row]')]
      .map((r) => ({
        name: r.querySelector('[name="memberName"]').value.trim(),
        studentId: r.querySelector('[name="memberId"]').value.replace(/\s+/g, '').toUpperCase(),
      }))
      .filter((m) => m.name || m.studentId);
    if (!members.length) {
      errorBox.hidden = false;
      errorBox.innerHTML = `${icon('alert-triangle')}<span>Enter at least one name and Student ID.</span>`;
      return;
    }
    await withLoading(modal.$('[data-submit]'), async () => {
      try {
        const result = await api.post(`/api/groups/${group.id}/members`, { members });
        toast(result.archived ? 'Members added — your team is now complete!' : `Added ${result.added} member${result.added > 1 ? 's' : ''}.`);
        modal.close();
        await reload();
      } catch (err) {
        errorBox.hidden = false;
        errorBox.innerHTML = `${icon('alert-triangle')}<span>${esc(err.message)}</span>`;
      }
    });
  });
}

function reportDialog() {
  const reasons = ['Misleading information', 'Inappropriate content', 'Spam or fake group', 'Other'];
  const modal = openModal({
    title: 'Report this group',
    description: 'Reports are anonymous. Groups reported by several students are removed from Explore automatically.',
    iconName: 'flag',
    tone: 'danger',
    body: `
      <form id="report-form" class="form" novalidate>
        <div class="field">
          <label class="label" for="report-reason">Reason</label>
          <select class="select" id="report-reason" required>
            <option value="">Choose a reason</option>
            ${reasons.map((r) => `<option>${esc(r)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="label" for="report-details">Details <span class="optional">Optional</span></label>
          <textarea class="textarea" id="report-details" maxlength="500" placeholder="What's wrong with this group?"></textarea>
        </div>
        <div class="form-error" data-error hidden></div>
      </form>`,
    footer: `
      <button type="button" class="btn btn-secondary" data-close>Cancel</button>
      <button type="submit" form="report-form" class="btn btn-danger-solid" data-submit>${icon('flag')}<span>Submit report</span></button>`,
  });
  modal.$('#report-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorBox = modal.$('[data-error]');
    const category = modal.$('#report-reason').value;
    const details = modal.$('#report-details').value.trim();
    if (!category) {
      errorBox.hidden = false;
      errorBox.innerHTML = `${icon('alert-triangle')}<span>Please choose a reason.</span>`;
      return;
    }
    await withLoading(modal.$('[data-submit]'), async () => {
      try {
        await api.post(`/api/groups/${group.id}/report`, { reason: details ? `${category}: ${details}` : category });
        toast('Thanks — your report was submitted.');
        modal.close();
        await reload();
      } catch (err) {
        errorBox.hidden = false;
        errorBox.innerHTML = `${icon('alert-triangle')}<span>${esc(err.message)}</span>`;
      }
    });
  });
}

// ---------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------
root.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const id = button.dataset.id;

  switch (button.dataset.action) {
    case 'request': {
      const request = await requestToJoin(group);
      if (request) await reload();
      break;
    }
    case 'withdraw':
      if (await confirmDialog({ title: 'Withdraw your request?', message: `${group.groupName} will no longer see your request. You can request again later.`, confirmLabel: 'Withdraw', danger: true, iconName: 'undo' })) {
        await act(button, () => api.post(`/api/requests/${id}/withdraw`), 'Request withdrawn.');
      }
      break;
    case 'accept-invite':
      if (await confirmDialog({ title: `Join ${group.groupName}?`, message: `You'll become a member. Your other requests and invitations for ${group.course.name} (${group.term.name}) will be cancelled.`, confirmLabel: 'Join group', iconName: 'users' })) {
        await act(button, () => api.post(`/api/invitations/${id}/accept`), `Welcome to ${group.groupName}!`);
      }
      break;
    case 'decline-invite':
      if (await confirmDialog({ title: 'Decline this invitation?', message: 'Your reserved seat will be released for someone else.', confirmLabel: 'Decline', danger: true })) {
        await act(button, () => api.post(`/api/invitations/${id}/decline`), 'Invitation declined.');
      }
      break;
    case 'approve':
      await act(button, () => api.post(`/api/requests/${id}/approve`), `Invitation sent. They have ${expiryHours} hours to accept.`);
      break;
    case 'decline':
      if (await confirmDialog({ title: 'Decline this request?', message: 'The student will be notified. They will not be able to request this group again.', confirmLabel: 'Decline', danger: true })) {
        await act(button, () => api.post(`/api/requests/${id}/decline`), 'Request declined.');
      }
      break;
    case 'remove-member':
      if (await confirmDialog({ title: `Remove ${button.dataset.name}?`, message: 'Use this to fix a mistake, such as a wrong Student ID. Registered members can only leave on their own.', confirmLabel: 'Remove', danger: true, iconName: 'user-minus' })) {
        await act(button, () => api.del(`/api/groups/${group.id}/members/${id}`), 'Member removed.');
      }
      break;
    case 'add-members':
      addMembersDialog();
      break;
    case 'archive':
      if (await confirmDialog({ title: 'Archive this group?', message: 'It will stop accepting requests and disappear from Explore. Members keep access. Archived groups cannot be reopened.', confirmLabel: 'Archive group', danger: true, iconName: 'archive' })) {
        await act(button, () => api.post(`/api/groups/${group.id}/archive`), 'Group archived.');
      }
      break;
    case 'leave': {
      const creator = group.viewer.canManage;
      const ok = await confirmDialog({
        title: `Leave ${group.groupName}?`,
        message: creator
          ? 'Ownership cannot be transferred, so the group will be archived. Its history is kept and other members keep access.'
          : 'You will lose access to member-only details. You can then join another group for this course.',
        confirmLabel: 'Leave group',
        danger: true,
        iconName: 'log-out',
      });
      if (!ok) break;
      await withLoading(button, async () => {
        try {
          await api.post(`/api/groups/${group.id}/leave`);
          flash(`You left ${group.groupName}.`);
          location.href = '/my-groups';
        } catch (err) {
          toast(err.message, 'error');
        }
      });
      break;
    }
    case 'report':
      reportDialog();
      break;
    case 'copy-phone':
      try {
        await navigator.clipboard.writeText(group.private.whatsappNumber);
        toast('Number copied.');
      } catch {
        toast('Could not copy — please select the number manually.', 'error');
      }
      break;
    default:
  }
});

root.addEventListener('change', async (event) => {
  const toggle = event.target.closest('[data-share-toggle]');
  if (!toggle) return;
  toggle.disabled = true;
  try {
    await api.post(`/api/groups/${group.id}/share-idea`, { shared: toggle.checked });
    toast(toggle.checked ? 'Project idea shared with members.' : 'Project idea hidden from members.');
  } catch (err) {
    toast(err.message, 'error');
  }
  await reload();
});

$('[data-back]').addEventListener('click', (event) => {
  const ref = document.referrer && new URL(document.referrer);
  if (ref && ref.origin === location.origin && ref.pathname !== location.pathname && history.length > 1) {
    event.preventDefault();
    history.back();
  }
});

// ---------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------
async function init() {
  root.innerHTML = loadingBlock('Loading group…');
  await initPage({ page: null });
  if (!groupId) throw Object.assign(new Error('No group selected.'), { status: 404 });
  await load();
}

init().catch((err) => {
  if (err.status === 404 || err.status === 400) {
    root.innerHTML = emptyState({
      iconName: 'archive',
      title: 'This group is no longer available',
      text: 'It may have been archived, or the link is incorrect.',
      action: `<a class="btn btn-primary" href="/dashboard">${icon('compass')}<span>Explore groups</span></a>`,
    });
    return;
  }
  root.innerHTML = errorState(err.message);
  root.querySelector('[data-retry]')?.addEventListener('click', () => location.reload());
});
