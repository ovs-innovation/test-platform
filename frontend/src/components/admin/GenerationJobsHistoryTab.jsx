import React, { useState, useEffect } from 'react';
import {
  Clock,
  Sparkles,
  Layers,
  RotateCcw,
  StopCircle,
  ExternalLink,
  Search,
  Filter,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Coins,
  Cpu,
  RefreshCw,
  Eye,
} from 'lucide-react';
import { aiGeneratorService } from '../../lib/services.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Spinner } from '../ui.jsx';

/**
 * GenerationJobsHistoryTab
 * Dedicated administrative view of background AI question and test generation history.
 * Displays real-time status, progress, token accounting, costs, and quick retry/cancel actions.
 */
export default function GenerationJobsHistoryTab({
  onSelectJob,
  onViewDraft,
  onViewTestPreview,
}) {
  const toast = useToast();
  const showToast = (msg, type = 'info') => {
    const fn = toast?.[type] || toast?.info;
    if (typeof fn === 'function') fn(msg);
  };
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState(null);

  const fetchJobs = async () => {
    setLoading(true);
    try {
      const res = await aiGeneratorService.listJobs({
        status: statusFilter,
        job_type: typeFilter,
        search: searchTerm,
        limit: 50,
      });
      setJobs(res?.jobs || []);
    } catch (err) {
      console.warn('[JobsHistoryTab] Failed to fetch generation jobs:', err);
      showToast('Failed to load generation jobs history', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchJobs();
  }, [statusFilter, typeFilter]);

  const handleSearch = (e) => {
    e.preventDefault();
    fetchJobs();
  };

  const handleRetryJob = async (jobId) => {
    setActionLoadingId(jobId);
    try {
      const res = await aiGeneratorService.retryJob(jobId, { force_all: false });
      showToast(res?.message || `Job ${jobId} queued for retry.`, 'success');
      fetchJobs();
      if (onSelectJob) onSelectJob(jobId);
    } catch (err) {
      showToast(err?.response?.data?.message || err?.message || 'Failed to retry job', 'error');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleCancelJob = async (jobId) => {
    if (!window.confirm(`Are you sure you want to cancel job ${jobId}?`)) return;
    setActionLoadingId(jobId);
    try {
      const res = await aiGeneratorService.cancelJob(jobId, 'Cancelled from jobs history');
      showToast(res?.message || `Job ${jobId} cancelled.`, 'info');
      fetchJobs();
    } catch (err) {
      showToast(err?.response?.data?.message || err?.message || 'Failed to cancel job', 'error');
    } finally {
      setActionLoadingId(null);
    }
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'processing':
      case 'retrying':
      case 'queued':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 animate-pulse">
            <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
            {status}
          </span>
        );
      case 'completed':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
            <CheckCircle2 className="h-3 w-3" />
            Completed
          </span>
        );
      case 'partial':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
            <AlertTriangle className="h-3 w-3" />
            Partial Success
          </span>
        );
      case 'cancelled':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-slate-500/10 text-slate-600 dark:text-slate-400 border border-slate-500/20">
            <StopCircle className="h-3 w-3" />
            Cancelled
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
            <AlertCircle className="h-3 w-3" />
            Failed
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Filter Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 shadow-xs">
        <form onSubmit={handleSearch} className="flex-1 max-w-md relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search job ID, stage, or topic..."
            className="w-full pl-10 pr-4 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
          />
        </form>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 focus:outline-hidden"
          >
            <option value="all">All Statuses</option>
            <option value="processing">Processing / Queued</option>
            <option value="completed">Completed</option>
            <option value="partial">Partial Success</option>
            <option value="failed">Failed</option>
            <option value="cancelled">Cancelled</option>
          </select>

          {/* Type Filter */}
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 focus:outline-hidden"
          >
            <option value="all">All Job Types</option>
            <option value="question_generation">Question Batch</option>
            <option value="test_generation">Test Generation</option>
          </select>

          <button
            type="button"
            onClick={fetchJobs}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
            title="Refresh jobs list"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Jobs Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center space-y-3">
            <Spinner className="h-8 w-8 mx-auto text-blue-600" />
            <p className="text-xs text-slate-500 font-medium">Loading generation jobs...</p>
          </div>
        ) : jobs.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <div className="h-12 w-12 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
              <Clock className="h-6 w-6" />
            </div>
            <h4 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              No Generation Jobs Found
            </h4>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Any background question or test generation requests dispatched will appear here with live tracking.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/75 dark:bg-slate-900/75 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">Job ID & Type</th>
                  <th className="py-3 px-4">Target Syllabus</th>
                  <th className="py-3 px-4">Progress / Yield</th>
                  <th className="py-3 px-4">Tokens & Cost</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Date & Time</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium">
                {jobs.map((j) => {
                  const isTest = j.job_type === 'test_generation';
                  const isRunning = ['queued', 'processing', 'retrying'].includes(j.status);
                  const isRetriable = ['partial', 'failed', 'cancelled'].includes(j.status);
                  const tokens = j.token_usage?.total_tokens || 0;
                  const cost = Number(j.cost_tracking?.total_cost_usd || 0).toFixed(4);
                  const input = j.input_payload || {};

                  return (
                    <tr
                      key={j.job_id}
                      className="hover:bg-slate-50/50 dark:hover:bg-slate-900/40 transition-colors"
                    >
                      {/* Job ID & Type */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2">
                          {isTest ? (
                            <Layers className="h-4 w-4 text-indigo-500 shrink-0" />
                          ) : (
                            <Sparkles className="h-4 w-4 text-blue-500 shrink-0" />
                          )}
                          <div>
                            <span className="font-mono font-bold text-slate-900 dark:text-white block">
                              {j.job_id}
                            </span>
                            <span className="text-[10px] text-slate-400 block font-bold uppercase">
                              {isTest ? 'Exam Assessment' : 'Question Bank'}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Target Syllabus */}
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-800 dark:text-slate-200">
                          {input.exam_type || 'NEET'} &bull; {input.subject || 'Full Paper'}
                        </div>
                        <span className="text-[11px] text-slate-400 line-clamp-1">
                          {input.chapter || input.chapters?.[0] || input.title || 'Curriculum Blueprint'}
                        </span>
                      </td>

                      {/* Progress / Yield */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-black text-slate-900 dark:text-white">
                            {j.total_questions_generated}/{j.total_questions_requested}
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            ({j.progress_percent}%)
                          </span>
                        </div>
                        <div className="w-24 bg-slate-100 dark:bg-slate-800 h-1.5 rounded-full overflow-hidden mt-1">
                          <div
                            className="bg-blue-600 h-full rounded-full"
                            style={{ width: `${Math.max(4, j.progress_percent)}%` }}
                          />
                        </div>
                      </td>

                      {/* Tokens & Cost */}
                      <td className="py-3.5 px-4">
                        <span className="font-black text-indigo-600 dark:text-indigo-400 block">
                          ${cost}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono block">
                          {tokens.toLocaleString()} tokens
                        </span>
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4">{getStatusBadge(j.status)}</td>

                      {/* Date & Time */}
                      <td className="py-3.5 px-4 text-slate-500 text-[11px]">
                        {new Date(j.created_at).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onSelectJob && onSelectJob(j.job_id)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                            title="Open Live Monitor"
                          >
                            <Eye className="h-4 w-4" />
                          </button>

                          {isRetriable && (
                            <button
                              type="button"
                              onClick={() => handleRetryJob(j.job_id)}
                              disabled={actionLoadingId === j.job_id}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors cursor-pointer disabled:opacity-50"
                              title="Retry Failed Batches"
                            >
                              <RotateCcw className="h-4 w-4" />
                            </button>
                          )}

                          {isRunning && (
                            <button
                              type="button"
                              onClick={() => handleCancelJob(j.job_id)}
                              disabled={actionLoadingId === j.job_id}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer disabled:opacity-50"
                              title="Cancel Job"
                            >
                              <StopCircle className="h-4 w-4" />
                            </button>
                          )}

                          {j.draft_id && j.total_questions_generated > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                if (isTest && onViewTestPreview) {
                                  onViewTestPreview(j.draft_id);
                                } else if (onViewDraft) {
                                  onViewDraft(j.draft_id);
                                }
                              }}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors cursor-pointer"
                              title="View Generated Draft"
                            >
                              <ExternalLink className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
