/**
 * Profile completion (after registration) and profile settings.
 * Both pages use the same form; `data-mode` decides what happens after saving.
 */
import { api, getPublicConfig } from './api.js';
import { initPage, logout, updateUserAvatar } from './app.js';
import { $, avatar, esc, firstName, flash, formatDate, safeNext, setFieldError, showFormError, toast, withLoading } from './ui.js';

const form = $('#profile-form');
const mode = form.dataset.mode; // 'complete' | 'settings'
const errorBox = $('#form-error');
const pictureInput = $('#picture-input');
const preview = $('[data-avatar-preview]');

// Common department names as suggestions; students can type anything.
const DEPARTMENTS = ['CSE', 'EEE', 'Data Science', 'BBA', 'Economics', 'Civil Engineering', 'English', 'Pharmacy', 'Media Studies'];
$('#departments').innerHTML = DEPARTMENTS.map((d) => `<option value="${esc(d)}"></option>`).join('');

let user;
let maxUploadMb = 2;

function renderUser() {
  preview.innerHTML = avatar(user.fullName || user.studentId, user.profilePictureUrl, mode === 'complete' ? 'lg' : 'xl');
  if (mode === 'settings') {
    $('[data-display-name]').textContent = user.fullName || 'Your profile';
    $('[data-student-id]').textContent = user.studentId;
    $('#studentIdField').value = user.studentId;
    $('[data-member-since]').textContent = `Member since ${formatDate(user.createdAt)}`;
    $('[data-remove-picture]').hidden = !user.profilePictureUrl;
    updateUserAvatar(user);
  }
}

async function init() {
  const result = await initPage({ page: mode === 'settings' ? 'profile' : 'complete', requireProfile: mode === 'settings' });
  user = result.user;
  if (mode === 'complete' && user.profileComplete) {
    // Already done — straight to the app.
    location.replace(safeNext('/dashboard'));
    return;
  }
  form.fullName.value = user.fullName || '';
  form.department.value = user.department || '';
  form.batch.value = user.batch || '';
  renderUser();
  getPublicConfig().then((c) => {
    if (c.maxUploadMb) maxUploadMb = c.maxUploadMb;
  });
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  showFormError(errorBox, '');
  const values = {
    fullName: form.fullName.value.trim(),
    department: form.department.value.trim(),
    batch: form.batch.value.trim(),
  };
  let valid = true;
  for (const [key, label] of [
    ['fullName', 'your full name'],
    ['department', 'your department'],
    ['batch', 'your batch'],
  ]) {
    const empty = !values[key];
    setFieldError(form[key], empty ? `Please enter ${label}.` : '');
    if (empty) valid = false;
  }
  if (values.fullName && values.fullName.length < 2) {
    setFieldError(form.fullName, 'Name is too short.');
    valid = false;
  }
  if (!valid) return;

  await withLoading($('#submit'), async () => {
    try {
      const data = await api.put('/api/profile', values);
      user = data.user;
      if (mode === 'complete') {
        flash(`You're all set, ${firstName(user.fullName)}!`);
        location.href = safeNext('/dashboard');
      } else {
        renderUser();
        toast('Profile saved.');
      }
    } catch (err) {
      showFormError(errorBox, err.message);
    }
  });
});

pictureInput.addEventListener('change', async () => {
  const file = pictureInput.files[0];
  pictureInput.value = '';
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    toast('Please choose a JPG, PNG or WebP image.', 'error');
    return;
  }
  if (file.size > maxUploadMb * 1024 * 1024) {
    toast(`That image is larger than ${maxUploadMb} MB.`, 'error');
    return;
  }
  const label = document.querySelector('label[for="picture-input"]');
  const formData = new FormData();
  formData.append('picture', file);
  label.classList.add('is-loading');
  try {
    const data = await api.upload('/api/profile/picture', formData);
    user = data.user;
    renderUser();
    toast('Photo updated.');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    label.classList.remove('is-loading');
  }
});

$('[data-remove-picture]')?.addEventListener('click', async (event) => {
  await withLoading(event.currentTarget, async () => {
    try {
      const data = await api.del('/api/profile/picture');
      user = data.user;
      renderUser();
      toast('Photo removed.');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
});

document.querySelectorAll('[data-logout]').forEach((button) => button.addEventListener('click', () => logout()));

init().catch((err) => {
  showFormError(errorBox, err.message);
});
