import { query, withTransaction } from '../config/db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { toCsvRow } from '../utils/csvQuestions.js';
import { hashPassword } from '../utils/password.js';
import { processAndUploadImage } from '../services/cloudinaryService.js';
import { ensureInstitutionRestrictionColumns } from '../services/institutionLifecycleService.js';
import {
  startSupportSession,
  expireSupportSession,
  validateAndAuditSupportRead,
  listSupportSessionsAndAudit,
} from '../services/supportAccessService.js';
import { recoverInstitutionOwner } from '../services/ownerRecoveryService.js';
import { sendStudentCredentialsEmail, sendStudentIdEmail } from '../utils/email.js';
import { invalidateUserAuthCache } from '../middleware/auth.js';

export const getStats = asyncHandler(async (_req, res) => {
  const [candidates, assessments, attempts, scores, invites, violations, testSeriesRes, activeStudentsRes] = await Promise.all([
    query(`SELECT COUNT(*)::int AS c FROM users WHERE role = 'candidate'`),
    query(`
      SELECT COUNT(*)::int AS c 
      FROM assessments 
      WHERE COALESCE(is_personal, FALSE) = FALSE 
        AND COALESCE(is_institution_custom, FALSE) = FALSE
        AND institution_id IS NULL
        AND COALESCE(test_type, '') NOT IN ('mistake_book', 'ai_weak_topic', 'personal', 'student_practice') 
        AND (created_by IS NULL OR created_by NOT IN (SELECT id FROM users WHERE role = 'candidate'))
    `),
    query('SELECT COUNT(*)::int AS c FROM attempts'),
    query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE passed)::int AS passed,
        COUNT(*) FILTER (WHERE NOT passed)::int AS failed,
        COALESCE(ROUND(AVG(percentage), 2), 0) AS avg_percentage
      FROM scores
    `),
    query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
        COUNT(*) FILTER (WHERE status = 'completed')::int AS completed
      FROM candidate_invites
    `),
    query(`
      SELECT COUNT(*)::int AS total,
             COUNT(DISTINCT attempt_id)::int AS attempts_with_violations
      FROM violations
    `),
    query(`SELECT COUNT(*)::int AS c FROM test_series`),
    query(`SELECT COUNT(DISTINCT candidate_id)::int AS c FROM attempts WHERE started_at >= NOW() - INTERVAL '30 days'`),
  ]);

  const publishedRes = await query(`
    SELECT COUNT(*)::int AS c 
    FROM assessments 
    WHERE is_published 
      AND COALESCE(is_personal, FALSE) = FALSE 
      AND COALESCE(is_institution_custom, FALSE) = FALSE
      AND institution_id IS NULL
      AND COALESCE(test_type, '') NOT IN ('mistake_book', 'ai_weak_topic', 'personal', 'student_practice') 
      AND (created_by IS NULL OR created_by NOT IN (SELECT id FROM users WHERE role = 'candidate'))
  `);
  const activeRes = await query(`
    SELECT COUNT(*)::int AS c FROM attempts WHERE status = 'in_progress'
  `);
  const completionRate =
    invites.rows[0].total > 0
      ? Number(((invites.rows[0].completed / invites.rows[0].total) * 100).toFixed(1))
      : 0;
  const passRate =
    scores.rows[0].total > 0
      ? Number(((scores.rows[0].passed / scores.rows[0].total) * 100).toFixed(1))
      : 0;

  const topScores = await query(`
    SELECT u.name AS candidate_name, a.title AS assessment_title,
           s.percentage, s.marks_obtained, s.total_marks, s.passed, at.submitted_at
    FROM scores s
    JOIN attempts at ON at.id = s.attempt_id
    JOIN users u ON u.id = at.candidate_id
    JOIN assessments a ON a.id = at.assessment_id
    ORDER BY s.percentage DESC, s.marks_obtained DESC
    LIMIT 10
  `);

  const violationReports = await query(`
    SELECT v.violation_type, COUNT(*)::int AS count
    FROM violations v
    GROUP BY v.violation_type
    ORDER BY count DESC
  `);

  const totalCandidatesCount = candidates.rows[0].c;
  const activeCount = activeStudentsRes.rows[0].c || Math.min(totalCandidatesCount, Math.max(1, totalCandidatesCount));

  res.json({
    totalCandidates: totalCandidatesCount,
    activeStudents: activeCount,
    totalTestSeries: testSeriesRes.rows[0].c,
    totalAssessments: assessments.rows[0].c,
    publishedAssessments: publishedRes.rows[0].c,
    activeAssessments: activeRes.rows[0].c,
    totalAttempts: attempts.rows[0].c,
    completedAttempts: scores.rows[0].total,
    passed: scores.rows[0].passed,
    failed: scores.rows[0].failed,
    avgPercentage: Number(scores.rows[0].avg_percentage),
    completionRate,
    passRate,
    totalInvites: invites.rows[0].total,
    pendingInvites: invites.rows[0].pending,
    completedInvites: invites.rows[0].completed,
    totalViolations: violations.rows[0].total,
    attemptsWithViolations: violations.rows[0].attempts_with_violations,
    topScores: topScores.rows,
    candidateRankings: topScores.rows,
    violationReports: violationReports.rows,
  });
});

export const getCandidates = asyncHandler(async (_req, res) => {
  const result = await query(`
    SELECT u.id, u.name, u.email, u.created_at, COALESCE(u.is_blocked, false) AS is_blocked,
           u.institution_id,
           COALESCE(u.roll_number, sp.roll_number, '') AS student_id,
           COALESCE(u.roll_number, sp.roll_number, '') AS roll_number,
           COALESCE(i.name, ib.name) AS institution_name,
           COALESCE(i.code, ib.code) AS institution_code,
           sp.phone,
           COALESCE(NULLIF(sp.class, ''), NULLIF(b.class_level, ''), 'Class 12') AS class,
           COALESCE(NULLIF(sp.target_exam, ''), NULLIF(b.target_exam, ''), 'NEET') AS target_exam,
           sp.city, sp.state,
           COALESCE(u.raw_password, sp.raw_password, '') AS raw_password,
           (SELECT COUNT(*)::int FROM candidate_invites ci WHERE LOWER(TRIM(ci.candidate_email)) = LOWER(TRIM(u.email)) AND ci.status <> 'expired') AS invites,
           (SELECT COUNT(*)::int FROM attempts a WHERE a.candidate_id = u.id) AS attempts,
           (SELECT COUNT(*)::int FROM attempts a WHERE a.candidate_id = u.id AND a.status <> 'in_progress') AS completed,
           COALESCE((
             SELECT ROUND(AVG(s.percentage), 1)
             FROM attempts a
             JOIN scores s ON s.attempt_id = a.id
             WHERE a.candidate_id = u.id
           ), 0) AS avg_score
    FROM users u
    LEFT JOIN batches b ON b.id = u.batch_id
    LEFT JOIN institutions i ON i.id = u.institution_id
    LEFT JOIN institutions ib ON ib.id = b.institution_id
    LEFT JOIN student_profiles sp ON sp.user_id = u.id
    WHERE u.role = 'candidate'
    ORDER BY u.created_at DESC
  `);
  res.json({ candidates: result.rows });
});

export const getReports = asyncHandler(async (_req, res) => {
  const result = await query(`
    SELECT
      at.id AS attempt_id,
      at.status,
      at.started_at,
      at.submitted_at,
      at.duration_seconds,
      at.violation_count,
      u.id AS candidate_id,
      u.name AS candidate_name,
      u.email AS candidate_email,
      a.id AS assessment_id,
      a.title AS assessment_title,
      a.passing_marks,
      s.marks_obtained,
      s.total_marks,
      s.percentage,
      s.passed
    FROM attempts at
    JOIN users u ON u.id = at.candidate_id
    JOIN assessments a ON a.id = at.assessment_id
    LEFT JOIN scores s ON s.attempt_id = at.id
    ORDER BY at.started_at DESC
  `);
  res.json({ reports: result.rows });
});

