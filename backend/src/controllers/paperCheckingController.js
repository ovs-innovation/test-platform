import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { query, withTransaction } from '../config/db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { verifyPdfMagicBytes } from '../middleware/pdfUpload.js';
import { ensurePaperCheckingSchema } from '../services/paperChecking/schemaHelper.js';
import {
  analyzeScanImageQuality,
  evaluateJobScanQuality,
  rotateScanImageBuffer,
} from '../services/paperChecking/scanQualityService.js';
import {
  parseOfficialAnswerKeyFile,
  extractQuestionsFromPaperPdf,
  generateAiDraftKeyForQuestions,
  extractAndMapAnswerPages,
  evaluateHandwrittenAnswersWithAiTeacher,
  buildFallbackLineChecks,
} from '../services/paperChecking/paperCheckingOcrService.js';
import {
  gradeSingleEvaluation,
  summarizeJobGrading,
} from '../services/paperChecking/paperGradingEngine.js';
import { generatePaperCheckingReportPdf } from '../services/paperChecking/paperCheckingPdfReportService.js';
import { buildStudentPaperCheckingReport } from '../services/paperChecking/paperCheckingReportBuilder.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const paperCheckingUploadsDir = path.resolve(__dirname, '../../uploads/paper_checking');

function ensureUploadsDir(subDir = '') {
  const dir = subDir ? path.join(paperCheckingUploadsDir, subDir) : paperCheckingUploadsDir;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

async function persistUploadedBuffer(buffer, originalName, subDir = 'scans', jobPrefix = 'pc') {
  const targetDir = ensureUploadsDir(subDir);
  const safeBase = path.basename(originalName || 'file').replace(/[^\w.-]/g, '_');
  const uniqueName = `${jobPrefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeBase}`;
  const fullPath = path.join(targetDir, uniqueName);
  await fs.promises.writeFile(fullPath, buffer);
  return {
    storage_path: fullPath,
    public_url: `/uploads/paper_checking/${subDir}/${uniqueName}`,
  };
}

function normalizeNullableInt(val) {
  if (val === undefined || val === null || val === '' || val === 'null' || val === 'unassigned') return null;
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function toSafeNumeric(val, fallback = null) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function resolveActorUserFkId(req) {
  // Institution Admin tokens put institutions.id in req.user.id (not users.id);
  // keep users(id) FK columns null for institution_admin and record actor_id + actor_role in audit logs.
  if (req?.user?.role === 'institution_admin' || req?.user?.role === 'institution') {
    return null;
  }
  return normalizeNullableInt(req?.user?.id);
}

async function resolveJobForInstitution(jobId, instId) {
  const res = await query(
    `SELECT * FROM paper_checking_jobs WHERE id = $1 AND institution_id = $2`,
    [Number(jobId), Number(instId)]
  );
  if (res.rowCount === 0) {
    throw ApiError.notFound('Paper checking job not found for this institution');
  }
  return res.rows[0];
}

async function recomputeAndPersistJobQuality(jobId) {
  const jobRes = await query(`SELECT id, expected_page_count, status FROM paper_checking_jobs WHERE id = $1`, [jobId]);
  const job = jobRes.rows[0];
  if (!job) return null;

  const pagesRes = await query(
    `SELECT * FROM paper_checking_pages WHERE job_id = $1 ORDER BY page_order ASC, id ASC`,
    [jobId]
  );
  const summary = evaluateJobScanQuality(pagesRes.rows, job.expected_page_count);
  const nextStatus =
    ['extracted', 'in_review', 'draft_ready', 'approved', 'shared'].includes(job.status)
      ? job.status
      : summary.can_grade
        ? 'quality_passed'
        : 'quality_issues';

  await query(
    `UPDATE paper_checking_jobs
     SET quality_status = $1,
         quality_summary = $2::jsonb,
         status = $3,
         updated_at = NOW()
     WHERE id = $4`,
    [summary.quality_status, JSON.stringify(summary), nextStatus, jobId]
  );

  return { pages: pagesRes.rows, summary };
}

async function recomputeJobSummary(jobId) {
  const [qRes, eRes] = await Promise.all([
    query(`SELECT * FROM paper_checking_questions WHERE job_id = $1 ORDER BY question_order ASC, id ASC`, [jobId]),
    query(`SELECT * FROM paper_checking_evaluations WHERE job_id = $1 ORDER BY sequence_index ASC, id ASC`, [jobId]),
  ]);
  const summary = summarizeJobGrading(qRes.rows, eRes.rows);
  await query(
    `UPDATE paper_checking_jobs
     SET summary_metrics = $1::jsonb,
         updated_at = NOW()
     WHERE id = $2`,
    [JSON.stringify(summary), jobId]
  );
  return { questions: qRes.rows, evaluations: eRes.rows, summary };
}

async function recordAuditLog({
  jobId,
  instId,
  req,
  action,
  entityType = 'job',
  entityId = null,
  previousValues = {},
  newValues = {},
  notes = '',
}) {
  try {
    await query(
      `INSERT INTO paper_checking_audit_logs (
         job_id, institution_id, actor_id, actor_role, action,
         entity_type, entity_id, previous_values, new_values, notes
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)`,
      [
        jobId,
        instId,
        req?.user?.id || null,
        req?.user?.role || 'institution_admin',
        action,
        entityType,
        entityId,
        JSON.stringify(previousValues || {}),
        JSON.stringify(newValues || {}),
        notes || '',
      ]
    );
  } catch {
    // Non-blocking in mocked environments without audit table query stub
  }
}

async function loadFullJobPayload(jobId, instId) {
  const job = await resolveJobForInstitution(jobId, instId);

  const [pagesRes, questionsRes, evalsRes, studentRes, batchRes, auditRes] = await Promise.all([
    query(`SELECT * FROM paper_checking_pages WHERE job_id = $1 ORDER BY page_order ASC, id ASC`, [job.id]),
    query(`SELECT * FROM paper_checking_questions WHERE job_id = $1 ORDER BY question_order ASC, id ASC`, [job.id]),
    query(`SELECT * FROM paper_checking_evaluations WHERE job_id = $1 ORDER BY sequence_index ASC, id ASC`, [job.id]),
    job.student_id
      ? query(`SELECT id, name, email, roll_number, batch_id FROM users WHERE id = $1 AND institution_id = $2`, [job.student_id, instId])
      : Promise.resolve({ rows: [] }),
    job.batch_id
      ? query(`SELECT id, COALESCE(batch_name, name) AS batch_name FROM batches WHERE id = $1 AND institution_id = $2`, [job.batch_id, instId])
      : Promise.resolve({ rows: [] }),
    query(`SELECT id, action, entity_type, entity_id, actor_id, actor_role, previous_values, new_values, notes, created_at FROM paper_checking_audit_logs WHERE job_id = $1 ORDER BY id DESC LIMIT 100`, [job.id]).catch(() => ({ rows: [] })),
  ]);

  const sanitizedPages = (pagesRes.rows || []).map(({ storage_path: _sp, original_storage_path: _osp, ...rest }) => ({
    ...rest,
    image_url: `/api/institution/${instId}/paper-checking/jobs/${job.id}/pages/${rest.id}/image`,
    original_image_url: `/api/institution/${instId}/paper-checking/jobs/${job.id}/pages/${rest.id}/image?variant=original`,
  }));

  const { question_paper_storage_path: _qpsp, answer_key_storage_path: _aksp, ...sanitizedJob } = job;
  if (sanitizedJob.question_paper_url) {
    sanitizedJob.question_paper_url = `/api/institution/${instId}/paper-checking/jobs/${job.id}/question-paper`;
  }

  return {
    job: sanitizedJob,
    student: studentRes.rows[0] || null,
    batch: batchRes.rows[0] || null,
    pages: sanitizedPages,
    questions: questionsRes.rows,
    evaluations: evalsRes.rows,
    audit_logs: auditRes.rows || [],
  };
}

/**
 * GET /api/institution/:id/paper-checking/jobs
 */
export const listPaperCheckingJobs = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const { batch_id, student_id, status } = req.query;

  const params = [instId];
  let where = 'WHERE j.institution_id = $1';

  if (batch_id && batch_id !== 'All' && !isNaN(Number(batch_id))) {
    params.push(Number(batch_id));
    where += ` AND j.batch_id = $${params.length}`;
  }
  if (student_id && student_id !== 'All' && !isNaN(Number(student_id))) {
    params.push(Number(student_id));
    where += ` AND j.student_id = $${params.length}`;
  }
  if (status && status !== 'All') {
    params.push(String(status));
    where += ` AND j.status = $${params.length}`;
  }

  const jobsRes = await query(
    `SELECT j.*,
            u.name AS student_name,
            u.roll_number AS student_roll_number,
            COALESCE(b.batch_name, b.name) AS batch_name,
            (SELECT COUNT(*)::int FROM paper_checking_pages p WHERE p.job_id = j.id) AS page_count,
            (SELECT COUNT(*)::int FROM paper_checking_questions q WHERE q.job_id = j.id) AS question_count
     FROM paper_checking_jobs j
     LEFT JOIN users u ON u.id = j.student_id
     LEFT JOIN batches b ON b.id = j.batch_id
     ${where}
     ORDER BY j.created_at DESC, j.id DESC`,
    params
  );

  res.json({ success: true, jobs: jobsRes.rows });
});

/**
 * POST /api/institution/:id/paper-checking/jobs
 * Multipart upload: question_paper (PDF), answer_key (optional), answer_pages (1..N scan images)
 */
