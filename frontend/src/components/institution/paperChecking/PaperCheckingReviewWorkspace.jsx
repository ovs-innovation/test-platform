import { useState, useEffect } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Send,
  ShieldCheck,
  FileCheck2,
  ZoomIn,
  ZoomOut,
  Save,
  Lock,
  Plus,
  FileText,
  BookOpen,
  Sparkles,
  Trash2,
  ShieldAlert,
  Target,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import PaperCheckingReportView from './PaperCheckingReportView.jsx';
import ProtectedScanImage from './ProtectedScanImage.jsx';

export default function PaperCheckingReviewWorkspace({
  job,
  pages = [],
  questions = [],
  evaluations = [],
  student = null,
  isDarkMode = true,
  busyAction = '',
  onUpdateEvaluation,
  onConfirmAiMarks,
  onAddManualRegion,
  onViewQuestionPaperPdf,
  onGenerateDraftReport,
  onSaveGuidance,
  onApproveReport,
  onShareReport,
  onDownloadPdf,
}) {
  const buildInitialGuidance = (tg = {}) => ({
    study_plan: Array.isArray(tg?.study_plan) && tg.study_plan.length > 0
      ? tg.study_plan.map((s) => ({ focus: s.focus || '', action: s.action || '' }))
      : [],
    learn_more_topics: Array.isArray(tg?.learn_more_topics) && tg.learn_more_topics.length > 0
      ? tg.learn_more_topics.map((t) => ({ topic: t.topic || '', reason: t.reason || '' }))
      : [],
    avoid_next_time: Array.isArray(tg?.avoid_next_time) && tg.avoid_next_time.length > 0
      ? tg.avoid_next_time.map((a) => ({ advice: typeof a === 'string' ? a : (a?.advice || '') }))
      : [],
    overall_remarks: String(tg?.overall_remarks || ''),
  });

  const buildEvalDraft = (active) => (
    active
      ? {
          question_number: active.question_number || '',
          extracted_answer_text: active.extracted_answer_text || '',
          awarded_marks: active.awarded_marks !== null && active.awarded_marks !== undefined ? String(active.awarded_marks) : '',
          admin_notes: active.admin_notes || '',
          where_went_wrong: active.where_went_wrong || '',
          correct_method_steps: active.correct_method_steps || '',
          concept_to_revise: active.concept_to_revise || '',
          avoid_next_time: active.avoid_next_time || '',
          rubric_evaluation: Array.isArray(active.rubric_evaluation) ? active.rubric_evaluation : [],
          step_evaluation: active.step_evaluation || null,
          line_by_line_checks: Array.isArray(active.line_by_line_checks) ? active.line_by_line_checks : [],
          ai_teacher_summary: active.ai_teacher_summary || '',
          clear_review_flags: false,
        }
      : {}
  );

  const [selectedPageId, setSelectedPageId] = useState(pages[0]?.id || null);
  const [selectedEvalId, setSelectedEvalId] = useState(evaluations[0]?.id || null);
  const [zoom, setZoom] = useState(1);
  const [showOriginalUpload, setShowOriginalUpload] = useState(false);
  const [guidanceOpen, setGuidanceOpen] = useState(false);
  const [guidanceDraft, setGuidanceDraft] = useState(() => buildInitialGuidance(job?.teacher_guidance));
  const [editDraft, setEditDraft] = useState(() => buildEvalDraft(evaluations[0] || null));
  const [editingOcrText, setEditingOcrText] = useState(false);
  const [addRegionOpen, setAddRegionOpen] = useState(false);
  const [newRegionForm, setNewRegionForm] = useState({
    page_id: pages[0]?.id ? String(pages[0].id) : '',
    question_number: '',
    extracted_answer_text: '',
  });

  // Reset active selection cleanly when switching between jobs
  useEffect(() => {
    setSelectedPageId(pages[0]?.id || null);
    setSelectedEvalId(evaluations[0]?.id || null);
    setShowOriginalUpload(false);
    setGuidanceOpen(false);
    setAddRegionOpen(false);
    setNewRegionForm({
      page_id: pages[0]?.id ? String(pages[0].id) : '',
      question_number: '',
      extracted_answer_text: '',
    });
  }, [job?.id]);

  useEffect(() => {
    setGuidanceDraft(buildInitialGuidance(job?.teacher_guidance));
  }, [job?.id, job?.teacher_guidance]);

  useEffect(() => {
    if (!pages.some((p) => p.id === selectedPageId)) {
      setSelectedPageId(pages[0]?.id || null);
    }
  }, [pages, selectedPageId]);

  useEffect(() => {
    const active = evaluations.find((e) => e.id === selectedEvalId) || evaluations[0] || null;
    if (active) {
      if (active.id !== selectedEvalId) setSelectedEvalId(active.id);
      if (active.page_id) setSelectedPageId(active.page_id);
      setEditDraft({
        question_number: active.question_number || '',
        extracted_answer_text: active.extracted_answer_text || '',
        awarded_marks: active.awarded_marks !== null && active.awarded_marks !== undefined ? String(active.awarded_marks) : '',
        admin_notes: active.admin_notes || '',
        where_went_wrong: active.where_went_wrong || '',
        correct_method_steps: active.correct_method_steps || '',
        concept_to_revise: active.concept_to_revise || '',
        avoid_next_time: active.avoid_next_time || '',
        rubric_evaluation: Array.isArray(active.rubric_evaluation) ? active.rubric_evaluation : [],
        step_evaluation: active.step_evaluation || null,
        line_by_line_checks: Array.isArray(active.line_by_line_checks) ? active.line_by_line_checks : [],
        ai_teacher_summary: active.ai_teacher_summary || '',
        clear_review_flags: false,
      });
    } else {
      setEditDraft({});
    }
  }, [evaluations, selectedEvalId]);

  const activePage = pages.find((p) => p.id === selectedPageId) || pages[0] || null;
  const activeEval = evaluations.find((e) => e.id === selectedEvalId) || null;
  const activeQuestion = editDraft.question_number
    ? (questions.find((q) => String(q.question_number) === String(editDraft.question_number))
      || (activeEval?.question_id ? questions.find((q) => q.id === activeEval.question_id) : null))
    : null;
  const maxMarksValue = activeQuestion?.max_marks ?? activeEval?.max_marks ?? null;
  const minMarksValue = activeQuestion?.negative_marks ? -Math.abs(Number(activeQuestion.negative_marks)) : 0;

  const summary = job?.summary_metrics || {};
  const isDraftReady = job?.report_status === 'draft';
  const isApproved = job?.report_status === 'approved' || job?.report_status === 'shared';
  const reviewComplete = Boolean(summary.review_complete);

  const selectEvaluation = (ev) => {
    setSelectedEvalId(ev.id);
    setEditingOcrText(false);
    if (ev.page_id) setSelectedPageId(ev.page_id);
  };

  const handleSaveEvaluation = (mode = 'save') => {
    if (!activeEval) return;
    const payload = {
      question_number: editDraft.question_number || null,
      extracted_answer_text: editDraft.extracted_answer_text,
      admin_notes: editDraft.admin_notes,
      where_went_wrong: editDraft.where_went_wrong || null,
      correct_method_steps: editDraft.correct_method_steps || null,
      concept_to_revise: editDraft.concept_to_revise || null,
      avoid_next_time: editDraft.avoid_next_time || null,
      rubric_evaluation: editDraft.rubric_evaluation,
      step_evaluation: editDraft.step_evaluation,
      line_by_line_checks: Array.isArray(editDraft.line_by_line_checks) ? editDraft.line_by_line_checks : [],
      ai_teacher_summary: editDraft.ai_teacher_summary || null,
      clear_review_flags: mode === 'clear_and_grade' || mode === 'accept_ai' || editDraft.clear_review_flags,
      ...(mode === 'accept_ai' ? { accept_ai_marks: true } : {}),
    };
    if (editDraft.awarded_marks !== '' && !isNaN(Number(editDraft.awarded_marks))) {
      let numMarks = Number(editDraft.awarded_marks);
      if (maxMarksValue !== null && maxMarksValue !== undefined) {
        numMarks = Math.min(Number(maxMarksValue), numMarks);
      }
      numMarks = Math.max(minMarksValue, numMarks);
      payload.awarded_marks = Number(numMarks.toFixed(2));
    } else if (mode === 'clear_and_grade') {
      payload.regrade = true;
    }
    onUpdateEvaluation(activeEval.id, payload);
  };

  const handleCreateManualRegion = (e) => {
    e.preventDefault();
    if (!onAddManualRegion) return;
    onAddManualRegion({
      page_id: newRegionForm.page_id ? Number(newRegionForm.page_id) : activePage?.id || null,
      question_number: newRegionForm.question_number || null,
      extracted_answer_text: newRegionForm.extracted_answer_text || '',
    });
    setAddRegionOpen(false);
    setNewRegionForm({ page_id: activePage?.id ? String(activePage.id) : '', question_number: '', extracted_answer_text: '' });
  };

  const toggleRubricStatus = (idx, nextStatus) => {
    const updated = [...(editDraft.rubric_evaluation || [])];
    const item = { ...updated[idx] };
    item.status = nextStatus;
    item.awarded_marks = nextStatus === 'met' ? Number(item.max_marks || 0) : nextStatus === 'partial' ? Number(((item.max_marks || 0) * 0.5).toFixed(2)) : 0;
    updated[idx] = item;
    const sum = updated.reduce((s, r) => s + Number(r.awarded_marks || 0), 0);
    setEditDraft((d) => ({ ...d, rubric_evaluation: updated, awarded_marks: String(sum) }));
  };

  const updateStepMarks = (stepKey, val) => {
    const nextSteps = { ...(editDraft.step_evaluation || {}) };
    nextSteps[stepKey] = {
      ...nextSteps[stepKey],
      awarded_marks: Number(val || 0),
      status: Number(val || 0) > 0 ? 'met' : 'missed',
    };
    const sum = Object.values(nextSteps).reduce((s, v) => s + Number(v?.awarded_marks || 0), 0);
    setEditDraft((d) => ({ ...d, step_evaluation: nextSteps, awarded_marks: String(sum) }));
  };

  const handleAutoSuggestGuidance = () => {
    const subj = job?.subject || 'Core Subject';
    const weakItems = [];
    for (const ev of evaluations) {
      const matchedQ = ev.question_id
        ? questions.find((q) => q.id === ev.question_id)
        : questions.find((q) => String(q.question_number) === String(ev.question_number));
      const maxM = Number(ev.max_marks ?? matchedQ?.max_marks ?? 0);
      const awarded = Number(ev.awarded_marks ?? 0);
      if (maxM > 0 && awarded < maxM) {
        weakItems.push({
          qNum: ev.question_number || matchedQ?.question_number || '?',
          topic: matchedQ?.topic || ev.concept_to_revise || `Q${ev.question_number || '?'} (${subj})`,
          lost: Number((maxM - awarded).toFixed(2)),
          avoid: ev.avoid_next_time || ev.where_went_wrong || '',
        });
      }
    }

    const study_plan = weakItems.length > 0
      ? [
          {
            focus: `Revise ${weakItems.slice(0, 2).map((w) => w.topic).join(' & ')}`,
            action: `Re-solve Q${weakItems.map((w) => w.qNum).join(', Q')} step-by-step against the official marking scheme.`,
          },
          {
            focus: `${subj} Formula & Step Verification`,
            action: 'Write explicit formula substitution and SI units on every numerical or derivation step.',
          },
        ]
      : [
          {
            focus: `Advance Beyond Current ${subj} Level`,
            action: `Strong execution (${summary.awarded_marks ?? 0}/${summary.max_marks ?? 0}). Practice multi-concept and HOTS application problems in ${subj}.`,
          },
          {
            focus: 'Exam Precision & Step Clarity',
            action: 'Continue presenting intermediate formulas, boundary conditions, and final units clearly.',
          },
        ];

    const learn_more_topics = weakItems.length > 0
      ? weakItems.slice(0, 4).map((w) => ({
          topic: w.topic,
          reason: `${w.lost} mark(s) deducted on Q${w.qNum}; practice similar marking-scheme problems.`,
        }))
      : [
          {
            topic: `Higher-Difficulty ${subj} Applications`,
            reason: 'Build fluency on multi-step derivations and assertion-reasoning questions.',
          },
        ];

    const avoid_next_time = weakItems.length > 0
      ? weakItems.slice(0, 4).map((w) => ({
          advice: w.avoid || `Double-check formulas, sign conventions, and required steps in Q${w.qNum}.`,
        }))
      : [
          { advice: 'Avoid skipping intermediate unit conversions or omitting final boxed units in numericals.' },
          { advice: 'Verify sign conventions and diagram labels before moving to the next question.' },
        ];

    setGuidanceDraft((prev) => ({
      study_plan,
      learn_more_topics,
      avoid_next_time,
      overall_remarks:
        prev.overall_remarks ||
        (weakItems.length > 0
          ? `Good attempt overall; focusing on ${weakItems.slice(0, 2).map((w) => w.topic).join(', ')} will recover lost step marks.`
          : `Strong performance in ${subj}. Keep refining multi-step presentation and tackle advanced practice sets.`),
    }));
  };

  const handleSaveGuidanceClick = async () => {
    if (!onSaveGuidance) return;
    await onSaveGuidance(guidanceDraft);
  };

  const cardCls = `rounded-2xl border p-4 ${isDarkMode ? 'bg-[#0B1730] border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900'}`;
  const subBoxCls = isDarkMode ? 'border-slate-800 bg-slate-900/60 text-slate-100' : 'border-slate-200 bg-slate-50 text-slate-900';
  const inputCls = `w-full rounded-xl border px-3 py-1.5 text-xs font-semibold outline-none ${
    isDarkMode ? 'border-slate-700 bg-slate-900 text-slate-100' : 'border-slate-300 bg-white text-slate-900'
  }`;
  const mutedCls = isDarkMode ? 'text-slate-400' : 'text-slate-600';
  const outlineBtnCls = `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
    isDarkMode ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : 'border-slate-300 text-slate-700 hover:bg-slate-100'
  }`;

  return (
    <div className="space-y-4">
      {/* Draft -> Admin Approval -> Download/Share Lifecycle Bar */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-indigo-500" />
              <h4 className="text-xs font-extrabold uppercase tracking-wider">Grading Review & Report Approval Gate</h4>
              <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border uppercase ${
                isApproved
                  ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                  : isDraftReady
                    ? 'bg-cyan-500/15 text-cyan-500 border-cyan-500/30'
                    : 'bg-amber-500/15 text-amber-500 border-amber-500/30'
              }`}>
                {job?.report_status || 'not_generated'}
              </span>
            </div>
            <p className={`text-xs ${mutedCls}`}>
              Score: <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>{summary.awarded_marks ?? 0} / {summary.max_marks ?? 0}</strong> ({summary.percentage ?? 0}%)
              {' · '}AI Checked: <strong className="text-cyan-400">{summary.ai_graded_count ?? 0}</strong>
              {' · '}Auto-graded: {summary.auto_graded_count ?? 0}
              {' · '}Teacher Reviewed: {summary.admin_overridden_count ?? 0}
              {' · '}Needs Review: <strong className={summary.needs_review_count > 0 ? 'text-amber-500' : 'text-emerald-500'}>{summary.needs_review_count ?? 0}</strong>
            </p>
            {(summary.unconfigured_marks_count ?? 0) > 0 && (
              <p role="alert" className="text-xs font-bold text-amber-500">
                Maximum marks are missing for {summary.unconfigured_marks_count} question(s). Set them in Scans, Quality & Key Setup before creating the report.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {job?.question_paper_url && (
              <button type="button" onClick={onViewQuestionPaperPdf} className={outlineBtnCls}>
                <FileText className="w-3.5 h-3.5 text-indigo-500" />
                <span>Paper PDF</span>
              </button>
            )}
            {(summary.ai_graded_count ?? 0) > 0 && onConfirmAiMarks && (
              <button
                type="button"
                disabled={busyAction === 'confirm_ai'}
                onClick={onConfirmAiMarks}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-500 text-xs font-bold hover:bg-emerald-500/20 disabled:opacity-40 cursor-pointer"
                title="Confirm all AI teacher-checked marks after reviewing"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{busyAction === 'confirm_ai' ? 'Confirming...' : `Confirm AI Marks (${summary.ai_graded_count})`}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setGuidanceOpen((v) => !v)}
              className={outlineBtnCls}
            >
              <BookOpen className="w-3.5 h-3.5 text-cyan-500" />
              <span>Study Plan & Advice</span>
              {guidanceOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              disabled={!reviewComplete || busyAction === 'draft_report'}
              onClick={onGenerateDraftReport}
              title={reviewComplete ? 'Create Draft Report' : 'Resolve all items needing review first'}
              className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
            >
              Create Draft Report
            </button>
            <button
              type="button"
              disabled={!isDraftReady && !isApproved}
              onClick={onApproveReport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{isApproved ? 'Report Approved' : 'Approve Final Report'}</span>
            </button>
            <button
              type="button"
              disabled={!isApproved}
              onClick={onDownloadPdf}
              title={!isApproved ? 'Admin approval required before download' : 'Download Official Report PDF'}
              className={`${outlineBtnCls} disabled:opacity-40`}
            >
              {isApproved ? <Download className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5 text-amber-500" />}
              <span>Download PDF</span>
            </button>
            <button
              type="button"
              disabled={!isApproved || !student}
              onClick={onShareReport}
              title={!isApproved ? 'Approve report before sharing' : !student ? 'Assign student first' : 'Share with student'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{job?.shared_with_student ? 'Shared with Student' : 'Share with Student'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible Teacher Guidance Panel: Study Plan, What to Learn More & Things to Avoid */}
      {guidanceOpen && (
        <div className={cardCls}>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-cyan-500" />
                <span>Personalized Study Plan, What to Learn More & Things to Avoid</span>
              </h4>
              <p className={`text-[11px] mt-0.5 ${mutedCls}`}>
                Add targeted study steps, concepts to revise, and common pitfalls to avoid. Included in Draft/Approved reports & PDF.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleAutoSuggestGuidance}
                className={outlineBtnCls}
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                <span>Auto-Suggest</span>
              </button>
              <button
                type="button"
                disabled={busyAction === 'save_guidance'}
                onClick={handleSaveGuidanceClick}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{busyAction === 'save_guidance' ? 'Saving...' : 'Save Study Plan & Advice'}</span>
              </button>
            </div>
          </div>

          {isApproved && (
            <div className="mb-3 px-3 py-2 rounded-xl border border-amber-500/30 bg-amber-500/10 text-[11px] font-semibold text-amber-500">
              Note: Saving changes on an approved/shared report reverts its status to Draft until re-approved by an admin.
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* 1. Next-Step Study Plan */}
            <div className={`rounded-xl border p-3 space-y-2 ${subBoxCls}`}>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-cyan-500">
                  Next-Step Study Plan
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setGuidanceDraft((d) => ({
                      ...d,
                      study_plan: [...d.study_plan, { focus: '', action: '' }],
                    }))
                  }
                  className="text-[11px] font-bold text-indigo-500 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Step
                </button>
              </div>
              {guidanceDraft.study_plan.length === 0 && (
                <p className={`text-[11px] ${mutedCls}`}>No custom steps yet. Click Auto-Suggest or Add Step.</p>
              )}
              {guidanceDraft.study_plan.map((sp, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-start">
                  <input
                    className={`${inputCls} sm:col-span-4`}
                    placeholder={`Step ${idx + 1} focus area`}
                    value={sp.focus}
                    onChange={(e) =>
                      setGuidanceDraft((d) => ({
                        ...d,
                        study_plan: d.study_plan.map((item, i) => (i === idx ? { ...item, focus: e.target.value } : item)),
                      }))
                    }
                  />
                  <input
                    className={`${inputCls} sm:col-span-7`}
                    placeholder="Specific action plan for student"
                    value={sp.action}
                    onChange={(e) =>
                      setGuidanceDraft((d) => ({
                        ...d,
                        study_plan: d.study_plan.map((item, i) => (i === idx ? { ...item, action: e.target.value } : item)),
                      }))
                    }
                  />
                  <button
                    type="button"
                    aria-label={`Remove study plan step ${idx + 1}`}
                    onClick={() =>
                      setGuidanceDraft((d) => ({
                        ...d,
                        study_plan: d.study_plan.filter((_, i) => i !== idx),
                      }))
                    }
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer sm:col-span-1 justify-self-end"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* 2. What to Learn More */}
            <div className={`rounded-xl border p-3 space-y-2 ${subBoxCls}`}>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-400 flex items-center gap-1">
                  <Target className="w-3 h-3" /> What to Learn More
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setGuidanceDraft((d) => ({
                      ...d,
                      learn_more_topics: [...d.learn_more_topics, { topic: '', reason: '' }],
                    }))
                  }
                  className="text-[11px] font-bold text-indigo-500 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Topic
                </button>
              </div>
              {guidanceDraft.learn_more_topics.length === 0 && (
                <p className={`text-[11px] ${mutedCls}`}>No extra topics listed yet. Click Auto-Suggest or Add Topic.</p>
              )}
              {guidanceDraft.learn_more_topics.map((lt, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-start">
                  <input
                    className={`${inputCls} sm:col-span-4`}
                    placeholder="Concept / Topic name"
                    value={lt.topic}
                    onChange={(e) =>
                      setGuidanceDraft((d) => ({
                        ...d,
                        learn_more_topics: d.learn_more_topics.map((item, i) =>
                          i === idx ? { ...item, topic: e.target.value } : item
                        ),
                      }))
                    }
                  />
                  <input
                    className={`${inputCls} sm:col-span-7`}
                    placeholder="Why / what to learn deeper"
                    value={lt.reason}
                    onChange={(e) =>
                      setGuidanceDraft((d) => ({
                        ...d,
                        learn_more_topics: d.learn_more_topics.map((item, i) =>
                          i === idx ? { ...item, reason: e.target.value } : item
                        ),
                      }))
                    }
                  />
                  <button
                    type="button"
                    aria-label={`Remove learn more topic ${idx + 1}`}
                    onClick={() =>
                      setGuidanceDraft((d) => ({
                        ...d,
                        learn_more_topics: d.learn_more_topics.filter((_, i) => i !== idx),
                      }))
                    }
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer sm:col-span-1 justify-self-end"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* 3. Things to Avoid Next Time */}
            <div className={`rounded-xl border p-3 space-y-2 ${subBoxCls}`}>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-purple-400 flex items-center gap-1">
                  <ShieldAlert className="w-3 h-3" /> Things to Avoid Next Time
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setGuidanceDraft((d) => ({
                      ...d,
                      avoid_next_time: [...d.avoid_next_time, { advice: '' }],
                    }))
                  }
                  className="text-[11px] font-bold text-indigo-500 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Advice
                </button>
              </div>
              {guidanceDraft.avoid_next_time.length === 0 && (
                <p className={`text-[11px] ${mutedCls}`}>No custom warnings added yet. Click Auto-Suggest or Add Advice.</p>
              )}
              {guidanceDraft.avoid_next_time.map((av, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    className={inputCls}
                    placeholder="e.g. Avoid omitting units or skipping intermediate sign checks"
                    value={av.advice}
                    onChange={(e) =>
                      setGuidanceDraft((d) => ({
                        ...d,
                        avoid_next_time: d.avoid_next_time.map((item, i) =>
                          i === idx ? { ...item, advice: e.target.value } : item
                        ),
                      }))
                    }
                  />
                  <button
                    type="button"
                    aria-label={`Remove avoid item ${idx + 1}`}
                    onClick={() =>
                      setGuidanceDraft((d) => ({
                        ...d,
                        avoid_next_time: d.avoid_next_time.filter((_, i) => i !== idx),
                      }))
                    }
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* 4. Overall Evaluator / Mentor Remarks */}
            <div className={`rounded-xl border p-3 space-y-2 ${subBoxCls}`}>
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-500 block">
                Evaluator / Mentor Overall Remarks
              </span>
              <textarea
                rows={4}
                className={inputCls}
                placeholder="Write constructive feedback for the student (respectful, evidence-based)..."
                value={guidanceDraft.overall_remarks}
                onChange={(e) => setGuidanceDraft((d) => ({ ...d, overall_remarks: e.target.value }))}
              />
            </div>
          </div>
        </div>
      )}

      {job?.report_payload?.metrics && (
        <PaperCheckingReportView report={job.report_payload} isDarkMode={isDarkMode} />
      )}

      {/* Region Selector Strip + Manual Region Add */}
      <div className="flex flex-wrap items-center gap-2">
        {evaluations.map((ev, idx) => {
          const active = ev.id === selectedEvalId;
          const matchedQ = ev.question_id
            ? questions.find((q) => q.id === ev.question_id)
            : questions.find((q) => String(q.question_number) === String(ev.question_number));
          const pillMax = matchedQ?.max_marks ?? ev.max_marks ?? '?';
          const statusColor =
            ev.grading_status === 'needs_review'
              ? isDarkMode ? 'border-amber-500/50 bg-amber-500/10 text-amber-300' : 'border-amber-400 bg-amber-50 text-amber-800'
              : ev.grading_status === 'admin_overridden'
                ? isDarkMode ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-300' : 'border-indigo-400 bg-indigo-50 text-indigo-800'
                : ev.grading_status === 'ai_graded'
                  ? isDarkMode ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-300' : 'border-cyan-400 bg-cyan-50 text-cyan-800'
                  : isDarkMode ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-emerald-400 bg-emerald-50 text-emerald-800';
          return (
            <button
              key={ev.id}
              type="button"
              onClick={() => selectEvaluation(ev)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${statusColor} ${active ? 'ring-2 ring-indigo-500' : ''}`}
            >
              <span>{ev.question_number ? `Q${ev.question_number}` : `Region #${idx + 1}`}</span>
              <span className="ml-1.5 opacity-80">
                ({ev.awarded_marks !== null && ev.awarded_marks !== undefined ? `${ev.awarded_marks}/${pillMax}` : 'Review'})
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setAddRegionOpen((v) => !v)}
          className={outlineBtnCls}
        >
          <Plus className="w-3.5 h-3.5 text-cyan-500" />
          <span>{addRegionOpen ? 'Cancel Add Region' : 'Add Missed Answer Region'}</span>
        </button>
      </div>

      {addRegionOpen && (
        <form onSubmit={handleCreateManualRegion} className={`${cardCls} space-y-2`}>
          <p className="text-xs font-extrabold text-indigo-500">Add Missed Handwritten Answer Region Manually</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select
              value={newRegionForm.page_id}
              onChange={(e) => setNewRegionForm((f) => ({ ...f, page_id: e.target.value }))}
              className={inputCls}
            >
              {pages.map((p) => (
                <option key={p.id} value={p.id}>Page {p.page_order}</option>
              ))}
            </select>
            <select
              value={newRegionForm.question_number}
              onChange={(e) => setNewRegionForm((f) => ({ ...f, question_number: e.target.value }))}
              className={inputCls}
            >
              <option value="">-- Select Question (Optional) --</option>
              {questions.map((q) => (
                <option key={q.id} value={q.question_number}>Q{q.question_number} ({q.question_type})</option>
              ))}
            </select>
          </div>
          <textarea
            rows={2}
            value={newRegionForm.extracted_answer_text}
            onChange={(e) => setNewRegionForm((f) => ({ ...f, extracted_answer_text: e.target.value }))}
            placeholder="Transcribe handwritten answer text..."
            className={`${inputCls} font-mono`}
            required
          />
          <div className="flex justify-end">
            <button type="submit" className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer">
              Add Region
            </button>
          </div>
        </form>
      )}

      {/* Side-by-Side Original Scan Page vs Extracted OCR Text & Mapping */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* LEFT: Original Scan Page */}
        <div className={cardCls}>
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 overflow-x-auto">
              {pages.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPageId(p.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                    activePage?.id === p.id
                      ? 'bg-indigo-600 text-white'
                      : isDarkMode ? 'bg-slate-800 text-slate-300' : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  Page {p.page_order}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              {activePage?.original_image_url && (
                <button
                  type="button"
                  onClick={() => setShowOriginalUpload((v) => !v)}
                  className={`px-2 py-1 rounded-lg border text-[11px] font-bold mr-1 cursor-pointer ${
                    showOriginalUpload
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-500'
                      : isDarkMode ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {showOriginalUpload ? 'Original Upload' : 'Current Scan'}
                </button>
              )}
              <button type="button" onClick={() => setZoom((z) => Math.max(0.75, z - 0.25))} className={`p-1.5 rounded-lg border cursor-pointer ${isDarkMode ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-300 hover:bg-slate-100'}`}>
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-bold px-1">{Math.round(zoom * 100)}%</span>
              <button type="button" onClick={() => setZoom((z) => Math.min(2.5, z + 0.25))} className={`p-1.5 rounded-lg border cursor-pointer ${isDarkMode ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-300 hover:bg-slate-100'}`}>
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="relative h-[520px] rounded-xl border border-slate-700/40 bg-black/50 overflow-auto flex items-start justify-center p-2">
            {activePage ? (
              <div className="relative inline-block" style={{ width: `${zoom * 100}%` }}>
                <ProtectedScanImage
                  src={showOriginalUpload && activePage.original_image_url ? activePage.original_image_url : activePage.image_url}
                  alt={`Original Page ${activePage.page_order}`}
                  className="w-full h-auto rounded-lg"
                />
                {Array.isArray(activeEval?.bounding_box) && activeEval.bounding_box.length === 4 && activeEval.page_id === activePage.id && (
                  <div
                    className="absolute border-2 border-cyan-400 bg-cyan-400/10 pointer-events-none rounded"
                    style={{
                      top: `${activeEval.bounding_box[0] / 10}%`,
                      left: `${activeEval.bounding_box[1] / 10}%`,
                      height: `${Math.max(4, (activeEval.bounding_box[2] - activeEval.bounding_box[0]) / 10)}%`,
                      width: `${Math.max(8, (activeEval.bounding_box[3] - activeEval.bounding_box[1]) / 10)}%`,
                    }}
                  />
                )}
              </div>
            ) : (
              <p className={`text-xs m-auto ${mutedCls}`}>No scan page selected.</p>
            )}
          </div>
        </div>

        {/* RIGHT: Extracted Text, Question Mapping & Grading Controls */}
        <div className={cardCls}>
          {!activeEval ? (
            <div className={`py-16 text-center text-xs ${mutedCls}`}>
              Run &ldquo;Extract &amp; Check with AI&rdquo; in Scan &amp; Key Setup or add a missed answer region above.
            </div>
          ) : (
            <div className="space-y-3">
              {/* Separate Status Badges: OCR Confidence, Mapping Status, Grading Status */}
              <div className="flex flex-wrap gap-2">
                <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${
                  isDarkMode ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-100 border-slate-300 text-slate-800'
                }`}>
                  OCR Confidence: {activeEval.ocr_confidence !== null && activeEval.ocr_confidence !== undefined ? `${Math.round(Number(activeEval.ocr_confidence) * 100)}% (${activeEval.ocr_status})` : activeEval.ocr_status}
                </span>
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-500">
                  Mapping: {activeEval.mapping_status}
                </span>
                <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${
                  activeEval.grading_status === 'needs_review'
                    ? 'bg-amber-500/15 border-amber-500/30 text-amber-500'
                    : activeEval.grading_status === 'ai_graded'
                      ? 'bg-cyan-500/15 border-cyan-500/30 text-cyan-400'
                      : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-500'
                }`}>
                  Grading: {activeEval.grading_status} ({activeEval.outcome})
                </span>
              </div>

              {/* Safety Flags & Review Reasons */}
              {(activeEval.has_diagram || activeEval.is_crossed_out || activeEval.is_illegible || activeEval.unclear_digits_or_units || activeEval.out_of_order) && (
                <div className="flex flex-wrap gap-1.5 text-[10px] font-bold uppercase">
                  {activeEval.has_diagram && <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-500">Diagram Detected</span>}
                  {activeEval.is_crossed_out && <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-500">Crossed Out / Overwritten</span>}
                  {activeEval.is_illegible && <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-500">Illegible Handwriting</span>}
                  {activeEval.unclear_digits_or_units && <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-500">Unclear Digits / Units</span>}
                  {activeEval.out_of_order && <span className="px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-500">Out of Order</span>}
                </div>
              )}

              {Array.isArray(activeEval.review_reasons) && activeEval.review_reasons.length > 0 && (
                <div className={`rounded-xl border p-2.5 text-xs space-y-0.5 ${
                  isDarkMode ? 'border-amber-500/30 bg-amber-500/10 text-amber-200' : 'border-amber-300 bg-amber-50 text-amber-900'
                }`}>
                  {activeEval.review_reasons.map((r, i) => (
                    <div key={i} className="flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                      <span>{r}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Question Mapping Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={`block text-[10px] font-bold uppercase mb-1 ${mutedCls}`}>Mapped Question #</label>
                  <select
                    value={editDraft.question_number || ''}
                    onChange={(e) => {
                      const nextNum = e.target.value;
                      const nextQ = questions.find((q) => String(q.question_number) === String(nextNum));
                      setEditDraft((d) => {
                        let nextMarks = d.awarded_marks;
                        if (nextQ && nextMarks !== '' && !isNaN(Number(nextMarks)) && Number(nextMarks) > Number(nextQ.max_marks)) {
                          nextMarks = String(nextQ.max_marks);
                        }
                        return { ...d, question_number: nextNum, awarded_marks: nextMarks };
                      });
                    }}
                    className={inputCls}
                  >
                    <option value="">-- Unmapped --</option>
                    {questions.map((q) => (
                      <option key={q.id} value={q.question_number}>
                        Q{q.question_number} ({q.question_type} · {q.max_marks}m)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={`block text-[10px] font-bold uppercase mb-1 ${mutedCls}`}>
                    Awarded Marks (Max: {maxMarksValue ?? '-'})
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min={minMarksValue}
                    max={maxMarksValue !== null ? Number(maxMarksValue) : undefined}
                    value={editDraft.awarded_marks ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val !== '' && !isNaN(Number(val)) && maxMarksValue !== null && Number(val) > Number(maxMarksValue)) {
                        setEditDraft((d) => ({ ...d, awarded_marks: String(maxMarksValue) }));
                        return;
                      }
                      setEditDraft((d) => ({ ...d, awarded_marks: val }));
                    }}
                    placeholder="Pending review"
                    className={inputCls}
                  />
                  <p className={`text-[10px] mt-1 ${mutedCls}`}>
                    {activeEval.grading_status === 'ai_graded'
                      ? `AI gave ${activeEval.awarded_marks ?? 0} / ${maxMarksValue ?? '-'} marks — edit if needed.`
                      : `Max ${maxMarksValue ?? '-'} marks — teacher can edit anytime.`}
                  </p>
                </div>
              </div>

              {activeQuestion && (
                <div className={`rounded-xl border p-2.5 text-xs ${subBoxCls}`}>
                  <span className="text-[10px] font-bold uppercase text-indigo-500 block mb-0.5">Paper Question &amp; Key</span>
                  <p>{activeQuestion.question_text}</p>
                  <p className="text-emerald-500 mt-1 text-[11px]">
                    {activeQuestion.key_source === 'ai_teacher' ? 'AI Solved Reference: ' : 'Approved Answer: '}
                    <strong>{activeQuestion.correct_answer || '(AI Checked / Teacher Graded)'}</strong>
                  </p>
                </div>
              )}

              {editDraft.ai_teacher_summary && (
                <div className={`rounded-xl border p-2.5 text-xs ${
                  isDarkMode ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-100' : 'border-cyan-300 bg-cyan-50 text-cyan-900'
                }`}>
                  <span className="text-[10px] font-bold uppercase text-cyan-400 block mb-0.5">AI Verification &amp; Explanation</span>
                  <p>{editDraft.ai_teacher_summary}</p>
                </div>
              )}

              {/* Editable Extracted OCR Text */}
              <div>
                <label className={`block text-[10px] font-bold uppercase mb-1 ${mutedCls}`}>
                  Extracted Handwritten Text (Admin Editable)
                </label>
                <textarea
                  rows={4}
                  value={editDraft.extracted_answer_text || ''}
                  onChange={(e) => setEditDraft((d) => ({ ...d, extracted_answer_text: e.target.value }))}
                  className={`${inputCls} p-3 font-mono leading-relaxed`}
                />
              </div>

              {/* Rubric Points Checklist */}
              {Array.isArray(editDraft.rubric_evaluation) && editDraft.rubric_evaluation.length > 0 && (
                <div className="space-y-1.5">
                  <span className={`block text-[10px] font-bold uppercase ${mutedCls}`}>Rubric Points Breakdown</span>
                  {editDraft.rubric_evaluation.map((pt, idx) => (
                    <div key={pt.id || idx} className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${subBoxCls}`}>
                      <span className="flex-1">{pt.description} ({pt.max_marks}m)</span>
                      <div className="flex items-center gap-1">
                        {['met', 'partial', 'missed'].map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => toggleRubricStatus(idx, st)}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase cursor-pointer ${
                              pt.status === st
                                ? 'bg-indigo-600 text-white'
                                : isDarkMode ? 'bg-slate-800 text-slate-400' : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Multi-step Physics/Maths Evaluation */}
              {editDraft.step_evaluation && typeof editDraft.step_evaluation === 'object' && (
                <div className="space-y-1.5">
                  <span className={`block text-[10px] font-bold uppercase ${mutedCls}`}>Multi-Step Scheme Marks</span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {Object.entries(editDraft.step_evaluation).map(([key, val]) => (
                      <div key={key} className={`rounded-lg border p-2 text-xs ${subBoxCls}`}>
                        <span className={`text-[10px] uppercase font-bold block ${mutedCls}`}>{key.replace('_', ' ')} (/{val?.max_marks})</span>
                        <input
                          type="number"
                          step="0.25"
                          min="0"
                          max={val?.max_marks}
                          value={val?.awarded_marks ?? 0}
                          onChange={(e) => updateStepMarks(key, e.target.value)}
                          className={`${inputCls} mt-1`}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Mistake Diagnostics & Student Guidance Overrides */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className={`block text-[10px] font-bold uppercase mb-1 ${mutedCls}`}>Where Answer Went Wrong</label>
                  <input
                    value={editDraft.where_went_wrong || ''}
                    onChange={(e) => setEditDraft((d) => ({ ...d, where_went_wrong: e.target.value }))}
                    placeholder="Specific step/formula mistake..."
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={`block text-[10px] font-bold uppercase mb-1 ${mutedCls}`}>Concept to Revise</label>
                  <input
                    value={editDraft.concept_to_revise || ''}
                    onChange={(e) => setEditDraft((d) => ({ ...d, concept_to_revise: e.target.value }))}
                    placeholder="Target concept for revision..."
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={`block text-[10px] font-bold uppercase mb-1 ${mutedCls}`}>Correct Method / Steps</label>
                  <input
                    value={editDraft.correct_method_steps || ''}
                    onChange={(e) => setEditDraft((d) => ({ ...d, correct_method_steps: e.target.value }))}
                    placeholder="Expected solution steps..."
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={`block text-[10px] font-bold uppercase mb-1 ${mutedCls}`}>What to Avoid Next Time</label>
                  <input
                    value={editDraft.avoid_next_time || ''}
                    onChange={(e) => setEditDraft((d) => ({ ...d, avoid_next_time: e.target.value }))}
                    placeholder="Respectful mistake-tied advice..."
                    className={inputCls}
                  />
                </div>
              </div>

              <div>
                <label className={`block text-[10px] font-bold uppercase mb-1 ${mutedCls}`}>Evaluator Notes</label>
                <input
                  value={editDraft.admin_notes || ''}
                  onChange={(e) => setEditDraft((d) => ({ ...d, admin_notes: e.target.value }))}
                  placeholder="Optional feedback visible on approved report..."
                  className={inputCls}
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                {activeEval.grading_status === 'ai_graded' && (
                  <button
                    type="button"
                    disabled={busyAction === 'save_eval'}
                    onClick={() => handleSaveEvaluation('accept_ai')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 text-cyan-400 text-xs font-bold hover:bg-cyan-500/20 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Accept AI Marks ({activeEval.awarded_marks ?? 0})</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyAction === 'save_eval'}
                  onClick={() => handleSaveEvaluation('clear_and_grade')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-500/40 text-emerald-500 text-xs font-bold hover:bg-emerald-500/10 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Confirm OCR &amp; Auto-Grade</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction === 'save_eval'}
                  onClick={() => handleSaveEvaluation('save')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Review / Override</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
