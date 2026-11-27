/**
 * Join requests and the two-step acceptance flow.
 *
 *   student requests  ->  status 'pending'
 *   creator approves  ->  status 'invited'  (reserves a seat until invitation_expires_at)
 *   student accepts   ->  status 'accepted' + a group_members row is created
 *
 * A join request is never treated as a membership record.
 */
const { config } = require('../config');
const { query, withTransaction } = require('../db/pool');
const { badRequest, conflict, forbidden, notFound, HttpError } = require('../utils/httpError');
const v = require('../utils/validation');
const m = require('./membership');
const { notify } = require('./notifications');

const CLOSED_MESSAGES = {
  accepted: 'You already accepted this invitation.',
  declined: 'This request was declined by the group creator.',
  invitation_declined: 'You already declined this invitation.',
  withdrawn: 'This request was withdrawn.',
  cancelled: 'This request is no longer active.',
  expired: 'This invitation has expired.',
  pending: 'This request has not been approved yet.',
  invited: 'This request has already been approved.',
};

// ---------------------------------------------------------------------
// Invitation expiry
// ---------------------------------------------------------------------

/**
 * Mark overdue invitations as expired and notify both sides.
 * Capacity queries already ignore expired invitations, so seats are released
 * immediately even before this runs; this keeps statuses and notifications tidy.
 */
