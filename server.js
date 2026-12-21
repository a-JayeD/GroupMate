/**
 * ProjectMate entry point.
 *
 *   - On Vercel (serverless): validates configuration and exports the Express app.
 *   - Locally / Render: validates configuration, applies migrations/seed, and starts listening.
 */
const express = require('express');
const { config, validateConfig } = require('./src/config');
const { createApp } = require('./src/app');
const { runMigrations, runSeed } = require('./src/db/migrate');
const { query, closePool } = require('./src/db/pool');
const { createSupabaseStorage } = require('./src/services/storage');
const { startExpiryJob, stopExpiryJob } = require('./src/services/requests');

// Keep a reference to express in the entrypoint so Vercel detects the Express framework.
void express;

function buildApp() {
  validateConfig();
  const storage = createSupabaseStorage(config);
  if (!storage) {
    console.warn('[storage] Supabase Storage is not configured — profile picture uploads are disabled.');
  }
  return createApp({ storage });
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
