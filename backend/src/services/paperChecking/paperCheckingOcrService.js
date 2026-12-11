import fs from 'fs';
import pdfParse from 'pdf-parse';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { GoogleGenAI } from '@google/genai';

async function extractPdfTextRobust(buffer) {
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) return '';
  try {
    const parsed = await pdfParse(buffer);
    if (parsed?.text && parsed.text.trim()) return parsed.text;
  } catch {
    // Fall through to pdfjs-dist parser
  }
  try {
    const uint8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const doc = await pdfjs.getDocument({ data: uint8, disableFontFace: true, verbosity: 0 }).promise;
    const pagesText = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const rowBuckets = [];
      for (const it of tc.items || []) {
        const str = String(it?.str || '');
        if (!str.trim()) continue;
        const y = Number(it?.transform?.[5] ?? 0);
        const x = Number(it?.transform?.[4] ?? 0);
        let bucket = rowBuckets.find((b) => Math.abs(b.y - y) <= 3.5);
        if (!bucket) {
          bucket = { y, items: [] };
          rowBuckets.push(bucket);
        }
        bucket.items.push({ x, str });
      }
      rowBuckets.sort((a, b) => b.y - a.y);
      const pageLines = rowBuckets.map((b) =>
        b.items
          .sort((a, c) => a.x - c.x)
          .map((it) => it.str.trim())
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
      );
      pagesText.push(pageLines.join('\n'));
    }
    return pagesText.join('\n');
  } catch {
    return '';
  }
}
import { AI_CONFIG, getGeminiApiKey } from '../ai/aiConfig.js';
import { cleanAndExtractJson } from '../ai/aiResponseValidator.js';
import { inferQuestionMarksByNumber, parseInstitutionPdf } from '../../utils/institutionPdfParser.js';

function getGeminiClient() {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey });
}

function toFiniteNum(val) {
  if (val === undefined || val === null || val === '') return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

const GEMINI_OCR_MODELS = [
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
];

async function generateWithGeminiFallback(client, { contents, config, timeoutMs = 25000 }) {
  const candidateModels = [...GEMINI_OCR_MODELS];

  let lastErr = null;
  for (const model of candidateModels) {
    try {
      return await Promise.race([
        client.models.generateContent({ model, contents, config }),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`Gemini timeout (${timeoutMs}ms) on ${model}`)), timeoutMs)),
      ]);
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || '');
      const isRetryableModelErr =
        msg.includes('404') ||
        msg.includes('NOT_FOUND') ||
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('high demand') ||
        msg.includes('timeout') ||
        msg.includes('not found');
      if (!isRetryableModelErr) {
        throw err;
      }
    }
  }
  throw lastErr || new Error('All Gemini models failed');
}

function normalizeQuestionNumber(raw) {
  if (raw === null || raw === undefined) return '';
  const str = String(raw).trim();
  const match = str.match(/(\d+[a-zA-Z]?)/);
  return match ? match[1] : str;
}

export function classifyOcrStatus(confidence, isIllegible = false) {
  if (isIllegible) return 'illegible';
  const c = Number(confidence ?? 0);
  if (c >= 0.85) return 'high';
  if (c >= 0.65) return 'medium';
  if (c > 0) return 'low';
  return 'illegible';
}

/**
 * Parses an optional uploaded Official Answer Key / Marking Scheme file (JSON, CSV, TXT, or PDF).
 * Returns a map keyed by normalized question_number:
 * { [qNum]: { correct_answer, max_marks, negative_marks, tolerance, allowed_units, unit_rule, allow_partial_marks, rubric_points, step_breakdown, question_type } }
 */
