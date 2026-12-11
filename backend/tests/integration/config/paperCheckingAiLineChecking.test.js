import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { query: (...args) => queryMock(...args), connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

import {
  buildFallbackLineChecks,
  splitMergedMultiQuestionRegions,
} from '../../../src/services/paperChecking/paperCheckingOcrService.js';
import {
  gradeSingleEvaluation,
  summarizeJobGrading,
} from '../../../src/services/paperChecking/paperGradingEngine.js';
import {
  updatePaperCheckingEvaluation,
  confirmPaperCheckingAiMarks,
} from '../../../src/controllers/paperCheckingController.js';
import { buildStudentPaperCheckingReport } from '../../../src/services/paperChecking/paperCheckingReportBuilder.js';
import { generatePaperCheckingReportPdf } from '../../../src/services/paperChecking/paperCheckingPdfReportService.js';

function invokeHandler(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        resolve({ statusCode: this.statusCode, body: data });
      },
    };
    handler(req, res, (err) => {
      if (err) reject(err);
    });
  });
}

describe('AI Teacher Line-by-Line Handwritten Checking & Teacher Review', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('buildFallbackLineChecks parses multi-line handwritten text cleanly', () => {
    const checks = buildFallbackLineChecks('Given: m = 5 kg\nF = m * a\nF = 5 * 4 = 20 N');
    expect(checks).toHaveLength(3);
    expect(checks[0]).toMatchObject({ line_no: 1, student_line: 'Given: m = 5 kg', status: 'note' });
    expect(checks[2]).toMatchObject({ line_no: 3, student_line: 'F = 5 * 4 = 20 N' });
  });

  it('preserves ai_graded step-wise evaluations without requiring an official key and sums ai_graded_count', () => {
    const unkeyedQuestion = {
      id: 10,
      question_number: '1',
      question_type: 'multi_step',
      max_marks: 4,
      key_source: 'ai_teacher',
      key_approved: false,
    };

    const aiRegion = {
      id: 100,
      question_id: 10,
      question_number: '1',
      grading_status: 'ai_graded',
      outcome: 'partial',
      awarded_marks: 3,
      max_marks: 4,
      ocr_confidence: 0.92,
      mapping_status: 'matched',
      step_evaluation: {
        formula: { max_marks: 1, awarded_marks: 1, status: 'met' },
        substitution: { max_marks: 1, awarded_marks: 1, status: 'met' },
        calculation: { max_marks: 1, awarded_marks: 1, status: 'met' },
        final_answer: { max_marks: 1, awarded_marks: 0, status: 'missed' },
      },
    };

    const graded = gradeSingleEvaluation(aiRegion, unkeyedQuestion);
    expect(graded.grading_status).toBe('ai_graded');
    expect(graded.awarded_marks).toBe(3);
    expect(graded.outcome).toBe('partial');

    const summary = summarizeJobGrading([unkeyedQuestion], [aiRegion]);
    expect(summary.ai_graded_count).toBe(1);
    expect(summary.awarded_marks).toBe(3);
    expect(summary.percentage).toBe(75);
    expect(summary.review_complete).toBe(true);
  });

  it('updatePaperCheckingEvaluation persists teacher line-by-line edits and mark overrides', async () => {
    const updatedQueries = [];
    queryMock.mockImplementation(async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      if (s.includes('CREATE TABLE') || s.includes('INSERT INTO schema_migrations') || s.includes('ALTER TABLE')) {
        return { rows: [] };
      }
      if (/FROM paper_checking_jobs WHERE id = \$1 AND institution_id = \$2/i.test(s)) {
        return {
          rowCount: 1,
          rows: [{ id: 55, institution_id: 7, checking_mode: 'ai_teacher', report_status: 'not_generated' }],
        };
      }
      if (/FROM paper_checking_evaluations WHERE id = \$1 AND job_id = \$2/i.test(s)) {
        return {
          rowCount: 1,
          rows: [{
            id: 201,
            job_id: 55,
            question_id: 10,
            question_number: '1',
            extracted_answer_text: 'F = ma\nF = 5 * 4 = 20 N',
            ocr_confidence: 0.91,
            ocr_status: 'high',
            mapping_status: 'matched',
            grading_status: 'ai_graded',
            outcome: 'partial',
            awarded_marks: 3,
            max_marks: 4,
            line_by_line_checks: [
              { line_no: 1, student_line: 'F = ma', status: 'correct', marks_awarded: 2, max_marks: 2 },
              { line_no: 2, student_line: 'F = 5 * 4 = 20 N', status: 'partial', marks_awarded: 1, max_marks: 2 },
            ],
            ai_teacher_summary: 'Formula correct; minor rounding noted.',
          }],
        };
      }
      if (/^UPDATE paper_checking_evaluations SET question_id = \$1/i.test(s)) {
        updatedQueries.push(params);
        return { rowCount: 1, rows: [] };
      }
      if (/FROM paper_checking_questions WHERE job_id = \$1/i.test(s)) {
        return { rowCount: 1, rows: [{ id: 10, question_number: '1', max_marks: 4 }] };
      }
      if (/FROM paper_checking_evaluations WHERE job_id = \$1/i.test(s)) {
        return {
          rowCount: 1,
          rows: [{ id: 201, question_id: 10, grading_status: 'admin_overridden', awarded_marks: 4, max_marks: 4 }],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    const editedLineChecks = [
      { line_no: 1, student_line: 'F = ma', status: 'correct', comment: 'Formula ok', marks_awarded: 2, max_marks: 2 },
      { line_no: 2, student_line: 'F = 5 * 4 = 20 N', status: 'correct', comment: 'Teacher verified full marks', marks_awarded: 2, max_marks: 2 },
    ];

    const res = await invokeHandler(updatePaperCheckingEvaluation, {
      institution_id: 7,
      params: { jobId: '55', evalId: '201' },
      user: { id: 7, role: 'institution_admin' },
      body: {
        awarded_marks: 4,
        line_by_line_checks: editedLineChecks,
        admin_notes: 'Reviewed by Physics faculty — full marks awarded.',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(updatedQueries).toHaveLength(1);
    const savedLineChecksJson = updatedQueries[0][26];
    expect(JSON.parse(savedLineChecksJson)).toEqual(editedLineChecks);
    expect(updatedQueries[0][7]).toBe('admin_overridden');
    expect(updatedQueries[0][9]).toBe(4);
  });

  it('confirmPaperCheckingAiMarks confirms all ai_graded evaluations on the job', async () => {
    const confirmedSqls = [];
    queryMock.mockImplementation(async (sql) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      if (s.includes('CREATE TABLE') || s.includes('INSERT INTO schema_migrations') || s.includes('ALTER TABLE')) {
        return { rows: [] };
      }
      if (/FROM paper_checking_jobs WHERE id = \$1 AND institution_id = \$2/i.test(s)) {
        return { rowCount: 1, rows: [{ id: 55, institution_id: 7, checking_mode: 'ai_teacher' }] };
      }
      if (/UPDATE paper_checking_evaluations SET grading_status = 'admin_overridden'/i.test(s)) {
        confirmedSqls.push(s);
        return { rowCount: 3, rows: [] };
      }
      if (/FROM paper_checking_questions WHERE job_id = \$1/i.test(s)) {
        return { rowCount: 1, rows: [{ id: 10, question_number: '1', max_marks: 4 }] };
      }
      if (/FROM paper_checking_evaluations WHERE job_id = \$1/i.test(s)) {
        return { rowCount: 1, rows: [{ id: 201, question_id: 10, grading_status: 'admin_overridden', awarded_marks: 4, max_marks: 4 }] };
      }
      return { rowCount: 0, rows: [] };
    });

    const res = await invokeHandler(confirmPaperCheckingAiMarks, {
      institution_id: 7,
      params: { jobId: '55' },
      user: { id: 7, role: 'institution_admin' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.body.confirmed_count).toBe(3);
    expect(confirmedSqls).toHaveLength(1);
  });

  it('includes line_by_line_checks in report builder & generated PDF', async () => {
    const questions = [{ id: 1, question_number: '1', question_type: 'multi_step', max_marks: 4, subject: 'Physics' }];
    const evaluations = [{
      id: 1,
      question_id: 1,
      question_number: '1',
      extracted_answer_text: 'F = ma\nF = 20 N',
      grading_status: 'ai_graded',
      outcome: 'correct',
      awarded_marks: 4,
      max_marks: 4,
      mapping_status: 'matched',
      line_by_line_checks: [
        { line_no: 1, student_line: 'F = ma', status: 'correct', comment: 'Correct formula', marks_awarded: 2, max_marks: 2 },
        { line_no: 2, student_line: 'F = 20 N', status: 'correct', comment: 'Right answer & unit', marks_awarded: 2, max_marks: 2 },
      ],
    }];

    const report = buildStudentPaperCheckingReport({
      job: { id: 55, exam_name: 'Unit Test', subject: 'Physics', paper_title: 'Laws of Motion' },
      questions,
      evaluations,
    });

    expect(report.question_breakdown[0].line_by_line_checks).toHaveLength(2);
    const pdfBuf = await generatePaperCheckingReportPdf({
      institution: { name: 'Demo Institute' },
      job: { id: 55, report_status: 'approved', exam_name: 'Unit Test', subject: 'Physics', paper_title: 'Laws of Motion' },
      reportPayload: report,
    });
    expect(pdfBuf.slice(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('splitMergedMultiQuestionRegions splits a merged page block into individual per-question regions', () => {
    const merged = [
      {
        page_id: 1,
        question_number: null,
        sequence_index: 1,
        ocr_confidence: 0.85,
        mapping_status: 'unmapped',
        extracted_answer_text:
          '1. (B) Oxytocin from pituitary.\n2. (A) Double fertilization occurs in angiosperms.\n10. (D) PstI cuts DNA at CTGCAG.',
      },
    ];

    const split = splitMergedMultiQuestionRegions(merged);
    expect(split).toHaveLength(3);
    expect(split.map((r) => r.question_number)).toEqual(['1', '2', '10']);
    expect(split[0].mapping_status).toBe('matched');
    expect(split[2].extracted_answer_text).toContain('PstI cuts DNA');
  });

  it('updatePaperCheckingEvaluation updates max_marks on question remap and clamps awarded_marks to max_marks', async () => {
    const updatedParams = [];
    queryMock.mockImplementation(async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      if (s.includes('CREATE TABLE') || s.includes('INSERT INTO schema_migrations') || s.includes('ALTER TABLE')) {
        return { rows: [] };
      }
      if (/FROM paper_checking_jobs WHERE id = \$1 AND institution_id = \$2/i.test(s)) {
        return { rowCount: 1, rows: [{ id: 55, institution_id: 7, checking_mode: 'ai_teacher' }] };
      }
      if (/FROM paper_checking_evaluations WHERE id = \$1 AND job_id = \$2/i.test(s)) {
        return {
          rowCount: 1,
          rows: [{
            id: 201,
            job_id: 55,
            question_id: 12,
            question_number: '12',
            extracted_answer_text: 'Answer',
            grading_status: 'ai_graded',
            outcome: 'correct',
            awarded_marks: 5,
            max_marks: 5,
          }],
        };
      }
      if (/FROM paper_checking_questions WHERE question_number = \$1 AND job_id = \$2/i.test(s)) {
        return { rowCount: 1, rows: [{ id: 11, question_number: '11', max_marks: 4, negative_marks: 0 }] };
      }
      if (/UPDATE paper_checking_evaluations SET/i.test(s)) {
        updatedParams.push(params);
        return { rowCount: 1, rows: [] };
      }
      if (/FROM paper_checking_questions WHERE job_id = \$1/i.test(s)) {
        return { rowCount: 1, rows: [{ id: 11, question_number: '11', max_marks: 4 }] };
      }
      if (/FROM paper_checking_evaluations WHERE job_id = \$1/i.test(s)) {
        return { rowCount: 1, rows: [{ id: 201, question_id: 11, question_number: '11', grading_status: 'admin_overridden', awarded_marks: 4, max_marks: 4 }] };
      }
      return { rowCount: 0, rows: [] };
    });

    const res = await invokeHandler(updatePaperCheckingEvaluation, {
      institution_id: 7,
      params: { jobId: '55', evalId: '201' },
      body: { question_number: '11', awarded_marks: 5 },
      user: { id: 7, role: 'institution_admin' },
    });

    expect(res.statusCode).toBe(200);
    expect(updatedParams).toHaveLength(1);
    expect(updatedParams[0][0]).toBe(11);
    expect(updatedParams[0][1]).toBe('11');
    expect(updatedParams[0][9]).toBe(4);
    expect(updatedParams[0][10]).toBe(4);
  });
});
