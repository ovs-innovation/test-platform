import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  pool: { query: (...args) => queryMock(...args) },
  query: (...args) => queryMock(...args),
  withTransaction: async (fn) => fn({ query: (...args) => queryMock(...args) }),
}));

vi.mock('../../../src/config/redis.js', () => ({
  getCache: vi.fn(async () => null),
  setCache: vi.fn(async () => true),
  delCache: vi.fn(async () => true),
  rememberCache: vi.fn(async (_k, _t, fn) => fn()),
}));

import {
  computeQuestionFingerprint,
  computeBufferSha256,
} from '../../../src/services/pyq/pyqFingerprintService.js';
import {
  matchSubjectInCatalog,
  matchChapterInCatalog,
  validateExtractedQuestionItem,
} from '../../../src/services/pyq/pyqClassificationService.js';
import {
  publishPyqPaper,
  streamPyqPaperPdf,
  getPyqAnalytics,
} from '../../../src/controllers/pyqController.js';

function invokeHandler(handler, reqOverrides = {}) {
  return new Promise((resolve, reject) => {
    const req = { params: {}, query: {}, body: {}, user: { id: 1, role: 'admin' }, ...reqOverrides };
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ statusCode: this.statusCode, body }); },
    };
    Promise.resolve(handler(req, res, (err) => (err ? reject(err) : resolve({ statusCode: res.statusCode })))).catch(reject);
  });
}

