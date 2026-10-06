import { loadEnvFile } from 'node:process';
import { existsSync, readFileSync } from 'node:fs';
import { Pool } from 'pg';

export function createPool() {
  if (existsSync('.env')) loadEnvFile('.env');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const url = new URL(process.env.DATABASE_URL);
  for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert'])
    url.searchParams.delete(key);
  return new Pool({
    connectionString: url.toString(),
    ssl: {
      rejectUnauthorized: true,
      ...(process.env.DATABASE_CA_CERT_PATH
        ? { ca: readFileSync(process.env.DATABASE_CA_CERT_PATH, 'utf8') }
        : {}),
    },
    max: 5,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
  });
}
