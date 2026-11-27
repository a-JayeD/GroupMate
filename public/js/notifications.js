/**
 * Notifications: list, unread indicators, mark as read, open the related page.
 */
import { api } from './api.js';
import { initPage, setUnreadCount } from './app.js';
import { icon } from './icons.js';
import { $, emptyState, errorState, esc, formatDateTime, loadingBlock, timeAgo, toast, withLoading } from './ui.js';

const root = $('#list-root');
const markAllBtn = $('#mark-all');
const loadMoreBtn = $('#load-more');
let items = [];
let hasMore = false;

const TYPE_STYLE = {
  join_request_received: { icon: 'user-plus', tone: 'accent' },
  request_approved: { icon: 'sparkles', tone: 'accent' },
  request_declined: { icon: 'x-circle', tone: 'error' },
  invitation_accepted: { icon: 'user-check', tone: 'success' },
  invitation_declined: { icon: 'user-x', tone: 'warning' },
  invitation_expired: { icon: 'hourglass', tone: 'warning' },
  group_archived: { icon: 'archive', tone: 'info' },
  membership_linked: { icon: 'link', tone: 'success' },
  request_cancelled: { icon: 'info', tone: 'info' },
  member_left: { icon: 'user-minus', tone: 'warning' },
};

function itemHtml(n) {
  const style = TYPE_STYLE[n.type] || { icon: 'bell', tone: 'info' };
  return `
    <div class="row" style="gap:6px">
      <a class="notif glass${n.isRead ? '' : ' is-unread'}" href="${esc(n.link)}" data-id="${n.id}" data-read="${n.isRead}">
        <span class="notif__icon" data-tone="${style.tone}">${icon(style.icon)}</span>
        <span class="notif__body">
          <span class="notif__message">${esc(n.message)}</span>
          <span class="notif__time" style="display:block" title="${esc(formatDateTime(n.createdAt))}">${esc(timeAgo(n.createdAt))}</span>
        </span>
        ${n.isRead ? '' : '<span class="notif__dot" aria-label="Unread"></span>'}
      </a>
      ${n.isRead ? '' : `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-mark="${n.id}" aria-label="Mark as read" title="Mark as read">${icon('check')}</button>`}
    </div>`;
}

function render() {
  const unread = items.filter((n) => !n.isRead).length;
  markAllBtn.hidden = unread === 0;
  loadMoreBtn.hidden = !hasMore;
  if (!items.length) {
    root.innerHTML = emptyState({
      iconName: 'bell',
      title: "You're all caught up",
      text: 'Join requests, invitations and group updates will appear here.',
    });
    return;
  }
  root.innerHTML = `<div class="list">${items.map(itemHtml).join('')}</div>`;
}

async function load({ older = false } = {}) {
  const before = older && items.length ? items[items.length - 1].id : null;
  const data = await api.get(`/api/notifications${before ? `?before=${before}` : ''}`);
  items = older ? items.concat(data.items) : data.items;
  hasMore = data.hasMore;
  setUnreadCount(data.unreadCount);
  render();
}

async function markRead(id) {
  await api.post(`/api/notifications/${id}/read`);
  const n = items.find((x) => x.id === id);
  if (n) n.isRead = true;
  setUnreadCount(items.filter((x) => !x.isRead).length);
}

root.addEventListener('click', async (event) => {
  if (event.target.closest('[data-retry]')) {
    root.innerHTML = loadingBlock();
    return load().catch((err) => (root.innerHTML = errorState(err.message)));
  }
  const markBtn = event.target.closest('[data-mark]');
  if (markBtn) {
    try {
      await markRead(Number(markBtn.dataset.mark));
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
    return;
  }
  const link = event.target.closest('a.notif');
  if (link && link.dataset.read === 'false') {
    // Mark as read before following the link.
    event.preventDefault();
    try {
      await markRead(Number(link.dataset.id));
    } finally {
      location.href = link.getAttribute('href');
    }
  }
});

markAllBtn.addEventListener('click', () =>
  withLoading(markAllBtn, async () => {
    try {
      await api.post('/api/notifications/read-all');
      items.forEach((n) => {
        n.isRead = true;
      });
      setUnreadCount(0);
      render();
      toast('All notifications marked as read.');
    } catch (err) {
      toast(err.message, 'error');
    }
  })
);

loadMoreBtn.addEventListener('click', () =>
  withLoading(loadMoreBtn, () => load({ older: true }).catch((err) => toast(err.message, 'error')))
);

root.innerHTML = loadingBlock();
initPage({ page: 'notifications' })
  .then(() => load())
  .catch((err) => {
    root.innerHTML = errorState(err.message);
  });
