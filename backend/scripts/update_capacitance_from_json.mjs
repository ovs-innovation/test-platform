import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

async function updateCapacitanceQuestions() {
  const jsonPath = path.resolve(__dirname, 'capacitance_jee_final_176.json');
  const questions = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

  if (!Array.isArray(questions) || questions.length !== 176) {
    throw new Error(`Expected exactly 176 questions in ${jsonPath}, got ${questions?.length}`);
  }

  console.log(`Loaded ${questions.length} questions from ${jsonPath}`);

  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });

  const client = await pool.connect();

  try {
    // 1. Fetch current 176 rows
    const existing = await client.query(`
      SELECT id, question_text, options, correct_index, numeric_answer, image_url, solution_image_url
      FROM question_bank
      WHERE chapter ILIKE '%capacit%' AND exam_type = 'JEE'
      ORDER BY id ASC
    `);

    if (existing.rows.length !== 176) {
      throw new Error(`Expected 176 existing JEE Capacitance questions in DB, found ${existing.rows.length}`);
    }

    console.log(`Found ${existing.rows.length} existing rows in DB (IDs: ${existing.rows[0].id} - ${existing.rows[175].id})`);

    await client.query('BEGIN');

    let updatedCount = 0;
    const OPTION_KEYS = ['A', 'B', 'C', 'D', 'E'];

    for (let i = 0; i < 176; i++) {
      const dbRow = existing.rows[i];
      const q = questions[i];
      const targetId = dbRow.id;

      const isNumerical = q.question_type === 'numeric' || q.question_type === 'numerical';
      const questionType = isNumerical ? 'numerical' : 'mcq';

      let formattedOptions = [];
      let correctIndex = null;
      let numericAnswer = null;

      if (isNumerical) {
        formattedOptions = [];
        correctIndex = null;
        if (q.numeric_answer !== null && q.numeric_answer !== undefined && q.numeric_answer !== '') {
          numericAnswer = Number(q.numeric_answer);
        }
      } else {
        const rawOpts = Array.isArray(q.options) ? q.options : [];
        formattedOptions = rawOpts.map((optText, optIdx) => ({
          key: OPTION_KEYS[optIdx] || String.fromCharCode(65 + optIdx),
          text: String(optText != null ? optText : '').trim(),
          image_url: ''
        }));

        if (q.correct_index !== null && q.correct_index !== undefined) {
          correctIndex = Number(q.correct_index);
        } else if (q.correct_option) {
          const letter = String(q.correct_option).trim().toUpperCase();
          const foundIdx = OPTION_KEYS.indexOf(letter);
          correctIndex = foundIdx >= 0 ? foundIdx : 0;
        } else {
          correctIndex = 0;
        }
        numericAnswer = null;
      }

      const questionText = String(q.question_text || '').trim();
      const solution = q.solution ? String(q.solution).trim() : (isNumerical ? `Official Answer: ${numericAnswer}` : `Official Answer: ${OPTION_KEYS[correctIndex] || 'A'}`);
      const difficulty = q.difficulty ? String(q.difficulty).toLowerCase().trim() : 'medium';
      const marks = Number(q.marks) || 4;
      const imageUrl = q.image_url ? String(q.image_url).trim() : (dbRow.image_url ? String(dbRow.image_url).trim() : null);
      const solutionImageUrl = q.solution_image_url ? String(q.solution_image_url).trim() : (dbRow.solution_image_url ? String(dbRow.solution_image_url).trim() : null);

      await client.query(`
        UPDATE question_bank
        SET
          question_text = $1,
          options = $2::jsonb,
          correct_index = $3,
          numeric_answer = $4,
          question_type = $5::question_type,
          solution = $6,
          difficulty = $7,
          marks = $8,
          image_url = $9,
          solution_image_url = $10,
          chapter = $11,
          chapter_id = $12,
          subject = $13,
          subject_id = $14,
          category = $15,
          exam_type = $16
        WHERE id = $17
      `, [
        questionText,
        JSON.stringify(formattedOptions),
        correctIndex,
        numericAnswer,
        questionType,
        solution,
        difficulty,
        marks,
        imageUrl,
        solutionImageUrl,
        'Capacitance',
        199,
        'Physics',
        11,
        'Physics',
        'JEE',
        targetId
      ]);

      updatedCount++;
    }

    await client.query('COMMIT');
    console.log(`\nSuccessfully updated all ${updatedCount} questions in question_bank table!`);

    // Verify sample from DB
    const verification = await client.query(`
      SELECT id, question_text, options, correct_index, numeric_answer, question_type, image_url
      FROM question_bank
      WHERE chapter ILIKE '%capacit%' AND exam_type = 'JEE'
      ORDER BY id ASC
      LIMIT 3
    `);

    console.log('\n--- VERIFICATION OF UPDATED ROWS (FIRST 3) ---');
    for (const row of verification.rows) {
      console.log(`ID ${row.id} (${row.question_type}): ${row.question_text}`);
      console.log(`  options:`, JSON.stringify(row.options));
      console.log(`  correct_index: ${row.correct_index}, numeric_answer: ${row.numeric_answer}, image: ${row.image_url}`);
    }

    const lastVerif = await client.query(`
      SELECT id, question_text, options, correct_index, numeric_answer, question_type, image_url
      FROM question_bank
      WHERE chapter ILIKE '%capacit%' AND exam_type = 'JEE'
      ORDER BY id DESC
      LIMIT 2
    `);

    console.log('\n--- VERIFICATION OF UPDATED ROWS (LAST 2) ---');
    for (const row of lastVerif.rows) {
      console.log(`ID ${row.id} (${row.question_type}): ${row.question_text}`);
      console.log(`  options:`, JSON.stringify(row.options));
      console.log(`  correct_index: ${row.correct_index}, numeric_answer: ${row.numeric_answer}, image: ${row.image_url}`);
    }

  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Update failed, rolled back:', error);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

updateCapacitanceQuestions().catch(err => {
  console.error(err);
  process.exit(1);
});
