import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DB_DIR = process.env.DB_DIR || path.resolve(__dirname, '../../db');

const MIGRATION_FILES = ['schema.sql', 'seed.sql'];

// Fixed 64-bit advisory lock key so simultaneous instances serialize migration + seed execution
const MIGRATION_ADVISORY_LOCK_KEY = '748392019482716';

export async function runMigrations() {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Serialize concurrent startups across multiple containers/instances
    await client.query('SELECT pg_advisory_xact_lock(\$1::bigint)', [
      MIGRATION_ADVISORY_LOCK_KEY,
    ]);

    for (const filename of MIGRATION_FILES) {
      const filePath = path.join(DB_DIR, filename);
      const sql = await fs.readFile(filePath, 'utf8');

      if (sql.trim().length > 0) {
        await client.query(sql);
      }

      console.log(`[migrate] Applied ${filename}`);
    }

    await client.query('COMMIT');
    console.log('[migrate] Database migration and seed completed');
  } catch (err) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
    }
    console.error('[migrate] Migration failed, rolled back:', err);
    throw err;
  } finally {
    if (client) {
      client.release();
    }
  }
}