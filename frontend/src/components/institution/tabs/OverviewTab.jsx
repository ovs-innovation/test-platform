import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Upload, Bell, ArrowRight, Users, Calendar } from 'lucide-react';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const AVATAR_COLORS = ['#5b5cf0', '#0f9e86', '#c2410c', '#7c3aed', '#0369a1', '#b45309', '#be123c', '#15803d'];

function getTimeGreeting(contactPerson) {
  const hr = new Date().getHours();
  const base = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const cleanName = typeof contactPerson === 'string' && contactPerson.trim() ? contactPerson.trim() : "Sir/Ma'am";
  return `${base}, ${cleanName}`;
}

function getStreamTagClasses(exam, isDarkMode) {
  const norm = String(exam || '').toUpperCase();
  if (norm.includes('NEET')) {
    return isDarkMode ? 'bg-[#16213f] text-[#2fd4b5]' : 'bg-[#eef1f9] text-[#0f9e86]';
  }
  if (norm.includes('JEE')) {
    return isDarkMode ? 'bg-[#16213f] text-[#f6b54a]' : 'bg-[#eef1f9] text-[#b8740a]';
  }
  return isDarkMode ? 'bg-[#16213f] text-[#9aa8ff]' : 'bg-[#eef1f9] text-[#5560d8]';
}

function normalizeStreamLabel(raw) {
  const up = String(raw || '').toUpperCase();
  if (up.includes('NEET')) return 'NEET';
  if (up.includes('JEE')) return 'JEE';
  if (up.includes('FOUND')) return 'Foundation';
  return raw || 'General';
}

function getScoreColor(val) {
  const n = Number(val || 0);
  if (n < 45) return '#ff7a7a';
  if (n < 60) return '#f6b54a';
  return '#3ddc97';
}

function formatDelta(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return null;
  const num = Number(val);
  const absStr = Math.abs(num).toFixed(1);
  if (num > 0) return { text: `+${absStr}`, tone: 'up' };
  if (num < 0) return { text: `−${absStr}`, tone: 'down' };
  return { text: '±0.0', tone: 'neutral' };
}

function getInitials(name) {
  const parts = String(name || 'ST').trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return String(parts[0] || 'ST').slice(0, 2).toUpperCase();
}

function buildMonthlyGrowth(students, referenceYear) {
  const currentMonthIdx = new Date().getMonth();
  let priorCount = 0;
  const added = Array(12).fill(0);

  for (const st of students) {
    const rawDate = st.created_at || st.joined_at || st.joined;
    const d = rawDate ? new Date(rawDate) : null;
    if (d && !Number.isNaN(d.getTime())) {
      const y = d.getFullYear();
      const m = d.getMonth();
      if (y < referenceYear) {
        priorCount++;
      } else if (y === referenceYear && m >= 0 && m < 12) {
        added[m]++;
      }
    } else {
      added[currentMonthIdx]++;
    }
  }

  let running = priorCount;
  const series = MONTHS.map((m, idx) => {
    running += added[idx];
    return {
      month: m,
      added: added[idx],
      total: idx <= currentMonthIdx || added[idx] > 0 ? running : null,
    };
  });

  const nonNull = series.filter((p) => p.total !== null);
  const monotonic =
    nonNull.length >= 2 &&
    nonNull.every((p, idx) => idx === 0 || p.total >= nonNull[idx - 1].total) &&
    nonNull[nonNull.length - 1].total > 0;

  const thisMonth = added[currentMonthIdx] || 0;
  const lastMonth = currentMonthIdx > 0 ? added[currentMonthIdx - 1] || 0 : 0;

  return { series, monotonic, thisMonth, lastMonth, currentMonthIdx };
}

