import { readFile } from 'node:fs/promises';
import { createPool } from '../src/database/database.config.js';
const pool = createPool();
try {
  await pool.query(
    await readFile(
      new URL('../migrations/001-auth.sql', import.meta.url),
      'utf8',
    ),
  );
  console.log('Auth database migration completed');
} catch (error) {
  console.error('Database migration failed:', error.code ?? 'CONNECTION_ERROR');
  process.exitCode = 1;
} finally {
  await pool.end();
}