export async function parseOfficialAnswerKeyFile(buffer, filename = '') {
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { entries: {}, count: 0 };
  }

  const lower = String(filename || '').toLowerCase();
  let text = '';

  if (lower.endsWith('.pdf')) {
    text = await extractPdfTextRobust(buffer);
  } else {
    text = buffer.toString('utf-8');
  }

  const entries = {};

  // 1. Try JSON structured marking scheme
  if (lower.endsWith('.json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
    try {
      const json = JSON.parse(text);
      const list = Array.isArray(json) ? json : Array.isArray(json.questions) ? json.questions : Object.entries(json).map(([q, val]) => ({ question_number: q, ...(typeof val === 'object' && val !== null ? val : { correct_answer: val }) }));
      for (const item of list) {
        const qNum = normalizeQuestionNumber(item.question_number ?? item.q_no ?? item.q ?? item.number);
        if (!qNum) continue;
        entries[qNum] = {
          question_type: item.question_type || item.type || undefined,
          correct_answer: item.correct_answer ?? item.answer ?? null,
          max_marks: toFiniteNum(item.max_marks),
          negative_marks: toFiniteNum(item.negative_marks),
          tolerance: toFiniteNum(item.tolerance),
          allowed_units: Array.isArray(item.allowed_units) ? item.allowed_units : undefined,
          unit_rule: item.unit_rule || undefined,
          allow_partial_marks: typeof item.allow_partial_marks === 'boolean' ? item.allow_partial_marks : undefined,
          rubric_points: Array.isArray(item.rubric_points) ? item.rubric_points : undefined,
          step_breakdown: item.step_breakdown && typeof item.step_breakdown === 'object' ? item.step_breakdown : undefined,
        };
      }
      return { entries, count: Object.keys(entries).length };
    } catch {
      // Fall through to text parser
    }
  }

  // 2. CSV / Text line parser (with multi-line continuation for narrative PDF keys)
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let lastKeyQ = null;
  for (const line of lines) {
    if (/^(?:Section|Part|Note|CBSE|Use:|PHYSICS\s*[—\-]|ANSWER\s+KEY)\b/i.test(line)) {
      lastKeyQ = null;
      continue;
    }

    // CSV check: q_no, answer, marks?, neg?
    if (/^\d+[a-zA-Z]?\s*,/.test(line) && !line.toLowerCase().startsWith('question')) {
      const cols = line.split(',').map((c) => c.trim().replace(/^["']|["']$/g, ''));
      const qNum = normalizeQuestionNumber(cols[0]);
      if (qNum && cols[1] !== undefined) {
        entries[qNum] = {
          correct_answer: cols[1],
          max_marks: toFiniteNum(cols[2]),
          negative_marks: toFiniteNum(cols[3]),
          tolerance: toFiniteNum(cols[4]),
        };
        lastKeyQ = qNum;
        continue;
      }
    }

    const qMatch = line.match(/^(?:Q\.?\s*)?(\d+[a-zA-Z]?)\s*[:.)\-]\s*(.+)$/i);
    if (qMatch) {
      const qNum = normalizeQuestionNumber(qMatch[1]);
      const rest = qMatch[2].trim();
      const marksMatch = rest.match(/\[(?:marks?|max)\s*[:=]\s*([\d.]+)(?:\s*,\s*neg\s*[:=]\s*([\d.]+))?\]/i);
      const tolMatch = rest.match(/\[(?:tol|tolerance)\s*[:=]\s*([\d.]+)\]/i);
      const cleanedAns = rest
        .replace(/\[(?:marks?|max|tol|tolerance)[^\]]*\]/gi, '')
        .trim();

      entries[qNum] = {
        correct_answer: cleanedAns || null,
        max_marks: marksMatch ? toFiniteNum(marksMatch[1]) : undefined,
        negative_marks: marksMatch && marksMatch[2] ? toFiniteNum(marksMatch[2]) : undefined,
        tolerance: tolMatch ? toFiniteNum(tolMatch[1]) : undefined,
      };
      lastKeyQ = qNum;
    } else if (lastKeyQ && entries[lastKeyQ]) {
      entries[lastKeyQ].correct_answer = entries[lastKeyQ].correct_answer
        ? `${entries[lastKeyQ].correct_answer} ${line}`.trim()
        : line;
    }
  }

  // 3. For PDF answer keys, enrich with Gemini structured extraction when available
  if (lower.endsWith('.pdf')) {
    const client = getGeminiClient();
    if (client) {
      try {
        const akInstruction = `Extract the official answer key and marking scheme from this document.
DO NOT invent any marks, tolerance, or answers not stated in the key.
Return STRICT JSON array of objects:
[
  {
    "question_number": "1",
    "question_type": "mcq | numerical | short_answer | long_answer | multi_step",
    "correct_answer": "option letter (A/B/C/D) for MCQ, numeric answer + unit for numerical, or full concise model answer",
    "max_marks": number or null,
    "negative_marks": number or 0,
    "tolerance": number or null,
    "allowed_units": ["string"],
    "rubric_points": [{"id": "p1", "description": "key point", "max_marks": number}]
  }
]`;
        const parts = text.trim().length > 20
          ? [{ text: `${akInstruction}\n\nAnswer Key Text:\n${text.slice(0, 28000)}` }]
          : [
              { text: akInstruction },
              { inlineData: { mimeType: 'application/pdf', data: buffer.toString('base64') } },
            ];
        const response = await generateWithGeminiFallback(client, {
          contents: [{ role: 'user', parts }],
          config: { temperature: 0.1, responseMimeType: 'application/json' },
        });
        const textOut = response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const parsed = cleanAndExtractJson(textOut);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const qNum = normalizeQuestionNumber(item.question_number ?? item.q_no);
            if (!qNum) continue;
            const prev = entries[qNum] || {};
            entries[qNum] = {
              question_type: item.question_type || prev.question_type || undefined,
              correct_answer: item.correct_answer ?? prev.correct_answer ?? null,
              max_marks: toFiniteNum(item.max_marks) ?? prev.max_marks,
              negative_marks: toFiniteNum(item.negative_marks) ?? prev.negative_marks,
              tolerance: toFiniteNum(item.tolerance) ?? prev.tolerance,
              allowed_units: Array.isArray(item.allowed_units) ? item.allowed_units : prev.allowed_units,
              rubric_points: Array.isArray(item.rubric_points) ? item.rubric_points : prev.rubric_points,
            };
          }
        }
      } catch (akErr) {
        console.warn('[PaperCheckingOCR] PDF official key structured parse fallback:', akErr.message);
      }
    }
  }

  return { entries, count: Object.keys(entries).length };
}

/**
 * Extracts questions from uploaded Question Paper PDF using existing zero-AI pdf parser
 * enriched cleanly with Gemini (only if configured and needed for mixed/subjective papers).
 */
