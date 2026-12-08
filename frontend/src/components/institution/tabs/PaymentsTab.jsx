import { useState, useEffect, useMemo } from 'react';
import { Receipt, Plus, Download, X, Clock } from 'lucide-react';
import { useToast } from '../../../context/ToastContext.jsx';
import { institutionDashboardService } from '../../../lib/services.js';
import { getInstitutionTheme } from '../institutionTheme.js';

function formatShortDate(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatInr(amount) {
  const num = Number(amount || 0);
  if (Number.isNaN(num)) return '₹0';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: num % 1 === 0 ? 0 : 2,
  }).format(num);
}

export default function PaymentsTab({
  institution,
  instId,
  batches = [],
  students = [],
  invoices = [],
  onRequestLicenses,
  onNavigatePath,
  isDarkMode = true,
  initialBillingData = null,
}) {
  const toast = useToast();
  const theme = getInstitutionTheme(isDarkMode);
  const resolvedInstId = Number(instId || institution?.id || 0);

  const [billingData, setBillingData] = useState(initialBillingData);
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [requestedQty, setRequestedQty] = useState(25);
  const [requestMsg, setRequestMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (initialBillingData || !resolvedInstId) return;
    let active = true;
    institutionDashboardService
      .invoices(resolvedInstId)
      .then((res) => {
        if (active && res) setBillingData(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [resolvedInstId, initialBillingData]);

  const subscription = billingData?.subscription || {};
  const liveInvoices = Array.isArray(billingData?.invoices) ? billingData.invoices : (Array.isArray(invoices) ? invoices : []);
  const pendingRequests = Array.isArray(billingData?.pending_requests) ? billingData.pending_requests : [];

  const instName = subscription.institution_name || institution?.name || 'your institution';
  const packageName = subscription.package_name || institution?.package_name || 'AIETS Institutional';
  const validUntil = subscription.valid_until || institution?.valid_until || null;
  const purchasedAt = subscription.purchased_at || null;

  const totalSeats = Number(subscription.total_licenses ?? institution?.total_licenses ?? 50);
  const usedSeats = Number(subscription.used_licenses ?? institution?.used_licenses ?? students.length ?? 0);
  const freeSeats = Math.max(0, totalSeats - usedSeats);

  const daysToRenewal = useMemo(() => {
    if (subscription.days_to_renewal !== null && subscription.days_to_renewal !== undefined) {
      return Number(subscription.days_to_renewal);
    }
    if (!validUntil) return null;
    const ms = new Date(validUntil).getTime() - Date.now();
    if (Number.isNaN(ms)) return null;
    return Math.max(0, Math.ceil(ms / 86400000));
  }, [subscription.days_to_renewal, validUntil]);

  const paymentStatus = useMemo(() => {
    if (subscription.payment_status) return subscription.payment_status;
    if (liveInvoices.length === 0) return 'Active';
    const hasPending = liveInvoices.some((inv) => {
      const s = String(inv.payment_status || '').toLowerCase();
      return s === 'pending' || s === 'unpaid' || s === 'due' || s === 'overdue';
    });
    return hasPending ? 'Pending' : 'Paid';
  }, [subscription.payment_status, liveInvoices]);

  // Dynamic batch seat usage rows: prefer server aggregation, fall back to batches/students props
  const batchSeatRows = useMemo(() => {
    if (Array.isArray(billingData?.batch_seat_usage) && billingData.batch_seat_usage.length > 0) {
      return billingData.batch_seat_usage.map((b) => ({
        batch_id: b.batch_id,
        batch_name: b.batch_name,
        enrolled: Number(b.enrolled_count || 0),
        capacity: Math.max(1, Number(b.max_capacity || 50)),
      }));
    }
    const countsByBatchId = new Map();
    for (const s of Array.isArray(students) ? students : []) {
      const bid = Number(s.batch_id || 0);
      if (bid) countsByBatchId.set(bid, (countsByBatchId.get(bid) || 0) + 1);
    }
    return (Array.isArray(batches) ? batches : [])
      .filter((b) => !b.archived)
      .map((b) => {
      const bid = Number(b.id);
      const enrolled = b.student_count !== undefined && b.student_count !== null
        ? Number(b.student_count)
        : (countsByBatchId.get(bid) || 0);
      return {
        batch_id: b.id,
        batch_name: b.batch_name || b.name || `Batch #${b.id}`,
        enrolled,
        capacity: Math.max(1, Number(b.max_capacity || 50)),
      };
    });
  }, [billingData?.batch_seat_usage, batches, students]);

  const handleRequestSubmit = async (e) => {
    e.preventDefault();
    const qty = Number(requestedQty || 0);
    if (!qty || qty <= 0) {
      toast.error('Please enter a valid number of additional seats.');
      return;
    }
    setSubmitting(true);
    try {
      if (onRequestLicenses) {
        await onRequestLicenses({ requested_quantity: qty, message: requestMsg });
      } else if (resolvedInstId) {
        await institutionDashboardService.requestLicenses(resolvedInstId, {
          requested_quantity: qty,
          message: requestMsg,
        });
        toast.success(`Licence expansion request (${qty} seats) submitted.`);
      }
      setShowRequestModal(false);
      setRequestMsg('');
      if (resolvedInstId) {
        const refreshed = await institutionDashboardService.invoices(resolvedInstId).catch(() => null);
        if (refreshed) setBillingData(refreshed);
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || 'Unable to submit licence request.');
    } finally {
      setSubmitting(false);
    }
  };

  const validLabel = formatShortDate(validUntil);
  const purchasedLabel = formatShortDate(purchasedAt);
  const packageSubtext = validLabel
    ? `Active · valid to ${validLabel}`
    : purchasedLabel
      ? `Active · subscribed ${purchasedLabel}`
      : 'Active subscription';

  const statusToneColor =
    paymentStatus === 'Paid' || paymentStatus === 'Active'
      ? isDarkMode ? 'text-[#3ddc97]' : 'text-[#13865a]'
      : isDarkMode ? 'text-[#f6b54a]' : 'text-[#b8740a]';

  return (
    <div className="space-y-4">
      {/* HEADER */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className={`text-xl sm:text-2xl font-extrabold tracking-tight ${theme.titleCls}`}>
            Subscription and licences
          </h2>
          <p className={`text-xs sm:text-sm mt-1 ${theme.mutedCls}`}>
            This page covers {instName}&apos; platform subscription only. Student fees are not managed in this panel.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowRequestModal(true)}
          className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] px-4 py-2 text-xs sm:text-sm font-semibold text-white transition cursor-pointer shrink-0 shadow-xs"
        >
          <Plus className="h-4 w-4" />
          <span>Request more licences</span>
        </button>
      </div>

      {/* 4 KPI CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className={`rounded-2xl border p-4 ${theme.cardCls}`}>
          <p className={`text-xs font-medium ${theme.mutedCls}`}>Package</p>
          <p className={`text-lg sm:text-xl font-extrabold mt-1 truncate ${theme.titleCls}`} title={packageName}>
            {packageName}
          </p>
          <p className={`text-[11.5px] mt-1 ${theme.faintCls}`}>{packageSubtext}</p>
        </div>

        <div className={`rounded-2xl border p-4 ${theme.cardCls}`}>
          <p className={`text-xs font-medium ${theme.mutedCls}`}>Licence seats</p>
          <p className={`text-2xl font-extrabold mt-1 tabular-nums ${theme.titleCls}`}>
            {usedSeats} / {totalSeats}
          </p>
          <p className={`text-[11.5px] mt-1 ${theme.faintCls}`}>{freeSeats} free</p>
        </div>

        <div className={`rounded-2xl border p-4 ${theme.cardCls}`}>
          <p className={`text-xs font-medium ${theme.mutedCls}`}>Payment status</p>
          <p className={`text-2xl font-extrabold mt-1 ${statusToneColor}`}>
            {paymentStatus}
          </p>
          <p className={`text-[11.5px] mt-1 ${theme.faintCls}`}>
            {liveInvoices.length > 0
              ? `${liveInvoices.length} GST invoice${liveInvoices.length === 1 ? '' : 's'} issued`
              : 'No invoices issued yet'}
          </p>
        </div>

        <div className={`rounded-2xl border p-4 ${theme.cardCls}`}>
          <p className={`text-xs font-medium ${theme.mutedCls}`}>Renewal in</p>
          <p className={`text-2xl font-extrabold mt-1 tabular-nums ${theme.titleCls}`}>
            {daysToRenewal !== null ? `${daysToRenewal} days` : 'Ongoing'}
          </p>
          <p className={`text-[11.5px] mt-1 ${theme.faintCls}`}>
            {daysToRenewal !== null ? 'Reminder 30 days before' : 'No expiry date set'}
          </p>
        </div>
      </div>

      {/* SEAT USE BY BATCH */}
      <section className={`rounded-2xl border p-5 space-y-4 ${theme.cardCls}`}>
        <div>
          <h3 className={`text-base font-bold tracking-tight ${theme.titleCls}`}>Seat use by batch</h3>
          <p className={`text-xs mt-0.5 ${theme.mutedCls}`}>Batch seats set when the batch was created.</p>
        </div>

        {batchSeatRows.length > 0 ? (
          <div className="space-y-3">
            {batchSeatRows.map((b) => {
              const pct = Math.min(100, Math.max(0, Math.round((b.enrolled / b.capacity) * 100)));
              const atCap = b.enrolled >= b.capacity;
              const barColor = atCap ? (isDarkMode ? '#ff7a7a' : '#c93838') : '#5b5cf0';
              return (
                <div
                  key={b.batch_id || b.batch_name}
                  onClick={() => b.batch_id && onNavigatePath && onNavigatePath(`/institution/batches/${b.batch_id}`)}
                  className={`grid grid-cols-[120px_minmax(0,1fr)_64px] sm:grid-cols-[155px_minmax(0,1fr)_72px] items-center gap-3.5 text-xs sm:text-sm ${
                    b.batch_id && onNavigatePath ? 'cursor-pointer group' : ''
                  }`}
                >
                  <span className={`font-medium truncate ${b.batch_id && onNavigatePath ? 'group-hover:text-[#5b5cf0] transition' : ''}`}>
                    {b.batch_name}
                  </span>
                  <div className={`h-2.5 rounded-full overflow-hidden ${theme.trackBgCls}`}>
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: b.enrolled > 0 ? `${Math.max(3, pct)}%` : '0%',
                        backgroundColor: barColor,
                      }}
                    />
                  </div>
                  <span className={`text-right font-semibold tabular-nums whitespace-nowrap ${theme.mutedCls}`}>
                    {b.enrolled}/{b.capacity}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className={`py-8 text-center rounded-xl border border-dashed ${theme.lineCls}`}>
            <p className={`text-xs font-semibold ${theme.mutedCls}`}>No batches created yet.</p>
          </div>
        )}
      </section>

      {/* INVOICES */}
      <section className={`rounded-2xl border p-5 space-y-3 ${theme.cardCls}`}>
        <h3 className={`text-base font-bold tracking-tight ${theme.titleCls}`}>Invoices</h3>

        {liveInvoices.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className={`border-b ${theme.lineCls}`}>
                  <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Invoice</th>
                  <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Date</th>
                  <th className={`text-left text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Item</th>
                  <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Amount</th>
                  <th className={`text-right text-xs font-semibold py-2 px-2 ${theme.faintCls}`}>Status</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${theme.lineCls}`}>
                {liveInvoices.map((inv) => {
                  const invDate = formatShortDate(inv.payment_date || inv.created_at) || '—';
                  const st = String(inv.payment_status || 'Paid');
                  const isPaid = st.toLowerCase() === 'paid';
                  const itemLabel = inv.package_name || (inv.license_quantity ? `Additional licences, ${inv.license_quantity} seats` : 'Institutional Subscription');
                  return (
                    <tr key={inv.id || inv.invoice_number} className={`${theme.rowHoverCls} transition`}>
                      <td className="py-3 px-2 font-mono font-semibold text-xs sm:text-sm whitespace-nowrap">
                        {inv.invoice_number || `INV-${inv.id}`}
                      </td>
                      <td className={`py-3 px-2 text-xs sm:text-sm whitespace-nowrap ${theme.mutedCls}`}>
                        {invDate}
                      </td>
                      <td className="py-3 px-2 text-xs sm:text-sm font-medium">
                        {itemLabel}
                        {inv.gst_amount && Number(inv.gst_amount) > 0 && (
                          <span className={`block text-[11px] ${theme.faintCls}`}>
                            Includes GST {formatInr(inv.gst_amount)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-2 text-right font-semibold tabular-nums whitespace-nowrap">
                        {formatInr(inv.total_amount ?? inv.subtotal ?? 0)}
                      </td>
                      <td className="py-3 px-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <span
                            className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                              isPaid
                                ? isDarkMode ? 'bg-[#16213f] text-[#3ddc97]' : 'bg-[#eef1f9] text-[#13865a]'
                                : isDarkMode ? 'bg-[#16213f] text-[#f6b54a]' : 'bg-[#eef1f9] text-[#b8740a]'
                            }`}
                          >
                            {st}
                          </span>
                          {inv.pdf_url && (
                            <a
                              href={inv.pdf_url}
                              target="_blank"
                              rel="noreferrer"
                              title="Download Invoice PDF"
                              aria-label={`Download invoice ${inv.invoice_number || inv.id}`}
                              className={`p-1 rounded-lg border transition ${theme.btnOutlineCls}`}
                            >
                              <Download className="h-3.5 w-3.5" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className={`py-8 text-center rounded-xl border border-dashed ${theme.lineCls}`}>
            <Receipt className={`h-6 w-6 mx-auto mb-2 opacity-60 ${theme.faintCls}`} />
            <p className={`text-xs font-semibold ${theme.mutedCls}`}>No GST invoices issued yet.</p>
            <p className={`text-[11.5px] mt-1 ${theme.faintCls}`}>
              Invoices appear here automatically when subscription plans or extra seat packs are billed.
            </p>
          </div>
        )}
      </section>

      {/* PENDING LICENCE EXPANSION REQUESTS */}
      {pendingRequests.length > 0 && (
        <section className={`rounded-2xl border p-5 space-y-2.5 ${theme.cardCls}`}>
          <h3 className={`text-sm font-bold flex items-center gap-2 ${theme.titleCls}`}>
            <Clock className="h-4 w-4 text-[#f6b54a]" />
            <span>Submitted licence requests ({pendingRequests.length})</span>
          </h3>
          <div className={`divide-y ${theme.lineCls}`}>
            {pendingRequests.map((reqRow) => (
              <div key={reqRow.id || reqRow.reference_code} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold">{reqRow.interested_package || reqRow.student_count}</span>
                  <span className={`ml-2 font-mono ${theme.faintCls}`}>{reqRow.reference_code}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className={theme.faintCls}>{formatShortDate(reqRow.created_at) || 'Recent'}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    isDarkMode ? 'bg-[#16213f] text-[#f6b54a]' : 'bg-[#eef1f9] text-[#b8740a]'
                  }`}>
                    {reqRow.status || 'Submitted'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* REQUEST LICENCES MODAL */}
      {showRequestModal && (
        <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className={`w-full max-w-md rounded-2xl border shadow-2xl p-6 space-y-4 ${theme.cardCls}`}>
            <div className="flex items-center justify-between">
              <h3 className={`text-base font-extrabold ${theme.titleCls}`}>
                Request additional student licences
              </h3>
              <button
                type="button"
                aria-label="Close request modal"
                onClick={() => setShowRequestModal(false)}
                className={`p-1 rounded-lg cursor-pointer ${theme.mutedCls}`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleRequestSubmit} className="space-y-4 text-xs">
              <div>
                <label className={`block font-semibold mb-1.5 ${theme.mutedCls}`}>
                  Additional seats required
                </label>
                <input
                  type="number"
                  min={5}
                  max={5000}
                  value={requestedQty}
                  onChange={(e) => setRequestedQty(Number(e.target.value))}
                  className={`w-full py-2.5 px-3 rounded-[10px] border outline-none ${
                    isDarkMode ? 'border-[#22305a] bg-[#060D1A] text-white' : 'border-[#dfe4f1] bg-white text-slate-900'
                  }`}
                />
              </div>

              <div>
                <label className={`block font-semibold mb-1.5 ${theme.mutedCls}`}>
                  Notes (optional)
                </label>
                <textarea
                  rows={3}
                  placeholder="Reason for expansion or purchase order details..."
                  value={requestMsg}
                  onChange={(e) => setRequestMsg(e.target.value)}
                  className={`w-full py-2.5 px-3 rounded-[10px] border outline-none ${
                    isDarkMode ? 'border-[#22305a] bg-[#060D1A] text-white' : 'border-[#dfe4f1] bg-white text-slate-900'
                  }`}
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowRequestModal(false)}
                  className={`px-4 py-2 rounded-[10px] border font-semibold cursor-pointer ${theme.btnOutlineCls}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-[10px] bg-[#5b5cf0] hover:bg-[#4b4ce0] font-semibold text-white cursor-pointer disabled:opacity-40"
                >
                  {submitting ? 'Submitting...' : 'Submit request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
