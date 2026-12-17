import { useState, useEffect, useCallback } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  RotateCcw,
  Trash2,
  Loader2,
  Send,
  ShieldCheck,
} from 'lucide-react';
import Modal from '../../Modal.jsx';
import MathRenderer from '../../common/MathRenderer.jsx';
import { pyqService } from '../../../lib/services.js';
import { useToast } from '../../../context/ToastContext.jsx';

export default function PyqClassificationReviewModal({ open, batchId, onClose, onPublished }) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [batch, setBatch] = useState(null);
  const [items, setItems] = useState([]);
  const [catalog, setCatalog] = useState({ subjects: [], chapters: [], topics: [] });
  const [busy, setBusy] = useState('');
  const [filterMode, setFilterMode] = useState('all'); // all | uncertain | pending | approved

  const loadDetail = useCallback(async () => {
    if (!batchId) return;
    try {
      const res = await pyqService.getBatchDetail(batchId);
      setBatch(res.batch);
      setItems(res.items || []);
      setCatalog(res.catalog || { subjects: [], chapters: [], topics: [] });
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to load PYQ review batch.');
    } finally {
      setLoading(false);
    }
  }, [batchId]);

  useEffect(() => {
    if (!open || !batchId) return undefined;
    setLoading(true);
    loadDetail();
  }, [open, batchId, loadDetail]);

  // Poll while background extraction/classification is still running
  useEffect(() => {
    if (!open || !batch) return undefined;
    if (!['queued', 'extracting', 'classifying'].includes(batch.status)) return undefined;
    const timer = setInterval(loadDetail, 2500);
    return () => clearInterval(timer);
  }, [open, batch, loadDetail]);

  const handleUpdateItem = async (itemId, patch) => {
    setBusy(`item_${itemId}`);
    try {
      const res = await pyqService.updateItem(itemId, patch);
      setItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, ...res.item } : it)));
      toast.success('Classification updated.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to update classification.');
    } finally {
      setBusy('');
    }
  };

  const handleBulkApproveHighConfidence = async () => {
    setBusy('bulk');
    try {
      const res = await pyqService.approveBatch(batchId, { min_confidence: 0.85 });
      toast.success(`Approved ${res.approved_count} high-confidence questions (${res.reused_count} reused).`);
      await loadDetail();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Bulk approval failed.');
    } finally {
      setBusy('');
    }
  };

  const handleApproveSingle = async (itemId) => {
    setBusy(`approve_${itemId}`);
    try {
      const res = await pyqService.approveBatch(batchId, { item_ids: [itemId] });
      if (res.skipped_invalid?.length > 0) {
        toast.warning('Select a valid Subject & Chapter before approving this question.');
      } else {
        toast.success('Question verified and added to PYQ library.');
      }
      await loadDetail();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Approval failed.');
    } finally {
      setBusy('');
    }
  };

  const handlePublishPaper = async () => {
    if (!batch?.paper_id) return;
    setBusy('publish');
    try {
      await pyqService.publishPaper(batch.paper_id, {
        publish_status: 'published',
        answer_key_visible: true,
        explanations_visible: true,
      });
      toast.success('PYQ Paper published & CBT assessment template synced.');
      onPublished?.();
      await loadDetail();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Cannot publish paper yet.');
    } finally {
      setBusy('');
    }
  };

  const handleRollback = async () => {
    setBusy('rollback');
    try {
      const res = await pyqService.rollbackBatch(batchId);
      toast.success(`Batch rolled back (${res.removed_bank_questions} unreferenced questions removed).`);
      onPublished?.();
      onClose?.();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Rollback failed.');
    } finally {
      setBusy('');
    }
  };

  const visibleItems = items.filter((it) => {
    if (filterMode === 'uncertain') return it.needs_manual_review || Number(it.classification_confidence) < 0.85;
    if (filterMode === 'pending') return it.verification_status === 'pending';
    if (filterMode === 'approved') return it.verification_status === 'approved';
    return true;
  });

  const pendingCount = items.filter((i) => i.verification_status === 'pending').length;
  const highConfPending = items.filter(
    (i) => i.verification_status === 'pending' && Number(i.classification_confidence) >= 0.85 && i.subject_id && i.chapter_id
  ).length;

  return (
    <Modal open={open} onClose={onClose} title={batch ? `PYQ Verification: ${batch.paper_title}` : 'PYQ Classification Review'} size="2xl">
      {loading && !batch ? (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="h-5 w-5 animate-spin text-indigo-500" />
          <span>Loading PYQ batch...</span>
        </div>
      ) : batch ? (
        <div className="space-y-4 max-h-[78vh] overflow-y-auto pr-1">
          {/* Status & Progress Bar */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs">
                <span className="font-black text-indigo-500 mr-2">{batch.exam_type}</span>
                <span className="font-bold text-slate-800 dark:text-slate-100">{batch.current_stage}</span>
              </div>
              <div className="flex items-center gap-2">
                {['failed', 'partial'].includes(batch.status) && (
                  <button
                    type="button"
                    onClick={() => pyqService.retryBatch(batchId).then(loadDetail)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-bold cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Retry Failed Stage
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy === 'rollback'}
                  onClick={handleRollback}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-500/40 text-rose-500 text-xs font-bold hover:bg-rose-500/10 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Rollback Batch
                </button>
              </div>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div className="h-full bg-indigo-600 transition-all" style={{ width: `${batch.progress_percent || 0}%` }} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>Extracted: <strong>{batch.total_extracted}</strong> · Duplicates Reused/Detected: <strong>{batch.duplicate_count}</strong> · Pending Review: <strong>{pendingCount}</strong></span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy === 'bulk' || highConfPending === 0}
                  onClick={handleBulkApproveHighConfidence}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                >
                  <ShieldCheck className="h-3.5 w-3.5" /> Bulk Approve High-Confidence ({highConfPending})
                </button>
                <button
                  type="button"
                  disabled={busy === 'publish' || pendingCount > 0 || items.length === 0}
                  onClick={handlePublishPaper}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" /> {batch.publish_status === 'published' ? 'Published (Re-Sync)' : 'Publish PYQ Paper'}
                </button>
              </div>
            </div>
          </div>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'all', label: `All (${items.length})` },
              { id: 'uncertain', label: `Needs Review (${items.filter((i) => i.needs_manual_review).length})` },
              { id: 'pending', label: `Pending (${pendingCount})` },
              { id: 'approved', label: `Approved (${items.filter((i) => i.verification_status === 'approved').length})` },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterMode(f.id)}
                className={`px-3 py-1 rounded-xl text-xs font-bold border cursor-pointer ${
                  filterMode === f.id
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Questions Verification List */}
          <div className="space-y-3">
            {visibleItems.map((it) => {
              const subjectChapters = catalog.chapters.filter((c) => Number(c.subject_id) === Number(it.subject_id));
              const chapterTopics = catalog.topics.filter((t) => Number(t.chapter_id) === Number(it.chapter_id));
              const confPct = Math.round(Number(it.classification_confidence || 0) * 100);
              const warnings = Array.isArray(it.validation_warnings) ? it.validation_warnings : [];

              return (
                <div key={it.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2.5 py-0.5 rounded-lg bg-indigo-500/15 text-indigo-400 text-xs font-black">
                        Q{it.original_question_number} (#{it.paper_order})
                      </span>
                      <span className="text-[11px] font-bold uppercase px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                        {it.question_type} · {it.difficulty} · +{it.marks}/-{it.negative_marks}
                      </span>
                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                        confPct >= 85 ? 'bg-emerald-500/15 text-emerald-500' : 'bg-amber-500/15 text-amber-500'
                      }`}>
                        <Sparkles className="inline h-3 w-3 mr-1" />AI Confidence: {confPct}%
                      </span>
                      {it.duplicate_bank_question_id && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-400">
                          Reuses Existing Bank Q#{it.duplicate_bank_question_id}
                        </span>
                      )}
                    </div>
                    <span className={`text-[11px] font-black uppercase px-2.5 py-0.5 rounded-full ${
                      it.verification_status === 'approved'
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : it.verification_status === 'rejected'
                          ? 'bg-rose-500/20 text-rose-400'
                          : 'bg-amber-500/20 text-amber-400'
                    }`}>
                      {it.verification_status}
                    </span>
                  </div>

                  {warnings.length > 0 && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-300 space-y-0.5">
                      {warnings.map((w, wi) => (
                        <div key={wi} className="flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="text-xs text-slate-800 dark:text-slate-100 leading-relaxed">
                    <MathRenderer text={it.question_text} />
                  </div>

                  {it.image_url && (
                    <img src={it.image_url} alt={`Question ${it.original_question_number}`} className="max-h-40 rounded-xl border border-slate-700/40" />
                  )}

                  {Array.isArray(it.options) && it.options.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                      {it.options.map((opt, oi) => (
                        <div
                          key={oi}
                          className={`rounded-lg border px-2.5 py-1.5 ${
                            Number(it.correct_index) === oi
                              ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-400 font-bold'
                              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className="mr-1.5 font-black">{String.fromCharCode(65 + oi)}.</span>
                          <MathRenderer text={String(opt)} />
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Manual Subject / Chapter / Topic Correction */}
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        Subject {it.ai_suggested_subject ? `(AI: ${it.ai_suggested_subject})` : ''}
                      </label>
                      <select
                        value={it.subject_id || ''}
                        disabled={it.verification_status === 'approved' || busy === `item_${it.id}`}
                        onChange={(e) => handleUpdateItem(it.id, { subject_id: e.target.value || null, chapter_id: null, topic_id: null })}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold"
                      >
                        <option value="">-- Select Subject --</option>
                        {catalog.subjects.map((s) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        Chapter {it.ai_suggested_chapter ? `(AI: ${it.ai_suggested_chapter})` : ''}
                      </label>
                      <select
                        value={it.chapter_id || ''}
                        disabled={it.verification_status === 'approved' || !it.subject_id || busy === `item_${it.id}`}
                        onChange={(e) => handleUpdateItem(it.id, { chapter_id: e.target.value || null, topic_id: null })}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold"
                      >
                        <option value="">-- Select Chapter --</option>
                        {subjectChapters.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Topic</label>
                      <select
                        value={it.topic_id || ''}
                        disabled={it.verification_status === 'approved' || !it.chapter_id || busy === `item_${it.id}`}
                        onChange={(e) => handleUpdateItem(it.id, { topic_id: e.target.value || null })}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold"
                      >
                        <option value="">{it.topic_name || '-- Optional Topic --'}</option>
                        {chapterTopics.map((t) => (
                          <option key={t.id} value={t.id}>{t.name}</option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-end justify-end gap-1.5">
                      {it.verification_status === 'pending' && (
                        <>
                          <button
                            type="button"
                            disabled={busy === `approve_${it.id}`}
                            onClick={() => handleApproveSingle(it.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleUpdateItem(it.id, { verification_status: 'rejected' })}
                            className="px-2.5 py-1.5 rounded-xl border border-rose-500/40 text-rose-400 text-xs font-bold cursor-pointer"
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