async function expireInvitations() {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE join_requests r
          SET status = 'expired'
         FROM groups g, students s
        WHERE r.group_id = g.id AND s.id = r.requester_id
          AND r.status = 'invited' AND r.invitation_expires_at <= now()
        RETURNING r.id, r.requester_id, g.id AS group_id, g.group_name, g.creator_id, s.full_name`
    );
    for (const row of rows) {
      await notify(
        client,
        row.requester_id,
        'invitation_expired',
        `Your invitation to join ${row.group_name} expired. You can request other groups.`,
        row.group_id
      );
      await notify(
        client,
        row.creator_id,
        'invitation_expired',
        `${row.full_name || 'A student'} did not respond in time, so their invitation to ${row.group_name} expired. The seat is free again.`,
        row.group_id
      );
    }
    return rows.length;
  });
}

let expiryTimer = null;

/** Run the expiry check on startup and then every few minutes. */
function startExpiryJob(intervalMs = 5 * 60 * 1000) {
  const run = () =>
    expireInvitations().catch((err) => console.error('[expiry] Failed to expire invitations:', err.message));
  run();
  expiryTimer = setInterval(run, intervalMs);
  expiryTimer.unref();
}

function stopExpiryJob() {
  if (expiryTimer) clearInterval(expiryTimer);
  expiryTimer = null;
}

// ---------------------------------------------------------------------
// Student actions
// ---------------------------------------------------------------------

async function createRequest(viewer, groupId, body) {
  const id = v.idParam(groupId, 'group');
  const intro = v.optionalText(body?.introductionMessage, 'Introduction', { max: 500, multiline: true });

  return withTransaction(async (client) => {
    const group = await m.lockGroup(client, id);
    if (group.status !== 'open') throw conflict('This group is no longer recruiting.');
    if (group.creator_id === viewer.id) throw badRequest('You created this group.');

    const membership = await m.findActiveMembership(client, group.course_id, group.term_id, viewer.student_id);
    if (membership) {
      throw conflict(
        membership.group_id === group.id
          ? 'You are already a member of this group.'
          : `You are already in "${membership.group_name}" for this course and semester.`,
        'ALREADY_IN_GROUP'
      );
    }

    const cap = await m.getCapacity(client, id);
    if (cap.members + cap.reserved >= group.maximum_members) throw conflict('This group is full right now.');

    const prior = await client.query(
      `SELECT status FROM join_requests
        WHERE group_id = $1 AND requester_id = $2 AND status IN ('pending', 'invited', 'declined')
        ORDER BY created_at DESC LIMIT 1`,
      [id, viewer.id]
    );
    const priorStatus = prior.rows[0]?.status;
    if (priorStatus === 'pending') throw conflict('You have already requested to join this group.', 'DUPLICATE_REQUEST');
    if (priorStatus === 'invited') throw conflict('You already have an invitation from this group.', 'DUPLICATE_REQUEST');
    if (priorStatus === 'declined') throw conflict('The group creator has already declined your request.', 'DECLINED_BEFORE');

    let inserted;
    try {
      inserted = await client.query(
        `INSERT INTO join_requests (group_id, requester_id, introduction_message) VALUES ($1, $2, $3) RETURNING id, status, created_at`,
        [id, viewer.id, intro]
      );
    } catch (err) {
      if (err.code === m.UNIQUE_VIOLATION) throw conflict('You have already requested to join this group.', 'DUPLICATE_REQUEST');
      throw err;
    }

    await notify(
      client,
      group.creator_id,
      'join_request_received',
      `${viewer.full_name} (${viewer.student_id}) requested to join ${group.group_name}.`,
      id
    );
    return inserted.rows[0];
  });
}

async function withdrawRequest(viewer, requestId) {
  const id = v.idParam(requestId, 'request');
  const { rows } = await query(
    `UPDATE join_requests SET status = 'withdrawn'
      WHERE id = $1 AND requester_id = $2 AND status = 'pending'
      RETURNING id`,
    [id, viewer.id]
  );
  if (rows[0]) return { withdrawn: true };

  const existing = await query('SELECT status FROM join_requests WHERE id = $1 AND requester_id = $2', [id, viewer.id]);
  if (!existing.rows[0]) throw notFound('Request not found.');
  const status = existing.rows[0].status;
  throw conflict(status === 'invited' ? 'This request was already approved — decline the invitation instead.' : CLOSED_MESSAGES[status]);
}

/** Step 2: the invited student accepts and becomes a confirmed member. */
async function acceptInvitation(viewer, requestId) {
  const id = v.idParam(requestId, 'invitation');
  return withTransaction(async (client) => {
    // Course and term never change, so it is safe to read them before locking.
    const info = await client.query(
      `SELECT r.group_id, g.course_id, g.term_id
         FROM join_requests r JOIN groups g ON g.id = r.group_id
        WHERE r.id = $1 AND r.requester_id = $2`,
      [id, viewer.id]
    );
    if (!info.rows[0]) throw notFound('Invitation not found.');
    const { group_id: groupId, course_id: courseId, term_id: termId } = info.rows[0];

    // Lock order: student slot -> group -> request (see membership.js).
    await m.lockStudentSlots(client, courseId, termId, [viewer.student_id]);
    const group = await m.lockGroup(client, groupId);
    const reqResult = await client.query(
      `SELECT status, (invitation_expires_at > now()) AS still_valid FROM join_requests WHERE id = $1 FOR UPDATE`,
      [id]
    );
    const request = reqResult.rows[0];

    if (request.status !== 'invited') throw conflict(CLOSED_MESSAGES[request.status] || 'This invitation is no longer active.');
    if (!request.still_valid) throw new HttpError(410, 'This invitation has expired.', 'INVITATION_EXPIRED');
    if (group.status !== 'open') throw conflict('This group is no longer recruiting.');

    const existing = await m.findActiveMembership(client, courseId, termId, viewer.student_id);
    if (existing) {
      throw conflict(`You are already in "${existing.group_name}" for this course and semester.`, 'ALREADY_IN_GROUP');
    }

    // The invitation already holds a reserved seat, but double-check in case the size changed.
    const cap = await m.getCapacity(client, groupId);
    if (cap.members >= group.maximum_members) throw conflict('This group is already full.');

    await m.insertMember(client, {
      group,
      userId: viewer.id,
      name: viewer.full_name,
      studentId: viewer.student_id,
      joinedVia: 'invitation',
    });
    await client.query(`UPDATE join_requests SET status = 'accepted' WHERE id = $1`, [id]);

    // Joining closes every other open request/invitation for this course + term
    // (releasing reserved seats elsewhere). Requests for other courses are kept.
    await m.cancelOpenRequestsForCourseTerm(client, viewer.id, courseId, termId, {
      exceptRequestId: id,
      studentName: viewer.full_name,
    });

    await notify(
      client,
      group.creator_id,
      'invitation_accepted',
      `${viewer.full_name} accepted your invitation and joined ${group.group_name}.`,
      groupId
    );

    const archived = await m.archiveIfFull(client, group);
    return { groupId, archived };
  });
}

async function declineInvitation(viewer, requestId) {
  const id = v.idParam(requestId, 'invitation');
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE join_requests r SET status = 'invitation_declined'
         FROM groups g
        WHERE r.id = $1 AND r.requester_id = $2 AND r.status = 'invited' AND g.id = r.group_id
        RETURNING g.id AS group_id, g.group_name, g.creator_id`,
      [id, viewer.id]
    );
    if (!rows[0]) {
      const existing = await client.query('SELECT status FROM join_requests WHERE id = $1 AND requester_id = $2', [id, viewer.id]);
      if (!existing.rows[0]) throw notFound('Invitation not found.');
      throw conflict(CLOSED_MESSAGES[existing.rows[0].status] || 'This invitation is no longer active.');
    }
    const row = rows[0];
    await notify(
      client,
      row.creator_id,
      'invitation_declined',
      `${viewer.full_name} declined your invitation to join ${row.group_name}. The reserved seat is free again.`,
      row.group_id
    );
    return { declined: true };
  });
}

