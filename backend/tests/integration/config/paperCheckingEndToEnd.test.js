import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import fs from 'fs';
import { EventEmitter } from 'events';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { query: (...args) => queryMock(...args), connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

import app from '../../../src/app.js';
import { authInstitutionAdmin, authenticate, authorize } from '../../../src/middleware/auth.js';
import {
  createPaperCheckingJob,
  getPaperCheckingJob,
  replacePaperCheckingPage,
  streamPaperCheckingPageImage,
  generateDraftPaperCheckingReport,
  approvePaperCheckingReport,
  sharePaperCheckingReport,
  downloadPaperCheckingReportPdf,
  listStudentPaperCheckingReports,
  downloadStudentPaperCheckingReportPdf,
} from '../../../src/controllers/paperCheckingController.js';
import { signAccessToken } from '../../../src/utils/token.js';
import {
  extractQuestionsFromPaperPdf,
  parseOfficialAnswerKeyFile,
} from '../../../src/services/paperChecking/paperCheckingOcrService.js';
import { gradeSingleEvaluation } from '../../../src/services/paperChecking/paperGradingEngine.js';
import { buildStudentPaperCheckingReport } from '../../../src/services/paperChecking/paperCheckingReportBuilder.js';

function createRealQuestionPaperPdf() {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 45 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(14).text('SYNTHETIC PHYSICS UNIT TEST - PAPER CODE SYN-01');
    doc.fontSize(11).text('1. Which law gives the direction of induced EMF? (A) Gauss Law (B) Lenz Law (C) Ohms Law (D) Amperes Law');
    doc.text('2. A particle moves at 36 km/h. Express speed in m/s.');
    doc.text('3. State Faraday law of electromagnetic induction and explain magnetic flux linkage.');
    doc.text('4. Derive force F = ma for mass 5 kg accelerating at 4 m/s^2.');
    doc.end();
  });
}

function createMixedMarksQuestionPaperPdf() {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 45 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.text('Maximum marks: 6');
    doc.text('SECTION A - Each question carries 1 mark');
    doc.text('1. Name the SI unit of force.');
    doc.text('2. State the SI unit of energy. (3 marks)');
    doc.text('SECTION B - 2 marks each');
    doc.text('3. State Newton\'s second law.');
    doc.end();
  });
}

function createUnmarkedQuestionPaperPdf() {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 45 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.text('1. State Newton\'s second law.');
    doc.end();
  });
}

