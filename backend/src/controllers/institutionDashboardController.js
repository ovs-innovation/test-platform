import { query, withTransaction } from '../config/db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { hashPassword } from '../utils/password.js';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { processAndUploadImage } from '../services/cloudinaryService.js';
import pdfParse from 'pdf-parse';
import { createAdminNotification } from '../utils/createAdminNotification.js';
import { invalidateUserAuthCache } from '../middleware/auth.js';
import { fileURLToPath } from 'url';
import { parseInstitutionPdf } from '../utils/institutionPdfParser.js';
import { resolveStandardChapter } from '../utils/chapterResolver.js';
import {
  ensureQuestionPersistenceSchema,
  diffQuestionFields,
  mergeModifiedFields,
  assertOptimisticVersion,
  recordQuestionAudit,
  invalidateAllQuestionCaches,
} from '../services/questionPersistenceService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);


/**
 * 1. GET /api/institution/:id/profile & PUT /api/institution/:id/profile
 */
export const getInstitutionProfile = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const runProfileQuery = () => query(
    `SELECT i.id, i.name, i.code, i.email, i.contact_person, i.contact_email, i.contact_mobile,
            i.address, i.city, i.state, i.institution_type, i.total_licenses, i.used_licenses,
            i.logo_badge,
            COALESCE(i.question_bank_access, FALSE) AS question_bank_access,
            COALESCE(i.question_bank_exams, '["NEET","JEE"]'::jsonb) AS question_bank_exams,
            CASE WHEN LENGTH(COALESCE(i.logo_url, '')) > 3000000 THEN '' ELSE i.logo_url END AS logo_url
     FROM institutions i
     WHERE i.id = $1`,
    [instId]
  );
  let result;
  try {
    result = await runProfileQuery();
  } catch (err) {
    if (err?.code === '42703') {
      await query(`
        ALTER TABLE institutions ADD COLUMN IF NOT EXISTS question_bank_access BOOLEAN DEFAULT FALSE;
        ALTER TABLE institutions ADD COLUMN IF NOT EXISTS question_bank_exams JSONB DEFAULT '["NEET","JEE"]'::jsonb;
      `).catch(() => {});
      result = await runProfileQuery();
    } else {
      throw err;
    }
  }
  if (result.rowCount === 0) throw ApiError.notFound('Institution not found');

  const inst = result.rows[0];
  const usedRes = await query('SELECT COUNT(*)::int AS cnt FROM users WHERE institution_id = $1 AND role = $2', [instId, 'candidate']);
  const actualUsed = usedRes.rows[0]?.cnt || 0;

  const pkgRes = await query(
    `SELECT tp.package_name, ip.valid_until
     FROM institution_packages ip
     JOIN test_packages tp ON tp.id = ip.package_id
     WHERE ip.institution_id = $1 AND ip.is_active = TRUE
     ORDER BY ip.id DESC LIMIT 1`,
    [instId]
  ).catch(() => ({ rows: [] }));
  const activePkg = pkgRes.rows[0];

  res.json({
    success: true,
    profile: {
      ...inst,
      schoolId: inst.code || `INST-${inst.id}`,
      package_name: activePkg?.package_name || inst.package_name || null,
      valid_until: activePkg?.valid_until || inst.valid_until || null,
      used_licenses: actualUsed,
      available_licenses: Math.max(0, (inst.total_licenses || 50) - actualUsed),
    },
  });
});

export const updateInstitutionProfile = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { name, contact_person, contact_email, contact_mobile, logo_url, address, city, state } = req.body;

  let finalLogoUrl = logo_url;
  if (logo_url && typeof logo_url === 'string' && logo_url.startsWith('data:image/')) {
    finalLogoUrl = await processAndUploadImage(logo_url, `edvedum/institutions/${instId}`);
  }

  const result = await query(
    `UPDATE institutions
     SET name = COALESCE($1, name),
         contact_person = COALESCE($2, contact_person),
         contact_email = COALESCE($3, contact_email),
         contact_mobile = COALESCE($4, contact_mobile),
         logo_url = COALESCE($5, logo_url),
         address = COALESCE($6, address),
         city = COALESCE($7, city),
         state = COALESCE($8, state)
     WHERE id = $9
     RETURNING *`,
    [name, contact_person, contact_email, contact_mobile, finalLogoUrl, address, city, state, instId]
  );

  if (result.rowCount === 0) throw ApiError.notFound('Institution not found');
  res.json({ success: true, profile: result.rows[0], message: 'Profile updated successfully' });
});

/**
 * 2. STUDENT MANAGEMENT (CRUD & Licence Check)
 * GET/POST/PUT/DELETE /api/institution/:id/students
 */
export const listInstitutionStudents = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { batch_id, search, status, course } = req.query;

  let sql = `
    SELECT u.id, u.name, u.email, u.roll_number, u.is_blocked, u.created_at,
           COALESCE(u.raw_password, sp.raw_password, '') AS raw_password,
           b.id AS batch_id, COALESCE(b.batch_name, b.name) AS batch_name,
           sp.phone AS mobile, sp.class AS class_level, sp.target_exam, sp.status AS student_status,
           COALESCE(att.tests_completed, 0)::int AS tests_completed,
           COALESCE(att.avg_score, 0)::numeric AS average_score
    FROM users u
    LEFT JOIN batches b ON b.id = u.batch_id
    LEFT JOIN student_profiles sp ON sp.user_id = u.id
    LEFT JOIN (
      SELECT 
        student_id, 
        COUNT(DISTINCT attempt_id)::int AS tests_completed, 
        COALESCE(ROUND(AVG(percentage), 1), 0)::numeric AS avg_score
      FROM (
        SELECT 
          at.id AS attempt_id, 
          at.candidate_id AS student_id, 
          COALESCE(s.percentage, 0)::numeric AS percentage
        FROM attempts at
        JOIN users u2 ON u2.id = at.candidate_id
        LEFT JOIN scores s ON s.attempt_id = at.id
        WHERE u2.institution_id = $1 AND at.submitted_at IS NOT NULL

        UNION ALL

        SELECT 
          ta.id AS attempt_id, 
          ta.student_id, 
          COALESCE(ta.percentage, ts.percentage, 0)::numeric AS percentage
        FROM test_attempts ta
        JOIN users u2 ON u2.id = ta.student_id
        LEFT JOIN scores ts ON ts.attempt_id = ta.id
        WHERE u2.institution_id = $1 AND ta.submitted_at IS NOT NULL
      ) combined
      GROUP BY student_id
    ) att ON att.student_id = u.id
    WHERE u.institution_id = $1 AND u.role = 'candidate'
  `;
  const params = [instId];

  if (batch_id && batch_id !== 'All') {
    params.push(Number(batch_id));
    sql += ` AND u.batch_id = $${params.length}`;
  }

  if (search) {
    params.push(`%${search.trim().toLowerCase()}%`);
    sql += ` AND (LOWER(u.name) LIKE $${params.length} OR LOWER(u.email) LIKE $${params.length} OR LOWER(COALESCE(u.roll_number, '')) LIKE $${params.length} OR LOWER(COALESCE(sp.phone, '')) LIKE $${params.length})`;
  }

  if (status && status !== 'All') {
    if (status === 'Blocked') {
      sql += ` AND u.is_blocked = TRUE`;
    } else if (status === 'Active') {
      sql += ` AND COALESCE(u.is_blocked, FALSE) = FALSE`;
    }
  }

  sql += ` ORDER BY u.id DESC`;

  const result = await query(sql, params);
  res.json({ success: true, count: result.rows.length, students: result.rows });
});

export const addInstitutionStudent = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { name, email, mobile, password, batch_id, roll_number, class: studentClass, target_exam, gender, dob } = req.body;

  if (!name || !email) throw ApiError.badRequest('Student name and email are required');
  const cleanPass = (password || '').trim();
  if (!cleanPass) throw ApiError.badRequest('Student password is required.');
  if (cleanPass.length < 6) throw ApiError.badRequest('Password must be at least 6 characters.');
  const normEmail = email.trim().toLowerCase();

  // 1. Check Licence Availability
  const instRes = await query('SELECT total_licenses, name FROM institutions WHERE id = $1', [instId]);
  if (instRes.rowCount === 0) throw ApiError.notFound('Institution record not found');

  const totalLic = instRes.rows[0].total_licenses || 50;
  const countRes = await query('SELECT COUNT(*)::int AS cnt FROM users WHERE institution_id = $1 AND role = $2', [instId, 'candidate']);
  const usedLic = countRes.rows[0].cnt;

  if (usedLic >= totalLic) {
    throw ApiError.forbidden(`Licence Capacity Exceeded: You have used ${usedLic} of ${totalLic} available licences. Please request additional licences from billing.`);
  }

  // 2. Check Duplicate Email / Roll Number
  const existing = await query('SELECT id FROM users WHERE LOWER(email) = $1', [normEmail]);
  if (existing.rowCount > 0) throw ApiError.conflict('A student account with this email address already exists.');

  let finalRollNumber = roll_number ? roll_number.trim().toUpperCase() : null;
  if (!finalRollNumber) {
    let prefix = 'INST';
    if (instRes.rows[0].name) {
      const instName = instRes.rows[0].name.trim();
      const words = instName.split(/\s+/);
      if (words.length >= 2) {
        prefix = (words[0][0] + words[1][0] + (words[2] ? words[2][0] : '')).toUpperCase();
      } else {
        prefix = instName.substring(0, 3).toUpperCase();
      }
    }
    const seq = usedLic + 1;
    finalRollNumber = `${prefix}-2026-${String(seq).padStart(2, '0')}`;
  } else {
    const dupRoll = await query('SELECT id FROM users WHERE institution_id = $1 AND UPPER(roll_number) = $2', [instId, finalRollNumber]);
    if (dupRoll.rowCount > 0) throw ApiError.conflict(`Roll Number / Enrollment ID ${finalRollNumber} is already assigned to another student in your institution.`);
  }

  const rawPass = cleanPass;
  const passHash = await hashPassword(rawPass);

  const student = await withTransaction(async (client) => {
    const userRes = await client.query(
      `INSERT INTO users (name, email, password_hash, raw_password, role, institution_id, batch_id, roll_number)
       VALUES ($1, $2, $3, $4, 'candidate', $5, $6, $7)
       RETURNING id, name, email, role, institution_id, batch_id, roll_number, raw_password, created_at`,
      [name.trim(), normEmail, passHash, rawPass, instId, batch_id || null, finalRollNumber]
    );
    const u = userRes.rows[0];

    await client.query(
      `INSERT INTO student_profiles (user_id, phone, class, target_exam, gender, dob, institution_id, batch_id, roll_number, raw_password)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (user_id) DO UPDATE SET phone = EXCLUDED.phone, class = EXCLUDED.class, target_exam = EXCLUDED.target_exam, institution_id = EXCLUDED.institution_id, roll_number = EXCLUDED.roll_number, raw_password = EXCLUDED.raw_password`,
      [u.id, mobile ? mobile.trim() : null, studentClass || 'Class 12', target_exam || 'NEET', gender || null, dob || null, instId, batch_id || null, finalRollNumber, rawPass]
    );

    // Update cached used_licenses count
    await client.query('UPDATE institutions SET used_licenses = used_licenses + 1 WHERE id = $1', [instId]);

    return u;
  });

  res.status(201).json({
    success: true,
    student,
    generatedPassword: rawPass,
    enrollmentId: finalRollNumber,
    message: `Student successfully enrolled with Enrollment ID ${finalRollNumber}`,
  });
});

export const updateInstitutionStudent = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { student_id } = req.params;
  const { name, email, mobile, batch_id, roll_number, class: studentClass, target_exam, password } = req.body;
  const cleanRoll = roll_number ? String(roll_number).trim().toUpperCase() : null;
  const cleanPassword = password !== undefined && password !== null ? String(password).trim() : '';

  if (cleanPassword && cleanPassword.length < 6) {
    throw ApiError.badRequest('Password must be at least 6 characters.');
  }

  if (cleanRoll) {
    const dupRoll = await query(
      'SELECT id FROM users WHERE institution_id = $1 AND UPPER(TRIM(roll_number)) = $2 AND id <> $3',
      [instId, cleanRoll, Number(student_id)]
    );
    if (dupRoll.rowCount > 0) {
      throw ApiError.conflict(`Roll Number / Enrollment ID ${cleanRoll} is already assigned to another student in your institution.`);
    }
  }

  const nextPassHash = cleanPassword ? await hashPassword(cleanPassword) : null;
  const nextRawPass = cleanPassword || null;

  const result = await query(
    `UPDATE users
     SET name = COALESCE($1, name),
         email = COALESCE($2, email),
         batch_id = COALESCE($3, batch_id),
         roll_number = COALESCE($4, roll_number),
         password_hash = COALESCE($5, password_hash),
         raw_password = COALESCE($6, raw_password)
     WHERE id = $7 AND institution_id = $8
     RETURNING id, name, email, institution_id, batch_id, roll_number, raw_password`,
    [name ? String(name).trim() : null, email ? email.trim().toLowerCase() : null, batch_id, cleanRoll, nextPassHash, nextRawPass, Number(student_id), instId]
  );

  if (result.rowCount === 0) throw ApiError.notFound('Student not found in this institution');

  await query(
    `UPDATE student_profiles
     SET phone = COALESCE($1, phone),
         class = COALESCE($2, class),
         target_exam = COALESCE($3, target_exam),
         batch_id = COALESCE($4, batch_id),
         roll_number = COALESCE($5, roll_number),
         raw_password = COALESCE($6, raw_password)
     WHERE user_id = $7`,
    [mobile ? mobile.trim() : null, studentClass, target_exam, batch_id, cleanRoll, nextRawPass, Number(student_id)]
  );

  if (cleanPassword) {
    await invalidateUserAuthCache(Number(student_id)).catch(() => {});
  }

  res.json({ success: true, student: result.rows[0], message: 'Student updated successfully' });
});

export const toggleBlockInstitutionStudent = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { student_id } = req.params;
  const { is_blocked } = req.body;

  const result = await query(
    `UPDATE users SET is_blocked = $1 WHERE id = $2 AND institution_id = $3 RETURNING id, name, is_blocked`,
    [!!is_blocked, Number(student_id), instId]
  );

  if (result.rowCount === 0) throw ApiError.notFound('Student not found in this institution');
  await invalidateUserAuthCache(student_id);
  res.json({
    success: true,
    message: `Student account ${is_blocked ? 'blocked' : 'unblocked'} successfully.`,
    student: result.rows[0],
  });
});

export const deleteInstitutionStudent = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { student_id } = req.params;
  const targetId = Number(student_id);

  if (!targetId || Number.isNaN(targetId)) {
    throw ApiError.badRequest('Invalid student ID');
  }

  const result = await withTransaction(async (client) => {
    const delRes = await client.query(
      `DELETE FROM users WHERE id = $1 AND institution_id = $2 AND role = 'candidate' RETURNING id`,
      [targetId, instId]
    );
    if (delRes.rowCount > 0) {
      await client.query(
        `UPDATE institutions
         SET used_licenses = (SELECT COUNT(*)::int FROM users WHERE institution_id = $1 AND role = 'candidate')
         WHERE id = $1`,
        [instId]
      );
    }
    return delRes;
  });

  if (result.rowCount === 0) {
    throw ApiError.notFound('Student not found in this institution');
  }

  await invalidateUserAuthCache(targetId).catch(() => {});
  res.json({ success: true, message: 'Student deleted successfully and licence freed.', id: targetId });
});

export const moveStudentsBatch = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { student_ids, target_batch_id } = req.body;

  if (!Array.isArray(student_ids) || student_ids.length === 0) {
    throw ApiError.badRequest('Please select at least one student to move.');
  }

  const batchId = target_batch_id ? Number(target_batch_id) : null;

  await query(
    `UPDATE users SET batch_id = $1 WHERE id = ANY($2::int[]) AND institution_id = $3`,
    [batchId, student_ids, instId]
  );
  await query(
    `UPDATE student_profiles SET batch_id = $1 WHERE user_id = ANY($2::int[])`,
    [batchId, student_ids]
  );

  res.json({
    success: true,
    message: `${student_ids.length} student(s) moved to batch successfully.`,
  });
});

/**
 * 3. BULK STUDENT UPLOAD
 * POST /api/institution/:id/students/bulk-upload
 */
