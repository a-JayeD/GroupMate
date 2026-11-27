/**
 * /api/auth — registration, login, logout, current user.
 */
const express = require('express');
const students = require('../services/students');
const notifications = require('../services/notifications');
const { loginLimiter, registerLimiter } = require('../middleware/security');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

/** Start a fresh session (prevents session fixation) and store the user ID. */
function startSession(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}

router.post('/register', registerLimiter, async (req, res) => {
  const { user, linkedGroups } = await students.register(req.body || {});
  await startSession(req, user.id);
  res.status(201).json({ user: students.toPublicUser(user), linkedGroups });
});

router.post('/login', loginLimiter, async (req, res) => {
  const user = await students.login(req.body || {});
  await startSession(req, user.id);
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

module.exports = router;
