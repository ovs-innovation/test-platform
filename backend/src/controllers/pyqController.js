import fs from 'fs';
import path from 'path';
import { query } from '../config/db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { ensurePyqSchema } from '../services/pyq/pyqSchemaHelper.js';
import {
  initiatePyqImport,
  processPyqImportBatch,
  approvePyqBatchItems,
  rollbackPyqBatch,
  recordPyqAuditLog,
} from '../services/pyq/pyqImportService.js';
import {
  loadCurriculumCatalog,
  validateExtractedQuestionItem,
} from '../services/pyq/pyqClassificationService.js';
import {
  syncPyqPaperAssessmentTemplate,
  createPyqPracticeAssessment,
} from '../services/pyq/pyqTemplateService.js';

function resolveActorInstitutionScope(req) {
  if (req.user?.role === 'admin') {
    const requested = req.body?.institution_id ?? req.query?.institution_id;
    return requested !== undefined && requested !== null && requested !== '' ? Number(requested) : null;
  }
  return req.user?.institution_id ? Number(req.user.institution_id) : null;
}

function assertTenantAccess(recordInstitutionId, req) {
  if (req.user?.role === 'admin') return;
  if (recordInstitutionId === null || recordInstitutionId === undefined) return; // Central PYQ library
  const userInst = req.user?.institution_id ? Number(req.user.institution_id) : null;
  if (!userInst || Number(recordInstitutionId) !== userInst) {
    throw ApiError.forbidden('You do not have permission to access this institution PYQ resource.');
  }
}

/**
 * GET /api/pyq/catalog
 * Returns existing Edvedum subjects, chapters, and topics for classification dropdowns & filters.
 */
export const getPyqCurriculumCatalog = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const catalog = await loadCurriculumCatalog({ query });
  res.json({ success: true, ...catalog });
});

/**
 * POST /api/pyq/admin/import
 * Uploads complete JEE Main / NEET PYQ PDF + optional separate answer key,
 * runs validation, and starts async extraction & AI classification.
 */
export const uploadPyqPaperImport = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const pdfFile = req.files?.pdf?.[0] || req.file;
  if (!pdfFile) {
    throw ApiError.badRequest('Question paper PDF file is required.');
  }
  if (!pdfFile.buffer || pdfFile.buffer.slice(0, 5).toString('ascii') !== '%PDF-') {
    throw ApiError.badRequest('Invalid PDF file. File header must start with %PDF-.');
  }

  const keyFile = req.files?.answer_key?.[0] || null;
  const institutionId = resolveActorInstitutionScope(req);
  if (req.user?.role === 'institution_admin' && !institutionId) {
    throw ApiError.forbidden('Institution context missing.');
  }

  let patternConfig = {};
  if (req.body.pattern_config) {
    try {
      patternConfig = typeof req.body.pattern_config === 'string'
        ? JSON.parse(req.body.pattern_config)
        : req.body.pattern_config;
    } catch {
      patternConfig = {};
    }
  }

  try {
    const result = await initiatePyqImport({
      pdfBuffer: pdfFile.buffer,
      pdfFilename: pdfFile.originalname,
      answerKeyBuffer: keyFile?.buffer || null,
      answerKeyFilename: keyFile?.originalname || '',
      exam_type: req.body.exam_type || 'NEET',
      title: req.body.title || '',
      exam_year: req.body.exam_year,
      session: req.body.session || '',
      shift: req.body.shift || '',
      paper_code: req.body.paper_code || '',
      duration_minutes: req.body.duration_minutes,
      pattern_config: patternConfig,
      institution_id: institutionId,
      userId: req.user?.id || null,
    });

    res.status(202).json({
      success: true,
      message: 'PYQ import queued for background extraction and AI classification.',
      paper: result.paper,
      batch: result.batch,
    });
  } catch (err) {
    if (err.statusCode === 409) {
      return res.status(409).json({ success: false, message: err.message, existingPaper: err.existingPaper });
    }
    throw err;
  }
});

/**
 * GET /api/pyq/admin/batches
 */
export const listPyqImportBatches = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const params = [];
  let where = '';
  if (req.user?.role !== 'admin') {
    const userInst = req.user?.institution_id ? Number(req.user.institution_id) : -1;
    params.push(userInst);
    where = `WHERE b.institution_id = $1`;
  } else if (req.query.exam_type) {
    params.push(String(req.query.exam_type).toUpperCase());
    where = `WHERE b.exam_type = $1`;
  }

  const r = await query(
    `SELECT b.*, p.title AS paper_title, p.exam_year, p.session, p.shift, p.publish_status, p.linked_assessment_id
     FROM pyq_import_batches b
     JOIN pyq_papers p ON p.id = b.paper_id
     ${where}
     ORDER BY b.created_at DESC
     LIMIT 50`,
    params
  );
  res.json({ success: true, batches: r.rows });
});

