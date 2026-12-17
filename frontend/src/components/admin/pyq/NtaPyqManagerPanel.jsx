import { useState, useEffect, useCallback } from 'react';
import { UploadCloud, Sparkles, Eye, CheckCircle2, FileText, RefreshCw } from 'lucide-react';
import { pyqService } from '../../../lib/services.js';
import PyqImportModal from './PyqImportModal.jsx';
import PyqClassificationReviewModal from './PyqClassificationReviewModal.jsx';

export default function NtaPyqManagerPanel({ examType = 'NEET', onRefreshBank }) {
  const [activeExam, setActiveExam] = useState(examType === 'JEE' ? 'JEE' : 'NEET');
  const [papers, setPapers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [reviewBatchId, setReviewBatchId] = useState(null);

  useEffect(() => {
    setActiveExam(examType === 'JEE' ? 'JEE' : 'NEET');
  }, [examType]);

  const loadPapers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await pyqService.listPapers({ exam_type: activeExam });
      setPapers(res.papers || []);
    } catch {
      setPapers([]);
    } finally {
      setLoading(false);
    }
  }, [activeExam]);

  useEffect(() => {
    loadPapers();
  }, [loadPapers]);

  return (
    <div className="mb-4 rounded-2xl border border-indigo-300/60 dark:border-indigo-800/60 bg-white/95 dark:bg-[#0F172A]/95 p-4 space-y-3 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-purple-600 text-white shadow-sm">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              NTA PYQ Papers &amp; AI Classification ({activeExam})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Separate NEET &amp; JEE Main official papers, AI subject/chapter verification, and reusable CBT templates.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100 dark:bg-slate-900">
            {['NEET', 'JEE'].map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => setActiveExam(ex)}
                className={`px-3 py-1 rounded-lg text-xs font-black transition cursor-pointer ${
                  activeExam === ex ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {ex === 'NEET' ? 'NEET PYQ' : 'JEE Main PYQ'}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={loadPapers}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="Refresh PYQ papers"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black cursor-pointer"
          >
            <UploadCloud className="h-3.5 w-3.5" />
            <span>Import {activeExam} PYQ PDF</span>
          </button>
        </div>
      </div>

      {papers.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {papers.slice(0, 6).map((p) => (
            <div key={p.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 flex flex-col justify-between gap-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-black text-slate-900 dark:text-white line-clamp-1">{p.title}</p>
                  <p className="text-[11px] text-slate-500">
                    {p.exam_year} {p.session ? `· ${p.session}` : ''} {p.shift ? `· ${p.shift}` : ''} · {p.total_questions || 0} Qs
                  </p>
                </div>
                <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                  p.publish_status === 'published'
                    ? 'bg-emerald-500/15 text-emerald-500'
                    : p.publish_status === 'verified'
                      ? 'bg-cyan-500/15 text-cyan-400'
                      : 'bg-amber-500/15 text-amber-500'
                }`}>
                  {p.publish_status}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                {p.latest_batch_id && (
                  <button
                    type="button"
                    onClick={() => setReviewBatchId(p.latest_batch_id)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-500 hover:underline cursor-pointer"
                  >
                    <Eye className="h-3 w-3" /> Verify / Review
                  </button>
                )}
                {p.original_pdf_url && (
                  <a
                    href={pyqService.getPaperPdfUrl(p.id)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-slate-300"
                  >
                    <FileText className="h-3 w-3" /> PDF
                  </a>
                )}
                {p.publish_status === 'published' && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-500">
                    <CheckCircle2 className="h-3 w-3" /> Live CBT
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <PyqImportModal
        open={importOpen}
        defaultExamType={activeExam}
        onClose={() => setImportOpen(false)}
        onImported={(res) => {
          loadPapers();
          if (res?.batch?.id) setReviewBatchId(res.batch.id);
        }}
      />

      <PyqClassificationReviewModal
        open={Boolean(reviewBatchId)}
        batchId={reviewBatchId}
        onClose={() => setReviewBatchId(null)}
        onPublished={() => {
          loadPapers();
          onRefreshBank?.();
        }}
      />
    </div>
  );
}
