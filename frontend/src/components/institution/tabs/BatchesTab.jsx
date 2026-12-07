import { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Layers, Plus, Edit, Archive, Search } from 'lucide-react';
import { Spinner } from '../../ui.jsx';
import {
  getInstitutionTheme,
  normalizeStreamLabel,
  getStreamTagClasses,
  formatDelta,
} from '../institutionTheme.js';

export default function BatchesTab({
  batches = [],
  students = [],
  analytics = {},
  onCreateBatch,
  onUpdateBatch,
  onArchiveBatch,
  onNavigatePath,
  isDarkMode = true,
}) {
  const navigate = useNavigate();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingBatch, setEditingBatch] = useState(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (showCreateModal) {
      document.body.style.overflow = 'hidden';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [showCreateModal]);

  const [form, setForm] = useState({
    batch_name: '',
    academic_year: '2026-2027',
    class_level: 'Class 12',
    target_exam: 'NEET UG',
    faculty_name: '',
    max_capacity: 50,
    status: 'active',
  });

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const theme = getInstitutionTheme(isDarkMode);
  const inputCls = isDarkMode
    ? 'border-[#22305a] bg-[#0a1022] text-[#eef1fb] placeholder-[#7d89ad] focus:border-[#5b5cf0]'
    : 'border-[#dfe4f1] bg-[#f8f9fd] text-[#121933] placeholder-[#6b7596] focus:border-[#4b4ce0]';

  const perfByBatchId = useMemo(() => {
    const map = new Map();
    for (const bp of analytics?.batch_performance || []) {
      if (bp?.batch_id !== undefined) map.set(String(bp.batch_id), bp);
    }
    return map;
  }, [analytics?.batch_performance]);

  const enrichedBatches = useMemo(() => {
    return (Array.isArray(batches) ? batches : []).map((b) => {
      const perf = perfByBatchId.get(String(b.id)) || {};
      const avg = perf.avg_score !== undefined ? Number(perf.avg_score) : Number(b.average_score || 0);
      const stuCount = b.student_count !== undefined ? Number(b.student_count) : Number(perf.total_students || 0);
      return {
        ...b,
        displayName: b.batch_name || b.name || 'Unnamed Batch',
        stream: normalizeStreamLabel(b.target_exam),
        stuCount,
        seats: Number(b.max_capacity || 50),
        avgScore: avg,
        delta: formatDelta(perf.score_change),
        improvingCount: Number(perf.improving_count || 0),
        followupCount: Number(perf.followup_count || 0),
      };
    });
  }, [batches, perfByBatchId]);

  const filteredBatches = enrichedBatches.filter(
    (b) =>
      b.displayName.toLowerCase().includes(search.toLowerCase()) ||
      (b.target_exam || '').toLowerCase().includes(search.toLowerCase()) ||
      (b.faculty_name || '').toLowerCase().includes(search.toLowerCase())
  );

  const totalEnrolledCount = useMemo(() => {
    if (Array.isArray(students) && students.length > 0) return students.length;
    return enrichedBatches.reduce((sum, b) => sum + b.stuCount, 0);
  }, [students, enrichedBatches]);

  const goToBatch = (batchId) => {
    const path = `/institution/batches/${batchId}`;
    if (typeof onNavigatePath === 'function') {
      onNavigatePath(path);
    } else {
      navigate(path);
    }
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.batch_name.trim()) {
      setError('Please enter a batch name.');
      return;
    }

    setSubmitting(true);
    try {
      if (editingBatch) {
        await onUpdateBatch(editingBatch.id, form);
      } else {
        await onCreateBatch(form);
      }
      setShowCreateModal(false);
      setEditingBatch(null);
      setForm({
        batch_name: '',
        academic_year: '2026-2027',
        class_level: 'Class 12',
        target_exam: 'NEET UG',
        faculty_name: '',
        max_capacity: 50,
        status: 'active',
      });
    } catch (err) {
      setError(err.message || 'Failed to save batch details.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenEdit = (e, batch) => {
    e.stopPropagation();
    setEditingBatch(batch);
    setForm({
      batch_name: batch.batch_name || batch.name || '',
      academic_year: batch.academic_year || '2026-2027',
      class_level: batch.class_level || 'Class 12',
      target_exam: batch.target_exam || 'NEET UG',
      faculty_name: batch.faculty_name || '',
      max_capacity: batch.max_capacity || 50,
      status: batch.status || 'active',
    });
    setShowCreateModal(true);
  };

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* 1. HEADER & CONTROLS (.hello) */}
      <section className="flex flex-wrap items-end justify-between gap-4 pt-1 pb-1">
        <div className="max-w-2xl space-y-1">
          <h2 className={`text-2xl sm:text-[30px] font-bold tracking-tight leading-tight ${theme.titleCls}`}>
            Batches
          </h2>
          <p className={`text-sm sm:text-[15px] leading-relaxed ${theme.mutedCls}`}>
            {enrichedBatches.length} {enrichedBatches.length === 1 ? 'batch' : 'batches'}, {totalEnrolledCount}{' '}
            {totalEnrolledCount === 1 ? 'student' : 'students'} enrolled. Select a batch to manage students and view performance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search className={`absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 ${theme.faintCls}`} />
            <input
              type="search"
              placeholder="Search batch or faculty..."
              aria-label="Search batches"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`w-full h-[42px] pl-10 pr-3 text-sm rounded-[10px] border outline-none transition ${inputCls}`}
            />
          </div>

          <button
            type="button"
            onClick={() => {
              setEditingBatch(null);
              setForm({
                batch_name: '',
                academic_year: '2026-2027',
                class_level: 'Class 12',
                target_exam: 'NEET UG',
                faculty_name: '',
                max_capacity: 50,
                status: 'active',
              });
              setShowCreateModal(true);
            }}
            className="inline-flex items-center justify-center gap-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] px-4 h-[42px] text-sm font-semibold text-white transition cursor-pointer shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>Create batch</span>
          </button>
        </div>
      </section>

      {/* 2. BATCH CARDS GRID (.cards) */}
      {filteredBatches.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filteredBatches.map((batch) => (
            <div
              key={batch.id}
              role="button"
              tabIndex={0}
              onClick={() => goToBatch(batch.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  goToBatch(batch.id);
                }
              }}
              className={`rounded-2xl border p-5 space-y-3 transition cursor-pointer text-left flex flex-col justify-between ${theme.cardCls} ${
                isDarkMode ? 'hover:border-[#5b5cf0]' : 'hover:border-[#4b4ce0]'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className={`text-[17px] font-bold tracking-tight truncate ${theme.titleCls}`}>
                      {batch.displayName}
                    </h3>
                    <p className={`text-xs mt-0.5 truncate ${theme.faintCls}`}>
                      {batch.faculty_name || 'Unassigned faculty'} · {batch.class_level || 'Class 12'}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span className={`inline-block text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full ${getStreamTagClasses(batch.stream, isDarkMode)}`}>
                      {batch.stream}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => handleOpenEdit(e, batch)}
                      className={`p-1.5 rounded-lg transition cursor-pointer ${
                        isDarkMode ? 'text-[#a3aecb] hover:text-white hover:bg-[#16213f]' : 'text-[#4f5a7a] hover:text-[#121933] hover:bg-[#eef1f9]'
                      }`}
                      title="Edit batch"
                      aria-label={`Edit ${batch.displayName}`}
                    >
                      <Edit className="h-3.5 w-3.5" />
                    </button>
                    {typeof onArchiveBatch === 'function' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onArchiveBatch(batch.id);
                        }}
                        className={`p-1.5 rounded-lg transition cursor-pointer ${
                          isDarkMode ? 'text-[#ff7a7a] hover:bg-[rgba(255,122,122,0.12)]' : 'text-[#c93838] hover:bg-[rgba(201,56,56,0.08)]'
                        }`}
                        title="Archive batch"
                        aria-label={`Archive ${batch.displayName}`}
                      >
                        <Archive className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Main KPI Figure */}
                <div className="flex items-baseline gap-2">
                  <span className="text-[28px] font-bold tracking-tight leading-none tabular-nums">
                    {Math.round(batch.avgScore)}%
                  </span>
                  {batch.delta ? (
                    <span
                      className={`text-sm font-semibold tabular-nums ${
                        batch.delta.tone === 'up'
                          ? 'text-[#3ddc97]'
                          : batch.delta.tone === 'down'
                            ? 'text-[#ff7a7a]'
                            : theme.mutedCls
                      }`}
                    >
                      {batch.delta.text}
                    </span>
                  ) : (
                    <span className={`text-xs ${theme.faintCls}`}>batch average</span>
                  )}
                </div>
              </div>

              {/* Clean Metric Rows */}
              <div className={`pt-3 border-t space-y-1.5 text-[13.5px] ${theme.lineCls}`}>
                <div className="flex justify-between gap-2">
                  <span className={theme.mutedCls}>Students</span>
                  <span className="font-semibold tabular-nums">
                    {batch.stuCount} / {batch.seats} seats
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className={theme.mutedCls}>Improving</span>
                  <span className="font-semibold tabular-nums">{batch.improvingCount}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className={theme.mutedCls}>Need follow-up</span>
                  <span
                    className={`font-semibold tabular-nums ${
                      batch.followupCount > 0 ? (isDarkMode ? 'text-[#ff7a7a]' : 'text-[#c93838]') : ''
                    }`}
                  >
                    {batch.followupCount}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className={theme.mutedCls}>Academic year</span>
                  <span className="font-semibold tabular-nums">{batch.academic_year || '2026–2027'}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className={`rounded-2xl border p-10 text-center space-y-2.5 ${theme.cardCls}`}>
          <Layers className={`h-8 w-8 mx-auto opacity-60 ${theme.faintCls}`} />
          <h3 className={`text-base font-bold ${theme.titleCls}`}>
            {search ? 'No batches match your search' : 'No batches created yet'}
          </h3>
          <p className={`text-sm max-w-sm mx-auto ${theme.mutedCls}`}>
            {search ? 'Try clearing the search box to see all batches.' : 'Create academic batches to group students, assign test series, and compare results.'}
          </p>
        </div>
      )}

      {/* CREATE / EDIT BATCH MODAL */}
      {showCreateModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
            <div className={`w-full max-w-md rounded-2xl border shadow-2xl p-6 space-y-4 my-auto ${theme.cardCls}`}>
              <h3 className={`text-lg font-bold ${theme.titleCls}`}>
                {editingBatch ? 'Edit batch details' : 'Create new batch'}
              </h3>

              {error && (
                <p className={`text-xs font-semibold px-3 py-2 rounded-lg ${isDarkMode ? 'bg-[rgba(255,122,122,0.12)] text-[#ff7a7a]' : 'bg-[rgba(201,56,56,0.08)] text-[#c93838]'}`}>
                  {error}
                </p>
              )}

              <form onSubmit={handleCreateSubmit} className="space-y-3.5 text-sm">
                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${theme.mutedCls}`}>Batch name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. NEET 2027 Morning"
                    value={form.batch_name}
                    onChange={(e) => setForm({ ...form, batch_name: e.target.value })}
                    className={`w-full py-2 px-3 rounded-[10px] border outline-none transition ${inputCls}`}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={`block text-xs font-semibold mb-1.5 ${theme.mutedCls}`}>Stream / Exam *</label>
                    <select
                      value={form.target_exam}
                      onChange={(e) => setForm({ ...form, target_exam: e.target.value })}
                      className={`w-full py-2 px-3 rounded-[10px] border outline-none transition cursor-pointer ${inputCls}`}
                    >
                      <option value="NEET UG">NEET UG</option>
                      <option value="JEE Main">JEE Main</option>
                      <option value="JEE Advanced">JEE Advanced</option>
                      <option value="NEET PG">NEET PG</option>
                      <option value="Foundation">Foundation (Class 9–10)</option>
                    </select>
                  </div>
                  <div>
                    <label className={`block text-xs font-semibold mb-1.5 ${theme.mutedCls}`}>Class level *</label>
                    <select
                      value={form.class_level}
                      onChange={(e) => setForm({ ...form, class_level: e.target.value })}
                      className={`w-full py-2 px-3 rounded-[10px] border outline-none transition cursor-pointer ${inputCls}`}
                    >
                      <option value="Class 11">Class 11</option>
                      <option value="Class 12">Class 12</option>
                      <option value="Class 12 Pass">Class 12 Pass</option>
                      <option value="Class 9">Class 9</option>
                      <option value="Class 10">Class 10</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={`block text-xs font-semibold mb-1.5 ${theme.mutedCls}`}>Academic year *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. 2026-2027"
                      value={form.academic_year}
                      onChange={(e) => setForm({ ...form, academic_year: e.target.value })}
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
                      placeholder="50"
                      value={form.max_capacity}
                      onChange={(e) => setForm({ ...form, max_capacity: Number(e.target.value) })}
                      className={`w-full py-2 px-3 rounded-[10px] border outline-none transition ${inputCls}`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={`block text-xs font-semibold mb-1.5 ${theme.mutedCls}`}>Faculty / Coordinator</label>
                    <input
                      type="text"
                      placeholder="e.g. Dr. Rakesh"
                      value={form.faculty_name}
                      onChange={(e) => setForm({ ...form, faculty_name: e.target.value })}
                      className={`w-full py-2 px-3 rounded-[10px] border outline-none transition ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={`block text-xs font-semibold mb-1.5 ${theme.mutedCls}`}>Status</label>
                    <select
                      value={form.status}
                      onChange={(e) => setForm({ ...form, status: e.target.value })}
                      className={`w-full py-2 px-3 rounded-[10px] border outline-none transition cursor-pointer ${inputCls}`}
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </div>
                </div>

                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(false)}
                    className={`px-4 py-2 rounded-[10px] border text-sm font-semibold cursor-pointer ${theme.btnOutlineCls}`}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-2 px-5 py-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    {submitting && <Spinner size="sm" />}
                    <span>{editingBatch ? 'Save changes' : 'Create batch'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
