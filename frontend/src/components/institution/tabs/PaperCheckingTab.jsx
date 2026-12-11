import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import {
  FileCheck,
  Plus,
  ScanLine,
  Columns2,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { useToast } from '../../../context/ToastContext.jsx';
import { paperCheckingService } from '../../../lib/services.js';
import PaperCheckingScanPanel from '../paperChecking/PaperCheckingScanPanel.jsx';
import PaperCheckingReviewWorkspace from '../paperChecking/PaperCheckingReviewWorkspace.jsx';

const PaperCheckingCreateModal = lazy(() => import('../paperChecking/PaperCheckingCreateModal.jsx'));

export default function PaperCheckingTab({
  institution,
  students = [],
  batches = [],
  availableTests = [],
  instId,
  isDarkMode = true,
}) {
  const toast = useToast();
  const activeInstId = Number(instId || institution?.id || 1);

  const [jobs, setJobs] = useState([]);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState(null);
  const [jobDetail, setJobDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [subTab, setSubTab] = useState('scans'); // 'scans' | 'review'
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const selectedJobIdRef = useRef(null);
  const loadedJobIdRef = useRef(null);

  useEffect(() => {
    selectedJobIdRef.current = selectedJobId;
  }, [selectedJobId]);

  const loadJobDetail = useCallback(async (id) => {
    if (!activeInstId || !id) return;
    loadedJobIdRef.current = id;
    setLoadingDetail(true);
    try {
      const res = await paperCheckingService.getJob(activeInstId, id);
      setJobDetail(res);
    } catch (err) {
      console.error('Failed to load paper checking job detail:', err);
    } finally {
      setLoadingDetail(false);
    }
  }, [activeInstId]);

  const loadJobs = useCallback(async () => {
    if (!activeInstId) return;
    setLoadingJobs(true);
    try {
      const res = await paperCheckingService.listJobs(activeInstId);
      const list = Array.isArray(res?.jobs) ? res.jobs : [];
      setJobs(list);
      if (list.length > 0 && !selectedJobIdRef.current) {
        const firstId = list[0].id;
        selectedJobIdRef.current = firstId;
        setSelectedJobId(firstId);
        // Kick off detail fetch immediately without waiting for extra effect round-trip
        loadJobDetail(firstId);
      }
    } catch (err) {
      console.error('Failed to load paper checking jobs:', err);
    } finally {
      setLoadingJobs(false);
    }
  }, [activeInstId, loadJobDetail]);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    if (selectedJobId && loadedJobIdRef.current !== selectedJobId) {
      loadJobDetail(selectedJobId);
    }
  }, [selectedJobId, loadJobDetail]);

  const applyJobUpdate = (res, successMsg) => {
    if (res?.job) {
      setJobDetail(res);
      setJobs((prev) => prev.map((j) => (j.id === res.job.id ? { ...j, ...res.job } : j)));
    }
    if (successMsg) toast.success(successMsg);
  };

  const handleCreateJob = async (formData) => {
    setCreating(true);
    try {
      const res = await paperCheckingService.createJob(activeInstId, formData);
      setCreateOpen(false);
      if (res?.job) {
        setJobs((prev) => [res.job, ...prev]);
        setSelectedJobId(res.job.id);
        setJobDetail(res);
        setSubTab('scans');
      }
      toast.success('Paper checking job created and scan quality verified.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to create checking job.');
    } finally {
      setCreating(false);
    }
  };

  const handleUploadPages = async (files) => {
    if (!selectedJobId) return;
    setBusyAction('upload_pages');
    try {
      const fd = new FormData();
      files.forEach((f) => fd.append('answer_pages', f));
      const res = await paperCheckingService.uploadPages(activeInstId, selectedJobId, fd);
      applyJobUpdate(res, `Uploaded ${files.length} scan page(s).`);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to upload pages.');
    } finally {
      setBusyAction('');
    }
  };

  const handleReplacePage = async (pageId, file) => {
    setBusyAction('replace_page');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await paperCheckingService.replacePage(activeInstId, selectedJobId, pageId, fd);
      applyJobUpdate(res, 'Replaced scan page and re-checked quality.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to replace scan page.');
    } finally {
      setBusyAction('');
    }
  };

  const handleRotatePage = async (pageId, deg) => {
    setBusyAction('rotate_page');
    try {
      const res = await paperCheckingService.rotatePage(activeInstId, selectedJobId, pageId, deg);
      applyJobUpdate(res, 'Rotated page and refreshed quality checks.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to rotate page.');
    } finally {
      setBusyAction('');
    }
  };

  const handleReorderPages = async (pageIds) => {
    try {
      const res = await paperCheckingService.reorderPages(activeInstId, selectedJobId, pageIds);
      applyJobUpdate(res, 'Updated answer sheet page order.');
    } catch (err) {
      toast.error('Failed to reorder pages.');
    }
  };

  const handleDeletePage = async (pageId) => {
    try {
      const res = await paperCheckingService.deletePage(activeInstId, selectedJobId, pageId);
      applyJobUpdate(res, 'Removed scan page.');
    } catch (err) {
      toast.error('Failed to remove scan page.');
    }
  };

  const handleRunQualityCheck = async (data) => {
    setBusyAction('quality_check');
    try {
      const res = await paperCheckingService.runQualityCheck(activeInstId, selectedJobId, data);
      applyJobUpdate(res, 'Completed scan quality analysis.');
    } catch (err) {
      toast.error('Failed to check scan quality.');
    } finally {
      setBusyAction('');
    }
  };

  const handleAssignStudent = async (data) => {
    setBusyAction('assign_student');
    try {
      const res = await paperCheckingService.assignStudent(activeInstId, selectedJobId, data);
      applyJobUpdate(res, 'Assigned student identity.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to assign student.');
    } finally {
      setBusyAction('');
    }
  };

  const handleGenerateAiKey = async () => {
    setBusyAction('ai_key');
    try {
      const res = await paperCheckingService.generateAiDraftKey(activeInstId, selectedJobId);
      applyJobUpdate(res, 'AI-drafted key ready — please verify and approve it.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Unable to generate AI draft key.');
    } finally {
      setBusyAction('');
    }
  };

  const handleApproveKey = async () => {
    setBusyAction('approve_key');
    try {
      const res = await paperCheckingService.approveKey(activeInstId, selectedJobId);
      applyJobUpdate(res, 'Answer key & marking scheme approved.');
    } catch (err) {
      toast.error('Failed to approve key.');
    } finally {
      setBusyAction('');
    }
  };

  const handleUpdateQuestion = async (questionId, data) => {
    try {
      const res = await paperCheckingService.updateQuestion(activeInstId, selectedJobId, questionId, data);
      applyJobUpdate(res, 'Updated question marking scheme.');
    } catch (err) {
      toast.error('Failed to update question rule.');
    }
  };

  const handleAddQuestion = async (data) => {
    try {
      const res = await paperCheckingService.addQuestion(activeInstId, selectedJobId, data);
      applyJobUpdate(res, 'Added question and marking rule.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to add question.');
    }
  };

  const handleDeleteQuestion = async (questionId) => {
    try {
      const res = await paperCheckingService.deleteQuestion(activeInstId, selectedJobId, questionId);
      applyJobUpdate(res, 'Removed question.');
    } catch (err) {
      toast.error('Failed to delete question.');
    }
  };

  const handleUploadAnswerKey = async (file) => {
    setBusyAction('upload_key');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await paperCheckingService.uploadAnswerKey(activeInstId, selectedJobId, fd);
      applyJobUpdate(res, 'Official answer key uploaded and merged with questions.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to upload official answer key.');
    } finally {
      setBusyAction('');
    }
  };

  const handleAddManualRegion = async (data) => {
    try {
      const res = await paperCheckingService.addManualEvaluation(activeInstId, selectedJobId, data);
      applyJobUpdate(res, 'Added handwritten answer region.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to add manual region.');
    }
  };

  const handleViewQuestionPaperPdf = async () => {
    try {
      const blob = await paperCheckingService.downloadQuestionPaperPdf(activeInstId, selectedJobId);
      const url = window.URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    } catch (err) {
      toast.error('Question paper PDF unavailable.');
    }
  };

  const handleExtractAndGrade = async (acknowledge = false) => {
    setBusyAction('extract_grade');
    try {
      const res = await paperCheckingService.extractAndGrade(activeInstId, selectedJobId, {
        acknowledge_quality_warning: acknowledge,
      });
      applyJobUpdate(res, 'Extracted answers and completed automated grading.');
      setSubTab('review');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Replace poor scans before extraction & grading.');
    } finally {
      setBusyAction('');
    }
  };

  const handleUpdateEvaluation = async (evalId, data) => {
    setBusyAction('save_eval');
    try {
      const res = await paperCheckingService.updateEvaluation(activeInstId, selectedJobId, evalId, data);
      applyJobUpdate(res, 'Saved teacher review & marks update.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to save evaluation update.');
    } finally {
      setBusyAction('');
    }
  };

  const handleConfirmAiMarks = async () => {
    if (!selectedJobId) return;
    setBusyAction('confirm_ai');
    try {
      const res = await paperCheckingService.confirmAiMarks(activeInstId, selectedJobId);
      applyJobUpdate(res, `Confirmed AI teacher marks across ${res?.confirmed_count || 0} question(s).`);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to confirm AI marks.');
    } finally {
      setBusyAction('');
    }
  };

  const handleGenerateDraftReport = async () => {
    setBusyAction('draft_report');
    try {
      const res = await paperCheckingService.generateDraftReport(activeInstId, selectedJobId);
      applyJobUpdate(res, 'Draft report created. Admin approval is required before download or sharing.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Complete grading review before generating draft report.');
    } finally {
      setBusyAction('');
    }
  };

  const handleSaveGuidance = async (guidancePayload) => {
    setBusyAction('save_guidance');
    try {
      const res = await paperCheckingService.updateReportGuidance(activeInstId, selectedJobId, guidancePayload);
      applyJobUpdate(
        res,
        res?.reapproval_required
          ? 'Study plan & guidance saved. Re-approve the final report before downloading or sharing.'
          : 'Study plan & student guidance saved.'
      );
      return true;
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to save study plan & guidance.');
      return false;
    } finally {
      setBusyAction('');
    }
  };

  const handleApproveReport = async () => {
    setBusyAction('approve_report');
    try {
      const res = await paperCheckingService.approveReport(activeInstId, selectedJobId);
      applyJobUpdate(res, 'Final report approved! Download and student sharing are now unlocked.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Cannot approve report yet.');
    } finally {
      setBusyAction('');
    }
  };

  const handleShareReport = async () => {
    setBusyAction('share_report');
    try {
      const res = await paperCheckingService.shareReport(activeInstId, selectedJobId);
      applyJobUpdate(res, 'Approved report shared with student.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Cannot share report yet.');
    } finally {
      setBusyAction('');
    }
  };

  const handleDownloadPdf = async () => {
    try {
      const blob = await paperCheckingService.downloadReportPdf(activeInstId, selectedJobId);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `paper_checking_report_${selectedJobId}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Admin approval required before downloading report PDF.');
    }
  };

  const cardCls = `rounded-2xl border p-4 ${isDarkMode ? 'bg-[#0B1730] border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900'}`;
  const mutedCls = isDarkMode ? 'text-slate-400' : 'text-slate-600';

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FileCheck className="w-5 h-5 text-indigo-500" />
              <h2 className="text-base font-black">Handwritten Paper Checking Workbench</h2>
            </div>
            <p className={`text-xs mt-0.5 ${mutedCls}`}>
              Upload question paper PDFs & handwritten scans, check scan quality, review OCR & question mapping side-by-side, and approve reports before sharing.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadJobs}
              aria-label="Refresh paper checking jobs"
              className={`p-2 rounded-xl border cursor-pointer ${isDarkMode ? 'border-slate-700 hover:bg-slate-800 text-slate-300' : 'border-slate-300 hover:bg-slate-100 text-slate-700'}`}
              title="Refresh Jobs"
            >
              <RefreshCw className={`w-4 h-4 ${loadingJobs ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold shadow-sm cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>New Checking Job</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Split: Jobs Queue + Active Job Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className={`lg:col-span-3 ${cardCls} space-y-2 max-h-[760px] overflow-y-auto`}>
          <h3 className={`text-xs font-extrabold uppercase tracking-wider mb-2 ${mutedCls}`}>
            Checking Jobs ({jobs.length})
          </h3>
          {jobs.length === 0 ? (
            <p className={`text-xs py-6 text-center ${mutedCls}`}>
              No checking jobs yet. Click &ldquo;New Checking Job&rdquo; to start.
            </p>
          ) : (
            jobs.map((j) => {
              const active = j.id === selectedJobId;
              return (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => setSelectedJobId(j.id)}
                  className={`w-full text-left rounded-xl border p-3 transition cursor-pointer ${
                    active
                      ? 'border-indigo-500 bg-indigo-500/10'
                      : isDarkMode ? 'border-slate-800 bg-slate-900/50 hover:bg-slate-800/70' : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold truncate">{j.paper_title}</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase shrink-0 ${isDarkMode ? 'bg-slate-800 text-slate-300' : 'bg-slate-200 text-slate-700'}`}>
                      {j.report_status === 'shared' ? 'shared' : j.report_status === 'approved' ? 'approved' : j.status}
                    </span>
                  </div>
                  <p className={`text-[11px] mt-1 truncate ${mutedCls}`}>
                    {j.exam_name} · {j.subject}
                  </p>
                  <p className={`text-[11px] mt-0.5 truncate ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
                    Student: {j.student_name || j.detected_roll_number || 'Unassigned'}
                  </p>
                </button>
              );
            })
          )}
        </div>

        <div className="lg:col-span-9 space-y-4">
          {!selectedJobId ? (
            <div className={`${cardCls} py-20 text-center text-xs ${mutedCls}`}>
              Select a Paper Checking job on the left or create a new one.
            </div>
          ) : loadingDetail && !jobDetail ? (
            <div className={`${cardCls} py-20 flex items-center justify-center gap-2 text-xs ${mutedCls}`}>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading checking workspace...</span>
            </div>
          ) : jobDetail?.job ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSubTab('scans')}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer ${
                      subTab === 'scans'
                        ? 'bg-indigo-600 text-white'
                        : isDarkMode ? 'bg-slate-900 border border-slate-800 text-slate-300' : 'bg-white border border-slate-300 text-slate-700'
                    }`}
                  >
                    <ScanLine className="w-3.5 h-3.5" />
                    <span>1. Scans, Quality & Key Setup</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('review')}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer ${
                      subTab === 'review'
                        ? 'bg-indigo-600 text-white'
                        : isDarkMode ? 'bg-slate-900 border border-slate-800 text-slate-300' : 'bg-white border border-slate-300 text-slate-700'
                    }`}
                  >
                    <Columns2 className="w-3.5 h-3.5" />
                    <span>2. Side-by-Side OCR, Review & Report ({jobDetail.evaluations?.length || 0})</span>
                  </button>
                </div>
              </div>

              {subTab === 'scans' ? (
                <PaperCheckingScanPanel
                  job={jobDetail.job}
                  pages={jobDetail.pages || []}
                  questions={jobDetail.questions || []}
                  students={students}
                  batches={batches}
                  isDarkMode={isDarkMode}
                  busyAction={busyAction}
                  onUploadPages={handleUploadPages}
                  onReplacePage={handleReplacePage}
                  onRotatePage={handleRotatePage}
                  onReorderPages={handleReorderPages}
                  onDeletePage={handleDeletePage}
                  onRunQualityCheck={handleRunQualityCheck}
                  onAssignStudent={handleAssignStudent}
                  onUploadAnswerKey={handleUploadAnswerKey}
                  onGenerateAiKey={handleGenerateAiKey}
                  onApproveKey={handleApproveKey}
                  onUpdateQuestion={handleUpdateQuestion}
                  onAddQuestion={handleAddQuestion}
                  onDeleteQuestion={handleDeleteQuestion}
                  onViewQuestionPaperPdf={handleViewQuestionPaperPdf}
                  onExtractAndGrade={handleExtractAndGrade}
                />
              ) : (
                <PaperCheckingReviewWorkspace
                  job={jobDetail.job}
                  pages={jobDetail.pages || []}
                  questions={jobDetail.questions || []}
                  evaluations={jobDetail.evaluations || []}
                  student={jobDetail.student}
                  isDarkMode={isDarkMode}
                  busyAction={busyAction}
                  onUpdateEvaluation={handleUpdateEvaluation}
                  onConfirmAiMarks={handleConfirmAiMarks}
                  onAddManualRegion={handleAddManualRegion}
                  onViewQuestionPaperPdf={handleViewQuestionPaperPdf}
                  onGenerateDraftReport={handleGenerateDraftReport}
                  onSaveGuidance={handleSaveGuidance}
                  onApproveReport={handleApproveReport}
                  onShareReport={handleShareReport}
                  onDownloadPdf={handleDownloadPdf}
                />
              )}

              {/* Immutable Admin Corrections & Approvals Audit Trail */}
              {Array.isArray(jobDetail.audit_logs) && jobDetail.audit_logs.length > 0 && (
                <div className={cardCls}>
                  <h4 className={`text-xs font-extrabold uppercase tracking-wider mb-2 ${mutedCls}`}>
                    Admin Corrections & Approvals Audit Log ({jobDetail.audit_logs.length})
                  </h4>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto text-[11px]">
                    {jobDetail.audit_logs.map((log) => (
                      <div key={log.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 ${isDarkMode ? 'border-slate-800 bg-slate-900/50' : 'border-slate-200 bg-slate-50'}`}>
                        <div className="flex items-center gap-2">
                          <span className="font-bold uppercase text-indigo-500">{String(log.action).replace(/_/g, ' ')}</span>
                          <span className={mutedCls}>({log.entity_type}{log.entity_id ? ` #${log.entity_id}` : ''})</span>
                          {log.notes && <span className={`truncate max-w-xs ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>— {log.notes}</span>}
                        </div>
                        <span className={`font-mono ${mutedCls}`}>{log.created_at ? new Date(log.created_at).toLocaleString() : ''}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>

      {createOpen && (
        <Suspense fallback={null}>
          <PaperCheckingCreateModal
            isOpen={createOpen}
            onClose={() => setCreateOpen(false)}
            onCreate={handleCreateJob}
            batches={batches}
            students={students}
            availableTests={availableTests}
            isDarkMode={isDarkMode}
            submitting={creating}
          />
        </Suspense>
      )}
    </div>
  );
}
