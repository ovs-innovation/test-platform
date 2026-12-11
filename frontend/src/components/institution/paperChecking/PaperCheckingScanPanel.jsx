import { useState, useEffect } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RotateCw,
  ArrowUp,
  ArrowDown,
  Upload,
  Trash2,
  UserCheck,
  KeyRound,
  Sparkles,
  ShieldCheck,
  Play,
  Loader2,
  RefreshCw,
  Plus,
  FileText,
} from 'lucide-react';
import ProtectedScanImage from './ProtectedScanImage.jsx';

export default function PaperCheckingScanPanel({
  job,
  pages = [],
  questions = [],
  students = [],
  isDarkMode = true,
  busyAction = '',
  onUploadPages,
  onReplacePage,
  onRotatePage,
  onReorderPages,
  onDeletePage,
  onRunQualityCheck,
  onAssignStudent,
  onUploadAnswerKey,
  onGenerateAiKey,
  onApproveKey,
  onUpdateQuestion,
  onAddQuestion,
  onDeleteQuestion,
  onViewQuestionPaperPdf,
  onExtractAndGrade,
}) {
  const [selectedStudentId, setSelectedStudentId] = useState(job?.student_id ? String(job.student_id) : '');
  const [expectedPagesInput, setExpectedPagesInput] = useState(job?.expected_page_count ? String(job.expected_page_count) : '');
  const [editingQuestionId, setEditingQuestionId] = useState(null);
  const [qForm, setQForm] = useState({});
  const [jsonError, setJsonError] = useState('');
  const [addQOpen, setAddQOpen] = useState(false);
  const [newQForm, setNewQForm] = useState({
    question_number: '',
    question_type: 'short_answer',
    question_text: '',
    max_marks: '4',
    negative_marks: '0',
    correct_answer: '',
    tolerance: '',
    allowed_units_text: '',
    subject: job?.subject || '',
    topic: '',
    allow_partial_marks: false,
    key_approved: true,
    rubric_json: '[]',
    step_json: '',
  });

  // Reset local form state cleanly whenever selected job changes
  useEffect(() => {
    setSelectedStudentId(job?.student_id ? String(job.student_id) : '');
    setExpectedPagesInput(job?.expected_page_count ? String(job.expected_page_count) : '');
    setEditingQuestionId(null);
    setJsonError('');
    setAddQOpen(false);
    setNewQForm((prev) => ({ ...prev, subject: job?.subject || '' }));
  }, [job?.id, job?.student_id, job?.expected_page_count, job?.subject]);

  const qualitySummary = job?.quality_summary || {};
  const blockingReasons = Array.isArray(qualitySummary.blocking_reasons) ? qualitySummary.blocking_reasons : [];
  const hasQualityBlocks = blockingReasons.length > 0;

  const movePageOrder = (idx, dir) => {
    const target = idx + dir;
    if (target < 0 || target >= pages.length) return;
    const ids = pages.map((p) => p.id);
    const [moved] = ids.splice(idx, 1);
    ids.splice(target, 0, moved);
    onReorderPages(ids);
  };

  const startEditQuestion = (q) => {
    setEditingQuestionId(q.id);
    setJsonError('');
    setQForm({
      question_type: q.question_type || 'short_answer',
      subject: q.subject || job?.subject || '',
      topic: q.topic || '',
      max_marks: q.max_marks ?? 4,
      negative_marks: q.negative_marks ?? 0,
      correct_answer: q.correct_answer || '',
      tolerance: q.tolerance ?? '',
      allowed_units_text: Array.isArray(q.allowed_units) ? q.allowed_units.join(', ') : '',
      solution_steps: q.solution_steps || '',
      concept_to_revise: q.concept_to_revise || '',
      allow_partial_marks: Boolean(q.allow_partial_marks),
      rubric_json: JSON.stringify(q.rubric_points || [], null, 2),
      step_json: q.step_breakdown ? JSON.stringify(q.step_breakdown, null, 2) : '',
      key_approved: Boolean(q.key_approved),
    });
  };

  const saveQuestion = (qId) => {
    let parsedRubric = [];
    let parsedSteps = null;
    try {
      parsedRubric = qForm.rubric_json?.trim() ? JSON.parse(qForm.rubric_json) : [];
    } catch {
      setJsonError('Invalid Rubric JSON format. Provide an array like [{"id":"r1","description":"...","max_marks":2,"keywords":["..."]}].');
      return;
    }
    try {
      parsedSteps = qForm.step_json?.trim() ? JSON.parse(qForm.step_json) : null;
    } catch {
      setJsonError('Invalid Step Breakdown JSON format. Provide e.g. {"formula":1,"method":1,"substitution":1,"final_answer":1}.');
      return;
    }
    setJsonError('');
    const allowedUnits = String(qForm.allowed_units_text || '')
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);

    onUpdateQuestion(qId, {
      question_type: qForm.question_type,
      subject: qForm.subject || null,
      topic: qForm.topic || null,
      max_marks: Number(qForm.max_marks || 0),
      negative_marks: Number(qForm.negative_marks || 0),
      correct_answer: qForm.correct_answer || null,
      tolerance: qForm.tolerance === '' ? null : Number(qForm.tolerance),
      allowed_units: allowedUnits,
      unit_rule: allowedUnits.length > 0 ? { canonical_unit: allowedUnits[0], conversions: Object.fromEntries(allowedUnits.map((u) => [u, 1])) } : null,
      solution_steps: qForm.solution_steps || null,
      concept_to_revise: qForm.concept_to_revise || null,
      allow_partial_marks: Boolean(qForm.allow_partial_marks),
      rubric_points: parsedRubric,
      step_breakdown: parsedSteps,
      key_approved: Boolean(qForm.key_approved),
    });
    setEditingQuestionId(null);
  };

  const handleCreateManualQuestion = (e) => {
    e.preventDefault();
    let parsedRubric = [];
    let parsedSteps = null;
    try {
      parsedRubric = newQForm.rubric_json?.trim() ? JSON.parse(newQForm.rubric_json) : [];
      parsedSteps = newQForm.step_json?.trim() ? JSON.parse(newQForm.step_json) : null;
    } catch {
      setJsonError('Invalid Rubric or Step Breakdown JSON in new question form.');
      return;
    }
    setJsonError('');
    const allowedUnits = String(newQForm.allowed_units_text || '')
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);

    onAddQuestion({
      question_number: newQForm.question_number || String(questions.length + 1),
      question_type: newQForm.question_type,
      question_text: newQForm.question_text || `Question ${newQForm.question_number || questions.length + 1}`,
      max_marks: Number(newQForm.max_marks || 4),
      negative_marks: Number(newQForm.negative_marks || 0),
      correct_answer: newQForm.correct_answer || null,
      tolerance: newQForm.tolerance === '' ? null : Number(newQForm.tolerance),
      allowed_units: allowedUnits,
      unit_rule: allowedUnits.length > 0 ? { canonical_unit: allowedUnits[0], conversions: Object.fromEntries(allowedUnits.map((u) => [u, 1])) } : null,
      subject: newQForm.subject || job?.subject || null,
      topic: newQForm.topic || null,
      allow_partial_marks: Boolean(newQForm.allow_partial_marks),
      key_approved: Boolean(newQForm.key_approved),
      rubric_points: parsedRubric,
      step_breakdown: parsedSteps,
    });
    setAddQOpen(false);
    setNewQForm({
      question_number: '',
      question_type: 'short_answer',
      question_text: '',
      max_marks: '4',
      negative_marks: '0',
      correct_answer: '',
      tolerance: '',
      allowed_units_text: '',
      subject: job?.subject || '',
      topic: '',
      allow_partial_marks: false,
      key_approved: true,
      rubric_json: '[]',
      step_json: '',
    });
  };

  const cardCls = `rounded-2xl border p-4 ${isDarkMode ? 'bg-[#0B1730] border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900'}`;
  const subItemCls = isDarkMode ? 'border-slate-800 bg-slate-900/50 text-slate-100' : 'border-slate-200 bg-slate-50 text-slate-900';
  const inputCls = `w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none ${
    isDarkMode ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
  }`;
  const mutedCls = isDarkMode ? 'text-slate-400' : 'text-slate-600';
  const outlineBtnCls = `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
    isDarkMode ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : 'border-slate-300 text-slate-700 hover:bg-slate-100'
  }`;

  return (
    <div className="space-y-4">
      {/* Student Identity Assignment Bar */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <UserCheck className={`w-5 h-5 mt-0.5 ${job?.student_id ? 'text-emerald-500' : 'text-amber-500'}`} />
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider">Student Identity & Roll Matching</h3>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                  job?.student_id
                    ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                    : 'bg-amber-500/10 text-amber-500 border-amber-500/30'
                }`}>
                  {job?.identity_status || 'unmatched'}
                </span>
              </div>
              <p className={`text-xs mt-0.5 ${mutedCls}`}>
                {job?.detected_roll_number
                  ? `OCR Detected Roll No: ${job.detected_roll_number}`
                  : 'No readable roll number detected yet. Select student manually if missing or unclear.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select student for roll matching"
              value={selectedStudentId}
              onChange={(e) => setSelectedStudentId(e.target.value)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                isDarkMode ? 'border-slate-700 bg-slate-900 text-slate-100' : 'border-slate-300 bg-white text-slate-900'
              }`}
            >
              <option value="">-- Select Student --</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.roll_number ? `(${s.roll_number})` : ''} {s.batch_name ? `· ${s.batch_name}` : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedStudentId || busyAction === 'assign_student'}
              onClick={() => onAssignStudent({ student_id: Number(selectedStudentId) })}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
            >
              Assign Student
            </button>
          </div>
        </div>
      </div>

      {/* Scan Quality & Page Ordering */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h3 className="text-xs font-extrabold uppercase tracking-wider">
              Answer Sheet Scans & Quality Gate ({pages.length} page{pages.length === 1 ? '' : 's'})
            </h3>
            <p className={`text-[11px] ${mutedCls}`}>
              Checks blur, low resolution, rotation, cut-off edges, and missing pages before extraction & grading.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {job?.question_paper_url && (
              <button type="button" onClick={onViewQuestionPaperPdf} className={outlineBtnCls}>
                <FileText className="w-3.5 h-3.5 text-indigo-500" />
                <span>View Question Paper PDF</span>
              </button>
            )}
            <input
              type="number"
              min="1"
              aria-label="Expected page count"
              placeholder="Expected pgs"
              value={expectedPagesInput}
              onChange={(e) => setExpectedPagesInput(e.target.value)}
              className={`w-28 rounded-xl border px-2.5 py-1.5 text-xs ${
                isDarkMode ? 'border-slate-700 bg-slate-900 text-slate-100' : 'border-slate-300 bg-white text-slate-900'
              }`}
            />
            <button
              type="button"
              onClick={() => onRunQualityCheck({ expected_page_count: expectedPagesInput || null })}
              disabled={busyAction === 'quality_check'}
              className={outlineBtnCls}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'quality_check' ? 'animate-spin' : ''}`} />
              <span>Re-Check Quality</span>
            </button>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Pages</span>
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  if (files.length) onUploadPages(files);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>

        {hasQualityBlocks && (
          <div className={`mb-3 rounded-xl border p-3 text-xs space-y-1 ${
            isDarkMode ? 'border-rose-500/40 bg-rose-500/10 text-rose-200' : 'border-rose-300 bg-rose-50 text-rose-800'
          }`}>
            <div className="font-extrabold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" />
              <span>Poor Scan(s) Detected — Please Replace Poor Scans Before Grading</span>
            </div>
            <ul className="list-disc pl-5 text-[11px] space-y-0.5">
              {blockingReasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
        )}

        {pages.length === 0 ? (
          <p className={`text-xs py-4 text-center ${mutedCls}`}>No scans uploaded yet. Upload student answer sheet photos above.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {pages.map((p, idx) => {
              const issues = Array.isArray(p.quality_issues) ? p.quality_issues : [];
              const badgeCls =
                p.quality_status === 'passed'
                  ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                  : p.quality_status === 'warning'
                    ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                    : 'bg-rose-500/15 text-rose-500 border-rose-500/30';

              return (
                <div
                  key={p.id}
                  className={`rounded-xl border p-3 flex flex-col gap-2 ${
                    p.quality_status === 'failed'
                      ? isDarkMode ? 'border-rose-500/50 bg-rose-950/15' : 'border-rose-300 bg-rose-50'
                      : subItemCls
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-indigo-500">Page #{p.page_order}</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase ${badgeCls}`}>
                      {p.quality_status}
                    </span>
                  </div>

                  <div className="relative h-40 rounded-lg overflow-hidden bg-black/40 border border-slate-700/40 flex items-center justify-center">
                    <ProtectedScanImage src={p.image_url} alt={`Scan Page ${p.page_order}`} className="max-h-full max-w-full object-contain" />
                  </div>

                  <div className={`text-[11px] flex items-center justify-between ${mutedCls}`}>
                    <span>{p.width || '?'}×{p.height || '?'}px</span>
                    <span>Sharpness: {p.quality_metrics?.sharpness ?? '-'}</span>
                  </div>

                  {issues.length > 0 && (
                    <div className="space-y-1">
                      {issues.map((iss, i) => (
                        <p key={i} className={`text-[11px] leading-snug ${iss.severity === 'failed' ? 'text-rose-500' : 'text-amber-500'}`}>
                          • {iss.message}
                        </p>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1 mt-auto">
                    <button type="button" onClick={() => movePageOrder(idx, -1)} disabled={idx === 0} className={`p-1.5 rounded-lg border disabled:opacity-30 cursor-pointer ${isDarkMode ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-300 hover:bg-slate-100'}`} title="Move Earlier">
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => movePageOrder(idx, 1)} disabled={idx === pages.length - 1} className={`p-1.5 rounded-lg border disabled:opacity-30 cursor-pointer ${isDarkMode ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-300 hover:bg-slate-100'}`} title="Move Later">
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => onRotatePage(p.id, 90)} className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${isDarkMode ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-300 hover:bg-slate-100'}`}>
                      <RotateCw className="w-3 h-3" /> Rotate
                    </button>
                    <label className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold cursor-pointer">
                      <Upload className="w-3 h-3" /> Replace
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) onReplacePage(p.id, file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <button type="button" onClick={() => onDeletePage(p.id)} className="ml-auto p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer" title="Remove Page">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className={`mt-4 pt-3 border-t flex flex-wrap items-center justify-between gap-2 ${isDarkMode ? 'border-slate-800' : 'border-slate-200'}`}>
          <div className={`text-xs ${mutedCls}`}>
            {hasQualityBlocks
              ? 'Replace flagged poor scans first, or confirm exception if legibility is acceptable.'
              : 'All scans passed quality gates and are ready for OCR & region mapping.'}
          </div>
          <div className="flex items-center gap-2">
            {hasQualityBlocks && (
              <button
                type="button"
                disabled={busyAction === 'extract_grade'}
                onClick={() => onExtractAndGrade(true)}
                className="px-3 py-2 rounded-xl border border-amber-500/50 text-amber-500 text-xs font-bold hover:bg-amber-500/10 cursor-pointer"
              >
                Proceed Despite Scan Warning
              </button>
            )}
            <button
              type="button"
              disabled={pages.length === 0 || hasQualityBlocks || busyAction === 'extract_grade'}
              onClick={() => onExtractAndGrade(false)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold disabled:opacity-40 cursor-pointer"
            >
              {busyAction === 'extract_grade' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>
                {busyAction === 'extract_grade'
                  ? 'Checking Answers with AI...'
                  : job?.checking_mode !== 'official_key' && !job?.key_approved
                    ? 'Extract & Check with AI'
                    : 'Extract & Auto-Grade'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Answer Key & Marking Scheme Rules */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h4 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-emerald-500" />
              <span>Answer Key & Marking Scheme ({questions.length} questions)</span>
            </h4>
            <p className={`text-[11px] ${mutedCls}`}>
              {job?.key_approved
                ? 'Official approved key active for deterministic grading.'
                : 'No official key needed: AI reads every question, verifies what the student wrote, explains mistakes, and awards editable marks.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${
              job?.key_approved
                ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                : 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30'
            }`}>
              {job?.key_approved
                ? `Key Status: ${job?.key_source || 'official'} (Approved)`
                : 'Mode: AI Teacher Checking (No Key Required)'}
            </span>
            <label className={outlineBtnCls}>
              <Upload className="w-3.5 h-3.5 text-emerald-500" />
              <span>Upload Official Key</span>
              <input
                type="file"
                accept=".pdf,.json,.csv,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUploadAnswerKey(file);
                  e.target.value = '';
                }}
              />
            </label>
            <button type="button" onClick={() => setAddQOpen((v) => !v)} className={outlineBtnCls}>
              <Plus className="w-3.5 h-3.5 text-indigo-500" />
              <span>{addQOpen ? 'Cancel Add' : 'Add Question'}</span>
            </button>
            {!job?.key_approved && questions.length > 0 && (
              <button
                type="button"
                onClick={onGenerateAiKey}
                disabled={busyAction === 'ai_key'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-500/40 text-indigo-500 text-xs font-bold hover:bg-indigo-500/10 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{busyAction === 'ai_key' ? 'Drafting Key...' : 'Draft Key with AI'}</span>
              </button>
            )}
            {questions.length > 0 && !job?.key_approved && (
              <button
                type="button"
                onClick={onApproveKey}
                disabled={busyAction === 'approve_key'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Verify & Approve Key</span>
              </button>
            )}
          </div>
        </div>

        {jsonError && (
          <div className="mb-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-500 font-semibold">
            {jsonError}
          </div>
        )}

        {/* Manual Add Question Form */}
        {addQOpen && (
          <form onSubmit={handleCreateManualQuestion} className={`mb-3 rounded-xl border p-3 space-y-2 ${subItemCls}`}>
            <p className="text-xs font-extrabold text-indigo-500">Add Paper Question & Marking Rule Manually</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <input value={newQForm.question_number} onChange={(e) => setNewQForm((f) => ({ ...f, question_number: e.target.value }))} placeholder={`Q# (e.g. ${questions.length + 1})`} className={inputCls} />
              <select value={newQForm.question_type} onChange={(e) => setNewQForm((f) => ({ ...f, question_type: e.target.value }))} className={inputCls}>
                <option value="mcq">MCQ</option>
                <option value="numerical">Numerical</option>
                <option value="short_answer">Short Answer</option>
                <option value="long_answer">Long Answer</option>
                <option value="multi_step">Multi-Step Physics/Maths</option>
              </select>
              <input type="number" step="0.5" value={newQForm.max_marks} onChange={(e) => setNewQForm((f) => ({ ...f, max_marks: e.target.value }))} placeholder="Max Marks" className={inputCls} />
              <input type="number" step="0.25" value={newQForm.negative_marks} onChange={(e) => setNewQForm((f) => ({ ...f, negative_marks: e.target.value }))} placeholder="Neg Marks" className={inputCls} />
            </div>
            <input value={newQForm.question_text} onChange={(e) => setNewQForm((f) => ({ ...f, question_text: e.target.value }))} placeholder="Question prompt / description" className={inputCls} required />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input value={newQForm.correct_answer} onChange={(e) => setNewQForm((f) => ({ ...f, correct_answer: e.target.value }))} placeholder="Expected answer (optional)" className={inputCls} />
              <input type="number" step="0.01" value={newQForm.tolerance} onChange={(e) => setNewQForm((f) => ({ ...f, tolerance: e.target.value }))} placeholder="Tolerance (±)" className={inputCls} />
              <input value={newQForm.allowed_units_text} onChange={(e) => setNewQForm((f) => ({ ...f, allowed_units_text: e.target.value }))} placeholder="Approved units (comma-sep)" className={inputCls} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <textarea rows={2} value={newQForm.rubric_json} onChange={(e) => setNewQForm((f) => ({ ...f, rubric_json: e.target.value }))} placeholder='Rubric JSON e.g. [{"id":"r1","description":"State law","max_marks":2,"keywords":["flux"]}]' className={`${inputCls} font-mono`} />
              <textarea rows={2} value={newQForm.step_json} onChange={(e) => setNewQForm((f) => ({ ...f, step_json: e.target.value }))} placeholder='Step breakdown JSON e.g. {"formula":1,"method":1,"substitution":1,"final_answer":1}' className={`${inputCls} font-mono`} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={newQForm.allow_partial_marks} onChange={(e) => setNewQForm((f) => ({ ...f, allow_partial_marks: e.target.checked }))} />
                  <span>Allow partial marks</span>
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={newQForm.key_approved} onChange={(e) => setNewQForm((f) => ({ ...f, key_approved: e.target.checked }))} />
                  <span>Approved</span>
                </label>
              </div>
              <button type="submit" className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer">
                Save Question
              </button>
            </div>
          </form>
        )}

        <div className="space-y-2 max-h-96 overflow-y-auto">
          {questions.map((q) => (
            <div key={q.id} className={`rounded-xl border p-3 text-xs ${subItemCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-black text-indigo-500">Q{q.question_number}</span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${isDarkMode ? 'bg-slate-800 text-slate-300' : 'bg-slate-200 text-slate-700'}`}>{q.question_type}</span>
                  <span className={`text-[11px] ${mutedCls}`}>+{q.max_marks} / -{q.negative_marks}</span>
                  {q.key_approved ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" title="Approved Key" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500" title="Needs Approval" />
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => (editingQuestionId === q.id ? setEditingQuestionId(null) : startEditQuestion(q))}
                    className="text-[11px] font-bold text-indigo-500 hover:underline cursor-pointer"
                  >
                    {editingQuestionId === q.id ? 'Close' : 'Edit Scheme / Key'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteQuestion(q.id)}
                    className="text-[11px] font-bold text-rose-500 hover:underline cursor-pointer"
                  >
                    Delete
                  </button>
                </div>
              </div>
              <p className="mt-1 line-clamp-2">{q.question_text}</p>
              <div className={`text-[11px] mt-1 flex flex-wrap gap-3 ${mutedCls}`}>
                <span>Answer: <strong>{q.correct_answer || '(Not set)'}</strong></span>
                {q.tolerance !== null && q.tolerance !== undefined && <span>Tolerance: ±{q.tolerance}</span>}
                {Array.isArray(q.allowed_units) && q.allowed_units.length > 0 && <span>Units: {q.allowed_units.join(', ')}</span>}
                {Array.isArray(q.rubric_points) && q.rubric_points.length > 0 && <span>Rubric pts: {q.rubric_points.length}</span>}
                {q.step_breakdown && <span>Multi-step scheme configured</span>}
                {q.allow_partial_marks && <span className="text-emerald-500">Partial marks allowed</span>}
              </div>

              {editingQuestionId === q.id && (
                <div className={`mt-3 pt-3 border-t space-y-2 ${isDarkMode ? 'border-slate-800' : 'border-slate-200'}`}>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <label className={`text-[10px] font-bold uppercase ${mutedCls}`}>Type</label>
                      <select value={qForm.question_type} onChange={(e) => setQForm((f) => ({ ...f, question_type: e.target.value }))} className={inputCls}>
                        <option value="mcq">MCQ</option>
                        <option value="numerical">Numerical</option>
                        <option value="short_answer">Short Answer</option>
                        <option value="long_answer">Long Answer</option>
                        <option value="multi_step">Multi-Step Physics/Maths</option>
                      </select>
                    </div>
                    <div>
                      <label className={`text-[10px] font-bold uppercase ${mutedCls}`}>Max Marks</label>
                      <input type="number" step="0.5" value={qForm.max_marks} onChange={(e) => setQForm((f) => ({ ...f, max_marks: e.target.value }))} className={inputCls} />
                    </div>
                    <div>
                      <label className={`text-[10px] font-bold uppercase ${mutedCls}`}>Negative Marks</label>
                      <input type="number" step="0.25" value={qForm.negative_marks} onChange={(e) => setQForm((f) => ({ ...f, negative_marks: e.target.value }))} className={inputCls} />
                    </div>
                    <div>
                      <label className={`text-[10px] font-bold uppercase ${mutedCls}`}>Tolerance (±)</label>
                      <input type="number" step="0.01" value={qForm.tolerance} onChange={(e) => setQForm((f) => ({ ...f, tolerance: e.target.value }))} className={inputCls} />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className={`text-[10px] font-bold uppercase ${mutedCls}`}>Correct Answer</label>
                      <input value={qForm.correct_answer} onChange={(e) => setQForm((f) => ({ ...f, correct_answer: e.target.value }))} className={inputCls} />
                    </div>
                    <div>
                      <label className={`text-[10px] font-bold uppercase ${mutedCls}`}>Approved Units (comma-separated)</label>
                      <input value={qForm.allowed_units_text} onChange={(e) => setQForm((f) => ({ ...f, allowed_units_text: e.target.value }))} placeholder="e.g. m/s, unitless" className={inputCls} />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className={`text-[10px] font-bold uppercase ${mutedCls}`}>Subject</label>
                      <input value={qForm.subject} onChange={(e) => setQForm((f) => ({ ...f, subject: e.target.value }))} className={inputCls} />
                    </div>
                    <div>
                      <label className={`text-[10px] font-bold uppercase ${mutedCls}`}>Verified Topic (Optional)</label>
                      <input value={qForm.topic} onChange={(e) => setQForm((f) => ({ ...f, topic: e.target.value }))} placeholder="e.g. Electrostatics" className={inputCls} />
                    </div>
                    <div>
                      <label className={`text-[10px] font-bold uppercase ${mutedCls}`}>Concept to Revise</label>
                      <input value={qForm.concept_to_revise} onChange={(e) => setQForm((f) => ({ ...f, concept_to_revise: e.target.value }))} placeholder="e.g. Gauss Law" className={inputCls} />
                    </div>
                  </div>
                  <div>
                    <label className={`text-[10px] font-bold uppercase ${mutedCls}`}>Correct Method / Solution Steps (Optional)</label>
                    <input value={qForm.solution_steps} onChange={(e) => setQForm((f) => ({ ...f, solution_steps: e.target.value }))} placeholder="Step-by-step expected solution method..." className={inputCls} />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className={`text-[10px] font-bold uppercase ${mutedCls}`}>Rubric Points JSON</label>
                      <textarea rows={3} value={qForm.rubric_json} onChange={(e) => setQForm((f) => ({ ...f, rubric_json: e.target.value }))} placeholder='[{"id":"r1","description":"State law","max_marks":2,"keywords":["emf"]}]' className={`${inputCls} font-mono`} />
                    </div>
                    <div>
                      <label className={`text-[10px] font-bold uppercase ${mutedCls}`}>Multi-Step Breakdown JSON (Formula/Method/Substitution/Calculation/Units/Final Answer)</label>
                      <textarea rows={3} value={qForm.step_json} onChange={(e) => setQForm((f) => ({ ...f, step_json: e.target.value }))} placeholder='{"formula":1,"method":1,"substitution":1,"final_answer":1}' className={`${inputCls} font-mono`} />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 pt-1">
                    <label className="inline-flex items-center gap-1.5 text-xs">
                      <input type="checkbox" checked={qForm.allow_partial_marks} onChange={(e) => setQForm((f) => ({ ...f, allow_partial_marks: e.target.checked }))} />
                      <span>Allow partial marks on rubric</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-xs">
                      <input type="checkbox" checked={qForm.key_approved} onChange={(e) => setQForm((f) => ({ ...f, key_approved: e.target.checked }))} />
                      <span>Approve this question key</span>
                    </label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => saveQuestion(q.id)} className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer">
                      Save & Regrade
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
