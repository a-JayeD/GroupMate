/**
 * My Requests: invitations to respond to, pending requests, and history.
 */
import { api } from './api.js';
import { initPage } from './app.js';
import { icon } from './icons.js';
import { $, $$, confirmDialog, emptyState, errorState, esc, formatDateTime, loadingBlock, param, requestBadge, timeAgo, timeUntil, toast, withLoading } from './ui.js';

const panel = $('#panel');
let data = { invitations: [], pending: [], previous: [] };
let activeTab = param('tab');

function groupMeta(item) {
  const g = item.group;
  return `
    <div class="list-item__meta">
      <span>${esc(g.courseCode || g.courseName)} · ${esc(g.termName)}</span>
      <span>${icon('users', 'icon-sm')} ${g.memberCount}/${g.maximumMembers}</span>
      <span>by ${esc(g.creatorName)}</span>
    </div>`;
}

function invitationItem(item) {
  return `
    <article class="list-item glass">
      <div class="list-item__body">
        <div class="cluster">
          <a class="list-item__title" href="/group?id=${item.group.id}">${esc(item.group.name)}</a>
          ${requestBadge('invited')}
        </div>
        ${groupMeta(item)}
        <div class="list-item__meta">
          <span class="text-accent strong">${icon('clock', 'icon-sm')} ${esc(timeUntil(item.expiresAt))}</span>
          <span>expires ${esc(formatDateTime(item.expiresAt))}</span>
        </div>
      </div>
      <div class="list-item__actions">
        <button type="button" class="btn btn-secondary btn-sm" data-action="decline-invite" data-id="${item.id}">Decline</button>
        <button type="button" class="btn btn-success btn-sm" data-action="accept-invite" data-id="${item.id}">${icon('check')}<span>Accept</span></button>
      </div>
    </article>`;
}

function pendingItem(item) {
  return `
    <article class="list-item glass">
      <div class="list-item__body">
        <div class="cluster">
          <a class="list-item__title" href="/group?id=${item.group.id}">${esc(item.group.name)}</a>
          ${requestBadge('pending')}
        </div>
        ${groupMeta(item)}
        <div class="list-item__meta"><span>Requested ${esc(timeAgo(item.createdAt))}</span></div>
      </div>
      <div class="list-item__actions">
        <button type="button" class="btn btn-secondary btn-sm" data-action="withdraw" data-id="${item.id}">${icon('undo')}<span>Withdraw</span></button>
      </div>
    </article>`;
}

function previousItem(item) {
  const viewable = item.status === 'accepted' || item.group.status === 'open';
  return `
    <article class="list-item glass">
      <div class="list-item__body">
        <div class="cluster">
          ${viewable ? `<a class="list-item__title" href="/group?id=${item.group.id}">${esc(item.group.name)}</a>` : `<span class="list-item__title">${esc(item.group.name)}</span>`}
          ${requestBadge(item.status)}
        </div>
        ${groupMeta(item)}
        <div class="list-item__meta"><span>Updated ${esc(timeAgo(item.updatedAt))}</span></div>
      </div>
    </article>`;
}

const EMPTY = {
  invitations: {
    iconName: 'sparkles',
    title: 'No invitations yet',
    text: 'When a group creator accepts your request, the invitation shows up here. You then accept it to become a member.',
  },
  pending: {
    iconName: 'send',
    title: 'No pending requests',
    text: 'Find a group that fits you and send a request to join.',
    action: `<a class="btn btn-primary" href="/dashboard">${icon('compass')}<span>Explore groups</span></a>`,
  },
  previous: { iconName: 'clock', title: 'Nothing here yet', text: 'Accepted, declined, withdrawn and expired requests appear here.' },
};

function render() {
  for (const tab of $$('[data-tab]')) tab.setAttribute('aria-selected', String(tab.dataset.tab === activeTab));
  for (const key of ['invitations', 'pending']) {
    const el = $(`[data-count="${key}"]`);
    el.textContent = data[key].length;
    el.hidden = !data[key].length;
  }
  panel.setAttribute('aria-labelledby', `tab-${activeTab}`);
  const list = data[activeTab];
  if (!list.length) {
    panel.innerHTML = emptyState(EMPTY[activeTab]);
    return;
  }
  const renderItem = { invitations: invitationItem, pending: pendingItem, previous: previousItem }[activeTab];
  panel.innerHTML = `<div class="list">${list.map(renderItem).join('')}</div>`;
}

async function load({ initial = false } = {}) {
  if (initial) panel.innerHTML = loadingBlock();
  try {
    data = await api.get('/api/my-requests');
    if (!['invitations', 'pending', 'previous'].includes(activeTab)) {
      activeTab = data.invitations.length ? 'invitations' : data.pending.length ? 'pending' : 'invitations';
    }
    render();
  } catch (err) {
    panel.innerHTML = errorState(err.message);
  }
}

$('#tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('[data-tab]');
  if (!tab) return;
  activeTab = tab.dataset.tab;
  history.replaceState(null, '', `/my-requests?tab=${activeTab}`);
  render();
});

panel.addEventListener('click', async (event) => {
  if (event.target.closest('[data-retry]')) return load({ initial: true });
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const id = Number(button.dataset.id);
  const all = [...data.invitations, ...data.pending];
  const item = all.find((r) => r.id === id);
  if (!item) return;

  let call;
  let success;
  if (button.dataset.action === 'accept-invite') {
    const ok = await confirmDialog({
      title: `Join ${item.group.name}?`,
      message: `You'll become a member. Your other requests and invitations for ${item.group.courseName} (${item.group.termName}) will be cancelled. Requests for other courses stay as they are.`,
      confirmLabel: 'Join group',
      iconName: 'users',
    });
    if (!ok) return;
    call = () => api.post(`/api/invitations/${id}/accept`);
    success = `Welcome to ${item.group.name}!`;
  } else if (button.dataset.action === 'decline-invite') {
    const ok = await confirmDialog({ title: 'Decline this invitation?', message: 'Your reserved seat will be released for someone else.', confirmLabel: 'Decline', danger: true });
    if (!ok) return;
    call = () => api.post(`/api/invitations/${id}/decline`);
    success = 'Invitation declined.';
  } else if (button.dataset.action === 'withdraw') {
    const ok = await confirmDialog({ title: 'Withdraw this request?', message: `${item.group.name} will no longer see your request.`, confirmLabel: 'Withdraw', danger: true, iconName: 'undo' });
    if (!ok) return;
    call = () => api.post(`/api/requests/${id}/withdraw`);
    success = 'Request withdrawn.';
  } else return;

  await withLoading(button, async () => {
    try {
      await call();
      toast(success);
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  await load();
});

initPage({ page: 'requests' })
  .then(() => load({ initial: true }))
  .catch((err) => {
    panel.innerHTML = errorState(err.message);
  });