/**
 * GET /api/pyq/admin/batches/:batchId
 * Returns batch status, paper metadata, staged items, and catalog for admin verification.
 */
export const getPyqBatchDetail = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const batchId = Number(req.params.batchId);
  const bRes = await query(
    `SELECT b.*, p.title AS paper_title, p.exam_year, p.session, p.shift, p.publish_status,
            p.original_pdf_url, p.answer_key_url, p.answer_key_visible, p.explanations_visible, p.linked_assessment_id
     FROM pyq_import_batches b
     JOIN pyq_papers p ON p.id = b.paper_id
     WHERE b.id = $1`,
    [batchId]
  );
  const batch = bRes.rows[0];
  if (!batch) throw ApiError.notFound('PYQ import batch not found');
  assertTenantAccess(batch.institution_id, req);

  const itemsRes = await query(
    `SELECT i.*, s.name AS matched_subject_name, c.name AS matched_chapter_name, t.name AS matched_topic_name
     FROM pyq_extracted_items i
     LEFT JOIN subjects s ON s.id = i.subject_id
     LEFT JOIN chapters c ON c.id = i.chapter_id
     LEFT JOIN topics t ON t.id = i.topic_id
     WHERE i.batch_id = $1
     ORDER BY i.paper_order ASC`,
    [batchId]
  );

  const catalog = await loadCurriculumCatalog({ query });
  res.json({ success: true, batch, items: itemsRes.rows, catalog });
});

/**
 * POST /api/pyq/admin/batches/:batchId/retry
 */
export const retryPyqBatch = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const batchId = Number(req.params.batchId);
  const bRes = await query(`SELECT * FROM pyq_import_batches WHERE id = $1`, [batchId]);
  const batch = bRes.rows[0];
  if (!batch) throw ApiError.notFound('PYQ import batch not found');
  assertTenantAccess(batch.institution_id, req);

  await query(
    `UPDATE pyq_import_batches
     SET retry_count = retry_count + 1, status = 'queued', current_stage = 'Retrying failed stage...', updated_at = NOW()
     WHERE id = $1`,
    [batchId]
  );
  setImmediate(() => {
    processPyqImportBatch(batchId).catch((err) => console.error('[PYQ Retry] Error:', err.message));
  });

  res.json({ success: true, message: 'Retry queued.' });
});

/**
 * PATCH /api/pyq/admin/items/:itemId
 * Allows admin manual correction of subject, primary/secondary chapters, topic, marks, or answer key.
 */
