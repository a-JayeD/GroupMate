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
const students = require('./students');
const { linkMembershipsToAccount, UNIQUE_VIOLATION } = require('./membership');

const CODE_MINUTES = 10;
const MAX_CODE_ATTEMPTS = 5;
const RESEND_SECONDS = 60;
const MAX_CODES_PER_HOUR = 5; // per email address
const SIGNUP_HOURS = 24;

const tooMany = (message, code) => new HttpError(429, message, code);
const signupExpired = () => new HttpError(410, 'This sign-up has expired. Please start again with your email.', 'SIGNUP_EXPIRED');
const emailTaken = () => conflict('An account with this email already exists. Try logging in instead.', 'EMAIL_TAKEN');
const studentIdTaken = () => conflict('This Student ID already belongs to another account.', 'STUDENT_ID_TAKEN');

function newCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

/** Keyed with the server secret, so a leaked table does not reveal six-digit codes. */
function hashCode(signupId, code) {
  return crypto.createHmac('sha256', config.sessionSecret).update(`${signupId}:${code}`).digest('hex');
}

function sameHash(a, b) {
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/** Serialise code requests per address, then enforce the cooldown and hourly limit. */
async function assertCanSendCode(client, email) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`signup:${email}`]);
  const { rows } = await client.query(
    `SELECT COALESCE(sum(codes_sent), 0)::int AS sent,
            ceil(${RESEND_SECONDS} - extract(epoch FROM now() - max(last_sent_at)))::int AS wait
       FROM pending_signups
      WHERE email = $1 AND last_sent_at > now() - interval '1 hour'`,
    [email]
  );
  const { sent, wait } = rows[0];
  if (wait > 0) throw tooMany(`Please wait ${wait} second${wait === 1 ? '' : 's'} before requesting another code.`, 'CODE_COOLDOWN');
  if (sent >= MAX_CODES_PER_HOUR) throw tooMany('Too many codes were sent to this email. Please try again in an hour.', 'CODE_LIMIT');
}

async function deliver(mailer, email, code) {
  try {
    await mailer.sendVerificationCode(email, code, CODE_MINUTES);
  } catch (err) {
    console.error('[mailer] Could not send a verification code:', err.message);
    throw new HttpError(502, 'We could not send the email right now. Please try again in a moment.', 'EMAIL_FAILED');
  }
}

async function findPending(signupId) {
  if (!signupId) return null;
  const { rows } = await query(
    `SELECT *, greatest(0, ceil(${RESEND_SECONDS} - extract(epoch FROM now() - last_sent_at)))::int AS resend_in
       FROM pending_signups
      WHERE id = $1 AND created_at > now() - interval '${SIGNUP_HOURS} hours'`,
    [signupId]
  );
  return rows[0] || null;
}

/** Where the visitor is in the sign-up, so a page reload resumes in the right place. */
async function getStatus(signupId) {
  const pending = await findPending(signupId);
  if (!pending) return { step: 'email' };
  if (pending.verified_at) return { step: 'details', email: pending.email };
  return { step: 'code', email: pending.email, resendInSeconds: pending.resend_in };
}

async function start({ email, password, confirmPassword }, mailer) {
  const address = v.universityEmail(email);
  students.validatePassword(password);
  if (password !== confirmPassword) throw badRequest('Passwords do not match.');

  const existing = await query('SELECT 1 FROM students WHERE email = $1', [address]);
  if (existing.rowCount) throw emailTaken();

  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
  const id = crypto.randomUUID();
  const code = newCode();

  await withTransaction(async (client) => {
    await client.query(`DELETE FROM pending_signups WHERE created_at < now() - interval '${SIGNUP_HOURS} hours'`);
    await assertCanSendCode(client, address);
    await client.query(
      `INSERT INTO pending_signups (id, email, password_hash, code_hash, code_expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '${CODE_MINUTES} minutes')`,
      [id, address, passwordHash, hashCode(id, code)]
    );
  });

  try {
    await deliver(mailer, address, code);
  } catch (err) {
    // Nothing arrived, so don't make the student wait out the cooldown.
    await query('DELETE FROM pending_signups WHERE id = $1', [id]);
    throw err;
  }
  return { signupId: id, email: address, resendInSeconds: RESEND_SECONDS };
}

async function resend(signupId, mailer) {
  const pending = await findPending(signupId);
  if (!pending) throw signupExpired();
  if (pending.verified_at) throw badRequest('Your email is already verified.', 'ALREADY_VERIFIED');

  const code = newCode();
  await withTransaction(async (client) => {
    await assertCanSendCode(client, pending.email);
    await client.query(
      `UPDATE pending_signups
          SET code_hash = $2, code_expires_at = now() + interval '${CODE_MINUTES} minutes',
              code_attempts = 0, codes_sent = codes_sent + 1, last_sent_at = now()
        WHERE id = $1 AND verified_at IS NULL`,
      [pending.id, hashCode(pending.id, code)]
    );
  });

  try {
    await deliver(mailer, pending.email, code);
  } catch (err) {
    await query(`UPDATE pending_signups SET last_sent_at = now() - interval '${RESEND_SECONDS} seconds' WHERE id = $1`, [pending.id]);
    throw err;
  }
  return { email: pending.email, resendInSeconds: RESEND_SECONDS };
}

async function verify(signupId, { code }) {
  const pending = await findPending(signupId);
  if (!pending) throw signupExpired();
  if (pending.verified_at) return { email: pending.email };

  const entered = String(code ?? '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(entered)) throw badRequest('Enter the 6-digit code from the email.', 'CODE_INVALID');

  // Count the attempt before comparing, so parallel guesses cannot exceed the limit.
  const { rows } = await query(
    `UPDATE pending_signups SET code_attempts = code_attempts + 1
      WHERE id = $1 AND verified_at IS NULL AND code_attempts < $2 AND code_expires_at > now()
      RETURNING code_hash`,
    [pending.id, MAX_CODE_ATTEMPTS]
  );
  if (!rows.length) throw badRequest('That code is no longer valid. Please request a new one.', 'CODE_EXPIRED');
  if (!sameHash(rows[0].code_hash, hashCode(pending.id, entered))) {
    throw badRequest('That code is not correct. Check the email and try again.', 'CODE_INVALID');
  }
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
  const pending = await findPending(signupId);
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
