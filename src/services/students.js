/**
 * Accounts and profiles.
 */
const bcrypt = require('bcrypt');
const { config } = require('../config');
const { query, withTransaction } = require('../db/pool');
const { badRequest, conflict, unauthorized } = require('../utils/httpError');
const v = require('../utils/validation');
const { linkMembershipsToAccount, UNIQUE_VIOLATION } = require('./membership');

// Used to keep login timing similar whether or not the Student ID exists.
const DUMMY_HASH = bcrypt.hashSync('projectmate-timing-guard', 4);

const STUDENT_COLUMNS = 'id, student_id, full_name, department, batch, profile_picture_url, created_at';

/** The shape sent to the browser. Never includes the password hash. */
function toPublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    studentId: row.student_id,
    fullName: row.full_name,
    department: row.department,
    batch: row.batch,
    profilePictureUrl: row.profile_picture_url,
    profileComplete: Boolean(row.full_name && row.department && row.batch),
    createdAt: row.created_at,
  };
}

function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw badRequest('Password must be at least 8 characters.');
  }
  // bcrypt only uses the first 72 bytes of a password.
  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw badRequest('Password is too long (maximum 72 characters).');
  }
  return password;
}

async function findById(id) {
  const { rows } = await query(`SELECT ${STUDENT_COLUMNS} FROM students WHERE id = $1`, [id]);
  return rows[0] || null;
}

async function register({ studentId, password, confirmPassword }) {
  const sid = v.studentId(studentId);
  validatePassword(password);
  if (password !== confirmPassword) throw badRequest('Passwords do not match.');

  const existing = await query('SELECT 1 FROM students WHERE student_id = $1', [sid]);
  if (existing.rowCount) throw conflict('An account with this Student ID already exists. Try logging in instead.', 'STUDENT_ID_TAKEN');

  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);

  try {
    return await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO students (student_id, password_hash) VALUES ($1, $2) RETURNING ${STUDENT_COLUMNS}`,
        [sid, passwordHash]
      );
      const student = rows[0];
      // Automatic Student ID matching: link groups where a creator already added this ID.
      const linked = await linkMembershipsToAccount(client, student.id, sid);
      return { user: student, linkedGroups: linked.length };
    });
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) {
      throw conflict('An account with this Student ID already exists. Try logging in instead.', 'STUDENT_ID_TAKEN');
    }
    throw err;
  }
}

async function login({ studentId, password }) {
  const sid = v.normalizeStudentId(studentId);
  if (!sid || typeof password !== 'string' || !password) {
    throw badRequest('Please enter your Student ID and password.');
  }
  const { rows } = await query(`SELECT ${STUDENT_COLUMNS}, password_hash FROM students WHERE student_id = $1`, [sid]);
  const student = rows[0];
  const ok = await bcrypt.compare(password, student ? student.password_hash : DUMMY_HASH);
  if (!student || !ok) throw unauthorized('Incorrect Student ID or password.');

  // Safety net for the matching feature: link any membership added while the
  // account already existed but the creator's transaction raced registration.
  await withTransaction((client) => linkMembershipsToAccount(client, student.id, sid));

  delete student.password_hash;
  return student;
}

async function updateProfile(userId, body) {
  const fullName = v.requiredText(body.fullName, 'Full name', { min: 2, max: 100 });
  const department = v.requiredText(body.department, 'Department', { min: 2, max: 100 });
  const batch = v.requiredText(body.batch, 'Batch', { min: 1, max: 30 });
  const { rows } = await query(
    `UPDATE students SET full_name = $2, department = $3, batch = $4 WHERE id = $1 RETURNING ${STUDENT_COLUMNS}`,
    [userId, fullName, department, batch]
  );
  return rows[0];
}

async function setProfilePicture(userId, url) {
  const { rows } = await query(
    `UPDATE students SET profile_picture_url = $2 WHERE id = $1 RETURNING ${STUDENT_COLUMNS}`,
    [userId, url]
  );
  return rows[0];
}

module.exports = { toPublicUser, findById, register, login, updateProfile, setProfilePicture };
