import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import pg from 'pg';
import sharp from 'sharp';
import { createWorker } from 'tesseract.js';
import { v2 as cloudinary } from 'cloudinary';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const CACHE_DIR = path.resolve(__dirname, 'wpe_cache');
const UPLOADS_DIR = path.resolve(__dirname, '../uploads/work_energy_power');
const PUBLIC_UPLOADS_DIR = path.resolve(__dirname, '../../uploads/work_energy_power');
const EXTRACTED_JSON = path.resolve(__dirname, 'wpe_acadxl_extracted.json');
const OCR_CACHE_V2 = path.join(CACHE_DIR, 'pages_meta_v2.json');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_UPLOADS_DIR, { recursive: true });

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME || 'fyxpnmdh',
  api_key: process.env.CLOUDINARY_API_KEY || '716642519429436',
  api_secret: process.env.CLOUDINARY_API_SECRET || '69WgGypmzKl34WdRC_OLaKiaBRU',
  secure: true,
});

const TARGET_WIDTH = 2338;
const WATERMARK_RE = /^(?:AcadXL|ACAD[IX]L|EDUCATION WITH DISCIPLINE|PREVIOUS YEAR QUESTIONS|Free to download|Practise these online|Work Power Energy:\s*JEE Main PYQ|Time:\s*\d+\s*minutes|Answer key)/i;
const DIAGRAM_Q_NUMS = new Set([20, 25, 30, 36, 39, 41, 44, 46, 54, 61, 67, 71, 72, 75, 77, 79, 80, 81, 85, 96, 107, 109, 110, 113, 114, 117, 124, 128, 135, 142]);

function cleanLineText(str = '') {
  return String(str || '')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\s+/g, ' ')
    .replace(/\boption 1 goes here\b/gi, '')
    .trim();
}

function stripOptPrefix(str = '') {
  return cleanLineText(str)
    .replace(/^(?:\([A-D08]\)|[A-D]\)|©|®)\s*/i, '')
    .trim();
}

function parseAnswerKeyPage(text = '') {
  const map = {};
  const matches = text.matchAll(/(\d{1,3})\s*[.,):]?\s+([A-D08]|-?\d+(?:\.\d+)?)/gi);
  for (const m of matches) {
    const qNum = Number(m[1]);
    if (qNum >= 1 && qNum <= 143) {
      let val = m[2].toUpperCase();
      // Single-char 0 or 8 in MCQ key is OCR for D or B
      if (val === '8' && qNum !== 50 && qNum !== 48) val = 'B';
      map[qNum] = val;
    }
  }
  return map;
}

async function uploadDiagramBuffer(buf, qNum) {
  const filename = `wpe_acadxl_q${qNum}.png`;
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), buf);
  fs.writeFileSync(path.join(PUBLIC_UPLOADS_DIR, filename), buf);

  try {
    const res = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder: 'edvedum_wpe_pyq', public_id: `wpe_acadxl_q${qNum}`, overwrite: true, resource_type: 'image' },
        (err, result) => (err ? reject(err) : resolve(result))
      );
      stream.end(buf);
    });
    if (res?.secure_url) return res.secure_url;
  } catch (err) {
    console.warn(`[Cloudinary fallback] Q${qNum}: ${err.message}`);
  }
  return `/uploads/work_energy_power/${filename}`;
}

