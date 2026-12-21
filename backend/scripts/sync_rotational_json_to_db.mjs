import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import pg from 'pg';
import { invalidateAllQuestionCaches } from '../src/services/questionPersistenceService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const EXTRACTED_JSON = path.resolve(__dirname, 'rotational_acadxl_extracted.json');
const ifEmpty = process.argv.includes('--if-empty');

async function main() {
  if (!fs.existsSync(EXTRACTED_JSON)) {
    throw new Error(`Missing extracted JSON: ${EXTRACTED_JSON}`);
  }

  const questions = JSON.parse(fs.readFileSync(EXTRACTED_JSON, 'utf8'));
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

  try {
    const subjRes = await pool.query(
      "SELECT id, name FROM subjects WHERE LOWER(name) = 'physics' ORDER BY id ASC LIMIT 1"
    );
    if (!subjRes.rows.length) throw new Error('Physics subject not found');
    const subjectId = subjRes.rows[0].id;

    let chRes = await pool.query(
      "SELECT id, name FROM chapters WHERE subject_id = $1 AND LOWER(name) = 'rotational motion' ORDER BY id ASC LIMIT 1",
      [subjectId]
    );
    if (!chRes.rows.length) {
      chRes = await pool.query(
        "INSERT INTO chapters (subject_id, name) VALUES ($1, 'Rotational Motion') RETURNING id, name",
        [subjectId]
      );
      console.log(`Created missing chapter: Rotational Motion (id=${chRes.rows[0].id})`);
    }
    const chapterId = chRes.rows[0].id;
    const chapterName = chRes.rows[0].name;

    const existingRes = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM question_bank WHERE subject_id = $1 AND chapter_id = $2 AND UPPER(COALESCE(exam_type, 'NEET')) = 'JEE' AND category = 'Physics'",
      [subjectId, chapterId]
    );
    const existingCount = existingRes.rows[0]?.cnt || 0;

    if (ifEmpty && existingCount > 0) {
      console.log(`Rotational Motion (JEE) already has ${existingCount} questions; skipping (--if-empty).`);
      await pool.end();
      process.exit(0);
    }

    const delRes = await pool.query(
      `DELETE FROM question_bank qb
       WHERE qb.subject_id = $1
         AND qb.chapter_id = $2
         AND UPPER(COALESCE(qb.exam_type, 'NEET')) = 'JEE'
         AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.bank_question_id = qb.id)`,
      [subjectId, chapterId]
    );
    console.log(`Deleted ${delRes.rowCount} existing Rotational Motion JEE rows.`);

    let inserted = 0;
    for (const q of questions) {
      await pool.query(
        `INSERT INTO question_bank (
          category, question_type, question_text, options, correct_index,
          numeric_answer, marks, subject_id, chapter_id, subject, chapter,
          difficulty, solution, image_url, status, exam_type, pyq_source
        ) VALUES (
          $1, $2, $3, $4::jsonb, $5,
          $6, $7, $8, $9, $10, $11,
          $12, $13, $14, $15, $16, $17
        )`,
        [
          'Physics',
          q.question_type || 'mcq',
          q.question_text,
          JSON.stringify(q.options || []),
          q.question_type === 'mcq' ? (q.correct_index ?? 0) : null,
          q.question_type === 'numerical' ? (q.numeric_answer ?? 0) : null,
          q.marks || 4,
          subjectId,
          chapterId,
          'Physics',
          chapterName,
          'medium',
          q.solution || '',
          q.image_url || null,
          'normal',
          'JEE',
          `AcadXL Rotational Motion PYQ #${q.qNum}`,
        ]
      );
      inserted++;
    }

    console.log(`Inserted ${inserted} questions into Physics -> ${chapterName} (subject_id=${subjectId}, chapter_id=${chapterId}, exam_type=JEE).`);
    await invalidateAllQuestionCaches().catch(() => {});
    await pool.end();
    process.exit(0);
  } catch (err) {
    console.error('Sync failed:', err);
    await pool.end().catch(() => {});
    process.exit(1);
  }
}

main();
