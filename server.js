/**
 * ProjectMate entry point.
 *
 *   - On Vercel (serverless): validates configuration and exports the Express app.
 *     Migrations do not run there; apply them in Supabase (see README → Vercel).
 *   - Locally / Render: validates configuration, applies migrations/seed, and starts listening.
 */
const express = require('express');
const { config, validateConfig } = require('./src/config');
const { createApp } = require('./src/app');
const { runMigrations, runSeed } = require('./src/db/migrate');
const { query, closePool } = require('./src/db/pool');
const { createSupabaseStorage } = require('./src/services/storage');
const { createBrevoMailer, createConsoleMailer } = require('./src/services/mailer');
const { startExpiryJob, stopExpiryJob } = require('./src/services/requests');

// Keep a reference to express in the entrypoint so Vercel detects the Express framework.
void express;

function buildApp() {
  validateConfig();
  const storage = createSupabaseStorage(config);
  if (!storage) {
    console.warn('[storage] Supabase Storage is not configured — profile picture uploads are disabled.');
  }
  // Without email settings, development prints codes here; a deployed site refuses to create them.
  const deployed = config.isProduction || Boolean(process.env.VERCEL);
  const mailer = createBrevoMailer(config) || (deployed ? null : createConsoleMailer());
  if (!config.brevoApiKey || !config.emailFrom) {
    console.warn(
      deployed
        ? '[mailer] BREVO_API_KEY or EMAIL_FROM is missing — sign-up and password reset are disabled.'
        : '[mailer] Email is not configured — codes will be printed here instead of emailed.'
    );
  }
  return createApp({ storage, mailer });
}

async function main() {
  try {
    validateConfig();
  } catch (err) {
    console.error(`\n${err.message}\n`);
    process.exit(1);
  }

  await runMigrations();

  // First start on a fresh database: load courses, terms, faculty and supervisors.
  const { rows } = await query('SELECT count(*)::int AS n FROM courses');
  if (rows[0].n === 0) await runSeed();

  const app = buildApp();
  const server = app.listen(config.port, () => {
    console.log(`ProjectMate is running on http://localhost:${config.port} (${config.nodeEnv})`);
  });
  startExpiryJob();

  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down...`);
    stopExpiryJob();
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

if (process.env.VERCEL) {
  module.exports = buildApp();
} else if (require.main === module) {
  main().catch(async (err) => {
    console.error('\nProjectMate failed to start:', err.message);
    if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|password authentication|self-signed|SSL/i.test(err.message)) {
      console.error('Check DATABASE_URL (use the Supabase pooler string) and DATABASE_SSL. See README.md → Troubleshooting.');
    }
    await closePool().catch(() => {});
    process.exit(1);
  });
} else {
  module.exports = { buildApp };
}
