import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen,
  Play,
  FileText,
  BarChart3,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  Loader2,
} from 'lucide-react';
import { pyqService } from '../../lib/services.js';
import { useToast } from '../../context/ToastContext.jsx';

export default function NtaPyqLibrary() {
  const navigate = useNavigate();
  const toast = useToast();
  const [examType, setExamType] = useState('NEET');
  const [papers, setPapers] = useState([]);
  const [catalog, setCatalog] = useState({ subjects: [], chapters: [] });
  const [analytics, setAnalytics] = useState({ subjects: [], chapters: [], weak_chapters: [] });
  const [subjectId, setSubjectId] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [practiceCount, setPracticeCount] = useState(20);
  const [loading, setLoading] = useState(true);
  const [launchingId, setLaunchingId] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, cRes, aRes] = await Promise.all([
        pyqService.listPapers({ exam_type: examType }),
        pyqService.getCatalog(),
        pyqService.getAnalytics().catch(() => ({ subjects: [], chapters: [], weak_chapters: [] })),
      ]);
      setPapers(pRes.papers || []);
      setCatalog({ subjects: cRes.subjects || [], chapters: cRes.chapters || [] });
      setAnalytics(aRes || { subjects: [], chapters: [], weak_chapters: [] });
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to load NTA PYQ library.');
    } finally {
      setLoading(false);
    }
  }, [examType]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleStartPaper = async (paperId) => {
    setLaunchingId(`paper_${paperId}`);
    try {
      const res = await pyqService.startFullPaper(paperId);
      if (res.existing_attempt?.status && res.existing_attempt.status !== 'in_progress') {
        navigate(`/results/${res.existing_attempt.id}`);
      } else {
        navigate(`/exam/${res.assessment_id}`);
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Could not launch PYQ paper.');
    } finally {
      setLaunchingId('');
    }
  };

  const handleStartPractice = async () => {
    setLaunchingId('practice');
    try {
      const res = await pyqService.startPractice({
        exam_type: examType,
        subject_id: subjectId || null,
        chapter_id: chapterId || null,
        limit: Number(practiceCount) || 20,
      });
      navigate(`/exam/${res.assessment_id}`);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'No verified PYQ questions found for this filter.');
    } finally {
      setLaunchingId('');
    }
  };

  const allowedSubjects = examType === 'JEE'
    ? ['Physics', 'Chemistry', 'Mathematics']
    : ['Physics', 'Chemistry', 'Botany', 'Zoology'];
  const filteredSubjects = catalog.subjects.filter((s) =>
    allowedSubjects.some((a) => a.toLowerCase() === String(s.name).toLowerCase())
  );
  const filteredChapters = catalog.chapters.filter((c) => Number(c.subject_id) === Number(subjectId));

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
      {/* Header & NEET / JEE Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-indigo-500" />
            <span>NTA Previous Year Questions (PYQ)</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Attempt official full-length papers in the Edvedum CBT engine, practice subject/chapter-wise, or review original PDFs.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
          {['NEET', 'JEE'].map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => {
                setExamType(ex);
                setSubjectId('');
                setChapterId('');
              }}
              className={`px-4 py-1.5 rounded-lg text-xs font-black transition cursor-pointer ${
                examType === ex ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {ex === 'NEET' ? 'NEET (UG) PYQ' : 'JEE Main PYQ'}
            </button>
          ))}
        </div>
      </div>

      {/* Subject-wise & Chapter-wise Practice Launcher */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-indigo-500" />
          <h2 className="text-sm font-black text-slate-900 dark:text-white">
            Subject-Wise &amp; Chapter-Wise PYQ Practice ({examType})
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <select
            value={subjectId}
            onChange={(e) => {
              setSubjectId(e.target.value);
              setChapterId('');
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
          >
            <option value="">All {examType} Subjects</option>
            {filteredSubjects.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>

          <select
            value={chapterId}
            disabled={!subjectId}
            onChange={(e) => setChapterId(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold disabled:opacity-50"
          >
            <option value="">All Chapters</option>
            {filteredChapters.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>

          <select
            value={practiceCount}
            onChange={(e) => setPracticeCount(Number(e.target.value))}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
          >
            {[10, 20, 30, 45].map((n) => (
              <option key={n} value={n}>{n} Questions</option>
            ))}
          </select>

          <button
            type="button"
            disabled={launchingId === 'practice'}
            onClick={handleStartPractice}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black px-4 py-2 cursor-pointer disabled:opacity-50"
          >
            {launchingId === 'practice' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            <span>Start Practice CBT</span>
          </button>
        </div>
      </div>

      {/* Complete Published PYQ Papers */}
      <div className="space-y-3">
        <h2 className="text-sm font-black text-slate-900 dark:text-white">
          Complete {examType} Previous Year Question Papers ({papers.length})
        </h2>
        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading papers...
          </div>
        ) : papers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500">
            No published {examType} PYQ papers yet. Check back soon or try Subject/Chapter Practice above.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {papers.map((p) => (
              <div key={p.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-[11px] font-black px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-500">
                      {p.exam_type} · {p.exam_year}
                    </span>
                    <span className="text-[11px] text-slate-400">{p.total_questions || 0} Qs · {p.duration_minutes}m</span>
                  </div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">{p.title}</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {[p.session, p.shift].filter(Boolean).join(' · ') || 'Official Paper'}
                    {p.answer_key_visible ? ' · Key Visible' : ' · Key Hidden'}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={launchingId === `paper_${p.id}`}
                    onClick={() => handleStartPaper(p.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" /> Attempt CBT
                  </button>
                  {p.original_pdf_url && (
                    <a
                      href={pyqService.getPaperPdfUrl(p.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-bold text-indigo-500 hover:underline"
                    >
                      <FileText className="h-3.5 w-3.5" /> Original PDF
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* PYQ Chapter-wise Performance & Weak Chapters */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-emerald-500" />
          <h2 className="text-sm font-black text-slate-900 dark:text-white">
            PYQ Performance &amp; Weak Chapters
          </h2>
        </div>

        {(analytics.subjects || []).length === 0 ? (
          <p className="text-xs text-slate-500">Attempt a PYQ paper or chapter practice to see subject accuracy and weak chapters.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase text-slate-400">Subject Accuracy</p>
              {analytics.subjects.map((s) => (
                <div key={s.subject} className="flex items-center justify-between text-xs rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2">
                  <span className="font-bold">{s.subject}</span>
                  <span className="font-black text-indigo-500">{s.accuracy}% ({s.correct}/{s.attempted})</span>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase text-slate-400">Weak Chapters (&lt;60% Accuracy)</p>
              {(analytics.weak_chapters || []).length === 0 ? (
                <div className="flex items-center gap-1.5 text-xs text-emerald-500">
                  <CheckCircle2 className="h-4 w-4" /> No weak PYQ chapters detected yet!
                </div>
              ) : (
                analytics.weak_chapters.map((c) => (
                  <div key={c.chapter} className="flex items-center justify-between text-xs rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2">
                    <span className="font-bold flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                      {c.chapter} ({c.subject})
                    </span>
                    <span className="font-black text-amber-500">{c.accuracy}%</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
