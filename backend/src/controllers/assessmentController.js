import { query, withTransaction } from '../config/db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { isNeetTest, normalizeNeetAssessmentPayload } from '../utils/neetPattern.js';
import { invalidateExamPaperCache } from '../services/examCacheService.js';
import { buildTestSyllabus } from '../utils/testSyllabusBuilder.js';

export const listAllAssessments = asyncHandler(async (_req, res) => {
  const result = await query(`
    SELECT a.*,
           COALESCE(q.cnt, 0)::int AS question_count,
           COALESCE(q.total_marks, 0)::int AS total_marks,
           COALESCE(at.attempts, 0)::int AS attempt_count,
           COALESCE(inv.invite_count, 0)::int AS invite_count
    FROM assessments a
    LEFT JOIN (
      SELECT assessment_id, COUNT(*) AS cnt, SUM(marks) AS total_marks
      FROM questions GROUP BY assessment_id
    ) q ON q.assessment_id = a.id
    LEFT JOIN (
      SELECT assessment_id, COUNT(*) AS attempts
      FROM attempts GROUP BY assessment_id
    ) at ON at.assessment_id = a.id
    LEFT JOIN (
      SELECT assessment_id, COUNT(*) AS invite_count
      FROM candidate_invites GROUP BY assessment_id
    ) inv ON inv.assessment_id = a.id
    WHERE COALESCE(a.is_personal, FALSE) = FALSE
      AND COALESCE(a.is_institution_custom, FALSE) = FALSE
      AND a.institution_id IS NULL
      AND (a.created_by IS NULL OR a.created_by NOT IN (SELECT id FROM users WHERE role = 'candidate'))
      AND COALESCE(a.test_type, '') NOT IN ('mistake_book', 'ai_weak_topic', 'personal', 'student_practice')
      AND a.title NOT ILIKE '%Mistake Book%'
      AND a.title NOT ILIKE '%Weak Topic%'
    ORDER BY a.created_at DESC
  `);
  res.json({ assessments: result.rows });
});

