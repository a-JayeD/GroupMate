/**
 * Groups: discovery, details, creation, management, archiving and reports.
 *
 * Privacy rules enforced here (never in the browser):
 *   - Project idea: creator always; active registered members only after it is shared.
 *   - WhatsApp number: creator and active registered members only.
 *   - Member Student IDs: group insiders only.
 *   - Archived groups: visible to their members only.
 */
const { config } = require('../config');
const { query, withTransaction } = require('../db/pool');
const { badRequest, conflict, forbidden, notFound } = require('../utils/httpError');
const v = require('../utils/validation');
const m = require('./membership');
const { notify } = require('./notifications');

const MAX_MEMBERS_PER_REQUEST = 19;

// ---------------------------------------------------------------------
// Shared SQL fragments
// ---------------------------------------------------------------------

/** Member count and reserved seats (unexpired invitations) for alias `g`. */
const CAPACITY_LATERAL = `
  CROSS JOIN LATERAL (
    SELECT
      (SELECT count(*)::int FROM group_members gm
        WHERE gm.group_id = g.id AND gm.membership_status = 'active') AS members,
      (SELECT count(*)::int FROM join_requests jr
        WHERE jr.group_id = g.id AND jr.status = 'invited' AND jr.invitation_expires_at > now()) AS reserved
  ) cap`;

const PREFERENCES_LATERAL = `
  LEFT JOIN LATERAL (
    SELECT json_agg(json_build_object('id', f.id, 'name', f.faculty_name) ORDER BY f.faculty_name) AS list
      FROM group_faculties gf JOIN faculties f ON f.id = gf.faculty_id
     WHERE gf.group_id = g.id
  ) fac ON true
  LEFT JOIN LATERAL (
    SELECT json_agg(json_build_object('id', s.id, 'name', s.supervisor_name) ORDER BY s.supervisor_name) AS list
      FROM group_supervisors gs JOIN supervisors s ON s.id = gs.supervisor_id
     WHERE gs.group_id = g.id
  ) sup ON true`;

const SUMMARY_COLUMNS = `
  g.id, g.group_name, g.maximum_members, g.project_importance, g.status, g.archive_reason,
  g.created_at, g.creator_id,
  c.id AS course_id, c.course_code, c.course_name, c.is_fydp,
  t.id AS term_id, t.term_name,
  cr.full_name AS creator_name, cr.profile_picture_url AS creator_picture,
  cap.members, cap.reserved,
  COALESCE(fac.list, '[]'::json) AS faculties,
  COALESCE(sup.list, '[]'::json) AS supervisors`;

function mapSummary(row) {
  const openSpots = Math.max(0, row.maximum_members - row.members - row.reserved);
  return {
    id: row.id,
    groupName: row.group_name,
    course: { id: row.course_id, code: row.course_code, name: row.course_name, isFydp: row.is_fydp },
    term: { id: row.term_id, name: row.term_name },
    creator: { id: row.creator_id, name: row.creator_name, pictureUrl: row.creator_picture },
    maximumMembers: row.maximum_members,
    memberCount: row.members,
    reservedCount: row.reserved,
    openSpots,
    projectImportance: row.project_importance,
    status: row.status,
    archiveReason: row.archive_reason,
    faculties: row.faculties,
    supervisors: row.is_fydp ? row.supervisors : [],
    createdAt: row.created_at,
  };
}

// ---------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------

/** Parse the manually added groupmates list: [{ name, studentId }]. */
function parseMembers(list, { excludeStudentId, existingIds = [] } = {}) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw badRequest('Members must be a list.');
  if (list.length > MAX_MEMBERS_PER_REQUEST) throw badRequest('Too many members.');
  const seen = new Set(existingIds);
  return list.map((item, index) => {
    const n = index + 1;
    const name = v.requiredText(item?.name, `Member ${n} name`, { min: 2, max: 100 });
    const studentId = v.studentId(item?.studentId, `Member ${n} Student ID`);
    if (studentId === excludeStudentId) {
      throw badRequest(`You are added automatically — remove your own Student ID (${studentId}) from the member list.`);
    }
    if (seen.has(studentId)) {
      throw badRequest(
        existingIds.includes(studentId)
          ? `Student ID ${studentId} is already a member of this group.`
          : `Student ID ${studentId} is listed more than once.`
      );
    }
    seen.add(studentId);
    return { name, studentId };
  });
}