export const createPaperCheckingJob = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const adminUserId = normalizeNullableInt(req.user?.id);
  const actorUserFkId = resolveActorUserFkId(req);

  const {
    exam_name = 'Board / Mock',
    subject = 'Physics',
    paper_title,
    test_id,
    assessment_id,
    batch_id,
    student_id,
    expected_page_count,
  } = req.body || {};

  const trimmedTitle = String(paper_title || '').trim();
  if (!trimmedTitle) {
    throw ApiError.badRequest('Paper title is required');
  }

  const normalizedBatchId = normalizeNullableInt(batch_id);
  const normalizedStudentId = normalizeNullableInt(student_id);
  const normalizedTestId = normalizeNullableInt(test_id);
  const normalizedAssessmentId = normalizeNullableInt(assessment_id);
  const normalizedExpectedPages = normalizeNullableInt(expected_page_count);

  if (normalizedStudentId) {
    const stuChk = await query(
      `SELECT id FROM users WHERE id = $1 AND institution_id = $2 AND role = 'candidate'`,
      [normalizedStudentId, instId]
    );
    if (stuChk.rowCount === 0) {
      throw ApiError.badRequest('Selected student does not belong to this institution');
    }
  }

  if (normalizedBatchId) {
    const batchChk = await query(
      `SELECT id FROM batches WHERE id = $1 AND institution_id = $2`,
      [normalizedBatchId, instId]
    );
    if (batchChk.rowCount === 0) {
      throw ApiError.badRequest('Selected batch does not belong to this institution');
    }
  }

  const questionPaperFile = req.files?.question_paper?.[0] || null;
  const answerKeyFile = req.files?.answer_key?.[0] || null;
  const answerPageFiles = Array.isArray(req.files?.answer_pages) ? req.files.answer_pages : [];

  let qpUrl = null;
  let qpFilename = null;
  let qpStoragePath = null;
  let qpBuffer = null;

  if (questionPaperFile) {
    qpBuffer = questionPaperFile.buffer;
    const isPdf = await verifyPdfMagicBytes(qpBuffer);
    if (!isPdf) {
      throw ApiError.badRequest('Question paper must be a valid PDF file.');
    }
    const stored = await persistUploadedBuffer(qpBuffer, questionPaperFile.originalname, 'papers', 'qp');
    qpUrl = stored.public_url;
    qpStoragePath = stored.storage_path;
    qpFilename = questionPaperFile.originalname;
  }

  let akUrl = null;
  let akFilename = null;
  let akStoragePath = null;
  let officialKeyEntries = {};
  let hasOfficialKey = false;

  if (answerKeyFile) {
    const storedAk = await persistUploadedBuffer(answerKeyFile.buffer, answerKeyFile.originalname, 'keys', 'ak');
    akUrl = storedAk.public_url;
    akStoragePath = storedAk.storage_path;
    akFilename = answerKeyFile.originalname;
    const parsedKey = await parseOfficialAnswerKeyFile(answerKeyFile.buffer, answerKeyFile.originalname);
    officialKeyEntries = parsedKey.entries || {};
    hasOfficialKey = parsedKey.count > 0;
  }

  // Extract questions immediately if a question paper PDF was supplied
  let extractedQuestions = [];
  if (qpBuffer) {
    const qpParsed = await extractQuestionsFromPaperPdf(qpBuffer, {
      examName: exam_name,
      subject,
      officialKeyEntries,
      useAi: true,
    });
    extractedQuestions = qpParsed.questions || [];
  } else if (hasOfficialKey) {
    const qpParsed = await extractQuestionsFromPaperPdf(Buffer.alloc(0), {
      examName: exam_name,
      subject,
      officialKeyEntries,
      useAi: false,
    });
    extractedQuestions = qpParsed.questions || [];
  }

  const identityStatus = normalizedStudentId ? 'manually_assigned' : 'unmatched';
  const keySource = hasOfficialKey ? 'official_upload' : 'none';
  const keyApproved = hasOfficialKey;
  const checkingMode = hasOfficialKey
    ? 'official_key'
    : (req.body?.checking_mode === 'official_key' ? 'official_key' : 'ai_teacher');

  const jobRes = await query(
    `INSERT INTO paper_checking_jobs (
       institution_id, exam_name, subject, paper_title, test_id, assessment_id,
       batch_id, student_id, identity_status, expected_page_count,
       status, quality_status, key_source, key_approved,
       question_paper_url, question_paper_filename, question_paper_storage_path,
       answer_key_url, answer_key_filename, answer_key_storage_path, created_by, checking_mode
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
     RETURNING *`,
    [
      instId,
      String(exam_name).trim(),
      String(subject).trim(),
      trimmedTitle,
      normalizedTestId,
      normalizedAssessmentId,
      normalizedBatchId,
      normalizedStudentId,
      identityStatus,
      normalizedExpectedPages,
      answerPageFiles.length > 0 ? 'scans_uploaded' : 'created',
      answerPageFiles.length > 0 ? 'pending' : 'pending',
      keySource,
      keyApproved,
      qpUrl,
      qpFilename,
      qpStoragePath,
      akUrl,
      akFilename,
      akStoragePath,
      actorUserFkId,
      checkingMode,
    ]
  );

  const job = jobRes.rows[0];

  // Insert extracted questions
  for (let i = 0; i < extractedQuestions.length; i++) {
    const q = extractedQuestions[i];
    await query(
      `INSERT INTO paper_checking_questions (
         job_id, question_number, question_order, question_type, question_text,
         options, max_marks, negative_marks, correct_answer, tolerance,
         allowed_units, unit_rule, allow_partial_marks, rubric_points,
         step_breakdown, key_source, key_approved, subject, topic, solution_steps, concept_to_revise
       ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14::jsonb,$15::jsonb,$16,$17,$18,$19,$20,$21)`,
      [
        job.id,
        String(q.question_number || i + 1),
        q.question_order || i + 1,
        q.question_type || 'short_answer',
        q.question_text || '',
        JSON.stringify(q.options || []),
        Number.isFinite(Number(q.max_marks)) ? Number(q.max_marks) : 0,
        Number.isFinite(Number(q.negative_marks)) ? Number(q.negative_marks) : 0,
        q.correct_answer ?? null,
        toSafeNumeric(q.tolerance, null),
        JSON.stringify(q.allowed_units || []),
        q.unit_rule ? JSON.stringify(q.unit_rule) : null,
        Boolean(q.allow_partial_marks),
        JSON.stringify(q.rubric_points || []),
        q.step_breakdown ? JSON.stringify(q.step_breakdown) : null,
        q.key_source || keySource,
        Boolean(q.key_approved),
        q.subject || String(subject).trim() || null,
        q.topic || null,
        q.solution_steps || null,
        q.concept_to_revise || null,
      ]
    );
  }

  // Persist & inspect answer sheet scan pages (always preserving original upload reference & history)
  for (let idx = 0; idx < answerPageFiles.length; idx++) {
    const f = answerPageFiles[idx];
    const storedPage = await persistUploadedBuffer(f.buffer, f.originalname, 'scans', `job${job.id}_p${idx + 1}`);
    const quality = await analyzeScanImageQuality(f.buffer);
    const historyEntry = [
      {
        version: 1,
        action: 'initial_upload',
        image_url: storedPage.public_url,
        storage_path: storedPage.storage_path,
        filename: f.originalname,
        uploaded_by: adminUserId,
        uploaded_at: new Date().toISOString(),
      },
    ];
    await query(
      `INSERT INTO paper_checking_pages (
         job_id, page_order, original_filename, image_url, storage_path,
         original_image_url, original_storage_path, original_upload_filename, upload_history,
         mime_type, width, height, rotation_applied, quality_status, quality_metrics, quality_issues
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb)`,
      [
        job.id,
        idx + 1,
        f.originalname,
        storedPage.public_url,
        storedPage.storage_path,
        storedPage.public_url,
        storedPage.storage_path,
        f.originalname,
        JSON.stringify(historyEntry),
        f.mimetype || 'image/jpeg',
        quality.width,
        quality.height,
        0,
        quality.quality_status,
        JSON.stringify(quality.metrics),
        JSON.stringify(quality.issues),
      ]
    );
  }

  if (answerPageFiles.length > 0) {
    await recomputeAndPersistJobQuality(job.id);
  }
  await recomputeJobSummary(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'job_created',
    entityType: 'job',
    entityId: job.id,
    newValues: {
      exam_name,
      subject,
      paper_title: trimmedTitle,
      student_id: normalizedStudentId,
      question_count: extractedQuestions.length,
      page_count: answerPageFiles.length,
    },
  });

  const payload = await loadFullJobPayload(job.id, instId);
  res.status(201).json({ success: true, ...payload });
});

/**
 * GET /api/institution/:id/paper-checking/jobs/:jobId
 */
export const getPaperCheckingJob = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const payload = await loadFullJobPayload(req.params.jobId, req.institution_id);
  res.json({ success: true, ...payload });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/pages
 * Uploads 1..N additional scan pages in order.
 */
export const uploadAdditionalAnswerPages = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const job = await resolveJobForInstitution(req.params.jobId, req.institution_id);
  const files = Array.isArray(req.files) ? req.files : req.files?.answer_pages || (req.file ? [req.file] : []);

  if (!files || files.length === 0) {
    throw ApiError.badRequest('Please select one or more answer sheet scan images to upload.');
  }

  const maxRes = await query(`SELECT COALESCE(MAX(page_order), 0)::int AS max_order FROM paper_checking_pages WHERE job_id = $1`, [job.id]);
  let nextOrder = Number(maxRes.rows[0]?.max_order || 0) + 1;

  for (const f of files) {
    const storedPage = await persistUploadedBuffer(f.buffer, f.originalname, 'scans', `job${job.id}_p${nextOrder}`);
    const quality = await analyzeScanImageQuality(f.buffer);
    const historyEntry = [
      {
        version: 1,
        action: 'initial_upload',
        image_url: storedPage.public_url,
        storage_path: storedPage.storage_path,
        filename: f.originalname,
        uploaded_by: req.user?.id || null,
        uploaded_at: new Date().toISOString(),
      },
    ];
    await query(
      `INSERT INTO paper_checking_pages (
         job_id, page_order, original_filename, image_url, storage_path,
         original_image_url, original_storage_path, original_upload_filename, upload_history,
         mime_type, width, height, rotation_applied, quality_status, quality_metrics, quality_issues
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb)`,
      [
        job.id,
        nextOrder++,
        f.originalname,
        storedPage.public_url,
        storedPage.storage_path,
        storedPage.public_url,
        storedPage.storage_path,
        f.originalname,
        JSON.stringify(historyEntry),
        f.mimetype || 'image/jpeg',
        quality.width,
        quality.height,
        0,
        quality.quality_status,
        JSON.stringify(quality.metrics),
        JSON.stringify(quality.issues),
      ]
    );
  }

  await recomputeAndPersistJobQuality(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId: req.institution_id,
    req,
    action: 'pages_uploaded',
    entityType: 'page',
    newValues: { count: files.length },
  });
  const payload = await loadFullJobPayload(job.id, req.institution_id);
  res.json({ success: true, ...payload });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/pages/:pageId/replace
 * Replaces a poor/blurry/cut-off scan page and re-evaluates scan quality.
 */