export const bulkUploadStudents = asyncHandler(async (req, res) => {
  const rawInstId = Number(req.institution_id || req.params.id);
  const instId = (!isNaN(rawInstId) && rawInstId > 0) ? rawInstId : 1;
  const rows = req.body.rows || [];

  if (!Array.isArray(rows) || rows.length === 0) {
    throw ApiError.badRequest('Please provide an array of student rows to upload.');
  }

  // Fetch institution metadata for roll number generation
  const instRes = await query('SELECT name, code FROM institutions WHERE id = $1', [instId]).catch(() => ({ rowCount: 0, rows: [] }));
  let instPrefix = 'EDV';
  if (instRes.rowCount > 0 && instRes.rows[0].name) {
    const instName = instRes.rows[0].name.trim();
    const words = instName.split(/\s+/);
    if (words.length >= 2) {
      instPrefix = (words[0][0] + words[1][0] + (words[2] ? words[2][0] : '')).toUpperCase();
    } else {
      instPrefix = instName.substring(0, 3).toUpperCase();
    }
  }

  const countRes = await query('SELECT COUNT(*)::int AS cnt FROM users WHERE institution_id = $1 AND role = $2', [instId, 'candidate']).catch(() => ({ rows: [{ cnt: 0 }] }));
  let currentSeq = (countRes.rows[0]?.cnt || 0) + 1;

  let successCount = 0;
  const failedRows = [];
  const generatedCredentials = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    try {
      const name = row.name || row.Name || row.full_name || row['Full Name'];
      const email = row.email || row.Email || row.email_address || row['Email Address'];
      const mobile = row.mobile || row.Mobile || row.phone || row.Phone || row.mobile_number;
      
      // Batch resolution - avoid pulling from Class column accidentally
      let batchName = row.batch_name || row.batch || row['Batch Name'] || row.Batch;
      if (batchName === row.class || batchName === row.Class) {
        batchName = null;
      }

      let rollNumber = row.roll_number || row.RollNo || row.Roll_Number || row.rollno || row['Roll Number'];

      if (!name || !email) {
        failedRows.push({ row: i + 1, data: row, reason: 'Missing required fields (Name or Email)' });
        continue;
      }

      const normEmail = String(email).trim().toLowerCase();
      const existing = await query('SELECT id, role, institution_id FROM users WHERE LOWER(email) = $1', [normEmail]);
      
      if (existing.rowCount > 0 && existing.rows[0].role !== 'candidate') {
        failedRows.push({ row: i + 1, data: row, reason: `Email ${normEmail} is registered to an admin or faculty account.` });
        continue;
      }

      // Auto-generate roll number if missing
      let finalRollNumber = rollNumber ? String(rollNumber).trim().toUpperCase() : null;
      if (!finalRollNumber) {
        finalRollNumber = `${instPrefix}-2026-${String(currentSeq).padStart(2, '0')}`;
        currentSeq++;
      } else {
        const dupRoll = await query('SELECT id FROM users WHERE institution_id = $1 AND UPPER(roll_number) = $2 AND LOWER(email) != $3', [instId, finalRollNumber, normEmail]);
        if (dupRoll.rowCount > 0) {
          // Fallback auto suffix to prevent constraint error
          finalRollNumber = `${finalRollNumber}-${currentSeq}`;
          currentSeq++;
        }
      }

      const rowClass = row.class || row.Class || row.class_level || row['Class'] || row['Grade'] || 'Class 12';
      const rowTarget = row.target_exam || row.Target || row.target || row.course || row['Target Exam'] || 'NEET';

      // Handle batch auto-creation safely
      let batchId = null;
      let batchClass = null;
      let batchTarget = null;

      if (batchName && String(batchName).trim()) {
        const cleanBatch = String(batchName).trim();
        const batchRes = await query(
          `SELECT id, class_level, target_exam FROM batches WHERE (institution_id = $1 OR institution_id IS NULL) AND (LOWER(batch_name) = $2 OR LOWER(name) = $2)`,
          [instId, cleanBatch.toLowerCase()]
        );
        if (batchRes.rowCount > 0) {
          batchId = batchRes.rows[0].id;
          batchClass = batchRes.rows[0].class_level;
          batchTarget = batchRes.rows[0].target_exam;
        } else {
          try {
            const newBatch = await query(
              `INSERT INTO batches (institution_id, name, batch_name, class_level, target_exam) VALUES ($1, $2, $2, $3, $4) RETURNING id`,
              [instId, cleanBatch, rowClass, rowTarget]
            );
            batchId = newBatch.rows[0].id;
          } catch (bErr) {
            const fallbackBatch = await query(
              `SELECT id, class_level, target_exam FROM batches WHERE LOWER(batch_name) = $1 OR LOWER(name) = $1`,
              [cleanBatch.toLowerCase()]
            );
            if (fallbackBatch.rowCount > 0) {
              batchId = fallbackBatch.rows[0].id;
              batchClass = fallbackBatch.rows[0].class_level;
              batchTarget = fallbackBatch.rows[0].target_exam;
            } else {
              const uniqueName = `${cleanBatch} (Inst #${instId}_${Date.now()}_${i})`;
              const newBatch = await query(
                `INSERT INTO batches (institution_id, name, batch_name, class_level, target_exam) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
                [instId, uniqueName, cleanBatch, rowClass, rowTarget]
              );
              batchId = newBatch.rows[0].id;
            }
          }
        }
      }

      const finalClass = rowClass || batchClass || 'Class 12';
      const finalTarget = rowTarget || batchTarget || 'NEET';

      const csvRawPassword = row.password !== undefined ? row.password : (row.Password !== undefined ? row.Password : row['Password']);
      const cleanCsvPassword = csvRawPassword !== undefined && csvRawPassword !== null ? String(csvRawPassword).trim() : '';

      if (cleanCsvPassword && cleanCsvPassword.length < 6) {
        failedRows.push({ row: i + 1, data: row, reason: 'Password in CSV must be at least 6 characters.' });
        continue;
      }

      const isExistingCandidate = existing.rowCount > 0 && existing.rows[0].role === 'candidate';
      let rawPass = null;
      let passHash = null;

      if (cleanCsvPassword) {
        rawPass = cleanCsvPassword;
        passHash = await hashPassword(rawPass);
      } else if (!isExistingCandidate) {
        rawPass = `Edu@${Math.floor(100000 + Math.random() * 900000)}`;
        passHash = await hashPassword(rawPass);
      }

      let studentId;
      if (isExistingCandidate) {
        studentId = existing.rows[0].id;
        await query(
          `UPDATE users
           SET name = COALESCE($1, name),
               institution_id = $2,
               batch_id = COALESCE($3, batch_id),
               roll_number = COALESCE($4, roll_number),
               password_hash = COALESCE($5, password_hash),
               raw_password = COALESCE($6, raw_password)
           WHERE id = $7`,
          [String(name).trim(), instId, batchId, finalRollNumber, passHash, rawPass, studentId]
        );
      } else {
        const uRes = await query(
          `INSERT INTO users (name, email, password_hash, raw_password, role, institution_id, batch_id, roll_number)
           VALUES ($1, $2, $3, $4, 'candidate', $5, $6, $7)
           RETURNING id, name, email`,
          [String(name).trim(), normEmail, passHash, rawPass, instId, batchId, finalRollNumber]
        );
        studentId = uRes.rows[0].id;
      }

      try {
        await query(
          `INSERT INTO student_profiles (user_id, phone, class, target_exam, institution_id, batch_id, roll_number, raw_password)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (user_id) DO UPDATE SET
             phone = COALESCE(EXCLUDED.phone, student_profiles.phone),
             class = COALESCE(EXCLUDED.class, student_profiles.class),
             target_exam = COALESCE(EXCLUDED.target_exam, student_profiles.target_exam),
             institution_id = EXCLUDED.institution_id,
             batch_id = COALESCE(EXCLUDED.batch_id, student_profiles.batch_id),
             roll_number = COALESCE(EXCLUDED.roll_number, student_profiles.roll_number),
             raw_password = COALESCE(EXCLUDED.raw_password, student_profiles.raw_password)`,
          [studentId, mobile ? String(mobile).trim() : null, finalClass, finalTarget, instId, batchId, finalRollNumber, rawPass]
        );
      } catch (_pErr) {
        await query(
          `INSERT INTO student_profiles (user_id, class, target_exam, institution_id, batch_id, roll_number)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (user_id) DO UPDATE SET
             class = COALESCE(EXCLUDED.class, student_profiles.class),
             target_exam = COALESCE(EXCLUDED.target_exam, student_profiles.target_exam),
             institution_id = EXCLUDED.institution_id,
             batch_id = COALESCE(EXCLUDED.batch_id, student_profiles.batch_id),
             roll_number = COALESCE(EXCLUDED.roll_number, student_profiles.roll_number)`,
          [studentId, finalClass, finalTarget, instId, batchId, finalRollNumber]
        ).catch(() => {});
      }

      if (rawPass && isExistingCandidate) {
        await invalidateUserAuthCache(studentId).catch(() => {});
      }

      successCount++;
      generatedCredentials.push({
        student_id: studentId,
        name: String(name).trim(),
        email: normEmail,
        roll_number: finalRollNumber,
        batch_name: batchName || 'General Batch',
        generated_password: rawPass || null,
        password_preserved: !rawPass && isExistingCandidate,
      });
    } catch (err) {
      failedRows.push({ row: i + 1, data: row, reason: err.message });
    }
  }

  res.json({
    success: true,
    inserted: successCount,
    summary: {
      total_submitted: rows.length,
      success_count: successCount,
      failed_count: failedRows.length,
    },
    failed_rows: failedRows,
    credentials: generatedCredentials,
  });
});

export const getBulkUploadTemplate = asyncHandler(async (_req, res) => {
  const csvTemplate = `name,email,mobile,batch_name,roll_number\nJohn Doe,john@example.com,9876543210,Batch 2026-A,ROLL-001\nJane Smith,jane@example.com,9876543211,Batch 2026-B,ROLL-002\n`;
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="student_bulk_upload_template.csv"');
  res.send(csvTemplate);
});

/**
 * 4. REGENERATE CREDENTIALS
 * POST /api/institution/:id/students/:student_id/regenerate-credentials
 */
export const regenerateStudentCredentials = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { student_id } = req.params;
  const requestedPassword = req.body?.password ?? req.body?.custom_password;
  const cleanRequested = requestedPassword !== undefined && requestedPassword !== null ? String(requestedPassword).trim() : '';

  if (cleanRequested && cleanRequested.length < 6) {
    throw ApiError.badRequest('Password must be at least 6 characters.');
  }

  const userRes = await query(
    `SELECT id, name, email, roll_number FROM users WHERE id = $1 AND institution_id = $2`,
    [Number(student_id), instId]
  );
  if (userRes.rowCount === 0) throw ApiError.notFound('Student not found in this institution');

  const u = userRes.rows[0];
  const newPass = cleanRequested || `Edu@${Math.floor(100000 + Math.random() * 900000)}`;
  const passHash = await hashPassword(newPass);

  await query(`UPDATE users SET password_hash = $1, raw_password = $2 WHERE id = $3`, [passHash, newPass, u.id]);
  await query(`UPDATE student_profiles SET raw_password = $1 WHERE user_id = $2`, [newPass, u.id]).catch(() => {});
  await invalidateUserAuthCache(u.id).catch(() => {});

  try {
    await query(
      `INSERT INTO notifications (user_id, title, message, type)
       VALUES ($1, $2, $3, 'security')`,
      [
        u.id,
        'Password Reset Alert',
        `Your institution administrator has updated your account password to: ${newPass}. Please use this password to log in.`,
      ]
    );
  } catch (_) {}

  res.json({
    success: true,
    student_id: u.id,
    name: u.name,
    email: u.email,
    roll_number: u.roll_number || 'N/A',
    new_password: newPass,
    message: cleanRequested ? 'Password updated successfully.' : 'Password regenerated successfully.',
  });
});

/**
 * 5. ASSIGN TEST SERIES (Package-Based Restrictions)
 * GET /api/institution/:id/available-tests
 * POST /api/institution/:id/tests/:test_id/assign
 */
export const getAvailablePackageTests = asyncHandler(async (req, res) => {
  const instId = req.institution_id || req.params.id;

  const result = await query(
    `SELECT DISTINCT ON (item.id)
            item.id,
            item.test_name,
            item.test_type,
            item.test_date,
            item.duration_minutes,
            item.max_marks,
            item.package_id,
            item.package_name
     FROM (
       -- 1. Tests linked to test_series assigned to this institution or all
       SELECT 
         t.id,
         COALESCE(t.test_name, t.title) AS test_name,
         COALESCE(t.test_type, 'CBT Exam') AS test_type,
         t.test_date::text AS test_date,
         COALESCE(t.duration_minutes, 180) AS duration_minutes,
         COALESCE(t.max_marks, 720) AS max_marks,
         ts.id AS package_id,
         ts.title AS package_name
       FROM tests t
       JOIN test_series_tests tst ON tst.test_id = t.id
       JOIN test_series ts ON ts.id = tst.series_id AND COALESCE(ts.is_active, TRUE) = TRUE
       JOIN test_series_assignments tsa ON tsa.test_series_id = ts.id
       WHERE COALESCE(t.is_published, TRUE) = TRUE
         AND COALESCE(t.is_deleted, FALSE) = FALSE
         AND ((tsa.assigned_to_type = 'institution' AND tsa.assigned_to_id = $1) OR tsa.assigned_to_type = 'all')

       UNION ALL

       -- 2. Tests linked to packages assigned to this institution via institution_packages
       SELECT 
         t.id,
         COALESCE(t.test_name, t.title) AS test_name,
         COALESCE(t.test_type, 'CBT Exam') AS test_type,
         t.test_date::text AS test_date,
         COALESCE(t.duration_minutes, 180) AS duration_minutes,
         COALESCE(t.max_marks, 720) AS max_marks,
         COALESCE(ts.id, tp.id) AS package_id,
         COALESCE(ts.title, tp.package_name) AS package_name
       FROM tests t
       LEFT JOIN package_tests pt ON pt.test_id = t.id
       LEFT JOIN test_series_tests tst ON tst.test_id = t.id
       LEFT JOIN test_series ts ON ts.id = tst.series_id
       LEFT JOIN test_packages tp ON tp.id = pt.package_id OR (ts.id IS NOT NULL AND LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title)))
       JOIN institution_packages ip ON ip.package_id = tp.id AND ip.institution_id = $1 AND COALESCE(ip.is_active, TRUE) = TRUE
       WHERE COALESCE(t.is_published, TRUE) = TRUE
         AND COALESCE(t.is_deleted, FALSE) = FALSE

       UNION ALL

       -- 3. Tests directly assigned to this institution via test_assignments
       SELECT 
         t.id,
         COALESCE(t.test_name, t.title) AS test_name,
         COALESCE(t.test_type, 'CBT Exam') AS test_type,
         t.test_date::text AS test_date,
         COALESCE(t.duration_minutes, 180) AS duration_minutes,
         COALESCE(t.max_marks, 720) AS max_marks,
         COALESCE(ts.id, 1) AS package_id,
         COALESCE(ts.title, 'Institutional Test') AS package_name
       FROM tests t
       LEFT JOIN test_series_tests tst ON tst.test_id = t.id
       LEFT JOIN test_series ts ON ts.id = tst.series_id
       JOIN test_assignments ta ON ta.test_id = t.id
       WHERE COALESCE(t.is_published, TRUE) = TRUE
         AND COALESCE(t.is_deleted, FALSE) = FALSE
         AND (ta.assigned_to_type = 'institution' AND ta.assigned_to_id = $1)

       UNION ALL

       -- 4. Assessments linked to test_series_assessments
       SELECT
         a.id,
         COALESCE(tsa.label, a.title) AS test_name,
         'CBT Assessment' AS test_type,
         COALESCE(a.created_at::date::text, NOW()::date::text) AS test_date,
         COALESCE(a.duration_minutes, 180) AS duration_minutes,
         COALESCE(a.passing_marks, 300) AS max_marks,
         ts.id AS package_id,
         ts.title AS package_name
       FROM assessments a
       JOIN test_series_assessments tsa ON tsa.assessment_id = a.id
       JOIN test_series ts ON ts.id = tsa.test_series_id
       LEFT JOIN test_packages tp ON LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title))
       LEFT JOIN institution_packages ip ON ip.package_id = tp.id AND ip.institution_id = $1 AND COALESCE(ip.is_active, TRUE) = TRUE
       LEFT JOIN test_series_assignments ts_assign ON ts_assign.test_series_id = ts.id AND ((ts_assign.assigned_to_type = 'institution' AND ts_assign.assigned_to_id = $1) OR ts_assign.assigned_to_type = 'all')
       WHERE COALESCE(a.is_published, TRUE) = TRUE
         AND (ip.institution_id IS NOT NULL OR ts_assign.id IS NOT NULL)
     ) item
     ORDER BY item.id DESC`,
    [instId]
  ).catch((err) => {
    console.error('Error in getAvailablePackageTests:', err);
    return { rowCount: 0, rows: [] };
  });

  res.json({ success: true, count: result?.rows?.length || 0, tests: result?.rows || [] });
});

export const assignTestSeries = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const { test_id } = req.params;

  // Resilient parameter extraction
  const rawAssignTo = (req.body.assign_to || req.body.assigned_to_type || req.body.assignTo || 'batch').toString().toLowerCase().trim();
  let assign_to = ['institution', 'batch', 'student'].includes(rawAssignTo) ? rawAssignTo : 'batch';

  const rawTargetId = req.body.target_id || req.body.assigned_to_id || req.body.targetId || req.body.batch_id || req.body.student_id;
  let assignedTargetId = assign_to === 'institution' ? instId : Number(rawTargetId);

  // Fallback target resolution if target_id is missing or invalid
  if (isNaN(assignedTargetId) || assignedTargetId <= 0) {
    if (assign_to === 'batch') {
      const firstBatch = await query('SELECT id FROM batches WHERE institution_id = $1 ORDER BY id ASC LIMIT 1', [instId]);
      if (firstBatch.rowCount > 0) {
        assignedTargetId = firstBatch.rows[0].id;
      } else {
        assign_to = 'institution';
        assignedTargetId = instId;
      }
    } else {
      assign_to = 'institution';
      assignedTargetId = instId;
    }
  }

  const testIdNum = Number(test_id);
  const isPackage = req.body.is_package === true || req.body.type === 'package';
  const bodyPackageId = Number(req.body.package_id);
  const bodySeriesId = Number(req.body.series_id);
  const bodyTitle = String(req.body.package_title || req.body.title || '').trim();

  let resolvedPackageId = !isNaN(bodyPackageId) && bodyPackageId > 0 ? bodyPackageId : null;
  let resolvedSeriesId = !isNaN(bodySeriesId) && bodySeriesId > 0 ? bodySeriesId : null;

  // Step 1: Unambiguously resolve package_id and test_series.id when assigning a package/series
  if (isPackage) {
    // 1a. If package_title is provided, prefer exact title matches on authorized tables
    if (bodyTitle) {
      if (!resolvedSeriesId) {
        const sByTitle = await query(
          `SELECT id FROM test_series WHERE LOWER(TRIM(title)) = LOWER(TRIM($1)) LIMIT 1`,
          [bodyTitle]
        ).catch(() => ({ rows: [] }));
        if (sByTitle.rows[0]?.id) resolvedSeriesId = sByTitle.rows[0].id;
      }
      if (!resolvedPackageId) {
        const pByTitle = await query(
          `SELECT id FROM test_packages WHERE LOWER(TRIM(package_name)) = LOWER(TRIM($1)) LIMIT 1`,
          [bodyTitle]
        ).catch(() => ({ rows: [] }));
        if (pByTitle.rows[0]?.id) resolvedPackageId = pByTitle.rows[0].id;
      }
    }

    // 1b. If package_id is known (e.g. from institution_packages), resolve test_series STRICTLY by package_name -> title match
    if (resolvedPackageId && !resolvedSeriesId) {
      const sFromPkg = await query(
        `SELECT ts.id
         FROM test_packages tp
         JOIN test_series ts ON LOWER(TRIM(ts.title)) = LOWER(TRIM(tp.package_name))
         WHERE tp.id = $1
         LIMIT 1`,
        [resolvedPackageId]
      ).catch(() => ({ rows: [] }));
      if (sFromPkg.rows[0]?.id) {
        resolvedSeriesId = sFromPkg.rows[0].id;
      }
    }

    // 1c. If series_id was provided, validate it matches resolvedPackageId's title when both exist
    if (resolvedSeriesId && !resolvedPackageId) {
      const pFromSeries = await query(
        `SELECT tp.id
         FROM test_series ts
         JOIN test_packages tp ON LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title))
         WHERE ts.id = $1
         LIMIT 1`,
        [resolvedSeriesId]
      ).catch(() => ({ rows: [] }));
      if (pFromSeries.rows[0]?.id) {
        resolvedPackageId = pFromSeries.rows[0].id;
      }
    } else if (resolvedSeriesId && resolvedPackageId) {
      // Guard against frontend passing tp.id as series_id when test_series.title differs from test_packages.package_name
      const mismatchCheck = await query(
        `SELECT ts.id AS series_id, ts.title AS series_title, tp.package_name
         FROM test_packages tp
         LEFT JOIN test_series ts ON ts.id = $1
         WHERE tp.id = $2
         LIMIT 1`,
        [resolvedSeriesId, resolvedPackageId]
      ).catch(() => ({ rows: [] }));
      const row = mismatchCheck.rows[0];
      if (row && row.package_name && (!row.series_title || row.series_title.trim().toLowerCase() !== row.package_name.trim().toLowerCase())) {
        const correctSeries = await query(
          `SELECT id FROM test_series WHERE LOWER(TRIM(title)) = LOWER(TRIM($1)) LIMIT 1`,
          [row.package_name]
        ).catch(() => ({ rows: [] }));
        resolvedSeriesId = correctSeries.rows[0]?.id || null;
      }
    }

    // 1d. Fallback resolution from URL :test_id only if still unresolved (preferring authorized institution packages/series)
    if (!resolvedSeriesId && !resolvedPackageId && !isNaN(testIdNum) && testIdNum > 0) {
      const authPkgLookup = await query(
        `SELECT ip.package_id, ts.id AS series_id
         FROM institution_packages ip
         JOIN test_packages tp ON tp.id = ip.package_id
         LEFT JOIN test_series ts ON LOWER(TRIM(ts.title)) = LOWER(TRIM(tp.package_name))
         WHERE ip.institution_id = $1
           AND COALESCE(ip.is_active, TRUE) = TRUE
           AND (ip.package_id = $2 OR ts.id = $2)
         LIMIT 1`,
        [instId, testIdNum]
      ).catch(() => ({ rows: [] }));
      if (authPkgLookup.rows[0]) {
        resolvedPackageId = authPkgLookup.rows[0].package_id;
        resolvedSeriesId = authPkgLookup.rows[0].series_id || null;
      } else {
        const authSeriesLookup = await query(
          `SELECT ts.id AS series_id, tp.id AS package_id
           FROM test_series_assignments tsa
           JOIN test_series ts ON ts.id = tsa.test_series_id
           LEFT JOIN test_packages tp ON LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title))
           WHERE ((tsa.assigned_to_type = 'institution' AND tsa.assigned_to_id = $1) OR tsa.assigned_to_type = 'all')
             AND ts.id = $2
           LIMIT 1`,
          [instId, testIdNum]
        ).catch(() => ({ rows: [] }));
        if (authSeriesLookup.rows[0]) {
          resolvedSeriesId = authSeriesLookup.rows[0].series_id;
          resolvedPackageId = authSeriesLookup.rows[0].package_id || null;
        }
      }
    }
  }

  // Step 2: Check institution entitlement using cleanly resolved IDs (or single test ID)
  if ((!isNaN(testIdNum) && testIdNum > 0) || resolvedPackageId || resolvedSeriesId) {
    const authPkgParam = resolvedPackageId || (!isPackage ? -1 : testIdNum);
    const authSeriesParam = resolvedSeriesId || (!isPackage ? -1 : testIdNum);
    const authTestParam = !isNaN(testIdNum) && testIdNum > 0 ? testIdNum : -1;

    const isAuthorized = await query(
      `SELECT 1 FROM institution_packages ip
       WHERE ip.institution_id = $1 AND ip.package_id = $2 AND COALESCE(ip.is_active, TRUE) = TRUE
       UNION
       SELECT 1 FROM test_series ts
       JOIN test_packages tp ON LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title))
       JOIN institution_packages ip ON ip.package_id = tp.id
       WHERE ip.institution_id = $1 AND ts.id = $3 AND COALESCE(ip.is_active, TRUE) = TRUE
       UNION
       SELECT 1 FROM test_series_assignments tsa
       WHERE ((tsa.assigned_to_type = 'institution' AND tsa.assigned_to_id = $1) OR tsa.assigned_to_type = 'all')
         AND tsa.test_series_id = $3
       UNION
       SELECT 1 FROM package_tests pt
       JOIN institution_packages ip ON ip.package_id = pt.package_id
       WHERE ip.institution_id = $1 AND pt.test_id = $4 AND COALESCE(ip.is_active, TRUE) = TRUE
       UNION
       SELECT 1 FROM test_series_tests tst
       JOIN test_series ts ON ts.id = tst.series_id
       JOIN test_packages tp ON LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title))
       JOIN institution_packages ip ON ip.package_id = tp.id
       WHERE ip.institution_id = $1 AND tst.test_id = $4 AND COALESCE(ip.is_active, TRUE) = TRUE
       UNION
       SELECT 1 FROM test_series_tests tst
       JOIN test_series_assignments tsa ON tsa.test_series_id = tst.series_id
       WHERE ((tsa.assigned_to_type = 'institution' AND tsa.assigned_to_id = $1) OR tsa.assigned_to_type = 'all')
         AND tst.test_id = $4
       UNION
       SELECT 1 FROM test_series_assessments tsa
       JOIN test_series_assignments tsa_assign ON tsa_assign.test_series_id = tsa.test_series_id
       WHERE ((tsa_assign.assigned_to_type = 'institution' AND tsa_assign.assigned_to_id = $1) OR tsa_assign.assigned_to_type = 'all')
         AND tsa.assessment_id = $4
       UNION
       SELECT 1 FROM test_assignments ta
       WHERE ta.test_id = $4 AND (
         (ta.assigned_to_type = 'institution' AND ta.assigned_to_id = $1) OR ta.assigned_to_type = 'all'
       )`,
      [instId, authPkgParam || -1, authSeriesParam || -1, authTestParam]
    ).catch(() => ({ rowCount: 0 }));

    if (isAuthorized.rowCount === 0) {
      return res.status(403).json({
        success: false,
        message: 'This test series or package has not been assigned to your institution by the administrator.'
      });
    }
  }

  // Determine list of test IDs to assign (handles single test, explicit tests from payload, or full package/series)
  const explicitTestIds = Array.isArray(req.body.test_ids)
    ? req.body.test_ids.map(Number).filter((n) => !isNaN(n) && n > 0)
    : [];

  let testIdsToAssign = [];
  if (explicitTestIds.length > 0) {
    testIdsToAssign = explicitTestIds;
  } else if (isPackage) {
    const linkedTests = await query(
      `SELECT DISTINCT item.id FROM (
         SELECT t.id FROM tests t
         JOIN package_tests pt ON pt.test_id = t.id
         WHERE $1::int IS NOT NULL AND pt.package_id = $1

         UNION

         SELECT t.id FROM tests t
         JOIN test_series_tests tst ON tst.test_id = t.id
         WHERE $2::int IS NOT NULL AND tst.series_id = $2

         UNION

         SELECT a.id FROM assessments a
         JOIN test_series_assessments tsa ON tsa.assessment_id = a.id
         WHERE $2::int IS NOT NULL AND tsa.test_series_id = $2
       ) item`,
      [resolvedPackageId, resolvedSeriesId]
    );
    testIdsToAssign = linkedTests.rows.map((r) => r.id);
  } else if (!isNaN(testIdNum) && testIdNum > 0) {
    const singleTest = await query(
      'SELECT id FROM tests WHERE id = $1 AND COALESCE(is_deleted, FALSE) = FALSE UNION SELECT id FROM assessments WHERE id = $1',
      [testIdNum]
    );
    if (singleTest.rowCount > 0) {
      testIdsToAssign = [testIdNum];
    }
  }

  // Record assignment on the exact resolved test_series (for package assignments only)
  if (isPackage && resolvedSeriesId) {
    // Self-heal any prior package_id === wrong_series_id collision on this target
    if (resolvedPackageId && resolvedPackageId !== resolvedSeriesId) {
      await query(
        `DELETE FROM test_series_assignments tsa
         WHERE tsa.test_series_id = $1
           AND tsa.assigned_to_type = $2
           AND (tsa.assigned_to_id = $3 OR ($3::int IS NULL AND tsa.assigned_to_id IS NULL))
           AND NOT EXISTS (
             SELECT 1 FROM test_series ts
             JOIN test_packages tp ON LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title))
             JOIN institution_packages ip ON ip.package_id = tp.id
             WHERE ts.id = $1 AND ip.institution_id = $4 AND COALESCE(ip.is_active, TRUE) = TRUE
           )
           AND NOT EXISTS (
             SELECT 1 FROM test_series_assignments tsa_inst
             WHERE tsa_inst.test_series_id = $1
               AND ((tsa_inst.assigned_to_type = 'institution' AND tsa_inst.assigned_to_id = $4) OR tsa_inst.assigned_to_type = 'all')
           )`,
        [resolvedPackageId, assign_to, assignedTargetId, instId]
      ).catch(() => {});

      await query(
        `DELETE FROM student_enrollments se
         USING users u
         WHERE se.user_id = u.id
           AND u.institution_id = $1
           AND se.test_series_id = $2
           AND se.payment_id IS NULL
           AND se.assignment_type IN ('admin_batch', 'admin_institution', 'institution_batch', 'institution_institution', 'institution_student')
           AND NOT EXISTS (
             SELECT 1 FROM test_series ts
             JOIN test_packages tp ON LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title))
             JOIN institution_packages ip ON ip.package_id = tp.id
             WHERE ts.id = $2 AND ip.institution_id = $1 AND COALESCE(ip.is_active, TRUE) = TRUE
           )`,
        [instId, resolvedPackageId]
      ).catch(() => {});
    }

    const existingSeriesAssign = await query(
      `SELECT id FROM test_series_assignments WHERE test_series_id = $1 AND assigned_to_type = $2 AND (assigned_to_id = $3 OR ($3::int IS NULL AND assigned_to_id IS NULL))`,
      [resolvedSeriesId, assign_to, assignedTargetId]
    ).catch(() => ({ rowCount: 1 }));
    if (existingSeriesAssign.rowCount === 0) {
      await query(
        `INSERT INTO test_series_assignments (test_series_id, assigned_to_type, assigned_to_id)
         VALUES ($1, $2, $3)`,
        [resolvedSeriesId, assign_to, assignedTargetId]
      ).catch(() => {});
    }
  }

  let assignedCount = 0;

  // Filter test IDs to strictly those existing in `tests` table to prevent foreign key violation on test_assignments
  let validTestsToAssign = [];
  if (testIdsToAssign.length > 0) {
    const testCheckRes = await query(
      `SELECT id FROM tests WHERE id = ANY($1::int[]) AND COALESCE(is_deleted, FALSE) = FALSE`,
      [testIdsToAssign]
    ).catch(() => ({ rows: [] }));
    validTestsToAssign = testCheckRes.rows.map((r) => r.id);
  }

  if (!isPackage && !resolvedSeriesId) {
    for (const tid of validTestsToAssign) {
      try {
        const existing = await query(
          `SELECT id FROM test_assignments WHERE test_id = $1 AND assigned_to_type = $2 AND assigned_to_id = $3`,
          [tid, assign_to, assignedTargetId]
        );

        if (existing.rowCount === 0) {
          await query(
            `INSERT INTO test_assignments (test_id, assigned_to_type, assigned_to_id)
             VALUES ($1, $2, $3)`,
            [tid, assign_to, assignedTargetId]
          );
          assignedCount++;
        }
      } catch (insertErr) {
        console.warn(`[assignTestSeries] Skipped test_assignment for test ${tid}:`, insertErr.message);
      }
    }
  } else {
    assignedCount = validTestsToAssign.length > 0 ? validTestsToAssign.length : (testIdsToAssign.length > 0 ? testIdsToAssign.length : 1);
  }

  // Fetch test or package name for clear notification title
  let testName = bodyTitle || 'Test Series';
  if (!bodyTitle && (resolvedSeriesId || resolvedPackageId || (!isNaN(testIdNum) && testIdNum > 0))) {
    if (resolvedSeriesId) {
      const sRes = await query(`SELECT title AS name FROM test_series WHERE id = $1 LIMIT 1`, [resolvedSeriesId]).catch(() => ({ rows: [] }));
      if (sRes.rows[0]?.name) testName = sRes.rows[0].name;
    } else if (resolvedPackageId) {
      const pRes = await query(`SELECT package_name AS name FROM test_packages WHERE id = $1 LIMIT 1`, [resolvedPackageId]).catch(() => ({ rows: [] }));
      if (pRes.rows[0]?.name) testName = pRes.rows[0].name;
    } else if (!isNaN(testIdNum) && testIdNum > 0) {
      const tRes = await query(`SELECT COALESCE(test_name, title) AS name FROM tests WHERE id = $1 LIMIT 1`, [testIdNum]).catch(() => ({ rows: [] }));
      if (tRes.rows[0]?.name) testName = tRes.rows[0].name;
    }
  }

  // Send candidate notifications & immediately enroll targets for package assignments
  const displayTestCount = validTestsToAssign.length > 0 ? validTestsToAssign.length : (testIdsToAssign.length > 0 ? testIdsToAssign.length : 1);
  const notificationTitle = `New Test Series Unlocked: ${testName}`;
  const notificationBody = `Your institution has assigned "${testName}" (${displayTestCount} CBT tests) to your candidate portal. Go to Assessments to start!`;

  let targetStudentIds = [];
  if (assign_to === 'student') {
    targetStudentIds = [assignedTargetId];
  } else if (assign_to === 'batch') {
    const batchStudents = await query('SELECT id FROM users WHERE batch_id = $1 AND role = $2', [assignedTargetId, 'candidate']).catch(() => ({ rows: [] }));
    if (batchStudents.rowCount > 0) {
      targetStudentIds = batchStudents.rows.map((s) => s.id);
    } else {
      const instStudents = await query('SELECT id FROM users WHERE institution_id = $1 AND role = $2', [instId, 'candidate']).catch(() => ({ rows: [] }));
      targetStudentIds = instStudents.rows.map((s) => s.id);
    }
  } else {
    const instStudents = await query('SELECT id FROM users WHERE institution_id = $1 AND role = $2', [instId, 'candidate']).catch(() => ({ rows: [] }));
    targetStudentIds = instStudents.rows.map((s) => s.id);
  }

  for (const sid of targetStudentIds) {
    if (isPackage && resolvedSeriesId) {
      await query(
        `INSERT INTO student_enrollments (user_id, test_series_id, status, purchased_at, expires_at, assignment_type)
         VALUES ($1, $2, 'active', NOW(), NOW() + INTERVAL '365 days', $3)
         ON CONFLICT (user_id, test_series_id) DO UPDATE SET status = 'active'`,
        [sid, resolvedSeriesId, `institution_${assign_to}`]
      ).catch(() => {});
    }
    await query(
      `INSERT INTO notifications (user_id, title, body, type)
       VALUES ($1, $2, $3, 'test_assigned')`,
      [sid, notificationTitle, notificationBody]
    ).catch(() => {});
  }

  res.json({
    success: true,
    assigned_count: assignedCount,
    total_tests: displayTestCount,
    message: `Test series assigned successfully (${displayTestCount} test paper(s) unlocked for target).`,
  });
});

/**
 * Resolve canonical test_series.id and test_packages.id + linked test IDs for assign/unassign.
 */
async function resolveTargetSeriesAndTests({ testIdNum, isPackage, bodyPackageId, bodySeriesId, bodyTitle, explicitTestIds = [] }) {
  let resolvedPackageId = !isNaN(bodyPackageId) && bodyPackageId > 0 ? bodyPackageId : null;
  let resolvedSeriesId = !isNaN(bodySeriesId) && bodySeriesId > 0 ? bodySeriesId : null;

  if (isPackage) {
    if (bodyTitle) {
      if (!resolvedSeriesId) {
        const sByTitle = await query(
          `SELECT id FROM test_series WHERE LOWER(TRIM(title)) = LOWER(TRIM($1)) LIMIT 1`,
          [bodyTitle]
        ).catch(() => ({ rows: [] }));
        if (sByTitle.rows[0]?.id) resolvedSeriesId = sByTitle.rows[0].id;
      }
      if (!resolvedPackageId) {
        const pByTitle = await query(
          `SELECT id FROM test_packages WHERE LOWER(TRIM(package_name)) = LOWER(TRIM($1)) LIMIT 1`,
          [bodyTitle]
        ).catch(() => ({ rows: [] }));
        if (pByTitle.rows[0]?.id) resolvedPackageId = pByTitle.rows[0].id;
      }
    }

    if (resolvedPackageId && !resolvedSeriesId) {
      const sFromPkg = await query(
        `SELECT ts.id FROM test_packages tp
         JOIN test_series ts ON LOWER(TRIM(ts.title)) = LOWER(TRIM(tp.package_name))
         WHERE tp.id = $1 LIMIT 1`,
        [resolvedPackageId]
      ).catch(() => ({ rows: [] }));
      if (sFromPkg.rows[0]?.id) resolvedSeriesId = sFromPkg.rows[0].id;
    }

    if (resolvedSeriesId && !resolvedPackageId) {
      const pFromSeries = await query(
        `SELECT tp.id FROM test_series ts
         JOIN test_packages tp ON LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title))
         WHERE ts.id = $1 LIMIT 1`,
        [resolvedSeriesId]
      ).catch(() => ({ rows: [] }));
      if (pFromSeries.rows[0]?.id) resolvedPackageId = pFromSeries.rows[0].id;
    }

    if (!resolvedSeriesId && !isNaN(testIdNum) && testIdNum > 0) {
      const directSeries = await query(`SELECT id FROM test_series WHERE id = $1 LIMIT 1`, [testIdNum]).catch(() => ({ rows: [] }));
      if (directSeries.rows[0]?.id) resolvedSeriesId = directSeries.rows[0].id;
    }
  }

  let testIds = [];
  if (explicitTestIds.length > 0) {
    testIds = explicitTestIds;
  } else if (isPackage || resolvedSeriesId || resolvedPackageId) {
    const linked = await query(
      `SELECT DISTINCT item.id FROM (
         SELECT t.id FROM tests t JOIN package_tests pt ON pt.test_id = t.id WHERE $1::int IS NOT NULL AND pt.package_id = $1
         UNION
         SELECT t.id FROM tests t JOIN test_series_tests tst ON tst.test_id = t.id WHERE $2::int IS NOT NULL AND tst.series_id = $2
         UNION
         SELECT a.id FROM assessments a JOIN test_series_assessments tsa ON tsa.assessment_id = a.id WHERE $2::int IS NOT NULL AND tsa.test_series_id = $2
       ) item`,
      [resolvedPackageId, resolvedSeriesId]
    ).catch(() => ({ rows: [] }));
    testIds = linked.rows.map((r) => Number(r.id)).filter((n) => !isNaN(n) && n > 0);
  } else if (!isNaN(testIdNum) && testIdNum > 0) {
    testIds = [testIdNum];
  }

  return { resolvedPackageId, resolvedSeriesId, testIds };
}

/**
 * POST /api/institution/:id/tests/:test_id/unassign
 * DELETE /api/institution/:id/tests/:test_id/assign
 * Allows Institution Admin to take back an assigned test series or individual test from a batch, student,
 * or entire institution — removing both test_series_assignments/test_assignments and non-paid student_enrollments
 * so the test series is immediately removed from the student portal.
 */
export const unassignTestSeries = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const testIdNum = Number(req.params.test_id);
  const body = { ...(req.query || {}), ...(req.body || {}) };

  const rawAssignTo = String(body.assign_to || body.assigned_to_type || 'institution').toLowerCase().trim();
  const assign_to = ['institution', 'batch', 'student', 'individual', 'all'].includes(rawAssignTo)
    ? (rawAssignTo === 'individual' ? 'student' : rawAssignTo)
    : 'institution';

  const rawTargetId = body.target_id || body.assigned_to_id || body.batch_id || body.student_id;
  const targetIdNum = Number(rawTargetId);
  const explicitTestIds = Array.isArray(body.test_ids)
    ? body.test_ids.map(Number).filter((n) => !isNaN(n) && n > 0)
    : [];

  const isPackage =
    body.is_package === true ||
    body.is_package === 'true' ||
    body.type === 'package' ||
    Boolean(body.series_id) ||
    Boolean(body.package_id);

  const { resolvedPackageId, resolvedSeriesId, testIds } = await resolveTargetSeriesAndTests({
    testIdNum,
    isPackage,
    bodyPackageId: Number(body.package_id),
    bodySeriesId: Number(body.series_id),
    bodyTitle: String(body.package_title || body.title || '').trim(),
    explicitTestIds,
  });

  if (assign_to === 'batch') {
    if (!targetIdNum || isNaN(targetIdNum)) {
      throw ApiError.badRequest('Valid batch target_id is required to unassign from a batch.');
    }
    const batchCheck = await query('SELECT id FROM batches WHERE id = $1 AND institution_id = $2', [targetIdNum, instId]);
    if (batchCheck.rowCount === 0) {
      throw ApiError.notFound('Batch not found in this institution.');
    }
  } else if (assign_to === 'student') {
    if (!targetIdNum || isNaN(targetIdNum)) {
      throw ApiError.badRequest('Valid student target_id is required to unassign from a student.');
    }
    const studentCheck = await query(
      `SELECT id FROM users WHERE id = $1 AND institution_id = $2 AND role = 'candidate'`,
      [targetIdNum, instId]
    );
    if (studentCheck.rowCount === 0) {
      throw ApiError.notFound('Student not found in this institution.');
    }
  }

  let targetStudentIds = [];
  if (assign_to === 'student') {
    targetStudentIds = [targetIdNum];
  } else if (assign_to === 'batch') {
    const stuRes = await query(
      `SELECT id FROM users WHERE batch_id = $1 AND institution_id = $2 AND role = 'candidate'`,
      [targetIdNum, instId]
    ).catch(() => ({ rows: [] }));
    targetStudentIds = stuRes.rows.map((r) => Number(r.id));
  } else {
    const stuRes = await query(
      `SELECT id FROM users WHERE institution_id = $1 AND role = 'candidate'`,
      [instId]
    ).catch(() => ({ rows: [] }));
    targetStudentIds = stuRes.rows.map((r) => Number(r.id));
  }

  let removedSeriesAssignments = 0;
  let removedEnrollments = 0;
  let removedTestAssignments = 0;

  const seriesIdsToClean = Array.from(
    new Set([resolvedSeriesId, isPackage ? resolvedPackageId : null].filter((v) => v && !isNaN(Number(v))))
  );

  for (const sid of seriesIdsToClean) {
    if (assign_to === 'batch') {
      const delSeries = await query(
        `DELETE FROM test_series_assignments
         WHERE test_series_id = $1 AND assigned_to_type = 'batch' AND assigned_to_id = $2`,
        [sid, targetIdNum]
      ).catch(() => ({ rowCount: 0 }));
      removedSeriesAssignments += delSeries.rowCount || 0;
    } else if (assign_to === 'student') {
      const delSeries = await query(
        `DELETE FROM test_series_assignments
         WHERE test_series_id = $1 AND assigned_to_type IN ('student', 'individual') AND assigned_to_id = $2`,
        [sid, targetIdNum]
      ).catch(() => ({ rowCount: 0 }));
      removedSeriesAssignments += delSeries.rowCount || 0;
    } else {
      const delSeries = await query(
        `DELETE FROM test_series_assignments
         WHERE test_series_id = $1
           AND (
             (assigned_to_type = 'institution' AND assigned_to_id = $2)
             OR (assigned_to_type = 'batch' AND assigned_to_id IN (SELECT id FROM batches WHERE institution_id = $2))
             OR (assigned_to_type IN ('student', 'individual') AND assigned_to_id IN (SELECT id FROM users WHERE institution_id = $2 AND role = 'candidate'))
           )`,
        [sid, instId]
      ).catch(() => ({ rowCount: 0 }));
      removedSeriesAssignments += delSeries.rowCount || 0;
    }

    if (targetStudentIds.length > 0) {
      const delEnr = await query(
        `DELETE FROM student_enrollments
         WHERE user_id = ANY($1::int[])
           AND test_series_id = $2
           AND payment_id IS NULL
           AND COALESCE(assignment_type, '') IN ('', 'admin_institution', 'admin_batch', 'admin_student', 'admin_individual', 'admin_all', 'institution_institution', 'institution_batch', 'institution_student')`,
        [targetStudentIds, sid]
      ).catch(() => ({ rowCount: 0 }));
      removedEnrollments += delEnr.rowCount || 0;
    }
  }

  if (testIds.length > 0) {
    if (assign_to === 'batch') {
      const delT = await query(
        `DELETE FROM test_assignments
         WHERE test_id = ANY($1::int[]) AND assigned_to_type = 'batch' AND assigned_to_id = $2`,
        [testIds, targetIdNum]
      ).catch(() => ({ rowCount: 0 }));
      removedTestAssignments += delT.rowCount || 0;
    } else if (assign_to === 'student') {
      const delT = await query(
        `DELETE FROM test_assignments
         WHERE test_id = ANY($1::int[]) AND assigned_to_type IN ('student', 'individual') AND assigned_to_id = $2`,
        [testIds, targetIdNum]
      ).catch(() => ({ rowCount: 0 }));
      removedTestAssignments += delT.rowCount || 0;
    } else {
      const delT = await query(
        `DELETE FROM test_assignments
         WHERE test_id = ANY($1::int[])
           AND (
             (assigned_to_type = 'institution' AND assigned_to_id = $2)
             OR (assigned_to_type = 'batch' AND assigned_to_id IN (SELECT id FROM batches WHERE institution_id = $2))
             OR (assigned_to_type IN ('student', 'individual') AND assigned_to_id IN (SELECT id FROM users WHERE institution_id = $2 AND role = 'candidate'))
           )`,
        [testIds, instId]
      ).catch(() => ({ rowCount: 0 }));
      removedTestAssignments += delT.rowCount || 0;
    }
  }

  res.json({
    success: true,
    removed_series_assignments: removedSeriesAssignments,
    removed_test_assignments: removedTestAssignments,
    removed_enrollments: removedEnrollments,
    message: 'Test series assignment taken back and removed from target student portal.',
  });
});

/**
 * 6. ASSIGN eBOOKS
 * GET /api/institution/:id/available-ebooks & POST /api/institution/:id/ebooks/:ebook_id/assign
 */
export const getAvailableEbooks = asyncHandler(async (req, res) => {
  let instId = Number(req.institution_id || req.params.id);
  if (!instId || isNaN(instId)) {
    const raw = String(req.params.id || req.institution_id || '');
    const findInst = await query('SELECT id FROM institutions WHERE code = $1 OR id::text = $1', [raw]).catch(() => ({ rows: [] }));
    if (findInst.rows?.[0]) instId = findInst.rows[0].id;
  }
  if (!instId || isNaN(instId)) instId = 1;

  const result = await query(
    `SELECT DISTINCT ON (e.id)
       e.id, 
       e.title, 
       e.author, 
       e.description, 
       COALESCE(e.subject, 'General') AS subject, 
       COALESCE(e.class_level, 'Class 11 & 12') AS class_level, 
       e.pdf_url, 
       e.pages, 
       e.file_size, 
       e.created_at, 
       ea.assigned_at
     FROM ebooks e
     JOIN ebook_assignments ea ON ea.ebook_id = e.id
     WHERE (
       (ea.assigned_to_type = 'institution' AND ea.assigned_to_id = $1)
       OR ea.assigned_to_type = 'all'
       OR (ea.assigned_to_type = 'batch' AND ea.assigned_to_id IN (SELECT id FROM batches WHERE institution_id = $1))
     )
     ORDER BY e.id DESC, ea.assigned_at ASC`,
    [instId]
  ).catch((err) => {
    console.error('Failed to fetch assigned ebooks for institution:', err);
    return { rows: [] };
  });

  // Fetch specific batch and student assignments made within this institution
  const subAssignments = await query(
    `SELECT 
       ea.id AS assignment_id,
       ea.ebook_id,
       ea.assigned_to_type,
       ea.assigned_to_id,
       ea.assigned_at,
       COALESCE(b.batch_name, b.name) AS batch_name,
       u.name AS student_name,
       u.roll_number
     FROM ebook_assignments ea
     LEFT JOIN batches b ON ea.assigned_to_type = 'batch' AND b.id = ea.assigned_to_id
     LEFT JOIN users u ON ea.assigned_to_type = 'student' AND u.id = ea.assigned_to_id
     WHERE (
       (ea.assigned_to_type = 'batch' AND b.institution_id = $1)
       OR (ea.assigned_to_type = 'student' AND u.institution_id = $1)
     )
     ORDER BY ea.id DESC`,
    [instId]
  ).catch(() => ({ rows: [] }));

  const assignmentsMap = {};
  for (const row of subAssignments.rows || []) {
    if (!assignmentsMap[row.ebook_id]) assignmentsMap[row.ebook_id] = [];
    assignmentsMap[row.ebook_id].push(row);
  }

  const seenIds = new Set();
  const uniqueEbooks = [];
  for (const b of result.rows || []) {
    if (!seenIds.has(b.id)) {
      seenIds.add(b.id);
      uniqueEbooks.push({
        ...b,
        roster_assignments: assignmentsMap[b.id] || [],
      });
    }
  }

  res.json({
    success: true,
    ebooks: uniqueEbooks
  });
});

export const assignEbook = asyncHandler(async (req, res) => {
  let instId = Number(req.institution_id || req.params.id);
  if (!instId || isNaN(instId)) {
    const raw = String(req.params.id || req.institution_id || '');
    const findInst = await query('SELECT id FROM institutions WHERE code = $1 OR id::text = $1', [raw]).catch(() => ({ rows: [] }));
    if (findInst.rows?.[0]) instId = findInst.rows[0].id;
  }
  if (!instId || isNaN(instId)) instId = 1;

  const ebookId = Number(req.params.ebook_id);
  if (!ebookId || isNaN(ebookId)) {
    throw ApiError.badRequest('Invalid eBook ID');
  }

  // 1. Verify institution entitlement to this eBook
  const checkAuth = await query(
    `SELECT 1 FROM ebook_assignments ea
     WHERE ea.ebook_id = $1
       AND (
         (ea.assigned_to_type = 'institution' AND ea.assigned_to_id = $2)
         OR ea.assigned_to_type = 'all'
         OR (ea.assigned_to_type = 'batch' AND ea.assigned_to_id IN (SELECT id FROM batches WHERE institution_id = $2))
       )`,
    [ebookId, instId]
  ).catch(() => ({ rowCount: 0 }));

  if (checkAuth.rowCount === 0) {
    throw ApiError.forbidden('This eBook has not been assigned to your institution by platform administrators.');
  }

  // 2. Parse target
  const rawAssignTo = (req.body.assign_to || req.body.assigned_to_type || 'batch').toString().toLowerCase().trim();
  const assign_to = ['batch', 'student', 'institution', 'all'].includes(rawAssignTo) ? rawAssignTo : 'batch';
  const rawTargetId = req.body.target_id || req.body.assigned_to_id || req.body.batch_id || req.body.student_id;

  let assignedTargetId = 0;
  let targetName = 'Institution';

  if (assign_to === 'batch') {
    const bId = Number(rawTargetId);
    const batchRes = await query('SELECT id, batch_name, name FROM batches WHERE id = $1 AND institution_id = $2', [bId, instId]);
    if (batchRes.rowCount === 0) {
      throw ApiError.badRequest('Selected batch does not exist or does not belong to your institution.');
    }
    assignedTargetId = bId;
    targetName = batchRes.rows[0].batch_name || batchRes.rows[0].name || `Batch #${bId}`;
  } else if (assign_to === 'student') {
    const sId = Number(rawTargetId);
    const studentRes = await query('SELECT id, name, email FROM users WHERE id = $1 AND institution_id = $2', [sId, instId]);
    if (studentRes.rowCount === 0) {
      throw ApiError.badRequest('Selected student does not exist or is not enrolled in your institution.');
    }
    assignedTargetId = sId;
    targetName = studentRes.rows[0].name || `Student #${sId}`;
  } else {
    // institution / all
    assignedTargetId = instId;
    targetName = 'All Batches & Students';
  }

  // 3. Remove duplicate assignment if exists
  await query(
    `DELETE FROM ebook_assignments 
     WHERE ebook_id = $1 AND assigned_to_type = $2 AND assigned_to_id = $3`,
    [ebookId, assign_to, assignedTargetId]
  ).catch(() => {});

  // 4. Insert assignment record
  const insertRes = await query(
    `INSERT INTO ebook_assignments (ebook_id, assigned_to_type, assigned_to_id, assigned_at)
     VALUES ($1, $2, $3, NOW())
     RETURNING id, ebook_id, assigned_to_type, assigned_to_id, assigned_at`,
    [ebookId, assign_to, assignedTargetId]
  );

  // 5. Notify Institution Activity Log and Affected Students
  try {
    const ebRes = await query('SELECT title FROM ebooks WHERE id = $1', [ebookId]).catch(() => ({ rows: [] }));
    const ebookTitle = ebRes.rows[0]?.title || 'Study Material';

    // Insert audit record into institution_notifications
    await query(
      `INSERT INTO institution_notifications (institution_id, title, message, type, target_type, target_id, is_read, created_at)
       VALUES ($1, $2, $3, 'ebook_assigned', 'ebook', $4, FALSE, NOW())`,
      [
        instId,
        'eBook Assigned to Roster',
        `Successfully allocated eBook "${ebookTitle}" to ${targetName}.`,
        ebookId
      ]
    ).catch(() => {});

    // Dispatch student in-app notifications
    let studentIds = [];
    if (assign_to === 'student' && assignedTargetId) {
      studentIds = [assignedTargetId];
    } else if (assign_to === 'batch' && assignedTargetId) {
      const sRes = await query(
        'SELECT id FROM users WHERE batch_id = $1 AND institution_id = $2 AND role = $3',
        [assignedTargetId, instId, 'candidate']
      );
      studentIds = sRes.rows.map(r => r.id);
    } else {
      const allRes = await query(
        'SELECT id FROM users WHERE institution_id = $1 AND role = $2',
        [instId, 'candidate']
      );
      studentIds = allRes.rows.map(r => r.id);
    }

    for (const sid of studentIds) {
      await query(
        `INSERT INTO notifications (user_id, title, body, type, created_at)
         VALUES ($1, $2, $3, 'ebook_assigned', NOW())`,
        [
          sid,
          `New eBook Assigned: ${ebookTitle}`,
          `Your institution has allocated eBook "${ebookTitle}" to your account. Open E-Books to read now!`
        ]
      ).catch(() => {});
    }
  } catch (notifErr) {
    console.error('[assignEbook] Error sending notifications:', notifErr.message);
  }

  res.status(201).json({
    success: true,
    assignment: insertRes.rows[0],
    message: `eBook successfully assigned to ${targetName}.`
  });
});

