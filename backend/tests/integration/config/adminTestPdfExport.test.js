import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

import {
  cleanPdfText,
  resolveExamPattern,
  normalizeQuestionsForPdf,
  generateTestQuestionsPdf,
  generateTestOmrAnswerKeyPdf,
} from '../../../src/services/testPdfExportService.js';
import {
  exportTestQuestionsPdf,
  exportTestOmrPdf,
} from '../../../src/controllers/testAdminController.js';

function invokeDownloadHandler(handler, req) {
  return new Promise((resolve, reject) => {
    const headers = {};
    const res = {
      statusCode: 200,
      setHeader(k, v) {
        headers[String(k).toLowerCase()] = v;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      send(body) {
        resolve({ statusCode: this.statusCode, headers, body });
      },
    };
    handler(req, res, (err) => {
      if (err) reject(err);
    });
  });
}

describe('Admin Test Question Paper & JEE/NEET OMR PDF Export', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('cleanPdfText normalizes LaTeX, HTML tags, and math symbols cleanly', () => {
    const cleaned = cleanPdfText('<p>Calculate $\\frac{1}{2}mv^2$ when $v \\rightarrow 5\\,\\text{m/s}$ and $R = 10\\Omega$.</p>');
    expect(cleaned).not.toContain('<p>');
    expect(cleaned).not.toContain('\\frac');
    expect(cleaned).toContain('(1)/(2)mv^2');
    expect(cleaned).toContain('->');
    expect(cleaned).toContain('ohm');
  });

  it('resolveExamPattern distinguishes JEE (Math/Numerical) vs NEET (Botany/Zoology) and respects explicit format', () => {
    expect(
      resolveExamPattern(
        { test_name: 'Mock Test 1' },
        [{ subject: 'Physics' }, { subject: 'Botany' }],
        'auto'
      )
    ).toBe('NEET');

    expect(
      resolveExamPattern(
        { test_name: 'Mock Test 2' },
        [{ subject: 'Physics' }, { subject: 'Mathematics', question_type: 'numerical', numeric_answer: 42 }],
        'auto'
      )
    ).toBe('JEE');

    expect(resolveExamPattern({ exam_type: 'NEET' }, [], 'jee')).toBe('JEE');
    expect(resolveExamPattern({ exam_type: 'JEE' }, [], 'neet')).toBe('NEET');
  });

  it('generateTestQuestionsPdf produces a valid %PDF document for MCQ, Assertion-Reason, and Numerical questions', async () => {
    const buf = await generateTestQuestionsPdf({
      test: { id: 41, test_name: 'JEE Main Full Mock 01', exam_type: 'JEE', duration_minutes: 180, max_marks: 300 },
      sections: [],
      questions: [
        {
          id: 1,
          subject: 'Physics',
          question_type: 'single_choice',
          question_text: 'A block moves at $2\\,\\text{m/s}$. Find momentum for $m = 3\\,\\text{kg}$.',
          options: ['3 kg m/s', '6 kg m/s', '9 kg m/s', '12 kg m/s'],
          correct_index: 1,
          marks: 4,
          negative_marks: 1,
        },
        {
          id: 2,
          subject: 'Chemistry',
          question_type: 'assertion_reason',
          assertion_text: 'pH of pure water at 298 K is 7.',
          reason_text: 'Kw at 298 K is 10^-14.',
          options: ['Both A and R true and R explains A', 'Both true but R does not explain A', 'A true R false', 'A false R true'],
          correct_index: 0,
          marks: 4,
          negative_marks: 1,
        },
        {
          id: 3,
          subject: 'Mathematics',
          question_type: 'numerical',
          question_text: 'Evaluate $\\int_0^2 3x^2 dx$.',
          options: [],
          numeric_answer: 8,
          marks: 4,
        },
      ],
      examFormat: 'jee',
    });

    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.slice(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(1500);
  });

  it('generateTestOmrAnswerKeyPdf produces valid %PDF buffers in both NEET and JEE OMR formats', async () => {
    const sampleQuestions = [
      { id: 1, subject: 'Physics', question_type: 'mcq', options: ['A', 'B', 'C', 'D'], correct_index: 2, solution: 'Use v = u + at' },
      { id: 2, subject: 'Chemistry', question_type: 'multi_select', options: ['A', 'B', 'C', 'D'], correct_indices: [0, 3], solution: 'Both A and D hold.' },
      { id: 3, subject: 'Mathematics', question_type: 'numerical', options: [], numeric_answer: 12.5, solution: 'Area = 12.5 sq units' },
    ];

    const jeeNorm = normalizeQuestionsForPdf(sampleQuestions, [], { exam_type: 'JEE' }, 'jee');
    expect(jeeNorm.items[0].answerMeta.letters).toEqual(['C']);
    expect(jeeNorm.items[1].answerMeta.letters).toEqual(['A', 'D']);
    expect(jeeNorm.items[2].answerMeta).toMatchObject({ kind: 'numerical', numericValue: '12.5' });

    const jeePdf = await generateTestOmrAnswerKeyPdf({
      test: { id: 52, test_name: 'JEE Main Paper', exam_type: 'JEE' },
      questions: sampleQuestions,
      examFormat: 'jee',
      includeExplanations: true,
    });
    expect(Buffer.isBuffer(jeePdf)).toBe(true);
    expect(jeePdf.slice(0, 5).toString('ascii')).toBe('%PDF-');

    const neetQs = Array.from({ length: 12 }, (_, idx) => ({
      id: idx + 1,
      subject: idx < 3 ? 'Physics' : idx < 6 ? 'Chemistry' : idx < 9 ? 'Botany' : 'Zoology',
      question_type: 'mcq',
      options: ['A', 'B', 'C', 'D'],
      correct_index: idx % 4,
      solution: `Explanation ${idx + 1}`,
    }));
    const neetPdf = await generateTestOmrAnswerKeyPdf({
      test: { id: 53, test_name: 'NEET UG Grand Test', exam_type: 'NEET' },
      questions: neetQs,
      examFormat: 'neet',
      includeExplanations: false,
    });
    expect(Buffer.isBuffer(neetPdf)).toBe(true);
    expect(neetPdf.slice(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('exportTestQuestionsPdf and exportTestOmrPdf controllers send PDF attachments and reject missing tests', async () => {
    queryMock.mockImplementation(async (sql) => {
      const s = String(sql);
      if (/FROM tests/i.test(s)) {
        return {
          rows: [{ id: 101, test_name: 'QA Audit Test Paper JEE 2026', exam_type: 'JEE', duration_minutes: 60, max_marks: 8 }],
          rowCount: 1,
        };
      }
      if (/FROM assessments/i.test(s)) {
        return { rows: [{ id: 101, title: 'QA Audit Test Paper JEE 2026' }], rowCount: 1 };
      }
      if (/FROM assessment_sections/i.test(s)) {
        return { rows: [], rowCount: 0 };
      }
      if (/FROM questions/i.test(s)) {
        return {
          rows: [
            { id: 1, subject: 'Physics', question_type: 'mcq', question_text: 'Sample Q1', options: ['1', '2', '3', '4'], correct_index: 1, marks: 4 },
            { id: 2, subject: 'Mathematics', question_type: 'integer', question_text: 'Sample Q2', options: [], numeric_answer: 5, marks: 4 },
          ],
          rowCount: 2,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const qRes = await invokeDownloadHandler(exportTestQuestionsPdf, {
      params: { id: '101' },
      query: { format: 'jee' },
    });
    expect(qRes.statusCode).toBe(200);
    expect(qRes.headers['content-type']).toBe('application/pdf');
    expect(qRes.headers['content-disposition']).toContain('qa_audit_test_paper_jee_2026_questions.pdf');
    expect(Buffer.isBuffer(qRes.body)).toBe(true);
    expect(qRes.body.slice(0, 5).toString('ascii')).toBe('%PDF-');

    const omrRes = await invokeDownloadHandler(exportTestOmrPdf, {
      params: { id: '101' },
      query: { format: 'jee', solutions: 'true' },
    });
    expect(omrRes.statusCode).toBe(200);
    expect(omrRes.headers['content-type']).toBe('application/pdf');
    expect(omrRes.headers['content-disposition']).toContain('qa_audit_test_paper_jee_2026_jee_omr_answers.pdf');
    expect(omrRes.body.slice(0, 5).toString('ascii')).toBe('%PDF-');

    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    await expect(
      invokeDownloadHandler(exportTestOmrPdf, { params: { id: '999' }, query: {} })
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