export const replacePaperCheckingPage = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const job = await resolveJobForInstitution(req.params.jobId, req.institution_id);
  const pageId = Number(req.params.pageId);

  const pageRes = await query(`SELECT * FROM paper_checking_pages WHERE id = $1 AND job_id = $2`, [pageId, job.id]);
  if (pageRes.rowCount === 0) {
    throw ApiError.notFound('Scan page not found for this checking job');
  }

  const file = req.file || req.files?.file?.[0] || req.files?.answer_pages?.[0];
  if (!file) {
    throw ApiError.badRequest('Replacement scan image file is required');
  }

  const existingPage = pageRes.rows[0];
  const stored = await persistUploadedBuffer(file.buffer, file.originalname, 'scans', `job${job.id}_repl`);
  const quality = await analyzeScanImageQuality(file.buffer);
  const prevHistory = Array.isArray(existingPage.upload_history) ? existingPage.upload_history : [];
  const nextHistory = [
    ...prevHistory,
    {
      version: prevHistory.length + 1,
      action: 'replaced',
      image_url: stored.public_url,
      storage_path: stored.storage_path,
      filename: file.originalname,
      uploaded_by: req.user?.id || null,
      uploaded_at: new Date().toISOString(),
    },
  ];

  await query(
    `UPDATE paper_checking_pages
     SET original_filename = $1,
         image_url = $2,
         storage_path = $3,
         original_image_url = COALESCE(original_image_url, $4),
         original_storage_path = COALESCE(original_storage_path, $5),
         original_upload_filename = COALESCE(original_upload_filename, $6),
         upload_history = $7::jsonb,
         mime_type = $8,
         width = $9,
         height = $10,
         rotation_applied = 0,
         is_replaced = TRUE,
         quality_status = $11,
         quality_metrics = $12::jsonb,
         quality_issues = $13::jsonb,
         ocr_raw_text = NULL,
         ocr_confidence = NULL,
         ocr_status = 'pending',
         updated_at = NOW()
     WHERE id = $14 AND job_id = $15`,
    [
      file.originalname,
      stored.public_url,
      stored.storage_path,
      existingPage.image_url,
      existingPage.storage_path,
      existingPage.original_filename,
      JSON.stringify(nextHistory),
      file.mimetype || 'image/jpeg',
      quality.width,
      quality.height,
      quality.quality_status,
      JSON.stringify(quality.metrics),
      JSON.stringify(quality.issues),
      pageId,
      job.id,
    ]
  );

  await recomputeAndPersistJobQuality(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId: req.institution_id,
    req,
    action: 'page_replaced',
    entityType: 'page',
    entityId: pageId,
    previousValues: { filename: existingPage.original_filename, quality_status: existingPage.quality_status },
    newValues: { filename: file.originalname, quality_status: quality.quality_status, original_preserved: true },
  });
  const payload = await loadFullJobPayload(job.id, req.institution_id);
  res.json({ success: true, ...payload });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/pages/:pageId/rotate
 */
export const rotatePaperCheckingPage = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const job = await resolveJobForInstitution(req.params.jobId, req.institution_id);
  const pageId = Number(req.params.pageId);
  const degrees = Number(req.body?.degrees ?? 90);

  const pageRes = await query(`SELECT * FROM paper_checking_pages WHERE id = $1 AND job_id = $2`, [pageId, job.id]);
  if (pageRes.rowCount === 0) {
    throw ApiError.notFound('Scan page not found');
  }
  const page = pageRes.rows[0];
  if (!page.storage_path || !fs.existsSync(page.storage_path)) {
    throw ApiError.badRequest('Local scan file unavailable for rotation; upload a replacement scan.');
  }

  const origBuf = await fs.promises.readFile(page.storage_path);
  const rotatedBuf = await rotateScanImageBuffer(origBuf, degrees);
  const stored = await persistUploadedBuffer(rotatedBuf, page.original_filename || 'rotated.jpg', 'scans', `job${job.id}_rot`);
  const quality = await analyzeScanImageQuality(rotatedBuf);

  const prevHistory = Array.isArray(page.upload_history) ? page.upload_history : [];
  const nextHistory = [
    ...prevHistory,
    {
      version: prevHistory.length + 1,
      action: `rotated_${degrees}`,
      image_url: stored.public_url,
      storage_path: stored.storage_path,
      filename: page.original_filename || 'rotated.jpg',
      uploaded_by: req.user?.id || null,
      uploaded_at: new Date().toISOString(),
    },
  ];

  await query(
    `UPDATE paper_checking_pages
     SET image_url = $1,
         storage_path = $2,
         original_image_url = COALESCE(original_image_url, $3),
         original_storage_path = COALESCE(original_storage_path, $4),
         original_upload_filename = COALESCE(original_upload_filename, $5),
         upload_history = $6::jsonb,
         mime_type = 'image/jpeg',
         width = $7,
         height = $8,
         rotation_applied = (rotation_applied + $9) % 360,
         quality_status = $10,
         quality_metrics = $11::jsonb,
         quality_issues = $12::jsonb,
         updated_at = NOW()
     WHERE id = $13 AND job_id = $14`,
    [
      stored.public_url,
      stored.storage_path,
      page.image_url,
      page.storage_path,
      page.original_filename,
      JSON.stringify(nextHistory),
      quality.width,
      quality.height,
      degrees,
      quality.quality_status,
      JSON.stringify(quality.metrics),
      JSON.stringify(quality.issues),
      pageId,
      job.id,
    ]
  );

  await recomputeAndPersistJobQuality(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId: req.institution_id,
    req,
    action: 'page_rotated',
    entityType: 'page',
    entityId: pageId,
    newValues: { degrees, quality_status: quality.quality_status, original_preserved: true },
  });
  const payload = await loadFullJobPayload(job.id, req.institution_id);
  res.json({ success: true, ...payload });
});

/**
 * PUT /api/institution/:id/paper-checking/jobs/:jobId/pages/reorder
 */
export const reorderPaperCheckingPages = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const job = await resolveJobForInstitution(req.params.jobId, req.institution_id);
  const pageIds = Array.isArray(req.body?.page_ids) ? req.body.page_ids.map(Number) : [];
  if (pageIds.length === 0) {
    throw ApiError.badRequest('page_ids array is required');
  }

  await withTransaction(async (client) => {
    for (let i = 0; i < pageIds.length; i++) {
      await client.query(
        `UPDATE paper_checking_pages SET page_order = $1, updated_at = NOW() WHERE id = $2 AND job_id = $3`,
        [i + 1, pageIds[i], job.id]
      );
    }
  });

  await recomputeAndPersistJobQuality(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId: req.institution_id,
    req,
    action: 'pages_reordered',
    entityType: 'page',
    newValues: { page_ids: pageIds },
  });
  const payload = await loadFullJobPayload(job.id, req.institution_id);
  res.json({ success: true, ...payload });
});

/**
 * DELETE /api/institution/:id/paper-checking/jobs/:jobId/pages/:pageId
 */
export const deletePaperCheckingPage = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const job = await resolveJobForInstitution(req.params.jobId, req.institution_id);
  const pageId = Number(req.params.pageId);
  await query(`DELETE FROM paper_checking_pages WHERE id = $1 AND job_id = $2`, [pageId, job.id]);

  const rem = await query(`SELECT id FROM paper_checking_pages WHERE job_id = $1 ORDER BY page_order ASC, id ASC`, [job.id]);
  for (let i = 0; i < rem.rows.length; i++) {
    await query(`UPDATE paper_checking_pages SET page_order = $1 WHERE id = $2`, [i + 1, rem.rows[i].id]);
  }

  await recomputeAndPersistJobQuality(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId: req.institution_id,
    req,
    action: 'page_deleted',
    entityType: 'page',
    entityId: pageId,
  });
  const payload = await loadFullJobPayload(job.id, req.institution_id);
  res.json({ success: true, ...payload });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/quality-check
 */
export const runJobQualityCheck = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const job = await resolveJobForInstitution(req.params.jobId, req.institution_id);
  if (req.body?.expected_page_count !== undefined) {
    await query(`UPDATE paper_checking_jobs SET expected_page_count = $1 WHERE id = $2`, [
      normalizeNullableInt(req.body.expected_page_count),
      job.id,
    ]);
  }

  const pagesRes = await query(`SELECT * FROM paper_checking_pages WHERE job_id = $1 ORDER BY page_order ASC`, [job.id]);
  for (const p of pagesRes.rows) {
    if (p.storage_path && fs.existsSync(p.storage_path)) {
      const buf = await fs.promises.readFile(p.storage_path);
      const q = await analyzeScanImageQuality(buf);
      await query(
        `UPDATE paper_checking_pages
         SET width = $1, height = $2, quality_status = $3, quality_metrics = $4::jsonb, quality_issues = $5::jsonb, updated_at = NOW()
         WHERE id = $6`,
        [q.width, q.height, q.quality_status, JSON.stringify(q.metrics), JSON.stringify(q.issues), p.id]
      );
    }
  }

  await recomputeAndPersistJobQuality(job.id);
  const payload = await loadFullJobPayload(job.id, req.institution_id);
  res.json({ success: true, ...payload });
});

/**
 * PUT /api/institution/:id/paper-checking/jobs/:jobId/assign-student
 */
export const assignPaperCheckingStudent = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);
  const studentId = normalizeNullableInt(req.body?.student_id);
  const batchId = req.body?.batch_id !== undefined ? normalizeNullableInt(req.body.batch_id) : job.batch_id;

  if (!studentId) {
    throw ApiError.badRequest('A valid student_id is required to assign identity.');
  }

  const stuRes = await query(
    `SELECT id, batch_id FROM users WHERE id = $1 AND institution_id = $2 AND role = 'candidate'`,
    [studentId, instId]
  );
  if (stuRes.rowCount === 0) {
    throw ApiError.notFound('Student not found in this institution');
  }

  const resolvedBatchId = batchId || stuRes.rows[0].batch_id || null;
  await query(
    `UPDATE paper_checking_jobs
     SET student_id = $1,
         batch_id = $2,
         identity_status = 'manually_assigned',
         updated_at = NOW()
     WHERE id = $3`,
    [studentId, resolvedBatchId, job.id]
  );

  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'student_assigned',
    entityType: 'job',
    entityId: job.id,
    previousValues: { student_id: job.student_id, batch_id: job.batch_id, identity_status: job.identity_status },
    newValues: { student_id: studentId, batch_id: resolvedBatchId, identity_status: 'manually_assigned' },
  });
  const payload = await loadFullJobPayload(job.id, instId);
  res.json({ success: true, ...payload });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/generate-ai-key
 * Drafts an answer key ONLY when no official key exists, marking it unapproved until admin verification.
 */
export const generateAiDraftKeyForJob = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);

  const qRes = await query(`SELECT * FROM paper_checking_questions WHERE job_id = $1 ORDER BY question_order ASC, id ASC`, [job.id]);
  if (qRes.rowCount === 0) {
    throw ApiError.badRequest('Extract or add paper questions first before drafting an AI key.');
  }

  const draftMap = await generateAiDraftKeyForQuestions(qRes.rows, {
    examName: job.exam_name,
    subject: job.subject,
  });

  await withTransaction(async (client) => {
    for (const q of qRes.rows) {
      if (q.key_source === 'official_upload' && q.key_approved) continue;
      const draft = draftMap.get(String(q.question_number));
      if (!draft) continue;
      await client.query(
        `UPDATE paper_checking_questions
         SET correct_answer = $1,
             tolerance = $2,
             allowed_units = $3::jsonb,
             rubric_points = $4::jsonb,
             step_breakdown = $5::jsonb,
             key_source = 'ai_draft',
             key_approved = FALSE,
             updated_at = NOW()
         WHERE id = $6`,
        [
          draft.correct_answer ?? null,
          draft.tolerance !== undefined && draft.tolerance !== null ? Number(draft.tolerance) : null,
          JSON.stringify(Array.isArray(draft.allowed_units) ? draft.allowed_units : []),
          JSON.stringify(Array.isArray(draft.rubric_points) ? draft.rubric_points : []),
          draft.step_breakdown && typeof draft.step_breakdown === 'object' ? JSON.stringify(draft.step_breakdown) : null,
          q.id,
        ]
      );
    }

    await client.query(
      `UPDATE paper_checking_jobs
       SET key_source = 'ai_draft',
           key_approved = FALSE,
           updated_at = NOW()
       WHERE id = $1`,
      [job.id]
    );
  });

  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'ai_key_drafted',
    entityType: 'job',
    entityId: job.id,
    newValues: { key_source: 'ai_draft', key_approved: false },
  });
  const payload = await loadFullJobPayload(job.id, instId);
  res.json({
    success: true,
    message: 'AI-drafted key generated. Admin verification & approval is required before grading.',
    ...payload,
  });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/approve-key
 * Admin verifies and approves the answer key & marking scheme, then re-runs deterministic grading.
 */
