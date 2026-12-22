/**
 * Forgotten password: request a code by email, then choose a new password with it.
 *
 * The request ID lives in the visitor's session, so a code only works in the
 * browser that asked for it.
 */
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const { config } = require('../config');
const { query, withTransaction } = require('../db/pool');
const { HttpError, badRequest } = require('../utils/httpError');
const v = require('../utils/validation');
const codes = require('./emailCodes');
const students = require('./students');

const resetExpired = () => new HttpError(410, 'This request has expired. Please start again with your email.', 'RESET_EXPIRED');

/** Lets the page resume after a reload (phones often reload it after opening the mail app). */
async function getStatus(resetId) {
  const reset = await codes.find(codes.RESETS, resetId);
  if (!reset) return { step: 'email' };
  return { step: 'code', email: reset.email, resendInSeconds: reset.resend_in };
}

/** Responds the same way whether or not an account uses the address. */
async function request({ email }, mailer) {
  codes.assertEmailEnabled(mailer);
  const address = v.universityEmail(email);
  const id = crypto.randomUUID();
  const code = codes.newCode();

  const userId = await withTransaction(async (client) => {
    await codes.assertCanSend(client, codes.RESETS, address);
    const { rows } = await client.query(
      `INSERT INTO password_resets (id, email, user_id, code_hash, code_expires_at)
       VALUES ($1, $2::varchar, (SELECT s.id FROM students s WHERE s.email = $2::varchar), $3, now() + interval '${codes.CODE_MINUTES} minutes')
       RETURNING user_id`,
      [id, address, codes.hashCode(id, code)]
    );
    return rows[0].user_id;
  });

  if (userId) {
    try {
      await codes.deliver(() => mailer.sendPasswordResetCode(address, code, codes.CODE_MINUTES));
    } catch (err) {
      await query('DELETE FROM password_resets WHERE id = $1', [id]);
      throw err;
    }
  }
  return { resetId: id, email: address, resendInSeconds: codes.RESEND_SECONDS };
}

/** Change the password and log the account out everywhere. Returns the student. */
async function reset(resetId, { code, password, confirmPassword }) {
  // Check the new password first: a typo there should not use up a code attempt.
  students.validatePassword(password);
  if (password !== confirmPassword) throw badRequest('Passwords do not match.');
  const pending = await codes.find(codes.RESETS, resetId);
  if (!pending) throw resetExpired();
  await codes.check(codes.RESETS, pending.id, code);
  if (!pending.user_id) throw resetExpired();

  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
  await withTransaction(async (client) => {
    const used = await client.query('DELETE FROM password_resets WHERE id = $1', [pending.id]);
    if (!used.rowCount) throw resetExpired(); // already used by a parallel request
    await client.query('UPDATE students SET password_hash = $2 WHERE id = $1', [pending.user_id, passwordHash]);
    await client.query('DELETE FROM password_resets WHERE user_id = $1', [pending.user_id]);
    await client.query(`DELETE FROM session WHERE sess->>'userId' = $1::text`, [pending.user_id]);
  });
  return students.findById(pending.user_id);
}

module.exports = { getStatus, request, reset };
