import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';
import dotenv from 'dotenv';

dotenv.config();

const { Pool } = pg;

const isTestEnv = process.env.NODE_ENV === 'test';

const configuredDatabaseUrl =
  process.env.GGYF_POSTGRES_URL ||
  process.env.GGYF_POSTGRES_PRISMA_URL ||
  process.env.DATABASE_URL ||
  process.env.GGYF_POSTGRES_URL_NON_POOLING;

if (!configuredDatabaseUrl && !isTestEnv) {
  throw new Error(
    '[CRITICAL_DATABASE_CONFIG_ERROR] Database connection string is missing! Local database fallback is permanently disabled. Please configure GGYF_POSTGRES_URL or DATABASE_URL pointing to Supabase.'
  );
}

const databaseUrl =
  configuredDatabaseUrl || 'postgresql://test:test@127.0.0.1:5432/nbfc_test';

const isCloudOrSsl =
  databaseUrl.includes('supabase.co') ||
  databaseUrl.includes('supabase.com') ||
  databaseUrl.includes('neon.tech') ||
  databaseUrl.includes('sslmode=require') ||
  process.env.DB_SSL === 'true';

const cleanConnectionString = isCloudOrSsl
  ? databaseUrl.replace(/[?&]sslmode=[^&]+/, '')
  : databaseUrl;

export const pool = new Pool({
  connectionString: cleanConnectionString,
  ssl: isCloudOrSsl ? { rejectUnauthorized: false } : undefined,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: isTestEnv && !configuredDatabaseUrl ? 200 : 5000,
  statement_timeout: 15000,
  query_timeout: 15000
});

export const db = drizzle(pool, { schema });