function EnrolmentGrowthChart({ growthSeries, isDarkMode }) {
  const width = 640;
  const height = 250;
  const margin = { l: 38, r: 74, t: 18, b: 30 };

  const totals = growthSeries.map((g) => g.total).filter((v) => v !== null);
  const addedMax = Math.max(...growthSeries.map((g) => g.added), 0);
  const rawMax = Math.max(...totals, addedMax, 4);
  const maxY = Math.ceil((rawMax * 1.15) / 4) * 4;
  const n = growthSeries.length;

  const xPos = (i) => margin.l + (i * (width - margin.l - margin.r)) / (n - 1);
  const yPos = (v) => margin.t + ((maxY - v) / (maxY || 1)) * (height - margin.t - margin.b);

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxY * f));
  const activePoints = growthSeries
    .map((g, i) => (g.total !== null ? { x: xPos(i), y: yPos(g.total), val: g.total } : null))
    .filter(Boolean);

  const linePath = activePoints.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    activePoints.length > 0
      ? `${linePath} L${activePoints[activePoints.length - 1].x.toFixed(1)} ${yPos(0).toFixed(1)} L${activePoints[0].x.toFixed(1)} ${yPos(0).toFixed(1)} Z`
      : '';
  const lastPt = activePoints[activePoints.length - 1] || null;

  const lineStroke = isDarkMode ? '#22305a' : '#dfe4f1';
  const axisText = isDarkMode ? '#a3aecb' : '#4f5a7a';
  const brand = isDarkMode ? '#5b5cf0' : '#4b4ce0';
  const barWidth = Math.max(8, ((width - margin.l - margin.r) / n) * 0.45);

  return (
    <div className="w-full h-[240px] sm:h-[265px]">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-full overflow-visible" role="img" aria-label="Monthly enrolment growth chart">
        {ticks.map((t, idx) => (
          <g key={idx}>
            <line x1={margin.l} x2={width - margin.r} y1={yPos(t)} y2={yPos(t)} stroke={lineStroke} />
            <text x={margin.l - 8} y={yPos(t) + 4} textAnchor="end" fill={axisText} fontSize="11.5">
              {t}
            </text>
          </g>
        ))}

        {growthSeries.map((g, i) => (
          <g key={g.month}>
            <text x={xPos(i)} y={height - 8} textAnchor="middle" fill={axisText} fontSize="11.5">
              {g.month}
            </text>
            {g.added > 0 && (
              <rect
                x={xPos(i) - barWidth / 2}
                y={yPos(g.added)}
                width={barWidth}
                height={Math.max(2, yPos(0) - yPos(g.added))}
                rx="3"
                fill={brand}
                opacity="0.28"
              />
            )}
          </g>
        ))}

        {areaPath && <path d={areaPath} fill={brand} opacity="0.14" />}
        {linePath && <path d={linePath} fill="none" stroke={brand} strokeWidth="2.5" strokeLinejoin="round" />}

        {activePoints.map((p, idx) => (
          <circle key={idx} cx={p.x} cy={p.y} r="3.4" fill={brand} />
        ))}

        {lastPt && (
          <text x={lastPt.x + 10} y={lastPt.y + 4} fill={brand} fontSize="12" fontWeight="600">
            Total {lastPt.val}
          </text>
        )}
      </svg>
    </div>
  );
}

/**
 * Calm progress-oriented institute Overview matching the redesigned portal architecture.
 */
