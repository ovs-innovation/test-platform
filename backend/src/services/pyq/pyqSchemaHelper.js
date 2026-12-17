import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool } from '../../config/db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let pyqSchemaPromise = null;

/**
 * Ensures NTA PYQ tables and additive columns exist idempotently (cached per process).
 * Never drops or overwrites existing production data.
 */
export async function ensurePyqSchema(dbPool = pool) {
  if (!pyqSchemaPromise) {
    pyqSchemaPromise = (async () => {
      const migrationPath = path.resolve(__dirname, '../../db/migration_v101_nta_pyq_module.sql');
      const sql = fs.readFileSync(migrationPath, 'utf-8');
      await dbPool.query(sql);
      await dbPool.query(
        `INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING`,
        ['migration_v101_nta_pyq_module.sql']
      ).catch(() => {});
    })().catch((err) => {
      pyqSchemaPromise = null;
      throw err;
    });
  }
  return pyqSchemaPromise;
}

export function resetPyqSchemaCache() {
  pyqSchemaPromise = null;
}
