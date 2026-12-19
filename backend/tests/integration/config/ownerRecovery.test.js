import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  withTransaction: async (fn) => fn({ query: (...args) => queryMock(...args) }),
}));

vi.mock('../../../src/config/redis.js', () => ({
  delCache: vi.fn().mockResolvedValue(true),
  getCache: vi.fn().mockResolvedValue(null),
  setCache: vi.fn().mockResolvedValue(true),
}));

import { recoverInstitutionOwner } from '../../../src/services/ownerRecoveryService.js';

describe('QA 01.05 - Owner Recovery Without Changing Teacher or Learner IDs', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('deactivates former owner, assigns new owner, and never modifies teacher or learner IDs', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [] }) // ALTER TABLE institutions ADD COLUMN IF NOT EXISTS owner_recovered_at
      .mockResolvedValueOnce({
        rows: [{ id: 9, name: 'Sunrise Academy', code: 'SUN-2026', email: 'old.owner@sunrise.edu', contact_person: 'Old Owner' }],
      })
      .mockResolvedValueOnce({ rows: [] }) // conflict check
      .mockResolvedValueOnce({ rowCount: 1, rows: [] }) // deactivate institution_admins
      .mockResolvedValueOnce({
        rows: [{ id: 9, schoolId: 'SUN-2026', name: 'Sunrise Academy', email: 'new.owner@sunrise.edu', ownerName: 'New Owner', ownerRecoveredAt: '2026-12-19T08:00:00.000Z' }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: 44, institution_id: 9, name: 'New Owner', email: 'new.owner@sunrise.edu', is_active: true }],
      })
      .mockResolvedValueOnce({ rows: [{ cnt: 120 }] }) // preserved learners count
      .mockResolvedValueOnce({ rows: [{ cnt: 15 }] }); // preserved teachers count

    const outcome = await recoverInstitutionOwner({
      institutionId: 9,
      newOwnerName: 'New Owner',
      newOwnerEmail: 'new.owner@sunrise.edu',
      newOwnerPassword: 'NewStrongPassword!99',
    });

    expect(outcome.formerOwnerEmail).toBe('old.owner@sunrise.edu');
    expect(outcome.deactivatedAdminCount).toBe(1);
    expect(outcome.newOwner.email).toBe('new.owner@sunrise.edu');
    expect(outcome.newOwner.is_active).toBe(true);
    expect(outcome.preservedCounts).toEqual({ learners: 120, teachers: 15 });

    // Verify no UPDATE/DELETE was executed on users (learners) or faculty (teachers)
    const sqlCalls = queryMock.mock.calls.map((c) => String(c[0]));
    expect(sqlCalls.some((sql) => /UPDATE\s+users\b|DELETE\s+FROM\s+users\b/i.test(sql))).toBe(false);
    expect(sqlCalls.some((sql) => /UPDATE\s+faculty\b|DELETE\s+FROM\s+faculty\b/i.test(sql))).toBe(false);
    expect(sqlCalls.some((sql) => /UPDATE\s+institution_admins\s+SET\s+is_active\s*=\s*FALSE/i.test(sql))).toBe(true);
  });
});