export const listAvailableAssessments = asyncHandler(async (req, res) => {
  try {
    const userRes = await query(
      `SELECT u.batch_id, u.institution_id,
              COALESCE(NULLIF(sp.target_exam, ''), NULLIF(u.exam_type, ''), 'GENERAL') AS exam_type
       FROM users u
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       WHERE u.id = $1`,
      [req.user.id]
    );
    const student = userRes.rows[0] || {};
    const batchId = student.batch_id || null;
    const instId = student.institution_id || null;
    let candidateExamType = (student.exam_type || '').toUpperCase().trim();

    if (batchId && (!candidateExamType || candidateExamType === 'GENERAL')) {
      const batchRes = await query('SELECT target_exam FROM batches WHERE id = $1', [batchId]);
      if (batchRes.rows[0]?.target_exam) {
        candidateExamType = batchRes.rows[0].target_exam.toUpperCase().trim();
      }
    }

    if (!candidateExamType || candidateExamType === 'GENERAL') {
      const seriesExamRes = await query(
        `SELECT ts.exam_type
         FROM student_enrollments se
         JOIN test_series ts ON ts.id = se.test_series_id
         WHERE se.user_id = $1 AND se.status = 'active'
         LIMIT 1`,
        [req.user.id]
      ).catch(() => ({ rows: [] }));
      if (seriesExamRes.rows[0]?.exam_type) {
        candidateExamType = seriesExamRes.rows[0].exam_type.toUpperCase().trim();
      }
    }

    const result = await query(
      `
      SELECT COALESCE(a.id, t.id) AS id, COALESCE(a.title, t.test_name, t.title) AS title,
             COALESCE(a.description, t.syllabus, 'Proctored NEET / JEE CBT format diagnostic mock exam.') AS description,
             COALESCE(a.instructions, 'Standard examination instructions apply.') AS instructions,
             COALESCE(a.duration_minutes, t.duration_minutes, 180) AS duration_minutes,
             COALESCE(a.passing_marks, 0) AS passing_marks,
             COALESCE(a.max_violations, 5) AS max_violations,
             COALESCE(a.result_visible, true) AS result_visible,
             COALESCE(a.test_type, t.test_type, 'AIETS') AS test_type,
             COALESCE(a.available_from, t.available_from) AS available_from,
             COALESCE(a.available_until, t.available_until) AS available_until,
             ci.id AS invite_id, ci.status::text AS invite_status, ci.token AS invite_token,
             'invite' AS access_type,
             'invite' AS assigned_to_type,
             NULL::int AS series_id,
             COALESCE(q.cnt, qt.cnt, 0)::int AS question_count,
             COALESCE(q.total_marks, qt.total_marks, t.max_marks, 300)::int AS total_marks,
             COALESCE(at.status::text, (CASE WHEN tat.submitted_at IS NOT NULL THEN 'completed' WHEN tat.started_at IS NOT NULL THEN 'in_progress' ELSE NULL END)::text) AS attempt_status,
             COALESCE(at.id, tat.id) AS attempt_id,
             COALESCE(s.marks_obtained, ts.marks_obtained) AS marks_obtained,
             COALESCE(s.total_marks, ts.total_marks) AS score_total,
             COALESCE(s.percentage, ts.percentage) AS percentage,
             COALESCE(s.passed, ts.passed) AS passed,
             COALESCE(a.question_paper_url, t.question_paper_url) AS question_paper_url,
             COALESCE(a.solution_pdf_url, t.solution_pdf_url) AS solution_pdf_url,
             COALESCE(eb.id, eb_t.id) AS ebook_id,
             COALESCE(eb.title, eb_t.title) AS ebook_title,
             COALESCE(eb.pdf_url, eb_t.pdf_url) AS ebook_pdf_url,
             COALESCE(eb.author, eb_t.author) AS ebook_author
      FROM candidate_invites ci
      LEFT JOIN assessments a ON a.id = ci.assessment_id
      LEFT JOIN tests t ON t.id = ci.assessment_id
      LEFT JOIN ebooks eb ON eb.id = a.recommended_ebook_id
      LEFT JOIN ebooks eb_t ON eb_t.id = t.recommended_ebook_id
      LEFT JOIN (
        SELECT assessment_id, COUNT(*) AS cnt, SUM(marks) AS total_marks FROM questions GROUP BY assessment_id
      ) q ON q.assessment_id = a.id
      LEFT JOIN (
        SELECT assessment_id, COUNT(*) AS cnt, SUM(marks) AS total_marks FROM questions GROUP BY assessment_id
      ) qt ON qt.assessment_id = t.id
      LEFT JOIN attempts at ON at.assessment_id = ci.assessment_id AND at.candidate_id = $2
      LEFT JOIN test_attempts tat ON tat.test_id = ci.assessment_id AND tat.student_id = $2
      LEFT JOIN scores s ON s.attempt_id = at.id
      LEFT JOIN scores ts ON ts.attempt_id = tat.id
      WHERE LOWER(TRIM(ci.candidate_email)) = LOWER(TRIM($1)) AND ci.status <> 'expired'

      UNION ALL

      SELECT a.id, a.title, a.description, a.instructions, a.duration_minutes,
             a.passing_marks, a.max_violations, a.result_visible,
             COALESCE(a.test_type, 'AIETS') AS test_type,
             a.available_from, a.available_until,
             NULL AS invite_id, NULL AS invite_status, NULL AS invite_token,
             'enrollment' AS access_type,
             'enrollment' AS assigned_to_type,
             tsa.test_series_id AS series_id,
             COALESCE(q.cnt, 0)::int AS question_count,
             COALESCE(q.total_marks, 0)::int AS total_marks,
             at.status::text AS attempt_status,
             at.id AS attempt_id,
             s.marks_obtained, s.total_marks AS score_total, s.percentage, s.passed,
             a.question_paper_url, a.solution_pdf_url,
             eb.id AS ebook_id, eb.title AS ebook_title, eb.pdf_url AS ebook_pdf_url, eb.author AS ebook_author
      FROM student_enrollments se
      JOIN test_series_assessments tsa ON tsa.test_series_id = se.test_series_id
      JOIN assessments a ON a.id = tsa.assessment_id AND a.is_published = true
      LEFT JOIN ebooks eb ON eb.id = a.recommended_ebook_id
      LEFT JOIN (
        SELECT assessment_id, COUNT(*) AS cnt, SUM(marks) AS total_marks FROM questions GROUP BY assessment_id
      ) q ON q.assessment_id = a.id
      LEFT JOIN attempts at ON at.assessment_id = a.id AND at.candidate_id = $2
      LEFT JOIN scores s ON s.attempt_id = at.id
      WHERE se.user_id = $2 AND se.status = 'active' AND (se.expires_at IS NULL OR se.expires_at > NOW())
        AND NOT EXISTS (
          SELECT 1 FROM candidate_invites ci2
          WHERE LOWER(TRIM(ci2.candidate_email)) = LOWER(TRIM($1)) AND ci2.assessment_id = a.id AND ci2.status <> 'expired'
        )

      UNION ALL

      SELECT t.id, COALESCE(t.test_name, t.title) AS title, COALESCE(t.syllabus, 'Proctored NEET / JEE CBT format diagnostic mock exam.') AS description,
             'Standard examination instructions apply.' AS instructions, t.duration_minutes,
             0 AS passing_marks, 5 AS max_violations, true AS result_visible,
             COALESCE(t.test_type, 'AIETS') AS test_type,
             t.available_from, t.available_until,
             NULL AS invite_id, NULL AS invite_status, NULL AS invite_token,
             'assignment' AS access_type,
             COALESCE(tas.assigned_to_type, 'assignment') AS assigned_to_type,
             NULL::int AS series_id,
             COALESCE(q.cnt, 0)::int AS question_count,
             COALESCE(t.max_marks, q.total_marks, 300)::int AS total_marks,
             COALESCE(at.status::text, (CASE WHEN tat.submitted_at IS NOT NULL THEN 'completed' WHEN tat.started_at IS NOT NULL THEN 'in_progress' ELSE NULL END)::text) AS attempt_status,
             COALESCE(at.id, tat.id) AS attempt_id,
             COALESCE(s.marks_obtained, ts.marks_obtained) AS marks_obtained,
             COALESCE(s.total_marks, ts.total_marks) AS score_total,
             COALESCE(s.percentage, ts.percentage) AS percentage,
             COALESCE(s.passed, ts.passed) AS passed,
             t.question_paper_url, t.solution_pdf_url,
             eb_t.id AS ebook_id, eb_t.title AS ebook_title, eb_t.pdf_url AS ebook_pdf_url, eb_t.author AS ebook_author
      FROM tests t
      LEFT JOIN ebooks eb_t ON eb_t.id = t.recommended_ebook_id
      LEFT JOIN test_assignments tas ON tas.test_id = t.id
      LEFT JOIN (
        SELECT assessment_id, COUNT(*) AS cnt, SUM(marks) AS total_marks FROM questions GROUP BY assessment_id
      ) q ON q.assessment_id = t.id
      LEFT JOIN attempts at ON at.assessment_id = t.id AND at.candidate_id = $2
      LEFT JOIN test_attempts tat ON tat.test_id = t.id AND tat.student_id = $2
      LEFT JOIN scores s ON s.attempt_id = at.id
      LEFT JOIN scores ts ON ts.attempt_id = tat.id
      WHERE (t.is_published = true OR t.status = 'published')
        AND COALESCE(t.is_deleted, false) = false
        AND (
          (tas.assigned_to_type IN ('individual', 'student') AND tas.assigned_to_id = $2)
          OR (tas.assigned_to_type = 'batch' AND $3::int IS NOT NULL AND tas.assigned_to_id = $3)
          OR (tas.assigned_to_type = 'institution' AND $4::int IS NOT NULL AND tas.assigned_to_id = $4)
          OR ($4::int IS NULL AND tas.assigned_to_type = 'all')
        )
        -- Exclude tests that are already part of the candidate's active enrolled test series packages
        AND NOT EXISTS (
          SELECT 1 FROM student_enrollments se
          WHERE se.user_id = $2 AND se.status = 'active'
            AND (se.expires_at IS NULL OR se.expires_at > NOW())
            AND (
              EXISTS (SELECT 1 FROM test_series_tests tst WHERE tst.series_id = se.test_series_id AND tst.test_id = t.id)
              OR EXISTS (SELECT 1 FROM test_series_assessments tsa WHERE tsa.test_series_id = se.test_series_id AND tsa.assessment_id = t.id)
              OR EXISTS (SELECT 1 FROM package_tests pt WHERE pt.package_id = se.test_series_id AND pt.test_id = t.id)
            )
        )

      ORDER BY id DESC
      `,
      [req.user.email, req.user.id, batchId, instId]
    );

    const seenIds = new Set();
    const uniqueAssessments = [];
    for (const row of result.rows) {
      if (!seenIds.has(row.id)) {
        seenIds.add(row.id);
        uniqueAssessments.push(row);
      }
    }

    // Filter out tests conflicting with candidate's target exam (NEET vs JEE) and internal drafts
    const isNeetCandidate = candidateExamType.includes('NEET');
    const isJeeCandidate = candidateExamType.includes('JEE');

    const filteredAssessments = uniqueAssessments.filter((row) => {
      const title = (row.title || '').toUpperCase();
      const desc = (row.description || '').toUpperCase();
      const text = `${title} ${desc}`;

      // Exclude internal training/draft mocks from candidate dashboard
      if (text.includes('TRANN') || text.includes('MOCK TEST FOR TRAINING')) {
        return false;
      }

      // Exclude Booster / Battleground Tests from My Tests (they belong exclusively to Battleground Tests page)
      const isBooster = (row.test_type || '').toLowerCase().includes('booster') ||
        (row.test_type || '').toLowerCase().includes('battleground') ||
        (row.title || '').toLowerCase().includes('booster') ||
        (row.title || '').toLowerCase().includes('battleground') ||
        (row.description || '').toLowerCase().includes('booster') ||
        (row.description || '').toLowerCase().includes('battleground');
      if (isBooster) {
        return false;
      }

      // Direct candidate invitations and individual student assignments must NEVER be filtered by exam stream.
      // An administrator or teacher specifically assigned or invited this candidate to this test.
      if (row.access_type === 'invite' || row.invite_id != null) {
        return true;
      }
      if (row.access_type === 'assignment' && !row.assigned_to_type?.includes('all')) {
        return true;
      }

      if (isNeetCandidate && !isJeeCandidate) {
        // Exclude JEE-exclusive tests
        if ((text.includes('JEE ') || text.includes('JEE MAIN') || text.includes('JEE ADVANCED') || text.includes('IIT-JEE')) && !text.includes('NEET')) {
          return false;
        }
      } else if (isJeeCandidate && !isNeetCandidate) {
        // Exclude NEET-exclusive tests
        if ((text.includes('NEET') || text.includes('MEDICAL') || text.includes('BIOLOGY')) && !text.includes('JEE')) {
          return false;
        }
      }
      return true;
    });

    res.json({ assessments: filteredAssessments });
  } catch (err) {
    console.error('[listAvailableAssessments error]', err);
    res.json({ assessments: [] });
  }
});

