import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  UploadCloud,
  Sparkles,
  Eye,
  FileText,
  RefreshCw,
  Loader2,
  Send,
  Plus,
  Search,
  CheckSquare,
  Square,
} from 'lucide-react';
import { AdminHeader } from '../../components/admin/AdminUI.jsx';
import MathRenderer from '../../components/common/MathRenderer.jsx';
import Modal from '../../components/Modal.jsx';
import { pyqService, questionBankService, adminService } from '../../lib/services.js';
import { useToast } from '../../context/ToastContext.jsx';
import PyqImportModal from '../../components/admin/pyq/PyqImportModal.jsx';
import PyqClassificationReviewModal from '../../components/admin/pyq/PyqClassificationReviewModal.jsx';

export default function AdminNtaPyq() {
  const toast = useToast();
  const [activeExam, setActiveExam] = useState('NEET');
  const [papers, setPapers] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [loadingPapers, setLoadingPapers] = useState(true);
  const [loadingQuestions, setLoadingQuestions] = useState(true);
  const [importOpen, setImportOpen] = useState(false);
  const [reviewBatchId, setReviewBatchId] = useState(null);

  const [selectedSubject, setSelectedSubject] = useState('All');
  const [selectedChapter, setSelectedChapter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);

  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testMode, setTestMode] = useState('new');
  const [existingTests, setExistingTests] = useState([]);
  const [targetTestId, setTargetTestId] = useState('');
  const [newTestTitle, setNewTestTitle] = useState('');
  const [newTestDuration, setNewTestDuration] = useState('180');
  const [publishNewTest, setPublishNewTest] = useState(true);
  const [creatingTest, setCreatingTest] = useState(false);

  const loadAll = useCallback(async () => {
    setLoadingPapers(true);
    setLoadingQuestions(true);
    try {
      const [pRes, qRes] = await Promise.all([
        pyqService.listPapers({ exam_type: activeExam }).catch(() => ({ papers: [] })),
        pyqService.listQuestions({ exam_type: activeExam }).catch(() => ({ questions: [] })),
      ]);
      setPapers(pRes.papers || []);
      setQuestions(Array.isArray(qRes?.questions) ? qRes.questions : []);
    } finally {
      setLoadingPapers(false);
      setLoadingQuestions(false);
    }
  }, [activeExam]);

  useEffect(() => {
    setSelectedSubject('All');
    setSelectedChapter('all');
    setSelectedIds([]);
    loadAll();
  }, [loadAll]);

  const subjectOptions = useMemo(() => {
    return activeExam === 'JEE'
      ? ['All', 'Physics', 'Chemistry', 'Mathematics']
      : ['All', 'Physics', 'Chemistry', 'Botany', 'Zoology'];
  }, [activeExam]);

  const chapterOptions = useMemo(() => {
    const map = new Map();
    for (const q of questions) {
      const qSub = q.subject_name || q.subject || '';
      if (selectedSubject !== 'All' && qSub.toLowerCase() !== selectedSubject.toLowerCase()) continue;
      const ch = (q.chapter_name || q.chapter || '').trim();
      if (ch) map.set(ch, (map.get(ch) || 0) + 1);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [questions, selectedSubject]);

  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      const qSub = (q.subject_name || q.subject || '').toLowerCase();
      if (selectedSubject !== 'All' && qSub !== selectedSubject.toLowerCase()) return false;
      const qChap = (q.chapter_name || q.chapter || '').trim();
      if (selectedChapter !== 'all' && qChap !== selectedChapter) return false;
      if (searchTerm.trim()) {
        const s = searchTerm.toLowerCase();
        const hay = `${q.question_text || ''} ${qChap} ${qSub}`.toLowerCase();
        if (!hay.includes(s)) return false;
      }
      return true;
    });
  }, [questions, selectedSubject, selectedChapter, searchTerm]);

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllFiltered = () => {
    const fIds = filteredQuestions.map((q) => q.id);
    const allSelected = fIds.length > 0 && fIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !fIds.includes(id)));
    } else {
      setSelectedIds((prev) => [...new Set([...prev, ...fIds])]);
    }
  };

  const openTestModal = async () => {
    if (selectedIds.length === 0) {
      toast.warning('Select at least one PYQ question first.');
      return;
    }
    setTestModalOpen(true);
    setNewTestTitle(`${activeExam} PYQ Test (${selectedIds.length} Qs)`);
    try {
      const tests = await adminService.tests();
      const list = Array.isArray(tests) ? tests : [];
      setExistingTests(list);
      if (list[0]?.id) setTargetTestId(String(list[0].id));
    } catch {
      setExistingTests([]);
    }
  };

  const handleConfirmAddToTest = async (e) => {
    e.preventDefault();
    setCreatingTest(true);
    try {
      let testId = targetTestId;
      if (testMode === 'new') {
        if (!newTestTitle.trim()) {
          toast.error('Please enter a test title.');
          setCreatingTest(false);
          return;
        }
        const created = await adminService.createTest({
          title: newTestTitle.trim(),
          exam_type: activeExam,
          duration_minutes: Number(newTestDuration) || 180,
          is_published: publishNewTest,
          negative_marking: true,
        });
        testId = created?.test?.id || created?.id;
      }

      if (!testId) throw new Error('Target test could not be resolved.');
      await questionBankService.bulkImportToAssessment(testId, { ids: selectedIds });
      toast.success(
        testMode === 'new'
          ? `Test created${publishNewTest ? ' & published' : ''} with ${selectedIds.length} PYQ questions!`
          : `Added ${selectedIds.length} PYQ questions to the selected test.`
      );
      setTestModalOpen(false);
      setSelectedIds([]);
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || 'Failed to add questions to test.');
    } finally {
      setCreatingTest(false);
    }
  };

  return (
    <div className="space-y-6">
      <AdminHeader
        title="NTA PYQ Library"
        subtitle={`Upload ${activeExam} PDFs — AI extracts & classifies questions by Subject & Chapter so you can create and publish tests anytime.`}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={loadAll}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingPapers || loadingQuestions ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black shadow-sm cursor-pointer"
            >
              <UploadCloud className="h-4 w-4" />
              <span>Import {activeExam} PYQ PDF</span>
            </button>
          </div>
        }
      />

      {/* Separate NEET / JEE Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-1">
          {['NEET', 'JEE'].map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setActiveExam(ex)}
              className={`px-5 py-2 rounded-xl text-xs font-black transition cursor-pointer ${
                activeExam === ex
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {ex === 'NEET' ? 'NEET (UG) PYQ' : 'JEE Main PYQ'}
            </button>
          ))}
        </div>

        <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
          {questions.length} Extracted {activeExam} Questions · {papers.length} Uploaded PDFs
        </span>
      </div>

      {/* Uploaded Papers Queue (for Verification & PDF Access) */}
      {papers.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 space-y-3">
          <p className="text-xs font-black uppercase tracking-wider text-slate-400">
            Uploaded {activeExam} Papers ({papers.length})
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {papers.map((p) => (
              <div key={p.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-black text-slate-900 dark:text-white truncate">{p.title}</p>
                  <p className="text-[11px] text-slate-500">{p.total_questions || 0} Qs · {p.publish_status}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {p.latest_batch_id && (
                    <button
                      type="button"
                      onClick={() => setReviewBatchId(p.latest_batch_id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/15 text-indigo-400 text-[11px] font-bold cursor-pointer"
                    >
                      <Eye className="h-3 w-3" /> Review
                    </button>
                  )}
                  {p.original_pdf_url && (
                    <a
                      href={pyqService.getPaperPdfUrl(p.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-500"
                    >
                      <FileText className="h-3 w-3" /> PDF
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Subject & Chapter-Wise Verified PYQ Bank + Test Builder */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {subjectOptions.map((sub) => (
              <button
                key={sub}
                type="button"
                onClick={() => {
                  setSelectedSubject(sub);
                  setSelectedChapter('all');
                }}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${
                  selectedSubject === sub
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800'
                }`}
              >
                {sub === 'All' ? 'All Subjects' : sub}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={selectedChapter}
              onChange={(e) => setSelectedChapter(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold"
            >
              <option value="all">All Chapters ({chapterOptions.length})</option>
              {chapterOptions.map(([ch, cnt]) => (
                <option key={ch} value={ch}>{ch} ({cnt})</option>
              ))}
            </select>

            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search questions..."
                className="pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>
          </div>
        </div>

        {/* Selection & Create Test Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 px-3 py-2">
          <button
            type="button"
            onClick={toggleSelectAllFiltered}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer"
          >
            {filteredQuestions.length > 0 && filteredQuestions.every((q) => selectedIds.includes(q.id)) ? (
              <CheckSquare className="h-4 w-4 text-indigo-500" />
            ) : (
              <Square className="h-4 w-4 text-slate-400" />
            )}
            <span>Select All ({filteredQuestions.length})</span>
          </button>

          <div className="flex items-center gap-2">
            {selectedIds.length > 0 && (
              <span className="text-xs font-bold text-indigo-400">{selectedIds.length} selected</span>
            )}
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={openTestModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black disabled:opacity-40 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create / Add to Test</span>
            </button>
          </div>
        </div>

        {/* Questions List */}
        {loadingQuestions ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-500" /> Loading {activeExam} PYQ questions...
          </div>
        ) : filteredQuestions.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <Sparkles className="h-7 w-7 text-indigo-500 mx-auto" />
            <p className="text-xs font-bold text-slate-500">
              No extracted {activeExam} questions yet. Click &ldquo;Import {activeExam} PYQ PDF&rdquo; above to upload a paper and extract questions.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredQuestions.slice(0, 100).map((q, idx) => {
              const checked = selectedIds.includes(q.id);
              return (
                <div
                  key={q.id}
                  onClick={() => toggleSelect(q.id)}
                  className={`rounded-xl border p-3 transition cursor-pointer ${
                    checked
                      ? 'border-indigo-500 bg-indigo-500/5'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {}}
                      className="mt-1 accent-indigo-600"
                    />
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-black text-indigo-500">#{idx + 1}</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-400">
                          {q.subject_name || q.subject || 'Subject'}
                        </span>
                        {(q.chapter_name || q.chapter) && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                            {q.chapter_name || q.chapter}
                          </span>
                        )}
                        <span className="text-[10px] font-bold uppercase text-slate-400">
                          {q.question_type} · {q.difficulty || 'medium'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-800 dark:text-slate-100">
                        <MathRenderer text={q.question_text} />
                      </div>
                      {q.image_url && (
                        <img src={q.image_url} alt="Question diagram" className="max-h-32 rounded-lg border border-slate-700/40" />
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Add to Test Modal */}
      <Modal open={testModalOpen} onClose={() => setTestModalOpen(false)} title={`Create / Publish Test (${selectedIds.length} PYQs)`} size="md">
        <form onSubmit={handleConfirmAddToTest} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTestMode('new')}
              className={`py-2 rounded-xl border text-xs font-black cursor-pointer ${
                testMode === 'new' ? 'bg-indigo-600 text-white border-indigo-500' : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              Create New Test
            </button>
            <button
              type="button"
              onClick={() => setTestMode('existing')}
              className={`py-2 rounded-xl border text-xs font-black cursor-pointer ${
                testMode === 'existing' ? 'bg-indigo-600 text-white border-indigo-500' : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              Add to Existing Test
            </button>
          </div>

          {testMode === 'new' ? (
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Test Title *</label>
                <input
                  type="text"
                  required
                  value={newTestTitle}
                  onChange={(e) => setNewTestTitle(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Duration (mins)</label>
                <input
                  type="number"
                  min="10"
                  value={newTestDuration}
                  onChange={(e) => setNewTestDuration(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={publishNewTest}
                  onChange={(e) => setPublishNewTest(e.target.checked)}
                  className="accent-indigo-600"
                />
                <span>Publish test immediately</span>
              </label>
            </div>
          ) : (
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Select Existing Test</label>
              <select
                value={targetTestId}
                onChange={(e) => setTargetTestId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
              >
                {existingTests.map((t) => (
                  <option key={t.id} value={t.id}>{t.title} ({t.exam_type || 'General'})</option>
                ))}
              </select>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTestModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingTest}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black cursor-pointer disabled:opacity-50"
            >
              {creatingTest ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>{testMode === 'new' ? 'Create & Import Questions' : 'Add to Test'}</span>
            </button>
          </div>
        </form>
      </Modal>

      <PyqImportModal
        open={importOpen}
        defaultExamType={activeExam}
        onClose={() => setImportOpen(false)}
        onImported={(res) => {
          loadAll();
          if (res?.batch?.id) setReviewBatchId(res.batch.id);
        }}
      />

      <PyqClassificationReviewModal
        open={Boolean(reviewBatchId)}
        batchId={reviewBatchId}
        onClose={() => setReviewBatchId(null)}
        onPublished={loadAll}
      />
    </div>
  );
}