export default function OverviewTab({
  institution,
  students = [],
  batches = [],
  analytics = {},
  availableTests = [],
  onOpenAddStudent,
  onOpenUploadCsv,
  onNavigateTab,
  isDarkMode = true,
  loading = false,
}) {
  const navigate = useNavigate();

  const handleNavigate = (tab) => {
    if (typeof onNavigateTab === 'function') {
      onNavigateTab(tab);
    } else {
      navigate(`/institution/${tab}`);
    }
  };

  const instName = institution?.name || (loading ? 'Loading Institution...' : 'Partner Institution');
  const totalLic = Number(institution?.total_licenses) || 50;
  const usedLic = students.length || Number(institution?.used_licenses) || 0;
  const availLic = Math.max(0, totalLic - usedLic);
  const packageName = institution?.package_name || 'AIETS Institutional Package';
  const validityStr = institution?.valid_until
    ? new Date(institution.valid_until).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : (institution?.validity_date || 'Active subscription');

  const testsAttemptedCount =
    Number(analytics?.total_attempts) ||
    students.reduce((acc, s) => acc + Number(s.tests_completed || 0), 0);

  const avgRecent =
    analytics?.last3_avg !== undefined && analytics?.last3_avg !== null && testsAttemptedCount > 0
      ? Number(analytics.last3_avg)
      : Number(analytics?.average_score) ||
        (students.length > 0
          ? Math.round(students.reduce((acc, s) => acc + Number(s.average_score || 0), 0) / students.length)
          : 0);

  const scoreDelta = formatDelta(analytics?.score_change);

  const participationRate =
    analytics?.participation_rate !== undefined && analytics?.participation_rate !== null
      ? Number(analytics.participation_rate)
      : students.length > 0
        ? Math.min(100, Math.round((students.filter((s) => Number(s.tests_completed || 0) > 0).length / students.length) * 100))
        : 0;

  const currentYear = new Date().getFullYear();
  const growth = useMemo(() => buildMonthlyGrowth(students, currentYear), [students, currentYear]);

  const followUpStudents = useMemo(() => {
    if (Array.isArray(analytics?.followup_students) && analytics.followup_students.length > 0) {
      return analytics.followup_students;
    }
    return students
      .map((s) => {
        const testsDone = Number(s.tests_completed || 0);
        const avg = Number(s.average_score || 0);
        if (s.is_blocked) {
          return {
            student_id: s.id,
            name: s.name,
            batch_name: s.batch_name || 'General',
            reason_label: 'Account on hold',
            reason_detail: 'Student access is currently blocked',
          };
        }
        if (testsDone > 0 && avg < 45) {
          return {
            student_id: s.id,
            name: s.name,
            batch_name: s.batch_name || 'General',
            reason_label: 'Needs support',
            reason_detail: `Average score ${Math.round(avg)}% across ${testsDone} test(s)`,
          };
        }
        if (testsDone === 0) {
          return {
            student_id: s.id,
            name: s.name,
            batch_name: s.batch_name || 'General',
            reason_label: 'No tests attempted',
            reason_detail: 'Enrolled but no test submissions yet',
          };
        }
        return null;
      })
      .filter(Boolean);
  }, [analytics?.followup_students, students]);

  const batchRows = useMemo(() => {
    const perfMap = {};
    for (const bp of analytics?.batch_performance || []) {
      perfMap[bp.batch_id] = bp;
    }
    return batches.map((b) => {
      const perf = perfMap[b.id] || {};
      const avg = perf.avg_score !== undefined ? Number(perf.avg_score) : Number(b.average_score || 0);
      const stuCount = b.student_count !== undefined ? Number(b.student_count) : Number(perf.total_students || 0);
      const seats = Number(b.max_capacity) || Math.max(stuCount, 30);
      return {
        id: b.id,
        name: b.batch_name || b.name || 'Unnamed Batch',
        exam: normalizeStreamLabel(b.target_exam),
        students: stuCount,
        seats,
        avgScore: Math.round(avg),
        delta: formatDelta(perf.score_change),
        improving: Number(perf.improving_count || 0),
        followup: Number(perf.followup_count || 0),
      };
    });
  }, [batches, analytics?.batch_performance]);

  const upcomingTests = useMemo(() => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const normalized = (availableTests || [])
      .filter((t) => t && (t.test_name || t.title))
      .map((t) => {
        const parsed = t.test_date ? new Date(t.test_date) : null;
        const validDate = parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
        return {
          id: t.id,
          name: t.test_name || t.title,
          date: validDate,
          isFuture: validDate ? validDate >= todayStart : false,
          source: t.package_name || t.test_type || 'Assigned Test',
          duration: t.duration_minutes || 180,
          exam: normalizeStreamLabel(t.test_type || t.package_name || 'NEET'),
        };
      });

    const future = normalized.filter((t) => t.isFuture).sort((a, b) => a.date - b.date);
    if (future.length > 0) return future.slice(0, 4);
    return normalized.slice(0, 4);
  }, [availableTests]);

  // Surface tokens aligned cleanly to the reference dark/light palette
  const cardCls = isDarkMode
    ? 'bg-[#111a33] border-[#22305a] text-[#eef1fb]'
    : 'bg-white border-[#dfe4f1] text-[#121933] shadow-2xs';
  const btnOutlineCls = isDarkMode
    ? 'border-[#22305a] bg-[#111a33] text-[#eef1fb] hover:border-[#5b5cf0]'
    : 'border-[#dfe4f1] bg-white text-[#121933] hover:border-[#4b4ce0]';
  const mutedCls = isDarkMode ? 'text-[#a3aecb]' : 'text-[#4f5a7a]';
  const faintCls = isDarkMode ? 'text-[#7d89ad]' : 'text-[#6b7596]';
  const lineCls = isDarkMode ? 'border-[#22305a]' : 'border-[#dfe4f1]';
  const rowHoverCls = isDarkMode ? 'hover:bg-[#16213f]' : 'hover:bg-[#eef1f9]';

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* 1. GREETING & PRIMARY ACTION ROW */}
      <section className="flex flex-wrap items-end justify-between gap-4 pt-1 pb-2">
        <div className="max-w-2xl space-y-1.5">
          <h2 className={`text-2xl sm:text-[30px] font-bold tracking-tight leading-tight ${isDarkMode ? 'text-[#eef1fb]' : 'text-[#121933]'}`}>
            {getTimeGreeting(institution?.contact_person)}
          </h2>
          <p className={`text-sm sm:text-[15px] leading-relaxed ${mutedCls}`}>
            <strong className={isDarkMode ? 'text-[#eef1fb]' : 'text-[#121933]'}>{instName}</strong> has{' '}
            <strong className={isDarkMode ? 'text-[#eef1fb]' : 'text-[#121933]'}>
              {students.length} enrolled {students.length === 1 ? 'student' : 'students'}
            </strong>{' '}
            across {batches.length} {batches.length === 1 ? 'batch' : 'batches'}.
            {scoreDelta ? (
              <>
                {' '}Average scores moved{' '}
                <strong className={isDarkMode ? 'text-[#eef1fb]' : 'text-[#121933]'}>{scoreDelta.text} points</strong> over recent tests, and{' '}
                <strong className={isDarkMode ? 'text-[#eef1fb]' : 'text-[#121933]'}>{followUpStudents.length}</strong>{' '}
                {followUpStudents.length === 1 ? 'student needs' : 'students need'} a follow-up.
              </>
            ) : followUpStudents.length > 0 ? (
              <>
                {' '}<strong className={isDarkMode ? 'text-[#eef1fb]' : 'text-[#121933]'}>{followUpStudents.length}</strong>{' '}
                {followUpStudents.length === 1 ? 'student needs' : 'students need'} a follow-up this week.
              </>
            ) : (
              ' Track batch scores, enrolment, and upcoming tests below.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenAddStudent}
            className="inline-flex items-center gap-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] px-3.5 py-2 text-sm font-semibold text-white transition cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Add student</span>
          </button>
          {typeof onOpenUploadCsv === 'function' && (
            <button
              type="button"
              onClick={onOpenUploadCsv}
              className={`inline-flex items-center gap-2 rounded-[10px] border px-3.5 py-2 text-sm font-semibold transition cursor-pointer ${btnOutlineCls}`}
            >
              <Upload className="h-4 w-4" />
              <span>Import CSV</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => handleNavigate('notifications')}
            className={`inline-flex items-center gap-2 rounded-[10px] border px-3.5 py-2 text-sm font-semibold transition cursor-pointer ${btnOutlineCls}`}
          >
            <Bell className="h-4 w-4" />
            <span>Send reminder</span>
          </button>
        </div>
      </section>

      {/* 2. FOUR CORE KPI CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className={`rounded-2xl border p-4 sm:p-5 ${cardCls}`}>
          <div className={`text-[13px] font-semibold ${mutedCls}`}>Enrolled students</div>
          <div className="text-[30px] font-bold tracking-tight leading-tight mt-1 mb-0.5 tabular-nums">
            {students.length}
          </div>
          <div className={`text-[13px] ${faintCls}`}>
            <span className="text-[#3ddc97] font-semibold">+{growth.thisMonth}</span> joined this month (last month +{growth.lastMonth})
          </div>
        </div>

        <div className={`rounded-2xl border p-4 sm:p-5 ${cardCls}`}>
          <div className={`text-[13px] font-semibold ${mutedCls}`}>Licence seats</div>
          <div className="text-[30px] font-bold tracking-tight leading-tight mt-1 mb-0.5 tabular-nums">
            {usedLic}{' '}
            <span className={`text-lg font-semibold ${faintCls}`}>/ {totalLic}</span>
          </div>
          <div className={`text-[13px] truncate ${faintCls}`} title={`${availLic} seats free · ${packageName}`}>
            {availLic} seats free · {validityStr}
          </div>
        </div>

        <div className={`rounded-2xl border p-4 sm:p-5 ${cardCls}`}>
          <div className={`text-[13px] font-semibold ${mutedCls}`}>Average score, recent tests</div>
          <div className="text-[30px] font-bold tracking-tight leading-tight mt-1 mb-0.5 tabular-nums">
            {testsAttemptedCount > 0 ? `${Math.round(avgRecent)}%` : '—'}
          </div>
          <div className={`text-[13px] ${faintCls}`}>
            {scoreDelta ? (
              <>
                <span className={scoreDelta.tone === 'up' ? 'text-[#3ddc97] font-semibold' : scoreDelta.tone === 'down' ? 'text-[#ff7a7a] font-semibold' : 'font-semibold'}>
                  {scoreDelta.text}
                </span>{' '}
                pts vs previous 3 tests
              </>
            ) : (
              `${testsAttemptedCount} test ${testsAttemptedCount === 1 ? 'submission' : 'submissions'} recorded`
            )}
          </div>
        </div>

        <div className={`rounded-2xl border p-4 sm:p-5 ${cardCls}`}>
          <div className={`text-[13px] font-semibold ${mutedCls}`}>Test participation</div>
          <div className="text-[30px] font-bold tracking-tight leading-tight mt-1 mb-0.5 tabular-nums">
            {students.length > 0 ? `${participationRate}%` : '—'}
          </div>
          <div className={`text-[13px] ${faintCls}`}>
            Share of enrolled students attempting tests
          </div>
        </div>
      </div>

      {/* 3. ENROLMENT CHART + NEEDS FOLLOW-UP */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.65fr_1fr] gap-3.5">
        <section className={`rounded-2xl border p-5 ${cardCls}`}>
          <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
            <div>
              <h3 className="text-[17px] font-bold tracking-tight">
                {growth.monotonic ? 'Enrolment grew every month this year' : `Student enrolment in ${currentYear}`}
              </h3>
              <p className={`text-[13px] mt-1 ${mutedCls}`}>
                Total enrolled students at month end (line) and new admissions each month (bars), Jan–Dec {currentYear}.
              </p>
            </div>
            <div className={`flex items-center gap-4 text-[12.5px] shrink-0 ${mutedCls}`}>
              <span className="inline-flex items-center gap-1.5">
                <i className="inline-block w-3.5 h-[3px] rounded bg-[#5b5cf0]" />
                Total enrolled
              </span>
              <span className="inline-flex items-center gap-1.5">
                <i className="inline-block w-3.5 h-2 rounded-xs bg-[#5b5cf0]/35" />
                New admissions
              </span>
            </div>
          </div>

          <EnrolmentGrowthChart growthSeries={growth.series} isDarkMode={isDarkMode} />
        </section>

        <section className={`rounded-2xl border p-5 flex flex-col ${cardCls}`}>
          <div className="flex items-start justify-between gap-3 mb-3">
            <div>
              <h3 className="text-[17px] font-bold tracking-tight">Needs follow-up</h3>
              <p className={`text-[13px] mt-1 ${mutedCls}`}>
                Students with score drops, low averages, or pending test activity.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleNavigate('students')}
              className={`rounded-[10px] border px-2.5 py-1.5 text-xs font-semibold shrink-0 cursor-pointer transition ${btnOutlineCls}`}
            >
              See all {followUpStudents.length}
            </button>
          </div>

          {followUpStudents.length > 0 ? (
            <div className="space-y-2 flex-1">
              {followUpStudents.slice(0, 6).map((st, idx) => (
                <button
                  key={st.student_id || st.id || idx}
                  type="button"
                  onClick={() => {
                    const sid = st.student_id || st.id;
                    navigate(
                      sid
                        ? `/institution/students/${sid}?from=overview`
                        : `/institution/students?search=${encodeURIComponent(st.name || '')}`
                    );
                  }}
                  className={`w-full text-left grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 rounded-xl border border-transparent transition cursor-pointer ${
                    isDarkMode ? 'bg-[rgba(255,122,122,0.12)] hover:border-[#5b5cf0]' : 'bg-[rgba(201,56,56,0.08)] hover:border-[#4b4ce0]'
                  }`}
                >
                  <span
                    className="h-8 w-8 rounded-full grid place-items-center text-xs font-bold text-white shrink-0"
                    style={{ backgroundColor: AVATAR_COLORS[idx % AVATAR_COLORS.length] }}
                  >
                    {getInitials(st.name)}
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-sm truncate">{st.name}</div>
                    <div className={`text-xs truncate ${mutedCls}`}>
                      {st.reason_label}: {st.reason_detail}
                    </div>
                  </div>
                  <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap ${
                    isDarkMode ? 'bg-[#16213f] text-[#a3aecb]' : 'bg-[#eef1f9] text-[#4f5a7a]'
                  }`}>
                    {st.batch_name || 'General'}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className={`flex-1 flex flex-col items-center justify-center py-8 text-center rounded-xl border border-dashed ${lineCls}`}>
              <Users className={`h-7 w-7 mb-2 opacity-60 ${faintCls}`} />
              <p className={`text-sm font-semibold ${mutedCls}`}>All enrolled students look on track</p>
              <p className={`text-xs mt-1 max-w-xs ${faintCls}`}>
                Students with score drops or missed assessments will appear here.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* 4. BATCHES AT A GLANCE + UPCOMING TESTS */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.65fr_1fr] gap-3.5">
        <section className={`rounded-2xl border p-5 ${cardCls}`}>
          <div className="flex items-start justify-between gap-3 mb-3">
            <div>
              <h3 className="text-[17px] font-bold tracking-tight">Batches at a glance</h3>
              <p className={`text-[13px] mt-1 ${mutedCls}`}>
                Average performance per batch. Select a batch row to open it.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleNavigate('batches')}
              className={`rounded-[10px] border px-2.5 py-1.5 text-xs font-semibold shrink-0 cursor-pointer transition ${btnOutlineCls}`}
            >
              Manage batches
            </button>
          </div>

          {batchRows.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className={`border-b ${lineCls}`}>
                    <th className={`text-left text-xs font-semibold py-2 px-2 ${faintCls}`}>Batch</th>
                    <th className={`text-left text-xs font-semibold py-2 px-2 hidden sm:table-cell ${faintCls}`}>Stream</th>
                    <th className={`text-right text-xs font-semibold py-2 px-2 ${faintCls}`}>Students</th>
                    <th className={`text-right text-xs font-semibold py-2 px-2 ${faintCls}`}>Avg score</th>
                    <th className={`text-right text-xs font-semibold py-2 px-2 ${faintCls}`}>Change</th>
                    <th className={`text-right text-xs font-semibold py-2 px-2 hidden sm:table-cell ${faintCls}`}>Improving</th>
                    <th className={`text-right text-xs font-semibold py-2 px-2 ${faintCls}`}>Follow-up</th>
                  </tr>
                </thead>
                <tbody>
                  {batchRows.map((b) => (
                    <tr
                      key={b.id}
                      onClick={() => navigate(`/institution/batches/${b.id}`)}
                      className={`border-b last:border-b-0 ${lineCls} ${rowHoverCls} transition cursor-pointer`}
                    >
                      <td className="py-2.5 px-2 font-semibold">{b.name}</td>
                      <td className="py-2.5 px-2 hidden sm:table-cell">
                        <span className={`inline-block text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full ${getStreamTagClasses(b.exam, isDarkMode)}`}>
                          {b.exam}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                        {b.students}/{b.seats}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                        <span className={`hidden sm:inline-block w-16 h-1.5 rounded-full align-middle mr-2 overflow-hidden ${isDarkMode ? 'bg-[#22305a]' : 'bg-[#dfe4f1]'}`}>
                          <span
                            className="block h-full rounded-full"
                            style={{ width: `${Math.max(3, b.avgScore)}%`, backgroundColor: getScoreColor(b.avgScore) }}
                          />
                        </span>
                        {b.avgScore}%
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                        {b.delta ? (
                          <span className={b.delta.tone === 'up' ? 'text-[#3ddc97] font-semibold' : b.delta.tone === 'down' ? 'text-[#ff7a7a] font-semibold' : ''}>
                            {b.delta.text}
                          </span>
                        ) : (
                          <span className={faintCls}>—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums hidden sm:table-cell">{b.improving}</td>
                      <td className="py-2.5 px-2 text-right tabular-nums">
                        {b.followup > 0 ? <span className="text-[#ff7a7a] font-semibold">{b.followup}</span> : '0'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className={`py-8 text-center text-sm ${mutedCls}`}>
              No active batches configured yet. Click <strong>Manage batches</strong> to create your first batch.
            </div>
          )}
        </section>

        <section className={`rounded-2xl border p-5 flex flex-col justify-between ${cardCls}`}>
          <div>
            <h3 className="text-[17px] font-bold tracking-tight">Upcoming tests</h3>
            <p className={`text-[13px] mt-1 mb-3 ${mutedCls}`}>Assigned & upcoming test schedule.</p>

            {upcomingTests.length > 0 ? (
              <div className="space-y-2">
                {upcomingTests.map((t) => {
                  const dayNum = t.date ? t.date.getDate() : '—';
                  const monthShort = t.date ? MONTHS[t.date.getMonth()] : 'CBT';
                  return (
                    <div
                      key={t.id}
                      className={`grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 rounded-xl border ${lineCls}`}
                    >
                      <div className="text-center leading-tight">
                        <div className="text-xl font-bold tabular-nums">{dayNum}</div>
                        <div className={`text-[11px] font-semibold uppercase ${faintCls}`}>{monthShort}</div>
                      </div>
                      <div className="min-w-0">
                        <div className="font-semibold text-sm truncate">{t.name}</div>
                        <div className={`text-xs truncate ${mutedCls}`}>
                          {t.source} · {t.duration} min
                        </div>
                      </div>
                      <span className={`inline-block text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap ${getStreamTagClasses(t.exam, isDarkMode)}`}>
                        {t.exam}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className={`py-8 text-center rounded-xl border border-dashed ${lineCls}`}>
                <Calendar className={`h-6 w-6 mx-auto mb-2 opacity-60 ${faintCls}`} />
                <p className={`text-sm font-semibold ${mutedCls}`}>No tests scheduled ahead</p>
                <p className={`text-xs mt-1 ${faintCls}`}>Assign tests from your test series or question bank.</p>
              </div>
            )}
          </div>

          <div className="mt-4">
            <button
              type="button"
              onClick={() => handleNavigate('test-series')}
              className={`inline-flex items-center gap-2 rounded-[10px] border px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${btnOutlineCls}`}
            >
              <span>Manage test assignments</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