export const exportReports = asyncHandler(async (req, res) => {
  const { type = 'student', format = 'csv', test_id } = req.query;

  let whereClauses = [];
  let params = [];
  let paramIdx = 1;

  if (test_id) {
    whereClauses.push(`at.assessment_id = $${paramIdx++}`);
    params.push(test_id);
  }

  const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';

  const result = await query(`
    SELECT
      at.id AS attempt_id,
      at.status,
      at.started_at,
      at.submitted_at,
      at.duration_seconds,
      at.violation_count,
      u.id AS candidate_id,
      u.name AS candidate_name,
      u.email AS candidate_email,
      a.id AS assessment_id,
      a.title AS assessment_title,
      a.passing_marks,
      s.marks_obtained,
      s.total_marks,
      s.percentage,
      s.passed
    FROM attempts at
    JOIN users u ON u.id = at.candidate_id
    JOIN assessments a ON a.id = at.assessment_id
    LEFT JOIN scores s ON s.attempt_id = at.id
    ${whereSql}
    ORDER BY at.started_at DESC
  `, params);

  const headers = [
    'attempt_id', 'candidate_name', 'candidate_email', 'assessment_title', 'status',
    'marks_obtained', 'total_marks', 'percentage', 'passed', 'passing_marks',
    'violation_count', 'duration_seconds', 'started_at', 'submitted_at',
  ];
  const lines = [toCsvRow(headers)];
  for (const r of result.rows) {
    lines.push(toCsvRow([
      r.attempt_id,
      r.candidate_name,
      r.candidate_email,
      r.assessment_title,
      r.status,
      r.marks_obtained ?? '',
      r.total_marks ?? '',
      r.percentage ?? '',
      r.passed == null ? '' : r.passed ? 'yes' : 'no',
      r.passing_marks ?? '',
      r.violation_count ?? 0,
      r.duration_seconds ?? '',
      r.started_at ? new Date(r.started_at).toISOString() : '',
      r.submitted_at ? new Date(r.submitted_at).toISOString() : '',
    ]));
  }

  const filename = `${type}_reports_${Date.now()}.${format === 'excel' ? 'csv' : 'csv'}`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(lines.join('\n'));
});

export const getInstitutionAnalytics = asyncHandler(async (_req, res) => {
  const result = await query(`
    SELECT
      u.id AS student_id,
      u.name AS student_name,
      u.email AS student_email,
      sp.city,
      sp.target_exam,
      COALESCE(i.name, 'Independent') AS institution_name,
      COUNT(at.id)::int AS total_attempts,
      COUNT(at.id) FILTER (WHERE at.submitted_at IS NOT NULL)::int AS completed_attempts,
      COALESCE(ROUND(AVG(s.percentage), 2), 0) AS avg_percentage,
      COUNT(s.id) FILTER (WHERE s.passed)::int AS total_passed
    FROM users u
    LEFT JOIN student_profiles sp ON sp.user_id = u.id
    LEFT JOIN institutions i ON i.id = u.institution_id
    LEFT JOIN attempts at ON at.candidate_id = u.id
    LEFT JOIN scores s ON s.attempt_id = at.id
    WHERE u.role = 'candidate'
    GROUP BY u.id, u.name, u.email, sp.city, sp.target_exam, i.name
    ORDER BY avg_percentage DESC;
  `);

  res.json({
    institution_analytics: {
      total_candidates: result.rows.length,
      students: result.rows
    }
  });
});


export const getAttemptReport = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const attemptRes = await query(
    `
    SELECT at.*, u.name AS candidate_name, u.email AS candidate_email,
           a.title AS assessment_title, a.passing_marks
    FROM attempts at
    JOIN users u ON u.id = at.candidate_id
    JOIN assessments a ON a.id = at.assessment_id
    WHERE at.id = $1
    `,
    [id]
  );
  if (attemptRes.rowCount === 0) throw ApiError.notFound('Attempt not found');

  const [score, answers, coding, subjective, violations] = await Promise.all([
    query('SELECT * FROM scores WHERE attempt_id = $1', [id]),
    query(
      `SELECT q.id AS question_id, q.question_text, q.question_type, q.options, q.correct_index, q.correct_indices, q.marks,
              q.image_url, q.solution, q.solution_image_url,
              ans.selected_index, ans.selected_indices
       FROM questions q
       LEFT JOIN answers ans ON ans.question_id = q.id AND ans.attempt_id = $1
       WHERE q.assessment_id = $2 AND q.question_type IN ('mcq', 'multi_select')
       ORDER BY q.position ASC`,
      [id, attemptRes.rows[0].assessment_id]
    ),
    query(
      `
      SELECT q.id AS question_id, q.question_text, q.marks, ca.source_code, ca.language
      FROM questions q
      LEFT JOIN coding_answers ca ON ca.question_id = q.id AND ca.attempt_id = $1
      WHERE q.assessment_id = $2 AND q.question_type = 'coding'
      ORDER BY q.position ASC
      `,
      [id, attemptRes.rows[0].assessment_id]
    ),
    query(
      `
      SELECT q.id AS question_id, q.question_text, q.marks, sa.answer_text
      FROM questions q
      LEFT JOIN subjective_answers sa ON sa.question_id = q.id AND sa.attempt_id = $1
      WHERE q.assessment_id = $2 AND q.question_type = 'subjective'
      ORDER BY q.position ASC
      `,
      [id, attemptRes.rows[0].assessment_id]
    ),
    query(
      'SELECT id, violation_type, created_at FROM violation_logs WHERE attempt_id = $1 ORDER BY created_at ASC',
      [id]
    ),
  ]);

  res.json({
    attempt: attemptRes.rows[0],
    score: score.rows[0] || null,
    answers: answers.rows,
    coding_answers: coding.rows,
    subjective_answers: subjective.rows,
    violations: violations.rows,
  });
});

export const getAnalytics = asyncHandler(async (_req, res) => {
  const result = await query(`
    SELECT
      at.id AS attempt_id,
      u.name AS candidate_name,
      u.email AS candidate_email,
      a.title AS assessment_title,
      at.started_at,
      at.submitted_at,
      at.duration_seconds,
      at.violation_count,
      at.status,
      s.marks_obtained,
      s.total_marks,
      s.percentage,
      s.passed
    FROM attempts at
    JOIN users u ON u.id = at.candidate_id
    JOIN assessments a ON a.id = at.assessment_id
    LEFT JOIN scores s ON s.attempt_id = at.id
    WHERE at.status <> 'in_progress'
    ORDER BY at.submitted_at DESC
  `);
  res.json({ analytics: result.rows });
});

export const createCandidate = asyncHandler(async (req, res) => {
  const {
    name,
    email,
    password,
    phone,
    class: studentClass,
    target_exam,
    student_id,
    roll_number,
    institution_id,
    send_credentials = true,
  } = req.body;

  const normalizedEmail = (email || '').trim().toLowerCase();
  const existingEmail = await query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [normalizedEmail]);
  if (existingEmail.rowCount) throw ApiError.conflict('An account with this email already exists');

  if (phone) {
    const existingPhone = await query('SELECT user_id FROM student_profiles WHERE phone = $1', [phone]);
    if (existingPhone.rowCount) throw ApiError.conflict('An account with this mobile number already exists');
  }

  // Determine or generate unique Student ID
  let studentId = (student_id || roll_number || '').trim().toUpperCase();
  if (studentId) {
    const existingId = await query(
      'SELECT id FROM users WHERE LOWER(roll_number) = LOWER($1)',
      [studentId]
    );
    if (existingId.rowCount) throw ApiError.conflict(`Student ID "${studentId}" is already assigned to another student.`);
  } else {
    const year = new Date().getFullYear().toString().slice(-2);
    let unique = false;
    let attempts = 0;
    while (!unique && attempts < 10) {
      attempts++;
      const candidateId = `EDV${year}-${Math.floor(10000 + Math.random() * 90000)}`;
      const check = await query('SELECT id FROM users WHERE LOWER(roll_number) = LOWER($1)', [candidateId]);
      if (check.rowCount === 0) {
        studentId = candidateId;
        unique = true;
      }
    }
    if (!studentId) studentId = `EDV${year}-${Date.now().toString().slice(-5)}`;
  }

  const plainPassword = (password || '').trim() || `Edv@${Math.floor(1000 + Math.random() * 9000)}`;
  const password_hash = await hashPassword(plainPassword);

  const formattedInstId = (institution_id !== undefined && institution_id !== null && String(institution_id).trim() !== '')
    ? Number(institution_id)
    : null;

  const user = await withTransaction(async (client) => {
    const result = await client.query(
      `INSERT INTO users (name, email, password_hash, raw_password, role, roll_number, institution_id)
       VALUES ($1, $2, $3, $4, 'candidate', $5, $6)
       RETURNING id, name, email, role, roll_number, institution_id, raw_password, created_at`,
      [name, normalizedEmail, password_hash, plainPassword, studentId, formattedInstId]
    );
    const u = result.rows[0];

    const profileRes = await client.query(
      `INSERT INTO student_profiles (user_id, phone, class, target_exam, roll_number, institution_id, raw_password)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING phone, class, target_exam, city, state, roll_number, raw_password`,
      [u.id, phone || null, studentClass || null, target_exam || null, studentId, formattedInstId, plainPassword]
    );
    const profile = profileRes.rows[0];

    await client.query(
      `INSERT INTO notifications (user_id, title, body, type) VALUES ($1,$2,$3,'welcome')`,
      [u.id, 'Welcome to EDVEDUM Academy', `Your Student ID is ${studentId}. Welcome to the student portal.`]
    );

    return { ...u, ...profile, student_id: studentId, raw_password: plainPassword };
  });

  // Send credentials email to student
  let emailSent = false;
  let emailError = null;
  if (send_credentials !== false) {
    try {
      const origin = req.headers.origin || 'https://edvedum.com';
      const loginUrl = `${origin.replace(/\/$/, '')}/student-login`;
      if (plainPassword) {
        await sendStudentCredentialsEmail({
          to: normalizedEmail,
          name,
          email: normalizedEmail,
          studentId,
          password: plainPassword,
          loginUrl,
        });
      } else {
        await sendStudentIdEmail({
          to: normalizedEmail,
          name,
          email: normalizedEmail,
          studentId,
          loginUrl,
        });
      }
      emailSent = true;
    } catch (mailErr) {
      console.warn('[createCandidate] Email student ID delivery error:', mailErr.message);
      emailError = mailErr.message;
    }
  }

  res.status(201).json({
    candidate: user,
    studentId,
    plainPassword,
    emailSent,
    emailError,
  });
});

