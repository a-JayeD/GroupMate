/**
 * Shared membership rules used by groups, requests and registration.
 *
 * LOCKING ORDER (always the same, so transactions never deadlock):
 *   1. Student slot advisory locks  (lockStudentSlots)
 *   2. The group row                (lockGroup — FOR NO KEY UPDATE)
 *   3. Individual join_request rows (FOR UPDATE)
 *
 * The partial unique index `group_members_one_group_per_course_term`
 * is the final safety net: even if application code had a bug, the
 * database refuses a second active membership for the same course + term.
 */
const { conflict, notFound } = require('../utils/httpError');
const { notify, notifyMany } = require('./notifications');

const UNIQUE_VIOLATION = '23505';

/**
 * Serialise all membership changes for one Student ID within one course + term.
 * Keys are sorted to keep a consistent lock order.
 */
async function lockStudentSlots(client, courseId, termId, studentIds) {
  const keys = [...new Set(studentIds)].sort().map((sid) => `slot:${courseId}:${termId}:${sid}`);
  for (const key of keys) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
  }
}

/**
 * Lock a group row for the rest of the transaction.
 * FOR NO KEY UPDATE serialises capacity changes but does not block inserts
 * of rows that merely reference the group (e.g. notifications).
 */
async function lockGroup(client, groupId) {
  const { rows } = await client.query(
    `SELECT g.*, c.course_name, c.course_code, c.is_fydp, c.maximum_group_size AS course_max_size,
            t.term_name
       FROM groups g
       JOIN courses c ON c.id = g.course_id
       JOIN academic_terms t ON t.id = g.term_id
      WHERE g.id = $1
      FOR NO KEY UPDATE OF g`,
    [groupId]
  );
  if (!rows[0]) throw notFound('Group not found.');
  return rows[0];
}

/** Confirmed + manually added members, and seats reserved by unexpired invitations. */
async function getCapacity(client, groupId) {
  const { rows } = await client.query(
    `SELECT
       (SELECT count(*)::int FROM group_members
         WHERE group_id = $1 AND membership_status = 'active') AS members,
       (SELECT count(*)::int FROM join_requests
         WHERE group_id = $1 AND status = 'invited' AND invitation_expires_at > now()) AS reserved`,
    [groupId]
  );
  return rows[0];
}

/** Returns the active membership for a Student ID in a course + term, or null. */
async function findActiveMembership(client, courseId, termId, studentId) {
  const { rows } = await client.query(
    `SELECT m.id, m.group_id, g.group_name
       FROM group_members m
       JOIN groups g ON g.id = m.group_id
      WHERE m.course_id = $1 AND m.term_id = $2 AND m.student_id = $3 AND m.membership_status = 'active'`,
    [courseId, termId, studentId]
  );
  return rows[0] || null;
}

