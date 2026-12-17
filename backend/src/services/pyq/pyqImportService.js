import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool, withTransaction } from '../../config/db.js';
import { setCache, delCache } from '../../config/redis.js';
import { parseInstitutionPdf } from '../../utils/institutionPdfParser.js';
import { parseOfficialAnswerKeyFile } from '../paperChecking/paperCheckingOcrService.js';
import {
  computeBufferSha256,
  computeQuestionFingerprint,
  findDuplicateBankQuestion,
} from './pyqFingerprintService.js';
import {
  loadCurriculumCatalog,
  classifyPyqQuestionsWithAi,
  validateExtractedQuestionItem,
} from './pyqClassificationService.js';
import { invalidateAllQuestionCaches } from '../questionPersistenceService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PYQ_UPLOAD_DIR = path.resolve(__dirname, '../../../uploads/pyq');

function ensureUploadDir() {
  fs.mkdirSync(PYQ_UPLOAD_DIR, { recursive: true });
}

function letterToIndex(val) {
  if (val === null || val === undefined) return null;
  const s = String(val).trim().toUpperCase();
  if (/^[A-D]$/.test(s)) return s.charCodeAt(0) - 65;
  if (/^[1-4]$/.test(s)) return Number(s) - 1;
  return null;
}

function parseAnswerKeyEntry(entry, questionType = 'mcq') {
  if (!entry) return {};
  const ansStr = entry.correct_answer !== undefined && entry.correct_answer !== null
    ? String(entry.correct_answer).trim()
    : '';
  const qType = String(entry.question_type || questionType || 'mcq').toLowerCase();

  if (qType === 'multi_select') {
    const letters = ansStr.split(/[\s,;]+/).map((p) => letterToIndex(p)).filter((n) => n !== null);
    return {
      question_type: 'multi_select',
      correct_indices: [...new Set(letters)],
      correct_index: letters[0] ?? null,
      marks: entry.max_marks,
      negative_marks: entry.negative_marks,
    };
  }

  if (qType === 'numerical' || qType === 'integer') {
    const num = Number(ansStr.replace(/[^\d.\-]/g, ''));
    return {
      question_type: qType,
      numeric_answer: Number.isFinite(num) ? num : null,
      numerical_tolerance: entry.tolerance ?? 0.01,
      marks: entry.max_marks,
      negative_marks: entry.negative_marks,
    };
  }

  const idx = letterToIndex(ansStr);
  if (idx !== null) {
    return {
      question_type: qType,
      correct_index: idx,
      marks: entry.max_marks,
      negative_marks: entry.negative_marks,
    };
  }

  // Numeric fallback if key is a number
  const maybeNum = Number(ansStr);
  if (ansStr !== '' && Number.isFinite(maybeNum)) {
    return {
      question_type: 'numerical',
      numeric_answer: maybeNum,
      numerical_tolerance: entry.tolerance ?? 0.01,
      marks: entry.max_marks,
      negative_marks: entry.negative_marks,
    };
  }

  return { marks: entry.max_marks, negative_marks: entry.negative_marks };
}

