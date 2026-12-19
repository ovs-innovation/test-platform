import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useLocation } from 'react-router-dom';
import { adminService } from '../../lib/services.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Building2, Plus, Search, Key, Mail, School, Users, CheckCircle2, ExternalLink, Trash2, Copy, Eye, EyeOff, Image as ImageIcon, Sparkles, X, Phone, Inbox, Check, FileText, Pencil, Package, BarChart3, BookOpen, ShieldCheck, Clock } from 'lucide-react';
import { Badge, ConfirmModal } from '../../components/ui.jsx';
import InstituteComparisonModal from '../../components/admin/InstituteComparisonModal.jsx';

const DEFAULT_LOGIN_HERO_IMAGE = '/edvedum/institute-classroom-hero.jpg';

/**
 * Resizes and compresses a raster image file cleanly on a canvas before sending to the backend.
 */
function compressImageFile(file, onResult, maxDim = 1280) {
  const reader = new FileReader();
  reader.onload = (uploadEvent) => {
    const rawResult = uploadEvent.target?.result;
    if (!rawResult || typeof rawResult !== 'string') return;
    if (file.type === 'image/svg+xml') {
      onResult(rawResult);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      onResult(canvas.toDataURL(mime, 0.88));
    };
    img.onerror = () => onResult(rawResult);
    img.src = rawResult;
  };
  reader.readAsDataURL(file);
}

/**
 * Reusable uploader + URL field + preview for institute logos and login portal banner photos.
 */
function SchoolImageUploadField({
  label,
  value,
  onChange,
  emptyButtonText,
  changeButtonText = 'Change Image',
  uploadedLabel = 'Uploaded',
  removeText = 'Remove',
  urlPlaceholder = 'Or paste URL: https://...',
  helperText = null,
  wide = false,
  maxDim = 500,
}) {
  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    compressImageFile(file, onChange, maxDim);
    e.target.value = '';
  };

  return (
    <div>
      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
        {label}
      </label>
      <div className="space-y-2">
        <label className="cursor-pointer flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 dark:border-slate-700 dark:bg-slate-900 py-2.5 px-3 text-xs font-bold text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:bg-blue-50/50 transition">
          <ImageIcon className="h-4 w-4 text-blue-500 shrink-0" />
          <span className="truncate">{value ? changeButtonText : emptyButtonText}</span>
          <input type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
        </label>

        {value ? (
          <div className="flex items-center justify-between gap-2 p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src={value}
                alt={`${label} Preview`}
                className={wide ? 'h-12 w-20 object-cover rounded-lg border border-slate-200 shrink-0' : 'h-8 w-8 object-contain rounded-lg bg-white p-0.5 border border-slate-200 shrink-0'}
              />
              <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 truncate">
                {uploadedLabel}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onChange('')}
              className="text-[11px] text-rose-500 font-bold hover:underline px-1 shrink-0 cursor-pointer"
            >
              {removeText}
            </button>
          </div>
        ) : (
          <input
            type="url"
            placeholder={urlPlaceholder}
            value={value || ''}
            onChange={(e) => onChange(e.target.value)}
            className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
          />
        )}
        {helperText && (
          <p className="text-[10px] text-slate-400 font-medium">{helperText}</p>
        )}
      </div>
    </div>
  );
}