export async function extractQuestionsFromPaperPdf(pdfBuffer, options = {}) {
  const { examName = '', subject = '', officialKeyEntries = {}, useAi = true } = options;

  const rawText = await extractPdfTextRobust(pdfBuffer);
  const marksByQuestion = inferQuestionMarksByNumber(rawText);

  // First try zero-AI parser for structured MCQ extraction
  const zeroAi = await parseInstitutionPdf(pdfBuffer).catch(() => ({ questions: [], answerKey: {}, rawText }));
  const embeddedKeyEntries = {};
  if (zeroAi?.answerKey) {
    for (const [qIdx, ansIdx] of Object.entries(zeroAi.answerKey)) {
      const letter = ['A', 'B', 'C', 'D'][Number(ansIdx)] || String(ansIdx);
      embeddedKeyEntries[String(qIdx)] = { correct_answer: letter };
    }
  }

  let extractedQuestions = [];

  // Try Gemini extraction for both text PDFs AND scanned/image-only PDFs (via inline PDF Vision)
  const client = useAi ? getGeminiClient() : null;
  const hasText = rawText.trim().length > 20;
  const hasBinaryPdf = Buffer.isBuffer(pdfBuffer) && pdfBuffer.length > 0;
  if (client && (hasText || hasBinaryPdf)) {
    try {
      const baseInstruction = `Extract every question cleanly from this exam question paper (${examName} - ${subject}).
DO NOT invent questions, marks, or answers that are not explicitly written in the paper.
Read section instructions as well as marks printed beside individual questions. If a section says each question carries a specific number of marks, apply that number to every question in that section. Return null only when neither the question nor its section specifies marks.
Return STRICT JSON array of objects with fields:
[
  {
    "question_number": "1",
    "question_type": "mcq | numerical | short_answer | long_answer | multi_step",
    "question_text": "exact question text",
    "options": ["option A", "option B", "option C", "option D"],
    "max_marks": number (only if stated on paper, else null),
    "negative_marks": number (only if stated on paper, else 0),
    "unit_mentioned": "string or null"
  }
]`;
      const parts = hasText
        ? [{ text: `${baseInstruction}\n\nQuestion Paper Text:\n${rawText.slice(0, 28000)}` }]
        : [
            { text: `${baseInstruction}\n\nExtract directly from the attached scanned question paper PDF.` },
            { inlineData: { mimeType: 'application/pdf', data: pdfBuffer.toString('base64') } },
          ];

      const response = await generateWithGeminiFallback(client, {
        contents: [{ role: 'user', parts }],
        config: { temperature: 0.1, responseMimeType: 'application/json' },
        timeoutMs: 60000,
      });

      const textOut = response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const parsed = cleanAndExtractJson(textOut);
      if (Array.isArray(parsed) && parsed.length > 0) {
        extractedQuestions = parsed.map((q, idx) => ({
          question_number: normalizeQuestionNumber(q.question_number) || String(idx + 1),
          question_order: idx + 1,
          question_type: ['mcq', 'numerical', 'short_answer', 'long_answer', 'multi_step'].includes(q.question_type)
            ? q.question_type
            : (Array.isArray(q.options) && q.options.length >= 2 ? 'mcq' : 'short_answer'),
          question_text: String(q.question_text || '').trim(),
          options: Array.isArray(q.options) ? q.options : [],
          max_marks: marksByQuestion.get(normalizeQuestionNumber(q.question_number) || String(idx + 1)) || toFiniteNum(q.max_marks) || 0,
          negative_marks: toFiniteNum(q.negative_marks) ?? 0,
        }));
      }
    } catch (aiErr) {
      console.warn('[PaperCheckingOCR] Gemini PDF question parse fallback:', aiErr.message);
    }
  }

  // Fallback to zero-AI extracted MCQs or regex question blocks
  if (extractedQuestions.length === 0 && zeroAi?.questions?.length > 0) {
    extractedQuestions = zeroAi.questions.map((q, idx) => ({
      question_number: String(idx + 1),
      question_order: idx + 1,
      question_type: Array.isArray(q.options) && q.options.length >= 2 ? 'mcq' : 'short_answer',
      question_text: q.question_text || '',
      options: q.options || [],
      max_marks: marksByQuestion.get(String(q.question_number || idx + 1)) ?? 0,
      negative_marks: Number(q.negative_marks || 0),
    }));
  }

  if (extractedQuestions.length === 0 && rawText.trim().length > 0) {
    extractedQuestions = parseFallbackQuestionsFromText(rawText, marksByQuestion);
  }

  // Merge official uploaded key entries (preferred) or embedded PDF key
  const merged = extractedQuestions.map((q) => {
    const keyOverride = officialKeyEntries[q.question_number] || embeddedKeyEntries[q.question_number] || null;
    const isOfficial = Boolean(officialKeyEntries[q.question_number]);
    const detectedMarks = marksByQuestion.get(String(q.question_number)) || 0;
    const hasKey = Boolean(
      keyOverride &&
      (keyOverride.correct_answer !== null && keyOverride.correct_answer !== undefined ||
        (Array.isArray(keyOverride.rubric_points) && keyOverride.rubric_points.length > 0) ||
        keyOverride.step_breakdown)
    );

    return {
      ...q,
      question_type: keyOverride?.question_type || q.question_type,
      max_marks: keyOverride?.max_marks ?? (detectedMarks || q.max_marks || 0),
      negative_marks: keyOverride?.negative_marks ?? q.negative_marks ?? 0,
      correct_answer: keyOverride?.correct_answer ?? null,
      tolerance: keyOverride?.tolerance ?? null,
      allowed_units: keyOverride?.allowed_units ?? [],
      unit_rule: keyOverride?.unit_rule ?? null,
      allow_partial_marks: keyOverride?.allow_partial_marks ?? false,
      rubric_points: keyOverride?.rubric_points ?? [],
      step_breakdown: keyOverride?.step_breakdown ?? null,
      key_source: hasKey ? (isOfficial ? 'official_upload' : 'official_upload') : 'none',
      key_approved: hasKey,
    };
  });

  // Also include any questions present ONLY in officialKeyEntries if PDF had no text (e.g. scanned PDF)
  const existingNums = new Set(merged.map((m) => m.question_number));
  for (const [qNum, entry] of Object.entries(officialKeyEntries)) {
    if (!existingNums.has(qNum)) {
      merged.push({
        question_number: qNum,
        question_order: merged.length + 1,
        question_type: entry.question_type || 'short_answer',
        question_text: `Question ${qNum}`,
        options: [],
        max_marks: entry.max_marks ?? 0,
        negative_marks: entry.negative_marks ?? 0,
        correct_answer: entry.correct_answer ?? null,
        tolerance: entry.tolerance ?? null,
        allowed_units: entry.allowed_units ?? [],
        unit_rule: entry.unit_rule ?? null,
        allow_partial_marks: entry.allow_partial_marks ?? false,
        rubric_points: entry.rubric_points ?? [],
        step_breakdown: entry.step_breakdown ?? null,
        key_source: 'official_upload',
        key_approved: true,
      });
    }
  }

  return { questions: merged, rawText };
}

