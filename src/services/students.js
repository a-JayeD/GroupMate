/**
 * Accounts and profiles.
 */
const bcrypt = require('bcrypt');
const { config } = require('../config');
const { query, withTransaction } = require('../db/pool');
const { badRequest, unauthorized } = require('../utils/httpError');
const v = require('../utils/validation');
const { linkMembershipsToAccount } = require('./membership');

// Used to keep login timing similar whether or not the email exists.
const DUMMY_HASH = bcrypt.hashSync('projectmate-timing-guard', 4);

const STUDENT_COLUMNS = 'id, student_id, email, full_name, department, batch, profile_picture_url, created_at';

/** The shape sent to the browser. Never includes the password hash. */
function toPublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    studentId: row.student_id,
    email: row.email,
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

async function login({ email, password }) {
  const address = v.normalizeEmail(email);
  if (!address || typeof password !== 'string' || !password) {
    throw badRequest('Please enter your university email and password.');
  }
  const { rows } = await query(`SELECT ${STUDENT_COLUMNS}, password_hash FROM students WHERE email = $1`, [address]);
  const student = rows[0];
  const ok = await bcrypt.compare(password, student ? student.password_hash : DUMMY_HASH);
  if (!student || !ok) throw unauthorized('Incorrect email or password.');

  // Safety net for the matching feature: link any membership added while the
  // account already existed but the creator's transaction raced registration.
  await withTransaction((client) => linkMembershipsToAccount(client, student.id, student.student_id));

  delete student.password_hash;
  return student;
}

function parseProfile(body) {
  return {
    fullName: v.requiredText(body.fullName, 'Full name', { min: 2, max: 100 }),
    department: v.requiredText(body.department, 'Department', { min: 2, max: 100 }),
    batch: v.requiredText(body.batch, 'Batch', { min: 1, max: 30 }),
  };
}

async function updateProfile(userId, body) {
  const { fullName, department, batch } = parseProfile(body);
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

module.exports = {
  STUDENT_COLUMNS,
  toPublicUser,
  validatePassword,
  parseProfile,
  findById,
  login,
  updateProfile,
  setProfilePicture,
};
