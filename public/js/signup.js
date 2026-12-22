/**
 * Sign-up page: university email -> verification code -> Student ID and profile.
 * The server remembers the current step, so reloading the page resumes there.
 */
import { api } from './api.js';
import { initGuestPage } from './app.js';
import { $, $$, fillDepartments, firstName, flash, initPasswordToggles, setFieldError, showFormError, withLoading } from './ui.js';

const STEPS = ['email', 'code', 'details'];
const GUEST = { redirectOn401: false };

const emailForm = $('#email-form');
const codeForm = $('#code-form');
const detailsForm = $('#details-form');
const resendButton = $('[data-resend]');
let resendTimer = null;

initGuestPage();
initPasswordToggles();
fillDepartments($('#departments'));

function showStep(step, { email, resendInSeconds = 0 } = {}) {
  $$('[data-step]').forEach((form) => {
    form.hidden = form.dataset.step !== step;
    showFormError($('[data-form-error]', form), '');
  });
  $$('[data-step-marker]').forEach((marker) => {
    const position = STEPS.indexOf(marker.dataset.stepMarker) - STEPS.indexOf(step);
    marker.classList.toggle('is-done', position < 0);
    if (position === 0) marker.setAttribute('aria-current', 'step');
    else marker.removeAttribute('aria-current');
  });
  if (email) {
    $$('[data-signup-email]').forEach((el) => {
      el.textContent = email;
    });
  }
  if (step === 'code') startResendCountdown(resendInSeconds);
  $(`[data-step="${step}"] input`).focus();
}

function startResendCountdown(seconds) {
  clearInterval(resendTimer);
  const availableAt = Date.now() + seconds * 1000;
  const render = () => {
    const left = Math.ceil((availableAt - Date.now()) / 1000);
    resendButton.disabled = left > 0;
    resendButton.firstElementChild.textContent = left > 0 ? `Resend code in ${left}s` : 'Resend code';
    if (left <= 0) clearInterval(resendTimer);
  };
  resendTimer = setInterval(render, 1000);
  render();
}

/** Run a step's request; show errors in that step's form. */
async function submitStep(form, button, action) {
  const errorBox = $('[data-form-error]', form);
  showFormError(errorBox, '');
  await withLoading(button, async () => {
    try {
      await action();
    } catch (err) {
      if (err.code === 'SIGNUP_EXPIRED') {
        showStep('email');
        showFormError($('[data-form-error]', emailForm), err.message);
        return;
      }
      showFormError(errorBox, err.message);
      if (err.code === 'OLD_PASSWORD_REQUIRED') {
        $('[data-old-password]').hidden = false;
        detailsForm.currentPassword.focus();
      }
    }
  });
}

/** `checks` is a list of [input, error message or '']. Returns true when all are fine. */
function validate(checks) {
  checks.forEach(([input, message]) => setFieldError(input, message));
  return checks.every(([, message]) => !message);
}

emailForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = emailForm.email.value.trim().toLowerCase();
  const password = emailForm.password.value;
  const confirmPassword = emailForm.confirmPassword.value;
  const valid = validate([
    [emailForm.email, /^[^@\s]+@.+\.uiu\.ac\.bd$/.test(email) ? '' : 'Use your UIU email. It must end with .uiu.ac.bd.'],
    [emailForm.password, password.length >= 8 ? '' : 'Use at least 8 characters.'],
    [emailForm.confirmPassword, confirmPassword === password ? '' : 'Passwords do not match.'],
  ]);
  if (!valid) return;

  await submitStep(emailForm, event.submitter, async () => {
    const result = await api.post('/api/auth/signup/start', { email, password, confirmPassword }, GUEST);
    codeForm.reset();
    showStep('code', result);
  });
});

codeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const code = codeForm.code.value.replace(/\s+/g, '');
  if (!validate([[codeForm.code, /^\d{6}$/.test(code) ? '' : 'Enter the 6-digit code.']])) return;

  await submitStep(codeForm, event.submitter, async () => {
    showStep('details', await api.post('/api/auth/signup/verify', { code }, GUEST));
  });
});

resendButton.addEventListener('click', async () => {
  let wait = null;
  await submitStep(codeForm, resendButton, async () => {
    const result = await api.post('/api/auth/signup/resend', {}, GUEST);
    codeForm.reset();
    codeForm.code.focus();
    wait = result.resendInSeconds;
  });
  // After withLoading, which re-enables the button.
  if (wait) startResendCountdown(wait);
});

$('[data-change-email]').addEventListener('click', () => showStep('email'));

detailsForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const values = {
    studentId: detailsForm.studentId.value.replace(/\s+/g, ''),
    fullName: detailsForm.fullName.value.trim(),
    department: detailsForm.department.value.trim(),
    batch: detailsForm.batch.value.trim(),
  };
  const needsOldPassword = !$('[data-old-password]').hidden;
  if (needsOldPassword) values.currentPassword = detailsForm.currentPassword.value;
  const valid = validate([
    [detailsForm.studentId, /^[A-Za-z0-9-]{3,20}$/.test(values.studentId) ? '' : 'Use 3–20 letters, numbers or dashes.'],
    [detailsForm.currentPassword, needsOldPassword && !values.currentPassword ? 'Enter the old password.' : ''],
    [detailsForm.fullName, values.fullName.length >= 2 ? '' : 'Please enter your full name.'],
    [detailsForm.department, values.department.length >= 2 ? '' : 'Please enter your department.'],
    [detailsForm.batch, values.batch ? '' : 'Please enter your batch.'],
  ]);
  if (!valid) return;

  await submitStep(detailsForm, event.submitter, async () => {
    const { user, linkedGroups } = await api.post('/api/auth/signup/complete', values, GUEST);
    flash(
      linkedGroups
        ? `Welcome! We found ${linkedGroups} group${linkedGroups > 1 ? 's' : ''} that already list your Student ID.`
        : `You're all set, ${firstName(user.fullName)}!`,
      linkedGroups ? 'info' : 'success'
    );
    location.href = '/dashboard';
  });
});

// The old-password field belongs to one Student ID; hide it again if the ID changes.
detailsForm.studentId.addEventListener('input', () => {
  $('[data-old-password]').hidden = true;
  detailsForm.currentPassword.value = '';
});

api
  .get('/api/auth/signup', GUEST)
  .then((status) => showStep(status.step, status))
  .catch(() => showStep('email'));