function parseFallbackQuestionsFromText(rawText, marksByQuestion = new Map()) {
  const blocks = [];
  const lines = rawText.split(/\r?\n/);
  let current = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^(?:Q\.?\s*|Question\s+)(\d+[a-zA-Z]?)\s*[:.)\-]?\s*(.*)$/i)
      || line.match(/^(\d{1,3})\s*[.)]\s+(.+)$/);
    if (match) {
      if (current) blocks.push(current);
      current = {
        question_number: normalizeQuestionNumber(match[1]),
        question_order: blocks.length + 1,
        question_text: match[2].trim(),
        options: [],
      };
    } else if (current) {
      const optMatch = line.match(/^\(?([A-D])\)?[.)]\s+(.+)$/i);
      if (optMatch) {
        current.options.push(optMatch[2].trim());
      } else {
        current.question_text = `${current.question_text} ${line}`.trim();
      }
    }
  }
  if (current) blocks.push(current);

  return blocks.map((b) => ({
    ...b,
    question_type: b.options.length >= 2 ? 'mcq' : 'short_answer',
    max_marks: marksByQuestion.get(String(b.question_number)) ?? 0,
    negative_marks: 0,
  }));
}

/**
 * Generates an AI-drafted answer key & rubric when no official key was uploaded.
 * Strictly marks key_source = 'ai_draft' and key_approved = false so grading waits for admin approval.
 */
export async function generateAiDraftKeyForQuestions(questions = [], context = {}) {
  const client = getGeminiClient();
  if (!client || questions.length === 0) {
    throw new Error(
      questions.length === 0
        ? 'No questions extracted yet to draft an answer key for.'
        : 'GEMINI_API_KEY is not configured; enter the official answer key manually or upload an answer key file.'
    );
  }

  const prompt = `You are drafting a PROPOSED answer key & marking scheme for an Institution Admin to verify and approve before use.
Exam: ${context.examName || 'Exam'} | Subject: ${context.subject || 'General'}

For each question below, propose:
- correct_answer (option letter for MCQ, numeric value + unit for numerical, concise model answer for subjective)
- tolerance (number for numerical if appropriate, else null)
- allowed_units (string array for numerical, else [])
- rubric_points (for short_answer / long_answer / multi_step: array of { "id": "p1", "description": "...", "max_marks": number })
- step_breakdown (ONLY for multi_step Physics/Maths when steps naturally break into { "formula": n, "method": n, "substitution": n, "calculation": n, "units": n, "final_answer": n } summing to max_marks; else null)

Return STRICT JSON array aligned by question_number:
${JSON.stringify(questions.map((q) => ({
  question_number: q.question_number,
  question_type: q.question_type,
  max_marks: q.max_marks,
  question_text: q.question_text,
  options: q.options,
})))}`;

  const response = await generateWithGeminiFallback(client, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: { temperature: 0.1, responseMimeType: 'application/json' },
  });

  const textOut = response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const parsed = cleanAndExtractJson(textOut);
  if (!Array.isArray(parsed)) {
    throw new Error('AI returned an invalid draft answer key format.');
  }

  const byNum = new Map();
  for (const item of parsed) {
    const qNum = normalizeQuestionNumber(item.question_number);
    if (qNum) byNum.set(qNum, item);
  }
  return byNum;
}

/**
 * Loads an image buffer from disk storage_path or local /uploads path.
 */
async function loadPageBuffer(page) {
  if (page.buffer && Buffer.isBuffer(page.buffer)) return page.buffer;
  if (page.storage_path && fs.existsSync(page.storage_path)) {
    return fs.promises.readFile(page.storage_path);
  }
  if (page.image_url && page.image_url.startsWith('http')) {
    const resp = await fetch(page.image_url);
    if (resp.ok) {
      return Buffer.from(await resp.arrayBuffer());
    }
  }
  return null;
}

/**
 * Extracts handwritten OCR regions from ordered student answer sheet pages and maps them
 * against extracted paper questions (including out-of-order answers and uncertainty/diagram/crossed-out flags).
 * Never invents answers or student identity.
 */
