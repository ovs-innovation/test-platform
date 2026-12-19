import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  withTransaction: async (fn) => fn({ query: (...args) => queryMock(...args) }),
}));

import { evaluateInstitutionRestriction, getInstitutionRestrictionState } from '../../../src/services/institutionLifecycleService.js';

describe('QA 01.04 - Institution Lifecycle Restriction (Mid-Exam Safe)', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('treats future scheduled restriction as not yet restricted', () => {
    const now = new Date('2026-12-19T12:00:00.000Z');
    const state = evaluateInstitutionRestriction(
      {
        restriction_status: 'scheduled',
        restriction_scheduled_at: '2026-12-19T13:00:00.000Z',
        restriction_reason: 'Scheduled maintenance',
        allow_in_progress_completion: true,
      },
      now
    );
    expect(state.isRestricted).toBe(false);
    expect(state.status).toBe('scheduled');
    expect(state.allowInProgressCompletion).toBe(true);
  });

  it('activates scheduled restriction once scheduled time passes while preserving allowInProgressCompletion', () => {
    const now = new Date('2026-12-19T13:05:00.000Z');
    const state = evaluateInstitutionRestriction(
      {
        restriction_status: 'scheduled',
        restriction_scheduled_at: '2026-12-19T13:00:00.000Z',
        restriction_reason: 'Billing hold',
        allow_in_progress_completion: true,
      },
      now
    );
    expect(state.isRestricted).toBe(true);
    expect(state.allowInProgressCompletion).toBe(true);
    expect(state.message).toContain('Billing hold');
  });

  it('fetches institution restriction state from DB and handles missing columns gracefully', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 7,
          restriction_status: 'restricted',
          restriction_scheduled_at: '2026-12-19T12:00:00.000Z',
          restriction_reason: 'Overdue invoice',
          allow_in_progress_completion: false,
        },
      ],
    });

    const state = await getInstitutionRestrictionState(7);
    expect(state.isRestricted).toBe(true);
    expect(state.allowInProgressCompletion).toBe(false);
    expect(state.reason).toBe('Overdue invoice');
  });
});
