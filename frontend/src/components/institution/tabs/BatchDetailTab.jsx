import { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Users,
  Plus,
  Search,
  BookOpen,
  TrendingUp,
  Award,
  Trash2,
  AlertCircle,
  X,
  Edit,
} from 'lucide-react';
import { institutionDashboardService } from '../../../lib/services.js';
import { useToast } from '../../../context/ToastContext.jsx';
import { Spinner } from '../../ui.jsx';
import {
  DRONA_BATCHES,
  DRONA_STUDENTS,
  DRONA_TESTS,
  isDronaDemoInstitution,
} from '../../../data/dronaAcademyDemoData.js';
import {
  AVATAR_COLORS,
  getInstitutionTheme,
  normalizeStreamLabel,
  getStreamTagClasses,
  getScoreColor,
  formatDelta,
  getInitials,
} from '../institutionTheme.js';

function ScoreMeter({ value, isDarkMode, className = 'w-[70px] h-1.5' }) {
  const num = Math.max(0, Math.min(100, Number(value || 0)));
  const trackCls = isDarkMode ? 'bg-[#22305a]' : 'bg-[#dfe4f1]';
  return (
    <span className={`inline-block rounded-full align-middle mr-2 overflow-hidden ${trackCls} ${className}`}>
      <span
        className="block h-full rounded-full"
        style={{
          width: `${Math.max(3, num)}%`,
          backgroundColor: getScoreColor(num, isDarkMode),
        }}
      />
    </span>
  );
}

function getStreamStrokeColor(stream, isDarkMode) {
  if (stream === 'NEET') return isDarkMode ? '#2fd4b5' : '#0f9e86';
  if (stream === 'JEE') return isDarkMode ? '#f6b54a' : '#b8740a';
  return isDarkMode ? '#5b5cf0' : '#4b4ce0';
}

