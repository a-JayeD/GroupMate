/**
 * Test runner: `npm test`
 *
 * Starts a throwaway real PostgreSQL server (embedded-postgres, a dev
 * dependency) unless TEST_DATABASE_URL is set, then runs every *.test.js
 * file with Node's built-in test runner.
 *
 * WARNING: tests wipe all data in the target database. If you set
 * TEST_DATABASE_URL, point it at a disposable database whose name contains "test".
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function startEmbeddedPostgres() {
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projectmate-pg-'));
  const port = 55000 + Math.floor(Math.random() * 1000);
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });
  console.log('Starting temporary PostgreSQL for tests...');
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('projectmate_test');
  return {
    url: `postgres://postgres:postgres@localhost:${port}/projectmate_test`,
    stop: async () => {
      await pg.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function main() {
  let url = process.env.TEST_DATABASE_URL;
  let stop = async () => {};

  if (url) {
    const dbName = new URL(url).pathname.slice(1);
    if (!/test/i.test(dbName)) {
      console.error(`Refusing to run: TEST_DATABASE_URL database "${dbName}" does not contain "test". Tests delete all data.`);
      process.exit(1);
    }
  } else {
    const embedded = await startEmbeddedPostgres();
    url = embedded.url;
    stop = embedded.stop;
  }

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: url,
    DATABASE_SSL: 'false',
    SESSION_SECRET: 'test-session-secret-that-is-long-enough-0123456789',
    SUPABASE_URL: '',
    SUPABASE_SERVICE_ROLE_KEY: '',
    GITHUB_REPO_URL: '',
    REPORT_THRESHOLD: '3',
    INVITATION_EXPIRY_HOURS: '48',
  };

  const filter = process.argv[2];
  const files = fs
    .readdirSync(__dirname)
    .filter((f) => f.endsWith('.test.js') && (!filter || f.includes(filter)))
    .sort()
    .map((f) => path.join(__dirname, f));

  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...files], { env, stdio: 'inherit' });
    child.on('exit', (exitCode) => resolve(exitCode ?? 1));
  });

  await stop().catch((err) => console.warn('Could not stop test database cleanly:', err.message));
  process.exitCode = code;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
