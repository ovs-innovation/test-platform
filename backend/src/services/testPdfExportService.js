import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { isNeetTest, normalizeNeetSubject } from '../utils/neetPattern.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '..', '..');

const UNICODE_LATEX_REPLACEMENTS = [
  [/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '($1)/($2)'],
  [/\\sqrt\s*\{([^{}]+)\}/g, 'sqrt($1)'],
  [/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]*)\}/g, '$1'],
  [/\\(?:left|right|big|Big|bigg|Bigg)\b/g, ''],
  [/\\(?:times|cdot)\b/g, '×'],
  [/\\div\b/g, '÷'],
  [/\\pm\b/g, '±'],
  [/\\mp\b/g, '-/+'],
  [/\\(?:leq|le)\b/g, '<='],
  [/\\(?:geq|ge)\b/g, '>='],
  [/\\neq\b/g, '!='],
  [/\\approx\b/g, '~='],
  [/\\infty\b/g, 'infinity'],
  [/\\(?:rightarrow|to|implies|Rightarrow)\b/g, '->'],
  [/\\(?:leftarrow|Leftarrow)\b/g, '<-'],
  [/\\leftrightarrow\b/g, '<->'],
  [/\\uparrow\b/g, '^'],
  [/\\downarrow\b/g, 'v'],
  [/\\degree\b|\^\\circ/g, '°'],
  [/\\alpha\b/g, 'alpha'],
  [/\\beta\b/g, 'beta'],
  [/\\gamma\b/g, 'gamma'],
  [/\\Gamma\b/g, 'Gamma'],
  [/\\delta\b/g, 'delta'],
  [/\\Delta\b/g, 'Delta'],
  [/\\epsilon\b|\\varepsilon\b/g, 'epsilon'],
  [/\\theta\b|\\vartheta\b/g, 'theta'],
  [/\\lambda\b/g, 'lambda'],
  [/\\mu\b/g, 'µ'],
  [/\\nu\b/g, 'nu'],
  [/\\pi\b/g, 'pi'],
  [/\\rho\b/g, 'rho'],
  [/\\sigma\b/g, 'sigma'],
  [/\\tau\b/g, 'tau'],
  [/\\phi\b|\\varphi\b/g, 'phi'],
  [/\\omega\b/g, 'omega'],
  [/\\Omega\b/g, 'ohm'],
  [/\\eta\b/g, 'eta'],
  [/\\psi\b/g, 'psi'],
  [/\\propto\b/g, ' proportional to '],
  [/\\in\b/g, ' in '],
  [/\\equiv\b/g, '==='],
  [/\\sum\b/g, 'Sum'],
  [/\\int\b/g, 'Integral'],
  [/\\(?:quad|qquad|,|;|:|!)\b/g, ' '],
  [/\\([%&_#])/g, '$1'],
];

const WINANSI_SAFE_CHAR_MAP = {
  'α': 'alpha',
  'β': 'beta',
  'γ': 'gamma',
  'Γ': 'Gamma',
  'δ': 'delta',
  'Δ': 'Delta',
  'ε': 'epsilon',
  'ζ': 'zeta',
  'η': 'eta',
  'θ': 'theta',
  'Θ': 'Theta',
  'ι': 'iota',
  'κ': 'kappa',
  'λ': 'lambda',
  'μ': 'µ',
  'ν': 'nu',
  'ξ': 'xi',
  'π': 'pi',
  'Π': 'Pi',
  'ρ': 'rho',
  'σ': 'sigma',
  'Σ': 'Sigma',
  'τ': 'tau',
  'φ': 'phi',
  'Φ': 'Phi',
  'χ': 'chi',
  'ψ': 'psi',
  'ω': 'omega',
  'Ω': 'ohm',
  '→': '->',
  '←': '<-',
  '↔': '<->',
  '⇒': '=>',
  '⇔': '<=>',
  '↑': '^',
  '↓': 'v',
  '≤': '<=',
  '≥': '>=',
  '≠': '!=',
  '≈': '~=',
  '≡': '===',
  '∞': 'infinity',
  '√': 'sqrt',
  '∫': 'Integral',
  '∑': 'Sum',
  '∏': 'Prod',
  '∂': 'd',
  '∇': 'del',
  '∈': 'in',
  '∉': 'not in',
  '⊂': 'subset',
  '∪': 'U',
  '∩': 'intersect',
  '−': '-',
  '–': '-',
  '—': '-',
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
  '•': '-',
  '…': '...',
  '′': "'",
  '″': '"',
  '⁰': '^0',
  '¹': '^1',
  '⁴': '^4',
  '⁵': '^5',
  '⁶': '^6',
  '⁷': '^7',
  '⁸': '^8',
  '⁹': '^9',
  '⁺': '^+',
  '⁻': '^-',
  '₀': '_0',
  '₁': '_1',
  '₂': '_2',
  '₃': '_3',
  '₄': '_4',
  '₅': '_5',
  '₆': '_6',
  '₇': '_7',
  '₈': '_8',
  '₉': '_9',
  '₹': 'Rs.',
};

/**
 * Normalizes HTML / LaTeX / Unicode math text into clean WinAnsi-safe text for PDFKit standard fonts.
 */
export function cleanPdfText(raw) {
  if (raw === null || raw === undefined) return '';
  let text = String(raw);

  // Strip HTML structural tags into readable linebreaks and markers
  text = text
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(?:p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(/<\s*li\s*>/gi, '- ')
    .replace(/<\s*sup[^>]*>(.*?)<\/\s*sup\s*>/gi, '^($1)')
    .replace(/<\s*sub[^>]*>(.*?)<\/\s*sub\s*>/gi, '_($1)')
    .replace(/<[^>]+>/g, '');

  // Decode common HTML entities
  text = text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");

  // Remove math block wrappers while preserving inner expression
  text = text
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
    .replace(/(^|[^\\])\$([^$\n]+?)\$/g, '$1$2');

  for (const [pattern, replacement] of UNICODE_LATEX_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }

  // Tidy simple LaTeX braces left behind e.g. x^{2} -> x^2
  text = text
    .replace(/\^\{([^{}]+)\}/g, '^($1)')
    .replace(/_\{([^{}]+)\}/g, '_($1)')
    .replace(/\{([^{}]+)\}/g, '$1');

  // Map non-WinAnsi glyphs to legible equivalents
  text = text.replace(/[^\x00-\xFF]/g, (ch) => WINANSI_SAFE_CHAR_MAP[ch] ?? '');

  // Normalize excessive blank lines and horizontal spaces
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Resolves the target exam pattern ('NEET' | 'JEE' | 'GENERAL') for paper/OMR formatting.
 */
export function resolveExamPattern(test = {}, questions = [], requestedFormat = 'auto') {
  const req = String(requestedFormat || 'auto').toLowerCase().trim();
  if (req === 'neet') return 'NEET';
  if (req === 'jee') return 'JEE';

  const metaStr = `${test.exam_type || ''} ${test.test_type || ''} ${test.test_name || ''} ${test.title || ''} ${test.syllabus || ''}`.toUpperCase();
  const hasMathSubject = Array.isArray(questions) && questions.some((q) => {
    const subj = String(q.subject || q.bank_category || '').toLowerCase();
    return subj.includes('math');
  });
  const hasNumericQuestions = Array.isArray(questions) && questions.some((q) => {
    const qt = String(q.question_type || '').toLowerCase();
    return qt === 'integer' || qt === 'numerical' || (q.numeric_answer !== null && q.numeric_answer !== undefined);
  });

  if (metaStr.includes('JEE') || hasMathSubject || hasNumericQuestions) {
    return 'JEE';
  }
  if (isNeetTest(test, questions) || metaStr.includes('NEET')) {
    return 'NEET';
  }
  return 'NEET';
}

function parseJsonArray(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function resolveQuestionSubject(q, idx, totalCount, pattern, sectionMap) {
  const secTitle = q.section_id && sectionMap.get(Number(q.section_id));
  const rawSubj = q.subject || q.bank_category || q.section || secTitle || '';
  const norm = normalizeNeetSubject(rawSubj);
  if (norm && norm !== 'Biology') return norm;
  if (norm === 'Biology') return 'Biology';
  if (rawSubj && String(rawSubj).trim()) return String(rawSubj).trim();

  if (pattern === 'NEET' && totalCount >= 180) {
    if (idx < 45) return 'Physics';
    if (idx < 90) return 'Chemistry';
    if (idx < 135) return 'Botany';
    return 'Zoology';
  }
  return 'General';
}

function extractAnswerMeta(q, optionsList) {
  const qt = String(q.question_type || 'mcq').toLowerCase().trim();
  const isNumericType =
    qt === 'integer' ||
    qt === 'numerical' ||
    ((q.numeric_answer !== null && q.numeric_answer !== undefined && q.numeric_answer !== '') && optionsList.length === 0);

  if (isNumericType) {
    const numVal = q.numeric_answer !== null && q.numeric_answer !== undefined && q.numeric_answer !== ''
      ? String(q.numeric_answer).trim()
      : null;
    return {
      kind: 'numerical',
      letters: [],
      numericValue: numVal,
      displayAnswer: numVal !== null ? numVal : 'N/A',
    };
  }

  const multiIndices = parseJsonArray(q.correct_indices)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 0 && n < 26);

  if ((qt === 'multi_select' || qt === 'multiple_choice' || qt === 'multiple_correct') && multiIndices.length > 0) {
    const letters = Array.from(new Set(multiIndices)).sort((a, b) => a - b).map((i) => String.fromCharCode(65 + i));
    return {
      kind: 'mcq',
      isMulti: true,
      letters,
      numericValue: null,
      displayAnswer: letters.map((l) => `(${l})`).join(', '),
    };
  }

  if (q.correct_index !== null && q.correct_index !== undefined && q.correct_index !== '') {
    const idx = Number(q.correct_index);
    if (Number.isInteger(idx) && idx >= 0 && idx < 26) {
      const letter = String.fromCharCode(65 + idx);
      return {
        kind: 'mcq',
        isMulti: false,
        letters: [letter],
        numericValue: null,
        displayAnswer: `(${letter})`,
      };
    }
  }

  if (multiIndices.length > 0) {
    const letters = Array.from(new Set(multiIndices)).sort((a, b) => a - b).map((i) => String.fromCharCode(65 + i));
    return {
      kind: 'mcq',
      isMulti: letters.length > 1,
      letters,
      numericValue: null,
      displayAnswer: letters.map((l) => `(${l})`).join(', '),
    };
  }

  return {
    kind: optionsList.length > 0 ? 'mcq' : 'subjective',
    isMulti: false,
    letters: [],
    numericValue: null,
    displayAnswer: qt === 'subjective' || qt === 'coding' ? 'Subjective' : 'Key Not Set',
  };
}

/**
 * Normalizes database question rows into printable structures with resolved subjects and answers.
 */
export function normalizeQuestionsForPdf(questions = [], sections = [], test = {}, examFormat = 'auto') {
  const pattern = resolveExamPattern(test, questions, examFormat);
  const sectionMap = new Map(
    (sections || []).map((s) => [Number(s.id), s.title || s.name || ''])
  );

  const items = (questions || []).map((q, idx) => {
    const rawOpts = parseJsonArray(q.options);
    const options = rawOpts.map((opt, oIdx) => {
      const fallbackKey = String.fromCharCode(65 + oIdx);
      if (opt && typeof opt === 'object') {
        return {
          key: String(opt.key || fallbackKey).toUpperCase().trim().slice(0, 1) || fallbackKey,
          text: cleanPdfText(opt.text ?? ''),
        };
      }
      return {
        key: fallbackKey,
        text: cleanPdfText(opt ?? ''),
      };
    });

    const subject = resolveQuestionSubject(q, idx, questions.length, pattern, sectionMap);
    const answerMeta = extractAnswerMeta(q, options);
    const mediaList = parseJsonArray(q.media);
    const firstDiagram = mediaList.find(
      (m) => m && m.url && !String(m.type || '').includes('solution') && !String(m.id || '').includes('exp')
    );

    return {
      questionNumber: idx + 1,
      id: q.id,
      questionType: String(q.question_type || 'mcq').toLowerCase(),
      subject,
      chapter: cleanPdfText(q.chapter || q.topic || ''),
      marks: q.marks != null ? Number(q.marks) : 4,
      negativeMarks: q.negative_marks != null ? Number(q.negative_marks) : 0,
      text: cleanPdfText(q.question_text || ''),
      assertionText: cleanPdfText(q.assertion_text || ''),
      reasonText: cleanPdfText(q.reason_text || ''),
      options,
      solution: cleanPdfText(q.solution || ''),
      imageUrl: q.image_url || firstDiagram?.url || null,
      answerMeta,
    };
  });

  return { pattern, items };
}

function isSupportedRasterImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) return false;
  // PNG magic bytes: 89 50 4E 47
  const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  // JPEG magic bytes: FF D8 FF
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  return isPng || isJpeg;
}

async function resolveImageBuffer(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Data URI PNG/JPEG
  if (/^data:image\/(png|jpe?g);base64,/i.test(trimmed)) {
    const b64 = trimmed.replace(/^data:image\/(png|jpe?g);base64,/i, '');
    const buf = Buffer.from(b64, 'base64');
    return isSupportedRasterImage(buf) ? buf : null;
  }

  // Local path under /uploads/... or /api/uploads/...
  const uploadMatch = trimmed.match(/(?:^|\/)(uploads\/.+)$/i);
  if (uploadMatch) {
    const relPath = decodeURIComponent(uploadMatch[1]).replace(/\?.*$/, '');
    const resolved = path.resolve(BACKEND_ROOT, relPath);
    const uploadsRoot = path.resolve(BACKEND_ROOT, 'uploads');
    if (resolved.startsWith(uploadsRoot) && fs.existsSync(resolved)) {
      const buf = await fs.promises.readFile(resolved).catch(() => null);
      if (isSupportedRasterImage(buf)) return buf;
    }
  }

  // Remote HTTP/HTTPS image (short timeout, never throws)
  if (/^https?:\/\//i.test(trimmed)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const resp = await fetch(trimmed, { signal: controller.signal });
      if (!resp.ok) return null;
      const arr = await resp.arrayBuffer();
      const buf = Buffer.from(arr);
      return isSupportedRasterImage(buf) ? buf : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

function addPageFooters(doc, footerLeft) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const pageBottom = doc.page.height - 28;
    doc.save();
    doc.strokeColor('#E2E8F0').lineWidth(0.6)
      .moveTo(40, pageBottom - 6)
      .lineTo(doc.page.width - 40, pageBottom - 6)
      .stroke();
    doc.font('Helvetica').fontSize(8).fillColor('#64748B')
      .text(footerLeft, 40, pageBottom, { width: 340, lineBreak: false });
    doc.text(`Page ${i + 1} of ${range.count}`, doc.page.width - 140, pageBottom, {
      width: 100,
      align: 'right',
      lineBreak: false,
    });
    doc.restore();
  }
}

function formatTestMetaLine(test, questionCount, pattern) {
  const dateStr = test.test_date ? String(test.test_date).split('T')[0] : new Date().toISOString().split('T')[0];
  const duration = test.duration_minutes ? `${test.duration_minutes} mins` : '180 mins';
  const marks = test.max_marks ? `${test.max_marks} Marks` : `${questionCount * 4} Marks`;
  return `Pattern: ${pattern}  |  Questions: ${questionCount}  |  Duration: ${duration}  |  Max Marks: ${marks}  |  Date: ${dateStr}`;
}

/**
 * Generates an A4 printable Question Paper PDF buffer for a test/assessment.
 */
export async function generateTestQuestionsPdf({
  test = {},
  questions = [],
  sections = [],
  examFormat = 'auto',
}) {
  const { pattern, items } = normalizeQuestionsForPdf(questions, sections, test, examFormat);

  // Preload any available raster diagrams safely in parallel batches
  const imageBuffers = new Map();
  await Promise.all(
    items.map(async (q) => {
      if (q.imageUrl) {
        const buf = await resolveImageBuffer(q.imageUrl);
        if (buf) imageBuffers.set(q.questionNumber, buf);
      }
    })
  );

  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const pageWidth = doc.page.width - 80;
      const testTitle = cleanPdfText(test.test_name || test.title || `Assessment #${test.id || ''}`);

      // Header Banner
      doc.roundedRect(40, 36, pageWidth, 68, 6).fill('#0F172A');
      doc.fillColor('#93C5FD').font('Helvetica-Bold').fontSize(8.5)
        .text(`EDVEDUM QUESTION PAPER  ·  ${pattern} FORMAT`, 54, 47);
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(15)
        .text(testTitle, 54, 60, { width: pageWidth - 28, ellipsis: true });
      doc.fillColor('#CBD5E1').font('Helvetica').fontSize(8.5)
        .text(formatTestMetaLine(test, items.length, pattern), 54, 83, { width: pageWidth - 28 });

      doc.y = 116;

      // General instructions strip
      doc.roundedRect(40, doc.y, pageWidth, 28, 4).fillAndStroke('#F8FAFC', '#CBD5E1');
      doc.fillColor('#334155').font('Helvetica').fontSize(8)
        .text(
          'Instructions: Attempt questions carefully. Darken only one circle on the OMR sheet for Single-Choice MCQs. For Numerical Value questions, write/fill the exact numerical value.',
          48,
          doc.y + 6,
          { width: pageWidth - 16 }
        );
      doc.y += 38;

      if (items.length === 0) {
        doc.moveDown(2);
        doc.fillColor('#475569').font('Helvetica-Bold').fontSize(12)
          .text('No questions have been added to this assessment yet.', { align: 'center' });
        addPageFooters(doc, `${testTitle} - Question Paper`);
        doc.end();
        return;
      }

      let currentSubject = null;
      const ensureSpace = (needed = 90) => {
        if (doc.y + needed > doc.page.height - 52) {
          doc.addPage();
        }
      };

      for (const q of items) {
        if (q.subject && q.subject !== currentSubject) {
          ensureSpace(70);
          currentSubject = q.subject;
          const barY = doc.y + 2;
          doc.roundedRect(40, barY, pageWidth, 20, 4).fill('#E2E8F0');
          doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(10)
            .text(`SECTION: ${currentSubject.toUpperCase()}`, 48, barY + 5);
          doc.y = barY + 27;
        }

        ensureSpace(95);
        const typeTag =
          q.answerMeta.kind === 'numerical'
            ? 'Numerical / Integer'
            : q.questionType === 'assertion_reason'
              ? 'Assertion-Reason'
              : q.questionType === 'multi_select'
                ? 'Multiple Correct'
                : 'Single Choice';
        const markLabel = q.negativeMarks > 0 ? `+${q.marks} / -${q.negativeMarks}` : `+${q.marks} marks`;

        doc.fillColor('#1E3A8A').font('Helvetica-Bold').fontSize(9.5)
          .text(`Q${q.questionNumber}.`, 40, doc.y, { continued: true });
        doc.fillColor('#64748B').font('Helvetica').fontSize(8)
          .text(`  [${typeTag} | ${markLabel}${q.chapter ? ` | ${q.chapter}` : ''}]`);

        if (q.text) {
          doc.fillColor('#0F172A').font('Helvetica').fontSize(9.5)
            .text(q.text, 52, doc.y + 2, { width: pageWidth - 12, lineGap: 2 });
        }

        if (q.assertionText) {
          doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9)
            .text('Assertion (A): ', 52, doc.y + 2, { continued: true });
          doc.font('Helvetica').text(q.assertionText, { width: pageWidth - 12 });
        }
        if (q.reasonText) {
          doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9)
            .text('Reason (R): ', 52, doc.y + 2, { continued: true });
          doc.font('Helvetica').text(q.reasonText, { width: pageWidth - 12 });
        }

        const imgBuf = imageBuffers.get(q.questionNumber);
        if (imgBuf) {
          ensureSpace(145);
          try {
            doc.image(imgBuf, 60, doc.y + 4, { fit: [230, 125] });
            doc.y += 134;
          } catch {
            // Skip malformed raster image without breaking PDF generation
          }
        }

        if (q.options.length > 0) {
          doc.y += 3;
          const useTwoCols = q.options.every((o) => (o.text || '').length <= 34 && !o.text.includes('\n')) && q.options.length <= 4;
          if (useTwoCols) {
            const colW = (pageWidth - 20) / 2;
            for (let r = 0; r < q.options.length; r += 2) {
              ensureSpace(24);
              const rowTop = doc.y;
              const leftOpt = q.options[r];
              const rightOpt = q.options[r + 1];
              doc.fillColor('#1E293B').font('Helvetica').fontSize(9)
                .text(`(${leftOpt.key}) ${leftOpt.text || '-'}`, 52, rowTop, { width: colW - 8 });
              const leftBottom = doc.y;
              let rightBottom = rowTop;
              if (rightOpt) {
                doc.text(`(${rightOpt.key}) ${rightOpt.text || '-'}`, 52 + colW, rowTop, { width: colW - 8 });
                rightBottom = doc.y;
              }
              doc.y = Math.max(leftBottom, rightBottom) + 2;
            }
          } else {
            for (const opt of q.options) {
              ensureSpace(20);
              doc.fillColor('#1E293B').font('Helvetica').fontSize(9)
                .text(`(${opt.key}) ${opt.text || '-'}`, 52, doc.y, { width: pageWidth - 14, lineGap: 1.5 });
              doc.y += 1.5;
            }
          }
        } else if (q.answerMeta.kind === 'numerical') {
          doc.fillColor('#475569').font('Helvetica-Oblique').fontSize(8.5)
            .text('[ Numerical Answer Type — Fill exact numerical value on OMR / CBT keypad ]', 52, doc.y + 3);
        }

        doc.y += 6;
        doc.strokeColor('#E2E8F0').lineWidth(0.5)
          .moveTo(40, doc.y)
          .lineTo(40 + pageWidth, doc.y)
          .stroke();
        doc.y += 6;
      }

      addPageFooters(doc, `${testTitle} - Question Paper (${pattern})`);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function groupItemsBySubjectForOmr(items = [], pattern = 'NEET') {
  const canonicalOrder =
    pattern === 'JEE'
      ? ['Physics', 'Chemistry', 'Mathematics']
      : ['Physics', 'Chemistry', 'Botany', 'Zoology', 'Biology'];

  const buckets = new Map();
  for (const item of items) {
    const key = item.subject || 'General';
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(item);
  }

  const orderedGroups = [];
  for (const subj of canonicalOrder) {
    if (buckets.has(subj)) {
      orderedGroups.push({ subject: subj, questions: buckets.get(subj) });
      buckets.delete(subj);
    }
  }
  for (const [subj, qs] of buckets.entries()) {
    orderedGroups.push({ subject: subj, questions: qs });
  }
  return orderedGroups;
}

function drawOmrRow(doc, x, y, qItem) {
  const numStr = String(qItem.questionNumber).padStart(2, '0');
  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8)
    .text(`${numStr}.`, x, y + 2, { width: 22, align: 'right', lineBreak: false });

  if (qItem.answerMeta.kind === 'numerical') {
    const boxX = x + 26;
    const valStr = qItem.answerMeta.numericValue !== null ? qItem.answerMeta.numericValue : '—';
    doc.roundedRect(boxX, y, 72, 13, 3).fillAndStroke('#EEF2FF', '#4F46E5');
    doc.fillColor('#312E81').font('Helvetica-Bold').fontSize(7.5)
      .text(`NUM: ${valStr}`, boxX + 4, y + 2.5, { width: 64, align: 'center', lineBreak: false, ellipsis: true });
    return;
  }

  const letters = ['A', 'B', 'C', 'D'];
  const correctSet = new Set(qItem.answerMeta.letters || []);
  const startBubbleX = x + 31;
  const stepX = 19;
  const centerY = y + 6.5;
  const radius = 5.6;

  letters.forEach((ltr, idx) => {
    const cx = startBubbleX + idx * stepX;
    const isCorrect = correctSet.has(ltr);
    if (isCorrect) {
      doc.circle(cx, centerY, radius).fillAndStroke('#1E3A8A', '#1E3A8A');
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7)
        .text(ltr, cx - 4, centerY - 3, { width: 8, align: 'center', lineBreak: false });
    } else {
      doc.circle(cx, centerY, radius).lineWidth(0.75).strokeColor('#94A3B8').fillAndStroke('#FFFFFF', '#94A3B8');
      doc.fillColor('#64748B').font('Helvetica').fontSize(6.8)
        .text(ltr, cx - 4, centerY - 2.8, { width: 8, align: 'center', lineBreak: false });
    }
  });
}