export async function extractAndMapAnswerPages({ pages = [], questions = [], examName = '', subject = '' }) {
  const orderedPages = [...pages].sort((a, b) => Number(a.page_order) - Number(b.page_order));
  const client = getGeminiClient();

  const pageBuffers = [];
  for (const p of orderedPages) {
    const buf = await loadPageBuffer(p);
    pageBuffers.push({ page: p, buffer: buf });
  }

  if (client && pageBuffers.some((pb) => pb.buffer)) {
    try {
      const parts = [
        {
          text: `You are an expert OCR and answer-sheet region extractor for handwritten Indian exam answer sheets (${examName} - ${subject}).

STRICT ACCURACY RULES:
1. CRITICAL PER-QUESTION SPLITTING: Create ONE SEPARATE object in regions[] for EACH individual question answered on the page (e.g. Q1, Q2, Q3...). NEVER merge multiple questions (like Q1 through Q15) into a single unmapped region!
2. NEVER invent an answer, question number, unit, digit, or student roll number if it is not clearly legible in the scan.
3. Support answers written OUT OF ORDER (e.g., Q5 written on Page 1 before Q2). Map each region to its matching question_number from the question list below, OR set mapping_status="uncertain" / "unmapped" and question_number=null if unsure.
3. Flag ALL uncertain/non-machine-gradable content:
   - has_diagram: true if the student drew a diagram/graph/circuit/figure
   - is_crossed_out: true if scratched out or overwritten
   - is_illegible: true if handwriting cannot be read reliably
   - unclear_digits_or_units: true if numeric digits, decimal point, minus sign, or unit is smudged/ambiguous
4. Provide normalized bounding_box [ymin, xmin, ymax, xmax] scaled 0..1000 on that page image.

Paper Questions Reference:
${JSON.stringify(questions.map((q) => ({ question_number: q.question_number, question_type: q.question_type, snippet: String(q.question_text || '').slice(0, 140) })))}

Return STRICT JSON:
{
  "pages": [
    {
      "page_order": 1,
      "detected_page_number": number or null,
      "detected_roll_number": "string or null",
      "ocr_raw_text": "full transcribed text of page",
      "ocr_confidence": 0.0 to 1.0,
      "regions": [
        {
          "question_number": "string or null",
          "extracted_answer_text": "exact transcribed answer / steps / option",
          "normalized_answer": "option letter or number if clear, else null",
          "detected_unit": "unit string or null",
          "ocr_confidence": 0.0 to 1.0,
          "mapping_status": "matched | out_of_order | uncertain | unmapped",
          "bounding_box": [ymin, xmin, ymax, xmax],
          "has_diagram": boolean,
          "is_crossed_out": boolean,
          "is_illegible": boolean,
          "unclear_digits_or_units": boolean,
          "out_of_order": boolean
        }
      ]
    }
  ]
}`,
        },
      ];

      for (const { page, buffer } of pageBuffers) {
        if (!buffer) continue;
        parts.push({ text: `--- Answer Sheet Image Page Order ${page.page_order} ---` });
        parts.push({
          inlineData: {
            mimeType: page.mime_type || 'image/jpeg',
            data: buffer.toString('base64'),
          },
        });
      }

      const response = await generateWithGeminiFallback(client, {
        contents: [{ role: 'user', parts }],
        config: { temperature: 0.1, responseMimeType: 'application/json' },
        timeoutMs: 60000,
      });

      const textOut = response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const parsed = cleanAndExtractJson(textOut);
      if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0) {
        const normalized = normalizeExtractedPagesResult(orderedPages, parsed.pages);
        return {
          ...normalized,
          regions: splitMergedMultiQuestionRegions(normalized.regions),
        };
      }
    } catch (visionErr) {
      console.warn('[PaperCheckingOCR] Gemini Vision OCR failed, falling back to Tesseract:', visionErr.message);
    }
  }

  // Fallback local OCR using tesseract.js (always offline-safe & free, never invents answers)
  const fallback = await runTesseractFallbackOcr(pageBuffers, questions);
  return {
    ...fallback,
    regions: splitMergedMultiQuestionRegions(fallback.regions),
  };
}

/**
 * If an OCR block accidentally merges multiple numbered answers (e.g. "1. ... \n 2. ... \n 10. ..."),
 * split it cleanly into separate per-question regions so each question gets its own marks & review card.
 */
export function splitMergedMultiQuestionRegions(regions = []) {
  if (!Array.isArray(regions) || regions.length === 0) return [];
  const out = [];
  let seq = 1;

  for (const r of regions) {
    const text = String(r.extracted_answer_text || '');
    const lines = text.split(/\r?\n/);
    const markers = [];

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      const m = trimmed.match(/^(?:Q\.?\s*|Ans(?:wer)?\.?\s*)?(\d{1,3})\s*[.):\-]\s*(.+)$/i);
      if (m) {
        const qNum = Number(m[1]);
        if (qNum >= 1 && qNum <= 300) {
          markers.push({ lineIdx: i, qNum: String(qNum), firstLineRest: trimmed });
        }
      }
    }

    const distinctQs = new Set(markers.map((m) => m.qNum));
    if (!r.question_number && distinctQs.size >= 2) {
      for (let mIdx = 0; mIdx < markers.length; mIdx++) {
        const startLine = markers[mIdx].lineIdx;
        const endLine = mIdx + 1 < markers.length ? markers[mIdx + 1].lineIdx : lines.length;
        const chunkText = lines.slice(startLine, endLine).map((l) => l.trim()).filter(Boolean).join('\n');
        out.push({
          ...r,
          question_number: markers[mIdx].qNum,
          sequence_index: seq++,
          extracted_answer_text: chunkText,
          mapping_status: r.ocr_confidence >= 0.65 ? 'matched' : 'uncertain',
        });
      }
    } else {
      out.push({ ...r, sequence_index: seq++ });
    }
  }

  return out;
}

function normalizeExtractedPagesResult(orderedPages, aiPages) {
  const pageByOrder = new Map(orderedPages.map((p) => [Number(p.page_order), p]));
  const resultPages = [];
  const allRegions = [];
  let seq = 1;
  let lastNumericQ = 0;

  for (const aiP of aiPages) {
    const dbPage = pageByOrder.get(Number(aiP.page_order)) || orderedPages[resultPages.length];
    if (!dbPage) continue;

    const conf = aiP.ocr_confidence !== undefined ? Number(aiP.ocr_confidence) : 0.78;
    resultPages.push({
      page_id: dbPage.id,
      page_order: dbPage.page_order,
      detected_page_number: aiP.detected_page_number ? Number(aiP.detected_page_number) : null,
      detected_roll_number: aiP.detected_roll_number ? String(aiP.detected_roll_number).trim() : null,
      ocr_raw_text: String(aiP.ocr_raw_text || ''),
      ocr_confidence: conf,
      ocr_status: classifyOcrStatus(conf, false),
    });

    const regions = Array.isArray(aiP.regions) ? aiP.regions : [];
    for (const r of regions) {
      const qNum = r.question_number ? normalizeQuestionNumber(r.question_number) : null;
      const numericPart = qNum ? parseInt(qNum, 10) : NaN;
      const detectedOutOfOrder = Boolean(
        r.out_of_order || (!isNaN(numericPart) && numericPart < lastNumericQ)
      );
      if (!isNaN(numericPart) && numericPart > lastNumericQ) lastNumericQ = numericPart;

      const rConf = r.ocr_confidence !== undefined ? Number(r.ocr_confidence) : conf;
      const mappingStatus = !qNum
        ? 'unmapped'
        : r.mapping_status === 'uncertain'
          ? 'uncertain'
          : detectedOutOfOrder
            ? 'out_of_order'
            : (r.mapping_status || 'matched');

      allRegions.push({
        page_id: dbPage.id,
        question_number: qNum,
        sequence_index: seq++,
        bounding_box: Array.isArray(r.bounding_box) && r.bounding_box.length === 4 ? r.bounding_box : null,
        extracted_answer_text: String(r.extracted_answer_text || ''),
        normalized_answer: r.normalized_answer ?? null,
        detected_unit: r.detected_unit ?? null,
        ocr_confidence: rConf,
        ocr_status: classifyOcrStatus(rConf, Boolean(r.is_illegible)),
        mapping_status: mappingStatus,
        has_diagram: Boolean(r.has_diagram),
        is_crossed_out: Boolean(r.is_crossed_out),
        is_illegible: Boolean(r.is_illegible),
        unclear_digits_or_units: Boolean(r.unclear_digits_or_units),
        out_of_order: detectedOutOfOrder,
      });
    }
  }

  return { pages: resultPages, regions: allRegions };
}

