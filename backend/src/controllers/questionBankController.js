import fs from 'fs';
import { query, withTransaction } from '../config/db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { parseQuestionCsv, questionsToCsv } from '../utils/csvQuestions.js';
import { rememberCache, delCache, setCache, getCache } from '../config/redis.js';
import { normalizeQuestionBankPayload } from '../utils/questionBankPayload.js';
import { env } from '../config/env.js';
import { verifyPdfMagicBytes, cleanupUploadedFiles } from '../middleware/pdfUpload.js';
import { stripHeadersAndFooters, formatQuestionStructure } from '../utils/questionFormatter.js';
import { formatChemicalFormulas } from '../utils/chemistryFormatter.js';
import { resolveStandardChapter } from '../utils/chapterResolver.js';
import { invalidateExamPaperCache, invalidateQuestionMeta } from '../services/examCacheService.js';
import {
  ensureQuestionPersistenceSchema,
  diffQuestionFields,
  mergeModifiedFields,
  assertOptimisticVersion,
  recordQuestionAudit,
  getQuestionBankCacheVersion,
  invalidateAllQuestionCaches,
} from '../services/questionPersistenceService.js';

const runInTransaction = (fn) => (
  typeof withTransaction === 'function' ? withTransaction(fn) : fn({ query })
);

const NEET_CATEGORIES = ['Physics', 'Chemistry', 'Botany', 'Zoology', 'PYQ'];
const JEE_CATEGORIES = ['Physics', 'Chemistry', 'Mathematics', 'PYQ'];
const CATEGORIES = ['Physics', 'Chemistry', 'Mathematics', 'Botany', 'Zoology', 'PYQ'];

const asJson = (value, fallback) => {
  if (value == null) return JSON.stringify(fallback);
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
};

/**
 * GET /api/question-bank/categories?exam_type=NEET
 */
export const listCategories = asyncHandler(async (req, res) => {
  const { exam_type, skip_cache, refresh } = req.query;
  const isBypass = skip_cache === 'true' || refresh === 'true';
  const normExamType = (exam_type && exam_type !== 'all' && exam_type !== 'All') ? exam_type.toUpperCase() : null;
  const qbVer = await getQuestionBankCacheVersion();
  const cacheKey = `cache:qb:categories:v${qbVer}:${normExamType || 'all'}`;

  const fetchCategories = async () => {
    let sql = `SELECT category, COUNT(*)::int AS count FROM question_bank`;
    const params = [];
    if (normExamType) {
      params.push(normExamType);
      sql += ` WHERE UPPER(COALESCE(exam_type, 'NEET')) = $1`;
    }
    sql += ` GROUP BY category ORDER BY category`;
    let result;
    try {
      result = await query(sql, params);
    } catch (err) {
      if (err?.code === '42703' || (err?.message && err.message.includes('exam_type'))) {
        await query(`
          ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS exam_type VARCHAR(50) DEFAULT 'NEET';
          CREATE INDEX IF NOT EXISTS idx_question_bank_exam_type ON question_bank(exam_type);
        `).catch(() => {});
        result = await query(sql, params);
      } else {
        throw err;
      }
    }
    const countsMap = new Map();
    for (const r of result.rows) {
      if (!r.category) continue;
      const lower = r.category.trim().toLowerCase();
      countsMap.set(lower, (countsMap.get(lower) || 0) + Number(r.count));
    }

    const seenLower = new Set();
    const categoriesList = [];
    const baseCategories = normExamType === 'JEE'
      ? JEE_CATEGORIES
      : (normExamType === 'NEET' ? NEET_CATEGORIES : CATEGORIES);

    for (const c of baseCategories) {
      const lower = c.toLowerCase();
      seenLower.add(lower);
      const count = countsMap.get(lower) || 0;
      categoriesList.push({ name: c, count });
    }

    for (const r of result.rows) {
      if (!r.category) continue;
      const lower = r.category.trim().toLowerCase();
      if (lower === 'biology') continue; // Exclude legacy biology category
      if (normExamType === 'NEET' && lower === 'mathematics') continue;
      if (normExamType === 'JEE' && (lower === 'botany' || lower === 'zoology')) continue;
      if (!seenLower.has(lower)) {
        seenLower.add(lower);
        const displayName = r.category.trim().replace(/\b\w/g, (ch) => ch.toUpperCase());
        categoriesList.push({ name: displayName, count: countsMap.get(lower) || 0 });
      }
    }

    return { categories: categoriesList };
  };

  if (isBypass) {
    const payload = await fetchCategories();
    if (payload?.categories?.length > 0) {
      await setCache(cacheKey, payload, 300);
    }
    return res.json(payload);
  }

  const cached = await getCache(cacheKey);
  if (cached !== null && cached.categories && cached.categories.length > 0) {
    return res.json(cached);
  }

  const payload = await fetchCategories();
  if (payload?.categories?.length > 0) {
    await setCache(cacheKey, payload, 300);
  }
  res.json(payload);
});

/**
 * GET /api/question-bank?category=Physics&exam_type=NEET
 */
export const listBankQuestions = asyncHandler(async (req, res) => {
  res.setHeader('X-Accel-Buffering', 'no');
  const { category, chapter, subject, exam_type, skip_cache, refresh } = req.query;
  const isBypass = skip_cache === 'true' || refresh === 'true';
  if (isBypass) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  } else {
    res.setHeader('Cache-Control', 'private, no-cache, must-revalidate');
  }
  const normExamType = (exam_type && exam_type !== 'all' && exam_type !== 'All') ? exam_type.toUpperCase() : null;
  const qbVer = await getQuestionBankCacheVersion();
  const cacheKey = `cache:qb:list:v${qbVer}:${(normExamType || 'all').toLowerCase()}:${(category || 'all').toLowerCase()}:${(subject || 'all').toLowerCase()}:${(chapter || 'all').toLowerCase()}`;

  const fetchQuestions = async () => {
    let sql = `
      SELECT 
        qb.*,
        COALESCE(c.name, NULLIF(qb.chapter, '')) AS chapter,
        c.name AS chapter_name, 
        s.name AS subject_name
      FROM question_bank qb
      LEFT JOIN chapters c ON qb.chapter_id = c.id
      LEFT JOIN subjects s ON qb.subject_id = s.id
    `;
    const conditions = [];
    const params = [];
    if (normExamType) {
      params.push(normExamType);
      conditions.push(`UPPER(COALESCE(qb.exam_type, 'NEET')) = $${params.length}`);
    }
    if (category && category !== 'All' && category !== 'all') {
      params.push(category.toLowerCase());
      conditions.push(`LOWER(qb.category) = $${params.length}`);
    }

    // If specific subject is requested (e.g. while in PYQ mode)
    if (subject && subject !== 'All' && subject !== 'all') {
      params.push(subject.toLowerCase());
      conditions.push(`(LOWER(qb.subject) = $${params.length} OR (qb.subject IS NULL AND LOWER(s.name) = $${params.length}))`);
    }

    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }
    sql += ' ORDER BY qb.category, qb.id ASC';
    let result;
    try {
      result = await query(sql, params);
    } catch (err) {
      if (err?.code === '42703' || (err?.message && err.message.includes('exam_type'))) {
        await query(`
          ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS exam_type VARCHAR(50) DEFAULT 'NEET';
          CREATE INDEX IF NOT EXISTS idx_question_bank_exam_type ON question_bank(exam_type);
        `).catch(() => {});
        result = await query(sql, params);
      } else {
        throw err;
      }
    }

    // Efficiently map test usage only for the matched questions
    const qIds = (result.rows || []).map((r) => r.id);
    const usageMap = new Map();
    if (qIds.length > 0) {
      try {
        const tuRes = await query(`
          SELECT 
            q.bank_question_id,
            COUNT(DISTINCT q.assessment_id)::int AS test_count,
            json_agg(
              DISTINCT jsonb_build_object(
                'assessment_id', q.assessment_id,
                'test_name', COALESCE(t.test_name, a.title, 'Test #' || q.assessment_id)
              )
            ) AS used_in_tests
          FROM questions q
          LEFT JOIN assessments a ON q.assessment_id = a.id
          LEFT JOIN tests t ON a.id = t.id
          WHERE q.bank_question_id = ANY($1::int[])
          GROUP BY q.bank_question_id
        `, [qIds]);
        for (const tu of tuRes.rows) {
          usageMap.set(tu.bank_question_id, tu);
        }
      } catch (_) {}
    }

    let questions = (result.rows || []).map((row) => {
      const tu = usageMap.get(row.id);
      const usedInTests = tu?.used_in_tests || [];
      const testCount = tu?.test_count || 0;
      const computedStatus = (row.status === 'already_chosen' || testCount > 0)
        ? 'already_chosen'
        : (row.status || 'normal');

      const catOrSubj = (row.category && row.category.toLowerCase() !== 'pyq')
        ? (row.category || row.subject_name || '')
        : (row.subject || row.subject_name || row.category || '');
      const standardChapter = resolveStandardChapter(
        catOrSubj,
        row.topic || '',
        row.question_text || '',
        row.chapter_name || row.chapter || '',
        row.id
      );
      return {
        ...row,
        chapter: standardChapter,
        status: computedStatus,
        used_in_tests: usedInTests,
        test_count: testCount,
      };
    });

    if (chapter && chapter !== 'All' && chapter !== 'all') {
      const chapLower = chapter.trim().toLowerCase();
      questions = questions.filter(
        (q) => (q.chapter && q.chapter.toLowerCase() === chapLower) ||
               (q.chapter_name && q.chapter_name.toLowerCase() === chapLower) ||
               (q.topic && q.topic.toLowerCase() === chapLower)
      );
    }

    return { questions };
  };

  if (isBypass) {
    const payload = await fetchQuestions();
    if (payload?.questions?.length > 0) {
      await setCache(cacheKey, payload, 300);
    }
    return res.json(payload);
  }

  const cached = await getCache(cacheKey);
  if (cached !== null && cached.questions && cached.questions.length > 0) {
    return res.json(cached);
  }

  const payload = await fetchQuestions();
  if (payload?.questions?.length > 0) {
    await setCache(cacheKey, payload, 300);
  }
  res.json(payload);
});

