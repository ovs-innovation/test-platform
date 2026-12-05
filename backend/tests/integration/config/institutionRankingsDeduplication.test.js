import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

import { getInstitutionRankings } from '../../../src/controllers/institutionDashboardController.js';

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

describe('Institution Rankings Deduplication & Aggregation', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('aggregates one row per student without PARTITION BY test_id when All Tests is selected', async () => {
    let capturedSql = '';
    let capturedParams = null;

    queryMock.mockImplementation(async (sql, params) => {
      const s = String(sql);
      if (s.includes('WITH unified_attempts AS')) {
        capturedSql = s;
        capturedParams = params;
        return {
          rowCount: 3,
          rows: [
            { student_id: 1, student_name: 'Anshika Singh', institute_rank: 1, tests_attempted: 2, score: '228.00', max_marks: '400.00', percentage: '57.00', percentile: '100.00', all_india_rank: 1 },
            { student_id: 2, student_name: 'Bhoomika Singh', institute_rank: 2, tests_attempted: 2, score: '211.00', max_marks: '400.00', percentage: '52.75', percentile: '50.00', all_india_rank: 2 },
            { student_id: 3, student_name: 'Navya sharma', institute_rank: 3, tests_attempted: 2, score: '184.00', max_marks: '400.00', percentage: '46.00', percentile: '0.00', all_india_rank: 3 },
          ],
        };
      }
      return {
        rowCount: 2,
        rows: [
          { id: 101, test_name: 'Physics Test 1' },
          { id: 102, test_name: 'Physics Test 2' },
        ],
      };
    });

    const { statusCode, data } = await invokeHandler(getInstitutionRankings, {
      institution_id: 44,
      query: { test_id: 'All', batch_id: 'All' },
    });

    expect(statusCode).toBe(200);
    expect(capturedParams).toEqual([44]);
    expect(capturedSql).toContain('GROUP BY student_id');
    expect(capturedSql).toContain('WITH unified_attempts AS');
    expect(capturedSql).toContain('DENSE_RANK() OVER (ORDER BY percentage DESC, score DESC, submitted_at ASC)');
    expect(capturedSql).not.toMatch(/PARTITION BY COALESCE\(ta\.test_id/);
    expect(capturedSql).not.toMatch(/\ba\.total_marks\b/);
    expect(data.rankings).toHaveLength(3);
    expect(data.evaluated_tests).toHaveLength(2);
    expect(data.summary.ranked_cohort).toBe(3);
  });

  it('filters by specific test_id cleanly and ranks by single-test score', async () => {
    let capturedSql = '';
    let capturedParams = null;

    queryMock.mockImplementation(async (sql, params) => {
      const s = String(sql);
      if (s.includes('WITH unified_attempts AS')) {
        capturedSql = s;
        capturedParams = params;
        return {
          rowCount: 2,
          rows: [
            { student_id: 3, student_name: 'Navya sharma', institute_rank: 1, tests_attempted: 1, score: '176.00', max_marks: '200.00', percentage: '88.00', percentile: '100.00', all_india_rank: 1 },
            { student_id: 1, student_name: 'Anshika Singh', institute_rank: 2, tests_attempted: 1, score: '104.00', max_marks: '200.00', percentage: '52.00', percentile: '0.00', all_india_rank: 2 },
          ],
        };
      }
      return { rowCount: 1, rows: [{ id: 101, test_name: 'Physics Test 1' }] };
    });

    const { statusCode, data } = await invokeHandler(getInstitutionRankings, {
      institution_id: 44,
      query: { test_id: '101', batch_id: 'NEET REPEATER BATCH' },
    });

    expect(statusCode).toBe(200);
    expect(capturedParams).toEqual([44, 'NEET REPEATER BATCH', 101]);
    expect(capturedSql).toContain('AND unified.test_id = $3');
    expect(capturedSql).toContain('DENSE_RANK() OVER (ORDER BY score DESC, percentage DESC, submitted_at ASC)');
    expect(data.rankings[0].institute_rank).toBe(1);
    expect(data.rankings[1].institute_rank).toBe(2);
  });
});