export const approvePaperCheckingKey = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);

  await query(
    `UPDATE paper_checking_questions
     SET key_approved = TRUE, updated_at = NOW()
     WHERE job_id = $1`,
    [job.id]
  );
  await query(
    `UPDATE paper_checking_jobs
     SET key_approved = TRUE,
         key_approved_by = $1,
         key_approved_at = NOW(),
         updated_at = NOW()
     WHERE id = $2`,
    [resolveActorUserFkId(req), job.id]
  );

  await runDeterministicGradingPass(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'key_approved',
    entityType: 'job',
    entityId: job.id,
    previousValues: { key_approved: Boolean(job.key_approved) },
    newValues: { key_approved: true },
  });
  const payload = await loadFullJobPayload(job.id, instId);
  res.json({ success: true, ...payload });
});

/**
 * PUT /api/institution/:id/paper-checking/jobs/:jobId/questions/:questionId
 */
export const updatePaperCheckingQuestion = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);
  const questionId = Number(req.params.questionId);

  const qRes = await query(`SELECT * FROM paper_checking_questions WHERE id = $1 AND job_id = $2`, [questionId, job.id]);
  if (qRes.rowCount === 0) {
    throw ApiError.notFound('Question not found in checking job');
  }
  const existing = qRes.rows[0];
  const body = req.body || {};

  await query(
    `UPDATE paper_checking_questions
     SET question_type = $1,
         question_text = $2,
         max_marks = $3,
         negative_marks = $4,
         correct_answer = $5,
         tolerance = $6,
         allowed_units = $7::jsonb,
         unit_rule = $8::jsonb,
         allow_partial_marks = $9,
         rubric_points = $10::jsonb,
         step_breakdown = $11::jsonb,
         key_source = $12,
         key_approved = $13,
         subject = $14,
         topic = $15,
         solution_steps = $16,
         concept_to_revise = $17,
         updated_at = NOW()
     WHERE id = $18 AND job_id = $19`,
    [
      body.question_type || existing.question_type,
      body.question_text !== undefined ? body.question_text : existing.question_text,
      body.max_marks !== undefined ? Number(body.max_marks) : existing.max_marks,
      body.negative_marks !== undefined ? Number(body.negative_marks) : existing.negative_marks,
      body.correct_answer !== undefined ? body.correct_answer : existing.correct_answer,
      body.tolerance !== undefined ? (body.tolerance === null || body.tolerance === '' ? null : Number(body.tolerance)) : existing.tolerance,
      JSON.stringify(body.allowed_units !== undefined ? body.allowed_units : (existing.allowed_units || [])),
      body.unit_rule !== undefined ? (body.unit_rule ? JSON.stringify(body.unit_rule) : null) : (existing.unit_rule ? JSON.stringify(existing.unit_rule) : null),
      body.allow_partial_marks !== undefined ? Boolean(body.allow_partial_marks) : existing.allow_partial_marks,
      JSON.stringify(body.rubric_points !== undefined ? body.rubric_points : (existing.rubric_points || [])),
      body.step_breakdown !== undefined ? (body.step_breakdown ? JSON.stringify(body.step_breakdown) : null) : (existing.step_breakdown ? JSON.stringify(existing.step_breakdown) : null),
      body.key_source || (existing.key_source === 'none' ? 'manual' : existing.key_source),
      body.key_approved !== undefined ? Boolean(body.key_approved) : existing.key_approved,
      body.subject !== undefined ? body.subject : existing.subject,
      body.topic !== undefined ? (body.topic || null) : existing.topic,
      body.solution_steps !== undefined ? (body.solution_steps || null) : existing.solution_steps,
      body.concept_to_revise !== undefined ? (body.concept_to_revise || null) : existing.concept_to_revise,
      questionId,
      job.id,
    ]
  );

  await runDeterministicGradingPass(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'question_updated',
    entityType: 'question',
    entityId: questionId,
    previousValues: { correct_answer: existing.correct_answer, tolerance: existing.tolerance, key_approved: existing.key_approved },
    newValues: { correct_answer: body.correct_answer ?? existing.correct_answer, tolerance: body.tolerance ?? existing.tolerance, key_approved: body.key_approved ?? existing.key_approved },
  });
  const payload = await loadFullJobPayload(job.id, instId);
  res.json({ success: true, ...payload });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/questions
 * Manually adds a paper question & marking rule (useful for scanned papers without text layers).
 */
export const addPaperCheckingQuestion = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);
  const body = req.body || {};

  const maxOrderRes = await query(
    `SELECT COALESCE(MAX(question_order), 0)::int AS max_order FROM paper_checking_questions WHERE job_id = $1`,
    [job.id]
  );
  const nextOrder = Number(maxOrderRes.rows[0]?.max_order || 0) + 1;
  const qNum = String(body.question_number || nextOrder).trim();

  const ins = await query(
    `INSERT INTO paper_checking_questions (
       job_id, question_number, question_order, question_type, question_text,
       options, max_marks, negative_marks, correct_answer, tolerance,
       allowed_units, unit_rule, allow_partial_marks, rubric_points,
       step_breakdown, key_source, key_approved, subject, topic, solution_steps, concept_to_revise
     ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14::jsonb,$15::jsonb,'manual',$16,$17,$18,$19,$20)
     RETURNING id`,
    [
      job.id,
      qNum,
      nextOrder,
      body.question_type || 'short_answer',
      body.question_text || `Question ${qNum}`,
      JSON.stringify(Array.isArray(body.options) ? body.options : []),
      Number(body.max_marks ?? 4),
      Number(body.negative_marks ?? 0),
      body.correct_answer || null,
      body.tolerance !== undefined && body.tolerance !== '' && body.tolerance !== null ? Number(body.tolerance) : null,
      JSON.stringify(Array.isArray(body.allowed_units) ? body.allowed_units : []),
      body.unit_rule ? JSON.stringify(body.unit_rule) : null,
      Boolean(body.allow_partial_marks),
      JSON.stringify(Array.isArray(body.rubric_points) ? body.rubric_points : []),
      body.step_breakdown ? JSON.stringify(body.step_breakdown) : null,
      Boolean(body.key_approved),
      body.subject || job.subject || null,
      body.topic || null,
      body.solution_steps || null,
      body.concept_to_revise || null,
    ]
  );

  await runDeterministicGradingPass(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'question_added',
    entityType: 'question',
    entityId: ins.rows[0]?.id || null,
    newValues: { question_number: qNum, question_type: body.question_type || 'short_answer' },
  });
  const payload = await loadFullJobPayload(job.id, instId);
  res.status(201).json({ success: true, ...payload });
});

/**
 * DELETE /api/institution/:id/paper-checking/jobs/:jobId/questions/:questionId
 */
export const deletePaperCheckingQuestion = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);
  const questionId = Number(req.params.questionId);

  await query(`DELETE FROM paper_checking_questions WHERE id = $1 AND job_id = $2`, [questionId, job.id]);
  await runDeterministicGradingPass(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'question_deleted',
    entityType: 'question',
    entityId: questionId,
  });
  const payload = await loadFullJobPayload(job.id, instId);
  res.json({ success: true, ...payload });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/answer-key
 * Allows uploading/updating an Official Answer Key & Marking Scheme file after job creation.
 */
export const uploadPaperCheckingAnswerKey = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);
  const file = req.file || req.files?.file?.[0] || req.files?.answer_key?.[0];
  if (!file) {
    throw ApiError.badRequest('Answer key file (.pdf, .json, .csv, or .txt) is required');
  }

  const stored = await persistUploadedBuffer(file.buffer, file.originalname, 'keys', `job${job.id}_ak`);
  const parsedKey = await parseOfficialAnswerKeyFile(file.buffer, file.originalname);
  const entries = parsedKey.entries || {};

  await withTransaction(async (client) => {
    const existingRes = await client.query(
      `SELECT * FROM paper_checking_questions WHERE job_id = $1 ORDER BY question_order ASC, id ASC`,
      [job.id]
    );
    const byNum = new Map(existingRes.rows.map((q) => [String(q.question_number), q]));
    let nextOrder = existingRes.rows.length + 1;

    for (const [qNum, entry] of Object.entries(entries)) {
      const existingQ = byNum.get(String(qNum));
      if (existingQ) {
        await client.query(
          `UPDATE paper_checking_questions
           SET question_type = COALESCE($1, question_type),
               max_marks = COALESCE($2, max_marks),
               negative_marks = COALESCE($3, negative_marks),
               correct_answer = COALESCE($4, correct_answer),
               tolerance = COALESCE($5, tolerance),
               allowed_units = COALESCE($6::jsonb, allowed_units),
               unit_rule = COALESCE($7::jsonb, unit_rule),
               allow_partial_marks = COALESCE($8, allow_partial_marks),
               rubric_points = COALESCE($9::jsonb, rubric_points),
               step_breakdown = COALESCE($10::jsonb, step_breakdown),
               key_source = 'official_upload',
               key_approved = TRUE,
               updated_at = NOW()
           WHERE id = $11`,
          [
            entry.question_type || null,
            entry.max_marks ?? null,
            entry.negative_marks ?? null,
            entry.correct_answer ?? null,
            entry.tolerance ?? null,
            entry.allowed_units ? JSON.stringify(entry.allowed_units) : null,
            entry.unit_rule ? JSON.stringify(entry.unit_rule) : null,
            entry.allow_partial_marks !== undefined ? entry.allow_partial_marks : null,
            entry.rubric_points ? JSON.stringify(entry.rubric_points) : null,
            entry.step_breakdown ? JSON.stringify(entry.step_breakdown) : null,
            existingQ.id,
          ]
        );
      } else {
        await client.query(
          `INSERT INTO paper_checking_questions (
             job_id, question_number, question_order, question_type, question_text,
             max_marks, negative_marks, correct_answer, tolerance, allowed_units,
             unit_rule, allow_partial_marks, rubric_points, step_breakdown,
             key_source, key_approved, subject
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13::jsonb,$14::jsonb,'official_upload',TRUE,$15)`,
          [
            job.id,
            String(qNum),
            nextOrder++,
            entry.question_type || 'short_answer',
            `Question ${qNum}`,
            entry.max_marks ?? 0,
            entry.negative_marks ?? 0,
            entry.correct_answer ?? null,
            entry.tolerance ?? null,
            JSON.stringify(entry.allowed_units || []),
            entry.unit_rule ? JSON.stringify(entry.unit_rule) : null,
            Boolean(entry.allow_partial_marks),
            JSON.stringify(entry.rubric_points || []),
            entry.step_breakdown ? JSON.stringify(entry.step_breakdown) : null,
            job.subject || null,
          ]
        );
      }
    }

    await client.query(
      `UPDATE paper_checking_jobs
       SET answer_key_url = $1,
           answer_key_filename = $2,
           answer_key_storage_path = $3,
           key_source = 'official_upload',
           key_approved = $4,
           checking_mode = 'official_key',
           updated_at = NOW()
       WHERE id = $5`,
      [stored.public_url, file.originalname, stored.storage_path, parsedKey.count > 0, job.id]
    );
  });

  await runDeterministicGradingPass(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'official_key_uploaded',
    entityType: 'job',
    entityId: job.id,
    newValues: { filename: file.originalname, matched_entries: parsedKey.count },
  });
  const payload = await loadFullJobPayload(job.id, instId);
  res.json({ success: true, ...payload });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/evaluations
 * Allows admin to manually add a missed handwritten answer region for review & grading.
 */