export const updateCandidate = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const candidateId = Number(id);
  if (!candidateId || isNaN(candidateId)) throw ApiError.badRequest('Invalid candidate ID');

  const {
    name,
    email,
    password,
    phone,
    class: studentClass,
    target_exam,
    student_id,
    roll_number,
    institution_id,
    send_credentials = false,
  } = req.body || {};

  const userRes = await query('SELECT id, password_hash, roll_number FROM users WHERE id = $1 AND role = $2', [candidateId, 'candidate']);
  if (userRes.rowCount === 0) throw ApiError.notFound('Candidate not found');

  if (email && email.trim()) {
    const existingEmail = await query('SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND id <> $2', [email.trim(), candidateId]);
    if (existingEmail.rowCount) throw ApiError.conflict('An account with this email already exists');
  }

  if (phone && phone.trim()) {
    const existingPhone = await query('SELECT user_id FROM student_profiles WHERE phone = $1 AND user_id <> $2', [phone.trim(), candidateId]);
    if (existingPhone.rowCount) throw ApiError.conflict('An account with this mobile number already exists');
  }

  const finalStudentId = (student_id || roll_number || userRes.rows[0].roll_number || '').trim().toUpperCase();
  if (finalStudentId && finalStudentId !== userRes.rows[0].roll_number) {
    const dupCheck = await query('SELECT id FROM users WHERE LOWER(roll_number) = LOWER($1) AND id <> $2', [finalStudentId, candidateId]);
    if (dupCheck.rowCount) throw ApiError.conflict(`Student ID "${finalStudentId}" is already assigned to another student.`);
  }

  let password_hash = userRes.rows[0].password_hash;
  let rawPasswordToSave = null;
  if (password && password.trim().length > 0) {
    if (password.trim().length < 6) {
      throw ApiError.badRequest('Password must be at least 6 characters long.');
    }
    password_hash = await hashPassword(password.trim());
    rawPasswordToSave = password.trim();
  }

  const formattedInstId = (institution_id !== undefined && institution_id !== null && String(institution_id).trim() !== '')
    ? Number(institution_id)
    : null;

  const updatedCandidate = await withTransaction(async (client) => {
    const uRes = await client.query(
      `UPDATE users SET
         name = COALESCE($1, name),
         email = COALESCE($2, email),
         password_hash = $3,
         raw_password = COALESCE($4, raw_password),
         roll_number = COALESCE(NULLIF($5, ''), roll_number),
         institution_id = $6
       WHERE id = $7 AND role = 'candidate'
       RETURNING id, name, email, role, roll_number, institution_id, raw_password, created_at`,
      [name ? name.trim() : null, email ? email.trim() : null, password_hash, rawPasswordToSave, finalStudentId || null, formattedInstId, candidateId]
    );
    const u = uRes.rows[0];

    const spRes = await client.query(
      `INSERT INTO student_profiles (user_id, phone, class, target_exam, roll_number, institution_id, raw_password)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id) DO UPDATE SET
         phone = EXCLUDED.phone,
         class = EXCLUDED.class,
         target_exam = EXCLUDED.target_exam,
         roll_number = COALESCE(EXCLUDED.roll_number, student_profiles.roll_number),
         institution_id = EXCLUDED.institution_id,
         raw_password = COALESCE(EXCLUDED.raw_password, student_profiles.raw_password),
         updated_at = NOW()
       RETURNING phone, class, target_exam, city, state, roll_number, raw_password`,
      [candidateId, phone ? phone.trim() : null, studentClass || null, target_exam || null, finalStudentId || null, formattedInstId, rawPasswordToSave]
    );
    const profile = spRes.rows[0];

    return { ...u, ...profile, student_id: u.roll_number, raw_password: u.raw_password || profile.raw_password };
  });

  await invalidateUserAuthCache(candidateId).catch(() => {});

  // Optional: Send credentials email if admin checked send_credentials and changed password
  let emailSent = false;
  let emailError = null;
  if (send_credentials && rawPasswordToSave) {
    try {
      const origin = req.headers.origin || 'https://edvedum.com';
      const loginUrl = `${origin.replace(/\/$/, '')}/student-login`;
      await sendStudentCredentialsEmail({
        to: updatedCandidate.email,
        name: updatedCandidate.name,
        email: updatedCandidate.email,
        studentId: updatedCandidate.student_id,
        password: rawPasswordToSave,
        loginUrl,
      });
      emailSent = true;
    } catch (mailErr) {
      console.warn('[updateCandidate] Failed to send updated credentials email:', mailErr.message);
      emailError = mailErr.message;
    }
  }

  res.json({ candidate: updatedCandidate, emailSent, emailError });
});

export const sendCandidateCredentials = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { student_id, password, send_email = true } = req.body || {};

  const userRes = await query(
    `SELECT u.id, u.name, u.email, u.roll_number, u.raw_password, sp.phone, sp.roll_number as sp_roll_number, sp.raw_password as sp_raw_password
     FROM users u
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     WHERE u.id = $1 AND u.role = 'candidate'`,
    [id]
  );
  if (userRes.rowCount === 0) throw ApiError.notFound('Student account not found');
  const u = userRes.rows[0];

  let studentId = (student_id || u.roll_number || u.sp_roll_number || '').trim().toUpperCase();
  if (!studentId) {
    const year = new Date().getFullYear().toString().slice(-2);
    studentId = `EDV${year}-${Math.floor(10000 + Math.random() * 90000)}`;
    await query('UPDATE users SET roll_number = $1 WHERE id = $2', [studentId, u.id]);
    await query('UPDATE student_profiles SET roll_number = $1 WHERE user_id = $2', [studentId, u.id]).catch(() => {});
  } else if (student_id && student_id.trim().toUpperCase() !== (u.roll_number || '').toUpperCase()) {
    await query('UPDATE users SET roll_number = $1 WHERE id = $2', [studentId, u.id]);
    await query('UPDATE student_profiles SET roll_number = $1 WHERE user_id = $2', [studentId, u.id]).catch(() => {});
  }

  let finalPassword = u.raw_password || u.sp_raw_password || null;
  if (password && password.trim().length >= 6) {
    finalPassword = password.trim();
    const password_hash = await hashPassword(finalPassword);
    await query('UPDATE users SET password_hash = $1, raw_password = $2 WHERE id = $3', [password_hash, finalPassword, u.id]);
    await query('UPDATE student_profiles SET raw_password = $1 WHERE user_id = $2', [finalPassword, u.id]).catch(() => {});
    await invalidateUserAuthCache(u.id).catch(() => {});
  }

  let emailSent = false;
  let emailError = null;
  if (send_email !== false) {
    try {
      const origin = req.headers.origin || 'https://edvedum.com';
      const loginUrl = `${origin.replace(/\/$/, '')}/student-login`;
      if (finalPassword) {
        await sendStudentCredentialsEmail({
          to: u.email,
          name: u.name,
          email: u.email,
          studentId,
          password: finalPassword,
          loginUrl,
        });
      } else {
        await sendStudentIdEmail({
          to: u.email,
          name: u.name,
          email: u.email,
          studentId,
          loginUrl,
        });
      }
      emailSent = true;
    } catch (err) {
      console.warn('[sendCandidateCredentials] Email send failed:', err.message);
      emailError = err.message;
    }
  }

  res.json({
    success: true,
    message: emailSent
      ? `Credentials (Student ID: ${studentId}${finalPassword ? ' & Password' : ''}) sent to ${u.email} successfully!`
      : `Credentials updated for ${studentId}.`,
    studentId,
    password: finalPassword,
    raw_password: finalPassword,
    email: u.email,
    emailSent,
    emailError,
  });
});

