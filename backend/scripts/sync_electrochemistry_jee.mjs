import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool } from '../src/config/db.js';
import { delCache } from '../src/config/redis.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Hard CI/CD safeguard: Routine deployments must NEVER execute bulk sync scripts
if (process.env.CI || process.env.GITHUB_ACTIONS) {
  console.log('[SAFETY] Bulk question sync script automatically skipped in CI/CD environment to protect production admin edits and diagrams.');
  process.exit(0);
}

const ALL_ELECTROCHEM_QUESTIONS = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'electrochemistry_jee_final_241.json'), 'utf8')
);

async function syncElectrochemistry() {
  console.log('=== SYNCING ELECTROCHEMISTRY JEE QUESTIONS TO NEON DB ===');
  console.log(`Loaded ${ALL_ELECTROCHEM_QUESTIONS.length} questions from electrochemistry_jee_final_241.json`);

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

    // 2. Resolve chapter in chapters table
    const chRes = await client.query(`
      SELECT id, name FROM chapters 
      WHERE subject_id = $1 AND LOWER(name) = 'electrochemistry'
      LIMIT 1
    `, [subjectId]);

    let chapterId;
    if (chRes.rows.length === 0) {
      console.log('Creating new chapter "Electrochemistry"...');
      const insCh = await client.query(
        "INSERT INTO chapters (subject_id, name) VALUES ($1, 'Electrochemistry') RETURNING id",
        [subjectId]
      );
      chapterId = insCh.rows[0].id;
    } else {
      chapterId = chRes.rows[0].id;
      console.log(`Found existing chapter ID ${chapterId} ("${chRes.rows[0].name}").`);
    }
    console.log(`Final Chapter: "Electrochemistry" (ID: ${chapterId})`);

    // 3. Check existing questions to preserve user edits
    const existingRes = await client.query(`
      SELECT count(*) as count FROM question_bank 
      WHERE exam_type = 'JEE' 
        AND (
          chapter_id = $1 
          OR LOWER(chapter) = 'electrochemistry'
          OR LOWER(chapter) = 'redox reactions & electrochemistry'
        )
    `, [chapterId]);
    const existingCount = parseInt(existingRes.rows[0].count, 10);
    const ALLOW_DESTRUCTIVE = process.env.ALLOW_DESTRUCTIVE_QUESTION_REPLACE === 'true' || process.argv.includes('--force-replace');

    let questionsToInsert = ALL_ELECTROCHEM_QUESTIONS;
    if (existingCount > 0 && !ALLOW_DESTRUCTIVE) {
      console.log(`[PROTECTED] Non-destructive mode: Chapter Electrochemistry already has ${existingCount} questions in DB.`);
      console.log(`Preserving all existing admin edits, answer keys, and diagrams. Checking for missing questions only...`);

      const existingRows = await client.query(`
        SELECT question_text FROM question_bank 
        WHERE exam_type = 'JEE' 
          AND (
            chapter_id = $1 
            OR LOWER(chapter) = 'electrochemistry'
            OR LOWER(chapter) = 'redox reactions & electrochemistry'
          )
      `, [chapterId]);

      const existingSet = new Set(existingRows.rows.map(r => (r.question_text || '').trim().toLowerCase()));
      questionsToInsert = ALL_ELECTROCHEM_QUESTIONS.filter(q => !existingSet.has((q.question_text || '').trim().toLowerCase()));

      if (questionsToInsert.length === 0) {
        console.log(`All ${ALL_ELECTROCHEM_QUESTIONS.length} questions already exist in database. Zero deletions or overwrites performed.`);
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
            OR LOWER(chapter) = 'electrochemistry'
            OR LOWER(chapter) = 'redox reactions & electrochemistry'
          )
      `, [chapterId]);
      console.log(`Removed ${delRes.rowCount} previous JEE question_bank records for Electrochemistry.`);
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
        const correctIndex = isNum ? null : q.correct_index;
        const correctIndicesJson = isNum ? '[]' : JSON.stringify(q.correct_indices || [q.correct_index]);
        const numericAnswer = isNum ? Number(q.numeric_answer) : null;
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
          null,                              // $17: solution_image_url
          'Electrochemistry',                // $18: chapter
          'Electrochemistry',                // $19: topic
          'Chemistry',                       // $20: subject
          'available',                       // $21: status
          'JEE'                              // $22: exam_type
        );

        const rowPlaceholders = [];
        for (let p = 0; p < 22; p++) {
          rowPlaceholders.push(`$${paramIdx++}`);
        }
        placeholders.push(`(${rowPlaceholders.join(', ')})`);
      }

      const insertQuery = `
        INSERT INTO question_bank (
          category, question_type, question_text, options, correct_index, correct_indices,
          numeric_answer, numerical_tolerance, assertion_text, reason_text, marks,
          solution, subject_id, chapter_id, difficulty, image_url, solution_image_url,
          chapter, topic, subject, status, exam_type
        ) VALUES ${placeholders.join(', ')}
      `;

      await client.query(insertQuery, values);
      totalInserted += batch.length;
      console.log(`Inserted batch: ${totalInserted}/${questionsToInsert.length}`);
    }

    await client.query('COMMIT');
    console.log(`SUCCESSFULLY INSERTED ${totalInserted} QUESTIONS INTO NEON DB!`);

    // Invalidate Redis caches
    try {
      await delCache('cache:qb:*');
      console.log('Redis cache cleared for question bank.');
    } catch (cErr) {
      console.warn('Redis cache clear warning:', cErr.message);
    }

    // Verify count in DB
    const countCheck = await client.query(`
      SELECT COUNT(*) as total,
             COUNT(*) FILTER (WHERE question_type = 'mcq') as mcq_count,
             COUNT(*) FILTER (WHERE question_type = 'numerical') as num_count,
             COUNT(*) FILTER (WHERE image_url IS NOT NULL) as img_count
      FROM question_bank
      WHERE chapter = 'Electrochemistry' AND exam_type = 'JEE'
    `);
    console.log('VERIFIED IN DB:', countCheck.rows[0]);

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('TRANSACTION ERROR:', err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

syncElectrochemistry()
  .then(() => {
    console.log('Electrochemistry sync complete.');
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
