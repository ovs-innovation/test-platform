import { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bell,
  BookOpen,
  TrendingUp,
  Award,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  Copy,
  Key,
  Lock,
  Unlock,
  Send,
  FileCheck,
  Clock,
} from 'lucide-react';
import { institutionDashboardService } from '../../../lib/services.js';
import { useToast } from '../../../context/ToastContext.jsx';
import { Spinner } from '../../ui.jsx';
import {
  getInstitutionTheme,
  normalizeStreamLabel,
  getStreamTagClasses,
  getScoreColor,
  getInitials,
} from '../institutionTheme.js';

function formatRelativeDate(dateStr) {
  if (!dateStr) return 'Recently';
  const ts = new Date(dateStr).getTime();
  if (Number.isNaN(ts)) return 'Recently';
  const diffDays = Math.floor((Date.now() - ts) / 86400000);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return '1 day ago';
  if (diffDays < 30) return `${diffDays} days ago`;
  return new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatShortDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function StudentVsBatchTrendChart({ points = [], studentFirstName = 'Student', isDarkMode = true }) {
  const theme = getInstitutionTheme(isDarkMode);
  if (!Array.isArray(points) || points.length === 0) {
    return (
      <div className={`h-[225px] flex flex-col items-center justify-center rounded-xl border border-dashed text-center px-4 ${theme.lineCls}`}>
        <TrendingUp className={`h-6 w-6 mb-2 opacity-60 ${theme.faintCls}`} />
        <p className={`text-sm font-semibold ${theme.mutedCls}`}>No test attempts plotted yet</p>
        <p className={`text-xs mt-1 ${theme.faintCls}`}>
          Scores vs batch average will appear here as soon as tests are submitted.
        </p>
      </div>
    );
  }

  const width = 640;
  const height = 240;
  const margin = { l: 42, r: 54, t: 24, b: 36 };
  const allVals = points
    .flatMap((p) => [p.student_score, p.batch_average])
    .filter((v) => v !== null && v !== undefined && !Number.isNaN(Number(v)))
    .map(Number);

  const minVal = allVals.length ? Math.min(...allVals) : 0;
  const lo = minVal >= 50 ? 40 : minVal >= 25 ? 20 : 0;
  const hi = 100;
  const yTicks = lo === 40 ? [40, 60, 80, 100] : lo === 20 ? [20, 40, 60, 80, 100] : [0, 25, 50, 75, 100];

  const n = points.length;
  const innerW = width - margin.l - margin.r;
  const innerH = height - margin.t - margin.b;
  const xPos = (i) => (n === 1 ? margin.l + innerW / 2 : margin.l + (i * innerW) / (n - 1));
  const yPos = (v) => margin.t + ((hi - Number(v)) / (hi - lo || 1)) * innerH;
  const baselineY = yPos(lo);

  const gridStroke = isDarkMode ? '#22305a' : '#dfe4f1';
  const axisText = isDarkMode ? '#a3aecb' : '#4f5a7a';
  const studentStroke = isDarkMode ? '#6e70ff' : '#4b4ce0';
  const batchStroke = isDarkMode ? '#8a96bb' : '#94a3b8';

  // Split student line segments across gaps (missed tests)
  const studentSegments = [];
  let currentSeg = [];
  points.forEach((p, idx) => {
    if (p.student_score !== null && p.student_score !== undefined) {
      currentSeg.push({ x: xPos(idx), y: yPos(p.student_score), val: Number(p.student_score), label: p.test_name });
    } else if (currentSeg.length > 0) {
      studentSegments.push(currentSeg);
      currentSeg = [];
    }
  });
  if (currentSeg.length > 0) studentSegments.push(currentSeg);

  const batchCoords = points
    .map((p, idx) => (p.batch_average !== null && p.batch_average !== undefined
      ? { x: xPos(idx), y: yPos(p.batch_average), val: Number(p.batch_average), label: p.test_name }
      : null))
    .filter(Boolean);

  const batchPath = batchCoords
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  const lastStudentPt = studentSegments.length > 0
    ? studentSegments[studentSegments.length - 1][studentSegments[studentSegments.length - 1].length - 1]
    : null;
  const lastBatchPt = batchCoords.length > 0 ? batchCoords[batchCoords.length - 1] : null;
  const singleTestPoint = n === 1 ? points[0] : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className={`truncate ${theme.faintCls}`}>
          {singleTestPoint ? `Test: ${singleTestPoint.test_name}` : `${n} test(s) plotted`}
        </span>
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: studentStroke }}>
            <span className="inline-block w-3 h-0.5 rounded-full" style={{ backgroundColor: studentStroke }} />
            {studentFirstName}
          </span>
          <span className={`inline-flex items-center gap-1.5 font-medium ${theme.mutedCls}`}>
            <span className="inline-block w-3 border-t-2 border-dashed" style={{ borderColor: batchStroke }} />
            Batch average
          </span>
        </div>
      </div>
      <div className="w-full h-[230px]">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-full overflow-visible" role="img" aria-label="Student score trend versus batch average">
          {yTicks.map((t, idx) => (
            <g key={idx}>
              <line x1={margin.l} x2={width - margin.r} y1={yPos(t)} y2={yPos(t)} stroke={gridStroke} />
              <text x={margin.l - 8} y={yPos(t) + 4} textAnchor="end" fill={axisText} fontSize="11">
                {t}%
              </text>
            </g>
          ))}

          {points.map((p, idx) => {
            if (n > 10 && idx % 2 !== 0 && idx !== n - 1) return null;
            const lbl = p.test_date
              ? new Date(p.test_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
              : String(p.test_name || '').slice(0, 10);
            return (
              <text key={idx} x={xPos(idx)} y={height - 10} textAnchor="middle" fill={axisText} fontSize="11">
                {lbl}
              </text>
            );
          })}

          {n === 1 && singleTestPoint ? (
            <g>
              {singleTestPoint.batch_average !== null && singleTestPoint.batch_average !== undefined && (
                <line
                  x1={margin.l}
                  x2={width - margin.r}
                  y1={yPos(singleTestPoint.batch_average)}
                  y2={yPos(singleTestPoint.batch_average)}
                  stroke={batchStroke}
                  strokeWidth="1.8"
                  strokeDasharray="6 4"
                />
              )}
              {singleTestPoint.student_score !== null && singleTestPoint.student_score !== undefined && (
                <rect
                  x={xPos(0) - 34}
                  y={yPos(singleTestPoint.student_score)}
                  width="28"
                  height={Math.max(4, baselineY - yPos(singleTestPoint.student_score))}
                  rx="6"
                  fill={studentStroke}
                >
                  <title>{`${studentFirstName}: ${Math.round(singleTestPoint.student_score)}%`}</title>
                </rect>
              )}
              {singleTestPoint.batch_average !== null && singleTestPoint.batch_average !== undefined && (
                <rect
                  x={xPos(0) + 6}
                  y={yPos(singleTestPoint.batch_average)}
                  width="28"
                  height={Math.max(4, baselineY - yPos(singleTestPoint.batch_average))}
                  rx="6"
                  fill={isDarkMode ? '#33467a' : '#cbd5e1'}
                >
                  <title>{`Batch average: ${Math.round(singleTestPoint.batch_average)}%`}</title>
                </rect>
              )}
              {singleTestPoint.student_score !== null && singleTestPoint.student_score !== undefined && (
                <text x={xPos(0) - 20} y={yPos(singleTestPoint.student_score) - 7} textAnchor="middle" fill={studentStroke} fontSize="11.5" fontWeight="700">
                  {Math.round(singleTestPoint.student_score)}%
                </text>
              )}
              {singleTestPoint.batch_average !== null && singleTestPoint.batch_average !== undefined && (
                <text x={xPos(0) + 20} y={yPos(singleTestPoint.batch_average) - 7} textAnchor="middle" fill={axisText} fontSize="11.5" fontWeight="600">
                  {Math.round(singleTestPoint.batch_average)}%
                </text>
              )}
            </g>
          ) : (
            <>
              {batchCoords.length > 1 && (
                <path d={batchPath} fill="none" stroke={batchStroke} strokeWidth="2" strokeDasharray="5 4" />
              )}
              {batchCoords.map((pt, bIdx) => (
                <circle
                  key={`b-${bIdx}`}
                  cx={pt.x}
                  cy={pt.y}
                  r="2.8"
                  fill={isDarkMode ? '#111a33' : '#ffffff'}
                  stroke={batchStroke}
                  strokeWidth="1.8"
                >
                  <title>{`${pt.label}: Batch ${Math.round(pt.val)}%`}</title>
                </circle>
              ))}

              {studentSegments.map((seg, sIdx) => {
                const d = seg.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ');
                return (
                  <g key={sIdx}>
                    {seg.length > 1 && <path d={d} fill="none" stroke={studentStroke} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
                    {seg.map((pt, pIdx) => (
                      <circle key={pIdx} cx={pt.x} cy={pt.y} r="4" fill={studentStroke} stroke={isDarkMode ? '#111a33' : '#ffffff'} strokeWidth="1.5">
                        <title>{`${pt.label}: ${studentFirstName} ${Math.round(pt.val)}%`}</title>
                      </circle>
                    ))}
                  </g>
                );
              })}

              {lastBatchPt && (
                <text x={lastBatchPt.x + 8} y={lastBatchPt.y + 4} fill={axisText} fontSize="11" fontWeight="600">
                  {Math.round(lastBatchPt.val)}%
                </text>
              )}
              {lastStudentPt && (
                <text
                  x={lastStudentPt.x + 8}
                  y={
                    lastBatchPt && Math.abs(lastStudentPt.y - lastBatchPt.y) < 14
                      ? lastStudentPt.y - 8
                      : lastStudentPt.y + 4
                  }
                  fill={studentStroke}
                  fontSize="11.5"
                  fontWeight="700"
                >
                  {Math.round(lastStudentPt.val)}%
                </text>
              )}
            </>
          )}
        </svg>
      </div>
    </div>
  );
}

