/**
 * ProjectMate entry point.
 *
 *   1. Validates configuration (fails fast with a clear message).
 *   2. Applies pending database migrations (and seeds an empty database).
 *   3. Starts the Express server and the invitation-expiry job.
 */
const { config, validateConfig } = require('./src/config');

try {
  validateConfig();
} catch (err) {
  console.error(`\n${err.message}\n`);
  process.exit(1);
}

const { createApp } = require('./src/app');
const { runMigrations, runSeed } = require('./src/db/migrate');
const { query, closePool } = require('./src/db/pool');
const { createSupabaseStorage } = require('./src/services/storage');
const { createBrevoMailer } = require('./src/services/mailer');
const { startExpiryJob, stopExpiryJob } = require('./src/services/requests');

async function main() {
  await runMigrations();

  // First start on a fresh database: load courses, terms, faculty and supervisors.
  const { rows } = await query('SELECT count(*)::int AS n FROM courses');
  if (rows[0].n === 0) await runSeed();

  const storage = createSupabaseStorage(config);
  if (!storage) console.warn('[storage] Supabase Storage is not configured — profile picture uploads are disabled.');

  // Always configured in production (see validateConfig).
  const mailer = createBrevoMailer(config) || undefined;
  if (!mailer) console.warn('[mailer] Email is not configured — verification codes will be printed here instead of emailed.');

  const app = createApp({ storage, mailer });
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

main().catch(async (err) => {
  console.error('\nProjectMate failed to start:', err.message);
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|password authentication|self-signed|SSL/i.test(err.message)) {
    console.error('Check DATABASE_URL (use the Supabase "Session pooler" string on Render) and DATABASE_SSL. See README.md → Troubleshooting.');
  }
  await closePool().catch(() => {});
  process.exit(1);
});
