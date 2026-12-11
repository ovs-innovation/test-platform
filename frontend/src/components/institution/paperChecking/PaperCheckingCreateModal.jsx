import { useState } from 'react';
import {
  FileText,
  ImagePlus,
  KeyRound,
  X,
  ArrowUp,
  ArrowDown,
  Trash2,
  Loader2,
  FileUp,
} from 'lucide-react';

export default function PaperCheckingCreateModal({
  isOpen,
  onClose,
  onCreate,
  batches = [],
  students = [],
  availableTests = [],
  isDarkMode = true,
  submitting = false,
}) {
  const [examName, setExamName] = useState('NEET');
  const [subject, setSubject] = useState('Physics');
  const [selectedTestId, setSelectedTestId] = useState('');
  const [paperTitle, setPaperTitle] = useState('');
  const [batchId, setBatchId] = useState('');
  const [studentId, setStudentId] = useState('');
  const [expectedPageCount, setExpectedPageCount] = useState('');
  const [questionPaperFile, setQuestionPaperFile] = useState(null);
  const [answerKeyFile, setAnswerKeyFile] = useState(null);
  const [answerPages, setAnswerPages] = useState([]);

  if (!isOpen) return null;

  const filteredStudents = batchId
    ? students.filter((s) => String(s.batch_id) === String(batchId))
    : students;

  const handleSelectTest = (val) => {
    setSelectedTestId(val);
    if (val) {
      const found = availableTests.find((t) => String(t.id) === String(val));
      if (found && !paperTitle.trim()) {
        setPaperTitle(found.test_name || found.title || '');
      }
    }
  };

  const handleAddPages = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setAnswerPages((prev) => [...prev, ...files]);
    e.target.value = '';
  };

  const movePage = (idx, dir) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= answerPages.length) return;
    const copy = [...answerPages];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    setAnswerPages(copy);
  };

  const removePage = (idx) => {
    setAnswerPages((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!paperTitle.trim()) return;
    const fd = new FormData();
    fd.append('exam_name', examName.trim() || 'Mock Exam');
    fd.append('subject', subject.trim() || 'Physics');
    fd.append('paper_title', paperTitle.trim());
    if (selectedTestId) fd.append('test_id', selectedTestId);
    if (batchId) fd.append('batch_id', batchId);
    if (studentId) fd.append('student_id', studentId);
    if (expectedPageCount) fd.append('expected_page_count', expectedPageCount);
    if (questionPaperFile) fd.append('question_paper', questionPaperFile);
    if (answerKeyFile) fd.append('answer_key', answerKeyFile);
    answerPages.forEach((file) => fd.append('answer_pages', file));
    onCreate(fd);
  };

  const inputCls = `w-full rounded-xl border px-3 py-2 text-xs font-semibold outline-none transition ${
    isDarkMode
      ? 'bg-slate-900 border-slate-700 text-slate-100 focus:border-indigo-500'
      : 'bg-white border-slate-300 text-slate-900 focus:border-indigo-500'
  }`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto">
      <div
        className={`w-full max-w-3xl rounded-2xl border shadow-2xl overflow-hidden my-8 ${
          isDarkMode ? 'bg-[#0B1730] border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        <div className={`flex items-center justify-between px-6 py-4 border-b ${isDarkMode ? 'border-slate-800' : 'border-slate-200'}`}>
          <div>
            <h3 className="text-base font-black">New Paper Checking Job</h3>
            <p className="text-xs text-slate-400">
              Upload Question Paper PDF &amp; student handwritten scans. AI will check steps line-by-line (no official key required).
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Exam</label>
              <input
                value={examName}
                onChange={(e) => setExamName(e.target.value)}
                placeholder="NEET / JEE / Class 12 Board"
                className={inputCls}
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Subject</label>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Physics / Chemistry / Maths"
                className={inputCls}
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Link Existing Paper (Optional)</label>
              <select value={selectedTestId} onChange={(e) => handleSelectTest(e.target.value)} className={inputCls}>
                <option value="">Custom / Uploaded Paper</option>
                {availableTests.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.test_name || t.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Paper Title *</label>
              <input
                value={paperTitle}
                onChange={(e) => setPaperTitle(e.target.value)}
                placeholder="e.g. Unit Test 4 - Electrostatics & Current"
                className={inputCls}
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Expected Pages (Optional)</label>
              <input
                type="number"
                min="1"
                max="60"
                value={expectedPageCount}
                onChange={(e) => setExpectedPageCount(e.target.value)}
                placeholder="e.g. 4"
                className={inputCls}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Batch</label>
              <select
                value={batchId}
                onChange={(e) => {
                  setBatchId(e.target.value);
                  setStudentId('');
                }}
                className={inputCls}
              >
                <option value="">All Batches / Unspecified</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.batch_name || b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                Student (or Leave Unassigned if Reading Roll No.)
              </label>
              <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className={inputCls}>
                <option value="">Detect Roll No. / Assign After Scan</option>
                {filteredStudents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.roll_number ? `(${s.roll_number})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Uploads */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label
              className={`flex flex-col gap-1.5 rounded-xl border border-dashed p-3.5 cursor-pointer transition ${
                isDarkMode ? 'border-slate-700 hover:border-indigo-500 bg-slate-900/60' : 'border-slate-300 hover:border-indigo-500 bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-bold">
                <FileText className="w-4 h-4 text-indigo-400" />
                <span>Question Paper (PDF)</span>
              </div>
              <span className="text-[11px] text-slate-400 truncate">
                {questionPaperFile ? questionPaperFile.name : 'Choose PDF file...'}
              </span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={(e) => setQuestionPaperFile(e.target.files?.[0] || null)}
              />
            </label>

            <label
              className={`flex flex-col gap-1.5 rounded-xl border border-dashed p-3.5 cursor-pointer transition ${
                isDarkMode ? 'border-slate-700 hover:border-emerald-500 bg-slate-900/60' : 'border-slate-300 hover:border-emerald-500 bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-bold">
                <KeyRound className="w-4 h-4 text-emerald-400" />
                <span>Official Answer Key (Optional — AI Checks Automatically Without Key)</span>
              </div>
              <span className="text-[11px] text-slate-400 truncate">
                {answerKeyFile ? answerKeyFile.name : 'Leave empty for AI Teacher line-by-line checking, or upload PDF/JSON/CSV'}
              </span>
              <input
                type="file"
                accept=".pdf,.json,.csv,.txt"
                className="hidden"
                onChange={(e) => setAnswerKeyFile(e.target.files?.[0] || null)}
              />
            </label>
          </div>

          {/* Answer Sheet Photos / Scans with page ordering */}
          <div className={`rounded-xl border p-4 space-y-3 ${isDarkMode ? 'border-slate-800 bg-slate-900/40' : 'border-slate-200 bg-slate-50'}`}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold flex items-center gap-2">
                  <ImagePlus className="w-4 h-4 text-cyan-400" />
                  <span>Handwritten Answer Sheet Scans ({answerPages.length} pages)</span>
                </p>
                <p className="text-[11px] text-slate-400">
                  Upload one or more phone photos/scans and arrange them in page order.
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer">
                <FileUp className="w-3.5 h-3.5" />
                <span>Add Scans</span>
                <input type="file" accept="image/*" multiple className="hidden" onChange={handleAddPages} />
              </label>
            </div>

            {answerPages.length > 0 && (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {answerPages.map((f, idx) => (
                  <div
                    key={`${f.name}_${idx}`}
                    className={`flex items-center justify-between px-3 py-2 rounded-lg border text-xs ${
                      isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
                    }`}
                  >
                    <span className="font-bold text-indigo-400 mr-2">Page {idx + 1}</span>
                    <span className="flex-1 truncate text-slate-300">{f.name}</span>
                    <div className="flex items-center gap-1 ml-2">
                      <button type="button" onClick={() => movePage(idx, -1)} disabled={idx === 0} className="p-1 rounded hover:bg-slate-800 disabled:opacity-30">
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => movePage(idx, 1)} disabled={idx === answerPages.length - 1} className="p-1 rounded hover:bg-slate-800 disabled:opacity-30">
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => removePage(idx)} className="p-1 rounded text-rose-400 hover:bg-rose-500/10">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className={`px-4 py-2 rounded-xl text-xs font-bold border ${
                isDarkMode ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !paperTitle.trim()}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold disabled:opacity-50 cursor-pointer"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{submitting ? 'Creating & Checking Scans...' : 'Create Checking Job'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
