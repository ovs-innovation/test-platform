import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

import { getInstitutionAnalytics, getBatchPerformance, getInstitutionStudentAnalytics, listInstitutionInvoices } from '../../../src/controllers/institutionDashboardController.js';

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

  it('returns per-student KPIs, score trend vs batch, subject accuracy with batch avg, and 60%-threshold chapters with strict institute isolation', async () => {
    queryMock.mockImplementationOnce(async () => ({ rowCount: 0, rows: [] }));
    await expect(
      invokeHandler(getInstitutionStudentAnalytics, { institution_id: 15, params: { student_id: '999' } })
    ).rejects.toThrow(/Student not found in this institution/);

    queryMock.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('FROM users u') && s.includes("u.role = 'candidate'") && s.includes('sp.raw_password')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 42,
              name: 'Meher Hegde',
              email: 'meher@example.com',
              roll_number: 'SS-0101',
              batch_id: 8,
              batch_name: 'NEET 2027 Morning',
              target_exam: 'NEET',
              class_level: 'Class 12',
              is_blocked: false,
              created_at: '2026-02-24T08:00:00Z',
            },
          ],
        };
      }
      if (s.includes("'cbt'::text AS source")) {
        return {
          rows: [
            { attempt_id: 1, test_id: 101, test_name: 'Mock 1', score: 300, max_marks: 720, percentage: 41.7, submitted_at: '2026-10-01T10:00:00Z', source: 'cbt' },
            { attempt_id: 2, test_id: 102, test_name: 'Mock 2', score: 324, max_marks: 720, percentage: 45.0, submitted_at: '2026-10-15T10:00:00Z', source: 'cbt' },
            { attempt_id: 3, test_id: 103, test_name: 'Mock 3', score: 348, max_marks: 720, percentage: 48.3, submitted_at: '2026-10-29T10:00:00Z', source: 'cbt' },
          ],
        };
      }
      if (s.includes('FROM test_assignments ta')) {
        return { rows: [{ test_id: 101 }, { test_id: 102 }, { test_id: 103 }] };
      }
      if (s.includes('inst_rank::int')) {
        return { rows: [{ inst_rank: 18, inst_total: 40, batch_rank: 12, batch_total: 20 }] };
      }
      if (s.includes('AS batch_average') && s.includes('GROUP BY test_id')) {
        return {
          rows: [
            { test_id: 101, test_name: 'Mock 1', test_date: '2026-10-01', batch_average: 55.0 },
            { test_id: 103, test_name: 'Mock 3', test_date: '2026-10-29', batch_average: 62.0 },
          ],
        };
      }
      if (s.includes('AS overall_accuracy') && s.includes('GROUP BY subject')) {
        return { rows: [{ subject: 'Physics', total_questions: 30, attempted_count: 25, correct_count: 10, overall_accuracy: 40.0, recent_accuracy: 40.0 }] };
      }
      if (s.includes('AS batch_average') && s.includes('GROUP BY subject')) {
        return { rows: [{ subject: 'Physics', batch_average: 58.0 }] };
      }
      if (s.includes('GROUP BY chapter, subject')) {
        return {
          rows: [
            { chapter: 'Current Electricity', subject: 'Physics', total_questions: 10, attempted_count: 8, correct_count: 1, accuracy_rate: 12.5 },
            { chapter: 'Cell Biology', subject: 'Biology', total_questions: 15, attempted_count: 15, correct_count: 10, accuracy_rate: 66.7 },
          ],
        };
      }
      return { rows: [] };
    });

    const { statusCode, data } = await invokeHandler(getInstitutionStudentAnalytics, {
      institution_id: 15,
      params: { student_id: '42' },
    });

    expect(statusCode).toBe(200);
    expect(data.student.name).toBe('Meher Hegde');
    expect(data.summary.avg_last_3).toBe(45);
    expect(data.summary.rank_in_batch).toBe(12);
    expect(data.summary.batch_size).toBe(20);
    expect(data.summary.tests_attempted).toBe(3);
    expect(data.subject_accuracy[0]).toMatchObject({ subject: 'Physics', student_accuracy: 40, batch_average: 58 });
    expect(data.chapters.needs_revision[0].chapter).toBe('Current Electricity');
    expect(data.chapters.strongest[0].chapter).toBe('Cell Biology');
  });

  it('returns dynamic subscription summary, batch seat usage, pending licence requests, and invoices', async () => {
    queryMock.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('FROM institution_invoices')) {
        return {
          rows: [{ id: 10, invoice_number: 'INV-2026-0091', package_name: 'AIETS Institutional', total_amount: '120000.00', payment_status: 'Paid', payment_date: '2026-04-02T10:00:00Z' }],
        };
      }
      if (s.includes('FROM institutions WHERE id = $1')) {
        return { rows: [{ id: 15, name: 'SS Classes', total_licenses: 140, used_licenses: 110 }] };
      }
      if (s.includes('COUNT(*)::int AS cnt FROM users')) {
        return { rows: [{ cnt: 110 }] };
      }
      if (s.includes('FROM institution_packages ip')) {
        return { rows: [{ package_name: 'AIETS Institutional', purchased_at: '2026-04-02T10:00:00Z', valid_until: '2027-03-31T00:00:00Z' }] };
      }
      if (s.includes('AS enrolled_count')) {
        return {
          rows: [
            { batch_id: 1, batch_name: 'NEET 2027 Morning', max_capacity: 40, enrolled_count: 35 },
            { batch_id: 2, batch_name: 'NEET Repeater', max_capacity: 35, enrolled_count: 28 },
          ],
        };
      }
      if (s.includes('FROM b2b_enquiries be')) {
        return { rows: [{ id: 7, reference_code: 'LIC-REQ-123', interested_package: 'Licence Request for 25 Seats', status: 'Licence Request' }] };
      }
      return { rows: [] };
    });

    const { statusCode, data } = await invokeHandler(listInstitutionInvoices, {
      institution_id: 15,
      params: { id: '15' },
    });

    expect(statusCode).toBe(200);
    expect(data.subscription.package_name).toBe('AIETS Institutional');
    expect(data.subscription.used_licenses).toBe(110);
    expect(data.subscription.total_licenses).toBe(140);
    expect(data.subscription.available_licenses).toBe(30);
    expect(data.subscription.payment_status).toBe('Paid');
    expect(data.batch_seat_usage).toHaveLength(2);
    expect(data.pending_requests).toHaveLength(1);
    expect(data.invoices).toHaveLength(1);
  });
});