export const unassignEbook = asyncHandler(async (req, res) => {
  let instId = Number(req.institution_id || req.params.id);
  if (!instId || isNaN(instId)) {
    const raw = String(req.params.id || req.institution_id || '');
    const findInst = await query('SELECT id FROM institutions WHERE code = $1 OR id::text = $1', [raw]).catch(() => ({ rows: [] }));
    if (findInst.rows?.[0]) instId = findInst.rows[0].id;
  }
  if (!instId || isNaN(instId)) instId = 1;

  const { ebook_id, assignment_id } = req.params;

  // Verify that this assignment belongs to a batch or student of this institution (cannot delete admin-level institution assignment)
  const assignRes = await query(
    `SELECT ea.id, ea.assigned_to_type, ea.assigned_to_id
     FROM ebook_assignments ea
     LEFT JOIN batches b ON ea.assigned_to_type = 'batch' AND b.id = ea.assigned_to_id
     LEFT JOIN users u ON ea.assigned_to_type = 'student' AND u.id = ea.assigned_to_id
     WHERE ea.id = $1 AND ea.ebook_id = $2
       AND (
         (ea.assigned_to_type = 'batch' AND b.institution_id = $3)
         OR (ea.assigned_to_type = 'student' AND u.institution_id = $3)
       )`,
    [Number(assignment_id), Number(ebook_id), instId]
  );

  if (assignRes.rowCount === 0) {
    throw ApiError.forbidden('Assignment not found or cannot be removed by institution.');
  }

  await query('DELETE FROM ebook_assignments WHERE id = $1', [Number(assignment_id)]);

  res.json({
    success: true,
    message: 'eBook assignment revoked successfully.'
  });
});

export const createInstitutionEbook = asyncHandler(async (_req, _res) => {
  throw ApiError.forbidden('eBooks and study materials can only be uploaded and managed by platform administrators.');
});

export const deleteInstitutionEbook = asyncHandler(async (_req, _res) => {
  throw ApiError.forbidden('eBooks and study materials can only be deleted by platform administrators.');
});

/**
 * 7. VIEW STUDENT PROGRESS
 * GET /api/institution/:id/students/:student_id/progress
 */
export const getStudentProgress = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { student_id } = req.params;

  const userRes = await query(
    `SELECT u.id, u.name, u.email, u.roll_number, b.name AS batch_name
     FROM users u
     LEFT JOIN batches b ON b.id = u.batch_id
     WHERE u.id = $1 AND u.institution_id = $2`,
    [Number(student_id), instId]
  );
  if (userRes.rowCount === 0) throw ApiError.notFound('Student not found in this institution');

  const student = userRes.rows[0];

  const attemptsRes = await query(
    `SELECT * FROM (
       SELECT 
         at.id, 
         at.assessment_id AS test_id, 
         COALESCE(a.title, t.test_name, 'Assessment') AS test_name, 
         COALESCE(s.marks_obtained, s.percentage, 0)::numeric AS score, 
         COALESCE(s.total_marks, t.max_marks, 200)::numeric AS max_marks, 
         COALESCE(s.percentage, 0)::numeric AS percentage, 
         at.submitted_at, 
         COALESCE(s.rank, 1) AS institute_rank
       FROM attempts at
       LEFT JOIN assessments a ON a.id = at.assessment_id
       LEFT JOIN tests t ON t.id = at.assessment_id
       LEFT JOIN scores s ON s.attempt_id = at.id
       WHERE at.candidate_id = $1 AND at.submitted_at IS NOT NULL

       UNION ALL

       SELECT 
         ta.id, 
         ta.test_id, 
         t.test_name, 
         COALESCE(ta.score, ts.marks_obtained, 0)::numeric AS score, 
         COALESCE(ta.max_marks, ts.total_marks, 200)::numeric AS max_marks, 
         COALESCE(ta.percentage, ts.percentage, 0)::numeric AS percentage, 
         ta.submitted_at, 
         ta.institute_rank
       FROM test_attempts ta
       JOIN tests t ON t.id = ta.test_id
       LEFT JOIN scores ts ON ts.attempt_id = ta.id
       WHERE ta.student_id = $1 AND ta.submitted_at IS NOT NULL
     ) sub
     ORDER BY submitted_at ASC`,
    [Number(student_id)]
  );

  const assignedCountRes = await query(
    `SELECT COUNT(DISTINCT ta.test_id)::int AS cnt
     FROM test_assignments ta
     WHERE (ta.assigned_to_type = 'institution' AND ta.assigned_to_id = $1)
        OR (ta.assigned_to_type = 'student' AND ta.assigned_to_id = $2)`,
    [instId, Number(student_id)]
  );

  const attemptedCount = attemptsRes.rows.length;
  const assignedCount = Math.max(attemptedCount, assignedCountRes.rows[0]?.cnt || 0);

  res.json({
    success: true,
    student,
    stats: {
      tests_assigned: assignedCount,
      tests_attempted: attemptedCount,
      completion_rate: assignedCount > 0 ? Math.round((attemptedCount / assignedCount) * 100) : 0,
      average_percentage: attemptedCount > 0
        ? Number((attemptsRes.rows.reduce((acc, r) => acc + Number(r.percentage), 0) / attemptedCount).toFixed(2))
        : 0,
    },
    attempts: attemptsRes.rows,
  });
});

/**
 * 7b. COMPREHENSIVE ADMIN VIEW OF INDIVIDUAL STUDENT ANALYTICS
 * GET /api/institution/:id/students/:student_id/analytics
 */
export const getInstitutionStudentAnalytics = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const studentId = Number(req.params.student_id);
  if (!studentId || Number.isNaN(studentId)) {
    throw ApiError.badRequest('Invalid student ID');
  }

  const userRes = await query(
    `SELECT u.id, u.name, u.email, u.roll_number, u.is_blocked, u.created_at,
            COALESCE(u.raw_password, sp.raw_password, '') AS raw_password,
            u.batch_id,
            COALESCE(b.batch_name, b.name, 'General Batch') AS batch_name,
            b.target_exam AS batch_stream,
            sp.phone AS mobile,
            COALESCE(sp.class, 'Class 12') AS class_level,
            COALESCE(sp.target_exam, b.target_exam, 'NEET') AS target_exam,
            sp.status AS student_status
     FROM users u
     LEFT JOIN batches b ON b.id = u.batch_id
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     WHERE u.id = $1 AND u.institution_id = $2 AND u.role = 'candidate'`,
    [studentId, instId]
  );
  if (userRes.rowCount === 0) {
    throw ApiError.notFound('Student not found in this institution');
  }

  const student = userRes.rows[0];
  const batchIdNum = student.batch_id ? Number(student.batch_id) : null;

  const [
    attemptsRes,
    assignedTestsRes,
    rankRes,
    batchTrendRes,
    subjectRes,
    batchSubjectRes,
    chapterRes,
    paperCheckingRes,
    ebooksRes,
    messagesRes,
  ] = await Promise.all([
    query(
      `SELECT * FROM (
         SELECT
           at.id AS attempt_id,
           at.assessment_id AS test_id,
           COALESCE(a.title, t.test_name, CONCAT('Assessment #', at.assessment_id)) AS test_name,
           COALESCE(s.marks_obtained, 0)::numeric AS score,
           COALESCE(s.total_marks, t.max_marks, 100)::numeric AS max_marks,
           COALESCE(s.percentage, 0)::numeric AS percentage,
           COALESCE(s.correct_count, 0)::int AS correct_count,
           COALESCE(s.wrong_count, 0)::int AS wrong_count,
           COALESCE(s.unattempted_count, 0)::int AS unattempted_count,
           at.submitted_at,
           'cbt'::text AS source
         FROM attempts at
         LEFT JOIN assessments a ON a.id = at.assessment_id
         LEFT JOIN tests t ON t.id = at.assessment_id
         LEFT JOIN scores s ON s.attempt_id = at.id
         WHERE at.candidate_id = $1 AND at.submitted_at IS NOT NULL

         UNION ALL

         SELECT
           ta.id AS attempt_id,
           ta.test_id,
           COALESCE(t.test_name, t.title, CONCAT('Test #', ta.test_id)) AS test_name,
           COALESCE(ta.score, ts.marks_obtained, 0)::numeric AS score,
           COALESCE(ta.max_marks, ts.total_marks, t.max_marks, 100)::numeric AS max_marks,
           COALESCE(ta.percentage, ts.percentage, 0)::numeric AS percentage,
           0::int AS correct_count,
           0::int AS wrong_count,
           0::int AS unattempted_count,
           ta.submitted_at,
           'cbt'::text AS source
         FROM test_attempts ta
         LEFT JOIN tests t ON t.id = ta.test_id
         LEFT JOIN scores ts ON ts.attempt_id = ta.id
         WHERE ta.student_id = $1 AND ta.submitted_at IS NOT NULL
       ) sub
       ORDER BY submitted_at ASC`,
      [studentId]
    ).catch((err) => { console.error('[getInstitutionStudentAnalytics] attemptsRes error:', err.message); return { rows: [] }; }),

    query(
      `SELECT DISTINCT ta.test_id,
              COALESCE(t.test_name, t.title, a.title, CONCAT('Test #', ta.test_id)) AS test_name
       FROM test_assignments ta
       LEFT JOIN tests t ON t.id = ta.test_id
       LEFT JOIN assessments a ON a.id = ta.test_id
       WHERE (ta.assigned_to_type = 'institution' AND ta.assigned_to_id = $1)
          OR ($2::int IS NOT NULL AND ta.assigned_to_type = 'batch' AND ta.assigned_to_id = $2)
          OR (ta.assigned_to_type = 'student' AND ta.assigned_to_id = $3)
       ORDER BY ta.test_id ASC`,
      [instId, batchIdNum, studentId]
    ).catch((err) => { console.error('[getInstitutionStudentAnalytics] assignedTestsRes error:', err.message); return { rows: [] }; }),

    query(
      `WITH combined AS (
         SELECT at.candidate_id AS student_id, COALESCE(s.percentage, 0)::numeric AS pct
         FROM attempts at
         JOIN users u ON u.id = at.candidate_id
         LEFT JOIN scores s ON s.attempt_id = at.id
         WHERE u.institution_id = $1 AND u.role = 'candidate' AND at.submitted_at IS NOT NULL
         UNION ALL
         SELECT ta.student_id, COALESCE(ta.percentage, 0)::numeric AS pct
         FROM test_attempts ta
         JOIN users u ON u.id = ta.student_id
         WHERE u.institution_id = $1 AND u.role = 'candidate' AND ta.submitted_at IS NOT NULL
       ),
       per_student AS (
         SELECT u.id AS student_id,
                u.batch_id,
                COALESCE(AVG(c.pct), 0) AS avg_pct,
                COUNT(c.pct)::int AS attempt_cnt
         FROM users u
         LEFT JOIN combined c ON c.student_id = u.id
         WHERE u.institution_id = $1 AND u.role = 'candidate'
         GROUP BY u.id, u.batch_id
       ),
       ranked AS (
         SELECT student_id, batch_id, avg_pct, attempt_cnt,
                RANK() OVER (ORDER BY avg_pct DESC, attempt_cnt DESC, student_id ASC) AS inst_rank,
                COUNT(*) OVER () AS inst_total,
                RANK() OVER (PARTITION BY batch_id ORDER BY avg_pct DESC, attempt_cnt DESC, student_id ASC) AS batch_rank,
                COUNT(*) OVER (PARTITION BY batch_id) AS batch_total
         FROM per_student
       )
       SELECT inst_rank::int, inst_total::int, batch_rank::int, batch_total::int
       FROM ranked
       WHERE student_id = $2`,
      [instId, studentId]
    ).catch(() => ({ rows: [] })),

    query(
      `WITH combined AS (
         SELECT at.assessment_id AS test_id,
                COALESCE(a.title, t.test_name, CONCAT('Test #', at.assessment_id)) AS test_name,
                at.submitted_at::date AS test_date,
                COALESCE(s.percentage, 0)::numeric AS pct
         FROM attempts at
         JOIN users u ON u.id = at.candidate_id
         LEFT JOIN assessments a ON a.id = at.assessment_id
         LEFT JOIN tests t ON t.id = at.assessment_id
         LEFT JOIN scores s ON s.attempt_id = at.id
         WHERE u.institution_id = $1 AND u.role = 'candidate'
           AND ($2::int IS NULL OR u.batch_id = $2)
           AND at.submitted_at IS NOT NULL
         UNION ALL
         SELECT ta.test_id,
                COALESCE(t.test_name, t.title, CONCAT('Test #', ta.test_id)) AS test_name,
                ta.submitted_at::date AS test_date,
                COALESCE(ta.percentage, 0)::numeric AS pct
         FROM test_attempts ta
         JOIN users u ON u.id = ta.student_id
         LEFT JOIN tests t ON t.id = ta.test_id
         WHERE u.institution_id = $1 AND u.role = 'candidate'
           AND ($2::int IS NULL OR u.batch_id = $2)
           AND ta.submitted_at IS NOT NULL
       )
       SELECT test_id, MAX(test_name) AS test_name, MIN(test_date) AS test_date, ROUND(AVG(pct), 1)::numeric AS batch_average
       FROM combined
       GROUP BY test_id
       ORDER BY MIN(test_date) ASC`,
      [instId, batchIdNum]
    ).catch(() => ({ rows: [] })),

    query(
      `WITH attempt_q AS (
         SELECT
           at.submitted_at,
           DENSE_RANK() OVER (ORDER BY at.submitted_at DESC) AS recency_rank,
           COALESCE(NULLIF(TRIM(q.subject), ''), NULLIF(TRIM(s_subj.name), ''), NULLIF(TRIM(sec.name), ''), NULLIF(TRIM(q.bank_category), ''), NULLIF(TRIM(a.subject), ''), 'General') AS raw_subject,
           CASE WHEN ans.id IS NOT NULL AND (ans.selected_index IS NOT NULL OR ans.numeric_answer IS NOT NULL OR (ans.selected_indices IS NOT NULL AND jsonb_array_length(CASE WHEN jsonb_typeof(ans.selected_indices) = 'array' THEN ans.selected_indices ELSE '[]'::jsonb END) > 0)) THEN 1 ELSE 0 END AS is_attempted,
           CASE
             WHEN q.question_type IN ('mcq', 'single_choice', 'assertion_reason') AND ans.selected_index IS NOT NULL AND ans.selected_index = q.correct_index THEN 1
             WHEN q.question_type IN ('integer', 'numerical') AND ans.numeric_answer IS NOT NULL AND abs(ans.numeric_answer - q.numeric_answer) <= COALESCE(q.numerical_tolerance, 0.01) THEN 1
             WHEN q.question_type = 'multi_select' AND ans.selected_indices IS NOT NULL AND ans.selected_indices = q.correct_indices THEN 1
             ELSE 0
           END AS is_correct
         FROM attempts at
         JOIN assessments a ON a.id = at.assessment_id
         JOIN questions q ON q.assessment_id = at.assessment_id
         LEFT JOIN answers ans ON ans.attempt_id = at.id AND ans.question_id = q.id
         LEFT JOIN subjects s_subj ON s_subj.id = q.subject_id
         LEFT JOIN assessment_sections sec ON sec.id = q.section_id
         WHERE at.candidate_id = $1 AND at.submitted_at IS NOT NULL

         UNION ALL

         SELECT
           ta.submitted_at,
           DENSE_RANK() OVER (ORDER BY ta.submitted_at DESC) AS recency_rank,
           COALESCE(NULLIF(TRIM(elem->>'subject'), ''), 'General') AS raw_subject,
           CASE WHEN (elem->>'isAttempted')::boolean = true OR elem->>'selectedOption' IS NOT NULL THEN 1 ELSE 0 END AS is_attempted,
           CASE WHEN (elem->>'isCorrect')::boolean = true THEN 1 ELSE 0 END AS is_correct
         FROM test_attempts ta
         CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ta.question_responses) = 'array' THEN ta.question_responses ELSE '[]'::jsonb END) AS elem
         WHERE ta.student_id = $1 AND ta.submitted_at IS NOT NULL
       ),
       normalized AS (
         SELECT
           CASE
             WHEN LOWER(raw_subject) LIKE '%phys%' THEN 'Physics'
             WHEN LOWER(raw_subject) LIKE '%chem%' THEN 'Chemistry'
             WHEN LOWER(raw_subject) LIKE '%math%' THEN 'Mathematics'
             WHEN LOWER(raw_subject) LIKE '%bio%' OR LOWER(raw_subject) LIKE '%botany%' OR LOWER(raw_subject) LIKE '%zoology%' THEN 'Biology'
             ELSE raw_subject
           END AS subject,
           recency_rank,
           is_attempted,
           is_correct
         FROM attempt_q
       )
       SELECT subject,
              COUNT(*)::int AS total_questions,
              SUM(is_attempted)::int AS attempted_count,
              SUM(is_correct)::int AS correct_count,
              COALESCE(ROUND((SUM(is_correct)::numeric / NULLIF(SUM(is_attempted), 0)) * 100, 1), 0) AS overall_accuracy,
              COALESCE(ROUND((SUM(CASE WHEN recency_rank <= 3 THEN is_correct ELSE 0 END)::numeric / NULLIF(SUM(CASE WHEN recency_rank <= 3 THEN is_attempted ELSE 0 END), 0)) * 100, 1), 0) AS recent_accuracy
       FROM normalized
       GROUP BY subject
       ORDER BY total_questions DESC`,
      [studentId]
    ).catch(() => ({ rows: [] })),

    query(
      `WITH attempt_q AS (
         SELECT
           COALESCE(NULLIF(TRIM(q.subject), ''), NULLIF(TRIM(s_subj.name), ''), NULLIF(TRIM(sec.name), ''), NULLIF(TRIM(q.bank_category), ''), NULLIF(TRIM(a.subject), ''), 'General') AS raw_subject,
           CASE WHEN ans.id IS NOT NULL AND (ans.selected_index IS NOT NULL OR ans.numeric_answer IS NOT NULL OR (ans.selected_indices IS NOT NULL AND jsonb_array_length(CASE WHEN jsonb_typeof(ans.selected_indices) = 'array' THEN ans.selected_indices ELSE '[]'::jsonb END) > 0)) THEN 1 ELSE 0 END AS is_attempted,
           CASE
             WHEN q.question_type IN ('mcq', 'single_choice', 'assertion_reason') AND ans.selected_index IS NOT NULL AND ans.selected_index = q.correct_index THEN 1
             WHEN q.question_type IN ('integer', 'numerical') AND ans.numeric_answer IS NOT NULL AND abs(ans.numeric_answer - q.numeric_answer) <= COALESCE(q.numerical_tolerance, 0.01) THEN 1
             WHEN q.question_type = 'multi_select' AND ans.selected_indices IS NOT NULL AND ans.selected_indices = q.correct_indices THEN 1
             ELSE 0
           END AS is_correct
         FROM attempts at
         JOIN users u ON u.id = at.candidate_id
         JOIN assessments a ON a.id = at.assessment_id
         JOIN questions q ON q.assessment_id = at.assessment_id
         LEFT JOIN answers ans ON ans.attempt_id = at.id AND ans.question_id = q.id
         LEFT JOIN subjects s_subj ON s_subj.id = q.subject_id
         LEFT JOIN assessment_sections sec ON sec.id = q.section_id
         WHERE u.institution_id = $1 AND u.role = 'candidate' AND ($2::int IS NULL OR u.batch_id = $2) AND at.submitted_at IS NOT NULL

         UNION ALL

         SELECT
           COALESCE(NULLIF(TRIM(elem->>'subject'), ''), 'General') AS raw_subject,
           CASE WHEN (elem->>'isAttempted')::boolean = true OR elem->>'selectedOption' IS NOT NULL THEN 1 ELSE 0 END AS is_attempted,
           CASE WHEN (elem->>'isCorrect')::boolean = true THEN 1 ELSE 0 END AS is_correct
         FROM test_attempts ta
         JOIN users u ON u.id = ta.student_id
         CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ta.question_responses) = 'array' THEN ta.question_responses ELSE '[]'::jsonb END) AS elem
         WHERE u.institution_id = $1 AND u.role = 'candidate' AND ($2::int IS NULL OR u.batch_id = $2) AND ta.submitted_at IS NOT NULL
       ),
       normalized AS (
         SELECT
           CASE
             WHEN LOWER(raw_subject) LIKE '%phys%' THEN 'Physics'
             WHEN LOWER(raw_subject) LIKE '%chem%' THEN 'Chemistry'
             WHEN LOWER(raw_subject) LIKE '%math%' THEN 'Mathematics'
             WHEN LOWER(raw_subject) LIKE '%bio%' OR LOWER(raw_subject) LIKE '%botany%' OR LOWER(raw_subject) LIKE '%zoology%' THEN 'Biology'
             ELSE raw_subject
           END AS subject,
           is_attempted,
           is_correct
         FROM attempt_q
       )
       SELECT subject,
              COALESCE(ROUND((SUM(is_correct)::numeric / NULLIF(SUM(is_attempted), 0)) * 100, 1), 0) AS batch_average
       FROM normalized
       GROUP BY subject`,
      [instId, batchIdNum]
    ).catch(() => ({ rows: [] })),

    query(
      `WITH attempt_ch AS (
         SELECT
           COALESCE(NULLIF(TRIM(ch.name), ''), NULLIF(TRIM(q.topic), ''), NULLIF(TRIM(q.bank_category), '')) AS raw_chapter,
           COALESCE(NULLIF(TRIM(q.subject), ''), NULLIF(TRIM(s_subj.name), ''), NULLIF(TRIM(sec.name), ''), NULLIF(TRIM(a.subject), ''), 'General') AS raw_subject,
           CASE WHEN ans.id IS NOT NULL AND (ans.selected_index IS NOT NULL OR ans.numeric_answer IS NOT NULL OR (ans.selected_indices IS NOT NULL AND jsonb_array_length(CASE WHEN jsonb_typeof(ans.selected_indices) = 'array' THEN ans.selected_indices ELSE '[]'::jsonb END) > 0)) THEN 1 ELSE 0 END AS is_attempted,
           CASE
             WHEN q.question_type IN ('mcq', 'single_choice', 'assertion_reason') AND ans.selected_index IS NOT NULL AND ans.selected_index = q.correct_index THEN 1
             WHEN q.question_type IN ('integer', 'numerical') AND ans.numeric_answer IS NOT NULL AND abs(ans.numeric_answer - q.numeric_answer) <= COALESCE(q.numerical_tolerance, 0.01) THEN 1
             WHEN q.question_type = 'multi_select' AND ans.selected_indices IS NOT NULL AND ans.selected_indices = q.correct_indices THEN 1
             ELSE 0
           END AS is_correct
         FROM attempts at
         JOIN assessments a ON a.id = at.assessment_id
         JOIN questions q ON q.assessment_id = at.assessment_id
         LEFT JOIN answers ans ON ans.attempt_id = at.id AND ans.question_id = q.id
         LEFT JOIN chapters ch ON ch.id = q.chapter_id
         LEFT JOIN subjects s_subj ON s_subj.id = q.subject_id
         LEFT JOIN assessment_sections sec ON sec.id = q.section_id
         WHERE at.candidate_id = $1 AND at.submitted_at IS NOT NULL

         UNION ALL

         SELECT
           COALESCE(NULLIF(TRIM(elem->>'chapter'), ''), NULLIF(TRIM(elem->>'topic'), '')) AS raw_chapter,
           COALESCE(NULLIF(TRIM(elem->>'subject'), ''), 'General') AS raw_subject,
           CASE WHEN (elem->>'isAttempted')::boolean = true OR elem->>'selectedOption' IS NOT NULL THEN 1 ELSE 0 END AS is_attempted,
           CASE WHEN (elem->>'isCorrect')::boolean = true THEN 1 ELSE 0 END AS is_correct
         FROM test_attempts ta
         CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ta.question_responses) = 'array' THEN ta.question_responses ELSE '[]'::jsonb END) AS elem
         WHERE ta.student_id = $1 AND ta.submitted_at IS NOT NULL
       ),
       normalized AS (
         SELECT raw_chapter AS chapter,
                CASE
                  WHEN LOWER(raw_subject) LIKE '%phys%' THEN 'Physics'
                  WHEN LOWER(raw_subject) LIKE '%chem%' THEN 'Chemistry'
                  WHEN LOWER(raw_subject) LIKE '%math%' THEN 'Mathematics'
                  WHEN LOWER(raw_subject) LIKE '%bio%' OR LOWER(raw_subject) LIKE '%botany%' OR LOWER(raw_subject) LIKE '%zoology%' THEN 'Biology'
                  ELSE raw_subject
                END AS subject,
                is_attempted,
                is_correct
         FROM attempt_ch
         WHERE raw_chapter IS NOT NULL AND raw_chapter <> ''
       )
       SELECT chapter, subject,
              COUNT(*)::int AS total_questions,
              SUM(is_attempted)::int AS attempted_count,
              SUM(is_correct)::int AS correct_count,
              COALESCE(ROUND((SUM(is_correct)::numeric / NULLIF(SUM(is_attempted), 0)) * 100, 1), 0) AS accuracy_rate
       FROM normalized
       GROUP BY chapter, subject
       ORDER BY accuracy_rate ASC, attempted_count DESC`,
      [studentId]
    ).catch(() => ({ rows: [] })),

    query(
      `SELECT id, exam_name, subject, paper_title, status, report_status,
              summary_metrics, report_payload, teacher_guidance, shared_at, created_at
       FROM paper_checking_jobs
       WHERE student_id = $1 AND institution_id = $2
       ORDER BY created_at DESC`,
      [studentId, instId]
    ).catch(() => ({ rows: [] })),

    query(
      `SELECT e.id, e.title, e.subject, e.category, ea.assigned_at, ea.assigned_to_type
       FROM ebook_assignments ea
       JOIN ebooks e ON e.id = ea.ebook_id
       WHERE (ea.assigned_to_type = 'institution' AND ea.assigned_to_id = $1)
          OR ($2::int IS NOT NULL AND ea.assigned_to_type = 'batch' AND ea.assigned_to_id = $2)
          OR (ea.assigned_to_type = 'student' AND ea.assigned_to_id = $3)
       ORDER BY ea.assigned_at DESC
       LIMIT 20`,
      [instId, batchIdNum, studentId]
    ).catch(() => ({ rows: [] })),

    query(
      `SELECT id, title, body, type, is_read, created_at
       FROM notifications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 20`,
      [studentId]
    ).catch(() => ({ rows: [] })),
  ]);

  const attempts = attemptsRes.rows || [];
  const totalAttemptedTests = attempts.length;
  const distinctAttemptedTestIds = new Set(attempts.map((a) => String(a.test_id)));
  const assignedList = assignedTestsRes.rows || [];
  const totalAssignedTests = Math.max(totalAttemptedTests, assignedList.length);
  const missedTests = Math.max(0, assignedList.length - distinctAttemptedTestIds.size);

  const recent3 = attempts.slice(-3);
  const prev3 = attempts.slice(-6, -3);
  const avgLast3 = recent3.length > 0
    ? Number((recent3.reduce((s, r) => s + Number(r.percentage || 0), 0) / recent3.length).toFixed(1))
    : 0;
  const prev3Avg = prev3.length > 0
    ? Number((prev3.reduce((s, r) => s + Number(r.percentage || 0), 0) / prev3.length).toFixed(1))
    : null;
  const prev3Delta = prev3Avg !== null ? Number((avgLast3 - prev3Avg).toFixed(1)) : null;

  const overallAvg = totalAttemptedTests > 0
    ? Number((attempts.reduce((s, r) => s + Number(r.percentage || 0), 0) / totalAttemptedTests).toFixed(1))
    : 0;
  const bestScore = totalAttemptedTests > 0
    ? Number(Math.max(...attempts.map((r) => Number(r.percentage || 0))).toFixed(1))
    : 0;

  const rankRow = rankRes.rows[0] || {};
  const instTotal = Number(rankRow.inst_total || 1);
  const instRank = Number(rankRow.inst_rank || 1);
  const instPercentile = instTotal > 1
    ? Math.max(1, Math.round(((instTotal - instRank) / Math.max(1, instTotal - 1)) * 100))
    : 100;

  // Build score trend combining student attempts and batch averages (with gaps for missed tests)
  const studentByTestId = new Map();
  for (const a of attempts) {
    studentByTestId.set(String(a.test_id), a);
  }
  const batchByTestId = new Map();
  for (const b of batchTrendRes.rows || []) {
    batchByTestId.set(String(b.test_id), Number(b.batch_average || 0));
  }

  const trendPoints = [];
  const seenTrendTestIds = new Set();
  for (const a of attempts) {
    seenTrendTestIds.add(String(a.test_id));
    trendPoints.push({
      test_id: a.test_id,
      test_name: a.test_name,
      test_date: a.submitted_at,
      student_score: Number(Number(a.percentage || 0).toFixed(1)),
      batch_average: batchByTestId.has(String(a.test_id)) ? batchByTestId.get(String(a.test_id)) : null,
      attempted: true,
    });
  }
  for (const b of batchTrendRes.rows || []) {
    if (!seenTrendTestIds.has(String(b.test_id))) {
      seenTrendTestIds.add(String(b.test_id));
      trendPoints.push({
        test_id: b.test_id,
        test_name: b.test_name,
        test_date: b.test_date,
        student_score: null,
        batch_average: Number(b.batch_average || 0),
        attempted: false,
      });
    }
  }
  trendPoints.sort((a, b) => new Date(a.test_date || 0) - new Date(b.test_date || 0));

  // Subject accuracy with batch tick comparison
  const batchSubjMap = new Map();
  for (const bs of batchSubjectRes.rows || []) {
    batchSubjMap.set(bs.subject, Number(bs.batch_average || 0));
  }
  const subjectAccuracy = (subjectRes.rows || []).map((s) => ({
    subject: s.subject,
    student_accuracy: Number(s.recent_accuracy || s.overall_accuracy || 0),
    overall_accuracy: Number(s.overall_accuracy || 0),
    batch_average: batchSubjMap.has(s.subject) ? batchSubjMap.get(s.subject) : null,
    total_questions: s.total_questions,
    attempted_count: s.attempted_count,
    correct_count: s.correct_count,
  }));

  // Chapter threshold analysis (< 60% Needs revision; >= 60% or top strongest in Strongest)
  const rawChapters = (chapterRes.rows || []).map((c) => ({
    chapter: c.chapter,
    subject: c.subject,
    total_questions: c.total_questions,
    attempted_count: c.attempted_count,
    correct_count: c.correct_count,
    accuracy: Number(c.accuracy_rate || 0),
  }));
  const needsRevisionChapters = rawChapters
    .filter((c) => c.accuracy < 60 && c.attempted_count > 0)
    .sort((a, b) => a.accuracy - b.accuracy || b.attempted_count - a.attempted_count);
  const strongestChapters = rawChapters
    .filter((c) => c.accuracy >= 60 && c.attempted_count > 0)
    .sort((a, b) => b.accuracy - a.accuracy || b.attempted_count - a.attempted_count);

  const paperCheckingJobs = paperCheckingRes.rows || [];

  // Last active timestamp from latest attempt, paper check, or account creation
  const lastAttemptDate = attempts.length > 0 ? attempts[attempts.length - 1].submitted_at : null;
  const lastPaperDate = paperCheckingJobs.length > 0 ? paperCheckingJobs[0].created_at : null;
  const activityCandidates = [lastAttemptDate, lastPaperDate, student.created_at]
    .filter(Boolean)
    .map((d) => new Date(d).getTime())
    .filter((t) => !Number.isNaN(t));
  const lastActiveAt = activityCandidates.length > 0 ? new Date(Math.max(...activityCandidates)).toISOString() : student.created_at;

  // Recommendations ("What to do next")
  const recommendations = [];
  if (totalAttemptedTests === 0 && paperCheckingJobs.length === 0) {
    recommendations.push({
      id: 'no-attempts',
      tone: 'warning',
      title: 'No tests completed yet',
      description: 'Send a reminder or assign an introductory mock test to start tracking progress.',
      action_type: 'reminder',
    });
  } else if (missedTests >= 2 || (prev3Delta !== null && prev3Delta <= -8) || avgLast3 < 40) {
    recommendations.push({
      id: 'needs-followup',
      tone: 'warning',
      title: 'Needs follow-up',
      description:
        missedTests >= 2
          ? `${missedTests} assigned tests were missed. Check engagement or send a nudge.`
          : prev3Delta !== null && prev3Delta <= -8
            ? `Score dropped ${Math.abs(prev3Delta)} pts over the last 3 tests.`
            : `Last 3-test average is ${avgLast3}%. Schedule a revision check-in.`,
      action_type: 'reminder',
    });
  } else {
    recommendations.push({
      id: 'on-track',
      tone: 'ok',
      title: 'On track',
      description: 'No follow-up rule applies right now.',
      action_type: null,
    });
  }

  const weakestChapter = needsRevisionChapters[0] || null;
  if (weakestChapter) {
    recommendations.push({
      id: 'weakest-chapter',
      tone: 'chapter',
      title: `Weakest chapter: ${weakestChapter.chapter}`,
      description: `${Math.round(weakestChapter.accuracy)}% accuracy in ${weakestChapter.subject}. Assign a chapter test or revision eBook.`,
      subject: weakestChapter.subject,
      chapter: weakestChapter.chapter,
      action_type: 'assign_chapter',
    });
  }

  res.json({
    success: true,
    student: {
      ...student,
      stream: student.target_exam || student.batch_stream || 'NEET',
      last_active_at: lastActiveAt,
    },
    summary: {
      avg_last_3: avgLast3,
      prev_3_delta: prev3Delta,
      overall_avg: overallAvg,
      best_score: bestScore,
      rank_in_batch: Number(rankRow.batch_rank || 1),
      batch_size: Number(rankRow.batch_total || 1),
      institute_rank: instRank,
      institute_size: instTotal,
      institute_percentile: instPercentile,
      tests_attempted: totalAttemptedTests,
      tests_assigned: totalAssignedTests,
      missed_tests: missedTests,
      paper_checking_count: paperCheckingJobs.length,
      last_active_at: lastActiveAt,
      joined_at: student.created_at,
    },
    score_trend: trendPoints,
    recommendations,
    subject_accuracy: subjectAccuracy,
    chapters: {
      threshold: 60,
      needs_revision: needsRevisionChapters.slice(0, 6),
      strongest: strongestChapters.slice(0, 6),
      all: rawChapters,
    },
    tests_and_results: {
      cbt_attempts: [...attempts].reverse(),
      paper_checking_reports: paperCheckingJobs.map((p) => ({
        id: p.id,
        paper_title: p.paper_title,
        exam_name: p.exam_name,
        subject: p.subject,
        status: p.status,
        report_status: p.report_status,
        summary_metrics: p.summary_metrics || {},
        teacher_guidance: p.teacher_guidance || {},
        report_payload: p.report_payload || null,
        shared_at: p.shared_at,
        created_at: p.created_at,
      })),
    },
    learning_activity: {
      assigned_ebooks: ebooksRes.rows || [],
      study_plans: paperCheckingJobs
        .filter((p) => p.teacher_guidance && (p.teacher_guidance.study_plan?.length || p.teacher_guidance.learn_more_topics?.length || p.teacher_guidance.overall_remarks))
        .map((p) => ({
          job_id: p.id,
          paper_title: p.paper_title,
          subject: p.subject,
          teacher_guidance: p.teacher_guidance,
          created_at: p.created_at,
        })),
    },
    account_and_messages: {
      notifications: messagesRes.rows || [],
    },
  });
});

