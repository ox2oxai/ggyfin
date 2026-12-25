import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BASELINE_DRIZZLE_FILES = new Set([
  '0000_wealthy_exodus.sql',
  '0001_greedy_forge.sql',
  '0002_tense_sally_floyd.sql',
  '0003_open_queen_noir.sql'
]);

async function main() {
  const connectionString =
    process.env.GGYF_DATABASE_URL ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.SUPABASE_DB_URL ||
    '';

  if (!connectionString.trim()) {
    console.log('[apply-migrations] No DATABASE_URL / POSTGRES_URL set; skipping automatic SQL migrations.');
    return;
  }

  let pg;
  try {
    pg = await import('pg');
  } catch {
    console.warn('[apply-migrations] pg package not available in workspace; skipping automatic SQL migrations.');
    return;
  }

  const migrationsDir = path.resolve(__dirname, '../../../apps/api/drizzle');
  if (!fs.existsSync(migrationsDir)) {
    console.log('[apply-migrations] Migrations directory not found; skipping.');
    return;
  }

  const sqlFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  if (sqlFiles.length === 0) {
    console.log('[apply-migrations] No SQL migration files found.');
    return;
  }

  const isLocal = connectionString.includes('localhost') || connectionString.includes('127.0.0.1');
  let cleanConnStr = connectionString;
  if (!isLocal) {
    try {
      const parsedUrl = new URL(connectionString);
      parsedUrl.searchParams.delete('sslmode');
      cleanConnStr = parsedUrl.toString();
    } catch {
      // Keep original connection string if not a standard URL
    }
  }
  const Pool = pg.default?.Pool || pg.Pool;
  const pool = new Pool({
    connectionString: cleanConnStr,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 2,
    connectionTimeoutMillis: 15000
  });

  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS _ggy_sql_migrations (
        filename text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    const { rows: existingTable } = await client.query(
      `SELECT to_regclass('public.users') AS users_tbl, to_regclass('public.db_audit_events') AS audit_tbl`
    );
    const hasExistingSchema = Boolean(existingTable[0]?.users_tbl);
    const hasUnifiedSchema = Boolean(existingTable[0]?.audit_tbl);

    if (hasExistingSchema) {
      for (const baselineFile of BASELINE_DRIZZLE_FILES) {
        if (sqlFiles.includes(baselineFile)) {
          await client.query(
            `INSERT INTO _ggy_sql_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING`,
            [baselineFile]
          );
        }
      }
    }

    if (hasUnifiedSchema) {
      for (const unifiedFile of ['0001_scale_100k_1m_accounts.sql', '0004_unified_banking_schema.sql']) {
        if (sqlFiles.includes(unifiedFile)) {
          await client.query(
            `INSERT INTO _ggy_sql_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING`,
            [unifiedFile]
          );
        }
      }
    }

    const { rows: appliedRows } = await client.query(`SELECT filename FROM _ggy_sql_migrations`);
    const appliedSet = new Set(appliedRows.map((r) => r.filename));

    let appliedCount = 0;
    for (const file of sqlFiles) {
      if (appliedSet.has(file)) continue;
      const fullPath = path.join(migrationsDir, file);
      const sql = fs.readFileSync(fullPath, 'utf8').trim();
      if (!sql) continue;

      const useTransaction = !/\b(ALTER\s+TYPE|CONCURRENTLY)\b/i.test(sql);
      console.log(`[apply-migrations] Applying ${file}${useTransaction ? '' : ' (non-transactional)'}...`);
      if (useTransaction) await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          `INSERT INTO _ggy_sql_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING`,
          [file]
        );
        if (useTransaction) await client.query('COMMIT');
        appliedCount++;
        console.log(`[apply-migrations] Applied ${file}`);
      } catch (err) {
        if (useTransaction) await client.query('ROLLBACK').catch(() => {});
        console.error(`[apply-migrations] Failed on ${file}:`, err);
        throw err;
      }
    }

    console.log(`[apply-migrations] Done. Newly applied migrations: ${appliedCount}.`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[apply-migrations] Fatal error:', err);
  process.exit(1);
});
