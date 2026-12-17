import { pool, withTransaction } from '../../config/db.js';

/**
 * Creates or updates ONE reusable `assessments` template for a verified/published PYQ paper,
 * preserving section-wise marking, negative marking, optional limits, and original question order.
 * Never creates duplicate assessments per student attempt.
 */
export async function syncPyqPaperAssessmentTemplate(dbPool = pool, paperId, adminUserId = null) {
  const pRes = await dbPool.query(`SELECT * FROM pyq_papers WHERE id = $1`, [paperId]);
  const paper = pRes.rows[0];
  if (!paper) throw new Error('PYQ paper not found');

  const pqRes = await dbPool.query(
    `SELECT pq.paper_order, pq.original_question_number, pq.section_name, pq.marks, pq.negative_marks, pq.is_optional,
            qb.id AS bank_question_id, qb.question_type, qb.question_text, qb.options,
            qb.correct_index, qb.correct_indices, qb.numeric_answer, qb.numerical_tolerance,
            qb.assertion_text, qb.reason_text, qb.solution, qb.image_url, qb.solution_image_url,
            qb.subject_id, qb.chapter_id, qb.subject, qb.chapter, qb.topic, qb.category
     FROM pyq_paper_questions pq
     JOIN question_bank qb ON qb.id = pq.question_bank_id
     WHERE pq.paper_id = $1
     ORDER BY pq.paper_order ASC`,
    [paperId]
  );

  const mappedQuestions = pqRes.rows;
  if (mappedQuestions.length === 0) {
    throw new Error('Cannot create assessment template: no verified questions mapped to this PYQ paper.');
  }

  let assessmentId = paper.linked_assessment_id || null;
  const isPublished = paper.publish_status === 'published';
  const totalMarks = mappedQuestions.reduce((sum, q) => sum + (q.is_optional ? 0 : Number(q.marks || 4)), 0)
    || mappedQuestions.reduce((sum, q) => sum + Number(q.marks || 4), 0);

  await withTransaction(async (client) => {
    if (assessmentId) {
      await client.query(
        `UPDATE assessments
         SET title = $1,
             duration_minutes = $2,
             exam_type = $3,
             is_published = $4,
             result_visible = $5,
             negative_marking = TRUE,
             is_pyq_template = TRUE,
             updated_at = NOW()
         WHERE id = $6`,
        [paper.title, paper.duration_minutes || 180, paper.exam_type, isPublished, Boolean(paper.answer_key_visible), assessmentId]
      );
      await client.query(`DELETE FROM questions WHERE assessment_id = $1`, [assessmentId]);
      await client.query(`DELETE FROM assessment_sections WHERE assessment_id = $1`, [assessmentId]);
    } else {
      const insAssess = await client.query(
        `INSERT INTO assessments (
           title, description, instructions, duration_minutes, passing_marks,
           max_violations, result_visible, is_published, exam_type,
           negative_marking, negative_marks_per_wrong, is_pyq_template, created_by
         ) VALUES ($1,$2,$3,$4,0,5,$5,$6,$7,TRUE,1,TRUE,$8)
         RETURNING id`,
        [
          paper.title,
          `Official NTA ${paper.exam_type} ${paper.exam_year} ${paper.session || ''} ${paper.shift || ''} Previous Year Paper`.trim(),
          `Attempt this ${paper.exam_type} PYQ paper under official exam timing and marking rules.`,
          paper.duration_minutes || 180,
          Boolean(paper.answer_key_visible),
          isPublished,
          paper.exam_type,
          adminUserId || paper.created_by || null,
        ]
      );
      assessmentId = insAssess.rows[0].id;
      await client.query(`UPDATE pyq_papers SET linked_assessment_id = $1, updated_at = NOW() WHERE id = $2`, [
        assessmentId,
        paperId,
      ]);
    }

    // Create sections preserving order
    const sectionMap = new Map();
    let secPos = 1;
    for (const q of mappedQuestions) {
      const secName = q.section_name || q.subject || 'General';
      if (!sectionMap.has(secName)) {
        const secRes = await client.query(
          `INSERT INTO assessment_sections (assessment_id, name, section_type, position, marks_per_question, negative_marks)
           VALUES ($1,$2,'aptitude',$3,$4,$5)
           RETURNING id`,
          [assessmentId, secName, secPos++, Number(q.marks || 4), Number(q.negative_marks ?? 1)]
        );
        sectionMap.set(secName, secRes.rows[0].id);
      }
    }

    // Insert questions in exact original paper_order
    for (const q of mappedQuestions) {
      const secName = q.section_name || q.subject || 'General';
      const sectionId = sectionMap.get(secName) || null;
      await client.query(
        `INSERT INTO questions (
           assessment_id, section_id, bank_question_id, question_type, question_text,
           options, correct_index, correct_indices, numeric_answer, numerical_tolerance,
           assertion_text, reason_text, marks, negative_marks, position,
           solution, image_url, solution_image_url, subject_id, chapter_id,
           subject, chapter, topic, bank_category
         ) VALUES (
           $1,$2,$3,$4,$5,$6::jsonb,$7,$8::jsonb,$9,$10,
           $11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,'PYQ'
         )`,
        [
          assessmentId,
          sectionId,
          q.bank_question_id,
          q.question_type || 'mcq',
          q.question_text,
          JSON.stringify(q.options || []),
          q.correct_index ?? 0,
          JSON.stringify(q.correct_indices || []),
          q.numeric_answer,
          q.numerical_tolerance ?? 0.01,
          q.assertion_text || null,
          q.reason_text || null,
          Math.max(1, Math.round(Number(q.marks || 4))),
          q.negative_marks !== null && q.negative_marks !== undefined ? Number(q.negative_marks) : null,
          q.paper_order,
          q.solution || null,
          q.image_url || null,
          q.solution_image_url || null,
          q.subject_id || null,
          q.chapter_id || null,
          q.subject || null,
          q.chapter || null,
          q.topic || null,
        ]
      );
    }
  });

  return { assessment_id: assessmentId, total_questions: mappedQuestions.length, total_marks: totalMarks };
}

