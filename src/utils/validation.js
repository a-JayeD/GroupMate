/**
 * Small server-side validation helpers.
 * Each helper either returns a clean value or throws a 400 HttpError
 * with a message that can be shown directly to the student.
 */
const { badRequest } = require('./httpError');

/** Student IDs are stored upper-case with spaces removed, e.g. "011 221 045" -> "011221045". */
function normalizeStudentId(value) {
  return String(value ?? '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

function studentId(value, label = 'Student ID') {
  const id = normalizeStudentId(value);
  if (!id) throw badRequest(`${label} is required.`);
  if (!/^[A-Z0-9-]{3,20}$/.test(id)) {
    throw badRequest(`${label} must be 3–20 characters using letters, numbers or dashes.`);
  }
  return id;
}

function normalizeEmail(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase();
}

/**
 * University addresses only: the domain must end with ".uiu.ac.bd"
 * (e.g. name@bscse.uiu.ac.bd). "+" aliases are refused, because one inbox
 * could otherwise be used for any number of accounts.
 */
function universityEmail(value) {
  const email = normalizeEmail(value);
  if (!email) throw badRequest('University email is required.');
  if (email.length > 254 || !/^[a-z0-9._-]+@([a-z0-9-]+\.)+uiu\.ac\.bd$/.test(email)) {
    throw badRequest('Use your UIU email address. It must end with .uiu.ac.bd, e.g. name@bscse.uiu.ac.bd.', 'EMAIL_NOT_ALLOWED');
  }
  return email;
}

/** Collapse internal whitespace and trim. */
function cleanText(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function requiredText(value, label, { min = 1, max = 255 } = {}) {
  const text = cleanText(value);
  if (!text) throw badRequest(`${label} is required.`);
  if (text.length < min) throw badRequest(`${label} must be at least ${min} characters.`);
  if (text.length > max) throw badRequest(`${label} must be at most ${max} characters.`);
  return text;
}

function optionalText(value, label, { max = 255, multiline = false } = {}) {
  if (value === undefined || value === null) return null;
  // Multi-line text keeps its line breaks but loses trailing/leading blank space.
  const text = multiline ? String(value).replace(/\r\n/g, '\n').trim() : cleanText(value);
  if (!text) return null;
  if (text.length > max) throw badRequest(`${label} must be at most ${max} characters.`);
  return text;
}

function positiveInt(value, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw badRequest(`Please choose a valid ${label.toLowerCase()}.`);
  return n;
}

/** Route parameter IDs (e.g. /api/groups/:id). */
function idParam(value, label = 'ID') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 2147483647) throw badRequest(`Invalid ${label}.`);
  return n;
}

function intArray(value, label, { max = 20 } = {}) {
  if (value === undefined || value === null || value === '') return [];
  if (!Array.isArray(value)) throw badRequest(`${label} must be a list.`);
  const ids = [...new Set(value.map(Number))];
  if (ids.some((n) => !Number.isInteger(n) || n <= 0)) throw badRequest(`${label} contains an invalid selection.`);
  if (ids.length > max) throw badRequest(`You can select at most ${max} ${label.toLowerCase()}.`);
  return ids;
}

/** Accepts "+880 1712-345678", "01712345678" etc. Stores digits with an optional leading +. */
function optionalPhone(value, label = 'WhatsApp number') {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const raw = String(value).trim();
  const cleaned = raw.replace(/[\s\-().]/g, '');
  if (!/^\+?[0-9]{8,15}$/.test(cleaned)) {
    throw badRequest(`${label} must contain 8–15 digits (an optional leading + is allowed).`);
  }
  return cleaned;
}

function bool(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

const IMPORTANCE_VALUES = ['just_pass', 'balanced', 'high_quality'];

function importance(value) {
  if (!IMPORTANCE_VALUES.includes(value)) throw badRequest('Please choose a project importance level.');
  return value;
}

module.exports = {
  normalizeStudentId,
  studentId,
  normalizeEmail,
  universityEmail,
  cleanText,
  requiredText,
  optionalText,
  positiveInt,
  idParam,
  intArray,
  optionalPhone,
  bool,
  importance,
  IMPORTANCE_VALUES,
};