/**
 * Generates a JEE / NEET format OMR-Wise Answer Key & Solutions PDF buffer.
 */
export async function generateTestOmrAnswerKeyPdf({
  test = {},
  questions = [],
  sections = [],
  examFormat = 'auto',
  includeExplanations = false,
}) {
  const { pattern, items } = normalizeQuestionsForPdf(questions, sections, test, examFormat);
  const subjectGroups = groupItemsBySubjectForOmr(items, pattern);

  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 36, bufferPages: true });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const margin = 36;
      const pageWidth = doc.page.width - margin * 2;
      const testTitle = cleanPdfText(test.test_name || test.title || `Assessment #${test.id || ''}`);

      // OMR Sheet Header Box
      doc.roundedRect(margin, 32, pageWidth, 66, 6).fill('#1E1B4B');
      doc.fillColor('#A5B4FC').font('Helvetica-Bold').fontSize(8.5)
        .text(`EDVEDUM OFFICIAL OMR ANSWER KEY  ·  ${pattern} OMR FORMAT`, margin + 12, 42);
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(14.5)
        .text(testTitle, margin + 12, 54, { width: pageWidth - 24, ellipsis: true });
      doc.fillColor('#E0E7FF').font('Helvetica').fontSize(8)
        .text(formatTestMetaLine(test, items.length, pattern), margin + 12, 76, { width: pageWidth - 24 });

      // Legend / OMR Instructions strip
      doc.roundedRect(margin, 105, pageWidth, 24, 4).fillAndStroke('#F8FAFC', '#CBD5E1');
      doc.circle(margin + 16, 117, 5).fill('#1E3A8A');
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(6.5).text('A', margin + 12, 114.2, { width: 8, align: 'center', lineBreak: false });
      doc.fillColor('#1E293B').font('Helvetica-Bold').fontSize(8)
        .text('Shaded Bubble = Correct Answer', margin + 26, 113, { continued: true });
      doc.font('Helvetica').fillColor('#475569')
        .text(
          pattern === 'JEE'
            ? '   |   NUM Box = Exact Numerical / Integer Answer   |   Multi-shaded = Multiple Correct MCQ'
            : '   |   NEET UG Standard 4-Option OMR Bubble Grid (Subject-wise)',
          { lineBreak: false }
        );

      doc.y = 138;

      if (items.length === 0) {
        doc.moveDown(2);
        doc.fillColor('#475569').font('Helvetica-Bold').fontSize(12)
          .text('No questions have been added to this assessment yet.', { align: 'center' });
        addPageFooters(doc, `${testTitle} - ${pattern} OMR Answer Key`);
        doc.end();
        return;
      }

      // Render OMR columns subject by subject
      const numCols = 4;
      const colGap = 10;
      const colWidth = (pageWidth - colGap * (numCols - 1)) / numCols;
      const rowHeight = 18;
      const rowsPerChunk = 15; // 15 rows per column chunk -> fits cleanly on A4 with subject blocks

      for (const group of subjectGroups) {
        const qs = group.questions;
        if (!qs.length) continue;

        // Check space for subject banner + at least 1 row
        if (doc.y + 48 > doc.page.height - 46) {
          doc.addPage();
        }

        const bannerY = doc.y;
        doc.roundedRect(margin, bannerY, pageWidth, 20, 4).fill('#E0E7FF');
        doc.fillColor('#1E1B4B').font('Helvetica-Bold').fontSize(9.5)
          .text(
            `${group.subject.toUpperCase()} (${qs.length} Qs: Q${qs[0].questionNumber} - Q${qs[qs.length - 1].questionNumber})`,
            margin + 10,
            bannerY + 5
          );
        doc.y = bannerY + 26;

        // Render questions in horizontal blocks of (numCols * rowsPerChunk) questions at a time
        const perBlock = numCols * rowsPerChunk;
        for (let offset = 0; offset < qs.length; offset += perBlock) {
          const slice = qs.slice(offset, offset + perBlock);
          const blockRows = Math.max(1, Math.min(rowsPerChunk, Math.ceil(slice.length / numCols)));
          const blockHeight = blockRows * rowHeight + 10;

          if (doc.y + blockHeight > doc.page.height - 46) {
            doc.addPage();
            doc.roundedRect(margin, doc.y, pageWidth, 18, 4).fill('#E0E7FF');
            doc.fillColor('#1E1B4B').font('Helvetica-Bold').fontSize(9)
              .text(`${group.subject.toUpperCase()} (cont.)`, margin + 10, doc.y + 4);
            doc.y += 24;
          }

          const gridTop = doc.y;
          const activeCols = Math.min(numCols, Math.ceil(slice.length / blockRows));

          // Draw subtle column containers
          for (let c = 0; c < activeCols; c++) {
            const cx = margin + c * (colWidth + colGap);
            const colSlice = slice.slice(c * blockRows, (c + 1) * blockRows);
            const boxH = colSlice.length * rowHeight + 8;
            doc.roundedRect(cx, gridTop, colWidth, boxH, 4)
              .lineWidth(0.6)
              .strokeColor('#CBD5E1')
              .fillAndStroke('#FFFFFF', '#CBD5E1');

            colSlice.forEach((qItem, rIdx) => {
              const ry = gridTop + 5 + rIdx * rowHeight;
              drawOmrRow(doc, cx + 4, ry, qItem);
            });
          }

          doc.y = gridTop + blockRows * rowHeight + 16;
        }
      }

      // Detailed Answer Key & Explanations section
      if (includeExplanations) {
        doc.addPage();
        doc.roundedRect(margin, 32, pageWidth, 26, 5).fill('#0F172A');
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(11)
          .text(`DETAILED ANSWER KEY & SOLUTIONS (${pattern})`, margin + 12, 40);
        doc.y = 68;

        for (const q of items) {
          if (doc.y + 52 > doc.page.height - 46) {
            doc.addPage();
          }
          doc.fillColor('#1E3A8A').font('Helvetica-Bold').fontSize(9)
            .text(`Q${q.questionNumber}. [${q.subject}]  Answer: ${q.answerMeta.displayAnswer}`, margin, doc.y);

          if (q.solution) {
            doc.fillColor('#334155').font('Helvetica').fontSize(8.5)
              .text(`Solution: ${q.solution}`, margin + 10, doc.y + 1, { width: pageWidth - 12, lineGap: 1.5 });
          } else {
            doc.fillColor('#64748B').font('Helvetica-Oblique').fontSize(8)
              .text('No text explanation recorded.', margin + 10, doc.y + 1);
          }

          doc.y += 4;
          doc.strokeColor('#F1F5F9').lineWidth(0.5)
            .moveTo(margin, doc.y)
            .lineTo(margin + pageWidth, doc.y)
            .stroke();
          doc.y += 4;
        }
      }

      addPageFooters(doc, `${testTitle} - ${pattern} OMR Answer Key`);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
