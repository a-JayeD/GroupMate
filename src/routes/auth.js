/**
 * /api/auth — email-verified sign-up, login, password reset, logout, current user.
 */
const express = require('express');
const passwordReset = require('../services/passwordReset');
const signup = require('../services/signup');
const students = require('../services/students');
const notifications = require('../services/notifications');
const { loginLimiter, oldPasswordLimiter, sendCodeLimiter } = require('../middleware/security');
const { requireAuth } = require('../middleware/auth');

/** Start a fresh session (prevents session fixation) holding only the given values. */
function startSession(req, values) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      Object.assign(req.session, values);
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}

function createAuthRouter({ mailer }) {
  const router = express.Router();

  // Sign-up: email + password -> code -> Student ID and profile.
  router.get('/signup', async (req, res) => {
    res.json(await signup.getStatus(req.session.signupId));
  });

  router.post('/signup/start', sendCodeLimiter, async (req, res) => {
    const { signupId, ...result } = await signup.start(req.body || {}, mailer);
    await startSession(req, { signupId });
    res.status(201).json(result);
  });

  router.post('/signup/resend', sendCodeLimiter, async (req, res) => {
    res.json(await signup.resend(req.session.signupId, mailer));
  });

  router.post('/signup/verify', async (req, res) => {
    res.json(await signup.verify(req.session.signupId, req.body || {}));
  });

  router.post('/signup/complete', oldPasswordLimiter, async (req, res) => {
    const { user, linkedGroups } = await signup.complete(req.session.signupId, req.body || {});
    await startSession(req, { userId: user.id });
    res.status(201).json({ user: students.toPublicUser(user), linkedGroups });
  });

  // Forgotten password: email -> code + new password.
  router.get('/password/forgot', async (req, res) => {
    res.json(await passwordReset.getStatus(req.session.resetId));
  });

  router.post('/password/forgot', sendCodeLimiter, async (req, res) => {
    const { resetId, ...result } = await passwordReset.request(req.body || {}, mailer);
    await startSession(req, { resetId });
    res.json(result);
  });

  router.post('/password/reset', async (req, res) => {
    const user = await passwordReset.reset(req.session.resetId, req.body || {});
    await startSession(req, { userId: user.id });
    res.json({ user: students.toPublicUser(user) });
  });

  router.post('/login', loginLimiter, async (req, res) => {
    const user = await students.login(req.body || {});
    await startSession(req, { userId: user.id });
    res.json({ user: students.toPublicUser(user) });
  });

  router.post('/logout', (req, res, next) => {
    req.session.destroy((err) => {
      if (err) return next(err);
      res.clearCookie('pm.sid');
      res.json({ ok: true });
    });
  });

  router.get('/me', requireAuth, async (req, res) => {
    res.json({
      user: students.toPublicUser(req.user),
      unreadCount: await notifications.unreadCount(req.user.id),
    });
  });

  return router;
}

module.exports = { createAuthRouter };
