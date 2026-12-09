const fs = require('fs');
const path = require('path');
const { Pool, types } = require('pg');

types.setTypeParser(1700, parseFloat); // numeric -> number
types.setTypeParser(20, Number); // count(*) -> number

const DATABASE_URL = process.env.DATABASE_URL || 'postgres://thread:thread@localhost:5433/thread';
const pool = new Pool({ connectionString: DATABASE_URL });
const MIGRATIONS_DIR = process.env.MIGRATIONS_DIR || path.join(__dirname, '..', 'database', 'migrations');

async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function migrate() {
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  for (const file of fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(file)) continue;
    await tx(async (c) => {
      await c.query(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
      await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    });
    console.log(`migration applied: ${file}`);
  }
}

// Guard for destructive test helpers: only databases named *test / *_test.
function assertTestDatabase() {
  const name = new URL(DATABASE_URL).pathname.slice(1);
  if (!/test$/.test(name)) throw new Error(`Refusing to touch database "${name}": name must end with "test"`);
}

module.exports = { pool, tx, migrate, assertTestDatabase };
