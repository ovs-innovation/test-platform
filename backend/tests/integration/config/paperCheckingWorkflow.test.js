import { describe, it, expect, vi, beforeEach } from 'vitest';
import sharp from 'sharp';
import {
  analyzeScanImageQuality,
  evaluateJobScanQuality,
} from '../../../src/services/paperChecking/scanQualityService.js';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { query: (...args) => queryMock(...args), connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

import {
  createPaperCheckingJob,
  extractAndGradePaperCheckingJob,
  generateDraftPaperCheckingReport,
  updatePaperCheckingGuidance,
  approvePaperCheckingReport,
  sharePaperCheckingReport,
  downloadPaperCheckingReportPdf,
} from '../../../src/controllers/paperCheckingController.js';

function invokeHandler(handler, req) {
  return new Promise((resolve, reject) => {
    const headers = {};
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      setHeader(k, v) {
        headers[k.toLowerCase()] = v;
      },
      json(data) {
        resolve({ statusCode: this.statusCode, headers, body: data });
      },
      send(data) {
        resolve({ statusCode: this.statusCode, headers, body: data });
      },
    };
    handler(req, res, (err) => {
      if (err) reject(err);
    });
  });
}

async function createHighContrastScanBuffer(width = 1000, height = 1400) {
  const svgLines = Array.from({ length: 18 }, (_, i) => {
    const y = 140 + i * 60;
    return `<rect x="120" y="${y}" width="720" height="8" fill="#111111" />`;
  }).join('');
  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#ffffff"/>${svgLines}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

describe('Paper Checking Scan Quality & Report Approval Workflow', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('detects low resolution, blur, clipped edges, and missing pages accurately', async () => {
    const smallImg = await createHighContrastScanBuffer(320, 420);
    const lowResReport = await analyzeScanImageQuality(smallImg);
    expect(lowResReport.quality_status).toBe('failed');
    expect(lowResReport.issues.some((i) => i.code === 'low_resolution')).toBe(true);

    const sharpImg = await createHighContrastScanBuffer(1000, 1400);
    const blurryImg = await sharp(sharpImg).blur(12).png().toBuffer();
    const blurReport = await analyzeScanImageQuality(blurryImg);
    expect(blurReport.quality_status).toBe('failed');
    expect(blurReport.issues.some((i) => i.code === 'blur')).toBe(true);

    const crispReport = await analyzeScanImageQuality(sharpImg);
    expect(crispReport.quality_status).toBe('passed');

    const clippedSvg = `<svg width="1000" height="1400" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#ffffff"/><rect x="0" y="0" width="1000" height="60" fill="#000000"/><rect x="120" y="300" width="700" height="8" fill="#111111"/></svg>`;
    const clippedImg = await sharp(Buffer.from(clippedSvg)).png().toBuffer();
    const clippedReport = await analyzeScanImageQuality(clippedImg);
    expect(clippedReport.issues.some((i) => i.code === 'cut_off_edges')).toBe(true);

    // Desk shadow margin along bottom of a bright crisp phone scan should NOT hard-fail
    const deskMarginSvg = `<svg width="900" height="1600" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#f5f5f5"/><rect x="80" y="80" width="740" height="1380" fill="#ffffff"/><rect x="140" y="240" width="600" height="6" fill="#1e293b"/><rect x="0" y="1540" width="900" height="60" fill="#8b8878"/></svg>`;
    const deskMarginImg = await sharp(Buffer.from(deskMarginSvg)).png().toBuffer();
    const deskReport = await analyzeScanImageQuality(deskMarginImg);
    expect(deskReport.quality_status).not.toBe('failed');

    const missingPagesEval = evaluateJobScanQuality([
      { id: 1, page_order: 1, quality_status: 'passed', detected_page_number: 1, quality_issues: [] },
      { id: 2, page_order: 2, quality_status: 'passed', detected_page_number: 3, quality_issues: [] },
    ], 3);
    expect(missingPagesEval.can_grade).toBe(false);
    expect(missingPagesEval.job_issues.some((i) => i.code === 'missing_pages')).toBe(true);
  });

  it('blocks grading on poor scan quality (422) until replaced', async () => {
    queryMock.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('CREATE TABLE')) return { rows: [] };
      if (s.includes('INSERT INTO schema_migrations')) return { rows: [] };
      if (s.includes('FROM paper_checking_jobs WHERE id = $1 AND institution_id = $2')) {
        return { rowCount: 1, rows: [{ id: 10, institution_id: 5, status: 'quality_issues', expected_page_count: 1 }] };
      }
      if (s.includes('SELECT id, expected_page_count, status FROM paper_checking_jobs')) {
        return { rowCount: 1, rows: [{ id: 10, expected_page_count: 1, status: 'quality_issues' }] };
      }
      if (s.includes('FROM paper_checking_pages WHERE job_id = $1')) {
        return {
          rowCount: 1,
          rows: [{ id: 101, page_order: 1, quality_status: 'failed', quality_issues: [{ code: 'blur', severity: 'failed' }] }],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    const res = await invokeHandler(extractAndGradePaperCheckingJob, {
      institution_id: 5,
      params: { jobId: '10' },
      body: {},
      user: { id: 99 },
    });

    expect(res.statusCode).toBe(422);
    expect(res.body.code).toBe('POOR_SCAN_QUALITY');
  });

  it('enforces grading-review gate for draft report and admin approval gate before PDF download or student sharing', async () => {
    let currentReportStatus = 'draft';
    let currentNeedsReview = 1;

    queryMock.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('CREATE TABLE') || s.includes('INSERT INTO schema_migrations')) return { rows: [] };
      if (s.includes('FROM paper_checking_jobs WHERE id = $1 AND institution_id = $2')) {
        return {
          rowCount: 1,
          rows: [{
            id: 22,
            institution_id: 5,
            exam_name: 'NEET',
            subject: 'Physics',
            paper_title: 'Unit Test 1',
            student_id: 77,
            report_status: currentReportStatus,
            approved_at: currentReportStatus === 'approved' ? '2026-12-07T05:00:00Z' : null,
            summary_metrics: { awarded_marks: 4, max_marks: 4, percentage: 100, total_questions: 1 },
          }],
        };
      }
      if (s.includes('FROM paper_checking_questions')) {
        return { rowCount: 1, rows: [{ id: 1, question_number: '1', question_type: 'mcq', max_marks: 4 }] };
      }
      if (s.includes('FROM paper_checking_evaluations')) {
        return {
          rowCount: 1,
          rows: [{
            id: 500,
            question_id: 1,
            question_number: '1',
            grading_status: currentNeedsReview > 0 ? 'needs_review' : 'auto_graded',
            awarded_marks: currentNeedsReview > 0 ? null : 4,
            max_marks: 4,
            extracted_answer_text: 'A',
          }],
        };
      }
      if (s.includes('FROM institutions')) {
        return { rowCount: 1, rows: [{ id: 5, name: 'Vedantu Coaching', code: 'VED-5' }] };
      }
      if (s.includes('FROM users WHERE id')) {
        return { rowCount: 1, rows: [{ id: 77, name: 'Aarav', roll_number: 'VED-01' }] };
      }
      return { rowCount: 0, rows: [] };
    });

    // 1. Draft report blocked while needs_review > 0
    const blockedDraft = await invokeHandler(generateDraftPaperCheckingReport, {
      institution_id: 5,
      params: { jobId: '22' },
      user: { id: 99 },
    });
    expect(blockedDraft.statusCode).toBe(422);
    expect(blockedDraft.body.code).toBe('GRADING_REVIEW_INCOMPLETE');

    // 2. Download & Share blocked while report_status === 'draft'
    const blockedDownload = await invokeHandler(downloadPaperCheckingReportPdf, {
      institution_id: 5,
      params: { jobId: '22' },
      user: { id: 99 },
    });
    expect(blockedDownload.statusCode).toBe(403);
    expect(blockedDownload.body.code).toBe('APPROVAL_REQUIRED');

    const blockedShare = await invokeHandler(sharePaperCheckingReport, {
      institution_id: 5,
      params: { jobId: '22' },
      user: { id: 99 },
    });
    expect(blockedShare.statusCode).toBe(403);

    // 3. After review complete & admin approves, PDF download yields valid %PDF- bytes
    currentNeedsReview = 0;
    const approveRes = await invokeHandler(approvePaperCheckingReport, {
      institution_id: 5,
      params: { jobId: '22' },
      user: { id: 99 },
    });
    expect(approveRes.statusCode).toBe(200);

    currentReportStatus = 'approved';
    const pdfRes = await invokeHandler(downloadPaperCheckingReportPdf, {
      institution_id: 5,
      params: { jobId: '22' },
      user: { id: 99 },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers['content-type']).toBe('application/pdf');
    expect(Buffer.isBuffer(pdfRes.body)).toBe(true);
    expect(pdfRes.body.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('sets users(id) FK column created_by to null for institution_admin logins while preserving audit actor_id', async () => {
    let insertedCreatedBy = 'NOT_SET';
    let auditActorId = null;

    queryMock.mockImplementation(async (sql, params) => {
      const s = String(sql);
      if (s.includes('INSERT INTO paper_checking_jobs')) {
        insertedCreatedBy = params[20];
        return {
          rowCount: 1,
          rows: [{ id: 88, institution_id: 15, paper_title: 'PHYSICS WORKSHEET', status: 'created', created_by: params[20] }],
        };
      }
      if (s.includes('INSERT INTO paper_checking_audit_logs')) {
        auditActorId = params[2];
        return { rowCount: 1, rows: [{ id: 1 }] };
      }
      if (s.includes('FROM paper_checking_jobs WHERE id = $1 AND institution_id = $2')) {
        return { rowCount: 1, rows: [{ id: 88, institution_id: 15, paper_title: 'PHYSICS WORKSHEET', status: 'created' }] };
      }
      return { rowCount: 0, rows: [] };
    });

    const res = await invokeHandler(createPaperCheckingJob, {
      institution_id: 15,
      user: { id: 15, role: 'institution_admin' },
      body: { exam_name: 'NEET', subject: 'Physics', paper_title: 'PHYSICS WORKSHEET' },
      files: {},
    });

    expect(res.statusCode).toBe(201);
    expect(insertedCreatedBy).toBeNull();
    expect(auditActorId).toBe(15);
  });

  it('saves teacher_guidance, rebuilds report_payload, logs guidance_updated, and requires re-approval if already approved', async () => {
    let storedStatus = 'approved';
    let storedGuidance = {};
    let storedPayload = null;
    let auditAction = null;

    queryMock.mockImplementation(async (sql, params) => {
      const s = String(sql);
      if (s.includes('CREATE TABLE') || s.includes('INSERT INTO schema_migrations')) return { rows: [] };
      if (s.includes('FROM paper_checking_jobs WHERE id = $1 AND institution_id = $2')) {
        return {
          rowCount: 1,
          rows: [{
            id: 33,
            institution_id: 15,
            exam_name: 'NEET',
            subject: 'Physics',
            paper_title: 'Optics Practice',
            student_id: 7,
            report_status: storedStatus,
            teacher_guidance: storedGuidance,
            report_payload: storedPayload,
          }],
        };
      }
      if (s.includes('FROM paper_checking_questions')) {
        return { rowCount: 1, rows: [{ id: 1, question_number: '1', question_type: 'mcq', subject: 'Physics', max_marks: 1, correct_answer: 'B' }] };
      }
      if (s.includes('FROM paper_checking_evaluations')) {
        return { rowCount: 1, rows: [{ id: 10, question_id: 1, question_number: '1', mapping_status: 'matched', grading_status: 'auto_graded', outcome: 'correct', awarded_marks: 1, max_marks: 1, extracted_answer_text: 'B' }] };
      }
      if (s.includes('UPDATE paper_checking_jobs') && s.includes('SET teacher_guidance')) {
        storedGuidance = JSON.parse(params[0]);
        storedPayload = JSON.parse(params[1]);
        storedStatus = 'draft';
        return { rowCount: 1, rows: [] };
      }
      if (s.includes('INSERT INTO paper_checking_audit_logs')) {
        auditAction = params[4];
        return { rowCount: 1, rows: [{ id: 1 }] };
      }
      return { rowCount: 0, rows: [] };
    });

    const res = await invokeHandler(updatePaperCheckingGuidance, {
      institution_id: 15,
      params: { jobId: '33' },
      user: { id: 15, role: 'institution_admin' },
      body: {
        study_plan: [{ focus: 'Optics Sign Rules', action: 'Revise Cartesian lens convention.' }],
        learn_more_topics: [{ topic: 'Lens Maker Formula', reason: 'Practice derivation edge cases.' }],
        avoid_next_time: [{ advice: 'Avoid dropping negative signs for concave focal lengths.' }],
        overall_remarks: 'Clear steps overall; tighten final sign verification.',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.body.reapproval_required).toBe(true);
    expect(storedStatus).toBe('draft');
    expect(storedGuidance.study_plan[0].focus).toBe('Optics Sign Rules');
    expect(storedPayload.what_to_learn_more[0].topic).toBe('Lens Maker Formula');
    expect(storedPayload.teacher_remarks).toBe('Clear steps overall; tighten final sign verification.');
    expect(auditAction).toBe('guidance_updated');
  });
});
