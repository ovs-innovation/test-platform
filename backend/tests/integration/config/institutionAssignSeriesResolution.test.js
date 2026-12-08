import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

vi.mock('../../../src/middleware/auth.js', () => ({
  invalidateUserAuthCache: vi.fn().mockResolvedValue(true),
}));

import { assignTestSeries, unassignTestSeries } from '../../../src/controllers/institutionDashboardController.js';
import { removeInstitutionPackage } from '../../../src/controllers/adminController.js';

function invokeHandler(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        resolve({ statusCode: this.statusCode, data });
      },
    };
    handler(req, res, (err) => {
      if (err) reject(err);
    });
  });
}

describe('Institution Test Series Assignment ID Resolution', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('resolves exact AIETS NEET RM Test Series even when tp.id collides with Personalised series id', async () => {
    const insertedSeriesAssignments = [];
    const insertedEnrollments = [];
    const deletedCollisionIds = [];

    queryMock.mockImplementation(async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();

      // Step 1a: title -> test_series
      if (/SELECT id FROM test_series WHERE LOWER\(TRIM\(title\)\) = LOWER\(TRIM\(\$1\)\)/i.test(s)) {
        if (/AIETS NEET RM Test Series/i.test(params[0])) {
          return { rows: [{ id: 22 }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      // Step 1a: title -> test_packages
      if (/SELECT id FROM test_packages WHERE LOWER\(TRIM\(package_name\)\) = LOWER\(TRIM\(\$1\)\)/i.test(s)) {
        return { rows: [{ id: 20 }], rowCount: 1 };
      }

      // Step 1c: mismatch guard comparing test_series(id=20) vs test_packages(id=20)
      if (/SELECT ts\.id AS series_id, ts\.title AS series_title, tp\.package_name/i.test(s)) {
        return {
          rows: [
            {
              series_id: 20,
              series_title: 'NEET Class 12 Personalised Test Series',
              package_name: 'AIETS NEET RM Test Series',
            },
          ],
          rowCount: 1,
        };
      }

      // Step 2: authorization check
      if (/SELECT 1 FROM institution_packages ip/i.test(s)) {
        // Authorized ONLY for package_id=20 / series_id=22
        if (Number(params[1]) === 20 && Number(params[2]) === 22) {
          return { rows: [{ '?column?': 1 }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      // Linked tests lookup
      if (/SELECT DISTINCT item\.id FROM/i.test(s)) {
        expect(params[0]).toBe(20); // resolvedPackageId
        expect(params[1]).toBe(22); // resolvedSeriesId
        return { rows: [{ id: 501 }, { id: 502 }, { id: 503 }], rowCount: 3 };
      }

      if (/SELECT id FROM tests WHERE id = ANY/i.test(s)) {
        return { rows: [{ id: 501 }, { id: 502 }, { id: 503 }], rowCount: 3 };
      }

      // Self-heal deletes stale collision series 20
      if (/^DELETE FROM test_series_assignments tsa/i.test(s)) {
        deletedCollisionIds.push(params[0]);
        return { rows: [], rowCount: 1 };
      }
      if (/^DELETE FROM student_enrollments se/i.test(s)) {
        deletedCollisionIds.push(params[1]);
        return { rows: [], rowCount: 1 };
      }

      // Existing assignment check
      if (/SELECT id FROM test_series_assignments WHERE test_series_id = \$1/i.test(s)) {
        return { rows: [], rowCount: 0 };
      }

      if (/INSERT INTO test_series_assignments/i.test(s)) {
        insertedSeriesAssignments.push({ seriesId: params[0], type: params[1], targetId: params[2] });
        return { rows: [{ id: 1 }], rowCount: 1 };
      }

      if (/SELECT title AS name FROM test_series WHERE id = \$1/i.test(s)) {
        return { rows: [{ name: 'AIETS NEET RM Test Series' }], rowCount: 1 };
      }

      if (/SELECT id FROM users WHERE batch_id = \$1/i.test(s)) {
        return { rows: [{ id: 888 }], rowCount: 1 };
      }

      if (/INSERT INTO student_enrollments/i.test(s)) {
        insertedEnrollments.push({ userId: params[0], seriesId: params[1], type: params[2] });
        return { rows: [], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    });

    // Simulate broken legacy frontend passing tp.id=20 as both :test_id and series_id, WITH package_id=20
    const { statusCode, data } = await invokeHandler(assignTestSeries, {
      institution_id: 9,
      params: { id: '9', test_id: '20' },
      body: {
        assign_to: 'batch',
        target_id: 301,
        is_package: true,
        type: 'package',
        package_id: 20,
        series_id: 20,
        package_title: 'AIETS NEET RM Test Series',
      },
    });

    expect(statusCode).toBe(200);
    expect(data.success).toBe(true);
    expect(deletedCollisionIds).toEqual([20, 20]);
    expect(insertedSeriesAssignments).toEqual([{ seriesId: 22, type: 'batch', targetId: 301 }]);
    expect(insertedEnrollments).toEqual([{ userId: 888, seriesId: 22, type: 'institution_batch' }]);
  });

  it('removeInstitutionPackage revokes non-paid institutional assignments and enrollments for that package series', async () => {
    const queries = [];
    queryMock.mockImplementation(async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      queries.push({ s, params });
      if (/SELECT ts\.id AS series_id FROM test_packages tp/i.test(s)) {
        return { rows: [{ series_id: 22 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const { statusCode, data } = await invokeHandler(removeInstitutionPackage, {
      params: { id: '9', packageId: '20' },
    });

    expect(statusCode).toBe(200);
    expect(data.success).toBe(true);
    expect(
      queries.some((q) => /DELETE FROM test_series_assignments/i.test(q.s) && q.params[0] === 22 && q.params[1] === '9')
    ).toBe(true);
    expect(
      queries.some(
        (q) =>
          /DELETE FROM student_enrollments se/i.test(q.s) &&
          /se\.payment_id IS NULL/i.test(q.s) &&
          q.params[0] === '9' &&
          q.params[1] === 22
      )
    ).toBe(true);
  });

  it('unassignTestSeries removes batch-scoped test_series_assignments, test_assignments, and non-paid student_enrollments', async () => {
    const queries = [];
    queryMock.mockImplementation(async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      queries.push({ s, params });

      if (/SELECT id FROM batches WHERE id = \$1 AND institution_id = \$2/i.test(s)) {
        return { rows: [{ id: 301 }], rowCount: 1 };
      }
      if (/SELECT id FROM test_series WHERE LOWER\(TRIM\(title\)\)/i.test(s)) {
        return { rows: [{ id: 22 }], rowCount: 1 };
      }
      if (/SELECT id FROM test_packages WHERE LOWER\(TRIM\(package_name\)\)/i.test(s)) {
        return { rows: [{ id: 20 }], rowCount: 1 };
      }
      if (/SELECT ts\.id AS series_id, ts\.title AS series_title, tp\.package_name/i.test(s)) {
        return { rows: [], rowCount: 0 };
      }
      if (/SELECT 1 FROM institution_packages ip/i.test(s)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (/SELECT DISTINCT item\.id FROM/i.test(s)) {
        return { rows: [{ id: 501 }, { id: 502 }], rowCount: 2 };
      }
      if (/SELECT id FROM tests WHERE id = ANY/i.test(s)) {
        return { rows: [{ id: 501 }, { id: 502 }], rowCount: 2 };
      }
      if (/SELECT id FROM users WHERE batch_id = \$1/i.test(s)) {
        return { rows: [{ id: 888 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const { statusCode, data } = await invokeHandler(unassignTestSeries, {
      institution_id: 9,
      params: { id: '9', test_id: '22' },
      body: {
        assign_to: 'batch',
        target_id: 301,
        is_package: true,
        package_id: 20,
        series_id: 22,
        package_title: 'AIETS NEET RM Test Series',
      },
    });

    expect(statusCode).toBe(200);
    expect(data.success).toBe(true);
    expect(queries.some((q) => /DELETE FROM test_series_assignments/i.test(q.s))).toBe(true);
    expect(queries.some((q) => /DELETE FROM student_enrollments/i.test(q.s) && /payment_id IS NULL/i.test(q.s))).toBe(true);
    expect(queries.some((q) => /DELETE FROM test_assignments/i.test(q.s))).toBe(true);
  });

  it('unassignTestSeries rejects batch that does not belong to the institution', async () => {
    queryMock.mockImplementation(async (sql) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      if (/SELECT id FROM batches WHERE id = \$1 AND institution_id = \$2/i.test(s)) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });

    await expect(
      invokeHandler(unassignTestSeries, {
        institution_id: 9,
        params: { id: '9', test_id: '22' },
        body: {
          assign_to: 'batch',
          target_id: 999,
          is_package: true,
          series_id: 22,
        },
      })
    ).rejects.toMatchObject({ statusCode: 404, message: 'Batch not found in this institution.' });
  });

  it('unassignTestSeries removes whole-institution assignments and preserves paid student enrollments', async () => {
    const queries = [];
    queryMock.mockImplementation(async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      queries.push({ s, params });

      if (/SELECT id FROM test_series WHERE LOWER\(TRIM\(title\)\)/i.test(s)) {
        return { rows: [{ id: 22 }], rowCount: 1 };
      }
      if (/SELECT 1 FROM institution_packages ip/i.test(s)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (/SELECT DISTINCT item\.id FROM/i.test(s)) {
        return { rows: [{ id: 501 }], rowCount: 1 };
      }
      if (/SELECT id FROM tests WHERE id = ANY/i.test(s)) {
        return { rows: [{ id: 501 }], rowCount: 1 };
      }
      if (/SELECT id FROM users WHERE institution_id = \$1 AND role = 'candidate'/i.test(s)) {
        return { rows: [{ id: 888 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const { statusCode, data } = await invokeHandler(unassignTestSeries, {
      institution_id: 9,
      params: { id: '9', test_id: '22' },
      body: {
        assign_to: 'institution',
        target_id: null,
        is_package: true,
        series_id: 22,
        package_title: 'AIETS NEET RM Test Series',
      },
    });

    expect(statusCode).toBe(200);
    expect(data.success).toBe(true);
    expect(queries.some((q) => /DELETE FROM test_series_assignments/i.test(q.s))).toBe(true);
    expect(queries.some((q) => /DELETE FROM student_enrollments/i.test(q.s) && /payment_id IS NULL/i.test(q.s))).toBe(true);
    expect(queries.some((q) => /DELETE FROM test_assignments/i.test(q.s))).toBe(true);
  });
});