export default function Schools() {
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const [schools, setSchools] = useState([]);
  const [leads, setLeads] = useState([]);
  const [stats, setStats] = useState({ totalInstitutions: 0, issuedLicenses: 0, enrolledStudents: 0, utilizationRate: 0 });
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedLead, setSelectedLead] = useState(null);
  const [selectedSchoolInvoice, setSelectedSchoolInvoice] = useState(null);
  const [invoiceLicenses, setInvoiceLicenses] = useState(200);
  const [invoiceCustomPrice, setInvoiceCustomPrice] = useState(1999);
  const [couponCodeInput, setCouponCodeInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState(null);
  const [leadNotes, setLeadNotes] = useState({});
  const [newNote, setNewNote] = useState('');
  const [showPasswords, setShowPasswords] = useState({});
  const [copiedId, setCopiedId] = useState(null);

  // Custom Confirmation Modal State
  const [confirmModalState, setConfirmModalState] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmText: 'Delete',
    onConfirm: null,
    loading: false,
  });

  // Page 5.5 Multi-School Comparison State
  const [selectedSchoolIds, setSelectedSchoolIds] = useState([]);
  const [showComparisonModal, setShowComparisonModal] = useState(false);

  // Additional B2B Features State
  const [editingSchool, setEditingSchool] = useState(null);
  const [editFormData, setEditFormData] = useState({
    name: '',
    schoolId: '',
    email: '',
    password: '',
    tagline: '',
    logoBadge: '',
    logoUrl: '',
    loginHeroImageUrl: '',
    totalLicenses: '200',
    gstin: '',
    customPrice: '1999',
    paymentStatus: 'Paid',
    accentColor: '#2563eb',
    questionBankAccess: false,
    questionBankExams: ['NEET', 'JEE'],
  });
  const [availablePackages, setAvailablePackages] = useState([]);
  const [schoolPackages, setSchoolPackages] = useState([]);
  const [selectedPackageToAssign, setSelectedPackageToAssign] = useState('');
  const [storedInvoices, setStoredInvoices] = useState([]);
  const [qbModalSchool, setQbModalSchool] = useState(null);
  const [qbEnabledDraft, setQbEnabledDraft] = useState(false);
  const [qbExamsDraft, setQbExamsDraft] = useState(['NEET', 'JEE']);
  const [qbSaving, setQbSaving] = useState(false);

  // Sync invoice defaults & stored invoices when modal opens
  useEffect(() => {
    if (selectedSchoolInvoice) {
      const defaultLic = selectedSchoolInvoice.totalLicenses || 200;
      setInvoiceLicenses(defaultLic);
      let defaultRate = 1999;
      if (defaultLic >= 1000) defaultRate = 999;
      else if (defaultLic >= 500) defaultRate = 1199;
      else if (defaultLic >= 200) defaultRate = 1499;
      setInvoiceCustomPrice(selectedSchoolInvoice.customPrice || defaultRate);
      setAppliedCoupon(null);
      setCouponCodeInput('');

      // Fetch recorded invoices from backend DB
      adminService.getSchoolInvoices(selectedSchoolInvoice.id)
        .then((data) => setStoredInvoices(data.invoices || []))
        .catch(() => setStoredInvoices([]));
    }
  }, [selectedSchoolInvoice]);

  // Fetch live lead follow-up notes when a lead is selected
  useEffect(() => {
    if (selectedLead?.id) {
      adminService.getLeadNotes(selectedLead.id)
        .then((data) => {
          setLeadNotes((prev) => ({ ...prev, [selectedLead.id]: data.notes || [] }));
        })
        .catch(() => { });
    }
  }, [selectedLead]);

  // Fetch assigned school packages & latest admin test series when editing a school
  useEffect(() => {
    if (editingSchool?.id) {
      adminService.getSchoolPackages(editingSchool.id)
        .then((data) => setSchoolPackages(data.packages || []))
        .catch(() => setSchoolPackages([]));
      adminService.listPackages()
        .then((data) => setAvailablePackages(data.packages || []))
        .catch(() => { });
    }
  }, [editingSchool]);

  const [restrictionModalSchool, setRestrictionModalSchool] = useState(null);
  const [restrictionForm, setRestrictionForm] = useState({
    restrictionStatus: 'active',
    restrictionScheduledAt: '',
    restrictionReason: '',
    allowInProgressCompletion: true,
  });
  const [savingRestriction, setSavingRestriction] = useState(false);
  const [ownerModalSchool, setOwnerModalSchool] = useState(null);
  const [ownerForm, setOwnerForm] = useState({ newOwnerName: '', newOwnerEmail: '', newOwnerPassword: '' });
  const [savingOwner, setSavingOwner] = useState(false);
  const [supportModalSchool, setSupportModalSchool] = useState(null);
  const [supportTicketId, setSupportTicketId] = useState('');
  const [supportDuration, setSupportDuration] = useState('30');
  const [supportSessions, setSupportSessions] = useState([]);
  const [supportAuditLogs, setSupportAuditLogs] = useState([]);
  const [supportBusy, setSupportBusy] = useState(false);

  // Lock body scroll when modal is open
  useEffect(() => {
    if (showAddModal || selectedLead || selectedSchoolInvoice || editingSchool || qbModalSchool || restrictionModalSchool || supportModalSchool || ownerModalSchool) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [showAddModal, selectedLead, selectedSchoolInvoice, editingSchool, qbModalSchool, restrictionModalSchool, supportModalSchool, ownerModalSchool]);

  const openOwnerRecoveryModal = (school) => {
    setOwnerModalSchool(school);
    setOwnerForm({ newOwnerName: '', newOwnerEmail: '', newOwnerPassword: '' });
  };

  const handleRecoverOwner = async (e) => {
    e.preventDefault();
    if (!ownerModalSchool?.id) return;
    if (ownerForm.newOwnerPassword.trim().length < 8) {
      toast?.error('New owner password must be at least 8 characters long.');
      return;
    }
    setSavingOwner(true);
    try {
      const res = await adminService.recoverInstitutionOwner(ownerModalSchool.id, ownerForm);
      toast?.success(res.message || 'Owner transferred successfully');
      setOwnerModalSchool(null);
      loadAllData();
    } catch (err) {
      toast?.error(err.message || 'Failed to recover institution owner');
    } finally {
      setSavingOwner(false);
    }
  };

  const loadSupportHistory = async (institutionId) => {
    try {
      const data = await adminService.getSupportSessions(institutionId);
      setSupportSessions(data.sessions || []);
      setSupportAuditLogs(data.auditLogs || []);
    } catch (_) {
      setSupportSessions([]);
      setSupportAuditLogs([]);
    }
  };

  const openSupportModal = (school) => {
    setSupportModalSchool(school);
    setSupportTicketId(`SUP-${Math.floor(1000 + Math.random() * 9000)}`);
    setSupportDuration('30');
    loadSupportHistory(school.id);
  };

  const handleStartSupportSession = async (e) => {
    e.preventDefault();
    if (!supportModalSchool?.id || !supportTicketId.trim()) return;
    setSupportBusy(true);
    try {
      const res = await adminService.startSupportSession({
        institutionId: supportModalSchool.id,
        ticketId: supportTicketId.trim(),
        durationMinutes: Number(supportDuration) || 30,
      });
      toast?.success(res.message || 'Support session started');
      await loadSupportHistory(supportModalSchool.id);
    } catch (err) {
      toast?.error(err.message || 'Failed to start support session');
    } finally {
      setSupportBusy(false);
    }
  };

  const handleExpireSupportSession = async (sessionId) => {
    if (!supportModalSchool?.id) return;
    setSupportBusy(true);
    try {
      const res = await adminService.expireSupportSession(sessionId, 'Expired by Super Admin');
      toast?.success(res.message || 'Support session expired');
      await loadSupportHistory(supportModalSchool.id);
    } catch (err) {
      toast?.error(err.message || 'Failed to expire support session');
    } finally {
      setSupportBusy(false);
    }
  };

  const handleTestSupportRead = async (sessionId) => {
    if (!supportModalSchool?.id) return;
    try {
      const res = await adminService.supportReadInstitution(sessionId, supportModalSchool.id);
      toast?.success(`Read allowed (Ticket ${res.ticketId}): ${res.institution?.name}`);
    } catch (err) {
      toast?.error(err.message || 'Read failed: Support session expired');
    } finally {
      await loadSupportHistory(supportModalSchool.id);
    }
  };

  const openRestrictionModal = (school) => {
    const dt = school?.restrictionScheduledAt ? new Date(school.restrictionScheduledAt) : null;
    const localIso = dt && !Number.isNaN(dt.getTime())
      ? new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      : '';
    setRestrictionModalSchool(school);
    setRestrictionForm({
      restrictionStatus: school?.restrictionStatus || 'active',
      restrictionScheduledAt: localIso,
      restrictionReason: school?.restrictionReason || '',
      allowInProgressCompletion: school?.allowInProgressCompletion !== false,
    });
  };

  const handleSaveRestriction = async (e) => {
    e.preventDefault();
    if (!restrictionModalSchool?.id) return;
    if (restrictionForm.restrictionStatus === 'scheduled' && !restrictionForm.restrictionScheduledAt) {
      toast?.error('Please select a date & time for the scheduled restriction.');
      return;
    }
    setSavingRestriction(true);
    try {
      const payload = {
        restrictionStatus: restrictionForm.restrictionStatus,
        restrictionScheduledAt:
          restrictionForm.restrictionStatus === 'scheduled'
            ? new Date(restrictionForm.restrictionScheduledAt).toISOString()
            : null,
        restrictionReason: restrictionForm.restrictionReason,
        allowInProgressCompletion: restrictionForm.allowInProgressCompletion,
      };
      const res = await adminService.updateInstitutionRestriction(restrictionModalSchool.id, payload);
      toast?.success(res.message || 'Institution restriction updated');
      setRestrictionModalSchool(null);
      loadAllData();
    } catch (err) {
      toast?.error(err.message || 'Failed to update institution restriction');
    } finally {
      setSavingRestriction(false);
    }
  };

  // Form State for New School
  const [showConvertedLeads, setShowConvertedLeads] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    schoolId: '',
    email: '',
    password: '',
    tagline: 'Premier Educational Institution',
    logoBadge: '',
    logoUrl: '',
    loginHeroImageUrl: '',
    totalLicenses: '200',
    gstin: '',
    customPrice: '1999',
    paymentStatus: 'Paid',
    accentColor: '#2563eb',
    leadId: null,
    questionBankAccess: false,
    questionBankExams: ['NEET', 'JEE'],
  });

  const loadAllData = async () => {
    setLoading(true);
    try {
      const [schoolsData, leadsData, pkgsData] = await Promise.all([
        adminService.partnerSchools().catch(() => ({ institutions: [], stats: {} })),
        adminService.demoLeads().catch(() => ({ leads: [] })),
        adminService.listPackages().catch(() => ({ packages: [] })),
      ]);
      setSchools(schoolsData.institutions || []);
      setStats(schoolsData.stats || {});
      setLeads(leadsData.leads || []);
      setAvailablePackages(pkgsData.packages || []);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('Failed to load partner schools live data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAllData();
  }, []);

  // Auto-open lead details modal when coming from Notification Click
  useEffect(() => {
    if (leads.length > 0 && location.state?.leadRef) {
      const term = location.state.leadRef.toLowerCase();
      const matched = leads.find((l) =>
        l.schoolName?.toLowerCase().includes(term) ||
        l.contactName?.toLowerCase().includes(term) ||
        term.includes(l.schoolName?.toLowerCase())
      );
      if (matched) {
        setSelectedLead(matched);
      }
    }
  }, [leads, location.state]);

  const handlePaymentStatusChange = async (schoolId, newStatus) => {
    try {
      await adminService.updateSchoolPaymentStatus(schoolId, newStatus);
      setSchools((prev) => prev.map((s) => (s.id === schoolId ? { ...s, paymentStatus: newStatus } : s)));
      toast?.success(`Payment status updated to "${newStatus}"`);
    } catch (err) {
      toast?.error(err.message || 'Failed to update payment status');
    }
  };

  const handleOpenEditModal = (school) => {
    setEditingSchool(school);
    setEditFormData({
      name: school.name || '',
      schoolId: school.schoolId || '',
      email: school.email || '',
      password: school.password || '',
      tagline: school.tagline || '',
      logoBadge: school.logoBadge || '',
      logoUrl: school.logoUrl || '',
      loginHeroImageUrl: school.loginHeroImageUrl || '',
      totalLicenses: String(school.totalLicenses || 200),
      gstin: school.gstin || '',
      customPrice: String(school.customPrice || 1999),
      paymentStatus: school.paymentStatus || 'Paid',
      accentColor: school.accentColor || '#2563eb',
      questionBankAccess: Boolean(school.questionBankAccess),
      questionBankExams: Array.isArray(school.questionBankExams) && school.questionBankExams.length > 0 ? school.questionBankExams : ['NEET', 'JEE'],
    });
  };

  const handleOpenQbModal = (school) => {
    setQbModalSchool(school);
    setQbEnabledDraft(Boolean(school.questionBankAccess));
    setQbExamsDraft(
      Array.isArray(school.questionBankExams) && school.questionBankExams.length > 0
        ? school.questionBankExams
        : ['NEET', 'JEE']
    );
  };

  const handleToggleQbExam = (currentList, exam, setter) => {
    const exists = currentList.includes(exam);
    if (exists) {
      const next = currentList.filter((e) => e !== exam);
      setter(next.length > 0 ? next : [exam]);
    } else {
      setter([...currentList, exam]);
    }
  };

  const handleSaveQbAccess = async () => {
    if (!qbModalSchool?.id) return;
    setQbSaving(true);
    try {
      const res = await adminService.updateSchoolQuestionBankAccess(qbModalSchool.id, {
        enabled: qbEnabledDraft,
        exams: qbExamsDraft,
      });
      toast?.success(res.message || 'Question Bank access updated');
      setSchools((prev) =>
        prev.map((s) =>
          s.id === qbModalSchool.id
            ? {
              ...s,
              questionBankAccess: Boolean(res.institution?.questionBankAccess ?? qbEnabledDraft),
              questionBankExams: res.institution?.questionBankExams || qbExamsDraft,
            }
            : s
        )
      );
      setQbModalSchool(null);
    } catch (err) {
      toast?.error(err.message || 'Failed to update Question Bank access');
    } finally {
      setQbSaving(false);
    }
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editingSchool) return;
    try {
      const res = await adminService.updatePartnerSchool(editingSchool.id, editFormData);
      toast?.success(res.message || 'Partner School updated successfully');
      loadAllData();
      setEditingSchool(null);
    } catch (err) {
      toast?.error(err.message || 'Failed to update partner school');
    }
  };

  const handleAssignPackage = async () => {
    if (!selectedPackageToAssign || !editingSchool?.id) return;
    try {
      await adminService.assignSchoolPackage(editingSchool.id, selectedPackageToAssign);
      toast?.success('Test package assigned successfully');
      const updated = await adminService.getSchoolPackages(editingSchool.id);
      setSchoolPackages(updated.packages || []);
      setSelectedPackageToAssign('');
    } catch (err) {
      toast?.error(err.message || 'Failed to assign package');
    }
  };

  const handleRemovePackage = async (packageId) => {
    if (!editingSchool?.id) return;
    try {
      await adminService.removeSchoolPackage(editingSchool.id, packageId);
      toast?.success('Package association removed');
      setSchoolPackages((prev) => prev.filter((p) => p.packageId !== packageId));
    } catch (err) {
      toast?.error(err.message || 'Failed to remove package');
    }
  };

  const handleSaveNote = async () => {
    if (!newNote.trim() || !selectedLead?.id) return;
    try {
      const res = await adminService.addLeadNote(selectedLead.id, newNote.trim(), 'Master Admin');
      const added = res.note;
      setLeadNotes((prev) => ({
        ...prev,
        [selectedLead.id]: [added, ...(prev[selectedLead.id] || [])],
      }));
      setNewNote('');
      toast?.success('Follow-up note saved');
    } catch (err) {
      toast?.error(err.message || 'Failed to save note');
    }
  };

  const handleSaveInvoiceToDb = async (invDetails) => {
    if (!selectedSchoolInvoice?.id) return;
    try {
      const res = await adminService.createSchoolInvoice(selectedSchoolInvoice.id, invDetails);
      toast?.success(res.message || 'Invoice recorded in system database');
      setStoredInvoices((prev) => [res.invoice, ...prev]);
    } catch (err) {
      toast?.error(err.message || 'Failed to record invoice');
    }
  };

  const isLeadConverted = (lead) => Boolean(lead?.status === 'Converted' || lead?.convertedInstitutionId);

  const openConvertedSchool = (lead) => {
    const targetId =
      lead?.convertedInstitutionId ||
      schools.find((s) => String(s.email || '').toLowerCase() === String(lead?.email || '').toLowerCase())?.id;
    if (targetId) {
      navigate(`/admin/schools/${targetId}`);
    } else {
      toast?.info('This school is already converted. View it in the Partner Schools table below.');
    }
  };

  const handleApproveLead = (lead) => {
    if (isLeadConverted(lead)) {
      openConvertedSchool(lead);
      return;
    }
    setFormData({
      name: lead.schoolName,
      schoolId: `${lead.schoolName.substring(0, 4).toUpperCase()}-2026`,
      email: lead.email,
      password: '',
      tagline: 'Premier Educational Institution',
      logoBadge: lead.schoolName.substring(0, 3).toUpperCase(),
      logoUrl: '',
      loginHeroImageUrl: '',
      totalLicenses: lead.studentCount || '250',
      accentColor: '#2563eb',
      leadId: lead.id,
    });
    setShowAddModal(true);
  };

  const handleLeadStatus = async (id, newStatus) => {
    try {
      await adminService.updateLeadStatus(id, newStatus);
      setLeads((prev) => prev.map((l) => (l.id === id ? { ...l, status: newStatus } : l)));
      toast?.success(`Lead status updated to "${newStatus}"`);
    } catch (err) {
      toast?.error(err.message || 'Failed to update lead status');
    }
  };

  const handleDeleteLead = (id) => {
    setConfirmModalState({
      isOpen: true,
      title: 'Delete Demo Request Lead?',
      message: 'Are you sure you want to delete this incoming school demo request? This action cannot be undone.',
      confirmText: 'Delete Lead',
      loading: false,
      onConfirm: async () => {
        setConfirmModalState((prev) => ({ ...prev, loading: true }));
        try {
          await adminService.deleteLead(id);
          setLeads((prev) => prev.filter((l) => l.id !== id));
          toast?.success('Demo request lead deleted');
        } catch (err) {
          toast?.error(err.message || 'Failed to delete lead');
        } finally {
          setConfirmModalState({ isOpen: false, title: '', message: '', confirmText: 'Delete', onConfirm: null, loading: false });
        }
      },
    });
  };

  const handleCopy = (text, id) => {
    if (!text) {
      toast?.error('No password available to copy');
      return;
    }
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {
        try {
          const textArea = document.createElement('textarea');
          textArea.value = text;
          document.body.appendChild(textArea);
          textArea.select();
          document.execCommand('copy');
          document.body.removeChild(textArea);
        } catch (_) { }
      });
    } else {
      try {
        const textArea = document.createElement('textarea');
        textArea.value = text;
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      } catch (_) { }
    }
    setCopiedId(id);
    toast?.success('Password copied to clipboard');
    setTimeout(() => setCopiedId(null), 2000);
  };

  const togglePasswordVisibility = (id) => {
    setShowPasswords((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (!formData.name.trim() || !formData.schoolId.trim() || !formData.email.trim() || !formData.password.trim()) return;

    try {
      const res = await adminService.addPartnerSchool(formData);
      toast?.success(res.message || 'Partner School account created');
      loadAllData();

      setFormData({
        name: '',
        schoolId: '',
        email: '',
        password: '',
        tagline: 'Premier Educational Institution',
        logoBadge: '',
        logoUrl: '',
        loginHeroImageUrl: '',
        totalLicenses: '200',
        accentColor: '#2563eb',
        leadId: null,
        questionBankAccess: false,
        questionBankExams: ['NEET', 'JEE'],
      });
      setShowAddModal(false);
      if (res?.alreadyConverted && res?.institution?.id) {
        navigate(`/admin/schools/${res.institution.id}`);
      }
    } catch (err) {
      toast?.error(err.message || 'Failed to create partner school');
    }
  };

  const handleDelete = (id, name) => {
    setConfirmModalState({
      isOpen: true,
      title: 'Remove Partner School?',
      message: `Are you sure you want to remove "${name}" partner school? All associated licenses for this school will be unlinked.`,
      confirmText: 'Remove School',
      loading: false,
      onConfirm: async () => {
        setConfirmModalState((prev) => ({ ...prev, loading: true }));
        try {
          await adminService.deletePartnerSchool(id);
          toast?.success(`Partner School "${name}" deleted`);
          loadAllData();
        } catch (err) {
          toast?.error(err.message || 'Failed to delete partner school');
        } finally {
          setConfirmModalState({ isOpen: false, title: '', message: '', confirmText: 'Delete', onConfirm: null, loading: false });
        }
      },
    });
  };

  const filteredSchools = schools.filter(
    (s) =>
      s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.schoolId.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.email.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const totalLicensesCount = stats.issuedLicenses ?? schools.reduce((acc, s) => acc + Number(s.totalLicenses || 0), 0);
  const totalActiveStudentsCount = stats.enrolledStudents ?? schools.reduce((acc, s) => acc + Number(s.activeStudents || 0), 0);
  const utilizationRate = stats.utilizationRate ?? (totalLicensesCount > 0 ? Math.round((totalActiveStudentsCount / totalLicensesCount) * 1000) / 10 : 0);

  return (
    <div className="space-y-6 w-full max-w-full min-w-0">

      {/* 1. Header Banner */}
      <div className="rounded-2xl p-6 sm:p-7 border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#111827] shadow-xs">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-500/10 px-2.5 py-0.5 text-xs font-bold text-blue-600 dark:text-blue-400 border border-blue-500/20">
                <School className="h-3.5 w-3.5" />
                Institutional B2B Management
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white tracking-tight">
              Partner Schools & Coaching Centers
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium">
              Create and manage partner school accounts, assign student license limits, and set custom school branding logos.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => {
                if (selectedSchoolIds.length < 2) {
                  toast.info('Select at least 2 partner schools using checkboxes to compare.');
                  return;
                }
                setShowComparisonModal(true);
              }}
              disabled={selectedSchoolIds.length < 2}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-md hover:scale-105 transition cursor-pointer disabled:opacity-40"
              title="Compare 2-5 partner schools side-by-side"
            >
              <BarChart3 className="h-4 w-4" />
              <span>Compare Institutes ({selectedSchoolIds.length})</span>
            </button>

            <button
              onClick={() => setShowAddModal(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-md hover:bg-blue-700 transition cursor-pointer shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span>+ Add Partner School</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. Top Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
        <div className="rounded-2xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#111827] p-5 shadow-xs">
          <p className="text-xs font-extrabold text-slate-400 uppercase tracking-wider">Partner Schools</p>
          <p className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white mt-1">{schools.length}</p>
          <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 mt-1">Active Institutions</p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#111827] p-5 shadow-xs">
          <p className="text-xs font-extrabold text-slate-400 uppercase tracking-wider">Issued Licenses</p>
          <p className="text-2xl sm:text-3xl font-black text-blue-600 dark:text-blue-400 mt-1">{totalLicensesCount.toLocaleString()}</p>
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mt-1">Total Student Slots</p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#111827] p-5 shadow-xs">
          <p className="text-xs font-extrabold text-slate-400 uppercase tracking-wider">Enrolled Students</p>
          <p className="text-2xl sm:text-3xl font-black text-emerald-600 dark:text-emerald-400 mt-1">{totalActiveStudentsCount.toLocaleString()}</p>
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mt-1">Active Student Accounts</p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#111827] p-5 shadow-xs">
          <p className="text-xs font-extrabold text-slate-400 uppercase tracking-wider">Utilization Rate</p>
          <p className="text-2xl sm:text-3xl font-black text-purple-600 dark:text-purple-400 mt-1">
            {totalLicensesCount > 0 ? ((totalActiveStudentsCount / totalLicensesCount) * 100).toFixed(1) : 0}%
          </p>
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mt-1">License Capacity Used</p>
        </div>
      </div>

      {/* 2.5 INCOMING DEMO REQUESTS & LEADS */}
      {(() => {
        const pendingLeads = leads.filter((l) => !isLeadConverted(l));
        const convertedLeadsCount = leads.length - pendingLeads.length;
        const displayedLeads = showConvertedLeads ? leads : pendingLeads;
        return (
          <div className="rounded-2xl border border-blue-100 bg-white dark:border-slate-800 dark:bg-[#111827] p-6 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-blue-50 text-blue-600 dark:bg-cyan-500/10 dark:text-cyan-400 border border-blue-100 dark:border-cyan-500/20">
                  <Inbox className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                    <span>Incoming School Demo Requests</span>
                    <span className="rounded-full bg-blue-50 text-blue-700 dark:bg-cyan-500/20 dark:text-cyan-300 px-2.5 py-0.5 text-xs font-bold border border-blue-200 dark:border-cyan-500/30">
                      {pendingLeads.length} Pending Leads
                    </span>
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Real-time leads submitted via Schedule Demo form on the B2B portal.</p>
                </div>
              </div>
              {convertedLeadsCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowConvertedLeads((v) => !v)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                >
                  {showConvertedLeads ? 'Hide Converted' : `Show Converted (${convertedLeadsCount})`}
                </button>
              )}
            </div>

            <div className="w-full max-w-full overflow-x-auto min-w-0 custom-scrollbar">
              <table className="w-full min-w-[960px] text-left text-xs border-collapse">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                  <tr>
                    <th className="py-3 px-4 min-w-[250px]">School & Contact Person</th>
                    <th className="py-3 px-4 min-w-[210px]">Official Email & Phone</th>
                    <th className="py-3 px-4 min-w-[130px]">Target Capacity</th>
                    <th className="py-3 px-4 min-w-[120px]">Request Date</th>
                    <th className="py-3 px-4 min-w-[140px]">Status</th>
                    <th className="py-3 px-4 text-right min-w-[180px]">Quick Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {displayedLeads.length > 0 ? (
                    displayedLeads.map((lead) => (
                      <tr key={lead.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                        <td className="py-3.5 px-4 min-w-[250px]">
                          <div className="space-y-0.5 min-w-0">
                            <p className="font-extrabold text-slate-900 dark:text-white text-xs sm:text-sm leading-snug">{lead.schoolName}</p>
                            <p className="text-[11px] text-blue-600 dark:text-cyan-400 font-bold leading-snug">{lead.contactName}</p>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 min-w-[210px] whitespace-nowrap">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
                              <Mail className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                              <span>{lead.email}</span>
                            </div>
                            <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400 font-mono text-[11px]">
                              <Phone className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                              <span>{lead.phone}</span>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 min-w-[130px] font-bold text-slate-900 dark:text-slate-200 whitespace-nowrap">
                          {lead.studentCount} Students
                        </td>
                        <td className="py-3.5 px-4 min-w-[120px] text-slate-500 dark:text-slate-400 font-medium text-[11px] whitespace-nowrap">
                          {lead.createdAt}
                        </td>
                        <td className="py-3.5 px-4 min-w-[140px] whitespace-nowrap">
                          <select
                            value={lead.status}
                            onChange={(e) => handleLeadStatus(lead.id, e.target.value)}
                            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-extrabold text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer"
                          >
                            <option value="New Request">🟢 New Request</option>
                            <option value="Contacted">🔵 Contacted</option>
                            <option value="Demo Scheduled">🟣 Demo Scheduled</option>
                            <option value="Converted">⭐ Converted</option>
                            <option value="Rejected">🔴 Rejected</option>
                          </select>
                        </td>
                        <td className="py-3.5 px-4 text-right min-w-[180px] whitespace-nowrap">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedLead(lead)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer"
                              title="View Lead Details & Notes"
                            >
                              <Eye className="h-3.5 w-3.5 text-blue-500" />
                              <span>Inspect</span>
                            </button>
                            {isLeadConverted(lead) ? (
                              <button
                                type="button"
                                onClick={() => openConvertedSchool(lead)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-[11px] font-bold text-white shadow-xs transition cursor-pointer"
                                title="Open Converted Partner School"
                              >
                                <span>Open School</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleApproveLead(lead)}
                                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-1.5 text-[11px] font-bold text-white shadow-xs transition cursor-pointer"
                                title="Pre-fill & Approve Account"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                <span>Convert</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteLead(lead.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition cursor-pointer"
                              title="Delete Lead"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>

                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500 font-medium">
                        No new school demo requests yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}


      {/* 3. Partner Schools Roster Table */}
      <div className="rounded-2xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#111827] p-6 shadow-xs space-y-5">

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <span>Onboarded Partner Schools</span>
              <span className="rounded-full bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400 px-2.5 py-0.5 text-xs font-bold border border-blue-200 dark:border-blue-500/20">
                {filteredSchools.length}
              </span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Manage institutional credentials and access permissions.</p>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search school name or ID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2 pl-9 pr-3 text-xs font-semibold text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-white"
            />
          </div>
        </div>

        {/* Table */}
        <div className="w-full max-w-full overflow-x-auto min-w-0 custom-scrollbar">
          <table className="w-full min-w-[1050px] text-left text-xs border-collapse">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-3.5 px-3 w-10">
                  <input
                    type="checkbox"
                    checked={filteredSchools.length > 0 && selectedSchoolIds.length === filteredSchools.length}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedSchoolIds(filteredSchools.map((s) => s.id));
                      else setSelectedSchoolIds([]);
                    }}
                    className="rounded border-slate-300 dark:border-slate-700 text-blue-600 cursor-pointer"
                  />
                </th>
                <th className="py-3.5 px-4 min-w-[280px]">School Logo & Institution Name</th>
                <th className="py-3.5 px-4 min-w-[140px]">School Code / ID</th>
                <th className="py-3.5 px-4 min-w-[200px]">Admin Email</th>
                <th className="py-3.5 px-4 min-w-[140px]">Password</th>
                <th className="py-3.5 px-4 min-w-[140px]">License Capacity</th>
                <th className="py-3.5 px-4 min-w-[150px]">Question Bank</th>
                <th className="py-3.5 px-4 min-w-[120px]">Payment Status</th>
                <th className="py-3.5 px-4 text-right min-w-[220px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {filteredSchools.length > 0 ? (
                filteredSchools.map((school) => (
                  <tr key={school.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40 transition">
                    <td className="py-4 px-3 w-10">
                      <input
                        type="checkbox"
                        checked={selectedSchoolIds.includes(school.id)}
                        onChange={(e) => {
                          if (e.target.checked) setSelectedSchoolIds((prev) => [...prev, school.id]);
                          else setSelectedSchoolIds((prev) => prev.filter((id) => id !== school.id));
                        }}
                        className="rounded border-slate-300 dark:border-slate-700 text-blue-600 cursor-pointer"
                      />
                    </td>
                    {/* Logo & Name */}
                    <td className="py-4 px-4 min-w-[280px]">
                      <div className="flex items-center gap-3.5 min-w-0">
                        {/* Render Custom Logo Image or Emblem Badge */}
                        {school.logoUrl ? (
                          <img
                            src={school.logoUrl}
                            alt={school.name}
                            className="h-11 w-11 rounded-xl object-contain border border-slate-200 dark:border-slate-800 bg-white p-1 shrink-0"
                            onError={(e) => {
                              // Fallback if image fails to load
                              e.target.style.display = 'none';
                              e.target.nextSibling.style.display = 'flex';
                            }}
                          />
                        ) : null}
                        <div
                          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${school.logoBg || 'bg-blue-600'
                            } text-white font-extrabold text-sm shadow-xs border border-white/20 ${school.logoUrl ? 'hidden' : 'flex'
                            }`}
                        >
                          {school.logoBadge || school.name.substring(0, 3).toUpperCase()}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="font-extrabold text-slate-900 dark:text-white text-xs sm:text-sm leading-snug">{school.name}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium leading-snug mt-0.5">{school.tagline}</p>
                        </div>
                      </div>
                    </td>

                    {/* School Code */}
                    <td className="py-4 px-4 min-w-[140px] whitespace-nowrap">
                      <span className="font-mono font-bold text-xs text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 px-2.5 py-1 rounded-lg border border-blue-200 dark:border-blue-500/20">
                        {school.schoolId}
                      </span>
                    </td>

                    {/* Email */}
                    <td className="py-4 px-4 min-w-[200px] whitespace-nowrap">
                      <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-semibold">
                        <Mail className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span>{school.email}</span>
                      </div>
                    </td>

                    {/* Password */}
                    <td className="py-4 px-4 min-w-[140px] whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-slate-900 px-2 py-1 rounded border border-slate-200 dark:border-slate-800 select-all">
                          {showPasswords[school.id] ? (school.password || '••••••••') : '••••••••'}
                        </span>
                        <button
                          type="button"
                          onClick={() => togglePasswordVisibility(school.id)}
                          className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                          title="Toggle Password View"
                        >
                          {showPasswords[school.id] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopy(school.password, school.id)}
                          className="text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                          title="Copy Password"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        {copiedId === school.id && <span className="text-[10px] text-emerald-600 font-bold">Copied!</span>}
                      </div>
                    </td>

                    {/* License Capacity */}
                    <td className="py-4 px-4 min-w-[140px]">
                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px] font-bold">
                          <span className="text-slate-800 dark:text-slate-200">{school.activeStudents || 0} / {school.totalLicenses}</span>
                          <span className="text-slate-400">
                            {(((school.activeStudents || 0) / school.totalLicenses) * 100).toFixed(0)}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-blue-500 rounded-full"
                            style={{ width: `${((school.activeStudents || 0) / school.totalLicenses) * 100}%` }}
                          />
                        </div>
                      </div>
                    </td>

                    {/* Question Bank Access */}
                    <td className="py-4 px-4 min-w-[150px] whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleOpenQbModal(school)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-extrabold transition cursor-pointer ${school.questionBankAccess
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
                          : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200 dark:bg-slate-800/80 dark:text-slate-400 dark:border-slate-700'
                          }`}
                        title="Manage Question Bank Access for this Institute"
                      >
                        <BookOpen className="h-3 w-3" />
                        <span>
                          {school.questionBankAccess
                            ? `Active (${Array.isArray(school.questionBankExams) && school.questionBankExams.length > 0 ? school.questionBankExams.join('+') : 'All'})`
                            : 'Off • Grant'}
                        </span>
                      </button>
                    </td>

                    {/* Payment Status */}
                    <td className="py-4 px-4 min-w-[120px] whitespace-nowrap">
                      <select
                        value={school.paymentStatus || 'Paid'}
                        onChange={(e) => handlePaymentStatusChange(school.id, e.target.value)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-extrabold cursor-pointer focus:outline-none ${(school.paymentStatus || 'Paid') === 'Paid'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30'
                          : (school.paymentStatus || 'Paid') === 'Pending'
                            ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30'
                            : 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-500/20 dark:text-purple-300 dark:border-purple-500/30'
                          }`}
                      >
                        <option value="Paid">🟢 Paid</option>
                        <option value="Pending">🟡 Pending</option>
                        <option value="Partial">🟣 Partial</option>
                      </select>
                    </td>

                    {/* Actions */}
                    <td className="py-4 px-4 text-right min-w-[220px] whitespace-nowrap">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => navigate(`/admin/schools/${school.id}`)}
                          className="inline-flex items-center gap-1 rounded-lg border border-cyan-200 bg-cyan-50 px-2.5 py-1 text-[11px] font-bold text-cyan-700 hover:bg-cyan-100 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-cyan-300 transition cursor-pointer"
                          title="View School Detail & Institution Reports"
                        >
                          <BarChart3 className="h-3 w-3" />
                          <span>Reports</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenEditModal(school)}
                          className="p-1 rounded-lg text-slate-400 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-blue-500/10 dark:hover:text-blue-400 transition cursor-pointer"
                          title="Edit Partner School & Package Configuration"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openOwnerRecoveryModal(school)}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-700 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300 transition cursor-pointer"
                          title="Transfer / Recover Institution Owner"
                        >
                          <Key className="h-3 w-3" />
                          <span>Owner</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openSupportModal(school)}
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300 transition cursor-pointer"
                          title="Ticketed Support Access & Audit Log"
                        >
                          <ShieldCheck className="h-3 w-3" />
                          <span>Support</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openRestrictionModal(school)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition cursor-pointer ${school.restrictionStatus === 'restricted'
                            ? 'border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300'
                            : school.restrictionStatus === 'scheduled'
                              ? 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300'
                              : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          title="Schedule or Manage Institution Restriction"
                        >
                          <Clock className="h-3 w-3" />
                          <span>
                            {school.restrictionStatus === 'restricted'
                              ? 'Restricted'
                              : school.restrictionStatus === 'scheduled'
                                ? 'Scheduled'
                                : 'Restrict'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedSchoolInvoice(school)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300 transition cursor-pointer"
                          title="Generate & Record GST Invoice"
                        >
                          <FileText className="h-3 w-3" />
                          <span>Invoice</span>
                        </button>
                        <a
                          href="/for-schools"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-600 hover:bg-blue-100 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-400 dark:hover:bg-blue-500/20 transition"
                          title="Open B2B Portal Demo"
                        >
                          <span>Portal Login</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>

                        <button
                          type="button"
                          onClick={() => handleDelete(school.id, school.name)}
                          className="p-1 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10 dark:hover:text-rose-400 transition cursor-pointer"
                          title="Delete School Account"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400 font-medium">
                    No partner schools found. Click "+ Add Partner School" to create one.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 4. ADD PARTNER SCHOOL MODAL */}
      {showAddModal && createPortal(
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">

          <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827] p-6 sm:p-7 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                  <School className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 dark:text-white text-base sm:text-lg">Add New Partner School</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Issue school credentials and set logo branding.</p>
                </div>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white p-1 rounded-lg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="space-y-4">
              {/* School Name */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  School / Institution Full Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Modern School Barakhamba"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-semibold text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                />
              </div>

              {/* School ID Code & Tagline */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    School Code / ID *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. MODERN-2026"
                    value={formData.schoolId}
                    onChange={(e) => setFormData({ ...formData, schoolId: e.target.value.toUpperCase() })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-mono font-bold text-blue-600 dark:text-blue-400 uppercase focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Tagline / City
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. New Delhi Campus"
                    value={formData.tagline}
                    onChange={(e) => setFormData({ ...formData, tagline: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-medium text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Admin Email & Password */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Admin Email *
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="principal@modernschool.ac.in"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-medium text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Admin Password *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Set Password"
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-mono font-bold text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Custom Logo Image (File Upload or URL) & Logo Badge */}
              <div className="grid grid-cols-2 gap-3">
                <SchoolImageUploadField
                  label="School Logo Image"
                  value={formData.logoUrl}
                  onChange={(val) => setFormData((prev) => ({ ...prev, logoUrl: val }))}
                  emptyButtonText="📁 Upload Logo File"
                  uploadedLabel="Logo Uploaded"
                  maxDim={500}
                />

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Backup Emblem Badge Text
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. MOD (3 letters)"
                    maxLength={5}
                    value={formData.logoBadge}
                    onChange={(e) => setFormData({ ...formData, logoBadge: e.target.value.toUpperCase() })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-extrabold uppercase text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                  />
                  <p className="text-[10px] text-slate-400 mt-1 font-medium">Used if image file is not provided.</p>
                </div>
              </div>

              <SchoolImageUploadField
                label="Student Login Portal Banner Image (16:9 Classroom Photo)"
                value={formData.loginHeroImageUrl}
                onChange={(val) => setFormData((prev) => ({ ...prev, loginHeroImageUrl: val }))}
                emptyButtonText="🖼️ Upload Custom Classroom / Institute Photo"
                changeButtonText="Change Banner Photo"
                uploadedLabel="Custom Banner Image Set"
                removeText="Reset to Default"
                helperText={`Optional. If blank, the default classroom photo (${DEFAULT_LOGIN_HERO_IMAGE}) is shown on the institute student login page.`}
                wide
                maxDim={1280}
              />


              {/* Student License Limit */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Issued Student License Limit *
                </label>
                <input
                  type="number"
                  required
                  placeholder="200"
                  value={formData.maxStudents}
                  onChange={(e) => setFormData({ ...formData, maxStudents: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                />
              </div>

              {/* Question Bank Access */}
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 space-y-2">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5 text-emerald-500" />
                    Grant Master Question Bank Access
                  </span>
                  <input
                    type="checkbox"
                    checked={Boolean(formData.questionBankAccess)}
                    onChange={(e) => setFormData({ ...formData, questionBankAccess: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600 cursor-pointer"
                  />
                </label>
                {formData.questionBankAccess && (
                  <div className="flex items-center gap-3 pt-1 text-xs">
                    {['NEET', 'JEE'].map((exam) => (
                      <label key={exam} className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={(formData.questionBankExams || ['NEET', 'JEE']).includes(exam)}
                          onChange={() =>
                            handleToggleQbExam(
                              formData.questionBankExams || ['NEET', 'JEE'],
                              exam,
                              (next) => setFormData((prev) => ({ ...prev, questionBankExams: next }))
                            )
                          }
                          className="rounded border-slate-300 text-emerald-600"
                        />
                        <span>{exam} Bank</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-xl border border-slate-300 bg-slate-100 dark:border-slate-800 dark:bg-slate-900 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-blue-600 px-5 py-2 text-xs font-bold text-white shadow-md hover:bg-blue-700 transition"
                >
                  Create School Account
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* 5. LEAD DETAILS & FOLLOW-UP NOTES MODAL */}

      {selectedLead && createPortal(
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827] p-6 sm:p-7 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-extrabold text-slate-900 dark:text-white text-base sm:text-lg">{selectedLead.schoolName}</h3>
                <p className="text-xs text-blue-600 dark:text-cyan-400 font-semibold">Lead Details & Follow-up History</p>
              </div>
              <button
                onClick={() => setSelectedLead(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white p-1 rounded-lg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Grid of 11 Lead Fields */}
            <div className="grid grid-cols-2 gap-3 text-xs border border-slate-100 dark:border-slate-800 p-4 rounded-2xl bg-slate-50/50 dark:bg-slate-900/50">
              <div><span className="text-slate-400">Contact Person:</span> <strong className="text-slate-900 dark:text-white block">{selectedLead.contactName || 'N/A'}</strong></div>
              <div><span className="text-slate-400">Designation:</span> <strong className="text-slate-900 dark:text-white block">{selectedLead.designation || 'Principal'}</strong></div>
              <div><span className="text-slate-400">Official Email:</span> <strong className="text-slate-900 dark:text-white block font-mono">{selectedLead.email}</strong></div>
              <div><span className="text-slate-400">Phone / WhatsApp:</span> <strong className="text-slate-900 dark:text-white block font-mono">{selectedLead.phone}</strong></div>
              <div><span className="text-slate-400">City & State:</span> <strong className="text-slate-900 dark:text-white block">{selectedLead.city || 'Delhi'}, {selectedLead.state || 'NCR'}</strong></div>
              <div><span className="text-slate-400">Institution Type:</span> <strong className="text-slate-900 dark:text-white block">{selectedLead.institutionType || 'School'}</strong></div>
              <div><span className="text-slate-400">Student Capacity:</span> <strong className="text-slate-900 dark:text-white block">{selectedLead.studentCount} Students</strong></div>
              <div><span className="text-slate-400">Target Exam:</span> <strong className="text-slate-900 dark:text-white block">{selectedLead.preferredCourse || 'NEET / JEE'}</strong></div>
              {selectedLead.message && (
                <div className="col-span-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <span className="text-slate-400 block mb-0.5">Special Message:</span>
                  <p className="text-slate-700 dark:text-slate-300 italic">{selectedLead.message}</p>
                </div>
              )}
            </div>

            {/* Lead Status Manager */}
            <div className="flex items-center justify-between p-3 rounded-xl bg-blue-50/50 dark:bg-blue-500/10 border border-blue-100 dark:border-blue-500/20">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Lead Status:</span>
              <select
                value={selectedLead.status}
                onChange={(e) => {
                  handleLeadStatus(selectedLead.id, e.target.value);
                  setSelectedLead({ ...selectedLead, status: e.target.value });
                }}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1 text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none"
              >
                <option value="New Request">🟢 New Request</option>
                <option value="Contacted">🔵 Contacted</option>
                <option value="Demo Scheduled">🟣 Demo Scheduled</option>
                <option value="Converted">⭐ Converted</option>
                <option value="Rejected">🔴 Rejected</option>
              </select>
            </div>

            {/* Follow-up Notes Section */}
            <div className="space-y-3 pt-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">Follow-up Notes</h4>

              <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
                {(leadNotes[selectedLead.id] || []).length > 0 ? (
                  (leadNotes[selectedLead.id] || []).map((note, i) => (
                    <div key={i} className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 text-xs space-y-1">
                      <div className="flex justify-between text-[10px] text-slate-400 font-bold">
                        <span>{note.author}</span>
                        <span>{note.time}</span>
                      </div>
                      <p className="text-slate-800 dark:text-slate-200 font-medium">{note.text}</p>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-slate-400 italic">No follow-up notes logged yet.</p>
                )}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Type follow-up note (e.g. Call completed, demo fixed for Friday)..."
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSaveNote}
                  className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 transition"
                >
                  Save Note
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-between items-center">
              <button
                type="button"
                onClick={() => setSelectedLead(null)}
                className="rounded-xl border border-slate-300 bg-slate-100 dark:border-slate-800 dark:bg-slate-900 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-300"
              >
                Close
              </button>
              {isLeadConverted(selectedLead) ? (
                <button
                  type="button"
                  onClick={() => {
                    openConvertedSchool(selectedLead);
                    setSelectedLead(null);
                  }}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 py-2 text-xs font-bold text-white shadow-md transition"
                >
                  Open Partner School
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    handleApproveLead(selectedLead);
                    setSelectedLead(null);
                  }}
                  className="rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 px-5 py-2 text-xs font-bold text-white shadow-md hover:scale-105 transition"
                >
                  ⭐ Convert to Official Partner School
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 6. GST INVOICE & CUSTOM PRICING GENERATOR MODAL */}
      {selectedSchoolInvoice && createPortal(
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827] p-6 sm:p-7 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-extrabold text-slate-900 dark:text-white text-base sm:text-lg">Generate B2B Tax Invoice</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">{selectedSchoolInvoice.name}</p>
              </div>
              <button
                onClick={() => setSelectedSchoolInvoice(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white p-1 rounded-lg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex justify-between font-mono"><span className="text-slate-400">Invoice No:</span> <strong className="text-slate-900 dark:text-white">EDV-B2B-2026-089</strong></div>
                <div className="flex justify-between font-mono"><span className="text-slate-400">School Code:</span> <strong className="text-blue-600">{selectedSchoolInvoice.schoolId}</strong></div>
                <div className="flex justify-between"><span className="text-slate-400">Target Package:</span> <strong className="text-slate-900 dark:text-white">{selectedSchoolInvoice.packageType || 'NEET-UG 2027 AIETS (1-Year)'}</strong></div>
              </div>

              {/* Volume Pricing & Rate Controller */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">Total Licenses</label>
                    <span className="text-[10px] text-cyan-600 dark:text-cyan-400 font-extrabold">
                      {invoiceLicenses >= 1000 ? '50% Tier' : invoiceLicenses >= 500 ? '40% Tier' : invoiceLicenses >= 200 ? '25% Tier' : 'Standard'}
                    </span>
                  </div>
                  <input
                    type="number"
                    value={invoiceLicenses}
                    onChange={(e) => {
                      const count = parseInt(e.target.value) || 0;
                      setInvoiceLicenses(count);
                      // Auto update rate based on volume tiers if not custom edited
                      if (count >= 1000) setInvoiceCustomPrice(999);
                      else if (count >= 500) setInvoiceCustomPrice(1199);
                      else if (count >= 200) setInvoiceCustomPrice(1499);
                      else setInvoiceCustomPrice(1999);
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3 py-2 font-bold text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Custom Rate / Student (₹)</label>
                  <input
                    type="number"
                    value={invoiceCustomPrice}
                    onChange={(e) => setInvoiceCustomPrice(parseInt(e.target.value) || 0)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3 py-2 font-bold text-emerald-600 dark:text-emerald-400"
                  />
                </div>
              </div>

              {/* Promotional Offer / Coupon Code Engine */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">Apply Promo / Coupon Code</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Try EDVEDUM20 or EARLYBIRD15..."
                    value={couponCodeInput}
                    onChange={(e) => setCouponCodeInput(e.target.value.toUpperCase())}
                    className="flex-1 uppercase font-mono rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const code = couponCodeInput.trim().toUpperCase();
                      if (code === 'EDVEDUM20') {
                        setAppliedCoupon({ code: 'EDVEDUM20', type: 'percent', value: 20, label: '20% Special B2B Discount' });
                      } else if (code === 'EARLYBIRD15') {
                        setAppliedCoupon({ code: 'EARLYBIRD15', type: 'percent', value: 15, label: '15% Early Bird Offer' });
                      } else if (code === 'SCHOOL5000') {
                        setAppliedCoupon({ code: 'SCHOOL5000', type: 'flat', value: 5000, label: '₹5,000 Flat Grant Discount' });
                      } else {
                        toast?.error('Invalid Coupon Code! Try EDVEDUM20, EARLYBIRD15, or SCHOOL5000');
                      }
                    }}
                    className="rounded-xl bg-slate-800 dark:bg-slate-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-slate-700 cursor-pointer"
                  >
                    Apply Code
                  </button>
                </div>
                {appliedCoupon && (
                  <div className="flex items-center justify-between text-[11px] p-2 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-bold">
                    <span>🎟️ Coupon Applied: {appliedCoupon.label} ({appliedCoupon.code})</span>
                    <button onClick={() => setAppliedCoupon(null)} className="text-rose-400 hover:underline">Remove</button>
                  </div>
                )}
              </div>

              {/* Dynamic GST & Billing Calculation Table */}
              {(() => {
                const subtotal = invoiceLicenses * invoiceCustomPrice;
                const discount = appliedCoupon
                  ? (appliedCoupon.type === 'percent' ? Math.round(subtotal * (appliedCoupon.value / 100)) : appliedCoupon.value)
                  : 0;
                const netSubtotal = Math.max(0, subtotal - discount);
                const gst = Math.round(netSubtotal * 0.18);
                const grandTotal = netSubtotal + gst;
                const invNum = `INV-EDV-2026-${Math.floor(1000 + Math.random() * 9000)}`;

                return (
                  <div className="space-y-3">
                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 space-y-1.5 font-mono text-xs">
                      <div className="flex justify-between"><span className="text-slate-500">Subtotal ({invoiceLicenses} x ₹{invoiceCustomPrice.toLocaleString()}):</span> <span>₹{subtotal.toLocaleString()}.00</span></div>
                      {discount > 0 && (
                        <div className="flex justify-between text-emerald-500"><span className="text-emerald-500 font-bold">Coupon Discount ({appliedCoupon?.code}):</span> <span>- ₹{discount.toLocaleString()}.00</span></div>
                      )}
                      <div className="flex justify-between"><span className="text-slate-500">GST (18% HSN 9992):</span> <span>₹{gst.toLocaleString()}.00</span></div>
                      <div className="flex justify-between text-sm font-black pt-1.5 border-t border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white">
                        <span>Grand Total Payable:</span>
                        <span className="text-emerald-600 dark:text-emerald-400">₹{grandTotal.toLocaleString()}.00</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSaveInvoiceToDb({
                        invoiceNumber: invNum,
                        packageName: 'NEET-UG 2027 AIETS Institutional Package',
                        pricePerStudent: invoiceCustomPrice,
                        licenseQuantity: invoiceLicenses,
                        subtotal,
                        gstAmount: gst,
                        totalAmount: grandTotal,
                        paymentStatus: selectedSchoolInvoice.paymentStatus || 'Paid',
                      })}
                      className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-xs transition"
                    >
                      💾 Record Tax Invoice to System Database
                    </button>
                  </div>
                );
              })()}

              {/* Recorded Invoices History Table */}
              {storedInvoices.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">Database Recorded Invoices ({storedInvoices.length})</h4>
                  <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                    {storedInvoices.map((inv) => (
                      <div key={inv.id} className="flex items-center justify-between p-2 rounded-lg bg-slate-100 dark:bg-slate-900 text-[11px] font-mono">
                        <div>
                          <strong className="text-blue-600 dark:text-blue-400 block">{inv.invoice_number}</strong>
                          <span className="text-slate-400">{inv.license_quantity} Licenses • ₹{Number(inv.total_amount).toLocaleString()}</span>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-bold">{inv.payment_status || 'Paid'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setSelectedSchoolInvoice(null)}
                className="rounded-xl border border-slate-300 bg-slate-100 dark:border-slate-800 dark:bg-slate-900 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-300"
              >
                Close
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 7. EDIT PARTNER SCHOOL MODAL */}
      {editingSchool && createPortal(
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827] p-6 sm:p-7 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                  <Pencil className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 dark:text-white text-base sm:text-lg">Edit Partner School Account</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{editingSchool.name}</p>
                </div>
              </div>
              <button
                onClick={() => setEditingSchool(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white p-1 rounded-lg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">School / Institution Name *</label>
                  <input
                    type="text"
                    required
                    value={editFormData.name}
                    onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">School ID Code *</label>
                  <input
                    type="text"
                    required
                    value={editFormData.schoolId}
                    onChange={(e) => setEditFormData({ ...editFormData, schoolId: e.target.value.toUpperCase() })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-mono font-bold text-blue-600 dark:text-blue-400 uppercase focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Admin Email *</label>
                  <input
                    type="email"
                    required
                    value={editFormData.email}
                    onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-medium text-slate-900 dark:text-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Admin Password</label>
                  <input
                    type="text"
                    value={editFormData.password}
                    onChange={(e) => setEditFormData({ ...editFormData, password: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Tagline / Location</label>
                  <input
                    type="text"
                    value={editFormData.tagline}
                    onChange={(e) => setEditFormData({ ...editFormData, tagline: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-medium text-slate-900 dark:text-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Issued License Limit</label>
                  <input
                    type="number"
                    value={editFormData.totalLicenses}
                    onChange={(e) => setEditFormData({ ...editFormData, totalLicenses: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-white focus:outline-none"
                  />
                </div>
              </div>

              {/* GSTIN, Custom Price & Payment Status */}
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">GSTIN Number</label>
                  <input
                    type="text"
                    placeholder="e.g. 07AAAAA0000A1Z5"
                    value={editFormData.gstin}
                    onChange={(e) => setEditFormData({ ...editFormData, gstin: e.target.value.toUpperCase() })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3 py-2 text-xs font-mono font-bold uppercase text-slate-900 dark:text-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Custom Rate / Student (₹)</label>
                  <input
                    type="number"
                    value={editFormData.customPrice}
                    onChange={(e) => setEditFormData({ ...editFormData, customPrice: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3 py-2 text-xs font-bold text-emerald-600 dark:text-emerald-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Payment Status</label>
                  <select
                    value={editFormData.paymentStatus}
                    onChange={(e) => setEditFormData({ ...editFormData, paymentStatus: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white focus:outline-none"
                  >
                    <option value="Paid">🟢 Paid</option>
                    <option value="Pending">🟡 Pending</option>
                    <option value="Partial">🟣 Partial</option>
                  </select>
                </div>
              </div>

              {/* Portal Logo & Login Banner Image */}
              <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 space-y-3">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <ImageIcon className="h-4 w-4 text-blue-500" />
                  <span>Student Login Portal Branding</span>
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <SchoolImageUploadField
                    label="Institute Logo Image"
                    value={editFormData.logoUrl}
                    onChange={(val) => setEditFormData((prev) => ({ ...prev, logoUrl: val }))}
                    emptyButtonText="📁 Upload Logo File"
                    uploadedLabel="Logo Ready"
                    maxDim={500}
                  />
                  <SchoolImageUploadField
                    label="Login Banner Photo (Bigger Image)"
                    value={editFormData.loginHeroImageUrl}
                    onChange={(val) => setEditFormData((prev) => ({ ...prev, loginHeroImageUrl: val }))}
                    emptyButtonText="🖼️ Upload Custom Banner Photo"
                    changeButtonText="Change Banner Photo"
                    uploadedLabel="Custom Banner Set"
                    removeText="Reset Default"
                    helperText="Shown on left of Student Login page. Leave blank for default classroom photo."
                    wide
                    maxDim={1280}
                  />
                </div>
              </div>

              {/* Package Assignment Panel */}
              <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 space-y-3">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Package className="h-4 w-4 text-blue-500" />
                  <span>Assigned Test Series ({schoolPackages.length})</span>
                </h4>

                <div className="space-y-1.5">
                  {schoolPackages.length > 0 ? (
                    schoolPackages.map((pkg) => (
                      <div key={pkg.id} className="flex items-center justify-between p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
                        <span className="font-bold text-slate-800 dark:text-slate-200">{pkg.packageName}</span>
                        <button
                          type="button"
                          onClick={() => handleRemovePackage(pkg.packageId)}
                          className="p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 rounded"
                          title="Remove Test Series"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  ) : (
                    <p className="text-xs text-slate-400 italic">No test series assigned yet.</p>
                  )}
                </div>

                <div className="flex gap-2">
                  <select
                    value={selectedPackageToAssign}
                    onChange={(e) => setSelectedPackageToAssign(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-300 bg-white dark:border-slate-800 dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">-- Select Test Series to Assign --</option>
                    {availablePackages.map((p) => (
                      <option key={p.id} value={p.id}>{p.package_name || p.packageName || p.title}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleAssignPackage}
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                  >
                    + Assign
                  </button>
                </div>
              </div>

              {/* Question Bank Access Panel */}
              <div className="p-3.5 rounded-2xl border border-emerald-200/80 dark:border-emerald-500/20 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                      <BookOpen className="h-4 w-4" />
                      <span>Question Bank Access Control</span>
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Allow this institute to pick questions from your master Question Bank to build and assign tests.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={Boolean(editFormData.questionBankAccess)}
                      onChange={(e) => setEditFormData({ ...editFormData, questionBankAccess: e.target.checked })}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 cursor-pointer"
                    />
                    <span className="text-xs font-extrabold text-slate-800 dark:text-slate-200">
                      {editFormData.questionBankAccess ? 'Enabled' : 'Disabled'}
                    </span>
                  </label>
                </div>

                {editFormData.questionBankAccess && (
                  <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-emerald-200/60 dark:border-emerald-800/40">
                    <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Allowed Exam Streams:</span>
                    {['NEET', 'JEE'].map((exam) => (
                      <label key={exam} className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={(editFormData.questionBankExams || ['NEET', 'JEE']).includes(exam)}
                          onChange={() =>
                            handleToggleQbExam(
                              editFormData.questionBankExams || ['NEET', 'JEE'],
                              exam,
                              (next) => setEditFormData((prev) => ({ ...prev, questionBankExams: next }))
                            )
                          }
                          className="rounded border-slate-300 text-emerald-600 cursor-pointer"
                        />
                        <span>{exam}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditingSchool(null)}
                  className="rounded-xl border border-slate-300 bg-slate-100 dark:border-slate-800 dark:bg-slate-900 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-blue-600 px-5 py-2 text-xs font-bold text-white shadow-md hover:bg-blue-700 transition"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {showComparisonModal && (
        <InstituteComparisonModal
          selectedSchoolIds={selectedSchoolIds}
          onClose={() => setShowComparisonModal(false)}
          isDarkMode={true}
        />
      )}

      {qbModalSchool && createPortal(
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827] p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 dark:text-white text-base">Question Bank Access Control</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{qbModalSchool.name} ({qbModalSchool.schoolId})</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQbModalSchool(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white p-1 rounded-lg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4">
              <label className="flex items-center justify-between p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 cursor-pointer">
                <div>
                  <span className="text-xs font-extrabold text-slate-900 dark:text-white block">
                    Allow Question Bank Test Creation
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    When enabled, this institute can browse questions and build custom tests for its students.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={qbEnabledDraft}
                  onChange={(e) => setQbEnabledDraft(e.target.checked)}
                  className="h-5 w-5 rounded border-slate-300 text-emerald-600 cursor-pointer shrink-0 ml-3"
                />
              </label>

              {qbEnabledDraft && (
                <div className="p-4 rounded-2xl border border-emerald-200 dark:border-emerald-500/20 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-2.5">
                  <p className="text-xs font-extrabold text-emerald-800 dark:text-emerald-300">
                    Choose Exam Streams Accessible to {qbModalSchool.name}
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    {['NEET', 'JEE'].map((exam) => {
                      const active = qbExamsDraft.includes(exam);
                      return (
                        <button
                          key={exam}
                          type="button"
                          onClick={() => handleToggleQbExam(qbExamsDraft, exam, setQbExamsDraft)}
                          className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-xs font-extrabold transition cursor-pointer ${active
                            ? 'bg-emerald-600 text-white border-emerald-500 shadow-xs'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                        >
                          <span>{exam} Bank</span>
                          {active && <Check className="h-3.5 w-3.5" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setQbModalSchool(null)}
                className="rounded-xl border border-slate-300 bg-slate-100 dark:border-slate-800 dark:bg-slate-900 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={qbSaving}
                onClick={handleSaveQbAccess}
                className="rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-5 py-2 text-xs font-bold text-white shadow-md transition cursor-pointer"
              >
                {qbSaving ? 'Saving...' : qbEnabledDraft ? 'Save & Grant Access' : 'Revoke Access'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Owner Recovery Modal */}
      {ownerModalSchool && createPortal(
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827] p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-extrabold text-slate-900 dark:text-white text-base">Institution Owner Recovery</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {ownerModalSchool.name} (Current: {ownerModalSchool.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOwnerModalSchool(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white p-1 rounded-lg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleRecoverOwner} className="space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-200 text-[11px] font-medium">
                The former owner will immediately lose login &amp; API access. All teacher and learner IDs in this school remain unchanged.
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">New Owner Name *</label>
                <input
                  type="text"
                  required
                  value={ownerForm.newOwnerName}
                  onChange={(e) => setOwnerForm((f) => ({ ...f, newOwnerName: e.target.value }))}
                  placeholder="Dr. Ananya Verma"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">New Owner Email *</label>
                <input
                  type="email"
                  required
                  value={ownerForm.newOwnerEmail}
                  onChange={(e) => setOwnerForm((f) => ({ ...f, newOwnerEmail: e.target.value }))}
                  placeholder="newowner@school.edu"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">New Owner Password (min 8 chars) *</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={ownerForm.newOwnerPassword}
                  onChange={(e) => setOwnerForm((f) => ({ ...f, newOwnerPassword: e.target.value }))}
                  placeholder="Strong password"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setOwnerModalSchool(null)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 font-bold text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingOwner}
                  className="rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 px-5 py-2 font-bold text-white shadow-md transition cursor-pointer"
                >
                  {savingOwner ? 'Transferring...' : 'Transfer Ownership'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Support Access & Audit Modal */}
      {supportModalSchool && createPortal(
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-2xl rounded-3xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827] p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-extrabold text-slate-900 dark:text-white text-base">Support Access & Audit</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">{supportModalSchool.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setSupportModalSchool(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white p-1 rounded-lg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleStartSupportSession} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Support Ticket ID *</label>
                <input
                  type="text"
                  required
                  value={supportTicketId}
                  onChange={(e) => setSupportTicketId(e.target.value)}
                  placeholder="SUP-1042"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Duration (minutes)</label>
                <input
                  type="number"
                  min={1}
                  max={480}
                  value={supportDuration}
                  onChange={(e) => setSupportDuration(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={supportBusy}
                className="rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-4 py-2 font-bold text-white shadow-xs transition cursor-pointer"
              >
                Start Support Session
              </button>
            </form>

            <div className="space-y-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">Support Sessions</h4>
              <div className="space-y-2 max-h-44 overflow-y-auto">
                {supportSessions.length > 0 ? (
                  supportSessions.map((s) => (
                    <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs">
                      <div>
                        <span className="font-extrabold text-slate-900 dark:text-white mr-2">Ticket: {s.ticket_id}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${s.status === 'active' ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                          }`}>
                          {s.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleTestSupportRead(s.id)}
                          className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-100 cursor-pointer"
                        >
                          Test Read
                        </button>
                        {s.status === 'active' && (
                          <button
                            type="button"
                            disabled={supportBusy}
                            onClick={() => handleExpireSupportSession(s.id)}
                            className="rounded-lg bg-rose-600 hover:bg-rose-700 px-2.5 py-1 text-[11px] font-bold text-white cursor-pointer"
                          >
                            Expire Now
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-slate-400">No support sessions recorded for this school yet.</p>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">Audit Log (Ticket Retained)</h4>
              <div className="space-y-1.5 max-h-44 overflow-y-auto text-[11px]">
                {supportAuditLogs.length > 0 ? (
                  supportAuditLogs.map((log) => (
                    <div key={log.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/40 border border-slate-200/70 dark:border-slate-800">
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{log.ticket_id}</span>
                      <span className="font-semibold text-slate-700 dark:text-slate-300">{log.action}</span>
                      <span className="text-slate-400">{new Date(log.created_at).toLocaleString()}</span>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-slate-400">No audit entries yet.</p>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Schedule Institution Restriction Modal */}
      {restrictionModalSchool && createPortal(
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827] p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-extrabold text-slate-900 dark:text-white text-base">Institution Lifecycle Restriction</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">{restrictionModalSchool.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setRestrictionModalSchool(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white p-1 rounded-lg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveRestriction} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">Restriction Mode</label>
                <select
                  value={restrictionForm.restrictionStatus}
                  onChange={(e) => setRestrictionForm((f) => ({ ...f, restrictionStatus: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-bold text-slate-900 dark:text-white focus:outline-none"
                >
                  <option value="active">Active (Unrestricted)</option>
                  <option value="scheduled">Schedule Restriction (Mid-Exam Safe)</option>
                  <option value="restricted">Restrict Immediately</option>
                </select>
              </div>

              {restrictionForm.restrictionStatus === 'scheduled' && (
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">Restriction Effective Date & Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={restrictionForm.restrictionScheduledAt}
                    onChange={(e) => setRestrictionForm((f) => ({ ...f, restrictionScheduledAt: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">Reason (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g. Pending invoice / Scheduled maintenance"
                  value={restrictionForm.restrictionReason}
                  onChange={(e) => setRestrictionForm((f) => ({ ...f, restrictionReason: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-900 dark:text-white focus:outline-none"
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={restrictionForm.allowInProgressCompletion}
                  onChange={(e) => setRestrictionForm((f) => ({ ...f, allowInProgressCompletion: e.target.checked }))}
                  className="mt-0.5 rounded border-slate-300 text-blue-600"
                />
                <div>
                  <span className="font-bold text-slate-900 dark:text-white block">Preserve answers & allow authorised completion</span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Students already taking an exam keep their saved answers and can finish/submit; only new exam starts are blocked.
                  </span>
                </div>
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setRestrictionModalSchool(null)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRestriction}
                  className="rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-5 py-2 text-xs font-bold text-white shadow-md transition cursor-pointer"
                >
                  {savingRestriction ? 'Saving...' : 'Save Lifecycle Policy'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      <ConfirmModal
        isOpen={confirmModalState.isOpen}
        onClose={() => setConfirmModalState((prev) => ({ ...prev, isOpen: false }))}
        onConfirm={confirmModalState.onConfirm}
        title={confirmModalState.title}
        message={confirmModalState.message}
        confirmText={confirmModalState.confirmText}
        loading={confirmModalState.loading}
        variant="danger"
      />

    </div>
  );
}