function BatchTrendChart({ trend = [], stream, isDarkMode }) {
  const points = Array.isArray(trend) ? trend : [];
  if (points.length === 0) {
    const theme = getInstitutionTheme(isDarkMode);
    return (
      <div className={`h-[220px] flex flex-col items-center justify-center rounded-xl border border-dashed text-center px-4 ${theme.lineCls}`}>
        <TrendingUp className={`h-6 w-6 mb-2 opacity-60 ${theme.faintCls}`} />
        <p className={`text-sm font-semibold ${theme.mutedCls}`}>No test trend yet</p>
        <p className={`text-xs mt-1 ${theme.faintCls}`}>
          Average score per test plots here once students submit tests in this batch.
        </p>
      </div>
    );
  }

  const width = 620;
  const height = 225;
  const margin = { l: 38, r: 58, t: 16, b: 28 };
  const strokeColor = getStreamStrokeColor(stream, isDarkMode);
  const gridStroke = isDarkMode ? '#22305a' : '#dfe4f1';
  const axisText = isDarkMode ? '#a3aecb' : '#4f5a7a';

  const vals = points.map((p) => Number(p.avg_score || 0));
  const lo = Math.max(0, Math.floor((Math.min(...vals) - 10) / 10) * 10);
  const hi = Math.min(100, Math.max(lo + 20, Math.ceil((Math.max(...vals) + 10) / 10) * 10));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(lo + (hi - lo) * f));

  const n = points.length;
  const xPos = (i) => (n === 1 ? (width - margin.l - margin.r) / 2 + margin.l : margin.l + (i * (width - margin.l - margin.r)) / (n - 1));
  const yPos = (v) => margin.t + ((hi - v) / (hi - lo || 1)) * (height - margin.t - margin.b);

  const coords = points.map((p, i) => ({
    x: xPos(i),
    y: yPos(Number(p.avg_score || 0)),
    val: Math.round(Number(p.avg_score || 0)),
    label: p.test_date
      ? new Date(p.test_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
      : String(p.test_name || '').slice(0, 10),
  }));

  const linePath = coords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    coords.length > 1
      ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)} ${yPos(lo).toFixed(1)} L${coords[0].x.toFixed(1)} ${yPos(lo).toFixed(1)} Z`
      : '';
  const last = coords[coords.length - 1];

  return (
    <div className="w-full h-[225px]">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-full overflow-visible" role="img" aria-label="Batch average per test">
        {ticks.map((t, idx) => (
          <g key={idx}>
            <line x1={margin.l} x2={width - margin.r} y1={yPos(t)} y2={yPos(t)} stroke={gridStroke} />
            <text x={margin.l - 8} y={yPos(t) + 4} textAnchor="end" fill={axisText} fontSize="11.5">
              {t}%
            </text>
          </g>
        ))}

        {coords.map((p, idx) => (
          <text key={idx} x={p.x} y={height - 8} textAnchor="middle" fill={axisText} fontSize="11">
            {p.label}
          </text>
        ))}

        {areaPath && <path d={areaPath} fill={strokeColor} opacity="0.14" />}
        {coords.length > 1 && <path d={linePath} fill="none" stroke={strokeColor} strokeWidth="2.5" strokeLinejoin="round" />}
        {coords.map((p, idx) => (
          <circle key={idx} cx={p.x} cy={p.y} r="3.5" fill={strokeColor} />
        ))}
        {last && (
          <text x={last.x + 10} y={last.y + 4} fill={strokeColor} fontSize="12" fontWeight="600">
            {last.val}%
          </text>
        )}
      </svg>
    </div>
  );
}

export default function BatchDetailTab({
  institution = null,
  instId,
  batches = [],
  masterStudents = [],
  allAvailableTests = [],
  onUpdateBatch,
  onUnassignTest,
  isDarkMode = true,
}) {
  const isDronaDemo = isDronaDemoInstitution(institution, instId);
  const { batchId } = useParams();
  const navigate = useNavigate();
  const toast = useToast();

  const initialBatch = useMemo(() => {
    const list = Array.isArray(batches) ? batches : [];
    const fromProp = list.find((b) => String(b.id) === String(batchId));
    if (fromProp) return fromProp;
    if (isDronaDemo) {
      return DRONA_BATCHES.find((b) => String(b.id) === String(batchId)) || DRONA_BATCHES[0];
    }
    return null;
  }, [batches, batchId, isDronaDemo]);

  const [activeTab, setActiveTab] = useState('students');
  const [loading, setLoading] = useState(!initialBatch);
  const [batch, setBatch] = useState(initialBatch);
  const [batchStudents, setBatchStudents] = useState([]);
  const [batchTests, setBatchTests] = useState([]);
  const [batchAssignedSeries, setBatchAssignedSeries] = useState([]);
  const [unassigningKey, setUnassigningKey] = useState(null);
  const [performance, setPerformance] = useState(null);
  const [search, setSearch] = useState('');

  // Modals state
  const [showAddStudentsModal, setShowAddStudentsModal] = useState(false);
  const [showAssignTestModal, setShowAssignTestModal] = useState(false);
  const [showEditBatchModal, setShowEditBatchModal] = useState(false);

  // Edit batch form
  const [editForm, setEditForm] = useState({
    batch_name: '',
    academic_year: '2026-2027',
    class_level: 'Class 12',
    target_exam: 'NEET UG',
    faculty_name: '',
    max_capacity: 50,
    status: 'active',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // Add Students modal states
  const [selectedStudentIds, setSelectedStudentIds] = useState([]);
  const [modalSearch, setModalSearch] = useState('');
  const [modalExamFilter, setModalExamFilter] = useState('All');
  const [modalAssignmentFilter, setModalAssignmentFilter] = useState('Unassigned');
  const [submittingAdd, setSubmittingAdd] = useState(false);
  const [addError, setAddError] = useState('');

  // Assign test modal states
  const [selectedTestId, setSelectedTestId] = useState('');
  const [submittingAssignTest, setSubmittingAssignTest] = useState(false);

  // Remove confirmation modal state
  const [confirmRemoveStudent, setConfirmRemoveStudent] = useState(null);

  useEffect(() => {
    if (batchId && instId) {
      loadBatchData();
    }
  }, [batchId, instId]);

  const loadBatchData = async () => {
    setLoading(true);
    try {
      const [detailRes, studentsRes, testsRes, perfRes] = await Promise.all([
        institutionDashboardService.batchDetail(instId, batchId).catch(() => null),
        institutionDashboardService.batchStudents(instId, batchId).catch(() => null),
        institutionDashboardService.batchTestSeries(instId, batchId).catch(() => null),
        institutionDashboardService.batchPerformance(instId, batchId).catch(() => null),
      ]);

      const foundBatch = isDronaDemo
        ? DRONA_BATCHES.find((b) => String(b.id) === String(batchId)) || DRONA_BATCHES[0]
        : null;

      if (detailRes?.batch) {
        setBatch(detailRes.batch);
      } else {
        setBatch(foundBatch);
      }

      if (Array.isArray(studentsRes?.students)) {
        setBatchStudents(studentsRes.students);
      } else {
        const pool = masterStudents.length > 0 ? masterStudents : isDronaDemo ? DRONA_STUDENTS : [];
        const targetStudents = pool.filter(
          (s) =>
            String(s.batch_id) === String(batchId) ||
            (batchId === '101' && String(s.batch_name).includes('Achievers')) ||
            (batchId === '102' && String(s.batch_name).includes('Super 30'))
        );
        setBatchStudents(isDronaDemo ? (targetStudents.length > 0 ? targetStudents : pool.slice(0, 10)) : targetStudents);
      }

      if (testsRes?.tests && (testsRes.tests.length > 0 || !isDronaDemo)) {
        setBatchTests(testsRes.tests);
      } else {
        setBatchTests(allAvailableTests.length > 0 ? allAvailableTests : isDronaDemo ? DRONA_TESTS : []);
      }
      setBatchAssignedSeries(Array.isArray(testsRes?.assigned_series) ? testsRes.assigned_series : []);

      if (perfRes?.performance) {
        setPerformance(perfRes.performance);
      } else {
        setPerformance({
          avg_score: foundBatch?.average_score || 0,
          average_score: foundBatch?.average_score || 0,
          highest_score: foundBatch?.highest_score || 0,
          total_students: foundBatch?.student_count || 0,
          active_students: foundBatch?.active_students || 0,
          participation_rate: foundBatch?.student_count ? 100 : 0,
          test_trend: [],
          subject_performance: [],
          students: [],
        });
      }
    } catch (_) {
      if (isDronaDemo) {
        const foundBatch = DRONA_BATCHES.find((b) => String(b.id) === String(batchId)) || DRONA_BATCHES[0];
        setBatch(foundBatch);
        setBatchStudents(DRONA_STUDENTS.filter((s) => String(s.batch_id) === String(batchId)));
        setBatchTests(DRONA_TESTS);
      }
    } finally {
      setLoading(false);
    }
  };

  const filteredBatchStudents = useMemo(() => {
    return batchStudents.filter(
      (st) =>
        (st.name || '').toLowerCase().includes(search.toLowerCase()) ||
        (st.email || '').toLowerCase().includes(search.toLowerCase()) ||
        (st.roll_number || '').toLowerCase().includes(search.toLowerCase())
    );
  }, [batchStudents, search]);

  const eligibleMasterStudents = useMemo(() => {
    return masterStudents.filter((st) => {
      const matchesSearch =
        (st.name || '').toLowerCase().includes(modalSearch.toLowerCase()) ||
        (st.email || '').toLowerCase().includes(modalSearch.toLowerCase()) ||
        (st.roll_number || '').toLowerCase().includes(modalSearch.toLowerCase());
      const matchesExam =
        modalExamFilter === 'All' || (st.target_exam || '').toLowerCase().includes(modalExamFilter.toLowerCase());
      const matchesAssignment =
        modalAssignmentFilter === 'All' || (modalAssignmentFilter === 'Unassigned' && !st.batch_id);
      return matchesSearch && matchesExam && matchesAssignment;
    });
  }, [masterStudents, modalSearch, modalExamFilter, modalAssignmentFilter]);

  const maxCapacity = batch?.max_capacity || 50;
  const currentCount = batchStudents.length;
  const availableSeats = Math.max(0, maxCapacity - currentCount);
  const isCapacityExceeded = selectedStudentIds.length > availableSeats;

  const openEditModal = () => {
    setEditForm({
      batch_name: batch?.batch_name || batch?.name || '',
      academic_year: batch?.academic_year || '2026-2027',
      class_level: batch?.class_level || 'Class 12',
      target_exam: batch?.target_exam || 'NEET UG',
      faculty_name: batch?.faculty_name || '',
      max_capacity: batch?.max_capacity || 50,
      status: batch?.status || 'active',
    });
    setShowEditBatchModal(true);
  };

  const handleSaveBatchEdit = async (e) => {
    e.preventDefault();
    if (!editForm.batch_name.trim()) return;
    setSavingEdit(true);
    try {
      if (typeof onUpdateBatch === 'function') {
        await onUpdateBatch(batchId, editForm);
      } else {
        await institutionDashboardService.updateBatch(instId, batchId, editForm);
      }
      setShowEditBatchModal(false);
      await loadBatchData();
    } catch (err) {
      toast.error(err.message || 'Failed to update batch');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAddSelectedStudents = async () => {
    if (selectedStudentIds.length === 0) return;
    if (isCapacityExceeded) {
      setAddError(`Batch capacity exceeded. ${availableSeats} seat(s) available, but ${selectedStudentIds.length} student(s) selected.`);
      return;
    }

    setSubmittingAdd(true);
    setAddError('');
    try {
      const res = await institutionDashboardService.addStudentsToBatch(instId, batchId, selectedStudentIds);
      toast.success(res.message || `${selectedStudentIds.length} student(s) added to batch`);
      setShowAddStudentsModal(false);
      setSelectedStudentIds([]);
      loadBatchData();
    } catch (err) {
      setAddError(err.message || 'Failed to add students to batch.');
      toast.error(err.message || 'Failed to add students');
    } finally {
      setSubmittingAdd(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!confirmRemoveStudent) return;
    try {
      await institutionDashboardService.removeStudentFromBatch(instId, batchId, confirmRemoveStudent.id);
      toast.success(`Removed ${confirmRemoveStudent.name} from batch. Account remains active in directory.`);
      setConfirmRemoveStudent(null);
      loadBatchData();
    } catch (err) {
      toast.error(err.message || 'Failed to remove student from batch');
    }
  };

  const handleAssignTestSubmit = async (e) => {
    e.preventDefault();
    if (!selectedTestId) return;

    setSubmittingAssignTest(true);
    try {
      await institutionDashboardService.assignTest(instId, selectedTestId, {
        assign_to: 'batch',
        target_id: batchId,
      });
      toast.success('Test series assigned to batch successfully!');
      setShowAssignTestModal(false);
      setSelectedTestId('');
      loadBatchData();
    } catch (err) {
      toast.error(err.message || 'Failed to assign test series.');
    } finally {
      setSubmittingAssignTest(false);
    }
  };

  const theme = getInstitutionTheme(isDarkMode);
  const inputCls = isDarkMode
    ? 'border-[#22305a] bg-[#0a1022] text-[#eef1fb] placeholder-[#7d89ad] focus:border-[#5b5cf0]'
    : 'border-[#dfe4f1] bg-[#f8f9fd] text-[#121933] placeholder-[#6b7596] focus:border-[#4b4ce0]';

  if (loading && !batch) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <Spinner size="lg" className="text-[#5b5cf0]" />
        <p className={`text-xs mt-3 font-semibold ${theme.mutedCls}`}>Loading batch details...</p>
      </div>
    );
  }

  const batchName = batch?.batch_name || batch?.name || `Batch #${batchId}`;
  const streamLabel = normalizeStreamLabel(batch?.target_exam || 'NEET');
  const avgScore = Number(performance?.average_score ?? performance?.avg_score ?? batch?.average_score ?? 0);
  const scoreDelta = formatDelta(performance?.score_change);
  const improvingCount = Number(performance?.improving_count ?? 0);
  const followupCount = Number(performance?.followup_count ?? 0);
  const totalStudents = Number(performance?.total_students ?? currentCount);
  const activeStudents = Number(performance?.active_students ?? 0);
  const participationRate = Number(
    performance?.participation_rate ?? (totalStudents > 0 ? Math.round((activeStudents / totalStudents) * 100) : 0)
  );
  const subjectPerf = Array.isArray(performance?.subject_performance) ? performance.subject_performance : [];
  const testTrend = Array.isArray(performance?.test_trend) ? performance.test_trend : [];
  const perfStudents = Array.isArray(performance?.students) ? performance.students : [];
  const isActive = (batch?.status || 'active').toLowerCase() === 'active';

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* 1. BACK BUTTON & HEADER (.hello) */}
      <div>
        <button
          type="button"
          onClick={() => navigate('/institution/batches')}
          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-[10px] border text-xs font-semibold transition cursor-pointer ${theme.btnOutlineCls}`}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Batches</span>
        </button>
      </div>

      <section className="flex flex-wrap items-end justify-between gap-4 pt-1 pb-1">
        <div className="max-w-2xl space-y-1.5">
          <h2 className={`text-2xl sm:text-[30px] font-bold tracking-tight leading-tight ${theme.titleCls}`}>
            {batchName}
          </h2>
          <div className={`flex flex-wrap items-center gap-2 text-sm ${theme.mutedCls}`}>
            <span className={`inline-block text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full ${getStreamTagClasses(streamLabel, isDarkMode)}`}>
              {streamLabel}
            </span>
            <span>{batch?.class_level || 'Class 12'}</span>
            <span>·</span>
            <span>{batch?.academic_year || '2026-2027'}</span>
            <span>·</span>
            <span>{batch?.faculty_name || 'Unassigned Faculty'}</span>
            <span>·</span>
            <span>{currentCount} of {maxCapacity} seats used</span>
            <span
              className={`inline-block text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                isActive
                  ? isDarkMode ? 'bg-[#16213f] text-[#3ddc97]' : 'bg-[#eef1f9] text-[#13865a]'
                  : isDarkMode ? 'bg-[#16213f] text-[#a3aecb]' : 'bg-[#eef1f9] text-[#4f5a7a]'
              }`}
            >
              {isActive ? 'Active' : 'Inactive'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openEditModal}
            className={`inline-flex items-center gap-2 rounded-[10px] border px-3.5 py-2 text-sm font-semibold transition cursor-pointer ${theme.btnOutlineCls}`}
          >
            <Edit className="h-4 w-4" />
            <span>Edit batch</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedStudentIds([]);
              setModalSearch('');
              setAddError('');
              setShowAddStudentsModal(true);
            }}
            className={`inline-flex items-center gap-2 rounded-[10px] border px-3.5 py-2 text-sm font-semibold transition cursor-pointer ${theme.btnOutlineCls}`}
          >
            <Plus className="h-4 w-4" />
            <span>Add students</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAssignTestModal(true)}
            className="inline-flex items-center gap-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] px-3.5 py-2 text-sm font-semibold text-white transition cursor-pointer"
          >
            <BookOpen className="h-4 w-4" />
            <span>Assign test</span>
          </button>
        </div>
      </section>

      {/* 2. FOUR KPI CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className={`rounded-2xl border p-4 sm:p-5 ${theme.cardCls}`}>
          <div className={`text-[13px] font-semibold ${theme.mutedCls}`}>Batch average</div>
          <div className="text-[30px] font-bold tracking-tight leading-tight mt-1 mb-0.5 tabular-nums">
            {Math.round(avgScore)}%
          </div>
          <div className={`text-[13px] ${theme.faintCls}`}>
            {scoreDelta ? (
              <>
                <span className={scoreDelta.tone === 'up' ? 'text-[#3ddc97] font-semibold' : scoreDelta.tone === 'down' ? 'text-[#ff7a7a] font-semibold' : 'font-semibold'}>
                  {scoreDelta.text}
                </span>{' '}
                pts over recent tests
              </>
            ) : (
              `${performance?.total_attempts || 0} submission(s) recorded`
            )}
          </div>
        </div>

        <div className={`rounded-2xl border p-4 sm:p-5 ${theme.cardCls}`}>
          <div className={`text-[13px] font-semibold ${theme.mutedCls}`}>Improving</div>
          <div className="text-[30px] font-bold tracking-tight leading-tight mt-1 mb-0.5 tabular-nums">
            {improvingCount}
          </div>
          <div className={`text-[13px] ${theme.faintCls}`}>Up 10+ pts over recent tests</div>
        </div>

        <div className={`rounded-2xl border p-4 sm:p-5 ${theme.cardCls}`}>
          <div className={`text-[13px] font-semibold ${theme.mutedCls}`}>Need follow-up</div>
          <div className="text-[30px] font-bold tracking-tight leading-tight mt-1 mb-0.5 tabular-nums">
            {followupCount}
          </div>
          <div className={`text-[13px] ${theme.faintCls}`}>Score drops, low avg, or 0 attempts</div>
        </div>

        <div className={`rounded-2xl border p-4 sm:p-5 ${theme.cardCls}`}>
          <div className={`text-[13px] font-semibold ${theme.mutedCls}`}>Test participation</div>
          <div className="text-[30px] font-bold tracking-tight leading-tight mt-1 mb-0.5 tabular-nums">
            {participationRate}%
          </div>
          <div className={`text-[13px] ${theme.faintCls}`}>
            {activeStudents} of {totalStudents} students attempted
          </div>
        </div>
      </div>

      {/* 3. CLEAN TABS BAR (.tabs) */}
      <div className={`flex border-b gap-1 overflow-x-auto ${theme.lineCls}`} role="tablist">
        {[
          { id: 'students', label: `Students (${currentCount})`, icon: Users },
          { id: 'tests', label: `Assigned Test Series (${batchTests.length})`, icon: BookOpen },
          { id: 'performance', label: 'Performance', icon: TrendingUp },
        ].map((tab) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2.5 text-sm font-semibold border-b-2 transition inline-flex items-center gap-2 whitespace-nowrap cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#5b5cf0] ${
                selected
                  ? `border-[#5b5cf0] ${theme.titleCls}`
                  : `border-transparent ${theme.mutedCls} hover:${theme.titleCls}`
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: STUDENTS IN THIS BATCH */}
      {activeTab === 'students' && (
        <section className={`rounded-2xl border p-5 space-y-4 ${theme.cardCls}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] sm:max-w-xs">
              <Search className={`absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 ${theme.faintCls}`} />
              <input
                type="search"
                placeholder="Search students in batch..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`w-full h-[40px] pl-10 pr-3 text-sm rounded-[10px] border outline-none transition ${inputCls}`}
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setSelectedStudentIds([]);
                setModalSearch('');
                setAddError('');
                setShowAddStudentsModal(true);
              }}
              className="inline-flex items-center gap-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] px-3.5 py-2 text-sm font-semibold text-white transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Add students</span>
            </button>
          </div>

          {filteredBatchStudents.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className={`border-b ${theme.lineCls}`}>
                    <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Student</th>
                    <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Roll number</th>
                    <th className={`text-left text-xs font-semibold py-2 px-2 hidden md:table-cell ${theme.faintCls}`}>Class</th>
                    <th className={`text-left text-xs font-semibold py-2 px-2 hidden sm:table-cell ${theme.faintCls}`}>Stream</th>
                    <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Status</th>
                    <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredBatchStudents.map((st, idx) => (
                    <tr
                      key={st.id}
                      onClick={() => st.id && navigate(`/institution/students/${st.id}?from=batch&batchId=${batchId}`)}
                      className={`border-b last:border-b-0 ${theme.lineCls} ${theme.rowHoverCls} transition cursor-pointer`}
                    >
                      <td className="py-2.5 px-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="h-8 w-8 rounded-full grid place-items-center text-xs font-bold text-white shrink-0"
                            style={{ backgroundColor: AVATAR_COLORS[idx % AVATAR_COLORS.length] }}
                          >
                            {getInitials(st.name)}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold leading-tight truncate">{st.name}</div>
                            <div className={`text-xs truncate ${theme.faintCls}`}>
                              {st.email}{st.mobile ? ` · ${st.mobile}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-2 font-mono text-xs">{st.roll_number || '—'}</td>
                      <td className={`py-2.5 px-2 hidden md:table-cell ${theme.mutedCls}`}>
                        {st.class_level || st.class || 'Class 12'}
                      </td>
                      <td className="py-2.5 px-2 hidden sm:table-cell">
                        <span className={`inline-block text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full ${getStreamTagClasses(st.target_exam, isDarkMode)}`}>
                          {normalizeStreamLabel(st.target_exam || streamLabel)}
                        </span>
                      </td>
                      <td className="py-2.5 px-2">
                        <span
                          className={`inline-block text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full ${
                            st.is_blocked
                              ? isDarkMode ? 'bg-[rgba(255,122,122,0.12)] text-[#ff7a7a]' : 'bg-[rgba(201,56,56,0.08)] text-[#c93838]'
                              : isDarkMode ? 'bg-[#16213f] text-[#3ddc97]' : 'bg-[#eef1f9] text-[#13865a]'
                          }`}
                        >
                          {st.is_blocked ? 'Blocked' : 'Active'}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveStudent(st)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                            isDarkMode ? 'text-[#ff7a7a] hover:bg-[rgba(255,122,122,0.12)]' : 'text-[#c93838] hover:bg-[rgba(201,56,56,0.08)]'
                          }`}
                          title="Remove from batch"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Remove</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className={`py-10 text-center rounded-xl border border-dashed ${theme.lineCls}`}>
              <Users className={`h-7 w-7 mx-auto mb-2 opacity-60 ${theme.faintCls}`} />
              <p className={`text-sm font-semibold ${theme.mutedCls}`}>
                {search ? 'No matching students in this batch' : 'No students enrolled in this batch yet'}
              </p>
              {!search && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedStudentIds([]);
                    setModalSearch('');
                    setAddError('');
                    setShowAddStudentsModal(true);
                  }}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add students</span>
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: ASSIGNED TEST SERIES */}
      {activeTab === 'tests' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className={`text-[17px] font-bold tracking-tight ${theme.titleCls}`}>
                Batch test papers &amp; series ({batchAssignedSeries.length + batchTests.length})
              </h3>
              <p className={`text-[13px] ${theme.mutedCls}`}>
                Tests and series available to students in {batchName}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAssignTestModal(true)}
              className="inline-flex items-center gap-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] px-3.5 py-2 text-sm font-semibold text-white transition cursor-pointer"
            >
              <BookOpen className="h-4 w-4" />
              <span>Assign test series</span>
            </button>
          </div>

          {batchAssignedSeries.length > 0 && (
            <div className="space-y-2.5">
              <p className={`text-xs font-semibold uppercase tracking-wider ${theme.faintCls}`}>
                Assigned test series ({batchAssignedSeries.length})
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {batchAssignedSeries.map((s) => {
                  const seriesId = s.test_series_id || s.series_id || s.id;
                  const targetScope = s.assigned_to_type === 'institution' ? 'institution' : 'batch';
                  const rowKey = `series-${seriesId}-${targetScope}`;
                  const isBusy = unassigningKey === rowKey;
                  const takeBackSeries = async () => {
                    if (isBusy) return;
                    setUnassigningKey(rowKey);
                    try {
                      const payload = {
                        assign_to: targetScope,
                        target_id: targetScope === 'institution' ? null : Number(batchId),
                        is_package: true,
                        series_id: seriesId,
                        package_title: s.title || s.series_title,
                      };
                      if (onUnassignTest) {
                        await onUnassignTest(seriesId, payload);
                      } else {
                        await institutionDashboardService.unassignTest(instId, seriesId, payload);
                        toast?.success?.(`Removed "${s.title || s.series_title || 'Test Series'}" from ${targetScope === 'institution' ? 'all students' : batchName}.`);
                      }
                      await loadBatchData();
                    } catch (err) {
                      if (!onUnassignTest) {
                        toast?.error?.(err?.response?.data?.message || err?.message || 'Failed to take back test series.');
                      }
                    } finally {
                      setUnassigningKey(null);
                    }
                  };
                  return (
                    <div key={rowKey} className={`rounded-2xl border p-5 space-y-3 ${theme.cardCls}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className={`inline-block text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full ${getStreamTagClasses(s.exam_type || streamLabel, isDarkMode)}`}>
                            {s.exam_type || 'Test Series'}
                          </span>
                          <h4 className={`text-base font-bold mt-2 ${theme.titleCls}`}>
                            {s.title || s.series_title}
                          </h4>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={takeBackSeries}
                          className={`text-xs font-semibold px-2.5 py-1 rounded-lg border shrink-0 transition cursor-pointer disabled:opacity-50 ${
                            isDarkMode
                              ? 'border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                              : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                          }`}
                        >
                          {isBusy ? 'Removing...' : 'Take back'}
                        </button>
                      </div>
                      <div className={`flex items-center justify-between pt-3 border-t text-xs ${theme.lineCls}`}>
                        <span className={theme.faintCls}>
                          Scope: <strong className={theme.titleCls}>{targetScope === 'institution' ? 'School-wide' : 'Batch'}</strong>
                        </span>
                        <span className={`font-semibold ${isDarkMode ? 'text-[#3ddc97]' : 'text-[#13865a]'}`}>
                          Active
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {batchTests.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {batchTests.map((t) => {
                const targetScope = t.assigned_to_type === 'institution' ? 'institution' : 'batch';
                const rowKey = `test-${t.id}-${targetScope}`;
                const isBusy = unassigningKey === rowKey;
                const takeBackPaper = async () => {
                  if (isBusy) return;
                  setUnassigningKey(rowKey);
                  try {
                    const payload = {
                      assign_to: targetScope,
                      target_id: targetScope === 'institution' ? null : Number(batchId),
                      test_ids: [t.id],
                    };
                    if (onUnassignTest) {
                      await onUnassignTest(t.id, payload);
                    } else {
                      await institutionDashboardService.unassignTest(instId, t.id, payload);
                      toast?.success?.(`Removed "${t.test_name || t.title || 'Test'}" from ${targetScope === 'institution' ? 'all students' : batchName}.`);
                    }
                    await loadBatchData();
                  } catch (err) {
                    if (!onUnassignTest) {
                      toast?.error?.(err?.response?.data?.message || err?.message || 'Failed to take back test.');
                    }
                  } finally {
                    setUnassigningKey(null);
                  }
                };
                return (
                <div key={t.id} className={`rounded-2xl border p-5 space-y-3 ${theme.cardCls}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className={`inline-block text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full ${getStreamTagClasses(t.test_type || streamLabel, isDarkMode)}`}>
                        {t.test_type || 'CBT Assessment'}
                      </span>
                      <h4 className={`text-base font-bold mt-2 ${theme.titleCls}`}>{t.test_name || t.title}</h4>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={takeBackPaper}
                      className={`text-xs font-semibold px-2.5 py-1 rounded-lg border shrink-0 transition cursor-pointer disabled:opacity-50 ${
                        isDarkMode
                          ? 'border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                          : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                      }`}
                    >
                      {isBusy ? 'Removing...' : 'Take back'}
                    </button>
                  </div>

                  <div className={`grid grid-cols-3 gap-2 pt-3 border-t text-xs ${theme.lineCls}`}>
                    <div>
                      <span className={`block ${theme.faintCls}`}>Duration</span>
                      <span className="font-semibold tabular-nums">{t.duration_minutes || 180} mins</span>
                    </div>
                    <div>
                      <span className={`block ${theme.faintCls}`}>Max marks</span>
                      <span className="font-semibold tabular-nums">{t.max_marks || 720}</span>
                    </div>
                    <div>
                      <span className={`block ${theme.faintCls}`}>Scope</span>
                      <span className="font-semibold">{targetScope === 'institution' ? 'School-wide' : 'Batch'}</span>
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          ) : batchAssignedSeries.length === 0 ? (
            <div className={`rounded-2xl border p-10 text-center space-y-2.5 ${theme.cardCls}`}>
              <BookOpen className={`h-7 w-7 mx-auto opacity-60 ${theme.faintCls}`} />
              <p className={`text-sm font-semibold ${theme.mutedCls}`}>No test series assigned to this batch yet</p>
              <button
                type="button"
                onClick={() => setShowAssignTestModal(true)}
                className="mt-2 inline-flex items-center gap-1.5 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>Assign test series</span>
              </button>
            </div>
          ) : null}
        </section>
      )}

      {/* TAB 3: PERFORMANCE (Matches P.batch in prototype) */}
      {activeTab === 'performance' && (
        <div className="space-y-3.5">
          {/* Chart + Subjects row */}
          <div className="grid grid-cols-1 xl:grid-cols-[1.65fr_1fr] gap-3.5">
            <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
              <h3 className="text-[17px] font-bold tracking-tight">Batch average per test</h3>
              <p className={`text-[13px] mt-1 mb-3 ${theme.mutedCls}`}>
                Score as % of maximum marks across recent tests.
              </p>
              <BatchTrendChart trend={testTrend} stream={streamLabel} isDarkMode={isDarkMode} />
            </section>

            <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
              <h3 className="text-[17px] font-bold tracking-tight">Subjects</h3>
              <p className={`text-[13px] mt-1 mb-3 ${theme.mutedCls}`}>Accuracy across attempted tests.</p>
              {subjectPerf.length > 0 ? (
                <div className="space-y-1">
                  {subjectPerf.map((s) => {
                    const acc = Math.max(0, Math.min(100, Number(s.accuracy_rate || 0)));
                    return (
                      <div key={s.subject} className="grid grid-cols-[110px_minmax(0,1fr)_52px] items-center gap-3 py-1.5 text-sm">
                        <span className="font-medium truncate">{s.subject}</span>
                        <span className={`h-2.5 rounded-full relative overflow-hidden ${theme.trackBgCls}`}>
                          <span
                            className="block h-full rounded-full"
                            style={{ width: `${Math.max(2, acc)}%`, backgroundColor: getScoreColor(acc, isDarkMode) }}
                          />
                        </span>
                        <span className="text-right tabular-nums whitespace-nowrap font-semibold">{Math.round(acc)}%</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className={`py-8 text-center rounded-xl border border-dashed ${theme.lineCls}`}>
                  <p className={`text-sm font-semibold ${theme.mutedCls}`}>No subject accuracy data yet</p>
                  <p className={`text-xs mt-1 ${theme.faintCls}`}>Subject bars appear after students complete CBT tests.</p>
                </div>
              )}
            </section>
          </div>

          {/* Student Performance Breakdown Table */}
          <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
            <h3 className="text-[17px] font-bold tracking-tight">Students in this batch</h3>
            <p className={`text-[13px] mt-1 mb-3 ${theme.mutedCls}`}>Sorted by average score across attempted tests.</p>

            {perfStudents.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className={`border-b ${theme.lineCls}`}>
                      <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Student</th>
                      <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Roll number</th>
                      <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Tests done</th>
                      <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Avg score</th>
                      <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Change</th>
                      <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Highest score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {perfStudents.map((st, idx) => {
                      const delta = formatDelta(st.score_change);
                      const targetId = st.student_id || st.id;
                      return (
                        <tr
                          key={targetId || idx}
                          onClick={() => targetId && navigate(`/institution/students/${targetId}?from=batch&batchId=${batchId}`)}
                          className={`border-b last:border-b-0 ${theme.lineCls} ${theme.rowHoverCls} transition cursor-pointer`}
                        >
                          <td className="py-2.5 px-2">
                            <div className="flex items-center gap-2.5">
                              <span
                                className="h-7 w-7 rounded-full grid place-items-center text-[11px] font-bold text-white shrink-0"
                                style={{ backgroundColor: AVATAR_COLORS[idx % AVATAR_COLORS.length] }}
                              >
                                {getInitials(st.student_name)}
                              </span>
                              <span className="font-semibold">{st.student_name}</span>
                            </div>
                          </td>
                          <td className="py-2.5 px-2 font-mono text-xs">{st.roll_number || '—'}</td>
                          <td className="py-2.5 px-2 text-right tabular-nums">{st.attempts_count || 0}</td>
                          <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                            <ScoreMeter value={st.average_score} isDarkMode={isDarkMode} className="hidden sm:inline-block w-[70px] h-1.5" />
                            {Math.round(Number(st.average_score || 0))}%
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                            {delta ? (
                              <span className={delta.tone === 'up' ? 'text-[#3ddc97] font-semibold' : delta.tone === 'down' ? 'text-[#ff7a7a] font-semibold' : ''}>
                                {delta.text}
                              </span>
                            ) : (
                              <span className={theme.faintCls}>—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums font-semibold">
                            {Math.round(Number(st.highest_score || 0))}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className={`py-8 text-center rounded-xl border border-dashed ${theme.lineCls}`}>
                <Award className={`h-7 w-7 mx-auto mb-2 opacity-60 ${theme.faintCls}`} />
                <p className={`text-sm font-semibold ${theme.mutedCls}`}>No test attempt data available yet</p>
                <p className={`text-xs mt-1 ${theme.faintCls}`}>
                  Performance metrics calculate automatically as students in this batch complete CBT tests.
                </p>
              </div>
            )}
          </section>
        </div>
      )}

      {/* MODAL: EDIT BATCH */}
      {showEditBatchModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
            <div className={`w-full max-w-md rounded-2xl border shadow-2xl p-6 space-y-4 my-auto ${theme.cardCls}`}>
              <h3 className={`text-lg font-bold ${theme.titleCls}`}>Edit batch details</h3>
              <form onSubmit={handleSaveBatchEdit} className="space-y-3.5 text-sm">
                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${theme.mutedCls}`}>Batch name *</label>
                  <input
                    type="text"
                    required
                    value={editForm.batch_name}
                    onChange={(e) => setEditForm({ ...editForm, batch_name: e.target.value })}
                    className={`w-full py-2 px-3 rounded-[10px] border outline-none transition ${inputCls}`}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={`block text-xs font-semibold mb-1.5 ${theme.mutedCls}`}>Faculty</label>
                    <input
                      type="text"
                      value={editForm.faculty_name}
                      onChange={(e) => setEditForm({ ...editForm, faculty_name: e.target.value })}
                      className={`w-full py-2 px-3 rounded-[10px] border outline-none transition ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={`block text-xs font-semibold mb-1.5 ${theme.mutedCls}`}>Seats *</label>
                    <input
                      type="number"
                      min="1"
                      max="10000"
                      required
                      value={editForm.max_capacity}
                      onChange={(e) => setEditForm({ ...editForm, max_capacity: Number(e.target.value) })}
                      className={`w-full py-2 px-3 rounded-[10px] border outline-none transition ${inputCls}`}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={`block text-xs font-semibold mb-1.5 ${theme.mutedCls}`}>Academic year</label>
                    <input
                      type="text"
                      value={editForm.academic_year}
                      onChange={(e) => setEditForm({ ...editForm, academic_year: e.target.value })}
                      className={`w-full py-2 px-3 rounded-[10px] border outline-none transition ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={`block text-xs font-semibold mb-1.5 ${theme.mutedCls}`}>Status</label>
                    <select
                      value={editForm.status}
                      onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                      className={`w-full py-2 px-3 rounded-[10px] border outline-none cursor-pointer ${inputCls}`}
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </div>
                </div>
                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowEditBatchModal(false)}
                    className={`px-4 py-2 rounded-[10px] border text-sm font-semibold cursor-pointer ${theme.btnOutlineCls}`}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="inline-flex items-center gap-2 px-5 py-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    {savingEdit && <Spinner size="sm" />}
                    <span>Save changes</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL 1: ADD EXISTING STUDENTS TO BATCH */}
      {showAddStudentsModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
            <div className={`w-full max-w-2xl rounded-2xl border shadow-2xl p-6 space-y-4 my-auto max-h-[90vh] flex flex-col ${theme.cardCls}`}>
              <div className={`flex items-center justify-between border-b pb-3.5 ${theme.lineCls}`}>
                <div>
                  <h3 className={`text-lg font-bold ${theme.titleCls}`}>Add students to {batchName}</h3>
                  <p className={`text-xs mt-0.5 ${theme.mutedCls}`}>
                    Available seats: <span className="font-semibold text-[#3ddc97]">{availableSeats}</span> of {maxCapacity}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddStudentsModal(false)}
                  className={`p-1.5 rounded-lg cursor-pointer ${theme.mutedCls} hover:${theme.titleCls}`}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {addError && (
                <div className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                  isDarkMode ? 'bg-[rgba(255,122,122,0.12)] text-[#ff7a7a]' : 'bg-[rgba(201,56,56,0.08)] text-[#c93838]'
                }`}>
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{addError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="relative">
                  <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 ${theme.faintCls}`} />
                  <input
                    type="text"
                    placeholder="Search student..."
                    value={modalSearch}
                    onChange={(e) => setModalSearch(e.target.value)}
                    className={`w-full py-2 pl-9 pr-3 text-xs rounded-[10px] border outline-none ${inputCls}`}
                  />
                </div>
                <select
                  value={modalAssignmentFilter}
                  onChange={(e) => setModalAssignmentFilter(e.target.value)}
                  className={`w-full py-2 px-3 text-xs rounded-[10px] border outline-none ${inputCls}`}
                >
                  <option value="Unassigned">Unassigned students</option>
                  <option value="All">All institution students</option>
                </select>
                <select
                  value={modalExamFilter}
                  onChange={(e) => setModalExamFilter(e.target.value)}
                  className={`w-full py-2 px-3 text-xs rounded-[10px] border outline-none ${inputCls}`}
                >
                  <option value="All">All target exams</option>
                  <option value="NEET">NEET</option>
                  <option value="JEE">JEE</option>
                  <option value="Foundation">Foundation</option>
                </select>
              </div>

              <div className={`flex-1 overflow-y-auto border rounded-xl max-h-72 ${theme.lineCls}`}>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className={`border-b ${theme.lineCls} ${isDarkMode ? 'bg-[#16213f]' : 'bg-[#eef1f9]'}`}>
                      <th className="py-2.5 px-3 w-10 text-center">
                        <input
                          type="checkbox"
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedStudentIds(
                                eligibleMasterStudents.filter((st) => String(st.batch_id) !== String(batchId)).map((st) => st.id)
                              );
                            } else {
                              setSelectedStudentIds([]);
                            }
                          }}
                          checked={
                            selectedStudentIds.length > 0 &&
                            selectedStudentIds.length === eligibleMasterStudents.filter((st) => String(st.batch_id) !== String(batchId)).length
                          }
                          className="cursor-pointer"
                        />
                      </th>
                      <th className={`py-2.5 px-3 font-semibold ${theme.faintCls}`}>Student</th>
                      <th className={`py-2.5 px-3 font-semibold ${theme.faintCls}`}>Roll no</th>
                      <th className={`py-2.5 px-3 font-semibold ${theme.faintCls}`}>Exam</th>
                      <th className={`py-2.5 px-3 font-semibold ${theme.faintCls}`}>Current batch</th>
                    </tr>
                  </thead>
                  <tbody>
                    {eligibleMasterStudents.length > 0 ? (
                      eligibleMasterStudents.map((st) => {
                        const isAlreadyInBatch = String(st.batch_id) === String(batchId);
                        const isSelected = selectedStudentIds.includes(st.id);
                        return (
                          <tr
                            key={st.id}
                            onClick={() => {
                              if (isAlreadyInBatch) return;
                              setSelectedStudentIds(
                                isSelected ? selectedStudentIds.filter((id) => id !== st.id) : [...selectedStudentIds, st.id]
                              );
                            }}
                            className={`border-b last:border-b-0 ${theme.lineCls} transition ${
                              isAlreadyInBatch
                                ? 'opacity-50 cursor-not-allowed'
                                : isSelected
                                  ? isDarkMode ? 'bg-[#5b5cf0]/20 cursor-pointer' : 'bg-[#4b4ce0]/10 cursor-pointer'
                                  : `${theme.rowHoverCls} cursor-pointer`
                            }`}
                          >
                            <td className="py-2.5 px-3 text-center">
                              <input
                                type="checkbox"
                                disabled={isAlreadyInBatch}
                                checked={isSelected || isAlreadyInBatch}
                                onChange={() => {}}
                                className="cursor-pointer"
                              />
                            </td>
                            <td className="py-2.5 px-3 font-semibold">{st.name}</td>
                            <td className="py-2.5 px-3 font-mono">{st.roll_number || '—'}</td>
                            <td className="py-2.5 px-3">{st.target_exam || 'NEET'}</td>
                            <td className="py-2.5 px-3">
                              {isAlreadyInBatch ? (
                                <span className="text-[#3ddc97] font-semibold">Already in batch</span>
                              ) : st.batch_name ? (
                                <span className={theme.mutedCls}>{st.batch_name}</span>
                              ) : (
                                <span className="text-[#f6b54a] font-semibold">Unassigned</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan="5" className={`py-8 text-center text-xs ${theme.mutedCls}`}>
                          No matching students found in roster.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className={`flex flex-wrap items-center justify-between gap-3 pt-3 border-t ${theme.lineCls}`}>
                <div className="text-xs">
                  <span className="font-bold text-[#5b5cf0]">{selectedStudentIds.length}</span> student(s) selected
                  {isCapacityExceeded && (
                    <span className="ml-2 font-semibold text-[#ff7a7a]">
                      (Exceeds seats by {selectedStudentIds.length - availableSeats})
                    </span>
                  )}
                </div>
                <div className="flex justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowAddStudentsModal(false)}
                    className={`px-4 py-2 rounded-[10px] border text-sm font-semibold cursor-pointer ${theme.btnOutlineCls}`}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={submittingAdd || selectedStudentIds.length === 0 || isCapacityExceeded}
                    onClick={handleAddSelectedStudents}
                    className="px-4 py-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] font-semibold text-sm text-white disabled:opacity-50 cursor-pointer"
                  >
                    {submittingAdd ? 'Adding...' : 'Add selected students'}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL 2: ASSIGN TEST SERIES MODAL */}
      {showAssignTestModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
            <div className={`w-full max-w-md rounded-2xl border shadow-2xl p-6 space-y-4 my-auto ${theme.cardCls}`}>
              <h3 className={`text-lg font-bold ${theme.titleCls}`}>Assign test to {batchName}</h3>
              <form onSubmit={handleAssignTestSubmit} className="space-y-4 text-sm">
                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${theme.mutedCls}`}>Available test paper *</label>
                  <select
                    required
                    value={selectedTestId}
                    onChange={(e) => setSelectedTestId(e.target.value)}
                    className={`w-full py-2.5 px-3 rounded-[10px] border outline-none cursor-pointer ${inputCls}`}
                  >
                    <option value="">-- Choose test paper --</option>
                    {allAvailableTests.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.test_name || t.title} ({t.duration_minutes || 180}m · {t.max_marks || 720} marks)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAssignTestModal(false)}
                    className={`px-4 py-2 rounded-[10px] border text-sm font-semibold cursor-pointer ${theme.btnOutlineCls}`}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingAssignTest || !selectedTestId}
                    className="px-4 py-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] font-semibold text-sm text-white cursor-pointer disabled:opacity-50"
                  >
                    {submittingAssignTest ? 'Assigning...' : 'Assign to batch'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* CONFIRMATION DIALOG: REMOVE STUDENT */}
      {confirmRemoveStudent &&
        createPortal(
          <div className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className={`w-full max-w-sm rounded-2xl border shadow-2xl p-6 space-y-4 my-auto ${theme.cardCls}`}>
              <h4 className={`font-bold text-base ${isDarkMode ? 'text-[#ff7a7a]' : 'text-[#c93838]'}`}>
                Remove student from batch?
              </h4>
              <p className={`text-sm ${theme.mutedCls}`}>
                Remove <strong className={theme.titleCls}>{confirmRemoveStudent.name}</strong> from{' '}
                <strong className={theme.titleCls}>{batchName}</strong>?
              </p>
              <p className={`text-xs p-3 rounded-xl border ${theme.panel2Cls} ${theme.lineCls}`}>
                This does not delete the student account; they remain active in the Students directory as unassigned.
              </p>
              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmRemoveStudent(null)}
                  className={`px-4 py-2 rounded-[10px] border text-sm font-semibold cursor-pointer ${theme.btnOutlineCls}`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmRemove}
                  className={`px-4 py-2 rounded-[10px] text-sm font-semibold text-white cursor-pointer ${
                    isDarkMode ? 'bg-[#ff5c5c] hover:bg-[#e14949]' : 'bg-[#c93838] hover:bg-[#b02b2b]'
                  }`}
                >
                  Confirm remove
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