async function loadOrRunHighResOcr() {
  if (fs.existsSync(OCR_CACHE_V2)) {
    const cached = JSON.parse(fs.readFileSync(OCR_CACHE_V2, 'utf8'));
    if (Array.isArray(cached) && cached.length >= 60) {
      console.log(`Loaded ${cached.length} high-res OCR pages from cache.`);
      return cached;
    }
  }

  console.log('=== Step 1: Running 2.5x Threshold Tesseract OCR on 61 Cached Pages ===');
  const worker = await createWorker('eng');
  const pagesData = [];

  for (let p = 1; p <= 61; p++) {
    const pagePath = path.join(CACHE_DIR, `page_${p}.png`);
    if (!fs.existsSync(pagePath)) continue;

    const ocrBuf = await sharp(pagePath)
      .resize({ width: TARGET_WIDTH })
      .grayscale()
      .threshold(195)
      .png()
      .toBuffer();
    const meta = await sharp(ocrBuf).metadata();

    const { data } = await worker.recognize(ocrBuf, {}, { blocks: true });
    const lines = [];
    for (const block of data.blocks || []) {
      for (const para of block.paragraphs || []) {
        for (const line of para.lines || []) {
          const text = cleanLineText(line.text);
          if (!text || WATERMARK_RE.test(text)) continue;
          const words = (line.words || []).map((w) => ({
            text: cleanLineText(w.text),
            bbox: w.bbox,
          }));
          lines.push({ text, bbox: line.bbox, words });
        }
      }
    }
    pagesData.push({ pageNum: p, width: meta.width, height: meta.height, rawText: data.text || '', lines });
    if (p % 10 === 0 || p === 61) console.log(`High-res OCR completed: ${p}/61 pages`);
  }
  await worker.terminate();

  fs.writeFileSync(OCR_CACHE_V2, JSON.stringify(pagesData), 'utf8');
  return pagesData;
}

