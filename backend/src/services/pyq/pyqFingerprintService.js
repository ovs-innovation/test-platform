import crypto from 'crypto';

/**
 * Normalizes text for deterministic duplicate fingerprinting across PDF re-imports
 * and historical papers (collapses whitespace, punctuation, and LaTeX delimiter noise).
 */
export function normalizeTextForFingerprint(value = '') {
  return String(value || '')
    .toLowerCase()
    .replace(/\\\[|\\\]|\\\(|\\\)|\$/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{N}\s.+\-=/*^]/gu, '')
    .trim();
}

/**
 * Computes a deterministic SHA-256 fingerprint for a PYQ question.
 */
export function computeQuestionFingerprint({
  exam_type = 'NEET',
  question_text = '',
  options = [],
  numeric_answer = null,
  assertion_text = '',
  reason_text = '',
}) {
  const normExam = String(exam_type || 'NEET').toUpperCase().trim();
  const normText = normalizeTextForFingerprint(question_text);
  const normOpts = Array.isArray(options)
    ? options.map((o) => normalizeTextForFingerprint(o)).filter(Boolean).join('|')
    : '';
  const normNum = numeric_answer !== null && numeric_answer !== undefined && numeric_answer !== ''
    ? String(Number(numeric_answer))
    : '';
  const normAR = `${normalizeTextForFingerprint(assertion_text)}|${normalizeTextForFingerprint(reason_text)}`;

  const payload = `${normExam}::${normText}::${normOpts}::${normNum}::${normAR}`;
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Computes SHA-256 hash of a raw file buffer (e.g., uploaded PDF).
 */
export function computeBufferSha256(buffer) {
  if (!buffer || !Buffer.isBuffer(buffer)) return null;
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Finds an existing question_bank record matching by fingerprint or normalized text
 * within the accessible tenant scope (central library or matching institution).
 */
export async function findDuplicateBankQuestion(
  dbPool,
  { fingerprint, question_text, exam_type = 'NEET', institution_id = null }
) {
  const normExam = String(exam_type || 'NEET').toUpperCase().trim();

  if (fingerprint) {
    const byFp = await dbPool.query(
      `SELECT id, category, exam_type, subject_id, chapter_id, subject, chapter, topic,
              question_text, options, correct_index, correct_indices, numeric_answer,
              is_manually_edited, version, institution_id, pyq_fingerprint
       FROM question_bank
       WHERE pyq_fingerprint = $1
         AND ($2::int IS NULL OR institution_id IS NULL OR institution_id = $2::int)
       ORDER BY (institution_id IS NOT NULL) DESC, id ASC
       LIMIT 1`,
      [fingerprint, institution_id]
    );
    if (byFp.rows[0]) return byFp.rows[0];
  }

  const trimmed = String(question_text || '').trim();
  if (!trimmed) return null;

  const byText = await dbPool.query(
    `SELECT id, category, exam_type, subject_id, chapter_id, subject, chapter, topic,
            question_text, options, correct_index, correct_indices, numeric_answer,
            is_manually_edited, version, institution_id, pyq_fingerprint
     FROM question_bank
     WHERE UPPER(COALESCE(exam_type, 'NEET')) = $1
       AND LOWER(TRIM(question_text)) = LOWER(TRIM($2))
       AND ($3::int IS NULL OR institution_id IS NULL OR institution_id = $3::int)
     ORDER BY (LOWER(COALESCE(category, '')) = 'pyq') DESC, id ASC
     LIMIT 1`,
    [normExam, trimmed, institution_id]
  );

  return byText.rows[0] || null;
}