export default function StudentAnalyticsTab({
  instId,
  students = [],
  batches = [],
  onSendReminder,
  onToggleBlockStudent,
  onRegenerateCredentials,
  onNavigatePath,
  isDarkMode = true,
  initialData = null,
}) {
  const params = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const toast = useToast();
  const theme = getInstitutionTheme(isDarkMode);

  const studentId = Number(params.studentId || initialData?.student?.id || 0);
  const fromPage = searchParams.get('from');
  const fromBatchId = searchParams.get('batchId');
  const focusTestId = searchParams.get('testId');

  const backTarget =
    fromPage === 'batch' && fromBatchId
      ? `/institution/batches/${fromBatchId}`
      : fromPage === 'analytics'
        ? '/institution/analytics'
        : fromPage === 'rankings'
          ? '/institution/rankings'
          : fromPage === 'overview'
            ? '/institution/dashboard'
            : '/institution/students';
  const backLabel =
    fromPage === 'batch'
      ? 'Back to Batch'
      : fromPage === 'analytics'
        ? 'Back to Analytics'
        : fromPage === 'rankings'
          ? 'Back to Rankings'
          : fromPage === 'overview'
            ? 'Back to Overview'
            : 'Back to Students';

  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(!initialData);
  const [data, setData] = useState(initialData);
  const [error, setError] = useState('');
  const [chapterSearch, setChapterSearch] = useState('');
  const [showPass, setShowPass] = useState(false);

  // Send reminder modal state
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderMessage, setReminderMessage] = useState('');
  const [sendingReminder, setSendingReminder] = useState(false);
  const [msgText, setMsgText] = useState('');

  const go = (path) => {
    if (onNavigatePath) onNavigatePath(path);
    else navigate(path);
  };

  useEffect(() => {
    if (initialData || !instId || !studentId) return;
    let active = true;
    setLoading(true);
    setError('');

    institutionDashboardService
      .studentAnalytics(instId, studentId)
      .then((res) => {
        if (!active) return;
        setData(res);
      })
      .catch((err) => {
        if (!active) return;
        const fallbackStudent = students.find((s) => Number(s.id) === studentId);
        if (fallbackStudent) {
          setData({
            student: {
              ...fallbackStudent,
              stream: fallbackStudent.target_exam || 'NEET',
              last_active_at: fallbackStudent.created_at,
            },
            summary: {
              avg_last_3: Number(fallbackStudent.average_score || 0),
              prev_3_delta: null,
              overall_avg: Number(fallbackStudent.average_score || 0),
              best_score: Number(fallbackStudent.average_score || 0),
              rank_in_batch: 1,
              batch_size: 1,
              institute_rank: 1,
              institute_size: Math.max(1, students.length),
              institute_percentile: 100,
              tests_attempted: Number(fallbackStudent.tests_completed || 0),
              tests_assigned: Number(fallbackStudent.tests_completed || 0),
              missed_tests: 0,
              last_active_at: fallbackStudent.created_at,
              joined_at: fallbackStudent.created_at,
            },
            score_trend: [],
            recommendations: [
              {
                id: 'on-track',
                tone: 'ok',
                title: 'On track',
                description: 'Detailed attempt breakdown will appear after tests are graded.',
              },
            ],
            subject_accuracy: [],
            chapters: { threshold: 60, needs_revision: [], strongest: [], all: [] },
            tests_and_results: { cbt_attempts: [], paper_checking_reports: [] },
            learning_activity: { assigned_ebooks: [], study_plans: [] },
            account_and_messages: { notifications: [] },
          });
        } else {
          setError(err?.response?.data?.message || 'Unable to load student analytics.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [instId, studentId, initialData]);

  const student = data?.student || {};
  const summary = data?.summary || {};
  const scoreTrend = Array.isArray(data?.score_trend) ? data.score_trend : [];
  const recommendations = Array.isArray(data?.recommendations) ? data.recommendations : [];
  const subjectAccuracy = Array.isArray(data?.subject_accuracy) ? data.subject_accuracy : [];
  const chapters = data?.chapters || { threshold: 60, needs_revision: [], strongest: [], all: [] };
  const cbtAttempts = data?.tests_and_results?.cbt_attempts || [];
  const focusedAttempt = focusTestId
    ? cbtAttempts.find((a) => String(a.test_id) === String(focusTestId))
    : null;
  const paperReports = data?.tests_and_results?.paper_checking_reports || [];
  const ebooks = data?.learning_activity?.assigned_ebooks || [];
  const studyPlans = data?.learning_activity?.study_plans || [];
  const notifications = data?.account_and_messages?.notifications || [];

  const filteredChapters = useMemo(() => {
    const q = chapterSearch.trim().toLowerCase();
    const list = Array.isArray(chapters.all) ? chapters.all : [];
    if (!q) return list;
    return list.filter(
      (c) =>
        String(c.chapter || '').toLowerCase().includes(q) ||
        String(c.subject || '').toLowerCase().includes(q)
    );
  }, [chapters.all, chapterSearch]);

  const handleDispatchReminder = async (textToSend) => {
    const msg = String(textToSend || '').trim();
    if (!msg) return;
    setSendingReminder(true);
    try {
      if (onSendReminder) {
        await onSendReminder({
          target_type: 'student',
          target_id: student.id || studentId,
          custom_message: msg,
        });
      } else {
        await institutionDashboardService.sendReminder(instId, {
          target_type: 'student',
          target_id: student.id || studentId,
          custom_message: msg,
        });
        toast.success(`Reminder sent to ${student.name || 'student'}`);
      }
      setReminderOpen(false);
      setReminderMessage('');
      setMsgText('');
      setData((prev) =>
        prev
          ? {
              ...prev,
              account_and_messages: {
                notifications: [
                  { id: Date.now(), title: 'Institution Announcement', body: msg, type: 'announcement', created_at: new Date().toISOString() },
                  ...(prev.account_and_messages?.notifications || []),
                ],
              },
            }
          : prev
      );
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to dispatch reminder');
    } finally {
      setSendingReminder(false);
    }
  };

  if (loading) {
    return (
      <div className="py-24 flex flex-col items-center justify-center gap-3">
        <Spinner className="h-8 w-8 text-[#5b5cf0]" />
        <p className={`text-xs font-semibold ${theme.mutedCls}`}>Loading student performance analytics...</p>
      </div>
    );
  }

  if (error || !student?.id) {
    return (
      <div className={`rounded-2xl border p-8 text-center space-y-3 ${theme.cardCls}`}>
        <AlertCircle className="h-7 w-7 mx-auto text-[#ff7a7a]" />
        <p className="text-sm font-bold">{error || 'Student record not found'}</p>
        <button
          type="button"
          onClick={() => go(fromPage === 'batch' && fromBatchId ? `/institution/batches/${fromBatchId}` : '/institution/students')}
          className={`inline-flex items-center gap-1.5 rounded-[10px] border px-4 py-2 text-xs font-semibold cursor-pointer ${theme.btnOutlineCls}`}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{fromPage === 'batch' ? 'Back to Batch' : 'Back to Students'}</span>
        </button>
      </div>
    );
  }

  const studentFirstName = String(student.name || 'Student').split(/\s+/)[0];
  const resolvedBatchId = student.batch_id || fromBatchId || batches.find((b) => (b.batch_name || b.name) === student.batch_name)?.id;
  const trendHeadline =
    summary.prev_3_delta === null || summary.prev_3_delta === undefined
      ? 'Score trend against the batch'
      : summary.prev_3_delta >= 3
        ? 'Scores are rising against the batch'
        : summary.prev_3_delta <= -3
          ? 'Scores are declining against the batch'
          : 'Scores are steady against the batch';

  const deltaLabel =
    summary.prev_3_delta !== null && summary.prev_3_delta !== undefined
      ? `${summary.prev_3_delta > 0 ? '+' : ''}${summary.prev_3_delta} pts vs the 3 before`
      : summary.tests_attempted > 0
        ? `${summary.overall_avg ?? 0}% overall across ${summary.tests_attempted} test(s)`
        : 'No test attempts yet';

  const SUB_TABS = [
    { id: 'overview', label: 'Overview' },
    { id: 'tests', label: 'Tests and results' },
    { id: 'subjects', label: 'Subjects and chapters' },
    { id: 'activity', label: 'Learning activity' },
    { id: 'account', label: 'Account and messages' },
  ];

  return (
    <div className="space-y-4">
      {/* Back Breadcrumb */}
      <div>
        <button
          type="button"
          onClick={() => go(backTarget)}
          className={`inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition ${theme.mutedCls} hover:text-[#5b5cf0]`}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{backLabel}</span>
        </button>
      </div>

      {/* Student Profile Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="h-12 w-12 rounded-full bg-[#0f9e86] text-white font-extrabold text-base flex items-center justify-center shrink-0 shadow-sm">
            {getInitials(student.name)}
          </div>
          <div className="min-w-0">
            <h2 className={`text-xl sm:text-2xl font-extrabold tracking-tight truncate ${theme.titleCls}`}>
              {student.name}
            </h2>
            <div className={`flex flex-wrap items-center gap-2 text-xs mt-0.5 ${theme.mutedCls}`}>
              <span className="font-mono font-semibold">{student.roll_number || `ID-${student.id}`}</span>
              <span>·</span>
              <span>{student.batch_name || 'General Batch'}</span>
              <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${getStreamTagClasses(student.stream, isDarkMode)}`}>
                {normalizeStreamLabel(student.stream)}
              </span>
              <span>{student.class_level || 'Class 12'}</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  student.is_blocked
                    ? isDarkMode ? 'bg-[rgba(255,122,122,0.12)] text-[#ff7a7a]' : 'bg-[rgba(201,56,56,0.08)] text-[#c93838]'
                    : isDarkMode ? 'bg-[#16213f] text-[#3ddc97]' : 'bg-[#eef1f9] text-[#13865a]'
                }`}
              >
                {student.is_blocked ? 'Blocked' : 'Active'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {resolvedBatchId && (
            <button
              type="button"
              onClick={() => go(`/institution/batches/${resolvedBatchId}`)}
              className={`px-3.5 py-2 rounded-[10px] border text-xs font-semibold transition cursor-pointer ${theme.btnOutlineCls}`}
            >
              Open batch
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setReminderMessage(`Hi ${studentFirstName}, please review your recent test analysis and practice weak chapters before the upcoming test.`);
              setReminderOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] text-xs font-semibold text-white transition cursor-pointer shadow-xs"
          >
            <Bell className="h-3.5 w-3.5" />
            <span>Send reminder</span>
          </button>
        </div>
      </div>

      {/* Horizontal Navigation Sub-Tabs */}
      <div className={`flex items-center gap-1 border-b overflow-x-auto ${theme.lineCls}`}>
        {SUB_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2.5 text-xs sm:text-sm font-semibold whitespace-nowrap border-b-2 transition cursor-pointer ${
                active
                  ? `border-[#5b5cf0] ${theme.titleCls}`
                  : `border-transparent ${theme.mutedCls} hover:opacity-90`
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          {focusedAttempt && (
            <div className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${theme.panel2Cls}`}>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#5b5cf0]">Selected Test Result</p>
                <p className={`text-sm font-extrabold mt-0.5 ${theme.titleCls}`}>{focusedAttempt.test_name}</p>
                <p className={`text-xs mt-0.5 ${theme.mutedCls}`}>
                  Score: <strong>{Number(focusedAttempt.score || 0)} / {Number(focusedAttempt.max_marks || 0)}</strong>
                  {' · '}
                  <strong style={{ color: getScoreColor(focusedAttempt.percentage, isDarkMode) }}>
                    {Math.round(Number(focusedAttempt.percentage || 0))}%
                  </strong>
                  {' · '}Submitted {formatShortDate(focusedAttempt.submitted_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('tests')}
                className={`px-3 py-1.5 rounded-[10px] border text-xs font-semibold cursor-pointer ${theme.btnOutlineCls}`}
              >
                View all test attempts
              </button>
            </div>
          )}
          {/* 4 KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className={`rounded-2xl border p-4 ${theme.cardCls}`}>
              <p className={`text-xs font-medium ${theme.mutedCls}`}>Average, last 3 tests</p>
              <p className={`text-2xl font-extrabold mt-1 tabular-nums ${theme.titleCls}`}>
                {Math.round(Number(summary.avg_last_3 || 0))}%
              </p>
              <p className={`text-[11.5px] mt-1 ${
                summary.prev_3_delta > 0
                  ? 'text-[#3ddc97]'
                  : summary.prev_3_delta < 0
                    ? 'text-[#ff7a7a]'
                    : theme.faintCls
              }`}>
                {deltaLabel}
              </p>
            </div>

            <div className={`rounded-2xl border p-4 ${theme.cardCls}`}>
              <p className={`text-xs font-medium ${theme.mutedCls}`}>Rank in batch</p>
              <p className={`text-2xl font-extrabold mt-1 tabular-nums ${theme.titleCls}`}>
                #{summary.rank_in_batch || 1}{' '}
                <span className={`text-sm font-semibold ${theme.mutedCls}`}>of {summary.batch_size || 1}</span>
              </p>
              <p className={`text-[11.5px] mt-1 ${theme.faintCls}`}>
                Institute percentile {summary.institute_percentile ?? 100}
              </p>
            </div>

            <div className={`rounded-2xl border p-4 ${theme.cardCls}`}>
              <p className={`text-xs font-medium ${theme.mutedCls}`}>Tests attempted</p>
              <p className={`text-2xl font-extrabold mt-1 tabular-nums ${theme.titleCls}`}>
                {summary.tests_attempted || 0}/{summary.tests_assigned || 0}
              </p>
              <p className={`text-[11.5px] mt-1 ${theme.faintCls}`}>
                {summary.missed_tests || 0} missed · test attempts only
              </p>
            </div>

            <div className={`rounded-2xl border p-4 ${theme.cardCls}`}>
              <p className={`text-xs font-medium ${theme.mutedCls}`}>Last active</p>
              <p className={`text-2xl font-extrabold mt-1 ${theme.titleCls}`}>
                {formatRelativeDate(summary.last_active_at)}
              </p>
              <p className={`text-[11.5px] mt-1 ${theme.faintCls}`}>
                Joined {formatShortDate(summary.joined_at)}
              </p>
            </div>
          </div>

          {/* Scores Trend vs Batch + What To Do Next */}
          <div className="grid grid-cols-1 xl:grid-cols-[1.65fr_1fr] gap-4">
            <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
              <h3 className={`text-base font-bold tracking-tight ${theme.titleCls}`}>{trendHeadline}</h3>
              <p className={`text-xs mt-1 mb-3 ${theme.mutedCls}`}>
                Score as % of maximum marks in each test. Gaps are missed tests.
              </p>
              <StudentVsBatchTrendChart
                points={scoreTrend}
                studentFirstName={studentFirstName}
                isDarkMode={isDarkMode}
              />
            </section>

            <section className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 ${theme.cardCls}`}>
              <div className="space-y-3">
                <div>
                  <h3 className={`text-base font-bold tracking-tight ${theme.titleCls}`}>What to do next</h3>
                  <p className={`text-xs mt-0.5 ${theme.mutedCls}`}>Suggested from the rules on this page.</p>
                </div>

                <div className="space-y-2.5">
                  {recommendations.map((rec) => (
                    <div key={rec.id} className={`rounded-xl border p-3.5 ${theme.panel2Cls}`}>
                      <p className={`text-xs font-bold ${
                        rec.tone === 'warning'
                          ? 'text-[#ff7a7a]'
                          : rec.tone === 'ok'
                            ? 'text-[#3ddc97]'
                            : theme.titleCls
                      }`}>
                        {rec.title}
                      </p>
                      <p className={`text-xs mt-1 leading-relaxed ${theme.mutedCls}`}>
                        {rec.description}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setReminderMessage(`Hi ${studentFirstName}, please complete your pending revision and upcoming mock test.`);
                    setReminderOpen(true);
                  }}
                  className="px-3.5 py-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] text-xs font-semibold text-white transition cursor-pointer"
                >
                  Send reminder
                </button>
                <button
                  type="button"
                  onClick={() => go('/institution/test-series')}
                  className={`px-3.5 py-2 rounded-[10px] border text-xs font-semibold transition cursor-pointer ${theme.btnOutlineCls}`}
                >
                  Assign chapter test
                </button>
              </div>
            </section>
          </div>

          {/* Subject Accuracy + Chapters Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
              <h3 className={`text-base font-bold tracking-tight ${theme.titleCls}`}>Subject accuracy</h3>
              <p className={`text-xs mt-1 mb-4 ${theme.mutedCls}`}>
                Last 3 tests. The tick marks the batch average.
              </p>

              {subjectAccuracy.length > 0 ? (
                <div className="space-y-3.5">
                  {subjectAccuracy.map((subj) => {
                    const acc = Math.max(0, Math.min(100, Number(subj.student_accuracy || 0)));
                    const batchAvg = subj.batch_average !== null && subj.batch_average !== undefined
                      ? Math.max(0, Math.min(100, Number(subj.batch_average)))
                      : null;
                    return (
                      <div key={subj.subject} className="space-y-1">
                        <div className="grid grid-cols-[105px_minmax(0,1fr)_50px] items-center gap-3 text-sm">
                          <span className="font-medium truncate">{subj.subject}</span>
                          <div className={`h-2.5 rounded-full relative ${theme.trackBgCls}`}>
                            <div
                              className="h-full rounded-full transition-all"
                              style={{ width: `${Math.max(3, acc)}%`, backgroundColor: getScoreColor(acc, isDarkMode) }}
                            />
                            {batchAvg !== null && (
                              <span
                                title={`Batch average: ${Math.round(batchAvg)}%`}
                                className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[3px] h-4 rounded-full z-10 ${isDarkMode ? 'bg-white ring-1 ring-[#111a33]' : 'bg-slate-900 ring-1 ring-white'}`}
                                style={{ left: `${Math.min(98.5, Math.max(1.5, batchAvg))}%` }}
                              />
                            )}
                          </div>
                          <span className="text-right font-semibold tabular-nums">{Math.round(acc)}%</span>
                        </div>
                        {batchAvg !== null && (
                          <div className={`text-[11px] flex justify-end ${theme.faintCls}`}>
                            <span>Batch average: {Math.round(batchAvg)}%</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className={`py-8 text-center rounded-xl border border-dashed ${theme.lineCls}`}>
                  <p className={`text-xs font-semibold ${theme.mutedCls}`}>No subject-level attempts recorded yet</p>
                </div>
              )}
            </section>

            <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
              <h3 className={`text-base font-bold tracking-tight ${theme.titleCls}`}>Chapters</h3>
              <p className={`text-xs mt-1 mb-4 ${theme.mutedCls}`}>
                Below 60% accuracy is weak; 60% or more is strong (same thresholds as the student portal).
              </p>

              {(chapters.needs_revision?.length > 0 || chapters.strongest?.length > 0) ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <p className={`text-xs font-semibold mb-2 ${theme.faintCls}`}>Needs revision</p>
                    {chapters.needs_revision?.length > 0 ? (
                      <div className={`divide-y ${theme.lineCls}`}>
                        {chapters.needs_revision.map((c) => (
                          <div key={`${c.subject}-${c.chapter}`} className="py-2 flex items-center justify-between gap-2 text-xs">
                            <span className="truncate font-medium">{c.chapter}</span>
                            <span className="font-bold tabular-nums text-[#ff7a7a] shrink-0">{Math.round(c.accuracy)}%</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className={`text-xs py-2 ${theme.faintCls}`}>No chapters below 60% right now.</p>
                    )}
                  </div>

                  <div>
                    <p className={`text-xs font-semibold mb-2 ${theme.faintCls}`}>Strongest</p>
                    {chapters.strongest?.length > 0 ? (
                      <div className={`divide-y ${theme.lineCls}`}>
                        {chapters.strongest.map((c) => (
                          <div key={`${c.subject}-${c.chapter}`} className="py-2 flex items-center justify-between gap-2 text-xs">
                            <span className="truncate font-medium">{c.chapter}</span>
                            <span
                              className="font-bold tabular-nums shrink-0"
                              style={{ color: getScoreColor(c.accuracy, isDarkMode) }}
                            >
                              {Math.round(c.accuracy)}%
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className={`text-xs py-2 ${theme.faintCls}`}>Complete chapter-tagged tests to populate.</p>
                    )}
                  </div>
                </div>
              ) : (
                <div className={`py-8 text-center rounded-xl border border-dashed ${theme.lineCls}`}>
                  <p className={`text-xs font-semibold ${theme.mutedCls}`}>No chapter breakdown yet</p>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: TESTS AND RESULTS */}
      {activeTab === 'tests' && (
        <div className="space-y-4">
          <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
            <h3 className={`text-base font-bold tracking-tight mb-3 ${theme.titleCls}`}>
              CBT Mock Tests &amp; Assessments ({cbtAttempts.length})
            </h3>
            {cbtAttempts.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className={`border-b ${theme.lineCls}`}>
                      <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Test Name</th>
                      <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Submitted</th>
                      <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Marks</th>
                      <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Percentage</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${theme.lineCls}`}>
                    {cbtAttempts.map((a) => (
                      <tr key={`${a.test_id}-${a.attempt_id}`} className={theme.rowHoverCls}>
                        <td className="py-2.5 px-2 font-semibold">{a.test_name}</td>
                        <td className={`py-2.5 px-2 text-xs ${theme.mutedCls}`}>{formatShortDate(a.submitted_at)}</td>
                        <td className="py-2.5 px-2 text-right tabular-nums text-xs">
                          {Number(a.score || 0)} / {Number(a.max_marks || 0)}
                        </td>
                        <td className="py-2.5 px-2 text-right tabular-nums font-bold" style={{ color: getScoreColor(a.percentage, isDarkMode) }}>
                          {Math.round(Number(a.percentage || 0))}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className={`text-xs py-6 text-center ${theme.mutedCls}`}>No CBT test attempts completed yet.</p>
            )}
          </section>

          <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className={`text-base font-bold tracking-tight flex items-center gap-2 ${theme.titleCls}`}>
                <FileCheck className="h-4 w-4 text-[#5b5cf0]" />
                <span>Handwritten Paper Checking Results ({paperReports.length})</span>
              </h3>
              <button
                type="button"
                onClick={() => go('/institution/paper-checking')}
                className={`px-3 py-1.5 rounded-[10px] border text-xs font-semibold cursor-pointer ${theme.btnOutlineCls}`}
              >
                Open Paper Checking
              </button>
            </div>
            {paperReports.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {paperReports.map((p) => {
                  const pct = Number(p.summary_metrics?.percentage ?? p.report_payload?.metrics?.score_percentage ?? 0);
                  const awarded = p.summary_metrics?.awarded_marks ?? p.report_payload?.metrics?.marks_earned ?? 0;
                  const maxM = p.summary_metrics?.max_marks ?? p.report_payload?.metrics?.maximum_marks ?? 0;
                  return (
                    <div key={p.id} className={`rounded-xl border p-4 space-y-2 ${theme.panel2Cls}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm truncate">{p.paper_title}</span>
                        <span className="text-[10.5px] font-bold uppercase px-2 py-0.5 rounded-full bg-[#5b5cf0]/15 text-[#5b5cf0]">
                          {p.report_status || p.status}
                        </span>
                      </div>
                      <p className={`text-xs ${theme.mutedCls}`}>
                        {p.exam_name} · {p.subject} · {formatShortDate(p.created_at)}
                      </p>
                      <p className="text-sm font-extrabold" style={{ color: getScoreColor(pct, isDarkMode) }}>
                        Score: {awarded} / {maxM} ({Math.round(pct)}%)
                      </p>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className={`text-xs py-6 text-center ${theme.mutedCls}`}>No handwritten checking jobs linked to this student yet.</p>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: SUBJECTS AND CHAPTERS */}
      {activeTab === 'subjects' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            {subjectAccuracy.map((s) => (
              <div key={s.subject} className={`rounded-2xl border p-4 space-y-2 ${theme.cardCls}`}>
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-sm">{s.subject}</h3>
                  <span className="text-base font-extrabold tabular-nums" style={{ color: getScoreColor(s.overall_accuracy, isDarkMode) }}>
                    {Math.round(s.overall_accuracy)}%
                  </span>
                </div>
                <p className={`text-xs ${theme.mutedCls}`}>
                  {s.correct_count}/{s.attempted_count} correct ({s.total_questions} total questions)
                </p>
                {s.batch_average !== null && (
                  <p className={`text-[11px] ${theme.faintCls}`}>Batch average: {Math.round(s.batch_average)}%</p>
                )}
              </div>
            ))}
          </div>

          <section className={`rounded-2xl border p-5 space-y-3 ${theme.cardCls}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className={`text-base font-bold ${theme.titleCls}`}>All Chapters ({filteredChapters.length})</h3>
                <p className={`text-xs ${theme.mutedCls}`}>60% accuracy threshold separates weak chapters from strong chapters.</p>
              </div>
              <input
                type="text"
                placeholder="Filter chapters or subjects..."
                aria-label="Filter chapters or subjects"
                value={chapterSearch}
                onChange={(e) => setChapterSearch(e.target.value)}
                className={`rounded-[10px] border px-3 py-1.5 text-xs outline-none ${
                  isDarkMode ? 'border-[#22305a] bg-[#060D1A] text-white' : 'border-[#dfe4f1] bg-white text-slate-900'
                }`}
              />
            </div>

            {filteredChapters.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className={`border-b ${theme.lineCls}`}>
                      <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Chapter</th>
                      <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Subject</th>
                      <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Attempted</th>
                      <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Correct</th>
                      <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Accuracy</th>
                      <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Status</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${theme.lineCls}`}>
                    {filteredChapters.map((c) => (
                      <tr key={`${c.subject}-${c.chapter}`} className={theme.rowHoverCls}>
                        <td className="py-2.5 px-2 font-semibold">{c.chapter}</td>
                        <td className={`py-2.5 px-2 text-xs ${theme.mutedCls}`}>{c.subject}</td>
                        <td className="py-2.5 px-2 text-right tabular-nums text-xs">{c.attempted_count}/{c.total_questions}</td>
                        <td className="py-2.5 px-2 text-right tabular-nums text-xs">{c.correct_count}</td>
                        <td className="py-2.5 px-2 text-right tabular-nums font-bold" style={{ color: getScoreColor(c.accuracy, isDarkMode) }}>
                          {Math.round(c.accuracy)}%
                        </td>
                        <td className="py-2.5 px-2 text-right">
                          <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                            c.accuracy < 60 ? 'bg-[#ff7a7a]/15 text-[#ff7a7a]' : 'bg-[#3ddc97]/15 text-[#3ddc97]'
                          }`}>
                            {c.accuracy < 60 ? 'Needs revision' : 'Strong'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className={`text-xs py-6 text-center ${theme.mutedCls}`}>No matching chapter performance data yet.</p>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: LEARNING ACTIVITY */}
      {activeTab === 'activity' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className={`rounded-2xl border p-5 space-y-3 ${theme.cardCls}`}>
            <h3 className={`text-base font-bold flex items-center gap-2 ${theme.titleCls}`}>
              <BookOpen className="h-4 w-4 text-[#5b5cf0]" />
              <span>Assigned eBooks ({ebooks.length})</span>
            </h3>
            {ebooks.length > 0 ? (
              <div className={`divide-y ${theme.lineCls}`}>
                {ebooks.map((eb) => (
                  <div key={eb.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{eb.title}</p>
                      <p className={theme.mutedCls}>{eb.subject || eb.category || 'Study Material'}</p>
                    </div>
                    <span className={`shrink-0 ${theme.faintCls}`}>{formatShortDate(eb.assigned_at)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className={`text-xs py-6 text-center ${theme.mutedCls}`}>No eBooks assigned yet.</p>
            )}
          </section>

          <section className={`rounded-2xl border p-5 space-y-3 ${theme.cardCls}`}>
            <h3 className={`text-base font-bold flex items-center gap-2 ${theme.titleCls}`}>
              <Award className="h-4 w-4 text-[#3ddc97]" />
              <span>Teacher Guidance &amp; Study Plans ({studyPlans.length})</span>
            </h3>
            {studyPlans.length > 0 ? (
              <div className="space-y-3">
                {studyPlans.map((sp) => (
                  <div key={sp.job_id} className={`rounded-xl border p-3.5 space-y-1.5 text-xs ${theme.panel2Cls}`}>
                    <p className="font-bold">{sp.paper_title} ({sp.subject})</p>
                    {sp.teacher_guidance?.overall_remarks && (
                      <p className={theme.mutedCls}>{sp.teacher_guidance.overall_remarks}</p>
                    )}
                    {Array.isArray(sp.teacher_guidance?.study_plan) && sp.teacher_guidance.study_plan.map((item, idx) => (
                      <p key={idx} className={theme.mutedCls}>• <strong>{item.focus}:</strong> {item.action}</p>
                    ))}
                  </div>
                ))}
              </div>
            ) : (
              <p className={`text-xs py-6 text-center ${theme.mutedCls}`}>No custom teacher study plans added yet.</p>
            )}
          </section>
        </div>
      )}

      {/* TAB 5: ACCOUNT AND MESSAGES */}
      {activeTab === 'account' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className={`rounded-2xl border p-5 space-y-4 ${theme.cardCls}`}>
            <h3 className={`text-base font-bold ${theme.titleCls}`}>Account &amp; Credentials</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className={`rounded-xl border p-3 ${theme.panel2Cls}`}>
                <span className={`block text-[10px] uppercase font-bold ${theme.faintCls}`}>Email</span>
                <span className="font-semibold break-all">{student.email}</span>
              </div>
              <div className={`rounded-xl border p-3 ${theme.panel2Cls}`}>
                <span className={`block text-[10px] uppercase font-bold ${theme.faintCls}`}>Phone</span>
                <span className="font-semibold font-mono">{student.mobile || 'N/A'}</span>
              </div>
              <div className={`rounded-xl border p-3 ${theme.panel2Cls}`}>
                <span className={`block text-[10px] uppercase font-bold ${theme.faintCls}`}>Roll Number</span>
                <span className="font-semibold font-mono">{student.roll_number || 'N/A'}</span>
              </div>
              <div className={`rounded-xl border p-3 ${theme.panel2Cls}`}>
                <span className={`block text-[10px] uppercase font-bold ${theme.faintCls}`}>Portal Password</span>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <span className="font-mono font-bold text-[#3ddc97]">
                    {student.raw_password ? (showPass ? student.raw_password : '••••••••') : 'Not stored'}
                  </span>
                  {student.raw_password && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={showPass ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPass((v) => !v)}
                        className="p-1 rounded hover:bg-white/10 cursor-pointer"
                      >
                        {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        aria-label="Copy password"
                        onClick={() => {
                          navigator.clipboard?.writeText(student.raw_password);
                          toast.success('Password copied');
                        }}
                        className="p-1 rounded hover:bg-white/10 cursor-pointer"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {onRegenerateCredentials && (
                <button
                  type="button"
                  onClick={() => onRegenerateCredentials(student.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] border text-xs font-semibold cursor-pointer ${theme.btnOutlineCls}`}
                >
                  <Key className="h-3.5 w-3.5" />
                  <span>Reset Password</span>
                </button>
              )}
              {onToggleBlockStudent && (
                <button
                  type="button"
                  onClick={async () => {
                    await onToggleBlockStudent(student.id, !student.is_blocked);
                    setData((prev) =>
                      prev ? { ...prev, student: { ...prev.student, is_blocked: !prev.student.is_blocked } } : prev
                    );
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] border text-xs font-semibold cursor-pointer ${
                    student.is_blocked ? 'border-[#3ddc97]/40 text-[#3ddc97]' : 'border-[#ff7a7a]/40 text-[#ff7a7a]'
                  }`}
                >
                  {student.is_blocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                  <span>{student.is_blocked ? 'Unblock Student' : 'Block Student'}</span>
                </button>
              )}
            </div>
          </section>

          <section className={`rounded-2xl border p-5 space-y-3 ${theme.cardCls}`}>
            <h3 className={`text-base font-bold ${theme.titleCls}`}>Direct Messages &amp; Reminders</h3>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder={`Write a reminder or note for ${studentFirstName}...`}
                aria-label="Direct reminder message"
                value={msgText}
                onChange={(e) => setMsgText(e.target.value)}
                className={`flex-1 rounded-[10px] border px-3 py-2 text-xs outline-none ${
                  isDarkMode ? 'border-[#22305a] bg-[#060D1A] text-white' : 'border-[#dfe4f1] bg-white text-slate-900'
                }`}
              />
              <button
                type="button"
                disabled={!msgText.trim() || sendingReminder}
                onClick={() => handleDispatchReminder(msgText)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send</span>
              </button>
            </div>

            {notifications.length > 0 ? (
              <div className={`divide-y max-h-60 overflow-y-auto ${theme.lineCls}`}>
                {notifications.map((n) => (
                  <div key={n.id} className="py-2.5 text-xs space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">{n.title || 'Reminder'}</span>
                      <span className={theme.faintCls}>{formatShortDate(n.created_at)}</span>
                    </div>
                    <p className={theme.mutedCls}>{n.body}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className={`text-xs py-4 text-center ${theme.mutedCls}`}>No messages sent to this student yet.</p>
            )}
          </section>
        </div>
      )}

      {/* Reminder Modal */}
      {reminderOpen && (
        <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className={`w-full max-w-md rounded-2xl border p-5 space-y-4 shadow-2xl ${theme.cardCls}`}>
            <h3 className={`text-base font-bold ${theme.titleCls}`}>Send reminder to {student.name}</h3>
            <textarea
              rows={4}
              aria-label="Reminder message"
              value={reminderMessage}
              onChange={(e) => setReminderMessage(e.target.value)}
              className={`w-full rounded-[10px] border p-3 text-xs outline-none ${
                isDarkMode ? 'border-[#22305a] bg-[#060D1A] text-white' : 'border-[#dfe4f1] bg-white text-slate-900'
              }`}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReminderOpen(false)}
                className={`px-3.5 py-2 rounded-[10px] border text-xs font-semibold cursor-pointer ${theme.btnOutlineCls}`}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!reminderMessage.trim() || sendingReminder}
                onClick={() => handleDispatchReminder(reminderMessage)}
                className="px-4 py-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
              >
                {sendingReminder ? 'Sending...' : 'Send reminder'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
