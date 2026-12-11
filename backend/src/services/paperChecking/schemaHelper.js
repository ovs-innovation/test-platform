import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool } from '../../config/db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let schemaPromise = null;

/**
 * Ensures Paper Checking tables and report columns exist idempotently (cached per process).
 * Never overwrites or drops existing data.
 */
export async function ensurePaperCheckingSchema(dbPool = pool) {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      const migrations = [
        'migration_v95_paper_checking.sql',
        'migration_v96_paper_checking_reports.sql',
        'migration_v97_paper_checking_security_audit.sql',
        'migration_v98_paper_checking_actor_fks.sql',
        'migration_v99_paper_checking_guidance.sql',
        'migration_v100_paper_checking_ai_line_checks.sql',
      ];
      for (const file of migrations) {
        const migrationPath = path.resolve(__dirname, '../../db', file);
        const sql = fs.readFileSync(migrationPath, 'utf-8');
        await dbPool.query(sql);
        await dbPool.query(
          `INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING`,
          [file]
        ).catch(() => {});
      }
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}
