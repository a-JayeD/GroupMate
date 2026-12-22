/**
 * Shared UI helpers: escaping, toasts, modals, avatars, dates and labels.
 */
import { icon } from './icons.js';

// ---------------------------------------------------------------------
// Safety: always escape user-provided text before putting it in HTML.
// ---------------------------------------------------------------------
export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export function param(name) {
  return new URLSearchParams(location.search).get(name);
}

/** Only allow same-site relative redirects (prevents open redirects). */
export function safeNext(fallback = '/dashboard') {
  const next = param('next');
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : fallback;
}

// ---------------------------------------------------------------------
// Labels shared across pages
// ---------------------------------------------------------------------
export const IMPORTANCE = {
  just_pass: { label: 'Just Pass', icon: 'feather', desc: 'Complete the course requirements without unnecessary complexity.' },
  balanced: { label: 'Balanced', icon: 'scale', desc: 'Reasonable quality with manageable effort.' },
  high_quality: { label: 'High Quality', icon: 'rocket', desc: 'Stronger implementation, documentation, research and presentation.' },
};

export const REQUEST_STATUS = {
  pending: { label: 'Pending', tone: 'warning' },
  invited: { label: 'Invited', tone: 'accent' },
  accepted: { label: 'Joined', tone: 'success' },
  declined: { label: 'Declined', tone: 'error' },
  invitation_declined: { label: 'You declined', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'neutral' },
};

export const ARCHIVE_REASON = {
  FULL: 'Team complete',
  REPORT_THRESHOLD: 'Removed after reports',
  MANUAL: 'Archived by creator',
  CREATOR_LEFT: 'Creator left',
};

export function badge(text, tone = 'neutral', { dot = false, iconName = null } = {}) {
  const cls = tone === 'neutral' ? '' : ` badge-${tone}`;
  return `<span class="badge${cls}${dot ? ' badge-dot' : ''}">${iconName ? icon(iconName) : ''}${esc(text)}</span>`;
}

export function requestBadge(status) {
  const s = REQUEST_STATUS[status] || { label: status, tone: 'neutral' };
  return badge(s.label, s.tone, { dot: true });
}

/** Status badge for a group (open / archived / full). */
export function groupStatusBadge(group) {
  if (group.status === 'archived') {
    const tone = group.archiveReason === 'FULL' ? 'success' : group.archiveReason === 'REPORT_THRESHOLD' ? 'error' : 'neutral';
    return badge(ARCHIVE_REASON[group.archiveReason] || 'Archived', tone, { iconName: group.archiveReason === 'FULL' ? 'check' : 'archive' });
  }
  if (group.openSpots <= 0) return badge('Invitations pending', 'warning', { dot: true });
  if (group.openSpots === 1) return badge('1 spot left', 'warning', { dot: true });
  return badge(`${group.openSpots} spots left`, 'success', { dot: true });
}

// ---------------------------------------------------------------------
// Avatars with graceful fallback to initials
// ---------------------------------------------------------------------
const TITLES = new Set(['md', 'md.', 'mr', 'mr.', 'ms', 'ms.', 'mrs', 'mrs.', 'dr', 'dr.', 'prof', 'prof.']);

export function initials(name) {
  const words = String(name || '?')
    .trim()
    .split(/\s+/)
    .filter((w) => !TITLES.has(w.toLowerCase()));
  if (!words.length) return '?';
  const first = words[0][0] || '';
  const last = words.length > 1 ? words[words.length - 1][0] : '';
  return (first + last).toUpperCase();
}

/** "Md. Rahim Uddin" -> "Rahim" (skips honorifics for friendly greetings). */
export function firstName(name) {
  const words = String(name || '')
    .trim()
    .split(/\s+/)
    .filter((w) => !TITLES.has(w.toLowerCase()));
  return words[0] || String(name || '').trim();
}

function toneFor(name) {
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash % 5;
}

export function avatar(name, url, size = '') {
  const sizeClass = size ? ` avatar-${size}` : '';
  const text = esc(initials(name));
  const inner = url ? `<img src="${esc(url)}" alt="" loading="lazy" data-avatar-img>` : text;
  return `<span class="avatar${sizeClass}" data-tone="${toneFor(name)}" data-initials="${text}" aria-hidden="true">${inner}</span>`;
}

