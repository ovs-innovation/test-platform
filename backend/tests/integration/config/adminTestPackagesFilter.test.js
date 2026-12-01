import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

vi.mock('../../../src/config/redis.js', () => ({
  delCache: vi.fn().mockResolvedValue(true),
  getCache: vi.fn().mockResolvedValue(null),
  setCache: vi.fn().mockResolvedValue(true),
}));

import { getTestPackages } from '../../../src/controllers/adminController.js';

describe('getTestPackages - Admin Created Test Series Filtering', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('syncs only existing test_series and never seeds hardcoded defaultPkgs', async () => {
    const samplePackages = [
      { id: 21, test_series_id: 5, package_name: 'AIETS NEET-UG One Year(12th) 2027 Test Series', packageName: 'AIETS NEET-UG One Year(12th) 2027 Test Series' },
      { id: 40, test_series_id: 38, package_name: 'Neet Free paper', packageName: 'Neet Free paper' },
    ];

    queryMock
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // INSERT INTO test_packages ... FROM test_series
      .mockResolvedValueOnce({ rows: samplePackages, rowCount: 2 }); // SELECT ... FROM test_series ts JOIN test_packages tp

    const req = {};
    const res = { json: vi.fn() };
    const next = vi.fn();

    await getTestPackages(req, res, next);
    await new Promise((r) => setTimeout(r, 0));

    expect(next).not.toHaveBeenCalled();
    expect(queryMock).toHaveBeenCalledTimes(2);

    const firstSql = queryMock.mock.calls[0][0];
    expect(firstSql).toContain('FROM test_series ts');
    expect(firstSql).not.toContain('NEET-UG 2027 AIETS One-Year Complete Package');

    const secondSql = queryMock.mock.calls[1][0];
    expect(secondSql).toContain('FROM test_series ts');
    expect(secondSql).toContain('JOIN test_packages tp ON LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title))');

    expect(res.json).toHaveBeenCalledWith({
      success: true,
      packages: samplePackages,
    });
  });
});
