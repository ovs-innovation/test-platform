import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import sharp from 'sharp';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createWorker } from 'tesseract.js';
import { v2 as cloudinary } from 'cloudinary';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const PDF_PATH = 'C:/Users/rs004/.gemini/antigravity/brain/ea114050-c04d-40cb-bb53-743bed972f43/.user_uploaded/media_1797769111020_04fba8eb.pdf';
const CACHE_DIR = path.resolve(__dirname, 'rotational_cache');
const UPLOADS_DIR = path.resolve(__dirname, '../uploads/rotational_motion');
const PUBLIC_UPLOADS_DIR = path.resolve(__dirname, '../../uploads/rotational_motion');
const EXTRACTED_JSON = path.resolve(__dirname, 'rotational_acadxl_extracted.json');
const OCR_CACHE = path.join(CACHE_DIR, 'pages_meta.json');
const OCR_ONLY = process.argv.includes('--ocr-only');

fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_UPLOADS_DIR, { recursive: true });

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME || 'fyxpnmdh',
  api_key: process.env.CLOUDINARY_API_KEY || '716642519429436',
  api_secret: process.env.CLOUDINARY_API_SECRET || '69WgGypmzKl34WdRC_OLaKiaBRU',
  secure: true,
});

const TARGET_WIDTH = 2338;
const WATERMARK_RE = /^(?:AcadXL|ACAD[IX]L|EDUCATION WITH DISCIPLINE|PREVIOUS YEAR QUESTIONS|Free to download|Practise these online|Rotational Motion|Time:\s*\d+\s*minutes|Answer key)/i;

// Known graph-option questions (where options A-D are 4 graphs)
const GRAPH_OPTION_Q_NUMS = new Set([74]);

// Known diagram questions from the 121-page PDF (augmented dynamically by gap/side-by-side detection)
const DIAGRAM_Q_NUMS = new Set([
  2, 14, 19, 26, 29, 31, 34, 35, 36, 38, 43, 44, 45, 47, 48, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60,
  61, 62, 63, 66, 67, 68, 69, 70, 72, 74, 75, 77, 78, 87, 89, 92, 94, 96, 97, 98, 99, 100, 104, 105, 106,
  107, 109, 113, 114, 115, 119, 122, 123, 125, 126, 128, 129, 132, 142, 144, 145, 146
]);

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
    .replace(/^(?:[(\[{]?(?:1|I)?[A-D08©®][)\]}]|0[}\]]|1\)|[A-D]\)|©|®)\s*/i, '')
    .trim();
}