// ---------------------------------------------------------------------
// Creator actions
// ---------------------------------------------------------------------

/** Loads the request + group with locks and checks that the viewer manages the group. */
async function lockRequestForCreator(client, viewer, requestId) {
  const info = await client.query('SELECT group_id FROM join_requests WHERE id = $1', [requestId]);
  if (!info.rows[0]) throw notFound('Request not found.');
  const group = await m.lockGroup(client, info.rows[0].group_id);

  const manages = await client.query(
    `SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2 AND membership_status = 'active'`,
    [group.id, viewer.id]
  );
  if (group.creator_id !== viewer.id || !manages.rowCount) {
    throw forbidden('Only the group creator can manage join requests.');
  }

  const reqResult = await client.query(
    `SELECT r.*, s.student_id AS requester_student_id, s.full_name AS requester_name
       FROM join_requests r JOIN students s ON s.id = r.requester_id
      WHERE r.id = $1
      FOR UPDATE OF r`,
    [requestId]
  );
  return { group, request: reqResult.rows[0] };
}

/** Step 1: the creator approves a request, which sends an invitation and reserves a seat. */
async function approveRequest(viewer, requestId) {
  const id = v.idParam(requestId, 'request');
  return withTransaction(async (client) => {
    const { group, request } = await lockRequestForCreator(client, viewer, id);
    if (request.status !== 'pending') throw conflict(CLOSED_MESSAGES[request.status] || 'This request is no longer pending.');
    if (group.status !== 'open') throw conflict('This group is archived and cannot send invitations.');

    const membership = await m.findActiveMembership(client, group.course_id, group.term_id, request.requester_student_id);
    if (membership) {
      throw conflict(`${request.requester_name} has already joined another group for this course and semester.`, 'ALREADY_IN_GROUP');
    }

    const cap = await m.getCapacity(client, group.id);
    if (cap.members + cap.reserved >= group.maximum_members) {
      throw conflict('No seats are free. Wait for pending invitations to be answered, or increase the team size.', 'GROUP_FULL');
    }

    const { rows } = await client.query(
      `UPDATE join_requests
          SET status = 'invited', invitation_expires_at = now() + make_interval(hours => $2)
        WHERE id = $1
        RETURNING id, status, invitation_expires_at`,
      [id, config.invitationExpiryHours]
    );
    await notify(
      client,
      request.requester_id,
      'request_approved',
      `You have been invited to join ${group.group_name}. Accept the invitation to become a member.`,
      group.id
    );
    return rows[0];
  });
}

