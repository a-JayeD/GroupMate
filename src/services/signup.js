/**
 * Creating an account, in three steps:
 *
 *   1. start     university email + password -> a 6-digit code is emailed
 *   2. verify    the code proves the student owns that inbox
 *   3. complete  Student ID + profile -> the account is created
 *
 * Nothing is written to `students` until step 3. Each attempt is its own
 * pending_signups row whose ID lives in the visitor's session, so someone else
 * signing up with the same address can never replace the password behind a code
 * the real owner is about to enter.
 */
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const { config } = require('../config');
const { query, withTransaction } = require('../db/pool');
const { HttpError, badRequest, conflict, forbidden } = require('../utils/httpError');
const v = require('../utils/validation');
const codes = require('./emailCodes');
const students = require('./students');
const { linkMembershipsToAccount, UNIQUE_VIOLATION } = require('./membership');

const signupExpired = () => new HttpError(410, 'This sign-up has expired. Please start again with your email.', 'SIGNUP_EXPIRED');
const emailTaken = () => conflict('An account with this email already exists. Try logging in instead.', 'EMAIL_TAKEN');
const studentIdTaken = () => conflict('This Student ID already belongs to another account.', 'STUDENT_ID_TAKEN');

/** Where the visitor is in the sign-up, so a page reload resumes in the right place. */
async function getStatus(signupId) {
  const pending = await codes.find(codes.SIGNUPS, signupId);
  if (!pending) return { step: 'email' };
  if (pending.verified_at) return { step: 'details', email: pending.email };
  return { step: 'code', email: pending.email, resendInSeconds: pending.resend_in };
}

async function start({ email, password, confirmPassword }, mailer) {
  codes.assertEmailEnabled(mailer);
  const address = v.universityEmail(email);
  students.validatePassword(password);
  if (password !== confirmPassword) throw badRequest('Passwords do not match.');

  const existing = await query('SELECT 1 FROM students WHERE email = $1', [address]);
  if (existing.rowCount) throw emailTaken();

  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
  const id = crypto.randomUUID();
  const code = codes.newCode();

  await withTransaction(async (client) => {
    await codes.assertCanSend(client, codes.SIGNUPS, address);
    await client.query(
      `INSERT INTO pending_signups (id, email, password_hash, code_hash, code_expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '${codes.CODE_MINUTES} minutes')`,
      [id, address, passwordHash, codes.hashCode(id, code)]
    );
  });

  try {
    await codes.deliver(() => mailer.sendVerificationCode(address, code, codes.CODE_MINUTES));
  } catch (err) {
    // Nothing arrived, so don't make the student wait out the cooldown.
    await query('DELETE FROM pending_signups WHERE id = $1', [id]);
    throw err;
  }
  return { signupId: id, email: address, resendInSeconds: codes.RESEND_SECONDS };
}

async function resend(signupId, mailer) {
  codes.assertEmailEnabled(mailer);
  const pending = await codes.find(codes.SIGNUPS, signupId);
  if (!pending) throw signupExpired();
  if (pending.verified_at) throw badRequest('Your email is already verified.', 'ALREADY_VERIFIED');

  const code = codes.newCode();
  await withTransaction(async (client) => {
    await codes.assertCanSend(client, codes.SIGNUPS, pending.email);
    await client.query(
      `UPDATE pending_signups
          SET code_hash = $2, code_expires_at = now() + interval '${codes.CODE_MINUTES} minutes',
              code_attempts = 0, codes_sent = codes_sent + 1, last_sent_at = now()
        WHERE id = $1 AND verified_at IS NULL`,
      [pending.id, codes.hashCode(pending.id, code)]
    );
  });

  try {
    await codes.deliver(() => mailer.sendVerificationCode(pending.email, code, codes.CODE_MINUTES));
  } catch (err) {
    await query(`UPDATE pending_signups SET last_sent_at = now() - interval '${codes.RESEND_SECONDS} seconds' WHERE id = $1`, [pending.id]);
    throw err;
  }
  return { email: pending.email, resendInSeconds: codes.RESEND_SECONDS };
}

async function verify(signupId, { code }) {
  const pending = await codes.find(codes.SIGNUPS, signupId);
  if (!pending) throw signupExpired();
  if (pending.verified_at) return { email: pending.email };

  await codes.check(codes.SIGNUPS, pending.id, code);
  await query('UPDATE pending_signups SET verified_at = now() WHERE id = $1', [pending.id]);
  return { email: pending.email };
}

/**
 * Accounts created before email verification have no email address. Their owner
 * proves the account is theirs with its old password.
 */
async function assertOwnsOldAccount(account, currentPassword) {
  if (typeof currentPassword !== 'string' || !currentPassword) {
    throw conflict(
      'This Student ID already has an account from before email login. Enter its old password to connect it to your email.',
      'OLD_PASSWORD_REQUIRED'
    );
  }
  if (!(await bcrypt.compare(currentPassword, account.password_hash))) {
    throw forbidden('That is not the old password for this Student ID.', 'OLD_PASSWORD_WRONG');
  }
}

async function complete(signupId, body) {
  const pending = await codes.find(codes.SIGNUPS, signupId);
  if (!pending) throw signupExpired();
  if (!pending.verified_at) throw badRequest('Please verify your email first.', 'EMAIL_NOT_VERIFIED');

  const sid = v.studentId(body.studentId);
  const { fullName, department, batch } = students.parseProfile(body);

  const existing = await query('SELECT id, email, password_hash FROM students WHERE student_id = $1', [sid]);
  const account = existing.rows[0];
  if (account?.email) throw studentIdTaken();
  if (account) await assertOwnsOldAccount(account, body.currentPassword);

  try {
    return await withTransaction(async (client) => {
      const claimed = await client.query('DELETE FROM pending_signups WHERE id = $1 RETURNING email, password_hash', [pending.id]);
      if (!claimed.rowCount) throw signupExpired(); // already completed by a parallel request
      const { email, password_hash: passwordHash } = claimed.rows[0];

      const values = [sid, email, passwordHash, fullName, department, batch];
      const { rows } = account
        ? await client.query(
            `UPDATE students SET email = $2, password_hash = $3, full_name = $4, department = $5, batch = $6
              WHERE student_id = $1 AND email IS NULL RETURNING ${students.STUDENT_COLUMNS}`,
            values
          )
        : await client.query(
            `INSERT INTO students (student_id, email, password_hash, full_name, department, batch)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${students.STUDENT_COLUMNS}`,
            values
          );
      if (!rows.length) throw studentIdTaken();
      await client.query('DELETE FROM pending_signups WHERE email = $1', [email]);
      // Automatic Student ID matching: link groups where a creator already added this ID.
      const linked = await linkMembershipsToAccount(client, rows[0].id, sid);
      return { user: rows[0], linkedGroups: linked.length };
    });
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) throw err.constraint === 'students_email_key' ? emailTaken() : studentIdTaken();
    throw err;
  }
}

module.exports = { getStatus, start, resend, verify, complete };