function parseMaximum(value, courseMax) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 2 || n > courseMax) {
    throw badRequest(`Maximum team size must be between 2 and ${courseMax} for this course.`);
  }
  return n;
}

async function validateFaculties(client, ids) {
  if (!ids.length) return ids;
  const { rows } = await client.query('SELECT id FROM faculties WHERE id = ANY($1::int[]) AND active_status', [ids]);
  if (rows.length !== ids.length) throw badRequest('One of the selected faculty members is no longer available.');
  return ids;
}

async function validateSupervisors(client, ids) {
  if (!ids.length) return ids;
  const { rows } = await client.query('SELECT id FROM supervisors WHERE id = ANY($1::int[]) AND active_status', [ids]);
  if (rows.length !== ids.length) throw badRequest('One of the selected supervisors is no longer available.');
  return ids;
}

/** Throws a friendly 409 if any of the Student IDs already belong to a group in this course + term. */
async function assertStudentsFree(client, courseId, termId, studentIds) {
  if (!studentIds.length) return;
  const { rows } = await client.query(
    `SELECT student_id FROM group_members
      WHERE course_id = $1 AND term_id = $2 AND student_id = ANY($3::varchar[]) AND membership_status = 'active'
      ORDER BY student_id`,
    [courseId, termId, studentIds]
  );
  if (rows.length) {
    const ids = rows.map((r) => r.student_id).join(', ');
    const plural = rows.length > 1;
    throw conflict(
      `Student ID${plural ? 's' : ''} ${ids} ${plural ? 'are' : 'is'} already in a group for this course and semester.`,
      'ALREADY_IN_GROUP'
    );
  }
}

/**
 * Insert manually added groupmates. If a Student ID already has an account,
 * the membership is linked to it immediately (exact match) and the student is told.
 */
async function insertManualMembers(client, group, members, addedBy) {
  for (const member of members) {
    const account = await client.query('SELECT id FROM students WHERE student_id = $1', [member.studentId]);
    const userId = account.rows[0]?.id ?? null;
    await m.insertMember(client, { group, userId, name: member.name, studentId: member.studentId, joinedVia: 'manual' });
    if (userId) {
      await m.cancelOpenRequestsForCourseTerm(client, userId, group.course_id, group.term_id, { studentName: member.name });
      await notify(
        client,
        userId,
        'membership_linked',
        `${addedBy.full_name} added you to ${group.group_name}. It now appears in My Groups. If this is a mistake, you can leave the group.`,
        group.id
      );
    }
  }
}

async function replaceFaculties(client, groupId, ids) {
  await client.query('DELETE FROM group_faculties WHERE group_id = $1', [groupId]);
  if (ids.length) {
    await client.query('INSERT INTO group_faculties (group_id, faculty_id) SELECT $1, unnest($2::int[])', [groupId, ids]);
  }
}

async function replaceSupervisors(client, groupId, ids) {
  await client.query('DELETE FROM group_supervisors WHERE group_id = $1', [groupId]);
  if (ids.length) {
    await client.query('INSERT INTO group_supervisors (group_id, supervisor_id) SELECT $1, unnest($2::int[])', [groupId, ids]);
  }
}

/** Only the creator manages a group — and only while they are still an active member of it. */
async function assertCanManage(client, group, viewer) {
  if (group.creator_id === viewer.id) {
    const { rowCount } = await client.query(
      `SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2 AND membership_status = 'active'`,
      [group.id, viewer.id]
    );
    if (rowCount) return;
  }
  throw forbidden('Only the group creator can manage this group.');
}

// ---------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------