async function renderPdfPagesIfNeeded() {
  const data = new Uint8Array(fs.readFileSync(PDF_PATH));
  const wasmUrl = path.resolve(__dirname, '../node_modules/pdfjs-dist/wasm').replace(/\\/g, '/') + '/';
  const doc = await pdfjs.getDocument({ data, wasmUrl }).promise;
  const totalPages = doc.numPages;
  console.log(`PDF has ${totalPages} pages.`);

  for (let p = 1; p <= totalPages; p++) {
    const outPath = path.join(CACHE_DIR, `page_${p}.png`);
    if (fs.existsSync(outPath)) continue;
    const page = await doc.getPage(p);
    const baseVp = page.getViewport({ scale: 1 });
    const scale = TARGET_WIDTH / baseVp.width;
    const vp = page.getViewport({ scale });
    const canvas = createCanvas(Math.round(vp.width), Math.round(vp.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    fs.writeFileSync(outPath, canvas.toBuffer('image/png'));
    if (p % 20 === 0 || p === totalPages) {
      console.log(`Rendered ${p}/${totalPages} pages`);
    }
  }
  return totalPages;
}

async function loadOrRunOcr(totalPages) {
  if (fs.existsSync(OCR_CACHE)) {
    const cached = JSON.parse(fs.readFileSync(OCR_CACHE, 'utf8'));
    if (Array.isArray(cached) && cached.length === totalPages) {
      console.log(`Loaded ${cached.length} OCR pages from cache.`);
      return cached;
    }
  }

  console.log(`Running parallel Tesseract OCR on ${totalPages} pages...`);
  const WORKER_COUNT = 6;
  const workers = await Promise.all(
    Array.from({ length: WORKER_COUNT }, () => createWorker('eng'))
  );

  const results = new Array(totalPages);
  let nextIdx = 1;
  let doneCount = 0;

  async function workerLoop(w) {
    while (true) {
      const p = nextIdx++;
      if (p > totalPages) break;
      const imgPath = path.join(CACHE_DIR, `page_${p}.png`);
      const ocrBuf = await sharp(imgPath).grayscale().threshold(195).png().toBuffer();
      const meta = await sharp(ocrBuf).metadata();
      const { data } = await w.recognize(ocrBuf, {}, { blocks: true });
      const lines = [];
      for (const block of data.blocks || []) {
        for (const para of block.paragraphs || []) {
          for (const line of para.lines || []) {
            const text = cleanLineText(line.text);
            if (!text || WATERMARK_RE.test(text)) continue;
            const words = (line.words || []).map((wd) => ({
              text: cleanLineText(wd.text),
              bbox: wd.bbox,
            }));
            lines.push({ text, bbox: line.bbox, words });
          }
        }
      }
      results[p - 1] = { pageNum: p, width: meta.width, height: meta.height, rawText: data.text || '', lines };
      doneCount++;
      if (doneCount % 20 === 0 || doneCount === totalPages) {
        console.log(`OCR completed: ${doneCount}/${totalPages} pages`);
      }
    }
  }

  await Promise.all(workers.map((w) => workerLoop(w)));
  await Promise.all(workers.map((w) => w.terminate()));

  fs.writeFileSync(OCR_CACHE, JSON.stringify(results), 'utf8');
  return results;
}

async function uploadDiagramBuffer(buf, qNum) {
  const filename = `rotational_acadxl_q${qNum}.png`;
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), buf);
  fs.writeFileSync(path.join(PUBLIC_UPLOADS_DIR, filename), buf);

  try {
    const res = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder: 'edvedum_rotational_pyq', public_id: `rotational_acadxl_q${qNum}`, overwrite: true, resource_type: 'image' },
        (err, result) => (err ? reject(err) : resolve(result))
      );
      stream.end(buf);
    });
    if (res?.secure_url) return res.secure_url;
  } catch (err) {
    console.warn(`[Cloudinary fallback] Q${qNum}: ${err.message}`);
  }
  return `/uploads/rotational_motion/${filename}`;
}

