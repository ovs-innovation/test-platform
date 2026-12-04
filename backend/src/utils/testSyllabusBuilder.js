import { isNeetTest, normalizeNeetAssessmentPayload, normalizeNeetSubject } from './neetPattern.js';
import { resolveStandardChapter, isSpecificSubtopic } from './chapterResolver.js';

const PLACEHOLDER_RE = /^(proctored\s+neet\s*\/?\s*jee|standard\s+cbt|syllabus\s+configured|mock\s+test)/i;
const GENERIC_VALUES = new Set(['general', 'unknown', 'na', 'n/a', 'none', 'null', 'undefined', 'other', 'misc']);

const NEET_SUBJECT_ORDER = ['Physics', 'Chemistry', 'Botany', 'Zoology', 'Biology', 'Mathematics'];
const JEE_SUBJECT_ORDER = ['Physics', 'Chemistry', 'Mathematics', 'Botany', 'Zoology', 'Biology'];

function cleanText(val) {
  if (val == null) return '';
  return String(val).replace(/\s+/g, ' ').trim();
}

function isGenericValue(val) {
  const s = cleanText(val).toLowerCase();
  return !s || GENERIC_VALUES.has(s);
}

function canonicalizeSubjectName(raw, fallback = 'General') {
  const cleaned = cleanText(raw);
  if (!cleaned || isGenericValue(cleaned)) return fallback;
  const norm = normalizeNeetSubject(cleaned);
  if (norm) return norm;
  // Title-case unknown custom subject names (avoid generic "Section A" labels unless unavoidable)
  if (/^section\s+[a-d0-9]+$/i.test(cleaned)) return fallback;
  return cleaned;
}

function addUniqueTopic(topicList, seenLower, candidate, chapterName) {
  const cleaned = cleanText(candidate);
  if (!cleaned || isGenericValue(cleaned)) return;
  if (cleaned.length > 140) return;
  if (!isSpecificSubtopic(cleaned, chapterName)) return;
  const key = cleaned.toLowerCase();
  if (seenLower.has(key)) return;
  seenLower.add(key);
  topicList.push(cleaned);
}

function sortSubjects(subjectsList, examType) {
  const order = examType === 'NEET' ? NEET_SUBJECT_ORDER : JEE_SUBJECT_ORDER;
  return [...subjectsList].sort((a, b) => {
    const idxA = order.findIndex((s) => s.toLowerCase() === a.subject.toLowerCase());
    const idxB = order.findIndex((s) => s.toLowerCase() === b.subject.toLowerCase());
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    if (a.subject === 'General') return 1;
    if (b.subject === 'General') return -1;
    return a.subject.localeCompare(b.subject);
  });
}

/**
 * Parses a freeform `tests.syllabus` string into structured subject/chapter groups
 * when question-level chapter/topic metadata is unavailable (e.g., PDF-only papers).
 */