/**
 * 8. INSTITUTE PERFORMANCE ANALYTICS
 * GET /api/institution/:id/analytics?test_id=X&batch_id=Y
 */
export const getInstitutionAnalytics = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id) || 1;
  const { test_id, batch_id } = req.query;

  let taWhere = `WHERE u.institution_id = $1 AND u.role = 'candidate'`;
  let atWhere = `WHERE u.institution_id = $1 AND u.role = 'candidate'`;
  let batchFilter = '';
  const params = [instId];

  if (test_id && test_id !== 'All' && !isNaN(Number(test_id))) {
    params.push(Number(test_id));
    taWhere += ` AND ta.test_id = $${params.length}`;
    atWhere += ` AND at.assessment_id = $${params.length}`;
  }

  if (batch_id && batch_id !== 'All') {
    params.push(batch_id);
    const bf = ` AND (b.id::text = $${params.length} OR b.batch_name = $${params.length} OR b.name = $${params.length})`;
    taWhere += bf;
    atWhere += bf;
    batchFilter = bf;
  }

  const [aggRes, studentCountRes, batchAggRes, subjectAggRes, chapterAggRes, paperResultsRes, trendRes] = await Promise.all([
    query(
      `WITH combined AS (
         SELECT ta.test_id, ta.student_id, ta.submitted_at, ta.score, ta.percentage
         FROM test_attempts ta
         JOIN users u ON u.id = ta.student_id
         LEFT JOIN batches b ON b.id = u.batch_id
         ${taWhere} AND ta.submitted_at IS NOT NULL
         UNION ALL
         SELECT at.assessment_id AS test_id, at.candidate_id AS student_id, at.submitted_at, s.marks_obtained AS score, s.percentage
         FROM attempts at
         JOIN scores s ON s.attempt_id = at.id
         JOIN users u ON u.id = at.candidate_id
         LEFT JOIN batches b ON b.id = u.batch_id
         ${atWhere} AND at.submitted_at IS NOT NULL
       )
       SELECT 
         COALESCE(ROUND(AVG(combined.percentage), 2), 0) AS average_score,
         COALESCE(ROUND(MAX(combined.percentage), 2), 0) AS highest_score,
         COUNT(DISTINCT combined.student_id)::int AS active_students,
         COUNT(combined.student_id)::int AS total_test_attempts
       FROM combined`,
      params
    ),
    query(
      `SELECT COUNT(*)::int AS total_students 
       FROM users u 
       LEFT JOIN batches b ON b.id = u.batch_id 
       WHERE u.institution_id = $1 AND u.role = 'candidate' ${batchFilter}`,
      batch_id && batch_id !== 'All' ? [instId, batch_id] : [instId]
    ),
    query(
      `WITH combined_attempts AS (
         SELECT 
           u.batch_id,
           ta.student_id,
           ta.percentage
         FROM test_attempts ta
         JOIN users u ON u.id = ta.student_id
         LEFT JOIN batches b ON b.id = u.batch_id
         ${taWhere} AND ta.submitted_at IS NOT NULL

         UNION ALL

         SELECT 
           u.batch_id,
           at.candidate_id AS student_id,
           s.percentage
         FROM attempts at
         JOIN scores s ON s.attempt_id = at.id
         JOIN users u ON u.id = at.candidate_id
         LEFT JOIN batches b ON b.id = u.batch_id
         ${atWhere} AND at.submitted_at IS NOT NULL
       )
       SELECT 
         b.id AS batch_id,
         COALESCE(b.batch_name, b.name, 'Default Batch') AS batch_name,
         COALESCE(NULLIF(TRIM(b.target_exam), ''), 'General') AS target_exam,
         COUNT(DISTINCT u.id)::int AS total_students,
         COUNT(DISTINCT ca.student_id)::int AS active_students,
         COALESCE(ROUND(AVG(ca.percentage), 2), 0) AS avg_score,
         COALESCE(ROUND(MAX(ca.percentage), 2), 0) AS highest_score
       FROM batches b
       LEFT JOIN users u ON u.batch_id = b.id AND u.institution_id = $1 AND u.role = 'candidate'
       LEFT JOIN combined_attempts ca ON ca.batch_id = b.id
       WHERE b.institution_id = $1
       GROUP BY b.id, b.name, b.batch_name, b.target_exam
       ORDER BY b.name ASC`,
      params
    ),
    query(
      `WITH attempt_questions AS (
         -- Source 1: Standard assessment attempts
         SELECT 
           at.assessment_id AS test_id,
           COALESCE(
             NULLIF(TRIM(q.subject), ''),
             NULLIF(TRIM(s_subj.name), ''),
             NULLIF(TRIM(sec.name), ''),
             NULLIF(TRIM(q.bank_category), ''),
             NULLIF(TRIM(a.subject), ''),
             'General'
           ) AS raw_subject,
           COALESCE(q.marks, 4) AS q_marks,
           CASE
             WHEN ans.id IS NOT NULL AND (
               ans.selected_index IS NOT NULL 
               OR ans.numeric_answer IS NOT NULL 
               OR (ans.selected_indices IS NOT NULL AND jsonb_array_length(CASE WHEN jsonb_typeof(ans.selected_indices) = 'array' THEN ans.selected_indices ELSE '[]'::jsonb END) > 0)
             ) THEN 1
             ELSE 0
           END AS is_attempted,
           CASE
             WHEN q.question_type IN ('mcq', 'single_choice', 'assertion_reason') 
               AND ans.selected_index IS NOT NULL 
               AND ans.selected_index = q.correct_index THEN 1
             WHEN q.question_type IN ('integer', 'numerical') 
               AND ans.numeric_answer IS NOT NULL 
               AND abs(ans.numeric_answer - q.numeric_answer) <= COALESCE(q.numerical_tolerance, 0.01) THEN 1
             WHEN q.question_type = 'multi_select'
               AND ans.selected_indices IS NOT NULL
               AND ans.selected_indices = q.correct_indices THEN 1
             ELSE 0
           END AS is_correct,
           COALESCE(a.negative_marking, false) AS neg_enabled,
           COALESCE(a.negative_marks_per_wrong, 1) AS neg_penalty
         FROM attempts at
         JOIN assessments a ON a.id = at.assessment_id
         JOIN users u ON u.id = at.candidate_id
         LEFT JOIN batches b ON b.id = u.batch_id
         JOIN questions q ON q.assessment_id = at.assessment_id
         LEFT JOIN answers ans ON ans.attempt_id = at.id AND ans.question_id = q.id
         LEFT JOIN subjects s_subj ON s_subj.id = q.subject_id
         LEFT JOIN assessment_sections sec ON sec.id = q.section_id
         ${atWhere} AND at.submitted_at IS NOT NULL

         UNION ALL

         -- Source 2: test_attempts with question_responses JSONB
         SELECT 
           ta.test_id,
           COALESCE(
             NULLIF(TRIM(elem->>'subject'), ''),
             'General'
           ) AS raw_subject,
           COALESCE((elem->>'marks')::numeric, 4) AS q_marks,
           CASE 
             WHEN (elem->>'isAttempted')::boolean = true OR elem->>'selectedOption' IS NOT NULL THEN 1
             ELSE 0
           END AS is_attempted,
           CASE 
             WHEN (elem->>'isCorrect')::boolean = true THEN 1
             ELSE 0
           END AS is_correct,
           false AS neg_enabled,
           0 AS neg_penalty
         FROM test_attempts ta
         JOIN users u ON u.id = ta.student_id
         LEFT JOIN batches b ON b.id = u.batch_id
         CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ta.question_responses) = 'array' THEN ta.question_responses ELSE '[]'::jsonb END) AS elem
         ${taWhere} AND ta.submitted_at IS NOT NULL
       ),
       scored_questions AS (
         SELECT 
           test_id,
           CASE 
             WHEN LOWER(raw_subject) LIKE '%phys%' THEN 'Physics'
             WHEN LOWER(raw_subject) LIKE '%chem%' THEN 'Chemistry'
             WHEN LOWER(raw_subject) LIKE '%math%' THEN 'Mathematics'
             WHEN LOWER(raw_subject) LIKE '%bio%' OR LOWER(raw_subject) LIKE '%botany%' OR LOWER(raw_subject) LIKE '%zoology%' THEN 'Biology'
             ELSE raw_subject
           END AS subject,
           q_marks,
           is_attempted,
           is_correct,
           CASE 
             WHEN is_correct = 1 THEN q_marks
             WHEN is_attempted = 1 AND neg_enabled THEN -neg_penalty
             ELSE 0
           END AS marks_earned
         FROM attempt_questions
       )
       SELECT 
         subject,
         COUNT(DISTINCT test_id)::int AS tests_count,
         COUNT(*)::int AS total_questions,
         SUM(is_attempted)::int AS attempted_count,
         SUM(is_correct)::int AS correct_count,
         COALESCE(ROUND(
           (SUM(is_correct)::numeric / NULLIF(SUM(is_attempted), 0)) * 100, 
           1
         ), 0) AS accuracy_rate,
         COALESCE(ROUND(
           (GREATEST(0, SUM(marks_earned))::numeric / NULLIF(SUM(q_marks), 0)) * 100, 
           1
         ), 0) AS avg_score
       FROM scored_questions
       GROUP BY subject
       ORDER BY total_questions DESC
       LIMIT 8`,
      params
    ).catch((err) => {
      console.error('[getInstitutionAnalytics] subjectAgg error:', err);
      return { rows: [] };
    }),
    query(
      `WITH attempt_chapters AS (
         SELECT
           COALESCE(
             NULLIF(TRIM(ch.name), ''),
             NULLIF(TRIM(q.topic), ''),
             NULLIF(TRIM(q.bank_category), '')
           ) AS raw_chapter,
           COALESCE(
             NULLIF(TRIM(q.subject), ''),
             NULLIF(TRIM(s_subj.name), ''),
             NULLIF(TRIM(sec.name), ''),
             NULLIF(TRIM(a.subject), ''),
             'General'
           ) AS raw_subject,
           CASE
             WHEN ans.id IS NOT NULL AND (
               ans.selected_index IS NOT NULL
               OR ans.numeric_answer IS NOT NULL
               OR (ans.selected_indices IS NOT NULL AND jsonb_array_length(CASE WHEN jsonb_typeof(ans.selected_indices) = 'array' THEN ans.selected_indices ELSE '[]'::jsonb END) > 0)
             ) THEN 1
             ELSE 0
           END AS is_attempted,
           CASE
             WHEN q.question_type IN ('mcq', 'single_choice', 'assertion_reason')
               AND ans.selected_index IS NOT NULL
               AND ans.selected_index = q.correct_index THEN 1
             WHEN q.question_type IN ('integer', 'numerical')
               AND ans.numeric_answer IS NOT NULL
               AND abs(ans.numeric_answer - q.numeric_answer) <= COALESCE(q.numerical_tolerance, 0.01) THEN 1
             WHEN q.question_type = 'multi_select'
               AND ans.selected_indices IS NOT NULL
               AND ans.selected_indices = q.correct_indices THEN 1
             ELSE 0
           END AS is_correct
         FROM attempts at
         JOIN assessments a ON a.id = at.assessment_id
         JOIN users u ON u.id = at.candidate_id
         LEFT JOIN batches b ON b.id = u.batch_id
         JOIN questions q ON q.assessment_id = at.assessment_id
         LEFT JOIN answers ans ON ans.attempt_id = at.id AND ans.question_id = q.id
         LEFT JOIN chapters ch ON ch.id = q.chapter_id
         LEFT JOIN subjects s_subj ON s_subj.id = q.subject_id
         LEFT JOIN assessment_sections sec ON sec.id = q.section_id
         ${atWhere} AND at.submitted_at IS NOT NULL

         UNION ALL

         SELECT
           COALESCE(NULLIF(TRIM(elem->>'chapter'), ''), NULLIF(TRIM(elem->>'topic'), '')) AS raw_chapter,
           COALESCE(NULLIF(TRIM(elem->>'subject'), ''), 'General') AS raw_subject,
           CASE
             WHEN (elem->>'isAttempted')::boolean = true OR elem->>'selectedOption' IS NOT NULL THEN 1
             ELSE 0
           END AS is_attempted,
           CASE
             WHEN (elem->>'isCorrect')::boolean = true THEN 1
             ELSE 0
           END AS is_correct
         FROM test_attempts ta
         JOIN users u ON u.id = ta.student_id
         LEFT JOIN batches b ON b.id = u.batch_id
         CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ta.question_responses) = 'array' THEN ta.question_responses ELSE '[]'::jsonb END) AS elem
         ${taWhere} AND ta.submitted_at IS NOT NULL
       ),
       normalized_chapters AS (
         SELECT
           raw_chapter AS chapter,
           CASE
             WHEN LOWER(raw_subject) LIKE '%phys%' THEN 'Physics'
             WHEN LOWER(raw_subject) LIKE '%chem%' THEN 'Chemistry'
             WHEN LOWER(raw_subject) LIKE '%math%' THEN 'Mathematics'
             WHEN LOWER(raw_subject) LIKE '%bio%' OR LOWER(raw_subject) LIKE '%botany%' OR LOWER(raw_subject) LIKE '%zoology%' THEN 'Biology'
             ELSE raw_subject
           END AS subject,
           is_attempted,
           is_correct
         FROM attempt_chapters
         WHERE raw_chapter IS NOT NULL AND raw_chapter <> ''
       )
       SELECT
         chapter,
         subject,
         SUM(is_attempted)::int AS attempted_count,
         SUM(is_correct)::int AS correct_count,
         COALESCE(ROUND((SUM(is_correct)::numeric / NULLIF(SUM(is_attempted), 0)) * 100, 1), 0) AS accuracy_rate
       FROM normalized_chapters
       GROUP BY chapter, subject
       HAVING SUM(is_attempted) > 0
       ORDER BY accuracy_rate ASC, attempted_count DESC
       LIMIT 8`,
      params
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT
         a.id,
         a.title,
         COALESCE(a.test_type, 'Custom Test') AS test_type,
         a.is_published,
         a.question_paper_url,
         COALESCE(q_stat.question_count, 0)::int AS question_count,
         COALESCE(b_stat.batch_names, '') AS batch_names,
         COALESCE(b_stat.expected_students, 0)::int AS expected_students,
         COALESCE(att_stat.submitted_count, 0)::int AS submitted_count,
         ROUND(COALESCE(att_stat.avg_percentage, 0)::numeric, 1) AS avg_score
       FROM assessments a
       LEFT JOIN (
         SELECT assessment_id, COUNT(*)::int AS question_count
         FROM questions
         GROUP BY assessment_id
       ) q_stat ON q_stat.assessment_id = a.id
       LEFT JOIN (
         SELECT
           ta.test_id,
           STRING_AGG(DISTINCT COALESCE(b.batch_name, b.name), ', ') FILTER (WHERE b.id IS NOT NULL) AS batch_names,
           COUNT(DISTINCT u.id)::int AS expected_students
         FROM test_assignments ta
         LEFT JOIN batches b ON ta.assigned_to_type = 'batch' AND b.id = ta.assigned_to_id AND b.institution_id = $1
         LEFT JOIN users u ON u.institution_id = $1 AND u.role = 'candidate' AND (
           (ta.assigned_to_type = 'batch' AND u.batch_id = ta.assigned_to_id)
           OR (ta.assigned_to_type IN ('student', 'individual') AND u.id = ta.assigned_to_id)
           OR (ta.assigned_to_type = 'institution')
         )
         GROUP BY ta.test_id
       ) b_stat ON b_stat.test_id = a.id
       LEFT JOIN (
         SELECT
           at.assessment_id,
           COUNT(DISTINCT at.candidate_id)::int AS submitted_count,
           AVG(s.percentage) AS avg_percentage
         FROM attempts at
         JOIN users u ON u.id = at.candidate_id AND u.institution_id = $1
         LEFT JOIN scores s ON s.attempt_id = at.id
         WHERE at.submitted_at IS NOT NULL
         GROUP BY at.assessment_id
       ) att_stat ON att_stat.assessment_id = a.id
       WHERE (a.institution_id = $1 OR (a.is_institution_custom = TRUE AND a.institution_id = $1))
       ORDER BY a.id DESC
       LIMIT 10`,
      [instId]
    ).catch(() => ({ rows: [] })),
    query(
      `WITH student_attempts AS (
         SELECT
           u.id AS student_id,
           att.submitted_at,
           att.percentage::numeric AS percentage,
           ROW_NUMBER() OVER (PARTITION BY u.id ORDER BY att.submitted_at DESC) AS rn
         FROM users u
         LEFT JOIN batches b ON b.id = u.batch_id
         JOIN (
           SELECT ta.student_id, ta.submitted_at, ta.percentage
           FROM test_attempts ta
           WHERE ta.submitted_at IS NOT NULL
           UNION ALL
           SELECT at.candidate_id AS student_id, at.submitted_at, s.percentage
           FROM attempts at
           JOIN scores s ON s.attempt_id = at.id
           WHERE at.submitted_at IS NOT NULL
         ) att ON att.student_id = u.id
         WHERE u.institution_id = $1 AND u.role = 'candidate' ${batchFilter}
       ),
       student_summary AS (
         SELECT
           u.id AS student_id,
           u.name,
           u.roll_number,
           u.batch_id,
           COALESCE(b.batch_name, b.name, 'General') AS batch_name,
           u.created_at,
           COUNT(sa.submitted_at)::int AS attempt_count,
           MAX(sa.submitted_at) AS last_attempt_at,
           AVG(CASE WHEN sa.rn <= 3 THEN sa.percentage END)::numeric AS last3_avg,
           AVG(CASE WHEN sa.rn BETWEEN 4 AND 6 THEN sa.percentage END)::numeric AS prev3_avg
         FROM users u
         LEFT JOIN batches b ON b.id = u.batch_id
         LEFT JOIN student_attempts sa ON sa.student_id = u.id
         WHERE u.institution_id = $1 AND u.role = 'candidate' ${batchFilter}
         GROUP BY u.id, u.name, u.roll_number, u.batch_id, b.batch_name, b.name, u.created_at
       )
       SELECT
         student_id,
         name,
         roll_number,
         batch_id,
         batch_name,
         attempt_count,
         last_attempt_at,
         ROUND(COALESCE(last3_avg, 0), 1)::numeric AS last3_avg,
         ROUND(prev3_avg, 1)::numeric AS prev3_avg,
         CASE WHEN last3_avg IS NOT NULL AND prev3_avg IS NOT NULL THEN ROUND(last3_avg - prev3_avg, 1)::numeric ELSE NULL END AS score_change
       FROM student_summary`,
      batch_id && batch_id !== 'All' ? [instId, batch_id] : [instId]
    ).catch(() => ({ rows: [] }))
  ]);

  const stats = aggRes.rows[0] || {};
  const totalEnrolled = studentCountRes.rows[0]?.total_students || 0;
  const participationRate = totalEnrolled > 0
    ? Math.min(100, Math.round(((stats.active_students || 0) / totalEnrolled) * 100))
    : 0;

  const studentTrends = trendRes.rows || [];
  const attemptedStudents = studentTrends.filter((s) => Number(s.attempt_count) > 0);
  const last3AvgOverall = attemptedStudents.length > 0
    ? Math.round((attemptedStudents.reduce((sum, s) => sum + Number(s.last3_avg || 0), 0) / attemptedStudents.length) * 10) / 10
    : (Number(stats.average_score) || 0);
  const deltaStudents = attemptedStudents.filter((s) => s.score_change !== null);
  const overallScoreChange = deltaStudents.length > 0
    ? Math.round((deltaStudents.reduce((sum, s) => sum + Number(s.score_change || 0), 0) / deltaStudents.length) * 10) / 10
    : null;

  const batchTrendMap = {};
  for (const row of studentTrends) {
    if (!row.batch_id) continue;
    if (!batchTrendMap[row.batch_id]) {
      batchTrendMap[row.batch_id] = { deltas: [], improving: 0, followup: 0, last3: [] };
    }
    const bucket = batchTrendMap[row.batch_id];
    const chgVal = row.score_change !== null ? Number(row.score_change) : null;
    const avgVal = Number(row.last3_avg || 0);
    if (Number(row.attempt_count) > 0) bucket.last3.push(avgVal);
    if (chgVal !== null) {
      bucket.deltas.push(chgVal);
      if (chgVal >= 10) bucket.improving++;
    }
    if ((chgVal !== null && chgVal <= -10) || (Number(row.attempt_count) > 0 && avgVal < 45) || Number(row.attempt_count) === 0) {
      bucket.followup++;
    }
  }

  const enrichedBatchPerf = (batchAggRes.rows || []).map((b) => {
    const bt = batchTrendMap[b.batch_id];
    const avgChg = bt && bt.deltas.length > 0
      ? Math.round((bt.deltas.reduce((a, v) => a + v, 0) / bt.deltas.length) * 10) / 10
      : null;
    const tot = Number(b.total_students || 0);
    const act = Number(b.active_students || 0);
    return {
      ...b,
      score_change: avgChg,
      improving_count: bt?.improving || 0,
      followup_count: bt?.followup || 0,
      participation_rate: tot > 0 ? Math.min(100, Math.round((act / tot) * 100)) : 0,
    };
  });

  const paperResults = (paperResultsRes.rows || []).map((p) => {
    const isPdfOnly = Boolean(p.question_paper_url && Number(p.question_count || 0) === 0);
    return {
      ...p,
      is_pdf_only: isPdfOnly,
      avg_score: isPdfOnly ? null : Number(p.avg_score || 0),
    };
  });

  const followupStudents = studentTrends
    .map((s) => {
      const chg = s.score_change !== null ? Number(s.score_change) : null;
      const attempts = Number(s.attempt_count || 0);
      const avg = Number(s.last3_avg || 0);
      if (chg !== null && chg <= -10) {
        return { ...s, reason_code: 'behind', reason_label: 'Falling behind', reason_detail: `Down ${Math.abs(chg).toFixed(1)} pts over recent tests` };
      }
      if (attempts > 0 && avg < 45) {
        return { ...s, reason_code: 'low_score', reason_label: 'Needs support', reason_detail: `Recent average ${Math.round(avg)}% across ${attempts} test(s)` };
      }
      if (attempts === 0) {
        return { ...s, reason_code: 'missed', reason_label: 'No tests yet', reason_detail: 'Enrolled but has not attempted an assigned test' };
      }
      return null;
    })
    .filter(Boolean)
    .sort((a, b) => Number(a.score_change ?? 0) - Number(b.score_change ?? 0));

  res.json({
    success: true,
    analytics: {
      average_score: Number(stats.average_score) || 0,
      last3_avg: last3AvgOverall,
      score_change: overallScoreChange,
      highest_score: Number(stats.highest_score) || 0,
      total_students: totalEnrolled,
      active_participating_students: stats.active_students || 0,
      total_attempts: stats.total_test_attempts || 0,
      participation_rate: participationRate,
      batch_performance: enrichedBatchPerf,
      subject_performance: subjectAggRes.rows || [],
      chapter_performance: chapterAggRes.rows || [],
      paper_results: paperResults,
      followup_students: followupStudents,
    },
  });
});

/**
 * 9. DOWNLOAD REPORTS (CSV/Excel)
 * GET /api/institution/:id/reports/export?type=student|batch|institution&format=csv|excel
 */
export const exportInstitutionReport = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id) || 1;
  const { type = 'student' } = req.query;

  let csvContent = '';
  let filename = `report_institution_${instId}_${type}.csv`;

  if (type === 'student') {
    const studentsRes = await query(
      `WITH combined AS (
         SELECT student_id, score, percentage, submitted_at FROM test_attempts WHERE submitted_at IS NOT NULL
         UNION ALL
         SELECT candidate_id AS student_id, s.marks_obtained AS score, s.percentage, at.submitted_at FROM attempts at JOIN scores s ON s.attempt_id = at.id WHERE at.submitted_at IS NOT NULL
       )
       SELECT u.id, u.name, u.email, u.roll_number, COALESCE(b.batch_name, b.name, 'General') AS batch_name,
              COUNT(c.submitted_at)::int AS attempts_count,
              COALESCE(ROUND(AVG(c.percentage), 2), 0) AS avg_score
       FROM users u
       LEFT JOIN batches b ON b.id = u.batch_id
       LEFT JOIN combined c ON c.student_id = u.id
       WHERE u.institution_id = $1 AND u.role = 'candidate'
       GROUP BY u.id, u.name, u.email, u.roll_number, b.batch_name, b.name`,
      [instId]
    );

    csvContent = 'Student ID,Name,Email,Roll Number,Batch,Attempts,Average Score (%)\n';
    studentsRes.rows.forEach(r => {
      csvContent += `${r.id},"${r.name}","${r.email}","${r.roll_number || ''}","${r.batch_name}",${r.attempts_count},${r.avg_score}\n`;
    });
  } else {
    const batchRes = await query(
      `WITH combined_attempts AS (
         SELECT u.batch_id, ta.percentage FROM test_attempts ta JOIN users u ON u.id = ta.student_id WHERE u.institution_id = $1 AND u.role = 'candidate' AND ta.submitted_at IS NOT NULL
         UNION ALL
         SELECT u.batch_id, s.percentage FROM attempts at JOIN scores s ON s.attempt_id = at.id JOIN users u ON u.id = at.candidate_id WHERE u.institution_id = $1 AND u.role = 'candidate' AND at.submitted_at IS NOT NULL
       )
       SELECT b.id, COALESCE(b.batch_name, b.name, 'Default Batch') AS batch_name,
              COUNT(DISTINCT u.id)::int AS total_students,
              COALESCE(ROUND(AVG(ca.percentage), 2), 0) AS avg_score
       FROM batches b
       LEFT JOIN users u ON u.batch_id = b.id AND u.institution_id = $1 AND u.role = 'candidate'
       LEFT JOIN combined_attempts ca ON ca.batch_id = b.id
       WHERE b.institution_id = $1
       GROUP BY b.id, b.name, b.batch_name`,
      [instId]
    );

    csvContent = 'Batch ID,Batch Name,Total Students,Average Score (%)\n';
    batchRes.rows.forEach(r => {
      csvContent += `${r.id},"${r.batch_name}",${r.total_students},${r.avg_score}\n`;
    });
  }

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csvContent);
});

/**
 * 10. STUDENT RANKING DASHBOARD
 * GET /api/institution/:id/rankings?test_id=X&batch_id=Y
 */
export const getInstitutionRankings = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { test_id, batch_id } = req.query;

  const hasSpecificTest = Boolean(test_id && test_id !== 'All' && !isNaN(Number(test_id)));
  const numericTestId = hasSpecificTest ? Number(test_id) : null;
  const hasBatchFilter = Boolean(batch_id && batch_id !== 'All');

  const params = [instId];
  let batchClause = '';
  if (hasBatchFilter) {
    params.push(batch_id);
    batchClause = ` AND (b.id::text = $${params.length} OR b.batch_name = $${params.length} OR b.name = $${params.length})`;
  }

  let testClause = '';
  if (hasSpecificTest) {
    params.push(numericTestId);
    testClause = ` AND unified.test_id = $${params.length}`;
  }

  const sql = `
    WITH unified_attempts AS (
      SELECT
        'ta_' || COALESCE(ta.test_id, 0)::text AS source_test_key,
        ta.test_id AS test_id,
        COALESCE(t.test_name, t.title, 'CBT Assessment') AS test_title,
        ta.student_id,
        COALESCE(ta.score, 0)::numeric(10,2) AS marks_obtained,
        COALESCE(NULLIF(ta.max_marks, 0), NULLIF(t.max_marks, 0), 720)::numeric(10,2) AS total_marks,
        COALESCE(
          ta.percentage,
          ROUND((COALESCE(ta.score, 0)::numeric / NULLIF(COALESCE(NULLIF(ta.max_marks, 0), NULLIF(t.max_marks, 0), 720), 0)) * 100, 2)
        )::numeric(5,2) AS percentage,
        ta.percentile::numeric AS raw_percentile,
        ta.all_india_rank::int AS raw_air,
        ta.submitted_at
      FROM test_attempts ta
      LEFT JOIN tests t ON t.id = ta.test_id
      WHERE ta.submitted_at IS NOT NULL

      UNION ALL

      SELECT
        'at_' || COALESCE(at.assessment_id, 0)::text AS source_test_key,
        at.assessment_id AS test_id,
        COALESCE(a.title, 'CBT Assessment') AS test_title,
        at.candidate_id AS student_id,
        COALESCE(s.marks_obtained, 0)::numeric(10,2) AS marks_obtained,
        COALESCE(NULLIF(s.total_marks, 0), 200)::numeric(10,2) AS total_marks,
        COALESCE(
          s.percentage,
          ROUND((COALESCE(s.marks_obtained, 0)::numeric / NULLIF(COALESCE(NULLIF(s.total_marks, 0), 200), 0)) * 100, 2)
        )::numeric(5,2) AS percentage,
        s.percentile::numeric AS raw_percentile,
        NULL::int AS raw_air,
        at.submitted_at
      FROM attempts at
      JOIN scores s ON s.attempt_id = at.id
      LEFT JOIN assessments a ON a.id = at.assessment_id
      WHERE at.submitted_at IS NOT NULL
    ),
    best_per_test AS (
      SELECT DISTINCT ON (u.id, unified.source_test_key)
        u.id AS student_id,
        u.name AS student_name,
        u.email,
        u.roll_number,
        b.id AS batch_id,
        COALESCE(b.batch_name, b.name, 'General') AS batch_name,
        sp.state,
        unified.test_id,
        unified.test_title,
        unified.marks_obtained,
        unified.total_marks,
        unified.percentage,
        unified.raw_percentile,
        unified.raw_air,
        unified.submitted_at
      FROM users u
      LEFT JOIN batches b ON b.id = u.batch_id
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      JOIN unified_attempts unified ON unified.student_id = u.id
      WHERE u.institution_id = $1
        AND u.role = 'candidate'
        ${batchClause}
        ${testClause}
      ORDER BY u.id, unified.source_test_key, unified.percentage DESC, unified.marks_obtained DESC, unified.submitted_at ASC
    ),
    aggregated_students AS (
      SELECT
        student_id,
        MAX(student_name) AS student_name,
        MAX(email) AS email,
        MAX(roll_number) AS roll_number,
        MAX(batch_id) AS batch_id,
        MAX(batch_name) AS batch_name,
        MAX(state) AS state,
        COUNT(*)::int AS tests_attempted,
        ROUND(SUM(marks_obtained), 2)::numeric(10,2) AS score,
        ROUND(SUM(total_marks), 2)::numeric(10,2) AS max_marks,
        ROUND(AVG(percentage), 2)::numeric(5,2) AS percentage,
        AVG(raw_percentile)::numeric AS avg_raw_percentile,
        MIN(raw_air)::int AS all_india_rank,
        MAX(submitted_at) AS submitted_at,
        CASE WHEN COUNT(*) = 1 THEN MAX(test_title) ELSE COUNT(*)::text || ' Evaluated Tests' END AS test_title
      FROM best_per_test
      GROUP BY student_id
    )
    SELECT
      student_id,
      student_name,
      email,
      roll_number,
      batch_id,
      batch_name,
      state,
      tests_attempted,
      score,
      max_marks,
      percentage,
      CASE
        WHEN COUNT(*) OVER () <= 1 THEN 100.00::numeric(5,2)
        WHEN ${hasSpecificTest ? 'TRUE' : 'FALSE'} THEN
          COALESCE(
            ROUND(avg_raw_percentile, 2),
            ROUND((PERCENT_RANK() OVER (ORDER BY score ASC, percentage ASC, submitted_at DESC) * 100)::numeric, 2)
          )::numeric(5,2)
        ELSE
          ROUND((PERCENT_RANK() OVER (ORDER BY percentage ASC, score ASC, submitted_at DESC) * 100)::numeric, 2)::numeric(5,2)
      END AS percentile,
      COALESCE(
        all_india_rank,
        CASE WHEN ${hasSpecificTest ? 'TRUE' : 'FALSE'}
          THEN DENSE_RANK() OVER (ORDER BY score DESC, percentage DESC, submitted_at ASC)
          ELSE DENSE_RANK() OVER (ORDER BY percentage DESC, score DESC, submitted_at ASC)
        END
      )::int AS all_india_rank,
      CASE WHEN ${hasSpecificTest ? 'TRUE' : 'FALSE'}
        THEN DENSE_RANK() OVER (ORDER BY score DESC, percentage DESC, submitted_at ASC)
        ELSE DENSE_RANK() OVER (ORDER BY percentage DESC, score DESC, submitted_at ASC)
      END::int AS institute_rank,
      CASE WHEN ${hasSpecificTest ? 'TRUE' : 'FALSE'}
        THEN DENSE_RANK() OVER (PARTITION BY COALESCE(state, 'State') ORDER BY score DESC, percentage DESC, submitted_at ASC)
        ELSE DENSE_RANK() OVER (PARTITION BY COALESCE(state, 'State') ORDER BY percentage DESC, score DESC, submitted_at ASC)
      END::int AS state_rank,
      submitted_at,
      test_title
    FROM aggregated_students
    ORDER BY institute_rank ASC, percentage DESC, score DESC, student_id ASC
  `;

  const [result, evalTestsRes] = await Promise.all([
    query(sql, params),
    query(
      `SELECT DISTINCT t_id AS id, t_title AS test_name
       FROM (
         SELECT ta.test_id AS t_id, COALESCE(t.test_name, t.title) AS t_title
         FROM test_attempts ta
         JOIN users u ON u.id = ta.student_id
         JOIN tests t ON t.id = ta.test_id
         WHERE u.institution_id = $1 AND ta.submitted_at IS NOT NULL
         UNION
         SELECT at.assessment_id AS t_id, a.title AS t_title
         FROM attempts at
         JOIN users u ON u.id = at.candidate_id
         JOIN assessments a ON a.id = at.assessment_id
         WHERE u.institution_id = $1 AND at.submitted_at IS NOT NULL
       ) ev
       WHERE t_id IS NOT NULL AND t_title IS NOT NULL
       ORDER BY t_title ASC`,
      [instId]
    ).catch(() => ({ rows: [] })),
  ]);

  const rankings = result.rows || [];

  const totalStudents = rankings.length;
  const validAirs = rankings.map(r => r.all_india_rank).filter(Boolean);
  const topAir = validAirs.length > 0 ? Math.min(...validAirs) : null;
  const avgPercentile = totalStudents > 0
    ? (rankings.reduce((sum, r) => sum + (parseFloat(r.percentile) || 0), 0) / totalStudents).toFixed(2)
    : '0.00';

  res.json({
    success: true,
    count: totalStudents,
    evaluated_tests: evalTestsRes.rows || [],
    summary: {
      top_air: topAir ? `#${topAir} AIR` : 'N/A',
      avg_percentile: totalStudents > 0 ? `${avgPercentile}%` : '0%',
      ranked_cohort: totalStudents,
    },
    rankings,
  });
});

