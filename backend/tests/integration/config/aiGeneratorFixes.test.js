import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';

const queryMock = vi.fn();
const generateStructuredMock = vi.fn();
const generateDiagramMock = vi.fn();
const invalidateAllCachesMock = vi.fn().mockResolvedValue(undefined);
const validateDraftMock = vi.fn().mockResolvedValue({ status: 'approved', score: 92 });

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { query: (...args) => queryMock(...args), connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: (...args) => queryMock(...args) })),
}));

vi.mock('../../../src/config/redis.js', () => ({
  isRedisConnected: false,
  redisClient: null,
  getCache: vi.fn().mockResolvedValue(null),
  setCache: vi.fn().mockResolvedValue(null),
  delCache: vi.fn().mockResolvedValue(null),
  rememberCache: vi.fn(),
}));

vi.mock('../../../src/services/questionPersistenceService.js', () => ({
  invalidateAllQuestionCaches: (...args) => invalidateAllCachesMock(...args),
  bumpQuestionBankCacheVersion: vi.fn().mockResolvedValue(26),
  getQuestionBankCacheVersion: vi.fn().mockResolvedValue(26),
}));

vi.mock('../../../src/services/ai/aiProvider.js', () => ({
  aiProvider: {
    generateStructured: (...args) => generateStructuredMock(...args),
  },
}));

vi.mock('../../../src/services/ai/diagram/diagramAssetService.js', () => ({
  diagramAssetService: {
    generateDiagram: (...args) => generateDiagramMock(...args),
  },
}));

vi.mock('../../../src/services/ai/validation/index.js', () => ({
  AiQuestionValidationEngine: {
    validateDraft: (...args) => validateDraftMock(...args),
    validateBatch: vi.fn(async (questions = []) => ({
      total: questions.length,
      passedCount: questions.length,
      results: questions.map(() => ({
        status: 'validation_passed',
        score: 92,
        requiresManualReview: false,
        manualReviewReasons: [],
        errors: [],
        warnings: [],
        isDuplicate: false,
        similarityScore: 0,
        normalizedSignature: 'sig_1',
      })),
    })),
    validateQuestion: vi.fn().mockResolvedValue({ status: 'validation_passed', score: 92, report: {} }),
  },
  QUESTION_STATUSES: {
    VALIDATION_PASSED: 'validation_passed',
    VALIDATION_PENDING: 'validation_pending',
    REJECTED: 'rejected',
  },
}));

import { approveDraftToQuestionBank } from '../../../src/services/ai/aiDraftService.js';
import { AiJobManager } from '../../../src/services/ai/aiJobManager.js';
import { uploadReferencePdf } from '../../../src/controllers/aiQuestionAdminController.js';
import { tempUploadDir } from '../../../src/middleware/pdfUpload.js';

function makePdfBuffer(text) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument();
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.fontSize(12).text(text);
    doc.end();
  });
}