/**
 * POST /api/question-bank/:id/import/:assessmentId
 */
export const importToAssessment = asyncHandler(async (req, res) => {
  const { id, assessmentId } = req.params;
  const { section_id } = req.body || {};

  const bank = await query('SELECT * FROM question_bank WHERE id = $1', [id]);
  if (bank.rowCount === 0) throw ApiError.notFound('Bank question not found');

  const a = await query('SELECT id FROM assessments WHERE id = $1', [assessmentId]);
  if (a.rowCount === 0) throw ApiError.notFound('Assessment not found');

  const b = bank.rows[0];
  const maxRes = await query(
    'SELECT COALESCE(MAX(position), 0) + 1 AS next FROM questions WHERE assessment_id = $1',
    [assessmentId]
  );

  let subject_id = b.subject_id || null;
  let subject = b.subject || null;
  let chapter_id = b.chapter_id || null;
  let topic = b.topic || b.category || null;

  if (subject_id && !subject) {
    const sRes = await query('SELECT name FROM subjects WHERE id = $1', [subject_id]);
    if (sRes.rows.length > 0) subject = sRes.rows[0].name;
  } else if (!subject_id && subject) {
    const sRes = await query('SELECT id FROM subjects WHERE LOWER(name) = LOWER($1)', [subject]);
    if (sRes.rows.length > 0) subject_id = sRes.rows[0].id;
  } else if (!subject_id && b.category) {
    const sRes = await query('SELECT id, name FROM subjects WHERE LOWER(name) = LOWER($1)', [b.category]);
    if (sRes.rows.length > 0) {
      subject_id = sRes.rows[0].id;
      subject = sRes.rows[0].name;
    }
  }

  if (chapter_id && !topic) {
    const cRes = await query('SELECT name FROM chapters WHERE id = $1', [chapter_id]);
    if (cRes.rows.length > 0) topic = cRes.rows[0].name;
  } else if (!chapter_id && topic && subject_id) {
    const cRes = await query('SELECT id FROM chapters WHERE subject_id = $1 AND LOWER(name) = LOWER($2)', [subject_id, topic]);
    if (cRes.rows.length > 0) chapter_id = cRes.rows[0].id;
  }

  const allMedia = b.image_url ? [{ type: 'question', url: b.image_url, id: 'q-diagram' }] : [];
  const result = await query(
    `INSERT INTO questions
       (assessment_id, section_id, question_type, question_text, options, correct_index, correct_indices,
        numeric_answer, numerical_tolerance, assertion_text, reason_text,
        marks, position, starter_code, test_cases, language, bank_category, solution, image_url, solution_image_url, subject_id, chapter_id, difficulty, subject, topic, media, bank_question_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)
     RETURNING *`,
    [
      assessmentId,
      section_id || null,
      b.question_type,
      b.question_text,
      asJson(b.options, []),
      b.correct_index,
      asJson(b.correct_indices, []),
      b.numeric_answer !== undefined ? b.numeric_answer : null,
      b.numerical_tolerance !== undefined ? b.numerical_tolerance : 0,
      b.assertion_text || null,
      b.reason_text || null,
      4,
      maxRes.rows[0].next,
      b.starter_code || '',
      asJson(b.test_cases, []),
      b.language || 'javascript',
      b.category,
      b.solution || '',
      b.image_url || '',
      b.solution_image_url || '',
      subject_id,
      chapter_id,
      b.difficulty || 'medium',
      subject,
      topic,
      JSON.stringify(allMedia),
      b.id,
    ]
  );
  await query("UPDATE question_bank SET status = 'already_chosen' WHERE id = $1", [id]).catch(() => {});
  await delCache('cache:qb:*');
  await delCache('cache:qb:list:*');
  await delCache('cache:qb:categories:*');
  res.status(201).json({ question: result.rows[0] });
});

