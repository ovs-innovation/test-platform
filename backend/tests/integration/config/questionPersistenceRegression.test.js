import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';

// ── Stateful In-Memory PostgreSQL Simulator & Cache Simulator ─────────────────
const state = {
  questionBank: [],
  questions: [],
  assessments: [{ id: 500, title: 'NEET Mock Test 1', updated_at: '2026-01-01T00:00:00Z' }],
  tests: [{ id: 500, test_name: 'NEET Mock Test 1', syllabus: 'Physics, Chemistry' }],
  sections: [{ id: 10, assessment_id: 500, name: 'Section-A: Physics', position: 1 }],
  subjects: [{ id: 1, name: 'Physics' }],
  chapters: [{ id: 11, subject_id: 1, name: 'Laws of Motion' }],
  auditLogs: [],
};

const memCache = new Map();
const createdFiles = [];

function matchPattern(pattern, key) {
  if (pattern === key) return true;
  if (pattern.endsWith('*')) {
    return key.startsWith(pattern.slice(0, -1));
  }
  return false;
}

const statefulQuery = vi.fn(async (sql, params = []) => {
  const s = String(sql).replace(/\s+/g, ' ').trim();
  const sLower = s.toLowerCase();

  // DDL checks
  if (sLower.startsWith('alter table') || sLower.startsWith('create table') || s.includes('QUESTION_PERSISTENCE_DDL')) {
    return { rows: [], rowCount: 0 };
  }

  // SELECT question_bank WHERE id = $1
  if (/^SELECT \* FROM question_bank WHERE id = \$1/i.test(s)) {
    const row = state.questionBank.find((r) => r.id === Number(params[0]));
    return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
  }

  // SELECT question_bank listing
  if (/FROM question_bank qb/i.test(s)) {
    return {
      rows: state.questionBank.map((r) => ({ ...r, chapter_name: r.chapter, subject_name: r.subject })),
      rowCount: state.questionBank.length,
    };
  }

  // Linked assessment test usage check
  if (/FROM questions q JOIN/i.test(s) && /bank_question_id = ANY/i.test(s)) {
    return { rows: [], rowCount: 0 };
  }

  // UPDATE question_bank SET ... WHERE id = $28 RETURNING *
  if (/^UPDATE question_bank SET /i.test(s) && /is_manually_edited = TRUE/i.test(s) && params.length === 28) {
    const id = Number(params[27]);
    const idx = state.questionBank.findIndex((r) => r.id === id);
    if (idx === -1) return { rows: [], rowCount: 0 };
    const updated = {
      ...state.questionBank[idx],
      question_type: params[0],
      question_text: params[1],
      options: params[2],
      correct_index: params[3],
      correct_indices: params[4],
      numeric_answer: params[5],
      numerical_tolerance: params[6],
      assertion_text: params[7],
      reason_text: params[8],
      marks: params[9],
      solution: params[10],
      subject_id: params[11],
      chapter_id: params[12],
      difficulty: params[13],
      image_url: params[14],
      solution_image_url: params[15],
      chapter: params[16],
      topic: params[17],
      subject: params[18],
      category: params[19],
      status: params[20],
      exam_type: params[21],
      version: params[22],
      is_manually_edited: true,
      manual_edited_at: new Date().toISOString(),
      manual_edited_by: params[23],
      manual_edited_fields: JSON.parse(params[24] || '[]'),
      image_public_id: params[25],
      solution_image_public_id: params[26],
      updated_at: new Date().toISOString(),
    };
    state.questionBank[idx] = updated;
    return { rows: [{ ...updated }], rowCount: 1 };
  }

  // Sync linked questions from updateBankQuestion (params.length === 24)
  if (/^UPDATE questions SET /i.test(s) && /WHERE bank_question_id = \$24/i.test(s)) {
    const bankId = Number(params[23]);
    let count = 0;
    state.questions = state.questions.map((q) => {
      if (q.bank_question_id === bankId) {
        count++;
        return {
          ...q,
          question_type: params[0],
          question_text: params[1],
          options: params[2],
          correct_index: params[3],
          correct_indices: params[4],
          numeric_answer: params[5],
          marks: params[9],
          solution: params[10],
          image_url: params[12],
          solution_image_url: params[13],
          version: Number(q.version || 1) + 1,
          is_manually_edited: true,
          updated_at: new Date().toISOString(),
        };
      }
      return q;
    });
    return { rows: [], rowCount: count };
  }

  // Linked assessments lookup
  if (/SELECT DISTINCT assessment_id, id FROM questions WHERE bank_question_id = \$1/i.test(s)) {
    const matches = state.questions.filter((q) => q.bank_question_id === Number(params[0]));
    return { rows: matches.map((m) => ({ assessment_id: m.assessment_id, id: m.id })), rowCount: matches.length };
  }

  // SELECT * FROM questions WHERE id = $1
  if (/^SELECT \* FROM questions WHERE id = \$1/i.test(s)) {
    const row = state.questions.find((q) => q.id === Number(params[0]));
    return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
  }

  // SELECT manual questions in persistExtractedQuestionsToAssessment
  if (/FROM questions WHERE assessment_id = \$1 AND COALESCE\(is_manually_edited, FALSE\) = TRUE/i.test(s)) {
    const rows = state.questions.filter((q) => q.assessment_id === Number(params[0]) && q.is_manually_edited);
    return { rows: rows.map((r) => ({ ...r })), rowCount: rows.length };
  }

  // DELETE non-manual questions
  if (/^DELETE FROM questions WHERE assessment_id = \$1 AND COALESCE\(is_manually_edited, FALSE\) = FALSE/i.test(s)) {
    const aId = Number(params[0]);
    const before = state.questions.length;
    state.questions = state.questions.filter((q) => !(q.assessment_id === aId && !q.is_manually_edited));
    return { rows: [], rowCount: before - state.questions.length };
  }

  // DELETE all questions (authorized overwrite / no manual rows)
  if (/^DELETE FROM questions WHERE assessment_id = \$1$/i.test(s)) {
    const aId = Number(params[0]);
    const before = state.questions.length;
    state.questions = state.questions.filter((q) => q.assessment_id !== aId);
    return { rows: [], rowCount: before - state.questions.length };
  }

  // Bulk INSERT INTO questions
  if (/^INSERT INTO questions \( assessment_id, section_id, question_text/i.test(s)) {
    const colCount = 19;
    let nextId = Math.max(0, ...state.questions.map((q) => q.id)) + 1;
    for (let i = 0; i < params.length; i += colCount) {
      state.questions.push({
        id: nextId++,
        assessment_id: Number(params[i]),
        section_id: params[i + 1],
        question_text: params[i + 2],
        question_type: params[i + 3],
        options: params[i + 4],
        correct_index: params[i + 5],
        marks: params[i + 6],
        position: params[i + 7],
        bank_category: params[i + 8],
        solution: params[i + 9],
        subject: params[i + 10],
        topic: params[i + 11],
        chapter: params[i + 12],
        image_url: params[i + 13],
        solution_image_url: params[i + 14],
        media: params[i + 15],
        tables: params[i + 16],
        extraction_meta: params[i + 17],
        numeric_answer: params[i + 18],
        is_manually_edited: false,
        version: 1,
        updated_at: new Date().toISOString(),
      });
    }
    return { rows: [], rowCount: params.length / colCount };
  }

  // INSERT INTO question_audit_logs
  if (/^INSERT INTO question_audit_logs/i.test(s)) {
    const entry = {
      id: state.auditLogs.length + 1,
      entity_type: params[0],
      entity_id: params[1],
      assessment_id: params[2],
      admin_user_id: params[3],
      source: params[4],
      version_before: params[5],
      version_after: params[6],
      modified_fields: JSON.parse(params[7] || '[]'),
      previous_values: JSON.parse(params[8] || '{}'),
      new_values: JSON.parse(params[9] || '{}'),
      previous_image_url: params[10],
      new_image_url: params[11],
      previous_solution_image_url: params[12],
      new_solution_image_url: params[13],
      created_at: new Date().toISOString(),
    };
    state.auditLogs.push(entry);
    return { rows: [entry], rowCount: 1 };
  }

  // Audit history SELECT
  if (/FROM question_audit_logs/i.test(s)) {
    const entityId = Number(params[0]);
    const entityType = s.includes("entity_type = 'question'") ? 'question' : 'question_bank';
    const logs = state.auditLogs.filter((l) => l.entity_type === entityType && l.entity_id === entityId);
    return { rows: logs.reverse(), rowCount: logs.length };
  }

  if (/SELECT id, version, is_manually_edited/i.test(s)) {
    const id = Number(params[0]);
    const list = s.includes('FROM questions') ? state.questions : state.questionBank;
    const row = list.find((r) => r.id === id);
    return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
  }

  // INSERT INTO question_bank (for createBankQuestion in staging simulation)
  if (/^INSERT INTO question_bank /i.test(s)) {
    const nextId = Math.max(100, ...state.questionBank.map((r) => r.id)) + 1;
    const inserted = {
      id: nextId,
      category: params[0],
      question_type: params[1],
      question_text: params[2],
      options: params[3],
      correct_index: params[4],
      correct_indices: params[5],
      numeric_answer: params[6],
      numerical_tolerance: params[7],
      assertion_text: params[8],
      reason_text: params[9],
      marks: params[10],
      solution: params[11],
      subject_id: params[12],
      chapter_id: params[13],
      difficulty: params[14],
      image_url: params[15],
      solution_image_url: params[16],
      chapter: params[17],
      topic: params[18],
      subject: params[19],
      status: params[20],
      exam_type: params[21],
      version: 1,
      is_manually_edited: false,
      manual_edited_fields: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    state.questionBank.push(inserted);
    return { rows: [{ ...inserted }], rowCount: 1 };
  }

  // Exam paper cache query (getOrSetCachedExamPaper)
  if (/^SELECT \* FROM questions WHERE assessment_id = \$1/i.test(s)) {
    const aId = Number(params[0]);
    const rows = state.questions
      .filter((q) => q.assessment_id === aId)
      .sort((a, b) => (a.position || 0) - (b.position || 0) || a.id - b.id)
      .map((q) => ({ ...q }));
    return { rows, rowCount: rows.length };
  }

  // Misc test/assessment/subject lookups
  if (/FROM assessments/i.test(s)) return { rows: state.assessments, rowCount: state.assessments.length };
  if (/FROM tests/i.test(s)) return { rows: state.tests, rowCount: state.tests.length };
  if (/FROM assessment_sections/i.test(s)) return { rows: state.sections, rowCount: state.sections.length };
  if (/FROM subjects/i.test(s)) return { rows: state.subjects, rowCount: state.subjects.length };
  if (/FROM chapters/i.test(s)) return { rows: state.chapters, rowCount: state.chapters.length };
  if (/^UPDATE tests SET|^UPDATE assessments SET/i.test(s)) return { rows: [], rowCount: 1 };

  return { rows: [], rowCount: 0 };
});

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => statefulQuery(...args),
  pool: { query: (...args) => statefulQuery(...args), connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: (...args) => statefulQuery(...args) })),
}));

