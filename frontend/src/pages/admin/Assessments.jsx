import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { adminService, testSeriesService } from '../../lib/services.js';
import { getMediaUrl } from '../../lib/media.js';
import { Spinner, Badge } from '../../components/ui.jsx';
import { AdminHeader } from '../../components/admin/AdminUI.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import DateTimePickerWithAmPm from '../../components/common/DateTimePickerWithAmPm.jsx';
import {
  CalendarDays,
  Plus,
  Search,
  Pencil,
  Trash2,
  Upload,
  UserCheck,
  BellRing,
  BookOpen,
  Users,
  Building2,
  FileText,
  Clock,
  CheckCircle2,
  PauseCircle,
  X,
  AlertCircle,
  Download,
  Filter,
  Send,
  Sparkles,
  Trophy,
  Award,
  Eye,
  Radio,
  Mail,
  GraduationCap,
  Layers,
  Stethoscope,
  Compass,
  Swords
} from 'lucide-react';
import { isTestLive } from '../../lib/testStatus.js';

const TEST_TYPES = ['AIETS', 'EDVEDUM Battleground', 'Unit Test', 'Part Test', 'Cumulative Test', 'Full Syllabus Mock'];
const EXAM_SECTIONS = ['All', 'NEET', 'JEE', 'Battleground'];
const CLASS_LEVELS = ['Class 11', 'Class 12', 'Repeater'];

export const isBattlegroundTest = (t) => {
  if (!t) return false;
  const type = String(t.test_type || '').toLowerCase();
  const name = String(t.test_name || t.title || '').toLowerCase();
  const exam = String(t.exam_type || '').toLowerCase();
  return (
    type.includes('battleground') ||
    type.includes('booster') ||
    name.includes('battleground') ||
    name.includes('booster test') ||
    exam.includes('battleground')
  );
};

export const resolveTestExam = (t) => {
  if (!t) return 'NEET';
  if (isBattlegroundTest(t)) return 'Battleground';
  if (t.exam_type) {
    const et = String(t.exam_type).toUpperCase();
    if (et.includes('JEE')) return 'JEE';
    if (et.includes('NEET')) return 'NEET';
    if (et.includes('BATTLEGROUND')) return 'Battleground';
  }
  const text = `${t.test_name || ''} ${t.title || ''} ${t.test_type || ''} ${t.subject || ''} ${t.syllabus || ''}`.toLowerCase();
  if (/\b(jee|math|mathematics|iit|advanced|mains)\b/i.test(text)) return 'JEE';
  return 'NEET';
};

export const resolveTestClass = (t) => {
  if (!t) return 'Class 12';
  if (t.class_level) {
    const cl = String(t.class_level).toLowerCase();
    if (cl.includes('repeater') || cl.includes('dropper') || cl.includes('pass')) return 'Repeater';
    if (cl.includes('11')) return 'Class 11';
    if (cl.includes('12')) return 'Class 12';
    return t.class_level;
  }
  if (t.linked_test_series_title) {
    const s = String(t.linked_test_series_title).toLowerCase();
    if (s.includes('repeater') || s.includes('dropper')) return 'Repeater';
    if (s.includes('11')) return 'Class 11';
    if (s.includes('12')) return 'Class 12';
  }
  const text = `${t.test_name || ''} ${t.syllabus || ''}`.toLowerCase();
  if (/\b(repeater|repeaters|dropper|droppers|12th\s*pass|passed\s*12)\b/i.test(text)) return 'Repeater';
  if (/\b(class\s*11|11th)\b/i.test(text)) return 'Class 11';
  if (/\b(class\s*12|12th)\b/i.test(text)) return 'Class 12';
  return 'Class 12';
};

export const resolveTestCategory = (t) => {
  if (isBattlegroundTest(t)) {
    return 'Battleground';
  }
  const exam = resolveTestExam(t);
  const cl = resolveTestClass(t) || 'Class 12';
  return `${exam} ${cl}`;
};

export const isPersonalStudentTest = (t) => {
  if (!t) return false;
  if (t.is_personal) return true;
  if (t.is_institution_custom || t.institution_id) return true;
  if (t.type && ['ai_weak_topic', 'mistake_book', 'personal', 'student_practice'].includes(t.type)) return true;
  if (t.test_type && ['mistake_book', 'ai_weak_topic', 'personal', 'student_practice'].includes(t.test_type)) return true;
  const name = (t.test_name || t.title || '').toLowerCase();
  if (
    name.includes('weak topic') ||
    name.includes('mistake book') ||
    name.includes('ai booster') ||
    name.includes('ai improvement')
  ) {
    return true;
  }
  return false;
};