/**
 * 11. ATTENDANCE & TEST COMPLETION (Simplified & Merged)
 * GET /api/institution/:id/test-completion?test_id=X&batch_id=Y
 */
export const getTestCompletionStatus = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id) || 1;
  const { test_id, batch_id } = req.query;

  const params = [instId];
  let filterClauses = '';

  if (test_id && test_id !== 'All' && !isNaN(Number(test_id))) {
    params.push(Number(test_id));
    filterClauses += ` AND (combined.test_id = $${params.length})`;
  }
  if (batch_id && batch_id !== 'All') {
    params.push(batch_id);
    filterClauses += ` AND (combined.batch_id::text = $${params.length} OR combined.batch_name = $${params.length})`;
  }

  let records = [];
  try {
    const result = await query(
      `WITH student_attempts AS (
         -- 1. Calendar/AIETS Test Attempts
         SELECT 
           u.id AS student_id,
           u.name AS student_name,
           COALESCE(u.roll_number, CONCAT('ROLL-', u.id)) AS roll_number,
           u.batch_id,
           COALESCE(b.batch_name, b.name, 'General') AS batch_name,
           ta.test_id,
           COALESCE(t.test_name, 'AIETS CBT Test') AS test_name,
           ta.score::numeric(10,2) AS score,
           COALESCE(ta.max_marks, t.max_marks, 720)::numeric(10,2) AS max_marks,
           ta.submitted_at,
           CASE 
             WHEN ta.submitted_at IS NOT NULL THEN 'Completed'
             WHEN ta.started_at IS NOT NULL THEN 'In Progress'
             WHEN t.test_date IS NOT NULL AND t.test_date < CURRENT_DATE THEN 'Missed'
             ELSE 'Pending'
           END AS status
         FROM users u
         LEFT JOIN batches b ON b.id = u.batch_id
         JOIN test_attempts ta ON ta.student_id = u.id
         LEFT JOIN tests t ON t.id = ta.test_id
         WHERE u.institution_id = $1 AND u.role = 'candidate'

         UNION ALL

         -- 2. CBT Assessment Attempts
         SELECT 
           u.id AS student_id,
           u.name AS student_name,
           COALESCE(u.roll_number, CONCAT('ROLL-', u.id)) AS roll_number,
           u.batch_id,
           COALESCE(b.batch_name, b.name, 'General') AS batch_name,
           at.assessment_id AS test_id,
           COALESCE(a.title, 'CBT Assessment') AS test_name,
           s.marks_obtained::numeric(10,2) AS score,
           COALESCE(s.total_marks, 100)::numeric(10,2) AS max_marks,
           at.submitted_at,
           CASE 
             WHEN at.submitted_at IS NOT NULL THEN 'Completed'
             WHEN at.status = 'in_progress' THEN 'In Progress'
             ELSE 'Completed'
           END AS status
         FROM users u
         LEFT JOIN batches b ON b.id = u.batch_id
         JOIN attempts at ON at.candidate_id = u.id
         LEFT JOIN scores s ON s.attempt_id = at.id
         LEFT JOIN assessments a ON a.id = at.assessment_id
         WHERE u.institution_id = $1 AND u.role = 'candidate'

         UNION ALL

         -- 3. Assigned tests not yet attempted
         SELECT 
           u.id AS student_id,
           u.name AS student_name,
           COALESCE(u.roll_number, CONCAT('ROLL-', u.id)) AS roll_number,
           u.batch_id,
           COALESCE(b.batch_name, b.name, 'General') AS batch_name,
           t.id AS test_id,
           COALESCE(t.test_name, 'AIETS CBT Test') AS test_name,
           NULL::numeric AS score,
           COALESCE(t.max_marks, 720)::numeric(10,2) AS max_marks,
           NULL::timestamp AS submitted_at,
           CASE 
             WHEN t.test_date IS NOT NULL AND t.test_date < CURRENT_DATE THEN 'Missed'
             ELSE 'Pending'
           END AS status
         FROM users u
         LEFT JOIN batches b ON b.id = u.batch_id
         JOIN test_assignments tas ON (
           (tas.assigned_to_type = 'institution' AND tas.assigned_to_id = u.institution_id) OR
           (tas.assigned_to_type = 'batch' AND tas.assigned_to_id = u.batch_id) OR
           (tas.assigned_to_type = 'student' AND tas.assigned_to_id = u.id) OR
           (tas.assigned_to_type = 'all')
         )
         JOIN tests t ON t.id = tas.test_id
         WHERE u.institution_id = $1 AND u.role = 'candidate'
           AND NOT EXISTS (
             SELECT 1 FROM test_attempts ta2 WHERE ta2.student_id = u.id AND ta2.test_id = t.id
           )

         UNION ALL

         -- 4. Fallback enrolled students if no assignments/attempts recorded yet
         SELECT 
           u.id AS student_id,
           u.name AS student_name,
           COALESCE(u.roll_number, CONCAT('ROLL-', u.id)) AS roll_number,
           u.batch_id,
           COALESCE(b.batch_name, b.name, 'General') AS batch_name,
           0 AS test_id,
           'General Assessment' AS test_name,
           NULL::numeric AS score,
           720::numeric AS max_marks,
           NULL::timestamp AS submitted_at,
           'Pending' AS status
         FROM users u
         LEFT JOIN batches b ON b.id = u.batch_id
         WHERE u.institution_id = $1 AND u.role = 'candidate'
           AND NOT EXISTS (SELECT 1 FROM test_attempts ta3 WHERE ta3.student_id = u.id)
           AND NOT EXISTS (SELECT 1 FROM attempts at3 WHERE at3.candidate_id = u.id)
           AND NOT EXISTS (SELECT 1 FROM test_assignments tas3 WHERE (
             (tas3.assigned_to_type = 'institution' AND tas3.assigned_to_id = u.institution_id) OR
             (tas3.assigned_to_type = 'batch' AND tas3.assigned_to_id = u.batch_id) OR
             (tas3.assigned_to_type = 'student' AND tas3.assigned_to_id = u.id) OR
             (tas3.assigned_to_type = 'all')
           ))
       )
       SELECT DISTINCT ON (combined.student_id, combined.test_id)
         combined.student_id,
         combined.student_name,
         combined.roll_number,
         combined.batch_id,
         combined.batch_name,
         combined.test_id,
         combined.test_name,
         combined.score,
         combined.max_marks,
         combined.submitted_at,
         combined.status
       FROM student_attempts combined
       WHERE 1=1 ${filterClauses}
       ORDER BY combined.student_id, combined.test_id, combined.submitted_at DESC NULLS LAST`,
      params
    );

    records = result.rows;
  } catch (err) {
    console.error('Error fetching test completion status:', err);
  }

  const totalRecords = records.length;
  const completedCount = records.filter(r => r.status === 'Completed').length;
  const missedCount = records.filter(r => r.status === 'Missed').length;
  const pendingCount = records.filter(r => r.status === 'Pending' || r.status === 'In Progress').length;
  const attendanceRate = totalRecords > 0 ? Math.round((completedCount / totalRecords) * 100) : 0;

  res.json({
    success: true,
    summary: {
      total_records: totalRecords,
      completed_count: completedCount,
      missed_count: missedCount,
      pending_count: pendingCount,
      attendance_rate: attendanceRate,
    },
    students: records,
    records,
  });
});

/**
 * 12. RESULT ANALYSIS
 * GET /api/institution/:id/result-analysis?test_id=X
 */
export const getResultAnalysis = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { test_id } = req.query;

  let testCondition = '';
  const params = [instId];

  if (test_id) {
    params.push(Number(test_id));
    testCondition = `AND ta.test_id = $2`;
  }

  const result = await query(
    `SELECT ta.percentage, ta.score, ta.max_marks
     FROM test_attempts ta
     JOIN users u ON u.id = ta.student_id
     WHERE u.institution_id = $1 AND ta.submitted_at IS NOT NULL ${testCondition}`,
    params
  );

  const rows = result.rows;
  const histogram = {
    '0-20%': 0,
    '21-40%': 0,
    '41-60%': 0,
    '61-80%': 0,
    '81-100%': 0,
  };

  let passedCount = 0;
  let failedCount = 0;

  rows.forEach(r => {
    const p = Number(r.percentage);
    if (p <= 20) histogram['0-20%']++;
    else if (p <= 40) histogram['21-40%']++;
    else if (p <= 60) histogram['41-60%']++;
    else if (p <= 80) histogram['61-80%']++;
    else histogram['81-100%']++;

    if (p >= 40) passedCount++;
    else failedCount++;
  });

  res.json({
    success: true,
    analysis: {
      total_attempts: rows.length,
      passed_count: passedCount,
      failed_count: failedCount,
      histogram,
      national_avg_comparison: {
        institute_avg: rows.length > 0 ? Number((rows.reduce((a, b) => a + Number(b.percentage), 0) / rows.length).toFixed(2)) : 0,
        national_avg: 58.4,
      },
    },
  });
});

/**
 * 13. BATCH MANAGEMENT (CRUD)
 * GET/POST/PUT/DELETE /api/institution/:id/batches
 */
export const listInstitutionBatches = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const result = await query(
    `WITH combined_attempts AS (
       SELECT u.batch_id, ta.student_id, ta.percentage::numeric AS percentage
       FROM test_attempts ta
       JOIN users u ON u.id = ta.student_id
       WHERE u.institution_id = $1 AND u.role = 'candidate' AND ta.submitted_at IS NOT NULL
       UNION ALL
       SELECT u.batch_id, at.candidate_id AS student_id, s.percentage::numeric AS percentage
       FROM attempts at
       JOIN scores s ON s.attempt_id = at.id
       JOIN users u ON u.id = at.candidate_id
       WHERE u.institution_id = $1 AND u.role = 'candidate' AND at.submitted_at IS NOT NULL
     )
     SELECT b.id, COALESCE(b.batch_name, b.name) AS batch_name, b.name,
            b.academic_year, b.class_level, b.target_exam, b.start_date, b.end_date,
            b.faculty_name, b.max_capacity, b.status, COALESCE(b.archived, FALSE) AS archived,
            COUNT(DISTINCT u.id)::int AS student_count,
            COALESCE(ROUND(AVG(ca.percentage), 1), 0) AS average_score
     FROM batches b
     LEFT JOIN users u ON u.batch_id = b.id AND u.institution_id = $1 AND u.role = 'candidate'
     LEFT JOIN combined_attempts ca ON ca.batch_id = b.id
     WHERE b.institution_id = $1 AND COALESCE(b.archived, FALSE) = FALSE
     GROUP BY b.id, b.name, b.batch_name, b.academic_year, b.class_level, b.target_exam, b.start_date, b.end_date, b.faculty_name, b.max_capacity, b.status, b.archived
     ORDER BY b.id DESC`,
    [instId]
  );
  res.json({ success: true, count: result.rows.length, batches: result.rows });
});

export const createInstitutionBatch = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { batch_name, academic_year, class_level, target_exam, start_date, end_date, faculty_name, max_capacity } = req.body;

  if (!batch_name || !batch_name.trim()) {
    throw ApiError.badRequest('Batch name is required');
  }

  const result = await query(
    `INSERT INTO batches (institution_id, name, batch_name, academic_year, class_level, target_exam, start_date, end_date, faculty_name, max_capacity, status)
     VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8, $9, 'active')
     RETURNING *`,
    [
      instId,
      batch_name.trim(),
      academic_year || '2026-2027',
      class_level || 'Class 12',
      target_exam || 'NEET',
      start_date || null,
      end_date || null,
      faculty_name ? faculty_name.trim() : null,
      max_capacity ? Number(max_capacity) : 100,
    ]
  );

  res.status(201).json({
    success: true,
    batch: result.rows[0],
    message: `Batch "${batch_name.trim()}" created successfully.`,
  });
});

export const updateInstitutionBatch = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { batch_id } = req.params;
  const { batch_name, academic_year, class_level, target_exam, start_date, end_date, faculty_name, max_capacity, status } = req.body;

  const result = await query(
    `UPDATE batches
     SET name = COALESCE($1, name),
         batch_name = COALESCE($1, batch_name),
         academic_year = COALESCE($2, academic_year),
         class_level = COALESCE($3, class_level),
         target_exam = COALESCE($4, target_exam),
         start_date = COALESCE($5, start_date),
         end_date = COALESCE($6, end_date),
         faculty_name = COALESCE($7, faculty_name),
         max_capacity = COALESCE($8, max_capacity),
         status = COALESCE($9, status)
     WHERE id = $10 AND institution_id = $11
     RETURNING *`,
    [batch_name ? batch_name.trim() : null, academic_year, class_level, target_exam, start_date, end_date, faculty_name, max_capacity, status, Number(batch_id), instId]
  );

  if (result.rowCount === 0) throw ApiError.notFound('Batch not found in this institution');

  res.json({
    success: true,
    batch: result.rows[0],
    message: 'Batch details updated successfully.',
  });
});

export const archiveInstitutionBatch = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { batch_id } = req.params;

  const result = await query(
    `UPDATE batches SET archived = TRUE, status = 'archived' WHERE id = $1 AND institution_id = $2 RETURNING id`,
    [Number(batch_id), instId]
  );

  if (result.rowCount === 0) throw ApiError.notFound('Batch not found in this institution');

  res.json({ success: true, message: 'Batch archived successfully.', id: batch_id });
});

