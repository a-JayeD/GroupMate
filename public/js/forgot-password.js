/**
 * Forgotten password: university email -> emailed code and a new password.
 */
import { api } from './api.js';
import { initGuestPage } from './app.js';
import { $, flash, initPasswordToggles, showFormError, startCountdown, validate, withLoading } from './ui.js';

const GUEST = { redirectOn401: false };
const emailForm = $('#email-form');
const resetForm = $('#reset-form');
const resendButton = $('[data-resend]');
let currentEmail = '';

initGuestPage();
initPasswordToggles();

function showEmailStep(error = '') {
  resetForm.hidden = true;
  emailForm.hidden = false;
  showFormError($('[data-form-error]', emailForm), error);
  emailForm.email.focus();
}

function showCodeStep({ email, resendInSeconds }) {
  currentEmail = email;
  $('[data-reset-email]').textContent = email;
  emailForm.hidden = true;
  resetForm.hidden = false;
  showFormError($('[data-form-error]', resetForm), '');
  startCountdown(resendButton, resendInSeconds);
  resetForm.code.value = '';
  resetForm.code.focus();
}

emailForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const errorBox = $('[data-form-error]', emailForm);
  showFormError(errorBox, '');
  const email = emailForm.email.value.trim().toLowerCase();
  if (!validate([[emailForm.email, /^[^@\s]+@.+\.uiu\.ac\.bd$/.test(email) ? '' : 'Use your UIU email. It must end with .uiu.ac.bd.']])) return;
  await withLoading(event.submitter, async () => {
    try {
      showCodeStep(await api.post('/api/auth/password/forgot', { email }, GUEST));
    } catch (err) {
      showFormError(errorBox, err.message);
    }
  });
});

resendButton.addEventListener('click', async () => {
  let result = null;
  await withLoading(resendButton, async () => {
    try {
      result = await api.post('/api/auth/password/forgot', { email: currentEmail }, GUEST);
    } catch (err) {
      showFormError($('[data-form-error]', resetForm), err.message);
    }
  });
  // After withLoading, which re-enables the button.
  if (result) showCodeStep(result);
});

$('[data-change-email]').addEventListener('click', () => showEmailStep());

resetForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const errorBox = $('[data-form-error]', resetForm);
  showFormError(errorBox, '');
  const code = resetForm.code.value.replace(/\s+/g, '');
  const password = resetForm.password.value;
  const confirmPassword = resetForm.confirmPassword.value;
  const valid = validate([
    [resetForm.code, /^\d{6}$/.test(code) ? '' : 'Enter the 6-digit code.'],
    [resetForm.password, password.length >= 8 ? '' : 'Use at least 8 characters.'],
    [resetForm.confirmPassword, confirmPassword === password ? '' : 'Passwords do not match.'],
  ]);
  if (!valid) return;

  await withLoading(event.submitter, async () => {
    try {
      await api.post('/api/auth/password/reset', { code, password, confirmPassword }, GUEST);
      flash('Your password was changed.');
      location.href = '/dashboard';
    } catch (err) {
      if (err.code === 'RESET_EXPIRED') showEmailStep(err.message);
      else showFormError(errorBox, err.message);
    }
  });
});

api
  .get('/api/auth/password/forgot', GUEST)
  .then((status) => (status.step === 'code' ? showCodeStep(status) : showEmailStep()))
  .catch(() => showEmailStep());