export default function AdminAssessments() {
  const [tests, setTests] = useState([]);
  const [ebooks, setEbooks] = useState([]);
  const [batches, setBatches] = useState([]);
  const [institutionAnalytics, setInstitutionAnalytics] = useState([]);
  const [loading, setLoading] = useState(true);

  // Active Tab: 'tests' | 'ebooks' | 'batches' | 'analytics'
  const [activeTab, setActiveTab] = useState('tests');

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedType, setSelectedType] = useState('All');
  const [selectedSection, setSelectedSection] = useState('All'); // 'All' | 'NEET' | 'JEE'
  const [selectedCategory, setSelectedCategory] = useState('All'); // 'All' | 'NEET_ALL' | 'NEET Class 11' | 'NEET Class 12' | 'NEET Repeater' | 'JEE_ALL' | 'JEE Class 11' | 'JEE Class 12' | 'JEE Repeater'

  // Modals
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [editingTest, setEditingTest] = useState(null);

  const [uploadModalTest, setUploadModalTest] = useState(null);
  const [uploadType, setUploadType] = useState('question_paper');
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadIncludeAnswers, setUploadIncludeAnswers] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadQuestions, setUploadQuestions] = useState('');
  const [uploadDuration, setUploadDuration] = useState('');
  const [uploadMaxMarks, setUploadMaxMarks] = useState('');
  const [uploadPassMarks, setUploadPassMarks] = useState('');

  const [assignModalTest, setAssignModalTest] = useState(null);
  const [assignType, setAssignType] = useState('all');
  const [assignTargetId, setAssignTargetId] = useState('');

  const [overrideModalTest, setOverrideModalTest] = useState(null);
  const [overrideStudentId, setOverrideStudentId] = useState('');
  const [overrideValidFrom, setOverrideValidFrom] = useState('');
  const [overrideValidUntil, setOverrideValidUntil] = useState('');
  const [overrideNote, setOverrideNote] = useState('');

  const [ebookModalOpen, setEbookModalOpen] = useState(false);
  const [newEbook, setNewEbook] = useState({ title: '', author: '', description: '', pdf_url: '' });
  const [ebookUploading, setEbookUploading] = useState(false);
  const [uploadedEbookFile, setUploadedEbookFile] = useState(null);
  const [isDraggingEbook, setIsDraggingEbook] = useState(false);

  const [schools, setSchools] = useState([]);
  const [testSeriesList, setTestSeriesList] = useState([]);
  const [assignModalEbook, setAssignModalEbook] = useState(null);
  const [assignEbookType, setAssignEbookType] = useState('all');
  const [assignEbookTargetId, setAssignEbookTargetId] = useState('');
  const [ebookAssignmentsList, setEbookAssignmentsList] = useState([]);
  const [loadingEbookAssignments, setLoadingEbookAssignments] = useState(false);

  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [newBatch, setNewBatch] = useState({ name: '', description: '' });

  // Leaderboard / Rank Results Modal State
  const [leaderboardModalTest, setLeaderboardModalTest] = useState(null);
  const [leaderboardData, setLeaderboardData] = useState(null);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);

  // Test Form State
  const [testForm, setTestForm] = useState({
    test_name: '',
    test_type: 'AIETS',
    class_level: 'Class 12',
    test_date: '2026-10-04',
    start_time: '09:00:00',
    end_time: '12:00:00',
    duration_minutes: 180,
    max_marks: '',
    syllabus: '',
    is_published: true,
    result_publish_time: '',
    recommended_ebook_id: '',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [testsList, ebooksList, batchesList, instAnalytics, instList, tsList] = await Promise.all([
        adminService.tests(),
        adminService.ebooks().catch(() => []),
        adminService.batches().catch(() => []),
        adminService.institutionAnalytics().catch(() => ({ students: [] })),
        adminService.partnerSchools().catch(() => ({ institutions: [] })),
        testSeriesService.list().catch(() => [])
      ]);

      setTests((testsList || []).filter((t) => !isPersonalStudentTest(t)));
      setEbooks(ebooksList || []);
      setBatches(batchesList || []);
      setInstitutionAnalytics(instAnalytics?.students || []);
      setSchools(instList?.institutions || []);
      setTestSeriesList(tsList || []);
    } catch (err) {
      console.error('Failed to load admin assessments data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const categoryCounts = useMemo(() => {
    let all = 0;
    const neet = { total: 0, class11: 0, class12: 0, repeater: 0 };
    const jee = { total: 0, class11: 0, class12: 0, repeater: 0 };
    let battlegroundTotal = 0;

    tests.forEach((t) => {
      if (isPersonalStudentTest(t)) return;
      all++;
      const cl = resolveTestClass(t) || 'Class 12';
      const isBg = isBattlegroundTest(t);

      if (isBg) {
        battlegroundTotal++;
      } else {
        const exam = resolveTestExam(t);
        if (exam === 'JEE') {
          jee.total++;
          if (cl === 'Class 11') jee.class11++;
          else if (cl === 'Class 12') jee.class12++;
          else if (cl === 'Repeater') jee.repeater++;
          else jee.class12++;
        } else {
          neet.total++;
          if (cl === 'Class 11') neet.class11++;
          else if (cl === 'Class 12') neet.class12++;
          else if (cl === 'Repeater') neet.repeater++;
          else neet.class12++;
        }
      }
    });

    return { all, neet, jee, battleground: { total: battlegroundTotal } };
  }, [tests]);

  const openCreateModal = () => {
    setEditingTest(null);
    let initialExam = selectedSection === 'JEE' || selectedCategory.startsWith('JEE') ? 'JEE' : (selectedSection === 'Battleground' || selectedCategory === 'BG_ALL' ? 'Battleground' : 'NEET');
    let initialType = initialExam === 'Battleground' ? 'EDVEDUM Battleground' : 'AIETS';
    let initialDuration = initialExam === 'Battleground' ? 60 : 180;
    let initialMarks = initialExam === 'Battleground' ? 60 : (initialExam === 'JEE' ? 300 : 720);
    let initialClass = initialExam === 'Battleground' ? 'All' : 'Class 12';

    if (initialExam !== 'Battleground') {
      if (selectedCategory.includes('11')) initialClass = 'Class 11';
      else if (selectedCategory.toLowerCase().includes('repeater')) initialClass = 'Repeater';
    }

    setTestForm({
      test_name: '',
      test_type: initialType,
      exam_type: initialExam,
      class_level: initialClass,
      test_date: new Date().toISOString().split('T')[0],
      start_time: '09:00:00',
      end_time: '12:00:00',
      duration_minutes: initialDuration,
      max_marks: initialMarks,
      max_violations: 3,
      assigned_to_type: 'all',
      assigned_to_id: '',
      notify_enrolled: true,
      syllabus: '',
      is_published: true,
      is_live: false,
      result_publish_time: '',
      recommended_ebook_id: '',
    });
    setTestModalOpen(true);
  };

  const formatDateForInput = (dStr) => {
    if (!dStr) return '';
    const str = String(dStr).trim();
    if (str.includes('T')) return str.split('T')[0];
    const dmyMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (dmyMatch) {
      const [, d, m, y] = dmyMatch;
      return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
    const ymdMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (ymdMatch) {
      const [, y, m, d] = ymdMatch;
      return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
    return str.slice(0, 10);
  };

  const openEditModal = (t) => {
    setEditingTest(t);
    const resolvedExam = isBattlegroundTest(t) ? 'Battleground' : resolveTestExam(t);
    const resolvedCl = isBattlegroundTest(t) ? 'All' : (resolveTestClass(t) || 'Class 12');
    setTestForm({
      test_name: t.test_name || t.title || '',
      test_type: t.test_type || (isBattlegroundTest(t) ? 'EDVEDUM Battleground' : 'AIETS'),
      exam_type: isBattlegroundTest(t) ? 'Battleground' : (t.exam_type || resolvedExam),
      class_level: isBattlegroundTest(t) ? 'All' : (t.class_level || resolvedCl),
      test_date: formatDateForInput(t.test_date),
      start_time: t.start_time ? String(t.start_time).slice(0, 8) : '09:00:00',
      end_time: t.end_time ? String(t.end_time).slice(0, 8) : '12:00:00',
      duration_minutes: Number(t.duration_minutes || t.duration || 180),
      max_marks: t.max_marks !== undefined && t.max_marks !== null && t.max_marks !== '' ? Number(t.max_marks) : '',
      max_violations: t.max_violations !== undefined && t.max_violations !== null ? Number(t.max_violations) : 3,
      assigned_to_type: t.assigned_to_type || 'all',
      assigned_to_id: t.assigned_to_id || '',
      notify_enrolled: false,
      syllabus: t.syllabus || '',
      is_published: Boolean(t.is_published),
      is_live: Boolean(t.is_live),
      result_publish_time: t.result_publish_time ? String(t.result_publish_time).slice(0, 16) : '',
      recommended_ebook_id: t.recommended_ebook_id || '',
    });
    setTestModalOpen(true);
  };

  const handleTestSubmit = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        ...testForm,
        test_date: formatDateForInput(testForm.test_date),
        exam_type: testForm.exam_type || 'NEET',
        class_level: testForm.class_level || 'Class 12',
        recommended_ebook_id: testForm.recommended_ebook_id && !isNaN(Number(testForm.recommended_ebook_id)) && Number(testForm.recommended_ebook_id) > 0
          ? Number(testForm.recommended_ebook_id)
          : null,
        result_publish_time: testForm.result_publish_time && testForm.result_publish_time.trim() !== ''
          ? testForm.result_publish_time
          : null,
        is_live: Boolean(testForm.is_live),
        notify_enrolled: testForm.notify_enrolled !== false,
        max_marks: testForm.max_marks !== '' && testForm.max_marks !== null && !isNaN(Number(testForm.max_marks))
          ? Number(testForm.max_marks)
          : null,
        max_violations: testForm.max_violations !== '' && testForm.max_violations !== null && !isNaN(Number(testForm.max_violations))
          ? Number(testForm.max_violations)
          : 3,
        start_time: testForm.start_time ? (String(testForm.start_time).length === 5 ? `${testForm.start_time}:00` : String(testForm.start_time).slice(0, 8)) : '09:00:00',
        end_time: testForm.end_time ? (String(testForm.end_time).length === 5 ? `${testForm.end_time}:00` : String(testForm.end_time).slice(0, 8)) : '12:00:00',
      };
      if (editingTest) {
        await adminService.updateTest(editingTest.id, payload);
        if (testForm.assigned_to_type) {
          await adminService.assignTest(editingTest.id, {
            assigned_to_type: testForm.assigned_to_type,
            assigned_to_id: testForm.assigned_to_type !== 'all' && testForm.assigned_to_id ? Number(testForm.assigned_to_id) : null,
            send_notification: testForm.notify_enrolled !== false,
          }).catch(() => {});
        }
      } else {
        const created = await adminService.createTest(payload);
        if (created?.test?.id && testForm.assigned_to_type && testForm.assigned_to_type !== 'all') {
          await adminService.assignTest(created.test.id, {
            assigned_to_type: testForm.assigned_to_type,
            assigned_to_id: testForm.assigned_to_id ? Number(testForm.assigned_to_id) : null,
            send_notification: testForm.notify_enrolled !== false,
          }).catch(() => {});
        }
      }
      setTestModalOpen(false);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || 'Action failed');
    }
  };

  const toast = useToast();

  // Custom Notification Modal State
  const [notifyModalTest, setNotifyModalTest] = useState(null);
  const [downloadModalTest, setDownloadModalTest] = useState(null);
  const [downloadFormat, setDownloadFormat] = useState('auto');
  const [downloadingPdfType, setDownloadingPdfType] = useState(null);

  const handleOpenDownloadModal = (test) => {
    const resolved = resolveTestExam(test);
    setDownloadFormat(resolved === 'JEE' ? 'jee' : resolved === 'NEET' ? 'neet' : 'auto');
    setDownloadModalTest(test);
  };

  const handleDownloadPdf = async (kind) => {
    if (!downloadModalTest || downloadingPdfType) return;
    setDownloadingPdfType(kind);
    try {
      if (kind === 'questions') {
        await adminService.exportTestQuestionsPdf(downloadModalTest.id, { format: downloadFormat });
        toast.success('Question paper PDF downloaded.');
      } else {
        await adminService.exportTestOmrPdf(downloadModalTest.id, {
          format: downloadFormat,
        });
        toast.success('OMR answer key PDF downloaded.');
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || 'PDF download failed.');
    } finally {
      setDownloadingPdfType(null);
    }
  };
  const [notifTargetType, setNotifTargetType] = useState('auto');
  const [notifTestSeriesId, setNotifTestSeriesId] = useState('');
  const [notifStudentId, setNotifStudentId] = useState('');
  const [notifSendEmail, setNotifSendEmail] = useState(true);
  const [customNotifMsg, setCustomNotifMsg] = useState('');
  const [sendingNotif, setSendingNotif] = useState(false);

  // Custom Confirmation Modal State
  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    description: '',
    confirmText: 'Confirm',
    confirmVariant: 'danger',
    onConfirm: null,
  });

  const handleTogglePublish = async (test) => {
    try {
      await adminService.togglePublishTest(test.id, !test.is_published);
      toast.success(`Test ${!test.is_published ? 'published' : 'unpublished'} successfully!`);
      loadData();
    } catch (err) {
      toast.error(err.message || 'Action failed');
    }
  };

  const handleToggleLive = async (test) => {
    try {
      const res = await adminService.toggleLiveTest(test.id);
      toast.success(res.message || 'Test live status updated!');
      loadData();
    } catch (err) {
      toast.error(err.message || 'Failed to update live status');
    }
  };

  const handleDeleteTest = (test) => {
    setConfirmModal({
      isOpen: true,
      title: 'Delete Assessment Test',
      description: `Are you sure you want to delete test "${test.test_name || test.title}"? Enrolled students will no longer see this test.`,
      confirmText: 'Delete Test',
      confirmVariant: 'danger',
      onConfirm: async () => {
        try {
          const res = await adminService.deleteTest(test.id);
          toast.success(res.message || 'Test deleted successfully');
          loadData();
        } catch (err) {
          toast.error(err.message || 'Delete failed');
        } finally {
          setConfirmModal((prev) => ({ ...prev, isOpen: false }));
        }
      },
    });
  };

  const handleOpenLeaderboard = async (testId) => {
    const targetTest = tests.find((t) => t.id === testId);
    setLeaderboardModalTest(targetTest || { id: testId });
    setLeaderboardLoading(true);
    try {
      const data = await adminService.getTestParticipation(testId);
      setLeaderboardData(data);
    } catch (err) {
      toast.error(err.message || 'Failed to load test leaderboard');
    } finally {
      setLeaderboardLoading(false);
    }
  };

  const handleGenerateResults = (testId) => {
    const targetTest = tests.find((t) => t.id === testId);
    setConfirmModal({
      isOpen: true,
      title: 'Publish Test Results & Ranks',
      description: `Trigger manual rank calculation, percentile benchmarking, and result publishing for "${targetTest?.test_name || 'this test'}"?`,
      confirmText: 'Publish Results & Ranks',
      confirmVariant: 'primary',
      onConfirm: async () => {
        try {
          const res = await adminService.generateResults(testId);
          toast.success(res.message || 'Results and ranks published successfully!');
          loadData();
          handleOpenLeaderboard(testId);
        } catch (err) {
          toast.error(err.message || 'Result generation failed');
        } finally {
          setConfirmModal((prev) => ({ ...prev, isOpen: false }));
        }
      },
    });
  };

  const handleDirectPublishAndRefresh = async (testId) => {
    if (!testId) return;
    try {
      setLeaderboardLoading(true);
      const res = await adminService.generateResults(testId);
      toast.success(res.message || 'Results and ranks published successfully!');
      loadData();
      const updatedData = await adminService.getTestParticipation(testId);
      setLeaderboardData(updatedData);
    } catch (err) {
      toast.error(err.message || 'Result generation failed');
    } finally {
      setLeaderboardLoading(false);
    }
  };

  const handleNotifyReminder = (test) => {
    const testObj = typeof test === 'object' ? test : tests.find((t) => t.id === test);
    if (!testObj) return;
    setNotifyModalTest(testObj);

    const seriesId = testObj.linked_test_series_id || (testObj.assigned_to_type === 'test_series' ? testObj.assigned_to_id : '');
    if (seriesId) {
      setNotifTargetType('test_series');
      setNotifTestSeriesId(String(seriesId));
    } else if (testObj.assigned_to_type === 'individual' && testObj.assigned_to_id) {
      setNotifTargetType('individual');
      setNotifStudentId(String(testObj.assigned_to_id));
      setNotifTestSeriesId('');
    } else {
      setNotifTargetType('auto');
      setNotifTestSeriesId('');
    }

    setNotifSendEmail(true);
    const defaultMsg = `Reminder: Your proctored test '${testObj?.test_name || 'Assessment'}' is scheduled. Please log in on time to start your exam.`;
    setCustomNotifMsg(defaultMsg);
  };

  const submitNotifyReminder = async (e) => {
    e.preventDefault();
    if (!notifyModalTest) return;
    setSendingNotif(true);
    try {
      const res = await adminService.notifyTestReminder(notifyModalTest.id, {
        custom_message: customNotifMsg,
        target_type: notifTargetType,
        test_series_id: notifTargetType === 'test_series' && notifTestSeriesId ? Number(notifTestSeriesId) : undefined,
        student_id: notifTargetType === 'individual' && notifStudentId ? Number(notifStudentId) : undefined,
        send_email: notifSendEmail,
      });
      toast.success(res.message || 'Notification reminder sent to targeted students!');
      setNotifyModalTest(null);
    } catch (err) {
      toast.error(err.message || 'Notification failed');
    } finally {
      setSendingNotif(false);
    }
  };

  const handleOpenUploadModal = (t) => {
    setUploadModalTest(t);
    setUploadQuestions(t.question_count || '');
    setUploadDuration(t.duration_minutes || '180');
    setUploadMaxMarks(t.max_marks || '300');
    setUploadPassMarks(t.passing_marks || '120');
  };

  const handleFileUploadSubmit = async (e) => {
    e.preventDefault();
    if (!uploadFile) return toast.error('Please select a file to upload');

    setUploading(true);
    const reader = new FileReader();
    reader.onload = async (uploadEvent) => {
      try {
        await adminService.uploadTestFile(uploadModalTest.id, {
          file_type: uploadType,
          file_name: uploadFile.name,
          file_base64: uploadEvent.target.result,
          total_questions: uploadQuestions,
          duration_minutes: uploadDuration,
          max_marks: uploadMaxMarks,
          passing_marks: uploadPassMarks,
          include_answers: uploadType === 'question_paper' ? uploadIncludeAnswers : true,
        });
        toast.success('File uploaded successfully & test parameters updated!');
        setUploadModalTest(null);
        setUploadFile(null);
        loadData();
      } catch (err) {
        toast.error(err.message || 'Upload failed');
      } finally {
        setUploading(false);
      }
    };
    reader.readAsDataURL(uploadFile);
  };

  const handleAssignSubmit = async (e) => {
    e.preventDefault();
    try {
      await adminService.assignTest(assignModalTest.id, {
        assigned_to_type: assignType,
        assigned_to_id: assignTargetId ? Number(assignTargetId) : null,
      });
      toast.success('Test audience assignment saved!');
      setAssignModalTest(null);
      loadData();
    } catch (err) {
      toast.error(err.message || 'Assignment failed');
    }
  };

  const handleOverrideSubmit = async (e) => {
    e.preventDefault();
    if (!overrideStudentId || !overrideValidFrom || !overrideValidUntil) {
      return toast.error('Student ID, Valid From, and Valid Until dates are required');
    }
    try {
      await adminService.setMissedTestOverride(overrideModalTest.id, {
        student_id: Number(overrideStudentId),
        valid_from: overrideValidFrom,
        valid_until: overrideValidUntil,
        note: overrideNote,
      });
      toast.success('Special missed-test access override granted!');
      setOverrideModalTest(null);
      loadData();
    } catch (err) {
      toast.error(err.message || 'Override failed');
    }
  };

  const processEbookFile = async (file) => {
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      toast.error('Please upload a valid PDF document (.pdf)');
      return;
    }

    if (file.size > 100 * 1024 * 1024) {
      toast.error('PDF file size exceeds 100MB limit');
      return;
    }

    setUploadedEbookFile(file);
    setEbookUploading(true);

    if (!newEbook.title.trim()) {
      const cleanTitle = file.name
        .replace(/\.[^/.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      setNewEbook((prev) => ({ ...prev, title: cleanTitle }));
    }

    try {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64 = reader.result;
          const res = await adminService.uploadEbookPdf(base64, file.name);
          if (res?.url) {
            setNewEbook((prev) => ({ ...prev, pdf_url: res.url }));
            toast.success(`PDF uploaded successfully: ${file.name}`);
          } else {
            throw new Error('Upload did not return a valid URL');
          }
        } catch (err) {
          const errMsg = err?.response?.data?.message || err.message || '';
          if (errMsg.toLowerCase().includes('entity too large') || err?.response?.status === 413) {
            toast.error('PDF is too large for upload. Please use a file under 100MB.');
          } else {
            toast.error(errMsg || 'Failed to upload eBook PDF');
          }
        } finally {
          setEbookUploading(false);
        }
      };
      reader.onerror = () => {
        setEbookUploading(false);
        toast.error('Error reading PDF file');
      };
      reader.readAsDataURL(file);
    } catch (err) {
      setEbookUploading(false);
      toast.error('Could not process PDF file');
    }
  };

  const handleEbookFileUpload = (e) => {
    const file = e.target?.files?.[0];
    if (file) {
      processEbookFile(file);
      e.target.value = '';
    }
  };

  const handleCreateEbook = async (e) => {
    e.preventDefault();
    if (ebookUploading) {
      toast.info('Please wait for the eBook PDF to finish uploading...');
      return;
    }
    const finalPdfUrl = newEbook.pdf_url?.trim();
    if (!finalPdfUrl) {
      toast.error('Please upload a PDF file or enter a valid PDF URL');
      return;
    }
    if (!newEbook.title?.trim()) {
      toast.error('Please enter an eBook title');
      return;
    }
    try {
      await adminService.createEbook({
        ...newEbook,
        title: newEbook.title.trim(),
        author: newEbook.author?.trim() || '',
        description: newEbook.description?.trim() || '',
        pdf_url: finalPdfUrl,
      });
      toast.success('Recommended eBook created successfully!');
      setEbookModalOpen(false);
      setNewEbook({ title: '', author: '', description: '', pdf_url: '' });
      setUploadedEbookFile(null);
      setIsDraggingEbook(false);
      loadData();
    } catch (err) {
      toast.error(err.message || 'Failed to create eBook');
    }
  };

  const handleOpenAssignEbook = async (ebook) => {
    setAssignModalEbook(ebook);
    setAssignEbookType('all');
    setAssignEbookTargetId('');
    setLoadingEbookAssignments(true);
    try {
      const res = await adminService.ebookAssignments(ebook.id);
      setEbookAssignmentsList(res || []);
    } catch (_) {
      setEbookAssignmentsList([]);
    } finally {
      setLoadingEbookAssignments(false);
    }
  };

  const handleAssignEbookSubmit = async (e) => {
    e.preventDefault();
    if (!assignModalEbook) return;
    if (assignEbookType !== 'all' && !assignEbookTargetId) {
      return toast.error('Please select or enter the target ID');
    }
    try {
      await adminService.assignEbook(assignModalEbook.id, {
        assigned_to_type: assignEbookType,
        assigned_to_id: assignEbookType === 'all' ? null : Number(assignEbookTargetId),
      });
      toast.success(`eBook assigned to ${assignEbookType} successfully!`);
      const res = await adminService.ebookAssignments(assignModalEbook.id).catch(() => []);
      setEbookAssignmentsList(res || []);
      setAssignEbookTargetId('');
    } catch (err) {
      toast.error(err.message || 'Assignment failed');
    }
  };

  const handleDeleteEbookAssignment = async (assignmentId) => {
    try {
      await adminService.deleteEbookAssignment(assignmentId);
      toast.success('Assignment removed');
      if (assignModalEbook) {
        const res = await adminService.ebookAssignments(assignModalEbook.id).catch(() => []);
        setEbookAssignmentsList(res || []);
      }
    } catch (err) {
      toast.error(err.message || 'Failed to remove assignment');
    }
  };

  const handleDeleteEbook = async (ebookId) => {
    if (!window.confirm('Are you sure you want to delete this eBook? This will remove all active assignments as well.')) return;
    try {
      await adminService.deleteEbook(ebookId);
      toast.success('eBook deleted successfully');
      loadData();
    } catch (err) {
      toast.error(err.message || 'Failed to delete eBook');
    }
  };

  const handleCreateBatch = async (e) => {
    e.preventDefault();
    try {
      await adminService.createBatch(newBatch);
      toast.success('Student batch created successfully!');
      setBatchModalOpen(false);
      setNewBatch({ name: '', description: '' });
      loadData();
    } catch (err) {
      toast.error(err.message || 'Failed to create batch');
    }
  };

  const filteredTests = useMemo(() => {
    return tests.filter((t) => {
      if (isPersonalStudentTest(t)) return false;

      const exam = resolveTestExam(t);
      const cl = resolveTestClass(t) || 'Class 12';
      const cat = `${exam} ${cl}`;

      // Section filtering (NEET vs JEE vs Battleground vs All)
      if (selectedSection === 'NEET' && (exam !== 'NEET' || isBattlegroundTest(t))) return false;
      if (selectedSection === 'JEE' && (exam !== 'JEE' || isBattlegroundTest(t))) return false;
      if (selectedSection === 'Battleground' && !isBattlegroundTest(t)) return false;

      // Category filtering
      if (selectedCategory === 'NEET_ALL' && (exam !== 'NEET' || isBattlegroundTest(t))) return false;
      if (selectedCategory === 'JEE_ALL' && (exam !== 'JEE' || isBattlegroundTest(t))) return false;
      if (selectedCategory === 'BG_ALL' && !isBattlegroundTest(t)) return false;
      if (selectedCategory === 'NEET Class 11' && (cat !== 'NEET Class 11' || isBattlegroundTest(t))) return false;
      if (selectedCategory === 'NEET Class 12' && (cat !== 'NEET Class 12' || isBattlegroundTest(t))) return false;
      if (selectedCategory === 'NEET Repeater' && (cat !== 'NEET Repeater' || isBattlegroundTest(t))) return false;
      if (selectedCategory === 'JEE Class 11' && (cat !== 'JEE Class 11' || isBattlegroundTest(t))) return false;
      if (selectedCategory === 'JEE Class 12' && (cat !== 'JEE Class 12' || isBattlegroundTest(t))) return false;
      if (selectedCategory === 'JEE Repeater' && (cat !== 'JEE Repeater' || isBattlegroundTest(t))) return false;

      const matchesSearch = (t.test_name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                            (t.syllabus && t.syllabus.toLowerCase().includes(searchQuery.toLowerCase())) ||
                            (t.subject && t.subject.toLowerCase().includes(searchQuery.toLowerCase()));
      const matchesType = selectedType === 'All' || (
        selectedType === 'EDVEDUM Battleground'
          ? (t.test_type === 'EDVEDUM Battleground' || t.test_type === 'EDVEDUM Booster Test' || t.test_type === 'Booster Test')
          : t.test_type === selectedType
      );

      return matchesSearch && matchesType;
    });
  }, [tests, selectedSection, selectedCategory, selectedType, searchQuery]);

  return (
    <div className="space-y-6 w-full max-w-full pb-12">
      {/* Header Banner */}
      <AdminHeader
        title="Assessments & Test Schedule Manager"
        subtitle="Create, edit, schedule, assign, upload question papers/solutions, trigger rank calculations, and configure missed-test access overrides."
        breadcrumbs={['CBT Assessments']}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Link
              to="/admin/question-bank"
              className="btn bg-blue-50 text-blue-700 hover:bg-blue-100 hover:text-blue-800 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-900/60 border border-blue-200 dark:border-blue-800/80 flex items-center gap-1.5 font-bold transition shadow-xs cursor-pointer text-xs"
            >
              <Sparkles className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <span>Select from Question Bank</span>
            </Link>
            <button
              type="button"
              onClick={openCreateModal}
              className="btn btn-primary"
            >
              + Create New Test
            </button>
          </div>
        }
      />

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3 overflow-x-auto scrollbar-none">
        <button
          onClick={() => setActiveTab('tests')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-extrabold rounded-xl shrink-0 whitespace-nowrap transition ${
            activeTab === 'tests'
              ? 'bg-blue-600 text-white shadow-md'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          <CalendarDays className="h-4 w-4" /> All Assessments ({tests.length})
        </button>
        <button
          onClick={() => setActiveTab('ebooks')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-extrabold rounded-xl shrink-0 whitespace-nowrap transition ${
            activeTab === 'ebooks'
              ? 'bg-blue-600 text-white shadow-md'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          <BookOpen className="h-4 w-4" /> Recommended eBooks ({ebooks.length})
        </button>
        <button
          onClick={() => setActiveTab('batches')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-extrabold rounded-xl shrink-0 whitespace-nowrap transition ${
            activeTab === 'batches'
              ? 'bg-blue-600 text-white shadow-md'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          <Users className="h-4 w-4" /> Student Batches ({batches.length})
        </button>
        <button
          onClick={() => setActiveTab('analytics')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-extrabold rounded-xl shrink-0 whitespace-nowrap transition ${
            activeTab === 'analytics'
              ? 'bg-blue-600 text-white shadow-md'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          <Building2 className="h-4 w-4" /> Institution Performance ({institutionAnalytics.length})
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 gap-3 text-slate-400">
          <Spinner className="h-6 w-6 text-blue-600" />
          <span className="text-sm font-bold">Loading Assessments & Test Management data...</span>
        </div>
      ) : (
        <>
          {/* TAB 1: TESTS LIST */}
          {activeTab === 'tests' && (
            <div className="space-y-4">
              {/* Sections & Categories Controller */}
              <div className="space-y-3">
                {/* 1. Primary Section Switcher: NEET vs JEE vs All */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white dark:bg-[#111827] p-2.5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
                  <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-900/90 rounded-xl border border-slate-200/70 dark:border-slate-800 flex-wrap sm:flex-nowrap">
                    {/* ALL SECTIONS */}
                    <button
                      type="button"
                      onClick={() => { setSelectedSection('All'); setSelectedCategory('All'); }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-black transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                        selectedSection === 'All'
                          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                      }`}
                    >
                      <Layers className="h-3.5 w-3.5" />
                      <span>All Tests</span>
                      <span className="text-[10px] px-1.5 py-0.2 rounded-full font-black bg-slate-200/80 dark:bg-slate-700 text-slate-800 dark:text-slate-200">
                        {categoryCounts.all}
                      </span>
                    </button>

                    {/* 1. NEET SECTION */}
                    <button
                      type="button"
                      onClick={() => { setSelectedSection('NEET'); setSelectedCategory('NEET_ALL'); }}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                        selectedSection === 'NEET'
                          ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/30 ring-2 ring-emerald-500/20'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                      }`}
                    >
                      <Stethoscope className="h-3.5 w-3.5 text-emerald-300" />
                      <span>NEET Section</span>
                      <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                        selectedSection === 'NEET' ? 'bg-emerald-700 text-emerald-100' : 'bg-emerald-100 dark:bg-emerald-900/80 text-emerald-800 dark:text-emerald-200'
                      }`}>
                        {categoryCounts.neet.total}
                      </span>
                    </button>

                    {/* 2. JEE SECTION */}
                    <button
                      type="button"
                      onClick={() => { setSelectedSection('JEE'); setSelectedCategory('JEE_ALL'); }}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                        selectedSection === 'JEE'
                          ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/30 ring-2 ring-indigo-500/20'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/40'
                      }`}
                    >
                      <Compass className="h-3.5 w-3.5 text-indigo-300" />
                      <span>JEE Section</span>
                      <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                        selectedSection === 'JEE' ? 'bg-indigo-700 text-indigo-100' : 'bg-indigo-100 dark:bg-indigo-900/80 text-indigo-800 dark:text-indigo-200'
                      }`}>
                        {categoryCounts.jee.total}
                      </span>
                    </button>

                    {/* 3. BATTLEGROUND SECTION */}
                    <button
                      type="button"
                      onClick={() => { setSelectedSection('Battleground'); setSelectedCategory('BG_ALL'); }}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                        selectedSection === 'Battleground'
                          ? 'bg-amber-600 text-white shadow-sm shadow-amber-600/30 ring-2 ring-amber-500/20'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                      }`}
                    >
                      <Swords className="h-3.5 w-3.5 text-amber-300" />
                      <span>Battleground Section</span>
                      <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                        selectedSection === 'Battleground' ? 'bg-amber-700 text-amber-100' : 'bg-amber-100 dark:bg-amber-900/80 text-amber-800 dark:text-amber-200'
                      }`}>
                        {categoryCounts.battleground.total}
                      </span>
                    </button>
                  </div>

                  {/* Section Descriptor Tag */}
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-500 dark:text-slate-400 px-2">
                    <span className="hidden sm:inline">Active Section:</span>
                    <span className="font-extrabold text-slate-900 dark:text-white flex items-center gap-1">
                      {selectedSection === 'NEET' && (
                        <span className="text-emerald-600 dark:text-emerald-400 font-black">NEET Medical (Class 11, Class 12, Repeater)</span>
                      )}
                      {selectedSection === 'JEE' && (
                        <span className="text-indigo-600 dark:text-indigo-400 font-black">JEE Engineering (Class 11, Class 12, Repeater)</span>
                      )}
                      {selectedSection === 'Battleground' && (
                        <span className="text-amber-600 dark:text-amber-400 font-black">EDVEDUM Battleground</span>
                      )}
                      {selectedSection === 'All' && (
                        <span>All Entrance Exams (NEET, JEE & Battleground)</span>
                      )}
                    </span>
                  </div>
                </div>

                {/* 2. Categories Under Active Section */}
                <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mr-1 flex items-center gap-1 shrink-0">
                    <GraduationCap className="h-3.5 w-3.5" />
                    {selectedSection === 'NEET' ? 'NEET Categories:' : selectedSection === 'JEE' ? 'JEE Categories:' : selectedSection === 'Battleground' ? 'Battleground:' : 'Active Category:'}
                  </span>

                  {/* NEET Categories */}
                  {(selectedSection === 'NEET' || selectedSection === 'All') && (
                    <>
                      {selectedSection === 'NEET' && (
                        <button
                          type="button"
                          onClick={() => setSelectedCategory('NEET_ALL')}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer text-xs ${
                            selectedCategory === 'NEET_ALL'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                          }`}
                        >
                          <span>All NEET</span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                            selectedCategory === 'NEET_ALL' ? 'bg-emerald-700 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                          }`}>
                            {categoryCounts.neet.total}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => { setSelectedSection('NEET'); setSelectedCategory('NEET Class 11'); }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer text-xs ${
                          selectedCategory === 'NEET Class 11'
                            ? 'bg-emerald-600 text-white shadow-xs ring-1 ring-emerald-500'
                            : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                        }`}
                      >
                        <span>1. NEET Class 11</span>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                          selectedCategory === 'NEET Class 11' ? 'bg-emerald-700 text-white' : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                        }`}>
                          {categoryCounts.neet.class11}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => { setSelectedSection('NEET'); setSelectedCategory('NEET Class 12'); }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer text-xs ${
                          selectedCategory === 'NEET Class 12'
                            ? 'bg-emerald-600 text-white shadow-xs ring-1 ring-emerald-500'
                            : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                        }`}
                      >
                        <span>2. NEET Class 12</span>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                          selectedCategory === 'NEET Class 12' ? 'bg-emerald-700 text-white' : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                        }`}>
                          {categoryCounts.neet.class12}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => { setSelectedSection('NEET'); setSelectedCategory('NEET Repeater'); }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer text-xs ${
                          selectedCategory === 'NEET Repeater'
                            ? 'bg-emerald-600 text-white shadow-xs ring-1 ring-emerald-500'
                            : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                        }`}
                      >
                        <span>3. NEET Repeater</span>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                          selectedCategory === 'NEET Repeater' ? 'bg-emerald-700 text-white' : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                        }`}>
                          {categoryCounts.neet.repeater}
                        </span>
                      </button>
                    </>
                  )}

                  {/* Section Divider if viewing All */}
                  {selectedSection === 'All' && (
                    <span className="h-4 w-px bg-slate-300 dark:bg-slate-700 mx-1 shrink-0" />
                  )}

                  {/* JEE Categories */}
                  {(selectedSection === 'JEE' || selectedSection === 'All') && (
                    <>
                      {selectedSection === 'JEE' && (
                        <button
                          type="button"
                          onClick={() => setSelectedCategory('JEE_ALL')}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer text-xs ${
                            selectedCategory === 'JEE_ALL'
                              ? 'bg-indigo-600 text-white shadow-xs'
                              : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40'
                          }`}
                        >
                          <span>All JEE</span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                            selectedCategory === 'JEE_ALL' ? 'bg-indigo-700 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                          }`}>
                            {categoryCounts.jee.total}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => { setSelectedSection('JEE'); setSelectedCategory('JEE Class 11'); }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer text-xs ${
                          selectedCategory === 'JEE Class 11'
                            ? 'bg-indigo-600 text-white shadow-xs ring-1 ring-indigo-500'
                            : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40'
                        }`}
                      >
                        <span>1. JEE Class 11</span>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                          selectedCategory === 'JEE Class 11' ? 'bg-indigo-700 text-white' : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-400'
                        }`}>
                          {categoryCounts.jee.class11}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => { setSelectedSection('JEE'); setSelectedCategory('JEE Class 12'); }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer text-xs ${
                          selectedCategory === 'JEE Class 12'
                            ? 'bg-indigo-600 text-white shadow-xs ring-1 ring-indigo-500'
                            : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40'
                        }`}
                      >
                        <span>2. JEE Class 12</span>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                          selectedCategory === 'JEE Class 12' ? 'bg-indigo-700 text-white' : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-400'
                        }`}>
                          {categoryCounts.jee.class12}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => { setSelectedSection('JEE'); setSelectedCategory('JEE Repeater'); }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer text-xs ${
                          selectedCategory === 'JEE Repeater'
                            ? 'bg-indigo-600 text-white shadow-xs ring-1 ring-indigo-500'
                            : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40'
                        }`}
                      >
                        <span>3. JEE Repeater</span>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                          selectedCategory === 'JEE Repeater' ? 'bg-indigo-700 text-white' : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-400'
                        }`}>
                          {categoryCounts.jee.repeater}
                        </span>
                      </button>
                    </>
                  )}

                  {/* Section Divider if viewing All */}
                  {selectedSection === 'All' && (
                    <span className="h-4 w-px bg-slate-300 dark:bg-slate-700 mx-1 shrink-0" />
                  )}

                  {/* Battleground Tests (Flat - No Classes) */}
                  {(selectedSection === 'Battleground' || selectedSection === 'All') && (
                    <button
                      type="button"
                      onClick={() => { setSelectedSection('Battleground'); setSelectedCategory('BG_ALL'); }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer text-xs ${
                        selectedCategory === 'BG_ALL' || selectedSection === 'Battleground'
                          ? 'bg-amber-600 text-white shadow-xs ring-1 ring-amber-500'
                          : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                      }`}
                    >
                      <Swords className="h-3.5 w-3.5" />
                      <span>All Battleground Tests</span>
                      <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                        selectedCategory === 'BG_ALL' || selectedSection === 'Battleground' ? 'bg-amber-700 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                      }`}>
                        {categoryCounts.battleground.total}
                      </span>
                    </button>
                  )}
                </div>

                {/* Search & Select Dropdowns */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white dark:bg-[#111827] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
                  <div className="relative w-full sm:w-80">
                    <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Search test name or syllabus..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-slate-50 dark:border-slate-700 dark:bg-slate-900 pl-9 pr-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div className="flex items-center gap-3 w-full sm:w-auto flex-wrap sm:flex-nowrap">
                    {/* Section & Category Dropdown */}
                    <div className="flex items-center gap-1.5 w-full sm:w-auto">
                      <select
                        value={selectedCategory}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSelectedCategory(val);
                          if (val.startsWith('NEET')) setSelectedSection('NEET');
                          else if (val.startsWith('JEE')) setSelectedSection('JEE');
                          else if (val.startsWith('Battleground') || val === 'BG_ALL') setSelectedSection('Battleground');
                          else if (val === 'All') setSelectedSection('All');
                        }}
                        className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none w-full sm:w-auto"
                      >
                        <option value="All">All Tests & Exams ({categoryCounts.all})</option>
                        <optgroup label="── NEET Section ──">
                          <option value="NEET_ALL">All NEET Tests ({categoryCounts.neet.total})</option>
                          <option value="NEET Class 11">1. NEET Class 11 ({categoryCounts.neet.class11})</option>
                          <option value="NEET Class 12">2. NEET Class 12 ({categoryCounts.neet.class12})</option>
                          <option value="NEET Repeater">3. NEET Repeater ({categoryCounts.neet.repeater})</option>
                        </optgroup>
                        <optgroup label="── JEE Section ──">
                          <option value="JEE_ALL">All JEE Tests ({categoryCounts.jee.total})</option>
                          <option value="JEE Class 11">1. JEE Class 11 ({categoryCounts.jee.class11})</option>
                          <option value="JEE Class 12">2. JEE Class 12 ({categoryCounts.jee.class12})</option>
                          <option value="JEE Repeater">3. JEE Repeater ({categoryCounts.jee.repeater})</option>
                        </optgroup>
                        <optgroup label="── Battleground Section ──">
                          <option value="BG_ALL">All Battleground Tests ({categoryCounts.battleground.total})</option>
                        </optgroup>
                      </select>
                    </div>

                    {/* Test Type Dropdown */}
                    <select
                      value={selectedType}
                      onChange={(e) => setSelectedType(e.target.value)}
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none w-full sm:w-auto"
                    >
                      <option value="All">All Test Types</option>
                      {TEST_TYPES.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Desktop Table View */}
              <div className="hidden sm:block bg-white dark:bg-[#111827] rounded-3xl border border-slate-200 dark:border-slate-800 shadow-md overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[850px] text-left border-collapse">
                    <thead className="bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[11px] font-black uppercase text-slate-400">
                      <tr>
                        <th className="py-3.5 px-4">Test Title & Type</th>
                        <th className="py-3.5 px-4">Scheduled Date</th>
                        <th className="py-3.5 px-4">Timings</th>
                        <th className="py-3.5 px-4">Duration & Marks</th>
                        <th className="py-3.5 px-4">Status</th>
                        <th className="py-3.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {filteredTests.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-12 text-center text-slate-400">
                            No tests found matching your criteria.
                          </td>
                        </tr>
                      ) : (
                        filteredTests.map((t) => (
                          <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40 transition">
                            <td className="py-4 px-4">
                              <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <Link
                                    to={`/admin/assessments/${t.id}`}
                                    className="font-extrabold text-slate-900 dark:text-white text-sm hover:text-blue-600 hover:underline transition"
                                    title="Click to Edit Questions & Assessment Content"
                                  >
                                    {t.test_name}
                                  </Link>
                                  {isTestLive(t) && (
                                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/30 shadow-2xs animate-pulse">
                                      <span className="relative flex h-1.5 w-1.5">
                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                                        <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-rose-500"></span>
                                      </span>
                                      <span>LIVE</span>
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 mt-1 flex-wrap">
                                  <span className="bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 px-2 py-0.5 rounded-md text-[10px] font-bold border border-blue-200 dark:border-blue-800">
                                    {(t.test_type === 'EDVEDUM Booster Test' || t.test_type === 'Booster Test') ? 'EDVEDUM Battleground' : t.test_type}
                                  </span>
                                  {/* Section & Category Badge */}
                                  {isBattlegroundTest(t) ? (
                                    <span className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/30 px-2 py-0.5 rounded-md text-[10px] font-black inline-flex items-center gap-1">
                                      <Swords className="h-3 w-3 text-amber-500" />
                                      Battleground
                                    </span>
                                  ) : (
                                    <span
                                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                                        resolveTestExam(t) === 'JEE'
                                          ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                                          : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                      }`}
                                    >
                                      {resolveTestExam(t)} • {resolveTestClass(t)}
                                    </span>
                                  )}
                                  <Link
                                    to={`/admin/simulator/${t.id}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 text-[10px] font-extrabold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-md border border-amber-300 dark:border-amber-800 hover:bg-amber-100 transition shadow-xs"
                                    title="Verify live uploaded test as student"
                                  >
                                    <Eye className="h-3 w-3" /> View as Student
                                  </Link>
                                  {t.solution_pdf_url && (
                                    <span className="text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-md border border-emerald-200">
                                      Solution Uploaded
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-4 px-4 font-extrabold text-slate-900 dark:text-white whitespace-nowrap">
                              {t.test_date ? String(t.test_date).split('T')[0] : ''}
                            </td>
                            <td className="py-4 px-4 whitespace-nowrap text-slate-500">
                              {(t.start_time || '09:00').slice(0, 5)} - {(t.end_time || '12:00').slice(0, 5)}
                            </td>
                            <td className="py-4 px-4 whitespace-nowrap">
                              <span className="font-bold">{t.duration_minutes} mins</span>
                              <span className="text-slate-400 block text-[11px]">{t.max_marks} Marks</span>
                            </td>
                            <td className="py-4 px-4 whitespace-nowrap">
                              {t.is_published ? (
                                <span className="inline-flex items-center gap-1 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 px-2.5 py-1 rounded-lg font-extrabold">
                                  <CheckCircle2 className="h-3.5 w-3.5" /> Published
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 bg-slate-500/10 text-slate-500 border border-slate-300 dark:border-slate-700 px-2.5 py-1 rounded-lg font-bold">
                                  <PauseCircle className="h-3.5 w-3.5" /> Draft / Hidden
                                </span>
                              )}
                            </td>
                            <td className="py-4 px-4 whitespace-nowrap text-right space-x-1">
                              <Link
                                to={`/admin/simulator/${t.id}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-block p-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/60 transition shadow-xs"
                                title="View as Student (Simulator Mode) - Verify Live CBT Screen"
                              >
                                <Eye className="h-4 w-4" />
                              </Link>
                              <Link
                                to={`/admin/assessments/${t.id}`}
                                className="inline-block p-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100"
                                title="Edit Questions, Sections & Test Content"
                              >
                                <FileText className="h-4 w-4" />
                              </Link>
                              <button
                                onClick={() => handleOpenDownloadModal(t)}
                                className="p-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100"
                                title="Download Question Paper (PDF) & JEE/NEET OMR Answer Key"
                              >
                                <Download className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => openEditModal(t)}
                                className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                                title="Edit Test Timings & Schedule"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => handleOpenUploadModal(t)}
                                className="p-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 hover:bg-blue-100"
                                title="Upload Question Paper / Answer Key / Solution"
                              >
                                <Upload className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => setAssignModalTest(t)}
                                className="p-1.5 rounded-lg border border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400 hover:bg-purple-100"
                                title="Assign Test Audience"
                              >
                                <UserCheck className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => setOverrideModalTest(t)}
                                className="p-1.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 hover:bg-amber-100"
                                title="Grant Missed-Test Access Override"
                              >
                                <Clock className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => handleOpenLeaderboard(t.id)}
                                className="p-1.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-100"
                                title="View Rank Leaderboard & Scorecards"
                              >
                                <Trophy className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => handleNotifyReminder(t)}
                                className="p-1.5 rounded-lg border border-cyan-200 dark:border-cyan-800 bg-cyan-50 dark:bg-cyan-950/40 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-100"
                                title="Send Notification Reminder"
                              >
                                <BellRing className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => handleToggleLive(t)}
                                className={`p-1.5 rounded-lg border transition shadow-xs ${
                                  isTestLive(t)
                                    ? 'border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 hover:bg-rose-100'
                                    : 'border-slate-300 dark:border-slate-700 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                                title={isTestLive(t) ? 'Test is currently LIVE — click to turn off' : 'Click to force test LIVE now'}
                              >
                                <Radio className={`h-4 w-4 ${isTestLive(t) ? 'text-rose-600 animate-pulse' : ''}`} />
                              </button>
                              <button
                                onClick={() => handleTogglePublish(t)}
                                className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 text-slate-700 dark:text-slate-200"
                                title={t.is_published ? 'Unpublish' : 'Publish'}
                              >
                                {t.is_published ? <PauseCircle className="h-4 w-4 text-amber-500" /> : <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                              </button>
                              <button
                                onClick={() => handleDeleteTest(t)}
                                className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                title="Delete / Soft-Delete"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Responsive Cards */}
              <div className="block sm:hidden space-y-3.5">
                {filteredTests.length === 0 ? (
                  <div className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-400">
                    No tests found matching your criteria.
                  </div>
                ) : (
                  filteredTests.map((t) => (
                    <div
                      key={t.id}
                      className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 space-y-3 shadow-sm"
                    >
                      {/* Top Header Row */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Link
                              to={`/admin/assessments/${t.id}`}
                              className="font-black text-slate-900 dark:text-white text-sm hover:text-blue-600 transition block leading-tight"
                            >
                              {t.test_name}
                            </Link>
                            {isTestLive(t) && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/30 animate-pulse">
                                <span className="h-1.5 w-1.5 rounded-full bg-rose-500"></span>
                                LIVE
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                            <span className="bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400 px-2 py-0.5 rounded-md text-[10px] font-extrabold border border-blue-200 dark:border-blue-800">
                              {(t.test_type === 'EDVEDUM Booster Test' || t.test_type === 'Booster Test') ? 'EDVEDUM Battleground' : t.test_type}
                            </span>
                            {/* Section & Category Badge */}
                            {isBattlegroundTest(t) ? (
                              <span className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/30 px-2 py-0.5 rounded-md text-[10px] font-black inline-flex items-center gap-1">
                                <Swords className="h-3 w-3 text-amber-500" />
                                Battleground
                              </span>
                            ) : (
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                                  resolveTestExam(t) === 'JEE'
                                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                                    : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                }`}
                              >
                                {resolveTestExam(t)} • {resolveTestClass(t)}
                              </span>
                            )}
                            {t.solution_pdf_url && (
                              <span className="text-[10px] font-extrabold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-md border border-emerald-200">
                                Solution Uploaded
                              </span>
                            )}
                          </div>
                        </div>

                        {t.is_published ? (
                          <span className="inline-flex items-center gap-1 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 px-2 py-0.5 rounded-lg text-[10px] font-extrabold shrink-0">
                            <CheckCircle2 className="h-3 w-3" /> Published
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 bg-slate-500/10 text-slate-600 dark:text-slate-400 border border-slate-300 dark:border-slate-700 px-2 py-0.5 rounded-lg text-[10px] font-bold shrink-0">
                            <PauseCircle className="h-3 w-3" /> Draft
                          </span>
                        )}
                      </div>

                      {/* Specs Grid */}
                      <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800/80 text-xs">
                        <div>
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Scheduled Date</span>
                          <span className="font-extrabold text-slate-900 dark:text-white">
                            {t.test_date ? String(t.test_date).split('T')[0] : 'Unscheduled'}
                          </span>
                          <span className="text-[10px] text-slate-500 block">
                            {(t.start_time || '09:00').slice(0, 5)} - {(t.end_time || '12:00').slice(0, 5)}
                          </span>
                        </div>

                        <div>
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Duration & Marks</span>
                          <span className="font-extrabold text-slate-900 dark:text-white block">
                            {t.duration_minutes} mins
                          </span>
                          <span className="text-[10px] text-slate-500 block">{t.max_marks} Total Marks</span>
                        </div>
                      </div>

                      {/* Mobile Action Buttons Bar */}
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-1 overflow-x-auto scrollbar-none">
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Link
                            to={`/admin/simulator/${t.id}`}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-bold text-[11px] flex items-center gap-1 shadow-xs"
                            title="Verify test screen as student"
                          >
                            <Eye className="h-3.5 w-3.5" /> View as Student
                          </Link>
                          <Link
                            to={`/admin/assessments/${t.id}`}
                            className="px-2.5 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-400 font-bold text-[11px] flex items-center gap-1"
                          >
                            <FileText className="h-3.5 w-3.5" /> Edit Paper
                          </Link>
                        </div>
                        
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => handleOpenDownloadModal(t)}
                            className="p-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                            title="Download Questions PDF & OMR Answer Key"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => openEditModal(t)}
                            className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                            title="Edit Schedule"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => handleOpenUploadModal(t)}
                            className="p-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400"
                            title="Upload Question Paper / Solution"
                          >
                            <Upload className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => setAssignModalTest(t)}
                            className="p-1.5 rounded-lg border border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400"
                            title="Assign Audience"
                          >
                            <UserCheck className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => setOverrideModalTest(t)}
                            className="p-1.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400"
                            title="Access Override"
                          >
                            <Clock className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => handleOpenLeaderboard(t.id)}
                            className="p-1.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                            title="View Leaderboard"
                          >
                            <Trophy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => handleNotifyReminder(t)}
                            className="p-1.5 rounded-lg border border-cyan-200 dark:border-cyan-800 bg-cyan-50 dark:bg-cyan-950/40 text-cyan-600 dark:text-cyan-400"
                            title="Send Notification"
                          >
                            <BellRing className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => handleTogglePublish(t)}
                            className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                            title={t.is_published ? 'Unpublish' : 'Publish'}
                          >
                            {t.is_published ? <PauseCircle className="h-3.5 w-3.5 text-amber-500" /> : <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
                          </button>
                          <button
                            onClick={() => handleDeleteTest(t)}
                            className="p-1.5 rounded-lg text-rose-500 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800"
                            title="Delete"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 2: RECOMMENDED EBOOKS */}
          {activeTab === 'ebooks' && (
            <div className="space-y-4">
              <div className="flex justify-between items-center bg-white dark:bg-[#111827] p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
                <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">Recommended Study eBooks</h3>
                <button
                  onClick={() => setEbookModalOpen(true)}
                  className="px-3.5 py-2 bg-blue-600 text-white font-extrabold text-xs rounded-xl shadow-md hover:bg-blue-500"
                >
                  + Add New eBook
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {ebooks.map((e) => (
                  <div key={e.id} className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3 flex flex-col justify-between shadow-sm">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <BookOpen className="h-6 w-6 text-blue-600" />
                        <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800">
                          {e.subject_name || e.subject || 'General'}
                        </span>
                      </div>
                      <h4 className="font-extrabold text-sm text-slate-900 dark:text-white leading-snug">{e.title}</h4>
                      {e.author && <p className="text-xs font-semibold text-slate-500">Author: {e.author}</p>}
                      {e.description && <p className="text-xs text-slate-400 line-clamp-2">{e.description}</p>}
                      {e.pdf_url && (
                        <a
                          href={getMediaUrl(e.pdf_url)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 truncate pt-1"
                        >
                          <FileText className="h-3.5 w-3.5 shrink-0" />
                          <span>Open PDF</span>
                        </a>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                      <button
                        onClick={() => handleOpenAssignEbook(e)}
                        className="flex-1 py-1.5 px-3 bg-purple-600 hover:bg-purple-500 text-white text-xs font-extrabold rounded-xl shadow-sm transition flex items-center justify-center gap-1.5 cursor-pointer"
                        title="Assign to Students or Institutions"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        <span>Assign Audience</span>
                      </button>
                      <button
                        onClick={() => handleDeleteEbook(e.id)}
                        className="p-1.5 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 hover:bg-red-100 transition cursor-pointer"
                        title="Delete eBook"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: STUDENT BATCHES */}
          {activeTab === 'batches' && (
            <div className="space-y-4">
              <div className="flex justify-between items-center bg-white dark:bg-[#111827] p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
                <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">Registered Student Batches</h3>
                <button
                  onClick={() => setBatchModalOpen(true)}
                  className="px-3.5 py-2 bg-blue-600 text-white font-extrabold text-xs rounded-xl shadow-md hover:bg-blue-500"
                >
                  + Create New Batch
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {batches.map((b) => (
                  <div key={b.id} className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-2">
                    <Users className="h-6 w-6 text-purple-600" />
                    <h4 className="font-extrabold text-sm text-slate-900 dark:text-white">{b.name}</h4>
                    <p className="text-xs text-slate-500">{b.description || 'No description'}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 4: INSTITUTION ANALYTICS */}
          {activeTab === 'analytics' && (
            <div className="bg-white dark:bg-[#111827] rounded-3xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Institution-Level Student Performance</h3>
              <table className="w-full text-left text-xs border-collapse">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-400 font-extrabold uppercase">
                  <tr>
                    <th className="py-3 px-4">Student Name</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">Institution</th>
                    <th className="py-3 px-4">Exam Target</th>
                    <th className="py-3 px-4">Attempts Completed</th>
                    <th className="py-3 px-4">Average Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {institutionAnalytics.map((st) => (
                    <tr key={st.student_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                      <td className="py-3 px-4 font-bold text-slate-900 dark:text-white">{st.student_name}</td>
                      <td className="py-3 px-4 text-slate-500">{st.student_email}</td>
                      <td className="py-3 px-4">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                          st.institution_name && st.institution_name !== 'Independent'
                            ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                        }`}>
                          <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                            st.institution_name && st.institution_name !== 'Independent'
                              ? 'bg-blue-500'
                              : 'bg-slate-400'
                          }`} />
                          {st.institution_name || 'Independent'}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-bold text-blue-600">{st.target_exam || 'JEE / NEET'}</td>
                      <td className="py-3 px-4 font-bold">{st.completed_attempts}</td>
                      <td className="py-3 px-4 font-black text-emerald-600">{st.avg_percentage}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* CREATE / EDIT TEST MODAL */}
      {testModalOpen && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-150">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-6 space-y-4 shadow-2xl relative">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="font-extrabold text-base text-slate-900 dark:text-white">
                {editingTest ? 'Edit Test Schedule & Parameters' : 'Create New Test'}
              </h3>
              <button onClick={() => setTestModalOpen(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleTestSubmit} className="space-y-4 text-xs font-semibold">
              {!editingTest && (
                <div className="rounded-2xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-[11px] text-blue-900 dark:text-blue-200">
                    <span className="font-extrabold flex items-center gap-1.5 text-xs text-blue-700 dark:text-blue-300">
                      <Sparkles className="h-3.5 w-3.5" />
                      Want to build this test from your Question Bank?
                    </span>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                      You can select questions directly by subject/chapter in the Question Bank and bundle them into a test with 1-click.
                    </p>
                  </div>
                  <Link
                    to="/admin/question-bank"
                    className="shrink-0 text-xs font-extrabold px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition inline-flex items-center gap-1"
                  >
                    <span>Question Bank →</span>
                  </Link>
                </div>
              )}

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Test Title *</label>
                <input
                  type="text"
                  required
                  value={testForm.test_name}
                  onChange={(e) => setTestForm({ ...testForm, test_name: e.target.value })}
                  placeholder="e.g. AIETS 10 - Thermodynamics & Kinetic Theory"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Exam Section *</label>
                  <select
                    value={testForm.exam_type || 'NEET'}
                    onChange={(e) => {
                      const newExam = e.target.value;
                      const updates = { exam_type: newExam };
                      if (newExam === 'Battleground') {
                        updates.test_type = 'EDVEDUM Battleground';
                        updates.duration_minutes = 60;
                        updates.max_marks = 60;
                        updates.class_level = 'All';
                      } else if (newExam === 'JEE') {
                        if (testForm.test_type === 'EDVEDUM Battleground') updates.test_type = 'AIETS';
                        updates.max_marks = 300;
                        updates.duration_minutes = 180;
                        if (!testForm.class_level || testForm.class_level === 'All') updates.class_level = 'Class 12';
                      } else {
                        if (testForm.test_type === 'EDVEDUM Battleground') updates.test_type = 'AIETS';
                        updates.max_marks = 720;
                        updates.duration_minutes = 180;
                        if (!testForm.class_level || testForm.class_level === 'All') updates.class_level = 'Class 12';
                      }
                      setTestForm({ ...testForm, ...updates });
                    }}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold text-slate-900 dark:text-white"
                  >
                    <option value="NEET">NEET Section</option>
                    <option value="JEE">JEE Section</option>
                    <option value="Battleground">Battleground Section</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                    {testForm.exam_type === 'Battleground' ? 'Target Audience' : 'Category / Class *'}
                  </label>
                  {testForm.exam_type === 'Battleground' ? (
                    <div className="w-full rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-2.5 font-bold text-amber-800 dark:text-amber-300 text-xs flex items-center gap-1.5">
                      <Swords className="h-4 w-4 text-amber-600" />
                      <span>Open for All Classes (Battleground)</span>
                    </div>
                  ) : (
                    <select
                      value={testForm.class_level || 'Class 12'}
                      onChange={(e) => setTestForm({ ...testForm, class_level: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold text-slate-900 dark:text-white"
                    >
                      <option value="Class 11">{testForm.exam_type === 'JEE' ? '1. JEE Class 11' : '1. NEET Class 11'}</option>
                      <option value="Class 12">{testForm.exam_type === 'JEE' ? '2. JEE Class 12' : '2. NEET Class 12'}</option>
                      <option value="Repeater">{testForm.exam_type === 'JEE' ? '3. JEE Repeater' : '3. NEET Repeater'}</option>
                    </select>
                  )}
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Test Type / Pattern *</label>
                  <select
                    value={testForm.test_type}
                    onChange={(e) => {
                      const val = e.target.value;
                      const updates = { test_type: val };
                      if ((val === 'EDVEDUM Battleground' || val === 'Booster Test' || val === 'EDVEDUM Booster Test') && (testForm.duration_minutes === 180 || !testForm.duration_minutes)) {
                        updates.duration_minutes = 60;
                      }
                      setTestForm({ ...testForm, ...updates });
                    }}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold text-slate-900 dark:text-white"
                  >
                    {TEST_TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Scheduled Date *</label>
                  <input
                    type="date"
                    required
                    value={testForm.test_date}
                    onChange={(e) => setTestForm({ ...testForm, test_date: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Start Time (HH:MM:SS) *</label>
                  <input
                    type="text"
                    required
                    value={testForm.start_time}
                    onChange={(e) => setTestForm({ ...testForm, start_time: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">End Time (HH:MM:SS) *</label>
                  <input
                    type="text"
                    required
                    value={testForm.end_time}
                    onChange={(e) => setTestForm({ ...testForm, end_time: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Duration (Minutes) *</label>
                  <input
                    type="number"
                    required
                    value={testForm.duration_minutes}
                    onChange={(e) => setTestForm({ ...testForm, duration_minutes: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  />
                  {(testForm.test_type === 'EDVEDUM Battleground' || testForm.test_type === 'Booster Test' || testForm.test_type === 'EDVEDUM Booster Test') && (
                    <div className="flex items-center gap-1.5 mt-1.5">
                      <button
                        type="button"
                        onClick={() => setTestForm({ ...testForm, duration_minutes: 60 })}
                        className={`text-[10px] px-2 py-0.5 rounded-lg font-bold border transition cursor-pointer ${
                          testForm.duration_minutes === 60
                            ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-xs'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-amber-400'
                        }`}
                      >
                        ⚡ 60m (1h)
                      </button>
                      <button
                        type="button"
                        onClick={() => setTestForm({ ...testForm, duration_minutes: 90 })}
                        className={`text-[10px] px-2 py-0.5 rounded-lg font-bold border transition cursor-pointer ${
                          testForm.duration_minutes === 90
                            ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-xs'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-amber-400'
                        }`}
                      >
                        ⚡ 90m (1.5h)
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Syllabus Covered</label>
                <textarea
                  rows={3}
                  value={testForm.syllabus}
                  onChange={(e) => setTestForm({ ...testForm, syllabus: e.target.value })}
                  placeholder="e.g. Physics: Thermodynamics, KTG. Chemistry: Organic reaction mechanisms."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                    Maximum Marks <span className="text-[11px] font-normal text-slate-400 dark:text-slate-500">(Optional)</span>
                  </label>
                  <input
                    type="number"
                    value={testForm.max_marks ?? ''}
                    onChange={(e) => setTestForm({ ...testForm, max_marks: e.target.value === '' ? '' : Number(e.target.value) })}
                    placeholder="Auto-calculated from questions"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold text-slate-900 dark:text-white"
                  />
                  <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">
                    Optional for JEE/NEET. Max marks are automatically computed from the question paper.
                  </p>
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Recommended eBook</label>
                  <select
                    value={testForm.recommended_ebook_id}
                    onChange={(e) => setTestForm({ ...testForm, recommended_ebook_id: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  >
                    <option value="">None</option>
                    {ebooks.map((eb) => (
                      <option key={eb.id} value={eb.id}>{eb.title}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                    Max Warnings / Violations Limit *
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    required
                    value={testForm.max_violations ?? 3}
                    onChange={(e) => setTestForm({ ...testForm, max_violations: e.target.value === '' ? '' : Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold text-slate-900 dark:text-white"
                  />
                  <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">
                    When student exceeds this limit, exam automatically submits. Set to 1 for strict one-warning auto-submit.
                  </p>
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                    Assign Audience Target
                  </label>
                  <select
                    value={testForm.assigned_to_type || 'all'}
                    onChange={(e) => setTestForm({ ...testForm, assigned_to_type: e.target.value, assigned_to_id: '' })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  >
                    <option value="all">All Registered Students (Open)</option>
                    <option value="test_series">Enrolled Test Series Students</option>
                    <option value="batch">Specific Batch</option>
                    <option value="institution">Partner School / Institution</option>
                    <option value="individual">Individual Student</option>
                  </select>
                </div>
              </div>

              {testForm.assigned_to_type === 'test_series' && (
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Select Target Test Series *</label>
                  <select
                    required
                    value={testForm.assigned_to_id || ''}
                    onChange={(e) => setTestForm({ ...testForm, assigned_to_id: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  >
                    <option value="">-- Choose Test Series --</option>
                    {testSeriesList.map((ts) => (
                      <option key={ts.id} value={ts.id}>
                        {ts.title} ({ts.exam_type || 'Test Series'})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {testForm.assigned_to_type === 'batch' && (
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Select Target Batch *</label>
                  <select
                    required
                    value={testForm.assigned_to_id || ''}
                    onChange={(e) => setTestForm({ ...testForm, assigned_to_id: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  >
                    <option value="">-- Choose Batch --</option>
                    {batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.target_exam || 'General'})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {testForm.assigned_to_type === 'individual' && (
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Student User ID *</label>
                  <input
                    type="number"
                    required
                    placeholder="Enter Student User ID (e.g. 43)"
                    value={testForm.assigned_to_id || ''}
                    onChange={(e) => setTestForm({ ...testForm, assigned_to_id: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  />
                </div>
              )}

              <div className="flex items-center gap-2 pt-2">
                <input
                  type="checkbox"
                  id="is_published"
                  checked={testForm.is_published}
                  onChange={(e) => setTestForm({ ...testForm, is_published: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <label htmlFor="is_published" className="font-extrabold text-slate-900 dark:text-white">
                  Publish test immediately to student calendar
                </label>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="is_live"
                  checked={testForm.is_live}
                  onChange={(e) => setTestForm({ ...testForm, is_live: e.target.checked })}
                  className="h-4 w-4 rounded border-rose-300 text-rose-600 focus:ring-rose-500"
                />
                <label htmlFor="is_live" className="font-extrabold text-rose-600 dark:text-rose-400 flex items-center gap-1.5 cursor-pointer">
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
                  </span>
                  <span>Mark Test as LIVE Now (Show LIVE tag & priority action on student portal)</span>
                </label>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="notify_enrolled"
                  checked={testForm.notify_enrolled !== false}
                  onChange={(e) => setTestForm({ ...testForm, notify_enrolled: e.target.checked })}
                  className="h-4 w-4 rounded border-blue-300 text-blue-600 focus:ring-blue-500"
                />
                <label htmlFor="notify_enrolled" className="font-extrabold text-blue-600 dark:text-blue-400 flex items-center gap-1.5 cursor-pointer text-xs">
                  <BellRing className="w-3.5 h-3.5" />
                  <span>Send in-app notification & email to enrolled students upon saving</span>
                </label>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setTestModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-blue-600 text-white font-extrabold hover:bg-blue-500 shadow-md"
                >
                  {editingTest ? 'Save Changes' : 'Create Test'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* UPLOAD FILE MODAL */}
      {uploadModalTest && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-6 space-y-4 shadow-2xl relative">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                Upload File for "{uploadModalTest.test_name}"
              </h3>
              <button onClick={() => setUploadModalTest(null)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleFileUploadSubmit} className="space-y-4 text-xs font-semibold">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Select File Category</label>
                <select
                  value={uploadType}
                  onChange={(e) => setUploadType(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                >
                  <option value="solution_pdf">Solution PDF (Exposed after results published)</option>
                  <option value="question_paper">Question Paper PDF</option>
                  <option value="answer_key">Answer Key PDF</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Choose PDF / Document File</label>
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.png,.jpg"
                  required
                  onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-semibold"
                />
              </div>

              {uploadType === 'question_paper' && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 bg-slate-50 dark:bg-slate-900/60">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={uploadIncludeAnswers}
                      onChange={(e) => setUploadIncludeAnswers(e.target.checked)}
                      disabled={uploading}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                    />
                    <div className="text-xs">
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        Include answer key / Detect correct options
                      </span>
                      <p className="text-slate-500 dark:text-slate-400 mt-0.5 font-normal">
                        Uncheck if uploading a question paper without answers. Questions will be imported without highlighting any answer in green.
                      </p>
                    </div>
                  </label>
                </div>
              )}

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Configure Test Parameters (Displayed to Students)</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Total Questions</label>
                    <input
                      type="number"
                      placeholder="e.g. 10 or 90"
                      value={uploadQuestions}
                      onChange={(e) => setUploadQuestions(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2 font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Time (Minutes)</label>
                    <input
                      type="number"
                      placeholder="e.g. 10 or 180"
                      value={uploadDuration}
                      onChange={(e) => setUploadDuration(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2 font-bold"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Total Marks</label>
                  <input
                    type="number"
                    placeholder="e.g. 40 or 300"
                    value={uploadMaxMarks}
                    onChange={(e) => setUploadMaxMarks(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2 font-bold"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setUploadModalTest(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="px-5 py-2 rounded-xl bg-blue-600 text-white font-extrabold hover:bg-blue-500 shadow-md"
                >
                  {uploading ? <Spinner className="h-4 w-4 text-white" /> : 'Upload Document'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* DOWNLOAD QUESTIONS PDF & OMR ANSWER KEY MODAL */}
      {downloadModalTest && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-6 space-y-4 shadow-2xl relative">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                  Download Question Paper &amp; OMR Answer Key
                </h3>
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-[320px]">
                  {downloadModalTest.test_name || downloadModalTest.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDownloadModalTest(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs font-semibold">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                  Exam Format (OMR &amp; Sections)
                </label>
                <select
                  value={downloadFormat}
                  onChange={(e) => setDownloadFormat(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold text-slate-900 dark:text-white"
                >
                  <option value="auto">Auto-detect ({resolveTestExam(downloadModalTest)} Pattern)</option>
                  <option value="neet">NEET (UG) OMR Format — 4-Option Bubbles (PCBZ)</option>
                  <option value="jee">JEE (Main) Format — OMR Bubbles + Numerical Key (PCM)</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={Boolean(downloadingPdfType)}
                  onClick={() => handleDownloadPdf('questions')}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white font-extrabold text-xs shadow-sm transition cursor-pointer disabled:opacity-50"
                >
                  {downloadingPdfType === 'questions' ? <Spinner className="h-4 w-4 text-white" /> : <Download className="h-4 w-4" />}
                  <span>Questions PDF</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(downloadingPdfType)}
                  onClick={() => handleDownloadPdf('omr')}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold text-xs shadow-sm transition cursor-pointer disabled:opacity-50"
                >
                  {downloadingPdfType === 'omr' ? <Spinner className="h-4 w-4 text-white" /> : <FileText className="h-4 w-4" />}
                  <span>OMR Answers PDF</span>
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ASSIGN AUDIENCE MODAL */}
      {assignModalTest && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-6 space-y-4 shadow-2xl relative">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                Assign Audience for "{assignModalTest.test_name}"
              </h3>
              <button onClick={() => setAssignModalTest(null)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleAssignSubmit} className="space-y-4 text-xs font-semibold">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Assign Target Type *</label>
                <select
                  value={assignType}
                  onChange={(e) => {
                    setAssignType(e.target.value);
                    setAssignTargetId('');
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                >
                  <option value="all">All Registered Students (Platform-Wide Open)</option>
                  <option value="test_series">Enrolled Test Series Students</option>
                  <option value="batch">Specific Batch</option>
                  <option value="institution">Partner School / Institution</option>
                  <option value="individual">Individual Student</option>
                </select>
              </div>

              {assignType === 'test_series' && (
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Select Enrolled Test Series *</label>
                  <select
                    required
                    value={assignTargetId}
                    onChange={(e) => setAssignTargetId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  >
                    <option value="">-- Choose Test Series --</option>
                    {testSeriesList.map((ts) => (
                      <option key={ts.id} value={ts.id}>
                        {ts.title} ({ts.exam_type || 'Test Series'})
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-slate-500">Only candidates enrolled in this test series will see and attempt this test.</p>
                </div>
              )}

              {assignType === 'batch' && (
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Select Batch *</label>
                  <select
                    required
                    value={assignTargetId}
                    onChange={(e) => setAssignTargetId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  >
                    <option value="">-- Choose Batch --</option>
                    {batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.target_exam || 'General'})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {assignType === 'institution' && (
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Select Institution *</label>
                  <select
                    required
                    value={assignTargetId}
                    onChange={(e) => setAssignTargetId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  >
                    <option value="">-- Choose Partner Institution --</option>
                    {schools.map((inst) => (
                      <option key={inst.id} value={inst.id}>
                        {inst.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {assignType === 'individual' && (
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Student User ID *</label>
                  <input
                    type="number"
                    required
                    placeholder="Enter Student User ID (e.g. 43)"
                    value={assignTargetId}
                    onChange={(e) => setAssignTargetId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  />
                  <p className="mt-1 text-xs text-slate-500">Target a single individual candidate by User ID.</p>
                </div>
              )}

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setAssignModalTest(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-purple-600 text-white font-extrabold hover:bg-purple-500 shadow-md"
                >
                  Save Assignment
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* MISSED TEST OVERRIDE MODAL */}
      {overrideModalTest && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-6 space-y-4 shadow-2xl relative">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                Grant Missed-Test Access Override
              </h3>
              <button onClick={() => setOverrideModalTest(null)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleOverrideSubmit} className="space-y-4 text-xs font-semibold">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Student User ID *</label>
                <input
                  type="number"
                  required
                  placeholder="e.g. 5"
                  value={overrideStudentId}
                  onChange={(e) => setOverrideStudentId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                />
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Access Valid From *</label>
                <DateTimePickerWithAmPm
                  name="overrideValidFrom"
                  value={overrideValidFrom}
                  onChange={(e) => setOverrideValidFrom(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Access Valid Until *</label>
                <DateTimePickerWithAmPm
                  name="overrideValidUntil"
                  value={overrideValidUntil}
                  onChange={(e) => setOverrideValidUntil(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Admin Approval Note</label>
                <input
                  type="text"
                  placeholder="e.g. Approved medical leave extension"
                  value={overrideNote}
                  onChange={(e) => setOverrideNote(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-semibold"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setOverrideModalTest(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-amber-600 text-white font-extrabold hover:bg-amber-500 shadow-md"
                >
                  Grant Override
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* CREATE EBOOK MODAL */}
      {ebookModalOpen && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-6 space-y-4 shadow-2xl relative">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">Add Recommended eBook</h3>
              <button onClick={() => setEbookModalOpen(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateEbook} className="space-y-4 text-xs font-semibold">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">eBook Title *</label>
                <input
                  type="text"
                  required
                  value={newEbook.title}
                  onChange={(e) => setNewEbook({ ...newEbook, title: e.target.value })}
                  placeholder="e.g. Physics Formula Handbook 2026"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                />
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Author</label>
                <input
                  type="text"
                  value={newEbook.author}
                  onChange={(e) => setNewEbook({ ...newEbook, author: e.target.value })}
                  placeholder="e.g. EDVEDUM Faculty Team"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-semibold"
                />
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1.5">
                  Upload eBook / Notes PDF
                </label>
                
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDraggingEbook(true);
                  }}
                  onDragEnter={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDraggingEbook(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDraggingEbook(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDraggingEbook(false);
                    const file = e.dataTransfer?.files?.[0];
                    if (file) processEbookFile(file);
                  }}
                  className={`relative border-2 border-dashed rounded-2xl p-4 transition-all text-center group cursor-pointer ${
                    isDraggingEbook
                      ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-900/30'
                      : 'border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-400 bg-slate-50/70 dark:bg-slate-900/60'
                  }`}
                >
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={handleEbookFileUpload}
                    disabled={ebookUploading}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                  />
                  
                  {ebookUploading ? (
                    <div className="py-3 flex flex-col items-center gap-2">
                      <Spinner className="h-6 w-6 text-blue-600 animate-spin" />
                      <p className="text-xs font-bold text-blue-600 dark:text-blue-400">Uploading PDF to secure storage...</p>
                      <p className="text-[10px] text-slate-400 truncate max-w-[260px]">{uploadedEbookFile?.name}</p>
                    </div>
                  ) : newEbook.pdf_url ? (
                    <div className="py-1 flex items-center justify-between gap-3 text-left">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="h-9 w-9 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <FileText className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate max-w-[220px]">
                            {uploadedEbookFile?.name || newEbook.pdf_url.split('/').pop()}
                          </p>
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="h-3 w-3" /> PDF Uploaded & Ready
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setNewEbook((prev) => ({ ...prev, pdf_url: '' }));
                          setUploadedEbookFile(null);
                        }}
                        className="relative z-20 text-[11px] font-bold text-rose-500 hover:text-rose-600 underline shrink-0 p-1"
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <div className="py-3 flex flex-col items-center gap-1.5">
                      <div className="h-10 w-10 rounded-2xl bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 flex items-center justify-center group-hover:scale-105 transition-transform">
                        <Upload className="h-5 w-5" />
                      </div>
                      <p className="text-xs font-extrabold text-slate-800 dark:text-slate-200">
                        Click or drag & drop eBook / Notes PDF here
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Supports high-quality PDF handbooks, formula sheets, notes (up to 100MB)
                      </p>
                    </div>
                  )}
                </div>

                <div className="mt-2.5">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      Or PDF URL / Relative Path <span className="text-[10px] text-slate-400 font-normal">(Optional if PDF uploaded)</span>
                    </label>
                    {newEbook.pdf_url && (
                      <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 className="h-3 w-3" /> Auto-filled
                      </span>
                    )}
                  </div>
                  <input
                    type="text"
                    value={newEbook.pdf_url}
                    onChange={(e) => setNewEbook({ ...newEbook, pdf_url: e.target.value })}
                    placeholder={newEbook.pdf_url || "Optional: /uploads/documents/ebook.pdf or external URL"}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2 font-mono text-xs focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                  <p className="text-[10.5px] text-slate-400 mt-1">
                    {newEbook.pdf_url
                      ? "PDF is linked and ready to save. URL is filled automatically from your upload."
                      : "Optional if you upload a PDF file above. Otherwise paste a link to an existing document."}
                  </p>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setEbookModalOpen(false);
                    setNewEbook({ title: '', author: '', description: '', pdf_url: '' });
                    setUploadedEbookFile(null);
                    setIsDraggingEbook(false);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={ebookUploading}
                  className="px-5 py-2 rounded-xl bg-blue-600 text-white font-extrabold hover:bg-blue-500 shadow-md disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  {ebookUploading ? (
                    <>
                      <Spinner className="h-4 w-4 animate-spin" />
                      Uploading PDF...
                    </>
                  ) : (
                    'Save eBook'
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ASSIGN EBOOK MODAL */}
      {assignModalEbook && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-150">
          <div className="w-full max-w-lg rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-6 space-y-5 shadow-2xl relative max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <UserCheck className="h-4 w-4 text-purple-600" />
                  Assign eBook & Study Material
                </h3>
                <p className="text-xs text-slate-500 truncate max-w-sm mt-0.5">{assignModalEbook.title}</p>
              </div>
              <button onClick={() => setAssignModalEbook(null)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* FORM */}
            <form onSubmit={handleAssignEbookSubmit} className="space-y-4 text-xs font-semibold">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Target Audience Type *</label>
                <select
                  value={assignEbookType}
                  onChange={(e) => {
                    setAssignEbookType(e.target.value);
                    setAssignEbookTargetId('');
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                >
                  <option value="all">All Registered Students (Platform-Wide Open)</option>
                  <option value="test_series">Enrolled Test Series</option>
                  <option value="institution">Partner School / Institution</option>
                  <option value="batch">Specific Batch</option>
                  <option value="individual">Individual Student</option>
                </select>
              </div>

              {assignEbookType === 'test_series' && (
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Select Enrolled Test Series *</label>
                  <select
                    required
                    value={assignEbookTargetId}
                    onChange={(e) => setAssignEbookTargetId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  >
                    <option value="">-- Choose Test Series --</option>
                    {testSeriesList.map((ts) => (
                      <option key={ts.id} value={ts.id}>
                        {ts.title} ({ts.exam_type || 'Test Series'})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {assignEbookType === 'institution' && (
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Select Partner School / Institution *</label>
                  <select
                    required
                    value={assignEbookTargetId}
                    onChange={(e) => setAssignEbookTargetId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  >
                    <option value="">-- Choose Institution --</option>
                    {schools.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} (Code: {s.schoolId || s.code || s.id})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {assignEbookType === 'batch' && (
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Select Batch *</label>
                  <select
                    required
                    value={assignEbookTargetId}
                    onChange={(e) => setAssignEbookTargetId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  >
                    <option value="">-- Choose Batch --</option>
                    {batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {assignEbookType === 'individual' && (
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Student User ID *</label>
                  <input
                    type="number"
                    required
                    placeholder="Enter Student User ID (e.g. 12)"
                    value={assignEbookTargetId}
                    onChange={(e) => setAssignEbookTargetId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                  />
                </div>
              )}

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-purple-600 text-white font-extrabold hover:bg-purple-500 shadow-md transition flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>Assign eBook</span>
                </button>
              </div>
            </form>

            {/* CURRENT ASSIGNMENTS LIST */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
              <h4 className="font-extrabold text-xs text-slate-900 dark:text-white uppercase tracking-wider">
                Current Active Assignments ({ebookAssignmentsList.length})
              </h4>
              {loadingEbookAssignments ? (
                <div className="p-4 text-center text-xs text-slate-400">Loading assignments...</div>
              ) : ebookAssignmentsList.length === 0 ? (
                <div className="p-3 text-center rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/60 dark:border-slate-800 text-xs text-slate-500 font-medium">
                  No active assignments. Assign above to distribute to students or institutes.
                </div>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {ebookAssignmentsList.map((asg) => (
                    <div
                      key={asg.id}
                      className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="truncate">
                        <div className="flex items-center gap-1.5">
                          <span className="font-extrabold uppercase px-1.5 py-0.5 rounded text-[10px] bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300">
                            {asg.assigned_to_type}
                          </span>
                          <span className="font-bold text-slate-800 dark:text-slate-200 truncate">
                            {asg.assigned_to_type === 'all' && 'All Registered Students'}
                            {asg.assigned_to_type === 'test_series' && (asg.test_series_title ? `Test Series: ${asg.test_series_title}` : `Test Series #${asg.assigned_to_id}`)}
                            {asg.assigned_to_type === 'institution' && (asg.institution_name || `Institution #${asg.assigned_to_id}`)}
                            {asg.assigned_to_type === 'batch' && (asg.batch_name || `Batch #${asg.assigned_to_id}`)}
                            {(asg.assigned_to_type === 'student' || asg.assigned_to_type === 'individual') &&
                              (asg.student_name ? `${asg.student_name} (ID: ${asg.assigned_to_id})` : `Student #${asg.assigned_to_id}`)}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          Assigned: {new Date(asg.created_at).toLocaleDateString()}
                        </p>
                      </div>
                      <button
                        onClick={() => handleDeleteEbookAssignment(asg.id)}
                        className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition shrink-0 cursor-pointer"
                        title="Revoke Assignment"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setAssignModalEbook(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* CREATE BATCH MODAL */}
      {batchModalOpen && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-6 space-y-4 shadow-2xl relative">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">Create Student Batch</h3>
              <button onClick={() => setBatchModalOpen(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateBatch} className="space-y-4 text-xs font-semibold">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Batch Name *</label>
                <input
                  type="text"
                  required
                  value={newBatch.name}
                  onChange={(e) => setNewBatch({ ...newBatch, name: e.target.value })}
                  placeholder="e.g. JEE-2026-SUPER30"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                />
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">Description</label>
                <input
                  type="text"
                  value={newBatch.description}
                  onChange={(e) => setNewBatch({ ...newBatch, description: e.target.value })}
                  placeholder="e.g. Top ranker intensive practice batch"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-semibold"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setBatchModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-purple-600 text-white font-extrabold hover:bg-purple-500 shadow-md"
                >
                  Create Batch
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* 1. TARGETED NOTIFICATION REMINDER MODAL */}
      {notifyModalTest && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-200">
          <div className="w-full max-w-lg rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-6 space-y-4 shadow-2xl relative max-h-[90vh] overflow-y-auto custom-scrollbar">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3.5">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-2xl bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border border-cyan-500/20">
                  <BellRing className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Send Student Test Notification</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Deliver in-app push notice and email to targeted students.</p>
                </div>
              </div>
              <button
                onClick={() => setNotifyModalTest(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-white transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Target Test Details Card */}
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">Target Assessment</span>
                {notifyModalTest.linked_test_series_title && (
                  <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800/60 text-[10.5px] font-bold">
                    Series: {notifyModalTest.linked_test_series_title}
                  </span>
                )}
              </div>
              <p className="text-sm font-extrabold text-slate-900 dark:text-white">{notifyModalTest.test_name}</p>
              <div className="flex items-center gap-3 text-[11px] text-slate-500 font-medium">
                <span>{notifyModalTest.duration_minutes || 60} mins</span>
                <span>•</span>
                <span>{notifyModalTest.max_marks || 200} marks</span>
                {notifyModalTest.test_date && (
                  <>
                    <span>•</span>
                    <span>Date: {String(notifyModalTest.test_date).slice(0, 10)}</span>
                  </>
                )}
              </div>
            </div>

            <form onSubmit={submitNotifyReminder} className="space-y-4 text-xs font-semibold">
              {/* Audience Targeting Selection */}
              <div className="space-y-1.5">
                <label className="block text-slate-700 dark:text-slate-300 font-bold">Target Audience *</label>
                <select
                  value={notifTargetType}
                  onChange={(e) => setNotifTargetType(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 font-bold"
                >
                  <option value="test_series">Enrolled Test Series Students (Specific Series)</option>
                  <option value="auto">Auto-Detect Enrolled Students (From Test Links)</option>
                  <option value="individual">Individual Student (By User ID)</option>
                  <option value="all">All Platform Students (Broadcast)</option>
                </select>
              </div>

              {/* Specific Test Series Picker */}
              {notifTargetType === 'test_series' && (
                <div className="space-y-1 p-3 rounded-2xl bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200/80 dark:border-blue-800/40">
                  <label className="block text-slate-800 dark:text-slate-200 font-bold mb-1">
                    Select Target Test Series *
                  </label>
                  <select
                    required
                    value={notifTestSeriesId}
                    onChange={(e) => setNotifTestSeriesId(e.target.value)}
                    className="w-full rounded-xl border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 p-2.5 font-bold text-xs"
                  >
                    <option value="">-- Choose Test Series --</option>
                    {testSeriesList.map((ts) => (
                      <option key={ts.id} value={ts.id}>
                        {ts.title} ({ts.exam_type || 'Test Series'})
                      </option>
                    ))}
                  </select>
                  <p className="text-[10.5px] text-blue-600 dark:text-blue-400 font-medium pt-1">
                    ✓ Notification and email will ONLY be sent to students who are actively enrolled in this test series.
                  </p>
                </div>
              )}

              {/* Individual Student ID */}
              {notifTargetType === 'individual' && (
                <div className="space-y-1 p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-800">
                  <label className="block text-slate-800 dark:text-slate-200 font-bold mb-1">
                    Student User ID *
                  </label>
                  <input
                    type="number"
                    required
                    placeholder="Enter Student User ID (e.g. 43)"
                    value={notifStudentId}
                    onChange={(e) => setNotifStudentId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 font-bold text-xs"
                  />
                </div>
              )}

              {/* Notification Channels */}
              <div className="space-y-2 p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500">Delivery Channels</span>
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 pt-1">
                  <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked
                      disabled
                      className="h-4 w-4 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500 opacity-75"
                    />
                    <span>In-App Dashboard Notification</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer font-bold text-emerald-600 dark:text-emerald-400">
                    <input
                      type="checkbox"
                      checked={notifSendEmail}
                      onChange={(e) => setNotifSendEmail(e.target.checked)}
                      className="h-4 w-4 rounded border-emerald-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <Mail className="w-3.5 h-3.5" />
                    <span>Send Email (via SMTP)</span>
                  </label>
                </div>
              </div>

              {/* Custom Message */}
              <div className="space-y-1.5">
                <div className="flex justify-between items-center">
                  <label className="block text-slate-700 dark:text-slate-300 font-bold">Custom Notification Message</label>
                  <span className="text-[10.5px] text-slate-400 font-mono">{customNotifMsg.length} chars</span>
                </div>
                <textarea
                  rows={3}
                  required
                  value={customNotifMsg}
                  onChange={(e) => setCustomNotifMsg(e.target.value)}
                  placeholder="Write your custom reminder message for students..."
                  className="w-full rounded-2xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-500"
                />
              </div>

              {/* Quick Template Selector */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-slate-500">Quick Reminder Templates:</span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setCustomNotifMsg(`Reminder: Your proctored test '${notifyModalTest.test_name}' is scheduled. Please prepare your system and log in on time.`)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-[11px] font-bold hover:bg-cyan-500/10 hover:text-cyan-500 hover:border-cyan-500/30 transition cursor-pointer"
                  >
                    Default Schedule
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomNotifMsg(`Exam Alert: '${notifyModalTest.test_name}' is live now! Log in immediately to complete your test.`)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-[11px] font-bold hover:bg-blue-500/10 hover:text-blue-500 hover:border-blue-500/30 transition cursor-pointer"
                  >
                    Test Live Alert
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomNotifMsg(`Urgent Notice: Only 1 hour remaining to submit your attempt for '${notifyModalTest.test_name}'.`)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-[11px] font-bold hover:bg-rose-500/10 hover:text-rose-500 hover:border-rose-500/30 transition cursor-pointer"
                  >
                    Deadline Warning
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setNotifyModalTest(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={sendingNotif}
                  className="px-5 py-2.5 rounded-xl bg-cyan-600 text-white font-extrabold hover:bg-cyan-500 shadow-lg shadow-cyan-500/20 transition flex items-center gap-2 cursor-pointer"
                >
                  {sendingNotif ? <Spinner className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                  <span>{sendingNotif ? 'Sending...' : 'Send Notification & Email'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* 2. CLEAN CONFIRMATION MODAL */}
      {confirmModal.isOpen && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-200">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-6 space-y-4 shadow-2xl relative text-center">
            <div className={`mx-auto h-12 w-12 rounded-2xl flex items-center justify-center border ${
              confirmModal.confirmVariant === 'danger'
                ? 'bg-rose-500/10 text-rose-600 border-rose-500/20'
                : 'bg-blue-500/10 text-blue-600 border-blue-500/20'
            }`}>
              {confirmModal.confirmVariant === 'danger' ? (
                <Trash2 className="h-6 w-6" />
              ) : (
                <Sparkles className="h-6 w-6" />
              )}
            </div>

            <div className="space-y-1.5">
              <h3 className="font-extrabold text-base text-slate-900 dark:text-white">{confirmModal.title}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed font-medium">
                {confirmModal.description}
              </p>
            </div>

            <div className="flex justify-center gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setConfirmModal((prev) => ({ ...prev, isOpen: false }))}
                className="px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmModal.onConfirm}
                className={`px-5 py-2.5 rounded-xl font-extrabold text-white shadow-lg transition cursor-pointer ${
                  confirmModal.confirmVariant === 'danger'
                    ? 'bg-rose-600 hover:bg-rose-500 shadow-rose-500/20'
                    : 'bg-blue-600 hover:bg-blue-500 shadow-blue-500/20'
                }`}
              >
                {confirmModal.confirmText}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 3. RANK LEADERBOARD & SCORECARD MODAL */}
      {leaderboardModalTest && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-200">
          <div className="w-full max-w-4xl rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* Header */}
            <div className="p-6 bg-gradient-to-r from-blue-600 to-indigo-700 text-white flex items-start justify-between">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="bg-white/20 text-white text-[11px] font-extrabold px-2.5 py-0.5 rounded-md backdrop-blur-xs">
                    🏆 OFFICIAL RANK LEADERBOARD
                  </span>
                  {leaderboardData?.test?.result_publish_time && (
                    <span className="bg-emerald-500/30 text-emerald-200 border border-emerald-400/30 text-[11px] font-bold px-2 py-0.5 rounded-md">
                      ✓ Published
                    </span>
                  )}
                </div>
                <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                  {leaderboardModalTest.test_name || 'Assessment Results'}
                </h2>
                <p className="text-xs text-blue-100 mt-1">
                  All India Ranks & Candidate Percentiles calculated across registered institutions
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDirectPublishAndRefresh(leaderboardModalTest.id)}
                  className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs shadow-md transition cursor-pointer flex items-center gap-1.5"
                  title="Trigger manual rank calculation & publish results to students"
                >
                  <Award className="h-4 w-4" />
                  <span>Publish / Re-calculate Ranks</span>
                </button>

                <button
                  onClick={() => {
                    setLeaderboardModalTest(null);
                    setLeaderboardData(null);
                  }}
                  className="rounded-full p-2 text-white/80 hover:text-white hover:bg-white/10 transition cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Stats Summary Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
              <div className="p-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Total Attempted</p>
                <p className="text-lg font-black text-slate-900 dark:text-white mt-0.5">
                  {leaderboardLoading ? '…' : (leaderboardData?.stats?.totalAttempted || 0)} Students
                </p>
              </div>
              <div className="p-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Top Score (AIR #1)</p>
                <p className="text-lg font-black text-blue-600 dark:text-blue-400 mt-0.5">
                  {leaderboardLoading ? '…' : `${leaderboardData?.stats?.topScore || 0} / ${leaderboardModalTest.max_marks || 200}`}
                </p>
              </div>
              <div className="p-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Cohort Mean</p>
                <p className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {leaderboardLoading ? '…' : `${leaderboardData?.stats?.avgScore || 0}%`}
                </p>
              </div>
              <div className="p-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">In Progress</p>
                <p className="text-lg font-black text-amber-600 dark:text-amber-400 mt-0.5">
                  {leaderboardLoading ? '…' : (leaderboardData?.stats?.totalInProgress || 0)} Students
                </p>
              </div>
            </div>

            {/* Leaderboard Table */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {leaderboardLoading ? (
                <div className="py-12 text-center space-y-3">
                  <Spinner className="h-8 w-8 text-blue-600 mx-auto" />
                  <p className="text-xs font-bold text-slate-500">Loading student scores & AIR rankings…</p>
                </div>
              ) : !leaderboardData?.attempts || leaderboardData.attempts.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <Trophy className="h-10 w-10 text-slate-300 mx-auto" />
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-200">No Student Submissions Yet</p>
                  <p className="text-xs text-slate-400">Ranks will calculate automatically when students complete this test.</p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800">
                    <thead className="bg-slate-100 dark:bg-slate-900">
                      <tr>
                        <th className="px-4 py-3 text-left text-xs font-extrabold text-slate-500 uppercase">Rank</th>
                        <th className="px-4 py-3 text-left text-xs font-extrabold text-slate-500 uppercase">Candidate Name</th>
                        <th className="px-4 py-3 text-left text-xs font-extrabold text-slate-500 uppercase">Institution / Source</th>
                        <th className="px-4 py-3 text-left text-xs font-extrabold text-slate-500 uppercase">Score & Marks</th>
                        <th className="px-4 py-3 text-left text-xs font-extrabold text-slate-500 uppercase">Percentile</th>
                        <th className="px-4 py-3 text-left text-xs font-extrabold text-slate-500 uppercase">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 bg-white dark:bg-[#0f172a]">
                      {leaderboardData.attempts.map((att, idx) => (
                        <tr key={att.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                          <td className="px-4 py-3 text-xs font-black">
                            {att.air_rank === 1 ? (
                              <span className="inline-flex items-center gap-1 bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 px-2.5 py-0.5 rounded-full font-black">
                                🥇 AIR #1
                              </span>
                            ) : att.air_rank === 2 ? (
                              <span className="inline-flex items-center gap-1 bg-slate-300/30 text-slate-700 dark:text-slate-300 border border-slate-400/30 px-2.5 py-0.5 rounded-full font-black">
                                🥈 AIR #2
                              </span>
                            ) : att.air_rank === 3 ? (
                              <span className="inline-flex items-center gap-1 bg-amber-700/15 text-amber-700 dark:text-amber-500 border border-amber-700/30 px-2.5 py-0.5 rounded-full font-black">
                                🥉 AIR #3
                              </span>
                            ) : att.air_rank ? (
                              <span className="text-slate-600 dark:text-slate-400 font-bold">
                                AIR #{att.air_rank}
                              </span>
                            ) : (
                              <span className="text-slate-400 font-semibold">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <p className="font-extrabold text-slate-900 dark:text-white mb-0.5">{att.student_name}</p>
                            <p className="text-[11px] text-slate-400 font-medium">{att.student_email}</p>
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {att.institution_name ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800/60 px-2 py-0.5 rounded-md">
                                🏫 {att.institution_name}
                              </span>
                            ) : (
                              <span className="text-[11px] font-bold text-slate-500 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">
                                🌐 Direct Signup
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <p className="font-extrabold text-slate-900 dark:text-white">
                              {att.score != null ? att.score : `${att.percentage || 0}%`}
                            </p>
                            {att.percentage != null && (
                              <p className="text-[11px] text-slate-400 font-medium">{att.percentage}% Accuracy</p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs font-black text-blue-600 dark:text-blue-400">
                            {att.percentile != null ? `Top ${att.percentile}%` : '—'}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {att.submitted_at ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 px-2 py-0.5 text-[11px] font-bold border border-emerald-500/30">
                                <CheckCircle2 className="h-3 w-3" /> Submitted
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 px-2 py-0.5 text-[11px] font-bold border border-amber-500/30">
                                <Clock className="h-3 w-3" /> In Progress
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="p-4 bg-slate-50 dark:bg-slate-900/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => handleDirectPublishAndRefresh(leaderboardModalTest.id)}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-md shadow-emerald-500/20 transition cursor-pointer flex items-center gap-1.5"
              >
                <Award className="h-4 w-4" />
                <span>{leaderboardData?.test?.result_publish_time ? 'Re-Calculate Ranks & Publish' : 'Publish Results & Ranks Now'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setLeaderboardModalTest(null);
                  setLeaderboardData(null);
                }}
                className="px-5 py-2 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-900 font-bold text-xs hover:opacity-90 transition cursor-pointer"
              >
                Close Leaderboard
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