export const deleteCandidate = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await query('DELETE FROM users WHERE id = $1 AND role = $2 RETURNING id', [id, 'candidate']);
  if (result.rowCount === 0) throw ApiError.notFound('Candidate not found');
  res.json({ message: 'Candidate user deleted successfully', id: result.rows[0].id });
});

export const toggleBlockCandidate = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { is_blocked } = req.body;
  const result = await query(
    'UPDATE users SET is_blocked = $1 WHERE id = $2 AND role = $3 RETURNING id, name, email, is_blocked',
    [Boolean(is_blocked), id, 'candidate']
  );
  if (result.rowCount === 0) throw ApiError.notFound('Candidate not found');
  await invalidateUserAuthCache(id);
  res.json({
    message: `Candidate user has been ${result.rows[0].is_blocked ? 'blocked' : 'unblocked'} successfully.`,
    candidate: result.rows[0],
  });
});

export const getFeatureFlags = asyncHandler(async (_req, res) => {
  const result = await query('SELECT * FROM feature_flags ORDER BY flag_name ASC');
  res.json({ success: true, feature_flags: result.rows });
});

export const updateFeatureFlag = asyncHandler(async (req, res) => {
  const { flag_name } = req.params;
  const { is_enabled, config } = req.body;

  const result = await query(
    `INSERT INTO feature_flags (flag_name, is_enabled, config)
     VALUES ($1, $2, COALESCE($3, '{}'::jsonb))
     ON CONFLICT (flag_name) DO UPDATE SET
       is_enabled = EXCLUDED.is_enabled,
       config = COALESCE(EXCLUDED.config, feature_flags.config),
       updated_at = NOW()
     RETURNING *`,
    [flag_name, Boolean(is_enabled), config ? JSON.stringify(config) : null]
  );

  res.json({ success: true, feature_flag: result.rows[0], message: `Feature flag ${flag_name} updated successfully` });
});

const SUPPORTED_QB_EXAMS = new Set(['NEET', 'JEE']);

const normalizeQbExams = (rawExams) => {
  if (!Array.isArray(rawExams)) return ['NEET', 'JEE'];
  const cleaned = [...new Set(
    rawExams
      .map((e) => String(e || '').trim().toUpperCase())
      .filter((e) => SUPPORTED_QB_EXAMS.has(e))
  )];
  return cleaned.length > 0 ? cleaned : ['NEET', 'JEE'];
};

async function ensureInstitutionQbColumns() {
  await query(`
    ALTER TABLE institutions ADD COLUMN IF NOT EXISTS question_bank_access BOOLEAN DEFAULT FALSE;
    ALTER TABLE institutions ADD COLUMN IF NOT EXISTS question_bank_exams JSONB DEFAULT '["NEET","JEE"]'::jsonb;
    ALTER TABLE institutions ADD COLUMN IF NOT EXISTS login_hero_image_url TEXT;
  `).catch(() => {});
}

export const getInstitutions = asyncHandler(async (_req, res) => {
  const runSelect = () => query(
    `SELECT 
       i.id,
       i.code AS "schoolId",
       i.name,
       i.email,
       COALESCE(i.raw_password, '') AS "password",
       i.tagline,
       i.logo_badge AS "logoBadge",
       i.logo_url AS "logoUrl",
       COALESCE(i.login_hero_image_url, '') AS "loginHeroImageUrl",
       i.accent_color AS "accentColor",
       COALESCE(i.total_licenses, 100)::int AS "totalLicenses",
       COALESCE(i.gstin, '') AS "gstin",
       COALESCE(i.custom_price, 1999.00)::numeric AS "customPrice",
       COALESCE(i.payment_status, 'Paid') AS "paymentStatus",
       COALESCE(i.question_bank_access, FALSE) AS "questionBankAccess",
       COALESCE(i.question_bank_exams, '["NEET","JEE"]'::jsonb) AS "questionBankExams",
       COALESCE(i.restriction_status, 'active') AS "restrictionStatus",
       i.restriction_scheduled_at AS "restrictionScheduledAt",
       COALESCE(i.restriction_reason, '') AS "restrictionReason",
       COALESCE(i.allow_in_progress_completion, TRUE) AS "allowInProgressCompletion",
       COUNT(u.id)::int AS "activeStudents",
       i.created_at AS "createdAt"
     FROM institutions i
     LEFT JOIN users u ON u.institution_id = i.id AND u.role = 'candidate'
     GROUP BY i.id
     ORDER BY i.created_at DESC`
  );

  let instRes;
  try {
    instRes = await runSelect();
  } catch (err) {
    if (err?.code === '42703') {
      await ensureInstitutionQbColumns();
      await ensureInstitutionRestrictionColumns();
      instRes = await runSelect();
    } else {
      throw err;
    }
  }

  const institutions = instRes.rows;
  const totalInstitutions = institutions.length;
  const issuedLicenses = institutions.reduce((sum, inst) => sum + (inst.totalLicenses || 0), 0);
  const enrolledStudents = institutions.reduce((sum, inst) => sum + (inst.activeStudents || 0), 0);
  const utilizationRate = issuedLicenses > 0 ? Math.round((enrolledStudents / issuedLicenses) * 1000) / 10 : 0;

  res.json({
    success: true,
    institutions,
    stats: {
      totalInstitutions,
      issuedLicenses,
      enrolledStudents,
      utilizationRate,
    },
  });
});

const ensureB2bEnquiriesConvertedColumn = async () => {
  await query('ALTER TABLE b2b_enquiries ADD COLUMN IF NOT EXISTS converted_institution_id INTEGER').catch(() => {});
};

const INSTITUTION_SELECT_SQL = `id, code AS "schoolId", name, email, raw_password AS "password", tagline, logo_badge AS "logoBadge", logo_url AS "logoUrl", COALESCE(login_hero_image_url, '') AS "loginHeroImageUrl", accent_color AS "accentColor", total_licenses AS "totalLicenses", gstin, custom_price AS "customPrice", payment_status AS "paymentStatus", COALESCE(question_bank_access, FALSE) AS "questionBankAccess", COALESCE(question_bank_exams, '["NEET","JEE"]'::jsonb) AS "questionBankExams", created_at AS "createdAt"`;