// Missing/broken avatar images fall back to initials. Error events don't bubble,
// so listen in the capture phase (inline onerror handlers are blocked by our CSP).
document.addEventListener(
  'error',
  (event) => {
    const img = event.target;
    if (img instanceof HTMLImageElement && img.hasAttribute('data-avatar-img')) {
      const holder = img.parentElement;
      holder.textContent = holder.dataset.initials || '?';
    }
  },
  true
);

// ---------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------
export function timeAgo(date) {
  const seconds = Math.round((Date.now() - new Date(date).getTime()) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return formatDate(date);
}

export function timeUntil(date) {
  const ms = new Date(date).getTime() - Date.now();
  if (ms <= 0) return 'expired';
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 24) return `${Math.floor(hours / 24)} d ${hours % 24} h left`;
  if (hours >= 1) return `${hours} h left`;
  return `${Math.max(1, Math.round(ms / 60000))} min left`;
}

export function formatDate(date) {
  return new Date(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDateTime(date) {
  return new Date(date).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

// ---------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------
function toastRegion() {
  let region = document.getElementById('toast-region');
  if (!region) {
    region = document.createElement('div');
    region.id = 'toast-region';
    region.className = 'toast-region';
    region.setAttribute('aria-live', 'polite');
    document.body.appendChild(region);
  }
  return region;
}

export function toast(message, type = 'success') {
  const icons = { success: 'check-circle', error: 'alert-triangle', info: 'info' };
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `${icon(icons[type] || 'info')}<span>${esc(message)}</span>`;
  toastRegion().appendChild(el);
  const remove = () => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 240);
  };
  setTimeout(remove, type === 'error' ? 6000 : 3800);
  el.addEventListener('click', remove);
}

/** Show a toast on the next page (e.g. after a redirect). */
export function flash(message, type = 'success') {
  sessionStorage.setItem('pm.flash', JSON.stringify({ message, type }));
}

export function showFlash() {
  const raw = sessionStorage.getItem('pm.flash');
  if (!raw) return;
  sessionStorage.removeItem('pm.flash');
  try {
    const { message, type } = JSON.parse(raw);
    toast(message, type);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------
// Buttons: disable + spinner while an async action runs
// ---------------------------------------------------------------------
export async function withLoading(button, fn) {
  if (!button) return fn();
  if (button.classList.contains('is-loading')) return undefined;
  button.classList.add('is-loading');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  try {
    return await fn();
  } finally {
    button.classList.remove('is-loading');
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

// ---------------------------------------------------------------------
// Modals (native <dialog>: focus trapping and Esc to close are built in)
// ---------------------------------------------------------------------
export function openModal({ title, description = '', iconName = null, tone = 'accent', body = '', footer = '', onClose = null }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'modal';
  dialog.setAttribute('aria-labelledby', 'modal-title');
  dialog.innerHTML = `
    <div class="modal__panel">
      <div class="modal__head">
        <div>
          ${iconName ? `<div class="modal__icon" data-tone="${tone}">${icon(iconName, 'icon-lg')}</div>` : ''}
          <h2 id="modal-title">${esc(title)}</h2>
          ${description ? `<p>${esc(description)}</p>` : ''}
        </div>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-close aria-label="Close">${icon('x')}</button>
      </div>
      ${body ? `<div class="modal__body">${body}</div>` : ''}
      ${footer ? `<div class="modal__foot">${footer}</div>` : ''}
    </div>`;
  document.body.appendChild(dialog);

  const close = (value) => {
    if (dialog.open) dialog.close(value ?? '');
  };
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (onClose) onClose(dialog.returnValue);
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close(); // click on the backdrop
    if (event.target.closest('[data-close]')) close();
  });
  dialog.showModal();
  return { dialog, close, $: (selector) => dialog.querySelector(selector) };
}

/** A confirmation dialog for destructive or important actions. Resolves true/false. */
export function confirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, iconName = null }) {
  return new Promise((resolve) => {
    let confirmed = false;
    const modal = openModal({
      title,
      description: message,
      iconName: iconName || (danger ? 'alert-triangle' : 'info'),
      tone: danger ? 'danger' : 'accent',
      footer: `
        <button type="button" class="btn btn-secondary" data-close>${esc(cancelLabel)}</button>
        <button type="button" class="btn ${danger ? 'btn-danger-solid' : 'btn-primary'}" data-confirm>${esc(confirmLabel)}</button>`,
      onClose: () => resolve(confirmed),
    });
    modal.$('[data-confirm]').addEventListener('click', () => {
      confirmed = true;
      modal.close('confirm');
    });
    modal.$('[data-confirm]').focus();
  });
}

// ---------------------------------------------------------------------
// Empty, loading and error states
// ---------------------------------------------------------------------
export function emptyState({ iconName = 'inbox', title, text = '', action = '' }) {
  return `
    <div class="empty glass">
      <div class="empty__icon">${icon(iconName)}</div>
      <h3>${esc(title)}</h3>
      ${text ? `<p>${esc(text)}</p>` : ''}
      ${action}
    </div>`;
}

export function skeletonCards(count = 3) {
  const card = `
    <div class="skeleton-card glass" aria-hidden="true">
      <div class="skeleton skeleton-line" style="width:60%;height:18px"></div>
      <div class="skeleton skeleton-line" style="width:40%"></div>
      <div class="skeleton skeleton-line" style="width:50%;margin-top:6px"></div>
      <div class="skeleton" style="height:84px;border-radius:14px;margin-top:4px"></div>
      <div class="skeleton" style="height:36px;border-radius:10px;margin-top:auto"></div>
    </div>`;
  return Array.from({ length: count }, () => card).join('');
}

export function loadingBlock(text = 'Loading…') {
  return `<div class="loading-block" role="status"><div class="spinner"></div><span>${esc(text)}</span></div>`;
}

export function errorState(message, retryLabel = 'Try again') {
  return emptyState({
    iconName: 'alert-triangle',
    title: 'Something went wrong',
    text: message,
    action: `<button type="button" class="btn btn-secondary" data-retry>${icon('refresh')}<span>${esc(retryLabel)}</span></button>`,
  });
}

/** Show / hide buttons for password inputs: <button data-toggle-password="inputId">. */
export function initPasswordToggles() {
  $$('[data-toggle-password]').forEach((button) => {
    const input = document.getElementById(button.dataset.togglePassword);
    const render = () => {
      const visible = input.type === 'text';
      button.innerHTML = icon(visible ? 'eye-off' : 'eye');
      button.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
    };
    button.addEventListener('click', () => {
      input.type = input.type === 'password' ? 'text' : 'password';
      render();
      input.focus();
    });
    render();
  });
}

/** Common department names as suggestions; students can type anything. */
export function fillDepartments(datalist) {
  const names = ['CSE', 'EEE', 'Data Science', 'BBA', 'Economics', 'Civil Engineering', 'English', 'Pharmacy', 'Media Studies'];
  datalist.innerHTML = names.map((name) => `<option value="${esc(name)}"></option>`).join('');
}

/** Show a field-level error message under an input. */
export function setFieldError(input, message) {
  const field = input.closest('.field');
  let el = field?.querySelector('.field-error');
  if (!message) {
    input.removeAttribute('aria-invalid');
    el?.remove();
    return;
  }
  input.setAttribute('aria-invalid', 'true');
  if (!el && field) {
    el = document.createElement('div');
    el.className = 'field-error';
    el.id = `${input.id || input.name}-error`;
    field.appendChild(el);
    input.setAttribute('aria-describedby', el.id);
  }
  if (el) el.textContent = message;
}

/** `checks` is a list of [input, error message or '']. Returns true when all are fine. */
export function validate(checks) {
  checks.forEach(([input, message]) => setFieldError(input, message));
  return checks.every(([, message]) => !message);
}

/** Keep a "Resend code" button disabled for a number of seconds. */
const countdowns = new WeakMap();
export function startCountdown(button, seconds) {
  clearInterval(countdowns.get(button));
  const availableAt = Date.now() + seconds * 1000;
  const render = () => {
    const left = Math.ceil((availableAt - Date.now()) / 1000);
    button.disabled = left > 0;
    button.firstElementChild.textContent = left > 0 ? `Resend code in ${left}s` : 'Resend code';
    if (left <= 0) clearInterval(countdowns.get(button));
  };
  countdowns.set(button, setInterval(render, 1000));
  render();
}

export function showFormError(container, message) {
  if (!container) return;
  if (!message) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  container.hidden = false;
  container.innerHTML = `${icon('alert-triangle')}<span>${esc(message)}</span>`;
}
