import { useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { attemptService, aiTestService, adminService } from '../../lib/services.js';
import { useProctoring } from '../../hooks/useProctoring.js';
import { requestFullscreen, exitFullscreen, isFullscreen, VIOLATION_LABELS } from '../../lib/proctoring.js';
import { formatDuration } from '../../lib/format.js';
import {
  getQuestionStatus,
  isQuestionAnswered,
  isMultiSelectQuestion,
  paletteCellClass,
  PALETTE_LEGEND,
  timerClass,
} from '../../lib/examPalette.js';
import { Skeleton, Spinner } from '../../components/ui.jsx';
import Modal from '../../components/Modal.jsx';
const CodeEditor = lazy(() => import('../../components/CodeEditor.jsx'));
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import AssessmentBranding from '../../components/candidate/AssessmentBranding.jsx';
import MathRenderer from '../../components/common/MathRenderer.jsx';
import { getMediaUrl, getQuestionDiagrams } from '../../lib/media.js';
import { Languages, Globe, Eye, ArrowLeft, CheckCircle2, ShieldCheck, ShieldAlert, AlertCircle, Edit, ExternalLink, LifeBuoy } from 'lucide-react';
import { useScreenRecorder } from '../../hooks/useScreenRecorder.js';
import ScreenRecordingIndicator from '../../components/candidate/ScreenRecordingIndicator.jsx';
import ScreenShareConsentModal from '../../components/candidate/ScreenShareConsentModal.jsx';
import { RECORDING_STATUS } from '../../lib/screenRecorder.js';
import { createIncidentReporter, INCIDENT_CATEGORIES } from '../../lib/incidentReporter.js';
import ExamErrorBoundary from '../../components/candidate/ExamErrorBoundary.jsx';
import TechnicalIncidentModal from '../../components/candidate/TechnicalIncidentModal.jsx';
import TechnicalIncidentStatusBanner from '../../components/candidate/TechnicalIncidentStatusBanner.jsx';
import { createAnswerSyncManager, SYNC_STATUS } from '../../lib/cbtAnswerSync.js';
import CbtAnswerSyncIndicator from '../../components/candidate/CbtAnswerSyncIndicator.jsx';

const SECTION_LABELS = {
  aptitude: 'Aptitude',
  technical_mcq: 'Technical MCQ',
  coding: 'Coding',
  subjective: 'Subjective',
};

const HINDI_AR_OPTIONS = [
  'अभिकथन (A) और कारण (R) दोनों सत्य हैं और कारण (R), अभिकथन (A) का सही स्पष्टीकरण है',
  'अभिकथन (A) और कारण (R) दोनों सत्य हैं लेकिन कारण (R), अभिकथन (A) का सही स्पष्टीकरण नहीं है',
  'अभिकथन (A) सत्य है लेकिन कारण (R) असत्य है',
  'अभिकथन (A) असत्य है लेकिन कारण (R) सत्य है',
];

export default function ExamScreen({ isSimulator = false }) {
  const { attemptId, assessmentId } = useParams();
  const effectiveAttemptId = attemptId || (assessmentId ? `sim-${assessmentId}` : '');
  const isSimulatorActive = Boolean(isSimulator || (effectiveAttemptId && effectiveAttemptId.startsWith('sim-')));
  const simulatorAssessmentId = isSimulatorActive ? (assessmentId || effectiveAttemptId.replace(/^sim-/, '')) : null;

  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();

  const [loading, setLoading] = useState(true);
  const [sections, setSections] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [meta, setMeta] = useState(null);
  const [answers, setAnswers] = useState({});
  const [multiAnswers, setMultiAnswers] = useState({});
  const [numericAnswers, setNumericAnswers] = useState({});
  const [visited, setVisited] = useState({});
  const [reviewed, setReviewed] = useState({});
  const [codingAnswers, setCodingAnswers] = useState({});
  const [subjectiveAnswers, setSubjectiveAnswers] = useState({});
  const [current, setCurrent] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [violations, setViolations] = useState(0);
  const [maxViolations, setMaxViolations] = useState(0);
  const [savingId, setSavingId] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [needsFullscreen, setNeedsFullscreen] = useState(false);
  const [isWindowFocused, setIsWindowFocused] = useState(true);
  const [warning, setWarning] = useState(null);
  const [warningModal, setWarningModal] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [simulatorModalOpen, setSimulatorModalOpen] = useState(false);
  const [imgZoom, setImgZoom] = useState(null);
  const [activeSection, setActiveSection] = useState(null);
  const [pdfMode, setPdfMode] = useState('hidden'); // 'split' | 'full' | 'hidden'
  const [institutionBranding, setInstitutionBranding] = useState(null);

  // Multilingual Exam Support (English / Hindi toggle)
  const [examLanguage, setExamLanguage] = useState(() => {
    try {
      return sessionStorage.getItem('cbt_exam_lang') || 'en';
    } catch (_) {
      return 'en';
    }
  });
  const [translationsCache, setTranslationsCache] = useState({});
  const [isTranslating, setIsTranslating] = useState(false);

  const finishedRef = useRef(false);
  const endsAtRef = useRef(null);
  const codingDebounce = useRef({});
  const stopRecordingRef = useRef(null);

  // Live Technical Incident Reporting state
  const [showIncidentModal, setShowIncidentModal] = useState(false);
  const [invigilatorGuidance, setInvigilatorGuidance] = useState(null);
  const [isOffline, setIsOffline] = useState(() => (typeof navigator !== 'undefined' ? !navigator.onLine : false));
  const reporterRef = useRef(null);

  // Live CBT Answer Sync & Offline Recovery state
  const [syncState, setSyncState] = useState({
    status: SYNC_STATUS.IDLE,
    pendingCount: 0,
    failedCount: 0,
    pendingQuestionIds: [],
  });
  const [submissionError, setSubmissionError] = useState(null);
  const [incidentReference, setIncidentReference] = useState(null);
  const syncManagerRef = useRef(null);
  const lastReportedSkewRef = useRef({ time: 0, skew: 0 });

  const reportSkewThrottled = (skewSeconds, serverEndsAt, clientEndsAt) => {
    const absSkew = Math.abs(skewSeconds);
    // Ignore benign device clock drift under 45 seconds (standard non-NTP clock jitter)
    if (absSkew < 45) return;
    const now = Date.now();
    const last = lastReportedSkewRef.current;
    // Throttle: Report at most once every 10 minutes unless skew worsens by > 30s
    if (!last.time || Math.abs(absSkew - Math.abs(last.skew)) > 30 || now - last.time > 10 * 60 * 1000) {
      lastReportedSkewRef.current = { time: now, skew: skewSeconds };
      try {
        reporterRef.current?.reportTimerMismatch(skewSeconds, serverEndsAt, clientEndsAt);
      } catch (_) {}
    }
  };

  useEffect(() => {
    if (!effectiveAttemptId) return;
    reporterRef.current = createIncidentReporter(effectiveAttemptId, {
      isSimulator: isSimulatorActive,
    });
    syncManagerRef.current = createAnswerSyncManager(effectiveAttemptId, {
      isSimulator: isSimulatorActive,
      onStatusChange: (statusInfo) => {
        setSyncState(statusInfo);
      },
      onIncident: (category, err, details) => {
        try {
          if (category === 'ANSWER_SAVE_FAILED') {
            reporterRef.current?.reportSaveFailure(details?.questionId, err);
          } else if (category === 'SUBMISSION_FAILED') {
            reporterRef.current?.reportSubmissionFailure(err);
          }
        } catch (_) {}
      },
      onTimerSync: ({ remainingSeconds, clockSkewSeconds, authoritativeEndsAtMs }) => {
        if (authoritativeEndsAtMs) endsAtRef.current = authoritativeEndsAtMs;
        // Smooth local countdown: only update state if server drift exceeds 2s to avoid micro-stutters
        setRemaining((current) => {
          if (!current || Math.abs(current - remainingSeconds) > 2) {
            return remainingSeconds;
          }
          return current;
        });
        reportSkewThrottled(
          clockSkewSeconds,
          new Date(authoritativeEndsAtMs).toISOString(),
          new Date().toISOString()
        );
      },
    });

    return () => {
      reporterRef.current?.destroy();
      syncManagerRef.current?.destroy();
    };
  }, [effectiveAttemptId, isSimulatorActive]);

  useEffect(() => {
    let offlineTimeout = null;
    const onOnline = () => {
      if (offlineTimeout) {
        clearTimeout(offlineTimeout);
        offlineTimeout = null;
      }
      setIsOffline(false);
      if (syncManagerRef.current?.getPendingCount() > 0) {
        syncManagerRef.current.syncPending();
      }
    };
    const onOffline = () => {
      // Debounce by 4s: Ignore momentary 1-second Wi-Fi packet drops so students are not disrupted
      if (offlineTimeout) clearTimeout(offlineTimeout);
      offlineTimeout = setTimeout(() => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setIsOffline(true);
        }
      }, 4000);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      if (offlineTimeout) clearTimeout(offlineTimeout);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Poll for invigilator guidance / incident status and check clock skew
  useEffect(() => {
    if (!effectiveAttemptId || isSimulatorActive || effectiveAttemptId.startsWith('ai-')) return;
    const checkGuidance = async () => {
      try {
        const res = await attemptService.getActiveIncidents(effectiveAttemptId);
        const activeWithMsg = (res.active_incidents || []).find((inc) => inc.last_student_message);
        if (activeWithMsg) {
          setInvigilatorGuidance(activeWithMsg.last_student_message);
        }
        if (res.server_time && endsAtRef.current) {
          syncManagerRef.current?.reconcileTimer(res.server_time, new Date(endsAtRef.current).toISOString());
          const serverNow = new Date(res.server_time).getTime();
          const clientNow = Date.now();
          const driftSeconds = (clientNow - serverNow) / 1000;
          reportSkewThrottled(driftSeconds, res.server_time, new Date(clientNow).toISOString());
        }
      } catch (_) {}
    };
    checkGuidance();
    const id = setInterval(checkGuidance, 15000);
    return () => clearInterval(id);
  }, [effectiveAttemptId, isSimulatorActive]);

  useEffect(() => {
    let cancelled = false;
    setInstitutionBranding(null);
    setLoading(true);
    (async () => {
      try {
        if (effectiveAttemptId && effectiveAttemptId.startsWith('ai-')) {
          const testId = effectiveAttemptId.replace(/^ai-/, '');
          let session = null;
          try {
            const raw = sessionStorage.getItem(`ai_test_session_${testId}`);
            if (raw) session = JSON.parse(raw);
          } catch (_) {}

          if (!session) {
            session = await aiTestService.startTest(testId);
          }

          if (cancelled) return;
          setSections([]);
          const normalizedAiQuestions = (session.questions || []).map((item) => {
            let parsedOpts = item.options;
            if (typeof parsedOpts === 'string') {
              try { parsedOpts = JSON.parse(parsedOpts); } catch (_) { parsedOpts = []; }
            }
            const optsArr = Array.isArray(parsedOpts) ? parsedOpts : [];
            return {
              ...item,
              options: optsArr,
              question_type: item.question_type || (optsArr.length > 0 ? 'mcq' : 'numerical'),
            };
          });
          setQuestions(normalizedAiQuestions);
          setMeta({
            title: session.test?.test_name || 'AI Weak Topic Improvement Test',
            duration_minutes: session.test?.duration_minutes || 45,
            max_violations: 5,
          });
          setMaxViolations(5);
          setViolations(0);
          const durationMins = session.test?.duration_minutes || 45;
          endsAtRef.current = Date.now() + durationMins * 60 * 1000;
          setRemaining(durationMins * 60);
          setLoading(false);
          return;
        }

        if (isSimulatorActive && simulatorAssessmentId) {
          let data = null;
          try {
            data = await adminService.getTestSimulator(simulatorAssessmentId);
          } catch (simErr) {
            data = await attemptService.getState(`sim-${simulatorAssessmentId}`);
          }
          if (cancelled) return;
          const inst = data.institution || data.assessment?.institution || (data.assessment?.institution_id || data.assessment?.institution_name ? {
            id: data.assessment.institution_id,
            name: data.assessment.institution_name,
            logo_url: data.assessment.institution_logo_url,
            logo_badge: data.assessment.institution_logo_badge,
          } : null);
          setInstitutionBranding(inst);
          setSections(data.sections || []);
          setQuestions(data.questions || []);
          const initialTrans = {};
          for (const question of data.questions || []) {
            if (question.translations?.hi) {
              initialTrans[`${question.id}_hi`] = question.translations.hi;
            }
          }
          if (Object.keys(initialTrans).length > 0) {
            setTranslationsCache((prev) => ({ ...prev, ...initialTrans }));
          }
          setMeta(data.assessment);
          const simMaxViolations = (data.assessment?.max_violations !== undefined && data.assessment?.max_violations !== null)
            ? Number(data.assessment.max_violations)
            : 5;
          setMaxViolations(simMaxViolations);
          setViolations(0);
          const durationMins = data.assessment?.duration_minutes || 180;
          endsAtRef.current = Date.now() + durationMins * 60 * 1000;
          setRemaining(durationMins * 60);
          setLoading(false);
          return;
        }

        const data = await attemptService.getState(effectiveAttemptId);
        if (cancelled) return;
        if (data.expired || data.attempt.status !== 'in_progress') {
          navigate(`/results/${effectiveAttemptId}`, { replace: true });
          return;
        }
        const inst = data.institution || data.assessment?.institution || (data.assessment?.institution_id || data.assessment?.institution_name ? {
          id: data.assessment.institution_id,
          name: data.assessment.institution_name,
          logo_url: data.assessment.institution_logo_url,
          logo_badge: data.assessment.institution_logo_badge,
        } : null);
        setInstitutionBranding(inst);
        setSections(data.sections || []);
        setQuestions(data.questions);
        const initialTrans = {};
        for (const question of data.questions || []) {
          if (question.translations?.hi) {
            initialTrans[`${question.id}_hi`] = question.translations.hi;
          }
        }
        if (Object.keys(initialTrans).length > 0) {
          setTranslationsCache((prev) => ({ ...prev, ...initialTrans }));
        }
        setMeta(data.assessment);
        const candMaxViolations = (data.assessment?.max_violations !== undefined && data.assessment?.max_violations !== null)
          ? Number(data.assessment.max_violations)
          : 5;
        setMaxViolations(candMaxViolations);
        setViolations(data.attempt.violation_count || 0);
        const mcq = {};
        const multi = {};
        const num = {};
        const rev = {};
        const vis = {};
        for (const a of data.answers) {
          const targetQ = (data.questions || []).find((item) => item.id === a.question_id);
          const isMulti = isMultiSelectQuestion(targetQ);
          const indices = a.selected_indices;
          const parsedIndices = indices ? (Array.isArray(indices) ? indices : JSON.parse(indices || '[]')) : [];
          if (isMulti) {
            if (parsedIndices.length > 0) {
              multi[a.question_id] = parsedIndices;
            } else if (a.selected_index != null) {
              multi[a.question_id] = [a.selected_index];
            }
          } else {
            if (parsedIndices.length > 0) {
              multi[a.question_id] = parsedIndices;
            } else if (a.selected_index != null) {
              mcq[a.question_id] = a.selected_index;
            }
          }
          if (a.numeric_answer != null) {
            num[a.question_id] = a.numeric_answer;
          }
          if (a.marked_for_review) rev[a.question_id] = true;
          vis[a.question_id] = true;
        }
        for (const a of data.coding_answers || []) vis[a.question_id] = true;
        for (const a of data.subjective_answers || []) vis[a.question_id] = true;
        const code = {};
        for (const a of data.coding_answers || []) code[a.question_id] = { code: a.source_code, lang: a.language };
        const subj = {};
        for (const a of data.subjective_answers || []) subj[a.question_id] = a.answer_text;

        // Hydrate and prioritize any offline stored answers from localStorage (crash/refresh recovery)
        if (syncManagerRef.current) {
          const offline = syncManagerRef.current.getStoredAnswersMap();
          Object.assign(mcq, offline.mcq);
          Object.assign(multi, offline.multi);
          Object.assign(num, offline.numeric);
          Object.assign(code, offline.coding);
          Object.assign(subj, offline.subjective);
          Object.assign(rev, offline.reviewed);
          for (const clearedId of Object.keys(offline.cleared)) {
            delete mcq[clearedId];
            delete multi[clearedId];
            delete num[clearedId];
            delete code[clearedId];
            delete subj[clearedId];
            delete rev[clearedId];
          }
          for (const qid of Object.keys({ ...offline.mcq, ...offline.multi, ...offline.numeric, ...offline.coding, ...offline.subjective })) {
            vis[qid] = true;
          }
        }

        setAnswers(mcq);
        setMultiAnswers(multi);
        setNumericAnswers(num);
        setReviewed(rev);
        setVisited(vis);
        setCodingAnswers(code);
        setSubjectiveAnswers(subj);

        endsAtRef.current = new Date(data.attempt.ends_at).getTime();
        if (syncManagerRef.current && data.server_time) {
          const syncedRemaining = syncManagerRef.current.reconcileTimer(data.server_time, data.attempt.ends_at);
          if (typeof syncedRemaining === 'number') {
            setRemaining(syncedRemaining);
          }
        } else {
          setRemaining(Math.max(0, Math.round((endsAtRef.current - Date.now()) / 1000)));
        }

        // Flush any pending offline answers
        if (syncManagerRef.current?.getPendingCount() > 0) {
          syncManagerRef.current.syncPending();
        }
        setLoading(false);
        try {
          await requestFullscreen();
        } catch (_) {
          // Non-blocking: If browser/OS denies fullscreen (e.g. iOS Safari / school restriction), continue in standard mode
        }
      } catch (err) {
        if (cancelled) return;
        reporterRef.current?.reportQuestionLoadFailure(null, err);
        reporterRef.current?.reportResumeFailure(err);
        toast.error(err.message || 'Could not load assessment');
        navigate('/assessments', { replace: true });
      }
    })();
    return () => { cancelled = true; };
  }, [effectiveAttemptId, isSimulatorActive, simulatorAssessmentId, navigate, toast]);

  const finishExam = useCallback(async (reason) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setIsSubmitting(true);
    setWarning(null);
    setNeedsFullscreen(false);
    setIsWindowFocused(true);
    setSubmissionError(null);

    if (isSimulatorActive) {
      finishedRef.current = false;
      setIsSubmitting(false);
      setSimulatorModalOpen(true);
      return;
    }

    if (effectiveAttemptId && effectiveAttemptId.startsWith('ai-')) {
      const testId = effectiveAttemptId.replace(/^ai-/, '');
      const answersList = (questions || []).map((q) => {
        const qId = q.id || q.question_id;
        return {
          questionId: qId,
          selectedOption: answers[qId] !== undefined ? answers[qId] : null,
        };
      });
      try {
        const submitRes = await aiTestService.submitTest(testId, answersList, user?.id);
        sessionStorage.setItem(`ai_test_result_${testId}`, JSON.stringify(submitRes));
      } catch (err) {
        console.warn('AI Test Submission error:', err);
      }
      try { await exitFullscreen(); } catch (_) {}
      navigate(`/results/${effectiveAttemptId}`, { replace: true });
      return;
    }

    try {
      if (stopRecordingRef.current) {
        await stopRecordingRef.current({ status: 'completed', reason: reason || 'Exam submitted' });
      }
    } catch (_) { /* ignore recorder stop errors */ }

    // Use syncManager to flush pending answers and submit safely with retry capability
    const outcome = syncManagerRef.current
      ? await syncManagerRef.current.submitExamSafely(reason)
      : await attemptService.submit(effectiveAttemptId, reason).then((r) => ({ success: true, result: r })).catch((e) => ({ success: false, error: e }));

    if (!outcome.success) {
      finishedRef.current = false;
      setIsSubmitting(false);
      setSubmissionError(outcome.error?.message || 'Submission failed due to a network connection error.');
      const ref = `INC-${Date.now().toString(36).toUpperCase()}`;
      setIncidentReference(ref);
      try {
        reporterRef.current?.reportSubmissionFailure(outcome.error);
      } catch (_) {}
      return;
    }

    try {
      await exitFullscreen();
    } catch { /* ignore fullscreen error */ }
    navigate(`/results/${effectiveAttemptId}`, { replace: true });
  }, [effectiveAttemptId, isSimulatorActive, navigate, questions, answers, user]);

  useEffect(() => {
    if (loading || isSubmitting || !endsAtRef.current) return undefined;
    const id = setInterval(() => {
      if (!endsAtRef.current || endsAtRef.current <= 0) return;
      const authoritativeSecs = syncManagerRef.current?.getAuthoritativeRemainingSeconds?.();
      const secs = authoritativeSecs != null
        ? authoritativeSecs
        : Math.round((endsAtRef.current - Date.now()) / 1000);

      if (secs <= 0 && endsAtRef.current > 0) {
        clearInterval(id);
        toast.info('Time is up — submitting your assessment.');
        finishExam('timeout');
      } else if (secs > 0) {
        setRemaining(secs);
      }
    }, 1000);
    return () => clearInterval(id);
  }, [loading, isSubmitting, finishExam, toast]);

  const handleViolation = useCallback(async (type) => {
    if (finishedRef.current || isSubmitting || isSimulatorActive) return;
    if (type === 'fullscreen_exit') setNeedsFullscreen(true);
    setWarning({ type });
    try {
      const res = await attemptService.logViolation(effectiveAttemptId, type);
      const newCount = typeof res?.violation_count === 'number' ? res.violation_count : null;
      if (newCount !== null) setViolations(newCount);
      const limit = typeof res?.max_violations === 'number' ? res.max_violations : maxViolations;
      if (res?.autoSubmitted || (limit > 0 && newCount !== null && newCount >= limit)) {
        setWarningModal(null);
        toast.error('Maximum warning limit reached. Submitting examination.');
        finishExam('violation_limit');
      } else if (!res?.deduplicated) {
        setWarningModal({
          type,
          count: newCount ?? violations + 1,
          limit,
        });
      }
    } catch { /* ignore */ }
  }, [effectiveAttemptId, finishExam, isSimulatorActive, isSubmitting, maxViolations, toast]);

  useProctoring({
    active: !loading && !finishedRef.current && !isSubmitting && !isSimulatorActive,
    onViolation: handleViolation,
    onFocusChange: setIsWindowFocused,
  });

  const [showRecordingModal, setShowRecordingModal] = useState(false);

  const {
    status: recordingStatus,
    errorMessage: recorderError,
    isRecording,
    hasRecording,
    elapsedSeconds: recordingElapsed,
    startRecording,
    stopRecording,
    downloadRecording,
  } = useScreenRecorder({
    attemptId: effectiveAttemptId,
    enabled: Boolean(effectiveAttemptId && !effectiveAttemptId.startsWith('ai-') && !isSimulatorActive),
  });

  stopRecordingRef.current = stopRecording;

  useEffect(() => {
    if (!warning) return undefined;
    const id = setTimeout(() => setWarning(null), 3500);
    return () => clearTimeout(id);
  }, [warning]);

  useEffect(() => {
    // Enforce crisp white NTA CBT exam theme
    const wasDark = document.documentElement.classList.contains('dark');
    document.documentElement.classList.remove('dark');
    return () => {
      if (wasDark) document.documentElement.classList.add('dark');
    };
  }, []);

  const activeQuestions = useMemo(() => {
    if (Array.isArray(questions) && questions.length > 0) {
      const BOTANY_REGEX = /plant|botan|algae|riccia|bryophyte|pteridophyte|selaginella|salvinia|gymnosperm|angiosperm|homosporous|flower|stomata|guard cell|leaf|leaves|mesophyll|cambium|vascular bundle|stem|root|seed|fruit|placentation|ovary|ovule|carpel|gynoecium|calyx|corolla|perianth|inflorescence|petiole|cotyledon|endosperm|radicle|plumule|berry|drupe|cymose|racemose|stamen|anther|pollen|xylem|phloem|meristem|parenchyma|collenchyma|sclerenchyma|dicot|monocot|morphology|androecium|mustard|vexillary|aestivation|solanaceae|potato|cereal|china rose|family|apocarpous|biological classification|archaebacteria|eubacteria|fungus|fungi|deuteromycetes|virus|viroid|prion|lichen|dinoflagellate|protist|living world|taxonomic|taxonomy|binomial|chloroplast|cell wall|photosynthesis/i;

      const getCanonicalSubj = (q) => {
        const raw = String(q.subject || q.bank_category || (q.section_id && sectionMap.get(q.section_id)?.name) || '').toLowerCase().trim();
        if (raw.includes('phys')) return 'Physics';
        if (raw.includes('chem')) return 'Chemistry';
        if (raw.includes('botan')) return 'Botany';
        if (raw.includes('zool')) return 'Zoology';
        if (raw.includes('math')) return 'Mathematics';
        if (raw.includes('bio')) {
          const text = `${q.topic || ''} ${q.chapter || ''} ${q.question_text || ''}`;
          return BOTANY_REGEX.test(text) ? 'Botany' : 'Zoology';
        }
        return null;
      };

      const physics = [];
      const chemistry = [];
      const botany = [];
      const zoology = [];
      const mathematics = [];
      const other = [];

      questions.forEach((q) => {
        const s = getCanonicalSubj(q);
        if (s === 'Physics') physics.push({ ...q, subject: 'Physics' });
        else if (s === 'Chemistry') chemistry.push({ ...q, subject: 'Chemistry' });
        else if (s === 'Botany') botany.push({ ...q, subject: 'Botany' });
        else if (s === 'Zoology') zoology.push({ ...q, subject: 'Zoology' });
        else if (s === 'Mathematics') mathematics.push({ ...q, subject: 'Mathematics' });
        else other.push(q);
      });

      const hasCanonicalSubj =
        physics.length > 0 ||
        chemistry.length > 0 ||
        botany.length > 0 ||
        zoology.length > 0 ||
        mathematics.length > 0;

      if (hasCanonicalSubj) {
        // Enforce strict NEET canonical sequence:
        // 1. Physics, 2. Chemistry, 3. Botany, 4. Zoology, 5. Mathematics, 6. Other
        const secPhy = sections.find((s) => String(s.name || '').toLowerCase().includes('phys'))?.id;
        const secChem = sections.find((s) => String(s.name || '').toLowerCase().includes('chem'))?.id;
        const secBot = sections.find((s) => String(s.name || '').toLowerCase().includes('botan'))?.id;
        const secZoo = sections.find((s) => String(s.name || '').toLowerCase().includes('zool'))?.id;
        const secMath = sections.find((s) => String(s.name || '').toLowerCase().includes('math'))?.id;

        const hasMath = mathematics.length > 0;
        const ordered = hasMath
          ? [
              ...physics.map((q) => ({ ...q, section_id: secPhy || q.section_id })),
              ...chemistry.map((q) => ({ ...q, section_id: secChem || q.section_id })),
              ...mathematics.map((q) => ({ ...q, section_id: secMath || q.section_id })),
              ...botany.map((q) => ({ ...q, section_id: secBot || q.section_id })),
              ...zoology.map((q) => ({ ...q, section_id: secZoo || q.section_id })),
              ...other,
            ]
          : [
              ...physics.map((q) => ({ ...q, section_id: secPhy || q.section_id })),
              ...chemistry.map((q) => ({ ...q, section_id: secChem || q.section_id })),
              ...botany.map((q) => ({ ...q, section_id: secBot || q.section_id })),
              ...zoology.map((q) => ({ ...q, section_id: secZoo || q.section_id })),
              ...mathematics.map((q) => ({ ...q, section_id: secMath || q.section_id })),
              ...other,
            ];

        return ordered.map((q, idx) => ({
          ...q,
          position: idx + 1,
        }));
      }

      return questions.map((q, idx) => ({
        ...q,
        position: q.position || idx + 1,
      }));
    }
    const pdfUrl = meta?.question_paper_url || meta?.solution_pdf_url;
    if (pdfUrl || (meta?.id && !questions?.length)) {
      const sampleQuestions = [
        {
          q: "Which component of gastric juice inactivates salivary amylase and kills ingested micro-organisms in the stomach?",
          opts: ["(A) Pepsinogen", "(B) Hydrochloric Acid (HCl)", "(C) Mucus & Bicarbonates", "(D) Intrinsic Factor"]
        },
        {
          q: "Partial pressure of oxygen (pO2) in alveolar air of lungs compared to deoxygenated blood in pulmonary artery is:",
          opts: ["(A) Equal (104 mmHg vs 104 mmHg)", "(B) Higher (104 mmHg vs 40 mmHg)", "(C) Lower (40 mmHg vs 104 mmHg)", "(D) Variable depending on ambient temperature"]
        },
        {
          q: "Which wave component on a standard Electrocardiogram (ECG) represents depolarization of the ventricles?",
          opts: ["(A) P-wave", "(B) QRS complex", "(C) T-wave", "(D) PR interval"]
        },
        {
          q: "Juxtaglomerular apparatus (JGA) releases which hormone in response to a fall in Glomerular Filtration Rate (GFR)?",
          opts: ["(A) Renin", "(B) Erythropoietin", "(C) Atrial Natriuretic Factor (ANF)", "(D) Aldosterone"]
        },
        {
          q: "The functional unit of skeletal muscle contraction bounded between two successive Z-lines is termed:",
          opts: ["(A) Sarcolemma", "(B) Sarcomere", "(C) Sarcoplasmic Reticulum", "(D) Myofibril"]
        }
      ];
      return Array.from({ length: 20 }, (_, i) => {
        const item = sampleQuestions[i % sampleQuestions.length];
        return {
          id: i + 1,
          question_text: `Q${i + 1}. ${item.q}`,
          question_type: 'mcq',
          options: item.opts,
          marks: 4,
          position: i + 1,
          bank_category: 'Biology'
        };
      });
    }
    return [];
  }, [questions, meta]);

  useEffect(() => {
    if (!loading && activeQuestions[current]) {
      const q = activeQuestions[current];
      setVisited((v) => ({ ...v, [q.id]: true }));
      if (q.section_id) {
        setActiveSection(q.section_id);
      }
    }
  }, [current, loading, activeQuestions]);

  const qAnswered = useCallback(
    (item) => isQuestionAnswered(item, answers, multiAnswers, codingAnswers, subjectiveAnswers, numericAnswers),
    [answers, multiAnswers, codingAnswers, subjectiveAnswers, numericAnswers],
  );

  const getQStatus = (item) => getQuestionStatus(item, visited, reviewed, qAnswered(item));

  const toggleReview = async (mark = true) => {
    const qid = activeQuestions[current]?.id || (current + 1);
    const next = mark ? true : !reviewed[qid];
    setReviewed((r) => ({ ...r, [qid]: next }));
    if (isSimulatorActive) return;
    try {
      if (syncManagerRef.current) {
        await syncManagerRef.current.recordAnswer('review', qid, { marked_for_review: next });
      } else {
        await attemptService.markReview(attemptId, qid, next);
      }
    } catch { /* ignore */ }
  };

  const clearResponse = async () => {
    const qid = activeQuestions[current]?.id || (current + 1);
    setAnswers((a) => { const n = { ...a }; delete n[qid]; return n; });
    setMultiAnswers((a) => { const n = { ...a }; delete n[qid]; return n; });
    setNumericAnswers((a) => { const n = { ...a }; delete n[qid]; return n; });
    setReviewed((r) => { const n = { ...r }; delete n[qid]; return n; });
    if (isSimulatorActive) {
      toast.info('Response cleared (Simulator)');
      return;
    }
    try {
      if (syncManagerRef.current) {
        await syncManagerRef.current.recordAnswer('clear', qid, {});
      } else {
        await attemptService.clearAnswer(attemptId, qid);
      }
      toast.info('Response cleared');
    } catch { toast.error('Could not clear'); }
  };

  const goNext = () => {
    if (current < activeQuestions.length - 1) setCurrent((c) => c + 1);
    else setConfirmOpen(true);
  };

  const saveAndNext = async () => {
    goNext();
  };

  const saveAndMarkReview = async () => {
    await toggleReview(true);
    goNext();
  };

  const markForReviewAndNext = async () => {
    await toggleReview(true);
    goNext();
  };

  const selectAnswer = async (questionId, index) => {
    setAnswers((prev) => ({ ...prev, [questionId]: index }));
    setVisited((prev) => ({ ...prev, [questionId]: true }));
    if (isSimulatorActive) return;
    setSavingId(questionId);
    try {
      if (syncManagerRef.current) {
        await syncManagerRef.current.recordAnswer('mcq', questionId, { selected_index: index });
      } else {
        await attemptService.saveAnswer(attemptId, questionId, index);
      }
    } catch (err) {
      const msg = err.response?.data?.message || err.message || '';
      if ((err.status === 409 || err.response?.status === 409) && /time has expired/i.test(msg)) {
        finishExam('timeout');
      } else {
        console.warn('[CBT] Handled non-fatal answer save error:', err);
      }
    } finally { setSavingId(null); }
  };

  const saveNumericAnswer = (questionId, val) => {
    setNumericAnswers((prev) => ({ ...prev, [questionId]: val }));
    setVisited((prev) => ({ ...prev, [questionId]: true }));
    if (isSimulatorActive) return;
    clearTimeout(codingDebounce.current[`num-${questionId}`]);
    codingDebounce.current[`num-${questionId}`] = setTimeout(async () => {
      setSavingId(questionId);
      try {
        const numVal = val != null && val !== '' ? Number(val) : null;
        if (syncManagerRef.current) {
          await syncManagerRef.current.recordAnswer('numeric', questionId, { numeric_answer: numVal });
        } else {
          await attemptService.saveAnswer(attemptId, questionId, { numeric_answer: numVal });
        }
      } catch (err) {
        const msg = err.response?.data?.message || err.message || '';
        if ((err.status === 409 || err.response?.status === 409) && /time has expired/i.test(msg)) {
          finishExam('timeout');
        } else {
          console.warn('[CBT] Handled non-fatal answer save error:', err);
        }
      } finally { setSavingId(null); }
    }, 400);
  };

  const toggleMulti = async (questionId, index) => {
    const cur = multiAnswers[questionId] || [];
    const isAdding = !cur.includes(index);

    const next = isAdding ? [...cur, index].sort((a, b) => a - b) : cur.filter((i) => i !== index);
    setMultiAnswers((prev) => ({ ...prev, [questionId]: next }));
    setVisited((prev) => ({ ...prev, [questionId]: true }));
    if (isSimulatorActive) return;
    setSavingId(questionId);
    try {
      if (syncManagerRef.current) {
        await syncManagerRef.current.recordAnswer('multi', questionId, { selected_indices: next });
      } else {
        await attemptService.saveAnswer(attemptId, questionId, undefined, next);
      }
    } catch (err) {
      const msg = err.response?.data?.message || err.message || '';
      if ((err.status === 409 || err.response?.status === 409) && /time has expired/i.test(msg)) {
        finishExam('timeout');
      } else {
        console.warn('[CBT] Handled non-fatal answer save error:', err);
      }
    } finally { setSavingId(null); }
  };

  const saveCoding = (questionId, sourceCode, language) => {
    setCodingAnswers((prev) => ({ ...prev, [questionId]: { code: sourceCode, lang: language } }));
    setVisited((prev) => ({ ...prev, [questionId]: true }));
    if (isSimulatorActive) return;
    clearTimeout(codingDebounce.current[questionId]);
    codingDebounce.current[questionId] = setTimeout(async () => {
      setSavingId(questionId);
      try {
        if (syncManagerRef.current) {
          await syncManagerRef.current.recordAnswer('coding', questionId, { source_code: sourceCode, language });
        } else {
          await attemptService.saveCoding(attemptId, questionId, sourceCode, language);
        }
      } catch (err) {
        const msg = err.response?.data?.message || err.message || '';
        if ((err.status === 409 || err.response?.status === 409) && /time has expired/i.test(msg)) {
          finishExam('timeout');
        } else {
          console.warn('[CBT] Handled non-fatal answer save error:', err);
        }
      } finally { setSavingId(null); }
    }, 800);
  };

  const saveSubjective = (questionId, text) => {
    setSubjectiveAnswers((prev) => ({ ...prev, [questionId]: text }));
    setVisited((prev) => ({ ...prev, [questionId]: true }));
    if (isSimulatorActive) return;
    clearTimeout(codingDebounce.current[`s-${questionId}`]);
    codingDebounce.current[`s-${questionId}`] = setTimeout(async () => {
      setSavingId(questionId);
      try {
        if (syncManagerRef.current) {
          await syncManagerRef.current.recordAnswer('subjective', questionId, { answer_text: text });
        } else {
          await attemptService.saveSubjective(attemptId, questionId, text);
        }
      } catch (err) {
        const msg = err.response?.data?.message || err.message || '';
        if ((err.status === 409 || err.response?.status === 409) && /time has expired/i.test(msg)) {
          finishExam('timeout');
        } else {
          console.warn('[CBT] Handled non-fatal answer save error:', err);
        }
      } finally { setSavingId(null); }
    }, 800);
  };

  const sectionMap = useMemo(() => {
    const m = new Map();
    for (const s of sections) m.set(s.id, s);
    return m;
  }, [sections]);

  const getSubjectIcon = (name = '') => {
    const n = name.toLowerCase();
    if (n.includes('physic')) return '⚛️';
    if (n.includes('chem')) return '🧪';
    if (n.includes('math')) return '📐';
    if (n.includes('botan')) return '🌿';
    if (n.includes('zool')) return '🦁';
    if (n.includes('bio')) return '🧬';
    return '🧠';
  };

  const isNeetExam = useMemo(() => {
    if (meta?.is_neet) return true;
    const title = String(meta?.title || '').toUpperCase();
    const type = String(meta?.test_type || '').toUpperCase();
    if (title.includes('NEET') || type.includes('NEET') || activeQuestions.length === 180) return true;
    return false;
  }, [meta, activeQuestions]);

  const getSubjectCanonical = (raw = '') => {
    const s = String(raw || '').toLowerCase().trim();
    if (s.includes('physic')) return 'Physics';
    if (s.includes('chem')) return 'Chemistry';
    if (s.includes('botan')) return 'Botany';
    if (s.includes('zool')) return 'Zoology';
    if (s.includes('bio')) return 'Biology';
    if (s.includes('math')) return 'Mathematics';
    return raw ? raw.trim() : 'General';
  };

  // Pre-calculate Biology split if activeQuestions has generic Biology questions
  const biologySplitMap = useMemo(() => {
    if (!isNeetExam) return new Map();
    const bioIndices = [];
    activeQuestions.forEach((q, idx) => {
      const explicit = (q.subject || q.bank_category || (q.section_id && sectionMap.get(q.section_id)?.name) || '').toLowerCase().trim();
      const pos = Number(q.position || idx + 1);
      if (explicit.includes('bio') && !explicit.includes('botan') && !explicit.includes('zool')) {
        bioIndices.push({ idx, pos });
      }
    });

    const m = new Map();
    if (bioIndices.length > 0) {
      const half = Math.ceil(bioIndices.length / 2);
      bioIndices.forEach((item, k) => {
        m.set(item.idx, k < half ? 'Botany' : 'Zoology');
      });
    }
    return m;
  }, [activeQuestions, isNeetExam, sectionMap]);

  const getQuestionSubject = useCallback((item, idx = 0) => {
    if (!item) return 'General';
    const explicit = item.subject || item.bank_category || (item.section_id && sectionMap.get(item.section_id)?.name);

    if (explicit && !['general', 'technical mcq', ''].includes(explicit.toLowerCase())) {
      const canonical = getSubjectCanonical(explicit);
      if (canonical === 'Botany') return 'Botany';
      if (canonical === 'Zoology') return 'Zoology';
      if (canonical === 'Physics') return 'Physics';
      if (canonical === 'Chemistry') return 'Chemistry';
      if (canonical === 'Biology') {
        if (biologySplitMap.has(idx)) {
          return biologySplitMap.get(idx);
        }
        if (isNeetExam) {
          const pos = Number(item.position || idx + 1);
          return pos <= 135 ? 'Botany' : 'Zoology';
        }
      }
      return canonical;
    }

    // Sequential NEET mapping (180 questions: 45 per subject) if no explicit subject
    if (isNeetExam || activeQuestions.length === 180) {
      const pos = Number(item.position || idx + 1);
      if (pos >= 1 && pos <= 45) return 'Physics';
      if (pos >= 46 && pos <= 90) return 'Chemistry';
      if (pos >= 91 && pos <= 135) return 'Botany';
      if (pos >= 136 && pos <= 180) return 'Zoology';
    }

    return explicit ? getSubjectCanonical(explicit) : 'General';
  }, [sectionMap, activeQuestions.length, isNeetExam, biologySplitMap]);

  // Compute subject-based sections dynamically from activeQuestions
  const effectiveSections = useMemo(() => {
    const hasMath = activeQuestions.some((q) => {
      const s = String(q.subject || q.bank_category || '').toLowerCase();
      return s.includes('math');
    });
    const canonicalOrder = hasMath
      ? ['Physics', 'Chemistry', 'Mathematics', 'Botany', 'Zoology', 'Biology']
      : ['Physics', 'Chemistry', 'Botany', 'Zoology', 'Mathematics', 'Biology'];
    const subjectCountMap = new Map();
    const firstIndexMap = new Map();

    activeQuestions.forEach((q, idx) => {
      const subj = getQuestionSubject(q, idx);
      subjectCountMap.set(subj, (subjectCountMap.get(subj) || 0) + 1);
      if (!firstIndexMap.has(subj)) {
        firstIndexMap.set(subj, idx);
      }
    });

    // Only include subjects that actually have questions (> 0)
    const existingSubjects = Array.from(subjectCountMap.keys()).filter(
      (subj) => (subjectCountMap.get(subj) || 0) > 0
    );

    existingSubjects.sort((a, b) => {
      const idxA = canonicalOrder.indexOf(a);
      const idxB = canonicalOrder.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return (firstIndexMap.get(a) ?? 0) - (firstIndexMap.get(b) ?? 0);
    });

    if (existingSubjects.length > 0) {
      const neetSectionLabels = {
        Physics: { prefix: 'Section-A', label: 'Section-A: Physics' },
        Chemistry: { prefix: 'Section-B', label: 'Section-B: Chemistry' },
        Botany: { prefix: 'Section-C', label: 'Section-C: Botany' },
        Zoology: { prefix: 'Section-D', label: 'Section-D: Zoology' },
      };

      return existingSubjects.map((subj) => {
        const neetMeta = isNeetExam ? neetSectionLabels[subj] : null;
        const displayName = neetMeta ? neetMeta.label : subj;
        return {
          id: `subj-${subj}`,
          name: subj,
          subject: subj,
          displayName,
          sectionTag: neetMeta ? neetMeta.prefix : null,
          icon: getSubjectIcon(subj),
          startIndex: firstIndexMap.get(subj) ?? 0,
          count: subjectCountMap.get(subj) || 0,
        };
      });
    }

    if (sections && sections.length > 0) {
      return sections.map((s) => ({
        id: s.id,
        name: s.name,
        displayName: s.name,
        sectionId: s.id,
        icon: getSubjectIcon(s.name),
      }));
    }

    return [{ id: 'sec-all', name: 'All Questions', displayName: 'All Questions', icon: '📚' }];
  }, [activeQuestions, sections, getQuestionSubject, isNeetExam]);

  const getSecQuestions = useCallback(
    (secItem) => {
      return activeQuestions
        .map((item, idx) => ({ item, idx }))
        .filter(({ item, idx }) => {
          if (secItem.sectionId && item.section_id === secItem.sectionId) {
            return true;
          }
          const itemSubj = getQuestionSubject(item, idx);
          const targetSubj = secItem.subject || secItem.name || '';
          if (itemSubj.toLowerCase() === targetSubj.toLowerCase()) return true;
          if (secItem.displayName && secItem.displayName.toLowerCase().includes(itemSubj.toLowerCase())) return true;
          return false;
        });
    },
    [activeQuestions, getQuestionSubject]
  );

  const answeredCount = useMemo(
    () => activeQuestions.filter((item) => qAnswered(item)).length,
    [activeQuestions, qAnswered],
  );

  const unattemptedCount = activeQuestions.length - answeredCount;

  const jumpToSection = (secItem) => {
    setActiveSection(secItem.id);
    const secQs = getSecQuestions(secItem);
    if (secQs.length > 0) {
      setCurrent(secQs[0].idx);
    }
  };

  const rollNo = user?.roll_number || user?.enrollmentId || user?.student_id || String(user?.id || '0').padStart(6, '0');

  const q = activeQuestions[current] || {
    id: current + 1,
    question_text: `Question ${current + 1}: Select the correct option.`,
    question_type: 'mcq',
    options: ['(A) Option 1', '(B) Option 2', '(C) Option 3', '(D) Option 4'],
    marks: 4,
    bank_category: 'General'
  };
  const qCategory = getQuestionSubject(q, current);

  const fetchTranslation = useCallback(async (questionObj, targetLang = 'hi') => {
    if (!questionObj) return null;
    const qId = questionObj.id || questionObj.question_id;
    const cacheKey = `${qId || current}_${targetLang}`;

    if (translationsCache[cacheKey]) {
      return translationsCache[cacheKey];
    }

    if (questionObj.translations?.[targetLang]) {
      const cached = questionObj.translations[targetLang];
      setTranslationsCache((prev) => ({ ...prev, [cacheKey]: cached }));
      return cached;
    }

    try {
      setIsTranslating(true);
      const res = await attemptService.translateQuestion({
        question_id: qId,
        question_text: questionObj.question_text,
        assertion_text: questionObj.assertion_text,
        reason_text: questionObj.reason_text,
        options: questionObj.options,
        target_lang: targetLang,
      });

      const transData = {
        question_text: res.question_text || questionObj.question_text,
        assertion_text: res.assertion_text || questionObj.assertion_text,
        reason_text: res.reason_text || questionObj.reason_text,
        options: res.options || questionObj.options,
      };

      setTranslationsCache((prev) => ({ ...prev, [cacheKey]: transData }));
      return transData;
    } catch (err) {
      console.warn('[ExamScreen] Translation error:', err);
      return null;
    } finally {
      setIsTranslating(false);
    }
  }, [current, translationsCache]);

  const handleLanguageChange = (newLang) => {
    setExamLanguage(newLang);
    try {
      sessionStorage.setItem('cbt_exam_lang', newLang);
    } catch (_) {}
  };

  useEffect(() => {
    if (examLanguage === 'hi' && q) {
      const key = `${q.id || current}_hi`;
      if (!translationsCache[key] && !q.translations?.hi) {
        fetchTranslation(q, 'hi');
      }

      // Prefetch upcoming 3 questions for zero-latency next navigation
      for (let offset = 1; offset <= 3; offset++) {
        const nextQ = activeQuestions[current + offset];
        if (nextQ) {
          const nextKey = `${nextQ.id || (current + offset)}_hi`;
          if (!translationsCache[nextKey] && !nextQ.translations?.hi) {
            fetchTranslation(nextQ, 'hi');
          }
        }
      }
    }
  }, [examLanguage, current, q, activeQuestions, fetchTranslation, translationsCache]);

  const currentTranslation = examLanguage === 'hi'
    ? (translationsCache[`${q.id || current}_hi`] || q.translations?.hi || null)
    : null;

  const displayQuestionText = currentTranslation?.question_text || q.question_text;
  const formattedDisplayQuestionText = useMemo(() => {
    let text = displayQuestionText || '';
    if (typeof text === 'object' && text !== null) text = text.text || '';
    return text.replace(/^Q\s*\d+[\.\:\s\-]+/i, '').trim();
  }, [displayQuestionText]);
  const displayAssertionText = currentTranslation?.assertion_text || q.assertion_text;
  const displayReasonText = currentTranslation?.reason_text || q.reason_text;
  const displayOptions = currentTranslation?.options || q.options || [];

  const currentSubjectInfo = useMemo(() => {
    const sec = effectiveSections.find((s) => (s.subject || s.name || '').toLowerCase() === qCategory.toLowerCase() || (s.displayName && s.displayName.toLowerCase().includes(qCategory.toLowerCase())));
    if (!sec) return null;
    const secQs = getSecQuestions(sec);
    const qIdx = secQs.findIndex(({ idx }) => idx === current);
    if (qIdx === -1) return null;
    return {
      subjectQNum: qIdx + 1,
      subjectTotal: secQs.length,
      sectionDisplayName: sec.displayName || sec.name,
      sectionTag: sec.sectionTag || (isNeetExam ? (qCategory === 'Physics' ? 'Section-A' : qCategory === 'Chemistry' ? 'Section-B' : qCategory === 'Botany' ? 'Section-C' : qCategory === 'Zoology' ? 'Section-D' : null) : null),
    };
  }, [effectiveSections, qCategory, getSecQuestions, current, isNeetExam]);

  const activeSecItem = effectiveSections.find((s) => s.id === activeSection);
  const pdfUrl = meta?.question_paper_url || meta?.solution_pdf_url;
  const hasPdf = Boolean(pdfUrl);

  if (loading) {
    return (
      <div className="exam-surface flex min-h-screen flex-col">
        <div className="nta-bar px-4 py-3">
          <Skeleton className="h-5 w-48 bg-white/20" />
        </div>
        <div className="flex flex-1">
          <div className="flex-1 p-6">
            <Skeleton className="h-6 w-32" />
            <Skeleton className="mt-6 h-4 w-full" />
            <div className="mt-8 space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          </div>
          <div className="hidden w-56 border-l border-slate-300 p-4 lg:block">
            <div className="grid grid-cols-5 gap-1.5">
              {Array.from({ length: 25 }).map((_, i) => (
                <Skeleton key={i} className="h-8 w-full" />
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="exam-surface flex min-h-screen flex-col select-none bg-white text-slate-900">
      {/* Simulator Mode Admin Banner */}
      {isSimulatorActive && (
        <div className="sticky top-0 z-40 bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 px-3 py-1.5 text-white shadow-md flex items-center justify-between flex-wrap gap-2 text-xs">
          <div className="flex items-center gap-2 font-medium">
            <span className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white text-amber-800 font-extrabold text-[11px] shadow-xs tracking-wide uppercase">
              <Eye className="w-3.5 h-3.5" />
              Simulator Mode
            </span>
            <span className="hidden sm:inline text-amber-100">
              Verifying live test from student perspective (proctoring & server saves disabled)
            </span>
          </div>
          <div className="flex items-center gap-2">
            {simulatorAssessmentId && (
              <button
                type="button"
                onClick={() => navigate(`/admin/assessments/${simulatorAssessmentId}/edit`)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-black/20 hover:bg-black/30 text-white font-semibold transition cursor-pointer text-[11px]"
              >
                <Edit className="w-3 h-3" />
                Edit in Admin
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('/admin/assessments')}
              className="inline-flex items-center gap-1 px-3 py-1 rounded bg-white text-slate-900 font-bold hover:bg-amber-50 transition cursor-pointer shadow-xs text-[11px]"
            >
              <ArrowLeft className="w-3 h-3" />
              Exit Simulator
            </button>
          </div>
        </div>
      )}

      <header className="nta-bar sticky top-0 z-30 shadow-xs">
        <div className="flex items-center justify-between gap-3 px-3 py-1.5 sm:px-4 sm:py-2 min-h-[50px] max-w-full overflow-hidden">
          {/* Left: Assessment Title & Candidate info */}
          <div className="flex items-center gap-2.5 min-w-0 flex-1 max-w-[35%]">
            <div className="min-w-0 truncate">
              <p className="truncate text-xs sm:text-sm font-bold leading-tight text-white">{meta?.title}</p>
              <p className="truncate text-[11px] sm:text-xs text-blue-100 leading-tight">
                {user?.name} · Roll No: {rollNo}
                {qCategory ? ` · Subject: ${qCategory}` : ''}
              </p>
            </div>
          </div>

          {/* Middle: Institute Logo */}
          <div className="flex items-center justify-center shrink-0 px-2 sm:px-4">
            <AssessmentBranding variant="cbt" customInstitution={institutionBranding || meta?.institution} />
          </div>

          {/* Right: Action Controls (Language switch handled at question area) */}
          <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0">

            {maxViolations > 0 && (
              <span className="hidden rounded border border-white/30 px-2 py-1 text-[10px] font-semibold md:inline whitespace-nowrap shrink-0">
                Warnings {violations}/{maxViolations}
              </span>
            )}
            {/* Live CBT Answer Autosave & Offline Sync Indicator */}
            <CbtAnswerSyncIndicator
              syncStatus={syncState.status}
              pendingCount={syncState.pendingCount}
              failedCount={syncState.failedCount}
              isOffline={isOffline}
              onManualRetry={() => syncManagerRef.current?.syncPending()}
              submissionError={submissionError}
              onRetrySubmission={() => finishExam('retry')}
              isSubmitting={isSubmitting}
              incidentRef={incidentReference}
              onOpenHelp={() => setShowIncidentModal(true)}
            />

            <div className={`rounded px-2.5 py-1 text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 ${timerClass(remaining)}`}>
              Time Left: {formatDuration(remaining)}
            </div>
            {/* Technical Help / Incident Report Action */}
            <button
              type="button"
              id="cbt-technical-help-btn"
              data-testid="cbt-technical-help-btn"
              aria-label="Technical Help"
              aria-haspopup="dialog"
              className="flex items-center gap-1.5 bg-amber-500 hover:bg-amber-600 text-slate-900 font-bold px-2.5 py-1 rounded text-xs transition cursor-pointer shrink-0 shadow-xs focus:outline-hidden focus:ring-2 focus:ring-amber-400"
              onClick={() => setShowIncidentModal(true)}
              title="Report a technical problem or hardware issue to the invigilator"
            >
              <LifeBuoy className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Technical Help</span>
              <span className="inline sm:hidden">Help</span>
            </button>

            <button
              type="button"
              className="nta-btn nta-btn-danger text-xs sm:text-sm px-3 py-1 whitespace-nowrap shrink-0"
              onClick={() => setConfirmOpen(true)}
            >
              Submit
            </button>
          </div>
        </div>
      </header>

      {/* Live Technical Incident / Invigilator Guidance Banner */}
      <TechnicalIncidentStatusBanner
        isOffline={isOffline}
        invigilatorGuidance={invigilatorGuidance}
        onReportIssue={() => setShowIncidentModal(true)}
      />

      {effectiveSections.length > 0 && (
        <div className="nta-bar-sub flex flex-wrap gap-1.5 px-4 py-2">
          <button
            type="button"
            className={`nta-section-tab ${!activeSection ? 'nta-section-tab-active' : ''}`}
            onClick={() => setActiveSection(null)}
          >
            All Sections ({activeQuestions.length})
          </button>
          {effectiveSections.map((s) => {
            const count = getSecQuestions(s).length;
            return (
              <button
                key={s.id}
                type="button"
                className={`nta-section-tab flex items-center gap-1.5 ${activeSection === s.id ? 'nta-section-tab-active' : ''}`}
                onClick={() => jumpToSection(s)}
              >
                <span>{s.icon}</span>
                <span>{s.displayName || s.name} ({count} Qs)</span>
              </button>
            );
          })}
        </div>
      )}

      {warning && (
        <div className="bg-red-700 px-4 py-2 text-center text-sm font-semibold text-white">
          Warning: {VIOLATION_LABELS[warning.type] || 'Suspicious activity'} logged.
          {maxViolations > 0 && ` (${violations}/${maxViolations})`}
        </div>
      )}

      {warningModal && (
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border-2 border-rose-500 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-100 text-rose-600 text-2xl font-black">
              !
            </div>
            <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
              Proctoring Alert {warningModal.limit > 0 ? `(Warning ${warningModal.count} of ${warningModal.limit})` : `(Warning #${warningModal.count})`}
            </h3>
            <p className="text-sm font-semibold text-rose-700 dark:text-rose-400">
              {VIOLATION_LABELS[warningModal.type] || 'Tab / Screen Switch Detected'}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {warningModal.limit > 0 ? (
                <>
                  You changed tab or left the exam screen. You have{' '}
                  <strong className="text-rose-600 dark:text-rose-400">
                    {Math.max(0, warningModal.limit - warningModal.count)}
                  </strong>{' '}
                  warning(s) remaining. Reaching{' '}
                  <strong>{warningModal.limit}</strong> warnings will automatically submit your exam.
                </>
              ) : (
                'You changed tab or left the exam screen. This activity has been logged.'
              )}
            </p>
            <button
              type="button"
              onClick={() => {
                setWarningModal(null);
                if (needsFullscreen) {
                  requestFullscreen().catch(() => {});
                }
              }}
              className="w-full rounded-xl bg-rose-600 hover:bg-rose-700 px-5 py-2.5 text-sm font-bold text-white shadow-md transition cursor-pointer"
            >
              I Understand, Resume Exam
            </button>
          </div>
        </div>
      )}

      <div className={`mx-auto grid w-full max-w-[1600px] flex-1 gap-0 px-0 py-0 ${
        hasPdf && pdfMode === 'split'
          ? 'lg:grid-cols-[1.1fr_1fr_240px]'
          : 'lg:grid-cols-[1fr_240px]'
      }`}>
        {hasPdf && (pdfMode === 'split' || pdfMode === 'full') && (
          <div className="border-r border-slate-400 bg-slate-100 p-2 flex flex-col min-h-[500px] lg:h-[calc(100vh-130px)] lg:sticky lg:top-[95px] overflow-hidden">
            <div className="mb-2 flex items-center justify-between px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 shadow-2xs">
              <span className="flex items-center gap-1.5 text-[#1a4480]">
                <span>📄</span> Question Paper PDF Document
              </span>
              <a
                href={pdfUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-bold text-blue-600 hover:underline flex items-center gap-1"
              >
                Open in New Tab ↗
              </a>
            </div>
            <iframe
              src={`${pdfUrl}#toolbar=1`}
              className="w-full flex-1 border border-slate-300 rounded-lg shadow-inner bg-white"
              title="Question Paper PDF"
            />
          </div>
        )}

        <div className="relative border-b border-r border-slate-300 bg-white text-slate-900 p-5 lg:border-b-0 min-h-[500px] overflow-hidden">
          {/* Anti-Screen-Capture / Candidate Identity Watermark */}
          <div
            className="pointer-events-none select-none absolute inset-0 z-0 overflow-hidden flex flex-wrap content-start gap-x-12 gap-y-16 p-6 opacity-[0.035] leading-none"
            aria-hidden="true"
          >
            {Array.from({ length: 32 }).map((_, i) => (
              <div key={i} className="transform -rotate-12 whitespace-nowrap text-[11px] font-bold font-mono tracking-widest text-slate-900 uppercase">
                {user?.name || 'CANDIDATE'} · ROLL: {rollNo} · {meta?.title || 'EXAM'}
              </div>
            ))}
          </div>

          <div className="relative z-10">
            <ExamErrorBoundary
            reporter={reporterRef.current}
            currentQuestionId={q?.id}
            onReportIssue={() => setShowIncidentModal(true)}
          >
            <div className="space-y-4">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 pb-3">
              <div className="flex-1 min-w-[200px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-blue-50 px-2.5 py-1 text-xs font-extrabold uppercase tracking-wide text-[#1a4480] border border-blue-200">
                    <span>{getSubjectIcon(qCategory)}</span>
                    <span>Subject: {qCategory}</span>
                    {currentSubjectInfo?.sectionTag && (
                      <span className="ml-1 pl-1.5 border-l border-blue-300 font-bold text-blue-800">
                        {currentSubjectInfo.sectionTag}
                      </span>
                    )}
                  </span>
                </div>
                <p className="text-sm font-bold text-slate-800 mt-1.5">
                  Question No. {current + 1} of {activeQuestions.length}
                  {currentSubjectInfo && (
                    <span className="text-xs font-semibold text-slate-500 ml-2">
                      ({qCategory} Q{currentSubjectInfo.subjectQNum} of {currentSubjectInfo.subjectTotal})
                    </span>
                  )}
                </p>
              </div>

              {/* View in: [ English | हिंदी ] Language Switcher */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg p-1 text-xs shadow-2xs">
                  <span className="font-bold text-slate-600 dark:text-slate-300 px-1 flex items-center gap-1 text-[11px]">
                    <Languages className="h-3.5 w-3.5 text-blue-600" />
                    <span>View in:</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleLanguageChange('en')}
                    className={`px-2.5 py-1 rounded text-xs font-bold transition cursor-pointer ${
                      examLanguage === 'en'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLanguageChange('hi')}
                    className={`px-2.5 py-1 rounded text-xs font-bold transition cursor-pointer flex items-center gap-1 ${
                      examLanguage === 'hi'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    <span>हिंदी (Hindi)</span>
                  </button>
                </div>

                <div className="text-right">
                  <p className="text-xs text-slate-600">
                    Marks: <span className="font-bold text-slate-900">+{q.marks}</span>
                  </p>
                  {isNeetExam && (
                    <p className="text-[10px] text-rose-600 font-semibold">-1 for incorrect</p>
                  )}
                </div>
              </div>
            </div>

            {/* Translation loading banner */}
            {isTranslating && (
              <div className="mb-3 flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-800 font-semibold animate-pulse">
                <Spinner className="h-3.5 w-3.5 text-amber-600" />
                <span>हिंदी अनुवाद लोड हो रहा है... (Translating to Hindi...)</span>
              </div>
            )}

            <div className="text-base leading-relaxed text-slate-900 whitespace-pre-line">
              <span className="mr-2 font-bold">Q{current + 1}.</span>
              <MathRenderer text={formattedDisplayQuestionText} />
            </div>

            {(() => {
              const questionMediaList = getQuestionDiagrams(q);
              if (!questionMediaList.length) return null;
              return (
                <div className="mt-4 flex flex-wrap gap-3">
                  {questionMediaList.map((m, mIdx) => {
                    const mUrl = typeof m === 'string' ? m : m.url;
                    return (
                      <button key={mIdx} type="button" onClick={() => setImgZoom(getMediaUrl(mUrl))} className="block text-left">
                        <img
                          src={getMediaUrl(mUrl)}
                          alt={m.description || `Question diagram ${mIdx + 1}`}
                          className="max-h-64 cursor-zoom-in border border-slate-400 bg-white p-1 rounded object-contain"
                        />
                        <span className="mt-1 block text-[11px] text-slate-500">
                          {examLanguage === 'hi' ? 'बड़ा देखने के लिए चित्र पर क्लिक करें' : 'Click image to enlarge'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })()}

            {(!isMultiSelectQuestion(q) && (q.question_type === 'mcq' || q.question_type === 'single_choice' || q.question_type === 'match_the_following')) && (
              <div className="mt-5 space-y-2">
                {(displayOptions || []).map((opt, idx) => {
                  const optText = typeof opt === 'object' ? (opt.text ?? '') : String(opt ?? '');
                  const optMedia = (typeof opt === 'object' && Array.isArray(opt.media))
                    ? opt.media
                    : ((typeof opt === 'object' && opt.image_url) ? [{ url: opt.image_url }] : []);
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => selectAnswer(q.id, idx)}
                      className={`nta-option ${answers[q.id] === idx ? 'nta-option-selected' : ''}`}
                    >
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center border text-xs font-extrabold transition-colors ${
                        answers[q.id] === idx
                          ? 'border-[#1a4480] bg-[#1a4480] text-white dark:border-blue-500 dark:bg-blue-600 dark:text-white shadow-xs'
                          : 'border-slate-400 bg-white text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100'
                      }`}>
                        {String.fromCharCode(65 + idx)}
                      </span>
                      <div className="flex-1 text-left">
                        {optText ? <MathRenderer text={optText} /> : null}
                        {optMedia.length > 0 && optMedia.map((om, omIdx) => {
                          const omUrl = typeof om === 'string' ? om : om?.url;
                          if (!omUrl) return null;
                          return (
                            <div key={omIdx} className="mt-2">
                              <img
                                src={getMediaUrl(omUrl)}
                                alt={`Option ${String.fromCharCode(65 + idx)} diagram ${omIdx + 1}`}
                                className="max-h-32 rounded border border-slate-300 object-contain bg-white p-1"
                              />
                            </div>
                          );
                        })}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {q.question_type === 'assertion_reason' && (
              <div className="mt-5 space-y-4">
                <div className="rounded-lg border border-slate-300 bg-slate-50 p-4 space-y-2">
                  {displayAssertionText && (
                    <div className="text-sm font-semibold text-slate-800 flex items-start gap-1.5">
                      <span className="text-brand-700 font-extrabold shrink-0">
                        {examLanguage === 'hi' ? 'अभिकथन (A):' : 'Assertion (A):'}
                      </span>
                      <MathRenderer text={displayAssertionText} />
                    </div>
                  )}
                  {displayReasonText && (
                    <div className="text-sm font-semibold text-slate-800 flex items-start gap-1.5">
                      <span className="text-brand-700 font-extrabold shrink-0">
                        {examLanguage === 'hi' ? 'कारण (R):' : 'Reason (R):'}
                      </span>
                      <MathRenderer text={displayReasonText} />
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  {(displayOptions && displayOptions.length ? displayOptions : (examLanguage === 'hi' ? HINDI_AR_OPTIONS : [
                    'Both Assertion (A) and Reason (R) are true and Reason (R) is the correct explanation of Assertion (A)',
                    'Both Assertion (A) and Reason (R) are true but Reason (R) is NOT the correct explanation of Assertion (A)',
                    'Assertion (A) is true but Reason (R) is false',
                    'Assertion (A) is false but Reason (R) is true',
                  ])).map((opt, idx) => {
                    const optText = typeof opt === 'object' ? (opt.text ?? '') : String(opt ?? '');
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => selectAnswer(q.id, idx)}
                        className={`nta-option ${answers[q.id] === idx ? 'nta-option-selected' : ''}`}
                      >
                        <span className={`flex h-7 w-7 shrink-0 items-center justify-center border text-xs font-extrabold transition-colors ${
                          answers[q.id] === idx
                            ? 'border-[#1a4480] bg-[#1a4480] text-white dark:border-blue-500 dark:bg-blue-600 dark:text-white shadow-xs'
                            : 'border-slate-400 bg-white text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100'
                        }`}>
                          {String.fromCharCode(65 + idx)}
                        </span>
                        <div className="flex-1 text-left">
                          <MathRenderer text={optText} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {q.question_type === 'integer' && (
              <div className="mt-5 space-y-3">
                <p className="text-xs font-semibold text-slate-700">
                  {examLanguage === 'hi' ? 'पूर्णांक उत्तर दर्ज करें (0-9):' : 'Enter integer answer (0-9):'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => saveNumericAnswer(q.id, String(num))}
                      className={`h-10 w-10 text-sm font-bold rounded border transition-all ${
                        String(answers[q.id] ?? numericAnswers[q.id]) === String(num)
                          ? 'border-[#1a4480] bg-[#1a4480] text-white shadow'
                          : 'border-slate-400 bg-white text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      {num}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  step="1"
                  className="input max-w-xs font-mono text-base font-bold text-slate-900 border-2 border-slate-400 focus:border-brand-600 mt-2"
                  placeholder={examLanguage === 'hi' ? 'या पूर्णांक मान टाइप करें' : 'Or type integer value'}
                  value={numericAnswers[q.id] ?? ''}
                  onChange={(e) => saveNumericAnswer(q.id, e.target.value)}
                />
              </div>
            )}

            {q.question_type === 'numerical' && (
              <div className="mt-5 space-y-3">
                <p className="text-xs font-semibold text-slate-700">
                  {examLanguage === 'hi' ? 'संख्यात्मक उत्तर दर्ज करें (2 दशमलव स्थानों तक):' : 'Enter numerical answer (up to 2 decimal places):'}
                </p>
                <input
                  type="number"
                  step="any"
                  className="input font-mono text-lg font-bold text-slate-900 border-2 border-slate-400 focus:border-brand-600"
                  placeholder={examLanguage === 'hi' ? 'उदा. 12.5' : 'e.g. 12.5'}
                  value={numericAnswers[q.id] ?? ''}
                  onChange={(e) => saveNumericAnswer(q.id, e.target.value)}
                />
                <p className="text-[11px] text-slate-500">
                  {examLanguage === 'hi' ? 'दशमलव मान स्वीकार्य हैं। स्वचालित रूप से सहेजा गया।' : 'Decimal values accepted. Saved automatically.'}
                </p>
              </div>
            )}

            {isMultiSelectQuestion(q) && (
              <div className="mt-5 space-y-2">
                <p className="text-xs font-semibold text-slate-600">
                  {examLanguage === 'hi' ? 'सभी लागू विकल्पों का चयन करें' : 'Select all that apply'}
                </p>
                {(displayOptions || []).map((opt, idx) => {
                  const selected = (multiAnswers[q.id] || []).includes(idx);
                  const optText = typeof opt === 'object' ? (opt.text ?? '') : String(opt ?? '');
                  const optMedia = (typeof opt === 'object' && Array.isArray(opt.media)) ? opt.media : [];
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => toggleMulti(q.id, idx)}
                      className={`nta-option ${selected ? 'nta-option-selected' : ''}`}
                    >
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center border text-xs font-extrabold transition-colors ${
                        selected
                          ? 'border-[#1a4480] bg-[#1a4480] text-white dark:border-blue-500 dark:bg-blue-600 dark:text-white shadow-xs'
                          : 'border-slate-400 bg-white text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100'
                      }`}>
                        {selected ? '✓' : String.fromCharCode(65 + idx)}
                      </span>
                      <div className="flex-1 text-left">
                        <MathRenderer text={optText} />
                        {optMedia.length > 0 && optMedia[0]?.url && (
                          <div className="mt-2">
                            <img
                              src={getMediaUrl(optMedia[0].url)}
                              alt={`Option ${String.fromCharCode(65 + idx)} diagram`}
                              className="max-h-32 rounded border border-slate-300 object-contain bg-white p-1"
                            />
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

          {q.question_type === 'coding' && (
            <div className="mt-5">
              <p className="mb-2 text-xs font-semibold text-slate-600">Language: JavaScript</p>
              <Suspense fallback={<div className="p-4 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs text-slate-500">Loading code editor...</div>}>
                <CodeEditor
                  value={codingAnswers[q.id]?.code ?? q.starter_code ?? ''}
                  language="javascript"
                  onChange={(v) => saveCoding(q.id, v || '', 'javascript')}
                />
              </Suspense>
            </div>
          )}

          {q.question_type === 'subjective' && (
            <textarea
              className="input mt-5 min-h-[200px] resize-y rounded-none border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-800"
              placeholder="Type your answer here…"
              value={subjectiveAnswers[q.id] || ''}
              onChange={(e) => saveSubjective(q.id, e.target.value)}
            />
          )}
          </div>
          </ExamErrorBoundary>

          {/* Action Buttons — Positioned just below options and centered */}
          <div className="mt-6 border-t border-slate-300 pt-4 pb-4 flex flex-col items-center">
            {/* Row 1: Save / Clear / Review actions */}
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={saveAndNext}
                className="px-4 py-2 text-xs font-bold uppercase tracking-wider text-white bg-[#27ae60] hover:bg-[#219150] active:bg-[#1e824c] border border-[#27ae60] rounded-xs shadow-2xs cursor-pointer transition-colors"
              >
                Save &amp; Next
              </button>
              <button
                type="button"
                onClick={clearResponse}
                className="px-4 py-2 text-xs font-bold uppercase tracking-wider text-slate-800 bg-white hover:bg-slate-100 active:bg-slate-200 border border-slate-400 rounded-xs shadow-2xs cursor-pointer transition-colors"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={saveAndMarkReview}
                className="px-4 py-2 text-xs font-bold uppercase tracking-wider text-white bg-[#f39c12] hover:bg-[#d68910] active:bg-[#b9770e] border border-[#f39c12] rounded-xs shadow-2xs cursor-pointer transition-colors"
              >
                Save &amp; Mark For Review
              </button>
              <button
                type="button"
                onClick={markForReviewAndNext}
                className="px-4 py-2 text-xs font-bold uppercase tracking-wider text-white bg-[#2980b9] hover:bg-[#2471a3] active:bg-[#1f618d] border border-[#2980b9] rounded-xs shadow-2xs cursor-pointer transition-colors"
              >
                Mark For Review &amp; Next
              </button>
            </div>

            {/* Row 2: Back / Next Navigation & Submit (Centered) */}
            <div className="mt-3 flex flex-wrap items-center justify-center gap-3 pt-1">
              <div className="flex items-center">
                <button
                  type="button"
                  disabled={current === 0}
                  onClick={() => setCurrent((c) => Math.max(0, c - 1))}
                  className="px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-slate-700 bg-white border border-slate-400 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs cursor-pointer transition-colors border-r-0 rounded-l-xs"
                >
                  &lt;&lt; Back
                </button>
                <button
                  type="button"
                  disabled={current >= activeQuestions.length - 1}
                  onClick={goNext}
                  className="px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-slate-700 bg-white border border-slate-400 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs cursor-pointer transition-colors rounded-r-xs"
                >
                  Next &gt;&gt;
                </button>
              </div>

              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                className="px-6 py-1.5 text-xs font-bold uppercase tracking-wider text-white bg-[#27ae60] hover:bg-[#219150] active:bg-[#1e824c] border border-[#27ae60] rounded-xs shadow-2xs cursor-pointer transition-colors"
              >
                Submit
              </button>
            </div>
          </div>
          </div>
        </div>

        <aside className="border-b border-slate-300 bg-[#f3f6fb] text-slate-800 p-3 lg:border-b-0 overflow-y-auto max-h-[calc(100vh-100px)] flex flex-col">
          <p className="text-center text-xs font-bold uppercase text-slate-800 tracking-wide">Question Palette</p>
          <div className="mt-2 space-y-1">
            {PALETTE_LEGEND.map((item) => (
              <div key={item.key} className="flex items-center gap-2 text-[10px] font-semibold text-slate-700">
                <span className={`h-4 w-4 shrink-0 ${item.swatch}`}>
                  {item.num}
                </span>
                <span>{item.label}</span>
              </div>
            ))}
          </div>

          <div className="mt-3 space-y-3 flex-1">
            {effectiveSections.map((secItem) => {
              const secQuestions = getSecQuestions(secItem);
              if (secQuestions.length === 0) return null;

              const secAnswered = secQuestions.filter(({ item }) => qAnswered(item)).length;

              return (
                <div
                  key={secItem.id}
                  className="rounded-xl border border-slate-300 bg-white p-2.5 shadow-2xs"
                >
                  <div className="mb-2 flex items-center justify-between border-b border-slate-200 pb-1.5">
                    <span className="text-[11px] font-extrabold uppercase text-[#1a4480] tracking-wider flex items-center gap-1">
                      <span>{secItem.icon}</span> {secItem.displayName || secItem.name}
                    </span>
                    <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                      {secAnswered} / {secQuestions.length} Answered
                    </span>
                  </div>

                  {/* The questions numbers inside a box */}
                  <div className="rounded border border-slate-300 p-2 max-h-[380px] overflow-y-auto bg-white">
                    <div className="grid grid-cols-5 gap-1.5">
                      {secQuestions.map(({ item, idx }) => {
                        const status = getQStatus(item);
                        const isPending = (syncState.pendingQuestionIds || []).includes(item.id);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setCurrent(idx)}
                            className={`flex h-8 w-full items-center justify-center text-xs font-bold rounded-sm border transition-all ${paletteCellClass(status, idx === current, isPending)}`}
                            title={isPending ? 'Answer saved locally (pending sync with server)' : undefined}
                          >
                            {idx + 1}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-3 border-t border-slate-300 pt-2 text-center text-[10px] text-slate-600 flex flex-col items-center gap-1.5">
            <p>Answered: <strong>{answeredCount}</strong> / {activeQuestions.length}</p>
            <CbtAnswerSyncIndicator
              syncStatus={syncState.status}
              pendingCount={syncState.pendingCount}
              failedCount={syncState.failedCount}
              isOffline={isOffline}
              onManualRetry={() => syncManagerRef.current?.syncPending()}
            />
          </div>
        </aside>
      </div>

      {needsFullscreen && (
        <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-slate-900/95 p-6 text-center text-white">
          <h2 className="text-xl font-bold">Fullscreen Recommended</h2>
          <p className="mt-2 max-w-sm text-sm text-slate-300">For the authentic NTA CBT examination experience, please enter fullscreen mode.</p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              className="nta-btn nta-btn-primary"
              onClick={async () => {
                try {
                  await requestFullscreen();
                  setNeedsFullscreen(false);
                } catch {
                  setNeedsFullscreen(false);
                  toast.info('Continuing examination in windowed mode');
                }
              }}
            >
              Enter Fullscreen
            </button>
            <button
              type="button"
              className="rounded border border-slate-500 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800 transition"
              onClick={() => {
                setNeedsFullscreen(false);
                toast.info('Continuing in standard browser mode');
              }}
            >
              Continue in Windowed Mode
            </button>
          </div>
        </div>
      )}

      {/* Anti-Screen-Capture / Snipping Tool Shield Overlay */}
      {!isWindowFocused && !loading && !finishedRef.current && !isSubmitting && !isSimulatorActive && (
        <div
          className="fixed inset-0 z-[99999] flex flex-col items-center justify-center bg-slate-950/95 backdrop-blur-md p-6 text-center text-white select-none cursor-pointer"
          onClick={() => {
            window.focus();
            setIsWindowFocused(true);
          }}
        >
          <div
            className="max-w-md w-full bg-slate-900 border border-red-500/40 rounded-2xl p-6 sm:p-8 shadow-2xl flex flex-col items-center text-center animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-16 h-16 rounded-full bg-red-950/80 border border-red-500/50 flex items-center justify-center mb-4 text-red-400">
              <ShieldAlert className="w-8 h-8" />
            </div>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white">
              Assessment Content Shielded
            </h2>
            <p className="mt-2.5 text-xs sm:text-sm text-slate-300 leading-relaxed">
              Screen capture, snipping tool, or window focus loss was detected. Content is shielded to maintain strict examination security.
            </p>
            <div className="mt-4 rounded-lg bg-red-950/40 border border-red-800/40 px-3 py-2 text-[11px] text-red-200">
              Capturing screenshots during an examination is strictly prohibited and logged as a proctoring violation.
            </div>
            <button
              type="button"
              className="mt-6 w-full rounded-xl bg-blue-600 hover:bg-blue-500 active:scale-[0.99] text-white py-3 px-4 font-bold text-sm shadow-lg transition flex items-center justify-center gap-2 cursor-pointer"
              onClick={() => {
                window.focus();
                setIsWindowFocused(true);
              }}
            >
              <span>Resume Examination</span>
              <span>→</span>
            </button>
            <p className="mt-3 text-[11px] text-slate-400">
              Click anywhere on the screen to return to your assessment.
            </p>
          </div>
        </div>
      )}

      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Submit test?" size="sm">
        <div className="text-sm text-slate-700">
          <p>You are about to submit your test.</p>
          <ul className="mt-3 space-y-1 border border-slate-300 bg-slate-50 p-3 text-sm">
            <li>Total questions: <strong>{activeQuestions.length}</strong></li>
            <li>Answered: <strong>{answeredCount}</strong></li>
            <li className="text-red-700">Unattempted: <strong>{unattemptedCount}</strong></li>
            <li>Marked for review: <strong>{Object.values(reviewed).filter(Boolean).length}</strong></li>
          </ul>

          {effectiveSections.length > 0 && (
            <div className="mt-3 space-y-1 rounded border border-slate-300 bg-blue-50/50 p-3 text-xs">
              <p className="font-bold text-slate-800 uppercase tracking-wider mb-1.5">Subject Breakdown:</p>
              {effectiveSections.map((s) => {
                const secQs = getSecQuestions(s);
                const secAns = secQs.filter(({ item }) => qAnswered(item)).length;
                return (
                  <div key={s.id} className="flex items-center justify-between text-slate-700 py-0.5 border-b border-blue-100 last:border-b-0">
                    <span className="font-semibold flex items-center gap-1.5">
                      <span>{s.icon}</span>
                      <span>{s.displayName || s.name}:</span>
                    </span>
                    <span><strong>{secAns}</strong> / {secQs.length} Answered</span>
                  </div>
                );
              })}
            </div>
          )}

          <p className="mt-3 text-xs text-slate-500">You will not be able to change answers after submission.</p>
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" disabled={isSubmitting} className="nta-btn" onClick={() => setConfirmOpen(false)}>No, go back</button>
          <button
            type="button"
            disabled={isSubmitting}
            className="nta-btn nta-btn-danger flex items-center gap-2 disabled:opacity-50 cursor-pointer"
            onClick={() => finishExam('manual')}
          >
            {isSubmitting ? (
              <>
                <Spinner className="h-4 w-4 animate-spin text-white" />
                <span>Submitting test...</span>
              </>
            ) : (
              <span>Yes, submit</span>
            )}
          </button>
        </div>
      </Modal>

      <Modal open={!!imgZoom} onClose={() => setImgZoom(null)} title="Question image" size="lg">
        {imgZoom && <img src={imgZoom} alt="Enlarged question" className="mx-auto max-h-[70vh] w-full object-contain" />}
      </Modal>

      {/* Full-Screen Question Paper PDF Modal */}
      {hasPdf && (
        <Modal
          open={pdfMode === 'full'}
          onClose={() => setPdfMode('split')}
          title="Question Paper PDF Viewer"
          size="full"
        >
          <div className="flex flex-col h-[80vh] space-y-3">
            <div className="flex items-center justify-between px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold">
              <span className="text-blue-600 dark:text-blue-400 flex items-center gap-2">
                📄 <span>Uploaded Question Paper & Solution PDF</span>
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setPdfMode('split')}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-bold hover:bg-blue-500 transition cursor-pointer"
                >
                  ◀ Return to Split View
                </button>
                <a
                  href={pdfUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 font-bold hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                >
                  Download / Open PDF ↗
                </a>
              </div>
            </div>
            <iframe
              src={`${pdfUrl}#toolbar=1`}
              className="w-full flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white shadow-inner"
              title="Full Question Paper PDF"
            />
          </div>
        </Modal>
      )}

      {/* Simulator Mode Verification Summary Modal */}
      <Modal
        open={simulatorModalOpen}
        onClose={() => setSimulatorModalOpen(false)}
        title="Simulator Mode — Test Verification Summary"
        size="md"
      >
        <div className="text-sm text-slate-700 space-y-4">
          <div className="flex items-center gap-3 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800">
            <CheckCircle2 className="w-6 h-6 shrink-0 text-emerald-600" />
            <div>
              <p className="font-bold">Student Perspective Verification Complete</p>
              <p className="text-xs text-emerald-700">No database attempt or ranking was created. This was an isolated preview of live questions, equations, and layouts.</p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-center">
              <p className="text-[11px] text-slate-500 font-medium">Total Questions</p>
              <p className="text-xl font-bold text-slate-800">{activeQuestions.length}</p>
            </div>
            <div className="rounded border border-emerald-200 bg-emerald-50/50 p-2.5 text-center">
              <p className="text-[11px] text-emerald-700 font-medium">Answered</p>
              <p className="text-xl font-bold text-emerald-700">{answeredCount}</p>
            </div>
            <div className="rounded border border-amber-200 bg-amber-50/50 p-2.5 text-center">
              <p className="text-[11px] text-amber-700 font-medium">Marked Review</p>
              <p className="text-xl font-bold text-amber-700">{Object.values(reviewed).filter(Boolean).length}</p>
            </div>
            <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-center">
              <p className="text-[11px] text-slate-500 font-medium">Unattempted</p>
              <p className="text-xl font-bold text-slate-700">{unattemptedCount}</p>
            </div>
          </div>

          {effectiveSections.length > 0 && (
            <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <p className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">Section Layout Verification:</p>
              {effectiveSections.map((s) => {
                const secQs = getSecQuestions(s);
                const secAns = secQs.filter(({ item }) => qAnswered(item)).length;
                return (
                  <div key={s.id} className="flex items-center justify-between text-slate-700 py-1 border-b border-slate-200 last:border-b-0">
                    <span className="font-semibold flex items-center gap-1.5">
                      <span>{s.icon}</span>
                      <span>{s.displayName || s.name}</span>
                    </span>
                    <span className="text-slate-600"><strong>{secAns}</strong> of {secQs.length} verified</span>
                  </div>
                );
              })}
            </div>
          )}

          <div className="text-xs text-slate-500 bg-blue-50/60 p-2.5 rounded border border-blue-100 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>MathJax equations, diagrams, Hindi/English toggles, and answer palettes work identically for real enrolled students.</span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <button
              type="button"
              className="nta-btn"
              onClick={() => setSimulatorModalOpen(false)}
            >
              Resume Verifying
            </button>
            {simulatorAssessmentId && (
              <button
                type="button"
                className="nta-btn nta-btn-primary flex items-center gap-1.5"
                onClick={() => navigate(`/admin/assessments/${simulatorAssessmentId}/edit`)}
              >
                <Edit className="w-3.5 h-3.5" />
                Edit Assessment
              </button>
            )}
            <button
              type="button"
              className="nta-btn bg-slate-800 hover:bg-slate-900 text-white"
              onClick={() => navigate('/admin/assessments')}
            >
              Back to Assessments
            </button>
          </div>
        </div>
      </Modal>

      {/* Candidate Technical Incident Report Modal */}
      <TechnicalIncidentModal
        isOpen={showIncidentModal}
        onClose={() => setShowIncidentModal(false)}
        reporter={reporterRef.current}
        attemptId={effectiveAttemptId}
        currentQuestionId={q?.id}
        currentQuestionNumber={current + 1}
        isOffline={isOffline}
      />
    </div>
  );
}
