import { useState, useMemo, useEffect } from 'react';
import { BookOpen, RefreshCw, Loader2, ArrowRight, FileText, Filter, Award } from 'lucide-react';
import { CustomSelectDropdown } from '../../ui.jsx';
import { institutionDashboardService } from '../../../lib/services.js';
import {
  DRONA_ANALYTICS,
  getFilteredDronaAnalytics,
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

const EMPTY_ANALYTICS = {
  total_students: 0,
  active_participating_students: 0,
  total_attempts: 0,
  average_score: 0,
  last3_avg: 0,
  score_change: null,
  highest_score: 0,
  participation_rate: 0,
  subject_performance: [],
  chapter_performance: [],
  batch_performance: [],
  paper_results: [],
};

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

/**
 * Calm progress-oriented institute Analytics page matching the redesigned SS Classes portal.
 */
export default function AnalyticsTab({
  institution = null,
  analytics = {},
  rankings = [],
  batches = [],
  availableTests = [],
  instId,
  isDarkMode = true,
  onNavigatePath,
}) {
  const safeBatches = Array.isArray(batches) ? batches : [];
  const safeTests = Array.isArray(availableTests) ? availableTests : [];
  const safeRankings = Array.isArray(rankings) ? rankings : [];

  const resolveInstMeta = () => {
    if (institution) return institution;
    try {
      const saved =
        localStorage.getItem('edvedum_active_institution') ||
        localStorage.getItem('edvedum_active_school');
      if (saved) return JSON.parse(saved);
    } catch (_) {}
    return null;
  };
  const activeInstMeta = resolveInstMeta();
  const isDronaDemo = isDronaDemoInstitution(activeInstMeta, instId);

  const [selectedBatch, setSelectedBatch] = useState('All');
  const [selectedTest, setSelectedTest] = useState('All');
  const [currentAnalytics, setCurrentAnalytics] = useState(() =>
    analytics && analytics.total_attempts > 0
      ? analytics
      : isDronaDemo
        ? DRONA_ANALYTICS
        : { ...EMPTY_ANALYTICS, ...(analytics || {}) }
  );
  const [loading, setLoading] = useState(false);

  const resolveInstId = () => {
    if (instId && !Number.isNaN(Number(instId))) return Number(instId);
    const savedId = Number(activeInstMeta?.id || activeInstMeta?.institution_id);
    if (savedId && !Number.isNaN(savedId) && savedId > 0) return savedId;
    return 1;
  };
  const activeInstId = resolveInstId();

  useEffect(() => {
    if (analytics && Object.keys(analytics).length > 0 && analytics.total_attempts > 0) {
      setCurrentAnalytics(analytics);
    } else if (isDronaDemo) {
      setCurrentAnalytics(DRONA_ANALYTICS);
    } else {
      setCurrentAnalytics({ ...EMPTY_ANALYTICS, ...(analytics || {}) });
    }
  }, [analytics, isDronaDemo]);

  const fetchFilteredAnalytics = async (testVal, batchVal) => {
    setLoading(true);
    try {
      const params = {};
      if (testVal && testVal !== 'All') params.test_id = testVal;
      if (batchVal && batchVal !== 'All') params.batch_id = batchVal;

      let res = null;
      if (activeInstId) {
        try {
          res = await institutionDashboardService.analytics(activeInstId, params);
        } catch (_) {}
      }

      if (res?.analytics && (res.analytics.total_attempts > 0 || !isDronaDemo)) {
        setCurrentAnalytics(res.analytics);
      } else if (isDronaDemo) {
        setCurrentAnalytics(getFilteredDronaAnalytics(testVal, batchVal));
      } else {
        setCurrentAnalytics(EMPTY_ANALYTICS);
      }
    } catch (_) {
      if (isDronaDemo) {
        setCurrentAnalytics(getFilteredDronaAnalytics(testVal, batchVal));
      } else {
        setCurrentAnalytics(EMPTY_ANALYTICS);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleTestChange = (val) => {
    setSelectedTest(val);
    fetchFilteredAnalytics(val, selectedBatch);
  };

  const handleBatchChange = (val) => {
    setSelectedBatch(val);
    fetchFilteredAnalytics(selectedTest, val);
  };

  const handleNavigate = (path) => {
    if (typeof onNavigatePath === 'function') {
      onNavigatePath(path);
    }
  };

  const theme = getInstitutionTheme(isDarkMode);

  const subjectBreakdown = useMemo(() => {
    if (!Array.isArray(currentAnalytics?.subject_performance)) return [];
    return currentAnalytics.subject_performance.map((s, idx) => {
      const rawAcc = s.accuracy_rate ?? s.accuracy ?? s.avg_score ?? s.score ?? 0;
      const rawScore = s.avg_score ?? s.score ?? rawAcc;
      return {
        subject: s.subject || `Subject ${idx + 1}`,
        accuracy: Math.max(0, Math.min(100, Number(rawAcc) || 0)),
        score: Math.max(0, Math.min(100, Number(rawScore) || 0)),
        tests: Number(s.tests_count ?? s.tests ?? 0),
      };
    });
  }, [currentAnalytics?.subject_performance]);

  const chapterRows = useMemo(() => {
    if (!Array.isArray(currentAnalytics?.chapter_performance)) return [];
    return currentAnalytics.chapter_performance.map((c, idx) => ({
      id: `${c.subject || 'gen'}-${c.chapter || idx}`,
      chapter: c.chapter || 'General',
      subject: c.subject || 'General',
      accuracy: Math.max(0, Math.min(100, Number(c.accuracy_rate ?? c.accuracy ?? 0) || 0)),
      attempted: Number(c.attempted_count || 0),
    }));
  }, [currentAnalytics?.chapter_performance]);

  const batchComparisonRows = useMemo(() => {
    const perfRows = Array.isArray(currentAnalytics?.batch_performance)
      ? currentAnalytics.batch_performance
      : [];
    const batchLookup = new Map(safeBatches.map((b) => [Number(b.id), b]));
    return perfRows.map((b) => {
      const meta = b.batch_id ? batchLookup.get(Number(b.batch_id)) : null;
      const total = Number(b.total_students ?? meta?.student_count ?? 0);
      const active = Number(b.active_students ?? 0);
      const part =
        b.participation_rate !== undefined && b.participation_rate !== null
          ? Number(b.participation_rate)
          : total > 0
            ? Math.min(100, Math.round((active / total) * 100))
            : 0;
      return {
        batch_id: b.batch_id ?? meta?.id,
        batch_name: b.batch_name || meta?.batch_name || meta?.name || 'Default Batch',
        exam: normalizeStreamLabel(b.target_exam || meta?.target_exam || 'General'),
        total_students: total,
        active_students: active,
        avg_score: Number(b.avg_score || 0),
        delta: formatDelta(b.score_change),
        participation_rate: part,
      };
    });
  }, [currentAnalytics?.batch_performance, safeBatches]);

  const paperRows = useMemo(() => {
    if (!Array.isArray(currentAnalytics?.paper_results)) return [];
    return currentAnalytics.paper_results;
  }, [currentAnalytics?.paper_results]);

  const totalAttempts = Number(currentAnalytics?.total_attempts || 0);
  const recentAvg =
    currentAnalytics?.last3_avg !== undefined && currentAnalytics?.last3_avg !== null && totalAttempts > 0
      ? Number(currentAnalytics.last3_avg)
      : Number(currentAnalytics?.average_score || 0);
  const highestScore = Number(currentAnalytics?.highest_score || 0);
  const participationRate = Number(currentAnalytics?.participation_rate || 0);
  const totalStudents = Number(currentAnalytics?.total_students || 0);
  const activeStudents = Number(currentAnalytics?.active_participating_students || 0);
  const scoreDelta = formatDelta(currentAnalytics?.score_change);

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* 1. HEADER & FILTERS */}
      <section className="flex flex-wrap items-end justify-between gap-4 pt-1 pb-1">
        <div className="max-w-2xl space-y-1">
          <h2 className={`text-2xl sm:text-[30px] font-bold tracking-tight leading-tight ${theme.titleCls}`}>
            Institute performance
          </h2>
          <p className={`text-sm sm:text-[15px] leading-relaxed ${theme.mutedCls}`}>
            Subject, batch and chapter results across all streams.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
          <CustomSelectDropdown
            value={selectedTest}
            onChange={handleTestChange}
            options={[
              { value: 'All', label: 'All Tests & Assessments' },
              ...safeTests.map((t) => ({
                value: String(t.id),
                label: t.title || t.name || t.test_name || `Test #${t.id}`,
              })),
            ]}
            isDarkMode={isDarkMode}
            icon={FileText}
            className="w-full sm:w-56"
          />

          <CustomSelectDropdown
            value={selectedBatch}
            onChange={handleBatchChange}
            options={[
              { value: 'All', label: 'All Batches' },
              ...safeBatches.map((b) => ({
                value: String(b.id || b.batch_name || b.name),
                label: b.batch_name || b.name,
              })),
            ]}
            isDarkMode={isDarkMode}
            icon={Filter}
            className="w-full sm:w-48"
          />

          <button
            type="button"
            onClick={() => fetchFilteredAnalytics(selectedTest, selectedBatch)}
            disabled={loading}
            aria-label="Refresh analytics"
            title="Refresh analytics"
            className={`h-[42px] w-[42px] rounded-[10px] border transition cursor-pointer inline-flex items-center justify-center shrink-0 ${theme.btnOutlineCls}`}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-[#5b5cf0]' : ''}`} />
          </button>
        </div>
      </section>

      {/* 2. KPI STRIP */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className={`rounded-2xl border p-4 sm:p-5 ${theme.cardCls}`}>
          <div className={`text-[13px] font-semibold ${theme.mutedCls}`}>Average score, recent tests</div>
          <div className="text-[30px] font-bold tracking-tight leading-tight mt-1 mb-0.5 tabular-nums">
            {totalAttempts > 0 || recentAvg > 0 ? `${Math.round(recentAvg)}%` : '—'}
          </div>
          <div className={`text-[13px] ${theme.faintCls}`}>
            {scoreDelta ? (
              <>
                <span
                  className={
                    scoreDelta.tone === 'up'
                      ? 'text-[#3ddc97] font-semibold'
                      : scoreDelta.tone === 'down'
                        ? 'text-[#ff7a7a] font-semibold'
                        : 'font-semibold'
                  }
                >
                  {scoreDelta.text}
                </span>{' '}
                pts vs earlier tests
              </>
            ) : (
              'National benchmark: 74.5%'
            )}
          </div>
        </div>

        <div className={`rounded-2xl border p-4 sm:p-5 ${theme.cardCls}`}>
          <div className={`text-[13px] font-semibold ${theme.mutedCls}`}>Top test score</div>
          <div className="text-[30px] font-bold tracking-tight leading-tight mt-1 mb-0.5 tabular-nums">
            {totalAttempts > 0 || highestScore > 0 ? `${Math.round(highestScore)}%` : '—'}
          </div>
          <div className={`text-[13px] ${theme.faintCls}`}>Highest individual mock score</div>
        </div>

        <div className={`rounded-2xl border p-4 sm:p-5 ${theme.cardCls}`}>
          <div className={`text-[13px] font-semibold ${theme.mutedCls}`}>Test participation</div>
          <div className="text-[30px] font-bold tracking-tight leading-tight mt-1 mb-0.5 tabular-nums">
            {totalStudents > 0 || participationRate > 0 ? `${Math.round(participationRate)}%` : '—'}
          </div>
          <div className={`text-[13px] ${theme.faintCls}`}>
            {totalStudents > 0
              ? `${activeStudents} of ${totalStudents} students attempted`
              : 'Share of enrolled students attempting'}
          </div>
        </div>

        <div className={`rounded-2xl border p-4 sm:p-5 ${theme.cardCls}`}>
          <div className={`text-[13px] font-semibold ${theme.mutedCls}`}>Tests attempted</div>
          <div className="text-[30px] font-bold tracking-tight leading-tight mt-1 mb-0.5 tabular-nums">
            {totalAttempts}
          </div>
          <div className={`text-[13px] ${theme.faintCls}`}>
            Across {batchComparisonRows.length || safeBatches.length} {(batchComparisonRows.length || safeBatches.length) === 1 ? 'batch' : 'batches'}
          </div>
        </div>
      </div>

      {/* 3. SUBJECT ACCURACY + CHAPTERS TO REVISIT */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
        <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
          <div className="flex items-start justify-between gap-2 mb-3">
            <div>
              <h3 className="text-[17px] font-bold tracking-tight">Subject accuracy, recent tests</h3>
              <p className={`text-[13px] mt-1 ${theme.mutedCls}`}>All students who attempted.</p>
            </div>
            {loading && <Loader2 className="h-4 w-4 animate-spin text-[#5b5cf0] shrink-0 mt-1" />}
          </div>

          {subjectBreakdown.length > 0 ? (
            <div className="space-y-1">
              {subjectBreakdown.map((sb) => (
                <div
                  key={sb.subject}
                  title={`${sb.subject}: ${Math.round(sb.accuracy)}% accuracy · Avg score ${Math.round(sb.score)}% · ${sb.tests} test(s)`}
                  className="grid grid-cols-[110px_minmax(0,1fr)_52px] sm:grid-cols-[120px_minmax(0,1fr)_54px] items-center gap-3 py-1.5 text-sm"
                >
                  <span className="font-medium truncate">{sb.subject}</span>
                  <span className={`h-2.5 rounded-full relative overflow-hidden ${theme.trackBgCls}`}>
                    <span
                      className="block h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(2, sb.accuracy)}%`,
                        backgroundColor: getScoreColor(sb.accuracy, isDarkMode),
                      }}
                    />
                  </span>
                  <span className="text-right tabular-nums whitespace-nowrap font-semibold">
                    {Math.round(sb.accuracy)}%
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className={`py-8 text-center rounded-xl border border-dashed ${theme.lineCls}`}>
              <BookOpen className={`h-6 w-6 mx-auto mb-2 opacity-60 ${theme.faintCls}`} />
              <p className={`text-sm font-semibold ${theme.mutedCls}`}>No subject attempt data yet</p>
              <p className={`text-xs mt-1 max-w-xs mx-auto ${theme.faintCls}`}>
                Subject accuracy bars populate automatically as students submit CBT tests.
              </p>
            </div>
          )}
        </section>

        <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
          <div className="mb-3">
            <h3 className="text-[17px] font-bold tracking-tight">Chapters to revisit</h3>
            <p className={`text-[13px] mt-1 ${theme.mutedCls}`}>Lowest average accuracy across the institute.</p>
          </div>

          {chapterRows.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className={`border-b ${theme.lineCls}`}>
                    <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Chapter</th>
                    <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Subject</th>
                    <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Accuracy</th>
                  </tr>
                </thead>
                <tbody>
                  {chapterRows.map((ch) => (
                    <tr key={ch.id} className={`border-b last:border-b-0 ${theme.lineCls}`}>
                      <td className="py-2.5 px-2 font-medium">{ch.chapter}</td>
                      <td className={`py-2.5 px-2 ${theme.mutedCls}`}>{ch.subject}</td>
                      <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                        <ScoreMeter value={ch.accuracy} isDarkMode={isDarkMode} />
                        {Math.round(ch.accuracy)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className={`py-8 text-center rounded-xl border border-dashed ${theme.lineCls}`}>
              <BookOpen className={`h-6 w-6 mx-auto mb-2 opacity-60 ${theme.faintCls}`} />
              <p className={`text-sm font-semibold ${theme.mutedCls}`}>No chapter breakdown available yet</p>
              <p className={`text-xs mt-1 max-w-xs mx-auto ${theme.faintCls}`}>
                Weak chapters appear here once students attempt chapter-tagged questions.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* 4. BATCH COMPARISON */}
      <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div>
            <h3 className="text-[17px] font-bold tracking-tight">Batch comparison</h3>
            <p className={`text-[13px] mt-1 ${theme.mutedCls}`}>
              Average of recent tests, with change against earlier tests. Select a batch to view details.
            </p>
          </div>
          {typeof onNavigatePath === 'function' && (
            <button
              type="button"
              onClick={() => handleNavigate('/institution/batches')}
              className={`rounded-[10px] border px-2.5 py-1.5 text-xs font-semibold shrink-0 cursor-pointer transition ${theme.btnOutlineCls}`}
            >
              Manage batches
            </button>
          )}
        </div>

        {batchComparisonRows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className={`border-b ${theme.lineCls}`}>
                  <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Batch</th>
                  <th className={`text-left text-xs font-semibold py-2 px-2 hidden sm:table-cell ${theme.faintCls}`}>Stream</th>
                  <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Students</th>
                  <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Avg score</th>
                  <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Change</th>
                  <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Participation</th>
                </tr>
              </thead>
              <tbody>
                {batchComparisonRows.map((b, idx) => (
                  <tr
                    key={b.batch_id || b.batch_name || idx}
                    onClick={() => b.batch_id && handleNavigate(`/institution/batches/${b.batch_id}`)}
                    className={`border-b last:border-b-0 ${theme.lineCls} ${
                      b.batch_id && typeof onNavigatePath === 'function' ? `${theme.rowHoverCls} cursor-pointer` : ''
                    } transition`}
                  >
                    <td className="py-2.5 px-2 font-semibold">{b.batch_name}</td>
                    <td className="py-2.5 px-2 hidden sm:table-cell">
                      <span className={`inline-block text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full ${getStreamTagClasses(b.exam, isDarkMode)}`}>
                        {b.exam}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">{b.total_students}</td>
                    <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                      <ScoreMeter value={b.avg_score} isDarkMode={isDarkMode} className="hidden sm:inline-block w-[70px] h-1.5" />
                      {Math.round(b.avg_score)}%
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                      {b.delta ? (
                        <span
                          className={
                            b.delta.tone === 'up'
                              ? 'text-[#3ddc97] font-semibold'
                              : b.delta.tone === 'down'
                                ? 'text-[#ff7a7a] font-semibold'
                                : ''
                          }
                        >
                          {b.delta.text}
                        </span>
                      ) : (
                        <span className={theme.faintCls}>—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                      {Math.round(b.participation_rate)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className={`py-8 text-center text-sm ${theme.mutedCls}`}>
            No batch comparison records found for the selected filters.
          </div>
        )}
      </section>

      {/* 5. MY PAPERS RESULTS */}
      <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
        <div className="mb-3">
          <h3 className="text-[17px] font-bold tracking-tight">My Papers results</h3>
          <p className={`text-[13px] mt-1 ${theme.mutedCls}`}>
            Online papers created by your institution. PDF papers have no automatic results.
          </p>
        </div>

        {paperRows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className={`border-b ${theme.lineCls}`}>
                  <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Paper</th>
                  <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Batches</th>
                  <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Submitted</th>
                  <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Avg score</th>
                </tr>
              </thead>
              <tbody>
                {paperRows.map((p) => (
                  <tr key={p.id} className={`border-b last:border-b-0 ${theme.lineCls}`}>
                    <td className="py-2.5 px-2 font-semibold">{p.title}</td>
                    <td className={`py-2.5 px-2 ${theme.mutedCls}`}>
                      {p.batch_names ? p.batch_names : <span className={theme.faintCls}>Not assigned</span>}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                      {p.is_pdf_only
                        ? 'Not tracked'
                        : p.expected_students > 0
                          ? `${p.submitted_count} / ${p.expected_students}`
                          : p.submitted_count}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                      {p.is_pdf_only ? (
                        <span className={`inline-block text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full ${theme.panel2Cls}`}>
                          PDF · Not an online test
                        </span>
                      ) : (
                        <>
                          <ScoreMeter value={p.avg_score} isDarkMode={isDarkMode} className="hidden sm:inline-block w-[70px] h-1.5" />
                          {Math.round(Number(p.avg_score || 0))}%
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className={`py-7 text-center rounded-xl border border-dashed ${theme.lineCls}`}>
            <p className={`text-sm font-semibold ${theme.mutedCls}`}>No custom papers created yet</p>
            <p className={`text-xs mt-1 ${theme.faintCls}`}>
              Create online papers from the Question Bank or custom builder to see batch submission results here.
            </p>
          </div>
        )}
      </section>

      {/* 6. TOP PERFORMING STUDENTS SNAPSHOT */}
      {safeRankings.length > 0 && (
        <section className={`rounded-2xl border p-5 ${theme.cardCls}`}>
          <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
            <div>
              <h3 className="text-[17px] font-bold tracking-tight flex items-center gap-2">
                <Award className="h-4.5 w-4.5 text-[#f6b54a]" />
                <span>Top performing students</span>
              </h3>
              <p className={`text-[13px] mt-1 ${theme.mutedCls}`}>
                Leading performers across evaluated tests. Open Rankings for full cohort benchmarking.
              </p>
            </div>
            {typeof onNavigatePath === 'function' && (
              <button
                type="button"
                onClick={() => handleNavigate('/institution/rankings')}
                className={`inline-flex items-center gap-1.5 rounded-[10px] border px-2.5 py-1.5 text-xs font-semibold shrink-0 cursor-pointer transition ${theme.btnOutlineCls}`}
              >
                <span>Open rankings</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className={`border-b ${theme.lineCls}`}>
                  <th className={`text-right text-xs font-semibold py-2 px-2 w-14 ${theme.faintCls}`}>Rank</th>
                  <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Student</th>
                  <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Score</th>
                  <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Percentage</th>
                </tr>
              </thead>
              <tbody>
                {safeRankings.slice(0, 6).map((r, i) => {
                  const sid = r.student_id || r.id;
                  const name = r.student_name || r.name || 'Student';
                  const roll = r.roll_number || r.rollNo || '—';
                  const batchName = r.batch_name || r.batch || 'General';
                  const pctVal = Number(r.percentage ?? 0);
                  const canOpen = Boolean(sid) && typeof onNavigatePath === 'function';
                  return (
                    <tr
                      key={sid || `${roll}-${i}`}
                      onClick={() => {
                        if (canOpen) {
                          const qs = selectedTest && selectedTest !== 'All'
                            ? `?from=analytics&testId=${encodeURIComponent(selectedTest)}`
                            : '?from=analytics';
                          handleNavigate(`/institution/students/${sid}${qs}`);
                        }
                      }}
                      className={`border-b last:border-b-0 ${theme.lineCls} ${
                        canOpen ? `${theme.rowHoverCls} cursor-pointer` : ''
                      } transition`}
                    >
                      <td className="py-2.5 px-2 text-right tabular-nums font-bold">
                        #{r.institute_rank || i + 1}
                      </td>
                      <td className="py-2.5 px-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="h-8 w-8 rounded-full grid place-items-center text-xs font-bold text-white shrink-0"
                            style={{ backgroundColor: AVATAR_COLORS[i % AVATAR_COLORS.length] }}
                          >
                            {getInitials(name)}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold leading-tight truncate">{name}</div>
                            <div className={`text-xs truncate ${theme.faintCls}`}>
                              {roll} · {batchName}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                        {r.score !== undefined ? `${r.score} / ${r.max_marks || 720}` : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                        {r.percentage !== undefined ? (
                          <>
                            <ScoreMeter value={pctVal} isDarkMode={isDarkMode} className="hidden sm:inline-block w-[70px] h-1.5" />
                            {pctVal}%
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