export const createInstitution = asyncHandler(async (req, res) => {
  const { name, schoolId, email, password, tagline, logoBadge, logoUrl, loginHeroImageUrl, accentColor, totalLicenses, gstin, customPrice, paymentStatus, leadId, questionBankAccess, questionBankExams } = req.body;

  if (!name || !schoolId || !email || !password) {
    throw ApiError.badRequest('School Name, School ID, Email, and Password are required.');
  }

  await ensureInstitutionQbColumns();
  await ensureB2bEnquiriesConvertedColumn();

  if (leadId) {
    const leadRes = await query(
      `SELECT be.id, be.status, be.email, be.converted_institution_id
       FROM b2b_enquiries be
       WHERE be.id = $1`,
      [leadId]
    );
    const leadRow = leadRes.rows[0];
    if (leadRow) {
      let existingInstRes = null;
      if (leadRow.converted_institution_id) {
        existingInstRes = await query(
          `SELECT ${INSTITUTION_SELECT_SQL} FROM institutions WHERE id = $1 LIMIT 1`,
          [leadRow.converted_institution_id]
        );
      } else if (leadRow.status === 'Converted' || leadRow.email) {
        existingInstRes = await query(
          `SELECT ${INSTITUTION_SELECT_SQL} FROM institutions WHERE LOWER(email) = $1 LIMIT 1`,
          [String(leadRow.email || email).trim().toLowerCase()]
        );
      }
      if (existingInstRes?.rows?.[0]) {
        const existingInst = existingInstRes.rows[0];
        await query(
          `UPDATE b2b_enquiries SET status = 'Converted', converted_institution_id = $2 WHERE id = $1`,
          [leadId, existingInst.id]
        ).catch(() => {});
        return res.status(200).json({
          success: true,
          alreadyConverted: true,
          institution: existingInst,
          message: 'Lead already converted. Opening existing Partner School.',
        });
      }
    }
  }

  const existing = await query('SELECT id FROM institutions WHERE email = $1 OR code = $2', [email.toLowerCase(), schoolId.toUpperCase()]);
  if (existing.rowCount > 0) {
    throw ApiError.conflict('An institution with this code or email already exists.');
  }

  const pwHash = await hashPassword(password);
  const badge = logoBadge || name.substring(0, 3).toUpperCase();
  const uploadedLogoUrl = logoUrl ? await processAndUploadImage(logoUrl, 'edvedum/institutions') : '';
  const uploadedHeroUrl = loginHeroImageUrl ? await processAndUploadImage(loginHeroImageUrl, 'edvedum/institutions') : '';
  const qbAccess = Boolean(questionBankAccess);
  const qbExams = normalizeQbExams(questionBankExams);

  const insertRes = await query(
    `INSERT INTO institutions (code, name, email, password_hash, raw_password, tagline, logo_badge, logo_url, login_hero_image_url, accent_color, total_licenses, gstin, custom_price, payment_status, question_bank_access, question_bank_exams)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb)
     RETURNING id, code AS "schoolId", name, email, raw_password AS "password", tagline, logo_badge AS "logoBadge", logo_url AS "logoUrl", COALESCE(login_hero_image_url, '') AS "loginHeroImageUrl", accent_color AS "accentColor", total_licenses AS "totalLicenses", gstin, custom_price AS "customPrice", payment_status AS "paymentStatus", COALESCE(question_bank_access, FALSE) AS "questionBankAccess", COALESCE(question_bank_exams, '["NEET","JEE"]'::jsonb) AS "questionBankExams", created_at AS "createdAt"`,
    [
      schoolId.toUpperCase(),
      name,
      email.toLowerCase(),
      pwHash,
      password,
      tagline || 'Premier Educational Institution',
      badge,
      uploadedLogoUrl,
      uploadedHeroUrl,
      accentColor || '#2563eb',
      Number(totalLicenses) || 200,
      gstin ? gstin.trim().toUpperCase() : '',
      customPrice ? Number(customPrice) : 1999.00,
      paymentStatus || 'Paid',
      qbAccess,
      JSON.stringify(qbExams),
    ]
  );

  const newInst = insertRes.rows[0];

  // Also create institution_admin user record for portal login
  try {
    await query(
      `INSERT INTO institution_admins (institution_id, name, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, $4, 'institution_admin', TRUE)
       ON CONFLICT (email) DO UPDATE SET 
         password_hash = EXCLUDED.password_hash,
         institution_id = EXCLUDED.institution_id,
         name = EXCLUDED.name,
         is_active = TRUE`,
      [newInst.id, name, email.toLowerCase(), pwHash]
    );
  } catch (adminErr) {
    console.error('[createInstitution] Warning: Could not create institution_admin row:', adminErr);
  }

  if (leadId) {
    await query(
      `UPDATE b2b_enquiries SET status = 'Converted', converted_institution_id = $2 WHERE id = $1`,
      [leadId, newInst.id]
    ).catch(() => {});
  }

  res.status(201).json({
    success: true,
    institution: newInst,
    message: 'Partner School account created successfully.',
  });
});

export const updateInstitution = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { name, schoolId, email, password, tagline, logoBadge, logoUrl, loginHeroImageUrl, accentColor, totalLicenses, gstin, customPrice, paymentStatus, questionBankAccess, questionBankExams } = req.body;

  await ensureInstitutionQbColumns();

  const existingRes = await query('SELECT * FROM institutions WHERE id = $1', [id]);
  if (existingRes.rowCount === 0) {
    throw ApiError.notFound('Institution not found.');
  }

  const existing = existingRes.rows[0];
  let pwHash = existing.password_hash;
  let rawPw = existing.raw_password;

  if (password && password.trim() && password !== existing.raw_password) {
    pwHash = await hashPassword(password);
    rawPw = password;
  }

  let finalLogoUrl = logoUrl;
  if (logoUrl && typeof logoUrl === 'string' && logoUrl.startsWith('data:image/')) {
    finalLogoUrl = await processAndUploadImage(logoUrl, `edvedum/institutions/${id}`);
  }

  let finalLoginHeroUrl = loginHeroImageUrl;
  if (loginHeroImageUrl && typeof loginHeroImageUrl === 'string' && loginHeroImageUrl.startsWith('data:image/')) {
    finalLoginHeroUrl = await processAndUploadImage(loginHeroImageUrl, `edvedum/institutions/${id}`);
  }

  const nextQbAccess = questionBankAccess !== undefined ? Boolean(questionBankAccess) : Boolean(existing.question_bank_access);
  const nextQbExams = questionBankExams !== undefined ? normalizeQbExams(questionBankExams) : null;

  const updateRes = await query(
    `UPDATE institutions
     SET name = COALESCE($1, name),
         code = COALESCE($2, code),
         email = COALESCE($3, email),
         password_hash = $4,
         raw_password = $5,
         tagline = COALESCE($6, tagline),
         logo_badge = COALESCE($7, logo_badge),
         logo_url = COALESCE($8, logo_url),
         login_hero_image_url = COALESCE($9, login_hero_image_url),
         accent_color = COALESCE($10, accent_color),
         total_licenses = COALESCE($11, total_licenses),
         gstin = COALESCE($12, gstin),
         custom_price = COALESCE($13, custom_price),
         payment_status = COALESCE($14, payment_status),
         question_bank_access = $15,
         question_bank_exams = COALESCE($16::jsonb, question_bank_exams)
     WHERE id = $17
     RETURNING id, code AS "schoolId", name, email, raw_password AS "password", tagline, logo_badge AS "logoBadge", logo_url AS "logoUrl", COALESCE(login_hero_image_url, '') AS "loginHeroImageUrl", accent_color AS "accentColor", total_licenses AS "totalLicenses", gstin, custom_price AS "customPrice", payment_status AS "paymentStatus", COALESCE(question_bank_access, FALSE) AS "questionBankAccess", COALESCE(question_bank_exams, '["NEET","JEE"]'::jsonb) AS "questionBankExams"`,
    [
      name,
      schoolId ? schoolId.toUpperCase() : null,
      email ? email.toLowerCase() : null,
      pwHash,
      rawPw,
      tagline,
      logoBadge,
      finalLogoUrl !== undefined ? finalLogoUrl : null,
      finalLoginHeroUrl !== undefined ? finalLoginHeroUrl : null,
      accentColor,
      totalLicenses ? Number(totalLicenses) : null,
      gstin !== undefined ? gstin.trim().toUpperCase() : null,
      customPrice !== undefined ? Number(customPrice) : null,
      paymentStatus,
      nextQbAccess,
      nextQbExams ? JSON.stringify(nextQbExams) : null,
      id,
    ]
  );

  // Sync institution_admins email & password
  if (email || password) {
    await query(
      `UPDATE institution_admins
       SET email = COALESCE($1, email),
           password_hash = COALESCE($2, password_hash)
       WHERE institution_id = $3`,
      [email ? email.toLowerCase() : null, pwHash, id]
    ).catch(() => {});
  }

  res.json({
    success: true,
    institution: updateRes.rows[0],
    message: 'Partner School updated successfully.',
  });
});

export const updateInstitutionPaymentStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { paymentStatus } = req.body;

  if (!paymentStatus) {
    throw ApiError.badRequest('Payment status is required.');
  }

  const result = await query(
    `UPDATE institutions SET payment_status = $1 WHERE id = $2 RETURNING id, name, payment_status AS "paymentStatus"`,
    [paymentStatus, id]
  );

  if (result.rowCount === 0) {
    throw ApiError.notFound('Institution not found.');
  }

  res.json({
    success: true,
    institution: result.rows[0],
    message: `Payment status for "${result.rows[0].name}" updated to "${paymentStatus}".`,
  });
});

export const createSupportSession = asyncHandler(async (req, res) => {
  const institutionId = Number(req.body?.institutionId || req.body?.institution_id);
  const ticketId = String(req.body?.ticketId || req.body?.ticket_id || '').trim();
  const durationMinutes = Number(req.body?.durationMinutes || req.body?.duration_minutes || 30);
  const reason = req.body?.reason ? String(req.body.reason).trim() : null;

  if (!institutionId) throw ApiError.badRequest('institutionId is required.');
  if (!ticketId) throw ApiError.badRequest('Support ticketId is required.');

  const instRes = await query('SELECT id, name FROM institutions WHERE id = $1 LIMIT 1', [institutionId]);
  if (instRes.rowCount === 0) throw ApiError.notFound('Institution not found.');

  const session = await startSupportSession({
    institutionId,
    adminUserId: Number(req.user.id),
    adminEmail: req.user.email || null,
    ticketId,
    durationMinutes,
    reason,
  });

  res.status(201).json({
    success: true,
    session,
    institution: instRes.rows[0],
    message: `Support session started for ticket ${ticketId}.`,
  });
});

