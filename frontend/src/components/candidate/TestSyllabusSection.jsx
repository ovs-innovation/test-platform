import { useMemo, useState } from 'react';
import { BookOpenCheck, Layers, Tag, ChevronDown, ChevronUp } from 'lucide-react';

const SUBJECT_THEMES = {
  Physics: {
    badge: 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800',
    accent: 'border-t-4 border-t-blue-500',
    pill: 'bg-blue-50 text-blue-700 border-blue-200/80 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800/70',
    dot: 'bg-blue-500',
  },
  Chemistry: {
    badge: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
    accent: 'border-t-4 border-t-amber-500',
    pill: 'bg-amber-50 text-amber-800 border-amber-200/80 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-800/70',
    dot: 'bg-amber-500',
  },
  Botany: {
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    accent: 'border-t-4 border-t-emerald-500',
    pill: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800/70',
    dot: 'bg-emerald-500',
  },
  Zoology: {
    badge: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
    accent: 'border-t-4 border-t-rose-500',
    pill: 'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-900/30 dark:text-rose-300 dark:border-rose-800/70',
    dot: 'bg-rose-500',
  },
  Biology: {
    badge: 'bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
    accent: 'border-t-4 border-t-teal-500',
    pill: 'bg-teal-50 text-teal-700 border-teal-200/80 dark:bg-teal-900/30 dark:text-teal-300 dark:border-teal-800/70',
    dot: 'bg-teal-500',
  },
  Mathematics: {
    badge: 'bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800',
    accent: 'border-t-4 border-t-violet-500',
    pill: 'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-900/30 dark:text-violet-300 dark:border-violet-800/70',
    dot: 'bg-violet-500',
  },
  DEFAULT: {
    badge: 'bg-slate-100 text-slate-800 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
    accent: 'border-t-4 border-t-indigo-500',
    pill: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    dot: 'bg-indigo-500',
  },
};

function getTheme(subject = '') {
  return SUBJECT_THEMES[subject] || SUBJECT_THEMES.DEFAULT;
}

