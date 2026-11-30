import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

// Hard CI/CD safeguard: Routine deployments must NEVER execute bulk sync scripts
if (process.env.CI || process.env.GITHUB_ACTIONS) {
  console.log('[SAFETY] Bulk question sync script automatically skipped in CI/CD environment to protect production admin edits and diagrams.');
  process.exit(0);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const ALL_QUESTIONS = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'biomolecules_jee_final_219.json'), 'utf8')
);

async function syncBiomoleculesJEE() {
  console.log('=== SYNCING BIOMOLECULES JEE QUESTIONS TO NEON DB ===');
  console.log(`Loaded ${ALL_QUESTIONS.length} questions from biomolecules_jee_final_219.json`);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Resolve Subject Chemistry
    const subRes = await client.query("SELECT id, name FROM subjects WHERE LOWER(name) = 'chemistry' LIMIT 1");
    if (subRes.rows.length === 0) {
      throw new Error("Subject 'Chemistry' not found!");
    }
    const subjectId = subRes.rows[0].id;
    console.log(`Resolved Subject: Chemistry (ID: ${subjectId})`);

    // 2. Resolve chapter Biomolecules (ID 133)
    const chRes = await client.query(`
      SELECT id, name FROM chapters 
      WHERE subject_id = $1 AND (
        id = 133
        OR LOWER(name) = 'biomolecules'
        OR LOWER(name) LIKE '%biomolecule%'
      )
      ORDER BY id ASC
      LIMIT 1
    `, [subjectId]);

    let chapterId = 133;
    let chapterName = 'Biomolecules';
    if (chRes.rows.length > 0) {
      chapterId = chRes.rows[0].id;
      chapterName = chRes.rows[0].name;
      console.log(`Found existing chapter ID ${chapterId} ("${chapterName}").`);
    } else {
      console.log('Creating new chapter "Biomolecules"...');
      const insCh = await client.query(
        "INSERT INTO chapters (subject_id, name) VALUES ($1, $2) RETURNING id",
        [subjectId, chapterName]
      );
      chapterId = insCh.rows[0].id;
    }

    // 3. Check if JEE records for Biomolecules already exist to preserve user edits
    const existingRes = await client.query(`
      SELECT count(*) as count FROM question_bank 
      WHERE exam_type = 'JEE' 
        AND (
          chapter_id = $1 
          OR LOWER(chapter) = 'biomolecules'
          OR LOWER(chapter) LIKE '%biomolecule%'
        )
    `, [chapterId]);
    const existingCount = parseInt(existingRes.rows[0].count, 10);
    const ALLOW_DESTRUCTIVE = process.env.ALLOW_DESTRUCTIVE_QUESTION_REPLACE === 'true' || process.argv.includes('--force-replace');

    let questionsToInsert = ALL_QUESTIONS;
    if (existingCount > 0 && !ALLOW_DESTRUCTIVE) {
      console.log(`[PROTECTED] Non-destructive mode: Chapter Biomolecules already has ${existingCount} questions in DB.`);
      console.log(`Preserving all existing admin edits, answer keys, and diagrams. Checking for missing questions only...`);

      const existingRows = await client.query(`
        SELECT question_text FROM question_bank 
        WHERE exam_type = 'JEE' 
          AND (
            chapter_id = $1 
            OR LOWER(chapter) = 'biomolecules'
            OR LOWER(chapter) LIKE '%biomolecule%'
          )
      `, [chapterId]);

      const existingSet = new Set(existingRows.rows.map(r => (r.question_text || '').trim().toLowerCase()));
      questionsToInsert = ALL_QUESTIONS.filter(q => !existingSet.has((q.question_text || '').trim().toLowerCase()));

      if (questionsToInsert.length === 0) {
        console.log(`All ${ALL_QUESTIONS.length} questions already exist in database. Zero deletions or overwrites performed.`);
        await client.query('COMMIT');
        return;
      }
      console.log(`Found ${questionsToInsert.length} missing questions to insert safely without modifying existing questions.`);
    } else if (ALLOW_DESTRUCTIVE) {
      console.warn(`[AUTHORIZED] Explicit destructive replacement authorized via flag. Deleting previous questions...`);
      const delRes = await client.query(`
        DELETE FROM question_bank 
        WHERE exam_type = 'JEE' 
          AND (
            chapter_id = $1 
            OR LOWER(chapter) = 'biomolecules'
            OR LOWER(chapter) LIKE '%biomolecule%'
          )
      `, [chapterId]);
      console.log(`Removed ${delRes.rowCount} previous JEE question_bank records for Biomolecules.`);
    }

    // 4. Batch insert questions (only missing ones in non-destructive mode)
    const batchSize = 40;
    let totalInserted = 0;

    for (let i = 0; i < questionsToInsert.length; i += batchSize) {
      const batch = questionsToInsert.slice(i, i + batchSize);
      const values = [];
      const placeholders = [];
      let paramIdx = 1;

      for (const q of batch) {
        const isNum = q.question_type === 'numerical';
        const optionsJson = JSON.stringify(q.options || []);
        
        let correctIndex = null;
        let correctIndices = [];
        if (!isNum) {
          const letter = String(q.correct_option).trim().toUpperCase();
          if (letter === 'A') correctIndex = 0;
          else if (letter === 'B') correctIndex = 1;
          else if (letter === 'C') correctIndex = 2;
          else if (letter === 'D') correctIndex = 3;
          if (correctIndex !== null) correctIndices = [correctIndex];
        }

        const correctIndicesJson = isNum ? '[]' : JSON.stringify(correctIndices);
        const numericAnswer = isNum ? (Number(q.correct_option) || 0) : null;
        const tolerance = isNum ? 0 : null;

        values.push(
          'Chemistry',                       // $1: category
          isNum ? 'numerical' : 'mcq',       // $2: question_type
          q.question_text,                   // $3: question_text
          optionsJson,                       // $4: options
          correctIndex,                      // $5: correct_index
          correctIndicesJson,                // $6: correct_indices
          numericAnswer,                     // $7: numeric_answer
          tolerance,                         // $8: numerical_tolerance
          null,                              // $9: assertion_text
          null,                              // $10: reason_text
          q.marks || 4,                      // $11: marks
          q.solution || '',                  // $12: solution
          subjectId,                         // $13: subject_id
          chapterId,                         // $14: chapter_id
          'medium',                          // $15: difficulty
          q.image_url || null,               // $16: image_url
          q.solution_image_url || null,      // $17: solution_image_url
          chapterName,                       // $18: chapter
          chapterName,                       // $19: topic
          'JEE',                             // $20: exam_type
          'normal',                          // $21: status
          'Chemistry'                        // $22: subject
        );

        const rowPlaceholders = [];
        for (let p = 0; p < 22; p++) {
          rowPlaceholders.push(`$${paramIdx++}`);
        }
        placeholders.push(`(${rowPlaceholders.join(', ')})`);
      }

      const insertQuery = `
        INSERT INTO question_bank (
          category, question_type, question_text, options, correct_index,
          correct_indices, numeric_answer, numerical_tolerance, assertion_text,
          reason_text, marks, solution, subject_id, chapter_id, difficulty,
          image_url, solution_image_url, chapter, topic, exam_type, status, subject
        ) VALUES ${placeholders.join(', ')}
      `;

      const insRes = await client.query(insertQuery, values);
      totalInserted += insRes.rowCount;
      console.log(`Inserted batch ${i + 1}-${i + batch.length} (${totalInserted}/${questionsToInsert.length})`);
    }

    await client.query('COMMIT');
    console.log(`\nSUCCESS: Successfully committed ${totalInserted} questions to Neon PostgreSQL.`);

    // 5. Verification query
    const vRes = await client.query(`
      SELECT 
        COUNT(*) as total,
        COUNT(CASE WHEN question_type = 'mcq' THEN 1 END) as mcq_count,
        COUNT(CASE WHEN question_type = 'numerical' THEN 1 END) as numerical_count,
        COUNT(CASE WHEN image_url IS NOT NULL THEN 1 END) as with_question_diagrams,
        COUNT(CASE WHEN solution_image_url IS NOT NULL THEN 1 END) as with_solution_diagrams
      FROM question_bank
      WHERE chapter_id = $1 AND exam_type = 'JEE'
    `, [chapterId]);

    console.log('\n--- VERIFICATION IN DATABASE ---');
    console.log('Total JEE questions in Biomolecules:', vRes.rows[0].total);
    console.log('MCQs:', vRes.rows[0].mcq_count);
    console.log('Numericals:', vRes.rows[0].numerical_count);
    console.log('With Question Diagrams:', vRes.rows[0].with_question_diagrams);
    console.log('With Solution Diagrams:', vRes.rows[0].with_solution_diagrams);

    // Also check that NEET questions are preserved
    const neetRes = await client.query(`
      SELECT COUNT(*) as neet_total
      FROM question_bank
      WHERE chapter_id = $1 AND exam_type = 'NEET'
    `, [chapterId]);
    console.log('NEET questions preserved intact in Biomolecules:', neetRes.rows[0].neet_total);

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('SYNC FAILED, ROLLED BACK:', err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

syncBiomoleculesJEE()
  .then(() => {
    console.log('Biomolecules sync complete.');
    process.exit(0);
  })
  .catch((err) => {
    console.error('Fatal sync error:', err);
    process.exit(1);
  });