export const updatePyqExtractedItem = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const itemId = Number(req.params.itemId);
  const existingRes = await query(`SELECT * FROM pyq_extracted_items WHERE id = $1`, [itemId]);
  const existing = existingRes.rows[0];
  if (!existing) throw ApiError.notFound('Extracted PYQ item not found');
  assertTenantAccess(existing.institution_id, req);

  const body = req.body || {};
  const catalog = await loadCurriculumCatalog({ query });

  const nextSubjectId = body.subject_id !== undefined ? (body.subject_id ? Number(body.subject_id) : null) : existing.subject_id;
  const nextChapterId = body.chapter_id !== undefined ? (body.chapter_id ? Number(body.chapter_id) : null) : existing.chapter_id;
  const nextTopicId = body.topic_id !== undefined ? (body.topic_id ? Number(body.topic_id) : null) : existing.topic_id;
  const nextSecondaryIds = Array.isArray(body.secondary_chapter_ids)
    ? body.secondary_chapter_ids.map(Number).filter((id) => id && id !== nextChapterId)
    : existing.secondary_chapter_ids;

  if (nextSubjectId && !catalog.subjects.some((s) => Number(s.id) === nextSubjectId)) {
    throw ApiError.badRequest('Invalid subject_id: must match an existing Edvedum subject.');
  }
  if (nextChapterId && !catalog.chapters.some((c) => Number(c.id) === nextChapterId && (!nextSubjectId || Number(c.subject_id) === nextSubjectId))) {
    throw ApiError.badRequest('Invalid chapter_id: must match an existing Edvedum chapter under the selected subject.');
  }

  const nextItemState = {
    ...existing,
    subject_id: nextSubjectId,
    chapter_id: nextChapterId,
    secondary_chapter_ids: nextSecondaryIds,
    topic_id: nextTopicId,
    topic_name: body.topic_name !== undefined ? body.topic_name : existing.topic_name,
    question_type: body.question_type || existing.question_type,
    difficulty: body.difficulty || existing.difficulty,
    question_text: body.question_text !== undefined ? body.question_text : existing.question_text,
    options: body.options !== undefined ? body.options : existing.options,
    correct_index: body.correct_index !== undefined ? body.correct_index : existing.correct_index,
    correct_indices: body.correct_indices !== undefined ? body.correct_indices : existing.correct_indices,
    numeric_answer: body.numeric_answer !== undefined ? body.numeric_answer : existing.numeric_answer,
    solution: body.solution !== undefined ? body.solution : existing.solution,
    marks: body.marks !== undefined ? Number(body.marks) : existing.marks,
    negative_marks: body.negative_marks !== undefined ? Number(body.negative_marks) : existing.negative_marks,
    verification_status: body.verification_status === 'rejected' ? 'rejected' : existing.verification_status,
  };

  const val = validateExtractedQuestionItem(nextItemState, catalog);

  const upd = await query(
    `UPDATE pyq_extracted_items
     SET subject_id = $1, chapter_id = $2, secondary_chapter_ids = $3::jsonb,
         topic_id = $4, topic_name = $5, question_type = $6, difficulty = $7,
         question_text = $8, options = $9::jsonb, correct_index = $10,
         correct_indices = $11::jsonb, numeric_answer = $12, solution = $13,
         marks = $14, negative_marks = $15, verification_status = $16,
         validation_warnings = $17::jsonb, needs_manual_review = $18,
         reviewed_by = $19, reviewed_at = NOW(), updated_at = NOW()
     WHERE id = $20
     RETURNING *`,
    [
      nextItemState.subject_id,
      nextItemState.chapter_id,
      JSON.stringify(nextItemState.secondary_chapter_ids || []),
      nextItemState.topic_id,
      nextItemState.topic_name,
      nextItemState.question_type,
      nextItemState.difficulty,
      nextItemState.question_text,
      JSON.stringify(nextItemState.options || []),
      nextItemState.correct_index,
      JSON.stringify(nextItemState.correct_indices || []),
      nextItemState.numeric_answer,
      nextItemState.solution,
      nextItemState.marks,
      nextItemState.negative_marks,
      nextItemState.verification_status,
      JSON.stringify(val.warnings),
      val.needs_manual_review,
      req.user?.id || null,
      itemId,
    ]
  );

  await recordPyqAuditLog({ query }, {
    paper_id: existing.paper_id,
    batch_id: existing.batch_id,
    institution_id: existing.institution_id,
    actor_id: req.user?.id || null,
    action: 'classification_edited',
    details: { item_id: itemId, subject_id: nextSubjectId, chapter_id: nextChapterId },
  });

  res.json({ success: true, item: upd.rows[0] });
});

/**
 * POST /api/pyq/admin/batches/:batchId/approve
 * Supports bulk approval of high-confidence items (`min_confidence`) or explicit `item_ids`.
 */
export const approvePyqBatch = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const batchId = Number(req.params.batchId);
  const bRes = await query(`SELECT * FROM pyq_import_batches WHERE id = $1`, [batchId]);
  const batch = bRes.rows[0];
  if (!batch) throw ApiError.notFound('PYQ import batch not found');
  assertTenantAccess(batch.institution_id, req);

  const result = await approvePyqBatchItems({
    batchId,
    itemIds: req.body?.item_ids || null,
    minConfidence: req.body?.min_confidence ?? null,
    adminUserId: req.user?.id || null,
  });

  res.json({ success: true, ...result });
});

/**
 * POST /api/pyq/admin/batches/:batchId/rollback
 */
export const rollbackPyqBatchHandler = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const batchId = Number(req.params.batchId);
  const bRes = await query(`SELECT * FROM pyq_import_batches WHERE id = $1`, [batchId]);
  const batch = bRes.rows[0];
  if (!batch) throw ApiError.notFound('PYQ import batch not found');
  assertTenantAccess(batch.institution_id, req);

  const result = await rollbackPyqBatch({ batchId, adminUserId: req.user?.id || null });
  res.json({ success: true, ...result });
});

