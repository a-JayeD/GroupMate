/**
 * Login page. (Sign-up lives in signup.js.)
 */
import { api } from './api.js';
import { initGuestPage } from './app.js';
import { $, initPasswordToggles, safeNext, setFieldError, showFormError, withLoading } from './ui.js';

initGuestPage();
initPasswordToggles();

const loginForm = $('#login-form');
const errorBox = $('#form-error');

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showFormError(errorBox, '');
  const email = loginForm.email.value.trim();
  const password = loginForm.password.value;
  const emailError = !email ? 'Enter your university email.' : email.includes('@') ? '' : 'Log in with your UIU email, not your Student ID.';
  setFieldError(loginForm.email, emailError);
  setFieldError(loginForm.password, password ? '' : 'Enter your password.');
  if (emailError || !password) return;

  await withLoading($('#submit'), async () => {
    try {
      const { user } = await api.post('/api/auth/login', { email, password }, { redirectOn401: false });
      location.href = user.profileComplete ? safeNext('/dashboard') : '/complete-profile';
    } catch (err) {
      showFormError(errorBox, err.message);
    }
  });
});
