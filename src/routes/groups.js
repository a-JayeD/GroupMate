/**
 * /api/groups — discovery, details and management.
 * Every route requires a logged-in student with a completed profile
 * (applied in app.js). Ownership is checked inside the services.
 */
const express = require('express');
const groups = require('../services/groups');
const requests = require('../services/requests');
const v = require('../utils/validation');

const router = express.Router();

// Discovery and My Groups
router.get('/groups', async (req, res) => {
  const { courseId, termId, limit, offset } = req.query;
  res.json(await groups.listGroups(req.user, { courseId, termId, limit, offset }));
});
router.get('/my-groups', async (req, res) => res.json({ groups: await groups.listMyGroups(req.user) }));

// Create, view, edit
router.post('/groups', async (req, res) => res.status(201).json(await groups.createGroup(req.user, req.body || {})));
router.get('/groups/:id', async (req, res) => res.json({ group: await groups.getGroupDetails(req.user, req.params.id) }));
router.put('/groups/:id', async (req, res) => res.json(await groups.updateGroup(req.user, req.params.id, req.body || {})));

// Creator management
router.post('/groups/:id/archive', async (req, res) => res.json(await groups.archiveByCreator(req.user, req.params.id)));
router.post('/groups/:id/members', async (req, res) => res.status(201).json(await groups.addMembers(req.user, req.params.id, req.body || {})));
router.delete('/groups/:id/members/:memberId', async (req, res) =>
  res.json(await groups.removeMember(req.user, req.params.id, req.params.memberId))
);
router.post('/groups/:id/share-idea', async (req, res) => {
  const shared = req.body && 'shared' in req.body ? v.bool(req.body.shared) : true;
  res.json(await groups.setIdeaShared(req.user, req.params.id, shared));
});
router.get('/groups/:id/requests', async (req, res) => res.json(await requests.listGroupRequests(req.user, req.params.id)));

// Member and visitor actions
router.post('/groups/:id/leave', async (req, res) => res.json(await groups.leaveGroup(req.user, req.params.id)));
router.post('/groups/:id/request', async (req, res) =>
  res.status(201).json({ request: await requests.createRequest(req.user, req.params.id, req.body || {}) })
);
router.post('/groups/:id/report', async (req, res) => res.status(201).json(await groups.reportGroup(req.user, req.params.id, req.body || {})));

module.exports = router;