export const addManualPaperCheckingEvaluation = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);
  const body = req.body || {};

  const seqRes = await query(`SELECT COALESCE(MAX(sequence_index), 0)::int AS max_seq FROM paper_checking_evaluations WHERE job_id = $1`, [job.id]);
  const nextSeq = Number(seqRes.rows[0]?.max_seq || 0) + 1;

  let qId = normalizeNullableInt(body.question_id);
  let qNum = body.question_number ? String(body.question_number).trim() : null;
  let maxMarks = null;
  if (qId || qNum) {
    const qLookup = qId
      ? await query(`SELECT id, question_number, max_marks FROM paper_checking_questions WHERE id = $1 AND job_id = $2`, [qId, job.id])
      : await query(`SELECT id, question_number, max_marks FROM paper_checking_questions WHERE question_number = $1 AND job_id = $2`, [qNum, job.id]);
    if (qLookup.rows[0]) {
      qId = qLookup.rows[0].id;
      qNum = qLookup.rows[0].question_number;
      maxMarks = Number(qLookup.rows[0].max_marks);
    }
  }

  const pageId = normalizeNullableInt(body.page_id);
  const ins = await query(
    `INSERT INTO paper_checking_evaluations (
       job_id, page_id, question_id, question_number, sequence_index,
       extracted_answer_text, ocr_confidence, ocr_status, mapping_status,
       grading_status, outcome, max_marks
     ) VALUES ($1,$2,$3,$4,$5,$6,1.0,'high',$7,'needs_review','needs_review',$8)
     RETURNING id`,
    [
      job.id,
      pageId,
      qId,
      qNum,
      nextSeq,
      String(body.extracted_answer_text || ''),
      qId ? 'manually_verified' : 'unmapped',
      maxMarks,
    ]
  );

  await runDeterministicGradingPass(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'region_added_manually',
    entityType: 'evaluation',
    entityId: ins.rows[0]?.id || null,
    newValues: { page_id: pageId, question_number: qNum },
  });
  const payload = await loadFullJobPayload(job.id, instId);
  res.status(201).json({ success: true, ...payload });
});

async function runDeterministicGradingPass(jobId) {
  const [qRes, eRes] = await Promise.all([
    query(`SELECT * FROM paper_checking_questions WHERE job_id = $1 ORDER BY question_order ASC, id ASC`, [jobId]),
    query(`SELECT * FROM paper_checking_evaluations WHERE job_id = $1 ORDER BY sequence_index ASC, id ASC`, [jobId]),
  ]);

  const qById = new Map(qRes.rows.map((q) => [String(q.id), q]));
  const qByNum = new Map(qRes.rows.map((q) => [String(q.question_number), q]));

  for (const ev of eRes.rows) {
    const matchedQ = (ev.question_id && qById.get(String(ev.question_id))) || (ev.question_number && qByNum.get(String(ev.question_number))) || null;
    const graded = gradeSingleEvaluation(ev, matchedQ);

    await query(
      `UPDATE paper_checking_evaluations
       SET question_id = $1,
           ocr_status = $2,
           mapping_status = $3,
           grading_status = $4,
           outcome = $5,
           awarded_marks = $6,
           max_marks = $7,
           review_reasons = $8::jsonb,
           rubric_evaluation = $9::jsonb,
           step_evaluation = $10::jsonb,
           updated_at = NOW()
       WHERE id = $11`,
      [
        matchedQ ? matchedQ.id : null,
        graded.ocr_status,
        graded.mapping_status,
        graded.grading_status,
        graded.outcome,
        graded.awarded_marks,
        graded.max_marks,
        JSON.stringify(graded.review_reasons || []),
        JSON.stringify(graded.rubric_evaluation || []),
        graded.step_evaluation ? JSON.stringify(graded.step_evaluation) : null,
        ev.id,
      ]
    );
  }

  return recomputeJobSummary(jobId);
}

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/extract-and-grade
 * Gate: asks admin to replace poor scans before grading unless explicitly acknowledged.
 */