export const createBankQuestion = asyncHandler(async (req, res) => {
  const payload = normalizeQuestionBankPayload(req.body);
  const {
    category,
    question_type,
    question_text,
    options,
    correct_index,
    correct_indices,
    numeric_answer,
    numerical_tolerance,
    assertion_text,
    reason_text,
    marks,
    solution,
    subject_id,
    chapter_id,
    difficulty,
    image_url,
    solution_image_url,
    chapter,
    topic,
    subject,
    status,
  } = payload;

  let effectiveChapterId = chapter_id || null;
  if (!effectiveChapterId && subject_id && chapter) {
    const chMatch = await query(
      'SELECT id FROM chapters WHERE subject_id = $1 AND LOWER(name) = LOWER($2) LIMIT 1',
      [subject_id, chapter]
    );
    if (chMatch.rows.length > 0) {
      effectiveChapterId = chMatch.rows[0].id;
    }
  }

  const isPyq = String(category || '').toUpperCase() === 'PYQ' || String(subject || '').toUpperCase() === 'PYQ';
  const effectiveCategory = isPyq ? 'PYQ' : (category || subject);
  const effectiveSubject = (subject && String(subject).toUpperCase() !== 'PYQ')
    ? subject
    : (effectiveCategory !== 'PYQ' ? effectiveCategory : null);

  const effectiveExamType = (payload.exam_type && ['NEET', 'JEE'].includes(String(payload.exam_type).toUpperCase()))
    ? String(payload.exam_type).toUpperCase()
    : (String(effectiveCategory).toLowerCase() === 'mathematics' ? 'JEE' : 'NEET');

  const result = await query(
    `INSERT INTO question_bank (
       category, question_type, question_text, options, correct_index, correct_indices,
       numeric_answer, numerical_tolerance, assertion_text, reason_text, marks, solution,
       subject_id, chapter_id, difficulty, image_url, solution_image_url, chapter, topic, subject, status, exam_type
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,
    [
      effectiveCategory,
      question_type || 'mcq',
      question_text,
      asJson(options, []),
      Number(correct_index ?? 0),
      asJson(correct_indices, []),
      numeric_answer !== undefined ? numeric_answer : null,
      numerical_tolerance !== undefined ? numerical_tolerance : 0,
      assertion_text || null,
      reason_text || null,
      Number(marks ?? 4),
      solution || '',
      subject_id || null,
      effectiveChapterId,
      difficulty || 'medium',
      image_url || '',
      solution_image_url || '',
      chapter || '',
      topic || '',
      effectiveSubject || effectiveCategory,
      status || 'normal',
      effectiveExamType,
    ]
  );
  await invalidateAllQuestionCaches({ categories: [effectiveCategory, effectiveSubject] });
  res.status(201).json({ question: result.rows[0] });
});

export const updateBankQuestion = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const payload = normalizeQuestionBankPayload(req.body);
  const {
    category,
    question_type,
    question_text,
    options,
    correct_index,
    correct_indices,
    numeric_answer,
    numerical_tolerance,
    assertion_text,
    reason_text,
    marks,
    solution,
    subject_id,
    chapter_id,
    difficulty,
    image_url,
    solution_image_url,
    image_public_id,
    solution_image_public_id,
    chapter,
    topic,
    subject,
    status,
  } = payload;

  await ensureQuestionPersistenceSchema(query);

  const txOutcome = await runInTransaction(async (client) => {
    const existing = await client.query('SELECT * FROM question_bank WHERE id = $1 FOR UPDATE', [id]);
    if (existing.rowCount === 0) throw ApiError.notFound('Question not found');
    const q = existing.rows[0];

    assertOptimisticVersion(q, {
      version: req.body?.version ?? payload.version,
      expected_version: req.body?.expected_version ?? payload.expected_version,
      client_updated_at: req.body?.client_updated_at ?? payload.client_updated_at,
    });

    let effectiveChapterId = chapter_id !== undefined ? (chapter_id || null) : q.chapter_id;
    const effectiveSubjectId = subject_id !== undefined ? (subject_id || null) : q.subject_id;
    const effectiveChapter = chapter !== undefined ? chapter : q.chapter;
    const isExistingPyq = String(q.category || '').toUpperCase() === 'PYQ';
    const isIncomingPyq = String(category || '').toUpperCase() === 'PYQ';

    let effectiveCategory = q.category;
    if (isExistingPyq || isIncomingPyq) {
      effectiveCategory = 'PYQ';
    } else if (category !== undefined && category !== null && category !== '') {
      effectiveCategory = category;
    } else {
      effectiveCategory = subject || q.subject || q.category;
    }

    const effectiveSubject = (subject !== undefined && subject !== null && String(subject).toUpperCase() !== 'PYQ')
      ? subject
      : (q.subject && String(q.subject).toUpperCase() !== 'PYQ'
          ? q.subject
          : (effectiveCategory !== 'PYQ' ? effectiveCategory : null));
    const effectiveStatus = status !== undefined ? status : (q.status || 'normal');

    if (!effectiveChapterId && effectiveSubjectId && effectiveChapter) {
      const chMatch = await client.query(
        'SELECT id FROM chapters WHERE subject_id = $1 AND LOWER(name) = LOWER($2) LIMIT 1',
        [effectiveSubjectId, effectiveChapter]
      );
      if (chMatch.rows.length > 0) {
        effectiveChapterId = chMatch.rows[0].id;
      }
    }

    const safeOptionsJson = options !== undefined
      ? asJson(options, [])
      : (typeof q.options === 'string' ? q.options : JSON.stringify(q.options || []));

    const safeCorrectIndex = correct_index !== undefined
      ? (correct_index === null || correct_index === '' ? null : Number(correct_index))
      : q.correct_index;

    const safeIndicesJson = correct_indices !== undefined
      ? asJson(correct_indices, [])
      : (typeof q.correct_indices === 'string' ? q.correct_indices : JSON.stringify(q.correct_indices || []));

    const effectiveExamType = payload.exam_type !== undefined
      ? String(payload.exam_type).toUpperCase()
      : (q.exam_type || (String(effectiveCategory).toLowerCase() === 'mathematics' ? 'JEE' : 'NEET'));

    const nextQuestionType = question_type || q.question_type || 'mcq';
    const nextQuestionText = question_text ?? q.question_text;
    const nextNumericAnswer = numeric_answer !== undefined ? numeric_answer : q.numeric_answer;
    const nextNumericalTolerance = numerical_tolerance !== undefined ? numerical_tolerance : q.numerical_tolerance;
    const nextAssertionText = assertion_text !== undefined ? assertion_text : q.assertion_text;
    const nextReasonText = reason_text !== undefined ? reason_text : q.reason_text;
    const nextMarks = Number(marks ?? q.marks ?? 4);
    const nextSolution = solution ?? q.solution;
    const nextDifficulty = difficulty ?? q.difficulty;
    const nextImageUrl = image_url !== undefined ? image_url : q.image_url;
    const nextSolutionImageUrl = solution_image_url !== undefined ? solution_image_url : q.solution_image_url;
    const nextImagePublicId = image_public_id !== undefined ? image_public_id : q.image_public_id;
    const nextSolutionImagePublicId = solution_image_public_id !== undefined ? solution_image_public_id : q.solution_image_public_id;
    const nextTopic = topic !== undefined ? topic : q.topic;
    const nextSubject = effectiveSubject || q.subject;

    const diff = diffQuestionFields(q, {
      question_type: nextQuestionType,
      question_text: nextQuestionText,
      options: safeOptionsJson,
      correct_index: safeCorrectIndex,
      correct_indices: safeIndicesJson,
      numeric_answer: nextNumericAnswer,
      numerical_tolerance: nextNumericalTolerance,
      assertion_text: nextAssertionText,
      reason_text: nextReasonText,
      marks: nextMarks,
      solution: nextSolution,
      image_url: nextImageUrl,
      solution_image_url: nextSolutionImageUrl,
      chapter: effectiveChapter,
      topic: nextTopic,
      subject: nextSubject,
      category: effectiveCategory,
      difficulty: nextDifficulty,
      exam_type: effectiveExamType,
      status: effectiveStatus,
    });

    const versionBefore = Number(q.version || 1);
    const versionAfter = versionBefore + 1;
    const mergedFields = mergeModifiedFields(q.manual_edited_fields, diff.modifiedFields);

    const result = await client.query(
      `UPDATE question_bank SET 
         question_type = $1,
         question_text = $2, 
         options = $3, 
         correct_index = $4, 
         correct_indices = $5,
         numeric_answer = $6,
         numerical_tolerance = $7,
         assertion_text = $8,
         reason_text = $9,
         marks = $10, 
         solution = $11,
         subject_id = $12,
         chapter_id = $13,
         difficulty = $14,
         image_url = $15,
         solution_image_url = $16,
         chapter = $17,
         topic = $18,
         subject = $19,
         category = $20,
         status = $21,
         exam_type = $22,
         version = $23,
         is_manually_edited = TRUE,
         manual_edited_at = NOW(),
         manual_edited_by = $24,
         manual_edited_fields = $25::jsonb,
         image_public_id = $26,
         solution_image_public_id = $27,
         updated_at = NOW()
       WHERE id = $28 RETURNING *`,
      [
        nextQuestionType,
        nextQuestionText,
        safeOptionsJson,
        safeCorrectIndex,
        safeIndicesJson,
        nextNumericAnswer,
        nextNumericalTolerance,
        nextAssertionText,
        nextReasonText,
        nextMarks,
        nextSolution,
        effectiveSubjectId,
        effectiveChapterId,
        nextDifficulty,
        nextImageUrl,
        nextSolutionImageUrl,
        effectiveChapter,
        nextTopic,
        nextSubject,
        effectiveCategory,
        effectiveStatus,
        effectiveExamType,
        versionAfter,
        req.user?.id || null,
        JSON.stringify(mergedFields),
        nextImagePublicId || null,
        nextSolutionImagePublicId || null,
        id,
      ]
    );

    // Sync edits to any assessment questions linked to this question bank item atomically
    const newMedia = (nextImageUrl && typeof nextImageUrl === 'string' && nextImageUrl.trim())
      ? JSON.stringify([{ type: 'question', url: nextImageUrl.trim(), id: 'q-diagram' }])
      : (nextImageUrl === '' || nextImageUrl === null ? JSON.stringify([]) : null);

    await client.query(
      `UPDATE questions SET 
         question_type = $1,
         question_text = $2, 
         options = $3, 
         correct_index = $4, 
         correct_indices = $5,
         numeric_answer = $6,
         numerical_tolerance = $7,
         assertion_text = $8,
         reason_text = $9,
         marks = $10, 
         solution = $11,
         difficulty = $12,
         image_url = $13,
         solution_image_url = $14,
         chapter = $15,
         topic = $16,
         subject = $17,
         bank_category = $18,
         media = COALESCE($19, media),
         version = COALESCE(version, 1) + 1,
         is_manually_edited = TRUE,
         manual_edited_at = NOW(),
         manual_edited_by = $20,
         manual_edited_fields = $21::jsonb,
         image_public_id = $22,
         solution_image_public_id = $23,
         updated_at = NOW()
       WHERE bank_question_id = $24`,
      [
        nextQuestionType,
        nextQuestionText,
        safeOptionsJson,
        safeCorrectIndex,
        safeIndicesJson,
        nextNumericAnswer,
        nextNumericalTolerance,
        nextAssertionText,
        nextReasonText,
        nextMarks,
        nextSolution,
        nextDifficulty,
        nextImageUrl,
        nextSolutionImageUrl,
        effectiveChapter,
        nextTopic,
        nextSubject,
        effectiveCategory,
        newMedia,
        req.user?.id || null,
        JSON.stringify(mergedFields),
        nextImagePublicId || null,
        nextSolutionImagePublicId || null,
        id,
      ]
    ).catch((syncErr) => {
      // eslint-disable-next-line no-console
      console.warn(`[updateBankQuestion] Warning syncing linked questions for bank #${id}:`, syncErr.message);
    });

    const linkedAssessments = await client.query(
      'SELECT DISTINCT assessment_id, id FROM questions WHERE bank_question_id = $1',
      [id]
    ).catch(() => ({ rows: [] }));

    await recordQuestionAudit(client, {
      entity_type: 'question_bank',
      entity_id: id,
      admin_user_id: req.user?.id || null,
      source: req.body?.update_source || 'admin',
      version_before: versionBefore,
      version_after: versionAfter,
      modified_fields: diff.modifiedFields,
      previous_values: diff.previousValues,
      new_values: diff.newValues,
      previous_image_url: diff.previousImageUrl,
      new_image_url: diff.newImageUrl,
      previous_solution_image_url: diff.previousSolutionImageUrl,
      new_solution_image_url: diff.newSolutionImageUrl,
    });

    return {
      row: result.rows[0],
      linkedAssessmentIds: linkedAssessments.rows.map((r) => r.assessment_id).filter(Boolean),
      linkedQuestionIds: linkedAssessments.rows.map((r) => r.id).filter(Boolean),
      effectiveCategory,
      previousCategory: q.category,
    };
  });

  await invalidateAllQuestionCaches({
    assessmentIds: txOutcome.linkedAssessmentIds,
    questionIds: txOutcome.linkedQuestionIds,
    categories: [txOutcome.effectiveCategory, txOutcome.previousCategory, txOutcome.row?.subject],
  });

  const standardChapter = resolveStandardChapter(
    (txOutcome.row.category && String(txOutcome.row.category).toUpperCase() !== 'PYQ')
      ? (txOutcome.row.category || txOutcome.row.subject || '')
      : (txOutcome.row.subject || txOutcome.row.category || ''),
    txOutcome.row.topic || '',
    txOutcome.row.question_text || '',
    txOutcome.row.chapter_name || txOutcome.row.chapter || '',
    txOutcome.row.id
  );
  const updatedQuestion = {
    ...txOutcome.row,
    chapter: standardChapter,
  };
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.json({ question: updatedQuestion });
});

/**
 * PATCH /api/question-bank/:id/status
 * Body: { status: 'already_chosen' | 'normal' }
 */
export const toggleBankQuestionStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status } = req.body || {};

  const existing = await query('SELECT id, status FROM question_bank WHERE id = $1', [id]);
  if (existing.rowCount === 0) throw ApiError.notFound('Question not found');

  const current = existing.rows[0];
  let nextStatus = status;
  if (!nextStatus) {
    nextStatus = current.status === 'already_chosen' ? 'normal' : 'already_chosen';
  }

  if (nextStatus === 'normal') {
    await query('UPDATE questions SET bank_question_id = NULL WHERE bank_question_id = $1', [id]);
  }

  const result = await query(
    'UPDATE question_bank SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
    [nextStatus, id]
  );
  const cat = result.rows[0]?.category;
  await invalidateAllQuestionCaches({ categories: cat ? [cat] : [] });

  res.json({
    success: true,
    question: {
      ...result.rows[0],
      test_count: nextStatus === 'normal' ? 0 : undefined,
      used_in_tests: nextStatus === 'normal' ? [] : undefined,
    },
    message: `Question status updated to ${nextStatus === 'already_chosen' ? 'Selected for Test' : 'Available'}`,
  });
});

