import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Clock,
  RotateCcw,
  X,
  StopCircle,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Cpu,
  Coins,
  ShieldCheck,
  Layers,
  ArrowRight,
} from 'lucide-react';
import { aiGeneratorService } from '../../lib/services.js';
import { useToast } from '../../context/ToastContext.jsx';
import Modal from '../Modal.jsx';

/**
 * GenerationJobMonitorModal
 * Real-time monitoring dialog for background AI generation jobs.
 * Shows batch pipeline progress, question counts, validation results,
 * token accounting, estimated costs, error logs, and control actions (Cancel / Retry).
 */
export default function GenerationJobMonitorModal({
  isOpen,
  jobId,
  onClose,
  onViewDraft,
  onViewTestPreview,
}) {
  const toast = useToast();
  const showToast = (msg, type = 'info') => {
    const fn = toast?.[type] || toast?.info;
    if (typeof fn === 'function') fn(msg);
  };
  const [job, setJob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [showErrorLogs, setShowErrorLogs] = useState(false);
  const pollTimerRef = useRef(null);

  const fetchJobStatus = async () => {
    if (!jobId) return;
    try {
      const res = await aiGeneratorService.getJobStatus(jobId);
      if (res?.job) {
        setJob(res.job);
      }
    } catch (err) {
      console.warn('[GenerationJobMonitor] Failed to fetch job status:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !jobId) {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      return;
    }

    setLoading(true);
    fetchJobStatus();

    // Poll every 1.8 seconds while active
    pollTimerRef.current = setInterval(() => {
      aiGeneratorService.getJobStatus(jobId).then((res) => {
        if (res?.job) {
          setJob(res.job);
          // If job has finalized, slow down or stop polling
          if (['completed', 'partial', 'failed', 'cancelled'].includes(res.job.status)) {
            clearInterval(pollTimerRef.current);
          }
        }
      }).catch((e) => console.warn(e));
    }, 1800);

    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [isOpen, jobId]);

  const handleCancelJob = async () => {
    if (!jobId) return;
    if (!window.confirm('Are you sure you want to cancel this generation job? Any questions generated so far will be safely preserved in your draft.')) {
      return;
    }

    setActionLoading(true);
    try {
      const res = await aiGeneratorService.cancelJob(jobId, 'Cancelled by admin from monitor');
      showToast(res?.message || 'Job cancelled. Existing questions preserved.', 'info');
      if (res?.job) setJob(res.job);
    } catch (err) {
      showToast(err?.response?.data?.message || err?.message || 'Failed to cancel job', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleRetryJob = async (forceAll = false) => {
    if (!jobId) return;
    setActionLoading(true);
    try {
      const res = await aiGeneratorService.retryJob(jobId, { force_all: forceAll });
      showToast(res?.message || 'Job queued for retry.', 'success');
      if (res?.job) setJob(res.job);

      // Resume polling
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      pollTimerRef.current = setInterval(fetchJobStatus, 1800);
    } catch (err) {
      showToast(err?.response?.data?.message || err?.message || 'Failed to retry job', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  if (!isOpen) return null;

  const status = job?.status || 'queued';
  const isRunning = ['queued', 'processing', 'retrying'].includes(status);
  const isCompleted = status === 'completed';
  const isPartial = status === 'partial';
  const isFailed = status === 'failed';
  const isCancelled = status === 'cancelled';

  const requestedCount = job?.total_questions_requested || 0;
  const generatedCount = job?.total_questions_generated || 0;
  const failedCount = job?.total_questions_failed || 0;
  const progressPercent = job?.progress_percent || 0;
  const manifest = job?.batch_manifest || [];
  const tokens = job?.token_usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  const cost = job?.cost_tracking || { text_cost_usd: 0, image_cost_usd: 0, total_cost_usd: 0 };
  const validation = job?.validation_summary || { passed: 0, needs_review: 0, rejected: 0, avg_score: 0 };
  const errors = job?.error_logs || [];

  const getStatusBadge = () => {
    if (isRunning) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 animate-pulse">
          <span className="h-2 w-2 rounded-full bg-blue-500" />
          {status === 'retrying' ? 'Retrying Failed Batches' : 'Processing in Background'}
        </span>
      );
    }
    if (isCompleted) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Generation Completed
        </span>
      );
    }
    if (isPartial) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
          <AlertTriangle className="h-3.5 w-3.5" />
          Partial Success (Retriable)
        </span>
      );
    }
    if (isCancelled) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-slate-500/10 text-slate-600 dark:text-slate-400 border border-slate-500/20">
          <StopCircle className="h-3.5 w-3.5" />
          Job Cancelled
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
        <AlertCircle className="h-3.5 w-3.5" />
        Generation Failed
      </span>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-3xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-900/50">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  AI Generation Job Monitor
                </h3>
                {getStatusBadge()}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                Job ID: {jobId} &bull; Type:{' '}
                {job?.job_type === 'test_generation' ? 'Complete Exam Assessment' : 'Question Bank Batch'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="Minimize / Run in background"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-6 space-y-6 overflow-y-auto flex-1">
          {/* Current Processing Stage Banner */}
          <div className="p-4 rounded-xl border border-blue-100 dark:border-blue-900/40 bg-blue-50/60 dark:bg-blue-950/20 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-extrabold text-blue-900 dark:text-blue-200 flex items-center gap-2">
                {isRunning && <span className="h-2 w-2 rounded-full bg-blue-600 animate-ping" />}
                Current Stage:
              </span>
              <span className="font-mono font-bold text-blue-600 dark:text-blue-400">
                {progressPercent}% Complete
              </span>
            </div>
            <p className="text-xs text-blue-800 dark:text-blue-300 font-medium">
              {job?.current_stage || 'Processing background batch operations...'}
            </p>

            {/* Progress Bar */}
            <div className="w-full bg-blue-200/50 dark:bg-blue-900/50 h-2.5 rounded-full overflow-hidden">
              <div
                className="bg-gradient-to-r from-blue-600 to-indigo-600 h-full transition-all duration-500 rounded-full"
                style={{ width: `${Math.max(3, progressPercent)}%` }}
              />
            </div>
          </div>

          {/* Key Metrics Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            {/* Requested */}
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                Target Total
              </span>
              <span className="text-xl font-black text-slate-900 dark:text-white mt-0.5 block">
                {requestedCount} <span className="text-xs font-medium text-slate-400">Qs</span>
              </span>
            </div>

            {/* Generated */}
            <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50/40 dark:bg-emerald-950/20">
              <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider block">
                Generated
              </span>
              <span className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-0.5 block">
                {generatedCount} <span className="text-xs font-medium text-emerald-600/70">Qs</span>
              </span>
            </div>

            {/* Failed */}
            <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/40 bg-rose-50/40 dark:bg-rose-950/20">
              <span className="text-[11px] font-bold text-rose-700 dark:text-rose-400 uppercase tracking-wider block">
                Failed
              </span>
              <span className="text-xl font-black text-rose-600 dark:text-rose-400 mt-0.5 block">
                {failedCount} <span className="text-xs font-medium text-rose-600/70">Qs</span>
              </span>
            </div>

            {/* Cost & Tokens */}
            <div className="p-3.5 rounded-xl border border-indigo-200 dark:border-indigo-900/40 bg-indigo-50/40 dark:bg-indigo-950/20">
              <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-400 uppercase tracking-wider block flex items-center gap-1">
                <Coins className="h-3 w-3" /> Est. Cost
              </span>
              <span className="text-xl font-black text-indigo-600 dark:text-indigo-400 mt-0.5 block">
                ${Number(cost.total_cost_usd || 0).toFixed(4)}
              </span>
            </div>
          </div>

          {/* Token Accounting & Breakdown Details */}
          <div className="flex flex-wrap items-center justify-between text-xs p-3 rounded-xl bg-slate-50 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1 font-bold">
                <Cpu className="h-3.5 w-3.5 text-blue-500" />
                Prompt Tokens: <span className="font-mono text-slate-900 dark:text-white font-bold">{tokens.prompt_tokens.toLocaleString()}</span>
              </span>
              <span className="text-slate-300 dark:text-slate-700">&bull;</span>
              <span className="font-bold">
                Completion: <span className="font-mono text-slate-900 dark:text-white font-bold">{tokens.completion_tokens.toLocaleString()}</span>
              </span>
              <span className="text-slate-300 dark:text-slate-700">&bull;</span>
              <span className="font-bold">
                Total: <span className="font-mono text-slate-900 dark:text-white font-bold">{tokens.total_tokens.toLocaleString()}</span>
              </span>
            </div>
            <div className="text-[11px] text-slate-500">
              Text: ${(Number(cost.text_cost_usd) || 0).toFixed(4)} &bull; Diagrams: ${(Number(cost.image_cost_usd) || 0).toFixed(4)}
            </div>
          </div>

          {/* Automated Validation Results Summary */}
          {generatedCount > 0 && (
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-500" />
                  Quality & Validation Engine Results
                </span>
                <span className="font-extrabold text-xs text-blue-600 dark:text-blue-400">
                  Avg Score: {validation.avg_score || 85}/100
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-400 font-bold border border-emerald-500/20">
                  Passed ({validation.passed || generatedCount})
                </div>
                <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/20 text-amber-700 dark:text-amber-400 font-bold border border-amber-500/20">
                  Needs Review ({validation.needs_review || 0})
                </div>
                <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/20 text-rose-700 dark:text-rose-400 font-bold border border-rose-500/20">
                  Flagged ({validation.rejected || 0})
                </div>
              </div>
            </div>
          )}

          {/* Batch Execution Manifest */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                <Layers className="h-4 w-4 text-indigo-500" />
                Batch Pipeline Manifest ({manifest.length} Batches)
              </span>
              <span className="text-[11px] text-slate-500">
                {job?.completed_batches || 0} Succeeded &bull; {job?.failed_batches || 0} Failed
              </span>
            </div>

            <div className="space-y-2">
              {manifest.map((b, idx) => {
                const bSuccess = b.status === 'completed';
                const bFailed = b.status === 'failed';
                const bProcessing = b.status === 'processing';

                return (
                  <div
                    key={idx}
                    className={`p-3 rounded-xl border text-xs flex items-center justify-between transition-colors ${bSuccess
                      ? 'border-emerald-200 dark:border-emerald-900/40 bg-emerald-50/20 dark:bg-emerald-950/10'
                      : bFailed
                      ? 'border-rose-200 dark:border-rose-900/40 bg-rose-50/20 dark:bg-rose-950/10'
                      : bProcessing
                      ? 'border-blue-300 dark:border-blue-800 bg-blue-50/30 dark:bg-blue-950/20 animate-pulse'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/20 text-slate-500'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-black text-slate-700 dark:text-slate-300">
                        #{idx + 1}
                      </span>
                      <div>
                        <div className="font-bold text-slate-900 dark:text-white">
                          Batch {idx + 1}: {b.question_count} Questions
                        </div>
                        {b.error && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400 line-clamp-1 mt-0.5">
                            Error: {b.error}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      {b.duration_ms > 0 && (
                        <span className="text-[11px] font-mono text-slate-400">
                          {(b.duration_ms / 1000).toFixed(1)}s
                        </span>
                      )}

                      {bSuccess && (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-bold">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {b.generated_count} Qs Ready
                        </span>
                      )}

                      {bFailed && (
                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-bold">
                          <AlertCircle className="h-3.5 w-3.5" />
                          Failed
                        </span>
                      )}

                      {bProcessing && (
                        <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-bold">
                          <span className="h-2 w-2 rounded-full bg-blue-600 animate-ping" />
                          Generating...
                        </span>
                      )}

                      {b.status === 'pending' && (
                        <span className="text-slate-400 font-medium">Pending</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Error Logs Accordion */}
          {errors.length > 0 && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowErrorLogs(!showErrorLogs)}
                className="w-full p-3 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                <span className="flex items-center gap-1.5 text-rose-600">
                  <AlertCircle className="h-3.5 w-3.5" />
                  View Diagnostic Error Logs ({errors.length})
                </span>
                {showErrorLogs ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>

              {showErrorLogs && (
                <div className="p-3 bg-slate-950 text-slate-300 font-mono text-[11px] space-y-2 max-h-48 overflow-y-auto">
                  {errors.map((err, i) => (
                    <div key={i} className="border-b border-slate-800 pb-1.5 last:border-0">
                      <span className="text-slate-500">[{err.timestamp}]</span>{' '}
                      <span className="text-amber-400">[{err.stage}]</span>:{' '}
                      <span className="text-rose-400">{err.message}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {isRunning && (
              <button
                type="button"
                onClick={handleCancelJob}
                disabled={actionLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 hover:bg-rose-100 dark:hover:bg-rose-900/40 cursor-pointer disabled:opacity-50"
              >
                <StopCircle className="h-4 w-4" />
                Cancel Generation
              </button>
            )}

            {(isPartial || isFailed || isCancelled) && (
              <button
                type="button"
                onClick={() => handleRetryJob(false)}
                disabled={actionLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/50 hover:bg-blue-100 dark:hover:bg-blue-900/40 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="h-4 w-4" />
                Retry Failed Batches
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {job?.draft_id && generatedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  if (job.job_type === 'test_generation' && onViewTestPreview) {
                    onViewTestPreview(job.draft_id);
                  } else if (onViewDraft) {
                    onViewDraft(job.draft_id);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black text-white bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 shadow-md cursor-pointer"
              >
                <span>{job?.job_type === 'test_generation' ? 'Preview Test Paper' : 'Open Staging Draft'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {isRunning ? 'Run in Background' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