export const extractAndGradePaperCheckingJob = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);
  const acknowledgeWarning = Boolean(req.body?.acknowledge_quality_warning);

  // Re-evaluate scan quality first
  const { pages, summary: qualitySummary } = await recomputeAndPersistJobQuality(job.id);
  if (pages.length === 0) {
    throw ApiError.badRequest('Upload at least one answer sheet scan before running extraction and grading.');
  }

  if (!qualitySummary.can_grade && !acknowledgeWarning) {
    return res.status(422).json({
      success: false,
      code: 'POOR_SCAN_QUALITY',
      message: 'One or more scans failed quality checks (blur, low resolution, cut-off edges, or missing pages). Please replace poor scans before grading.',
      quality_summary: qualitySummary,
    });
  }

  const questionsRes = await query(`SELECT * FROM paper_checking_questions WHERE job_id = $1 ORDER BY question_order ASC, id ASC`, [job.id]);
  let questionsList = questionsRes.rows || [];

  let questionPaperBuffer = null;
  if (job.question_paper_storage_path && fs.existsSync(job.question_paper_storage_path)) {
    questionPaperBuffer = await fs.promises.readFile(job.question_paper_storage_path).catch(() => null);
  }

  // If no questions were extracted yet from the uploaded Question Paper PDF, extract them now
  if (questionsList.length === 0 && questionPaperBuffer) {
    const qpParsed = await extractQuestionsFromPaperPdf(questionPaperBuffer, {
      examName: job.exam_name,
      subject: job.subject,
      useAi: true,
    }).catch(() => ({ questions: [] }));

    const extractedQs = qpParsed.questions || [];
    for (let i = 0; i < extractedQs.length; i++) {
      const q = extractedQs[i];
      const insQ = await query(
        `INSERT INTO paper_checking_questions (
           job_id, question_number, question_order, question_type, question_text,
           options, max_marks, negative_marks, correct_answer, tolerance,
           allowed_units, unit_rule, allow_partial_marks, rubric_points,
           step_breakdown, key_source, key_approved, subject, topic, solution_steps, concept_to_revise
         ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14::jsonb,$15::jsonb,$16,$17,$18,$19,$20,$21)
         RETURNING *`,
        [
          job.id,
          String(q.question_number || i + 1),
          q.question_order || i + 1,
          q.question_type || 'short_answer',
          q.question_text || '',
          JSON.stringify(q.options || []),
          Number.isFinite(Number(q.max_marks)) ? Number(q.max_marks) : 0,
          Number.isFinite(Number(q.negative_marks)) ? Number(q.negative_marks) : 0,
          q.correct_answer ?? null,
          toSafeNumeric(q.tolerance, null),
          JSON.stringify(q.allowed_units || []),
          q.unit_rule ? JSON.stringify(q.unit_rule) : null,
          Boolean(q.allow_partial_marks),
          JSON.stringify(q.rubric_points || []),
          q.step_breakdown ? JSON.stringify(q.step_breakdown) : null,
          q.key_source || 'none',
          Boolean(q.key_approved),
          q.subject || job.subject || null,
          q.topic || null,
          q.solution_steps || null,
          q.concept_to_revise || null,
        ]
      );
      if (insQ.rows[0]) questionsList.push(insQ.rows[0]);
    }
  }

  const extracted = await extractAndMapAnswerPages({
    pages,
    questions: questionsList,
    examName: job.exam_name,
    subject: job.subject,
  });

  // Run AI Teacher line-by-line & step-wise checking automatically when official key is not required/provided
  const shouldRunAiTeacher =
    job.checking_mode !== 'official_key' ||
    questionsList.some((q) => !q.key_approved);

  const aiTeacherResult = shouldRunAiTeacher && (extracted.regions.length > 0 || questionsList.length > 0)
    ? await evaluateHandwrittenAnswersWithAiTeacher({
        job,
        pages,
        questions: questionsList,
        regions: extracted.regions,
        questionPaperBuffer,
      })
    : { evaluationsBySeq: new Map(), evaluationsByQuestionNum: new Map(), usedAi: false };

  // Persist page OCR results & detect roll number
  let detectedRoll = null;
  for (const p of extracted.pages) {
    if (!detectedRoll && p.detected_roll_number) {
      detectedRoll = p.detected_roll_number;
    }
    await query(
      `UPDATE paper_checking_pages
       SET detected_page_number = COALESCE($1, detected_page_number),
           detected_roll_number = COALESCE($2, detected_roll_number),
           ocr_raw_text = $3,
           ocr_confidence = $4,
           ocr_status = $5,
           updated_at = NOW()
       WHERE id = $6`,
      [
        p.detected_page_number,
        p.detected_roll_number,
        p.ocr_raw_text,
        p.ocr_confidence,
        p.ocr_status,
        p.page_id,
      ]
    );
  }

  // Resolve student identity ONLY if not manually assigned & uniquely matched
  let nextStudentId = job.student_id;
  let nextIdentityStatus = job.identity_status || 'unmatched';
  if (!nextStudentId && detectedRoll) {
    const matchRes = await query(
      `SELECT id, batch_id FROM users
       WHERE institution_id = $1 AND role = 'candidate'
         AND LOWER(TRIM(COALESCE(roll_number, ''))) = LOWER(TRIM($2))`,
      [instId, detectedRoll]
    );
    if (matchRes.rowCount === 1) {
      nextStudentId = matchRes.rows[0].id;
      nextIdentityStatus = 'matched';
    } else if (matchRes.rowCount > 1) {
      nextIdentityStatus = 'multiple_candidates';
    } else {
      nextIdentityStatus = 'unmatched';
    }
  }

  const qByNum = new Map(questionsList.map((q) => [String(q.question_number), q]));

  // Replace previous automated extractions cleanly on full extraction pass
  await withTransaction(async (client) => {
    await client.query(`DELETE FROM paper_checking_evaluations WHERE job_id = $1`, [job.id]);

    // When AI Teacher returned clean per-question evaluations aligned to extracted paper questions,
    // persist 1-to-1 per-question cards in paper order so every question is properly visible.
    if (questionsList.length > 0 && aiTeacherResult.evaluationsByQuestionNum?.size > 0) {
      let seq = 1;
      for (const q of questionsList) {
        const qKey = String(q.question_number);
        const aiEval = aiTeacherResult.evaluationsByQuestionNum.get(qKey) || null;
        const matchedOcr = extracted.regions.find((r) => String(r.question_number) === qKey) || null;
        const studentWritten = aiEval?.student_written_answer ?? matchedOcr?.extracted_answer_text ?? '';
        const isOfficialApproved = Boolean(q.key_approved && q.key_source === 'official_upload');

        if (
          aiEval &&
          !q.correct_answer &&
          aiEval.proposed_correct_answer &&
          q.key_source !== 'official_upload'
        ) {
          await client.query(
            `UPDATE paper_checking_questions
             SET correct_answer = $1,
                 key_source = CASE WHEN key_source = 'none' THEN 'ai_teacher' ELSE key_source END,
                 updated_at = NOW()
             WHERE id = $2`,
            [aiEval.proposed_correct_answer, q.id]
          );
        }

        const useAiGrade = Boolean(aiEval && !isOfficialApproved && !matchedOcr?.is_illegible);
        await client.query(
          `INSERT INTO paper_checking_evaluations (
             job_id, page_id, question_id, question_number, sequence_index, bounding_box,
             extracted_answer_text, normalized_answer, detected_unit, ocr_confidence, ocr_status,
             mapping_status, grading_status, outcome, awarded_marks, max_marks,
             step_evaluation, line_by_line_checks, ai_teacher_summary,
             where_went_wrong, correct_method_steps, concept_to_revise, avoid_next_time,
             has_diagram, is_crossed_out, is_illegible, unclear_digits_or_units, out_of_order
           ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18::jsonb,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
          [
            job.id,
            aiEval?.page_id || matchedOcr?.page_id || pages[0]?.id || null,
            q.id,
            qKey,
            seq++,
            matchedOcr?.bounding_box ? JSON.stringify(matchedOcr.bounding_box) : null,
            studentWritten,
            matchedOcr?.normalized_answer ?? null,
            matchedOcr?.detected_unit ?? null,
            matchedOcr?.ocr_confidence ?? (aiEval ? 0.92 : 0.85),
            matchedOcr?.ocr_status ?? 'high',
            'matched',
            useAiGrade ? 'ai_graded' : 'pending',
            useAiGrade ? aiEval.outcome : 'pending',
            useAiGrade ? aiEval.awarded_marks : null,
            Number(q.max_marks ?? 0),
            null,
            '[]',
            aiEval?.ai_teacher_summary || null,
            aiEval?.where_went_wrong || null,
            aiEval?.correct_method_steps || null,
            aiEval?.concept_to_revise || null,
            aiEval?.avoid_next_time || null,
            Boolean(matchedOcr?.has_diagram),
            Boolean(matchedOcr?.is_crossed_out),
            Boolean(matchedOcr?.is_illegible),
            Boolean(matchedOcr?.unclear_digits_or_units),
            Boolean(matchedOcr?.out_of_order),
          ]
        );
      }
    } else {
      for (const r of extracted.regions) {
        const aiEval = aiTeacherResult.evaluationsBySeq.get(Number(r.sequence_index)) || null;
        const effectiveQNum = r.question_number || aiEval?.question_number || null;
        const matchedQ = effectiveQNum ? qByNum.get(String(effectiveQNum)) || null : null;
        const effectiveMappingStatus = (r.mapping_status === 'unmapped' && matchedQ) ? 'matched' : r.mapping_status;
        const canApplyAiGrade = Boolean(
          aiEval &&
          !(matchedQ && matchedQ.key_approved && matchedQ.key_source === 'official_upload') &&
          !r.is_illegible &&
          (effectiveMappingStatus !== 'unmapped' || Boolean(matchedQ))
        );

        if (
          canApplyAiGrade &&
          matchedQ &&
          !matchedQ.correct_answer &&
          aiEval.proposed_correct_answer &&
          matchedQ.key_source !== 'official_upload'
        ) {
          await client.query(
            `UPDATE paper_checking_questions
             SET correct_answer = $1,
                 key_source = CASE WHEN key_source = 'none' THEN 'ai_teacher' ELSE key_source END,
                 updated_at = NOW()
             WHERE id = $2`,
            [aiEval.proposed_correct_answer, matchedQ.id]
          );
        }

        await client.query(
          `INSERT INTO paper_checking_evaluations (
             job_id, page_id, question_id, question_number, sequence_index, bounding_box,
             extracted_answer_text, normalized_answer, detected_unit, ocr_confidence, ocr_status,
             mapping_status, grading_status, outcome, awarded_marks, max_marks,
             step_evaluation, line_by_line_checks, ai_teacher_summary,
             where_went_wrong, correct_method_steps, concept_to_revise, avoid_next_time,
             has_diagram, is_crossed_out, is_illegible, unclear_digits_or_units, out_of_order
           ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18::jsonb,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
          [
            job.id,
            r.page_id,
            matchedQ ? matchedQ.id : null,
            effectiveQNum,
            r.sequence_index,
            r.bounding_box ? JSON.stringify(r.bounding_box) : null,
            aiEval?.student_written_answer || r.extracted_answer_text,
            r.normalized_answer,
            r.detected_unit,
            r.ocr_confidence,
            r.ocr_status,
            effectiveMappingStatus,
            canApplyAiGrade ? 'ai_graded' : 'pending',
            canApplyAiGrade ? aiEval.outcome : 'pending',
            canApplyAiGrade ? aiEval.awarded_marks : null,
            matchedQ ? Number(matchedQ.max_marks) : (aiEval?.max_marks ?? null),
            null,
            '[]',
            aiEval?.ai_teacher_summary || null,
            aiEval?.where_went_wrong || null,
            aiEval?.correct_method_steps || null,
            aiEval?.concept_to_revise || null,
            aiEval?.avoid_next_time || null,
            Boolean(r.has_diagram),
            Boolean(r.is_crossed_out),
            Boolean(r.is_illegible),
            Boolean(r.unclear_digits_or_units),
            Boolean(r.out_of_order),
          ]
        );
      }
    }

    await client.query(
      `UPDATE paper_checking_jobs
       SET student_id = $1,
           detected_roll_number = COALESCE($2, detected_roll_number),
           identity_status = $3,
           status = 'in_review',
           report_status = 'not_generated',
           updated_at = NOW()
       WHERE id = $4`,
      [nextStudentId, detectedRoll, nextIdentityStatus, job.id]
    );
  });

  // Re-check missing-page sequence gaps if detected_page_number came back from OCR
  await recomputeAndPersistJobQuality(job.id);
  await runDeterministicGradingPass(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'ocr_extracted',
    entityType: 'job',
    entityId: job.id,
    newValues: { regions_count: extracted.regions.length, detected_roll_number: detectedRoll, identity_status: nextIdentityStatus },
  });

  const payload = await loadFullJobPayload(job.id, instId);
  res.json({ success: true, ...payload });
});

/**
 * PUT /api/institution/:id/paper-checking/jobs/:jobId/evaluations/:evalId
 * Lets admin correct OCR text, reassign question mapping, adjust marks / rubric / steps, or approve manual review.
 */
