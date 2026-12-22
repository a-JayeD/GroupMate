/**
 * Six-digit codes sent by email, shared by sign-up and password reset.
 *
 * Both keep their codes in a table with the same columns: id, email, code_hash,
 * code_expires_at, code_attempts, codes_sent, last_sent_at, created_at.
 * `table` is always one of the constants below, never user input.
 */
const crypto = require('node:crypto');
const { config } = require('../config');
const { query } = require('../db/pool');
const { HttpError, badRequest } = require('../utils/httpError');

const SIGNUPS = 'pending_signups';
const RESETS = 'password_resets';

const CODE_MINUTES = 10;
const MAX_CODE_ATTEMPTS = 5;
const RESEND_SECONDS = 60;
const MAX_CODES_PER_HOUR = 5; // per email address
const MAX_CODES_PER_DAY = 10; // per email address; also caps how often a code can be guessed
const KEEP_HOURS = 24;

const tooMany = (message, code) => new HttpError(429, message, code);

function newCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

/** Keyed with the server secret, so a leaked table does not reveal six-digit codes. */
function hashCode(id, code) {
  return crypto.createHmac('sha256', config.sessionSecret).update(`${id}:${code}`).digest('hex');
}

function assertEmailEnabled(mailer) {
  if (!mailer) throw new HttpError(503, 'Email is not configured on this server yet, so we cannot send a code.', 'EMAIL_DISABLED');
}

/** Clean up old rows, serialise requests per address, then enforce the cooldown and limits. */
async function assertCanSend(client, table, email) {
  await client.query(`DELETE FROM ${table} WHERE created_at < now() - interval '${KEEP_HOURS} hours'`);
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${table}:${email}`]);
  const { rows } = await client.query(
    `SELECT COALESCE(sum(codes_sent) FILTER (WHERE last_sent_at > now() - interval '1 hour'), 0)::int AS last_hour,
            COALESCE(sum(codes_sent), 0)::int AS last_day,
            ceil(${RESEND_SECONDS} - extract(epoch FROM now() - max(last_sent_at)))::int AS wait
       FROM ${table}
      WHERE email = $1`,
    [email]
  );
  const { last_hour: lastHour, last_day: lastDay, wait } = rows[0];
  if (wait > 0) throw tooMany(`Please wait ${wait} second${wait === 1 ? '' : 's'} before requesting another code.`, 'CODE_COOLDOWN');
  if (lastDay >= MAX_CODES_PER_DAY) throw tooMany('Too many codes were sent to this email. Please try again tomorrow.', 'CODE_LIMIT');
  if (lastHour >= MAX_CODES_PER_HOUR) throw tooMany('Too many codes were sent to this email. Please try again in an hour.', 'CODE_LIMIT');
}

/** Run a mailer call, turning provider errors into a message for the student. */
async function deliver(send) {
  try {
    await send();
  } catch (err) {
    console.error('[mailer] Could not send a code:', err.message);
    throw new HttpError(502, 'We could not send the email right now. Please try again in a moment.', 'EMAIL_FAILED');
  }
}

async function find(table, id) {
  if (!id) return null;
  const { rows } = await query(
    `SELECT *, greatest(0, ceil(${RESEND_SECONDS} - extract(epoch FROM now() - last_sent_at)))::int AS resend_in
       FROM ${table}
      WHERE id = $1 AND created_at > now() - interval '${KEEP_HOURS} hours'`,
    [id]
  );
  return rows[0] || null;
}

function parseCode(value) {
  const code = String(value ?? '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) throw badRequest('Enter the 6-digit code from the email.', 'CODE_INVALID');
  return code;
}

/** Throws unless `value` is the current code. Each call uses up one attempt. */
async function check(table, id, value) {
  const code = parseCode(value);
  // Count the attempt before comparing, so parallel guesses cannot exceed the limit.
  const { rows } = await query(
    `UPDATE ${table} SET code_attempts = code_attempts + 1
      WHERE id = $1 AND code_attempts < $2 AND code_expires_at > now()
      RETURNING code_hash`,
    [id, MAX_CODE_ATTEMPTS]
  );
  if (!rows.length) throw badRequest('That code is no longer valid. Please request a new one.', 'CODE_EXPIRED');
  if (!crypto.timingSafeEqual(Buffer.from(rows[0].code_hash, 'hex'), Buffer.from(hashCode(id, code), 'hex'))) {
    throw badRequest('That code is not correct. Check the email and try again.', 'CODE_INVALID');
  }
}

module.exports = {
  SIGNUPS,
  RESETS,
  CODE_MINUTES,
  RESEND_SECONDS,
  newCode,
  hashCode,
  assertEmailEnabled,
  assertCanSend,
  deliver,
  find,
  check,
};