export async function recordPyqAuditLog(dbPool, { paper_id = null, batch_id = null, institution_id = null, actor_id = null, action, details = {} }) {
  try {
    await dbPool.query(
      `INSERT INTO pyq_audit_logs (paper_id, batch_id, institution_id, actor_id, action, details)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [paper_id, batch_id, institution_id, actor_id, action, JSON.stringify(details)]
    );
  } catch (err) {
    console.warn('[PYQ Audit] Non-fatal log error:', err.message);
  }
}

/**
 * Persists uploaded PDF + optional separate answer key, creates pyq_papers & pyq_import_batches,
 * and dispatches asynchronous extraction & AI classification.
 */
export async function initiatePyqImport({
  dbPool = pool,
  pdfBuffer,
  pdfFilename = 'pyq_paper.pdf',
  answerKeyBuffer = null,
  answerKeyFilename = '',
  exam_type = 'NEET',
  title,
  exam_year,
  session = '',
  shift = '',
  paper_code = '',
  duration_minutes,
  pattern_config = {},
  institution_id = null,
  userId = null,
}) {
  ensureUploadDir();
  const normExam = String(exam_type || 'NEET').toUpperCase() === 'JEE' ? 'JEE' : 'NEET';
  const yearNum = Number(exam_year) || new Date().getFullYear();
  const pdfSha = computeBufferSha256(pdfBuffer);

  // Duplicate paper PDF check within same tenant scope
  if (pdfSha) {
    const dupPaper = await dbPool.query(
      `SELECT id, title, exam_year, session, shift, publish_status
       FROM pyq_papers
       WHERE source_pdf_sha256 = $1
         AND COALESCE(institution_id, 0) = COALESCE($2::int, 0)
       LIMIT 1`,
      [pdfSha, institution_id]
    );
    if (dupPaper.rows[0]) {
      const p = dupPaper.rows[0];
      const err = new Error(`Duplicate PYQ PDF detected: already imported as "${p.title}" (Paper #${p.id}).`);
      err.statusCode = 409;
      err.existingPaper = p;
      throw err;
    }
  }

  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const safePdfName = `${stamp}_${path.basename(pdfFilename).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const pdfDiskPath = path.join(PYQ_UPLOAD_DIR, safePdfName);
  fs.writeFileSync(pdfDiskPath, pdfBuffer);
  const originalPdfUrl = `/uploads/pyq/${safePdfName}`;

  let keyDiskPath = null;
  let answerKeyUrl = null;
  if (answerKeyBuffer && Buffer.isBuffer(answerKeyBuffer) && answerKeyBuffer.length > 0) {
    const safeKeyName = `${stamp}_key_${path.basename(answerKeyFilename || 'key.txt').replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    keyDiskPath = path.join(PYQ_UPLOAD_DIR, safeKeyName);
    fs.writeFileSync(keyDiskPath, answerKeyBuffer);
    answerKeyUrl = `/uploads/pyq/${safeKeyName}`;
  }

  const defaultDuration = Number(duration_minutes) || (normExam === 'NEET' ? 200 : 180);
  const cleanedPdfTitle = path.basename(pdfFilename || '', path.extname(pdfFilename || '')).replace(/[_-]+/g, ' ').trim();
  const resolvedTitle = title || cleanedPdfTitle || `${normExam} PYQ Paper`;

  const paperRes = await dbPool.query(
    `INSERT INTO pyq_papers (
       exam_type, title, exam_year, session, shift, paper_code,
       source_pdf_sha256, original_pdf_url, answer_key_url, pattern_config,
       duration_minutes, publish_status, institution_id, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,'draft',$12,$13)
     RETURNING *`,
    [
      normExam,
      resolvedTitle,
      yearNum,
      session || '',
      shift || '',
      paper_code || '',
      pdfSha,
      originalPdfUrl,
      answerKeyUrl,
      JSON.stringify(pattern_config || {}),
      defaultDuration,
      institution_id,
      userId,
    ]
  );
  const paper = paperRes.rows[0];

  const batchRes = await dbPool.query(
    `INSERT INTO pyq_import_batches (
       paper_id, exam_type, institution_id, status, current_stage,
       progress_percent, source_pdf_path, answer_key_path, created_by
     ) VALUES ($1,$2,$3,'queued','Queued for PDF extraction',5,$4,$5,$6)
     RETURNING *`,
    [paper.id, normExam, institution_id, pdfDiskPath, keyDiskPath, userId]
  );
  const batch = batchRes.rows[0];

  await recordPyqAuditLog(dbPool, {
    paper_id: paper.id,
    batch_id: batch.id,
    institution_id,
    actor_id: userId,
    action: 'import_started',
    details: { exam_type: normExam, exam_year: yearNum, title: resolvedTitle, has_answer_key: Boolean(keyDiskPath) },
  });

  // Trigger non-blocking background extraction & AI classification
  setImmediate(() => {
    processPyqImportBatch(batch.id, dbPool).catch((err) => {
      console.error(`[PYQ Import] Uncaught worker error for batch ${batch.id}:`, err);
    });
  });

  return { paper, batch };
}

/**
 * Processes a PYQ import batch asynchronously in chunks so partial extraction
 * is preserved if a later classification stage fails.
 */
export async function processPyqImportBatch(batchId, dbPool = pool) {
  const bRes = await dbPool.query(`SELECT * FROM pyq_import_batches WHERE id = $1`, [batchId]);
  const batch = bRes.rows[0];
  if (!batch) return null;

  const paperRes = await dbPool.query(`SELECT * FROM pyq_papers WHERE id = $1`, [batch.paper_id]);
  const paper = paperRes.rows[0];
  if (!paper) return null;

  await setCache(`pyq:batch:${batchId}`, 'running', 1800).catch(() => {});

  try {
    await dbPool.query(
      `UPDATE pyq_import_batches
       SET status = 'extracting', current_stage = 'Extracting questions, formulas & diagrams from PDF...',
           progress_percent = 20, heartbeat_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [batchId]
    );

    const existingItemsRes = await dbPool.query(
      `SELECT id, paper_order, original_question_number, question_text, options, question_type,
              correct_index, correct_indices, numeric_answer, numerical_tolerance,
              assertion_text, reason_text, solution, image_url, marks, negative_marks,
              section_name, is_optional, subject_id, chapter_id
       FROM pyq_extracted_items
       WHERE batch_id = $1
       ORDER BY paper_order ASC`,
      [batchId]
    );

    let extractedQuestions = [];
    if (existingItemsRes.rows.length > 0) {
      // Resume without re-extracting already persisted items
      extractedQuestions = existingItemsRes.rows;
    } else {
      const pdfBuf = fs.readFileSync(batch.source_pdf_path);
      const parsedPdf = await parseInstitutionPdf(pdfBuf);
      const rawQuestions = Array.isArray(parsedPdf?.questions) ? parsedPdf.questions : [];
      const embeddedKey = parsedPdf?.answerKey || {};

      let separateKeyEntries = {};
      if (batch.answer_key_path && fs.existsSync(batch.answer_key_path)) {
        const keyBuf = fs.readFileSync(batch.answer_key_path);
        const parsedKey = await parseOfficialAnswerKeyFile(keyBuf, path.basename(batch.answer_key_path));
        separateKeyEntries = parsedKey?.entries || {};
      }

      if (rawQuestions.length === 0) {
        throw new Error('No questions could be extracted from the uploaded PDF.');
      }

      const defaultMarks = Number(paper.pattern_config?.default_marks || 4);
      const defaultNeg = Number(paper.pattern_config?.default_negative_marks ?? 1);

      for (let idx = 0; idx < rawQuestions.length; idx++) {
        const rq = rawQuestions[idx];
        const order = idx + 1;
        const origQNum = String(rq.question_number || rq.q_no || order).trim();
        const qType = String(rq.question_type || 'mcq').toLowerCase();
        const opts = Array.isArray(rq.options) ? rq.options : [];
        let correctIdx = rq.correct_index !== undefined && rq.correct_index !== null ? Number(rq.correct_index) : null;
        if (correctIdx === null && embeddedKey[origQNum] !== undefined) {
          correctIdx = Number(embeddedKey[origQNum]);
        }

        const keyEntry = separateKeyEntries[origQNum] || separateKeyEntries[String(order)] || null;
        const mergedKey = parseAnswerKeyEntry(keyEntry, qType);
        const finalType = mergedKey.question_type || qType;
        const finalCorrectIdx = mergedKey.correct_index !== undefined ? mergedKey.correct_index : correctIdx;
        const finalCorrectIndices = mergedKey.correct_indices || rq.correct_indices || [];
        const finalNumeric = mergedKey.numeric_answer !== undefined ? mergedKey.numeric_answer : (rq.numeric_answer ?? null);
        const finalMarks = Number(mergedKey.marks ?? rq.marks ?? defaultMarks);
        const finalNeg = Number(mergedKey.negative_marks ?? rq.negative_marks ?? (finalType === 'numerical' && paper.exam_type === 'JEE' && paper.exam_year < 2024 ? 0 : defaultNeg));

        const fp = computeQuestionFingerprint({
          exam_type: paper.exam_type,
          question_text: rq.question_text || '',
          options: opts,
          numeric_answer: finalNumeric,
          assertion_text: rq.assertion_text || '',
          reason_text: rq.reason_text || '',
        });

        const dupBank = await findDuplicateBankQuestion(dbPool, {
          fingerprint: fp,
          question_text: rq.question_text || '',
          exam_type: paper.exam_type,
          institution_id: batch.institution_id,
        });

        const ins = await dbPool.query(
          `INSERT INTO pyq_extracted_items (
             batch_id, paper_id, institution_id, paper_order, original_question_number,
             section_name, exam_type, question_type, question_text, options,
             correct_index, correct_indices, numeric_answer, numerical_tolerance,
             assertion_text, reason_text, solution, image_url, marks, negative_marks,
             is_optional, fingerprint, duplicate_bank_question_id, verification_status
           ) VALUES (
             $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,
             $11,$12::jsonb,$13,$14,$15,$16,$17,$18,$19,$20,
             $21,$22,$23,'pending'
           )
           RETURNING *`,
          [
            batchId,
            paper.id,
            batch.institution_id,
            order,
            origQNum,
            rq.section_name || '',
            paper.exam_type,
            finalType,
            rq.question_text || '',
            JSON.stringify(opts),
            finalCorrectIdx,
            JSON.stringify(finalCorrectIndices),
            finalNumeric,
            Number(mergedKey.numerical_tolerance ?? rq.numerical_tolerance ?? 0.01),
            rq.assertion_text || null,
            rq.reason_text || null,
            rq.solution || null,
            rq.image_url || null,
            finalMarks,
            finalNeg,
            Boolean(rq.is_optional),
            fp,
            dupBank?.id || null,
          ]
        );
        extractedQuestions.push(ins.rows[0]);
      }

      const dupCount = extractedQuestions.filter((x) => x.duplicate_bank_question_id).length;
      await dbPool.query(
        `UPDATE pyq_import_batches
         SET total_extracted = $1, duplicate_count = $2, status = 'classifying',
             current_stage = 'Classifying against Edvedum subjects & chapters...',
             progress_percent = 55, heartbeat_at = NOW(), updated_at = NOW()
         WHERE id = $3`,
        [extractedQuestions.length, dupCount, batchId]
      );
      await dbPool.query(
        `UPDATE pyq_papers SET total_questions = $1, updated_at = NOW() WHERE id = $2`,
        [extractedQuestions.length, paper.id]
      );
    }

    // Chunked AI Classification (15 items per chunk) so partial progress survives failures
    const catalog = await loadCurriculumCatalog(dbPool);
    const CHUNK_SIZE = 15;
    let classifiedCount = 0;
    const failedChunks = [];

    for (let start = 0; start < extractedQuestions.length; start += CHUNK_SIZE) {
      const chunk = extractedQuestions.slice(start, start + CHUNK_SIZE);
      try {
        const classified = await classifyPyqQuestionsWithAi({
          questions: chunk,
          examType: paper.exam_type,
          catalog,
        });

        for (let i = 0; i < chunk.length; i++) {
          const item = chunk[i];
          const cls = classified[i];
          await dbPool.query(
            `UPDATE pyq_extracted_items
             SET ai_suggested_subject = $1,
                 ai_suggested_chapter = $2,
                 ai_suggested_topic = $3,
                 subject_id = $4,
                 chapter_id = $5,
                 secondary_chapter_ids = $6::jsonb,
                 topic_id = $7,
                 topic_name = $8,
                 question_type = $9,
                 difficulty = $10,
                 classification_confidence = $11,
                 classification_rationale = $12,
                 validation_warnings = $13::jsonb,
                 needs_manual_review = $14,
                 updated_at = NOW()
             WHERE id = $15`,
            [
              cls.ai_suggested_subject,
              cls.ai_suggested_chapter,
              cls.ai_suggested_topic,
              cls.subject_id,
              cls.chapter_id,
              JSON.stringify(cls.secondary_chapter_ids || []),
              cls.topic_id,
              cls.topic_name,
              cls.question_type,
              cls.difficulty,
              cls.classification_confidence,
              cls.classification_rationale,
              JSON.stringify(cls.validation_warnings || []),
              Boolean(cls.needs_manual_review),
              item.id,
            ]
          );
          classifiedCount++;
        }

        const pct = Math.min(95, 55 + Math.round(((start + chunk.length) / extractedQuestions.length) * 40));
        await dbPool.query(
          `UPDATE pyq_import_batches
           SET total_classified = $1, progress_percent = $2, heartbeat_at = NOW(), updated_at = NOW()
           WHERE id = $3`,
          [classifiedCount, pct, batchId]
        );
      } catch (chunkErr) {
        failedChunks.push({ start, count: chunk.length, error: chunkErr.message });
      }
    }

    const finalStatus = failedChunks.length > 0 ? 'partial' : 'ready_for_review';
    const finalStage = failedChunks.length > 0
      ? `Partial classification (${classifiedCount}/${extractedQuestions.length}). Retry failed chunks or review manually.`
      : `Ready for Admin Verification (${extractedQuestions.length} questions extracted & classified)`;

    await dbPool.query(
      `UPDATE pyq_import_batches
       SET status = $1, current_stage = $2, progress_percent = 100,
           total_classified = $3, failed_chunks = $4::jsonb, completed_at = NOW(), updated_at = NOW()
       WHERE id = $5`,
      [finalStatus, finalStage, classifiedCount, JSON.stringify(failedChunks), batchId]
    );

    await recordPyqAuditLog(dbPool, {
      paper_id: paper.id,
      batch_id: batchId,
      institution_id: batch.institution_id,
      action: 'import_classified',
      details: { total_extracted: extractedQuestions.length, classified_count: classifiedCount, failed_chunks: failedChunks.length },
    });

    return { status: finalStatus, extracted: extractedQuestions.length, classified: classifiedCount };
  } catch (err) {
    const errEntry = { message: err.message, timestamp: new Date().toISOString() };
    await dbPool.query(
      `UPDATE pyq_import_batches
       SET status = 'failed', current_stage = $1,
           error_logs = COALESCE(error_logs, '[]'::jsonb) || $2::jsonb,
           updated_at = NOW()
       WHERE id = $3`,
      [`Failed: ${err.message}`, JSON.stringify([errEntry]), batchId]
    );
    return { status: 'failed', error: err.message };
  } finally {
    await delCache(`pyq:batch:${batchId}`).catch(() => {});
  }
}

/**
 * Approves verified PYQ items (bulk high-confidence or selected IDs), reuses duplicate
 * question_bank rows where present, inserts new category='PYQ' rows, and maps pyq_paper_questions.
 */
export async function approvePyqBatchItems({
  dbPool = pool,
  batchId,
  itemIds = null,
  minConfidence = null,
  adminUserId = null,
}) {
  const bRes = await dbPool.query(`SELECT * FROM pyq_import_batches WHERE id = $1`, [batchId]);
  const batch = bRes.rows[0];
  if (!batch) throw new Error('PYQ import batch not found');

  const pRes = await dbPool.query(`SELECT * FROM pyq_papers WHERE id = $1`, [batch.paper_id]);
  const paper = pRes.rows[0];
  const catalog = await loadCurriculumCatalog(dbPool);

  let sql = `SELECT * FROM pyq_extracted_items WHERE batch_id = $1 AND verification_status = 'pending'`;
  const params = [batchId];
  if (Array.isArray(itemIds) && itemIds.length > 0) {
    params.push(itemIds.map(Number));
    sql += ` AND id = ANY($${params.length}::int[])`;
  } else if (minConfidence !== null && minConfidence !== undefined) {
    params.push(Number(minConfidence));
    sql += ` AND classification_confidence >= $${params.length} AND subject_id IS NOT NULL AND chapter_id IS NOT NULL`;
  }
  sql += ` ORDER BY paper_order ASC`;

  const itemsRes = await dbPool.query(sql, params);
  const items = itemsRes.rows;
  if (items.length === 0) {
    return { approved_count: 0, reused_count: 0, skipped_invalid: [] };
  }

  let approvedCount = 0;
  let reusedCount = 0;
  const skippedInvalid = [];

  await withTransaction(async (client) => {
    for (const item of items) {
      // Strict DB ID validation before promoting to Question Bank
      const val = validateExtractedQuestionItem(item, catalog);
      const hasValidIds = Boolean(item.subject_id && item.chapter_id);
      if (!hasValidIds) {
        skippedInvalid.push({ id: item.id, question_number: item.original_question_number, warnings: val.warnings });
        continue;
      }

      const subjRow = catalog.subjects.find((s) => Number(s.id) === Number(item.subject_id));
      const chapRow = catalog.chapters.find((c) => Number(c.id) === Number(item.chapter_id));
      const pyqSourceLabel = paper.title || `NTA ${paper.exam_type} ${paper.exam_year}`;

      let bankQuestionId = item.duplicate_bank_question_id || null;
      if (!bankQuestionId) {
        const dup = await findDuplicateBankQuestion(client, {
          fingerprint: item.fingerprint,
          question_text: item.question_text,
          exam_type: item.exam_type,
          institution_id: item.institution_id,
        });
        if (dup) bankQuestionId = dup.id;
      }

      if (bankQuestionId) {
        reusedCount++;
      } else {
        const insBank = await client.query(
          `INSERT INTO question_bank (
             category, exam_type, subject_id, chapter_id, subject, chapter, topic, topic_id,
             secondary_chapter_ids, question_type, question_text, options,
             correct_index, correct_indices, numeric_answer, numerical_tolerance,
             assertion_text, reason_text, solution, image_url, solution_image_url,
             marks, difficulty, status, pyq_fingerprint, pyq_exam_year, pyq_session,
             pyq_shift, pyq_source, institution_id
           ) VALUES (
             'PYQ',$1,$2,$3,$4,$5,$6,$7,
             $8::jsonb,$9::question_type,$10,$11::jsonb,
             $12,$13::jsonb,$14,$15,
             $16,$17,$18,$19,$20,
             $21,$22,'normal',$23,$24,$25,$26,$27,$28
           ) RETURNING id`,
          [
            item.exam_type,
            subjRow?.id || item.subject_id,
            chapRow?.id || item.chapter_id,
            subjRow?.name || item.ai_suggested_subject || 'Physics',
            chapRow?.name || item.ai_suggested_chapter || '',
            item.topic_name || item.ai_suggested_topic || null,
            item.topic_id || null,
            JSON.stringify(item.secondary_chapter_ids || []),
            item.question_type || 'mcq',
            item.question_text,
            JSON.stringify(item.options || []),
            item.correct_index,
            JSON.stringify(item.correct_indices || []),
            item.numeric_answer,
            item.numerical_tolerance ?? 0.01,
            item.assertion_text || null,
            item.reason_text || null,
            item.solution || null,
            item.image_url || null,
            item.solution_image_url || null,
            Math.max(1, Math.round(Number(item.marks || 4))),
            item.difficulty || 'medium',
            item.fingerprint,
            paper.exam_year,
            paper.session || '',
            paper.shift || '',
            pyqSourceLabel,
            item.institution_id,
          ]
        );
        bankQuestionId = insBank.rows[0].id;
      }

      // Map to pyq_paper_questions preserving exact paper order & historical marks
      await client.query(
        `INSERT INTO pyq_paper_questions (
           paper_id, question_bank_id, paper_order, original_question_number,
           section_name, marks, negative_marks, is_optional
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (paper_id, question_bank_id) DO UPDATE
           SET paper_order = EXCLUDED.paper_order,
               original_question_number = EXCLUDED.original_question_number,
               section_name = EXCLUDED.section_name,
               marks = EXCLUDED.marks,
               negative_marks = EXCLUDED.negative_marks,
               is_optional = EXCLUDED.is_optional`,
        [
          paper.id,
          bankQuestionId,
          item.paper_order,
          item.original_question_number,
          item.section_name || '',
          Number(item.marks ?? 4),
          Number(item.negative_marks ?? 1),
          Boolean(item.is_optional),
        ]
      );

      await client.query(
        `UPDATE pyq_extracted_items
         SET verification_status = 'approved',
             promoted_bank_question_id = $1,
             reviewed_by = $2,
             reviewed_at = NOW(),
             updated_at = NOW()
         WHERE id = $3`,
        [bankQuestionId, adminUserId, item.id]
      );
      approvedCount++;
    }

    // Update paper & batch summary counts
    const countsRes = await client.query(
      `SELECT
         COUNT(*) FILTER (WHERE verification_status = 'approved')::int AS approved_cnt,
         COUNT(*) FILTER (WHERE verification_status = 'rejected')::int AS rejected_cnt,
         COUNT(*) FILTER (WHERE verification_status = 'pending')::int AS pending_cnt
       FROM pyq_extracted_items WHERE batch_id = $1`,
      [batchId]
    );
    const c = countsRes.rows[0];
    const nextBatchStatus = c.pending_cnt === 0 ? 'completed' : batch.status;

    await client.query(
      `UPDATE pyq_import_batches
       SET approved_count = $1, rejected_count = $2, status = $3, updated_at = NOW()
       WHERE id = $4`,
      [c.approved_cnt, c.rejected_cnt, nextBatchStatus, batchId]
    );

    const paperMarksRes = await client.query(
      `SELECT COUNT(*)::int AS q_cnt, COALESCE(SUM(marks), 0)::numeric AS total_m
       FROM pyq_paper_questions WHERE paper_id = $1`,
      [paper.id]
    );
    await client.query(
      `UPDATE pyq_papers
       SET total_questions = $1,
           total_marks = $2,
           publish_status = CASE WHEN $3 = 0 AND publish_status = 'draft' THEN 'verified' ELSE publish_status END,
           verified_by = COALESCE(verified_by, $4),
           verified_at = COALESCE(verified_at, NOW()),
           updated_at = NOW()
       WHERE id = $5`,
      [paperMarksRes.rows[0].q_cnt, paperMarksRes.rows[0].total_m, c.pending_cnt, adminUserId, paper.id]
    );
  });

  await invalidateAllQuestionCaches().catch(() => {});
  await recordPyqAuditLog(dbPool, {
    paper_id: paper.id,
    batch_id: batchId,
    institution_id: batch.institution_id,
    actor_id: adminUserId,
    action: 'items_approved',
    details: { approved_count: approvedCount, reused_count: reusedCount, skipped_invalid: skippedInvalid.length },
  });

  return { approved_count: approvedCount, reused_count: reusedCount, skipped_invalid: skippedInvalid };
}

/**
 * Safely rolls back an import batch: removes paper mappings, deletes newly inserted
 * question_bank rows not referenced by other papers/assessments, and marks batch rolled_back.
 */
export async function rollbackPyqBatch({ dbPool = pool, batchId, adminUserId = null }) {
  const bRes = await dbPool.query(`SELECT * FROM pyq_import_batches WHERE id = $1`, [batchId]);
  const batch = bRes.rows[0];
  if (!batch) throw new Error('PYQ import batch not found');

  let removedBankIds = 0;
  await withTransaction(async (client) => {
    const promotedRes = await client.query(
      `SELECT DISTINCT promoted_bank_question_id AS qb_id
       FROM pyq_extracted_items
       WHERE batch_id = $1 AND promoted_bank_question_id IS NOT NULL`,
      [batchId]
    );

    await client.query(`DELETE FROM pyq_paper_questions WHERE paper_id = $1`, [batch.paper_id]);

    for (const row of promotedRes.rows) {
      const qbId = row.qb_id;
      const refCheck = await client.query(
        `SELECT
           (SELECT COUNT(*)::int FROM pyq_paper_questions WHERE question_bank_id = $1) AS pq_refs,
           (SELECT COUNT(*)::int FROM questions WHERE bank_question_id = $1) AS test_refs`,
        [qbId]
      );
      if (Number(refCheck.rows[0].pq_refs) === 0 && Number(refCheck.rows[0].test_refs) === 0) {
        await client.query(`DELETE FROM question_bank WHERE id = $1`, [qbId]);
        removedBankIds++;
      }
    }

    await client.query(
      `UPDATE pyq_extracted_items
       SET verification_status = 'rolled_back', promoted_bank_question_id = NULL, updated_at = NOW()
       WHERE batch_id = $1`,
      [batchId]
    );
    await client.query(
      `UPDATE pyq_import_batches
       SET status = 'rolled_back', current_stage = 'Rolled back by admin', updated_at = NOW()
       WHERE id = $1`,
      [batchId]
    );
    await client.query(
      `UPDATE pyq_papers
       SET publish_status = 'archived', total_questions = 0, total_marks = 0, updated_at = NOW()
       WHERE id = $1`,
      [batch.paper_id]
    );
  });

  await invalidateAllQuestionCaches().catch(() => {});
  await recordPyqAuditLog(dbPool, {
    paper_id: batch.paper_id,
    batch_id: batchId,
    institution_id: batch.institution_id,
    actor_id: adminUserId,
    action: 'batch_rolled_back',
    details: { removed_bank_questions: removedBankIds },
  });

  return { rolled_back: true, removed_bank_questions: removedBankIds };
}