async function listGroups(viewer, { courseId = null, termId = null, limit = 12, offset = 0 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 12, 1), 50);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const course = courseId ? v.idParam(courseId, 'course') : null;
  const term = termId ? v.idParam(termId, 'semester') : null;

  const { rows } = await query(
    `SELECT ${SUMMARY_COLUMNS},
            my.id AS my_request_id, my.status AS my_request_status,
            EXISTS (SELECT 1 FROM group_members x
                     WHERE x.group_id = g.id AND x.student_id = $5 AND x.membership_status = 'active') AS viewer_is_member,
            EXISTS (SELECT 1 FROM group_members x
                     WHERE x.course_id = g.course_id AND x.term_id = g.term_id
                       AND x.student_id = $5 AND x.membership_status = 'active') AS viewer_in_course_term,
            count(*) OVER () AS total_count
       FROM groups g
       JOIN courses c ON c.id = g.course_id
       JOIN academic_terms t ON t.id = g.term_id
       JOIN students cr ON cr.id = g.creator_id
       ${CAPACITY_LATERAL}
       ${PREFERENCES_LATERAL}
       LEFT JOIN LATERAL (
         SELECT r.id, r.status FROM join_requests r
          WHERE r.group_id = g.id AND r.requester_id = $6 AND r.status IN ('pending', 'invited')
          LIMIT 1
       ) my ON true
      WHERE g.status = 'open'
        AND ($1::int IS NULL OR g.course_id = $1)
        AND ($2::int IS NULL OR g.term_id = $2)
        AND cap.members + cap.reserved < g.maximum_members
      ORDER BY g.created_at DESC, g.id DESC
      LIMIT $3 OFFSET $4`,
    [course, term, safeLimit, safeOffset, viewer.student_id, viewer.id]
  );

  const groups = rows.map((row) => ({
    ...mapSummary(row),
    viewer: {
      isCreator: row.creator_id === viewer.id,
      isMember: row.viewer_is_member,
      inCourseTerm: row.viewer_in_course_term,
      request: row.my_request_id ? { id: row.my_request_id, status: row.my_request_status } : null,
    },
  }));
  const total = rows.length ? Number(rows[0].total_count) : 0;
  return { groups, total, hasMore: safeOffset + groups.length < total };
}

// ---------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------