async function runTesseractFallbackOcr(pageBuffers) {
  let createWorker = null;
  try {
    const tess = await import('tesseract.js');
    createWorker = tess.createWorker;
  } catch {
    createWorker = null;
  }

  const resultPages = [];
  const allRegions = [];
  let seq = 1;

  for (const { page, buffer } of pageBuffers) {
    let rawText = '';
    let confidence = 0.45;

    if (createWorker && buffer) {
      try {
        const worker = await createWorker('eng');
        const { data } = await worker.recognize(buffer);
        await worker.terminate();
        rawText = data?.text || '';
        confidence = Math.max(0.1, Math.min(0.95, Number(data?.confidence || 45) / 100));
      } catch (tessErr) {
        console.warn('[PaperCheckingOCR] Tesseract fallback warning:', tessErr.message);
      }
    }

    const rollMatch = rawText.match(/(?:Roll\s*(?:No|Number)|ID)\s*[:\-]?\s*([A-Z0-9-]{3,20})/i);
    const pageMatch = rawText.match(/Page\s*(\d{1,3})/i);

    resultPages.push({
      page_id: page.id,
      page_order: page.page_order,
      detected_page_number: pageMatch ? Number(pageMatch[1]) : null,
      detected_roll_number: rollMatch ? rollMatch[1].trim() : null,
      ocr_raw_text: rawText.trim(),
      ocr_confidence: Number(confidence.toFixed(2)),
      ocr_status: classifyOcrStatus(confidence, !rawText.trim()),
    });

    // Split text into question blocks if question markers appear
    const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let current = null;
    for (const line of lines) {
      const m = line.match(/^(?:Q|Ans|Answer)\.?\s*(\d+[a-zA-Z]?)\s*[:.)\-]?\s*(.*)$/i);
      if (m) {
        if (current) allRegions.push(current);
        current = {
          page_id: page.id,
          question_number: normalizeQuestionNumber(m[1]),
          sequence_index: seq++,
          bounding_box: null,
          extracted_answer_text: m[2].trim(),
          normalized_answer: null,
          detected_unit: null,
          ocr_confidence: Number(confidence.toFixed(2)),
          ocr_status: classifyOcrStatus(confidence, false),
          mapping_status: confidence >= 0.65 ? 'matched' : 'uncertain',
          has_diagram: false,
          is_crossed_out: false,
          is_illegible: confidence < 0.4,
          unclear_digits_or_units: false,
          out_of_order: false,
        };
      } else if (current) {
        current.extracted_answer_text = `${current.extracted_answer_text}\n${line}`.trim();
      }
    }
    if (current) allRegions.push(current);

    if (!lines.length || allRegions.filter((r) => r.page_id === page.id).length === 0) {
      allRegions.push({
        page_id: page.id,
        question_number: null,
        sequence_index: seq++,
        bounding_box: null,
        extracted_answer_text: rawText.trim(),
        normalized_answer: null,
        detected_unit: null,
        ocr_confidence: Number(confidence.toFixed(2)),
        ocr_status: classifyOcrStatus(confidence, !rawText.trim()),
        mapping_status: 'unmapped',
        has_diagram: false,
        is_crossed_out: false,
        is_illegible: !rawText.trim() || confidence < 0.4,
        unclear_digits_or_units: false,
        out_of_order: false,
      });
    }
  }

  return { pages: resultPages, regions: allRegions };
}

const VALID_LINE_STATUSES = new Set(['correct', 'partial', 'incorrect', 'note']);

/**
 * Splits multi-line extracted student answer text into editable line-by-line check items.
 */
export function buildFallbackLineChecks(extractedText = '') {
  const lines = String(extractedText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.map((line, idx) => ({
    line_no: idx + 1,
    student_line: line,
    status: 'note',
    comment: 'Pending teacher verification',
    marks_awarded: 0,
    max_marks: 0,
  }));
}

function normalizeAiLineChecks(rawLines, extractedText = '') {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    return buildFallbackLineChecks(extractedText);
  }
  return rawLines
    .filter((ln) => ln && (ln.student_line || ln.comment))
    .map((ln, idx) => {
      const st = String(ln.status || 'note').toLowerCase().trim();
      const status = VALID_LINE_STATUSES.has(st)
        ? st
        : st === 'wrong'
          ? 'incorrect'
          : st === 'met'
            ? 'correct'
            : 'note';
      const maxM = toFiniteNum(ln.max_marks) ?? 0;
      const awM = Math.max(0, toFiniteNum(ln.marks_awarded) ?? 0);
      return {
        line_no: Number.isFinite(Number(ln.line_no)) ? Number(ln.line_no) : idx + 1,
        student_line: String(ln.student_line || '').trim(),
        status,
        comment: String(ln.comment || '').trim(),
        marks_awarded: Number(awM.toFixed(2)),
        max_marks: Number(Math.max(maxM, awM).toFixed(2)),
      };
    });
}