export default function TestSyllabusSection({ syllabusDetails, fallbackSyllabus = '' }) {
  const [selectedSubject, setSelectedSubject] = useState('ALL');
  const [expanded, setExpanded] = useState(true);

  const subjects = useMemo(
    () => (Array.isArray(syllabusDetails?.subjects) ? syllabusDetails.subjects : []),
    [syllabusDetails]
  );

  const overviewText = syllabusDetails?.overview || fallbackSyllabus || '';
  const examType = syllabusDetails?.examType || 'GENERAL';
  const totalChapters = Number(syllabusDetails?.totalChapters || 0);
  const totalTopics = Number(syllabusDetails?.totalTopics || 0);

  const visibleSubjects = useMemo(() => {
    if (selectedSubject === 'ALL') return subjects;
    return subjects.filter((s) => s.subject === selectedSubject);
  }, [subjects, selectedSubject]);

  const examBadgeLabel =
    examType === 'NEET'
      ? 'NEET Subject-Wise Syllabus'
      : examType === 'JEE'
      ? 'JEE Subject-Wise Syllabus'
      : 'Subject-Wise Syllabus';

  return (
    <section
      aria-label="Test Syllabus"
      className="mt-5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-xs overflow-hidden"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-[#f3f6fb] dark:bg-slate-800/80 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-xs">
            <BookOpenCheck className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">
                Test Syllabus
              </h2>
              <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                {examBadgeLabel}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Complete chapters and topics covered in this test for quick revision before starting
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {subjects.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
              <span className="rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-slate-700 dark:text-slate-200">
                {subjects.length} {subjects.length === 1 ? 'Subject' : 'Subjects'}
              </span>
              {totalChapters > 0 && (
                <span className="rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-slate-700 dark:text-slate-200">
                  {totalChapters} {totalChapters === 1 ? 'Chapter' : 'Chapters'}
                </span>
              )}
              {totalTopics > 0 && (
                <span className="rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-slate-700 dark:text-slate-200">
                  {totalTopics} {totalTopics === 1 ? 'Topic' : 'Topics'}
                </span>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            {expanded ? (
              <>
                <span>Hide</span>
                <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                <span>Show</span>
                <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-4 space-y-4">
          {/* Syllabus Overview Line (when provided in test metadata) */}
          {overviewText && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed font-medium">
              <span className="font-extrabold uppercase tracking-wider text-[10px] text-slate-500 dark:text-slate-400 mr-2">
                Syllabus Summary:
              </span>
              <span>{overviewText}</span>
            </div>
          )}

          {/* Subject Filter Pills (when multiple subjects exist) */}
          {subjects.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedSubject('ALL')}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition cursor-pointer border ${
                  selectedSubject === 'ALL'
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-blue-600 dark:border-blue-600'
                    : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                }`}
              >
                All Subjects ({subjects.length})
              </button>
              {subjects.map((sub) => {
                const isSelected = selectedSubject === sub.subject;
                const theme = getTheme(sub.subject);
                return (
                  <button
                    key={sub.subject}
                    type="button"
                    onClick={() => setSelectedSubject(sub.subject)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold transition cursor-pointer border ${
                      isSelected
                        ? `${theme.badge} ring-1 ring-current`
                        : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {sub.subject}
                    {sub.questionCount > 0 ? ` (${sub.questionCount} Qs)` : ''}
                  </button>
                );
              })}
            </div>
          )}

          {/* Subject-Wise Cards */}
          {visibleSubjects.length > 0 ? (
            <div className={`grid gap-3.5 ${visibleSubjects.length > 1 ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
              {visibleSubjects.map((sub) => {
                const theme = getTheme(sub.subject);
                const chapters = Array.isArray(sub.chapters) ? sub.chapters : [];

                return (
                  <div
                    key={sub.subject}
                    className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 ${theme.accent}`}
                  >
                    <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
                      <div className="flex items-center gap-2">
                        <span className={`h-2.5 w-2.5 rounded-full ${theme.dot}`} />
                        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                          {sub.subject}
                        </h3>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {chapters.length > 0 && (
                          <span className={`rounded-md border px-2 py-0.5 text-[10px] font-extrabold ${theme.badge}`}>
                            {chapters.length} {chapters.length === 1 ? 'Chapter' : 'Chapters'}
                          </span>
                        )}
                        {sub.questionCount > 0 && (
                          <span className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:text-slate-200">
                            {sub.questionCount} Qs
                          </span>
                        )}
                      </div>
                    </div>

                    {chapters.length > 0 ? (
                      <ul className="mt-2.5 space-y-2.5">
                        {chapters.map((ch, idx) => (
                          <li
                            key={`${sub.subject}-${ch.name}-${idx}`}
                            className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0d1424] px-3 py-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2 min-w-0">
                                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-black text-slate-600 dark:text-slate-300">
                                  {idx + 1}
                                </span>
                                <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100 leading-snug">
                                  {ch.name}
                                </span>
                              </div>
                              {ch.questionCount > 0 && (
                                <span className="shrink-0 text-[10px] font-bold text-slate-500 dark:text-slate-400">
                                  {ch.questionCount} {ch.questionCount === 1 ? 'Q' : 'Qs'}
                                </span>
                              )}
                            </div>

                            {Array.isArray(ch.topics) && ch.topics.length > 0 && (
                              <div className="mt-2 pl-6">
                                <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                                  <Tag className="h-3 w-3" />
                                  <span>Topics Covered</span>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {ch.topics.map((topic) => (
                                    <span
                                      key={topic}
                                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${theme.pill}`}
                                    >
                                      {topic}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                        Questions included from {sub.subject} curriculum.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-2.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 px-3.5 py-3 text-xs font-medium text-slate-600 dark:text-slate-400">
              <Layers className="h-4 w-4 shrink-0 text-slate-400" />
              <span>
                {overviewText
                  ? 'Refer to the syllabus summary above for complete test coverage.'
                  : 'Complete test coverage follows the configured exam syllabus and attached instructions.'}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