describe('AI Question Generator Pipeline Fixes & Integration Verification', () => {
  const cleanupPaths = [];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    for (const p of cleanupPaths.splice(0, cleanupPaths.length)) {
      try {
        if (fs.existsSync(p)) await fs.promises.unlink(p);
      } catch (_) {}
    }
  });

  it('matches NEET/JEE multi-exam subjects, sets status=normal, and bumps shared cache version on approval', async () => {
    let insertedParams = null;

    queryMock.mockImplementation(async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      if (/CREATE TABLE IF NOT EXISTS ai_generation_drafts/i.test(s)) return { rows: [], rowCount: 0 };
      if (/SELECT \* FROM ai_draft_questions WHERE draft_id = \$1/i.test(s)) {
        return {
          rows: [
            {
              id: 501,
              draft_id: 77,
              batch_id: 'batch_77',
              question_number: 1,
              question_type: 'mcq',
              subject: 'Physics',
              chapter: 'Laws of Motion',
              topic: 'Newton Second Law',
              difficulty: 'Medium',
              question_text: 'A 2 kg block accelerates at 3 m/s^2. Net force is:',
              options: JSON.stringify(['2 N', '4 N', '6 N', '8 N']),
              correct_index: 2,
              correct_indices: JSON.stringify([2]),
              numeric_answer: null,
              numerical_tolerance: 0,
              solution: 'F = m * a = 2 * 3 = 6 N.',
              marks: 4,
              image_url: '/uploads/diagrams/diag_501.svg',
              solution_image_url: '/uploads/diagrams/sol_501.svg',
              validation_score: 95,
              diagram_type: 'svg_programmatic',
            },
          ],
          rowCount: 1,
        };
      }
      if (/SELECT exam_type, subject, chapter FROM ai_generation_drafts/i.test(s)) {
        return { rows: [{ exam_type: 'NEET', subject: 'Physics', chapter: 'Laws of Motion' }], rowCount: 1 };
      }
      if (/FROM subjects WHERE LOWER\(name\) = LOWER\(\$1\)/i.test(s)) {
        return { rows: [{ id: 1 }], rowCount: 1 };
      }
      if (/FROM chapters WHERE subject_id = \$1/i.test(s)) {
        return { rows: [{ id: 25 }], rowCount: 1 };
      }
      if (/^INSERT INTO question_bank/i.test(s)) {
        insertedParams = params;
        expect(s).toContain("'normal'");
        expect(s).toContain('solution_image_url');
        return { rows: [{ id: 9001 }], rowCount: 1 };
      }
      if (/SELECT COUNT\(\*\)::int AS pending FROM ai_draft_questions/i.test(s)) {
        return { rows: [{ pending: 0 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const result = await approveDraftToQuestionBank(77, null, 12);

    expect(result.count).toBe(1);
    expect(result.insertedIds).toEqual([9001]);
    expect(insertedParams[2]).toBe(1); // subject_id resolved even for 'NEET / JEE'
    expect(insertedParams[4]).toBe(25); // chapter_id resolved
    expect(insertedParams[20]).toBe('/uploads/diagrams/sol_501.svg');
    expect(invalidateAllCachesMock).toHaveBeenCalledWith({ categories: ['Physics'] });
  });

  it('calls diagramAssetService.generateDiagram and auto-approves to Question Bank when target_destination=bank', async () => {
    const updatedJobStages = [];

    generateStructuredMock.mockResolvedValueOnce({
      data: {
        questions: [
          {
            question_type: 'mcq',
            question_text: 'Calculate equivalent resistance across AB.',
            options: ['2 Ω', '4 Ω', '6 Ω', '8 Ω'],
            correct_index: 1,
            solution: 'Parallel + series reduction gives 4 Ω.',
            topic: 'Current Electricity',
            has_diagram: true,
            diagram_type: 'svg_programmatic',
            diagram_description: 'Wheatstone bridge circuit A B',
          },
        ],
      },
      usage: { promptTokens: 120, completionTokens: 180, estimatedCostUsd: 0.001 },
    });

    generateDiagramMock.mockResolvedValueOnce({
      asset_id: 'diag_test_1',
      svg_content: '<svg><circle /></svg>',
      image_url: '/uploads/diagrams/diag_test_1.svg',
    });

    let draftApprovedToBank = false;

    queryMock.mockImplementation(async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      if (/^SELECT \* FROM ai_generation_jobs WHERE job_id = \$1/i.test(s)) {
        return {
          rows: [
            {
              job_id: 'genjob_1',
              job_type: 'question_generation',
              draft_id: 88,
              total_questions_requested: 1,
              total_questions_generated: 0,
              total_questions_failed: 0,
              completed_batches: 0,
              failed_batches: 0,
              created_by: 42,
              status: 'processing',
              input_payload: {
                exam_type: 'NEET',
                class_level: '12',
                subject: 'Physics',
                chapters: ['Current Electricity'],
                diagram_req: 'Required',
                target_destination: 'bank',
              },
              batch_manifest: [
                { batch_index: 0, status: 'pending', question_count: 1, attempt_count: 0 },
              ],
              token_usage: {},
              cost_tracking: {},
            },
          ],
          rowCount: 1,
        };
      }
      if (/INSERT INTO ai_draft_questions/i.test(s)) {
        return {
          rows: [
            {
              id: 601,
              subject: 'Physics',
              chapter: 'Current Electricity',
              topic: 'Current Electricity',
              question_text: 'Calculate equivalent resistance across AB.',
              has_diagram: true,
              diagram_type: 'svg_programmatic',
              diagram_description: 'Wheatstone bridge circuit A B',
              diagram_svg: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (/SELECT \* FROM ai_draft_questions WHERE draft_id = \$1/i.test(s)) {
        return {
          rows: [
            {
              id: 601,
              draft_id: 88,
              batch_id: 'genjob_1',
              question_number: 1,
              question_type: 'mcq',
              subject: 'Physics',
              chapter: 'Current Electricity',
              topic: 'Current Electricity',
              question_text: 'Calculate equivalent resistance across AB.',
              options: JSON.stringify(['2 Ω', '4 Ω', '6 Ω', '8 Ω']),
              correct_index: 1,
              solution: 'Parallel + series reduction gives 4 Ω.',
              image_url: '/uploads/diagrams/diag_test_1.svg',
              validation_score: 95,
              diagram_type: 'svg_programmatic',
            },
          ],
          rowCount: 1,
        };
      }
      if (/^INSERT INTO question_bank/i.test(s)) {
        draftApprovedToBank = true;
        return { rows: [{ id: 9002 }], rowCount: 1 };
      }
      if (/UPDATE ai_generation_jobs SET status = \$1, current_stage = \$2, progress_percent = 100/i.test(s)) {
        updatedJobStages.push({ status: params[0], stage: params[1] });
      }
      return { rows: [{ passed: 1, needs_review: 0, rejected: 0, avg_score: 95 }], rowCount: 1 };
    });

    await AiJobManager.executeQuestionJob('genjob_1');

    expect(generateDiagramMock).toHaveBeenCalledTimes(1);
    expect(draftApprovedToBank).toBe(true);
    expect(updatedJobStages.some((u) => u.stage.includes('published directly to Question Bank'))).toBe(true);
  });

  it('extracts reference PDF text context via uploadReferencePdf and cleans up temp disk files', async () => {
    const tempPdfPath = path.join(tempUploadDir, `ai_ref_test_${Date.now()}.pdf`);
    const buf = await makePdfBuffer('NCERT Chapter 4: Chemical Kinetics. Rate constant depends on temperature via Arrhenius equation.');
    await fs.promises.writeFile(tempPdfPath, buf);

    const response = await new Promise((resolve, reject) => {
      const req = {
        files: {
          file: [{ path: tempPdfPath, originalname: 'kinetics_ref.pdf', size: buf.length }],
        },
      };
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
      uploadReferencePdf(req, res, (err) => {
        if (err) reject(err);
      });
    });

    expect(response.statusCode).toBe(201);
    expect(response.data.success).toBe(true);
    expect(response.data.file_url).toMatch(/^\/uploads\/documents\/ai_ref_/);
    expect(response.data.reference_context).toContain('Chemical Kinetics');
    expect(fs.existsSync(tempPdfPath)).toBe(false);

    // Register saved persistent document copy for cleanup after test
    const savedDiskPath = path.resolve(process.cwd(), response.data.file_url.replace(/^\//, ''));
    cleanupPaths.push(savedDiskPath);
  });

  it('verifies routes, docker-compose, deploy workflow, and frontend blueprint URL alignment', () => {
    const routesSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/routes/aiAdminRoutes.js'), 'utf8');
    expect(routesSrc).toContain("router.post('/upload-reference'");

    const composeCfg = fs.readFileSync(path.resolve(process.cwd(), '../docker-compose.yml'), 'utf8');
    expect(composeCfg).not.toMatch(/GEMINI_API_KEY:\s*\$\{GEMINI_API_KEY:-\}/);

    const deployCfg = fs.readFileSync(path.resolve(process.cwd(), '../.github/workflows/deploy.yml'), 'utf8');
    expect(deployCfg).toContain('TARGET_GEMINI_KEY');
    expect(deployCfg).toContain('hasGemini');

    const engineSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/services/ai/aiTestGenerationEngine.js'), 'utf8');
    expect(engineSrc).toContain('diagRes?.svg_content || diagRes?.svgContent');

    const servicesSrc = fs.readFileSync(path.resolve(process.cwd(), '../frontend/src/lib/services.js'), 'utf8');
    expect(servicesSrc).toContain("api.get('/admin/blueprints')");
    expect(servicesSrc).not.toContain("api.get('/admin/ai/blueprints')");
  });
});
