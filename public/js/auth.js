/**
 * Login and registration pages.
 */
import { api } from './api.js';
import { initGuestPage } from './app.js';
import { icon } from './icons.js';
import { $, flash, safeNext, setFieldError, showFormError, withLoading } from './ui.js';

initGuestPage();

// Show / hide password buttons
document.querySelectorAll('[data-toggle-password]').forEach((button) => {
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

const loginForm = $('#login-form');
const registerForm = $('#register-form');
const errorBox = $('#form-error');

if (loginForm) {
  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    showFormError(errorBox, '');
    const studentId = loginForm.studentId.value.trim();
    const password = loginForm.password.value;
    setFieldError(loginForm.studentId, studentId ? '' : 'Enter your Student ID.');
    setFieldError(loginForm.password, password ? '' : 'Enter your password.');
    if (!studentId || !password) return;

    await withLoading($('#submit'), async () => {
      try {
        const { user } = await api.post('/api/auth/login', { studentId, password }, { redirectOn401: false });
        location.href = user.profileComplete ? safeNext('/dashboard') : '/complete-profile';
      } catch (err) {
        showFormError(errorBox, err.message);
      }
    });
  });
}

if (registerForm) {
  registerForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    showFormError(errorBox, '');
    const studentId = registerForm.studentId.value.replace(/\s+/g, '');
    const password = registerForm.password.value;
    const confirmPassword = registerForm.confirmPassword.value;

    let valid = true;
    if (!/^[A-Za-z0-9-]{3,20}$/.test(studentId)) {
      setFieldError(registerForm.studentId, 'Use 3–20 letters, numbers or dashes.');
      valid = false;
    } else setFieldError(registerForm.studentId, '');
    if (password.length < 8) {
      setFieldError(registerForm.password, 'Use at least 8 characters.');
      valid = false;
    } else setFieldError(registerForm.password, '');
    if (confirmPassword !== password) {
      setFieldError(registerForm.confirmPassword, 'Passwords do not match.');
      valid = false;
    } else setFieldError(registerForm.confirmPassword, '');
    if (!valid) return;

    await withLoading($('#submit'), async () => {
      try {
        const { linkedGroups } = await api.post('/api/auth/register', { studentId, password, confirmPassword }, { redirectOn401: false });
        if (linkedGroups) {
          flash(`Welcome! We found ${linkedGroups} group${linkedGroups > 1 ? 's' : ''} that already list your Student ID.`, 'info');
        }
        location.href = '/complete-profile';
      } catch (err) {
        showFormError(errorBox, err.message);
        if (err.code === 'STUDENT_ID_TAKEN') registerForm.studentId.focus();
      }
    });
  });
}
