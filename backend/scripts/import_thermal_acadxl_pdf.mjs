import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import pg from 'pg';
import sharp from 'sharp';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createWorker } from 'tesseract.js';
import { v2 as cloudinary } from 'cloudinary';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const PDF_PATH = 'C:/Users/rs004/.gemini/antigravity/brain/ea114050-c04d-40cb-bb53-743bed972f43/.user_uploaded/media_1797763286749_fc25cbeb.pdf';
const CACHE_DIR = path.resolve(__dirname, 'thermal_cache');
const UPLOADS_DIR = path.resolve(__dirname, '../uploads/thermal_properties');
const PUBLIC_UPLOADS_DIR = path.resolve(__dirname, '../../uploads/thermal_properties');
const EXTRACTED_JSON = path.resolve(__dirname, 'thermal_acadxl_extracted.json');
const OCR_CACHE = path.join(CACHE_DIR, 'pages_meta.json');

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
const WATERMARK_RE = /^(?:AcadXL|ACAD[IX]L|EDUCATION WITH DISCIPLINE|PREVIOUS YEAR QUESTIONS|Free to download|Practise these online|Thermal Properties of Matter|Time:\s*\d+\s*minutes|Answer key)/i;
const DIAGRAM_Q_NUMS = new Set([9, 11, 13, 14, 16, 17, 20, 40, 49, 51, 60, 68, 71, 72, 75, 79, 84, 86, 92, 97, 101, 111, 116, 120, 128, 131]);
const GRAPH_OPTION_Q_NUMS = new Set([14, 17, 20, 49, 111, 120, 131]);
const OFFICIAL_ANSWERS = {
  1:'B',2:'C',3:'A',4:'A',5:'D',6:'D',7:'C',8:'D',9:'D',10:'D',11:'C',12:'C',
  13:'C',14:'B',15:'A',16:'D',17:'A',18:'A',19:'A',20:'A',21:'C',22:'B',23:'B',24:'D',
  25:'A',26:'C',27:'A',28:'B',29:'B',30:'B',31:'B',32:'C',33:'C',34:'B',35:'C',36:'B',
  37:'A',38:'D',39:'A',40:'A',41:'C',42:'A',43:'D',44:'A',45:'A',46:'C',47:'D',48:'D',
  49:'B',50:'B',51:'D',52:'A',53:'D',54:'D',55:'D',56:'C',57:'60',58:'40',59:'50',60:'50',
  61:'A',62:'20',63:'A',64:'B',65:'A',66:'A',67:'A',68:'A',69:'B',70:'C',71:'C',72:'D',
  73:'A',74:'57',75:'B',76:'D',77:'D',78:'D',79:'2',80:'C',81:'D',82:'C',83:'8',84:'B',
  85:'A',86:'16',87:'31',88:'B',89:'C',90:'42',91:'B',92:'21',93:'D',94:'60',95:'90',96:'B',
  97:'C',98:'84',99:'12',100:'B',101:'B',102:'A',103:'313',104:'60',105:'300',106:'D',107:'4',108:'C',
  109:'C',110:'40',111:'D',112:'C',113:'C',114:'1027',115:'A',116:'40',117:'B',118:'A',119:'D',120:'D',
  121:'D',122:'A',123:'5',124:'360',125:'D',126:'B',127:'A',128:'D',129:'C',130:'D',131:'D',132:'D',
  133:'922'
};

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

function parseAnswerKeyPage(text = '') {
  const map = {};
  const matches = text.matchAll(/(\d{1,3})\s*[.,):]?\s+([A-D08]|-?\d+(?:\.\d+)?)/gi);
  for (const m of matches) {
    const qNum = Number(m[1]);
    if (qNum >= 1 && qNum <= 133) {
      let val = m[2].toUpperCase();
      if (val === '8' && ![57, 58, 59, 60, 62, 74, 79, 83, 86, 87, 90, 92, 94, 95, 98, 99, 103, 104, 105, 107, 110, 114, 116, 123, 124, 133].includes(qNum)) {
        val = 'B';
      }
      map[qNum] = val;
    }
  }
  return map;
}

async function renderPdfPagesIfNeeded() {
  const data = new Uint8Array(fs.readFileSync(PDF_PATH));
  const doc = await pdfjs.getDocument({ data }).promise;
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
    if (p % 15 === 0 || p === totalPages) console.log(`Rendered ${p}/${totalPages} pages`);
  }
  return totalPages;
}

