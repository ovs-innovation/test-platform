import { describe, it, expect, vi, beforeEach } from 'vitest';

const clientQueryMock = vi.fn();
const finalizeAttemptMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => clientQueryMock(...args),
  withTransaction: async (fn) => fn({ query: (...args) => clientQueryMock(...args) }),
}));

vi.mock('../../../src/controllers/attemptController.js', () => ({
  finalizeAttempt: (...args) => finalizeAttemptMock(...args),
}));

import { logViolation } from '../../../src/controllers/violationController.js';

function invokeHandler(req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(c) { this.statusCode = c; return this; },
      json(body) { resolve({ statusCode: this.statusCode, body }); return this; },
    };
    logViolation(req, res, reject);
  });
}

describe('Proctoring Violation Burst Deduplication', () => {
  beforeEach(() => {
    clientQueryMock.mockReset();
    finalizeAttemptMock.mockReset();
  });

  it('deduplicates burst violation events within 2 seconds so 1st tab switch does not exhaust max_violations=3', async () => {
    clientQueryMock
      .mockResolvedValueOnce({
        rows: [{ id: 751, candidate_id: 42, assessment_id: 2054, status: 'in_progress', violation_count: 1 }],
      })
      .mockResolvedValueOnce({ rows: [{ max_violations: 3 }] })
      .mockResolvedValueOnce({ rows: [{ created_at: new Date(Date.now() - 100).toISOString() }] });

    const req = { params: { id: '751' }, body: { violation_type: 'tab_switch' }, user: { id: 42 } };
    const { body } = await invokeHandler(req);

    expect(body).toEqual({
      violation_count: 1,
      max_violations: 3,
      autoSubmitted: false,
      deduplicated: true,
    });
    expect(finalizeAttemptMock).not.toHaveBeenCalled();
  });

  it('increments violation_count and auto-submits only when genuine 3rd violation occurs after cooldown', async () => {
    clientQueryMock
      .mockResolvedValueOnce({
        rows: [{ id: 751, candidate_id: 42, assessment_id: 2054, status: 'in_progress', violation_count: 2 }],
      })
      .mockResolvedValueOnce({ rows: [{ max_violations: 3 }] })
      .mockResolvedValueOnce({ rows: [{ created_at: new Date(Date.now() - 5000).toISOString() }] })
      .mockResolvedValueOnce({ rows: [] }) // INSERT INTO violations
      .mockResolvedValueOnce({ rows: [{ violation_count: 3, assessment_id: 2054 }] });

    finalizeAttemptMock.mockResolvedValueOnce({ ok: true });

    const req = { params: { id: '751' }, body: { violation_type: 'tab_switch' }, user: { id: 42 } };
    const { body } = await invokeHandler(req);

    expect(body).toEqual({
      violation_count: 3,
      max_violations: 3,
      autoSubmitted: true,
    });
    expect(finalizeAttemptMock).toHaveBeenCalledWith('751', 'auto_submitted');
  });
});
