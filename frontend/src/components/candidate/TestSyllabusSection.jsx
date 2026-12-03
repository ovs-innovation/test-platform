import { BookOpenCheck } from 'lucide-react';

const SUBJECT_DOTS = {
  Physics: 'bg-blue-500',
  Chemistry: 'bg-amber-500',
  Botany: 'bg-emerald-500',
  Zoology: 'bg-rose-500',
  Biology: 'bg-teal-500',
  Mathematics: 'bg-violet-500',
  DEFAULT: 'bg-indigo-500',
};

export default function TestSyllabusSection({ syllabusDetails, fallbackSyllabus = '' }) {
  const subjects = Array.isArray(syllabusDetails?.subjects) ? syllabusDetails.subjects : [];
  const overviewText = String(syllabusDetails?.overview || fallbackSyllabus || '').trim();
  const examType = syllabusDetails?.examType || 'GENERAL';

  const examLabel =
    examType === 'NEET'
      ? 'NEET Syllabus'
      : examType === 'JEE'
      ? 'JEE Syllabus'
      : null;

  return (
    <section
      aria-label="Test Syllabus"
      className="mt-5 overflow-hidden rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-xs"
    >
      {/* Clean Single-Row Header matching Test Details Table */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-300 dark:border-slate-700 bg-[#f3f6fb] dark:bg-slate-800/80 px-4 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <BookOpenCheck className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
          <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white truncate">
            Test Syllabus
          </h2>
        </div>

        {examLabel && (
          <span className="shrink-0 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 text-[11px] font-bold text-blue-700 dark:text-blue-300">
            {examLabel}
          </span>
        )}
      </div>

      {/* Aligned Two-Column Syllabus Table */}
      <div className="divide-y divide-slate-200 dark:divide-slate-700/80">
        {overviewText && (
          <div className="sm:flex items-stretch">
            <div className="sm:w-40 shrink-0 px-4 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-300 bg-slate-50/70 dark:bg-slate-900/50 sm:border-r border-slate-200 dark:border-slate-800 flex items-center">
              Coverage
            </div>
            <div className="flex-1 px-4 py-2.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 leading-relaxed">
              {overviewText}
            </div>
          </div>
        )}

        {subjects.length > 0 ? (
          subjects.map((sub) => {
            const dotColor = SUBJECT_DOTS[sub.subject] || SUBJECT_DOTS.DEFAULT;
            const chapters = Array.isArray(sub.chapters) ? sub.chapters : [];

            return (
              <div key={sub.subject} className="sm:flex items-stretch">
                <div className="sm:w-40 shrink-0 px-4 py-3 bg-slate-50/70 dark:bg-slate-900/50 sm:border-r border-slate-200 dark:border-slate-800 flex items-start gap-2">
                  <span className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${dotColor}`} />
                  <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {sub.subject}
                  </span>
                </div>

                <div className="flex-1 px-4 py-3 space-y-2.5">
                  {chapters.length > 0 ? (
                    chapters.map((ch, idx) => (
                      <div
                        key={`${sub.subject}-${ch.name}-${idx}`}
                        className="text-xs sm:text-sm leading-snug"
                      >
                        <div className="font-bold text-slate-900 dark:text-slate-100">
                          {ch.name}
                        </div>
                        {Array.isArray(ch.topics) && ch.topics.length > 0 && (
                          <div className="mt-0.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                            <span className="text-slate-500 dark:text-slate-400 font-semibold">Topics:</span>{' '}
                            {ch.topics.join(', ')}
                          </div>
                        )}
                      </div>
                    ))
                  ) : (
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Core {sub.subject} curriculum covered
                    </span>
                  )}
                </div>
              </div>
            );
          })
        ) : !overviewText ? (
          <div className="px-4 py-3 text-xs font-medium text-slate-600 dark:text-slate-400">
            Refer to test instructions for complete syllabus details.
          </div>
        ) : null}
      </div>
    </section>
  );
}