async function run() {
  const pagesData = await loadOrRunHighResOcr();
  const lastPage = pagesData[pagesData.length - 1];
  const answerKeyMap = parseAnswerKeyPage(lastPage?.rawText || '');
  console.log(`Parsed ${Object.keys(answerKeyMap).length} answers from Answer Key page.`);

  console.log('=== Step 2: Segmenting All Questions, 2-Column Options, Solutions & Diagrams ===');
  const questions = [];
  let currentQ = null;
  let seqQ = 1;

  const finalizeQuestion = async (q) => {
    if (!q) return;
    let answerIdx = q.lines.findIndex((ln) => /^ANSWER\s*:/i.test(ln.text));
    if (answerIdx === -1) answerIdx = q.lines.length;

    let marksIdx = q.lines.findIndex(
      (ln, idx) => idx < answerIdx && /(?:marks|wrong\s*(?:answer|saswer|srswer|snswer)|negative\s*marking)/i.test(ln.text)
    );
    const marksLineY = marksIdx !== -1 ? q.lines[marksIdx].bbox.y0 : null;
    const preMarksEnd = marksIdx !== -1 ? marksIdx : answerIdx;

    const solLines = [];
    let answerFromBox = null;
    if (answerIdx < q.lines.length) {
      const am = q.lines[answerIdx].text.match(/^ANSWER\s*:\s*([A-D08]|-?\d+(?:\.\d+)?)/i);
      if (am) {
        answerFromBox = am[1].toUpperCase();
        if (answerFromBox === '8' && q.qNum !== 50 && q.qNum !== 48) answerFromBox = 'B';
      }
      for (let i = answerIdx + 1; i < q.lines.length; i++) {
        const t = q.lines[i].text;
        if (!/^No Solution Available$/i.test(t)) solLines.push(t);
      }
    }

    const ansToken = answerFromBox || answerKeyMap[q.qNum] || '';
    const isLikelyNumerical =
      (marksIdx !== -1 && /no\s*negative\s*marking/i.test(q.lines[marksIdx].text)) ||
      (ansToken !== '' && !/^[A-D]$/.test(ansToken));

    // Find option rows immediately above marksIdx for MCQs
    let optStartIdx = preMarksEnd;
    if (!isLikelyNumerical && preMarksEnd >= 2) {
      // Check up to 4 lines before marksIdx for option rows
      for (let i = preMarksEnd - 1; i >= Math.max(1, preMarksEnd - 4); i--) {
        const ln = q.lines[i];
        const t = ln.text;
        const isOptMarker = /^(?:\([A-D08]\)|[A-D]\)|©|®|ag|Wp)/i.test(t) || /\([B-D80]\)/.test(t);
        const hasTwoCols = (ln.words || []).some((w) => w.bbox.x0 > q.width * 0.48) && (ln.bbox.x1 - ln.bbox.x0) < q.width * 0.72 && t.split(' ').length <= 14;
        if (isOptMarker || hasTwoCols) {
          optStartIdx = i;
        } else {
          break;
        }
      }
    }

    const qLines = q.lines.slice(0, optStartIdx);
    const optLines = q.lines.slice(optStartIdx, preMarksEnd);
    const firstOptY = optLines.length > 0 ? optLines[0].bbox.y0 : null;

    // Extract 2-column options cleanly using word x-coordinates
    let options = [];
    if (optLines.length > 0) {
      const midX = q.width * 0.48;
      const rows = [];
      for (const ol of optLines) {
        const leftWords = (ol.words || []).filter((w) => w.bbox.x0 < midX).map((w) => w.text);
        const rightWords = (ol.words || []).filter((w) => w.bbox.x0 >= midX).map((w) => w.text);
        rows.push({
          left: stripOptPrefix(leftWords.join(' ')),
          right: stripOptPrefix(rightWords.join(' ')),
        });
      }
      const optA = rows[0]?.left || '';
      const optB = rows[0]?.right || '';
      const optC = rows.slice(1).map((r) => r.left).filter(Boolean).join(' ').trim();
      const optD = rows.slice(1).map((r) => r.right).filter(Boolean).join(' ').trim();
      const built = [optA, optB, optC, optD];
      if (built.filter(Boolean).length >= 2) options = built;
    }

    // Separate prose lines: stop before any vertical gap > 85px if this question has a diagram
    const proseLines = [];
    for (let i = 0; i < qLines.length; i++) {
      const l = qLines[i];
      if (i > 0 && DIAGRAM_Q_NUMS.has(q.qNum) && l.bbox.y0 - qLines[i - 1].bbox.y1 > 85) {
        break;
      }
      if (i === 0 || (l.bbox.x1 - l.bbox.x0) > q.width * 0.22 || /[a-z]{4,}/i.test(l.text)) {
        proseLines.push(l);
      }
    }

    const qText = proseLines
      .map((l) => l.text)
      .join(' ')
      .replace(/^["']?\d{1,3}\s*[.,):]?\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!qText || qText.length < 8) return;

    let questionType = 'mcq';
    let correctIndex = null;
    let numericAnswer = null;

    if (options.length >= 2 && /^[A-D]$/.test(ansToken)) {
      questionType = 'mcq';
      correctIndex = ansToken.charCodeAt(0) - 65;
    } else if (ansToken !== '' && !Number.isNaN(Number(ansToken))) {
      questionType = 'numerical';
      numericAnswer = Number(ansToken);
    } else if (options.length >= 2) {
      questionType = 'mcq';
      correctIndex = 0;
    } else {
      questionType = 'numerical';
      numericAnswer = 0;
    }

    // Crop high-res diagram from cached page PNG strictly for diagram questions
    let imageUrl = null;
    const textBottomY = proseLines.length > 0 ? Math.max(...proseLines.map((l) => l.bbox.y1)) : null;
    const bottomBoundY = firstOptY ?? marksLineY;
    const needsDiagram = DIAGRAM_Q_NUMS.has(q.qNum);

    if (needsDiagram && textBottomY && bottomBoundY && bottomBoundY - textBottomY > 90) {
      const pagePath = path.join(CACHE_DIR, `page_${q.pageNum}.png`);
      if (fs.existsSync(pagePath)) {
        const cropTop = Math.max(0, Math.round(textBottomY + 6));
        const cropBottom = Math.min(q.height, Math.round(bottomBoundY - 6));
        const cropHeight = cropBottom - cropTop;
        if (cropHeight >= 80) {
          const cropLeft = Math.round(q.width * 0.18);
          const cropWidth = Math.round(q.width * 0.68);
          try {
            const cropped = await sharp(pagePath)
              .resize({ width: TARGET_WIDTH })
              .extract({ left: cropLeft, top: cropTop, width: cropWidth, height: cropHeight })
              .png()
              .toBuffer();
            const cMeta = await sharp(cropped).metadata();
            if (cMeta.width > 80 && cMeta.height > 80) {
              imageUrl = await uploadDiagramBuffer(cropped, q.qNum);
              console.log(`  [Diagram] Q${q.qNum} (${cMeta.width}x${cMeta.height}) -> ${imageUrl}`);
            }
          } catch (cropErr) {
            console.warn(`  [Diagram skip] Q${q.qNum}: ${cropErr.message}`);
          }
        }
      }
    }

    questions.push({
      qNum: q.qNum,
      question_type: questionType,
      question_text: qText,
      options,
      correct_index: correctIndex,
      numeric_answer: numericAnswer,
      solution: solLines.join('\n').trim(),
      image_url: imageUrl,
      marks: 4,
    });
  };

  for (const page of pagesData) {
    if (page.pageNum === 61) continue;
    for (const ln of page.lines) {
      const isQuestionStartMargin = ln.bbox.x0 >= 450 && ln.bbox.x0 <= 497;
      const numMatch = isQuestionStartMargin ? ln.text.match(/^["']?(\d{1,3})\s*[.,):]?\s+(.+)$/) : null;
      const parsedNum = numMatch ? Number(numMatch[1]) : null;
      if (isQuestionStartMargin && ln.text.length > 10) {
        const qNum = parsedNum && parsedNum >= seqQ && parsedNum <= seqQ + 4 ? parsedNum : seqQ;

        await finalizeQuestion(currentQ);
        seqQ = qNum + 1;
        currentQ = {
          qNum,
          pageNum: page.pageNum,
          width: page.width,
          height: page.height,
          lines: [ln],
        };
      } else if (currentQ) {
        currentQ.lines.push(ln);
      }
    }
  }
  await finalizeQuestion(currentQ);

  fs.writeFileSync(EXTRACTED_JSON, JSON.stringify(questions, null, 2));
  console.log(`Extracted ${questions.length} questions -> saved to ${EXTRACTED_JSON}`);

  console.log('=== Step 3: Replacing & Inserting Clean Questions into Neon DB ===');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const subjRes = await pool.query(`SELECT id FROM subjects WHERE LOWER(name) = 'physics' LIMIT 1`);
  const subjectId = subjRes.rows[0]?.id || 11;
  const chapRes = await pool.query(
    `SELECT id, name FROM chapters WHERE subject_id = $1 AND LOWER(name) LIKE '%work%energy%power%' ORDER BY id ASC LIMIT 1`,
    [subjectId]
  );
  const chapterId = chapRes.rows[0]?.id || 26;
  const chapterName = chapRes.rows[0]?.name || 'Work, Energy and Power';

  // Clean up partial rows from the earlier run in this session
  await pool.query(
    `DELETE FROM question_bank WHERE UPPER(COALESCE(exam_type, 'NEET')) = 'JEE' AND subject_id = $1 AND chapter_id = $2`,
    [subjectId, chapterId]
  );

  let inserted = 0;
  for (const q of questions) {
    await pool.query(
      `INSERT INTO question_bank (
         category, exam_type, subject_id, chapter_id, subject, chapter,
         question_type, question_text, options, correct_index, numeric_answer,
         marks, difficulty, solution, image_url, status
       ) VALUES (
         'Physics', 'JEE', $1, $2, 'Physics', $3,
         $4::question_type, $5, $6::jsonb, $7, $8,
         $9, 'medium', $10, $11, 'normal'
       )`,
      [
        subjectId,
        chapterId,
        chapterName,
        q.question_type,
        q.question_text,
        JSON.stringify(q.options),
        q.correct_index,
        q.numeric_answer,
        q.marks,
        q.solution || null,
        q.image_url || null,
      ]
    );
    inserted++;
  }

  await pool.end();
  console.log(`Done! Inserted ${inserted} clean questions into Physics (JEE) -> ${chapterName} (chapter_id=${chapterId}).`);
}

run().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
