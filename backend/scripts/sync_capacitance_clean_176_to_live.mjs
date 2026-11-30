import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const LIVE_API = 'https://edvedum.com/api';
const LIVE_SUBJECT_ID = 5; // Physics
const LIVE_CHAPTER_ID = 311; // Capacitor / Capacitance
const CHAPTER_NAME = 'Capacitance';

const jsonPath = path.resolve(__dirname, 'capacitance_jee_final_176.json');
const QUESTIONS = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

console.log(`Loaded ${QUESTIONS.length} questions from ${jsonPath}`);

async function main() {
  console.log('\n=== STEP 1: AUTHENTICATING WITH EDVEDUM.COM ===');
  const loginRes = await fetch(`${LIVE_API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@edvedum.com', password: 'Admin@12345' }),
  });
  if (!loginRes.ok) {
    throw new Error(`Login failed: ${await loginRes.text()}`);
  }
  const { token } = await loginRes.json();
  console.log('Authentication successful.');

  // Check existing JEE Capacitance questions
  console.log('\n=== STEP 2: CHECKING EXISTING QUESTIONS ON LIVE API ===');
  const checkRes = await fetch(`${LIVE_API}/question-bank?category=Physics&chapter=${encodeURIComponent(CHAPTER_NAME)}&exam_type=JEE&refresh=true&limit=1000`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const checkData = await checkRes.json();
  const existingQuestions = checkData?.questions || [];
  console.log(`Found ${existingQuestions.length} existing JEE Capacitance questions on live API.`);

  if (existingQuestions.length > 0) {
    console.log(`Deleting ${existingQuestions.length} outdated questions...`);
    const DEL_BATCH = 15;
    for (let i = 0; i < existingQuestions.length; i += DEL_BATCH) {
      const slice = existingQuestions.slice(i, i + DEL_BATCH);
      await Promise.all(slice.map(q =>
        fetch(`${LIVE_API}/question-bank/${q.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` }
        }).then(r => {
          if (!r.ok) console.warn(`Delete failed for Q ID ${q.id}: HTTP ${r.status}`);
        }).catch(err => console.error(`Failed to delete Q ID ${q.id}:`, err.message))
      ));
    }
    console.log('Deletion of old questions completed.');
  }

  // Upload all 176 clean questions from capacitance_jee_final_176.json
  console.log('\n=== STEP 3: UPLOADING 176 CLEAN QUESTIONS TO LIVE API ===');
  const OPTION_KEYS = ['A', 'B', 'C', 'D', 'E'];
  const BATCH_SIZE = 10;
  let successCount = 0;
  let failCount = 0;

  for (let i = 0; i < QUESTIONS.length; i += BATCH_SIZE) {
    const batch = QUESTIONS.slice(i, i + BATCH_SIZE);
    await Promise.all(batch.map(async (q) => {
      const isNumeric = q.question_type === 'numeric' || q.question_type === 'numerical';

      let formattedOptions = [];
      let correctIndex = null;
      let correctIndices = [];
      let numericAnswer = null;

      if (isNumeric) {
        formattedOptions = [];
        correctIndex = null;
        correctIndices = [];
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
        correctIndices = [correctIndex];
        numericAnswer = null;
      }

      const questionText = String(q.question_text || '').trim();
      const solution = q.solution ? String(q.solution).trim() : (isNumeric ? `Official Answer: ${numericAnswer}` : `Official Answer: ${OPTION_KEYS[correctIndex] || 'A'}`);

      const payload = {
        category: 'Physics',
        subject: 'Physics',
        subject_id: LIVE_SUBJECT_ID,
        chapter: CHAPTER_NAME,
        chapter_id: LIVE_CHAPTER_ID,
        topic: 'Capacitance',
        question_type: isNumeric ? 'numerical' : 'mcq',
        question_text: questionText,
        options: formattedOptions,
        correct_index: correctIndex,
        correct_indices: correctIndices,
        numeric_answer: numericAnswer,
        numerical_tolerance: 0,
        marks: Number(q.marks) || 4,
        negative_marks: isNumeric ? 0 : 1,
        difficulty: q.difficulty ? String(q.difficulty).toLowerCase() : 'medium',
        image_url: q.image_url ? String(q.image_url).trim() : null,
        solution_image_url: q.solution_image_url ? String(q.solution_image_url).trim() : null,
        solution: solution,
        exam_type: 'JEE',
        status: 'active'
      };

      try {
        const res = await fetch(`${LIVE_API}/question-bank`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(payload)
        });

        if (!res.ok) {
          const errText = await res.text();
          throw new Error(`HTTP ${res.status}: ${errText}`);
        }
        successCount++;
      } catch (err) {
        console.error(`Failed Q#${q.q_num}:`, err.message);
        failCount++;
      }
    }));

    console.log(`Uploaded ${Math.min(i + BATCH_SIZE, QUESTIONS.length)}/${QUESTIONS.length}... (Success: ${successCount}, Failed: ${failCount})`);
  }

  console.log(`\nUpload complete! Total Success: ${successCount}, Failed: ${failCount}`);

  // Step 4: Verification
  console.log('\n=== STEP 4: VERIFYING SYNCED QUESTIONS ON EDVEDUM.COM ===');
  const verifyRes = await fetch(`${LIVE_API}/question-bank?category=Physics&chapter=${encodeURIComponent(CHAPTER_NAME)}&exam_type=JEE&refresh=true&limit=1000`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const verifyData = await verifyRes.json();
  const liveCount = verifyData?.questions?.length || 0;
  console.log(`Live JEE Capacitance question count: ${liveCount}`);

  const sampleQ1 = (verifyData?.questions || [])[0];
  console.log('\nQ1 sample on live website:');
  console.log(`ID: ${sampleQ1?.id}`);
  console.log(`Q: ${sampleQ1?.question_text}`);
  console.log(`Options:`, JSON.stringify(sampleQ1?.options));
  console.log(`Answer Index: ${sampleQ1?.correct_index}`);

  const sampleDiagram = (verifyData?.questions || []).find(q => q.image_url);
  console.log(`\nSample diagram question on live: ID ${sampleDiagram?.id}, Image: ${sampleDiagram?.image_url}`);

  const numCount = (verifyData?.questions || []).filter(q => q.question_type === 'numerical' || q.question_type === 'numeric').length;
  console.log(`Numerical questions on live: ${numCount}`);

  const mcqCount = (verifyData?.questions || []).filter(q => q.question_type === 'mcq').length;
  console.log(`MCQ questions on live: ${mcqCount}`);

  if (liveCount === QUESTIONS.length) {
    console.log(`\n>>> SUCCESS: All ${QUESTIONS.length} questions from capacitance_jee_final_176.json are LIVE on edvedum.com! <<<`);
  } else {
    console.warn(`\n>>> WARNING: Expected ${QUESTIONS.length} questions, live has ${liveCount} <<<`);
  }
}

main().catch(console.error);