export const getBankQuestionAuditHistory = asyncHandler(async (req, res) => {
  const { id } = req.params;
  await ensureQuestionPersistenceSchema(query);
  const qRes = await query('SELECT id, version, is_manually_edited, manual_edited_at, manual_edited_by, manual_edited_fields FROM question_bank WHERE id = $1', [id]);
  if (qRes.rowCount === 0) throw ApiError.notFound('Question not found');

  const logsRes = await query(
    `SELECT l.*, u.name AS admin_name, u.email AS admin_email
     FROM question_audit_logs l
     LEFT JOIN users u ON u.id = l.admin_user_id
     WHERE l.entity_type = 'question_bank' AND l.entity_id = $1
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT 50`,
    [id]
  ).catch(() => ({ rows: [] }));

  res.json({
    question: qRes.rows[0],
    audit_logs: logsRes.rows || [],
  });
});

export const deleteBankQuestion = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (id === 'all') {
    return deleteAllBankQuestions(req, res);
  }
  const result = await query('DELETE FROM question_bank WHERE id = $1 RETURNING id, category', [id]);
  if (!result.rowCount) throw ApiError.notFound('Question not found');
  await invalidateAllQuestionCaches({ categories: [result.rows[0]?.category] });
  res.json({ message: 'Deleted' });
});

export const deleteAllBankQuestions = asyncHandler(async (req, res) => {
  const { category, scope, exam_type } = req.query;
  let sql = 'DELETE FROM question_bank';
  const conditions = [];
  const params = [];
  if (exam_type && exam_type !== 'all' && exam_type !== 'All') {
    params.push(exam_type.toUpperCase());
    conditions.push(`UPPER(COALESCE(exam_type, 'NEET')) = $${params.length}`);
  }
  if (scope !== 'all' && category && category !== 'all' && category !== 'All') {
    params.push(category.toLowerCase());
    conditions.push(`LOWER(category) = $${params.length}`);
  }
  if (conditions.length > 0) {
    sql += ' WHERE ' + conditions.join(' AND ');
  }
  const result = await query(sql, params);
  await invalidateAllQuestionCaches({ categories: category ? [category] : [] });
  res.json({
    message: 'Questions deleted successfully',
    count: result.rowCount,
  });
});

/**
 * GET /api/question-bank/export?category=Physics&exam_type=NEET
 */