export const getInstitutionBatchDetail = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { batch_id } = req.params;

  const result = await query(
    `WITH batch_attempts AS (
       SELECT ta.student_id, ta.percentage::numeric AS percentage
       FROM test_attempts ta
       JOIN users u ON u.id = ta.student_id
       WHERE u.batch_id = $2 AND u.institution_id = $1 AND u.role = 'candidate' AND ta.submitted_at IS NOT NULL
       UNION ALL
       SELECT at.candidate_id AS student_id, s.percentage::numeric AS percentage
       FROM attempts at
       JOIN scores s ON s.attempt_id = at.id
       JOIN users u ON u.id = at.candidate_id
       WHERE u.batch_id = $2 AND u.institution_id = $1 AND u.role = 'candidate' AND at.submitted_at IS NOT NULL
     )
     SELECT b.id, COALESCE(b.batch_name, b.name) AS batch_name, b.name,
            b.academic_year, b.class_level, b.target_exam, b.start_date, b.end_date,
            b.faculty_name, COALESCE(b.max_capacity, 50) AS max_capacity, COALESCE(b.status, 'active') AS status,
            COALESCE(b.archived, FALSE) AS archived,
            COUNT(DISTINCT u.id)::int AS student_count,
            COALESCE(ROUND((SELECT AVG(percentage) FROM batch_attempts), 1), 0) AS average_score
     FROM batches b
     LEFT JOIN users u ON u.batch_id = b.id AND u.institution_id = $1 AND u.role = 'candidate'
     WHERE b.id = $2 AND b.institution_id = $1
     GROUP BY b.id, b.name, b.batch_name, b.academic_year, b.class_level, b.target_exam, b.start_date, b.end_date, b.faculty_name, b.max_capacity, b.status, b.archived`,
    [instId, Number(batch_id)]
  );

  if (result.rowCount === 0) throw ApiError.notFound('Batch not found in this institution');

  res.json({ success: true, batch: result.rows[0] });
});

export const getInstitutionBatchStudents = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { batch_id } = req.params;
  const { search } = req.query;

  let sql = `
    SELECT u.id, u.name, u.email, u.roll_number, u.is_blocked, u.created_at,
           sp.phone AS mobile, sp.class AS class_level, sp.target_exam, sp.status AS student_status,
           COALESCE(att.tests_completed, 0)::int AS tests_completed,
           COALESCE(att.avg_score, 0)::numeric AS average_score
    FROM users u
    LEFT JOIN student_profiles sp ON sp.user_id = u.id
    LEFT JOIN (
      SELECT 
        student_id, 
        COUNT(DISTINCT attempt_id)::int AS tests_completed, 
        COALESCE(ROUND(AVG(percentage), 1), 0)::numeric AS avg_score
      FROM (
        SELECT 
          at.id AS attempt_id, 
          at.candidate_id AS student_id, 
          COALESCE(s.percentage, 0)::numeric AS percentage
        FROM attempts at
        JOIN users u2 ON u2.id = at.candidate_id
        LEFT JOIN scores s ON s.attempt_id = at.id
        WHERE u2.institution_id = $1 AND at.submitted_at IS NOT NULL

        UNION ALL

        SELECT 
          ta.id AS attempt_id, 
          ta.student_id, 
          COALESCE(ta.percentage, ts.percentage, 0)::numeric AS percentage
        FROM test_attempts ta
        JOIN users u2 ON u2.id = ta.student_id
        LEFT JOIN scores ts ON ts.attempt_id = ta.id
        WHERE u2.institution_id = $1 AND ta.submitted_at IS NOT NULL
      ) combined
      GROUP BY student_id
    ) att ON att.student_id = u.id
    WHERE u.institution_id = $1 AND u.batch_id = $2 AND u.role = 'candidate'
  `;
  const params = [instId, Number(batch_id)];

  if (search) {
    params.push(`%${search.trim().toLowerCase()}%`);
    sql += ` AND (LOWER(u.name) LIKE $3 OR LOWER(u.email) LIKE $3 OR LOWER(COALESCE(u.roll_number, '')) LIKE $3 OR LOWER(COALESCE(sp.phone, '')) LIKE $3)`;
  }

  sql += ` ORDER BY u.name ASC`;

  const result = await query(sql, params);
  res.json({ success: true, count: result.rows.length, students: result.rows });
});

export const addStudentsToBatch = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { batch_id } = req.params;
  const { student_ids } = req.body;

  if (!Array.isArray(student_ids) || student_ids.length === 0) {
    throw ApiError.badRequest('Please select at least one student to add.');
  }

  const batchIdNum = Number(batch_id);

  // 1. Verify batch ownership and capacity
  const batchRes = await query(
    `SELECT id, COALESCE(batch_name, name) AS batch_name, COALESCE(max_capacity, 50) AS max_capacity FROM batches WHERE id = $1 AND institution_id = $2`,
    [batchIdNum, instId]
  );
  if (batchRes.rowCount === 0) throw ApiError.notFound('Batch not found');
  const batch = batchRes.rows[0];

  const countRes = await query(
    `SELECT COUNT(*)::int AS current_count FROM users WHERE batch_id = $1 AND institution_id = $2 AND role = 'candidate'`,
    [batchIdNum, instId]
  );
  const currentCount = countRes.rows[0]?.current_count || 0;

  // Filter student IDs to only those belonging to this institution
  const validStudentsRes = await query(
    `SELECT id FROM users WHERE id = ANY($1::int[]) AND institution_id = $2 AND role = 'candidate'`,
    [student_ids, instId]
  );
  const validStudentIds = validStudentsRes.rows.map(r => r.id);

  if (validStudentIds.length === 0) {
    throw ApiError.badRequest('No valid institution students found in selection.');
  }

  // Filter students who are not already in this batch
  const newStudentsRes = await query(
    `SELECT id FROM users WHERE id = ANY($1::int[]) AND (batch_id IS NULL OR batch_id != $2)`,
    [validStudentIds, batchIdNum]
  );
  const newStudentsToAdd = newStudentsRes.rows.map(r => r.id);

  if (newStudentsToAdd.length === 0) {
    return res.json({ success: true, added_count: 0, message: 'All selected students are already in this batch.' });
  }

  if (currentCount + newStudentsToAdd.length > batch.max_capacity) {
    const available = Math.max(0, batch.max_capacity - currentCount);
    throw ApiError.badRequest(
      `Batch capacity exceeded. ${available} seat(s) available, but ${newStudentsToAdd.length} student(s) selected.`
    );
  }

  // Assign students to batch
  await query(
    `UPDATE users SET batch_id = $1 WHERE id = ANY($2::int[]) AND institution_id = $3`,
    [batchIdNum, newStudentsToAdd, instId]
  );
  await query(
    `UPDATE student_profiles SET batch_id = $1 WHERE user_id = ANY($2::int[]) AND institution_id = $3`,
    [batchIdNum, newStudentsToAdd, instId]
  );

  res.json({
    success: true,
    added_count: newStudentsToAdd.length,
    message: `${newStudentsToAdd.length} student(s) added to "${batch.batch_name}" successfully.`,
  });
});

export const removeStudentFromBatch = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { batch_id, student_id } = req.params;

  const batchIdNum = Number(batch_id);
  const studentIdNum = Number(student_id);

  const result = await query(
    `UPDATE users SET batch_id = NULL WHERE id = $1 AND institution_id = $2 AND batch_id = $3 RETURNING id, name`,
    [studentIdNum, instId, batchIdNum]
  );

  if (result.rowCount === 0) {
    throw ApiError.notFound('Student not found in this batch.');
  }

  await query(
    `UPDATE student_profiles SET batch_id = NULL WHERE user_id = $1 AND institution_id = $2`,
    [studentIdNum, instId]
  );

  res.json({
    success: true,
    message: `Student "${result.rows[0].name}" removed from batch. Account remains active in master roster.`,
    student_id: studentIdNum,
  });
});

export const getBatchTestSeries = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { batch_id } = req.params;

  const batchIdNum = Number(batch_id);

  const [testsRes, seriesRes] = await Promise.all([
    query(
      `SELECT DISTINCT t.id, COALESCE(t.test_name, t.title) AS test_name, t.test_type, t.test_date, t.duration_minutes, t.max_marks,
              ta.id AS assignment_id, ta.assigned_to_type, ta.assigned_to_id
       FROM test_assignments ta
       JOIN tests t ON t.id = ta.test_id
       WHERE (
         (ta.assigned_to_type = 'batch' AND ta.assigned_to_id = $1)
         OR (ta.assigned_to_type = 'institution' AND ta.assigned_to_id = $2)
         OR (ta.assigned_to_type = 'all')
       ) AND COALESCE(t.is_deleted, FALSE) = FALSE
       ORDER BY t.id DESC`,
      [batchIdNum, instId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT tsa.id AS assignment_id, tsa.test_series_id AS series_id, ts.title, ts.exam_type,
              tsa.assigned_to_type, tsa.assigned_to_id,
              (SELECT COUNT(*)::int FROM test_series_tests tst WHERE tst.series_id = ts.id) AS tests_count
       FROM test_series_assignments tsa
       JOIN test_series ts ON ts.id = tsa.test_series_id AND COALESCE(ts.is_active, TRUE) = TRUE
       WHERE (
         (tsa.assigned_to_type = 'batch' AND tsa.assigned_to_id = $1)
         OR (tsa.assigned_to_type = 'institution' AND tsa.assigned_to_id = $2)
       )
       ORDER BY tsa.id DESC`,
      [batchIdNum, instId]
    ).catch(() => ({ rows: [] })),
  ]);

  res.json({
    success: true,
    count: testsRes.rows.length,
    tests: testsRes.rows,
    assigned_series: seriesRes.rows,
  });
});

export const getBatchPerformance = asyncHandler(async (req, res) => {
  const instId = req.institution_id;
  const { batch_id } = req.params;

  const batchIdNum = Number(batch_id);

  const [batchRes, statsRes, studentPerfRes, testTrendRes, subjectRes] = await Promise.all([
    query(
      `SELECT id, COALESCE(batch_name, name) AS batch_name, target_exam, COALESCE(max_capacity, 50) AS max_capacity
       FROM batches WHERE id = $1 AND institution_id = $2`,
      [batchIdNum, instId]
    ),
    query(
      `WITH combined AS (
         SELECT ta.test_id AS test_ref, ta.student_id, ta.percentage::numeric AS percentage
         FROM test_attempts ta
         JOIN users u ON u.id = ta.student_id
         WHERE u.batch_id = $1 AND u.institution_id = $2 AND u.role = 'candidate' AND ta.submitted_at IS NOT NULL
         UNION ALL
         SELECT at.assessment_id AS test_ref, at.candidate_id AS student_id, s.percentage::numeric AS percentage
         FROM attempts at
         JOIN scores s ON s.attempt_id = at.id
         JOIN users u ON u.id = at.candidate_id
         WHERE u.batch_id = $1 AND u.institution_id = $2 AND u.role = 'candidate' AND at.submitted_at IS NOT NULL
       )
       SELECT
         (SELECT COUNT(*)::int FROM users WHERE batch_id = $1 AND institution_id = $2 AND role = 'candidate') AS total_students,
         COUNT(DISTINCT c.student_id)::int AS active_students,
         COUNT(DISTINCT c.test_ref)::int AS tests_attempted,
         COUNT(c.student_id)::int AS total_attempts,
         COALESCE(ROUND(AVG(c.percentage), 1), 0) AS average_score,
         COALESCE(ROUND(MAX(c.percentage), 1), 0) AS highest_score
       FROM combined c`,
      [batchIdNum, instId]
    ),
    query(
      `WITH combined AS (
         SELECT ta.student_id, ta.percentage::numeric AS percentage, ta.submitted_at
         FROM test_attempts ta
         JOIN users u ON u.id = ta.student_id
         WHERE u.batch_id = $1 AND u.institution_id = $2 AND u.role = 'candidate' AND ta.submitted_at IS NOT NULL
         UNION ALL
         SELECT at.candidate_id AS student_id, s.percentage::numeric AS percentage, at.submitted_at
         FROM attempts at
         JOIN scores s ON s.attempt_id = at.id
         JOIN users u ON u.id = at.candidate_id
         WHERE u.batch_id = $1 AND u.institution_id = $2 AND u.role = 'candidate' AND at.submitted_at IS NOT NULL
       ),
       ranked AS (
         SELECT student_id, percentage, ROW_NUMBER() OVER (PARTITION BY student_id ORDER BY submitted_at DESC) AS rn
         FROM combined
       )
       SELECT u.id AS student_id, u.name AS student_name, u.roll_number,
              COUNT(r.student_id)::int AS attempts_count,
              COALESCE(ROUND(AVG(r.percentage), 1), 0) AS average_score,
              COALESCE(ROUND(MAX(r.percentage), 1), 0) AS highest_score,
              CASE
                WHEN AVG(CASE WHEN r.rn <= 3 THEN r.percentage END) IS NOT NULL
                 AND AVG(CASE WHEN r.rn BETWEEN 4 AND 6 THEN r.percentage END) IS NOT NULL
                THEN ROUND(AVG(CASE WHEN r.rn <= 3 THEN r.percentage END) - AVG(CASE WHEN r.rn BETWEEN 4 AND 6 THEN r.percentage END), 1)
                ELSE NULL
              END AS score_change
       FROM users u
       LEFT JOIN ranked r ON r.student_id = u.id
       WHERE u.batch_id = $1 AND u.institution_id = $2 AND u.role = 'candidate'
       GROUP BY u.id, u.name, u.roll_number
       ORDER BY average_score DESC, u.name ASC`,
      [batchIdNum, instId]
    ),
    query(
      `WITH combined AS (
         SELECT COALESCE(t.test_name, t.title, CONCAT('Test #', ta.test_id)) AS test_name,
                ta.submitted_at::date AS test_date,
                ta.percentage::numeric AS percentage
         FROM test_attempts ta
         JOIN users u ON u.id = ta.student_id
         LEFT JOIN tests t ON t.id = ta.test_id
         WHERE u.batch_id = $1 AND u.institution_id = $2 AND u.role = 'candidate' AND ta.submitted_at IS NOT NULL
         UNION ALL
         SELECT COALESCE(a.title, CONCAT('Assessment #', at.assessment_id)) AS test_name,
                at.submitted_at::date AS test_date,
                s.percentage::numeric AS percentage
         FROM attempts at
         JOIN scores s ON s.attempt_id = at.id
         JOIN users u ON u.id = at.candidate_id
         LEFT JOIN assessments a ON a.id = at.assessment_id
         WHERE u.batch_id = $1 AND u.institution_id = $2 AND u.role = 'candidate' AND at.submitted_at IS NOT NULL
       )
       SELECT test_name, test_date, ROUND(AVG(percentage), 1) AS avg_score, COUNT(*)::int AS attempts_count
       FROM combined
       GROUP BY test_name, test_date
       ORDER BY test_date ASC
       LIMIT 10`,
      [batchIdNum, instId]
    ).catch(() => ({ rows: [] })),
    query(
      `WITH attempt_questions AS (
         SELECT
           COALESCE(NULLIF(TRIM(q.subject), ''), NULLIF(TRIM(s_subj.name), ''), NULLIF(TRIM(sec.name), ''), NULLIF(TRIM(a.subject), ''), 'General') AS raw_subject,
           CASE
             WHEN ans.id IS NOT NULL AND (
               ans.selected_index IS NOT NULL
               OR ans.numeric_answer IS NOT NULL
               OR (ans.selected_indices IS NOT NULL AND jsonb_array_length(CASE WHEN jsonb_typeof(ans.selected_indices) = 'array' THEN ans.selected_indices ELSE '[]'::jsonb END) > 0)
             ) THEN 1 ELSE 0 END AS is_attempted,
           CASE
             WHEN q.question_type IN ('mcq', 'single_choice', 'assertion_reason') AND ans.selected_index IS NOT NULL AND ans.selected_index = q.correct_index THEN 1
             WHEN q.question_type IN ('integer', 'numerical') AND ans.numeric_answer IS NOT NULL AND abs(ans.numeric_answer - q.numeric_answer) <= COALESCE(q.numerical_tolerance, 0.01) THEN 1
             WHEN q.question_type = 'multi_select' AND ans.selected_indices IS NOT NULL AND ans.selected_indices = q.correct_indices THEN 1
             ELSE 0 END AS is_correct
         FROM attempts at
         JOIN assessments a ON a.id = at.assessment_id
         JOIN users u ON u.id = at.candidate_id
         JOIN questions q ON q.assessment_id = at.assessment_id
         LEFT JOIN answers ans ON ans.attempt_id = at.id AND ans.question_id = q.id
         LEFT JOIN subjects s_subj ON s_subj.id = q.subject_id
         LEFT JOIN assessment_sections sec ON sec.id = q.section_id
         WHERE u.batch_id = $1 AND u.institution_id = $2 AND u.role = 'candidate' AND at.submitted_at IS NOT NULL
         UNION ALL
         SELECT
           COALESCE(NULLIF(TRIM(elem->>'subject'), ''), 'General') AS raw_subject,
           CASE WHEN (elem->>'isAttempted')::boolean = true OR elem->>'selectedOption' IS NOT NULL THEN 1 ELSE 0 END AS is_attempted,
           CASE WHEN (elem->>'isCorrect')::boolean = true THEN 1 ELSE 0 END AS is_correct
         FROM test_attempts ta
         JOIN users u ON u.id = ta.student_id
         CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ta.question_responses) = 'array' THEN ta.question_responses ELSE '[]'::jsonb END) AS elem
         WHERE u.batch_id = $1 AND u.institution_id = $2 AND u.role = 'candidate' AND ta.submitted_at IS NOT NULL
       ),
       normalized AS (
         SELECT
           CASE
             WHEN LOWER(raw_subject) LIKE '%phys%' THEN 'Physics'
             WHEN LOWER(raw_subject) LIKE '%chem%' THEN 'Chemistry'
             WHEN LOWER(raw_subject) LIKE '%math%' THEN 'Mathematics'
             WHEN LOWER(raw_subject) LIKE '%bio%' OR LOWER(raw_subject) LIKE '%botany%' OR LOWER(raw_subject) LIKE '%zoology%' THEN 'Biology'
             ELSE raw_subject
           END AS subject,
           is_attempted,
           is_correct
         FROM attempt_questions
       )
       SELECT subject,
              SUM(is_attempted)::int AS attempted_count,
              SUM(is_correct)::int AS correct_count,
              COALESCE(ROUND((SUM(is_correct)::numeric / NULLIF(SUM(is_attempted), 0)) * 100, 1), 0) AS accuracy_rate
       FROM normalized
       GROUP BY subject
       HAVING SUM(is_attempted) > 0
       ORDER BY attempted_count DESC
       LIMIT 6`,
      [batchIdNum, instId]
    ).catch(() => ({ rows: [] })),
  ]);

  if (batchRes.rowCount === 0) throw ApiError.notFound('Batch not found');

  const stats = statsRes.rows[0] || {};
  const studentRows = studentPerfRes.rows || [];
  const deltas = studentRows.filter((s) => s.score_change !== null).map((s) => Number(s.score_change));
  const avgDelta = deltas.length > 0 ? Math.round((deltas.reduce((a, v) => a + v, 0) / deltas.length) * 10) / 10 : null;
  const improvingCount = studentRows.filter((s) => s.score_change !== null && Number(s.score_change) >= 10).length;
  const followupCount = studentRows.filter(
    (s) => (s.score_change !== null && Number(s.score_change) <= -10) || (Number(s.attempts_count) > 0 && Number(s.average_score) < 45) || Number(s.attempts_count) === 0
  ).length;
  const totalStudents = Number(stats.total_students || 0);
  const activeStudents = Number(stats.active_students || 0);

  res.json({
    success: true,
    batch: batchRes.rows[0],
    performance: {
      total_students: totalStudents,
      active_students: activeStudents,
      participation_rate: totalStudents > 0 ? Math.min(100, Math.round((activeStudents / totalStudents) * 100)) : 0,
      tests_attempted: stats.tests_attempted || 0,
      total_attempts: stats.total_attempts || 0,
      average_score: Number(stats.average_score) || 0,
      highest_score: Number(stats.highest_score) || 0,
      score_change: avgDelta,
      improving_count: improvingCount,
      followup_count: followupCount,
      test_trend: testTrendRes.rows || [],
      subject_performance: subjectRes.rows || [],
      students: studentRows,
    },
  });
});


/**
 * 14. INVOICES & BILLING
 * GET /api/institution/:id/invoices & POST /api/institution/:id/invoices/request-licenses
 */
export const listInstitutionInvoices = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);

  const [invRes, instRes, usedRes, pkgRes, tsRes, batchSeatRes, licReqRes] = await Promise.all([
    query(
      `SELECT * FROM institution_invoices WHERE institution_id = $1 ORDER BY id DESC`,
      [instId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT id, name, total_licenses, used_licenses FROM institutions WHERE id = $1`,
      [instId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT COUNT(*)::int AS cnt FROM users WHERE institution_id = $1 AND role = 'candidate'`,
      [instId]
    ).catch(() => ({ rows: [{ cnt: 0 }] })),
    query(
      `SELECT tp.package_name, ip.purchased_at, ip.valid_until
       FROM institution_packages ip
       JOIN test_packages tp ON tp.id = ip.package_id
       WHERE ip.institution_id = $1 AND ip.is_active = TRUE
       ORDER BY ip.id DESC LIMIT 1`,
      [instId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT ts.name AS series_name, tsa.created_at,
              (tsa.created_at + (COALESCE(tsa.validity_days, ts.validity_days, 365) || ' days')::interval) AS valid_until
       FROM institution_test_series_assignments tsa
       JOIN test_series ts ON ts.id = tsa.test_series_id
       WHERE tsa.institution_id = $1
       ORDER BY valid_until DESC NULLS LAST LIMIT 1`,
      [instId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT b.id AS batch_id,
              COALESCE(b.batch_name, b.name, CONCAT('Batch #', b.id)) AS batch_name,
              COALESCE(b.max_capacity, 50)::int AS max_capacity,
              COUNT(u.id)::int AS enrolled_count
       FROM batches b
       LEFT JOIN users u ON u.batch_id = b.id AND u.institution_id = $1 AND u.role = 'candidate'
       WHERE b.institution_id = $1 AND COALESCE(b.archived, FALSE) = FALSE
       GROUP BY b.id, b.batch_name, b.name, b.max_capacity
       ORDER BY enrolled_count DESC, b.id ASC`,
      [instId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT be.id, be.reference_code, be.student_count, be.interested_package, be.message, be.status, be.created_at
       FROM b2b_enquiries be
       JOIN institutions i ON LOWER(i.name) = LOWER(be.institution_name)
       WHERE i.id = $1 AND be.status = 'Licence Request'
       ORDER BY be.id DESC LIMIT 10`,
      [instId]
    ).catch(() => ({ rows: [] })),
  ]);

  const invoices = invRes.rows || [];
  const inst = instRes.rows[0] || {};
  const totalLicenses = Number(inst.total_licenses || 50);
  const usedLicenses = Number(usedRes.rows[0]?.cnt ?? inst.used_licenses ?? 0);
  const availableLicenses = Math.max(0, totalLicenses - usedLicenses);

  const activePkg = pkgRes.rows[0] || null;
  const activeTs = tsRes.rows[0] || null;
  const validUntil = activePkg?.valid_until || activeTs?.valid_until || null;
  const daysToRenewal = validUntil
    ? Math.max(0, Math.ceil((new Date(validUntil).getTime() - Date.now()) / 86400000))
    : null;

  const hasPendingInvoice = invoices.some((inv) => {
    const st = String(inv.payment_status || '').toLowerCase();
    return st === 'pending' || st === 'unpaid' || st === 'due' || st === 'overdue';
  });
  const paymentStatus = invoices.length === 0 ? 'Active' : hasPendingInvoice ? 'Pending' : 'Paid';

  res.json({
    success: true,
    count: invoices.length,
    invoices,
    subscription: {
      institution_name: inst.name || 'Institution',
      package_name: activePkg?.package_name || activeTs?.series_name || 'AIETS Institutional',
      purchased_at: activePkg?.purchased_at || activeTs?.created_at || null,
      valid_until: validUntil,
      days_to_renewal: daysToRenewal,
      total_licenses: totalLicenses,
      used_licenses: usedLicenses,
      available_licenses: availableLicenses,
      payment_status: paymentStatus,
      invoices_count: invoices.length,
    },
    batch_seat_usage: batchSeatRes.rows || [],
    pending_requests: licReqRes.rows || [],
  });
});

