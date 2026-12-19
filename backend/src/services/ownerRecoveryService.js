import { query, withTransaction } from '../config/db.js';
import { hashPassword } from '../utils/password.js';
import { delCache } from '../config/redis.js';

let ownerRecoveryColumnEnsured = false;

export const ensureOwnerRecoveryColumn = async () => {
  if (ownerRecoveryColumnEnsured) return;
  await query('ALTER TABLE institutions ADD COLUMN IF NOT EXISTS owner_recovered_at TIMESTAMPTZ').catch(() => {});
  ownerRecoveryColumnEnsured = true;
};

/**
 * Transfers/recovers institution ownership to a new owner:
 * - Deactivates all prior institution_admins for this institution
 * - Updates institutions.email, contact_email, contact_person, password_hash, raw_password, owner_recovered_at
 * - Upserts the new owner in institution_admins (is_active = TRUE)
 * - Leaves all teacher (faculty) and learner (users) IDs completely untouched
 */
export const recoverInstitutionOwner = async ({
  institutionId,
  newOwnerName,
  newOwnerEmail,
  newOwnerPassword,
}) => {
  const cleanEmail = String(newOwnerEmail || '').trim().toLowerCase();
  const cleanName = String(newOwnerName || '').trim();
  const cleanPassword = String(newOwnerPassword || '').trim();

  if (!institutionId) throw new Error('institutionId is required.');
  if (!cleanName || !cleanEmail || !cleanPassword) {
    throw new Error('New owner name, email, and password are required.');
  }
  if (cleanPassword.length < 8) {
    throw new Error('New owner password must be at least 8 characters long.');
  }

  await ensureOwnerRecoveryColumn();
  const pwHash = await hashPassword(cleanPassword);

  const result = await withTransaction(async (client) => {
    const instRes = await client.query(
      'SELECT id, name, code, email, contact_person FROM institutions WHERE id = $1 LIMIT 1',
      [institutionId]
    );
    const existingInst = instRes.rows[0];
    if (!existingInst) {
      return null;
    }

    const conflictRes = await client.query(
      'SELECT id FROM institutions WHERE LOWER(email) = $1 AND id <> $2 LIMIT 1',
      [cleanEmail, institutionId]
    );
    if (conflictRes.rows.length > 0) {
      const err = new Error('Another institution is already using this email address.');
      err.statusCode = 409;
      throw err;
    }

    const deactRes = await client.query(
      'UPDATE institution_admins SET is_active = FALSE WHERE institution_id = $1 AND is_active = TRUE',
      [institutionId]
    );

    const updInstRes = await client.query(
      `UPDATE institutions
       SET email = $1,
           contact_email = $1,
           contact_person = $2,
           password_hash = $3,
           raw_password = $4,
           owner_recovered_at = NOW()
       WHERE id = $5
       RETURNING id, code AS "schoolId", name, email, contact_person AS "ownerName", owner_recovered_at AS "ownerRecoveredAt"`,
      [cleanEmail, cleanName, pwHash, cleanPassword, institutionId]
    );

    const adminUpsert = await client.query(
      `INSERT INTO institution_admins (institution_id, name, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, $4, 'institution_admin', TRUE)
       ON CONFLICT (email) DO UPDATE SET
         institution_id = EXCLUDED.institution_id,
         name = EXCLUDED.name,
         password_hash = EXCLUDED.password_hash,
         is_active = TRUE
       RETURNING id, institution_id, name, email, is_active`,
      [institutionId, cleanName, cleanEmail, pwHash]
    );

    const [learnerCountRes, teacherCountRes] = await Promise.all([
      client.query(
        `SELECT COUNT(*)::int AS cnt FROM users WHERE institution_id = $1 AND role = 'candidate'`,
        [institutionId]
      ).catch(() => ({ rows: [{ cnt: 0 }] })),
      client.query(
        `SELECT COUNT(*)::int AS cnt FROM faculty WHERE institution_id = $1`,
        [institutionId]
      ).catch(() => ({ rows: [{ cnt: 0 }] })),
    ]);

    return {
      formerOwnerEmail: existingInst.email,
      institution: updInstRes.rows[0],
      newOwner: adminUpsert.rows[0],
      deactivatedAdminCount: deactRes.rowCount || 0,
      preservedCounts: {
        learners: learnerCountRes.rows[0]?.cnt || 0,
        teachers: teacherCountRes.rows[0]?.cnt || 0,
      },
    };
  });

  if (result) {
    await delCache(`inst_auth:${institutionId}`).catch(() => {});
  }

  return result;
};