function parseRawSyllabusText(rawSyllabus = '', examType = 'GENERAL', assessmentTitle = '') {
  const text = cleanText(rawSyllabus);
  if (!text || PLACEHOLDER_RE.test(text)) return [];

  const chunks = String(rawSyllabus)
    .split(/[\n|;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const subjectMap = new Map();

  const ensureSubject = (subjName) => {
    const canon = canonicalizeSubjectName(subjName, 'Syllabus');
    if (!subjectMap.has(canon)) {
      subjectMap.set(canon, {
        subject: canon,
        questionCount: 0,
        chapters: [],
        seenChapters: new Set(),
      });
    }
    return subjectMap.get(canon);
  };

  for (const chunk of chunks) {
    const colonIdx = chunk.indexOf(':');
    if (colonIdx > 0 && colonIdx < 40) {
      const left = chunk.slice(0, colonIdx).trim();
      const right = chunk.slice(colonIdx + 1).trim();
      const canonSubj = canonicalizeSubjectName(left, '');
      if (canonSubj && right) {
        const entry = ensureSubject(canonSubj);
        const chapterTokens = right
          .split(/[,•]+/)
          .map((t) => cleanText(t))
          .filter((t) => t && !isGenericValue(t));
        for (const ch of chapterTokens) {
          const chKey = ch.toLowerCase();
          if (!entry.seenChapters.has(chKey)) {
            entry.seenChapters.add(chKey);
            entry.chapters.push({ name: ch, questionCount: 0, topics: [] });
          }
        }
        continue;
      }
    }

    // No explicit "Subject:" prefix — infer subject from text/title or fall back cleanly
    const inferredSubj =
      normalizeNeetSubject(chunk) ||
      normalizeNeetSubject(assessmentTitle) ||
      (examType === 'GENERAL' ? 'Chapters' : 'Core Syllabus');
    const entry = ensureSubject(inferredSubj);
    const chapterTokens = chunk
      .split(/[,•]+/)
      .map((t) => cleanText(t))
      .filter((t) => t && !isGenericValue(t));
    for (const ch of chapterTokens) {
      const chKey = ch.toLowerCase();
      if (!entry.seenChapters.has(chKey)) {
        entry.seenChapters.add(chKey);
        entry.chapters.push({ name: ch, questionCount: 0, topics: [] });
      }
    }
  }

  return sortSubjects(
    [...subjectMap.values()].map(({ subject, questionCount, chapters }) => ({
      subject,
      questionCount,
      chapters,
    })),
    examType
  );
}

/**
 * Builds a complete, student-safe Test Syllabus summary from test questions, sections, and syllabus text.
 * Never exposes question stems, options, or answers.
 */
export function buildTestSyllabus({ assessment = {}, questions = [], sections = [], rawSyllabus = '' } = {}) {
  const effectiveSyllabusText = cleanText(rawSyllabus || assessment.syllabus || '');
  const isOverviewUseful = Boolean(effectiveSyllabusText && !PLACEHOLDER_RE.test(effectiveSyllabusText));

  const hasQuestions = Array.isArray(questions) && questions.length > 0;
  const isNeet = isNeetTest({ ...assessment, syllabus: effectiveSyllabusText }, questions);
  const hasMathQuestion =
    hasQuestions &&
    questions.some((q) => normalizeNeetSubject(q.subject || q.subject_name || q.bank_category || q.section_name || '') === 'Mathematics');

  const examType = isNeet
    ? 'NEET'
    : (hasMathQuestion || /\bjee\b/i.test(`${assessment.test_type || ''} ${assessment.title || ''} ${effectiveSyllabusText}`))
    ? 'JEE'
    : 'GENERAL';

  let normalizedQuestions = Array.isArray(questions) ? questions : [];
  if (hasQuestions) {
    const normalized = normalizeNeetAssessmentPayload({ ...assessment, syllabus: effectiveSyllabusText }, questions, sections);
    if (Array.isArray(normalized?.questions) && normalized.questions.length > 0) {
      normalizedQuestions = normalized.questions;
    }
  }

  const subjectGroups = new Map();

  for (const q of normalizedQuestions) {
    const rawSubj = q.subject || q.subject_name || q.bank_category || q.section_name || '';
    const subjectName = canonicalizeSubjectName(rawSubj, 'General');

    if (!subjectGroups.has(subjectName)) {
      subjectGroups.set(subjectName, {
        subject: subjectName,
        questionCount: 0,
        chaptersMap: new Map(),
      });
    }
    const subjGroup = subjectGroups.get(subjectName);
    subjGroup.questionCount += 1;

    const rawChapter = cleanText(q.chapter || q.chapter_name || '');
    const rawTopic = cleanText(q.topic || '');
    const rawSubtopic = cleanText(q.subtopic || '');

    const resolvedChapter = resolveStandardChapter(
      subjectName === 'General' ? '' : subjectName,
      rawTopic,
      q.question_text || '',
      rawChapter,
      q.id
    );
    const chapterName = cleanText(resolvedChapter) || 'General';
    const chapterKey = chapterName.toLowerCase();

    if (!subjGroup.chaptersMap.has(chapterKey)) {
      subjGroup.chaptersMap.set(chapterKey, {
        name: chapterName,
        questionCount: 0,
        topics: [],
        seenTopics: new Set(),
      });
    }

    const chGroup = subjGroup.chaptersMap.get(chapterKey);
    chGroup.questionCount += 1;

    addUniqueTopic(chGroup.topics, chGroup.seenTopics, rawTopic, chapterName);
    addUniqueTopic(chGroup.topics, chGroup.seenTopics, rawSubtopic, chapterName);
    // Also surface comma/semicolon-delimited chapter hint if rawChapter was itself a specific topic under an overarching resolved chapter
    if (rawChapter && isSpecificSubtopic(rawChapter, chapterName)) {
      addUniqueTopic(chGroup.topics, chGroup.seenTopics, rawChapter, chapterName);
    }
  }

  let subjects = sortSubjects(
    [...subjectGroups.values()].map((sg) => {
      const chapters = [...sg.chaptersMap.values()]
        .map(({ name, questionCount, topics }) => ({
          name,
          questionCount,
          topics: [...topics].sort((a, b) => a.localeCompare(b)),
        }))
        .sort((a, b) => {
          if (a.name === 'General' && b.name !== 'General') return 1;
          if (b.name === 'General' && a.name !== 'General') return -1;
          if (b.questionCount !== a.questionCount) return b.questionCount - a.questionCount;
          return a.name.localeCompare(b.name);
        });

      return {
        subject: sg.subject,
        questionCount: sg.questionCount,
        chapters,
      };
    }),
    examType
  );

  // Check if all extracted chapters collapsed into only 'General' without meaningful metadata
  const hasRealChaptersOrTopics = subjects.some((s) =>
    s.chapters.some((c) => !isGenericValue(c.name) || c.topics.length > 0)
  );

  let source = hasQuestions ? 'questions' : 'none';

  // If no questions or only uncategorized 'General' placeholders exist, enrich/fallback from tests.syllabus text
  if ((!hasQuestions || !hasRealChaptersOrTopics) && isOverviewUseful) {
    const parsedFromText = parseRawSyllabusText(
      effectiveSyllabusText,
      examType,
      assessment.title || assessment.test_name || ''
    );
    if (parsedFromText.length > 0) {
      subjects = parsedFromText;
      source = 'test_syllabus';
    }
  } else if (!hasQuestions && Array.isArray(sections) && sections.length > 0) {
    const fromSections = [];
    const seenSec = new Set();
    for (const sec of sections) {
      const sName = canonicalizeSubjectName(sec.name, '');
      if (sName && !seenSec.has(sName.toLowerCase())) {
        seenSec.add(sName.toLowerCase());
        fromSections.push({ subject: sName, questionCount: 0, chapters: [] });
      }
    }
    if (fromSections.length > 0) {
      subjects = sortSubjects(fromSections, examType);
      source = 'sections';
    }
  }

  const totalChapters = subjects.reduce(
    (sum, s) => sum + s.chapters.filter((c) => !isGenericValue(c.name)).length,
    0
  );
  const totalTopics = subjects.reduce(
    (sum, s) => sum + s.chapters.reduce((cSum, c) => cSum + c.topics.length, 0),
    0
  );

  return {
    examType,
    source,
    overview: isOverviewUseful ? effectiveSyllabusText : null,
    totalQuestions: normalizedQuestions.length,
    totalChapters,
    totalTopics,
    subjects,
  };
}