export const requestAdditionalLicenses = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const { requested_quantity, message } = req.body;

  if (!requested_quantity || Number(requested_quantity) <= 0) {
    throw ApiError.badRequest('Please enter a valid licence quantity.');
  }

  const instRes = await query(
    `SELECT name, COALESCE(contact_email, email) AS email, contact_person, contact_mobile, city, state 
     FROM institutions WHERE id = $1`,
    [instId]
  );
  const inst = instRes.rows[0];
  const instName = inst?.name || `Institution #${instId}`;
  const contactEmail = inst?.email || 'admin@institution.edu';
  const contactPerson = inst?.contact_person || 'Institution Admin';
  const mobileNumber = inst?.contact_mobile || 'N/A';
  const city = inst?.city || 'N/A';
  const state = inst?.state || 'N/A';
  const refCode = `LIC-REQ-${Date.now()}`;

  // 1. Log in institution_notifications (so Institution Portal shows it in Notifications tab)
  await query(
    `INSERT INTO institution_notifications (institution_id, title, message, type)
     VALUES ($1, $2, $3, 'license')`,
    [
      instId,
      `Licence Expansion Request (${requested_quantity} seats)`,
      `Your request for ${requested_quantity} additional student seats has been submitted to Edvedum Billing Team. Reference code: ${refCode}`,
    ]
  ).catch((err) => console.error('Error inserting institution notification:', err));

  // 2. Insert into b2b_enquiries (so Admin Panel B2B/Leads panel sees the request)
  await query(
    `INSERT INTO b2b_enquiries (
      reference_code, institution_name, contact_person, designation, mobile_number, email,
      city, state, institution_type, student_count, target_exam,
      interested_package, message, status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      refCode,
      instName,
      contactPerson,
      'Administrator',
      mobileNumber,
      contactEmail,
      city,
      state,
      'Active Institution',
      `${requested_quantity} Additional Seats`,
      'Licence Expansion',
      `Licence Request for ${requested_quantity} Seats`,
      message ? message.trim() : `Request for ${requested_quantity} additional student licences for ${instName}.`,
      'Licence Request',
    ]
  ).catch((err) => console.error('Error inserting b2b_enquiry for licence request:', err));

  // 3. Create persistent Admin Notification (so Admin Portal notification bell gets notified)
  await createAdminNotification({
    title: `🏫 Licence Expansion Request: ${instName}`,
    body: `${instName} requested ${requested_quantity} additional student seats. ${message ? `Message: "${message.trim()}"` : ''} [Ref: ${refCode}]`,
    type: 'licence_request',
  }).catch((err) => console.error('Error creating admin notification for licence request:', err));

  res.status(201).json({
    success: true,
    message: `Licence request for ${requested_quantity} seats submitted successfully. Our team will contact ${contactEmail} shortly.`,
  });
});

/**
 * 15. NOTIFICATIONS & REMINDERS
 * GET /api/institution/:id/notifications & POST /api/institution/:id/notifications/send-reminder
 */
export const listInstitutionNotifications = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const result = await query(
    `SELECT * FROM institution_notifications WHERE institution_id = $1 ORDER BY id DESC LIMIT 50`,
    [instId]
  );
  const unreadCount = result.rows.filter(n => !n.is_read).length;

  res.json({
    success: true,
    unread_count: unreadCount,
    notifications: result.rows,
  });
});

export const markNotificationAsRead = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const { notif_id } = req.params;

  await query(
    `UPDATE institution_notifications SET is_read = TRUE WHERE id = $1 AND institution_id = $2`,
    [Number(notif_id), instId]
  );

  res.json({ success: true, message: 'Notification marked as read.' });
});

export const sendStudentReminder = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const { target_type, target_id, custom_message } = req.body;

  let candidateRows = [];

  if (target_type === 'student' && target_id) {
    const studentRes = await query('SELECT id FROM users WHERE id = $1 AND institution_id = $2 AND role = $3', [Number(target_id), instId, 'candidate']);
    candidateRows = studentRes.rows;
  } else if (target_type === 'batch' && target_id) {
    const batchRes = await query('SELECT id FROM users WHERE batch_id = $1 AND institution_id = $2 AND role = $3', [Number(target_id), instId, 'candidate']);
    candidateRows = batchRes.rows;
  } else {
    const allRes = await query('SELECT id FROM users WHERE institution_id = $1 AND role = $2', [instId, 'candidate']);
    candidateRows = allRes.rows;
  }

  const recipientCount = candidateRows.length;
  const notifTitle = 'Institution Announcement';
  const notifBody = custom_message || `Important reminder from your institution regarding AIETS examinations and study schedule.`;

  // Insert candidate notification into notifications table for each student in the batch/target
  for (const student of candidateRows) {
    try {
      await query(
        `INSERT INTO notifications (user_id, title, body, type)
         VALUES ($1, $2, $3, 'announcement')`,
        [student.id, notifTitle, notifBody]
      );
    } catch (_) {}
  }

  // Insert audit record into institution_notifications table
  try {
    await query(
      `INSERT INTO institution_notifications (institution_id, title, message, type, target_type, target_id)
       VALUES ($1, $2, $3, 'reminder', $4, $5)`,
      [
        instId,
        'Test Reminder Dispatched',
        notifBody,
        target_type || 'all',
        target_id ? Number(target_id) : null,
      ]
    );
  } catch (_) {}

  res.json({
    success: true,
    message: `Test reminder dispatched successfully to ${recipientCount} student(s).`,
  });
});

/**
 * GET available test series
 */
export const getAvailableTestSeries = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);

  // 1. Fetch assigned packages from institution_packages
  const assignedPkgRes = await query(
    `SELECT COALESCE(ts.id, tp.id) AS id,
            tp.id AS package_id,
            ts.id AS series_id,
            COALESCE(ts.title, tp.package_name) AS title,
            tp.package_name,
            COALESCE(ts.description, tp.description) AS description,
            COALESCE(
              ts.exam_type,
              CASE
                WHEN tp.package_name ILIKE '%NEET-PG%' OR tp.package_name ILIKE '%NEET PG%' THEN 'NEET PG'
                WHEN tp.package_name ILIKE '%NEET%' THEN 'NEET'
                WHEN tp.package_name ILIKE '%JEE%' THEN 'JEE Main'
                ELSE 'NEET / JEE'
              END
            ) AS exam_type,
            COALESCE(ts.target_year, '2027') AS target_year,
            COALESCE(ts.validity_days, 365) AS validity_days,
            'Assigned Package' AS status,
            TRUE AS is_assigned,
            ip.purchased_at,
            ip.valid_until,
            COALESCE(
              (
                SELECT json_agg(
                  json_build_object(
                    'id', t.id,
                    'title', COALESCE(t.test_name, t.title),
                    'test_name', COALESCE(t.test_name, t.title),
                    'test_type', COALESCE(t.test_type, 'CBT Exam'),
                    'duration_minutes', COALESCE(t.duration_minutes, 180),
                    'max_marks', COALESCE(t.max_marks, 720),
                    'test_date', t.test_date,
                    'package_id', COALESCE(ts.id, tp.id),
                    'package_name', COALESCE(ts.title, tp.package_name)
                  ) ORDER BY t.id ASC
                )
                FROM test_series_tests tst2
                JOIN tests t ON t.id = tst2.test_id AND COALESCE(t.is_deleted, FALSE) = FALSE
                WHERE ts.id IS NOT NULL AND tst2.series_id = ts.id
              ),
              (
                SELECT json_agg(
                  json_build_object(
                    'id', t.id,
                    'title', COALESCE(t.test_name, t.title),
                    'test_name', COALESCE(t.test_name, t.title),
                    'test_type', COALESCE(t.test_type, 'CBT Exam'),
                    'duration_minutes', COALESCE(t.duration_minutes, 180),
                    'max_marks', COALESCE(t.max_marks, 720),
                    'test_date', t.test_date,
                    'package_id', tp.id,
                    'package_name', tp.package_name
                  ) ORDER BY t.id ASC
                )
                FROM package_tests pt
                JOIN tests t ON t.id = pt.test_id AND COALESCE(t.is_deleted, FALSE) = FALSE
                WHERE pt.package_id = tp.id
              ),
              '[]'::json
            ) AS tests
     FROM institution_packages ip
     JOIN test_packages tp ON tp.id = ip.package_id
     LEFT JOIN test_series ts ON LOWER(TRIM(ts.title)) = LOWER(TRIM(tp.package_name))
     WHERE ip.institution_id = $1 AND COALESCE(ip.is_active, TRUE) = TRUE
     ORDER BY ip.id DESC`,
    [instId]
  ).catch((err) => {
    console.error('Error fetching assigned packages from institution_packages:', err);
    return { rows: [] };
  });

  // 2. Fetch assigned series from test_series_assignments (assigned to institution or all)
  const assignedSeriesRes = await query(
    `SELECT ts.id,
            tp.id AS package_id,
            ts.id AS series_id,
            ts.title,
            ts.title AS package_name,
            ts.description,
            COALESCE(ts.exam_type, 'NEET / JEE') AS exam_type,
            COALESCE(ts.target_year, '2027') AS target_year,
            COALESCE(tsa.validity_days, ts.validity_days, 365) AS validity_days,
            'Assigned Package' AS status,
            TRUE AS is_assigned,
            tsa.created_at AS purchased_at,
            (tsa.created_at + (COALESCE(tsa.validity_days, ts.validity_days, 365) || ' days')::interval) AS valid_until,
            COALESCE(
              (
                SELECT json_agg(
                  json_build_object(
                    'id', t.id,
                    'title', COALESCE(t.test_name, t.title),
                    'test_name', COALESCE(t.test_name, t.title),
                    'test_type', COALESCE(t.test_type, 'CBT Exam'),
                    'duration_minutes', COALESCE(t.duration_minutes, 180),
                    'max_marks', COALESCE(t.max_marks, 720),
                    'test_date', t.test_date,
                    'package_id', ts.id,
                    'package_name', ts.title
                  ) ORDER BY t.id ASC
                )
                FROM test_series_tests tst2
                JOIN tests t ON t.id = tst2.test_id AND COALESCE(t.is_deleted, FALSE) = FALSE
                WHERE tst2.series_id = ts.id
              ),
              '[]'::json
            ) AS tests
     FROM test_series_assignments tsa
     JOIN test_series ts ON ts.id = tsa.test_series_id AND COALESCE(ts.is_active, TRUE) = TRUE
     LEFT JOIN test_packages tp ON LOWER(TRIM(tp.package_name)) = LOWER(TRIM(ts.title))
     WHERE (tsa.assigned_to_type = 'institution' AND tsa.assigned_to_id = $1)
        OR tsa.assigned_to_type = 'all'
     ORDER BY tsa.id DESC`,
    [instId]
  ).catch((err) => {
    console.error('Error fetching assigned series from test_series_assignments:', err);
    return { rows: [] };
  });

  // 3. Fetch full test series catalogue
  const seriesRes = await query(
    `SELECT ts.id,
            ts.id AS series_id,
            ts.title,
            ts.title AS package_name,
            ts.description,
            COALESCE(ts.exam_type, 'NEET / JEE') AS exam_type,
            COALESCE(ts.target_year, '2027') AS target_year,
            COALESCE(ts.validity_days, 365) AS validity_days,
            'Available Series' AS status,
            FALSE AS is_assigned,
            COALESCE(
              (
                SELECT json_agg(
                  json_build_object(
                    'id', t.id,
                    'title', COALESCE(t.test_name, t.title),
                    'test_name', COALESCE(t.test_name, t.title),
                    'test_type', COALESCE(t.test_type, 'CBT Exam'),
                    'duration_minutes', COALESCE(t.duration_minutes, 180),
                    'max_marks', COALESCE(t.max_marks, 720),
                    'test_date', t.test_date,
                    'package_id', ts.id,
                    'package_name', ts.title
                  ) ORDER BY t.id ASC
                )
                FROM test_series_tests tst2
                JOIN tests t ON t.id = tst2.test_id AND COALESCE(t.is_deleted, FALSE) = FALSE
                WHERE tst2.series_id = ts.id
              ),
              '[]'::json
            ) AS tests
     FROM test_series ts
     WHERE COALESCE(ts.is_active, TRUE) = TRUE
     ORDER BY ts.id DESC`
  ).catch(() => ({ rows: [] }));

  // 4. Deduplicate assigned packages by normalized title
  const assignedMap = new Map();
  const allAssignedRows = [...assignedPkgRes.rows, ...assignedSeriesRes.rows];

  for (const pkg of allAssignedRows) {
    const rawTests = Array.isArray(pkg.tests) ? pkg.tests : [];
    const normTitle = (pkg.title || pkg.package_name || '').toLowerCase().trim();
    const key = normTitle || `pkg_${pkg.id}`;

    pkg.total_tests_count = rawTests.length > 0 ? rawTests.length : (pkg.total_tests_count || 1);

    if (!assignedMap.has(key)) {
      assignedMap.set(key, pkg);
    } else {
      const existing = assignedMap.get(key);
      const existingTests = Array.isArray(existing.tests) ? existing.tests : [];
      // Prefer the package record that has more linked tests or newer validity
      if (rawTests.length > existingTests.length) {
        assignedMap.set(key, pkg);
      }
    }
  }

  // 5. Build combined catalog packages list
  const allPackages = Array.from(assignedMap.values());

  for (const s of seriesRes.rows) {
    const sNormTitle = (s.title || s.package_name || '').toLowerCase().trim();
    const rawTests = Array.isArray(s.tests) ? s.tests : [];
    s.total_tests_count = rawTests.length > 0 ? rawTests.length : 1;

    const alreadyAssigned = allPackages.some((p) => {
      const pNormTitle = (p.title || p.package_name || '').toLowerCase().trim();
      return (
        (p.id && s.id && Number(p.id) === Number(s.id)) ||
        (p.series_id && s.id && Number(p.series_id) === Number(s.id)) ||
        (pNormTitle && sNormTitle && pNormTitle === sNormTitle)
      );
    });

    if (!alreadyAssigned) {
      allPackages.push(s);
    }
  }
  // 6. Enrich each package with active batch/student/institution assignments so admin can see & take back wrong assignments
  const activeAssignRes = await query(
    `SELECT tsa.id AS assignment_id, tsa.test_series_id, tsa.assigned_to_type, tsa.assigned_to_id,
            COALESCE(b.batch_name, b.name, u.name, 'Entire Institution') AS target_name
     FROM test_series_assignments tsa
     LEFT JOIN batches b ON tsa.assigned_to_type = 'batch' AND b.id = tsa.assigned_to_id
     LEFT JOIN users u ON tsa.assigned_to_type IN ('student', 'individual') AND u.id = tsa.assigned_to_id
     WHERE (tsa.assigned_to_type = 'institution' AND tsa.assigned_to_id = $1)
        OR (tsa.assigned_to_type = 'batch' AND tsa.assigned_to_id IN (SELECT id FROM batches WHERE institution_id = $1 AND COALESCE(archived, FALSE) = FALSE))
        OR (tsa.assigned_to_type IN ('student', 'individual') AND tsa.assigned_to_id IN (SELECT id FROM users WHERE institution_id = $1 AND role = 'candidate'))
     ORDER BY tsa.id DESC`,
    [instId]
  ).catch(() => ({ rows: [] }));

  const assignBySeriesId = new Map();
  for (const row of activeAssignRes.rows) {
    const sid = Number(row.test_series_id);
    if (!assignBySeriesId.has(sid)) assignBySeriesId.set(sid, []);
    assignBySeriesId.get(sid).push(row);
  }

  for (const pkg of allPackages) {
    const sid = Number(pkg.series_id || pkg.id);
    pkg.active_assignments = assignBySeriesId.get(sid) || [];
  }

  res.json({ success: true, count: allPackages.length, packages: allPackages });
});

/**
 * =========================================================================
 * 13. INSTITUTION CUSTOM TESTS & MANUAL QUESTION PAPER UPLOAD
 * =========================================================================
 */

/**
 * GET /api/institution/:id/custom-tests
 * List all custom tests uploaded/created by this institution.
 */
export const listInstitutionCustomTests = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);

  const testsRes = await query(
    `SELECT 
       a.id,
       a.title,
       COALESCE(a.description, a.syllabus_text, '') AS description,
       COALESCE(a.test_type, 'Custom Test') AS test_type,
       COALESCE(a.duration_minutes, 180) AS duration_minutes,
       COALESCE(a.passing_marks, 0) AS passing_marks,
       COALESCE(a.negative_marking, TRUE) AS negative_marking,
       COALESCE(a.negative_marks_per_wrong, 1) AS negative_marks_per_wrong,
       a.question_paper_url,
       a.solution_pdf_url,
       a.is_published,
       a.created_at,
       a.available_from,
       a.available_until,
       COALESCE(q_stat.question_count, 0)::int AS question_count,
       COALESCE(q_stat.bank_question_count, 0)::int AS bank_question_count,
       COALESCE(q_stat.total_marks, 0)::int AS total_marks,
       COALESCE(att_stat.total_attempts, 0)::int AS total_attempts,
       COALESCE(att_stat.completed_attempts, 0)::int AS completed_attempts,
       ROUND(COALESCE(att_stat.avg_score, 0)::numeric, 1) AS avg_score
     FROM assessments a
     LEFT JOIN (
       SELECT assessment_id,
              COUNT(*) AS question_count,
              COUNT(*) FILTER (WHERE bank_question_id IS NOT NULL) AS bank_question_count,
              SUM(marks) AS total_marks
       FROM questions
       GROUP BY assessment_id
     ) q_stat ON q_stat.assessment_id = a.id
     LEFT JOIN (
       SELECT 
         assessment_id, 
         COUNT(*) AS total_attempts,
         COUNT(CASE WHEN att.status::text IN ('submitted', 'auto_submitted', 'completed', 'evaluated') THEN 1 END) AS completed_attempts,
         AVG(s.marks_obtained) AS avg_score
       FROM attempts att
       LEFT JOIN scores s ON s.attempt_id = att.id
       GROUP BY assessment_id
     ) att_stat ON att_stat.assessment_id = a.id
     WHERE a.institution_id = $1 OR (a.is_institution_custom = TRUE AND a.institution_id = $1)
     ORDER BY a.id DESC`,
    [instId]
  );

  const testIds = testsRes.rows.map((t) => t.id);
  const assignmentsMap = {};

  if (testIds.length > 0) {
    const assignRes = await query(
      `SELECT 
         ta.test_id,
         ta.assigned_to_type,
         ta.assigned_to_id,
         b.batch_name,
         u.name AS student_name
       FROM test_assignments ta
       LEFT JOIN batches b ON ta.assigned_to_type = 'batch' AND b.id = ta.assigned_to_id
       LEFT JOIN users u ON ta.assigned_to_type IN ('student', 'individual') AND u.id = ta.assigned_to_id
       WHERE ta.test_id = ANY($1::int[])`,
      [testIds]
    );

    for (const row of assignRes.rows) {
      if (!assignmentsMap[row.test_id]) assignmentsMap[row.test_id] = [];
      assignmentsMap[row.test_id].push(row);
    }
  }

  const enrichedTests = testsRes.rows.map((t) => ({
    ...t,
    assignments: assignmentsMap[t.id] || [],
  }));

  res.json({ success: true, count: enrichedTests.length, tests: enrichedTests });
});

/**
 * POST /api/institution/:id/custom-tests
 * Create a new custom test / question paper and optionally assign to batches.
 */
export const createInstitutionCustomTest = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);

  const {
    title,
    test_type = 'Custom Test',
    target_exam = 'NEET',
    syllabus = '',
    duration_minutes = 180,
    passing_marks = 0,
    negative_marking = true,
    negative_marks_per_wrong = 1,
    question_paper_url = '',
    solution_pdf_url = '',
    questions = [],
    assign_to = 'none',
    batch_ids = [],
    student_ids = [],
  } = req.body;

  if (!title || !title.trim()) {
    throw ApiError.badRequest('Test title is required');
  }

  const totalQuestions = Array.isArray(questions) ? questions.length : 0;
  let computedTotalMarks = 0;
  if (totalQuestions > 0) {
    computedTotalMarks = questions.reduce((sum, q) => sum + (Number(q.marks) || 4), 0);
  } else {
    computedTotalMarks = 100;
  }

  const result = await withTransaction(async (client) => {
    // Check if req.user.id exists in users table to satisfy assessments_created_by_fkey
    let validCreatedBy = null;
    if (req.user?.id && !isNaN(Number(req.user.id))) {
      const userCheck = await client.query('SELECT id FROM users WHERE id = $1', [Number(req.user.id)]);
      if (userCheck.rowCount > 0) validCreatedBy = userCheck.rows[0].id;
    }

    // 1. Insert into assessments
    const aRes = await client.query(
      `INSERT INTO assessments (
         title, description, instructions, duration_minutes, passing_marks,
         max_violations, result_visible, is_published, created_by,
         negative_marking, negative_marks_per_wrong, test_type,
         syllabus_text, question_paper_url, solution_pdf_url,
         institution_id, is_institution_custom
       ) VALUES ($1, $2, $3, $4, $5, 5, true, true, $6, $7, $8, $9, $10, $11, $12, $13, true)
       RETURNING *`,
      [
        title.trim(),
        syllabus || 'Authentic assessment created by institution admin.',
        `1. Proctored online test. Maintain absolute academic integrity.\n2. Marking: +${questions[0]?.marks || 4} for correct, -${negative_marking ? negative_marks_per_wrong : 0} for incorrect.\n3. The test will auto-submit when the countdown timer expires.`,
        Number(duration_minutes) || 180,
        Number(passing_marks) || 0,
        validCreatedBy,
        Boolean(negative_marking),
        Number(negative_marks_per_wrong) || 1,
        target_exam || test_type || 'Custom Test',
        syllabus,
        question_paper_url || '',
        solution_pdf_url || '',
        instId,
      ]
    );

    const assessment = aRes.rows[0];

    // 2. Insert or sync into tests
    await client.query(
      `INSERT INTO tests (
         id, test_name, title, test_type, test_date, start_time, end_time,
         duration_minutes, syllabus, max_marks, is_published,
         question_paper_url, solution_pdf_url, institution_id, is_institution_custom
       ) VALUES ($1, $2, $3, $4, NOW()::date, '00:00:00', '23:59:59', $5, $6, $7, true, $8, $9, $10, true)
       ON CONFLICT (id) DO UPDATE SET
         test_name = EXCLUDED.test_name,
         title = EXCLUDED.title,
         duration_minutes = EXCLUDED.duration_minutes,
         syllabus = EXCLUDED.syllabus,
         max_marks = EXCLUDED.max_marks,
         question_paper_url = EXCLUDED.question_paper_url,
         solution_pdf_url = EXCLUDED.solution_pdf_url,
         institution_id = EXCLUDED.institution_id,
         is_institution_custom = EXCLUDED.is_institution_custom`,
      [
        assessment.id,
        title.trim(),
        title.trim(),
        target_exam || test_type || 'Custom Test',
        Number(duration_minutes) || 180,
        syllabus,
        computedTotalMarks,
        question_paper_url || '',
        solution_pdf_url || '',
        instId,
      ]
    );

    // 3. Create default section(s)
    const sRes = await client.query(
      `INSERT INTO assessment_sections (assessment_id, name, section_type, position)
       VALUES ($1, 'Main Section', 'technical_mcq', 1)
       RETURNING id`,
      [assessment.id]
    );
    const defaultSectionId = sRes.rows[0].id;

    // 4. Insert questions if provided
    if (Array.isArray(questions) && questions.length > 0) {
      for (let i = 0; i < questions.length; i++) {
        const q = questions[i];
        const qText = q.question_text || `Question ${i + 1}`;
        let rawOptions = [];
        if (Array.isArray(q.options) && q.options.length > 0) {
          rawOptions = q.options;
        } else if (q.option_a || q.option_b || q.option_c || q.option_d) {
          rawOptions = [
            q.option_a || 'Option A',
            q.option_b || 'Option B',
            q.option_c || 'Option C',
            q.option_d || 'Option D',
          ];
        } else {
          rawOptions = ['Option A', 'Option B', 'Option C', 'Option D'];
        }

        let correctIdx = 0;
        if (typeof q.correct_index === 'number' && q.correct_index >= 0) {
          correctIdx = q.correct_index;
        } else if (q.correct_answer !== undefined && q.correct_answer !== null) {
          const letter = String(q.correct_answer).toUpperCase().trim();
          const map = { A: 0, B: 1, C: 2, D: 3, '1': 0, '2': 1, '3': 2, '4': 3 };
          correctIdx = map[letter] ?? 0;
        }
        const marks = Number(q.marks) || 4;
        const solution = q.solution || q.explanation || '';
        const subject = q.subject || target_exam || 'General';
        const imageUrl = q.image_url || (Array.isArray(q.media) && q.media[0]?.url) || null;
        const media = q.media || (imageUrl ? [{ type: 'diagram', url: imageUrl, id: `diag_${i + 1}` }] : []);

        await client.query(
          `INSERT INTO questions (
             assessment_id, section_id, question_text, question_type,
             options, correct_index, marks, position, solution, subject,
             image_url, media
           ) VALUES ($1, $2, $3, 'single_choice', $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            assessment.id,
            defaultSectionId,
            qText,
            JSON.stringify(rawOptions),
            correctIdx,
            marks,
            i + 1,
            solution,
            subject,
            imageUrl,
            JSON.stringify(media),
          ]
        );
      }
    }

    // 5. Handle assignments
    const assignedBatches = [];
    const assignedStudents = [];

    if (assign_to === 'all') {
      await client.query(
        `INSERT INTO test_assignments (test_id, assigned_to_type, assigned_to_id)
         VALUES ($1, 'institution', $2)`,
        [assessment.id, instId]
      );
    } else if (assign_to === 'batch' && Array.isArray(batch_ids) && batch_ids.length > 0) {
      for (const bId of batch_ids) {
        const bNum = Number(bId);
        if (bNum > 0) {
          const bCheck = await client.query(
            'SELECT id, batch_name FROM batches WHERE id = $1 AND institution_id = $2',
            [bNum, instId]
          );
          if (bCheck.rowCount > 0) {
            await client.query(
              `INSERT INTO test_assignments (test_id, assigned_to_type, assigned_to_id)
               VALUES ($1, 'batch', $2)`,
              [assessment.id, bNum]
            );
            assignedBatches.push(bCheck.rows[0].batch_name);
          }
        }
      }
    } else if (assign_to === 'student' && Array.isArray(student_ids) && student_ids.length > 0) {
      for (const sId of student_ids) {
        const sNum = Number(sId);
        if (sNum > 0) {
          const sCheck = await client.query(
            'SELECT id, name FROM users WHERE id = $1 AND institution_id = $2',
            [sNum, instId]
          );
          if (sCheck.rowCount > 0) {
            await client.query(
              `INSERT INTO test_assignments (test_id, assigned_to_type, assigned_to_id)
               VALUES ($1, 'student', $2)`,
              [assessment.id, sNum]
            );
            assignedStudents.push(sCheck.rows[0].name);
          }
        }
      }
    }

    // (Notifications executed outside transaction)

    return {
      assessment_id: assessment.id,
      title: assessment.title,
      question_count: totalQuestions,
      assigned_to: assign_to,
      assigned_batches: assignedBatches,
      assigned_students: assignedStudents,
    };
  });

  res.status(201).json({
    success: true,
    message: 'Custom test created and assigned successfully.',
    test: result,
  });
});

/**
 * GET /api/institution/:id/custom-tests/:test_id
 * Get full details of a custom test including questions and attempts.
 */
export const getInstitutionCustomTest = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const { test_id } = req.params;

  const aRes = await query(
    `SELECT a.*, 
            COALESCE(q_stat.question_count, 0)::int AS question_count,
            COALESCE(q_stat.total_marks, 0)::int AS total_marks
     FROM assessments a
     LEFT JOIN (
       SELECT assessment_id, COUNT(*) AS question_count, SUM(marks) AS total_marks
       FROM questions
       GROUP BY assessment_id
     ) q_stat ON q_stat.assessment_id = a.id
     WHERE a.id = $1 AND (a.institution_id = $2 OR $3 = 'admin')`,
    [Number(test_id), instId, req.user?.role || '']
  );

  if (aRes.rowCount === 0) {
    throw ApiError.notFound('Custom test not found or not owned by your institution');
  }

  const assessment = aRes.rows[0];

  const [questionsRes, assignmentsRes, attemptsRes] = await Promise.all([
    query('SELECT * FROM questions WHERE assessment_id = $1 ORDER BY position ASC, id ASC', [assessment.id]),
    query(
      `SELECT ta.*, b.batch_name, u.name AS student_name, u.email AS student_email
       FROM test_assignments ta
       LEFT JOIN batches b ON ta.assigned_to_type = 'batch' AND b.id = ta.assigned_to_id
       LEFT JOIN users u ON ta.assigned_to_type IN ('student', 'individual') AND u.id = ta.assigned_to_id
       WHERE ta.test_id = $1`,
      [assessment.id]
    ),
    query(
      `SELECT att.id, att.candidate_id, att.status, att.started_at, att.submitted_at,
              u.name AS candidate_name, u.email AS candidate_email, u.roll_number,
              b.batch_name,
              s.marks_obtained, s.total_marks, s.percentage, s.passed
       FROM attempts att
       JOIN users u ON u.id = att.candidate_id
       LEFT JOIN batches b ON b.id = u.batch_id
       LEFT JOIN scores s ON s.attempt_id = att.id
       WHERE att.assessment_id = $1
       ORDER BY att.id DESC`,
      [assessment.id]
    ),
  ]);

  res.json({
    success: true,
    test: {
      ...assessment,
      questions: questionsRes.rows,
      assignments: assignmentsRes.rows,
      attempts: attemptsRes.rows,
    },
  });
});

/**
 * PUT /api/institution/:id/custom-tests/:test_id
 * Update an existing custom test.
 */
export const updateInstitutionCustomTest = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const { test_id } = req.params;
  const testIdNum = Number(test_id);

  const aCheck = await query(
    'SELECT id FROM assessments WHERE id = $1 AND institution_id = $2',
    [testIdNum, instId]
  );
  if (aCheck.rowCount === 0) {
    throw ApiError.notFound('Custom test not found or unauthorized');
  }

  const {
    title,
    test_type,
    duration_minutes,
    passing_marks,
    negative_marking,
    negative_marks_per_wrong,
    syllabus,
    question_paper_url,
    solution_pdf_url,
    questions,
  } = req.body;

  await withTransaction(async (client) => {
    // 1. Update assessments
    await client.query(
      `UPDATE assessments SET
         title = COALESCE($1, title),
         test_type = COALESCE($2, test_type),
         duration_minutes = COALESCE($3, duration_minutes),
         passing_marks = COALESCE($4, passing_marks),
         negative_marking = COALESCE($5, negative_marking),
         negative_marks_per_wrong = COALESCE($6, negative_marks_per_wrong),
         syllabus_text = COALESCE($7, syllabus_text),
         question_paper_url = COALESCE($8, question_paper_url),
         solution_pdf_url = COALESCE($9, solution_pdf_url),
         updated_at = NOW()
       WHERE id = $10 AND institution_id = $11`,
      [
        title ? title.trim() : null,
        test_type || null,
        duration_minutes ? Number(duration_minutes) : null,
        passing_marks !== undefined ? Number(passing_marks) : null,
        negative_marking !== undefined ? Boolean(negative_marking) : null,
        negative_marks_per_wrong !== undefined ? Number(negative_marks_per_wrong) : null,
        syllabus !== undefined ? syllabus : null,
        question_paper_url !== undefined ? question_paper_url : null,
        solution_pdf_url !== undefined ? solution_pdf_url : null,
        testIdNum,
        instId,
      ]
    );

    // 2. Sync to tests
    await client.query(
      `UPDATE tests SET
         test_name = COALESCE($1, test_name),
         title = COALESCE($1, title),
         duration_minutes = COALESCE($2, duration_minutes),
         syllabus = COALESCE($3, syllabus),
         question_paper_url = COALESCE($4, question_paper_url),
         solution_pdf_url = COALESCE($5, solution_pdf_url),
         updated_at = NOW()
       WHERE id = $6 AND institution_id = $7`,
      [
        title ? title.trim() : null,
        duration_minutes ? Number(duration_minutes) : null,
        syllabus !== undefined ? syllabus : null,
        question_paper_url !== undefined ? question_paper_url : null,
        solution_pdf_url !== undefined ? solution_pdf_url : null,
        testIdNum,
        instId,
      ]
    );

    // 3. Update questions if array provided
    if (Array.isArray(questions)) {
      await client.query('DELETE FROM questions WHERE assessment_id = $1', [testIdNum]);
      const secRes = await client.query('SELECT id FROM assessment_sections WHERE assessment_id = $1 LIMIT 1', [testIdNum]);
      const sectionId = secRes.rows[0]?.id || null;

      for (let i = 0; i < questions.length; i++) {
        const q = questions[i];
        const qText = q.question_text || `Question ${i + 1}`;
        const rawOptions = Array.isArray(q.options) && q.options.length > 0
          ? q.options
          : ['Option A', 'Option B', 'Option C', 'Option D'];
        const correctIdx = Number(q.correct_index) >= 0 ? Number(q.correct_index) : 0;
        const marks = Number(q.marks) || 4;
        const solution = q.solution || q.explanation || '';
        const subject = q.subject || 'General';

        await client.query(
          `INSERT INTO questions (
             assessment_id, section_id, question_text, question_type,
             options, correct_index, marks, position, solution, subject
           ) VALUES ($1, $2, $3, 'single_choice', $4, $5, $6, $7, $8, $9)`,
          [
            testIdNum,
            sectionId,
            qText,
            JSON.stringify(rawOptions),
            correctIdx,
            marks,
            i + 1,
            solution,
            subject,
          ]
        );
      }
    }
  });

  res.json({ success: true, message: 'Custom test updated successfully.' });
});

/**
 * DELETE /api/institution/:id/custom-tests/:test_id
 * Delete a custom test and its questions/assignments.
 */
export const deleteInstitutionCustomTest = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const { test_id } = req.params;
  const testIdNum = Number(test_id);

  const aRes = await query(
    'SELECT id, title FROM assessments WHERE id = $1 AND institution_id = $2',
    [testIdNum, instId]
  );
  if (aRes.rowCount === 0) {
    throw ApiError.notFound('Custom test not found or unauthorized');
  }

  const testTitle = aRes.rows[0].title;

  await withTransaction(async (client) => {
    await client.query('DELETE FROM test_assignments WHERE test_id = $1', [testIdNum]);
    await client.query('DELETE FROM questions WHERE assessment_id = $1', [testIdNum]);
    await client.query('DELETE FROM assessment_sections WHERE assessment_id = $1', [testIdNum]);
    await client.query('DELETE FROM tests WHERE id = $1 AND institution_id = $2', [testIdNum, instId]);
    await client.query('DELETE FROM assessments WHERE id = $1 AND institution_id = $2', [testIdNum, instId]);
  });

  res.json({ success: true, message: `Custom test "${testTitle}" deleted successfully.` });
});

/**
 * POST /api/institution/:id/custom-tests/:test_id/assign
 * Re-assign or update batches/students assigned to a custom test.
 */
export const assignInstitutionCustomTest = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const { test_id } = req.params;
  const { assign_to, batch_ids = [], student_ids = [] } = req.body;
  const testIdNum = Number(test_id);

  const aRes = await query(
    'SELECT id, title FROM assessments WHERE id = $1 AND institution_id = $2',
    [testIdNum, instId]
  );
  if (aRes.rowCount === 0) {
    throw ApiError.notFound('Custom test not found or unauthorized');
  }

  const testTitle = aRes.rows[0].title;

  await withTransaction(async (client) => {
    // Clear old assignments for this test
    await client.query('DELETE FROM test_assignments WHERE test_id = $1', [testIdNum]);

    if (assign_to === 'all') {
      await client.query(
        `INSERT INTO test_assignments (test_id, assigned_to_type, assigned_to_id)
         VALUES ($1, 'institution', $2)`,
        [testIdNum, instId]
      );
    } else if (assign_to === 'batch' && Array.isArray(batch_ids)) {
      for (const bId of batch_ids) {
        const bNum = Number(bId);
        if (bNum > 0) {
          const bCheck = await client.query('SELECT id FROM batches WHERE id = $1 AND institution_id = $2', [bNum, instId]);
          if (bCheck.rowCount > 0) {
            await client.query(
              `INSERT INTO test_assignments (test_id, assigned_to_type, assigned_to_id)
               VALUES ($1, 'batch', $2)`,
              [testIdNum, bNum]
            );
          }
        }
      }
    } else if (assign_to === 'student' && Array.isArray(student_ids)) {
      for (const sId of student_ids) {
        const sNum = Number(sId);
        if (sNum > 0) {
          const sCheck = await client.query('SELECT id FROM users WHERE id = $1 AND institution_id = $2', [sNum, instId]);
          if (sCheck.rowCount > 0) {
            await client.query(
              `INSERT INTO test_assignments (test_id, assigned_to_type, assigned_to_id)
               VALUES ($1, 'student', $2)`,
              [testIdNum, sNum]
            );
          }
        }
      }
    }
  });

  res.json({ success: true, message: `"${testTitle}" assignments updated successfully.` });
});

/**
 * POST /api/institution/:id/custom-tests/upload-paper
 * Upload question paper PDF or document to disk/Cloudinary.
 */
export const uploadQuestionPaperFile = asyncHandler(async (req, res) => {
  const file = req.files?.question_paper?.[0] || req.files?.file?.[0] || req.file;
  if (!file) {
    throw ApiError.badRequest('No question paper file uploaded.');
  }

  const destinationDir = path.resolve(__dirname, '../../uploads/question_papers');
  if (!fs.existsSync(destinationDir)) {
    fs.mkdirSync(destinationDir, { recursive: true });
  }

  const cleanFilename = `paper_${Date.now()}_${path.basename(file.originalname).replace(/[^\w.-]/g, '_')}`;
  const targetPath = path.join(destinationDir, cleanFilename);

  let fileBuffer = null;
  if (file.path && fs.existsSync(file.path)) {
    try { fileBuffer = fs.readFileSync(file.path); } catch (_) {}
    fs.copyFileSync(file.path, targetPath);
    try { fs.unlinkSync(file.path); } catch (_) {}
  } else if (file.buffer) {
    fileBuffer = file.buffer;
    fs.writeFileSync(targetPath, file.buffer);
  }

  let publicUrl = `/uploads/question_papers/${cleanFilename}`;

  try {
    const { v2: cloudinary } = await import('cloudinary');
    const cloudRes = await cloudinary.uploader.upload(targetPath, {
      folder: 'edvedum_question_papers',
      resource_type: 'auto',
    });
    if (cloudRes?.secure_url) {
      publicUrl = cloudRes.secure_url;
    }
  } catch (cloudErr) {
    // eslint-disable-next-line no-console
    console.warn('[uploadQuestionPaperFile] Cloudinary upload fallback to local URL:', cloudErr.message);
  }

  // Parse questions locally without any AI calls
  let parsedResult = { questions: [], answerKey: {}, total: 0 };
  if (fileBuffer) {
    try {
      parsedResult = await parseInstitutionPdf(fileBuffer);
    } catch (parseErr) {
      // eslint-disable-next-line no-console
      console.warn('[uploadQuestionPaperFile] PDF local parsing warning:', parseErr.message);
    }
  }

  res.json({
    success: true,
    url: publicUrl,
    filename: file.originalname,
    extracted_questions: parsedResult.questions || [],
    total_extracted: parsedResult.total || 0,
    answer_key_map: parsedResult.answerKey || {},
    message: parsedResult.total > 0
      ? `Successfully extracted ${parsedResult.total} questions & options from question paper.`
      : 'Question paper uploaded successfully.',
  });
});