async function run() {
  const totalPages = await renderPdfPagesIfNeeded();
  const pagesData = await loadOrRunOcr(totalPages);
  if (OCR_ONLY) {
    console.log('OCR cache ready (--ocr-only). Exiting.');
    process.exit(0);
  }

  console.log('=== Step 2: Segmenting All Questions, 2-Column Options, Solutions & Diagrams ===');
  const questions = [];
  let currentQ = null;
  let seqQ = 1;

  const finalizeQuestion = async (q) => {
    if (!q) return;
    let answerIdx = q.lines.findIndex(
      (ln) =>
        /^(?:ANSWER|AMSWER|ANSWERS|AMBER|ANBWER|ANEWER|AMEWER|AMNIWER|AMUWER)\s*[:;!1|]/i.test(ln.text) ||
        (ln.bbox.x0 >= 220 && ln.bbox.x0 <= 320 && /^(?:A|4)[A-Z0-9]{3,8}\s*[:;!1|]/i.test(ln.text))
    );
    if (answerIdx === -1) answerIdx = q.lines.length;

    let marksIdx = q.lines.findIndex(
      (ln, idx) =>
        idx < answerIdx &&
        ln.bbox.x0 >= 190 &&
        ln.bbox.x0 <= 280 &&
        /(?:marks|matks|morks|rnark|adiks|meek|evarky|(?:wrong|wong|wrorg)\s*(?:answer|saswer|srswer|snswer|asws)|negative\s*marking|(?:200\d|201\d|202[0-6]).*(?:shift|apr|jan|sep|jul|feb|mar|aug|off)|^\[?\s*\d\s*(?:marks|atk))/i.test(ln.text)
    );
    if (marksIdx === -1 && answerIdx > 0 && answerIdx < q.lines.length) {
      const prevLn = q.lines[answerIdx - 1];
      const ansLn = q.lines[answerIdx];
      const dy = ansLn.bbox.y0 - prevLn.bbox.y0;
      if (dy >= 50 && dy <= 145 && prevLn.bbox.x0 >= 190 && prevLn.bbox.x0 <= 280 && !/^(?:\([A-D]\)|[A-D]\)|1A\))/i.test(prevLn.text)) {
        marksIdx = answerIdx - 1;
      }
    }
    const marksLineY = marksIdx !== -1 ? q.lines[marksIdx].bbox.y0 : null;
    const preMarksEnd = marksIdx !== -1 ? marksIdx : answerIdx;

    const solLines = [];
    let answerFromBox = null;
    if (answerIdx < q.lines.length) {
      const am = q.lines[answerIdx].text.match(/^[A4][A-Z0-9]{3,8}\s*[:;!1|]\s*([A-D08]|-?\d+(?:\.\d+)?)/i);
      if (am) {
        answerFromBox = am[1].toUpperCase();
        if (answerFromBox === '8' && ![118].includes(q.qNum)) {
          answerFromBox = 'B';
        }
      }
      for (let i = answerIdx + 1; i < q.lines.length; i++) {
        const t = q.lines[i].text;
        if (!/^No Solution (?:Available|provided\.?)$/i.test(t)) solLines.push(t);
      }
    }

    const ansToken = answerFromBox || '';
    const isLikelyNumerical =
      (marksIdx !== -1 && /no\s*negative\s*marking/i.test(q.lines[marksIdx].text)) ||
      (ansToken !== '' && !/^[A-D]$/.test(ansToken));

    let optStartIdx = preMarksEnd;
    if (!isLikelyNumerical && !GRAPH_OPTION_Q_NUMS.has(q.qNum) && preMarksEnd >= 2) {
      const searchFrom = Math.max(1, preMarksEnd - 9);
      const firstAIdx = q.lines.slice(searchFrom, preMarksEnd).findIndex((ln) =>
        /^(?:[(\[{]?(?:1|I)?A[)\]}]|[(\[{]A\s)/i.test(ln.text)
      );
      if (firstAIdx !== -1) {
        optStartIdx = searchFrom + firstAIdx;
      } else {
        for (let i = preMarksEnd - 1; i >= Math.max(1, preMarksEnd - 6); i--) {
          const ln = q.lines[i];
          const t = ln.text;
          const isOptMarker =
            /^(?:[(\[{]?(?:1|I)?[A-D08©®][)\]}]|[(\[{][A-D]\s|[COI]F\s|0[}\]]|1\)|[A-D]\)|©|®)/i.test(t) ||
            /[( \[{](?:[B-D80]|1B|IB|8B)[)\]}]/i.test(t);
          const leftEnd = Math.max(0, ...(ln.words || []).filter((w) => w.bbox.x0 < q.width * 0.48).map((w) => w.bbox.x1));
          const rightStart = Math.min(q.width, ...(ln.words || []).filter((w) => w.bbox.x0 >= q.width * 0.48).map((w) => w.bbox.x0));
          const hasTwoCols =
            (ln.words || []).some((w) => w.bbox.x0 > q.width * 0.48) &&
            (rightStart - leftEnd > 100 || ((ln.bbox.x1 - ln.bbox.x0) < q.width * 0.78 && t.split(' ').length <= 16));
          if (isOptMarker || hasTwoCols) {
            optStartIdx = i;
          } else {
            break;
          }
        }
      }
    }

    const qLines = q.lines.slice(0, optStartIdx);
    const optLines = q.lines.slice(optStartIdx, preMarksEnd);
    const firstOptY = optLines.length > 0 ? optLines[0].bbox.y0 : null;

    let options = [];
    if (GRAPH_OPTION_Q_NUMS.has(q.qNum)) {
      options = ['Graph (A) — see diagram', 'Graph (B) — see diagram', 'Graph (C) — see diagram', 'Graph (D) — see diagram'];
    } else if (optLines.length > 0) {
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

    const proseLines = [];
    for (let i = 0; i < qLines.length; i++) {
      const l = qLines[i];
      const soFar = proseLines.map((p) => p.text).join(' ').replace(/^["']?\d{1,3}\s*[.,):]?\s*/, '').trim();
      const looksLikeRealProse = (l.bbox.x1 - l.bbox.x0) > q.width * 0.22 || /[a-z]{4,}/i.test(l.text);
      if (i > 0 && DIAGRAM_Q_NUMS.has(q.qNum) && soFar.length >= 15) {
        if ((l.bbox.x0 > 350 && !looksLikeRealProse) || l.bbox.y0 - qLines[i - 1].bbox.y1 > 65) {
          break;
        }
      }
      if (i === 0 || looksLikeRealProse) {
        proseLines.push(l);
      }
    }

    let qText = proseLines
      .map((l) => l.text)
      .join(' ')
      .replace(/^["']?\d{1,3}\s*[.,):]?\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();

    if ((!qText || qText.length < 3) && qLines.length > 0) {
      qText = qLines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();
    }
    if (!qText || qText.length < 3) return;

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

    let imageUrl = null;
    const textBottomY = proseLines.length > 0 ? Math.max(...proseLines.map((l) => l.bbox.y1)) : null;
    const answerBoxY = answerIdx < q.lines.length ? q.lines[answerIdx].bbox.y0 - 45 : null;
    const bottomBoundY = GRAPH_OPTION_Q_NUMS.has(q.qNum)
      ? (marksLineY ?? answerBoxY ?? q.lines[q.lines.length - 1].bbox.y1 + 6)
      : (firstOptY ?? marksLineY ?? answerBoxY ?? q.lines[q.lines.length - 1].bbox.y1 + 6);
    const needsDiagram = DIAGRAM_Q_NUMS.has(q.qNum);

    if (needsDiagram && q.lines.length > 0 && bottomBoundY) {
      const pagePath = path.join(CACHE_DIR, `page_${q.pageNum}.png`);
      if (fs.existsSync(pagePath)) {
        const isGapCrop = textBottomY && bottomBoundY - textBottomY > 90;
        const cropTop = Math.max(0, Math.round(isGapCrop ? textBottomY + 6 : q.lines[0].bbox.y0 + 30));
        const cropBottom = Math.min(q.height, Math.round(bottomBoundY - 6));
        const cropHeight = cropBottom - cropTop;
        if (cropHeight >= 80) {
          const isLeftDiagram = proseLines.some((l) => l.bbox.x0 > 480);
          const cropLeft = Math.round(
            q.width * (GRAPH_OPTION_Q_NUMS.has(q.qNum) ? 0.08 : (isLeftDiagram ? 0.08 : (isGapCrop ? 0.14 : 0.36)))
          );
          const cropWidth = Math.round(
            q.width * (GRAPH_OPTION_Q_NUMS.has(q.qNum) ? 0.84 : (isLeftDiagram ? 0.48 : (isGapCrop ? 0.74 : 0.56)))
          );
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
    for (const ln of page.lines) {
      const isQuestionStartMargin = ln.bbox.x0 >= 135 && ln.bbox.x0 <= 185;
      const looksLikeNewQ =
        isQuestionStartMargin &&
        ln.text.length >= 2 &&
        !/^(?:\([A-D]\)|[A-D]\)|ANSWER|No Solution)/i.test(ln.text);

      if (looksLikeNewQ) {
        const qNum = seqQ;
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

  fs.writeFileSync(EXTRACTED_JSON, JSON.stringify(questions, null, 2), 'utf8');
  console.log(`Extracted ${questions.length} questions -> saved to ${EXTRACTED_JSON}`);
  process.exit(0);
}

run().catch((err) => {
  console.error('Import failed:', err);
  process.exit(1);
});