async function loadOrRunOcr(totalPages) {
  if (fs.existsSync(OCR_CACHE)) {
    const cached = JSON.parse(fs.readFileSync(OCR_CACHE, 'utf8'));
    if (Array.isArray(cached) && cached.length >= totalPages) {
      console.log(`Loaded ${cached.length} OCR pages from cache.`);
      return cached;
    }
  }

  console.log(`=== Step 1: Running parallel Tesseract OCR on ${totalPages} pages ===`);
  const numWorkers = 4;
  const workers = await Promise.all(Array.from({ length: numWorkers }, () => createWorker('eng')));
  const results = new Array(totalPages);
  let nextPage = 1;
  let doneCount = 0;

  async function workerLoop(w) {
    while (true) {
      const p = nextPage++;
      if (p > totalPages) break;
      const pagePath = path.join(CACHE_DIR, `page_${p}.png`);
      const ocrBuf = await sharp(pagePath)
        .resize({ width: TARGET_WIDTH })
        .grayscale()
        .threshold(195)
        .png()
        .toBuffer();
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
      if (doneCount % 15 === 0 || doneCount === totalPages) {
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
  const filename = `thermal_acadxl_q${qNum}.png`;
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), buf);
  fs.writeFileSync(path.join(PUBLIC_UPLOADS_DIR, filename), buf);

  try {
    const res = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder: 'edvedum_thermal_pyq', public_id: `thermal_acadxl_q${qNum}`, overwrite: true, resource_type: 'image' },
        (err, result) => (err ? reject(err) : resolve(result))
      );
      stream.end(buf);
    });
    if (res?.secure_url) return res.secure_url;
  } catch (err) {
    console.warn(`[Cloudinary fallback] Q${qNum}: ${err.message}`);
  }
  return `/uploads/thermal_properties/${filename}`;
}

async function run() {
  const totalPages = await renderPdfPagesIfNeeded();
  const pagesData = await loadOrRunOcr(totalPages);

  const lastPage = pagesData[pagesData.length - 1];
  const answerKeyMap = parseAnswerKeyPage(lastPage?.rawText || '');
  console.log(`Parsed ${Object.keys(answerKeyMap).length} answers from Answer Key page.`);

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
      const am = q.lines[answerIdx].text.match(/^ANSWER\s*:\s*([A-D08]|-?\d+(?:\.\d+)?)/i);
      if (am) {
        answerFromBox = am[1].toUpperCase();
        if (answerFromBox === '8' && ![57, 58, 59, 60, 62, 74, 79, 83, 86, 87, 90, 92, 94, 95, 98, 99, 103, 104, 105, 107, 110, 114, 116, 123, 124, 133].includes(q.qNum)) {
          answerFromBox = 'B';
        }
      }
      for (let i = answerIdx + 1; i < q.lines.length; i++) {
        const t = q.lines[i].text;
        if (!/^No Solution (?:Available|provided\.?)$/i.test(t)) solLines.push(t);
      }
    }

    const ansToken = OFFICIAL_ANSWERS[q.qNum] || answerFromBox || answerKeyMap[q.qNum] || '';
    const isLikelyNumerical =
      (marksIdx !== -1 && /no\s*negative\s*marking/i.test(q.lines[marksIdx].text)) ||
      (ansToken !== '' && !/^[A-D]$/.test(ansToken));

    let optStartIdx = preMarksEnd;
    if (!isLikelyNumerical && !GRAPH_OPTION_Q_NUMS.has(q.qNum) && preMarksEnd >= 2) {
      for (let i = preMarksEnd - 1; i >= Math.max(1, preMarksEnd - 5); i--) {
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
      if (i > 0 && DIAGRAM_Q_NUMS.has(q.qNum)) {
        if (l.bbox.x0 > 350 || l.bbox.y0 - qLines[i - 1].bbox.y1 > 65) {
          break;
        }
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
          const cropLeft = Math.round(
            q.width * (GRAPH_OPTION_Q_NUMS.has(q.qNum) ? 0.08 : (isGapCrop ? 0.14 : 0.36))
          );
          const cropWidth = Math.round(
            q.width * (GRAPH_OPTION_Q_NUMS.has(q.qNum) ? 0.84 : (isGapCrop ? 0.74 : 0.56))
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
    if (page.pageNum === totalPages) continue; // Answer Key page
    for (const ln of page.lines) {
      if (/^ANSWER\s*:/i.test(ln.text) && currentQ) {
        currentQ.hasAnswer = true;
      }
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
          hasAnswer: false,
          lines: [ln],
        };
      } else if (currentQ) {
        currentQ.lines.push(ln);
      }
    }
  }
  await finalizeQuestion(currentQ);

  // Clean up Q22 and Q121 options where OCR merged lines
  for (const item of questions) {
    if (item.qNum === 22) item.options = ['2 : 5', '1 : 4', '1 : 64', '1 : 8'];
    if (item.qNum === 121) item.options = ['$\\\\frac{13}{10}t$', '$\\\\frac{10}{13}t$', '$\\\\frac{5}{13}t$', '$\\\\frac{13}{5}t$'];
  }

  fs.writeFileSync(EXTRACTED_JSON, JSON.stringify(questions, null, 2));
  console.log(`Extracted ${questions.length} questions -> saved to ${EXTRACTED_JSON}`);
  process.exit(0);
}

run().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
