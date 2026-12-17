import { useState } from 'react';
import { UploadCloud, FileText, KeyRound, Loader2 } from 'lucide-react';
import Modal from '../../Modal.jsx';
import { pyqService } from '../../../lib/services.js';
import { useToast } from '../../../context/ToastContext.jsx';

export default function PyqImportModal({ open, defaultExamType = 'NEET', onClose, onImported }) {
  const toast = useToast();
  const [examType, setExamType] = useState(defaultExamType === 'JEE' ? 'JEE' : 'NEET');
  const [title, setTitle] = useState('');
  const [pdfFile, setPdfFile] = useState(null);
  const [keyFile, setKeyFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!pdfFile) {
      toast.error('Please select the Question Paper PDF.');
      return;
    }
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('pdf', pdfFile);
      if (keyFile) fd.append('answer_key', keyFile);
      fd.append('exam_type', examType);
      if (title.trim()) fd.append('title', title.trim());

      const res = await pyqService.uploadImport(fd);
      toast.success(res.message || 'Paper uploaded! AI is extracting questions & classifying by subject/chapter.');
      onImported?.(res);
      onClose?.();
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'PYQ import failed.';
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Upload NTA Question Paper (AI Auto-Extract & Classify)" size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          {['NEET', 'JEE'].map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setExamType(ex)}
              className={`py-2.5 rounded-xl border text-xs font-black transition cursor-pointer ${
                examType === ex
                  ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              {ex === 'NEET' ? 'NEET (UG)' : 'JEE Main'}
            </button>
          ))}
        </div>

        <div>
          <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
            Paper Name (Optional)
          </label>
          <input
            type="text"
            placeholder={`e.g. ${examType} Practice / PYQ Paper`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-indigo-400/50 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 cursor-pointer hover:border-indigo-500 transition text-center">
            <FileText className="h-6 w-6 text-indigo-500" />
            <span className="text-xs font-bold text-slate-800 dark:text-slate-200 break-all">
              {pdfFile ? pdfFile.name : 'Upload Question Paper PDF *'}
            </span>
            <span className="text-[11px] text-slate-500">AI extracts questions, options, formulas &amp; diagrams</span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
            />
          </label>

          <label className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-amber-400/50 bg-amber-50/40 dark:bg-amber-950/20 p-4 cursor-pointer hover:border-amber-500 transition text-center">
            <KeyRound className="h-6 w-6 text-amber-500" />
            <span className="text-xs font-bold text-slate-800 dark:text-slate-200 break-all">
              {keyFile ? keyFile.name : 'Answer Key (Optional)'}
            </span>
            <span className="text-[11px] text-slate-500">.pdf, .csv, .json, or .txt</span>
            <input
              type="file"
              accept=".pdf,.csv,.json,.txt"
              className="hidden"
              onChange={(e) => setKeyFile(e.target.files?.[0] || null)}
            />
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black cursor-pointer disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
            <span>{submitting ? 'Uploading...' : 'Extract & Classify with AI'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