function normalizeAiStepEval(rawSteps, maxMarks) {
  if (!rawSteps || typeof rawSteps !== 'object' || Array.isArray(rawSteps)) return null;
  const out = {};
  for (const [k, v] of Object.entries(rawSteps)) {
    if (!v || typeof v !== 'object') continue;
    const stepMax = Math.max(0, toFiniteNum(v.max_marks) ?? 0);
    const stepAwarded = Math.max(0, Math.min(stepMax || maxMarks, toFiniteNum(v.awarded_marks) ?? 0));
    const st = String(v.status || (stepAwarded >= stepMax && stepMax > 0 ? 'met' : stepAwarded > 0 ? 'partial' : 'missed')).toLowerCase();
    out[String(k).trim()] = {
      max_marks: Number(stepMax.toFixed(2)),
      awarded_marks: Number(stepAwarded.toFixed(2)),
      status: ['met', 'partial', 'missed', 'needs_review'].includes(st) ? st : 'met',
      comment: v.comment ? String(v.comment).trim() : '',
    };
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Evaluates EVERY paper question against the student's handwritten answer scan pages & OCR text.
 * Produces 1-to-1 per-question verification, plain AI explanation, exact transcribed student
 * answer for each question, lack notes for wrong/weak answers, and fair AI marks for teacher review.
 * Works directly from Question Paper + handwritten scans even when NO official answer key exists.
 */
export async function evaluateHandwrittenAnswersWithAiTeacher({
  job = {},
  pages = [],
  questions = [],
  regions = [],
  questionPaperBuffer = null,
}) {
  const bySeq = new Map();
  const byQuestionNum = new Map();
  const hasQuestions = Array.isArray(questions) && questions.length > 0;
  if (!hasQuestions && (!Array.isArray(regions) || regions.length === 0)) {
    return { evaluationsBySeq: bySeq, evaluationsByQuestionNum: byQuestionNum, usedAi: false };
  }

  const client = getGeminiClient();
  if (!client) {
    return { evaluationsBySeq: bySeq, evaluationsByQuestionNum: byQuestionNum, usedAi: false };
  }

  const qByNum = new Map((questions || []).map((q) => [normalizeQuestionNumber(q.question_number), q]));
  const orderedPages = [...(pages || [])].sort((a, b) => Number(a.page_order) - Number(b.page_order));
  const pageBuffers = [];
  for (const p of orderedPages) {
    const buf = await loadPageBuffer(p).catch(() => null);
    if (buf) pageBuffers.push({ page: p, buffer: buf });
  }

  const ocrRegionsContext = (regions || []).map((r) => ({
    sequence_index: r.sequence_index,
    page_id: r.page_id,
    question_number: r.question_number || null,
    extracted_answer_text: String(r.extracted_answer_text || '').slice(0, 1200),
    has_diagram: Boolean(r.has_diagram),
    is_crossed_out: Boolean(r.is_crossed_out),
    is_illegible: Boolean(r.is_illegible),
  }));

  const ocrPageTexts = orderedPages.map((p) => ({
    page_order: p.page_order,
    page_id: p.id,
    ocr_raw_text: String(p.ocr_raw_text || '').slice(0, 2500),
  }));

  const targetQuestions = hasQuestions
    ? questions.map((q, idx) => ({
        sequence_index: idx + 1,
        question_number: normalizeQuestionNumber(q.question_number) || String(idx + 1),
        question_type: q.question_type || 'short_answer',
        max_marks: Number(q.max_marks ?? 0),
        negative_marks: Number(q.negative_marks || 0),
        question_text: q.question_text || '',
        options: q.options || [],
        official_or_existing_key: q.key_approved ? q.correct_answer : null,
      }))
    : regions.map((r) => ({
        sequence_index: r.sequence_index,
        question_number: r.question_number || null,
        question_type: 'short_answer',
        max_marks: 0,
        negative_marks: 0,
        question_text: '',
        options: [],
        student_extracted_text: r.extracted_answer_text || '',
      }));

  const instruction = `You are an experienced, accurate Indian ${job.exam_name || 'Board / Competitive'} (${job.subject || 'Subject'}) teacher checking a student's handwritten answer paper.

YOUR JOB:
1. Check EVERY question in "Target Questions" one by one in order against the student's uploaded answer sheet scan images (and OCR context below).
2. Extract ONLY what the student actually wrote for THAT specific question number ("student_written_answer"). Do NOT mix answers or text from other questions, and do NOT include question paper headers. If the student did not attempt that question, set "student_written_answer": "", "outcome": "unanswered", "awarded_marks": 0.
3. Verify the student's answer cleanly even when NO official answer key is given (solve the question carefully yourself first).
4. Write a clear, plain-English "ai_explanation" verifying the student's answer and explaining the right solution/reason so both teacher and student can easily understand why marks were given or deducted.
5. Whenever an answer is WRONG, PARTIALLY CORRECT, or WEAK (or missing steps/units/clarity), write a clear "ai_lack_note" explaining specifically what concept/step the student is lacking and should improve. (Leave "ai_lack_note": "" when the answer is completely correct and full marks are awarded, unless a minor presentation tip helps.)
6. Award CLEAN realistic marks (whole integers or 0.5 steps such as 0, 1, 2, 3, 4 or 0.5, 1.5 — NEVER tiny decimals like 0.27). Clamp awarded_marks between 0 (or -negative_marks ONLY if negative MCQ wrong) and max_marks.

Return STRICT JSON array with ONE entry per target question:
[
  {
    "sequence_index": number,
    "question_number": "string",
    "page_order": number or null,
    "student_written_answer": "exact clean answer written by the student for THIS question only (or empty string if unattempted)",
    "proposed_correct_answer": "concise expected correct answer",
    "awarded_marks": number,
    "outcome": "correct | partial | wrong | unanswered",
    "ai_explanation": "clear verification & explanation of the answer and marking",
    "ai_lack_note": "specific note on what the student is lacking if wrong/partial/weak, else empty string",
    "correct_method_steps": "ideal concise solution / key concept",
    "concept_to_revise": "topic/concept tag",
    "avoid_next_time": "constructive tip"
  }
]`;

  const parts = [
    {
      text: `${instruction}\n\nTarget Questions:\n${JSON.stringify(targetQuestions)}\n\nOCR Regions Context:\n${JSON.stringify(ocrRegionsContext)}\n\nPage Raw OCR Text:\n${JSON.stringify(ocrPageTexts)}`,
    },
  ];

  if (questionPaperBuffer && Buffer.isBuffer(questionPaperBuffer) && questionPaperBuffer.length > 0) {
    parts.push({ text: '--- Uploaded Question Paper PDF ---' });
    parts.push({
      inlineData: { mimeType: 'application/pdf', data: questionPaperBuffer.toString('base64') },
    });
  }

  for (const { page, buffer } of pageBuffers) {
    parts.push({ text: `--- Student Handwritten Answer Scan Page #${page.page_order} (page_id=${page.id}) ---` });
    parts.push({
      inlineData: {
        mimeType: page.mime_type || 'image/jpeg',
        data: buffer.toString('base64'),
      },
    });
  }

  try {
    const response = await generateWithGeminiFallback(client, {
      contents: [{ role: 'user', parts }],
      config: { temperature: 0.1, responseMimeType: 'application/json' },
      timeoutMs: 75000,
    });

    const textOut = response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = cleanAndExtractJson(textOut);
    if (!Array.isArray(parsed)) {
      return { evaluationsBySeq: bySeq, evaluationsByQuestionNum: byQuestionNum, usedAi: false };
    }

    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const qNum = item.question_number ? normalizeQuestionNumber(item.question_number) : null;
      const seqIdx = Number(item.sequence_index || 0);
      const matchedRegion =
        (qNum && regions.find((r) => normalizeQuestionNumber(r.question_number) === qNum)) ||
        regions.find((r) => Number(r.sequence_index) === seqIdx) ||
        null;
      const matchedQ =
        (qNum && qByNum.get(qNum)) ||
        (matchedRegion?.question_number && qByNum.get(normalizeQuestionNumber(matchedRegion.question_number))) ||
        null;

      const maxM = Number(matchedQ?.max_marks ?? 0);
      const negM = Math.abs(Number(matchedQ?.negative_marks || 0));
      const minAllowed = negM > 0 ? -negM : 0;
      const rawAwarded = toFiniteNum(item.awarded_marks);
      const awarded = rawAwarded !== undefined
        ? Number(Math.max(minAllowed, Math.min(maxM, rawAwarded)).toFixed(2))
        : 0;

      const rawOutcome = String(item.outcome || '').toLowerCase().trim();
      const studentWritten = item.student_written_answer !== undefined
        ? String(item.student_written_answer || '').trim()
        : String(matchedRegion?.extracted_answer_text || '').trim();

      const outcome = ['correct', 'partial', 'wrong', 'unanswered'].includes(rawOutcome)
        ? rawOutcome
        : !studentWritten
          ? 'unanswered'
          : awarded >= maxM && maxM > 0
            ? 'correct'
            : awarded > 0
              ? 'partial'
              : 'wrong';

      const explanation = String(item.ai_explanation || item.ai_teacher_summary || '').trim();
      const lackNote = String(item.ai_lack_note || item.where_went_wrong || '').trim();
      const pageOrderNum = toFiniteNum(item.page_order);
      const resolvedPage =
        (pageOrderNum && orderedPages.find((p) => Number(p.page_order) === pageOrderNum)) ||
        (matchedRegion?.page_id && orderedPages.find((p) => Number(p.id) === Number(matchedRegion.page_id))) ||
        orderedPages[0] ||
        null;

      const evalObj = {
        sequence_index: seqIdx || (byQuestionNum.size + 1),
        question_number: qNum || matchedRegion?.question_number || null,
        page_id: resolvedPage?.id || matchedRegion?.page_id || null,
        student_written_answer: studentWritten,
        proposed_correct_answer: item.proposed_correct_answer ? String(item.proposed_correct_answer).trim() : null,
        awarded_marks: outcome === 'unanswered' ? 0 : awarded,
        max_marks: maxM,
        outcome,
        ai_teacher_summary: explanation,
        line_by_line_checks: [],
        step_evaluation: null,
        where_went_wrong: lackNote,
        correct_method_steps: item.correct_method_steps ? String(item.correct_method_steps).trim() : '',
        concept_to_revise: item.concept_to_revise ? String(item.concept_to_revise).trim() : '',
        avoid_next_time: item.avoid_next_time ? String(item.avoid_next_time).trim() : '',
      };

      if (seqIdx > 0) bySeq.set(seqIdx, evalObj);
      if (evalObj.question_number) byQuestionNum.set(String(evalObj.question_number), evalObj);
    }

    return {
      evaluationsBySeq: bySeq,
      evaluationsByQuestionNum: byQuestionNum,
      usedAi: byQuestionNum.size > 0 || bySeq.size > 0,
    };
  } catch (aiEvalErr) {
    console.warn('[PaperCheckingOCR] AI Teacher evaluation fallback:', aiEvalErr.message);
    return { evaluationsBySeq: bySeq, evaluationsByQuestionNum: byQuestionNum, usedAi: false };
  }
}
