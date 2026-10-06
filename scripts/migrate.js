import { readFile } from 'node:fs/promises';
import { createPool } from '../src/database/database.config.js';
const pool = createPool();
try {
  for (const file of ['001-auth.sql', '002-todos.sql']) {
    await pool.query(
      await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8'),
    );
  }
  console.log('Database migrations completed');
} catch (error) {
  console.error('Database migration failed:', error.code ?? 'CONNECTION_ERROR');
  process.exitCode = 1;
} finally {
  await pool.end();
}
