/**
 * Group card rendering (Explore + My Groups) and the "Request to join" dialog.
 */
import { api } from './api.js';
import { icon } from './icons.js';
import { IMPORTANCE, avatar, badge, esc, groupStatusBadge, openModal, toast, withLoading } from './ui.js';

function namesSummary(items, empty = 'Any') {
  if (!items || !items.length) return `<span class="muted">${empty}</span>`;
  const first = items.slice(0, 2).map((i) => esc(i.name)).join(', ');
  return items.length > 2 ? `${first} <span class="muted">+${items.length - 2}</span>` : first;
}

export function capacityBar(group) {
  const max = group.maximumMembers || 1;
  const filled = Math.min(100, (group.memberCount / max) * 100);
  const reserved = Math.min(100 - filled, (group.reservedCount / max) * 100);
  const reservedText = group.reservedCount ? ` · ${group.reservedCount} invited` : '';
  return `
    <div class="capacity" title="${group.memberCount} of ${max} members${reservedText}">
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${group.memberCount}"
           aria-label="Members">
        <div class="progress__fill" style="width:${filled}%"></div>
        ${reserved ? `<div class="progress__reserved" style="left:${filled}%;width:${reserved}%"></div>` : ''}
      </div>
      <strong>${group.memberCount}/${max} members</strong>
    </div>`;
}

/** The main action button on an Explore card, based on the viewer's relationship to the group. */
function cardAction(group) {
  const v = group.viewer || {};
  if (v.isCreator) return `<a class="btn btn-primary btn-sm" href="/group?id=${group.id}">${icon('crown')}<span>Manage</span></a>`;
  if (v.isMember) return `<a class="btn btn-secondary btn-sm" href="/group?id=${group.id}">${icon('user-check')}<span>Your group</span></a>`;
  if (v.request?.status === 'invited') return `<a class="btn btn-primary btn-sm" href="/my-requests">${icon('sparkles')}<span>Respond</span></a>`;
  if (v.request?.status === 'pending') return `<button class="btn btn-secondary btn-sm" disabled>${icon('clock')}<span>Requested</span></button>`;
  if (v.inCourseTerm) {
    return `<button class="btn btn-secondary btn-sm" disabled title="You are already in a group for this course and semester">${icon('lock')}<span>In a group</span></button>`;
  }
  return `<button class="btn btn-primary btn-sm" data-action="request" data-group-id="${group.id}">${icon('send')}<span>Request to join</span></button>`;
}

/** variant: 'explore' (public listing) or 'mine' (My Groups). */
export function groupCard(group, { variant = 'explore' } = {}) {
  const imp = IMPORTANCE[group.projectImportance] || { label: group.projectImportance, icon: 'target' };
  const statusBadge = variant === 'mine' ? myGroupBadges(group) : groupStatusBadge(group);
  const actions =
    variant === 'mine'
      ? `<a class="btn btn-primary btn-sm" href="/group?id=${group.id}">${icon('arrow-right')}<span>Open group</span></a>`
      : `<a class="btn btn-secondary btn-sm" href="/group?id=${group.id}">View details</a>${cardAction(group)}`;

  return `
    <article class="group-card glass" data-group-card="${group.id}">
      <div class="group-card__top">
        <div class="grow">
          <h3 class="group-card__title"><a href="/group?id=${group.id}">${esc(group.groupName)}</a></h3>
          <div class="group-card__course">
            ${group.course.code ? badge(group.course.code, 'accent') : ''}
            <span>${esc(group.course.name)}</span>
          </div>
        </div>
        <div class="cluster" style="justify-content:flex-end">${statusBadge}</div>
      </div>

      <div class="group-card__creator">
        ${avatar(group.creator.name, group.creator.pictureUrl, 'sm')}
        <span>Created by <strong>${esc(group.creator.name)}</strong></span>
      </div>

      ${capacityBar(group)}

      <dl class="meta-list">
        <div class="meta-row">${icon('calendar')}<dt>Semester</dt><dd>${esc(group.term.name)}</dd></div>
        <div class="meta-row">${icon(imp.icon)}<dt>Importance</dt><dd>${esc(imp.label)}</dd></div>
        <div class="meta-row">${icon('graduation-cap')}<dt>Faculty</dt><dd title="${esc(group.faculties.map((f) => f.name).join(', '))}">${namesSummary(group.faculties)}</dd></div>
        ${
          group.course.isFydp
            ? `<div class="meta-row">${icon('award')}<dt>Supervisor</dt><dd title="${esc(group.supervisors.map((s) => s.name).join(', '))}">${namesSummary(group.supervisors)}</dd></div>`
            : ''
        }
      </dl>

      <div class="group-card__actions">${actions}</div>
    </article>`;
}

function myGroupBadges(group) {
  const parts = [];
  if (group.viewer?.isCreator) parts.push(badge('Creator', 'accent', { iconName: 'crown' }));
  if (group.pendingRequestCount) parts.push(badge(`${group.pendingRequestCount} new`, 'warning', { dot: true }));
  parts.push(groupStatusBadge(group));
  return parts.join('');
}

/**
 * Ask for an optional introduction and send a join request.
 * Resolves with the created request, or null if cancelled.
 */
export function requestToJoin(group) {
  return new Promise((resolve) => {
    let result = null;
    const modal = openModal({
      title: `Join ${group.groupName}`,
      description: `${group.course.name} · ${group.term.name}. The creator will review your profile and request.`,
      iconName: 'send',
      body: `
        <form class="form" id="join-form" novalidate>
          <div class="field">
            <label class="label" for="intro">Introduce yourself <span class="optional">Optional</span></label>
            <textarea class="textarea" id="intro" name="intro" maxlength="500"
              placeholder="e.g. I'm comfortable with SQL and backend work, and I can commit 10 hours a week."></textarea>
            <div class="hint"><span data-count>0</span>/500 · Your name, Student ID, department and batch are shared with the creator.</div>
          </div>
          <div class="form-error" data-error hidden></div>
        </form>`,
      footer: `
        <button type="button" class="btn btn-secondary" data-close>Cancel</button>
        <button type="submit" form="join-form" class="btn btn-primary" data-submit>${icon('send')}<span>Send request</span></button>`,
      onClose: () => resolve(result),
    });

    const textarea = modal.$('#intro');
    const counter = modal.$('[data-count]');
    textarea.addEventListener('input', () => {
      counter.textContent = textarea.value.length;
    });
    textarea.focus();

    modal.$('#join-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const errorBox = modal.$('[data-error]');
      errorBox.hidden = true;
      await withLoading(modal.$('[data-submit]'), async () => {
        try {
          const data = await api.post(`/api/groups/${group.id}/request`, { introductionMessage: textarea.value });
          result = data.request;
          toast(`Request sent to ${group.groupName}.`);
          modal.close();
        } catch (err) {
          errorBox.hidden = false;
          errorBox.innerHTML = `${icon('alert-triangle')}<span>${esc(err.message)}</span>`;
        }
      });
    });
  });
}
