import { useState, useMemo, useEffect } from 'react';
import {
  BarChart3,
  TrendingUp,
  Award,
  BookOpen,
  Activity,
  Layers,
  FileText,
  Filter,
  Loader2,
  RefreshCw,
  Users,
  Target
} from 'lucide-react';
import { CustomSelectDropdown } from '../../ui.jsx';
import { institutionDashboardService } from '../../../lib/services.js';
import { DRONA_ANALYTICS, getFilteredDronaAnalytics, isDronaDemoInstitution } from '../../../data/dronaAcademyDemoData.js';

const EMPTY_ANALYTICS = {
  total_students: 0,
  total_attempts: 0,
  average_score: 0,
  highest_score: 0,
  participation_rate: 0,
  subject_performance: [],
};

export default function AnalyticsTab({
  institution = null,
  analytics = {},
  rankings = [],
  batches = [],
  availableTests = [],
  instId,
  isDarkMode = true,
}) {
  const safeBatches = Array.isArray(batches) ? batches : [];
  const safeTests = Array.isArray(availableTests) ? availableTests : [];
  const safeRankings = Array.isArray(rankings) ? rankings : [];

  const resolveInstMeta = () => {
    if (institution) return institution;
    try {
      const saved = localStorage.getItem('edvedum_active_institution') || localStorage.getItem('edvedum_active_school');
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return null;
  };
  const activeInstMeta = resolveInstMeta();
  const isDronaDemo = isDronaDemoInstitution(activeInstMeta, instId);

  const [selectedBatch, setSelectedBatch] = useState('All');
  const [selectedTest, setSelectedTest] = useState('All');
  const [currentAnalytics, setCurrentAnalytics] = useState(
    analytics && analytics.total_attempts > 0
      ? analytics
      : (isDronaDemo ? DRONA_ANALYTICS : { ...EMPTY_ANALYTICS, ...(analytics || {}) })
  );
  const [loading, setLoading] = useState(false);

  const resolveInstId = () => {
    if (instId && !isNaN(Number(instId))) return Number(instId);
    const savedId = Number(activeInstMeta?.id || activeInstMeta?.institution_id);
    if (savedId && !isNaN(savedId) && savedId > 0) return savedId;
    return 1;
  };
  const activeInstId = resolveInstId();

  // Sync prop changes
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
        const filtered = getFilteredDronaAnalytics(testVal, batchVal);
        setCurrentAnalytics(filtered);
      } else {
        setCurrentAnalytics(EMPTY_ANALYTICS);
      }
    } catch (err) {
      if (isDronaDemo) {
        const filtered = getFilteredDronaAnalytics(testVal, batchVal);
        setCurrentAnalytics(filtered);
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

  const subjectBreakdown = useMemo(() => {
    if (Array.isArray(currentAnalytics?.subject_performance) && currentAnalytics.subject_performance.length > 0) {
      const darkColors = [
        'text-cyan-400 bg-cyan-500/10 border-cyan-500/20',
        'text-purple-400 bg-purple-500/10 border-purple-500/20',
        'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
        'text-amber-400 bg-amber-500/10 border-amber-500/20',
        'text-rose-400 bg-rose-500/10 border-rose-500/20',
        'text-indigo-400 bg-indigo-500/10 border-indigo-500/20',
      ];
      const lightColors = [
        'text-blue-700 bg-blue-50 border-blue-200 font-bold',
        'text-purple-700 bg-purple-50 border-purple-200 font-bold',
        'text-emerald-700 bg-emerald-50 border-emerald-200 font-bold',
        'text-amber-800 bg-amber-50 border-amber-200 font-bold',
        'text-rose-700 bg-rose-50 border-rose-200 font-bold',
        'text-indigo-700 bg-indigo-50 border-indigo-200 font-bold',
      ];

      const formatPercent = (val) => {
        if (val === null || val === undefined || val === '') return '0%';
        const str = String(val).trim();
        return str.endsWith('%') ? str : `${str}%`;
      };

      return currentAnalytics.subject_performance.map((s, i) => {
        const testsCount = Number(s.tests_count ?? s.tests ?? 0);
        return {
          subject: s.subject || `Subject ${i + 1}`,
          score: formatPercent(s.avg_score ?? s.score),
          accuracy: formatPercent(s.accuracy_rate ?? s.accuracy),
          tests: testsCount,
          color: isDarkMode ? darkColors[i % darkColors.length] : lightColors[i % lightColors.length],
        };
      });
    }

    return [];
  }, [currentAnalytics?.subject_performance, isDarkMode]);

  const batchPerformance = useMemo(() => {
    return Array.isArray(currentAnalytics?.batch_performance) ? currentAnalytics.batch_performance : [];
  }, [currentAnalytics?.batch_performance]);

  const hasData = Boolean(
    (currentAnalytics?.total_attempts || 0) > 0 ||
    safeRankings.length > 0 ||
    batchPerformance.length > 0 ||
    subjectBreakdown.length > 0
  );

  const textMutedClass = isDarkMode ? 'text-slate-400' : 'text-slate-600 font-semibold';
  const textSubtleClass = isDarkMode ? 'text-slate-400' : 'text-slate-500 font-medium';

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      
      {/* =========================================================================
          1. HEADER CARD WITH FILTERS
         ========================================================================= */}
      <div
        className={`rounded-3xl border p-5 sm:p-6 shadow-sm space-y-4 ${
          isDarkMode ? 'bg-[#0E1726] border-slate-800 text-white' : 'bg-white border-slate-200/90 text-slate-900'
        }`}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold border mb-2 ${
              isDarkMode ? 'bg-slate-800 text-slate-300 border-slate-700' : 'bg-slate-100 text-slate-700 border-slate-200'
            }`}>
              <Activity className="h-3.5 w-3.5" />
              <span>Academic Performance Insights</span>
            </div>
            <h2 className={`text-xl sm:text-2xl font-black tracking-tight ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              Institution Performance & Subject Analytics
            </h2>
            <p className={`text-xs mt-1 ${textMutedClass}`}>
              Real-time score distribution, batch benchmarks, subject mastery, and attempt accuracy trends.
            </p>
          </div>

          {/* DYNAMIC FILTERS */}
          <div className="flex flex-col sm:flex-row items-center gap-3">
            <CustomSelectDropdown
              value={selectedTest}
              onChange={handleTestChange}
              options={[
                { value: 'All', label: 'All Tests & Assessments' },
                ...safeTests.map((t) => ({
                  value: String(t.id),
                  label: t.title || t.name || `Test #${t.id}`,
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
                  value: b.batch_name || b.name || String(b.id),
                  label: b.batch_name || b.name,
                })),
              ]}
              isDarkMode={isDarkMode}
              icon={Filter}
              className="w-full sm:w-48"
            />

            <button
              onClick={() => fetchFilteredAnalytics(selectedTest, selectedBatch)}
              disabled={loading}
              title="Refresh Analytics"
              className={`p-2.5 rounded-xl border transition cursor-pointer flex items-center justify-center ${
                isDarkMode
                  ? 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800'
                  : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200 shadow-2xs'
              }`}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-indigo-500' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* =========================================================================
          2. HIGH-CONTRAST STATS OVERVIEW CARDS
         ========================================================================= */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
        
        {/* KPI 1: MEAN ACCURACY */}
        <div
          className={`p-6 rounded-3xl border transition shadow-sm ${
            isDarkMode ? 'bg-[#0B1730] border-slate-800' : 'bg-white border-slate-200/90'
          }`}
        >
          <span className={`text-xs font-black uppercase tracking-wider block mb-1 ${
            isDarkMode ? 'text-slate-400' : 'text-slate-600'
          }`}>
            Institute Mean Accuracy
          </span>
          <p className="text-3xl font-black text-indigo-600 dark:text-indigo-400">
            {currentAnalytics.average_score !== undefined
              ? `${currentAnalytics.average_score}%`
              : (isDronaDemo ? '81.2%' : '0%')}
          </p>
          <p className={`text-[11px] mt-1.5 font-medium ${
            isDarkMode ? 'text-slate-400' : 'text-slate-600'
          }`}>
            National Benchmark: <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>74.5%</strong>
          </p>
        </div>

        {/* KPI 2: TOP TEST SCORE */}
        <div
          className={`p-6 rounded-3xl border transition shadow-sm ${
            isDarkMode ? 'bg-[#0B1730] border-slate-800' : 'bg-white border-slate-200/90'
          }`}
        >
          <span className={`text-xs font-black uppercase tracking-wider block mb-1 ${
            isDarkMode ? 'text-slate-400' : 'text-slate-600'
          }`}>
            Top Test Score
          </span>
          <p className="text-3xl font-black text-indigo-600 dark:text-indigo-400">
            {currentAnalytics.highest_score !== undefined
              ? `${currentAnalytics.highest_score}%`
              : (isDronaDemo ? '95.1%' : '0%')}
          </p>
          <p className={`text-[11px] mt-1.5 font-medium ${
            isDarkMode ? 'text-slate-400' : 'text-slate-600'
          }`}>
            Highest individual mock score
          </p>
        </div>

        {/* KPI 3: ACTIVE PARTICIPATION RATE */}
        <div
          className={`p-6 rounded-3xl border transition shadow-sm ${
            isDarkMode ? 'bg-[#0B1730] border-slate-800' : 'bg-white border-slate-200/90'
          }`}
        >
          <span className={`text-xs font-black uppercase tracking-wider block mb-1 ${
            isDarkMode ? 'text-slate-400' : 'text-slate-600'
          }`}>
            Active Participation Rate
          </span>
          <p className="text-3xl font-black text-indigo-600 dark:text-indigo-400">
            {currentAnalytics.participation_rate !== undefined
              ? `${currentAnalytics.participation_rate}%`
              : (isDronaDemo ? '92.4%' : '0%')}
          </p>
          <p className={`text-[11px] mt-1.5 font-medium ${
            isDarkMode ? 'text-slate-400' : 'text-slate-600'
          }`}>
            Enrolled student attempt ratio
          </p>
        </div>
      </div>

      {/* =========================================================================
          3. SUBJECT MASTERY BREAKDOWN CARDS
         ========================================================================= */}
      <div
        className={`rounded-3xl border p-6 space-y-4 shadow-sm ${
          isDarkMode
            ? 'bg-[#0B1730] border-slate-800 text-white'
            : 'bg-white border-slate-200/90 text-slate-900'
        }`}
      >
        <div className="flex items-center justify-between">
          <h3
            className={`text-base font-black flex items-center gap-2 ${
              isDarkMode ? 'text-white' : 'text-slate-900'
            }`}
          >
            <BookOpen className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <span>Subject-Wise Performance & Accuracy</span>
          </h3>
          {loading && <Loader2 className="h-4 w-4 animate-spin text-cyan-500" />}
        </div>

        {subjectBreakdown.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {subjectBreakdown.map((sb, idx) => (
              <div
                key={idx}
                className={`p-5 rounded-2xl border transition ${
                  isDarkMode ? 'bg-slate-900/60 border-slate-800' : 'bg-slate-50 border-slate-200/90 shadow-2xs'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className={`px-3 py-1 rounded-xl text-xs font-black uppercase border ${sb.color}`}>
                    {sb.subject}
                  </span>
                  <span className={`text-xs font-bold ${
                    isDarkMode ? 'text-slate-400' : 'text-slate-600'
                  }`}>
                    {sb.tests} {sb.tests === 1 ? 'Test' : 'Tests'} Evaluated
                  </span>
                </div>
                
                <div className="flex justify-between items-end mt-4 pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
                  <div>
                    <span className={`text-[10px] uppercase font-black block ${
                      isDarkMode ? 'text-slate-400' : 'text-slate-600'
                    }`}>
                      Avg Subject Score
                    </span>
                    <span
                      className={`text-xl font-black ${isDarkMode ? 'text-white' : 'text-slate-900'}`}
                    >
                      {sb.score}
                    </span>
                  </div>
                  
                  <div className="text-right">
                    <span className={`text-[10px] uppercase font-black block ${
                      isDarkMode ? 'text-slate-400' : 'text-slate-600'
                    }`}>
                      Accuracy Rate
                    </span>
                    <span className="text-base font-black text-emerald-600 dark:text-emerald-400">
                      {sb.accuracy}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className={`py-10 text-center rounded-2xl border border-dashed ${
            isDarkMode ? 'border-slate-800 text-slate-400 bg-slate-950/20' : 'border-slate-200 text-slate-500 bg-slate-50/50'
          }`}>
            <BookOpen className="h-8 w-8 mx-auto mb-2 opacity-40 text-cyan-500" />
            <p className="text-sm font-bold">No subject-wise attempt data recorded yet</p>
            <p className="text-xs opacity-75 mt-0.5">Subject performance and accuracy will automatically calculate once students attempt subject tests.</p>
          </div>
        )}
      </div>

      {/* =========================================================================
          4. BATCH PERFORMANCE COMPARISON TABLE
         ========================================================================= */}
      {batchPerformance.length > 0 && (
        <div
          className={`rounded-3xl border overflow-hidden p-6 space-y-4 shadow-sm ${
            isDarkMode
              ? 'bg-[#0B1730] border-slate-800 text-white'
              : 'bg-white border-slate-200/90 text-slate-900'
          }`}
        >
          <h3 className={`text-base font-black flex items-center gap-2 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
            <Layers className="h-4.5 w-4.5 text-purple-600 dark:text-purple-400" />
            <span>Batch Performance Comparison</span>
          </h3>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead
                className={`border-b text-[11px] font-black uppercase tracking-wider ${
                  isDarkMode
                    ? 'border-slate-800 text-slate-400 bg-slate-950/60'
                    : 'border-slate-200 text-slate-700 bg-slate-100/90'
                }`}
              >
                <tr>
                  <th className="py-3.5 px-4">Batch Name</th>
                  <th className="py-3.5 px-4">Total Students</th>
                  <th className="py-3.5 px-4">Active Participants</th>
                  <th className="py-3.5 px-4">Average Score</th>
                  <th className="py-3.5 px-4">Highest Score</th>
                </tr>
              </thead>
              <tbody
                className={`divide-y ${isDarkMode ? 'divide-slate-800/60' : 'divide-slate-200'}`}
              >
                {batchPerformance.map((b, idx) => (
                  <tr key={idx} className={isDarkMode ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}>
                    <td className={`py-3.5 px-4 font-black ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                      {b.batch_name}
                    </td>
                    <td className={`py-3.5 px-4 font-extrabold ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
                      {b.total_students || 0}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-extrabold text-cyan-700 dark:text-cyan-400">
                      {b.active_students || 0}
                    </td>
                    <td className="py-3.5 px-4 font-black text-emerald-700 dark:text-emerald-400">
                      {b.avg_score}%
                    </td>
                    <td className="py-3.5 px-4 font-black text-amber-700 dark:text-amber-400">
                      {b.highest_score || b.avg_score}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =========================================================================
          5. LEADERBOARD TABLE IF DATA EXISTS
         ========================================================================= */}
      {safeRankings.length > 0 && (
        <div
          className={`rounded-3xl border overflow-hidden shadow-sm p-6 space-y-4 ${
            isDarkMode
              ? 'bg-[#0B1730] border-slate-800 text-white'
              : 'bg-white border-slate-200/90 text-slate-900'
          }`}
        >
          <h3 className={`text-base font-black flex items-center gap-2 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
            <Award className="h-5 w-5 text-amber-500 dark:text-amber-400" />
            <span>Top Performing Students (Institute Leaderboard)</span>
          </h3>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead
                className={`border-b text-[11px] font-black uppercase tracking-wider ${
                  isDarkMode
                    ? 'border-slate-800 text-slate-400 bg-slate-950/60'
                    : 'border-slate-200 text-slate-700 bg-slate-100/90'
                }`}
              >
                <tr>
                  <th className="py-3.5 px-4">Institute Rank</th>
                  <th className="py-3.5 px-4">Student Name</th>
                  <th className="py-3.5 px-4">Roll Number</th>
                  <th className="py-3.5 px-4">Batch</th>
                  <th className="py-3.5 px-4">Score</th>
                  <th className="py-3.5 px-4">Percentage</th>
                </tr>
              </thead>
              <tbody
                className={`divide-y ${isDarkMode ? 'divide-slate-800/60' : 'divide-slate-200'}`}
              >
                {safeRankings.slice(0, 10).map((r, i) => (
                  <tr key={i} className={isDarkMode ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}>
                    <td className="py-3.5 px-4 font-black text-amber-700 dark:text-amber-400">
                      #{r.institute_rank || i + 1}
                    </td>
                    <td
                      className={`py-3.5 px-4 font-black ${
                        isDarkMode ? 'text-white' : 'text-slate-900'
                      }`}
                    >
                      {r.student_name || r.name}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-extrabold text-cyan-700 dark:text-cyan-400">
                      {r.roll_number || r.rollNo || 'N/A'}
                    </td>
                    <td className={`py-3.5 px-4 font-semibold ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
                      {r.batch_name || r.batch || 'General'}
                    </td>
                    <td
                      className={`py-3.5 px-4 font-black ${
                        isDarkMode ? 'text-white' : 'text-slate-900'
                      }`}
                    >
                      {r.score !== undefined ? `${r.score} / ${r.max_marks || 720}` : '—'}
                    </td>
                    <td className="py-3.5 px-4 font-black text-emerald-700 dark:text-emerald-400">
                      {r.percentage !== undefined ? `${r.percentage}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAILORED EMPTY STATE WHEN NO DATA EXISTS */}
      {!hasData && (
        <div
          className={`rounded-3xl border p-8 text-center space-y-3 ${
            isDarkMode
              ? 'bg-[#0B1730] border-slate-800 text-slate-300'
              : 'bg-white border-slate-200 text-slate-700 shadow-sm'
          }`}
        >
          <BarChart3 className="h-10 w-10 text-cyan-500 dark:text-cyan-400 mx-auto" />
          <h3
            className={`text-base font-black ${
              isDarkMode ? 'text-white' : 'text-slate-900'
            }`}
          >
            Detailed Analytics Populated Post Examination
          </h3>
          <p className={`text-xs max-w-md mx-auto leading-relaxed ${textMutedClass}`}>
            As students complete full-length NEET / JEE CBT mock tests, chapterwise strength/weakness heatmaps and comparative accuracy curves will update here automatically.
          </p>
        </div>
      )}
    </div>
  );
}