export const exportBankQuestions = asyncHandler(async (req, res) => {
  res.setHeader('X-Accel-Buffering', 'no');
  const { category, exam_type } = req.query;
  let sql = 'SELECT * FROM question_bank';
  const conditions = [];
  const params = [];
  if (exam_type && exam_type !== 'all' && exam_type !== 'All') {
    params.push(exam_type.toUpperCase());
    conditions.push(`UPPER(COALESCE(exam_type, 'NEET')) = $${params.length}`);
  }
  if (category && category !== 'all' && category !== 'All') {
    params.push(category.toLowerCase());
    conditions.push(`LOWER(category) = $${params.length}`);
  }
  if (conditions.length > 0) {
    sql += ' WHERE ' + conditions.join(' AND ');
  }
  sql += ' ORDER BY category, id ASC';
  const result = await query(sql, params);
  const csv = questionsToCsv(result.rows, { includeCategory: true, includeSolution: true });
  const filename = `${(exam_type || 'all').toLowerCase()}_${category ? category.replace(/\s+/g, '_') : 'all'}_bank.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
});

/**
 * POST /api/question-bank/bulk
 * CSV columns: category, question_text, question_type, marks, options, correct_index, correct_indices, solution, exam_type
 */
export const bulkUploadBankQuestions = asyncHandler(async (req, res) => {
  const { csv, default_category, exam_type, authorize_overwrite_manual } = req.body;
  const { rows, errors } = parseQuestionCsv(csv, { requireCategory: !default_category });
  const allowManualOverwrite = authorize_overwrite_manual === true || authorize_overwrite_manual === 'true';

  await ensureQuestionPersistenceSchema(query);
  const created = [];
  const skippedManual = [];
  for (const row of rows) {
    const category = row.category || default_category;
    if (!category) {
      errors.push({ line: row.line, error: 'Missing category' });
      continue;
    }
    const rowExamType = (row.exam_type || exam_type)
      ? String(row.exam_type || exam_type).toUpperCase()
      : (String(category).toLowerCase() === 'mathematics' ? 'JEE' : 'NEET');
    try {
      const existingDup = await query(
        `SELECT id, version, is_manually_edited, question_text, image_url, solution_image_url
         FROM question_bank
         WHERE LOWER(category) = LOWER($1)
           AND UPPER(COALESCE(exam_type, 'NEET')) = $2
           AND LOWER(TRIM(question_text)) = LOWER(TRIM($3))
         LIMIT 1`,
        [category, rowExamType, row.question_text]
      );
      if (existingDup.rows.length > 0) {
        const dup = existingDup.rows[0];
        if (dup.is_manually_edited && !allowManualOverwrite) {
          skippedManual.push({ line: row.line, id: dup.id, reason: 'Protected manually edited question' });
          continue;
        }
        if (allowManualOverwrite) {
          const upd = await query(
            `UPDATE question_bank
             SET question_type = $1, options = $2, correct_index = $3, correct_indices = $4,
                 marks = $5, solution = $6, difficulty = $7, image_url = COALESCE(NULLIF($8, ''), image_url),
                 version = COALESCE(version, 1) + 1, updated_at = NOW()
             WHERE id = $9 RETURNING id, question_text, category, exam_type`,
            [
              row.question_type,
              asJson(row.options, []),
              row.correct_index,
              asJson(row.correct_indices, []),
              row.marks,
              row.solution || '',
              row.difficulty || 'medium',
              row.image_url || '',
              dup.id,
            ]
          );
          await recordQuestionAudit(query, {
            entity_type: 'question_bank',
            entity_id: dup.id,
            admin_user_id: req.user?.id || null,
            source: 'csv_import_authorized_overwrite',
            version_before: Number(dup.version || 1),
            version_after: Number(dup.version || 1) + 1,
            modified_fields: ['bulk_overwrite'],
            previous_image_url: dup.image_url || null,
            new_image_url: row.image_url || dup.image_url || null,
          });
          if (upd.rows[0]) created.push(upd.rows[0]);
          continue;
        }
      }

      const result = await query(
        `INSERT INTO question_bank (category, question_type, question_text, options, correct_index, correct_indices, marks, solution, subject_id, chapter_id, difficulty, image_url, exam_type)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id, question_text, category, exam_type`,
        [
          category,
          row.question_type,
          row.question_text,
          asJson(row.options, []),
          row.correct_index,
          asJson(row.correct_indices, []),
          row.marks,
          row.solution || '',
          row.subject_id || null,
          row.chapter_id || null,
          row.difficulty || 'medium',
          row.image_url || '',
          rowExamType,
        ]
      );
      created.push(result.rows[0]);
    } catch (err) {
      errors.push({ line: row.line, error: err.message });
    }
  }

  await invalidateAllQuestionCaches({ categories: default_category ? [default_category] : [] });
  res.status(201).json({ created: created.length, questions: created, skipped_manual: skippedManual, errors });
});

/**
 * POST /api/question-bank/bulk-import/:assessmentId
 * Body: { category } or { ids: number[] }, optional section_id
 */
export const bulkImportToAssessment = asyncHandler(async (req, res) => {
  const { assessmentId } = req.params;
  const { category, ids, section_id } = req.body || {};

  let testRow = null;
  const t = await query(
    'SELECT id, test_name, title, test_type, duration_minutes, syllabus, max_marks, is_published FROM tests WHERE id = $1',
    [assessmentId]
  );
  if (t.rowCount > 0) {
    testRow = t.rows[0];
  }

  let a = await query('SELECT id, title, description, duration_minutes, test_type FROM assessments WHERE id = $1', [assessmentId]);
  if (a.rowCount === 0) {
    if (!testRow) throw ApiError.notFound('Assessment or Test not found');
    await query(
      `INSERT INTO assessments (id, title, description, instructions, duration_minutes, passing_marks, max_violations, result_visible, is_published)
       VALUES ($1, $2, $3, 'Standard CBT Instructions', $4, $5, 3, true, $6)
       ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title`,
      [
        assessmentId,
        testRow.test_name || testRow.title || 'Assessment',
        testRow.syllabus || '',
        testRow.duration_minutes || 180,
        Math.round((testRow.max_marks || 0) * 0.4) || 0,
        Boolean(testRow.is_published),
      ]
    );
  } else if (!testRow) {
    testRow = a.rows[0];
  }

  const CANONICAL_NEET_ORDER = ['Physics', 'Chemistry', 'Botany', 'Zoology', 'Mathematics', 'Biology'];
  const getSubjectRank = (name) => {
    if (!name || typeof name !== 'string') return 999;
    const s = name.trim().toLowerCase();
    if (s.includes('phys')) return 1;
    if (s.includes('chem')) return 2;
    if (s.includes('botan')) return 3;
    if (s.includes('zool')) return 4;
    if (s.includes('math')) return 5;
    if (s.includes('bio')) return 6;
    return 999;
  };

  const normalizeCanonicalSubject = (name) => {
    if (!name || typeof name !== 'string') return null;
    const s = name.trim().toLowerCase();
    if (s.includes('phys')) return 'Physics';
    if (s.includes('chem')) return 'Chemistry';
    if (s.includes('botan')) return 'Botany';
    if (s.includes('zool')) return 'Zoology';
    if (s.includes('math')) return 'Mathematics';
    if (s.includes('bio')) return 'Biology';
    return name.trim();
  };

  // Load existing sections to auto-match section by question category/subject
  const secRes = await query('SELECT id, name, position FROM assessment_sections WHERE assessment_id = $1 ORDER BY position ASC', [assessmentId]);
  let existingSections = secRes.rows;
  const defaultSections = [
    { name: 'Physics', section_type: 'technical_mcq', position: 1 },
    { name: 'Chemistry', section_type: 'technical_mcq', position: 2 },
    { name: 'Botany', section_type: 'technical_mcq', position: 3 },
    { name: 'Zoology', section_type: 'technical_mcq', position: 4 },
    { name: 'Mathematics', section_type: 'technical_mcq', position: 5 },
  ];

  if (existingSections.length === 0) {
    for (const s of defaultSections) {
      const insSec = await query(
        `INSERT INTO assessment_sections (assessment_id, name, section_type, position) VALUES ($1,$2,$3,$4) RETURNING id, name, position`,
        [assessmentId, s.name, s.section_type, s.position]
      );
      if (insSec.rows.length) existingSections.push(insSec.rows[0]);
    }
  } else {
    // Ensure existing sections with canonical names have correct canonical positions
    for (const s of existingSections) {
      const rank = getSubjectRank(s.name);
      if (rank <= 5 && s.position !== rank) {
        await query('UPDATE assessment_sections SET position = $1 WHERE id = $2', [rank, s.id]).catch(() => {});
        s.position = rank;
      }
    }
    existingSections.sort((a, b) => (a.position || 0) - (b.position || 0));
  }

  let bankRows;
  if (Array.isArray(ids) && ids.length) {
    const result = await query('SELECT * FROM question_bank WHERE id = ANY($1::int[])', [ids]);
    bankRows = result.rows;
  } else if (category) {
    const result = await query('SELECT * FROM question_bank WHERE LOWER(category) = LOWER($1)', [category]);
    bankRows = result.rows;
  } else {
    throw ApiError.badRequest('Provide category or ids array');
  }

  if (!bankRows.length) throw ApiError.notFound('No bank questions found');

  // Strictly sort bankRows by canonical NEET subject sequence: Physics -> Chemistry -> Botany -> Zoology -> Mathematics -> Biology
  bankRows.sort((a, b) => {
    const subjA = a.subject || a.category || '';
    const subjB = b.subject || b.category || '';
    const rankA = getSubjectRank(subjA);
    const rankB = getSubjectRank(subjB);
    if (rankA !== rankB) return rankA - rankB;
    const chapA = String(a.topic || a.chapter_id || '');
    const chapB = String(b.topic || b.chapter_id || '');
    const cComp = chapA.localeCompare(chapB);
    if (cComp !== 0) return cComp;
    return a.id - b.id;
  });

  const maxRes = await query(
    'SELECT COALESCE(MAX(position), 0) AS max FROM questions WHERE assessment_id = $1',
    [assessmentId]
  );
  let position = maxRes.rows[0].max;
  const imported = [];
  const isNeetAssessment = (testRow?.test_type || testRow?.title || testRow?.test_name || '').toUpperCase().includes('NEET') || (Array.isArray(bankRows) && bankRows.length === 180);

  for (const b of bankRows) {
    position += 1;
    let subject_id = b.subject_id || null;
    let subject = b.subject || null;
    let chapter_id = b.chapter_id || null;
    let topic = b.topic || b.category || null;

    if (subject_id && !subject) {
      const sRes = await query('SELECT name FROM subjects WHERE id = $1', [subject_id]);
      if (sRes.rows.length > 0) subject = sRes.rows[0].name;
    } else if (!subject_id && subject) {
      const sRes = await query('SELECT id FROM subjects WHERE LOWER(name) = LOWER($1)', [subject]);
      if (sRes.rows.length > 0) subject_id = sRes.rows[0].id;
    } else if (!subject_id && b.category) {
      const sRes = await query('SELECT id, name FROM subjects WHERE LOWER(name) = LOWER($1)', [b.category]);
      if (sRes.rows.length > 0) {
        subject_id = sRes.rows[0].id;
        subject = sRes.rows[0].name;
      }
    }

    if (chapter_id && !topic) {
      const cRes = await query('SELECT name FROM chapters WHERE id = $1', [chapter_id]);
      if (cRes.rows.length > 0) topic = cRes.rows[0].name;
    } else if (!chapter_id && topic && subject_id) {
      const cRes = await query('SELECT id FROM chapters WHERE subject_id = $1 AND LOWER(name) = LOWER($2)', [subject_id, topic]);
      if (cRes.rows.length > 0) chapter_id = cRes.rows[0].id;
    }

    // Auto-match section if section_id is not given
    let targetSectionId = section_id || null;
    if (!targetSectionId && existingSections.length > 0) {
      const catKey = (b.category || subject || '').trim().toLowerCase();
      const matched = existingSections.find((s) => s.name && (s.name.trim().toLowerCase() === catKey || catKey.includes(s.name.trim().toLowerCase()) || s.name.trim().toLowerCase().includes(catKey)));
      if (matched) {
        targetSectionId = matched.id;
      } else {
        const normSubj = normalizeCanonicalSubject(b.category || subject);
        if (normSubj) {
          const rank = getSubjectRank(normSubj);
          const insSec = await query(
            `INSERT INTO assessment_sections (assessment_id, name, section_type, position) VALUES ($1,$2,'technical_mcq',$3) RETURNING id, name, position`,
            [assessmentId, normSubj, rank]
          );
          if (insSec.rows.length) {
            existingSections.push(insSec.rows[0]);
            targetSectionId = insSec.rows[0].id;
          }
        }
      }
    }

    const allMedia = b.image_url ? [{ type: 'question', url: b.image_url, id: 'q-diagram' }] : [];
    const result = await query(
      `INSERT INTO questions
         (assessment_id, section_id, question_type, question_text, options, correct_index, correct_indices,
          numeric_answer, numerical_tolerance, assertion_text, reason_text,
          marks, position, starter_code, test_cases, language, bank_category, solution, image_url, solution_image_url, subject_id, chapter_id, difficulty, subject, topic, media, bank_question_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)
       RETURNING id, question_text`,
      [
        assessmentId,
        targetSectionId,
        b.question_type,
        b.question_text,
        asJson(b.options, []),
        b.correct_index,
        asJson(b.correct_indices, []),
        b.numeric_answer !== undefined ? b.numeric_answer : null,
        b.numerical_tolerance !== undefined ? b.numerical_tolerance : 0,
        b.assertion_text || null,
        b.reason_text || null,
        4,
        position,
        b.starter_code || '',
        asJson(b.test_cases, []),
        b.language || 'javascript',
        b.category,
        b.solution || '',
        b.image_url || '',
        b.solution_image_url || '',
        subject_id,
        chapter_id,
        b.difficulty || 'medium',
        subject,
        topic,
        JSON.stringify(allMedia),
        b.id,
      ]
    );
    imported.push(result.rows[0]);
  }

  // Re-sequence all questions in this assessment so they strictly follow canonical NEET order:
  // 1. Physics, 2. Chemistry, 3. Botany, 4. Zoology, 5. Mathematics, 6. Biology, 7. Others
  const allQsRes = await query(
    `SELECT q.id, q.section_id, q.subject, q.bank_category, q.position, s.name as section_name
     FROM questions q
     LEFT JOIN assessment_sections s ON s.id = q.section_id
     WHERE q.assessment_id = $1
     ORDER BY q.position ASC, q.id ASC`,
    [assessmentId]
  );
  const allQs = allQsRes.rows;

  allQs.sort((a, b) => {
    const subjA = a.subject || a.bank_category || a.section_name || '';
    const subjB = b.subject || b.bank_category || b.section_name || '';
    const rankA = getSubjectRank(subjA);
    const rankB = getSubjectRank(subjB);
    if (rankA !== rankB) return rankA - rankB;
    return (a.position || 0) - (b.position || 0) || a.id - b.id;
  });

  for (let idx = 0; idx < allQs.length; idx++) {
    const qItem = allQs[idx];
    const newPos = idx + 1;
    const canonicalSubj = normalizeCanonicalSubject(qItem.subject || qItem.bank_category || qItem.section_name);
    let secId = qItem.section_id;
    if (canonicalSubj) {
      const matchSec = existingSections.find((s) => normalizeCanonicalSubject(s.name) === canonicalSubj);
      if (matchSec) secId = matchSec.id;
    }
    await query(
      'UPDATE questions SET position = $1, section_id = COALESCE($2, section_id) WHERE id = $3',
      [newPos, secId, qItem.id]
    );
  }

  // Remove unused empty sections created during import so test only has active sections
  await query(
    `DELETE FROM assessment_sections 
     WHERE assessment_id = $1 
       AND id NOT IN (SELECT DISTINCT section_id FROM questions WHERE assessment_id = $1 AND section_id IS NOT NULL)`,
    [assessmentId]
  ).catch(() => {});

  // Re-sequence remaining sections by canonical order: Physics -> Chemistry -> Mathematics -> Botany -> Zoology -> Biology
  const remSecsRes = await query(
    'SELECT id, name FROM assessment_sections WHERE assessment_id = $1',
    [assessmentId]
  );
  const remSecs = remSecsRes.rows;
  const CANONICAL_SEC_ORDER = ['Physics', 'Chemistry', 'Mathematics', 'Botany', 'Zoology', 'Biology'];
  const getCanonicalSecRank = (name) => {
    if (!name || typeof name !== 'string') return 999;
    const s = name.trim().toLowerCase();
    const idx = CANONICAL_SEC_ORDER.findIndex((sub) => s.includes(sub.toLowerCase()));
    return idx !== -1 ? idx + 1 : 999;
  };
  remSecs.sort((a, b) => {
    const rankA = getCanonicalSecRank(a.name);
    const rankB = getCanonicalSecRank(b.name);
    if (rankA !== rankB) return rankA - rankB;
    return a.id - b.id;
  });
  for (let sIdx = 0; sIdx < remSecs.length; sIdx++) {
    await query('UPDATE assessment_sections SET position = $1 WHERE id = $2', [sIdx + 1, remSecs[sIdx].id]).catch(() => {});
  }

  const countRes = await query(
    'SELECT COUNT(*)::int as count FROM questions WHERE assessment_id = $1',
    [assessmentId]
  );
  const totalQ = countRes.rows[0]?.count || 0;
  const totalM = totalQ * 4;
  await query(
    'UPDATE tests SET max_marks = $1, updated_at = NOW() WHERE id = $2',
    [totalM, assessmentId]
  ).catch(() => {});
  await query(
    'UPDATE assessments SET passing_marks = GREATEST(passing_marks, $1), updated_at = NOW() WHERE id = $2',
    [Math.round(totalM * 0.4), assessmentId]
  ).catch(() => {});

  const bankIds = bankRows.map((b) => b.id).filter(Boolean);
  if (bankIds.length > 0) {
    await query("UPDATE question_bank SET status = 'already_chosen' WHERE id = ANY($1::int[])", [bankIds]).catch(() => {});
  }
  await delCache(`cache:exam:${assessmentId}`);
  await delCache('cache:exam:*');
  await invalidateAllQuestionCaches({ assessmentIds: [assessmentId] });

  await query('UPDATE assessments SET updated_at = NOW() WHERE id = $1', [assessmentId]).catch(() => {});
  await query('UPDATE tests SET updated_at = NOW() WHERE id = $1', [assessmentId]).catch(() => {});

  res.status(201).json({ imported: imported.length, questions: imported });
});

/**
 * POST /api/question-bank/upload-pdf
 * Uploads a question paper PDF (and optional answer key/solutions PDF) to extract
 * questions, options, answers, and solutions directly into the Question Bank for selected or auto-detected subjects.
 */
export const uploadPdfToQuestionBank = asyncHandler(async (req, res) => {
  try {
    await ensureQuestionPersistenceSchema(query);
    const {
      file_base64,
      file_name: bodyFileName = 'question_paper.pdf',
      category = 'auto',
      answer_key_base64,
      answer_key_name: bodyAkName = 'answer_key.pdf',
      default_marks = 4,
      include_answers = true,
      difficulty = 'medium',
      page_range,
      pageRange,
      chapter: bodyChapter,
      chapter_id: bodyChapterId,
      subject_id: bodySubjectId,
      subject: bodySubject,
      exam_type: bodyExamType = 'NEET',
      use_code_parser: bodyUseCodeParser,
    } = req.body;

    const maxBytes = env.maxPdfUploadBytes || 100 * 1024 * 1024;
    let pdfBuffer = null;
    let fileName = bodyFileName;

    // 1. Resolve Question Paper PDF (Multipart Multer disk storage or Base64 JSON)
    const uploadedPaper = req.files?.file?.[0] || req.files?.question_paper?.[0] || req.file;
    if (uploadedPaper) {
      fileName = uploadedPaper.originalname || bodyFileName;
      if (uploadedPaper.size > maxBytes) {
        const err = new Error(`PDF exceeds the maximum allowed upload size (maximum ${env.maxPdfUploadMb || 100} MB).`);
        err.statusCode = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        throw err;
      }
      const isValidPdf = await verifyPdfMagicBytes(uploadedPaper.path);
      if (!isValidPdf) {
        throw ApiError.badRequest('Invalid PDF format: file is not a valid PDF document.');
      }
      pdfBuffer = await fs.promises.readFile(uploadedPaper.path);
    } else if (file_base64 && typeof file_base64 === 'string') {
      const cleanBase64 = file_base64.replace(/^data:[^;]+;base64,/, '');
      pdfBuffer = Buffer.from(cleanBase64, 'base64');
      if (pdfBuffer.length > maxBytes) {
        const err = new Error(`PDF exceeds the maximum allowed upload size (maximum ${env.maxPdfUploadMb || 100} MB).`);
        err.statusCode = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        throw err;
      }
      const isValidPdf = await verifyPdfMagicBytes(pdfBuffer);
      if (!isValidPdf) {
        throw ApiError.badRequest('Invalid PDF format: file is not a valid PDF document.');
      }
    } else {
      throw ApiError.badRequest('Question paper PDF is required');
    }

    // 2. Resolve optional Answer Key PDF
    let akBuffer = null;
    let answer_key_name = bodyAkName;
    const uploadedAk = req.files?.answer_key?.[0];
    if (uploadedAk) {
      answer_key_name = uploadedAk.originalname || bodyAkName;
      if (uploadedAk.size > maxBytes) {
        const err = new Error(`Answer key PDF exceeds the maximum allowed upload size (maximum ${env.maxPdfUploadMb || 100} MB).`);
        err.statusCode = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        throw err;
      }
      const isValidAkPdf = await verifyPdfMagicBytes(uploadedAk.path);
      if (!isValidAkPdf) {
        throw ApiError.badRequest('Invalid answer key PDF format: file is not a valid PDF document.');
      }
      akBuffer = await fs.promises.readFile(uploadedAk.path);
    } else if (answer_key_base64 && typeof answer_key_base64 === 'string') {
      const cleanAkBase64 = answer_key_base64.replace(/^data:[^;]+;base64,/, '');
      akBuffer = Buffer.from(cleanAkBase64, 'base64');
      if (akBuffer.length > maxBytes) {
        const err = new Error(`Answer key PDF exceeds the maximum allowed upload size (maximum ${env.maxPdfUploadMb || 100} MB).`);
        err.statusCode = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        throw err;
      }
      const isValidAkPdf = await verifyPdfMagicBytes(akBuffer);
      if (!isValidAkPdf) {
        throw ApiError.badRequest('Invalid answer key PDF format: file is not a valid PDF document.');
      }
    }

    // Save question paper file copy to disk if upload middleware is present
    let savedFileUrl = '';
    try {
      const { saveUploadedFile } = await import('../middleware/upload.js');
      savedFileUrl = await saveUploadedFile(pdfBuffer, fileName, 'qb_paper');
    } catch (err) {
      console.warn('[uploadPdfToQuestionBank] Warning: Could not save uploaded PDF copy:', err.message);
    }

    const { parseQuestionsFromPdf, extractPdfText } = await import('../utils/pdfQuestions.js');
    const { parseAnswerKeyAndSolutions } = await import('../utils/pdfQuestionParser.js');

    console.log(`[uploadPdfToQuestionBank] Parsing questions from PDF (${fileName}, pageRange: ${page_range || pageRange || 'all'})...`);
    const shouldIncludeAnswers = include_answers !== false && include_answers !== 'false';
    const isChemistry = (category && category.toLowerCase().includes('chem')) ||
                        (bodySubject && bodySubject.toLowerCase().includes('chem')) ||
                        (bodyChapter && bodyChapter.toLowerCase().includes('chem')) ||
                        (fileName && fileName.toLowerCase().includes('chem'));
    const isJee = String(bodyExamType).toUpperCase() === 'JEE';
    const forceCodeParser = bodyUseCodeParser === true || bodyUseCodeParser === 'true' || isChemistry || (isChemistry && isJee);

    const pdfExtraction = await parseQuestionsFromPdf(pdfBuffer, {
      includeAnswers: shouldIncludeAnswers,
      pageRange: page_range || pageRange,
      category,
      subject: bodySubject || (isChemistry ? 'Chemistry' : undefined),
      chapter: bodyChapter,
      examType: bodyExamType,
      useCodeParser: forceCodeParser,
      fileName,
    });
    let extractedQs = pdfExtraction.rows || [];

    if (!extractedQs.length) {
      const requestedPageRange = page_range || pageRange;
      const pageRangeContext = requestedPageRange ? ` in pages ${requestedPageRange}` : '';
      const extractionDetail = pdfExtraction.visionBypassReason
        ? ` Extraction detail: ${pdfExtraction.visionBypassReason}`
        : '';
      throw ApiError.badRequest(
        `No questions were extracted${pageRangeContext}. Make sure the selected pages contain questions (not only a cover, contents, answer key, or solutions), then try a smaller page range or a clearer PDF.${extractionDetail}`
      );
    }

    console.log(`[uploadPdfToQuestionBank] Extracted ${extractedQs.length} question(s) from PDF.`);

    // Optional: Merge standalone answer key / solution PDF if provided
    if (akBuffer) {
      try {
        console.log(`[uploadPdfToQuestionBank] Processing separate answer key PDF (${answer_key_name})...`);
        let akMap = {};
        let solMap = {};
        let chMap = {};

      try {
        const rawAkText = await extractPdfText(akBuffer);
        if (rawAkText) {
          const parsedAk = parseAnswerKeyAndSolutions(rawAkText);
          akMap = parsedAk.answerKeyMap || {};
          solMap = parsedAk.solutionsMap || {};
          chMap = parsedAk.chaptersMap || {};
        }
      } catch (akTextErr) {
        console.warn('[uploadPdfToQuestionBank] Raw text extraction for answer key failed:', akTextErr.message);
      }

      if (Object.keys(akMap).length === 0 || Object.keys(solMap).length === 0) {
        try {
          const akVision = await parseQuestionsFromPdf(akBuffer, { includeAnswers: true });
          if (akVision.answerKeyMap) akMap = { ...akVision.answerKeyMap, ...akMap };
          if (akVision.solutionMap) {
            for (const [qNum, sObj] of Object.entries(akVision.solutionMap)) {
              if (sObj?.explanation && !solMap[qNum]) solMap[qNum] = sObj.explanation;
              if (sObj?.correctAnswer && akMap[qNum] === undefined) {
                const letter = String(sObj.correctAnswer).trim().toUpperCase();
                if (['A', 'B', 'C', 'D'].includes(letter)) {
                  akMap[qNum] = letter.charCodeAt(0) - 65;
                }
              }
            }
          }
          if (akVision.topicGridMap || akVision.chaptersMap) {
            chMap = { ...(akVision.topicGridMap || akVision.chaptersMap), ...chMap };
          }
        } catch (akVisionErr) {
          console.warn('[uploadPdfToQuestionBank] Vision fallback for answer key failed:', akVisionErr.message);
        }
      }

      // Merge into extracted questions
      for (let i = 0; i < extractedQs.length; i++) {
        const q = extractedQs[i];
        const qNum = q.questionNumber || q.line || (i + 1);
        const isMcq = q.question_type === 'mcq' || (Array.isArray(q.options) && q.options.length > 0) || (q.numeric_answer == null && (!q.question_type || q.question_type === 'mcq'));

        if (akMap[qNum] !== undefined) {
          const rawVal = akMap[qNum];
          if (typeof rawVal === 'number' && rawVal >= 0 && rawVal <= 3) {
            q.correct_index = rawVal;
            q.correctAnswer = String.fromCharCode(65 + rawVal);
            q.question_type = 'mcq';
          } else if (typeof rawVal === 'number' && rawVal >= 1 && rawVal <= 4 && isMcq) {
            q.correct_index = rawVal - 1;
            q.correctAnswer = String.fromCharCode(65 + rawVal - 1);
            q.question_type = 'mcq';
          } else if (typeof rawVal === 'string') {
            const upper = rawVal.trim().toUpperCase();
            if (['A', 'B', 'C', 'D'].includes(upper)) {
              q.correct_index = upper.charCodeAt(0) - 65;
              q.correctAnswer = upper;
              q.question_type = 'mcq';
            } else if (['1', '2', '3', '4'].includes(upper) && isMcq) {
              const idx = parseInt(upper, 10) - 1;
              q.correct_index = idx;
              q.correctAnswer = String.fromCharCode(65 + idx);
              q.question_type = 'mcq';
            } else if (!isNaN(Number(upper))) {
              const numVal = Number(upper);
              if (isMcq && numVal >= 1 && numVal <= 4) {
                q.correct_index = numVal - 1;
                q.correctAnswer = String.fromCharCode(65 + numVal - 1);
                q.question_type = 'mcq';
              } else {
                q.numeric_answer = numVal;
                q.question_type = 'integer';
                q.correct_index = null;
              }
            }
          } else if (typeof rawVal === 'number') {
            q.numeric_answer = rawVal;
            q.question_type = 'integer';
            q.correct_index = null;
          }
        }
        if (solMap[qNum]) {
          let cleanSol = stripHeadersAndFooters(solMap[qNum]).trim();
          cleanSol = cleanSol.replace(/^(?:(?:Q\.?\s*)?\d+[\.\):\-–—\s]+)?(?:ans(?:wer)?|option)?\s*[:\.\-–—]?\s*(?:\([A-Da-d1-4]\)|\[[A-Da-d1-4]\]|[A-Da-d1-4])\s*[:\.\-–—]?\s*/i, '').trim();
          if (cleanSol && (!q.solution || q.solution.length < cleanSol.length)) {
            q.solution = cleanSol;
          }
        }
        if (chMap[qNum] && (!q.chapter || q.chapter === 'General')) {
          q.chapter = chMap[qNum];
          q.topic = chMap[qNum];
        }
      }
    } catch (akErr) {
      console.warn('[uploadPdfToQuestionBank] Answer key processing error:', akErr.message);
    }
  }

  // Subject matching: fetch existing subjects from database
  const subRes = await query('SELECT id, name FROM subjects');
  const subjects = subRes.rows;
  const subjectMap = new Map();
  subjects.forEach((s) => {
    subjectMap.set(s.name.toLowerCase().trim(), s);
  });

  const isPyqUpload = String(category || '').trim().toUpperCase() === 'PYQ';

  // Helper to normalize subject / category name
  const resolveSubject = (qSubject, preferredCategory, preferredSubj) => {
    if (isPyqUpload) {
      if (preferredSubj && preferredSubj.toLowerCase() !== 'auto' && preferredSubj.toLowerCase() !== 'auto-detect') {
        const match = subjectMap.get(preferredSubj.toLowerCase().trim());
        return {
          categoryName: 'PYQ',
          subjectName: match ? match.name : preferredSubj,
          subjectId: match ? match.id : null,
        };
      }
      const candidate = (qSubject || '').trim().toLowerCase();
      let detectedName = 'Botany';
      let detectedId = subjectMap.get('botany')?.id || null;
      if (candidate.includes('chem')) {
        detectedName = subjectMap.get('chemistry')?.name || 'Chemistry';
        detectedId = subjectMap.get('chemistry')?.id || null;
      } else if (candidate.includes('botan')) {
        detectedName = subjectMap.get('botany')?.name || 'Botany';
        detectedId = subjectMap.get('botany')?.id || null;
      } else if (candidate.includes('zool')) {
        detectedName = subjectMap.get('zoology')?.name || 'Zoology';
        detectedId = subjectMap.get('zoology')?.id || null;
      } else if (candidate.includes('bio')) {
        detectedName = subjectMap.get('botany')?.name || 'Botany';
        detectedId = subjectMap.get('botany')?.id || null;
      } else if (candidate.includes('math')) {
        detectedName = subjectMap.get('mathematics')?.name || 'Mathematics';
        detectedId = subjectMap.get('mathematics')?.id || null;
      } else if (candidate.includes('physic')) {
        detectedName = subjectMap.get('physics')?.name || 'Physics';
        detectedId = subjectMap.get('physics')?.id || null;
      }
      return {
        categoryName: 'PYQ',
        subjectName: detectedName,
        subjectId: detectedId,
      };
    }

    if (preferredCategory && preferredCategory.toLowerCase() !== 'auto' && preferredCategory.toLowerCase() !== 'auto-detect') {
      const match = subjectMap.get(preferredCategory.toLowerCase().trim());
      return {
        categoryName: match ? match.name : preferredCategory,
        subjectName: match ? match.name : preferredCategory,
        subjectId: match ? match.id : null,
      };
    }

    const candidate = (qSubject || '').trim().toLowerCase();
    if (candidate.includes('physic')) {
      const match = subjectMap.get('physics');
      return { categoryName: match ? match.name : 'Physics', subjectName: match ? match.name : 'Physics', subjectId: match ? match.id : null };
    }
    if (candidate.includes('chem')) {
      const match = subjectMap.get('chemistry');
      return { categoryName: match ? match.name : 'Chemistry', subjectName: match ? match.name : 'Chemistry', subjectId: match ? match.id : null };
    }
    if (candidate.includes('botan')) {
      const match = subjectMap.get('botany');
      return { categoryName: match ? match.name : 'Botany', subjectName: match ? match.name : 'Botany', subjectId: match ? match.id : null };
    }
    if (candidate.includes('zool')) {
      const match = subjectMap.get('zoology');
      return { categoryName: match ? match.name : 'Zoology', subjectName: match ? match.name : 'Zoology', subjectId: match ? match.id : null };
    }
    if (candidate.includes('bio')) {
      const match = subjectMap.get('biology') || subjectMap.get('botany');
      return { categoryName: match ? match.name : 'Botany', subjectName: match ? match.name : 'Botany', subjectId: match ? match.id : null };
    }
    if (candidate.includes('math')) {
      const match = subjectMap.get('mathematics');
      return { categoryName: match ? match.name : 'Mathematics', subjectName: match ? match.name : 'Mathematics', subjectId: match ? match.id : null };
    }

    // Direct match against known subjects
    for (const [nameLower, sObj] of subjectMap.entries()) {
      if (candidate === nameLower) {
        return { categoryName: sObj.name, subjectName: sObj.name, subjectId: sObj.id };
      }
    }

    // Fallback to default
    return { categoryName: 'Physics', subjectName: 'Physics', subjectId: subjectMap.get('physics')?.id || null };
  };

  // Resolve target subject and target chapter if specified by admin
  let targetSubjectId = bodySubjectId ? Number(bodySubjectId) : null;
  let targetChapterId = bodyChapterId && bodyChapterId !== 'auto' ? Number(bodyChapterId) : null;
  let targetChapterName = bodyChapter && bodyChapter !== 'auto' && bodyChapter !== 'auto-detect' ? String(bodyChapter).trim() : null;

  if (targetChapterId && !targetChapterName) {
    try {
      const chRow = await query('SELECT id, name, subject_id FROM chapters WHERE id = $1', [targetChapterId]);
      if (chRow.rows.length > 0) {
        targetChapterName = chRow.rows[0].name;
        if (!targetSubjectId && chRow.rows[0].subject_id) {
          targetSubjectId = chRow.rows[0].subject_id;
        }
      }
    } catch (err) {
      console.warn('[uploadPdfToQuestionBank] Error fetching chapter by ID:', err.message);
    }
  }

  if (!targetSubjectId && bodySubject && bodySubject.toLowerCase() !== 'auto' && bodySubject.toLowerCase() !== 'auto-detect') {
    const match = subjectMap.get(bodySubject.toLowerCase().trim());
    if (match?.id) targetSubjectId = match.id;
  } else if (!targetSubjectId && category && category.toLowerCase() !== 'auto' && category.toLowerCase() !== 'auto-detect' && !isPyqUpload) {
    const match = subjectMap.get(category.toLowerCase().trim());
    if (match?.id) targetSubjectId = match.id;
  }

  if (targetChapterName && targetSubjectId && !targetChapterId) {
    try {
      const chRow = await query(
        'SELECT id, name FROM chapters WHERE subject_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2)) LIMIT 1',
        [targetSubjectId, targetChapterName]
      );
      if (chRow.rows.length > 0) {
        targetChapterId = chRow.rows[0].id;
        targetChapterName = chRow.rows[0].name;
      } else {
        const maxPos = await query(
          'SELECT COALESCE(MAX(position), 0) + 1 AS next_pos FROM chapters WHERE subject_id = $1',
          [targetSubjectId]
        );
        const ins = await query(
          'INSERT INTO chapters (subject_id, name, position) VALUES ($1, $2, $3) RETURNING id, name',
          [targetSubjectId, targetChapterName, maxPos.rows[0]?.next_pos || 1]
        );
        if (ins.rows.length > 0) {
          targetChapterId = ins.rows[0].id;
          targetChapterName = ins.rows[0].name;
        }
      }
    } catch (err) {
      console.warn('[uploadPdfToQuestionBank] Error finding or creating chapter:', err.message);
    }
  }

  const createdQuestions = [];
  const skippedManualQuestions = [];
  const affectedCategories = new Set();
  const errors = [];
  const allowManualOverwrite = req.body?.authorize_overwrite_manual === true || req.body?.authorize_overwrite_manual === 'true';

  const INSERT_BATCH_SIZE = 10;
  for (let i = 0; i < extractedQs.length; i += INSERT_BATCH_SIZE) {
    const batch = extractedQs.slice(i, i + INSERT_BATCH_SIZE);
    await Promise.all(
      batch.map(async (q, bIdx) => {
        const idx = i + bIdx;
        try {
          const { categoryName, subjectName, subjectId } = resolveSubject(q.subject || q.bank_category, category, bodySubject);

          const rawQText = (q.question_text || q.questionText || q.question?.text || '').trim();
          if (!rawQText) return;
          const qText = formatChemicalFormulas(formatQuestionStructure(rawQText));

          const qType = q.question_type || q.questionType || (q.numeric_answer != null ? 'integer' : 'mcq');
          const isInteger = qType === 'integer' || qType === 'numerical';

          const options = isInteger
            ? []
            : (q.options || []).map((o) => {
                const s = typeof o === 'object' && o.text ? o.text : String(o);
                return formatChemicalFormulas(stripHeadersAndFooters(s));
              });

          let correctIndex = (q.correct_index != null && q.correct_index !== '') ? Number(q.correct_index) : null;
          if (isInteger) correctIndex = null;
          const correctIndices = isInteger ? [] : (q.correct_indices || (correctIndex != null ? [correctIndex] : []));

          const numericAnswer = isInteger && q.numeric_answer != null ? Number(q.numeric_answer) : null;
          const marks = Number(q.marks || default_marks || 4);
          const rawSolution = (q.solution || q.explanation?.text || (typeof q.explanation === 'string' ? q.explanation : '') || '').trim();
          const solution = rawSolution ? formatChemicalFormulas(stripHeadersAndFooters(rawSolution)) : '';
          const imageUrl = q.image_url || (q.media && q.media[0] ? q.media[0].url : '') || '';
          
          const rawChapter = (q.chapter || '').trim();
          const rawTopic = (q.topic || '').trim();

          let resolvedChapter = targetChapterName || null;
          let resolvedChapterId = targetChapterId || null;

          if (!resolvedChapter || resolvedChapter.toLowerCase() === 'auto' || resolvedChapter.toLowerCase() === 'auto-detect') {
            resolvedChapter = resolveStandardChapter(isPyqUpload ? subjectName : categoryName, rawTopic, qText, rawChapter);
            if (subjectId && resolvedChapter) {
              const chMatch = await query(
                'SELECT id FROM chapters WHERE subject_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2)) LIMIT 1',
                [subjectId, resolvedChapter]
              );
              if (chMatch.rows.length > 0) {
                resolvedChapterId = chMatch.rows[0].id;
              }
            }
          } else if (!resolvedChapterId && subjectId) {
            const chMatch = await query(
              'SELECT id FROM chapters WHERE subject_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2)) LIMIT 1',
              [subjectId, resolvedChapter]
            );
            if (chMatch.rows.length > 0) {
              resolvedChapterId = chMatch.rows[0].id;
            }
          }

          const finalTopic = rawTopic && rawTopic.toLowerCase() !== (resolvedChapter || '').toLowerCase() ? rawTopic : (resolvedChapter || '');

          const qExamType = (bodyExamType && ['NEET', 'JEE'].includes(String(bodyExamType).toUpperCase()))
            ? String(bodyExamType).toUpperCase()
            : (categoryName === 'Mathematics' ? 'JEE' : 'NEET');
          const targetCategory = isPyqUpload ? 'PYQ' : categoryName;

          // Guard: never overwrite a manually edited question during PDF import unless explicitly authorized
          const existingMatch = await query(
            `SELECT id, version, is_manually_edited, image_url
             FROM question_bank
             WHERE LOWER(category) = LOWER($1)
               AND UPPER(COALESCE(exam_type, 'NEET')) = $2
               AND LOWER(TRIM(question_text)) = LOWER(TRIM($3))
             LIMIT 1`,
            [targetCategory, qExamType, qText]
          );

          if (existingMatch.rows.length > 0) {
            const matchedRow = existingMatch.rows[0];
            if (matchedRow.is_manually_edited && !allowManualOverwrite) {
              skippedManualQuestions.push({ line: idx + 1, id: matchedRow.id, reason: 'Protected manual admin edit' });
              return;
            }
            if (allowManualOverwrite) {
              const safeImg = imageUrl || matchedRow.image_url || '';
              const updRes = await query(
                `UPDATE question_bank
                 SET question_type = $1, options = $2, correct_index = $3, correct_indices = $4,
                     numeric_answer = $5, marks = $6, solution = $7, subject_id = $8, chapter_id = $9,
                     difficulty = $10, image_url = $11, subject = $12, topic = $13, chapter = $14,
                     version = COALESCE(version, 1) + 1, updated_at = NOW()
                 WHERE id = $15
                 RETURNING id, category, question_text, question_type, marks, solution, subject, topic, chapter, exam_type`,
                [
                  qType,
                  asJson(options, []),
                  correctIndex,
                  asJson(correctIndices, []),
                  numericAnswer,
                  marks,
                  solution,
                  subjectId || targetSubjectId || null,
                  resolvedChapterId,
                  difficulty || q.difficulty || 'medium',
                  safeImg,
                  subjectName || (isPyqUpload ? (bodySubject || 'Botany') : categoryName),
                  finalTopic,
                  resolvedChapter,
                  matchedRow.id,
                ]
              );
              await recordQuestionAudit(query, {
                entity_type: 'question_bank',
                entity_id: matchedRow.id,
                admin_user_id: req.user?.id || null,
                source: 'pdf_import_authorized_overwrite',
                version_before: Number(matchedRow.version || 1),
                version_after: Number(matchedRow.version || 1) + 1,
                modified_fields: ['pdf_reimport_overwrite'],
                previous_image_url: matchedRow.image_url || null,
                new_image_url: safeImg || null,
              });
              if (updRes.rows[0]) {
                createdQuestions.push(updRes.rows[0]);
                affectedCategories.add(targetCategory);
              }
              return;
            }
          }

          const result = await query(
            `INSERT INTO question_bank (
              category, question_type, question_text, options, correct_index, correct_indices,
              numeric_answer, marks, solution, subject_id, chapter_id, difficulty,
              image_url, subject, topic, chapter, exam_type
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
            RETURNING id, category, question_text, question_type, marks, solution, subject, topic, chapter, exam_type`,
            [
              targetCategory,
              qType,
              qText,
              asJson(options, []),
              correctIndex,
              asJson(correctIndices, []),
              numericAnswer,
              marks,
              solution,
              subjectId || targetSubjectId || null,
              resolvedChapterId,
              difficulty || q.difficulty || 'medium',
              imageUrl,
              subjectName || (isPyqUpload ? (bodySubject || 'Botany') : categoryName),
              finalTopic,
              resolvedChapter,
              qExamType,
            ]
          );
          if (result.rows[0]) {
            createdQuestions.push(result.rows[0]);
            affectedCategories.add(targetCategory);
            if (isPyqUpload && subjectName) {
              affectedCategories.add(subjectName);
            }
          }
        } catch (err) {
          console.error('[uploadPdfToQuestionBank] Insert error on question', idx + 1, err.message);
          errors.push({ line: idx + 1, error: err.message });
        }
      })
    );
  }

    if (createdQuestions.length === 0 && skippedManualQuestions.length === 0) {
      const firstError = errors[0]?.error || 'Unknown database insert error';
      throw ApiError.badRequest(
        `Failed to import extracted questions into Question Bank (${errors.length} failed): ${firstError}`
      );
    }

    await invalidateAllQuestionCaches({ categories: Array.from(affectedCategories) });

    res.status(201).json({
      success: true,
      created: createdQuestions.length,
      skipped_manual: skippedManualQuestions.length,
      skipped_manual_details: skippedManualQuestions,
      questions: createdQuestions,
      categories: Array.from(affectedCategories),
      chapter: targetChapterName || null,
      chapter_id: targetChapterId || null,
      warnings: pdfExtraction.warnings || [],
      errors,
      file_url: savedFileUrl || null,
    });
  } finally {
    await cleanupUploadedFiles(req);
  }
});