async function getGroupDetails(viewer, groupId) {
  const id = v.idParam(groupId, 'group');
  const { rows } = await query(
    `SELECT ${SUMMARY_COLUMNS},
            g.project_idea, g.idea_shared, g.whatsapp_number, g.archived_at, g.updated_at,
            c.maximum_group_size AS course_max_size
       FROM groups g
       JOIN courses c ON c.id = g.course_id
       JOIN academic_terms t ON t.id = g.term_id
       JOIN students cr ON cr.id = g.creator_id
       ${CAPACITY_LATERAL}
       ${PREFERENCES_LATERAL}
      WHERE g.id = $1`,
    [id]
  );
  const row = rows[0];
  if (!row) throw notFound('Group not found.');

  const membership = await query(
    `SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2 AND membership_status = 'active'`,
    [id, viewer.id]
  );
  const isMember = membership.rowCount > 0;
  const isCreator = row.creator_id === viewer.id;
  // The creator manages the group only while still an active member (no ownership transfer).
  const canManage = isCreator && isMember;
  const insider = isMember;

  if (row.status === 'archived' && !insider) {
    throw notFound('This group is no longer available.');
  }

  const [membersResult, requestResult, reportResult, otherGroup, pendingResult] = await Promise.all([
    query(
      `SELECT gm.id, gm.member_name, gm.student_id, gm.user_id, gm.joined_via, gm.joined_at,
              s.full_name, s.profile_picture_url
         FROM group_members gm
         LEFT JOIN students s ON s.id = gm.user_id
        WHERE gm.group_id = $1 AND gm.membership_status = 'active'
        ORDER BY (gm.joined_via = 'creator') DESC, gm.joined_at, gm.id`,
      [id]
    ),
    query(
      `SELECT id, status, invitation_expires_at FROM join_requests
        WHERE group_id = $1 AND requester_id = $2
        ORDER BY created_at DESC, id DESC LIMIT 1`,
      [id, viewer.id]
    ),
    query('SELECT 1 FROM group_reports WHERE group_id = $1 AND reporter_id = $2', [id, viewer.id]),
    query(
      `SELECT g.id, g.group_name FROM group_members gm JOIN groups g ON g.id = gm.group_id
        WHERE gm.course_id = $1 AND gm.term_id = $2 AND gm.student_id = $3
          AND gm.membership_status = 'active' AND gm.group_id <> $4`,
      [row.course_id, row.term_id, viewer.student_id, id]
    ),
    canManage
      ? query(`SELECT count(*)::int AS n FROM join_requests WHERE group_id = $1 AND status = 'pending'`, [id])
      : Promise.resolve({ rows: [{ n: 0 }] }),
  ]);

  const summary = mapSummary(row);
  const latestRequest = requestResult.rows[0] || null;
  const openRequest = latestRequest && ['pending', 'invited'].includes(latestRequest.status) ? latestRequest : null;
  const otherGroupRow = otherGroup.rows[0] || null;

  // Can the viewer send a join request right now? Explain why not if they can't.
  let blockedReason = null;
  if (row.status !== 'open') blockedReason = 'This group is no longer recruiting.';
  else if (isCreator) blockedReason = 'This is your group.';
  else if (isMember) blockedReason = 'You are already a member of this group.';
  else if (otherGroupRow) blockedReason = `You are already in "${otherGroupRow.group_name}" for this course and semester.`;
  else if (openRequest?.status === 'pending') blockedReason = 'Your request is waiting for the creator.';
  else if (openRequest?.status === 'invited') blockedReason = 'You have an invitation from this group.';
  else if (latestRequest?.status === 'declined') blockedReason = 'The creator declined your earlier request.';
  else if (summary.openSpots <= 0) blockedReason = 'This group is full right now.';

  const members = membersResult.rows.map((mem) => ({
    id: mem.id,
    name: mem.full_name || mem.member_name,
    pictureUrl: mem.profile_picture_url,
    isCreator: mem.joined_via === 'creator',
    registered: mem.user_id !== null,
    isYou: mem.user_id === viewer.id,
    // Student IDs are only shown to people inside the group.
    studentId: insider ? mem.student_id : undefined,
    joinedVia: insider ? mem.joined_via : undefined,
  }));

  const result = {
    ...summary,
    courseMaxGroupSize: row.course_max_size,
    archivedAt: row.archived_at,
    updatedAt: row.updated_at,
    members,
    viewer: {
      isCreator,
      canManage,
      isMember,
      hasReported: reportResult.rowCount > 0,
      canReport: row.status === 'open' && !isCreator && reportResult.rowCount === 0,
      canRequest: blockedReason === null,
      blockedReason,
      request: latestRequest
        ? { id: latestRequest.id, status: latestRequest.status, expiresAt: latestRequest.invitation_expires_at }
        : null,
      otherGroupInCourseTerm: otherGroupRow ? { id: otherGroupRow.id, name: otherGroupRow.group_name } : null,
    },
    pendingRequestCount: pendingResult.rows[0].n,
    private: null,
  };

  if (insider) {
    const canSeeIdea = canManage || row.idea_shared;
    result.private = {
      whatsappNumber: row.whatsapp_number,
      ideaShared: row.idea_shared,
      projectIdea: canSeeIdea ? row.project_idea : null,
      hasIdea: Boolean(row.project_idea),
    };
  }
  return result;
}

// ---------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------

