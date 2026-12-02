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

import { updateInstitutionQuestionBankAccess } from '../../../src/controllers/adminController.js';
import {
  listInstitutionQuestionBankQuestions,
  createInstitutionTestFromQuestionBank,
} from '../../../src/controllers/institutionDashboardController.js';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('Admin & Institution Question Bank Access Control', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('admin can grant Question Bank access scoped to NEET only', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // ensureInstitutionQbColumns
      .mockResolvedValueOnce({
        rows: [{ id: 12, name: 'Apex Academy', questionBankAccess: true, questionBankExams: ['NEET'] }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // institution_notifications

    const req = { params: { id: '12' }, body: { enabled: true, exams: ['neet', 'INVALID'] } };
    const res = { json: vi.fn() };
    const next = vi.fn();

    await updateInstitutionQuestionBankAccess(req, res, next);
    await flush();

    expect(next).not.toHaveBeenCalled();
    expect(queryMock.mock.calls[1][1]).toEqual([true, JSON.stringify(['NEET']), '12']);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        institution: expect.objectContaining({ id: 12, questionBankAccess: true, questionBankExams: ['NEET'] }),
      })
    );
  });

  it('blocks an institution from browsing Question Bank when access is disabled (403)', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ id: 12, name: 'Apex Academy', question_bank_access: false, question_bank_exams: ['NEET', 'JEE'] }],
      rowCount: 1,
    });

    const req = { institution_id: 12, params: { id: '12' }, query: {} };
    const res = { json: vi.fn() };
    const next = vi.fn();

    await listInstitutionQuestionBankQuestions(req, res, next);
    await flush();

    expect(res.json).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0].statusCode).toBe(403);
  });

  it('blocks an institution from browsing a disallowed exam stream (e.g. JEE when only NEET granted)', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ id: 12, name: 'Apex Academy', question_bank_access: true, question_bank_exams: ['NEET'] }],
      rowCount: 1,
    });

    const req = { institution_id: 12, params: { id: '12' }, query: { exam_type: 'JEE' } };
    const res = { json: vi.fn() };
    const next = vi.fn();

    await listInstitutionQuestionBankQuestions(req, res, next);
    await flush();

    expect(res.json).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0].statusCode).toBe(403);
  });

  it('allows an enabled institution to create a test from Question Bank and assign to a batch', async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [{ id: 12, name: 'Apex Academy', question_bank_access: true, question_bank_exams: ['NEET', 'JEE'] }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 101,
            category: 'Physics',
            exam_type: 'NEET',
            question_type: 'mcq',
            question_text: 'A force of 10 N acts on 2 kg.',
            options: ['5 m/s^2', '2 m/s^2', '10 m/s^2', '20 m/s^2'],
            correct_index: 0,
            marks: 4,
            chapter_name: 'Laws of Motion',
            subject_name: 'Physics',
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [{ id: 5001, title: 'Weekly Physics Test' }], rowCount: 1 }) // INSERT assessments
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // INSERT tests
      .mockResolvedValueOnce({ rows: [{ id: 88 }], rowCount: 1 }) // INSERT assessment_sections
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // INSERT questions
      .mockResolvedValueOnce({ rows: [{ id: 7, batch_name: 'NEET Batch A' }], rowCount: 1 }) // batch ownership check
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // INSERT test_assignments

    const req = {
      institution_id: 12,
      params: { id: '12' },
      user: { id: 'inst_12', role: 'institution_admin' },
      body: {
        title: 'Weekly Physics Test',
        target_exam: 'NEET',
        duration_minutes: 60,
        question_ids: [101],
        assign_to: 'batch',
        batch_ids: [7],
      },
    };
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();

    await createInstitutionTestFromQuestionBank(req, res, next);
    await flush();

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        test: expect.objectContaining({
          id: 5001,
          question_count: 1,
          total_marks: 4,
          assigned_to: 'batch',
          assigned_batches: ['NEET Batch A'],
        }),
      })
    );
  });
});
