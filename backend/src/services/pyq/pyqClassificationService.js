import { GoogleGenAI } from '@google/genai';
import { getGeminiApiKey } from '../ai/aiConfig.js';
import { cleanAndExtractJson } from '../ai/aiResponseValidator.js';
import { resolveStandardChapter } from '../../utils/chapterResolver.js';

const EXAM_ALLOWED_SUBJECTS = {
  NEET: ['Physics', 'Chemistry', 'Botany', 'Zoology'],
  JEE: ['Physics', 'Chemistry', 'Mathematics'],
};

function normName(str = '') {
  return String(str || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlapScore(a, b) {
  const ta = new Set(normName(a).split(' ').filter((t) => t.length > 2));
  const tb = new Set(normName(b).split(' ').filter((t) => t.length > 2));
  if (!ta.size || !tb.size) return 0;
  let hits = 0;
  for (const t of ta) if (tb.has(t)) hits++;
  return hits / Math.max(ta.size, tb.size);
}

/**
 * Loads existing subjects, chapters, and topics from PostgreSQL as the
 * single authoritative classification source.
 */
export async function loadCurriculumCatalog(dbPool) {
  const [subjRes, chapRes, topicRes] = await Promise.all([
    dbPool.query(`SELECT id, name, slug FROM subjects WHERE active = TRUE ORDER BY id ASC`),
    dbPool.query(`SELECT id, subject_id, name, position FROM chapters ORDER BY subject_id ASC, position ASC, id ASC`),
    dbPool.query(`SELECT id, chapter_id, name, position FROM topics ORDER BY chapter_id ASC, position ASC, id ASC`),
  ]);

  return {
    subjects: subjRes.rows || [],
    chapters: chapRes.rows || [],
    topics: topicRes.rows || [],
  };
}

/**
 * Matches a suggested subject string strictly against existing `subjects` rows.
 * Never creates duplicate subjects.
 */
export function matchSubjectInCatalog(catalog, examType = 'NEET', suggestedSubject = '') {
  const allowed = EXAM_ALLOWED_SUBJECTS[String(examType || 'NEET').toUpperCase()] || EXAM_ALLOWED_SUBJECTS.NEET;
  const subjects = catalog?.subjects || [];
  const normSug = normName(suggestedSubject);
  if (!normSug) return null;

  // Map common aliases (e.g. Biology -> Botany/Zoology for NEET)
  const aliasMap = {
    maths: 'mathematics',
    math: 'mathematics',
    phys: 'physics',
    chem: 'chemistry',
    bio: examType === 'NEET' ? 'botany' : 'botany',
  };
  const resolvedSug = aliasMap[normSug] || normSug;

  // Prefer subjects allowed for this exam type
  const scoped = subjects.filter((s) => allowed.some((a) => normName(a) === normName(s.name)));
  const poolList = scoped.length > 0 ? scoped : subjects;

  const exact = poolList.find((s) => normName(s.name) === resolvedSug);
  if (exact) return exact;

  const partial = poolList.find((s) => normName(s.name).includes(resolvedSug) || resolvedSug.includes(normName(s.name)));
  return partial || null;
}

/**
 * Matches a suggested chapter (or question text via chapterResolver) strictly against
 * existing `chapters` rows for the matched subject. Never creates duplicate chapters.
 */
export function matchChapterInCatalog(catalog, subjectRow, suggestedChapter = '', questionText = '') {
  if (!subjectRow) return null;
  const subjectChapters = (catalog?.chapters || []).filter((c) => Number(c.subject_id) === Number(subjectRow.id));
  if (subjectChapters.length === 0) return null;

  const candidates = [];
  if (suggestedChapter) candidates.push(suggestedChapter);
  const resolved = resolveStandardChapter(questionText || '', subjectRow.name, suggestedChapter || '');
  if (resolved && !candidates.includes(resolved)) candidates.push(resolved);

  for (const cand of candidates) {
    const nc = normName(cand);
    if (!nc) continue;
    const exact = subjectChapters.find((c) => normName(c.name) === nc);
    if (exact) return exact;
  }

  // Fuzzy / token overlap match against existing chapters
  let best = null;
  let bestScore = 0;
  for (const cand of candidates) {
    for (const ch of subjectChapters) {
      const score = tokenOverlapScore(cand, ch.name);
      if (score > bestScore) {
        bestScore = score;
        best = ch;
      }
    }
  }
  return bestScore >= 0.45 ? best : null;
}

/**
 * Matches a suggested topic strictly against existing `topics` rows under `chapterRow`.
 */
export function matchTopicInCatalog(catalog, chapterRow, suggestedTopic = '') {
  if (!chapterRow || !suggestedTopic) return null;
  const chapterTopics = (catalog?.topics || []).filter((t) => Number(t.chapter_id) === Number(chapterRow.id));
  const nt = normName(suggestedTopic);
  if (!nt) return null;

  return (
    chapterTopics.find((t) => normName(t.name) === nt) ||
    chapterTopics.find((t) => normName(t.name).includes(nt) || nt.includes(normName(t.name))) ||
    null
  );
}

/**
 * Validates extracted question fields, options, formulas, diagrams, answer-key alignment,
 * and DB subject/chapter IDs.
 */
export function validateExtractedQuestionItem(item, catalog) {
  const warnings = [];
  const qType = String(item.question_type || 'mcq').toLowerCase();

  if (!item.question_text || String(item.question_text).trim().length < 5) {
    warnings.push('Question text is missing or too short.');
  }

  // Balanced LaTeX $ delimiter check
  const dollarCount = (String(item.question_text || '').match(/(?<!\\)\$/g) || []).length;
  if (dollarCount % 2 !== 0) {
    warnings.push('Unbalanced LaTeX $ delimiter detected in question text.');
  }

  // Option & answer-key alignment validation
  const opts = Array.isArray(item.options) ? item.options : [];
  if (qType === 'mcq' || qType === 'single_choice' || qType === 'assertion_reason' || qType === 'match_the_following') {
    if (opts.length < 2) {
      warnings.push('MCQ/objective question has fewer than 2 extracted options.');
    }
    if (item.correct_index === null || item.correct_index === undefined || Number.isNaN(Number(item.correct_index))) {
      warnings.push('Missing answer key (correct option) for objective question.');
    } else if (opts.length > 0 && (Number(item.correct_index) < 0 || Number(item.correct_index) >= opts.length)) {
      warnings.push(`Answer key index (${item.correct_index}) is out of range for ${opts.length} options.`);
    }
  } else if (qType === 'multi_select') {
    const idxs = Array.isArray(item.correct_indices) ? item.correct_indices : [];
    if (opts.length < 2) warnings.push('Multiple-correct question has fewer than 2 options.');
    if (idxs.length === 0) warnings.push('Missing answer key indices for multiple-correct question.');
  } else if (qType === 'numerical' || qType === 'integer') {
    if (item.numeric_answer === null || item.numeric_answer === undefined || Number.isNaN(Number(item.numeric_answer))) {
      warnings.push('Missing numeric answer for numerical/integer question.');
    }
  }

  // Validate subject_id & chapter_id against live DB catalog
  const validSubject = item.subject_id
    ? (catalog?.subjects || []).find((s) => Number(s.id) === Number(item.subject_id))
    : null;
  if (!validSubject) {
    warnings.push('Subject could not be matched to an existing Edvedum subject ID.');
  }

  const validChapter = item.chapter_id
    ? (catalog?.chapters || []).find(
        (c) => Number(c.id) === Number(item.chapter_id) && (!validSubject || Number(c.subject_id) === Number(validSubject.id))
      )
    : null;
  if (!validChapter) {
    warnings.push('Primary chapter could not be matched to an existing Edvedum chapter ID.');
  }

  const confidence = Number(item.classification_confidence ?? 0);
  if (confidence < 0.75) {
    warnings.push(`Low AI classification confidence (${Math.round(confidence * 100)}%).`);
  }

  return {
    valid: warnings.length === 0,
    warnings,
    // Admin verification is ALWAYS required before publishing; this flags uncertain items for prioritized review
    needs_manual_review: warnings.length > 0 || confidence < 0.85,
  };
}

function deterministicFallbackClassify(q, examType, catalog) {
  const text = `${q.question_text || ''} ${(q.options || []).join(' ')}`.toLowerCase();
  let guessedSubject = q.subject || '';
  if (!guessedSubject) {
    if (/\b(integral|derivative|matrix|determinant|parabola|ellipse|hyperbola|binomial|vector|probability|limit)\b/i.test(text)) {
      guessedSubject = examType === 'JEE' ? 'Mathematics' : 'Physics';
    } else if (/\b(cell|dna|rna|plant|photosynthesis|xylem|phloem|mitosis|meiosis|ecosystem|flower|seed)\b/i.test(text)) {
      guessedSubject = examType === 'NEET' ? 'Botany' : 'Chemistry';
    } else if (/\b(heart|kidney|neuron|hormone|blood|enzyme|muscle|digest|nephron|embryo|animal)\b/i.test(text)) {
      guessedSubject = examType === 'NEET' ? 'Zoology' : 'Chemistry';
    } else if (/\b(reaction|molarity|enthalpy|orbital|hybridization|alkane|alkene|benzene|acid|base|ph|electrolysis|mole)\b/i.test(text)) {
      guessedSubject = 'Chemistry';
    } else {
      guessedSubject = 'Physics';
    }
  }

  const subjectRow = matchSubjectInCatalog(catalog, examType, guessedSubject);
  const chapterRow = matchChapterInCatalog(catalog, subjectRow, q.chapter || '', q.question_text || '');
  const topicRow = matchTopicInCatalog(catalog, chapterRow, q.topic || '');

  return {
    ai_suggested_subject: subjectRow?.name || guessedSubject || null,
    ai_suggested_chapter: chapterRow?.name || q.chapter || null,
    ai_suggested_topic: topicRow?.name || q.topic || null,
    subject_id: subjectRow?.id || null,
    chapter_id: chapterRow?.id || null,
    secondary_chapter_ids: [],
    topic_id: topicRow?.id || null,
    topic_name: topicRow?.name || q.topic || null,
    question_type: q.question_type || 'mcq',
    difficulty: q.difficulty || 'medium',
    classification_confidence: chapterRow ? 0.72 : subjectRow ? 0.55 : 0.35,
    classification_rationale: chapterRow
      ? 'Matched against existing Edvedum chapter rules.'
      : 'Heuristic subject match; requires admin chapter verification.',
  };
}

/**
 * Classifies a batch of extracted PYQ questions using Gemini (when available) + strict DB catalog mapping.
 */
export async function classifyPyqQuestionsWithAi({
  questions = [],
  examType = 'NEET',
  catalog,
  aiClient = null,
}) {
  if (!Array.isArray(questions) || questions.length === 0) return [];
  const normExam = String(examType || 'NEET').toUpperCase();
  const allowedSubjects = EXAM_ALLOWED_SUBJECTS[normExam] || EXAM_ALLOWED_SUBJECTS.NEET;

  const compactChapters = {};
  for (const subjName of allowedSubjects) {
    const sRow = matchSubjectInCatalog(catalog, normExam, subjName);
    if (sRow) {
      compactChapters[sRow.name] = (catalog.chapters || [])
        .filter((c) => Number(c.subject_id) === Number(sRow.id))
        .map((c) => c.name);
    }
  }

  const client = aiClient || (getGeminiApiKey() ? new GoogleGenAI({ apiKey: getGeminiApiKey() }) : null);
  let aiResultsByOrder = new Map();

  if (client) {
    try {
      const promptPayload = questions.map((q, i) => ({
        index: i + 1,
        original_question_number: q.original_question_number || String(i + 1),
        question_type: q.question_type || 'mcq',
        question_text: String(q.question_text || '').slice(0, 800),
        options: Array.isArray(q.options) ? q.options.slice(0, 4).map((o) => String(o).slice(0, 200)) : [],
      }));

      const instruction = `You are an expert ${normExam} academic classifier for Edvedum.
Classify each question strictly using ONLY the provided Subject and Chapter names from the Edvedum catalog.
DO NOT invent new subject or chapter names.

Allowed Subjects & Chapters Catalog:
${JSON.stringify(compactChapters)}

Questions:
${JSON.stringify(promptPayload)}

Return STRICT JSON array with one object per question:
[
  {
    "index": number,
    "subject": "exact subject name from catalog",
    "chapter": "exact chapter name from catalog",
    "secondary_chapters": ["optional secondary exact chapter names"],
    "topic": "concise specific topic",
    "question_type": "mcq | multi_select | numerical | integer | assertion_reason | match_the_following",
    "difficulty": "easy | medium | hard",
    "confidence": number between 0 and 1,
    "rationale": "short 1-sentence reason"
  }
]`;

      const response = await Promise.race([
        client.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: [{ role: 'user', parts: [{ text: instruction }] }],
          config: { temperature: 0.1, responseMimeType: 'application/json' },
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('PYQ classification timeout')), 35000)),
      ]);

      const textOut = response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const parsed = cleanAndExtractJson(textOut);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && Number.isFinite(Number(item.index))) {
            aiResultsByOrder.set(Number(item.index), item);
          }
        }
      }
    } catch (err) {
      console.warn('[PYQ Classification] AI fallback to deterministic classifier:', err.message);
    }
  }

  return questions.map((q, idx) => {
    const ai = aiResultsByOrder.get(idx + 1);
    if (!ai) {
      const fb = deterministicFallbackClassify(q, normExam, catalog);
      const val = validateExtractedQuestionItem({ ...q, ...fb }, catalog);
      return { ...fb, validation_warnings: val.warnings, needs_manual_review: val.needs_manual_review };
    }

    const subjectRow = matchSubjectInCatalog(catalog, normExam, ai.subject || q.subject || '');
    const chapterRow = matchChapterInCatalog(catalog, subjectRow, ai.chapter || q.chapter || '', q.question_text || '');
    const topicRow = matchTopicInCatalog(catalog, chapterRow, ai.topic || q.topic || '');

    const secondaryIds = [];
    if (Array.isArray(ai.secondary_chapters)) {
      for (const secName of ai.secondary_chapters) {
        const secRow = matchChapterInCatalog(catalog, subjectRow, secName, '');
        if (secRow && (!chapterRow || Number(secRow.id) !== Number(chapterRow.id)) && !secondaryIds.includes(secRow.id)) {
          secondaryIds.push(secRow.id);
        }
      }
    }

    const rawConf = Number(ai.confidence ?? 0.6);
    const calibratedConf = !subjectRow || !chapterRow ? Math.min(rawConf, 0.5) : Math.max(0, Math.min(1, rawConf));

    const classified = {
      ai_suggested_subject: ai.subject || subjectRow?.name || null,
      ai_suggested_chapter: ai.chapter || chapterRow?.name || null,
      ai_suggested_topic: ai.topic || topicRow?.name || null,
      subject_id: subjectRow?.id || null,
      chapter_id: chapterRow?.id || null,
      secondary_chapter_ids: secondaryIds,
      topic_id: topicRow?.id || null,
      topic_name: topicRow?.name || ai.topic || q.topic || null,
      question_type: ai.question_type || q.question_type || 'mcq',
      difficulty: ['easy', 'medium', 'hard'].includes(String(ai.difficulty || '').toLowerCase())
        ? String(ai.difficulty).toLowerCase()
        : (q.difficulty || 'medium'),
      classification_confidence: Number(calibratedConf.toFixed(3)),
      classification_rationale: String(ai.rationale || '').trim(),
    };

    const val = validateExtractedQuestionItem({ ...q, ...classified }, catalog);
    return {
      ...classified,
      validation_warnings: val.warnings,
      needs_manual_review: val.needs_manual_review,
    };
  });
}