async function declineRequest(viewer, requestId) {
  const id = v.idParam(requestId, 'request');
  return withTransaction(async (client) => {
    const { group, request } = await lockRequestForCreator(client, viewer, id);
    if (request.status !== 'pending') throw conflict(CLOSED_MESSAGES[request.status] || 'This request is no longer pending.');
    await client.query(`UPDATE join_requests SET status = 'declined' WHERE id = $1`, [id]);
    await notify(
      client,
      request.requester_id,
      'request_declined',
      `Your request to join ${group.group_name} was declined. Keep exploring — there are other groups looking for teammates.`,
      group.id
    );
    return { declined: true };
  });
}

// ---------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------

/** Incoming requests for the creator: pending requests and outstanding invitations. */
async function listGroupRequests(viewer, groupId) {
  const id = v.idParam(groupId, 'group');
  await expireInvitations();
  const groupResult = await query('SELECT creator_id FROM groups WHERE id = $1', [id]);
  if (!groupResult.rows[0]) throw notFound('Group not found.');
  const manages = await query(
    `SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2 AND membership_status = 'active'`,
    [id, viewer.id]
  );
  if (groupResult.rows[0].creator_id !== viewer.id || !manages.rowCount) {
    throw forbidden('Only the group creator can view join requests.');
  }

  const { rows } = await query(
    `SELECT r.id, r.status, r.introduction_message, r.created_at, r.invitation_expires_at,
            s.id AS requester_id, s.student_id, s.full_name, s.department, s.batch, s.profile_picture_url
       FROM join_requests r JOIN students s ON s.id = r.requester_id
      WHERE r.group_id = $1 AND r.status IN ('pending', 'invited')
      ORDER BY r.created_at`,
    [id]
  );
  const map = (r) => ({
    id: r.id,
    status: r.status,
    introductionMessage: r.introduction_message,
    createdAt: r.created_at,
    expiresAt: r.invitation_expires_at,
    requester: {
      id: r.requester_id,
      studentId: r.student_id,
      fullName: r.full_name,
      department: r.department,
      batch: r.batch,
      pictureUrl: r.profile_picture_url,
    },
  });
  return {
    pending: rows.filter((r) => r.status === 'pending').map(map),
    invited: rows.filter((r) => r.status === 'invited').map(map),
  };
}

/** The logged-in student's outgoing requests, invitations and history. */
async function listMyRequests(viewer) {
  await expireInvitations();
  const { rows } = await query(
    `SELECT r.id, r.status, r.introduction_message, r.created_at, r.updated_at, r.invitation_expires_at,
            g.id AS group_id, g.group_name, g.status AS group_status, g.maximum_members,
            c.course_code, c.course_name, t.term_name,
            cr.full_name AS creator_name,
            (SELECT count(*)::int FROM group_members gm WHERE gm.group_id = g.id AND gm.membership_status = 'active') AS members
       FROM join_requests r
       JOIN groups g ON g.id = r.group_id
       JOIN courses c ON c.id = g.course_id
       JOIN academic_terms t ON t.id = g.term_id
       JOIN students cr ON cr.id = g.creator_id
      WHERE r.requester_id = $1
      ORDER BY r.updated_at DESC, r.id DESC
      LIMIT 100`,
    [viewer.id]
  );
  const map = (r) => ({
    id: r.id,
    status: r.status,
    introductionMessage: r.introduction_message,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    expiresAt: r.invitation_expires_at,
    group: {
      id: r.group_id,
      name: r.group_name,
      status: r.group_status,
      courseCode: r.course_code,
      courseName: r.course_name,
      termName: r.term_name,
      creatorName: r.creator_name,
      memberCount: r.members,
      maximumMembers: r.maximum_members,
    },
  });
  return {
    invitations: rows.filter((r) => r.status === 'invited').map(map),
    pending: rows.filter((r) => r.status === 'pending').map(map),
    previous: rows.filter((r) => !['invited', 'pending'].includes(r.status)).map(map),
  };
}

module.exports = {
  expireInvitations,
  startExpiryJob,
  stopExpiryJob,
  createRequest,
  withdrawRequest,
  acceptInvitation,
  declineInvitation,
  approveRequest,
  declineRequest,
  listGroupRequests,
  listMyRequests,
};