export const expireSupportSessionHandler = asyncHandler(async (req, res) => {
  const sessionId = Number(req.params.sessionId);
  if (!sessionId) throw ApiError.badRequest('Invalid sessionId.');

  const session = await expireSupportSession(sessionId, {
    adminUserId: Number(req.user.id),
    reason: req.body?.reason || 'Expired by Super Admin',
  });
  if (!session) throw ApiError.notFound('Support session not found.');

  res.json({
    success: true,
    session,
    message: `Support session expired. Audit retains ticket ${session.ticket_id}.`,
  });
});

export const getSupportSessionsAndAudit = asyncHandler(async (req, res) => {
  const institutionId = req.query.institutionId ? Number(req.query.institutionId) : null;
  const data = await listSupportSessionsAndAudit({ institutionId });
  res.json({ success: true, ...data });
});

export const readInstitutionViaSupportSession = asyncHandler(async (req, res) => {
  const sessionId = Number(req.params.sessionId);
  const institutionId = req.query.institutionId ? Number(req.query.institutionId) : null;
  const check = await validateAndAuditSupportRead({
    sessionId,
    institutionId,
    path: req.originalUrl,
  });

  if (!check.allowed) {
    return res.status(check.statusCode || 403).json({
      success: false,
      message: check.message,
      ticketId: check.ticketId,
    });
  }

  const instRes = await query(
    `SELECT id, code AS "schoolId", name, email, payment_status AS "paymentStatus", total_licenses AS "totalLicenses"
     FROM institutions WHERE id = $1 LIMIT 1`,
    [check.session.institution_id]
  );

  res.json({
    success: true,
    ticketId: check.ticketId,
    session: check.session,
    institution: instRes.rows[0] || null,
  });
});

export const recoverInstitutionOwnerHandler = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const newOwnerName = String(req.body?.newOwnerName || req.body?.name || '').trim();
  const newOwnerEmail = String(req.body?.newOwnerEmail || req.body?.email || '').trim().toLowerCase();
  const newOwnerPassword = String(req.body?.newOwnerPassword || req.body?.password || '').trim();

  if (!newOwnerName || !newOwnerEmail || !newOwnerPassword) {
    throw ApiError.badRequest('New owner name, email, and password are required.');
  }
  if (newOwnerPassword.length < 8) {
    throw ApiError.badRequest('New owner password must be at least 8 characters long.');
  }

  const outcome = await recoverInstitutionOwner({
    institutionId: Number(id),
    newOwnerName,
    newOwnerEmail,
    newOwnerPassword,
  });

  if (!outcome) {
    throw ApiError.notFound('Institution not found.');
  }

  res.json({
    success: true,
    ...outcome,
    message: `Ownership transferred to ${newOwnerEmail}. Former owner access revoked; ${outcome.preservedCounts.teachers} teacher IDs and ${outcome.preservedCounts.learners} learner IDs preserved.`,
  });
});

export const updateInstitutionRestriction = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const rawStatus = String(req.body?.restrictionStatus || req.body?.restriction_status || 'active').trim().toLowerCase();
  const allowedStatuses = ['active', 'scheduled', 'restricted'];
  if (!allowedStatuses.includes(rawStatus)) {
    throw ApiError.badRequest('restrictionStatus must be active, scheduled, or restricted.');
  }

  const rawScheduledAt = req.body?.restrictionScheduledAt ?? req.body?.restriction_scheduled_at ?? null;
  let scheduledAt = null;
  if (rawStatus === 'scheduled') {
    if (!rawScheduledAt) {
      throw ApiError.badRequest('restrictionScheduledAt is required when scheduling a restriction.');
    }
    const parsed = new Date(rawScheduledAt);
    if (Number.isNaN(parsed.getTime())) {
      throw ApiError.badRequest('Invalid restrictionScheduledAt date/time.');
    }
    scheduledAt = parsed.toISOString();
  } else if (rawStatus === 'restricted') {
    scheduledAt = rawScheduledAt ? new Date(rawScheduledAt).toISOString() : new Date().toISOString();
  }

  const reason = req.body?.restrictionReason !== undefined
    ? String(req.body.restrictionReason || '').trim()
    : (req.body?.restriction_reason !== undefined ? String(req.body.restriction_reason || '').trim() : null);

  const allowInProgress =
    req.body?.allowInProgressCompletion !== undefined
      ? Boolean(req.body.allowInProgressCompletion)
      : (req.body?.allow_in_progress_completion !== undefined ? Boolean(req.body.allow_in_progress_completion) : true);

  await ensureInstitutionRestrictionColumns();

  const updRes = await query(
    `UPDATE institutions
     SET restriction_status = $1,
         restriction_scheduled_at = $2,
         restriction_reason = $3,
         allow_in_progress_completion = $4
     WHERE id = $5
     RETURNING id, name,
               COALESCE(restriction_status, 'active') AS "restrictionStatus",
               restriction_scheduled_at AS "restrictionScheduledAt",
               COALESCE(restriction_reason, '') AS "restrictionReason",
               COALESCE(allow_in_progress_completion, TRUE) AS "allowInProgressCompletion"`,
    [rawStatus, scheduledAt, reason || null, allowInProgress, id]
  );

  if (updRes.rowCount === 0) {
    throw ApiError.notFound('Institution not found.');
  }

  res.json({
    success: true,
    institution: updRes.rows[0],
    message:
      rawStatus === 'active'
        ? 'Institution restriction cleared.'
        : rawStatus === 'scheduled'
          ? 'Institution restriction scheduled. In-progress exam answers will be preserved.'
          : 'Institution restriction activated.',
  });
});

export const updateInstitutionQuestionBankAccess = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { enabled, exams } = req.body;

  if (typeof enabled !== 'boolean') {
    throw ApiError.badRequest('enabled (boolean) is required.');
  }

  await ensureInstitutionQbColumns();

  const normalizedExams = normalizeQbExams(exams);
  const result = await query(
    `UPDATE institutions
     SET question_bank_access = $1,
         question_bank_exams = $2::jsonb
     WHERE id = $3
     RETURNING id, name,
               COALESCE(question_bank_access, FALSE) AS "questionBankAccess",
               COALESCE(question_bank_exams, '["NEET","JEE"]'::jsonb) AS "questionBankExams"`,
    [enabled, JSON.stringify(normalizedExams), id]
  );

  if (result.rowCount === 0) {
    throw ApiError.notFound('Institution not found.');
  }

  const inst = result.rows[0];
  await query(
    `INSERT INTO institution_notifications (institution_id, title, message, type)
     VALUES ($1, $2, $3, 'question_bank_access')`,
    [
      inst.id,
      enabled ? 'Question Bank Access Enabled' : 'Question Bank Access Updated',
      enabled
        ? `Platform Admin granted your institution access to the ${normalizedExams.join(' & ')} Question Bank to create and assign tests.`
        : 'Platform Admin disabled Question Bank test creation access for your institution.',
    ]
  ).catch(() => {});

  res.json({
    success: true,
    institution: inst,
    message: enabled
      ? `Question Bank access (${normalizedExams.join(', ')}) granted to "${inst.name}".`
      : `Question Bank access revoked for "${inst.name}".`,
  });
});

export const deleteInstitution = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await query('DELETE FROM institutions WHERE id = $1 RETURNING id, name', [id]);
  if (result.rowCount === 0) {
    throw ApiError.notFound('Institution not found.');
  }
  res.json({ success: true, message: `Partner School "${result.rows[0].name}" deleted successfully.` });
});

export const getB2bEnquiries = asyncHandler(async (_req, res) => {
  await ensureB2bEnquiriesConvertedColumn();

  const leadsRes = await query(
    `SELECT DISTINCT ON (be.id)
       be.id,
       COALESCE(be.reference_code, 'ENQ-2026-' || be.id) AS "referenceCode",
       be.institution_name AS "schoolName",
       be.contact_person AS "contactName",
       be.designation,
       be.email,
       be.mobile_number AS "phone",
       be.city,
       be.state,
       be.institution_type AS "institutionType",
       be.student_count AS "studentCount",
       be.target_exam AS "targetExam",
       be.interested_package AS "interestedPackage",
       be.message,
       CASE
         WHEN COALESCE(be.status, '') = 'Converted' OR be.converted_institution_id IS NOT NULL OR inst.id IS NOT NULL THEN 'Converted'
         ELSE COALESCE(be.status, 'New Request')
       END AS status,
       COALESCE(be.converted_institution_id, inst.id) AS "convertedInstitutionId",
       be.created_at AS "createdAt"
     FROM b2b_enquiries be
     LEFT JOIN institutions inst
       ON inst.id = be.converted_institution_id
       OR LOWER(inst.email) = LOWER(be.email)
     ORDER BY be.id DESC, inst.id ASC`
  );

  res.json({
    success: true,
    leads: leadsRes.rows,
  });
});

