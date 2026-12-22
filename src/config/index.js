/**
 * Central configuration.
 *
 * Every setting comes from environment variables (see .env.example).
 * Nothing in this file is ever sent to the browser except the values
 * explicitly exposed by `publicConfig()`.
 */
require('dotenv').config({ quiet: true });

const env = process.env;
const nodeEnv = env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';
const isTest = nodeEnv === 'test';

function toInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

function toBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

/** Only accept a real https://github.com/... URL so the footer link can never be abused. */
function cleanGithubUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol === 'https:' && url.hostname === 'github.com' && url.pathname.length > 1) {
      return url.toString().replace(/\/$/, '');
    }
  } catch {
    /* fall through */
  }
  console.warn('[config] GITHUB_REPO_URL is not a valid https://github.com/... URL. The GitHub link will be hidden.');
  return null;
}

const config = {
  nodeEnv,
  isProduction,
  isTest,
  port: toInt(env.PORT, 3000),

  // Database
  databaseUrl: env.DATABASE_URL || '',
  // Supabase requires SSL. Defaults to on in production, off locally.
  databaseSsl: toBool(env.DATABASE_SSL, isProduction),
  databasePoolMax: toInt(env.DATABASE_POOL_MAX, 5),

  // Sessions
  sessionSecret: env.SESSION_SECRET || (isProduction ? '' : 'dev-only-insecure-session-secret-change-me'),
  sessionMaxAgeDays: toInt(env.SESSION_MAX_AGE_DAYS, 7),

  // Supabase Storage (profile pictures)
  supabaseUrl: (env.SUPABASE_URL || '').replace(/\/$/, ''),
  supabaseServiceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY || '',
  storageBucket: env.SUPABASE_STORAGE_BUCKET || 'profile-pictures',
  maxUploadBytes: toInt(env.MAX_UPLOAD_MB, 2) * 1024 * 1024,

  // Email (verification codes)
  brevoApiKey: env.BREVO_API_KEY || '',
  emailFrom: env.EMAIL_FROM || '',
  emailFromName: env.EMAIL_FROM_NAME || 'ProjectMate',

  // Public, non-secret
  githubRepoUrl: cleanGithubUrl(env.GITHUB_REPO_URL),

  // Business rules
  reportThreshold: Math.max(1, toInt(env.REPORT_THRESHOLD, 3)),
  invitationExpiryHours: Math.max(1, toInt(env.INVITATION_EXPIRY_HOURS, 48)),

  // bcrypt cost. 12 is a good production default; tests use a low value for speed.
  bcryptRounds: toInt(env.BCRYPT_ROUNDS, isTest ? 4 : 12),
};

/**
 * Fail fast with a readable message when required settings are missing.
 * Called by server.js before the app starts listening.
 */
function validateConfig() {
  const problems = [];

  if (!config.databaseUrl) problems.push('DATABASE_URL is required (your Supabase Postgres connection string).');

  if (isProduction) {
    if (!config.sessionSecret) problems.push('SESSION_SECRET is required in production.');
    else if (config.sessionSecret.length < 32) problems.push('SESSION_SECRET must be at least 32 characters long.');
    if (!config.supabaseUrl) problems.push('SUPABASE_URL is required in production (needed for profile pictures).');
    if (!config.brevoApiKey) problems.push('BREVO_API_KEY is required in production (needed to email verification codes).');
    if (!config.emailFrom) problems.push('EMAIL_FROM is required in production (a sender address verified in Brevo).');
    if (!config.supabaseServiceRoleKey) problems.push('SUPABASE_SERVICE_ROLE_KEY is required in production.');
  } else if (!env.SESSION_SECRET) {
    console.warn('[config] SESSION_SECRET is not set. Using an insecure development secret.');
  }

  if (problems.length) {
    const message = ['ProjectMate cannot start because of missing configuration:', ...problems.map((p) => `  - ${p}`), 'See .env.example and README.md for details.'].join('\n');
    const error = new Error(message);
    error.isConfigError = true;
    throw error;
  }
}

/** Values that are safe to expose to the browser. */
function publicConfig() {
  return {
    githubRepoUrl: config.githubRepoUrl,
    reportThreshold: config.reportThreshold,
    invitationExpiryHours: config.invitationExpiryHours,
    maxUploadMb: Math.round(config.maxUploadBytes / (1024 * 1024)),
  };
}

module.exports = { config, validateConfig, publicConfig };
