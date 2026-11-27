/**
 * Database migration runner.
 *
 *   npm run db:migrate   -> apply any pending files in supabase/migrations
 *   npm run db:seed      -> apply migrations, then run supabase/seed.sql
 *
 * Applied migrations are recorded in the `schema_migrations` table.
 * Each migration runs inside its own transaction, protected by an advisory
 * lock so two app instances starting together cannot run it twice.
 */
const fs = require('node:fs');
const path = require('node:path');
const { withTransaction, query, closePool } = require('./pool');

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'supabase', 'migrations');
const SEED_FILE = path.join(__dirname, '..', '..', 'supabase', 'seed.sql');
const MIGRATION_LOCK_KEY = 727001; // arbitrary constant shared by all instances

async function runMigrations({ log = console.log } = {}) {
  await query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename   text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  await query('ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY');

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  let applied = 0;
  for (const file of files) {
    const didRun = await withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK_KEY]);
      const done = await client.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [file]);
      if (done.rowCount) return false;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
      return true;
    });
    if (didRun) {
      applied += 1;
      log(`[migrate] applied ${file}`);
    }
  }
  if (!applied) log('[migrate] database schema is up to date');
  return applied;
}

async function runSeed({ log = console.log } = {}) {
  const sql = fs.readFileSync(SEED_FILE, 'utf8');
  await withTransaction((client) => client.query(sql));
  log('[migrate] seed data applied');
}

module.exports = { runMigrations, runSeed };

// Allow running directly: `node src/db/migrate.js [--seed]`
if (require.main === module) {
  const { validateConfig } = require('../config');
  (async () => {
    try {
      validateConfig();
      await runMigrations();
      if (process.argv.includes('--seed')) await runSeed();
    } catch (err) {
      console.error(err.isConfigError ? err.message : err);
      process.exitCode = 1;
    } finally {
      await closePool();
    }
  })();
}