export const updatePaperCheckingEvaluation = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);
  const evalId = Number(req.params.evalId);

  const evRes = await query(`SELECT * FROM paper_checking_evaluations WHERE id = $1 AND job_id = $2`, [evalId, job.id]);
  if (evRes.rowCount === 0) {
    throw ApiError.notFound('Evaluation region not found');
  }
  const existing = evRes.rows[0];
  const body = req.body || {};

  let nextQId = existing.question_id;
  let nextQNum = existing.question_number;
  let resolvedQuestion = null;
  if (body.question_id !== undefined || body.question_number !== undefined) {
    const qLookup = body.question_id
      ? await query(`SELECT * FROM paper_checking_questions WHERE id = $1 AND job_id = $2`, [Number(body.question_id), job.id])
      : body.question_number
        ? await query(`SELECT * FROM paper_checking_questions WHERE question_number = $1 AND job_id = $2`, [String(body.question_number), job.id])
        : { rows: [] };
    if (qLookup.rows[0]) {
      resolvedQuestion = qLookup.rows[0];
      nextQId = resolvedQuestion.id;
      nextQNum = resolvedQuestion.question_number;
    } else if (body.question_number !== undefined) {
      nextQId = null;
      nextQNum = body.question_number ? String(body.question_number) : null;
    }
  } else if (nextQId) {
    const qLookup = await query(`SELECT * FROM paper_checking_questions WHERE id = $1 AND job_id = $2`, [nextQId, job.id]);
    resolvedQuestion = qLookup.rows[0] || null;
  }

  const nextMaxMarks = resolvedQuestion
    ? Number(resolvedQuestion.max_marks ?? existing.max_marks ?? 4)
    : Number(existing.max_marks ?? 4);
  const minAllowedMarks = resolvedQuestion?.negative_marks
    ? -Math.abs(Number(resolvedQuestion.negative_marks))
    : 0;

  const nextExtractedText = body.extracted_answer_text !== undefined ? String(body.extracted_answer_text) : existing.extracted_answer_text;
  const nextNormalized = body.normalized_answer !== undefined ? body.normalized_answer : existing.normalized_answer;
  const nextMappingStatus = body.mapping_status || (nextQId ? 'manually_verified' : existing.mapping_status);
  const acceptAiMarks = Boolean(body.accept_ai_marks);
  const hasManualMarks =
    acceptAiMarks ||
    (body.awarded_marks !== undefined && body.awarded_marks !== null && body.awarded_marks !== '');
  const rawAwardedMarks = acceptAiMarks
    ? (body.awarded_marks !== undefined && body.awarded_marks !== null && body.awarded_marks !== ''
        ? Number(body.awarded_marks)
        : Number(existing.awarded_marks ?? 0))
    : (hasManualMarks ? Number(body.awarded_marks) : existing.awarded_marks);
  const resolvedAwardedMarks =
    rawAwardedMarks !== null && rawAwardedMarks !== undefined && Number.isFinite(Number(rawAwardedMarks))
      ? Number(Math.max(minAllowedMarks, Math.min(nextMaxMarks, Number(rawAwardedMarks))).toFixed(2))
      : rawAwardedMarks;
  const nextLineChecks = Array.isArray(body.line_by_line_checks)
    ? body.line_by_line_checks
    : (Array.isArray(existing.line_by_line_checks) ? existing.line_by_line_checks : []);
  const nextAiSummary = body.ai_teacher_summary !== undefined
    ? body.ai_teacher_summary
    : existing.ai_teacher_summary;

  const updatedRow = {
    ...existing,
    question_id: nextQId,
    question_number: nextQNum,
    max_marks: nextMaxMarks,
    extracted_answer_text: nextExtractedText,
    normalized_answer: nextNormalized,
    detected_unit: body.detected_unit !== undefined ? body.detected_unit : existing.detected_unit,
    ocr_confidence: body.ocr_confidence !== undefined ? Number(body.ocr_confidence) : existing.ocr_confidence,
    ocr_status: body.ocr_status || ((body.clear_review_flags || acceptAiMarks) ? 'high' : existing.ocr_status),
    mapping_status: nextMappingStatus,
    has_diagram: body.has_diagram !== undefined ? Boolean(body.has_diagram) : ((body.clear_review_flags || acceptAiMarks) ? false : existing.has_diagram),
    is_crossed_out: body.is_crossed_out !== undefined ? Boolean(body.is_crossed_out) : ((body.clear_review_flags || acceptAiMarks) ? false : existing.is_crossed_out),
    is_illegible: body.is_illegible !== undefined ? Boolean(body.is_illegible) : ((body.clear_review_flags || acceptAiMarks) ? false : existing.is_illegible),
    unclear_digits_or_units: body.unclear_digits_or_units !== undefined ? Boolean(body.unclear_digits_or_units) : ((body.clear_review_flags || acceptAiMarks) ? false : existing.unclear_digits_or_units),
    rubric_evaluation: body.rubric_evaluation !== undefined ? body.rubric_evaluation : existing.rubric_evaluation,
    step_evaluation: body.step_evaluation !== undefined ? body.step_evaluation : existing.step_evaluation,
    line_by_line_checks: nextLineChecks,
    ai_teacher_summary: nextAiSummary,
    grading_status: hasManualMarks ? 'admin_overridden' : (body.regrade ? 'pending' : existing.grading_status),
    awarded_marks: resolvedAwardedMarks,
    outcome: body.outcome || (hasManualMarks ? (Number(resolvedAwardedMarks) >= nextMaxMarks && nextMaxMarks > 0 ? 'correct' : Number(resolvedAwardedMarks) > 0 ? 'partial' : 'wrong') : existing.outcome),
    admin_notes: body.admin_notes !== undefined ? String(body.admin_notes) : existing.admin_notes,
  };

  let finalResult = updatedRow;
  if (!hasManualMarks) {
    const qLookup = resolvedQuestion || (nextQId
      ? (await query(`SELECT * FROM paper_checking_questions WHERE id = $1`, [nextQId])).rows[0] || null
      : null);
    const graded = gradeSingleEvaluation(updatedRow, qLookup);
    finalResult = { ...updatedRow, ...graded };
  }

  await query(
    `UPDATE paper_checking_evaluations
     SET question_id = $1,
         question_number = $2,
         extracted_answer_text = $3,
         normalized_answer = $4,
         detected_unit = $5,
         ocr_status = $6,
         mapping_status = $7,
         grading_status = $8,
         outcome = $9,
         awarded_marks = $10,
         max_marks = $11,
         review_reasons = $12::jsonb,
         rubric_evaluation = $13::jsonb,
         step_evaluation = $14::jsonb,
         has_diagram = $15,
         is_crossed_out = $16,
         is_illegible = $17,
         unclear_digits_or_units = $18,
         admin_notes = $19,
         where_went_wrong = $20,
         correct_method_steps = $21,
         concept_to_revise = $22,
         avoid_next_time = $23,
         reviewed_by = $24,
         reviewed_at = NOW(),
         line_by_line_checks = $27::jsonb,
         ai_teacher_summary = $28,
         updated_at = NOW()
     WHERE id = $25 AND job_id = $26`,
    [
      finalResult.question_id,
      finalResult.question_number,
      finalResult.extracted_answer_text,
      finalResult.normalized_answer,
      finalResult.detected_unit,
      finalResult.ocr_status,
      finalResult.mapping_status,
      finalResult.grading_status,
      finalResult.outcome,
      finalResult.awarded_marks,
      finalResult.max_marks,
      JSON.stringify(finalResult.review_reasons || []),
      JSON.stringify(finalResult.rubric_evaluation || []),
      finalResult.step_evaluation ? JSON.stringify(finalResult.step_evaluation) : null,
      Boolean(finalResult.has_diagram),
      Boolean(finalResult.is_crossed_out),
      Boolean(finalResult.is_illegible),
      Boolean(finalResult.unclear_digits_or_units),
      finalResult.admin_notes || '',
      body.where_went_wrong !== undefined ? (body.where_went_wrong || null) : existing.where_went_wrong,
      body.correct_method_steps !== undefined ? (body.correct_method_steps || null) : existing.correct_method_steps,
      body.concept_to_revise !== undefined ? (body.concept_to_revise || null) : existing.concept_to_revise,
      body.avoid_next_time !== undefined ? (body.avoid_next_time || null) : existing.avoid_next_time,
      resolveActorUserFkId(req),
      evalId,
      job.id,
      JSON.stringify(finalResult.line_by_line_checks || []),
      finalResult.ai_teacher_summary || null,
    ]
  );

  // If evaluation changed, reset report_status back to not_generated so draft report stays consistent
  await query(
    `UPDATE paper_checking_jobs
     SET report_status = CASE WHEN report_status IN ('approved', 'shared', 'draft') THEN 'not_generated' ELSE report_status END,
         updated_at = NOW()
     WHERE id = $1`,
    [job.id]
  );

  await recomputeJobSummary(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: hasManualMarks ? 'marks_overridden' : (nextExtractedText !== existing.extracted_answer_text ? 'ocr_corrected' : 'mapping_corrected'),
    entityType: 'evaluation',
    entityId: evalId,
    previousValues: {
      question_number: existing.question_number,
      extracted_answer_text: existing.extracted_answer_text,
      awarded_marks: existing.awarded_marks,
      grading_status: existing.grading_status,
    },
    newValues: {
      question_number: finalResult.question_number,
      extracted_answer_text: finalResult.extracted_answer_text,
      awarded_marks: finalResult.awarded_marks,
      grading_status: finalResult.grading_status,
    },
    notes: finalResult.admin_notes || '',
  });
  const payload = await loadFullJobPayload(job.id, instId);
  res.json({ success: true, ...payload });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/regrade
 */
export const regradePaperCheckingJob = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);
  await runDeterministicGradingPass(job.id);
  const payload = await loadFullJobPayload(job.id, instId);
  res.json({ success: true, ...payload });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/confirm-ai-marks
 * Teacher accepts & signs off on all AI-checked question marks after reviewing.
 */
export const confirmPaperCheckingAiMarks = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);

  const actorFk = resolveActorUserFkId(req);
  const upd = await query(
    `UPDATE paper_checking_evaluations
     SET grading_status = 'admin_overridden',
         reviewed_by = COALESCE($1, reviewed_by),
         reviewed_at = NOW(),
         review_reasons = '[]'::jsonb,
         updated_at = NOW()
     WHERE job_id = $2
       AND grading_status = 'ai_graded'
       AND awarded_marks IS NOT NULL`,
    [actorFk, job.id]
  );

  await recomputeJobSummary(job.id);
  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'ai_marks_confirmed',
    entityType: 'job',
    entityId: job.id,
    newValues: { confirmed_count: upd.rowCount || 0 },
  });

  const payload = await loadFullJobPayload(job.id, instId);
  res.json({
    success: true,
    confirmed_count: upd.rowCount || 0,
    ...payload,
  });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/generate-draft-report
 * Allowed ONLY after grading review is complete (needs_review_count === 0).
 */
export const generateDraftPaperCheckingReport = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);

  const { summary } = await recomputeJobSummary(job.id);
  if (summary.total_regions === 0) {
    throw ApiError.badRequest('Extract and grade the answer sheet before creating a draft report.');
  }
  if (!summary.review_complete) {
    return res.status(422).json({
      success: false,
      code: 'GRADING_REVIEW_INCOMPLETE',
      message: summary.unconfigured_marks_count > 0
        ? `Set maximum marks for ${summary.unconfigured_marks_count} question(s) before creating the draft report.`
        : `${summary.needs_review_count + summary.pending_count} item(s) still require manual review before creating the draft report.`,
      summary,
    });
  }

  const full = await loadFullJobPayload(job.id, instId);
  const reportPayload = buildStudentPaperCheckingReport({
    job: { ...full.job, report_status: 'draft' },
    student: full.student,
    batch: full.batch,
    questions: full.questions,
    evaluations: full.evaluations,
  });

  await query(
    `UPDATE paper_checking_jobs
     SET report_status = 'draft',
         status = 'draft_ready',
         draft_report_generated_at = NOW(),
         report_payload = $1::jsonb,
         approved_by = NULL,
         approved_at = NULL,
         updated_at = NOW()
     WHERE id = $2`,
    [JSON.stringify(reportPayload), job.id]
  );

  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'draft_report_created',
    entityType: 'report',
    entityId: job.id,
    newValues: { report_status: 'draft', marks_earned: reportPayload.metrics?.marks_earned, maximum_marks: reportPayload.metrics?.maximum_marks },
  });
  const payload = await loadFullJobPayload(job.id, instId);
  res.json({ success: true, ...payload });
});

/**
 * PUT /api/institution/:id/paper-checking/jobs/:jobId/report-guidance
 * Author or update teacher-curated Study Plan, What to Learn More, Things to Avoid & Mentor Remarks.
 * Enforces the Admin Approval gate: editing an approved/shared report reverts status to draft until re-approved.
 */