vi.mock('../../../src/config/redis.js', () => ({
  isRedisConnected: false,
  redisClient: null,
  getCache: vi.fn(async (k) => (memCache.has(k) ? memCache.get(k) : null)),
  setCache: vi.fn(async (k, v) => {
    memCache.set(k, v);
  }),
  delCache: vi.fn(async (pattern) => {
    for (const k of Array.from(memCache.keys())) {
      if (matchPattern(pattern, k)) memCache.delete(k);
    }
  }),
  rememberCache: vi.fn(async (key, _ttl, fn) => {
    if (memCache.has(key)) return memCache.get(key);
    const val = await fn();
    memCache.set(key, val);
    return val;
  }),
}));

import {
  createBankQuestion,
  listBankQuestions,
  updateBankQuestion,
  getBankQuestionAuditHistory,
} from '../../../src/controllers/questionBankController.js';
import { persistExtractedQuestionsToAssessment } from '../../../src/controllers/testAdminController.js';
import { uploadImageToCloudinary } from '../../../src/services/cloudinaryService.js';
import { resetPersistenceSchemaMemoForTest } from '../../../src/services/questionPersistenceService.js';
import { getOrSetCachedExamPaper } from '../../../src/services/examCacheService.js';
import { questionUpdateSchema } from '../../../src/validators/schemas.js';

