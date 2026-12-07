import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

import { getInstitutionAnalytics, getBatchPerformance } from '../../../src/controllers/institutionDashboardController.js';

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

describe('Institution Analytics Controller', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('returns enriched subject, chapter, batch participation, and My Papers analytics', async () => {
    queryMock.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('total_test_attempts')) {
        return {
          rows: [{ average_score: 68.5, highest_score: 94.0, active_students: 24, total_test_attempts: 60 }],
        };
      }
      if (s.includes('AS total_students') && !s.includes('FROM batches')) {
        return { rows: [{ total_students: 30 }] };
      }
      if (s.includes('FROM batches b') && s.includes('target_exam')) {
        return {
          rows: [
            {
              batch_id: 101,
              batch_name: 'NEET 2027 Morning',
              target_exam: 'NEET',
              total_students: 20,
              active_students: 18,
              avg_score: 72.4,
              highest_score: 94.0,
            },
            {
              batch_id: 102,
              batch_name: 'JEE 2027 Evening',
              target_exam: 'JEE',
              total_students: 10,
              active_students: 6,
              avg_score: 61.0,
              highest_score: 82.0,
            },
          ],
        };
      }
      if (s.includes('FROM scored_questions')) {
        return {
          rows: [
            { subject: 'Biology', tests_count: 3, total_questions: 90, attempted_count: 80, correct_count: 64, accuracy_rate: 80.0, avg_score: 75.5 },
            { subject: 'Physics', tests_count: 3, total_questions: 45, attempted_count: 40, correct_count: 18, accuracy_rate: 45.0, avg_score: 40.2 },
          ],
        };
      }
      if (s.includes('FROM normalized_chapters')) {
        return {
          rows: [
            { chapter: 'Rotational Motion', subject: 'Physics', attempted_count: 25, correct_count: 9, accuracy_rate: 36.0 },
            { chapter: 'Genetics', subject: 'Biology', attempted_count: 30, correct_count: 24, accuracy_rate: 80.0 },
          ],
        };
      }
      if (s.includes('FROM assessments a') && s.includes('question_paper_url')) {
        return {
          rows: [
            {
              id: 501,
              title: 'Sunday Minor Test 5',
              test_type: 'Custom Test',
              is_published: true,
              question_paper_url: null,
              question_count: 45,
              batch_names: 'NEET 2027 Morning',
              expected_students: 20,
              submitted_count: 18,
              avg_score: 74.2,
            },
            {
              id: 502,
              title: 'Half Yearly Revision Paper',
              test_type: 'PDF Paper',
              is_published: true,
              question_paper_url: '/uploads/half-yearly.pdf',
              question_count: 0,
              batch_names: 'JEE 2027 Evening',
              expected_students: 10,
              submitted_count: 0,
              avg_score: 0,
            },
          ],
        };
      }
      if (s.includes('FROM student_summary')) {
        return {
          rows: [
            { student_id: 1, name: 'Aarav', roll_number: 'SS-01', batch_id: 101, batch_name: 'NEET 2027 Morning', attempt_count: 6, last3_avg: 78, prev3_avg: 65, score_change: 13 },
            { student_id: 2, name: 'Kabir', roll_number: 'SS-02', batch_id: 102, batch_name: 'JEE 2027 Evening', attempt_count: 6, last3_avg: 40, prev3_avg: 52, score_change: -12 },
          ],
        };
      }
      return { rows: [] };
    });

    const { statusCode, data } = await invokeHandler(getInstitutionAnalytics, {
      institution_id: 15,
      query: { test_id: 'All', batch_id: 'All' },
    });

    expect(statusCode).toBe(200);
    expect(data.success).toBe(true);
    expect(data.analytics.participation_rate).toBe(80);
    expect(data.analytics.chapter_performance).toHaveLength(2);
    expect(data.analytics.chapter_performance[0].chapter).toBe('Rotational Motion');
    expect(data.analytics.batch_performance[0].target_exam).toBe('NEET');
    expect(data.analytics.batch_performance[0].participation_rate).toBe(90);
    expect(data.analytics.batch_performance[1].participation_rate).toBe(60);
    expect(data.analytics.paper_results).toHaveLength(2);
    expect(data.analytics.paper_results[0]).toMatchObject({ id: 501, is_pdf_only: false, avg_score: 74.2 });
    expect(data.analytics.paper_results[1]).toMatchObject({ id: 502, is_pdf_only: true, avg_score: null });
  });

  it('returns batch trend, subject accuracy, and unified attempt stats from getBatchPerformance', async () => {
    queryMock.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('FROM batches WHERE id = $1')) {
        return { rows: [{ id: 8, batch_name: 'new batch', target_exam: 'NEET', max_capacity: 50 }] };
      }
      if (s.includes('AS tests_attempted') && s.includes('AS active_students')) {
        return {
          rows: [{ total_students: 2, active_students: 2, tests_attempted: 3, total_attempts: 6, average_score: 71.5, highest_score: 88.0 }],
        };
      }
      if (s.includes('FROM users u') && s.includes('AS score_change')) {
        return {
          rows: [
            { student_id: 1, student_name: 'Reyansh Pandey', roll_number: '7', attempts_count: 3, average_score: 76, highest_score: 88, score_change: 12 },
            { student_id: 2, student_name: 'Saurabh Dhami', roll_number: '18', attempts_count: 3, average_score: 67, highest_score: 74, score_change: -4 },
          ],
        };
      }
      if (s.includes('GROUP BY test_name, test_date')) {
        return {
          rows: [
            { test_name: 'NEET Unit Test 1', test_date: '2026-11-20', avg_score: 65, attempts_count: 2 },
            { test_name: 'NEET Unit Test 2', test_date: '2026-11-27', avg_score: 78, attempts_count: 2 },
          ],
        };
      }
      if (s.includes('FROM normalized') && s.includes('GROUP BY subject')) {
        return {
          rows: [{ subject: 'Biology', attempted_count: 40, correct_count: 32, accuracy_rate: 80.0 }],
        };
      }
      return { rows: [] };
    });

    const { statusCode, data } = await invokeHandler(getBatchPerformance, {
      institution_id: 15,
      params: { batch_id: '8' },
    });

    expect(statusCode).toBe(200);
    expect(data.performance.total_students).toBe(2);
    expect(data.performance.participation_rate).toBe(100);
    expect(data.performance.improving_count).toBe(1);
    expect(data.performance.followup_count).toBe(0);
    expect(data.performance.score_change).toBe(4);
    expect(data.performance.test_trend).toHaveLength(2);
    expect(data.performance.subject_performance[0]).toMatchObject({ subject: 'Biology', accuracy_rate: 80 });
  });
});
