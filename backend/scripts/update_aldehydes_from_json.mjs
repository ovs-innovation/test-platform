import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import pg from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const LIVE_API = 'https://edvedum.com/api';

const normalizeQuestionType = (qt) => {
  const s = String(qt || 'mcq').trim().toLowerCase().replace(/-/g, '_');
  if (s === 'numeric') return 'numerical';
  return s || 'mcq';
};

const normalizeOptionsForDb = (q, normalizedType) => {
  const isNum = normalizedType === 'numerical' || normalizedType === 'integer';
  if (isNum) return [];
  const rawOpts = Array.isArray(q.options) ? q.options : [];
  const KEYS = ['A', 'B', 'C', 'D', 'E'];
  return rawOpts.map((opt, idx) => {
    const key = (typeof opt === 'object' && opt !== null && opt.key)
      ? String(opt.key).toUpperCase()
      : (KEYS[idx] || String.fromCharCode(65 + idx));
    const text = (typeof opt === 'object' && opt !== null)
      ? String(opt.text ?? '').trim()
      : String(opt ?? '').trim();
    const image_url = (typeof opt === 'object' && opt !== null && opt.image_url)
      ? String(opt.image_url).trim()
      : '';
    return { key, text, image_url };
  });
};

async function syncNeon(questions) {
  console.log('\n=== STEP 1: SYNCING ALL 181 QUESTIONS TO NEON DB ===');
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });
  const client = await pool.connect();
  try {
    const existing = (await client.query(`
      SELECT id, image_url, solution_image_url, status
      FROM question_bank
      WHERE chapter_id = 117 AND exam_type = 'JEE' AND category = 'Chemistry'
      ORDER BY id ASC
    `)).rows;

    if (existing.length !== 181) {
      throw new Error(`Expected 181 existing rows in Neon DB, found ${existing.length}`);
    }
    console.log(`Found ${existing.length} Neon rows (${existing[0].id} - ${existing[180].id})`);

    await client.query('BEGIN');
    for (let i = 0; i < 181; i++) {
      const dbRow = existing[i];
      const q = questions[i];
      const qType = normalizeQuestionType(q.question_type);
      const isNum = qType === 'numerical' || qType === 'integer';
      const opts = normalizeOptionsForDb(q, qType);
      const correctIndex = isNum ? null : (q.correct_index !== null && q.correct_index !== undefined ? Number(q.correct_index) : 0);
      const correctIndices = isNum ? [] : (Array.isArray(q.correct_indices) && q.correct_indices.length ? q.correct_indices.map(Number) : [correctIndex]);
      const numericAnswer = isNum && q.numeric_answer !== null && q.numeric_answer !== undefined && q.numeric_answer !== '' ? Number(q.numeric_answer) : null;
      const tolerance = isNum ? 0 : null;

      // Preserve existing DB diagram URL if present (or fallback to JSON if null)
      const imageUrl = (dbRow.image_url !== null && dbRow.image_url !== undefined) ? dbRow.image_url : (q.image_url || null);
      const solutionImageUrl = (dbRow.solution_image_url !== null && dbRow.solution_image_url !== undefined) ? dbRow.solution_image_url : (q.solution_image_url || null);

      await client.query(`
        UPDATE question_bank
        SET
          question_type = $1::question_type,
          question_text = $2,
          options = $3::jsonb,
          correct_index = $4,
          correct_indices = $5::jsonb,
          numeric_answer = $6,
          numerical_tolerance = $7,
          marks = $8,
          solution = $9,
          difficulty = $10,
          image_url = $11,
          solution_image_url = $12,
          chapter = $13,
          topic = $14,
          subject = $15,
          category = $16,
          exam_type = $17
        WHERE id = $18
      `, [
        qType,
        String(q.question_text || '').trim(),
        JSON.stringify(opts),
        correctIndex,
        JSON.stringify(correctIndices),
        numericAnswer,
        tolerance,
        Number(q.marks) || 4,
        q.solution ? String(q.solution).trim() : '',
        q.difficulty ? String(q.difficulty).toLowerCase().trim() : 'medium',
        imageUrl,
        solutionImageUrl,
        'Aldehydes, Ketones and Carboxylic Acids',
        'Aldehydes, Ketones and Carboxylic Acids',
        'Chemistry',
        'Chemistry',
        'JEE',
        dbRow.id
      ]);
    }
    await client.query('COMMIT');
    console.log('Successfully updated all 181 questions in Neon DB!');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

async function syncLiveApi(questions) {
  console.log('\n=== STEP 2: SYNCING ALL 181 QUESTIONS TO LIVE WEBSITE (EDVEDUM.COM) ===');
  const loginRes = await fetch(`${LIVE_API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@edvedum.com', password: 'Admin@12345' }),
  });
  if (!loginRes.ok) {
    throw new Error(`Live login failed: ${await loginRes.text()}`);
  }
  const { token } = await loginRes.json();
  console.log('Live API authentication successful.');

  const listRes = await fetch(`${LIVE_API}/question-bank?category=Chemistry&exam_type=JEE&refresh=true`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const listData = await listRes.json();
  const liveRows = (listData.questions || [])
    .filter(q => q.chapter_id === 33)
    .sort((a, b) => a.id - b.id);

  if (liveRows.length !== 181) {
    throw new Error(`Expected 181 existing rows (ch_id=33) on Live API, found ${liveRows.length}`);
  }
  console.log(`Found ${liveRows.length} Live API rows (${liveRows[0].id} - ${liveRows[180].id})`);

  let success = 0;
  let failed = 0;
  const BATCH_SIZE = 10;

  for (let i = 0; i < 181; i += BATCH_SIZE) {
    const slice = liveRows.slice(i, i + BATCH_SIZE);
    await Promise.all(slice.map(async (liveRow, offset) => {
      const idx = i + offset;
      const q = questions[idx];
      const qType = normalizeQuestionType(q.question_type);
      const isNum = qType === 'numerical' || qType === 'integer';
      const opts = normalizeOptionsForDb(q, qType);
      const correctIndex = isNum ? null : (q.correct_index !== null && q.correct_index !== undefined ? Number(q.correct_index) : 0);
      const correctIndices = isNum ? [] : (Array.isArray(q.correct_indices) && q.correct_indices.length ? q.correct_indices.map(Number) : [correctIndex]);
      const numericAnswer = isNum && q.numeric_answer !== null && q.numeric_answer !== undefined && q.numeric_answer !== '' ? Number(q.numeric_answer) : null;

      // Preserve existing liveRow image_url and solution_image_url so admin UI diagram edits are NOT overwritten
      const imageUrl = liveRow.image_url !== undefined ? liveRow.image_url : (q.image_url || null);
      const solutionImageUrl = liveRow.solution_image_url !== undefined ? liveRow.solution_image_url : (q.solution_image_url || null);

      const payload = {
        category: 'Chemistry',
        subject: 'Chemistry',
        subject_id: liveRow.subject_id || 6,
        chapter: 'Aldehydes, Ketones and Carboxylic Acids',
        chapter_id: liveRow.chapter_id || 33,
        topic: 'Aldehydes, Ketones and Carboxylic Acids',
        question_type: qType,
        question_text: String(q.question_text || '').trim(),
        options: opts,
        correct_index: correctIndex,
        correct_indices: correctIndices,
        numeric_answer: numericAnswer,
        numerical_tolerance: 0,
        marks: Number(q.marks) || 4,
        difficulty: q.difficulty ? String(q.difficulty).toLowerCase().trim() : 'medium',
        image_url: imageUrl,
        solution_image_url: solutionImageUrl,
        solution: q.solution ? String(q.solution).trim() : '',
        exam_type: 'JEE',
        status: liveRow.status || 'available',
      };

      try {
        const putRes = await fetch(`${LIVE_API}/question-bank/${liveRow.id}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(payload)
        });
        if (!putRes.ok) {
          const errText = await putRes.text();
          throw new Error(`HTTP ${putRes.status}: ${errText}`);
        }
        success++;
      } catch (err) {
        console.error(`Failed updating Q#${q.question_number} (Live ID ${liveRow.id}):`, err.message);
        failed++;
      }
    }));

    if ((i + BATCH_SIZE) % 50 === 0 || i + BATCH_SIZE >= 181) {
      console.log(`Live progress: ${Math.min(i + BATCH_SIZE, 181)}/181 (Success: ${success}, Failed: ${failed})`);
    }
  }

  if (failed > 0) {
    throw new Error(`Live API update finished with ${failed} failures!`);
  }
  console.log(`Successfully updated all ${success} questions on Live Website!`);
}

async function main() {
  const jsonPath = path.resolve(__dirname, 'aldehydes_ketones_jee_final_181.json');
  const questions = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  if (!Array.isArray(questions) || questions.length !== 181) {
    throw new Error(`Expected 181 questions in JSON, got ${questions?.length}`);
  }
  console.log(`Loaded ${questions.length} questions from aldehydes_ketones_jee_final_181.json`);

  await syncNeon(questions);
  await syncLiveApi(questions);
}

main().catch((err) => {
  console.error('Sync failed:', err);
  process.exit(1);
});