/**
 * PATCH /api/pyq/admin/papers/:paperId/publish
 * Publishes/unpublishes a verified PYQ paper, syncs its reusable CBT assessment template,
 * and updates answer_key_visible / explanations_visible settings.
 */
export const publishPyqPaper = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const paperId = Number(req.params.paperId);
  const pRes = await query(`SELECT * FROM pyq_papers WHERE id = $1`, [paperId]);
  const paper = pRes.rows[0];
  if (!paper) throw ApiError.notFound('PYQ paper not found');
  assertTenantAccess(paper.institution_id, req);

  const pendingCheck = await query(
    `SELECT COUNT(*)::int AS cnt FROM pyq_extracted_items WHERE paper_id = $1 AND verification_status = 'pending'`,
    [paperId]
  );
  const nextStatus = req.body.publish_status || 'published';
  if (nextStatus === 'published' && Number(pendingCheck.rows[0]?.cnt || 0) > 0 && !req.body.allow_partial_publish) {
    throw ApiError.badRequest(
      `${pendingCheck.rows[0].cnt} question(s) are still unverified. Verify or reject them before publishing.`
    );
  }

  await query(
    `UPDATE pyq_papers
     SET publish_status = $1,
         answer_key_visible = COALESCE($2, answer_key_visible),
         explanations_visible = COALESCE($3, explanations_visible),
         updated_at = NOW()
     WHERE id = $4`,
    [
      nextStatus,
      req.body.answer_key_visible !== undefined ? Boolean(req.body.answer_key_visible) : null,
      req.body.explanations_visible !== undefined ? Boolean(req.body.explanations_visible) : null,
      paperId,
    ]
  );

  const template = await syncPyqPaperAssessmentTemplate({ query }, paperId, req.user?.id || null);
  await recordPyqAuditLog({ query }, {
    paper_id: paperId,
    institution_id: paper.institution_id,
    actor_id: req.user?.id || null,
    action: 'paper_published',
    details: { publish_status: nextStatus, assessment_id: template.assessment_id },
  });

  const updatedPaper = await query(`SELECT * FROM pyq_papers WHERE id = $1`, [paperId]);
  res.json({ success: true, paper: updatedPaper.rows[0], template });
});

/**
 * GET /api/pyq/papers
 * Lists PYQ papers (filtered by exam_type, year, tenant scope, and publish_status for students).
 */
export const listPyqPapers = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const isAdmin = req.user?.role === 'admin' || req.user?.role === 'institution_admin';
  const userInst = req.user?.institution_id ? Number(req.user.institution_id) : null;
  const params = [];
  const conds = [];

  if (!isAdmin) {
    conds.push(`p.publish_status = 'published'`);
  }
  if (req.user?.role !== 'admin') {
    params.push(userInst);
    conds.push(`(p.institution_id IS NULL OR ($${params.length}::int IS NOT NULL AND p.institution_id = $${params.length}::int))`);
  }
  if (req.query.exam_type && req.query.exam_type !== 'ALL') {
    params.push(String(req.query.exam_type).toUpperCase());
    conds.push(`p.exam_type = $${params.length}`);
  }
  if (req.query.exam_year) {
    params.push(Number(req.query.exam_year));
    conds.push(`p.exam_year = $${params.length}`);
  }

  const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const r = await query(
    `SELECT p.*,
            (SELECT id FROM pyq_import_batches b WHERE b.paper_id = p.id ORDER BY b.id DESC LIMIT 1) AS latest_batch_id,
            (SELECT status FROM pyq_import_batches b WHERE b.paper_id = p.id ORDER BY b.id DESC LIMIT 1) AS latest_batch_status
     FROM pyq_papers p
     ${whereSql}
     ORDER BY p.exam_year DESC, p.id DESC`,
    params
  );

  res.json({ success: true, papers: r.rows });
});

/**
 * GET /api/pyq/questions
 * Lists ONLY questions extracted & approved from uploaded NTA PYQ papers (pyq_paper_questions),
 * never mixing unrelated legacy Question Bank items.
 */