async function insertMember(client, { group, userId, name, studentId, joinedVia }) {
  try {
    const { rows } = await client.query(
      `INSERT INTO group_members (group_id, course_id, term_id, user_id, member_name, student_id, joined_via)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [group.id, group.course_id, group.term_id, userId, name, studentId, joinedVia]
    );
    return rows[0].id;
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) {
      throw conflict(`Student ID ${studentId} is already in a group for this course and semester.`, 'ALREADY_IN_GROUP');
    }
    throw err;
  }
}

/**
 * When a student becomes a member, close their other open requests and
 * invitations for the same course + term. Requests for other courses are kept.
 * Creators of groups whose reserved seat was released are notified.
 */
async function cancelOpenRequestsForCourseTerm(client, requesterId, courseId, termId, { exceptRequestId = null, studentName = 'A student' } = {}) {
  const { rows } = await client.query(
    `UPDATE join_requests r
        SET status = 'cancelled'
       FROM groups g
      WHERE r.group_id = g.id
        AND r.requester_id = $1
        AND g.course_id = $2
        AND g.term_id = $3
        AND r.status IN ('pending', 'invited')
        AND ($4::int IS NULL OR r.id <> $4)
      RETURNING r.id, r.group_id, g.group_name, g.creator_id,
                (r.invitation_expires_at IS NOT NULL AND r.invitation_expires_at > now()) AS had_reservation`,
    [requesterId, courseId, termId, exceptRequestId]
  );
  for (const row of rows) {
    if (row.had_reservation) {
      await notify(
        client,
        row.creator_id,
        'request_cancelled',
        `${studentName} joined another group, so their invitation to ${row.group_name} was cancelled. The reserved seat is free again.`,
        row.group_id
      );
    }
  }
  return rows;
}

/** Registered, active members of a group (user IDs). */
async function registeredMemberIds(client, groupId) {
  const { rows } = await client.query(
    `SELECT user_id FROM group_members WHERE group_id = $1 AND membership_status = 'active' AND user_id IS NOT NULL`,
    [groupId]
  );
  return rows.map((r) => r.user_id);
}

const ARCHIVE_MESSAGES = {
  FULL: (name) => `${name} is now full and has been archived. It no longer appears in public listings.`,
  REPORT_THRESHOLD: (name) => `${name} received multiple reports and was automatically archived. It no longer appears in public listings.`,
  MANUAL: (name) => `${name} was archived by its creator.`,
  CREATOR_LEFT: (name) => `The creator left ${name}, so the group was archived.`,
};

/**
 * Archive a group (the caller must already hold the group lock).
 * Closes every open request/invitation and notifies the people affected.
 * Group data and membership history are always preserved.
 */
async function archiveGroup(client, group, reason, { actorId = null } = {}) {
  const { rowCount } = await client.query(
    `UPDATE groups SET status = 'archived', archive_reason = $2, archived_at = now()
      WHERE id = $1 AND status = 'open'`,
    [group.id, reason]
  );
  if (!rowCount) return false; // already archived

  const closed = await client.query(
    `UPDATE join_requests SET status = 'cancelled'
      WHERE group_id = $1 AND status IN ('pending', 'invited')
      RETURNING requester_id`,
    [group.id]
  );
  await notifyMany(
    client,
    closed.rows.map((r) => r.requester_id),
    'request_cancelled',
    `${group.group_name} is no longer recruiting, so your request was closed.`,
    group.id
  );

  const members = await registeredMemberIds(client, group.id);
  const recipients = members.filter((id) => id !== actorId);
  await notifyMany(client, recipients, 'group_archived', ARCHIVE_MESSAGES[reason](group.group_name), group.id);
  group.status = 'archived';
  group.archive_reason = reason;
  return true;
}

/** Archive with reason FULL once confirmed/added members reach the maximum. */
async function archiveIfFull(client, group) {
  const { members } = await getCapacity(client, group.id);
  if (group.status === 'open' && members >= group.maximum_members) {
    await archiveGroup(client, group, 'FULL');
    return true;
  }
  return false;
}

/**
 * Link manually added membership records to a newly registered (or logging-in)
 * account by exact Student ID match. The unique index guarantees there is at
 * most one active membership per course + term, so no duplicates can appear.
 */
async function linkMembershipsToAccount(client, userId, studentId) {
  const { rows } = await client.query(
    `UPDATE group_members m
        SET user_id = $1
       FROM groups g
      WHERE m.group_id = g.id
        AND m.student_id = $2
        AND m.user_id IS NULL
        AND m.membership_status = 'active'
      RETURNING m.group_id, m.course_id, m.term_id, g.group_name`,
    [userId, studentId]
  );
  for (const row of rows) {
    await cancelOpenRequestsForCourseTerm(client, userId, row.course_id, row.term_id);
    await notify(
      client,
      userId,
      'membership_linked',
      `You were added to ${row.group_name} by its creator. Your account is now linked to this group. If this is a mistake, you can leave the group.`,
      row.group_id
    );
  }
  return rows;
}

module.exports = {
  UNIQUE_VIOLATION,
  lockStudentSlots,
  lockGroup,
  getCapacity,
  findActiveMembership,
  insertMember,
  cancelOpenRequestsForCourseTerm,
  registeredMemberIds,
  archiveGroup,
  archiveIfFull,
  linkMembershipsToAccount,
};
