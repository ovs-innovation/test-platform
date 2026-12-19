import { query } from '../config/db.js';

let restrictionColumnsEnsured = false;

export const ensureInstitutionRestrictionColumns = async () => {
  if (restrictionColumnsEnsured) return;
  await query('ALTER TABLE institutions ADD COLUMN IF NOT EXISTS restriction_status VARCHAR(32) DEFAULT \'active\'').catch(() => {});
  await query('ALTER TABLE institutions ADD COLUMN IF NOT EXISTS restriction_scheduled_at TIMESTAMPTZ').catch(() => {});
  await query('ALTER TABLE institutions ADD COLUMN IF NOT EXISTS restriction_reason TEXT').catch(() => {});
  await query('ALTER TABLE institutions ADD COLUMN IF NOT EXISTS allow_in_progress_completion BOOLEAN DEFAULT TRUE').catch(() => {});
  restrictionColumnsEnsured = true;
};

/**
 * Pure evaluator for institution restriction state.
 * - 'restricted' => immediately restricted
 * - 'scheduled' with restriction_scheduled_at <= now => effectively restricted
 * - 'scheduled' with restriction_scheduled_at > now => pending (not yet restricted)
 * - 'active' (or null) => unrestricted
 */
export const evaluateInstitutionRestriction = (row, now = new Date()) => {
  if (!row) {
    return {
      isRestricted: false,
      status: 'active',
      scheduledAt: null,
      reason: null,
      allowInProgressCompletion: true,
      message: null,
    };
  }

  const rawStatus = String(row.restriction_status || 'active').toLowerCase();
  const scheduledAt = row.restriction_scheduled_at ? new Date(row.restriction_scheduled_at) : null;
  const allowInProgressCompletion = row.allow_in_progress_completion !== false;
  const reason = row.restriction_reason || null;

  let isRestricted = false;
  if (rawStatus === 'restricted') {
    isRestricted = true;
  } else if (rawStatus === 'scheduled' && scheduledAt && !Number.isNaN(scheduledAt.getTime())) {
    isRestricted = scheduledAt.getTime() <= now.getTime();
  }

  const message = isRestricted
    ? reason
      ? `Institution access is restricted: ${reason}`
      : 'Your institution access is currently restricted. New exam attempts are paused.'
    : null;

  return {
    isRestricted,
    status: rawStatus,
    scheduledAt: scheduledAt ? scheduledAt.toISOString() : null,
    reason,
    allowInProgressCompletion,
    message,
  };
};

export const getInstitutionRestrictionState = async (institutionId) => {
  if (!institutionId) return evaluateInstitutionRestriction(null);

  const runSelect = () =>
    query(
      `SELECT id,
              COALESCE(restriction_status, 'active') AS restriction_status,
              restriction_scheduled_at,
              restriction_reason,
              COALESCE(allow_in_progress_completion, TRUE) AS allow_in_progress_completion
       FROM institutions
       WHERE id = $1
       LIMIT 1`,
      [institutionId]
    );

  let res;
  try {
    res = await runSelect();
  } catch (err) {
    if (err?.code === '42703') {
      await ensureInstitutionRestrictionColumns();
      res = await runSelect();
    } else {
      throw err;
    }
  }

  return evaluateInstitutionRestriction(res.rows[0] || null);
};