export const listExtractedPyqQuestions = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const userInst = req.user?.institution_id ? Number(req.user.institution_id) : null;
  const params = [];
  const conds = [];

  if (req.user?.role !== 'admin') {
    params.push(userInst);
    conds.push(`(p.institution_id IS NULL OR ($${params.length}::int IS NOT NULL AND p.institution_id = $${params.length}::int))`);
  }
  if (req.query.exam_type && req.query.exam_type !== 'ALL') {
    params.push(String(req.query.exam_type).toUpperCase());
    conds.push(`p.exam_type = $${params.length}`);
  }
  if (req.query.paper_id) {
    params.push(Number(req.query.paper_id));
    conds.push(`p.id = $${params.length}`);
  }

  const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const r = await query(
    `SELECT DISTINCT ON (qb.id)
            qb.*,
            COALESCE(s.name, qb.subject) AS subject_name,
            COALESCE(c.name, qb.chapter) AS chapter_name,
            p.id AS pyq_paper_id,
            p.title AS pyq_paper_title,
            pq.original_question_number,
            pq.paper_order
     FROM pyq_paper_questions pq
     JOIN pyq_papers p ON p.id = pq.paper_id
     JOIN question_bank qb ON qb.id = pq.question_bank_id
     LEFT JOIN subjects s ON s.id = qb.subject_id
     LEFT JOIN chapters c ON c.id = qb.chapter_id
     ${whereSql}
     ORDER BY qb.id DESC, pq.paper_order ASC`,
    params
  );

  res.json({ success: true, questions: r.rows });
});

/**
 * GET /api/pyq/papers/:paperId/pdf
 * Streams the original question paper PDF with tenant permission checks.
 */
export const streamPyqPaperPdf = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const paperId = Number(req.params.paperId);
  const pRes = await query(`SELECT * FROM pyq_papers WHERE id = $1`, [paperId]);
  const paper = pRes.rows[0];
  if (!paper) throw ApiError.notFound('PYQ paper not found');
  assertTenantAccess(paper.institution_id, req);

  if (req.user?.role === 'candidate' && paper.publish_status !== 'published') {
    throw ApiError.forbidden('This PYQ paper is not published yet.');
  }

  const bRes = await query(
    `SELECT source_pdf_path FROM pyq_import_batches WHERE paper_id = $1 ORDER BY id DESC LIMIT 1`,
    [paperId]
  );
  const diskPath = bRes.rows[0]?.source_pdf_path;
  if (!diskPath || !fs.existsSync(diskPath)) {
    throw ApiError.notFound('Original PDF file is not available on disk.');
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${path.basename(diskPath)}"`);
  fs.createReadStream(diskPath).pipe(res);
});

/**
 * POST /api/pyq/papers/:paperId/start
 * Returns the single reusable assessment template ID for the student to launch in ExamScreen.jsx.
 */
export const startPyqFullPaper = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const paperId = Number(req.params.paperId);
  const pRes = await query(`SELECT * FROM pyq_papers WHERE id = $1`, [paperId]);
  const paper = pRes.rows[0];
  if (!paper) throw ApiError.notFound('PYQ paper not found');
  assertTenantAccess(paper.institution_id, req);

  if (paper.publish_status !== 'published' && req.user?.role === 'candidate') {
    throw ApiError.forbidden('This PYQ paper is not published yet.');
  }

  let assessmentId = paper.linked_assessment_id;
  if (!assessmentId) {
    const template = await syncPyqPaperAssessmentTemplate({ query }, paperId, req.user?.id || null);
    assessmentId = template.assessment_id;
  }

  const attemptRes = await query(
    `SELECT id, status FROM attempts WHERE assessment_id = $1 AND candidate_id = $2 LIMIT 1`,
    [assessmentId, req.user?.id]
  );

  res.json({
    success: true,
    assessment_id: assessmentId,
    existing_attempt: attemptRes.rows[0] || null,
    answer_key_visible: paper.answer_key_visible,
    explanations_visible: paper.explanations_visible,
  });
});

/**
 * POST /api/pyq/practice/start
 * Starts a Subject-wise or Chapter-wise PYQ practice session in the existing CBT engine.
 */
export const startPyqPractice = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const userInst = req.user?.institution_id ? Number(req.user.institution_id) : null;
  const result = await createPyqPracticeAssessment({
    userId: req.user?.id,
    institutionId: userInst,
    exam_type: req.body?.exam_type || 'NEET',
    subject_id: req.body?.subject_id || null,
    chapter_id: req.body?.chapter_id || null,
    limit: req.body?.limit || 20,
  });
  res.status(201).json({ success: true, ...result });
});

/**
 * GET /api/pyq/analytics
 * Chapter-wise & subject-wise PYQ performance analytics using PRIMARY chapter_id only (no double-counting).
 */
