import {
  Award,
  CheckCircle2,
  AlertCircle,
  BookOpen,
  Lightbulb,
  Target,
  ShieldAlert,
  Info,
} from 'lucide-react';

export default function PaperCheckingReportView({
  report,
  isDarkMode = true,
}) {
  if (!report || !report.metrics) return null;

  const m = report.metrics;
  const subjects = Array.isArray(report.subject_summary) ? report.subject_summary : [];
  const topics = Array.isArray(report.topic_analysis) ? report.topic_analysis : [];
  const questions = Array.isArray(report.question_breakdown) ? report.question_breakdown : [];
  const mistakes = Array.isArray(report.mistakes_breakdown) ? report.mistakes_breakdown : [];
  const strengths = Array.isArray(report.verified_strengths) ? report.verified_strengths : [];
  const priorities = Array.isArray(report.priority_topics) ? report.priority_topics : [];
  const learnMore = Array.isArray(report.what_to_learn_more) ? report.what_to_learn_more : [];
  const studyPlan = Array.isArray(report.next_step_study_plan) ? report.next_step_study_plan : [];
  const avoidTips = Array.isArray(report.what_to_avoid_next_time) ? report.what_to_avoid_next_time : [];
  const teacherRemarks = typeof report.teacher_remarks === 'string' ? report.teacher_remarks.trim() : '';

  const isAuto = isDarkMode === 'auto';
  const cardCls = isAuto
    ? 'rounded-2xl border p-4 sm:p-5 bg-white dark:bg-[#0d1424] border-slate-200/90 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
    : `rounded-2xl border p-4 sm:p-5 ${isDarkMode ? 'bg-[#111a33] border-[#22305a] text-[#eef1fb]' : 'bg-white border-[#dfe4f1] text-[#121933] shadow-2xs'}`;
  const subCardCls = isAuto
    ? 'rounded-xl border p-3.5 bg-slate-50/80 dark:bg-slate-900/60 border-slate-200/80 dark:border-slate-800 text-slate-900 dark:text-slate-100'
    : `rounded-xl border p-3.5 ${isDarkMode ? 'bg-[#16213f] border-[#22305a] text-[#eef1fb]' : 'bg-[#f8f9fd] border-[#dfe4f1] text-[#121933]'}`;
  const mutedCls = isAuto ? 'text-slate-500 dark:text-slate-400' : isDarkMode ? 'text-[#a3aecb]' : 'text-[#4f5a7a]';
  const bodyTextCls = isAuto ? 'text-slate-800 dark:text-slate-200' : isDarkMode ? 'text-[#eef1fb]' : 'text-[#121933]';
  const secondaryTextCls = isAuto ? 'text-slate-600 dark:text-slate-300' : isDarkMode ? 'text-[#a3aecb]' : 'text-[#4f5a7a]';
  const dividerCls = isAuto ? 'border-slate-200 dark:border-slate-800' : isDarkMode ? 'border-[#22305a]' : 'border-[#dfe4f1]';

  return (
    <div className="space-y-4">
      {/* 1. Core Metrics Strip */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h4 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-2">
            <Award className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span>Student Evaluation Report ({String(report.report_status || 'draft').toUpperCase()})</span>
          </h4>
          <span className={`text-[11px] flex items-center gap-1 ${mutedCls}`}>
            <Info className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
            <span>{m.time_management_note || 'Time management is not inferred from handwritten answer sheets.'}</span>
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className={subCardCls}>
            <span className={`text-[10px] font-bold uppercase block ${mutedCls}`}>Total Score</span>
            <span className="text-lg font-black text-indigo-600 dark:text-indigo-400">
              {m.marks_earned} / {m.maximum_marks}
            </span>
            <span className={`block text-[11px] font-semibold ${secondaryTextCls}`}>{m.score_percentage}%</span>
          </div>
          <div className={subCardCls}>
            <span className={`text-[10px] font-bold uppercase block ${mutedCls}`}>Attempt Rate</span>
            <span className="text-lg font-black text-cyan-600 dark:text-cyan-400">{m.attempt_rate}%</span>
            <span className={`block text-[11px] ${secondaryTextCls}`}>
              {m.attempted_questions} / {m.total_questions} attempted
            </span>
          </div>
          <div className={subCardCls}>
            <span className={`text-[10px] font-bold uppercase block ${mutedCls}`}>Accuracy (Fully Correct)</span>
            <span className="text-lg font-black text-emerald-600 dark:text-emerald-400">{m.accuracy_percentage}%</span>
            <span className={`block text-[11px] ${secondaryTextCls}`}>
              {m.fully_correct_count} / {m.attempted_questions} attempted
            </span>
          </div>
          <div className={subCardCls}>
            <span className={`text-[10px] font-bold uppercase block ${mutedCls}`}>Partial-Credit Answers</span>
            <span className="text-lg font-black text-amber-600 dark:text-amber-400">{m.partial_credit_count}</span>
            <span className={`block text-[11px] ${secondaryTextCls}`}>
              Incorrect: {m.wrong_count} · Blank: {m.unanswered_questions}
            </span>
          </div>
        </div>
      </div>

      {/* 2. Subject-Wise & Verified Topic Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className={cardCls}>
          <h4 className="text-xs font-extrabold uppercase tracking-wider mb-3">Subject-Wise Summary</h4>
          <div className="space-y-2">
            {subjects.map((s) => (
              <div key={s.subject} className={`${subCardCls} flex items-center justify-between gap-2 text-xs`}>
                <div>
                  <p className="font-bold">{s.subject}</p>
                  <p className={`text-[11px] ${mutedCls}`}>
                    Attempt: {s.attempt_rate}% ({s.attempted_questions}/{s.total_questions}) · Accuracy: {s.accuracy_percentage}% · Partial: {s.partial_credit_count}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-black text-indigo-600 dark:text-indigo-400">{s.marks_earned} / {s.maximum_marks}</p>
                  <p className={`text-[11px] ${mutedCls}`}>{s.score_percentage}%</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className={cardCls}>
          <h4 className="text-xs font-extrabold uppercase tracking-wider mb-3">Verified Topic / Chapter Analysis</h4>
          {topics.length > 0 ? (
            <div className="space-y-2">
              {topics.map((t) => (
                <div key={`${t.subject}_${t.topic}`} className={`${subCardCls} flex items-center justify-between gap-2 text-xs`}>
                  <div>
                    <p className="font-bold">{t.topic} <span className={`font-normal ${mutedCls}`}>({t.subject})</span></p>
                    <p className={`text-[11px] ${mutedCls}`}>
                      Questions: {t.question_numbers.join(', ')} · Fully Correct: {t.fully_correct_count}/{t.verified_question_count}
                    </p>
                  </div>
                  <span className="font-black text-emerald-600 dark:text-emerald-400 shrink-0">{t.score_percentage}%</span>
                </div>
              ))}
            </div>
          ) : (
            <p className={`text-xs leading-relaxed ${mutedCls}`}>
              {report.topic_analysis_note || 'Topic analysis is displayed only when mappings are verified across enough questions.'}
            </p>
          )}
        </div>
      </div>

      {/* 3. Question-Wise Breakdown */}
      <div className={cardCls}>
        <h4 className="text-xs font-extrabold uppercase tracking-wider mb-3">Question-Wise Evaluation</h4>
        <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
          {questions.map((q) => {
            const statusCls =
              q.status === 'correct'
                ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30'
                : q.status === 'partial'
                  ? 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30'
                  : q.status === 'unanswered'
                    ? `${mutedCls} ${isAuto ? 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700' : isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-slate-200 border-slate-300'}`
                    : 'text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30';

            return (
              <div key={q.question_number} className={`${subCardCls} text-xs space-y-1.5`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-black text-indigo-600 dark:text-indigo-400">Q{q.question_number}</span>
                    <span className={`text-[11px] ${mutedCls}`}>{q.subject}{q.topic ? ` · ${q.topic}` : ''}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase ${statusCls}`}>{q.status}</span>
                    <span className="font-extrabold tabular-nums">{q.awarded_marks} / {q.max_marks}</span>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <span className={`font-bold block ${mutedCls}`}>Student Answer:</span>
                    <p className={`whitespace-pre-wrap ${bodyTextCls}`}>{q.student_answer}</p>
                  </div>
                  <div>
                    <span className={`font-bold block ${mutedCls}`}>Expected Answer / Rubric:</span>
                    {q.expected_answer && <p className="text-emerald-700 dark:text-emerald-400 font-semibold">{q.expected_answer}</p>}
                    {Array.isArray(q.rubric_points) && q.rubric_points.length > 0 && (
                      <ul className={`list-disc pl-4 space-y-0.5 mt-0.5 ${secondaryTextCls}`}>
                        {q.rubric_points.map((rp, i) => {
                          const hasStatus = rp.status && rp.status !== 'not_evaluated';
                          const hasMax = rp.max_marks !== null && rp.max_marks !== undefined && Number(rp.max_marks) > 0;
                          return (
                            <li key={i}>
                              {rp.description}
                              {hasStatus && (
                                <> — <strong className="capitalize">{rp.status}</strong></>
                              )}
                              {hasStatus && hasMax && (
                                <> ({rp.awarded_marks ?? 0}/{rp.max_marks})</>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. Detailed Mistake Analysis */}
      {mistakes.length > 0 && (
        <div className={cardCls}>
          <h4 className="text-xs font-extrabold uppercase tracking-wider mb-3 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <span>Where Mistakes Happened, Correct Method & Concept to Revise</span>
          </h4>
          <div className="space-y-2.5">
            {mistakes.map((err) => (
              <div key={err.question_number} className={`${subCardCls} text-xs space-y-1`}>
                <div className="flex items-center justify-between">
                  <span className="font-black text-rose-600 dark:text-rose-400">
                    Q{err.question_number} · {err.subject}
                  </span>
                  <span className={`text-[11px] font-bold ${mutedCls}`}>
                    Earned {err.awarded_marks}/{err.max_marks} (Lost {err.marks_lost})
                  </span>
                </div>
                <p><strong className={secondaryTextCls}>Where it went wrong:</strong> <span className={bodyTextCls}>{err.where_went_wrong}</span></p>
                <p><strong className="text-emerald-700 dark:text-emerald-400">Correct method / steps:</strong> <span className={bodyTextCls}>{err.correct_method_steps}</span></p>
                <p><strong className="text-cyan-700 dark:text-cyan-400">Concept to revise:</strong> <span className={bodyTextCls}>{err.concept_to_revise}</span></p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. Verified Strengths, Priority Topics, Next-Step Plan, What to Avoid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className={cardCls}>
          <h4 className="text-xs font-extrabold uppercase tracking-wider mb-2 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>Verified Strengths & Priority Topics</span>
          </h4>
          {strengths.length > 0 && (
            <div className="mb-3 space-y-1">
              <span className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">Strengths</span>
              {strengths.map((s, i) => (
                <p key={i} className={`text-xs ${bodyTextCls}`}>• <strong>{s.area}:</strong> {s.evidence}</p>
              ))}
            </div>
          )}
          {priorities.length > 0 && (
            <div className="space-y-1">
              <span className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-400 flex items-center gap-1"><Target className="w-3 h-3" /> Priority Topics</span>
              {priorities.map((p, i) => (
                <p key={i} className={`text-xs ${bodyTextCls}`}>• <strong>{p.topic}:</strong> {p.reason}</p>
              ))}
            </div>
          )}
        </div>

        <div className={cardCls}>
          <h4 className="text-xs font-extrabold uppercase tracking-wider mb-2 flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <span>Next-Step Study Plan, Learn More & What to Avoid</span>
          </h4>
          {teacherRemarks && (
            <div className={`mb-3 p-2.5 rounded-xl border ${dividerCls} bg-indigo-500/5`}>
              <span className="text-[10px] font-bold uppercase text-indigo-600 dark:text-indigo-400 block mb-0.5">
                Evaluator / Mentor Remarks
              </span>
              <p className={`text-xs ${bodyTextCls}`}>{teacherRemarks}</p>
            </div>
          )}
          {studyPlan.length > 0 && (
            <div className="mb-3 space-y-1">
              <span className="text-[10px] font-bold uppercase text-cyan-700 dark:text-cyan-400 block">
                Study Plan
              </span>
              {studyPlan.map((sp) => (
                <p key={`${sp.step}-${sp.focus}`} className={`text-xs ${bodyTextCls}`}>
                  <strong>{sp.step}. {sp.focus}:</strong> {sp.action}
                </p>
              ))}
            </div>
          )}
          {learnMore.length > 0 && (
            <div className={`mb-3 space-y-1 ${studyPlan.length > 0 || teacherRemarks ? `pt-2 border-t ${dividerCls}` : ''}`}>
              <span className="text-[10px] font-bold uppercase text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
                <Target className="w-3 h-3" /> What to Learn More
              </span>
              {learnMore.map((lm, i) => (
                <p key={i} className={`text-xs ${bodyTextCls}`}>
                  • <strong>{lm.topic}:</strong> {lm.reason}
                </p>
              ))}
            </div>
          )}
          {avoidTips.length > 0 && (
            <div className={`space-y-1 ${(studyPlan.length > 0 || learnMore.length > 0 || teacherRemarks) ? `pt-2 border-t ${dividerCls}` : ''}`}>
              <span className="text-[10px] font-bold uppercase text-purple-700 dark:text-purple-400 flex items-center gap-1">
                <ShieldAlert className="w-3 h-3" /> What to Avoid Next Time
              </span>
              {avoidTips.map((tip, i) => (
                <p key={i} className={`text-xs flex items-start gap-1.5 ${bodyTextCls}`}>
                  <Lightbulb className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>{tip.advice}</span>
                </p>
              ))}
            </div>
          )}
          {!teacherRemarks && studyPlan.length === 0 && learnMore.length === 0 && avoidTips.length === 0 && (
            <p className={`text-xs ${mutedCls}`}>
              No study plan or avoidance notes added yet. Evaluators can add personalized guidance in Study Plan & Advice.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