const runHandler = (handler, req) =>
  new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) {
        this.headers[k] = v;
      },
      set(k, v) {
        this.headers[k] = v;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        resolve({ status: this.statusCode, body, headers: this.headers });
      },
    };
    handler(req, res, (err) => {
      if (err) reject(err);
    });
  });

describe('Edvedum Question Bank & Image Persistence Regression Suite (Tests A–G)', () => {
  beforeEach(() => {
    memCache.clear();
    resetPersistenceSchemaMemoForTest();
    state.auditLogs = [];
    state.questionBank = [
      {
        id: 101,
        category: 'Physics',
        subject: 'Physics',
        chapter: 'Laws of Motion',
        topic: 'Laws of Motion',
        exam_type: 'NEET',
        question_type: 'mcq',
        question_text: 'Original Newton question text',
        options: JSON.stringify(['10 N', '20 N', '30 N', '40 N']),
        correct_index: 0,
        correct_indices: JSON.stringify([0]),
        marks: 4,
        solution: 'Original solution text',
        difficulty: 'medium',
        image_url: '/uploads/question_images/original_diagram.png',
        solution_image_url: '/uploads/question_images/original_sol.png',
        status: 'already_chosen',
        version: 1,
        is_manually_edited: false,
        manual_edited_fields: [],
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ];
    state.questions = [
      {
        id: 7001,
        assessment_id: 500,
        section_id: 10,
        bank_question_id: 101,
        position: 1,
        question_type: 'mcq',
        question_text: 'Original Newton question text',
        options: JSON.stringify(['10 N', '20 N', '30 N', '40 N']),
        correct_index: 0,
        marks: 4,
        solution: 'Original solution text',
        image_url: '/uploads/question_images/original_diagram.png',
        solution_image_url: '/uploads/question_images/original_sol.png',
        version: 1,
        is_manually_edited: false,
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ];
  });

  afterAll(async () => {
    for (const f of createdFiles) {
      try {
        if (fs.existsSync(f)) await fs.promises.unlink(f);
      } catch (_) {}
    }
  });

  it('Test A: Admin question edit persists across question_bank + linked questions with audit trail', async () => {
    const resp = await runHandler(updateBankQuestion, {
      params: { id: '101' },
      user: { id: 99, role: 'admin' },
      body: {
        version: 1,
        question_text: 'Updated Newton Second Law text F = m*a',
        options: ['F = ma', 'F = mv', 'F = m/a', 'F = a/m'],
        correct_index: 0,
        marks: 5,
        solution: 'Updated detailed derivation using impulse-momentum theorem.',
      },
    });

    expect(resp.status).toBe(200);
    expect(resp.body.question.question_text).toBe('Updated Newton Second Law text F = m*a');
    expect(resp.body.question.marks).toBe(5);
    expect(resp.body.question.version).toBe(2);
    expect(resp.body.question.is_manually_edited).toBe(true);

    // Verify DB state directly
    expect(state.questionBank[0].question_text).toBe('Updated Newton Second Law text F = m*a');
    expect(state.questionBank[0].marks).toBe(5);
    expect(state.questions[0].question_text).toBe('Updated Newton Second Law text F = m*a');
    expect(state.questions[0].bank_question_id).toBe(101); // Link preserved on normal/already_chosen edits!

    // Verify audit history
    const auditResp = await runHandler(getBankQuestionAuditHistory, { params: { id: '101' } });
    expect(auditResp.body.audit_logs).toHaveLength(1);
    expect(auditResp.body.audit_logs[0].version_before).toBe(1);
    expect(auditResp.body.audit_logs[0].version_after).toBe(2);
    expect(auditResp.body.audit_logs[0].modified_fields).toEqual(
      expect.arrayContaining(['question_text', 'marks', 'solution'])
    );
  });

  it('Test B: Image and diagram replacement stores immutable persistent files and updates DB + audit log', async () => {
    // Minimal valid 1x1 transparent PNG base64 Data URI
    const pngBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    const savedQImg = await uploadImageToCloudinary(pngBase64, { folder: 'edvedum/questions' });
    const savedSolImg = await uploadImageToCloudinary(pngBase64, { folder: 'edvedum/solutions' });

    expect(savedQImg.url).toMatch(/^\/uploads\/question_images\/.+?\.png$/);
    expect(savedSolImg.url).toMatch(/^\/uploads\/question_images\/.+?\.png$/);
    expect(savedQImg.url).not.toBe(savedSolImg.url); // Collision-proof unique IDs

    const absQPath = path.resolve(process.cwd(), savedQImg.url.replace(/^\//, ''));
    const absSolPath = path.resolve(process.cwd(), savedSolImg.url.replace(/^\//, ''));
    createdFiles.push(absQPath, absSolPath);
    expect(fs.existsSync(absQPath)).toBe(true);
    expect(fs.existsSync(absSolPath)).toBe(true);

    const upd = await runHandler(updateBankQuestion, {
      params: { id: '101' },
      user: { id: 99, role: 'admin' },
      body: {
        version: 1,
        image_url: savedQImg.url,
        solution_image_url: savedSolImg.url,
        image_public_id: savedQImg.public_id,
        solution_image_public_id: savedSolImg.public_id,
      },
    });

    expect(upd.body.question.image_url).toBe(savedQImg.url);
    expect(upd.body.question.solution_image_url).toBe(savedSolImg.url);
    expect(state.questions[0].image_url).toBe(savedQImg.url);
    expect(state.questions[0].solution_image_url).toBe(savedSolImg.url);

    expect(state.auditLogs[0].previous_image_url).toBe('/uploads/question_images/original_diagram.png');
    expect(state.auditLogs[0].new_image_url).toBe(savedQImg.url);
    expect(state.auditLogs[0].previous_solution_image_url).toBe('/uploads/question_images/original_sol.png');
    expect(state.auditLogs[0].new_solution_image_url).toBe(savedSolImg.url);
  });

  it('Test C: Deployment, server restart & nginx config never reset admin edits or shadow uploaded diagrams', async () => {
    await runHandler(updateBankQuestion, {
      params: { id: '101' },
      user: { id: 99 },
      body: { version: 1, question_text: 'Persisted after deploy text', marks: 6, image_url: '/uploads/question_images/new_deploy_safe.png' },
    });

    // Simulate container restart by resetting schema memo and clearing in-memory caches
    resetPersistenceSchemaMemoForTest();
    memCache.clear();

    const fetched = await runHandler(listBankQuestions, { query: { category: 'Physics', exam_type: 'NEET' } });
    expect(fetched.body.questions[0].question_text).toBe('Persisted after deploy text');
    expect(fetched.body.questions[0].marks).toBe(6);
    expect(fetched.body.questions[0].image_url).toBe('/uploads/question_images/new_deploy_safe.png');

    // Static verification of server.js, nginx.conf, docker-compose.yml safety rules
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server.js'), 'utf8');
    expect(serverSrc).not.toMatch(/UPDATE\s+question_bank\s+SET\s+marks\s*=\s*4/i);
    expect(serverSrc).not.toMatch(/UPDATE\s+questions\s+SET\s+marks\s*=\s*4/i);
    expect(serverSrc).not.toMatch(/<\s*1209/);

    const nginxCfg = fs.readFileSync(path.resolve(process.cwd(), '../frontend/nginx.conf'), 'utf8');
    expect(nginxCfg).toContain('location ^~ /uploads/');
    expect(nginxCfg).toContain('proxy_pass http://backend:5000');
    expect(nginxCfg).toContain('error_page 404 = @static_frontend_uploads');
    expect(nginxCfg).not.toContain('expires 30d;');

    const composeCfg = fs.readFileSync(path.resolve(process.cwd(), '../docker-compose.yml'), 'utf8');
    expect(composeCfg).toContain('backend_uploads:/app/uploads');
    // Must not override backend/.env Cloudinary vars with empty ${CLOUDINARY_*:-} substitutions
    expect(composeCfg).not.toMatch(/CLOUDINARY_CLOUD_NAME:\s*\$\{CLOUDINARY_CLOUD_NAME:-\}/);

    const migSql = fs.readFileSync(path.resolve(process.cwd(), 'src/db/migration_v94_question_persistence_audit.sql'), 'utf8');
    expect(migSql).toContain('BEGIN;');
    expect(migSql).toContain('COMMIT;');
    expect(migSql).toContain('legacy_manual_or_diagram');
  });

  it('Test D: PDF re-import / replay protects manually edited questions unless explicitly authorized', async () => {
    // Admin edits Q1 manually
    state.questions[0].is_manually_edited = true;
    state.questions[0].question_text = 'Manually perfected Q1 text';
    state.questions[0].image_url = '/uploads/question_images/admin_manual_diagram.png';
    state.questions[0].version = 3;

    // Replay older PDF extraction containing Q1 (stale) and Q2 (fresh)
    const oldPdfPayload = [
      {
        questionNumber: 1,
        question_text: 'Old blurry PDF extraction text for Q1',
        options: ['A', 'B', 'C', 'D'],
        correct_index: 2,
        subject: 'Physics',
        image_url: '/uploads/question_images/old_diagram.png',
      },
      {
        questionNumber: 2,
        question_text: 'Fresh extracted Q2 kinematics',
        options: ['2 m/s', '4 m/s', '6 m/s', '8 m/s'],
        correct_index: 1,
        subject: 'Physics',
      },
    ];

    const res = await persistExtractedQuestionsToAssessment(500, oldPdfPayload, {
      extractedBy: 'replay-saved-extraction',
      authorizeOverwriteManual: false,
    });

    expect(res.skippedManualCount).toBe(1);
    const q1After = state.questions.find((q) => q.position === 1);
    const q2After = state.questions.find((q) => q.position === 2);
    expect(q1After.question_text).toBe('Manually perfected Q1 text');
    expect(q1After.image_url).toBe('/uploads/question_images/admin_manual_diagram.png');
    expect(q2After.question_text).toBe('Fresh extracted Q2 kinematics');
  });

  it('Test E: Cache invalidation bumps shared cache version so subsequent reads never return stale data', async () => {
    // 1. Prime cache
    const first = await runHandler(listBankQuestions, { query: { category: 'Physics', exam_type: 'NEET' } });
    expect(first.body.questions[0].question_text).toBe('Original Newton question text');
    expect(memCache.size).toBeGreaterThan(0);

    // 2. Edit question
    await runHandler(updateBankQuestion, {
      params: { id: '101' },
      user: { id: 99 },
      body: { version: 1, question_text: 'Cache-busted latest question text' },
    });

    // 3. Re-read WITHOUT refresh=true
    const second = await runHandler(listBankQuestions, { query: { category: 'Physics', exam_type: 'NEET' } });
    expect(second.body.questions[0].question_text).toBe('Cache-busted latest question text');
  });

  it('Test F: Maintenance & backfill scripts explicitly guard is_manually_edited rows', () => {
    const scriptsToVerify = [
      'src/db/backfill_chapters.js',
      'src/db/autoClassifyBackfill.js',
      'src/db/fixQuestionTags.js',
      'scripts/sync_all_jee_physics_chapters.mjs',
    ];
    for (const rel of scriptsToVerify) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(content).toContain('is_manually_edited');
    }
  });

  it('Test G: Optimistic concurrency blocks stale writes with 409 Conflict', async () => {
    // Admin Tab 1 commits update on v1 -> v2
    const tab1 = await runHandler(updateBankQuestion, {
      params: { id: '101' },
      user: { id: 1 },
      body: { version: 1, question_text: 'Newer edit committed by Tab 1' },
    });
    expect(tab1.body.question.version).toBe(2);

    // Admin Tab 2 still holds stale v1 and submits later
    await expect(
      runHandler(updateBankQuestion, {
        params: { id: '101' },
        user: { id: 2 },
        body: { version: 1, question_text: 'Stale overwrite attempt from Tab 2' },
      })
    ).rejects.toMatchObject({ statusCode: 409 });

    // Confirm DB retains Tab 1's newer committed version
    expect(state.questionBank[0].question_text).toBe('Newer edit committed by Tab 1');
    expect(state.questionBank[0].version).toBe(2);
  });

  it('Test H (Staging Simulation): Create -> Replace Image -> Edit Answer -> Restart/Cache Wipe -> Admin & Student Parity', async () => {
    // 1. Validate Zod schema preserves optimistic locking & public_id fields
    const parsed = questionUpdateSchema.safeParse({
      question_text: 'Validated question text',
      version: 2,
      expected_version: 2,
      client_updated_at: '2026-12-02T00:00:00Z',
      image_public_id: 'edvedum/questions/test_123',
      solution_image_public_id: 'edvedum/solutions/sol_123',
      update_source: 'admin',
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data.version).toBe(2);
    expect(parsed.data.image_public_id).toBe('edvedum/questions/test_123');
    expect(parsed.data.solution_image_public_id).toBe('edvedum/solutions/sol_123');

    // 2. Create a fresh staging bank question (and link to assessment #500)
    const created = await runHandler(createBankQuestion, {
      user: { id: 7, role: 'admin' },
      body: {
        category: 'Physics',
        exam_type: 'NEET',
        question_text: 'Initial staging test question',
        options: ['1 N', '2 N', '3 N', '4 N'],
        correct_index: 0,
        marks: 4,
        image_url: '/uploads/question_images/staging_v1.png',
      },
    });
    const newId = created.body.question.id;
    state.questions.push({
      id: 7002,
      assessment_id: 500,
      section_id: 10,
      bank_question_id: newId,
      position: 2,
      question_type: 'mcq',
      question_text: 'Initial staging test question',
      options: JSON.stringify(['1 N', '2 N', '3 N', '4 N']),
      correct_index: 0,
      marks: 4,
      image_url: '/uploads/question_images/staging_v1.png',
      solution_image_url: '',
      version: 1,
      is_manually_edited: false,
      updated_at: new Date().toISOString(),
    });

    // Warm student exam paper cache BEFORE edit
    const paperBefore = await getOrSetCachedExamPaper(500);
    expect(paperBefore.questions.find((q) => q.id === 7002).image_url).toBe('/uploads/question_images/staging_v1.png');

    // 3. Replace its image and update answer key
    const replacedImgUrl = '/uploads/question_images/staging_replaced_v2.png';
    await runHandler(updateBankQuestion, {
      params: { id: String(newId) },
      user: { id: 7, role: 'admin' },
      body: {
        version: 1,
        correct_index: 2,
        question_text: 'Updated staging test question after diagram replacement',
        image_url: replacedImgUrl,
        image_public_id: 'volume:staging_replaced_v2.png',
      },
    });

    // 4. Simulate container rebuild, Redis flush, and server restart
    memCache.clear();
    resetPersistenceSchemaMemoForTest();

    // 5. Verify both Admin API and Student Exam API return the EXACT same latest content & replacement image URL
    const adminList = await runHandler(listBankQuestions, { query: { category: 'Physics', exam_type: 'NEET' } });
    const adminItem = adminList.body.questions.find((q) => q.id === newId);
    const studentPaperAfter = await getOrSetCachedExamPaper(500);
    const studentItem = studentPaperAfter.questions.find((q) => q.id === 7002);

    expect(adminItem.question_text).toBe('Updated staging test question after diagram replacement');
    expect(adminItem.correct_index).toBe(2);
    expect(adminItem.image_url).toBe(replacedImgUrl);
    expect(adminItem.version).toBe(2);
    expect(adminItem.is_manually_edited).toBe(true);

    expect(studentItem.question_text).toBe('Updated staging test question after diagram replacement');
    expect(studentItem.image_url).toBe(replacedImgUrl);
    expect(studentItem).not.toHaveProperty('correct_index'); // Security check preserved
  });
});