export const getPyqAnalytics = asyncHandler(async (req, res) => {
  await ensurePyqSchema();
  const userId = Number(req.user?.id);
  if (!userId || Number.isNaN(userId)) {
    return res.json({ success: true, summary: {}, subjects: [], chapters: [], weak_chapters: [] });
  }

  const rowsRes = await query(
    `SELECT a.id AS attempt_id, a.assessment_id, sc.marks_obtained, sc.total_marks, sc.percentage,
            sc.correct_count, sc.wrong_count, sc.unattempted_count, sc.result_snapshot,
            ass.title, ass.exam_type
     FROM attempts a
     JOIN assessments ass ON ass.id = a.assessment_id
     JOIN scores sc ON sc.attempt_id = a.id
     WHERE a.candidate_id = $1
       AND a.status IN ('submitted', 'auto_submitted')
       AND ass.is_pyq_template = TRUE
     ORDER BY a.submitted_at DESC`,
    [userId]
  );

  const subjectMap = new Map();
  const chapterMap = new Map();

  for (const row of rowsRes.rows) {
    const ansRes = await query(
      `SELECT question_id, selected_index, selected_indices, numeric_answer FROM answers WHERE attempt_id = $1`,
      [row.attempt_id]
    );
    const ansMap = new Map(ansRes.rows.map((a) => [Number(a.question_id), a]));

    let qList = Array.isArray(row.result_snapshot?.questions) ? row.result_snapshot.questions : null;
    if (!qList) {
      const qRes = await query(
        `SELECT q.id, q.question_type, q.correct_index, q.correct_indices, q.numeric_answer,
                q.subject_id, q.chapter_id, COALESCE(subj.name, q.subject, 'General') AS subject_name,
                COALESCE(c.name, q.chapter, 'General') AS chapter_name
         FROM questions q
         LEFT JOIN subjects subj ON subj.id = q.subject_id
         LEFT JOIN chapters c ON c.id = q.chapter_id
         WHERE q.assessment_id = $1`,
        [row.assessment_id]
      );
      qList = qRes.rows;
    }

    for (const q of qList) {
      const ans = ansMap.get(Number(q.id));
      const attempted = ans && (ans.selected_index !== null || (Array.isArray(ans.selected_indices) && ans.selected_indices.length > 0) || ans.numeric_answer !== null);
      let isCorrect = false;
      if (attempted) {
        if (q.question_type === 'numerical' || q.question_type === 'integer') {
          isCorrect = q.numeric_answer !== null && Math.abs(Number(ans.numeric_answer) - Number(q.numeric_answer)) <= 0.01;
        } else {
          isCorrect = ans.selected_index === q.correct_index;
        }
      }

      const sName = q.subject_name || q.subject || 'General';
      if (!subjectMap.has(sName)) {
        subjectMap.set(sName, { subject: sName, total: 0, attempted: 0, correct: 0, wrong: 0 });
      }
      const sEntry = subjectMap.get(sName);
      sEntry.total++;
      if (attempted) {
        sEntry.attempted++;
        if (isCorrect) sEntry.correct++;
        else sEntry.wrong++;
      }

      // Primary chapter_id only — prevents double-counting when secondary chapters exist
      const cKey = q.chapter_id ? `id:${q.chapter_id}` : `name:${sName}:${q.chapter_name || q.chapter || 'General'}`;
      if (!chapterMap.has(cKey)) {
        chapterMap.set(cKey, {
          chapter_id: q.chapter_id || null,
          chapter: q.chapter_name || q.chapter || 'General',
          subject: sName,
          total: 0,
          attempted: 0,
          correct: 0,
          wrong: 0,
        });
      }
      const cEntry = chapterMap.get(cKey);
      cEntry.total++;
      if (attempted) {
        cEntry.attempted++;
        if (isCorrect) cEntry.correct++;
        else cEntry.wrong++;
      }
    }
  }

  const subjects = [...subjectMap.values()].map((s) => ({
    ...s,
    accuracy: s.attempted > 0 ? Number(((s.correct / s.attempted) * 100).toFixed(1)) : 0,
  }));
  const chapters = [...chapterMap.values()].map((c) => {
    const acc = c.attempted > 0 ? Number(((c.correct / c.attempted) * 100).toFixed(1)) : 0;
    return { ...c, accuracy: acc, is_weak: c.attempted > 0 && acc < 60 };
  });
  const weak_chapters = chapters.filter((c) => c.is_weak).sort((a, b) => a.accuracy - b.accuracy);

  res.json({
    success: true,
    attempts_count: rowsRes.rows.length,
    subjects,
    chapters,
    weak_chapters,
  });
});