/**
 * GET /api/assessments/booster-tests
 * Retrieves all published EDVEDUM Booster Tests (rapid 1 to 1.5 hr tests)
 * assigned or available to the candidate, with attempt status and performance metrics.
 */
export const listBoosterTests = asyncHandler(async (req, res) => {
  try {
    const userId = req.user.id;
    const userEmail = req.user.email;
    const isAdmin = req.user.role === 'admin' || req.user.role === 'institution_admin';

    const userRes = await query('SELECT batch_id, institution_id, exam_type FROM users WHERE id = $1', [userId]).catch(() => ({ rows: [] }));
    const student = userRes.rows[0] || {};
    const batchId = student.batch_id || null;
    const instId = student.institution_id || null;
    let candidateExamType = (student.exam_type || '').toUpperCase().trim();

    if (batchId && (!candidateExamType || candidateExamType === 'GENERAL')) {
      const batchRes = await query('SELECT target_exam FROM batches WHERE id = $1', [batchId]).catch(() => ({ rows: [] }));
      if (batchRes.rows[0]?.target_exam) {
        candidateExamType = batchRes.rows[0].target_exam.toUpperCase().trim();
      }
    }

    const queryResult = await query(
      `
      SELECT
        COALESCE(t.id, a.id) AS id,
        COALESCE(t.test_name, t.title, a.title) AS title,
        COALESCE(t.syllabus, a.description, 'Targeted rapid CBT booster examination.') AS description,
        COALESCE(a.instructions, 'Standard CBT examination instructions apply.') AS instructions,
        COALESCE(t.duration_minutes, a.duration_minutes, 60)::int AS duration_minutes,
        COALESCE(t.test_type, a.test_type, 'EDVEDUM Battleground') AS test_type,
        COALESCE(a.passing_marks, 0)::int AS passing_marks,
        COALESCE(
          NULLIF(NULLIF(t.max_marks, 720), 0),
          q.total_marks,
          (CASE WHEN q.cnt > 0 THEN q.cnt * 4 ELSE NULL END),
          t.max_marks,
          80
        )::int AS total_marks,
        COALESCE(q.cnt, 0)::int AS question_count,
        COALESCE(t.subject, q.detected_subject, 'General') AS subject,
        COALESCE(t.available_from, a.available_from) AS available_from,
        COALESCE(t.available_until, a.available_until) AS available_until,
        (COALESCE(t.is_published, false) = true OR t.status = 'published' OR COALESCE(a.is_published, false) = true) AS is_published,
        COALESCE(t.is_live, false) AS is_live,
        COALESCE(at.id, tat.id) AS attempt_id,
        COALESCE(at.status::text, (CASE WHEN tat.submitted_at IS NOT NULL THEN 'completed' WHEN tat.started_at IS NOT NULL THEN 'in_progress' ELSE NULL END)::text, 'not_started') AS attempt_status,
        COALESCE(s.marks_obtained, ts.marks_obtained) AS marks_obtained,
        CASE
          WHEN COALESCE(s.total_marks, ts.total_marks) = 720 AND COALESCE(q.cnt, 0) < 180 AND COALESCE(q.total_marks, q.cnt * 4, 0) > 0 THEN
            COALESCE(q.total_marks, q.cnt * 4)::numeric(10,2)
          ELSE COALESCE(s.total_marks, ts.total_marks)
        END AS score_total,
        CASE
          WHEN COALESCE(s.total_marks, ts.total_marks) = 720 AND COALESCE(q.cnt, 0) < 180 AND COALESCE(q.total_marks, q.cnt * 4, 0) > 0 AND COALESCE(s.marks_obtained, ts.marks_obtained) IS NOT NULL THEN
            ROUND(((COALESCE(s.marks_obtained, ts.marks_obtained)::numeric / COALESCE(q.total_marks, q.cnt * 4)::numeric) * 100), 2)
          ELSE COALESCE(s.percentage, ts.percentage)
        END AS percentage,
        COALESCE(s.passed, ts.passed) AS passed,
        COALESCE(at.submitted_at, tat.submitted_at) AS submitted_at
      FROM tests t
      FULL OUTER JOIN assessments a ON a.id = t.id
      LEFT JOIN test_assignments tas ON tas.test_id = COALESCE(t.id, a.id)
      LEFT JOIN candidate_invites ci ON ci.assessment_id = COALESCE(t.id, a.id) AND LOWER(TRIM(ci.candidate_email)) = LOWER(TRIM($2)) AND ci.status <> 'expired'
      LEFT JOIN (
        SELECT assessment_id, COUNT(*) AS cnt, SUM(marks) AS total_marks,
               MAX(subject) FILTER (WHERE subject IS NOT NULL AND subject <> '') AS detected_subject
        FROM questions
        GROUP BY assessment_id
      ) q ON q.assessment_id = COALESCE(t.id, a.id)
      LEFT JOIN attempts at ON at.assessment_id = COALESCE(t.id, a.id) AND at.candidate_id = $1
      LEFT JOIN test_attempts tat ON tat.test_id = COALESCE(t.id, a.id) AND tat.student_id = $1
      LEFT JOIN scores s ON s.attempt_id = at.id
      LEFT JOIN scores ts ON ts.attempt_id = tat.id
      WHERE ($5 = true OR COALESCE(t.is_published, false) = true OR t.status = 'published' OR COALESCE(a.is_published, false) = true)
        AND COALESCE(t.is_deleted, false) = false
        AND COALESCE(t.is_personal, false) = false
        AND COALESCE(t.type, '') NOT IN ('ai_weak_topic', 'mistake_book', 'personal', 'student_practice')
        AND COALESCE(t.test_type, '') NOT IN ('mistake_book', 'personal', 'ai_weak_topic', 'student_practice')
        AND COALESCE(t.test_name, '') NOT ILIKE '%improvement%'
        AND COALESCE(t.title, '') NOT ILIKE '%improvement%'
        AND COALESCE(a.title, '') NOT ILIKE '%improvement%'
        AND (
          COALESCE(t.test_type, '') ILIKE '%booster%'
          OR COALESCE(t.test_type, '') ILIKE '%battleground%'
          OR COALESCE(a.test_type, '') ILIKE '%booster%'
          OR COALESCE(a.test_type, '') ILIKE '%battleground%'
          OR (
            (COALESCE(t.test_name, '') ILIKE '%booster%' OR COALESCE(t.test_name, '') ILIKE '%battleground%' OR COALESCE(t.title, '') ILIKE '%booster%' OR COALESCE(t.title, '') ILIKE '%battleground%' OR COALESCE(a.title, '') ILIKE '%booster%' OR COALESCE(a.title, '') ILIKE '%battleground%')
            AND COALESCE(t.test_name, '') NOT ILIKE 'AI Booster%'
            AND COALESCE(t.title, '') NOT ILIKE 'AI Booster%'
          )
          OR EXISTS (
            SELECT 1 FROM test_series ts
            JOIN test_series_tests tst ON tst.series_id = ts.id
            WHERE tst.test_id = COALESCE(t.id, a.id) AND (ts.exam_type ILIKE '%booster%' OR ts.exam_type ILIKE '%battleground%')
          )
          OR EXISTS (
            SELECT 1 FROM test_series ts
            JOIN test_series_assessments tsa ON tsa.test_series_id = ts.id
            WHERE tsa.assessment_id = COALESCE(t.id, a.id) AND (ts.exam_type ILIKE '%booster%' OR ts.exam_type ILIKE '%battleground%')
          )
        )
        AND (
          $5 = true
          OR tas.id IS NULL
          OR tas.assigned_to_type = 'all'
          OR (tas.assigned_to_type IN ('individual', 'student') AND tas.assigned_to_id = $1)
          OR (tas.assigned_to_type = 'batch' AND $3::int IS NOT NULL AND tas.assigned_to_id = $3)
          OR (tas.assigned_to_type = 'institution' AND $4::int IS NOT NULL AND tas.assigned_to_id = $4)
          OR (tas.assigned_to_type = 'test_series' AND EXISTS (
            SELECT 1 FROM student_enrollments se
            WHERE se.user_id = $1 AND se.test_series_id = tas.assigned_to_id AND se.status = 'active' AND (se.expires_at IS NULL OR se.expires_at > NOW())
          ))
          OR EXISTS (
            SELECT 1 FROM student_enrollments se
            JOIN test_series_assessments tsa ON tsa.test_series_id = se.test_series_id
            WHERE se.user_id = $1 AND tsa.assessment_id = COALESCE(t.id, a.id) AND se.status = 'active' AND (se.expires_at IS NULL OR se.expires_at > NOW())
          )
          OR EXISTS (
            SELECT 1 FROM student_enrollments se
            JOIN test_series_tests tst ON tst.series_id = se.test_series_id
            WHERE se.user_id = $1 AND tst.test_id = COALESCE(t.id, a.id) AND se.status = 'active' AND (se.expires_at IS NULL OR se.expires_at > NOW())
          )
          OR ci.id IS NOT NULL
        )
      ORDER BY id DESC
      `,
      [userId, userEmail, batchId, instId, isAdmin]
    );

    const seen = new Set();
    const unique = [];
    for (const row of queryResult.rows) {
      if (!seen.has(row.id)) {
        seen.add(row.id);
        unique.push(row);
      }
    }

    const isNeet = candidateExamType.includes('NEET');
    const isJee = candidateExamType.includes('JEE');
    const filtered = unique.filter((row) => {
      const text = `${row.title || ''} ${row.description || ''} ${row.subject || ''}`.toUpperCase();
      if (
        text.includes('IMPROVEMENT TEST') ||
        text.includes('AI BOOSTER') ||
        text.includes('WEAK TOPIC') ||
        text.includes('MISTAKE BOOK')
      ) {
        return false;
      }
      if (isAdmin) return true;
      if (text.includes('TRANN') || text.includes('MOCK TEST FOR TRAINING')) return false;
      if (isNeet && !isJee) {
        if ((text.includes('JEE ') || text.includes('JEE MAIN') || text.includes('JEE ADVANCED') || text.includes('IIT-JEE')) && !text.includes('NEET')) return false;
      } else if (isJee && !isNeet) {
        if ((text.includes('NEET') || text.includes('MEDICAL') || text.includes('BIOLOGY')) && !text.includes('JEE')) return false;
      }
      return true;
    });

    const completed = filtered.filter(
      (b) => b.attempt_status === 'completed' || b.attempt_status === 'submitted' || b.attempt_status === 'auto_submitted'
    );
    const inProgress = filtered.filter((b) => b.attempt_status === 'in_progress');
    const available = filtered.filter((b) => b.attempt_status === 'not_started' || !b.attempt_status);

    const avgPercentage = completed.length > 0
      ? Math.round(completed.reduce((acc, c) => acc + (Number(c.percentage) || 0), 0) / completed.length)
      : 0;

    res.json({
      success: true,
      stats: {
        total: filtered.length,
        available_count: available.length,
        in_progress_count: inProgress.length,
        completed_count: completed.length,
        avg_percentage: avgPercentage,
      },
      booster_tests: filtered,
      battleground_tests: filtered,
    });
  } catch (err) {
    console.error('[listBoosterTests error]', err);
    res.json({
      success: true,
      stats: { total: 0, available_count: 0, in_progress_count: 0, completed_count: 0, avg_percentage: 0 },
      booster_tests: [],
      battleground_tests: [],
    });
  }
});