export const updateB2bEnquiryStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  if (!status) {
    throw ApiError.badRequest('Status is required.');
  }

  const result = await query(
    `UPDATE b2b_enquiries 
     SET status = $1 
     WHERE id = $2 
     RETURNING id, reference_code AS "referenceCode", institution_name AS "schoolName", status`,
    [status, id]
  );

  if (result.rowCount === 0) {
    throw ApiError.notFound('Demo request lead not found.');
  }

  res.json({
    success: true,
    lead: result.rows[0],
    message: `Lead status updated to "${status}".`,
  });
});

export const deleteB2bEnquiry = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await query('DELETE FROM b2b_enquiries WHERE id = $1 RETURNING id', [id]);
  if (result.rowCount === 0) {
    throw ApiError.notFound('Demo request lead not found.');
  }
  res.json({ success: true, message: 'Demo request lead deleted successfully.' });
});

// Follow-up Notes Endpoints
export const getB2bEnquiryNotes = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await query(
    `SELECT id, lead_id AS "leadId", author, note_text AS "text", created_at AS "createdAt"
     FROM b2b_lead_notes
     WHERE lead_id = $1
     ORDER BY id DESC`,
    [id]
  );
  res.json({ success: true, notes: result.rows });
});

export const createB2bEnquiryNote = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { noteText, author } = req.body;

  if (!noteText || !noteText.trim()) {
    throw ApiError.badRequest('Note text is required.');
  }

  const result = await query(
    `INSERT INTO b2b_lead_notes (lead_id, author, note_text)
     VALUES ($1, $2, $3)
     RETURNING id, lead_id AS "leadId", author, note_text AS "text", created_at AS "createdAt"`,
    [id, author || 'Master Admin', noteText.trim()]
  );

  res.status(201).json({ success: true, note: result.rows[0] });
});

// Package Management Endpoints
export const getTestPackages = asyncHandler(async (_req, res) => {
  // Ensure every admin-created test_series has a matching row in test_packages
  // so it can be assigned cleanly via institution_packages (FK to test_packages.id).
  await query(`
    INSERT INTO test_packages (package_name, description, price)
    SELECT 
      TRIM(ts.title) AS package_name,
      COALESCE(ts.description, TRIM(ts.title) || ' complete test series package.') AS description,
      COALESCE(ts.price, 1999.00) AS price
    FROM test_series ts
    WHERE NOT EXISTS (
      SELECT 1 FROM test_packages tp WHERE LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title))
    )
  `).catch((err) => console.error('[getTestPackages] Warning: could not sync test_series:', err));

  // Return ONLY the test series currently created by the admin in test_series
  // (excluding legacy/seeded default packages or deleted test series).
  const result = await query(
    `SELECT * FROM (
       SELECT DISTINCT ON (ts.id)
         tp.id,
         ts.id AS test_series_id,
         TRIM(ts.title) AS "package_name",
         TRIM(ts.title) AS "packageName",
         COALESCE(ts.description, tp.description) AS description,
         COALESCE(ts.price, tp.price) AS price,
         ts.exam_type,
         ts.is_active,
         ts.display_order,
         ts.created_at
       FROM test_series ts
       JOIN test_packages tp ON LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title))
       ORDER BY ts.id, tp.id ASC
     ) sub
     ORDER BY sub.display_order ASC, sub.created_at DESC`
  );

  res.json({ success: true, packages: result.rows });
});

export const getInstitutionPackages = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await query(
    `SELECT ip.id, ip.institution_id AS "institutionId", ip.package_id AS "packageId", ip.purchased_at AS "purchasedAt", ip.is_active AS "isActive",
            tp.package_name AS "packageName", tp.description, tp.price
     FROM institution_packages ip
     JOIN test_packages tp ON tp.id = ip.package_id
     WHERE ip.institution_id = $1
     ORDER BY ip.id DESC`,
    [id]
  );
  res.json({ success: true, packages: result.rows });
});