async function createGroup(viewer, body) {
  const groupName = v.requiredText(body.groupName, 'Group name', { min: 2, max: 60 });
  const courseId = v.positiveInt(body.courseId, 'Course');
  const termId = v.positiveInt(body.termId, 'Semester');
  const projectImportance = v.importance(body.projectImportance);
  const facultyIds = v.intArray(body.facultyIds, 'Faculty members', { max: 10 });
  const requestedSupervisors = v.intArray(body.supervisorIds, 'Supervisors', { max: 10 });
  const projectIdea = v.optionalText(body.projectIdea, 'Project idea', { max: 2000, multiline: true });
  const whatsappNumber = v.optionalPhone(body.whatsappNumber);
  const members = parseMembers(body.members, { excludeStudentId: viewer.student_id });

  return withTransaction(async (client) => {
    const courseResult = await client.query('SELECT * FROM courses WHERE id = $1 AND active_status', [courseId]);
    const course = courseResult.rows[0];
    if (!course) throw badRequest('Please choose an available course.');
    const termResult = await client.query('SELECT id FROM academic_terms WHERE id = $1 AND active_status', [termId]);
    if (!termResult.rows[0]) throw badRequest('Please choose an available semester.');

    const maximumMembers = parseMaximum(body.maximumMembers, course.maximum_group_size);
    const startingMembers = members.length + 1; // the creator counts as a member
    if (startingMembers >= maximumMembers) {
      throw badRequest(
        `Your group starts with ${startingMembers} member${startingMembers > 1 ? 's' : ''} including you. ` +
          `Set the maximum team size higher than ${startingMembers} so there is room to recruit (course limit: ${course.maximum_group_size}).`
      );
    }

    // Supervisors only exist for FYDP; ignore them completely for regular courses.
    const supervisorIds = course.is_fydp ? requestedSupervisors : [];
    await validateFaculties(client, facultyIds);
    await validateSupervisors(client, supervisorIds);

    const allStudentIds = [viewer.student_id, ...members.map((x) => x.studentId)];
    await m.lockStudentSlots(client, courseId, termId, allStudentIds);

    const existing = await m.findActiveMembership(client, courseId, termId, viewer.student_id);
    if (existing) {
      throw conflict(
        `You are already in "${existing.group_name}" for this course and semester. You can only be in one group per course each semester.`,
        'ALREADY_IN_GROUP'
      );
    }
    await assertStudentsFree(client, courseId, termId, members.map((x) => x.studentId));

    const inserted = await client.query(
      `INSERT INTO groups (group_name, creator_id, course_id, term_id, maximum_members, project_importance, project_idea, whatsapp_number)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [groupName, viewer.id, courseId, termId, maximumMembers, projectImportance, projectIdea, whatsappNumber]
    );
    const group = inserted.rows[0];

    await m.insertMember(client, {
      group,
      userId: viewer.id,
      name: viewer.full_name,
      studentId: viewer.student_id,
      joinedVia: 'creator',
    });
    await insertManualMembers(client, group, members, viewer);
    await replaceFaculties(client, group.id, facultyIds);
    await replaceSupervisors(client, group.id, supervisorIds);

    // The creator is now in a group for this course + term: close their other requests.
    await m.cancelOpenRequestsForCourseTerm(client, viewer.id, courseId, termId, { studentName: viewer.full_name });

    return { id: group.id };
  });
}

// ---------------------------------------------------------------------
// Update (creator only)
// ---------------------------------------------------------------------

async function updateGroup(viewer, groupId, body) {
  const id = v.idParam(groupId, 'group');
  return withTransaction(async (client) => {
    const group = await m.lockGroup(client, id);
    await assertCanManage(client, group, viewer);

    const sets = [];
    const params = [id];
    const set = (column, value) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };

    if ('groupName' in body) {
      group.group_name = v.requiredText(body.groupName, 'Group name', { min: 2, max: 60 });
      set('group_name', group.group_name);
    }
    if ('projectImportance' in body) set('project_importance', v.importance(body.projectImportance));
    if ('whatsappNumber' in body) set('whatsapp_number', v.optionalPhone(body.whatsappNumber));
    if ('projectIdea' in body) {
      const idea = v.optionalText(body.projectIdea, 'Project idea', { max: 2000, multiline: true });
      set('project_idea', idea);
      if (!idea) set('idea_shared', false); // nothing left to share
    }

    let newMaximum = null;
    if ('maximumMembers' in body) {
      newMaximum = parseMaximum(body.maximumMembers, group.course_max_size);
      if (newMaximum !== group.maximum_members) {
        if (group.status !== 'open') throw badRequest('The team size of an archived group cannot be changed.');
        const cap = await m.getCapacity(client, id);
        const taken = cap.members + cap.reserved;
        if (newMaximum < taken) {
          throw badRequest(
            `The group already has ${cap.members} member${cap.members === 1 ? '' : 's'}` +
              (cap.reserved ? ` and ${cap.reserved} pending invitation${cap.reserved === 1 ? '' : 's'}` : '') +
              `, so the maximum cannot be lower than ${taken}.`
          );
        }
        set('maximum_members', newMaximum);
      }
    }

    if (sets.length) {
      await client.query(`UPDATE groups SET ${sets.join(', ')} WHERE id = $1`, params);
    }

    if ('facultyIds' in body) {
      const ids = await validateFaculties(client, v.intArray(body.facultyIds, 'Faculty members', { max: 10 }));
      await replaceFaculties(client, id, ids);
    }
    if ('supervisorIds' in body && group.is_fydp) {
      const ids = await validateSupervisors(client, v.intArray(body.supervisorIds, 'Supervisors', { max: 10 }));
      await replaceSupervisors(client, id, ids);
    }

    if (newMaximum !== null) {
      group.maximum_members = newMaximum;
      await m.archiveIfFull(client, group);
    }
    return { id };
  });
}

// ---------------------------------------------------------------------
// Members (creator adds/removes manual entries; members leave)
// ---------------------------------------------------------------------

async function addMembers(viewer, groupId, body) {
  const id = v.idParam(groupId, 'group');
  const basics = await query('SELECT course_id, term_id FROM groups WHERE id = $1', [id]);
  if (!basics.rows[0]) throw notFound('Group not found.');
  const { course_id: courseId, term_id: termId } = basics.rows[0];

  const existing = await query(`SELECT student_id FROM group_members WHERE group_id = $1 AND membership_status = 'active'`, [id]);
  const members = parseMembers(body.members, {
    excludeStudentId: viewer.student_id,
    existingIds: existing.rows.map((r) => r.student_id),
  });
  if (!members.length) throw badRequest('Add at least one member.');

  return withTransaction(async (client) => {
    await m.lockStudentSlots(client, courseId, termId, members.map((x) => x.studentId));
    const group = await m.lockGroup(client, id);
    await assertCanManage(client, group, viewer);
    if (group.status !== 'open') throw conflict('This group is archived, so new members cannot be added.');

    const cap = await m.getCapacity(client, id);
    const free = group.maximum_members - cap.members - cap.reserved;
    if (members.length > free) {
      throw conflict(
        free <= 0
          ? 'There are no free seats in this group right now.'
          : `Only ${free} seat${free === 1 ? '' : 's'} ${free === 1 ? 'is' : 'are'} free in this group.`
      );
    }
    await assertStudentsFree(client, courseId, termId, members.map((x) => x.studentId));
    await insertManualMembers(client, group, members, viewer);
    const archived = await m.archiveIfFull(client, group);
    return { added: members.length, archived };
  });
}

async function removeMember(viewer, groupId, memberId) {
  const id = v.idParam(groupId, 'group');
  const mid = v.idParam(memberId, 'member');
  return withTransaction(async (client) => {
    const group = await m.lockGroup(client, id);
    await assertCanManage(client, group, viewer);
    const { rows } = await client.query(
      `SELECT * FROM group_members WHERE id = $1 AND group_id = $2 AND membership_status = 'active'`,
      [mid, id]
    );
    const member = rows[0];
    if (!member) throw notFound('Member not found.');
    if (member.user_id !== null) {
      throw forbidden('Registered members manage their own membership — they can leave the group themselves.');
    }
    await client.query(`UPDATE group_members SET membership_status = 'removed', left_at = now() WHERE id = $1`, [mid]);
    return { removed: true };
  });
}

async function leaveGroup(viewer, groupId) {
  const id = v.idParam(groupId, 'group');
  return withTransaction(async (client) => {
    const group = await m.lockGroup(client, id);
    const { rows } = await client.query(
      `SELECT id FROM group_members WHERE group_id = $1 AND user_id = $2 AND membership_status = 'active'`,
      [id, viewer.id]
    );
    if (!rows[0]) throw notFound('You are not a member of this group.');

    await client.query(`UPDATE group_members SET membership_status = 'left', left_at = now() WHERE id = $1`, [rows[0].id]);

    if (group.creator_id === viewer.id) {
      // Ownership cannot be transferred: an open group is archived and its history kept.
      // (An already archived group keeps its original archive reason.)
      if (group.status === 'open') {
        await m.archiveGroup(client, group, 'CREATOR_LEFT', { actorId: viewer.id });
      }
    } else {
      await notify(client, group.creator_id, 'member_left', `${viewer.full_name} left ${group.group_name}.`, id);
    }
    return { left: true };
  });
}

// ---------------------------------------------------------------------
// Archive, idea sharing, reports
// ---------------------------------------------------------------------

async function archiveByCreator(viewer, groupId) {
  const id = v.idParam(groupId, 'group');
  return withTransaction(async (client) => {
    const group = await m.lockGroup(client, id);
    await assertCanManage(client, group, viewer);
    if (group.status !== 'open') throw conflict('This group is already archived.');
    await m.archiveGroup(client, group, 'MANUAL', { actorId: viewer.id });
    return { archived: true };
  });
}

async function setIdeaShared(viewer, groupId, shared) {
  const id = v.idParam(groupId, 'group');
  return withTransaction(async (client) => {
    const group = await m.lockGroup(client, id);
    await assertCanManage(client, group, viewer);
    if (shared && !group.project_idea) throw badRequest('Add a project idea before sharing it.');
    await client.query('UPDATE groups SET idea_shared = $2 WHERE id = $1', [id, Boolean(shared)]);
    return { ideaShared: Boolean(shared) };
  });
}

async function reportGroup(viewer, groupId, body) {
  const id = v.idParam(groupId, 'group');
  const reason = v.requiredText(body.reason, 'Reason', { min: 3, max: 600 });
  return withTransaction(async (client) => {
    const group = await m.lockGroup(client, id); // serialises the count + archive check
    if (group.status !== 'open') throw conflict('This group is already archived.');
    if (group.creator_id === viewer.id) throw badRequest('You cannot report your own group.');

    const inserted = await client.query(
      `INSERT INTO group_reports (group_id, reporter_id, reason) VALUES ($1, $2, $3)
       ON CONFLICT (group_id, reporter_id) DO NOTHING RETURNING id`,
      [id, viewer.id, reason]
    );
    if (!inserted.rowCount) throw conflict('You have already reported this group.', 'ALREADY_REPORTED');

    const { rows } = await client.query('SELECT count(DISTINCT reporter_id)::int AS n FROM group_reports WHERE group_id = $1', [id]);
    let archived = false;
    if (rows[0].n >= config.reportThreshold) {
      archived = await m.archiveGroup(client, group, 'REPORT_THRESHOLD');
    }
    return { reported: true, archived };
  });
}

// ---------------------------------------------------------------------
// My Groups
// ---------------------------------------------------------------------

async function listMyGroups(viewer) {
  const { rows } = await query(
    `SELECT ${SUMMARY_COLUMNS},
            mem.joined_at, mem.joined_via,
            (SELECT count(*)::int FROM join_requests r WHERE r.group_id = g.id AND r.status = 'pending') AS pending_requests
       FROM group_members mem
       JOIN groups g ON g.id = mem.group_id
       JOIN courses c ON c.id = g.course_id
       JOIN academic_terms t ON t.id = g.term_id
       JOIN students cr ON cr.id = g.creator_id
       ${CAPACITY_LATERAL}
       ${PREFERENCES_LATERAL}
      WHERE mem.user_id = $1 AND mem.membership_status = 'active'
      ORDER BY (g.status = 'open') DESC, t.start_date DESC, g.created_at DESC`,
    [viewer.id]
  );
  return rows.map((row) => {
    const isCreator = row.creator_id === viewer.id;
    return {
      ...mapSummary(row),
      joinedAt: row.joined_at,
      viewer: { isCreator, isMember: true },
      pendingRequestCount: isCreator ? row.pending_requests : 0,
    };
  });
}

module.exports = {
  listGroups,
  getGroupDetails,
  createGroup,
  updateGroup,
  addMembers,
  removeMember,
  leaveGroup,
  archiveByCreator,
  setIdeaShared,
  reportGroup,
  listMyGroups,
};
