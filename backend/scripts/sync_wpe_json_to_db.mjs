import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import pg from 'pg';
import { invalidateAllQuestionCaches } from '../src/services/questionPersistenceService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const JSON_PATH = path.resolve(__dirname, 'wpe_acadxl_extracted.json');

async function run() {
  const questions = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
  console.log(`Loaded ${questions.length} questions from ${JSON_PATH}`);

  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const subjRes = await pool.query(`SELECT id FROM subjects WHERE LOWER(name) = 'physics' LIMIT 1`);
  const subjectId = subjRes.rows[0]?.id || 11;
  const chapRes = await pool.query(
    `SELECT id, name FROM chapters WHERE subject_id = $1 AND LOWER(name) LIKE '%work%energy%power%' ORDER BY id ASC LIMIT 1`,
    [subjectId]
  );
  const chapterId = chapRes.rows[0]?.id || 26;
  const chapterName = chapRes.rows[0]?.name || 'Work, Energy and Power';

  const ifEmpty = process.argv.includes('--if-empty');
  if (ifEmpty) {
    const existingRes = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM question_bank
       WHERE UPPER(COALESCE(exam_type, 'NEET')) = 'JEE'
         AND subject_id = $1
         AND chapter_id = $2`,
      [subjectId, chapterId]
    );
    if ((existingRes.rows[0]?.cnt || 0) > 0) {
      console.log(`Skipping WPE sync (--if-empty): ${existingRes.rows[0].cnt} questions already exist for chapter_id=${chapterId}.`);
      await pool.end();
      process.exit(0);
    }
  }

  // Remove previous unreferenced JEE Work Energy Power rows so edited JSON is synced cleanly
  await pool.query(
    `DELETE FROM question_bank qb
     WHERE UPPER(COALESCE(qb.exam_type, 'NEET')) = 'JEE'
       AND qb.subject_id = $1
       AND qb.chapter_id = $2
       AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.bank_question_id = qb.id)`,
    [subjectId, chapterId]
  );

  // Also load any remaining In-Test rows so we update their LaTeX/content in-place instead of duplicating
  const normKey = (txt = '') =>
    String(txt)
      .replace(/\$|\\[a-z]+|[^a-z0-9]/gi, '')
      .toLowerCase()
      .slice(0, 35);
  const inTestRes = await pool.query(
    `SELECT id, question_text FROM question_bank
     WHERE UPPER(COALESCE(exam_type, 'NEET')) = 'JEE'
       AND subject_id = $1
       AND chapter_id = $2`,
    [subjectId, chapterId]
  );
  const inTestMap = new Map();
  for (const row of inTestRes.rows) {
    const k = normKey(row.question_text);
    if (k && !inTestMap.has(k)) inTestMap.set(k, row.id);
  }

  let inserted = 0;
  let updated = 0;
  for (const q of questions) {
    if (!q?.question_text) continue;
    const opts = Array.isArray(q.options) ? q.options : [];
    const qType = q.question_type || (opts.length >= 2 ? 'mcq' : 'numerical');
    const correctIndex = qType === 'mcq' ? (q.correct_index ?? 0) : null;
    const numericAnswer = qType === 'numerical' || qType === 'integer' ? (q.numeric_answer ?? 0) : null;

    const matchId = inTestMap.get(normKey(q.question_text));
    if (matchId) {
      inTestMap.delete(normKey(q.question_text));
      await pool.query(
        `UPDATE question_bank
         SET question_type = $1::question_type,
             question_text = $2,
             options = $3::jsonb,
             correct_index = $4,
             numeric_answer = $5,
             marks = $6,
             difficulty = $7,
             solution = $8,
             image_url = COALESCE($9, image_url),
             updated_at = NOW()
         WHERE id = $10`,
        [
          qType,
          q.question_text,
          JSON.stringify(opts),
          correctIndex,
          numericAnswer,
          Math.max(1, Number(q.marks || 4)),
          q.difficulty || 'medium',
          q.solution || null,
          q.image_url || null,
          matchId,
        ]
      );
      updated++;
      continue;
    }

    await pool.query(
      `INSERT INTO question_bank (
         category, exam_type, subject_id, chapter_id, subject, chapter,
         question_type, question_text, options, correct_index, numeric_answer,
         marks, difficulty, solution, image_url, status
       ) VALUES (
         'Physics', 'JEE', $1, $2, 'Physics', $3,
         $4::question_type, $5, $6::jsonb, $7, $8,
         $9, $10, $11, $12, 'normal'
       )`,
      [
        subjectId,
        chapterId,
        chapterName,
        qType,
        q.question_text,
        JSON.stringify(opts),
        correctIndex,
        numericAnswer,
        Math.max(1, Number(q.marks || 4)),
        q.difficulty || 'medium',
        q.solution || null,
        q.image_url || null,
      ]
    );
    inserted++;
  }

  await invalidateAllQuestionCaches().catch(() => {});
  await pool.end();
  console.log(`Synced WPE to DB: ${updated} updated (In-Test), ${inserted} inserted (Physics / JEE / ${chapterName}, chapter_id=${chapterId}).`);
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Sync failed:', err);
    process.exit(1);
  });