/**
 * Starts a Subject-wise or Chapter-wise PYQ Practice session by assembling a practice
 * assessment from verified PYQ question_bank rows so it runs in the existing CBT engine.
 */
export async function createPyqPracticeAssessment({
  dbPool = pool,
  userId,
  institutionId = null,
  exam_type = 'NEET',
  subject_id = null,
  chapter_id = null,
  limit = 20,
}) {
  const normExam = String(exam_type || 'NEET').toUpperCase() === 'JEE' ? 'JEE' : 'NEET';
  const params = [normExam, institutionId];
  let where = `WHERE UPPER(COALESCE(qb.category, '')) = 'PYQ'
    AND UPPER(COALESCE(qb.exam_type, 'NEET')) = $1
    AND ($2::int IS NULL AND qb.institution_id IS NULL OR qb.institution_id IS NULL OR qb.institution_id = $2::int)`;

  if (subject_id) {
    params.push(Number(subject_id));
    where += ` AND qb.subject_id = $${params.length}`;
  }
  if (chapter_id) {
    params.push(Number(chapter_id));
    where += ` AND qb.chapter_id = $${params.length}`;
  }
  params.push(Math.max(5, Math.min(90, Number(limit) || 20)));

  const qRes = await dbPool.query(
    `SELECT qb.*, s.name AS subj_name, c.name AS chap_name
     FROM question_bank qb
     LEFT JOIN subjects s ON s.id = qb.subject_id
     LEFT JOIN chapters c ON c.id = qb.chapter_id
     ${where}
     ORDER BY RANDOM()
     LIMIT $${params.length}`,
    params
  );

  if (qRes.rows.length === 0) {
    const err = new Error('No verified PYQ questions found for the selected subject/chapter.');
    err.statusCode = 404;
    throw err;
  }

  const label = qRes.rows[0].chap_name || qRes.rows[0].subj_name || normExam;
  const title = `${normExam} PYQ Practice: ${label} (${qRes.rows.length} Qs)`;
  const durationMinutes = Math.max(15, qRes.rows.length * 2);

  let assessmentId = null;
  await withTransaction(async (client) => {
    const insAssess = await client.query(
      `INSERT INTO assessments (
         title, description, instructions, duration_minutes, passing_marks,
         max_violations, result_visible, is_published, exam_type,
         negative_marking, negative_marks_per_wrong, is_pyq_template, created_by
       ) VALUES ($1,$2,$3,$4,0,5,TRUE,TRUE,$5,TRUE,1,TRUE,$6)
       RETURNING id`,
      [
        title,
        `Subject/Chapter PYQ Practice (${normExam})`,
        'Practice verified previous year questions using the standard Edvedum CBT interface.',
        durationMinutes,
        normExam,
        userId || null,
      ]
    );
    assessmentId = insAssess.rows[0].id;

    let pos = 1;
    for (const q of qRes.rows) {
      await client.query(
        `INSERT INTO questions (
           assessment_id, bank_question_id, question_type, question_text,
           options, correct_index, correct_indices, numeric_answer, numerical_tolerance,
           assertion_text, reason_text, marks, negative_marks, position,
           solution, image_url, solution_image_url, subject_id, chapter_id,
           subject, chapter, topic, bank_category
         ) VALUES (
           $1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9,
           $10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,'PYQ'
         )`,
        [
          assessmentId,
          q.id,
          q.question_type || 'mcq',
          q.question_text,
          JSON.stringify(q.options || []),
          q.correct_index ?? 0,
          JSON.stringify(q.correct_indices || []),
          q.numeric_answer,
          q.numerical_tolerance ?? 0.01,
          q.assertion_text || null,
          q.reason_text || null,
          Number(q.marks || 4),
          1,
          pos++,
          q.solution || null,
          q.image_url || null,
          q.solution_image_url || null,
          q.subject_id || null,
          q.chapter_id || null,
          q.subj_name || q.subject || null,
          q.chap_name || q.chapter || null,
          q.topic || null,
        ]
      );
    }
  });

  return { assessment_id: assessmentId, title, question_count: qRes.rows.length };
}