export const assignInstitutionPackage = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { packageId } = req.body;

  if (!packageId) {
    throw ApiError.badRequest('Package ID is required.');
  }

  const result = await query(
    `INSERT INTO institution_packages (institution_id, package_id, is_active)
     VALUES ($1, $2, TRUE)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [id, packageId]
  );

  // Fetch package details for notification
  const pkgRes = await query('SELECT package_name FROM test_packages WHERE id = $1', [packageId]);
  const packageName = pkgRes.rows[0]?.package_name || 'Test Package';

  // 1. Create notification for Institution Admin
  await query(
    `INSERT INTO institution_notifications (institution_id, title, message, type, target_type, target_id)
     VALUES ($1, $2, $3, 'package_assignment', 'package', $4)`,
    [
      id,
      'New Test Package Assigned',
      `Admin assigned test package "${packageName}" to your institution. You can now distribute tests to your batches and students.`,
      packageId,
    ]
  ).catch((err) => console.error('Failed to create institution notification:', err));

  // 2. Notify all candidate students belonging to this institution
  const studentsRes = await query('SELECT id FROM users WHERE institution_id = $1 AND role = $2', [id, 'candidate']);
  for (const s of studentsRes.rows) {
    await query(
      `INSERT INTO notifications (user_id, title, body, type)
       VALUES ($1, $2, $3, 'test_series')`,
      [
        s.id,
        'New Test Package Unlocked',
        `Your institution has unlocked access to "${packageName}". Check your available tests!`,
      ]
    ).catch(() => {});
  }

  res.status(201).json({ success: true, message: 'Package assigned to partner school successfully.' });
});

export const removeInstitutionPackage = asyncHandler(async (req, res) => {
  const { id, packageId } = req.params;
  await query('DELETE FROM institution_packages WHERE institution_id = $1 AND package_id = $2', [id, packageId]);

  // Clean up corresponding institutional/batch series assignments and non-paid enrollments
  const seriesRes = await query(
    `SELECT ts.id AS series_id
     FROM test_packages tp
     JOIN test_series ts ON LOWER(TRIM(ts.title)) = LOWER(TRIM(tp.package_name))
     WHERE tp.id = $1
     LIMIT 1`,
    [packageId]
  ).catch(() => ({ rows: [] }));

  const matchedSeriesId = seriesRes.rows[0]?.series_id;
  if (matchedSeriesId) {
    await query(
      `DELETE FROM test_series_assignments
       WHERE test_series_id = $1
         AND (
           (assigned_to_type = 'institution' AND assigned_to_id = $2)
           OR (assigned_to_type = 'batch' AND assigned_to_id IN (SELECT id FROM batches WHERE institution_id = $2))
           OR (assigned_to_type IN ('student', 'individual') AND assigned_to_id IN (SELECT id FROM users WHERE institution_id = $2))
         )`,
      [matchedSeriesId, id]
    ).catch(() => {});

    await query(
      `DELETE FROM student_enrollments se
       USING users u
       WHERE se.user_id = u.id
         AND u.institution_id = $1
         AND se.test_series_id = $2
         AND se.payment_id IS NULL
         AND se.assignment_type IN ('admin_institution', 'admin_batch', 'institution_institution', 'institution_batch', 'institution_student')`,
      [id, matchedSeriesId]
    ).catch(() => {});
  }

  res.json({ success: true, message: 'Package association removed successfully.' });
});

// Invoice Management Endpoints
export const createInstitutionInvoice = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { invoiceNumber, packageName, pricePerStudent, licenseQuantity, subtotal, gstAmount, totalAmount, paymentStatus } = req.body;

  const invNum = invoiceNumber || `EDV-B2B-2026-${Math.floor(1000 + Math.random() * 9000)}`;

  const result = await query(
    `INSERT INTO institution_invoices (
       institution_id, invoice_number, package_name, price_per_student, license_quantity, subtotal, gst_amount, total_amount, payment_status, pdf_url
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING *`,
    [
      id,
      invNum,
      packageName || 'NEET-UG 2027 AIETS One-Year Complete Package',
      Number(pricePerStudent) || 1999,
      Number(licenseQuantity) || 200,
      Number(subtotal) || 399800,
      Number(gstAmount) || 71964,
      Number(totalAmount) || 471764,
      paymentStatus || 'Paid',
      `/invoices/${invNum}.pdf`,
    ]
  );

  res.status(201).json({
    success: true,
    invoice: result.rows[0],
    message: `Tax Invoice ${invNum} generated and recorded in system database successfully.`,
  });
});

export const getInstitutionInvoices = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await query('SELECT * FROM institution_invoices WHERE institution_id = $1 ORDER BY id DESC', [id]);
  res.json({ success: true, invoices: result.rows });
});

// Student Allocation Endpoint
export const assignStudentInstitution = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { institutionId, batchId } = req.body;

  const instId = institutionId ? Number(institutionId) : null;
  const bId = batchId ? Number(batchId) : null;

  await query('UPDATE users SET institution_id = $1, batch_id = $2 WHERE id = $3 AND role = $4', [instId, bId, id, 'candidate']);
  await query('UPDATE student_profiles SET institution_id = $1 WHERE user_id = $2', [instId, id]).catch(() => {});

  res.json({ success: true, message: 'Student institution allocation updated successfully.' });
});

// Admin Discussion Hub & Moderation Controllers
export const listAdminForumTopics = asyncHandler(async (req, res) => {
  const { filter = 'all', q = '', testSeriesId, examType } = req.query;

  let whereClauses = [];
  let params = [];

  if (q && q.trim()) {
    params.push(`%${q.trim().toLowerCase()}%`);
    whereClauses.push(`(LOWER(ft.title) LIKE $${params.length} OR LOWER(ft.body) LIKE $${params.length} OR LOWER(u.name) LIKE $${params.length})`);
  }

  if (testSeriesId && testSeriesId !== 'all') {
    params.push(parseInt(testSeriesId, 10));
    whereClauses.push(`ft.test_series_id = $${params.length}`);
  }

  if (examType && examType !== 'all') {
    params.push(examType.trim());
    whereClauses.push(`LOWER(COALESCE(ft.exam_type, '')) = LOWER($${params.length})`);
  }

  if (filter === 'unanswered') {
    whereClauses.push(`(SELECT COUNT(*) FROM forum_replies fr JOIN users u2 ON u2.id = fr.user_id WHERE fr.topic_id = ft.id AND u2.role = 'admin') = 0`);
  } else if (filter === 'answered') {
    whereClauses.push(`(SELECT COUNT(*) FROM forum_replies fr JOIN users u2 ON u2.id = fr.user_id WHERE fr.topic_id = ft.id AND u2.role = 'admin') > 0`);
  } else if (filter === 'locked') {
    whereClauses.push(`ft.is_locked = TRUE`);
  }

  const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';

  const topicsRes = await query(
    `SELECT ft.*, 
            ts.title AS test_series_title,
            ts.slug AS test_series_slug,
            u.name AS author_name, 
            u.email AS author_email, 
            u.role AS author_role,
            COUNT(fr.id)::int AS reply_count,
            COUNT(CASE WHEN u_reply.role = 'admin' OR u_reply.role = 'faculty' THEN 1 END)::int AS faculty_reply_count
     FROM forum_topics ft 
     JOIN users u ON u.id = ft.user_id
     LEFT JOIN test_series ts ON ts.id = ft.test_series_id
     LEFT JOIN forum_replies fr ON fr.topic_id = ft.id
     LEFT JOIN users u_reply ON u_reply.id = fr.user_id
     ${whereSql}
     GROUP BY ft.id, ts.title, ts.slug, u.name, u.email, u.role 
     ORDER BY ft.created_at DESC 
     LIMIT 100`,
    params
  );

  // Compute overall stats metrics for Admin header
  const statsRes = await query(
    `SELECT 
        COUNT(ft.id)::int AS total_topics,
        COUNT(CASE WHEN (SELECT COUNT(*) FROM forum_replies fr JOIN users u2 ON u2.id = fr.user_id WHERE fr.topic_id = ft.id AND u2.role = 'admin') = 0 THEN 1 END)::int AS unanswered_count,
        COUNT(CASE WHEN (SELECT COUNT(*) FROM forum_replies fr JOIN users u2 ON u2.id = fr.user_id WHERE fr.topic_id = ft.id AND u2.role = 'admin') > 0 THEN 1 END)::int AS faculty_answered_count,
        COUNT(CASE WHEN ft.is_locked = TRUE THEN 1 END)::int AS locked_count
     FROM forum_topics ft`
  );

  res.json({
    success: true,
    topics: topicsRes.rows,
    stats: statsRes.rows[0] || { total_topics: 0, unanswered_count: 0, faculty_answered_count: 0, locked_count: 0 }
  });
});

export const getAdminForumTopic = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const topic = await query(
    `SELECT ft.*, 
            ts.title AS test_series_title,
            ts.slug AS test_series_slug,
            u.name AS author_name, 
            u.email AS author_email, 
            u.role AS author_role 
     FROM forum_topics ft 
     JOIN users u ON u.id = ft.user_id 
     LEFT JOIN test_series ts ON ts.id = ft.test_series_id
     WHERE ft.id = $1`,
    [id]
  );
  if (!topic.rowCount) throw ApiError.notFound('Topic not found');

  const replies = await query(
    `SELECT fr.*, u.name AS author_name, u.email AS author_email, u.role AS author_role 
     FROM forum_replies fr 
     JOIN users u ON u.id = fr.user_id
     WHERE fr.topic_id = $1 
     ORDER BY fr.created_at ASC`,
    [id]
  );

  res.json({ success: true, topic: topic.rows[0], replies: replies.rows });
});

export const lockAdminForumTopic = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const topic = await query('SELECT id, is_locked FROM forum_topics WHERE id = $1', [id]);
  if (!topic.rowCount) throw ApiError.notFound('Topic not found');

  const newLockStatus = !topic.rows[0].is_locked;
  await query('UPDATE forum_topics SET is_locked = $1 WHERE id = $2', [newLockStatus, id]);

  res.json({
    success: true,
    is_locked: newLockStatus,
    message: newLockStatus ? 'Discussion thread locked.' : 'Discussion thread unlocked.'
  });
});

export const deleteAdminForumTopic = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const topic = await query('DELETE FROM forum_topics WHERE id = $1 RETURNING id', [id]);
  if (!topic.rowCount) throw ApiError.notFound('Topic not found');

  res.json({ success: true, message: 'Question topic deleted successfully.' });
});

export const deleteAdminForumReply = asyncHandler(async (req, res) => {
  const { replyId } = req.params;
  const reply = await query('DELETE FROM forum_replies WHERE id = $1 RETURNING id, topic_id', [replyId]);
  if (!reply.rowCount) throw ApiError.notFound('Reply not found');

  res.json({ success: true, message: 'Reply deleted successfully.', topicId: reply.rows[0].topic_id });
});

/**
 * POST /api/admin/attempts/:id/reset
 * Resets a student's attempt (for accidental submissions, network drops, etc.) and allows a retake.
 */
export const resetAttempt = asyncHandler(async (req, res) => {
  const { id } = req.params;

  let attempt = null;
  let isTestAttempt = false;

  const attRes = await query('SELECT * FROM attempts WHERE id = $1', [id]);
  if (attRes.rowCount > 0) {
    attempt = attRes.rows[0];
  } else {
    const testAttRes = await query('SELECT * FROM test_attempts WHERE id = $1', [id]);
    if (testAttRes.rowCount > 0) {
      attempt = testAttRes.rows[0];
      isTestAttempt = true;
    }
  }

  if (!attempt) throw ApiError.notFound('Attempt not found');

  const assessmentId = isTestAttempt ? attempt.test_id : attempt.assessment_id;
  const candidateId = isTestAttempt ? attempt.student_id : attempt.candidate_id;

  if (isTestAttempt) {
    await query('DELETE FROM test_attempts WHERE id = $1', [id]);
  } else {
    await query('DELETE FROM attempts WHERE id = $1', [id]);
  }

  // Also reset associated candidate_invites if any
  const userRes = await query('SELECT email FROM users WHERE id = $1', [candidateId]);
  const candidateEmail = userRes.rows[0]?.email;
  if (candidateEmail) {
    await query(
      `UPDATE candidate_invites
       SET status = 'pending',
           completed_at = NULL,
           accessed_at = NULL,
           invited_at = NOW()
       WHERE assessment_id = $1 AND LOWER(candidate_email) = LOWER($2)`,
      [assessmentId, candidateEmail]
    );
  }

  res.json({
    success: true,
    message: 'Attempt has been reset successfully. The candidate can now retake this assessment.',
  });
});


