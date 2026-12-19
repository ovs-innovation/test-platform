import { query } from '../config/db.js';

let supportTablesEnsured = false;

export const ensureSupportAccessTables = async () => {
  if (supportTablesEnsured) return;
  await query(`
    CREATE TABLE IF NOT EXISTS support_sessions (
      id SERIAL PRIMARY KEY,
      institution_id INTEGER NOT NULL,
      admin_user_id INTEGER NOT NULL,
      admin_email TEXT,
      ticket_id VARCHAR(120) NOT NULL,
      reason TEXT,
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      status VARCHAR(24) NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `).catch(() => {});

  await query(`
    CREATE TABLE IF NOT EXISTS support_audit_logs (
      id SERIAL PRIMARY KEY,
      session_id INTEGER REFERENCES support_sessions(id) ON DELETE SET NULL,
      institution_id INTEGER NOT NULL,
      admin_user_id INTEGER NOT NULL,
      ticket_id VARCHAR(120) NOT NULL,
      action VARCHAR(80) NOT NULL,
      path TEXT,
      details JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `).catch(() => {});

  supportTablesEnsured = true;
};

export const evaluateSupportSession = (sessionRow, now = new Date()) => {
  if (!sessionRow) {
    return { active: false, expired: true, revoked: false, reason: 'Support session not found.' };
  }
  const status = String(sessionRow.status || 'active').toLowerCase();
  const revoked = status === 'revoked' || Boolean(sessionRow.revoked_at && status !== 'expired');
  const expiresAt = sessionRow.expires_at ? new Date(sessionRow.expires_at) : null;
  const expiredByTime = Boolean(expiresAt && !Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() <= now.getTime());
  const expired = status === 'expired' || expiredByTime;

  if (revoked || expired) {
    return {
      active: false,
      expired,
      revoked,
      reason: revoked ? 'Support session has been revoked.' : 'Support session has expired.',
    };
  }

  return { active: true, expired: false, revoked: false, reason: null };
};

export const startSupportSession = async ({
  institutionId,
  adminUserId,
  adminEmail = null,
  ticketId,
  durationMinutes = 30,
  reason = null,
}) => {
  await ensureSupportAccessTables();
  const cleanTicket = String(ticketId || '').trim();
  if (!cleanTicket) {
    throw new Error('ticketId is required to start a support session.');
  }
  const mins = Math.max(1, Math.min(480, Number(durationMinutes) || 30));

  const res = await query(
    `INSERT INTO support_sessions (institution_id, admin_user_id, admin_email, ticket_id, reason, expires_at, status)
     VALUES ($1, $2, $3, $4, $5, NOW() + ($6 || ' minutes')::interval, 'active')
     RETURNING *`,
    [institutionId, adminUserId, adminEmail, cleanTicket, reason, String(mins)]
  );
  const session = res.rows[0];

  await query(
    `INSERT INTO support_audit_logs (session_id, institution_id, admin_user_id, ticket_id, action, details)
     VALUES ($1, $2, $3, $4, 'session_started', $5::jsonb)`,
    [session.id, institutionId, adminUserId, cleanTicket, JSON.stringify({ durationMinutes: mins, reason })]
  );

  return session;
};

export const expireSupportSession = async (sessionId, { adminUserId, reason = 'Manual expiry' } = {}) => {
  await ensureSupportAccessTables();
  const res = await query(
    `UPDATE support_sessions
     SET status = 'expired',
         expires_at = LEAST(expires_at, NOW()),
         revoked_at = COALESCE(revoked_at, NOW())
     WHERE id = $1
     RETURNING *`,
    [sessionId]
  );
  const session = res.rows[0];
  if (!session) return null;

  await query(
    `INSERT INTO support_audit_logs (session_id, institution_id, admin_user_id, ticket_id, action, details)
     VALUES ($1, $2, $3, $4, 'session_expired', $5::jsonb)`,
    [session.id, session.institution_id, adminUserId || session.admin_user_id, session.ticket_id, JSON.stringify({ reason })]
  );

  return session;
};

export const validateAndAuditSupportRead = async ({ sessionId, institutionId = null, path = '' }) => {
  await ensureSupportAccessTables();
  const res = await query('SELECT * FROM support_sessions WHERE id = $1 LIMIT 1', [sessionId]);
  const session = res.rows[0] || null;
  const state = evaluateSupportSession(session);

  if (!session) {
    return { allowed: false, statusCode: 404, message: 'Support session not found.', ticketId: null };
  }

  if (institutionId && Number(session.institution_id) !== Number(institutionId)) {
    return {
      allowed: false,
      statusCode: 403,
      message: 'Support session does not match this institution.',
      ticketId: session.ticket_id,
    };
  }

  if (!state.active) {
    if (session.status === 'active') {
      await query(`UPDATE support_sessions SET status = 'expired' WHERE id = $1`, [session.id]).catch(() => {});
    }
    await query(
      `INSERT INTO support_audit_logs (session_id, institution_id, admin_user_id, ticket_id, action, path, details)
       VALUES ($1, $2, $3, $4, 'read_blocked_expired', $5, $6::jsonb)`,
      [
        session.id,
        session.institution_id,
        session.admin_user_id,
        session.ticket_id,
        path,
        JSON.stringify({ reason: state.reason }),
      ]
    );
    return {
      allowed: false,
      statusCode: 403,
      message: state.reason || 'Support session expired.',
      ticketId: session.ticket_id,
    };
  }

  await query(
    `INSERT INTO support_audit_logs (session_id, institution_id, admin_user_id, ticket_id, action, path, details)
     VALUES ($1, $2, $3, $4, 'read_allowed', $5, '{}'::jsonb)`,
    [session.id, session.institution_id, session.admin_user_id, session.ticket_id, path]
  );

  return { allowed: true, statusCode: 200, session, ticketId: session.ticket_id };
};

export const listSupportSessionsAndAudit = async ({ institutionId = null } = {}) => {
  await ensureSupportAccessTables();
  const params = institutionId ? [institutionId] : [];
  const whereClause = institutionId ? 'WHERE institution_id = $1' : '';

  const [sessionsRes, auditRes] = await Promise.all([
    query(`SELECT * FROM support_sessions ${whereClause} ORDER BY id DESC LIMIT 25`, params),
    query(`SELECT * FROM support_audit_logs ${whereClause} ORDER BY id DESC LIMIT 50`, params),
  ]);

  return {
    sessions: sessionsRes.rows,
    auditLogs: auditRes.rows,
  };
};