async function createClearAnswerScanPng(labelText = 'ANS') {
  const svgLines = Array.from({ length: 16 }, (_, i) => {
    const y = 160 + i * 65;
    return `<rect x="130" y="${y}" width="720" height="8" fill="#111827" />`;
  }).join('');
  const svg = `<svg width="1000" height="1400" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="130" y="95" font-size="34" font-family="Arial" fill="#0f172a">Synthetic Student: Roll SYN-001 | ${labelText}</text>
    ${svgLines}
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/**
 * Invokes Express app directly in-memory (no ephemeral TCP port needed inside strict sandbox)
 * for static guard routes like /uploads/paper_checking/*.
 */
function dispatchAppInMemory({ method = 'GET', url, headers = {} }) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.originalUrl = url;
    req.headers = { host: 'localhost', ...headers };
    req.socket = { remoteAddress: '127.0.0.1' };
    req.connection = req.socket;

    const resHeaders = {};
    let bodyText = '';
    const res = new EventEmitter();
    res.statusCode = 200;
    res.locals = {};
    res.setHeader = (k, v) => { resHeaders[k.toLowerCase()] = v; };
    res.getHeader = (k) => resHeaders[k.toLowerCase()];
    res.removeHeader = (k) => { delete resHeaders[k.toLowerCase()]; };
    res.status = (code) => { res.statusCode = code; return res; };
    res.write = (chunk) => { bodyText += chunk ? chunk.toString() : ''; return true; };
    res.end = (chunk) => {
      if (chunk) bodyText += chunk.toString();
      let parsed = bodyText;
      try { parsed = JSON.parse(bodyText); } catch {}
      resolve({ status: res.statusCode, headers: resHeaders, body: parsed });
    };
    res.json = (obj) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(obj));
      return res;
    };

    app(req, res);
  });
}

async function runAuthorizedRoute(middlewares, handler, reqSpec) {
  return new Promise((resolve) => {
    const headers = {};
    const req = {
      params: {},
      query: {},
      body: {},
      cookies: {},
      headers: {},
      files: {},
      ...reqSpec,
    };
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      setHeader(k, v) { headers[k.toLowerCase()] = v; },
      json(body) { resolve({ status: this.statusCode, headers, body }); },
      send(body) { resolve({ status: this.statusCode, headers, body }); },
      sendFile(filePath) {
        const buf = fs.readFileSync(filePath);
        resolve({ status: this.statusCode, headers, body: buf, filePath });
      },
    };

    const chain = [...middlewares, handler];
    let idx = 0;
    const next = (err) => {
      if (err) {
        return resolve({
          status: err.statusCode || err.status || 500,
          headers,
          body: { success: false, message: err.message },
        });
      }
      const fn = chain[idx++];
      if (!fn) return;
      Promise.resolve(fn(req, res, next)).catch(next);
    };
    next();
  });
}

describe('Paper Checking End-to-End Security, Storage Preservation & Real PDF/Scan Pipeline', () => {
  it('extracts per-question marks from section instructions and explicit question marks', async () => {
    const extracted = await extractQuestionsFromPaperPdf(
      await createMixedMarksQuestionPaperPdf(),
      { examName: 'Mixed Marks Test', subject: 'Physics', useAi: false }
    );

    expect(extracted.questions.map((question) => question.max_marks)).toEqual([1, 3, 2]);
    expect(extracted.questions.reduce((total, question) => total + question.max_marks, 0)).toBe(6);
  });

  it('does not invent four marks when the paper does not specify a question value', async () => {
    const extracted = await extractQuestionsFromPaperPdf(
      await createUnmarkedQuestionPaperPdf(),
      { examName: 'Unmarked Test', subject: 'Physics', useAi: false }
    );

    expect(extracted.questions).toHaveLength(1);
    expect(extracted.questions[0].max_marks).toBe(0);
  });
  const createdFiles = [];

  const inst10AdminToken = signAccessToken({
    id: 1001,
    role: 'institution_admin',
    institution_id: 10,
    email: 'admin10@synthetic.edu',
    name: 'Synthetic Admin 10',
  });

  const inst999AdminToken = signAccessToken({
    id: 9001,
    role: 'institution_admin',
    institution_id: 999,
    email: 'admin999@other.edu',
    name: 'Other Institute Admin',
  });

  const authorizedStudentToken = signAccessToken({
    id: 77,
    role: 'candidate',
    institution_id: 10,
    email: 'student77@synthetic.edu',
    name: 'Synthetic Student 77',
  });

  const otherStudentToken = signAccessToken({
    id: 88,
    role: 'candidate',
    institution_id: 10,
    email: 'student88@synthetic.edu',
    name: 'Synthetic Student 88',
  });

  beforeEach(() => {
    queryMock.mockReset();
  });

  afterAll(async () => {
    for (const p of createdFiles) {
      try {
        if (p && fs.existsSync(p)) await fs.promises.unlink(p);
      } catch {}
    }
  });

  it('blocks direct unauthenticated public access to /uploads/paper_checking/ paths', async () => {
    const res1 = await dispatchAppInMemory({ url: '/uploads/paper_checking/scans/secret_scan.png' });
    expect(res1.status).toBe(403);
    expect(res1.body.error).toBe('Forbidden');

    const res2 = await dispatchAppInMemory({ url: '/ebooks/paper_checking/papers/secret_paper.pdf' });
    expect(res2.status).toBe(403);
    expect(res2.body.error).toBe('Forbidden');
  });

  it('enforces institute isolation, preserves original uploads, logs admin actions, and tests real PDF + clear scans end-to-end', async () => {
    const qpPdf = await createRealQuestionPaperPdf();
    const officialKeyBuffer = Buffer.from(JSON.stringify({
      '1': { question_type: 'mcq', correct_answer: 'B', max_marks: 4, negative_marks: 1 },
      '2': { question_type: 'numerical', correct_answer: '10 m/s', max_marks: 4, negative_marks: 0, tolerance: 0.2, allowed_units: ['m/s', 'km/h'], unit_rule: { canonical_unit: 'm/s', conversions: { 'm/s': 1, 'km/h': 1 / 3.6 } } },
      '3': { question_type: 'short_answer', max_marks: 4, allow_partial_marks: true, rubric_points: [{ id: 'r1', description: 'Faraday law emf rate', max_marks: 2, keywords: ['emf', 'flux'] }, { id: 'r2', description: 'Flux linkage unit', max_marks: 2, keywords: ['linkage'] }] },
      '4': { question_type: 'multi_step', max_marks: 4, allow_partial_marks: true, correct_answer: '20 N', tolerance: 0.1, step_breakdown: { formula: 1, method: 1, substitution: 1, final_answer: 1, expectations: { formula: { keywords: ['f = ma'] }, method: { keywords: ['second law'] }, substitution: { keywords: ['5 * 4'] } } } },
    }));
    const initialScan = await createClearAnswerScanPng('Page1-Orig');
    const replacementScan = await createClearAnswerScanPng('Page1-Replaced');

    // Verify real PDF question extraction & key parsing work together cleanly
    const parsedKey = await parseOfficialAnswerKeyFile(officialKeyBuffer, 'official_key.json');
    expect(parsedKey.count).toBe(4);
    const extracted = await extractQuestionsFromPaperPdf(qpPdf, {
      examName: 'Synthetic NEET Mock',
      subject: 'Physics',
      officialKeyEntries: parsedKey.entries,
      useAi: false,
    });
    expect(extracted.questions.length).toBeGreaterThanOrEqual(4);
    expect(extracted.questions[0].key_approved).toBe(true);
    expect(extracted.questions[1].question_type).toBe('numerical');

    const dbState = {
      job: null,
      pages: [],
      questions: [],
      evaluations: [],
      auditLogs: [],
    };

    queryMock.mockImplementation(async (sql, params = []) => {
      const s = String(sql);
      if (s.includes('CREATE TABLE') || s.includes('INSERT INTO schema_migrations') || s.includes('SELECT 1 FROM token_blacklist')) {
        return { rowCount: 0, rows: [] };
      }
      if (s.includes('SELECT id, role, email, name, is_blocked, institution_id, batch_id FROM users WHERE id = $1')) {
        const uid = Number(params[0]);
        return { rowCount: 1, rows: [{ id: uid, role: 'candidate', institution_id: 10, name: `Synthetic Student ${uid}`, email: `s${uid}@synthetic.edu`, is_blocked: false }] };
      }
      if (s.includes('SELECT id FROM users WHERE id = $1 AND institution_id = $2')) {
        return Number(params[0]) === 77 && Number(params[1]) === 10 ? { rowCount: 1, rows: [{ id: 77 }] } : { rowCount: 0, rows: [] };
      }
      if (s.includes('INSERT INTO paper_checking_jobs')) {
        dbState.job = {
          id: 501,
          institution_id: Number(params[0]),
          exam_name: params[1],
          subject: params[2],
          paper_title: params[3],
          batch_id: params[6],
          student_id: params[7],
          identity_status: params[8],
          expected_page_count: params[9],
          status: params[10],
          quality_status: params[11],
          key_source: params[12],
          key_approved: params[13],
          question_paper_url: params[14],
          question_paper_filename: params[15],
          question_paper_storage_path: params[16],
          answer_key_url: params[17],
          answer_key_filename: params[18],
          answer_key_storage_path: params[19],
          report_status: 'not_generated',
          shared_with_student: false,
          summary_metrics: {},
          quality_summary: {},
          report_payload: {},
        };
        if (params[16]) createdFiles.push(params[16]);
        if (params[19]) createdFiles.push(params[19]);
        return { rowCount: 1, rows: [dbState.job] };
      }
      if (s.includes('INSERT INTO paper_checking_questions')) {
        const q = {
          id: dbState.questions.length + 1,
          job_id: params[0],
          question_number: params[1],
          question_order: params[2],
          question_type: params[3],
          question_text: params[4],
          options: JSON.parse(params[5]),
          max_marks: params[6],
          negative_marks: params[7],
          correct_answer: params[8],
          tolerance: params[9],
          allowed_units: JSON.parse(params[10]),
          unit_rule: params[11] ? JSON.parse(params[11]) : null,
          allow_partial_marks: params[12],
          rubric_points: JSON.parse(params[13]),
          step_breakdown: params[14] ? JSON.parse(params[14]) : null,
          key_source: params[15],
          key_approved: params[16],
          subject: params[17],
          topic: params[18],
          solution_steps: params[19],
          concept_to_revise: params[20],
        };
        dbState.questions.push(q);
        return { rowCount: 1, rows: [q] };
      }
      if (s.includes('INSERT INTO paper_checking_pages')) {
        const page = {
          id: dbState.pages.length + 1,
          job_id: params[0],
          page_order: params[1],
          original_filename: params[2],
          image_url: params[3],
          storage_path: params[4],
          original_image_url: params[5],
          original_storage_path: params[6],
          original_upload_filename: params[7],
          upload_history: JSON.parse(params[8]),
          mime_type: params[9],
          width: params[10],
          height: params[11],
          rotation_applied: params[12],
          is_replaced: false,
          quality_status: params[13],
          quality_metrics: JSON.parse(params[14]),
          quality_issues: JSON.parse(params[15]),
        };
        createdFiles.push(params[4]);
        dbState.pages.push(page);
        return { rowCount: 1, rows: [page] };
      }
      if (s.includes('UPDATE paper_checking_pages') && s.includes('is_replaced = TRUE')) {
        const p = dbState.pages.find((x) => x.id === Number(params[13]));
        p.original_filename = params[0];
        p.image_url = params[1];
        p.storage_path = params[2];
        p.original_image_url = p.original_image_url || params[3];
        p.original_storage_path = p.original_storage_path || params[4];
        p.original_upload_filename = p.original_upload_filename || params[5];
        p.upload_history = JSON.parse(params[6]);
        p.is_replaced = true;
        p.quality_status = params[10];
        p.quality_metrics = JSON.parse(params[11]);
        p.quality_issues = JSON.parse(params[12]);
        createdFiles.push(params[2]);
        return { rowCount: 1, rows: [p] };
      }
      if (s.includes('INSERT INTO paper_checking_audit_logs')) {
        dbState.auditLogs.unshift({
          id: dbState.auditLogs.length + 1,
          job_id: params[0],
          institution_id: params[1],
          actor_id: params[2],
          actor_role: params[3],
          action: params[4],
          entity_type: params[5],
          entity_id: params[6],
          previous_values: JSON.parse(params[7]),
          new_values: JSON.parse(params[8]),
          notes: params[9],
          created_at: new Date().toISOString(),
        });
        return { rowCount: 1, rows: [] };
      }
      if (s.includes('FROM paper_checking_jobs WHERE id = $1 AND institution_id = $2')) {
        if (dbState.job && dbState.job.id === Number(params[0]) && dbState.job.institution_id === Number(params[1])) {
          return { rowCount: 1, rows: [dbState.job] };
        }
        return { rowCount: 0, rows: [] };
      }
      if (s.includes('SELECT id, expected_page_count, status FROM paper_checking_jobs WHERE id = $1')) {
        return dbState.job ? { rowCount: 1, rows: [dbState.job] } : { rowCount: 0, rows: [] };
      }
      if (s.includes('UPDATE paper_checking_jobs') && s.includes('quality_status')) {
        dbState.job.quality_status = params[0];
        dbState.job.quality_summary = JSON.parse(params[1]);
        dbState.job.status = params[2];
        return { rowCount: 1, rows: [dbState.job] };
      }
      if (s.includes('UPDATE paper_checking_jobs') && s.includes('summary_metrics')) {
        dbState.job.summary_metrics = JSON.parse(params[0]);
        return { rowCount: 1, rows: [dbState.job] };
      }
      if (s.includes('FROM paper_checking_pages WHERE id = $1 AND job_id = $2')) {
        const p = dbState.pages.find((x) => x.id === Number(params[0]) && x.job_id === Number(params[1]));
        return p ? { rowCount: 1, rows: [p] } : { rowCount: 0, rows: [] };
      }
      if (s.includes('FROM paper_checking_pages WHERE job_id = $1')) {
        return { rowCount: dbState.pages.length, rows: dbState.pages };
      }
      if (s.includes('FROM paper_checking_questions WHERE job_id = $1')) {
        return { rowCount: dbState.questions.length, rows: dbState.questions };
      }
      if (s.includes('FROM paper_checking_evaluations WHERE job_id = $1')) {
        return { rowCount: dbState.evaluations.length, rows: dbState.evaluations };
      }
      if (s.includes('FROM paper_checking_audit_logs WHERE job_id = $1')) {
        return { rowCount: dbState.auditLogs.length, rows: dbState.auditLogs };
      }
      if (s.includes('FROM paper_checking_jobs') && s.includes('shared_with_student = TRUE')) {
        if (s.includes('WHERE j.student_id = $1')) {
          return dbState.job && Number(params[0]) === dbState.job.student_id && dbState.job.shared_with_student
            ? { rowCount: 1, rows: [{ ...dbState.job, institution_name: 'Synthetic Academy' }] }
            : { rowCount: 0, rows: [] };
        }
        return dbState.job && Number(params[0]) === dbState.job.id && Number(params[1]) === dbState.job.student_id && dbState.job.shared_with_student
          ? { rowCount: 1, rows: [dbState.job] }
          : { rowCount: 0, rows: [] };
      }
      if (s.includes('FROM institutions')) {
        return { rowCount: 1, rows: [{ id: 10, name: 'Synthetic Academy', code: 'SYN-10' }] };
      }
      if (s.includes('SELECT id, name, email, roll_number, batch_id FROM users')) {
        return { rowCount: 1, rows: [{ id: 77, name: 'Synthetic Student 77', roll_number: 'SYN-001' }] };
      }
      if (s.includes('UPDATE paper_checking_jobs') && s.includes("report_status = 'draft'")) {
        dbState.job.report_status = 'draft';
        dbState.job.report_payload = JSON.parse(params[0]);
        return { rowCount: 1, rows: [dbState.job] };
      }
      if (s.includes('UPDATE paper_checking_jobs') && s.includes("report_status = 'approved'")) {
        dbState.job.report_status = 'approved';
        dbState.job.approved_at = new Date().toISOString();
        dbState.job.report_payload = JSON.parse(params[1]);
        return { rowCount: 1, rows: [dbState.job] };
      }
      if (s.includes('UPDATE paper_checking_jobs') && s.includes('shared_with_student = TRUE')) {
        dbState.job.shared_with_student = true;
        dbState.job.report_status = 'shared';
        return { rowCount: 1, rows: [dbState.job] };
      }
      return { rowCount: 0, rows: [] };
    });

    // 1. Create Checking Job with real PDF, official key JSON, and clear PNG scan
    const createRes = await runAuthorizedRoute([authInstitutionAdmin], createPaperCheckingJob, {
      params: { id: '10' },
      headers: { authorization: `Bearer ${inst10AdminToken}` },
      body: { exam_name: 'Synthetic NEET Mock', subject: 'Physics', paper_title: 'SYN Physics Unit Test', student_id: '77' },
      files: {
        question_paper: [{ buffer: qpPdf, originalname: 'paper.pdf', mimetype: 'application/pdf' }],
        answer_key: [{ buffer: officialKeyBuffer, originalname: 'official_key.json', mimetype: 'application/json' }],
        answer_pages: [{ buffer: initialScan, originalname: 'page1_orig.png', mimetype: 'image/png' }],
      },
    });
    expect(createRes.status).toBe(201);
    expect(createRes.body.pages[0].quality_status).toBe('passed');
    expect(createRes.body.pages[0].storage_path).toBeUndefined();
    expect(createRes.body.pages[0].image_url).toBe('/api/institution/10/paper-checking/jobs/501/pages/1/image');
    expect(createRes.body.pages[0].original_image_url).toBe('/api/institution/10/paper-checking/jobs/501/pages/1/image?variant=original');

    const origFileOnDisk = dbState.pages[0].original_storage_path;
    expect(fs.existsSync(origFileOnDisk)).toBe(true);

    // 2. Replace scan page -> original upload preserved on disk & history, audit log emitted
    const replRes = await runAuthorizedRoute([authInstitutionAdmin], replacePaperCheckingPage, {
      params: { id: '10', jobId: '501', pageId: '1' },
      headers: { authorization: `Bearer ${inst10AdminToken}` },
      file: { buffer: replacementScan, originalname: 'page1_replaced.png', mimetype: 'image/png' },
    });
    expect(replRes.status).toBe(200);
    expect(dbState.pages[0].original_storage_path).toBe(origFileOnDisk);
    expect(fs.existsSync(origFileOnDisk)).toBe(true);
    expect(dbState.pages[0].upload_history).toHaveLength(2);
    expect(dbState.auditLogs.some((l) => l.action === 'page_replaced')).toBe(true);

    // Authorized original scan stream works for Institution 10
    const origStream = await runAuthorizedRoute([authInstitutionAdmin], streamPaperCheckingPageImage, {
      params: { id: '10', jobId: '501', pageId: '1' },
      query: { variant: 'original' },
      headers: { authorization: `Bearer ${inst10AdminToken}` },
    });
    expect(origStream.status).toBe(200);
    expect(Buffer.compare(origStream.body, initialScan)).toBe(0);

    // 3. Cross-institution isolation: Institution 999 blocked with 403
    const crossGet = await runAuthorizedRoute([authInstitutionAdmin], getPaperCheckingJob, {
      params: { id: '10', jobId: '501' },
      headers: { authorization: `Bearer ${inst999AdminToken}` },
    });
    expect(crossGet.status).toBe(403);

    const crossImg = await runAuthorizedRoute([authInstitutionAdmin], streamPaperCheckingPageImage, {
      params: { id: '10', jobId: '501', pageId: '1' },
      headers: { authorization: `Bearer ${inst999AdminToken}` },
    });
    expect(crossImg.status).toBe(403);

    // 4. Deterministic grading + metrics verification
    const ev1 = gradeSingleEvaluation({ extracted_answer_text: 'B', ocr_confidence: 0.96, mapping_status: 'matched' }, dbState.questions[0]);
    const ev2 = gradeSingleEvaluation({ extracted_answer_text: '36 km/h', ocr_confidence: 0.95, mapping_status: 'matched' }, dbState.questions[1]);
    const ev3 = gradeSingleEvaluation({ extracted_answer_text: 'Induced emf equals rate of change of magnetic flux.', ocr_confidence: 0.92, mapping_status: 'matched' }, dbState.questions[2]);
    const ev4 = gradeSingleEvaluation({ extracted_answer_text: 'Newton second law, F = ma = 5 * 4', normalized_answer: '20', ocr_confidence: 0.93, mapping_status: 'matched' }, dbState.questions[3]);
    expect(ev1.awarded_marks).toBe(4);
    expect(ev2.awarded_marks).toBe(4);
    expect(ev3.awarded_marks).toBe(2);
    expect(ev4.awarded_marks).toBe(4);

    dbState.evaluations = [
      { id: 1, question_id: dbState.questions[0].id, question_number: '1', extracted_answer_text: 'B', ...ev1 },
      { id: 2, question_id: dbState.questions[1].id, question_number: '2', extracted_answer_text: '36 km/h', ...ev2 },
      { id: 3, question_id: dbState.questions[2].id, question_number: '3', extracted_answer_text: 'Induced emf equals rate of change of magnetic flux.', ...ev3 },
      { id: 4, question_id: dbState.questions[3].id, question_number: '4', extracted_answer_text: 'Newton second law, F = ma = 5 * 4', ...ev4 },
    ];

    const reportCheck = buildStudentPaperCheckingReport({
      job: dbState.job,
      student: { id: 77, name: 'Synthetic Student 77', roll_number: 'SYN-001' },
      questions: dbState.questions,
      evaluations: dbState.evaluations,
    });
    expect(reportCheck.metrics.marks_earned).toBe(14);
    expect(reportCheck.metrics.maximum_marks).toBe(16);
    expect(reportCheck.metrics.score_percentage).toBe(87.5);
    expect(reportCheck.metrics.partial_credit_count).toBe(1);
    expect(reportCheck.metrics.accuracy_percentage).toBe(75);

    // 5. Draft -> Approval -> Share + Student isolation
    const draftRes = await runAuthorizedRoute([authInstitutionAdmin], generateDraftPaperCheckingReport, {
      params: { id: '10', jobId: '501' },
      headers: { authorization: `Bearer ${inst10AdminToken}` },
    });
    expect(draftRes.status).toBe(200);

    const blockedPdf = await runAuthorizedRoute([authInstitutionAdmin], downloadPaperCheckingReportPdf, {
      params: { id: '10', jobId: '501' },
      headers: { authorization: `Bearer ${inst10AdminToken}` },
    });
    expect(blockedPdf.status).toBe(403);

    const beforeShareStudent = await runAuthorizedRoute([authenticate, authorize('candidate')], listStudentPaperCheckingReports, {
      headers: { authorization: `Bearer ${authorizedStudentToken}` },
    });
    expect(beforeShareStudent.status).toBe(200);
    expect(beforeShareStudent.body.reports).toHaveLength(0);

    const approveRes = await runAuthorizedRoute([authInstitutionAdmin], approvePaperCheckingReport, {
      params: { id: '10', jobId: '501' },
      headers: { authorization: `Bearer ${inst10AdminToken}` },
    });
    expect(approveRes.status).toBe(200);

    const shareRes = await runAuthorizedRoute([authInstitutionAdmin], sharePaperCheckingReport, {
      params: { id: '10', jobId: '501' },
      headers: { authorization: `Bearer ${inst10AdminToken}` },
    });
    expect(shareRes.status).toBe(200);

    const student77List = await runAuthorizedRoute([authenticate, authorize('candidate')], listStudentPaperCheckingReports, {
      headers: { authorization: `Bearer ${authorizedStudentToken}` },
    });
    expect(student77List.status).toBe(200);
    expect(student77List.body.reports).toHaveLength(1);

    const student77Pdf = await runAuthorizedRoute([authenticate, authorize('candidate')], downloadStudentPaperCheckingReportPdf, {
      params: { jobId: '501' },
      headers: { authorization: `Bearer ${authorizedStudentToken}` },
    });
    expect(student77Pdf.status).toBe(200);
    expect(student77Pdf.headers['content-type']).toBe('application/pdf');
    expect(student77Pdf.body.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const student88Pdf = await runAuthorizedRoute([authenticate, authorize('candidate')], downloadStudentPaperCheckingReportPdf, {
      params: { jobId: '501' },
      headers: { authorization: `Bearer ${otherStudentToken}` },
    });
    expect(student88Pdf.status).toBe(404);
  });
});
