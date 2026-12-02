import { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import {
  BookOpen,
  Search,
  Sparkles,
  Plus,
  Check,
  X,
  Trash2,
  Layers,
  Users,
  User,
  Building2,
  Clock,
  Award,
  ChevronLeft,
  ChevronRight,
  Shuffle,
  Lock,
  Loader2,
  CheckCircle2,
  Send,
  FileText,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext.jsx';
import { institutionDashboardService } from '../../lib/services.js';
import MathRenderer from '../common/MathRenderer.jsx';
import { getMediaUrl } from '../../lib/media.js';

const parseOptionsList = (raw) => {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
    } catch (_) {}
  }
  if (trimmed.includes('|')) {
    return trimmed.split(/\s*\|\s*/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
};

const getOptionLabel = (opt) => {
  if (opt && typeof opt === 'object') return opt.text ?? opt.label ?? '';
  return String(opt ?? '');
};

export default function QuestionBankTestBuilder({
  instId: propInstId,
  institution: propInstitution,
  batches: propBatches,
  students: propStudents,
  onTestCreated,
  isDarkMode: propDarkMode,
}) {
  const ctx = useOutletContext() || {};
  const navigate = useNavigate();
  const toast = useToast();

  const instId = propInstId || ctx.instId || ctx.institution?.id || 1;
  const institution = propInstitution || ctx.institution || ctx.profile || null;
  const batches = Array.isArray(propBatches || ctx.batches) ? (propBatches || ctx.batches) : [];
  const students = Array.isArray(propStudents || ctx.students) ? (propStudents || ctx.students) : [];
  const isDarkMode = propDarkMode !== undefined ? propDarkMode : (ctx.isDarkMode ?? true);

  const hasAccess = Boolean(institution?.question_bank_access);
  const allowedExams = useMemo(() => {
    const raw = institution?.question_bank_exams;
    if (Array.isArray(raw) && raw.length > 0) {
      return raw.map((e) => String(e).toUpperCase()).filter((e) => e === 'NEET' || e === 'JEE');
    }
    return ['NEET', 'JEE'];
  }, [institution?.question_bank_exams]);

  // Test metadata
  const [title, setTitle] = useState('');
  const [targetExam, setTargetExam] = useState(allowedExams[0] || 'NEET');
  const [durationMinutes, setDurationMinutes] = useState(180);
  const [passingMarks, setPassingMarks] = useState(0);
  const [negativeMarking, setNegativeMarking] = useState(true);
  const [negativeMarks, setNegativeMarks] = useState(1);
  const [marksPerQuestion, setMarksPerQuestion] = useState(4);
  const [syllabus, setSyllabus] = useState('');

  // Question bank filters & data
  const [examFilter, setExamFilter] = useState(allowedExams.length === 1 ? allowedExams[0] : 'ALL');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [chapterFilter, setChapterFilter] = useState('All');
  const [difficultyFilter, setDifficultyFilter] = useState('All');
  const [typeFilter, setTypeFilter] = useState('All');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const limit = 15;

  const [metaLoading, setMetaLoading] = useState(false);
  const [questionsLoading, setQuestionsLoading] = useState(false);
  const [categories, setCategories] = useState([]);
  const [chapters, setChapters] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [totalQuestions, setTotalQuestions] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  // Selected questions basket
  const [selectedQuestions, setSelectedQuestions] = useState([]);
  const [autoPickCount, setAutoPickCount] = useState(15);
  const [pickingRandom, setPickingRandom] = useState(false);

  // Assignment settings
  const [assignTo, setAssignTo] = useState(batches.length > 0 ? 'batch' : 'all');
  const [selectedBatchIds, setSelectedBatchIds] = useState([]);
  const [selectedStudentIds, setSelectedStudentIds] = useState([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (allowedExams.length > 0 && !allowedExams.includes(targetExam)) {
      setTargetExam(allowedExams[0]);
    }
    if (allowedExams.length === 1 && examFilter === 'ALL') {
      setExamFilter(allowedExams[0]);
    }
  }, [allowedExams, targetExam, examFilter]);

  useEffect(() => {
    if (batches.length > 0 && selectedBatchIds.length === 0) {
      setSelectedBatchIds([batches[0].id]);
    }
  }, [batches]);

  const loadMeta = useCallback(async () => {
    if (!instId || !hasAccess) return;
    setMetaLoading(true);
    try {
      const res = await institutionDashboardService.questionBankMeta(instId, {
        exam_type: examFilter,
        category: categoryFilter,
      });
      setCategories(res?.categories || []);
      setChapters(res?.chapters || []);
    } catch (err) {
      console.warn('[QuestionBankTestBuilder] Failed to fetch metadata:', err);
    } finally {
      setMetaLoading(false);
    }
  }, [instId, hasAccess, examFilter, categoryFilter]);

  const loadQuestions = useCallback(async () => {
    if (!instId || !hasAccess) return;
    setQuestionsLoading(true);
    try {
      const res = await institutionDashboardService.questionBankQuestions(instId, {
        exam_type: examFilter,
        category: categoryFilter,
        chapter: chapterFilter,
        difficulty: difficultyFilter,
        question_type: typeFilter,
        search: searchQuery,
        page,
        limit,
      });
      setQuestions(res?.questions || []);
      setTotalQuestions(res?.total || 0);
      setTotalPages(res?.totalPages || 1);
    } catch (err) {
      toast?.error(err.response?.data?.message || err.message || 'Failed to load Question Bank questions.');
    } finally {
      setQuestionsLoading(false);
    }
  }, [instId, hasAccess, examFilter, categoryFilter, chapterFilter, difficultyFilter, typeFilter, searchQuery, page, toast]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    loadQuestions();
  }, [loadQuestions]);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchQuery(searchInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const selectedIdsSet = useMemo(() => new Set(selectedQuestions.map((q) => q.id)), [selectedQuestions]);

  const subjectSummary = useMemo(() => {
    const counts = {};
    for (const q of selectedQuestions) {
      const key = q.category || q.subject || 'General';
      counts[key] = (counts[key] || 0) + 1;
    }
    return Object.entries(counts);
  }, [selectedQuestions]);

  const estimatedTotalMarks = useMemo(() => {
    const pos = Math.max(1, Number(marksPerQuestion) || 4);
    return selectedQuestions.reduce((acc, q) => acc + (Number(q.marks) || pos), 0);
  }, [selectedQuestions, marksPerQuestion]);

  const toggleSelectQuestion = (q) => {
    setSelectedQuestions((prev) => {
      if (prev.some((item) => item.id === q.id)) {
        return prev.filter((item) => item.id !== q.id);
      }
      if (prev.length >= 200) {
        toast?.error('A single test supports up to 200 questions.');
        return prev;
      }
      return [...prev, q];
    });
  };

  const handleSelectPage = () => {
    setSelectedQuestions((prev) => {
      const existing = new Set(prev.map((p) => p.id));
      const additions = [];
      for (const q of questions) {
        if (!existing.has(q.id) && prev.length + additions.length < 200) {
          additions.push(q);
        }
      }
      return [...prev, ...additions];
    });
  };

  const handleAutoPick = async (countVal = autoPickCount) => {
    if (!hasAccess) return;
    const remainingCapacity = 200 - selectedQuestions.length;
    if (remainingCapacity <= 0) {
      toast?.error('Maximum 200 questions already selected.');
      return;
    }
    setPickingRandom(true);
    try {
      const res = await institutionDashboardService.questionBankRandomPick(instId, {
        exam_type: examFilter,
        category: categoryFilter,
        chapter: chapterFilter,
        difficulty: difficultyFilter,
        question_type: typeFilter,
        search: searchQuery,
        count: Math.min(remainingCapacity, Math.max(1, Number(countVal) || 15)),
        exclude_ids: selectedQuestions.map((q) => q.id),
      });
      const picked = res?.picked || [];
      if (picked.length === 0) {
        toast?.error('No additional unseen questions match your current filters.');
        return;
      }
      setSelectedQuestions((prev) => {
        const seen = new Set(prev.map((q) => q.id));
        const uniqueNew = picked.filter((q) => !seen.has(q.id));
        return [...prev, ...uniqueNew];
      });
      toast?.success(`Added ${picked.length} random question${picked.length === 1 ? '' : 's'} to your test basket.`);
    } catch (err) {
      toast?.error(err.response?.data?.message || err.message || 'Auto-pick failed.');
    } finally {
      setPickingRandom(false);
    }
  };

  const toggleBatchId = (bId) => {
    setSelectedBatchIds((prev) =>
      prev.includes(bId) ? prev.filter((id) => id !== bId) : [...prev, bId]
    );
  };

  const toggleStudentId = (sId) => {
    setSelectedStudentIds((prev) =>
      prev.includes(sId) ? prev.filter((id) => id !== sId) : [...prev, sId]
    );
  };

  const filteredStudents = useMemo(() => {
    if (!studentSearch.trim()) return students;
    const q = studentSearch.trim().toLowerCase();
    return students.filter(
      (s) =>
        (s.name || '').toLowerCase().includes(q) ||
        (s.roll_number || '').toLowerCase().includes(q) ||
        (s.email || '').toLowerCase().includes(q)
    );
  }, [students, studentSearch]);

  const handleCreateTest = async (e) => {
    e.preventDefault();
    if (!title.trim()) {
      toast?.error('Please enter a test title.');
      return;
    }
    if (selectedQuestions.length === 0) {
      toast?.error('Please pick at least one question from the Question Bank.');
      return;
    }
    if (assignTo === 'batch' && selectedBatchIds.length === 0) {
      toast?.error('Please select at least one batch, or choose another assignment option.');
      return;
    }
    if (assignTo === 'student' && selectedStudentIds.length === 0) {
      toast?.error('Please select at least one student, or choose another assignment option.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        title: title.trim(),
        target_exam: targetExam,
        syllabus: syllabus.trim(),
        duration_minutes: Number(durationMinutes) || 180,
        passing_marks: Number(passingMarks) || 0,
        negative_marking: Boolean(negativeMarking),
        negative_marks_per_wrong: negativeMarking ? (Number(negativeMarks) || 1) : 0,
        marks_per_question: Number(marksPerQuestion) || 4,
        question_ids: selectedQuestions.map((q) => q.id),
        assign_to: assignTo,
        batch_ids: assignTo === 'batch' ? selectedBatchIds : [],
        student_ids: assignTo === 'student' ? selectedStudentIds : [],
      };
      const res = await institutionDashboardService.createCustomTestFromQuestionBank(instId, payload);
      toast?.success(res?.message || `Test "${title}" created successfully!`);
      if (onTestCreated) {
        onTestCreated(res?.test);
      } else {
        navigate('/institution/test-series');
      }
    } catch (err) {
      toast?.error(err.response?.data?.message || err.message || 'Failed to create test from Question Bank.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!hasAccess) {
    return (
      <div
        className={`rounded-3xl border p-8 sm:p-12 text-center space-y-4 ${
          isDarkMode ? 'bg-[#0E1726] border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900 shadow-sm'
        }`}
      >
        <div className="h-16 w-16 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
          <Lock className="h-8 w-8" />
        </div>
        <h2 className="text-xl font-black">Question Bank Access Not Enabled</h2>
        <p className={`text-xs max-w-md mx-auto leading-relaxed ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}>
          Access to the EDVEDUM Master Question Bank for creating institute tests is controlled by the Platform Administrator. Ask your platform admin to enable Question Bank access for your institute account, or upload your own paper in Assign Test Series.
        </p>
        <button
          type="button"
          onClick={() => navigate('/institution/test-series')}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-5 py-2.5 text-xs font-extrabold text-white transition cursor-pointer"
        >
          <FileText className="h-4 w-4" />
          <span>Go to Test Management</span>
        </button>
      </div>
    );
  }

  const cardBg = isDarkMode ? 'bg-[#0E1726] border-slate-800 text-white' : 'bg-white border-slate-200/90 text-slate-900 shadow-sm';
  const inputBg = isDarkMode
    ? 'bg-slate-950 border-slate-800 text-white placeholder-slate-500 focus:border-emerald-500'
    : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-500 focus:border-emerald-600 focus:bg-white';
  const mutedText = isDarkMode ? 'text-slate-400' : 'text-slate-600';

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* HEADER */}
      <div className={`rounded-2xl border p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${cardBg}`}>
        <div>
          <div className="flex items-center gap-2 flex-wrap mb-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <BookOpen className="h-3.5 w-3.5" />
              <span>Master Question Bank Unlocked</span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Allowed: {allowedExams.join(' & ')}</span>
            </span>
          </div>
          <h2 className="text-xl sm:text-2xl font-black tracking-tight">
            Create Test from Master Question Bank
          </h2>
          <p className={`text-xs mt-1 max-w-2xl ${mutedText}`}>
            Browse verified NEET & JEE questions by subject, chapter, and difficulty, pick or auto-pick questions into your test basket, and assign directly to your students.
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/institution/test-series')}
          className={`px-4 py-2 rounded-xl border text-xs font-bold transition self-start lg:self-auto cursor-pointer ${
            isDarkMode ? 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800' : 'border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          View Created Tests
        </button>
      </div>

      {/* STEP 1: TEST CONFIGURATION */}
      <div className={`rounded-2xl border p-5 space-y-4 ${cardBg}`}>
        <h3 className="text-xs font-black uppercase tracking-wider text-emerald-400 flex items-center gap-2">
          <FileText className="h-4 w-4" />
          <span>1. Test Details & Marking Scheme</span>
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3.5">
          <div className="sm:col-span-2">
            <label className={`block text-[11px] font-bold mb-1 ${mutedText}`}>Test Title *</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Sunday Minor Test #01 - Physics & Chem"
              className={`w-full px-3.5 py-2.5 text-xs font-semibold rounded-xl border focus:outline-none ${inputBg}`}
            />
          </div>

          <div>
            <label className={`block text-[11px] font-bold mb-1 ${mutedText}`}>Target Exam</label>
            <select
              value={targetExam}
              onChange={(e) => setTargetExam(e.target.value)}
              className={`w-full px-3 py-2.5 text-xs font-bold rounded-xl border focus:outline-none ${inputBg}`}
            >
              {allowedExams.map((ex) => (
                <option key={ex} value={ex}>{ex}</option>
              ))}
            </select>
          </div>

          <div>
            <label className={`block text-[11px] font-bold mb-1 ${mutedText}`}>Duration (Mins)</label>
            <input
              type="number"
              min="10"
              max="360"
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(e.target.value)}
              className={`w-full px-3 py-2.5 text-xs font-bold rounded-xl border focus:outline-none ${inputBg}`}
            />
          </div>

          <div>
            <label className={`block text-[11px] font-bold mb-1 ${mutedText}`}>Marks / Question</label>
            <input
              type="number"
              min="1"
              max="20"
              value={marksPerQuestion}
              onChange={(e) => setMarksPerQuestion(e.target.value)}
              className={`w-full px-3 py-2.5 text-xs font-bold rounded-xl border focus:outline-none ${inputBg}`}
            />
          </div>

          <div>
            <label className={`block text-[11px] font-bold mb-1 ${mutedText}`}>Negative Marking</label>
            <div className="flex items-center gap-2">
              <select
                value={negativeMarking ? String(negativeMarks) : '0'}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (val === 0) {
                    setNegativeMarking(false);
                    setNegativeMarks(0);
                  } else {
                    setNegativeMarking(true);
                    setNegativeMarks(val);
                  }
                }}
                className={`w-full px-3 py-2.5 text-xs font-bold rounded-xl border focus:outline-none ${inputBg}`}
              >
                <option value="1">-1 per wrong</option>
                <option value="0.25">-0.25 per wrong</option>
                <option value="0">No Negative (0)</option>
              </select>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className={`block text-[11px] font-bold mb-1 ${mutedText}`}>Syllabus / Topics Covered (Optional)</label>
            <input
              type="text"
              value={syllabus}
              onChange={(e) => setSyllabus(e.target.value)}
              placeholder="e.g. Electrostatics, Capacitance, Aldehydes & Ketones"
              className={`w-full px-3.5 py-2 text-xs font-medium rounded-xl border focus:outline-none ${inputBg}`}
            />
          </div>
          <div>
            <label className={`block text-[11px] font-bold mb-1 ${mutedText}`}>Passing Marks (Optional)</label>
            <input
              type="number"
              min="0"
              value={passingMarks}
              onChange={(e) => setPassingMarks(e.target.value)}
              className={`w-full px-3.5 py-2 text-xs font-bold rounded-xl border focus:outline-none ${inputBg}`}
            />
          </div>
        </div>
      </div>

      {/* MAIN TWO-PANE WORKBENCH */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT PANE: BROWSE QUESTION BANK */}
        <div className="lg:col-span-8 space-y-4">
          {/* FILTER TOOLBAR */}
          <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-cyan-400">
                2. Filter & Pick Questions ({totalQuestions} matching)
              </h3>

              {/* EXAM STREAM SWITCHER */}
              <div className="flex items-center gap-1.5">
                {allowedExams.length > 1 && (
                  <button
                    type="button"
                    onClick={() => { setExamFilter('ALL'); setCategoryFilter('All'); setChapterFilter('All'); setPage(1); }}
                    className={`px-3 py-1 rounded-lg text-[11px] font-extrabold transition cursor-pointer ${
                      examFilter === 'ALL'
                        ? 'bg-emerald-600 text-white'
                        : isDarkMode ? 'bg-slate-900 text-slate-400 border border-slate-800' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    All Allowed
                  </button>
                )}
                {allowedExams.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => { setExamFilter(ex); setCategoryFilter('All'); setChapterFilter('All'); setPage(1); }}
                    className={`px-3 py-1 rounded-lg text-[11px] font-extrabold transition cursor-pointer ${
                      examFilter === ex
                        ? 'bg-emerald-600 text-white'
                        : isDarkMode ? 'bg-slate-900 text-slate-400 border border-slate-800' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {ex}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {/* Subject / Category */}
              <select
                value={categoryFilter}
                onChange={(e) => { setCategoryFilter(e.target.value); setChapterFilter('All'); setPage(1); }}
                className={`px-3 py-2 text-xs font-bold rounded-xl border focus:outline-none ${inputBg}`}
              >
                <option value="All">All Subjects</option>
                {categories.map((c) => (
                  <option key={c.name} value={c.name}>{c.name} ({c.count})</option>
                ))}
              </select>

              {/* Chapter */}
              <select
                value={chapterFilter}
                onChange={(e) => { setChapterFilter(e.target.value); setPage(1); }}
                disabled={metaLoading}
                className={`px-3 py-2 text-xs font-bold rounded-xl border focus:outline-none ${inputBg}`}
              >
                <option value="All">All Chapters</option>
                {chapters.map((ch) => (
                  <option key={ch.name} value={ch.name}>{ch.name} ({ch.count})</option>
                ))}
              </select>

              {/* Difficulty */}
              <select
                value={difficultyFilter}
                onChange={(e) => { setDifficultyFilter(e.target.value); setPage(1); }}
                className={`px-3 py-2 text-xs font-bold rounded-xl border focus:outline-none ${inputBg}`}
              >
                <option value="All">All Difficulty</option>
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>

              {/* Question Type */}
              <select
                value={typeFilter}
                onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
                className={`px-3 py-2 text-xs font-bold rounded-xl border focus:outline-none ${inputBg}`}
              >
                <option value="All">All Types</option>
                <option value="mcq">Single Choice MCQ</option>
                <option value="assertion_reason">Assertion & Reason</option>
                <option value="numerical">Integer / Numerical</option>
                <option value="match_the_following">Match Following</option>
              </select>
            </div>

            {/* SEARCH + AUTO-PICK ROW */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
              <div className="relative flex-1">
                <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 ${mutedText}`} />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search questions by keyword or chapter..."
                  className={`w-full pl-9 pr-3 py-2 text-xs font-semibold rounded-xl border focus:outline-none ${inputBg}`}
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <select
                  value={autoPickCount}
                  onChange={(e) => setAutoPickCount(Number(e.target.value))}
                  title="Number of random questions to add when clicking Auto-Pick Random"
                  aria-label="Number of questions to auto-pick randomly"
                  className={`px-2.5 py-2 text-xs font-bold rounded-xl border focus:outline-none ${inputBg}`}
                >
                  {[5, 10, 15, 30, 45, 90].map((n) => (
                    <option key={n} value={n}>{n} Qs</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={pickingRandom}
                  onClick={() => handleAutoPick(autoPickCount)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold transition cursor-pointer disabled:opacity-50"
                >
                  {pickingRandom ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Shuffle className="h-3.5 w-3.5" />}
                  <span>Auto-Pick Random</span>
                </button>
                <button
                  type="button"
                  onClick={handleSelectPage}
                  disabled={questions.length === 0}
                  className={`px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer disabled:opacity-40 ${
                    isDarkMode ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800' : 'border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200'
                  }`}
                >
                  + Add Page
                </button>
              </div>
            </div>
          </div>

          {/* QUESTIONS LIST */}
          {questionsLoading ? (
            <div className={`rounded-2xl border p-12 text-center ${cardBg}`}>
              <Loader2 className="h-8 w-8 animate-spin text-emerald-500 mx-auto mb-2" />
              <p className={`text-xs font-bold ${mutedText}`}>Loading questions from Master Question Bank...</p>
            </div>
          ) : questions.length === 0 ? (
            <div className={`rounded-2xl border p-12 text-center space-y-2 ${cardBg}`}>
              <BookOpen className="h-8 w-8 text-slate-500 mx-auto opacity-60" />
              <p className="text-sm font-extrabold">No questions matched your filters</p>
              <p className={`text-xs ${mutedText}`}>Try selecting a different chapter, subject, or clearing the search filter.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {questions.map((q, qIdx) => {
                const displayNum = (page - 1) * limit + qIdx + 1;
                const isSelected = selectedIdsSet.has(q.id);
                const opts = parseOptionsList(q.options);
                return (
                  <div
                    key={q.id}
                    className={`rounded-2xl border p-4 sm:p-5 transition ${
                      isSelected
                        ? isDarkMode
                          ? 'bg-emerald-950/20 border-emerald-500/50'
                          : 'bg-emerald-50/70 border-emerald-400'
                        : cardBg
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-extrabold uppercase">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-black">
                          Q{displayNum}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                          {q.exam_type || 'NEET'}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                          {q.category || q.subject || 'General'}
                        </span>
                        {q.chapter && (
                          <span className={`px-2 py-0.5 rounded-md border ${
                            isDarkMode ? 'bg-slate-900 border-slate-700 text-slate-300' : 'bg-slate-100 border-slate-200 text-slate-700'
                          }`}>
                            {q.chapter}
                          </span>
                        )}
                        <span className={`px-2 py-0.5 rounded-md border ${
                          q.difficulty === 'hard'
                            ? 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                            : q.difficulty === 'easy'
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                            : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                        }`}>
                          {q.difficulty || 'medium'}
                        </span>
                        <span className={`px-2 py-0.5 rounded-md ${mutedText}`}>
                          #{q.id} • {q.question_type || 'mcq'}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleSelectQuestion(q)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold transition shrink-0 cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                            : 'bg-indigo-600/15 text-indigo-400 border border-indigo-500/30 hover:bg-indigo-600 hover:text-white'
                        }`}
                      >
                        {isSelected ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                        <span>{isSelected ? 'Selected' : 'Add'}</span>
                      </button>
                    </div>

                    <div className="mt-3 text-xs sm:text-sm leading-relaxed">
                      <MathRenderer text={q.question_text || ''} />
                    </div>

                    {(q.assertion_text || q.reason_text) && (
                      <div className={`mt-2 p-2.5 rounded-xl border text-xs space-y-1 ${
                        isDarkMode ? 'bg-slate-900/70 border-slate-800' : 'bg-slate-50 border-slate-200'
                      }`}>
                        {q.assertion_text && <div><strong>Assertion:</strong> <MathRenderer text={q.assertion_text} /></div>}
                        {q.reason_text && <div><strong>Reason:</strong> <MathRenderer text={q.reason_text} /></div>}
                      </div>
                    )}

                    {q.image_url && (
                      <div className="mt-2.5">
                        <img
                          src={getMediaUrl(q.image_url)}
                          alt="Question diagram"
                          className="max-h-40 rounded-xl border border-slate-700/40 bg-white p-1 object-contain"
                        />
                      </div>
                    )}

                    {opts.length > 0 && (
                      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {opts.map((opt, idx) => {
                          const isCorrect = Number(q.correct_index) === idx;
                          const optImg = opt && typeof opt === 'object' ? (opt.image_url || opt.image || opt.diagram_url) : null;
                          return (
                            <div
                              key={idx}
                              className={`px-3 py-2 rounded-xl border text-xs flex items-start gap-2 ${
                                isCorrect
                                  ? isDarkMode
                                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                                    : 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                  : isDarkMode
                                  ? 'border-slate-800 bg-slate-900/60 text-slate-300'
                                  : 'border-slate-200 bg-slate-50 text-slate-700'
                              }`}
                            >
                              <span className="font-black shrink-0">{String.fromCharCode(65 + idx)}.</span>
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <MathRenderer text={getOptionLabel(opt)} />
                                {optImg && (
                                  <img
                                    src={getMediaUrl(optImg)}
                                    alt={`Option ${String.fromCharCode(65 + idx)}`}
                                    className="max-h-24 rounded-lg border border-slate-700/30 bg-white p-0.5 object-contain"
                                  />
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {(q.numeric_answer !== null && q.numeric_answer !== undefined) && (
                      <div className="mt-2 text-xs font-bold text-emerald-400">
                        Answer: {q.numeric_answer}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* PAGINATION */}
          {totalPages > 1 && (
            <div className={`rounded-2xl border p-3.5 flex items-center justify-between text-xs ${cardBg}`}>
              <span className={mutedText}>
                Page <strong>{page}</strong> of <strong>{totalPages}</strong> ({totalQuestions} questions)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className={`p-2 rounded-xl border disabled:opacity-40 cursor-pointer ${
                    isDarkMode ? 'border-slate-800 hover:bg-slate-800' : 'border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className={`p-2 rounded-xl border disabled:opacity-40 cursor-pointer ${
                    isDarkMode ? 'border-slate-800 hover:bg-slate-800' : 'border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT PANE: SELECTED BASKET & STUDENT ASSIGNMENT */}
        <form onSubmit={handleCreateTest} className={`lg:col-span-4 lg:sticky lg:top-20 rounded-2xl border p-5 space-y-4 ${cardBg}`}>
          <div className="flex items-center justify-between border-b border-slate-800/40 pb-3">
            <div>
              <h3 className="text-sm font-black flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span>Selected Test Basket</span>
              </h3>
              <p className={`text-[11px] ${mutedText}`}>
                {selectedQuestions.length} Questions • {estimatedTotalMarks} Total Marks
              </p>
            </div>
            {selectedQuestions.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedQuestions([])}
                className="text-[11px] font-bold text-rose-400 hover:underline cursor-pointer"
              >
                Clear All
              </button>
            )}
          </div>

          {subjectSummary.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {subjectSummary.map(([subj, cnt]) => (
                <span
                  key={subj}
                  className="px-2.5 py-1 rounded-lg text-[10.5px] font-extrabold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                >
                  {subj}: {cnt}
                </span>
              ))}
            </div>
          )}

          {/* SELECTED QUESTIONS COMPACT LIST */}
          <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
            {selectedQuestions.length === 0 ? (
              <div className={`p-4 rounded-xl border border-dashed text-center text-xs ${
                isDarkMode ? 'border-slate-800 text-slate-500' : 'border-slate-300 text-slate-500'
              }`}>
                Pick questions from the left or click <strong>Auto-Pick Random</strong> to assemble your test.
              </div>
            ) : (
              selectedQuestions.map((q, idx) => (
                <div
                  key={q.id}
                  className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
                    isDarkMode ? 'bg-slate-900/70 border-slate-800' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-black text-emerald-400 mr-1.5">Q{idx + 1}.</span>
                    <span className="font-semibold truncate inline-block max-w-[180px] align-bottom">
                      {q.category || q.subject} — {q.chapter || 'Question #' + q.id}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleSelectQuestion(q)}
                    className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer shrink-0"
                    title="Remove from test"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          {/* ASSIGN TO STUDENTS */}
          <div className="pt-3 border-t border-slate-800/40 space-y-3">
            <h4 className="text-xs font-black uppercase tracking-wider text-indigo-400">
              3. Assign to Students
            </h4>

            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                { id: 'batch', label: 'Batches', icon: Layers },
                { id: 'student', label: 'Students', icon: User },
                { id: 'all', label: 'All Students', icon: Building2 },
                { id: 'none', label: 'Assign Later', icon: Clock },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = assignTo === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAssignTo(opt.id)}
                    className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                      active
                        ? 'bg-indigo-600 text-white border-indigo-500'
                        : isDarkMode ? 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800' : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {assignTo === 'batch' && (
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {batches.length === 0 ? (
                  <p className="text-[11px] text-amber-400">No batches created yet. Select &quot;All Students&quot; or create a batch first.</p>
                ) : (
                  batches.map((b) => (
                    <label
                      key={b.id}
                      className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs cursor-pointer ${
                        isDarkMode ? 'bg-slate-900/60 border-slate-800' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <span className="font-bold truncate">{b.batch_name || b.name}</span>
                      <input
                        type="checkbox"
                        checked={selectedBatchIds.includes(b.id)}
                        onChange={() => toggleBatchId(b.id)}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                    </label>
                  ))
                )}
              </div>
            )}

            {assignTo === 'student' && (
              <div className="space-y-2">
                <input
                  type="text"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder="Filter enrolled students..."
                  className={`w-full px-3 py-1.5 text-xs rounded-xl border focus:outline-none ${inputBg}`}
                />
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {filteredStudents.length === 0 ? (
                    <p className={`text-[11px] ${mutedText}`}>No students found.</p>
                  ) : (
                    filteredStudents.map((s) => (
                      <label
                        key={s.id}
                        className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs cursor-pointer ${
                          isDarkMode ? 'bg-slate-900/60 border-slate-800' : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <span className="font-semibold truncate">{s.name} ({s.roll_number || s.email})</span>
                        <input
                          type="checkbox"
                          checked={selectedStudentIds.includes(s.id)}
                          onChange={() => toggleStudentId(s.id)}
                          className="rounded border-slate-300 text-indigo-600 ml-2 shrink-0"
                        />
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting || selectedQuestions.length === 0}
            className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 disabled:opacity-50 text-white text-xs font-black shadow-lg flex items-center justify-center gap-2 transition cursor-pointer"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span>
              {submitting
                ? 'Creating & Publishing Test...'
                : `Publish Test (${selectedQuestions.length} Qs • ${estimatedTotalMarks} Marks)`}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
}
