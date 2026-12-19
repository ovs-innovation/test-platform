import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  withTransaction: async (fn) => fn({ query: (...args) => queryMock(...args) }),
}));

import {
  evaluateSupportSession,
  expireSupportSession,
  validateAndAuditSupportRead,
} from '../../../src/services/supportAccessService.js';

describe('QA 01.02 - Support Session Expiry & Audit Ticket Retention', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('allows read while support session is active and records ticket in audit log', async () => {
    const future = new Date(Date.now() + 20 * 60 * 1000).toISOString();
    queryMock
      .mockResolvedValueOnce({ rows: [] }) // CREATE TABLE IF NOT EXISTS support_sessions
      .mockResolvedValueOnce({ rows: [] }) // CREATE TABLE IF NOT EXISTS support_audit_logs
      .mockResolvedValueOnce({
        rows: [
          {
            id: 11,
            institution_id: 5,
            admin_user_id: 1,
            ticket_id: 'SUP-4041',
            status: 'active',
            expires_at: future,
            revoked_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }); // INSERT audit read_allowed

    const res = await validateAndAuditSupportRead({
      sessionId: 11,
      institutionId: 5,
      path: '/api/admin/support-sessions/11/institution-read',
    });

    expect(res.allowed).toBe(true);
    expect(res.ticketId).toBe('SUP-4041');
    const auditInsert = queryMock.mock.calls.find((c) => String(c[0]).includes('INSERT INTO support_audit_logs'));
    expect(auditInsert[1]).toContain('SUP-4041');
  });

  it('fails the next read after support session expires and retains the ticket in audit log', async () => {
    const expiredAt = new Date(Date.now() - 1000).toISOString();
    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: 11,
            institution_id: 5,
            admin_user_id: 1,
            ticket_id: 'SUP-4041',
            status: 'expired',
            expires_at: expiredAt,
            revoked_at: expiredAt,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }); // INSERT audit session_expired

    const expiredSession = await expireSupportSession(11, { adminUserId: 1, reason: 'Manual expiry' });
    expect(expiredSession.status).toBe('expired');
    expect(expiredSession.ticket_id).toBe('SUP-4041');

    // Next read must fail (403) and audit log must retain SUP-4041
    queryMock
      .mockResolvedValueOnce({
        rows: [expiredSession],
      })
      .mockResolvedValueOnce({ rows: [] }); // INSERT audit read_blocked_expired

    const readRes = await validateAndAuditSupportRead({
      sessionId: 11,
      institutionId: 5,
      path: '/api/admin/support-sessions/11/institution-read',
    });

    expect(readRes.allowed).toBe(false);
    expect(readRes.statusCode).toBe(403);
    expect(readRes.ticketId).toBe('SUP-4041');

    const blockedAuditCall = queryMock.mock.calls[queryMock.mock.calls.length - 1];
    expect(String(blockedAuditCall[0])).toContain('read_blocked_expired');
    expect(blockedAuditCall[1]).toContain('SUP-4041');
  });

  it('evaluateSupportSession marks session inactive when expires_at <= now', () => {
    const now = new Date('2026-12-19T13:20:00.000Z');
    const state = evaluateSupportSession(
      {
        status: 'active',
        expires_at: '2026-12-19T13:19:59.000Z',
        revoked_at: null,
      },
      now
    );
    expect(state.active).toBe(false);
    expect(state.expired).toBe(true);
  });
});
