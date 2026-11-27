/**
 * In-app notifications.
 * `notify` takes a database client so notifications are created inside
 * the same transaction as the action that caused them.
 */
const { query } = require('../db/pool');

async function notify(client, recipientId, type, message, groupId = null) {
  if (!recipientId) return;
  await client.query(
    `INSERT INTO notifications (recipient_id, notification_type, message, related_group_id)
     VALUES ($1, $2, $3, $4)`,
    [recipientId, type, message.slice(0, 400), groupId]
  );
}

async function notifyMany(client, recipientIds, type, message, groupId = null) {
  const unique = [...new Set(recipientIds.filter(Boolean))];
  for (const id of unique) {
    await notify(client, id, type, message, groupId);
  }
}

/** Where a notification should take the student when clicked. */
function linkFor(row) {
  switch (row.notification_type) {
    case 'request_approved':
    case 'request_declined':
    case 'invitation_expired':
    case 'request_cancelled':
      // Requesters manage these from My Requests; creators see them on the group page.
      return row.recipient_is_creator && row.related_group_id ? `/group?id=${row.related_group_id}` : '/my-requests';
    default:
      return row.related_group_id ? `/group?id=${row.related_group_id}` : '/notifications';
  }
}

async function listNotifications(userId, { limit = 30, before = null } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const params = [userId, safeLimit + 1];
  let beforeClause = '';
  if (before) {
    params.push(before);
    beforeClause = `AND n.id < $${params.length}`;
  }
  const { rows } = await query(
    `SELECT n.id, n.notification_type, n.message, n.related_group_id, n.is_read, n.created_at,
            g.group_name, (g.creator_id = n.recipient_id) AS recipient_is_creator
       FROM notifications n
       LEFT JOIN groups g ON g.id = n.related_group_id
      WHERE n.recipient_id = $1 ${beforeClause}
      ORDER BY n.id DESC
      LIMIT $2`,
    params
  );
  const hasMore = rows.length > safeLimit;
  const items = rows.slice(0, safeLimit).map((row) => ({
    id: row.id,
    type: row.notification_type,
    message: row.message,
    groupId: row.related_group_id,
    groupName: row.group_name,
    isRead: row.is_read,
    createdAt: row.created_at,
    link: linkFor(row),
  }));
  return { items, hasMore, unreadCount: await unreadCount(userId) };
}

async function unreadCount(userId) {
  const { rows } = await query('SELECT count(*)::int AS n FROM notifications WHERE recipient_id = $1 AND NOT is_read', [userId]);
  return rows[0].n;
}

async function markRead(userId, notificationId) {
  // The recipient check makes it impossible to touch someone else's notification.
  const { rowCount } = await query('UPDATE notifications SET is_read = true WHERE id = $1 AND recipient_id = $2', [
    notificationId,
    userId,
  ]);
  return rowCount > 0;
}

async function markAllRead(userId) {
  await query('UPDATE notifications SET is_read = true WHERE recipient_id = $1 AND NOT is_read', [userId]);
}

module.exports = { notify, notifyMany, listNotifications, unreadCount, markRead, markAllRead };