/** GET /api/assessments/available/:id — student access check + details */
export const getStudentAssessment = asyncHandler(async (req, res) => {
  const { id } = req.params;
  let assessmentRow = null;

  const list = await query(
    `
    SELECT a.id, a.title, a.description, a.instructions, a.duration_minutes,
           a.passing_marks, a.max_violations, a.result_visible, a.is_published,
           a.available_from, a.available_until, a.created_by,
           COALESCE(a.test_type, t_meta.test_type) AS test_type,
           t_meta.syllabus AS raw_syllabus,
           COALESCE(q.cnt, 0)::int AS question_count,
           COALESCE(q.total_marks, 0)::int AS total_marks,
           at.status AS attempt_status, at.id AS attempt_id,
           s.percentage, s.passed,
           a.question_paper_url, a.solution_pdf_url, a.answer_key_url,
           eb.id AS ebook_id, eb.title AS ebook_title, eb.pdf_url AS ebook_pdf_url, eb.author AS ebook_author
    FROM assessments a
    LEFT JOIN tests t_meta ON t_meta.id = a.id
    LEFT JOIN ebooks eb ON eb.id = a.recommended_ebook_id
    LEFT JOIN (SELECT assessment_id, COUNT(*) AS cnt, SUM(marks) AS total_marks FROM questions GROUP BY assessment_id) q ON q.assessment_id = a.id
    LEFT JOIN attempts at ON at.assessment_id = a.id AND at.candidate_id = $2
    LEFT JOIN scores s ON s.attempt_id = at.id
    WHERE a.id = $1 AND a.is_published = true
    `,
    [id, req.user.id]
  );

  if (list.rowCount > 0) {
    assessmentRow = list.rows[0];
  } else {
    const testList = await query(
      `
      SELECT t.id, COALESCE(t.test_name, t.title) AS title,
             t.syllabus AS description,
             t.syllabus AS raw_syllabus,
             t.test_type AS test_type,
             'Standard examination instructions apply.' AS instructions,
             t.duration_minutes, 0 AS passing_marks,
             COALESCE((SELECT a.max_violations FROM assessments a WHERE a.id = t.id), 5) AS max_violations,
             true AS result_visible, (t.is_published = true OR t.status = 'published') AS is_published,
             t.available_from, t.available_until,
             COALESCE(q.cnt, 0)::int AS question_count,
             COALESCE(t.max_marks, q.total_marks, 300)::int AS total_marks,
             COALESCE(at.status::text, (CASE WHEN ta.submitted_at IS NOT NULL THEN 'completed' WHEN ta.started_at IS NOT NULL THEN 'in_progress' ELSE NULL END)::text) AS attempt_status,
             COALESCE(at.id, ta.id) AS attempt_id,
             COALESCE(s.percentage, NULL::numeric) AS percentage,
             COALESCE(s.passed, NULL::boolean) AS passed,
             t.question_paper_url, t.solution_pdf_url, t.answer_key_url,
             eb.id AS ebook_id, eb.title AS ebook_title, eb.pdf_url AS ebook_pdf_url, eb.author AS ebook_author
      FROM tests t
      LEFT JOIN ebooks eb ON eb.id = t.recommended_ebook_id
      LEFT JOIN (SELECT assessment_id, COUNT(*) AS cnt, SUM(marks) AS total_marks FROM questions GROUP BY assessment_id) q ON q.assessment_id = t.id
      LEFT JOIN attempts at ON at.assessment_id = t.id AND at.candidate_id = $2
      LEFT JOIN test_attempts ta ON ta.test_id = t.id AND ta.student_id = $2
      LEFT JOIN scores s ON s.attempt_id = at.id
      WHERE t.id = $1 AND (t.is_published = true OR t.status = 'published') AND COALESCE(t.is_deleted, false) = false
      `,
      [id, req.user.id]
    );

    if (testList.rowCount > 0) {
      assessmentRow = testList.rows[0];
    }
  }

  if (!assessmentRow) throw ApiError.notFound('Assessment not found');

  const invite = await query(
    `SELECT id FROM candidate_invites WHERE LOWER(TRIM(candidate_email)) = LOWER(TRIM($1)) AND assessment_id = $2 AND status <> 'expired'`,
    [req.user.email, id]
  );
  const enr = await query(
    `SELECT se.id FROM student_enrollments se
     LEFT JOIN test_series_assessments tsa ON tsa.test_series_id = se.test_series_id
     LEFT JOIN test_series_tests tst ON tst.series_id = se.test_series_id
     WHERE se.user_id = $1 AND (tsa.assessment_id = $2 OR tst.test_id = $2) AND se.status = 'active' AND se.expires_at > NOW()`,
    [req.user.id, id]
  );
  const userRes = await query('SELECT batch_id, institution_id FROM users WHERE id = $1', [req.user.id]);
  const student = userRes.rows[0] || {};
  const batchId = student.batch_id || null;
  const instId = student.institution_id || null;

  const assign = await query(
    `SELECT id FROM test_assignments
     WHERE test_id = $1
       AND (
         assigned_to_type = 'all'
         OR (assigned_to_type IN ('individual', 'student') AND assigned_to_id = $2)
         OR (assigned_to_type = 'batch' AND $3::int IS NOT NULL AND assigned_to_id = $3)
         OR (assigned_to_type = 'batch' AND $4::int IS NOT NULL AND assigned_to_id IN (SELECT id FROM batches WHERE institution_id = $4))
         OR (assigned_to_type = 'institution' AND $4::int IS NOT NULL AND assigned_to_id = $4)
         OR (assigned_to_type = 'test_series' AND EXISTS (
           SELECT 1 FROM student_enrollments se
           WHERE se.user_id = $2 AND se.test_series_id = assigned_to_id AND se.status = 'active' AND (se.expires_at IS NULL OR se.expires_at > NOW())
         ))
       )`,
    [id, req.user.id, batchId, instId]
  );

  let instPkg = { rowCount: 0 };
  if (instId) {
    instPkg = await query(
      `SELECT ip.id FROM institution_packages ip
       LEFT JOIN package_tests pt ON pt.package_id = ip.package_id
       LEFT JOIN test_series_tests tst ON tst.series_id = ip.package_id
       LEFT JOIN test_series_assessments tsa ON tsa.test_series_id = ip.package_id
       WHERE ip.institution_id = $1
         AND COALESCE(ip.is_active, TRUE) = TRUE
         AND (ip.valid_until IS NULL OR ip.valid_until > NOW())
         AND (pt.test_id = $2 OR tst.test_id = $2 OR tsa.assessment_id = $2 OR ip.package_id = $2)`,
      [instId, id]
    );
  }

  const isCreator = assessmentRow.created_by != null && Number(assessmentRow.created_by) === Number(req.user.id);

  if (!isCreator && !invite.rowCount && !enr.rowCount && !assign.rowCount && !instPkg.rowCount) {
    const freeCheck = await query(
      `SELECT ts.id FROM test_series ts
       LEFT JOIN test_series_assessments tsa ON tsa.test_series_id = ts.id
       LEFT JOIN test_series_tests tst ON tst.series_id = ts.id
       WHERE (tsa.assessment_id = $1 OR tst.test_id = $1)
         AND (ts.price = 0 OR ts.slug LIKE '%free%') AND ts.is_active = true`,
      [id]
    );
    if (freeCheck.rowCount > 0) {
      await query(
        `INSERT INTO student_enrollments (user_id, test_series_id, status, expires_at)
         VALUES ($1, $2, 'active', NOW() + INTERVAL '365 days')
         ON CONFLICT (user_id, test_series_id) DO NOTHING`,
        [req.user.id, freeCheck.rows[0].id]
      );
    } else {
      throw ApiError.forbidden('You do not have access to this assessment');
    }
  }

  let series_slug = null;
  const slugRes = await query(
    `SELECT ts.slug FROM test_series ts
     LEFT JOIN test_series_assessments tsa ON tsa.test_series_id = ts.id
     LEFT JOIN test_series_tests tst ON tst.series_id = ts.id
     JOIN student_enrollments se ON se.test_series_id = ts.id
     WHERE (tsa.assessment_id = $1 OR tst.test_id = $1) AND se.user_id = $2 AND se.status = 'active' AND se.expires_at > NOW()
     LIMIT 1`,
    [id, req.user.id]
  );
  if (slugRes.rowCount) {
    series_slug = slugRes.rows[0].slug;
  }

  let institutionObj = null;
  if (instId) {
    const instRes = await query(
      `SELECT id, name, logo_url, logo_badge, code FROM institutions WHERE id = $1`,
      [instId]
    ).catch(() => ({ rows: [] }));
    if (instRes.rows.length > 0) {
      const row = instRes.rows[0];
      institutionObj = {
        id: row.id,
        name: row.name,
        logo_url: row.logo_url || '',
        logo_badge: row.logo_badge || (row.name ? row.name.substring(0, 3).toUpperCase() : 'INST'),
        code: row.code || '',
      };
    }
  }

  let syllabus_details = null;
  try {
    const [syllabusSecRes, syllabusQRes] = await Promise.all([
      query(
        'SELECT id, name, section_type, position FROM assessment_sections WHERE assessment_id = $1 ORDER BY position ASC',
        [id]
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT q.id, q.position, q.original_question_number, q.section_id,
                s.name AS section_name,
                q.subject, q.bank_category, q.chapter, q.topic, q.subtopic,
                q.question_text, q.extraction_meta,
                c.name AS chapter_name,
                subj.name AS subject_name
         FROM questions q
         LEFT JOIN assessment_sections s ON s.id = q.section_id
         LEFT JOIN chapters c ON c.id = q.chapter_id
         LEFT JOIN subjects subj ON subj.id = q.subject_id
         WHERE q.assessment_id = $1
         ORDER BY q.position ASC, q.id ASC`,
        [id]
      ).catch(() => ({ rows: [] })),
    ]);

    syllabus_details = buildTestSyllabus({
      assessment: assessmentRow,
      questions: syllabusQRes.rows || [],
      sections: syllabusSecRes.rows || [],
      rawSyllabus: assessmentRow.raw_syllabus || '',
    });
  } catch (err) {
    console.warn('[getStudentAssessment syllabus warning]', err.message);
    syllabus_details = buildTestSyllabus({
      assessment: assessmentRow,
      questions: [],
      sections: [],
      rawSyllabus: assessmentRow.raw_syllabus || '',
    });
  }

  const { raw_syllabus: _rawSyllabus, ...safeAssessmentRow } = assessmentRow;

  res.json({
    assessment: {
      ...safeAssessmentRow,
      syllabus: assessmentRow.raw_syllabus || null,
      syllabus_details,
      access_type: invite.rowCount ? 'invite' : 'enrollment',
      series_slug,
      institution: institutionObj,
      institution_id: institutionObj?.id || null,
      institution_name: institutionObj?.name || null,
      institution_logo_url: institutionObj?.logo_url || null,
      institution_logo_badge: institutionObj?.logo_badge || null,
    },
  });
});

export const getAssessmentAdmin = asyncHandler(async (req, res) => {
  const { id } = req.params;
  let a = await query('SELECT * FROM assessments WHERE id = $1', [id]);
  if (a.rowCount === 0) {
    const t = await query('SELECT * FROM tests WHERE id = $1', [id]);
    if (t.rowCount === 0) throw ApiError.notFound('Assessment not found');
    const testRow = t.rows[0];
    a = await query(
      `INSERT INTO assessments (id, title, description, instructions, duration_minutes, passing_marks, max_violations, result_visible, is_published, available_from, available_until)
       VALUES ($1, $2, $3, 'Standard CBT Instructions', $4, $5, 3, true, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title
       RETURNING *`,
      [
        testRow.id,
        testRow.test_name || testRow.title || 'Assessment',
        testRow.syllabus || '',
        testRow.duration_minutes || 180,
        testRow.passing_marks || 0,
        Boolean(testRow.is_published),
        testRow.available_from || null,
        testRow.available_until || null,
      ]
    );
  }

  const [sections, questions, invites] = await Promise.all([
    query('SELECT * FROM assessment_sections WHERE assessment_id = $1 ORDER BY position ASC', [id]),
    query(
      `SELECT q.*, 
              s.name AS section_name,
              COALESCE(NULLIF(q.topic, ''), c.name) AS topic,
              COALESCE(q.chapter_id, c.id) AS chapter_id,
              COALESCE(NULLIF(q.subject, ''), subj.name) AS subject,
              COALESCE(q.subject_id, subj.id) AS subject_id
       FROM questions q
       LEFT JOIN assessment_sections s ON s.id = q.section_id
       LEFT JOIN chapters c ON c.id = q.chapter_id
       LEFT JOIN subjects subj ON subj.id = q.subject_id
       WHERE q.assessment_id = $1 ORDER BY q.position ASC, q.id ASC`,
      [id]
    ),
    query(
      `SELECT ci.*,
              s.percentage,
              s.marks_obtained,
              s.total_marks AS score_total,
              s.passed,
              at.status AS attempt_status
       FROM candidate_invites ci
       LEFT JOIN attempts at ON at.invite_id = ci.id
       LEFT JOIN scores s ON s.attempt_id = at.id
       WHERE ci.assessment_id = $1
       ORDER BY ci.invited_at DESC`,
      [id]
    ),
  ]);

  const attRes = await query(
    `SELECT (
       (SELECT COUNT(*)::int FROM attempts WHERE assessment_id = $1) +
       (SELECT COUNT(*)::int FROM test_attempts WHERE test_id = $1)
     ) AS attempt_count`,
    [id]
  );
  const attemptCount = Number(attRes.rows[0]?.attempt_count || 0);

  let finalQuestions = questions.rows;
  let finalSections = sections.rows;
  if (isNeetTest(a.rows[0], questions.rows)) {
    const normalized = normalizeNeetAssessmentPayload(a.rows[0], questions.rows, sections.rows);
    finalQuestions = normalized.questions;
    finalSections = normalized.sections;
  }

  res.json({
    assessment: {
      ...a.rows[0],
      attempt_count: attemptCount,
      is_locked: attemptCount > 0,
    },
    sections: finalSections,
    questions: finalQuestions,
    invites: invites.rows,
    attempt_count: attemptCount,
    is_locked: attemptCount > 0,
  });
});

/** GET /api/assessments/:id/preview  (admin) — full preview with answers */
export const previewAssessment = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const a = await query('SELECT * FROM assessments WHERE id = $1', [id]);
  if (a.rowCount === 0) throw ApiError.notFound('Assessment not found');

  const [sections, questions] = await Promise.all([
    query('SELECT * FROM assessment_sections WHERE assessment_id = $1 ORDER BY position ASC', [id]),
    query(
      `SELECT q.*, s.name AS section_name, s.section_type
       FROM questions q
       LEFT JOIN assessment_sections s ON s.id = q.section_id
       WHERE q.assessment_id = $1 ORDER BY q.position ASC, q.id ASC`,
      [id]
    ),
  ]);

  const totalMarks = questions.rows.reduce((s, q) => s + q.marks, 0);

  res.json({
    assessment: a.rows[0],
    sections: sections.rows,
    questions: questions.rows,
    summary: {
      question_count: questions.rows.length,
      total_marks: totalMarks,
      can_publish: questions.rows.length > 0,
    },
  });
});

export const createAssessment = asyncHandler(async (req, res) => {
  const { title, description, instructions, duration_minutes, passing_marks, max_violations, result_visible, available_from, available_until, recommended_ebook_id, test_type } =
    req.body;

  const cleanPassingMarks = (passing_marks !== undefined && passing_marks !== null && passing_marks !== '' && !isNaN(Number(passing_marks)))
    ? Number(passing_marks)
    : 0;

  const cleanEbookId = (recommended_ebook_id !== undefined && recommended_ebook_id !== null && recommended_ebook_id !== '' && !isNaN(Number(recommended_ebook_id)))
    ? Number(recommended_ebook_id)
    : null;

  const cleanMaxViolations = (max_violations !== undefined && max_violations !== null && max_violations !== '' && !isNaN(Number(max_violations)))
    ? Number(max_violations)
    : 5;

  const resolvedTestType = test_type || 'AIETS';

  const result = await query(
    `INSERT INTO assessments
       (title, description, instructions, duration_minutes, passing_marks, max_violations, result_visible, available_from, available_until, recommended_ebook_id, created_by, test_type)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING *`,
    [title, description, instructions, duration_minutes || 180, cleanPassingMarks, cleanMaxViolations, result_visible !== false, available_from || null, available_until || null, cleanEbookId, req.user.id, resolvedTestType]
  );

  const assessment = result.rows[0];
  const defaultSections = [
    { name: 'Aptitude', section_type: 'aptitude', position: 1 },
    { name: 'Technical MCQ', section_type: 'technical_mcq', position: 2 },
    { name: 'Coding', section_type: 'coding', position: 3 },
    { name: 'Subjective', section_type: 'subjective', position: 4 },
  ];
  for (const s of defaultSections) {
    await query(
      `INSERT INTO assessment_sections (assessment_id, name, section_type, position) VALUES ($1,$2,$3,$4)`,
      [assessment.id, s.name, s.section_type, s.position]
    );
  }

  res.status(201).json({ assessment });
});

export const updateAssessment = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const fields = { ...req.body };

  if (fields.passing_marks !== undefined) {
    fields.passing_marks = (fields.passing_marks === '' || fields.passing_marks === null || isNaN(Number(fields.passing_marks)))
      ? 0
      : Number(fields.passing_marks);
  }

  if (fields.recommended_ebook_id !== undefined) {
    fields.recommended_ebook_id = (fields.recommended_ebook_id === '' || fields.recommended_ebook_id === null || isNaN(Number(fields.recommended_ebook_id)))
      ? null
      : Number(fields.recommended_ebook_id);
  }

  const keys = Object.keys(fields);
  if (keys.length === 0) throw ApiError.badRequest('No fields provided to update');

  const setClauses = keys.map((k, i) => `${k} = $${i + 1}`);
  setClauses.push('updated_at = NOW()');
  const values = keys.map((k) => fields[k]);
  values.push(id);

  const result = await query(
    `UPDATE assessments SET ${setClauses.join(', ')} WHERE id = $${values.length} RETURNING *`,
    values
  );
  if (result.rowCount === 0) throw ApiError.notFound('Assessment not found');

  // Keep synced in tests table
  await query(
    `UPDATE tests
     SET test_name = COALESCE($2, test_name),
         title = COALESCE($2, title),
         syllabus = COALESCE($3, syllabus),
         duration_minutes = COALESCE($4, duration_minutes),
         test_type = COALESCE($5, test_type),
         is_published = COALESCE($6, is_published),
         status = CASE WHEN $6 IS NULL THEN status WHEN $6 = true THEN 'published' ELSE 'draft' END,
         updated_at = NOW()
     WHERE id = $1`,
    [
      id,
      fields.title || null,
      fields.description !== undefined ? fields.description : null,
      fields.duration_minutes ? Number(fields.duration_minutes) : null,
      fields.test_type || null,
      fields.is_published !== undefined ? Boolean(fields.is_published) : null,
    ]
  ).catch(() => {});

  await invalidateExamPaperCache(id);

  if (fields.recommended_ebook_id) {
    (async () => {
      try {
        const ebookRes = await query('SELECT title FROM ebooks WHERE id = $1', [fields.recommended_ebook_id]);
        const ebookTitle = ebookRes.rows[0]?.title || 'Study Material';
        const asTitle = result.rows[0].title || 'Assessment';
        const enrolled = await query(
          `SELECT DISTINCT u.id
           FROM users u
           JOIN student_enrollments se ON se.user_id = u.id
           JOIN test_series_assessments tsa ON tsa.test_series_id = se.test_series_id
           WHERE tsa.assessment_id = $1 AND se.status = 'active' AND u.role = 'candidate'`,
          [id]
        );
        for (const s of enrolled.rows) {
          await query(
            `INSERT INTO notifications (user_id, title, body, type, created_at)
             VALUES ($1, $2, $3, 'ebook_assigned', NOW())`,
            [
              s.id,
              `New Study Material: ${ebookTitle}`,
              `Study notes "${ebookTitle}" have been assigned for assessment "${asTitle}". Read now in Study Material!`
            ]
          ).catch(() => {});
        }
      } catch (_) {}
    })().catch(() => {});
  }

  res.json({ assessment: result.rows[0] });
});

export const togglePublish = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const publish = req.body.is_published === true;

  if (publish) {
    const q = await query('SELECT COUNT(*)::int AS c FROM questions WHERE assessment_id = $1', [id]);
    if (q.rows[0].c === 0) {
      throw ApiError.badRequest('Cannot publish an assessment with no questions');
    }
  }

  const result = await query(
    'UPDATE assessments SET is_published = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
    [publish, id]
  );
  if (result.rowCount === 0) throw ApiError.notFound('Assessment not found');

  // Also sync tests table
  await query(
    'UPDATE tests SET is_published = $1, status = CASE WHEN $1 = true THEN \'published\' ELSE \'draft\' END, updated_at = NOW() WHERE id = $2',
    [publish, id]
  ).catch(() => {});

  await invalidateExamPaperCache(id);
  res.json({ assessment: result.rows[0] });
});

export const deleteAssessment = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await query('DELETE FROM assessments WHERE id = $1 RETURNING id', [id]);
  if (result.rowCount === 0) throw ApiError.notFound('Assessment not found');
  await invalidateExamPaperCache(id);
  res.json({ message: 'Assessment deleted', id: result.rows[0].id });
});

export const importScheduleCsv = asyncHandler(async (req, res) => {
  const { test_series_id, items } = req.body; // items: array of { sequence, type, name, date, phase }
  if (!Array.isArray(items) || !items.length) {
    throw ApiError.badRequest('Schedule items array is required');
  }

  const created = [];
  const errors = [];

  for (const item of items) {
    if (!item.name || !item.date || !item.type) {
      errors.push({ row: item, error: 'Missing required fields (name, date, type)' });
      continue;
    }

    const title = `AIETS 2027: ${item.name}`;
    const startTime = new Date(`${item.date}T09:00:00+05:30`).toISOString();
    const endTime = new Date(`${item.date}T12:00:00+05:30`).toISOString();

    try {
      const assessRes = await query(
        `INSERT INTO assessments (
          title, description, instructions, duration_minutes, passing_marks, max_violations,
          result_visible, is_published, sequence_number, test_type, preparation_phase, start_time, end_time, created_by
        ) VALUES ($1,$2,$3,180,180,3,true,false,$4,$5,$6,$7,$8,$9)
        RETURNING *`,
        [
          title,
          `${item.phase || 'CONCEPT_BUILDING'} Phase - NEET / JEE Pattern ${item.type}`,
          'Authentic NEET / JEE pattern CBT test.',
          item.sequence || 0,
          item.type,
          item.phase || 'CONCEPT_BUILDING',
          startTime,
          endTime,
          req.user.id
        ]
      );
      const newAssessment = assessRes.rows[0];
      created.push(newAssessment);

      if (test_series_id) {
        await query(
          `INSERT INTO test_series_assessments (test_series_id, assessment_id, label, position)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (test_series_id, assessment_id) DO UPDATE SET position = EXCLUDED.position, label = EXCLUDED.label`,
          [test_series_id, newAssessment.id, item.name, item.sequence || 0]
        );
      }
    } catch (err) {
      errors.push({ row: item, error: err.message });
    }
  }

  res.status(201).json({
    message: `Imported ${created.length} scheduled assessment placeholders`,
    imported_count: created.length,
    failed_count: errors.length,
    errors,
  });
});

export const duplicateAssessment = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const original = await query('SELECT * FROM assessments WHERE id = $1', [id]);
  if (original.rowCount === 0) throw ApiError.notFound('Assessment not found');
  const a = original.rows[0];

  const duplicated = await withTransaction(async (client) => {
    // 1. Create duplicate assessment as draft
    const newTitle = `${a.title} (Draft Copy)`.slice(0, 200);
    const assessRes = await client.query(
      `INSERT INTO assessments
         (title, description, instructions, duration_minutes, passing_marks, max_violations,
          result_visible, is_published, negative_marking, negative_marks_per_wrong,
          available_from, available_until, recommended_ebook_id, created_by, test_type, preparation_phase, syllabus_text)
       VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING *`,
      [
        newTitle,
        a.description,
        a.instructions,
        a.duration_minutes,
        a.passing_marks,
        a.max_violations,
        a.result_visible,
        a.negative_marking,
        a.negative_marks_per_wrong,
        a.available_from,
        a.available_until,
        a.recommended_ebook_id,
        req.user.id,
        a.test_type,
        a.preparation_phase,
        a.syllabus_text,
      ]
    );
    const newAssessment = assessRes.rows[0];

    // 2. Duplicate sections and map old section id -> new section id
    const oldSections = await client.query(
      'SELECT * FROM assessment_sections WHERE assessment_id = $1 ORDER BY position ASC, id ASC',
      [id]
    );
    const sectionMap = new Map();
    for (const s of oldSections.rows) {
      const insSec = await client.query(
        `INSERT INTO assessment_sections (assessment_id, name, section_type, position, description)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [newAssessment.id, s.name, s.section_type, s.position, s.description]
      );
      sectionMap.set(s.id, insSec.rows[0].id);
    }

    // 3. Duplicate questions preserving all fields, metadata, images, and sequence
    const oldQuestions = await client.query(
      'SELECT * FROM questions WHERE assessment_id = $1 ORDER BY position ASC, id ASC',
      [id]
    );
    for (const q of oldQuestions.rows) {
      const newSectionId = q.section_id ? sectionMap.get(q.section_id) || null : null;
      await client.query(
        `INSERT INTO questions
           (assessment_id, section_id, question_type, question_text, options, correct_index, correct_indices,
            numeric_answer, numerical_tolerance, assertion_text, reason_text, marks, position,
            starter_code, test_cases, language, bank_category, solution, image_url, solution_image_url,
            subject_id, chapter_id, difficulty, subject, topic, media, tables, extraction_meta,
            chapter, translations, original_question_number)
         VALUES
           ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31)`,
        [
          newAssessment.id,
          newSectionId,
          q.question_type,
          q.question_text,
          typeof q.options === 'string' ? q.options : JSON.stringify(q.options || []),
          q.correct_index,
          typeof q.correct_indices === 'string' ? q.correct_indices : JSON.stringify(q.correct_indices || []),
          q.numeric_answer,
          q.numerical_tolerance,
          q.assertion_text,
          q.reason_text,
          q.marks,
          q.position,
          q.starter_code,
          typeof q.test_cases === 'string' ? q.test_cases : JSON.stringify(q.test_cases || []),
          q.language,
          q.bank_category,
          q.solution,
          q.image_url,
          q.solution_image_url,
          q.subject_id,
          q.chapter_id,
          q.difficulty,
          q.subject,
          q.topic,
          typeof q.media === 'string' ? q.media : JSON.stringify(q.media || []),
          typeof q.tables === 'string' ? q.tables : JSON.stringify(q.tables || []),
          typeof q.extraction_meta === 'string' ? q.extraction_meta : JSON.stringify(q.extraction_meta || {}),
          q.chapter,
          typeof q.translations === 'string' ? q.translations : JSON.stringify(q.translations || {}),
          q.original_question_number || q.position,
        ]
      );
    }

    return newAssessment;
  });

  res.status(201).json({
    assessment: duplicated,
    message: 'Assessment duplicated successfully as a new draft. You can now freely reorder and insert questions.',
  });
});

