/**
 * /api/notifications — in-app notifications for the logged-in student.
 */
const express = require('express');
const notifications = require('../services/notifications');
const v = require('../utils/validation');
const { notFound } = require('../utils/httpError');

const router = express.Router();

router.get('/', async (req, res) => {
  const before = req.query.before ? v.idParam(req.query.before, 'cursor') : null;
  res.json(await notifications.listNotifications(req.user.id, { limit: req.query.limit, before }));
});

router.get('/unread-count', async (req, res) => {
  res.json({ unreadCount: await notifications.unreadCount(req.user.id) });
});

router.post('/read-all', async (req, res) => {
  await notifications.markAllRead(req.user.id);
  res.json({ ok: true });
});

router.post('/:id/read', async (req, res) => {
  const found = await notifications.markRead(req.user.id, v.idParam(req.params.id, 'notification'));
  if (!found) throw notFound('Notification not found.');
  res.json({ ok: true });
});

module.exports = router;
