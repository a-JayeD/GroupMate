/**
 * PostgreSQL connection pool (node-postgres).
 *
 * The Node.js server is the only layer that talks to the database.
 * All queries use parameter placeholders ($1, $2, ...) to prevent SQL injection.
 */
const { Pool } = require('pg');
const { config } = require('../config');

let pool = null;

function buildPoolConfig() {
  let connectionString = config.databaseUrl;
  const poolConfig = {
    max: config.databasePoolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  };

  if (config.databaseSsl) {
    // Supabase uses its own certificate authority, which Node does not trust by default.
    // We keep the connection encrypted but skip CA verification. A `sslmode` parameter in
    // the URL would override this object, so it is removed here.
    try {
      const url = new URL(connectionString);
      url.searchParams.delete('sslmode');
      connectionString = url.toString();
    } catch {
      /* leave the string untouched; pg will report a clear error */
    }
    poolConfig.ssl = { rejectUnauthorized: false };
  }

  poolConfig.connectionString = connectionString;
  return poolConfig;
}

function getPool() {
  if (!pool) {
    pool = new Pool(buildPoolConfig());
    pool.on('error', (err) => {
      // An idle client lost its connection. The pool replaces it automatically.
      console.error('[db] Unexpected idle client error:', err.message);
    });
  }
  return pool;
}

function query(text, params) {
  return getPool().query(text, params);
}

/**
 * Run `fn(client)` inside a single database transaction.
 * Commits when `fn` resolves, rolls back when it throws.
 */
async function withTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* connection may already be broken */
    }
    throw err;
  } finally {
    client.release();
  }
}

async function closePool() {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}

module.exports = { getPool, query, withTransaction, closePool };