export const updatePaperCheckingGuidance = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);

  const rawBody = req.body && typeof req.body === 'object' ? req.body : {};
  const normalizeStudyPlan = (items) => (Array.isArray(items) ? items : [])
    .map((item) => ({
      focus: String(item?.focus || '').trim().slice(0, 120),
      action: String(item?.action || '').trim().slice(0, 400),
    }))
    .filter((item) => item.focus || item.action)
    .slice(0, 10)
    .map((item, idx) => ({
      step: idx + 1,
      focus: item.focus || `Focus Area ${idx + 1}`,
      action: item.action || item.focus,
    }));

  const normalizeLearnMore = (items) => (Array.isArray(items) ? items : [])
    .map((item) => (typeof item === 'string'
      ? { topic: item.trim().slice(0, 140), reason: '' }
      : {
          topic: String(item?.topic || '').trim().slice(0, 140),
          reason: String(item?.reason || '').trim().slice(0, 350),
        }))
    .filter((item) => item.topic)
    .slice(0, 10)
    .map((item) => ({
      topic: item.topic,
      reason: item.reason || 'Recommended by evaluator for deeper practice',
    }));

  const normalizeAvoidNextTime = (items) => (Array.isArray(items) ? items : [])
    .map((item) => (typeof item === 'string'
      ? { advice: item.trim().slice(0, 400), question_number: null }
      : {
          advice: String(item?.advice || '').trim().slice(0, 400),
          question_number: item?.question_number ? String(item.question_number).trim().slice(0, 20) : null,
        }))
    .filter((item) => item.advice)
    .slice(0, 10);

  const guidancePayload = {
    study_plan: normalizeStudyPlan(rawBody.study_plan),
    learn_more_topics: normalizeLearnMore(rawBody.learn_more_topics),
    avoid_next_time: normalizeAvoidNextTime(rawBody.avoid_next_time),
    overall_remarks: String(rawBody.overall_remarks || '').trim().slice(0, 1000),
  };

  const hasExistingReport = ['draft', 'approved', 'shared'].includes(job.report_status);
  const reapprovalRequired = ['approved', 'shared'].includes(job.report_status);

  if (hasExistingReport) {
    const full = await loadFullJobPayload(job.id, instId);
    const rebuiltReport = buildStudentPaperCheckingReport({
      job: { ...full.job, teacher_guidance: guidancePayload, report_status: 'draft' },
      student: full.student,
      batch: full.batch,
      questions: full.questions,
      evaluations: full.evaluations,
    });

    await query(
      `UPDATE paper_checking_jobs
       SET teacher_guidance = $1::jsonb,
           report_payload = $2::jsonb,
           report_status = 'draft',
           status = CASE WHEN status IN ('approved', 'shared') THEN 'draft_ready' ELSE status END,
           approved_by = NULL,
           approved_at = NULL,
           shared_with_student = false,
           shared_at = NULL,
           updated_at = NOW()
       WHERE id = $3`,
      [JSON.stringify(guidancePayload), JSON.stringify(rebuiltReport), job.id]
    );
  } else {
    await query(
      `UPDATE paper_checking_jobs
       SET teacher_guidance = $1::jsonb,
           updated_at = NOW()
       WHERE id = $2`,
      [JSON.stringify(guidancePayload), job.id]
    );
  }

  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'guidance_updated',
    entityType: 'report',
    entityId: job.id,
    previousValues: job.teacher_guidance || {},
    newValues: guidancePayload,
    notes: reapprovalRequired ? 'Approved/shared report reverted to draft for re-approval after guidance edit.' : null,
  });

  const payload = await loadFullJobPayload(job.id, instId);
  res.json({ success: true, reapproval_required: reapprovalRequired, ...payload });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/approve-report
 * Admin approval required before downloading or sharing with student.
 */
export const approvePaperCheckingReport = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);

  if (job.report_status !== 'draft' && job.report_status !== 'approved' && job.report_status !== 'shared') {
    throw ApiError.badRequest('Create the draft report after grading review before approving.');
  }

  const { summary } = await recomputeJobSummary(job.id);
  if (!summary.review_complete) {
    throw ApiError.badRequest('All items needing review must be resolved before report approval.');
  }

  const full = await loadFullJobPayload(job.id, instId);
  const reportPayload = buildStudentPaperCheckingReport({
    job: { ...full.job, report_status: 'approved' },
    student: full.student,
    batch: full.batch,
    questions: full.questions,
    evaluations: full.evaluations,
  });

  await query(
    `UPDATE paper_checking_jobs
     SET report_status = 'approved',
         status = 'approved',
         approved_by = $1,
         approved_at = NOW(),
         report_payload = $2::jsonb,
         updated_at = NOW()
     WHERE id = $3`,
    [resolveActorUserFkId(req), JSON.stringify(reportPayload), job.id]
  );

  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'report_approved',
    entityType: 'report',
    entityId: job.id,
    previousValues: { report_status: job.report_status },
    newValues: { report_status: 'approved' },
  });
  const payload = await loadFullJobPayload(job.id, instId);
  res.json({ success: true, ...payload });
});

/**
 * POST /api/institution/:id/paper-checking/jobs/:jobId/share-report
 * Shares an approved report with the assigned student.
 */
export const sharePaperCheckingReport = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);

  if (job.report_status !== 'approved' && job.report_status !== 'shared') {
    return res.status(403).json({
      success: false,
      code: 'APPROVAL_REQUIRED',
      message: 'Admin approval is required before sharing this report with the student.',
    });
  }
  if (!job.student_id) {
    throw ApiError.badRequest('Assign a student to this checking job before sharing the report.');
  }

  await query(
    `UPDATE paper_checking_jobs
     SET shared_with_student = TRUE,
         shared_at = COALESCE(shared_at, NOW()),
         report_status = 'shared',
         status = 'shared',
         updated_at = NOW()
     WHERE id = $1`,
    [job.id]
  );

  const awarded = job.summary_metrics?.awarded_marks ?? 0;
  const maxM = job.summary_metrics?.max_marks ?? 0;
  await query(
    `INSERT INTO notifications (user_id, title, body, type)
     VALUES ($1, $2, $3, 'paper_checking_report')`,
    [
      job.student_id,
      `Checked Paper Report Ready: ${job.paper_title}`,
      `Your ${job.subject} (${job.exam_name}) answer sheet has been checked and approved. Score: ${awarded}/${maxM}. View your detailed report in Analytics & Reports.`,
    ]
  ).catch(() => {});

  await recordAuditLog({
    jobId: job.id,
    instId,
    req,
    action: 'report_shared',
    entityType: 'report',
    entityId: job.id,
    newValues: { student_id: job.student_id, report_status: 'shared' },
  });
  const payload = await loadFullJobPayload(job.id, instId);
  res.json({ success: true, ...payload });
});

/**
 * GET /api/institution/:id/paper-checking/jobs/:jobId/report/pdf
 * Requires admin approval before download.
 */
export const downloadPaperCheckingReportPdf = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const instId = req.institution_id;
  const job = await resolveJobForInstitution(req.params.jobId, instId);

  if (job.report_status !== 'approved' && job.report_status !== 'shared') {
    return res.status(403).json({
      success: false,
      code: 'APPROVAL_REQUIRED',
      message: 'Draft report cannot be downloaded until approved by an Institution Admin.',
    });
  }

  const [instRes, payload] = await Promise.all([
    query(`SELECT id, name, code FROM institutions WHERE id = $1`, [instId]),
    loadFullJobPayload(job.id, instId),
  ]);

  const pdfBuffer = await generatePaperCheckingReportPdf({
    institution: instRes.rows[0] || {},
    ...payload,
    reportPayload: payload.job?.report_payload,
  });

  const safeName = String(job.paper_title || 'paper_report').replace(/[^\w.-]+/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="checked_${safeName}_${job.id}.pdf"`);
  res.send(pdfBuffer);
});

/**
 * GET /api/institution/:id/paper-checking/jobs/:jobId/pages/:pageId/image
 * Streams an institution-isolated scan image (current or preserved original upload).
 */
export const streamPaperCheckingPageImage = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const job = await resolveJobForInstitution(req.params.jobId, req.institution_id);
  const pageId = Number(req.params.pageId);
  const variant = req.query?.variant === 'original' ? 'original' : 'current';

  const pageRes = await query(`SELECT * FROM paper_checking_pages WHERE id = $1 AND job_id = $2`, [pageId, job.id]);
  if (pageRes.rowCount === 0) {
    throw ApiError.notFound('Scan page not found');
  }
  const page = pageRes.rows[0];
  const filePath = variant === 'original' ? (page.original_storage_path || page.storage_path) : page.storage_path;
  if (!filePath || !fs.existsSync(filePath)) {
    throw ApiError.notFound('Stored scan file not found');
  }
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', page.mime_type || 'image/jpeg');
  res.sendFile(path.resolve(filePath));
});

/**
 * GET /api/institution/:id/paper-checking/jobs/:jobId/question-paper
 * Streams the institution-isolated Question Paper PDF.
 */
export const streamPaperCheckingQuestionPaper = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const job = await resolveJobForInstitution(req.params.jobId, req.institution_id);
  if (!job.question_paper_storage_path || !fs.existsSync(job.question_paper_storage_path)) {
    throw ApiError.notFound('Question paper PDF not found');
  }
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/pdf');
  res.sendFile(path.resolve(job.question_paper_storage_path));
});

/**
 * GET /api/institution/:id/paper-checking/jobs/:jobId/audit-logs
 */
export const listPaperCheckingAuditLogs = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const job = await resolveJobForInstitution(req.params.jobId, req.institution_id);
  const logsRes = await query(
    `SELECT * FROM paper_checking_audit_logs WHERE job_id = $1 AND institution_id = $2 ORDER BY id DESC LIMIT 200`,
    [job.id, req.institution_id]
  );
  res.json({ success: true, audit_logs: logsRes.rows });
});

/**
 * GET /api/student/paper-checking-reports
 * Candidate endpoint returning ONLY approved & shared checked paper reports for req.user.id.
 */
export const listStudentPaperCheckingReports = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const studentId = req.user?.id;
  const rowsRes = await query(
    `SELECT j.id, j.exam_name, j.subject, j.paper_title, j.report_status, j.approved_at,
            j.shared_at, j.summary_metrics, j.report_payload, i.name AS institution_name
     FROM paper_checking_jobs j
     JOIN institutions i ON i.id = j.institution_id
     WHERE j.student_id = $1
       AND j.shared_with_student = TRUE
       AND j.report_status IN ('approved', 'shared')
     ORDER BY j.shared_at DESC, j.id DESC`,
    [studentId]
  );
  res.json({ success: true, reports: rowsRes.rows });
});

/**
 * GET /api/student/paper-checking-reports/:jobId/pdf
 */
export const downloadStudentPaperCheckingReportPdf = asyncHandler(async (req, res) => {
  await ensurePaperCheckingSchema();
  const studentId = req.user?.id;
  const jobId = Number(req.params.jobId);

  const jobRes = await query(
    `SELECT * FROM paper_checking_jobs
     WHERE id = $1 AND student_id = $2 AND shared_with_student = TRUE AND report_status IN ('approved', 'shared')`,
    [jobId, studentId]
  );
  if (jobRes.rowCount === 0) {
    throw ApiError.notFound('Approved checked paper report not found');
  }
  const job = jobRes.rows[0];
  const [instRes, payload] = await Promise.all([
    query(`SELECT id, name, code FROM institutions WHERE id = $1`, [job.institution_id]),
    loadFullJobPayload(job.id, job.institution_id),
  ]);
  const pdfBuffer = await generatePaperCheckingReportPdf({
    institution: instRes.rows[0] || {},
    ...payload,
    reportPayload: payload.job?.report_payload,
  });

  const safeName = String(job.paper_title || 'paper_report').replace(/[^\w.-]+/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="checked_${safeName}_${job.id}.pdf"`);
  res.send(pdfBuffer);
});
