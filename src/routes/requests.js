/**
 * Join requests and invitations.
 *   Students:  GET /api/my-requests, POST /api/requests/:id/withdraw,
 *              POST /api/invitations/:id/accept, POST /api/invitations/:id/decline
 *   Creators:  POST /api/requests/:id/approve, POST /api/requests/:id/decline
 */
const express = require('express');
const requests = require('../services/requests');

const router = express.Router();

router.get('/my-requests', async (req, res) => res.json(await requests.listMyRequests(req.user)));
router.post('/requests/:id/withdraw', async (req, res) => res.json(await requests.withdrawRequest(req.user, req.params.id)));
router.post('/requests/:id/approve', async (req, res) => res.json({ request: await requests.approveRequest(req.user, req.params.id) }));
router.post('/requests/:id/decline', async (req, res) => res.json(await requests.declineRequest(req.user, req.params.id)));
router.post('/invitations/:id/accept', async (req, res) => res.json(await requests.acceptInvitation(req.user, req.params.id)));
router.post('/invitations/:id/decline', async (req, res) => res.json(await requests.declineInvitation(req.user, req.params.id)));

module.exports = router;
