/**
 * App shell: header, mobile tab bar, footer, auth guard and unread badge.
 * Every page calls `initPage()` (logged-in pages) or `initGuestPage()`.
 */
import { api, getPublicConfig } from './api.js';
import { icon } from './icons.js';
import { avatar, esc, showFlash } from './ui.js';

const NAV = [
  { key: 'explore', href: '/dashboard', label: 'Explore', short: 'Explore', icon: 'compass' },
  { key: 'groups', href: '/my-groups', label: 'My Groups', short: 'Groups', icon: 'users' },
  { key: 'requests', href: '/my-requests', label: 'My Requests', short: 'Requests', icon: 'send' },
  { key: 'notifications', href: '/notifications', label: 'Notifications', short: 'Alerts', icon: 'bell' },
];

let currentUser = null;

function current(page, key) {
  return page === key ? ' aria-current="page"' : '';
}

function unreadBadge(count) {
  return `<span class="count-badge" data-unread ${count ? '' : 'hidden'}>${count > 99 ? '99+' : count}</span>`;
}

function renderHeader(user, page, unread) {
  const header = document.getElementById('app-header');
  if (!header) return;
  header.className = 'app-header';
  header.innerHTML = `
    <div class="container">
      <div class="app-header__bar">
        <a class="brand" href="/dashboard" aria-label="ProjectMate home">
          <img src="/assets/logo.svg" alt="" width="32" height="32"><span>ProjectMate</span>
        </a>
        <nav class="nav" aria-label="Main">
          ${NAV.map(
            (item) => `<a href="${item.href}"${current(page, item.key)}>${icon(item.icon)}<span>${item.label}</span>${
              item.key === 'notifications' ? unreadBadge(unread) : ''
            }</a>`
          ).join('')}
        </nav>
        <div class="header-actions">
          <a class="btn btn-primary btn-sm btn-create" href="/create-group" aria-label="Create a group">${icon('plus')}<span class="btn-label">Create group</span></a>
          <a class="avatar-link" href="/profile" aria-label="Your profile"${current(page, 'profile')}>${avatar(user.fullName || user.studentId, user.profilePictureUrl)}</a>
        </div>
      </div>
    </div>`;
}

function renderTabBar(page, unread) {
  let bar = document.getElementById('tab-bar');
  if (!bar) {
    bar = document.createElement('nav');
    bar.id = 'tab-bar';
    document.body.appendChild(bar);
  }
  bar.className = 'tab-bar';
  bar.setAttribute('aria-label', 'Main');
  const items = [...NAV, { key: 'profile', href: '/profile', short: 'Profile', icon: 'user' }];
  bar.innerHTML = items
    .map(
      (item) =>
        `<a href="${item.href}"${current(page, item.key)}>${icon(item.icon)}<span>${item.short}</span>${
          item.key === 'notifications' ? unreadBadge(unread) : ''
        }</a>`
    )
    .join('');
  document.body.classList.add('has-tabbar');
}

const CREDITS = [
  { role: 'Idea by', name: 'Md. Ashique Iqbal', photo: '/assets/asique.jpg' },
  { role: 'Developer', name: 'Md. Ali Arman Jayed', photo: '/assets/jayed.jpg' },
];

function creditsHtml() {
  const people = CREDITS.map(
    (p) => `
            <div class="credit">
              ${avatar(p.name, p.photo)}
              <div>
                <div class="credit__role">${esc(p.role)}</div>
                <div class="credit__name">${esc(p.name)}</div>
              </div>
            </div>`
  );
  return `<div class="credits">${people.join('')}</div>`;
}

/** Footer with the optional GitHub star link. Only the login page also credits the people behind the project. */
async function renderFooter() {
  const footer = document.getElementById('app-footer');
  if (!footer) return;
  footer.className = 'app-footer';
  footer.innerHTML = `
    <div class="container">
      <div class="app-footer__inner">
        ${document.body.dataset.page === 'login' ? creditsHtml() : ''}
        <div class="footer-meta">
          <span>ProjectMate · Find your people. Build better projects.</span>
          <span data-github></span>
        </div>
      </div>
    </div>`;

  // Only show the GitHub link when a repository URL is configured.
  const config = await getPublicConfig();
  const slot = footer.querySelector('[data-github]');
  if (config.githubRepoUrl && slot) {
    const link = document.createElement('a');
    link.className = 'github-link';
    link.href = config.githubRepoUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.innerHTML = `${icon('github')}<span>Star this project on GitHub</span>${icon('star', 'icon-sm icon-star')}`;
    slot.replaceWith(link);
  }
}

export function setUnreadCount(count) {
  document.querySelectorAll('[data-unread]').forEach((el) => {
    el.hidden = !count;
    el.textContent = count > 99 ? '99+' : String(count);
  });
}

async function refreshUnread() {
  try {
    const { unreadCount } = await api.get('/api/notifications/unread-count');
    setUnreadCount(unreadCount);
  } catch {
    /* offline or logged out — ignore */
  }
}

export function getUser() {
  return currentUser;
}

export function updateUserAvatar(user) {
  currentUser = user;
  const link = document.querySelector('.avatar-link');
  if (link) link.innerHTML = avatar(user.fullName || user.studentId, user.profilePictureUrl);
}

/**
 * For logged-in pages. Loads the current student, renders the shell and
 * redirects to profile completion when required.
 */
export async function initPage({ page = null, requireProfile = true } = {}) {
  const { user, unreadCount } = await api.get('/api/auth/me');
  currentUser = user;
  if (requireProfile && !user.profileComplete) {
    location.replace('/complete-profile');
    return new Promise(() => {}); // stop the page from continuing
  }
  if (user.profileComplete || page === 'profile') {
    renderHeader(user, page, unreadCount);
    renderTabBar(page, unreadCount);
  }
  renderFooter();
  showFlash();

  setInterval(() => {
    if (document.visibilityState === 'visible') refreshUnread();
  }, 60_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshUnread();
  });
  return { user, unreadCount };
}

/** For login/register pages. */
export function initGuestPage() {
  renderFooter();
  showFlash();
}

export async function logout() {
  try {
    await api.post('/api/auth/logout');
  } finally {
    sessionStorage.clear();
    location.href = '/login';
  }
}
