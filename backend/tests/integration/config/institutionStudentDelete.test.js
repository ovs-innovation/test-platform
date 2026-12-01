import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
const invalidateUserAuthCacheMock = vi.fn().mockResolvedValue(true);

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

vi.mock('../../../src/middleware/auth.js', () => ({
  invalidateUserAuthCache: (...args) => invalidateUserAuthCacheMock(...args),
}));

import { deleteInstitutionStudent } from '../../../src/controllers/institutionDashboardController.js';

describe('deleteInstitutionStudent', () => {
  beforeEach(() => {
    queryMock.mockReset();
    invalidateUserAuthCacheMock.mockClear();
  });

  it('deletes candidate scoped to institution, recounts used_licenses, and invalidates auth cache', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 407 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const req = { institution_id: 28, params: { student_id: '407' } };
    const res = { json: vi.fn() };
    const next = vi.fn();

    await deleteInstitutionStudent(req, res, next);
    await new Promise((r) => setTimeout(r, 0));

    expect(next).not.toHaveBeenCalled();
    expect(queryMock).toHaveBeenCalledTimes(2);
    expect(queryMock.mock.calls[0][0]).toContain("DELETE FROM users WHERE id = $1 AND institution_id = $2 AND role = 'candidate'");
    expect(queryMock.mock.calls[0][1]).toEqual([407, 28]);
    expect(queryMock.mock.calls[1][0]).toContain('UPDATE institutions');
    expect(invalidateUserAuthCacheMock).toHaveBeenCalledWith(407);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message: 'Student deleted successfully and licence freed.',
      id: 407,
    });
  });

  it('forwards 404 NotFound error when student does not belong to the institution', async () => {
    queryMock.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const req = { institution_id: 28, params: { student_id: '101' } };
    const res = { json: vi.fn() };
    const next = vi.fn();

    await deleteInstitutionStudent(req, res, next);
    await new Promise((r) => setTimeout(r, 0));

    expect(res.json).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0].statusCode).toBe(404);
  });
});