describe('NTA PYQ Module — Safety, Classification, Tenant Access & Analytics', () => {
  const sampleCatalog = {
    subjects: [
      { id: 1, name: 'Physics', slug: 'physics' },
      { id: 2, name: 'Chemistry', slug: 'chemistry' },
      { id: 3, name: 'Botany', slug: 'botany' },
      { id: 4, name: 'Mathematics', slug: 'mathematics' },
    ],
    chapters: [
      { id: 10, subject_id: 1, name: 'Electrostatics' },
      { id: 11, subject_id: 1, name: 'Laws of Motion' },
      { id: 20, subject_id: 2, name: 'Chemical Bonding' },
      { id: 30, subject_id: 3, name: 'Cell Biology' },
      { id: 40, subject_id: 4, name: 'Vectors' },
    ],
    topics: [{ id: 100, chapter_id: 10, name: 'Electric Dipole' }],
  };

  beforeEach(() => {
    queryMock.mockReset();
  });

  it('computes deterministic fingerprints invariant to LaTeX/whitespace noise for duplicate prevention', () => {
    const fp1 = computeQuestionFingerprint({
      exam_type: 'JEE',
      question_text: 'Find the force $F = ma$ on a 2 kg block.',
      options: ['10 N', '20 N', '30 N', '40 N'],
    });
    const fp2 = computeQuestionFingerprint({
      exam_type: 'jee',
      question_text: 'Find   the force  F = ma  on a 2 kg block.',
      options: ['10 N', '20 N', '30 N', '40 N'],
    });
    const fp3 = computeQuestionFingerprint({
      exam_type: 'NEET',
      question_text: 'Find the force $F = ma$ on a 2 kg block.',
      options: ['10 N', '20 N', '30 N', '40 N'],
    });

    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fp3);
    expect(computeBufferSha256(Buffer.from('%PDF-1.4 sample'))).toHaveLength(64);
  });

  it('rejects non-existent AI chapter suggestions instead of creating duplicate chapters', () => {
    const subj = matchSubjectInCatalog(sampleCatalog, 'JEE', 'Physics');
    expect(subj?.id).toBe(1);

    const bogusChap = matchChapterInCatalog(sampleCatalog, subj, 'Quantum Teleportation Nonsense', '');
    expect(bogusChap).toBeNull();

    const validChap = matchChapterInCatalog(sampleCatalog, subj, 'Electrostatics', '');
    expect(validChap?.id).toBe(10);
  });

  it('flags answer-key mismatch, unbalanced LaTeX, and missing chapter ID in validation warnings', () => {
    const res = validateExtractedQuestionItem(
      {
        question_type: 'mcq',
        question_text: 'Calculate $E = mc^2 when mass is 1 kg',
        options: ['A', 'B', 'C', 'D'],
        correct_index: 5,
        subject_id: 1,
        chapter_id: null,
        classification_confidence: 0.92,
      },
      sampleCatalog
    );

    expect(res.valid).toBe(false);
    expect(res.needs_manual_review).toBe(true);
    expect(res.warnings.some((w) => w.includes('Unbalanced LaTeX'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('out of range'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('Primary chapter'))).toBe(true);
  });

  it('blocks publishing a PYQ paper while unverified items remain pending', async () => {
    queryMock.mockImplementation(async (sql) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      if (/CREATE TABLE|ALTER TABLE|INSERT INTO schema_migrations/i.test(s)) return { rows: [] };
      if (/FROM pyq_papers WHERE id = \$1/i.test(s)) {
        return { rowCount: 1, rows: [{ id: 5, exam_type: 'NEET', institution_id: null, publish_status: 'draft' }] };
      }
      if (/FROM pyq_extracted_items WHERE paper_id = \$1 AND verification_status = 'pending'/i.test(s)) {
        return { rowCount: 1, rows: [{ cnt: 3 }] };
      }
      return { rowCount: 0, rows: [] };
    });

    await expect(
      invokeHandler(publishPyqPaper, {
        params: { paperId: '5' },
        body: { publish_status: 'published' },
      })
    ).rejects.toThrow(/still unverified/i);
  });

  it('enforces tenant isolation so institution A cannot access institution B PYQ paper', async () => {
    queryMock.mockImplementation(async (sql) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      if (/CREATE TABLE|ALTER TABLE|INSERT INTO schema_migrations/i.test(s)) return { rows: [] };
      if (/FROM pyq_papers WHERE id = \$1/i.test(s)) {
        return { rowCount: 1, rows: [{ id: 9, exam_type: 'JEE', institution_id: 99, publish_status: 'published' }] };
      }
      return { rowCount: 0, rows: [] };
    });

    await expect(
      invokeHandler(streamPyqPaperPdf, {
        params: { paperId: '9' },
        user: { id: 12, role: 'candidate', institution_id: 42 },
      })
    ).rejects.toThrow(/permission/i);
  });

  it('computes PYQ analytics strictly by primary chapter_id without double-counting secondary chapters', async () => {
    queryMock.mockImplementation(async (sql) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      if (/CREATE TABLE|ALTER TABLE|INSERT INTO schema_migrations/i.test(s)) return { rows: [] };
      if (/FROM attempts a/i.test(s)) {
        return {
          rowCount: 1,
          rows: [
            {
              attempt_id: 77,
              assessment_id: 88,
              result_snapshot: {
                questions: [
                  {
                    id: 1,
                    question_type: 'mcq',
                    correct_index: 1,
                    subject_id: 1,
                    chapter_id: 10,
                    secondary_chapter_ids: [11],
                    subject: 'Physics',
                    chapter: 'Electrostatics',
                  },
                  {
                    id: 2,
                    question_type: 'numerical',
                    numeric_answer: 5,
                    subject_id: 1,
                    chapter_id: 11,
                    subject: 'Physics',
                    chapter: 'Laws of Motion',
                  },
                ],
              },
            },
          ],
        };
      }
      if (/FROM answers WHERE attempt_id = \$1/i.test(s)) {
        return {
          rowCount: 2,
          rows: [
            { question_id: 1, selected_index: 1, selected_indices: [], numeric_answer: null },
            { question_id: 2, selected_index: null, selected_indices: [], numeric_answer: 9 },
          ],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    const res = await invokeHandler(getPyqAnalytics, {
      user: { id: 501, role: 'candidate' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.body.subjects).toHaveLength(1);
    expect(res.body.subjects[0].total).toBe(2);
    expect(res.body.subjects[0].accuracy).toBe(50);
    expect(res.body.chapters).toHaveLength(2);
    expect(res.body.weak_chapters.map((c) => c.chapter)).toEqual(['Laws of Motion']);
  });
});