/**
 * PUT /api/institution/:id/custom-tests/:test_id/questions/:question_id
 * Update an individual question (text, options, correct index, diagram image, solution, marks).
 */
export const updateInstitutionCustomTestQuestion = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const testId = Number(req.params.test_id);
  const questionId = Number(req.params.question_id);

  // 1. Verify ownership
  const aRes = await query(
    `SELECT id FROM assessments WHERE id = $1 AND (institution_id = $2 OR $3 = 'admin')`,
    [testId, instId, req.user?.role || '']
  );
  if (aRes.rowCount === 0) {
    throw ApiError.notFound('Custom test not found or not owned by your institution');
  }

  // 2. Verify question exists for this assessment
  const qRes = await query(
    `SELECT * FROM questions WHERE id = $1 AND assessment_id = $2`,
    [questionId, testId]
  );
  if (qRes.rowCount === 0) {
    throw ApiError.notFound('Question not found in this custom test');
  }

  const existingQ = qRes.rows[0];

  const {
    question_text,
    options,
    correct_index,
    marks,
    solution,
    image_url,
    media,
    subject,
  } = req.body;

  let rawOptions = existingQ.options;
  if (Array.isArray(options) && options.length > 0) {
    rawOptions = options;
  }

  const targetQuestionText = question_text !== undefined ? String(question_text).trim() : existingQ.question_text;
  const parsedCorrectIndex = correct_index !== undefined && correct_index !== null ? Number(correct_index) : existingQ.correct_index;
  const parsedMarks = marks !== undefined && marks !== null && !isNaN(Number(marks)) ? Number(marks) : existingQ.marks;
  const targetSolution = solution !== undefined ? solution : existingQ.solution;
  const targetSubject = subject !== undefined ? subject : existingQ.subject;

  let finalImageUrl = existingQ.image_url;
  let finalMedia = existingQ.media;

  if (image_url !== undefined) {
    finalImageUrl = image_url || null;
    if (!finalImageUrl) {
      finalMedia = [];
    } else {
      finalMedia = [{ type: 'diagram', url: finalImageUrl, id: `diag_${existingQ.position || 1}` }];
    }
  } else if (media !== undefined) {
    finalMedia = media;
  }

  const targetTopic = req.body.topic !== undefined ? req.body.topic : existingQ.topic;

  await ensureQuestionPersistenceSchema(query);
  assertOptimisticVersion(existingQ, {
    version: req.body?.version,
    expected_version: req.body?.expected_version,
    client_updated_at: req.body?.client_updated_at,
  });

  const diff = diffQuestionFields(existingQ, {
    question_text: targetQuestionText,
    options: typeof rawOptions === 'string' ? rawOptions : JSON.stringify(rawOptions),
    correct_index: parsedCorrectIndex,
    marks: parsedMarks,
    solution: targetSolution,
    image_url: finalImageUrl || null,
    subject: targetSubject || null,
    topic: targetTopic || null,
  });
  const versionBefore = Number(existingQ.version || 1);
  const versionAfter = versionBefore + 1;
  const mergedFields = mergeModifiedFields(existingQ.manual_edited_fields, diff.modifiedFields);

  const updatedRes = await query(
    `UPDATE questions SET
       question_text = $1,
       options = $2,
       correct_index = $3,
       correct_option_index = $3,
       marks = $4,
       solution = $5,
       explanation = $5,
       image_url = $6,
       media = $7,
       subject = $8,
       topic = $9,
       version = $10,
       is_manually_edited = TRUE,
       manual_edited_at = NOW(),
       manual_edited_by = $11,
       manual_edited_fields = $12::jsonb,
       updated_at = NOW()
     WHERE id = $13 AND assessment_id = $14
     RETURNING *`,
    [
      targetQuestionText,
      typeof rawOptions === 'string' ? rawOptions : JSON.stringify(rawOptions),
      parsedCorrectIndex,
      parsedMarks,
      targetSolution,
      finalImageUrl || null,
      typeof finalMedia === 'string' ? finalMedia : JSON.stringify(finalMedia || []),
      targetSubject || null,
      targetTopic || null,
      versionAfter,
      req.user?.id || null,
      JSON.stringify(mergedFields),
      questionId,
      testId,
    ]
  );

  await recordQuestionAudit(query, {
    entity_type: 'question',
    entity_id: Number(questionId),
    assessment_id: Number(testId),
    admin_user_id: req.user?.id || null,
    source: 'institution_admin',
    version_before: versionBefore,
    version_after: versionAfter,
    modified_fields: diff.modifiedFields,
    previous_values: diff.previousValues,
    new_values: diff.newValues,
    previous_image_url: diff.previousImageUrl,
    new_image_url: diff.newImageUrl,
  });

  // Update assessment updated_at timestamp and invalidate student/admin exam caches
  await query(
    `UPDATE assessments SET updated_at = NOW() WHERE id = $1`,
    [testId]
  );
  await invalidateAllQuestionCaches({
    assessmentIds: [Number(testId)],
    questionIds: [Number(questionId)],
  });

  res.json({
    success: true,
    question: updatedRes.rows[0],
    message: 'Question updated successfully.',
  });
});

/**
 * DELETE /api/institution/:id/custom-tests/:test_id/questions/:question_id
 * Delete an individual question from a custom test.
 */
export const deleteInstitutionCustomTestQuestion = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const testId = Number(req.params.test_id);
  const questionId = Number(req.params.question_id);

  // 1. Verify ownership
  const aRes = await query(
    `SELECT id FROM assessments WHERE id = $1 AND (institution_id = $2 OR $3 = 'admin')`,
    [testId, instId, req.user?.role || '']
  );
  if (aRes.rowCount === 0) {
    throw ApiError.notFound('Custom test not found or not owned by your institution');
  }

  // 2. Delete question
  const dRes = await query(
    `DELETE FROM questions WHERE id = $1 AND assessment_id = $2 RETURNING id`,
    [questionId, testId]
  );
  if (dRes.rowCount === 0) {
    throw ApiError.notFound('Question not found or already deleted');
  }

  // 3. Re-sequence question positions
  await query(
    `WITH reordered AS (
       SELECT id, ROW_NUMBER() OVER (ORDER BY position ASC, id ASC) AS new_pos
       FROM questions
       WHERE assessment_id = $1
     )
     UPDATE questions q
     SET position = r.new_pos
     FROM reordered r
     WHERE q.id = r.id`,
    [testId]
  );

  // 4. Update assessment updated_at timestamp
  await query(
    `UPDATE assessments SET updated_at = NOW() WHERE id = $1`,
    [testId]
  );

  res.json({
    success: true,
    message: 'Question deleted successfully.',
  });
});

/**
 * POST /api/institution/:id/custom-tests/:test_id/questions/upload-diagram
 * Upload a diagram image for a question in a custom test.
 */
export const uploadCustomTestDiagram = asyncHandler(async (req, res) => {
  const file = req.files?.file?.[0] || req.files?.image?.[0] || req.files?.diagram?.[0] || req.file;
  let fileBuffer = null;
  let ext = '.png';

  if (req.body?.image_base64 || req.body?.file_base64) {
    const raw = req.body.image_base64 || req.body.file_base64;
    const clean = raw.replace(/^data:[^;]+;base64,/, '');
    fileBuffer = Buffer.from(clean, 'base64');
    if (raw.includes('image/jpeg') || raw.includes('image/jpg')) ext = '.jpg';
    else if (raw.includes('image/svg')) ext = '.svg';
    else if (raw.includes('image/webp')) ext = '.webp';
  } else if (file) {
    ext = path.extname(file.originalname).toLowerCase() || '.png';
    if (file.path && fs.existsSync(file.path)) {
      fileBuffer = fs.readFileSync(file.path);
      try { fs.unlinkSync(file.path); } catch (_) {}
    } else if (file.buffer) {
      fileBuffer = file.buffer;
    }
  }

  if (!fileBuffer) {
    throw ApiError.badRequest('No diagram image uploaded.');
  }

  // Try Cloudinary persistent object storage first when configured; otherwise save to persistent backend volume
  const { uploadImageToCloudinary } = await import('../services/cloudinaryService.js');
  const dataUri = `data:image/${ext.replace('.', '') === 'jpg' ? 'jpeg' : ext.replace('.', '')};base64,${fileBuffer.toString('base64')}`;
  try {
    const cloudRes = await uploadImageToCloudinary(dataUri, { folder: 'edvedum/question_papers/diagrams' });
    if (cloudRes?.secure_url) {
      return res.json({
        success: true,
        url: cloudRes.secure_url,
        public_id: cloudRes.public_id,
        storage: cloudRes.storage || 'cloudinary',
        message: 'Diagram image uploaded successfully.',
      });
    }
  } catch (cloudErr) {
    console.warn('[uploadCustomTestDiagram] Falling back to backend persistent volume:', cloudErr.message);
  }

  const backendDir = path.resolve(__dirname, '../../uploads/question_papers/diagrams');
  if (!fs.existsSync(backendDir)) {
    fs.mkdirSync(backendDir, { recursive: true });
  }

  const cleanFilename = `diag_${Date.now()}_${Math.random().toString(36).substring(2, 9)}${ext}`;
  const backendPath = path.join(backendDir, cleanFilename);
  fs.writeFileSync(backendPath, fileBuffer);

  const relativeUrl = `/uploads/question_papers/diagrams/${cleanFilename}`;

  res.json({
    success: true,
    url: relativeUrl,
    storage: 'persistent_volume',
    message: 'Diagram image uploaded successfully.',
  });
});

// ============================================================================
// QUESTION BANK ACCESS & TEST BUILDER FOR PARTNER INSTITUTIONS
// ============================================================================

const normalizeCanonicalSubject = (name) => {
  if (!name || typeof name !== 'string') return 'General';
  const s = name.trim().toLowerCase();
  if (s.includes('phys')) return 'Physics';
  if (s.includes('chem')) return 'Chemistry';
  if (s.includes('botan')) return 'Botany';
  if (s.includes('zool')) return 'Zoology';
  if (s.includes('math')) return 'Mathematics';
  if (s.includes('bio')) return 'Biology';
  return name.trim();
};

const getSubjectRank = (name) => {
  const canonical = normalizeCanonicalSubject(name).toLowerCase();
  if (canonical === 'physics') return 1;
  if (canonical === 'chemistry') return 2;
  if (canonical === 'botany') return 3;
  if (canonical === 'zoology') return 4;
  if (canonical === 'mathematics') return 5;
  if (canonical === 'biology') return 6;
  return 999;
};

const asJsonString = (value, fallback) => {
  if (value == null) return JSON.stringify(fallback);
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
};

async function assertInstitutionQuestionBankAccess(instId, requestedExamType = 'ALL') {
  const runCheck = () => query(
    `SELECT id, name,
            COALESCE(question_bank_access, FALSE) AS question_bank_access,
            COALESCE(question_bank_exams, '["NEET","JEE"]'::jsonb) AS question_bank_exams
     FROM institutions
     WHERE id = $1`,
    [instId]
  );

  let instRes;
  try {
    instRes = await runCheck();
  } catch (err) {
    if (err?.code === '42703') {
      await query(`
        ALTER TABLE institutions ADD COLUMN IF NOT EXISTS question_bank_access BOOLEAN DEFAULT FALSE;
        ALTER TABLE institutions ADD COLUMN IF NOT EXISTS question_bank_exams JSONB DEFAULT '["NEET","JEE"]'::jsonb;
      `).catch(() => {});
      instRes = await runCheck();
    } else {
      throw err;
    }
  }

  if (instRes.rowCount === 0) {
    throw ApiError.notFound('Institution not found.');
  }

  const inst = instRes.rows[0];
  if (!inst.question_bank_access) {
    throw ApiError.forbidden('Question Bank access is not enabled for your institution. Please contact the platform administrator.');
  }

  const rawAllowed = Array.isArray(inst.question_bank_exams) ? inst.question_bank_exams : ['NEET', 'JEE'];
  const allowedExams = [...new Set(rawAllowed.map((e) => String(e || '').trim().toUpperCase()).filter((e) => e === 'NEET' || e === 'JEE'))];
  const resolvedAllowed = allowedExams.length > 0 ? allowedExams : ['NEET', 'JEE'];

  const reqUpper = String(requestedExamType || 'ALL').trim().toUpperCase();
  let effectiveExams = resolvedAllowed;
  if (reqUpper && reqUpper !== 'ALL') {
    if (!resolvedAllowed.includes(reqUpper)) {
      throw ApiError.forbidden(`Your institution does not have access to the ${reqUpper} Question Bank.`);
    }
    effectiveExams = [reqUpper];
  }

  return { institution: inst, allowedExams: resolvedAllowed, effectiveExams };
}

async function fetchFilteredInstitutionBankRows({
  effectiveExams,
  category = 'All',
  chapter = 'All',
  difficulty = 'All',
  question_type = 'All',
  search = '',
  excludeIds = [],
}) {
  const params = [effectiveExams];
  const conditions = [`UPPER(COALESCE(qb.exam_type, 'NEET')) = ANY($1::text[])`];

  if (category && category !== 'All' && category !== 'all') {
    params.push(category.trim().toLowerCase());
    conditions.push(`LOWER(COALESCE(qb.category, '')) = $${params.length}`);
  }

  if (difficulty && difficulty !== 'All' && difficulty !== 'all') {
    params.push(difficulty.trim().toLowerCase());
    conditions.push(`LOWER(COALESCE(qb.difficulty, 'medium')) = $${params.length}`);
  }

  if (question_type && question_type !== 'All' && question_type !== 'all') {
    const qTypeNorm = question_type.trim().toLowerCase();
    if (qTypeNorm === 'numerical' || qTypeNorm === 'integer') {
      conditions.push(`LOWER(COALESCE(qb.question_type, 'mcq')) IN ('numerical', 'integer')`);
    } else if (qTypeNorm === 'mcq' || qTypeNorm === 'single_choice') {
      conditions.push(`LOWER(COALESCE(qb.question_type, 'mcq')) IN ('mcq', 'single_choice')`);
    } else {
      params.push(qTypeNorm);
      conditions.push(`LOWER(COALESCE(qb.question_type, 'mcq')) = $${params.length}`);
    }
  }

  if (search && search.trim()) {
    params.push(`%${search.trim().toLowerCase()}%`);
    conditions.push(`(
      LOWER(COALESCE(qb.question_text, '')) LIKE $${params.length}
      OR LOWER(COALESCE(qb.chapter, '')) LIKE $${params.length}
      OR LOWER(COALESCE(c.name, '')) LIKE $${params.length}
      OR LOWER(COALESCE(qb.topic, '')) LIKE $${params.length}
    )`);
  }

  if (Array.isArray(excludeIds) && excludeIds.length > 0) {
    params.push(excludeIds);
    conditions.push(`NOT (qb.id = ANY($${params.length}::int[]))`);
  }

  const sql = `
    SELECT
      qb.id,
      qb.category,
      qb.exam_type,
      qb.question_type,
      qb.question_text,
      qb.options,
      qb.correct_index,
      qb.correct_indices,
      qb.numeric_answer,
      qb.numerical_tolerance,
      qb.assertion_text,
      qb.reason_text,
      COALESCE(qb.marks, 4)::int AS marks,
      COALESCE(qb.difficulty, 'medium') AS difficulty,
      qb.image_url,
      qb.solution,
      qb.solution_image_url,
      qb.subject_id,
      qb.chapter_id,
      qb.topic,
      qb.subject,
      COALESCE(c.name, NULLIF(qb.chapter, '')) AS raw_chapter,
      c.name AS chapter_name,
      s.name AS subject_name
    FROM question_bank qb
    LEFT JOIN chapters c ON qb.chapter_id = c.id
    LEFT JOIN subjects s ON qb.subject_id = s.id
    WHERE ${conditions.join(' AND ')}
    ORDER BY qb.category ASC, qb.id ASC
  `;

  const result = await query(sql, params);
  let rows = (result.rows || []).map((row) => {
    const catOrSubj = (row.category && row.category.toLowerCase() !== 'pyq')
      ? (row.category || row.subject_name || '')
      : (row.subject || row.subject_name || row.category || '');
    const standardChapter = resolveStandardChapter(
      catOrSubj,
      row.topic || '',
      row.question_text || '',
      row.chapter_name || row.raw_chapter || '',
      row.id
    );
    return {
      ...row,
      chapter: standardChapter || row.raw_chapter || 'General',
      exam_type: (row.exam_type || 'NEET').toUpperCase(),
    };
  });

  if (chapter && chapter !== 'All' && chapter !== 'all') {
    const chapLower = chapter.trim().toLowerCase();
    rows = rows.filter(
      (q) =>
        (q.chapter && q.chapter.toLowerCase() === chapLower) ||
        (q.chapter_name && q.chapter_name.toLowerCase() === chapLower) ||
        (q.topic && q.topic.toLowerCase() === chapLower)
    );
  }

  return rows;
}

/**
 * GET /api/institution/:id/question-bank/meta
 */
export const getInstitutionQuestionBankMeta = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const { exam_type = 'ALL', category = 'All' } = req.query;
  const { allowedExams, effectiveExams } = await assertInstitutionQuestionBankAccess(instId, exam_type);

  const allRows = await fetchFilteredInstitutionBankRows({ effectiveExams });

  const categoryMap = new Map();
  const chapterMap = new Map();

  for (const r of allRows) {
    const cat = r.category || 'General';
    if (cat.toLowerCase() === 'biology') continue;
    if (effectiveExams.length === 1 && effectiveExams[0] === 'NEET' && cat.toLowerCase() === 'mathematics') continue;
    if (effectiveExams.length === 1 && effectiveExams[0] === 'JEE' && (cat.toLowerCase() === 'botany' || cat.toLowerCase() === 'zoology')) continue;

    categoryMap.set(cat, (categoryMap.get(cat) || 0) + 1);

    if (category === 'All' || category === 'all' || cat.toLowerCase() === category.trim().toLowerCase()) {
      const ch = r.chapter || 'General';
      chapterMap.set(ch, (chapterMap.get(ch) || 0) + 1);
    }
  }

  const categories = [...categoryMap.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => {
      const ra = getSubjectRank(a.name);
      const rb = getSubjectRank(b.name);
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name);
    });

  const chapters = [...chapterMap.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));

  res.json({
    success: true,
    allowed_exams: allowedExams,
    total_questions: allRows.length,
    categories,
    chapters,
  });
});

/**
 * GET /api/institution/:id/question-bank/questions
 */
export const listInstitutionQuestionBankQuestions = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const {
    exam_type = 'ALL',
    category = 'All',
    chapter = 'All',
    difficulty = 'All',
    question_type = 'All',
    search = '',
    page = 1,
    limit = 20,
  } = req.query;

  const { allowedExams, effectiveExams } = await assertInstitutionQuestionBankAccess(instId, exam_type);

  const matched = await fetchFilteredInstitutionBankRows({
    effectiveExams,
    category,
    chapter,
    difficulty,
    question_type,
    search,
  });

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const total = matched.length;
  const totalPages = Math.max(1, Math.ceil(total / limitNum));
  const safePage = Math.min(pageNum, totalPages);
  const startIdx = (safePage - 1) * limitNum;

  res.json({
    success: true,
    allowed_exams: allowedExams,
    total,
    page: safePage,
    limit: limitNum,
    totalPages,
    questions: matched.slice(startIdx, startIdx + limitNum),
  });
});

/**
 * POST /api/institution/:id/question-bank/random-pick
 */
export const pickRandomInstitutionBankQuestions = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const {
    exam_type = 'ALL',
    category = 'All',
    chapter = 'All',
    difficulty = 'All',
    question_type = 'All',
    search = '',
    count = 15,
    exclude_ids = [],
  } = req.body || {};

  const { effectiveExams } = await assertInstitutionQuestionBankAccess(instId, exam_type);
  const cleanExcludeIds = Array.isArray(exclude_ids)
    ? exclude_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];

  const matched = await fetchFilteredInstitutionBankRows({
    effectiveExams,
    category,
    chapter,
    difficulty,
    question_type,
    search,
    excludeIds: cleanExcludeIds,
  });

  const poolCopy = [...matched];
  for (let i = poolCopy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [poolCopy[i], poolCopy[j]] = [poolCopy[j], poolCopy[i]];
  }

  const targetCount = Math.min(180, Math.max(1, Number(count) || 15));
  const picked = poolCopy.slice(0, targetCount);

  res.json({
    success: true,
    count: picked.length,
    picked,
  });
});

/**
 * POST /api/institution/:id/custom-tests/from-question-bank
 * Create a published institution CBT test directly from selected master Question Bank IDs and assign to students.
 */
export const createInstitutionTestFromQuestionBank = asyncHandler(async (req, res) => {
  const instId = req.institution_id || Number(req.params.id);
  const {
    title,
    target_exam = 'NEET',
    syllabus = '',
    duration_minutes = 180,
    passing_marks = 0,
    negative_marking = true,
    negative_marks_per_wrong = 1,
    marks_per_question = 4,
    question_ids = [],
    assign_to = 'none',
    batch_ids = [],
    student_ids = [],
  } = req.body || {};

  if (!title || !title.trim()) {
    throw ApiError.badRequest('Test title is required.');
  }

  const cleanIds = [...new Set(
    (Array.isArray(question_ids) ? question_ids : [])
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0)
  )];

  if (cleanIds.length === 0) {
    throw ApiError.badRequest('Please select at least one question from the Question Bank.');
  }
  if (cleanIds.length > 200) {
    throw ApiError.badRequest('A single test can include up to 200 questions.');
  }

  const { allowedExams } = await assertInstitutionQuestionBankAccess(instId);

  const bankRes = await query(
    `SELECT qb.*, c.name AS chapter_name, s.name AS subject_name
     FROM question_bank qb
     LEFT JOIN chapters c ON qb.chapter_id = c.id
     LEFT JOIN subjects s ON qb.subject_id = s.id
     WHERE qb.id = ANY($1::int[])
       AND UPPER(COALESCE(qb.exam_type, 'NEET')) = ANY($2::text[])`,
    [cleanIds, allowedExams]
  );

  if (bankRes.rowCount === 0) {
    throw ApiError.badRequest('No permitted Question Bank questions matched your selection.');
  }

  const orderMap = new Map(cleanIds.map((idVal, idx) => [idVal, idx]));
  const sortedBankRows = [...bankRes.rows].sort((a, b) => {
    const subjA = normalizeCanonicalSubject(a.subject || a.subject_name || a.category);
    const subjB = normalizeCanonicalSubject(b.subject || b.subject_name || b.category);
    const rA = getSubjectRank(subjA);
    const rB = getSubjectRank(subjB);
    if (rA !== rB) return rA - rB;
    return (orderMap.get(a.id) ?? 9999) - (orderMap.get(b.id) ?? 9999);
  });

  const posMarks = Math.max(1, Number(marks_per_question) || 4);
  const negMarks = Boolean(negative_marking) ? (Number(negative_marks_per_wrong) || 1) : 0;
  const totalMarks = sortedBankRows.reduce((sum, q) => sum + (Number(q.marks) || posMarks), 0);
  const resolvedExamType = String(target_exam || allowedExams[0] || 'NEET').toUpperCase();

  const created = await withTransaction(async (client) => {
    let validCreatedBy = null;
    if (req.user?.id && !isNaN(Number(req.user.id))) {
      const userCheck = await client.query('SELECT id FROM users WHERE id = $1', [Number(req.user.id)]);
      if (userCheck.rowCount > 0) validCreatedBy = userCheck.rows[0].id;
    }

    const instructions = `1. Proctored online CBT created by your institution.\n2. Marking: +${posMarks} for correct answer, -${negMarks} for wrong answer.\n3. The test auto-submits when the countdown timer expires.`;

    const aRes = await client.query(
      `INSERT INTO assessments (
         title, description, instructions, duration_minutes, passing_marks,
         max_violations, result_visible, is_published, created_by,
         negative_marking, negative_marks_per_wrong, test_type, exam_type,
         syllabus_text, institution_id, is_institution_custom
       ) VALUES ($1, $2, $3, $4, $5, 5, true, true, $6, $7, $8, $9, $10, $11, $12, true)
       RETURNING *`,
      [
        title.trim(),
        syllabus.trim() || `Created from ${resolvedExamType} Master Question Bank`,
        instructions,
        Number(duration_minutes) || 180,
        Number(passing_marks) || 0,
        validCreatedBy,
        Boolean(negative_marking),
        negMarks,
        `${resolvedExamType} Custom Test`,
        resolvedExamType,
        syllabus.trim(),
        instId,
      ]
    );
    const assessment = aRes.rows[0];

    await client.query(
      `INSERT INTO tests (
         id, test_name, title, test_type, exam_type, test_date, start_time, end_time,
         duration_minutes, syllabus, max_marks, is_published,
         institution_id, is_institution_custom
       ) VALUES ($1, $2, $3, $4, $5, NOW()::date, '00:00:00', '23:59:59', $6, $7, $8, true, $9, true)
       ON CONFLICT (id) DO UPDATE SET
         test_name = EXCLUDED.test_name,
         title = EXCLUDED.title,
         exam_type = EXCLUDED.exam_type,
         duration_minutes = EXCLUDED.duration_minutes,
         syllabus = EXCLUDED.syllabus,
         max_marks = EXCLUDED.max_marks,
         institution_id = EXCLUDED.institution_id,
         is_institution_custom = EXCLUDED.is_institution_custom`,
      [
        assessment.id,
        title.trim(),
        title.trim(),
        `${resolvedExamType} Custom Test`,
        resolvedExamType,
        Number(duration_minutes) || 180,
        syllabus.trim(),
        totalMarks,
        instId,
      ]
    );

    const sectionIdBySubject = new Map();
    for (let i = 0; i < sortedBankRows.length; i++) {
      const b = sortedBankRows[i];
      const rawSubj = (b.category && b.category.toLowerCase() !== 'pyq')
        ? (b.category || b.subject || b.subject_name)
        : (b.subject || b.subject_name || b.category || 'General');
      const canonicalSubj = normalizeCanonicalSubject(rawSubj);

      let sectionId = sectionIdBySubject.get(canonicalSubj);
      if (!sectionId) {
        const sRes = await client.query(
          `INSERT INTO assessment_sections (assessment_id, name, section_type, position)
           VALUES ($1, $2, 'technical_mcq', $3)
           RETURNING id`,
          [assessment.id, canonicalSubj, getSubjectRank(canonicalSubj)]
        );
        sectionId = sRes.rows[0].id;
        sectionIdBySubject.set(canonicalSubj, sectionId);
      }

      const subjectName = b.subject || b.subject_name || canonicalSubj;
      const resolvedChapter = resolveStandardChapter(
        canonicalSubj,
        b.topic || '',
        b.question_text || '',
        b.chapter_name || b.chapter || '',
        b.id
      );
      const topicVal = b.topic || resolvedChapter || b.category || canonicalSubj;
      const allMedia = b.image_url ? [{ type: 'question', url: b.image_url, id: 'q-diagram' }] : [];

      await client.query(
        `INSERT INTO questions (
           assessment_id, section_id, question_type, question_text, options, correct_index, correct_indices,
           numeric_answer, numerical_tolerance, assertion_text, reason_text,
           marks, position, starter_code, test_cases, language, bank_category, solution,
           image_url, solution_image_url, subject_id, chapter_id, difficulty, subject, topic, chapter, media, bank_question_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
        [
          assessment.id,
          sectionId,
          b.question_type || 'mcq',
          b.question_text,
          asJsonString(b.options, []),
          b.correct_index,
          asJsonString(b.correct_indices, []),
          b.numeric_answer !== undefined ? b.numeric_answer : null,
          b.numerical_tolerance !== undefined ? b.numerical_tolerance : 0,
          b.assertion_text || null,
          b.reason_text || null,
          Number(b.marks) || posMarks,
          i + 1,
          b.starter_code || '',
          asJsonString(b.test_cases, []),
          b.language || 'javascript',
          b.category,
          b.solution || '',
          b.image_url || '',
          b.solution_image_url || '',
          b.subject_id || null,
          b.chapter_id || null,
          b.difficulty || 'medium',
          subjectName,
          topicVal,
          resolvedChapter || b.chapter || null,
          JSON.stringify(allMedia),
          b.id,
        ]
      );
    }

    const assignedBatches = [];
    const assignedStudents = [];
    if (assign_to === 'all') {
      await client.query(
        `INSERT INTO test_assignments (test_id, assigned_to_type, assigned_to_id)
         VALUES ($1, 'institution', $2)`,
        [assessment.id, instId]
      );
    } else if (assign_to === 'batch' && Array.isArray(batch_ids)) {
      for (const bId of batch_ids) {
        const bNum = Number(bId);
        if (bNum > 0) {
          const bCheck = await client.query('SELECT id, batch_name FROM batches WHERE id = $1 AND institution_id = $2', [bNum, instId]);
          if (bCheck.rowCount > 0) {
            await client.query(
              `INSERT INTO test_assignments (test_id, assigned_to_type, assigned_to_id)
               VALUES ($1, 'batch', $2)`,
              [assessment.id, bNum]
            );
            assignedBatches.push(bCheck.rows[0].batch_name);
          }
        }
      }
    } else if (assign_to === 'student' && Array.isArray(student_ids)) {
      for (const sId of student_ids) {
        const sNum = Number(sId);
        if (sNum > 0) {
          const sCheck = await client.query('SELECT id, name FROM users WHERE id = $1 AND institution_id = $2', [sNum, instId]);
          if (sCheck.rowCount > 0) {
            await client.query(
              `INSERT INTO test_assignments (test_id, assigned_to_type, assigned_to_id)
               VALUES ($1, 'student', $2)`,
              [assessment.id, sNum]
            );
            assignedStudents.push(sCheck.rows[0].name);
          }
        }
      }
    }

    return {
      id: assessment.id,
      assessment_id: assessment.id,
      title: assessment.title,
      question_count: sortedBankRows.length,
      total_marks: totalMarks,
      assigned_to: assign_to,
      assigned_batches: assignedBatches,
      assigned_students: assignedStudents,
    };
  });

  res.status(201).json({
    success: true,
    message: `"${created.title}" created from Question Bank (${created.question_count} questions) successfully.`,
    test: created,
  });
});




