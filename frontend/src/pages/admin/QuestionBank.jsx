import { useEffect, useState, useRef, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Pencil, Trash2, ChevronDown, ChevronLeft, ChevronRight, Check, AlertTriangle, FileUp, FileText, Sparkles, UploadCloud, CheckCircle2, X, Image, BookOpen, Hash, Bookmark, Search, Plus, ExternalLink, BookmarkCheck, RotateCcw, ZoomIn, SlidersHorizontal, AlertCircle, CheckSquare, Layers, HelpCircle, Eye } from 'lucide-react';
import { questionBankService, adminService, clearCache } from '../../lib/services.js';
import { persistentCache } from '../../lib/persistentCache.js';
import { LoadingScreen, Spinner, DataTable, Badge } from '../../components/ui.jsx';
import { AdminHeader } from '../../components/admin/AdminUI.jsx';
import ActionDropdown from '../../components/ActionDropdown.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import Modal from '../../components/Modal.jsx';
import { BANK_CSV_TEMPLATE, readFileAsText } from '../../lib/csv.js';
import QuestionImageUploader from '../../components/common/QuestionImageUploader.jsx';
import MathRenderer from '../../components/common/MathRenderer.jsx';
import { getMediaUrl } from '../../lib/media.js';

const tryParseArray = (val) => {
  if (Array.isArray(val)) return val;
  if (!val) return [];
  if (typeof val === 'string') {
    const trimmed = val.trim();

    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed;
      } catch { /* ignore */ }
    }
    if (trimmed.includes('|')) {
      return trimmed.split(/\s*\|\s*/).map((s) => s.trim()).filter(Boolean);
    }
    return [trimmed];
  }
  return [];
};

const NEET_CATEGORIES = ['Physics', 'Chemistry', 'Botany', 'Zoology', 'PYQ'];
const JEE_CATEGORIES = ['Physics', 'Chemistry', 'Mathematics', 'PYQ'];
const DEFAULT_CATEGORIES = ['Physics', 'Chemistry', 'Botany', 'Zoology', 'PYQ'];

export const isAssertionReason = (q) => {
  if (!q) return false;
  const t = String(q.question_type || '').toLowerCase().trim();
  if (t === 'assertion_reason' || t === 'assertion-reason') return true;
  if (Boolean(q.assertion_text && q.reason_text)) return true;
  const text = String(q.question_text || '');
  if (/assertion/i.test(text) && /reason/i.test(text)) return true;
  let opts = q.options;
  if (typeof opts === 'string') {
    try { opts = JSON.parse(opts); } catch (e) { /* ignore */ }
  }
  if (Array.isArray(opts)) {
    for (const opt of opts) {
      const optStr = typeof opt === 'object' && opt !== null ? (opt.text || '') : String(opt);
      if (/both\s+assertion\s*(&|and)\s*reason/i.test(optStr) || (/assertion\s+is\s+true/i.test(optStr) && /reason\s+is\s+false/i.test(optStr))) {
        return true;
      }
    }
  }
  return false;
};

export const isNumerical = (q) => {
  if (!q) return false;
  const t = String(q.question_type || '').toLowerCase().trim();
  return t === 'numerical' || t === 'integer';
};

export const isMCQ = (q) => {
  if (!q) return false;
  return !isAssertionReason(q) && !isNumerical(q);
};

function CustomSelectDropdown({ value, onChange, options, placeholder = 'Select option', disabled = false, className = '' }) {
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef(null);

  const getOptVal = (o) => (o.id !== undefined ? o.id : (o.value !== undefined ? o.value : o.name));

  const isMatchingOpt = (opt, targetVal) => {
    if (targetVal === '' || targetVal === null || targetVal === undefined) {
      const optVal = getOptVal(opt);
      return optVal === '' || optVal === null || optVal === undefined;
    }
    const optVal = getOptVal(opt);
    if (optVal !== undefined && optVal !== null && String(optVal) === String(targetVal)) {
      return true;
    }
    if (opt.name && String(opt.name).toLowerCase() === String(targetVal).toLowerCase()) {
      return true;
    }
    if (opt.label && String(opt.label).toLowerCase() === String(targetVal).toLowerCase()) {
      return true;
    }
    return false;
  };

  const selected = options.find((o) => isMatchingOpt(o, value));
  const displayLabel = selected ? (selected.label || selected.name) : (typeof value === 'string' && isNaN(Number(value)) && value !== '' ? value : placeholder);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelect = (optVal, opt) => {
    onChange(optVal, opt);
    setOpen(false);
  };

  return (
    <div className={`relative w-full ${open ? 'z-50' : 'z-auto'} ${className}`} ref={dropdownRef}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(!open)}
        className={`w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 py-2.5 px-3.5 text-xs font-bold text-slate-800 dark:text-slate-100 hover:border-blue-500/80 transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${disabled ? 'opacity-50 cursor-not-allowed' : ''
          }`}
      >
        <span className="truncate">{displayLabel}</span>
        <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform duration-200 shrink-0 ${open ? 'rotate-180 text-blue-500' : ''}`} />
      </button>

      {open && !disabled && (
        <div
          className="absolute left-0 top-full mt-1.5 w-full z-50 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl p-1.5 space-y-1 animate-in fade-in zoom-in-95 duration-150 max-h-60 overflow-y-auto"
          onMouseDown={(e) => e.stopPropagation()}
        >
          {options.map((opt, idx) => {
            const optVal = getOptVal(opt);
            const isSelected = isMatchingOpt(opt, value);
            return (
              <button
                key={optVal ?? opt.name ?? idx}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleSelect(optVal, opt);
                }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleSelect(optVal, opt);
                }}
                className={`w-full flex items-center justify-between p-2.5 rounded-xl text-left text-xs transition cursor-pointer ${isSelected
                  ? 'bg-blue-600 text-white font-extrabold shadow-sm'
                  : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold'
                  }`}
              >
                <span>{opt.label || opt.name}</span>
                {isSelected && <Check className="h-4 w-4 text-white shrink-0 ml-2" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function AdminQuestionBank() {
  const toast = useToast();
  const [examType, setExamType] = useState(() => {
    const param = new URLSearchParams(window.location.search).get('exam_type');
    if (param && ['NEET', 'JEE'].includes(param.toUpperCase())) return param.toUpperCase();
    try {
      const saved = localStorage.getItem('edvedum_qb_exam_type');
      if (saved && ['NEET', 'JEE'].includes(saved.toUpperCase())) return saved.toUpperCase();
    } catch (_) { }
    return 'NEET';
  });
  const [category, setCategory] = useState(() => {
    const param = new URLSearchParams(window.location.search).get('category');
    if (param && param.toLowerCase() !== 'biology') return param;
    return 'Physics';
  });
  const [categoriesList, setCategoriesList] = useState(() => {
    const initialExam = new URLSearchParams(window.location.search).get('exam_type') || localStorage.getItem('edvedum_qb_exam_type') || 'NEET';
    return initialExam.toUpperCase() === 'JEE' ? JEE_CATEGORIES : NEET_CATEGORIES;
  });
  const [pyqSubject, setPyqSubject] = useState(() => {
    try {
      const saved = localStorage.getItem('edvedum_pyq_subject');
      if (saved && ['Physics', 'Chemistry', 'Mathematics', 'Botany', 'Zoology', 'All'].includes(saved)) {
        return saved;
      }
    } catch (_) { }
    return 'Physics';
  });
  const [questions, setQuestions] = useState(() => {
    try {
      const initialExam = new URLSearchParams(window.location.search).get('exam_type') || localStorage.getItem('edvedum_qb_exam_type') || 'NEET';
      const initialCat = new URLSearchParams(window.location.search).get('category') || 'Physics';
      const initialSubj = localStorage.getItem('edvedum_pyq_subject') || 'Physics';
      const extra = {
        exam_type: initialExam.toUpperCase(),
        ...(initialCat === 'PYQ' && initialSubj !== 'All' ? { subject: initialSubj } : {})
      };
      const cached = questionBankService.getCached(initialCat, extra);
      if (cached && Array.isArray(cached) && cached.length > 0) return cached;
    } catch (_) { }
    return [];
  });
  const [loading, setLoading] = useState(() => {
    try {
      const initialExam = new URLSearchParams(window.location.search).get('exam_type') || localStorage.getItem('edvedum_qb_exam_type') || 'NEET';
      const initialCat = new URLSearchParams(window.location.search).get('category') || 'Physics';
      const initialSubj = localStorage.getItem('edvedum_pyq_subject') || 'Physics';
      const extra = {
        exam_type: initialExam.toUpperCase(),
        ...(initialCat === 'PYQ' && initialSubj !== 'All' ? { subject: initialSubj } : {})
      };
      const cached = questionBankService.getCached(initialCat, extra);
      if (cached && Array.isArray(cached) && cached.length > 0) return false;
    } catch (_) { }
    return true;
  });
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();

  // Multi-select Question Bank state
  const [selectedQuestionIds, setSelectedQuestionIds] = useState([]);
  const [selectedQuestionsMap, setSelectedQuestionsMap] = useState({});
  const [createTestModalOpen, setCreateTestModalOpen] = useState(false);
  const [addToTestModalOpen, setAddToTestModalOpen] = useState(false);
  const [creatingTest, setCreatingTest] = useState(false);
  const [addingToTest, setAddingToTest] = useState(false);
  const [existingTestsList, setExistingTestsList] = useState([]);
  const [loadingExistingTests, setLoadingExistingTests] = useState(false);
  const [existingTestSearch, setExistingTestSearch] = useState('');
  const [selectedExistingTestId, setSelectedExistingTestId] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'available' | 'already_chosen'
  const [typeFilter, setTypeFilter] = useState('all'); // 'all' | 'mcq' | 'assertion_reason' | 'numerical'
  const [selectedChapter, setSelectedChapter] = useState('all'); // 'all' | '<chapter_name>'
  const [chapterSearch, setChapterSearch] = useState('');
  const chapterSliderRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [testsModalQuestion, setTestsModalQuestion] = useState(null);
  const [previewImageModal, setPreviewImageModal] = useState(null); // { url, title }
  const [testForm, setTestForm] = useState({
    test_name: '',
    test_type: 'AIETS',
    test_date: new Date().toISOString().slice(0, 10),
    start_time: '09:00:00',
    end_time: '12:00:00',
    duration_minutes: 180,
    max_marks: '',
    syllabus: '',
    is_published: true,
  });

  const selectedQuestionsList = useMemo(() => {
    return selectedQuestionIds.map((id) => selectedQuestionsMap[id]).filter(Boolean);
  }, [selectedQuestionIds, selectedQuestionsMap]);

  const totalSelectedMarks = useMemo(() => {
    return selectedQuestionsList.length * 4;
  }, [selectedQuestionsList]);

  const selectedCategoryBreakdown = useMemo(() => {
    const counts = {};
    selectedQuestionsList.forEach((q) => {
      const c = q.category || q.subject || 'General';
      counts[c] = (counts[c] || 0) + 1;
    });
    return Object.entries(counts).map(([cat, count]) => ({ cat, count }));
  }, [selectedQuestionsList]);

  const CHEMISTRY_STANDARD_11 = useMemo(() => [
    'Some Basic Concepts of Chemistry',
    'Structure of Atom',
    'Periodic Table and Periodicity',
    'Chemical Bonding',
    'Thermodynamics',
    'Chemical Equilibrium',
    'Ionic Equilibrium',
    'Equilibrium',
    'Redox Reactions',
    'The p-Block Elements (Gr. 13 & 14)',
    'Basics of Organic Chemistry',
    'Hydrocarbons',
    'Solutions',
    'Electrochemistry',
    'Chemical Kinetics',
    'The p-Block Elements',
    'The d- and f-Block Elements',
    'Coordination Compounds',
    'Haloalkanes and Haloarenes',
    'Alcohols, Phenols and Ethers',
    'Aldehydes, Ketones and Carboxylic Acids',
    'Amines',
    'Biomolecules'
  ], []);

  const ZOOLOGY_STANDARD_6 = useMemo(() => [
    'Animal Kingdom and Non-Chordates',
    'Animal kingdom and Chordates',
    'Locomotion and Movement',
    'Neural Control and Coordination',
    'Chemical Coordination and Integration',
    'Excretory Products and their Elimination',
    'Biomolecules',
    'Human Reproduction',
    'Reproductive Health',
    'Human Health & Disease',
    'Evolution',
    'Biotechnology - Principles and Processes',
    'Biotechnology and its Applications',
    'Structural Organisation in Animals',
    'Breathing and Exchange of Gases',
    'Body Fluids and Circulation'
  ], []);

  const BOTANY_STANDARD = useMemo(() => [
    'The Living World',
    'Biological Classification',
    'Plant Kingdom',
    'Morphology of Flowering Plants',
    'Anatomy of Flowering Plants',
    'Cell: The Unit of Life',
    'Cell Cycle and Cell Division',
    'Photosynthesis in Higher Plants',
    'Respiration in Plants',
    'Plant Growth and Development',
    'Sexual Reproduction in Flowering Plants',
    'Principles of Inheritance and Variation',
    'Molecular Basis of Inheritance',
    'Microbes in Human Welfare',
    'Organisms and Populations',
    'Ecosystem',
    'Biodiversity and Conservation'
  ], []);

  const normChapterKey = (s) => {
    if (!s) return '';
    let str = String(s).toLowerCase().replace(/&/g, 'and').replace(/[-:]/g, ' ');
    // Only strip parenthesized content if it does not contain digits (preserves Gr. 13 & 14 while matching topics like Sacred groves)
    str = str.replace(/\((?![^)]*\d)[^)]*\)/g, '');
    return str.replace(/[^a-z0-9]/g, '');
  };

  const formatChapterName = (str, subjectHint) => {
    if (!str) return 'General';
    const trimmed = String(str).trim();
    if (!trimmed) return 'General';
    const activeSubj = String(subjectHint || category || '').trim().toLowerCase();

    if (activeSubj === 'chemistry') {
      const normalized = normChapterKey(trimmed);
      const matched = CHEMISTRY_STANDARD_11.find((ch) => normChapterKey(ch) === normalized);
      if (matched) return matched;
      if (/p[- ]?block.*?(13|14|gr.*13|group.*13)/i.test(trimmed) || /group\s*(13|14)/i.test(trimmed)) return 'The p-Block Elements (Gr. 13 & 14)';
      if (/p[- ]block/i.test(trimmed)) return 'The p-Block Elements';
      if (/thermodynamics/i.test(trimmed)) return 'Thermodynamics';
      if (/redox/i.test(trimmed)) return 'Redox Reactions';
      if (/d[- ]?(and|&)?[- ]?f[- ]block/i.test(trimmed)) return 'The d- and f-Block Elements';
      if (/coordination/i.test(trimmed)) return 'Coordination Compounds';
      if (/haloalkane/i.test(trimmed)) return 'Haloalkanes and Haloarenes';
      if (/alcohol/i.test(trimmed)) return 'Alcohols, Phenols and Ethers';
      if (/aldehyde|ketone|carboxylic/i.test(trimmed)) return 'Aldehydes, Ketones and Carboxylic Acids';
      if (/nitrogen/i.test(trimmed)) return 'Amines';
      if (/amine/i.test(trimmed)) return 'Amines';
      if (/animal\s*kingdom.*non.*chordate|non.*chordate/i.test(trimmed)) return 'Animal Kingdom and Non-Chordates';
      if (/biomolecule/i.test(trimmed)) return 'Biomolecules';
      if (/solution/i.test(trimmed)) return 'Solutions';
      if (/electrochem/i.test(trimmed)) return 'Electrochemistry';
      if (/kinetic/i.test(trimmed)) return 'Chemical Kinetics';
      if (/structure of atoms?/i.test(trimmed) || /atomic structure/i.test(trimmed)) return 'Structure of Atom';
      if (/periodic|classification of elements/i.test(trimmed)) return 'Periodic Table and Periodicity';
      if (/bonding|chemical bonding/i.test(trimmed)) return 'Chemical Bonding';
      if (/chemical\s*equilibrium/i.test(trimmed)) return 'Chemical Equilibrium';
      if (/ionic\s*equilibrium/i.test(trimmed)) return 'Ionic Equilibrium';
      if (/equilibrium/i.test(trimmed)) return 'Equilibrium';
      if (/basics?\s*of\s*organic|organic chemistry.*basic|some basic concepts? of organic|principles and techniques|basic principles.*organic/i.test(trimmed)) return 'Basics of Organic Chemistry';
      if (/hydrocarbons?/i.test(trimmed)) return 'Hydrocarbons';
      if (/some basic concepts? of chemistry/i.test(trimmed) || /basic concepts? of chemistry/i.test(trimmed) || /mole concept/i.test(trimmed)) return 'Some Basic Concepts of Chemistry';
    }

    if (activeSubj === 'zoology') {
      const normalized = normChapterKey(trimmed);
      const matched = ZOOLOGY_STANDARD_6.find((ch) => normChapterKey(ch) === normalized);
      if (matched) return matched;
      if (/non[- ]?chordate/i.test(trimmed)) return 'Animal Kingdom and Non-Chordates';
      if (/chordat/i.test(trimmed)) return 'Animal kingdom and Chordates';
      if (/locomotion/i.test(trimmed)) return 'Locomotion and Movement';
      if (/excretory/i.test(trimmed)) return 'Excretory Products and their Elimination';
      if (/biomolecule/i.test(trimmed)) return 'Biomolecules';
      if (/neural/i.test(trimmed)) return 'Neural Control and Coordination';
      if (/chemical\s*coordination/i.test(trimmed)) return 'Chemical Coordination and Integration';
      if (/human reproduction/i.test(trimmed)) return 'Human Reproduction';
      if (/reproductive health/i.test(trimmed)) return 'Reproductive Health';
      if (/health.*disease/i.test(trimmed)) return 'Human Health & Disease';
      if (/evolution/i.test(trimmed)) return 'Evolution';
      if (/biotechnology.*principles/i.test(trimmed)) return 'Biotechnology - Principles and Processes';
      if (/biotechnology.*applications/i.test(trimmed)) return 'Biotechnology and its Applications';
      if (/structural.*organi/i.test(trimmed) || /animal.*tissue/i.test(trimmed)) return 'Structural Organisation in Animals';
      if (/breathing/i.test(trimmed) || /respiratory/i.test(trimmed)) return 'Breathing and Exchange of Gases';
      if (/body\s*fluids?/i.test(trimmed) || /circulation/i.test(trimmed)) return 'Body Fluids and Circulation';
    }

    if (activeSubj === 'botany') {
      const normalized = normChapterKey(trimmed);
      const matched = BOTANY_STANDARD.find((ch) => normChapterKey(ch) === normalized);
      if (matched) return matched;
      if (/cell\s*:\s*the\s*unit\s*of\s*life/i.test(trimmed) || /cell\s+the\s+unit\s+of\s+life/i.test(trimmed)) return 'Cell: The Unit of Life';
      if (/cell\s*cycle/i.test(trimmed) || /cell\s*division/i.test(trimmed)) return 'Cell Cycle and Cell Division';
      if (/photosynthesis/i.test(trimmed)) return 'Photosynthesis in Higher Plants';
      if (/plant\s*growth/i.test(trimmed) || /growth.*development/i.test(trimmed)) return 'Plant Growth and Development';
      if (/morphology\s*of\s*flowering/i.test(trimmed)) return 'Morphology of Flowering Plants';
      if (/anatomy\s*of\s*flowering/i.test(trimmed)) return 'Anatomy of Flowering Plants';
      if (/plant\s*kingdom/i.test(trimmed)) return 'Plant Kingdom';
      if (/biological\s*classification/i.test(trimmed)) return 'Biological Classification';
      if (/living world/i.test(trimmed)) return 'The Living World';
      if (/sexual reproduction/i.test(trimmed)) return 'Sexual Reproduction in Flowering Plants';
      if (/principles.*inheritance/i.test(trimmed)) return 'Principles of Inheritance and Variation';
      if (/molecular.*inheritance/i.test(trimmed)) return 'Molecular Basis of Inheritance';
      if (/microbes/i.test(trimmed)) return 'Microbes in Human Welfare';
      if (/organism.*population/i.test(trimmed)) return 'Organisms and Populations';
      if (/ecosystem/i.test(trimmed)) return 'Ecosystem';
      if (/biodiversity/i.test(trimmed)) return 'Biodiversity and Conservation';
    }

    if (activeSubj === 'physics') {
      if (/basic\s*math/i.test(trimmed)) return 'Basic Maths';
      if (/unit(s)?\s*(and|&)?\s*dimension(s)?/i.test(trimmed)) return 'Units and dimensions';
      if (/unit(s)?\s*(and|&)?\s*measurement(s)?/i.test(trimmed)) return 'Units and Measurement';
      if (/^\s*electrostatics?\s*$/i.test(trimmed)) return 'Electrostatics';
      if (/^\s*capacit/i.test(trimmed)) return 'Capacitance';
      if (/electrostatic/i.test(trimmed)) return 'Electrostatics';
      if (/moving charges/i.test(trimmed)) return 'Moving Charges and Magnetism';
      if (/magnetism and matter/i.test(trimmed)) return 'Magnetism and Matter';
      if (/electromagnetic induction/i.test(trimmed)) return 'Electromagnetic Induction';
      if (/alternating current/i.test(trimmed)) return 'Alternating Current';
      if (/wave optics/i.test(trimmed)) return 'Wave Optics';
      if (/ray\s*optics/i.test(trimmed) || /geometrical\s*optics/i.test(trimmed)) return 'Ray Optics';
      if (/dual\s*nature/i.test(trimmed)) return 'Dual Nature of Matter';
      if (/semiconductor/i.test(trimmed)) return 'Semiconductor';
      if (/motion in (one|1)\s*dimension(s)?/i.test(trimmed) || /(one|1)\s*dimension/i.test(trimmed)) return 'Motion in one Dimension';
      if (/motion in straight line/i.test(trimmed)) return 'Motion in straight line';
      if (/motion in (two|2)\s*dimension(s)?/i.test(trimmed) || /two\s*dimension/i.test(trimmed)) return 'Motion in two dimension';
      if (/motion in a plane/i.test(trimmed)) return 'motion in a plane';
      if (/work\s*,?\s*(?:energy|power)\s*(?:and|&)?\s*(?:power|energy)/i.test(trimmed)) return 'Work, Energy and Power';
      if (/laws?\s*of\s*motion/i.test(trimmed)) return 'Laws of Motion';
      if (/units?\s*(and|&)?\s*dimensions?/i.test(trimmed)) return 'Units and dimensions';
      if (/mechanical properties of solids/i.test(trimmed) || /properties of solids/i.test(trimmed)) return 'Mechanical Properties of Solids';
      if (/kinetic\s*theory/i.test(trimmed)) return 'Kinetic Theory of Gases';
      if (/thermal\s*properties/i.test(trimmed)) return 'Thermal Properties of Matter';
      if (/properties\s*of\s*matter/i.test(trimmed)) return 'Properties of Matter';
      if (/oscillat/i.test(trimmed)) return 'Oscillations';
      if (/heat\s*and\s*thermo/i.test(trimmed) || /thermodyna/i.test(trimmed)) return 'Heat and Thermodynamics';
      if (/^\s*atomic\b/i.test(trimmed) || /^\s*atoms?\b/i.test(trimmed)) return 'Atomic';
      if (/^\s*nucle(ar|i)\b/i.test(trimmed) || /nucle(ar|i)/i.test(trimmed)) return 'Nuclear';
    }

    if (activeSubj === 'mathematics') {
      if (/permutation/i.test(trimmed)) return 'Permutations and Combinations';
      if (/trig[o]?nometric\s*equations?/i.test(trimmed)) return 'Trigonometric Equations';
      if (/trig[o]?nometric\s*ratios?/i.test(trimmed) || /trigonometr(y|ic)/i.test(trimmed)) return 'Trigonometric Ratios and Identities';
      if (/inverse\s*trig/i.test(trimmed)) return 'Inverse Trigonometric Functions';
      if (/area\s*(under|bounded|between|enclosed)\s*(by\s*)?(two\s*)?curves?/i.test(trimmed)) return 'Area Under Curves';
      if (/circles?/i.test(trimmed)) return 'Circles';
      if (/complex\s*numbers?/i.test(trimmed)) return 'Complex Numbers';
      if (/straight\s*lines?/i.test(trimmed) || /locus\s*of\s*a\s*moving\s*line/i.test(trimmed)) return 'Straight Lines';
      if (/(three|3)\s*dimensional\s*geometry/i.test(trimmed) || /3d\s*geometry/i.test(trimmed) || /lines?\s*in\s*3d/i.test(trimmed)) return 'Three Dimensional Geometry';
      if (/co[- ]?ordinate\s*geometry/i.test(trimmed)) return 'Coordinate Geometry';
      if (/determinants?/i.test(trimmed) || /system\s*of\s*linear\s*equations/i.test(trimmed)) return 'Determinants';
      if (/matrices|matrix/i.test(trimmed)) return 'Matrices';
      if (/continuity\s*(and|&)?\s*differentiability/i.test(trimmed) || /differentiability/i.test(trimmed)) return 'Continuity and Differentiability';
      if (/applications?\s*of\s*derivatives?/i.test(trimmed) || /tangents?\s*(and|&)?\s*normals?/i.test(trimmed) || /maxima\s*(and|&)?\s*minima/i.test(trimmed)) return 'Application of Derivatives';
      if (/indefinite\s*integrat/i.test(trimmed)) return 'Indefinite Integration';
      if (/definite\s*integrat/i.test(trimmed)) return 'Definite Integration';
      if (/differential\s*equations?/i.test(trimmed)) return 'Differential Equations';
      if (/functions?/i.test(trimmed) || /polynomial\s*functions?/i.test(trimmed)) return 'Functions';
      if (/quadratic\s*equations?/i.test(trimmed)) return 'Quadratic Equations';
      if (/sets?\s*(and|&)?\s*relations?/i.test(trimmed) || /^\s*sets?\s*$/i.test(trimmed) || /^\s*relations?\s*$/i.test(trimmed)) return 'Sets and Relations';
      if (/limits?/i.test(trimmed)) return 'Limits';
      if (/mathematical\s*reasoning/i.test(trimmed)) return 'Mathematical Reasoning';
      if (/mathematical\s*induction/i.test(trimmed) || /principle\s*of\s*mathematical\s*induction/i.test(trimmed)) return 'Mathematical Induction';
      if (/heights?\s*(and|&)?\s*distances?/i.test(trimmed)) return 'Heights and Distances';
      if (/properties\s*of\s*triangles?/i.test(trimmed) || /ex[- ]radii/i.test(trimmed) || /solution\s*of\s*triangles?/i.test(trimmed)) return 'Properties of Triangles';
      if (/binom[i]?al\s*theorems?/i.test(trimmed)) return 'Binomial Theorem';
      if (/sequences?\s*(and|&)?\s*series/i.test(trimmed) || /arithmetico[- ]geometric/i.test(trimmed) || /progressions?/i.test(trimmed)) return 'Sequences and Series';
      if (/vectors?([- ]algebra)?/i.test(trimmed) || /dot\s*product/i.test(trimmed) || /cross\s*product/i.test(trimmed) || /section\s*formula\s*&\s*vectors/i.test(trimmed)) return 'Vector-Algebra';
      if (/probability/i.test(trimmed)) return 'Probability';
      if (/statistics/i.test(trimmed)) return 'Statistics';
      if (/parabolas?/i.test(trimmed)) return 'Parabola';
      if (/ellipses?/i.test(trimmed)) return 'Ellipse';
      if (/hyperbolas?/i.test(trimmed)) return 'Hyperbola';
      if (/probability/i.test(trimmed)) return 'Probability';
      if (/matrices|matrix/i.test(trimmed)) return 'Matrices';
      if (/differential\s*equations?/i.test(trimmed)) return 'Differential Equations';
      if (/three\s*dimensional/i.test(trimmed) || /3d\s*geometry/i.test(trimmed)) return 'Three Dimensional Geometry';
    }

    if (trimmed === trimmed.toLowerCase()) {
      return trimmed.replace(/\b\w/g, (c) => c.toUpperCase());
    }
    return trimmed;
  };

  const getQuestionChapter = (q) => {
    if (!q) return 'General';
    const activeSubj = String(
      (category && category.toLowerCase() !== 'all' && category.toLowerCase() !== 'pyq' ? category : '') ||
      (category === 'PYQ' && pyqSubject && pyqSubject.toLowerCase() !== 'all' ? pyqSubject : '') ||
      q.subject ||
      q.subject_name ||
      q.category ||
      ''
    ).trim().toLowerCase();

    // 1. ZOOLOGY SCOPED RESOLUTION
    if (activeSubj === 'zoology') {
      const raw = (q.chapter_name || q.chapter || '').trim();
      const matched = ZOOLOGY_STANDARD_6.find((z) => normChapterKey(z) === normChapterKey(raw));
      if (matched) return matched;

      if (
        Number(q.chapter_id) === 273 ||
        Number(q.chapter_id) === 176 ||
        /non[- ]?chordate/i.test(raw) ||
        /non[- ]?chordate/i.test(q.topic || '')
      ) return 'Animal Kingdom and Non-Chordates';

      if (
        Number(q.chapter_id) === 275 ||
        (!/non[- ]?chordate/i.test(raw) && /chordat/i.test(raw)) ||
        (!/non[- ]?chordate/i.test(q.topic || '') && /chordat/i.test(q.topic || ''))
      ) return 'Animal kingdom and Chordates';

      if (
        Number(q.chapter_id) === 3 ||
        /locomotion/i.test(raw) ||
        /locomotion/i.test(q.topic || '')
      ) return 'Locomotion and Movement';

      if (
        Number(q.chapter_id) === 265 ||
        /excretory/i.test(raw) ||
        /excretory/i.test(q.topic || '')
      ) return 'Excretory Products and their Elimination';

      if (/biomolecule/i.test(raw) || /biomolecule/i.test(q.topic || '')) return 'Biomolecules';
      if (
        Number(q.chapter_id) === 4 ||
        Number(q.chapter_id) === 174 ||
        /neural/i.test(raw) ||
        /neural/i.test(q.topic || '')
      ) return 'Neural Control and Coordination';
      if (
        Number(q.chapter_id) === 271 ||
        Number(q.chapter_id) === 175 ||
        /chemical\s*coordination/i.test(raw) ||
        /chemical\s*coordination/i.test(q.topic || '')
      ) return 'Chemical Coordination and Integration';
      if (/reproductive\s*health/i.test(raw) || /reproductive\s*health/i.test(q.topic || '')) return 'Reproductive Health';
      if (/human\s*health|disease/i.test(raw) || /human\s*health|disease/i.test(q.topic || '')) return 'Human Health & Disease';
      if (/human\s*reproduction/i.test(raw) || /human\s*reproduction/i.test(q.topic || '')) return 'Human Reproduction';
      if (/evolution/i.test(raw) || /evolution/i.test(q.topic || '')) return 'Evolution';
      if (
        (Number(q.id) >= 13997 && Number(q.id) <= 14032) ||
        Number(q.chapter_id) === 213 ||
        /biotechnology.*principles/i.test(raw) ||
        /biotechnology.*principles/i.test(q.topic || '')
      ) return 'Biotechnology - Principles and Processes';
      if (/biotechnology.*applications/i.test(raw) || /biotechnology.*applications/i.test(q.topic || '')) return 'Biotechnology and its Applications';
      if (
        Number(q.chapter_id) === 229 ||
        Number(q.chapter_id) === 158 ||
        (Number(q.id) >= 15213 && Number(q.id) <= 15414) ||
        /structural\s*organi/i.test(raw) ||
        /animal\s*tissue/i.test(raw)
      ) return 'Structural Organisation in Animals';
      if (
        Number(q.chapter_id) === 231 ||
        Number(q.chapter_id) === 159 ||
        (Number(q.id) >= 15415 && Number(q.id) <= 15548) ||
        /breathing|respirat/i.test(raw)
      ) return 'Breathing and Exchange of Gases';
      if (
        Number(q.chapter_id) === 233 ||
        Number(q.chapter_id) === 160 ||
        (Number(q.id) >= 15549 && Number(q.id) <= 15693) ||
        /body\s*fluids?|circulation/i.test(raw)
      ) return 'Body Fluids and Circulation';

      return formatChapterName(raw, 'zoology');
    }

    // 2. BOTANY SCOPED RESOLUTION
    if (activeSubj === 'botany') {
      const raw = (q.chapter_name || q.chapter || '').trim();
      if (
        Number(q.chapter_id) === 237 ||
        Number(q.chapter_id) === 162 ||
        (Number(q.id) >= 15894 && Number(q.id) <= 16021) ||
        (Number(q.id) >= 7364 && Number(q.id) <= 7491) ||
        /morphology\s*of\s*flowering/i.test(raw) ||
        (q.chapter_name && /morphology\s*of\s*flowering/i.test(q.chapter_name)) ||
        (q.chapter && /morphology\s*of\s*flowering/i.test(q.chapter))
      ) return 'Morphology of Flowering Plants';

      if (
        Number(q.chapter_id) === 235 ||
        Number(q.chapter_id) === 161 ||
        (Number(q.id) >= 15694 && Number(q.id) <= 15893) ||
        (Number(q.id) >= 7164 && Number(q.id) <= 7363) ||
        /anatomy\s*of\s*flowering/i.test(raw) ||
        (q.chapter_name && /anatomy\s*of\s*flowering/i.test(q.chapter_name)) ||
        (q.chapter && /anatomy\s*of\s*flowering/i.test(q.chapter))
      ) return 'Anatomy of Flowering Plants';

      if (
        Number(q.chapter_id) === 227 ||
        Number(q.chapter_id) === 157 ||
        (Number(q.id) >= 15038 && Number(q.id) <= 15212) ||
        /plant\s*kingdom/i.test(raw)
      ) return 'Plant Kingdom';

      if (
        Number(q.chapter_id) === 261 ||
        Number(q.chapter_id) === 172 ||
        /photosynthesis/i.test(raw) ||
        (q.chapter_name && /photosynthesis/i.test(q.chapter_name)) ||
        (q.chapter && /photosynthesis/i.test(q.chapter))
      ) return 'Photosynthesis in Higher Plants';

      if (
        Number(q.chapter_id) === 263 ||
        Number(q.chapter_id) === 173 ||
        /respiration\s*in\s*plants/i.test(raw) ||
        (q.chapter_name && /respiration\s*in\s*plants/i.test(q.chapter_name)) ||
        (q.chapter && /respiration\s*in\s*plants/i.test(q.chapter))
      ) return 'Respiration in Plants';

      if (
        Number(q.chapter_id) === 225 ||
        Number(q.chapter_id) === 156 ||
        (Number(q.id) >= 14778 && Number(q.id) <= 15037) ||
        /biological\s*classification/i.test(raw)
      ) return 'Biological Classification';

      if (
        Number(q.chapter_id) === 221 ||
        Number(q.chapter_id) === 129 ||
        /^\s*the living world\s*$/i.test(raw)
      ) return 'The Living World';

      if (
        (Number(q.id) >= 6151 && Number(q.id) <= 6553) ||
        [6503, 6504, 6507, 6508, 6509, 6511, 6513, 6514, 6516, 6519].includes(Number(q.id)) ||
        /molecular.*inheritance/i.test(raw)
      ) return 'Molecular Basis of Inheritance';

      return formatChapterName(raw, 'botany');
    }

    // 3. CHEMISTRY SCOPED RESOLUTION
    if (activeSubj === 'chemistry') {
      const raw = (q.chapter_name || q.chapter || '').trim();
      if (
        Number(q.chapter_id) === 166 ||
        Number(q.chapter_id) === 247 ||
        /p[- ]?block.*?(13|14|gr.*13|group.*13)/i.test(raw) ||
        /p[- ]?block.*?(13|14|gr.*13|group.*13)/i.test(q.topic || '')
      ) return 'The p-Block Elements (Gr. 13 & 14)';

      if (
        Number(q.chapter_id) === 22 ||
        Number(q.chapter_id) === 184 ||
        /^\s*thermodynamics\s*$/i.test(raw)
      ) return 'Thermodynamics';

      if (
        Number(q.chapter_id) === 128 ||
        Number(q.chapter_id) === 185 ||
        Number(q.chapter_id) === 40 ||
        /redox\s*reactions?/i.test(raw)
      ) return 'Redox Reactions';

      if (
        (Number(q.id) >= 14041 && Number(q.id) <= 14170) ||
        Number(q.chapter_id) === 127 ||
        Number(q.chapter_id) === 95 ||
        Number(q.chapter_id) === 223 ||
        /some basic concepts? of chemistry/i.test(raw) ||
        /mole concept/i.test(raw)
      ) return 'Some Basic Concepts of Chemistry';

      if (
        (Number(q.id) >= 14171 && Number(q.id) <= 14326) ||
        Number(q.chapter_id) === 77 ||
        Number(q.chapter_id) === 96 ||
        Number(q.chapter_id) === 16 ||
        /structure of atoms?/i.test(raw) ||
        /atomic structure/i.test(raw)
      ) return 'Structure of Atom';

      if (
        Number(q.chapter_id) === 10 ||
        Number(q.chapter_id) === 155 ||
        Number(q.chapter_id) === 83 ||
        Number(q.chapter_id) === 68 ||
        (Number(q.id) >= 14591 && Number(q.id) <= 14777) ||
        (Number(q.id) >= 6061 && Number(q.id) <= 6247 && (Number(q.chapter_id) === 155 || /periodic/i.test(q.chapter || ''))) ||
        /classification of elements|periodic\s*table|periodicity/i.test(raw)
      ) return 'Periodic Table and Periodicity';

      if (
        Number(q.chapter_id) === 12 ||
        Number(q.chapter_id) === 38 ||
        Number(q.chapter_id) === 60 ||
        /chemical\s*bonding|bonding/i.test(raw)
      ) return 'Chemical Bonding';

      if (
        Number(q.chapter_id) === 11 ||
        Number(q.chapter_id) === 139 ||
        /chemical\s*equilibrium/i.test(raw)
      ) return 'Chemical Equilibrium';

      if (
        Number(q.chapter_id) === 13 ||
        Number(q.chapter_id) === 205 ||
        /ionic\s*equilibrium/i.test(raw)
      ) return 'Ionic Equilibrium';

      if (
        (Number(q.id) >= 14327 && Number(q.id) <= 14590) ||
        (Number(q.chapter_id) === 73 && Number(q.id) >= 5797 && Number(q.id) <= 6060) ||
        Number(q.chapter_id) === 146 ||
        /equilibrium/i.test(raw)
      ) return 'Equilibrium';

      if (
        Number(q.chapter_id) === 37 ||
        Number(q.chapter_id) === 150 ||
        /^\s*solutions?\s*$/i.test(raw)
      ) return 'Solutions';

      if (
        Number(q.chapter_id) === 36 ||
        Number(q.chapter_id) === 133 ||
        /^\s*biomolecules?\s*$/i.test(raw)
      ) return 'Biomolecules';

      if (Number(q.chapter_id) === 15 || Number(q.chapter_id) === 126 || /^\s*electrochemistry\s*$/i.test(raw)) return 'Electrochemistry';
      if (
        Number(q.chapter_id) === 14 ||
        Number(q.chapter_id) === 21 ||
        /chemical\s*kinetics|kinetics/i.test(raw)
      ) return 'Chemical Kinetics';
      if (Number(q.chapter_id) === 34 || /^\s*haloalkanes and haloarenes\s*$/i.test(raw)) return 'Haloalkanes and Haloarenes';
      if (
        Number(q.chapter_id) === 204 ||
        Number(q.chapter_id) === 151 ||
        /d[- ]?(and|&)?[- ]?f[- ]block/i.test(raw)
      ) return 'The d- and f-Block Elements';
      if (
        Number(q.chapter_id) === 209 ||
        Number(q.chapter_id) === 72 ||
        Number(q.chapter_id) === 88 ||
        /coordination\s*compounds?/i.test(raw)
      ) return 'Coordination Compounds';
      if (
        Number(q.chapter_id) === 23 ||
        Number(q.chapter_id) === 107 ||
        /^\s*(the\s*)?p[- ]?block(\s*elements?)?\s*$/i.test(raw)
      ) return 'The p-Block Elements';
      if (
        Number(q.chapter_id) === 167 ||
        Number(q.chapter_id) === 249 ||
        /basics?\s*of\s*organic|organic chemistry.*basic|some basic concepts? of organic|principles and techniques|basic principles.*organic/i.test(raw)
      ) return 'Basics of Organic Chemistry';
      if (
        Number(q.chapter_id) === 168 ||
        Number(q.chapter_id) === 164 ||
        /^\s*hydrocarbons?\s*$/i.test(raw)
      ) return 'Hydrocarbons';

      return formatChapterName(raw, 'chemistry');
    }

    // 4. PHYSICS SCOPED RESOLUTION
    if (activeSubj === 'physics') {
      const raw = (q.chapter_name || q.chapter || '').trim();
      const chId = Number(q.chapter_id);

      if (
        /basic\s*math/i.test(raw) ||
        chId === 269 ||
        chId === 220
      ) return 'Basic Maths';

      if (
        /unit(s)?\s*(and|&)?\s*dimension(s)?/i.test(raw) ||
        chId === 218
      ) return 'Units and dimensions';

      if (
        /unit(s)?\s*(and|&)?\s*measurement(s)?/i.test(raw) ||
        chId === 124 ||
        chId === 74
      ) return 'Units and Measurement';

      if (
        /motion in (a )?straight line/i.test(raw) ||
        chId === 187
      ) return 'Motion in straight line';

      if (
        /work\s*,?\s*(?:energy|power)\s*(?:and|&)?\s*(?:power|energy)/i.test(raw) ||
        chId === 26
      ) return 'Work, Energy and Power';

      if (
        /motion in (one|1)\s*dimension(s)?/i.test(raw) ||
        /(one|1)\s*dimension/i.test(raw)
      ) return 'Motion in one Dimension';

      if (
        /motion in (two|2)\s*dimension(s)?/i.test(raw) ||
        /two\s*dimension/i.test(raw) ||
        chId === 217
      ) return 'Motion in two dimension';

      if (
        /motion in a plane/i.test(raw) ||
        chId === 72
      ) return 'motion in a plane';

      if (
        /laws of motion/i.test(raw) ||
        chId === 27 ||
        chId === 25
      ) return 'Laws of Motion';

      if (
        /work,?\s*energy/i.test(raw) ||
        chId === 119
      ) return 'Work, Energy and Power';

      if (
        /center of mass/i.test(raw) ||
        chId === 303
      ) return 'Center of Mass and Collision';

      if (
        /rotational/i.test(raw) ||
        chId === 62 ||
        chId === 189 ||
        chId === 197
      ) return 'Rotational Motion';

      if (
        /gravitation/i.test(raw) ||
        chId === 190
      ) return 'Gravitation';

      if (
        /mechanical properties of solids/i.test(raw) ||
        /properties of solids/i.test(raw) ||
        chId === 136
      ) return 'Mechanical Properties of Solids';

      if (
        /kinetic theory of gases/i.test(raw) ||
        /kinetic theory/i.test(raw) ||
        chId === 219 ||
        chId === 140
      ) return 'Kinetic Theory of Gases';

      if (
        /thermal\s*properties/i.test(raw) ||
        chId === 191 ||
        chId === 139 ||
        (Number(q.id) >= 10227 && Number(q.id) <= 10421) ||
        ((!raw || /properties\s*of\s*matter/i.test(raw)) && (
          /thermal/i.test(q.topic || '') ||
          /thermometry/i.test(q.topic || '') ||
          /calorimetry/i.test(q.topic || '')
        ))
      ) return 'Thermal Properties of Matter';

      if (
        /properties\s*of\s*matter/i.test(raw) ||
        chId === 307
      ) return 'Properties of Matter';

      if (
        /oscillat/i.test(raw) ||
        chId === 152 ||
        chId === 22
      ) return 'Oscillations';

      if (
        /^waves?$/i.test(raw) ||
        chId === 305
      ) return 'Waves';

      if (
        /heat\s*and\s*thermo/i.test(raw) ||
        /thermodyna/i.test(raw) ||
        chId === 309
      ) return 'Heat and Thermodynamics';

      if (
        /^\s*vectors?\s*$/i.test(raw) ||
        chId === 267
      ) return 'Vector';

      if (
        /capacit/i.test(raw) ||
        chId === 311
      ) return 'Capacitance';

      if (
        chId === 194 ||
        /magnetism and matter/i.test(raw) ||
        (chId === 106 && /magnet/i.test(raw))
      ) return 'Magnetism and Matter';

      if (
        (chId === 106 && !/magnet/i.test(raw)) ||
        chId === 142 ||
        chId === 67 ||
        (Number(q.id) >= 14033 && Number(q.id) <= 14040) ||
        [2555, 2556, 5496, 5497, 5498, 5499, 5500, 5501, 5502, 5503, 10812, 10987, 10988].includes(Number(q.id)) ||
        /electrostatic/i.test(raw)
      ) return 'Electrostatics';

      if (
        chId === 195 ||
        chId === 144 ||
        /electromagnetic induction/i.test(raw)
      ) return 'Electromagnetic Induction';

      if (
        (Number(q.id) >= 11162 && Number(q.id) <= 11339) ||
        chId === 193 ||
        chId === 143 ||
        /moving charges/i.test(raw)
      ) return 'Moving Charges and Magnetism';

      if (
        chId === 24 ||
        chId === 69 ||
        /current electricity/i.test(raw)
      ) return 'Current Electricity';

      if (
        chId === 19 ||
        /electromagnetic waves/i.test(raw)
      ) return 'Electromagnetic Waves';

      if (
        chId === 197 ||
        chId === 145 ||
        /alternating current/i.test(raw)
      ) return 'Alternating Current';

      if (
        chId === 201 ||
        chId === 147 ||
        chId === 108 ||
        chId === 70 ||
        /^\s*nucle(ar|i)\b/i.test(raw) ||
        /nucle(ar|i)/i.test(raw) ||
        /nucle(ar|i)/i.test(q.chapter || '') ||
        /nucle(ar|i)/i.test(q.topic || '')
      ) return 'Nuclear';

      if (
        chId === 31 ||
        /wave optics/i.test(raw)
      ) return 'Wave Optics';

      if (
        (chId === 198 && /ray|optics/i.test(raw)) ||
        chId === 202 ||
        /ray\s*optics/i.test(raw) ||
        /geometrical\s*optics/i.test(raw)
      ) return 'Ray Optics';

      if (
        chId === 196 ||
        chId === 30 ||
        chId === 38 ||
        chId === 203 ||
        /dual\s*nature/i.test(raw)
      ) return 'Dual Nature of Matter';

      if (
        chId === 77 ||
        chId === 114 ||
        /semiconductor/i.test(raw)
      ) return 'Semiconductor';

      if (
        chId === 199 ||
        /^\s*atomic\b/i.test(raw) ||
        /^\s*atoms?\b/i.test(raw)
      ) return 'Atomic';

      if (/magnetism\s*(&|and)\s*electromagnetic induction/i.test(raw)) {
        const text = `${q.topic || ''} ${q.question_text || ''}`;
        if (/biot|savart|lorentz|cyclotron|solenoid|toroid|galvanometer|ampere|magnetic field|moving charge/i.test(text)) return 'Moving Charges and Magnetism';
        if (/faraday|lenz|induct|eddy/i.test(text)) return 'Electromagnetic Induction';
        if (/bar magnet|magnetic dipole|earth.*magnetism|dia|para|ferro|hysteresis|curie/i.test(text)) return 'Magnetism and Matter';
        return 'Moving Charges and Magnetism';
      }

      return formatChapterName(raw, 'physics');
    }

    // 5. MATHEMATICS SCOPED RESOLUTION
    if (activeSubj === 'mathematics') {
      let raw = (q.chapter_name || q.chapter || '').trim();
      const tp = (q.topic || '').trim();

      // Guard against foreign names from other subjects (Zoology, Chemistry, Physics, Botany)
      if (/neural|breathing|photosynthesis|solutions|work,\s*power|kinematics|simple\s*harmonic/i.test(raw)) {
        raw = tp || '';
      }
      if (/three\s*dimensional/i.test(raw) || /3d\s*geometry/i.test(raw) || Number(q.chapter_id) === 98) {
        return 'Three Dimensional Geometry';
      }
      if (/probability/i.test(raw) || Number(q.chapter_id) === 301) {
        return 'Probability';
      }
      if (/differential\s*equations?/i.test(raw) || Number(q.chapter_id) === 99) {
        return 'Differential Equations';
      }
      if (/matrices|matrix/i.test(raw) || Number(q.chapter_id) === 299) {
        return 'Matrices';
      }
      if (/sequences?\s*and\s*series/i.test(raw) || /sequence|series/i.test(raw) || Number(q.chapter_id) === 105) {
        return 'Sequences and Series';
      }
      if (/binomial\s*theorem/i.test(raw) || Number(q.chapter_id) === 181) {
        return 'Binomial Theorem';
      }
      if (/vector\s*algebra/i.test(raw) || Number(q.chapter_id) === 282) {
        return 'Vector-Algebra';
      }
      if (/straight\s*lines?/i.test(raw) || Number(q.chapter_id) === 79) {
        return 'Straight Lines';
      }
      if (/statistics/i.test(raw) || Number(q.chapter_id) === 292) {
        return 'Statistics';
      }
      if (/parabolas?/i.test(raw) || Number(q.chapter_id) === 244) {
        return 'Parabola';
      }
      return formatChapterName(raw || tp, 'mathematics');
    }

    const raw = (q.chapter_name || q.chapter || 'General').trim() || 'General';
    return formatChapterName(raw, activeSubj);
  };

  const chaptersWithCounts = useMemo(() => {
    const isChemistry = category?.toLowerCase() === 'chemistry';
    const isZoology = category?.toLowerCase() === 'zoology';
    const isBotany = category?.toLowerCase() === 'botany';
    const map = new Map();

    if (isChemistry) {
      CHEMISTRY_STANDARD_11.forEach((ch) => {
        map.set(ch.toLowerCase(), { name: ch, count: 0, arCount: 0 });
      });
    } else if (isZoology) {
      ZOOLOGY_STANDARD_6.forEach((ch) => {
        map.set(ch.toLowerCase(), { name: ch, count: 0, arCount: 0 });
      });
    } else if (isBotany) {
      BOTANY_STANDARD.forEach((ch) => {
        map.set(ch.toLowerCase(), { name: ch, count: 0, arCount: 0 });
      });
    }

    (questions || []).forEach((q) => {
      const formatted = getQuestionChapter(q);
      const key = formatted.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { name: formatted, count: 0, arCount: 0 });
      }
      const entry = map.get(key);
      entry.count += 1;
      if (isAssertionReason(q)) {
        entry.arCount = (entry.arCount || 0) + 1;
      }
    });

    if (isChemistry) {
      const list = CHEMISTRY_STANDARD_11.map((ch) => {
        const item = map.get(ch.toLowerCase());
        return item || { name: ch, count: 0, arCount: 0 };
      });
      const standardKeys = new Set(CHEMISTRY_STANDARD_11.map((c) => c.toLowerCase()));
      for (const [key, val] of map.entries()) {
        if (!standardKeys.has(key) && val.count > 0 && val.name.toLowerCase() !== 'general') {
          list.push(val);
        }
      }
      return list;
    }

    if (isZoology) {
      const list = ZOOLOGY_STANDARD_6.map((ch) => {
        const item = map.get(ch.toLowerCase());
        return item || { name: ch, count: 0, arCount: 0 };
      });
      const standardKeys = new Set(ZOOLOGY_STANDARD_6.map((c) => c.toLowerCase()));
      for (const [key, val] of map.entries()) {
        if (!standardKeys.has(key) && val.count > 0 && val.name.toLowerCase() !== 'general') {
          list.push(val);
        }
      }
      return list;
    }

    if (isBotany) {
      const list = BOTANY_STANDARD.map((ch) => {
        const item = map.get(ch.toLowerCase());
        return item || { name: ch, count: 0, arCount: 0 };
      });
      const standardKeys = new Set(BOTANY_STANDARD.map((c) => c.toLowerCase()));
      for (const [key, val] of map.entries()) {
        if (!standardKeys.has(key) && val.count > 0 && val.name.toLowerCase() !== 'general') {
          list.push(val);
        }
      }
      return list;
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.name.toLowerCase() === 'general') return 1;
      if (b.name.toLowerCase() === 'general') return -1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  }, [questions, category, CHEMISTRY_STANDARD_11, ZOOLOGY_STANDARD_6, BOTANY_STANDARD]);

  const totalArInSubject = useMemo(() => {
    return (questions || []).filter(isAssertionReason).length;
  }, [questions]);

  const displayedChapters = useMemo(() => {
    if (!chapterSearch.trim()) return chaptersWithCounts;
    const query = chapterSearch.toLowerCase().trim();
    return chaptersWithCounts.filter((c) => c.name.toLowerCase().includes(query));
  }, [chaptersWithCounts, chapterSearch]);

  const handleSelectChapter = (chapterName) => {
    if (!chapterName) return;
    setSelectedChapter((prev) => (prev.toLowerCase() === chapterName.toLowerCase() ? 'all' : chapterName));
  };

  const checkSliderScroll = () => {
    const el = chapterSliderRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanScrollLeft(scrollLeft > 6);
    setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 6);
  };

  const slideChapters = (direction) => {
    const el = chapterSliderRef.current;
    if (!el) return;
    const scrollDistance = Math.max(260, Math.floor(el.clientWidth * 0.65));
    el.scrollBy({
      left: direction === 'left' ? -scrollDistance : scrollDistance,
      behavior: 'smooth',
    });
    setTimeout(checkSliderScroll, 350);
  };

  const statusCounts = useMemo(() => {
    let baseList = questions || [];
    if (selectedChapter && selectedChapter !== 'all') {
      const targetNorm = normChapterKey(selectedChapter);
      baseList = baseList.filter((q) => {
        const ch = getQuestionChapter(q);
        return normChapterKey(ch) === targetNorm;
      });
    }
    if (typeFilter === 'assertion_reason') {
      baseList = baseList.filter(isAssertionReason);
    } else if (typeFilter === 'mcq') {
      baseList = baseList.filter(isMCQ);
    } else if (typeFilter === 'numerical') {
      baseList = baseList.filter(isNumerical);
    }
    let total = baseList.length;
    let chosen = 0;
    let available = 0;
    baseList.forEach((q) => {
      const isChosen = q.status === 'already_chosen';
      if (isChosen) chosen++;
      else available++;
    });
    return { total, chosen, available };
  }, [questions, selectedChapter, typeFilter]);

  const typeCounts = useMemo(() => {
    let baseList = questions || [];
    if (selectedChapter && selectedChapter !== 'all') {
      const targetNorm = normChapterKey(selectedChapter);
      baseList = baseList.filter((q) => {
        const ch = getQuestionChapter(q);
        return normChapterKey(ch) === targetNorm;
      });
    }
    if (statusFilter === 'already_chosen') {
      baseList = baseList.filter((q) => q.status === 'already_chosen');
    } else if (statusFilter === 'available') {
      baseList = baseList.filter((q) => q.status !== 'already_chosen');
    }

    let total = baseList.length;
    let arCount = 0;
    let mcqCount = 0;
    let numCount = 0;

    baseList.forEach((q) => {
      if (isAssertionReason(q)) arCount++;
      else if (isNumerical(q)) numCount++;
      else mcqCount++;
    });

    return { total, arCount, mcqCount, numCount };
  }, [questions, selectedChapter, statusFilter]);

  const filteredQuestions = useMemo(() => {
    let list = questions || [];
    if (statusFilter === 'already_chosen') {
      list = list.filter((q) => q.status === 'already_chosen');
    } else if (statusFilter === 'available') {
      list = list.filter((q) => q.status !== 'already_chosen');
    }
    if (selectedChapter && selectedChapter !== 'all') {
      const targetNorm = normChapterKey(selectedChapter);
      list = list.filter((q) => {
        const ch = getQuestionChapter(q);
        return normChapterKey(ch) === targetNorm;
      });
    }
    if (typeFilter === 'assertion_reason') {
      list = list.filter(isAssertionReason);
    } else if (typeFilter === 'mcq') {
      list = list.filter(isMCQ);
    } else if (typeFilter === 'numerical') {
      list = list.filter(isNumerical);
    }
    return list;
  }, [questions, statusFilter, selectedChapter, typeFilter]);

  const isAllArSelected = useMemo(() => {
    let baseList = questions || [];
    if (selectedChapter && selectedChapter !== 'all') {
      const targetNorm = normChapterKey(selectedChapter);
      baseList = baseList.filter((q) => {
        const ch = getQuestionChapter(q);
        return normChapterKey(ch) === targetNorm;
      });
    }
    const arQuestions = baseList.filter(isAssertionReason);
    if (arQuestions.length === 0) return false;
    return arQuestions.every((q) => selectedQuestionIds.includes(q.id));
  }, [questions, selectedChapter, selectedQuestionIds]);

  const handleSelectAllAR = () => {
    let baseList = questions || [];
    if (selectedChapter && selectedChapter !== 'all') {
      const targetNorm = normChapterKey(selectedChapter);
      baseList = baseList.filter((q) => {
        const ch = getQuestionChapter(q);
        return normChapterKey(ch) === targetNorm;
      });
    }
    const arQuestions = baseList.filter(isAssertionReason);
    if (arQuestions.length === 0) {
      toast.info('No Assertion-Reason questions found in this chapter.');
      return;
    }
    const arIds = arQuestions.map((q) => q.id);
    const allSelected = arIds.every((id) => selectedQuestionIds.includes(id));

    if (allSelected) {
      setSelectedQuestionIds((prev) => prev.filter((id) => !arIds.includes(id)));
      setSelectedQuestionsMap((prev) => {
        const next = { ...prev };
        arIds.forEach((id) => delete next[id]);
        return next;
      });
      toast.info(`Deselected ${arIds.length} Assertion-Reason questions.`);
    } else {
      setSelectedQuestionIds((prev) => Array.from(new Set([...prev, ...arIds])));
      setSelectedQuestionsMap((prev) => {
        const next = { ...prev };
        arQuestions.forEach((q) => { next[q.id] = q; });
        return next;
      });
      const chapterLabel = selectedChapter !== 'all' ? selectedChapter : category;
      toast.success(`Selected all ${arQuestions.length} Assertion-Reason questions from ${chapterLabel}!`);
    }
  };

  const _unusedFiltered = () => { }; /*
    if (statusFilter === 'all') return questions;
    if (statusFilter === 'already_chosen') {
      return (questions || []).filter((q) => q.status === 'already_chosen');
    }
    if (statusFilter === 'available') {
      return (questions || []).filter((q) => q.status !== 'already_chosen');
    }
    return questions;
  */

  const selectedAlreadyChosenCount = useMemo(() => {
    return selectedQuestionsList.filter((q) => q.status === 'already_chosen').length;
  }, [selectedQuestionsList]);

  const toggleSelectQuestion = (q) => {
    setSelectedQuestionIds((prev) => {
      const exists = prev.includes(q.id);
      if (exists) {
        return prev.filter((id) => id !== q.id);
      } else {
        return [...prev, q.id];
      }
    });
    setSelectedQuestionsMap((prev) => {
      const next = { ...prev };
      if (next[q.id]) {
        delete next[q.id];
      } else {
        next[q.id] = q;
      }
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    const visibleIds = (filteredQuestions || []).map((q) => q.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedQuestionIds.includes(id));
    if (allSelected) {
      setSelectedQuestionIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
      setSelectedQuestionsMap((prev) => {
        const next = { ...prev };
        visibleIds.forEach((id) => delete next[id]);
        return next;
      });
    } else {
      const newIdsSet = new Set([...selectedQuestionIds, ...visibleIds]);
      setSelectedQuestionIds(Array.from(newIdsSet));
      setSelectedQuestionsMap((prev) => {
        const next = { ...prev };
        (filteredQuestions || []).forEach((q) => { next[q.id] = q; });
        return next;
      });
    }
  };

  const handleClearSelection = () => {
    setSelectedQuestionIds([]);
    setSelectedQuestionsMap({});
  };

  const openCreateTestModal = () => {
    if (selectedQuestionIds.length === 0) {
      if (filteredQuestions.length > 0) {
        handleSelectAllVisible();
        toast.info(selectedChapter !== 'all' ? `Selected all ${filteredQuestions.length} questions in ${selectedChapter}. Click 'Create Test' again to proceed.` : `Selected all ${questions.length} questions in ${category}. Click 'Create Test' again to proceed.`);
      } else {
        toast.error('Please select at least one question from the bank');
      }
      return;
    }
    const list = selectedQuestionIds.map((id) => selectedQuestionsMap[id]).filter(Boolean);
    const cats = Array.from(new Set(list.map((q) => q.category || q.subject).filter(Boolean)));
    const chapters = Array.from(new Set(list.map((q) => q.chapter || q.topic).filter(Boolean)));

    const defaultTitle = cats.length > 0
      ? `${cats.join(' & ')} Practice Test`
      : 'Practice Test from Question Bank';

    const defaultSyllabus = chapters.length > 0
      ? chapters.slice(0, 8).join(', ')
      : (cats.join(', ') || 'Comprehensive Syllabus');

    const totalQCount = selectedQuestionIds.length;
    const calculatedMarks = totalQCount * 4;
    const isNeet = totalQCount === 180 || defaultTitle.toUpperCase().includes('NEET');

    setTestForm({
      test_name: defaultTitle,
      test_type: isNeet ? 'NEET' : 'AIETS',
      test_date: new Date().toISOString().slice(0, 10),
      start_time: '09:00:00',
      end_time: '12:00:00',
      duration_minutes: 180,
      max_marks: calculatedMarks,
      syllabus: defaultSyllabus,
      is_published: true,
    });
    setCreateTestModalOpen(true);
  };

  const handleCreateTestSubmit = async (e) => {
    e.preventDefault();
    if (!testForm.test_name.trim()) {
      toast.error('Please enter a test title');
      return;
    }
    setCreatingTest(true);
    try {
      const totalMarks = selectedQuestionIds.length * 4;
      const payload = {
        ...testForm,
        max_marks: Number(testForm.max_marks) || totalMarks,
        start_time: testForm.start_time.length === 5 ? `${testForm.start_time}:00` : testForm.start_time,
        end_time: testForm.end_time.length === 5 ? `${testForm.end_time}:00` : testForm.end_time,
      };

      const res = await adminService.createTest(payload);
      const createdTest = res?.test || res;
      const testId = createdTest?.id;
      if (!testId) {
        throw new Error('Test creation failed: missing test ID');
      }

      const CANONICAL_ORDER = ['physics', 'chemistry', 'botany', 'zoology', 'mathematics', 'biology'];
      const getSubjRank = (s) => {
        const lower = String(s || '').toLowerCase();
        const idx = CANONICAL_ORDER.findIndex((subj) => lower.includes(subj));
        return idx !== -1 ? idx : 999;
      };
      const sortedSelectedIds = [...selectedQuestionIds].sort((a, b) => {
        const qA = selectedQuestionsMap[a];
        const qB = selectedQuestionsMap[b];
        const rankA = getSubjRank(qA?.subject || qA?.category);
        const rankB = getSubjRank(qB?.subject || qB?.category);
        if (rankA !== rankB) return rankA - rankB;
        return a - b;
      });

      await questionBankService.bulkImportToAssessment(testId, {
        ids: sortedSelectedIds,
      });

      setQuestions((prev) =>
        prev.map((q) =>
          selectedQuestionIds.includes(q.id)
            ? {
              ...q,
              status: 'already_chosen',
              test_count: (q.test_count || 0) + 1,
              used_in_tests: [
                ...(q.used_in_tests || []),
                { assessment_id: testId, test_name: testForm.test_name }
              ]
            }
            : q
        )
      );

      toast.success(`Test "${testForm.test_name}" created with ${selectedQuestionIds.length} questions!`);
      setCreateTestModalOpen(false);
      handleClearSelection();
      navigate(`/admin/assessments/${testId}`);
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || 'Failed to create test');
    } finally {
      setCreatingTest(false);
    }
  };

  const openAddToExistingTestModal = async () => {
    if (selectedQuestionIds.length === 0) {
      toast.error('Please select at least one question first');
      return;
    }
    setAddToTestModalOpen(true);
    setLoadingExistingTests(true);
    try {
      const tests = await adminService.tests();
      const list = Array.isArray(tests) ? tests : [];
      setExistingTestsList(list);
      if (list.length > 0) {
        setSelectedExistingTestId(list[0].id);
      }
    } catch (err) {
      toast.error('Failed to load existing tests');
    } finally {
      setLoadingExistingTests(false);
    }
  };

  const handleAddToExistingTestSubmit = async (e) => {
    e.preventDefault();
    if (!selectedExistingTestId) {
      toast.error('Please select a target test');
      return;
    }
    setAddingToTest(true);
    try {
      const CANONICAL_ORDER = ['physics', 'chemistry', 'botany', 'zoology', 'mathematics', 'biology'];
      const getSubjRank = (s) => {
        const lower = String(s || '').toLowerCase();
        const idx = CANONICAL_ORDER.findIndex((subj) => lower.includes(subj));
        return idx !== -1 ? idx : 999;
      };
      const sortedSelectedIds = [...selectedQuestionIds].sort((a, b) => {
        const qA = selectedQuestionsMap[a];
        const qB = selectedQuestionsMap[b];
        const rankA = getSubjRank(qA?.subject || qA?.category);
        const rankB = getSubjRank(qB?.subject || qB?.category);
        if (rankA !== rankB) return rankA - rankB;
        return a - b;
      });

      await questionBankService.bulkImportToAssessment(selectedExistingTestId, {
        ids: sortedSelectedIds,
      });
      const targetTest = existingTestsList.find((t) => t.id === Number(selectedExistingTestId));
      setQuestions((prev) =>
        prev.map((q) =>
          selectedQuestionIds.includes(q.id)
            ? {
              ...q,
              status: 'already_chosen',
              test_count: (q.test_count || 0) + 1,
              used_in_tests: [
                ...(q.used_in_tests || []),
                { assessment_id: selectedExistingTestId, test_name: targetTest?.test_name || 'Test' }
              ]
            }
            : q
        )
      );
      toast.success(`Imported ${selectedQuestionIds.length} question(s) into "${targetTest?.test_name || 'Test'}"!`);
      setAddToTestModalOpen(false);
      handleClearSelection();
      navigate(`/admin/assessments/${selectedExistingTestId}`);
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || 'Failed to import into test');
    } finally {
      setAddingToTest(false);
    }
  };

  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState(BANK_CSV_TEMPLATE);
  const [uploading, setUploading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const fileRef = useRef(null);

  // Modal & Form States
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deleteQuestionId, setDeleteQuestionId] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteAllModalOpen, setDeleteAllModalOpen] = useState(false);
  const [deleteAllScope, setDeleteAllScope] = useState('category'); // 'category' | 'all'
  const [deletingAll, setDeletingAll] = useState(false);
  const [form, setForm] = useState({
    question_type: 'mcq',
    question_text: '',
    options: 'A|B|C|D',
    correct_index: 0,
    correct_indices_str: '',
    numeric_answer: '',
    numerical_tolerance: 0.01,
    solution: '',
    explanation_url: '',
  });

  const [subjectsList, setSubjectsList] = useState([]);
  const [chaptersList, setChaptersList] = useState([]);
  const [customChapterMode, setCustomChapterMode] = useState(false);

  // PDF Upload States
  const [pdfOpen, setPdfOpen] = useState(false);
  const [pdfFile, setPdfFile] = useState(null);
  const [answerKeyFile, setAnswerKeyFile] = useState(null);
  const [pdfCategory, setPdfCategory] = useState('auto');
  const [pdfPyqSubject, setPdfPyqSubject] = useState('Botany');
  const [pdfSubjectId, setPdfSubjectId] = useState('');
  const [pdfChapter, setPdfChapter] = useState('auto');
  const [pdfChapterId, setPdfChapterId] = useState('');
  const [pdfChaptersList, setPdfChaptersList] = useState([]);
  const [pdfChaptersLoading, setPdfChaptersLoading] = useState(false);
  const [pdfCustomChapterMode, setPdfCustomChapterMode] = useState(false);
  const [pdfCustomChapter, setPdfCustomChapter] = useState('');
  const [pdfExamType, setPdfExamType] = useState('NEET');
  const [pdfMarks, setPdfMarks] = useState(4);
  const [pdfDifficulty, setPdfDifficulty] = useState('medium');
  const [pdfIncludeAnswers, setPdfIncludeAnswers] = useState(true);
  const [pdfPageRange, setPdfPageRange] = useState('');
  const [pdfUploading, setPdfUploading] = useState(false);
  const [pdfProgressStatus, setPdfProgressStatus] = useState('');
  const [pdfSuccessData, setPdfSuccessData] = useState(null);
  const pdfInputRef = useRef(null);
  const answerKeyInputRef = useRef(null);

  const handlePdfExamTypeChange = (type) => {
    setPdfExamType(type);
    let nextCat = pdfCategory;
    if (type === 'JEE' && (nextCat === 'Botany' || nextCat === 'Zoology')) {
      nextCat = 'Physics';
    } else if (type === 'NEET' && nextCat === 'Mathematics') {
      nextCat = 'Physics';
    }
    setPdfCategory(nextCat);
    if (nextCat === 'PYQ') {
      const defaultSub = type === 'JEE' ? 'Mathematics' : 'Botany';
      setPdfPyqSubject(defaultSub);
    }
  };

  const openPdfModal = () => {
    setPdfFile(null);
    setAnswerKeyFile(null);
    setPdfExamType(examType);
    let initialCat = (category && category !== 'All') ? category : 'auto';
    if (examType === 'JEE' && (initialCat === 'Botany' || initialCat === 'Zoology')) {
      initialCat = 'Physics';
    } else if (examType === 'NEET' && initialCat === 'Mathematics') {
      initialCat = 'Physics';
    }
    setPdfCategory(initialCat);
    setPdfCustomChapterMode(false);
    setPdfCustomChapter('');
    setPdfMarks(4);
    setPdfDifficulty('medium');
    setPdfIncludeAnswers(true);
    setPdfPageRange('');
    setPdfProgressStatus('');
    setPdfSuccessData(null);

    if (initialCat === 'PYQ') {
      const defaultSub = (pyqSubject && pyqSubject !== 'All')
        ? pyqSubject
        : (examType === 'JEE' ? 'Mathematics' : 'Botany');
      setPdfPyqSubject(defaultSub);
      const matchSubj = subjectsList.find(s => s.name?.toLowerCase() === defaultSub.toLowerCase());
      const targetSubId = matchSubj?.id || '';
      setPdfSubjectId(targetSubId);
      if (targetSubId) {
        setPdfChaptersLoading(true);
        adminService.chapters(targetSubId).then((data) => {
          setPdfChaptersList(data || []);
        }).catch(() => setPdfChaptersList([])).finally(() => setPdfChaptersLoading(false));
      } else {
        setPdfChaptersList([]);
      }
      if (selectedChapter && selectedChapter !== 'all') {
        setPdfChapter(selectedChapter);
      } else {
        setPdfChapter('auto');
      }
    } else if (initialCat !== 'auto') {
      const matchSubj = subjectsList.find(s => s.name?.toLowerCase() === initialCat.toLowerCase());
      const targetSubId = matchSubj?.id || '';
      setPdfSubjectId(targetSubId);
      if (targetSubId) {
        setPdfChaptersLoading(true);
        adminService.chapters(targetSubId).then((data) => {
          setPdfChaptersList(data || []);
        }).catch(() => setPdfChaptersList([])).finally(() => setPdfChaptersLoading(false));
      } else {
        setPdfChaptersList([]);
      }
      if (selectedChapter && selectedChapter !== 'all') {
        setPdfChapter(selectedChapter);
      } else {
        setPdfChapter('auto');
      }
    } else {
      setPdfPyqSubject('Botany');
      setPdfSubjectId('');
      setPdfChapter('auto');
      setPdfChapterId('');
      setPdfChaptersList([]);
    }

    setPdfOpen(true);
  };

  const handlePdfSubjectChange = (val, opt) => {
    setPdfCategory(val);
    setPdfChapter('auto');
    setPdfChapterId('');
    setPdfCustomChapterMode(false);
    setPdfCustomChapter('');

    if (val === 'PYQ') {
      const defaultSub = (pyqSubject && pyqSubject !== 'All') ? pyqSubject : 'Botany';
      setPdfPyqSubject(defaultSub);
      const match = subjectsList.find((s) => s.name?.toLowerCase() === defaultSub.toLowerCase());
      const targetSubjId = match?.id || '';
      setPdfSubjectId(targetSubjId);
      if (targetSubjId) {
        setPdfChaptersLoading(true);
        adminService.chapters(targetSubjId).then((data) => {
          setPdfChaptersList(data || []);
        }).catch(() => {
          setPdfChaptersList([]);
        }).finally(() => {
          setPdfChaptersLoading(false);
        });
      } else {
        setPdfChaptersList([]);
      }
      return;
    }

    if (val === 'auto') {
      setPdfSubjectId('');
      setPdfChaptersList([]);
      return;
    }

    const match = opt?.id
      ? opt
      : subjectsList.find(
        (s) =>
          (s.id && String(s.id) === String(val)) ||
          (s.name && s.name.toLowerCase() === String(val).toLowerCase())
      );

    const targetSubjId = match?.id || '';
    setPdfSubjectId(targetSubjId);

    if (targetSubjId) {
      setPdfChaptersLoading(true);
      adminService.chapters(targetSubjId).then((data) => {
        setPdfChaptersList(data || []);
      }).catch(() => {
        setPdfChaptersList([]);
      }).finally(() => {
        setPdfChaptersLoading(false);
      });
    } else {
      setPdfChaptersList([]);
    }
  };

  const handlePdfPyqSubjectChange = (val, opt) => {
    setPdfPyqSubject(val);
    setPdfChapter('auto');
    setPdfChapterId('');
    setPdfCustomChapterMode(false);
    setPdfCustomChapter('');

    if (val === 'auto') {
      setPdfSubjectId('');
      setPdfChaptersList([]);
      return;
    }

    const match = opt?.id
      ? opt
      : subjectsList.find(
        (s) =>
          (s.id && String(s.id) === String(val)) ||
          (s.name && s.name.toLowerCase() === String(val).toLowerCase())
      );

    const targetSubjId = match?.id || '';
    setPdfSubjectId(targetSubjId);

    if (targetSubjId) {
      setPdfChaptersLoading(true);
      adminService.chapters(targetSubjId).then((data) => {
        setPdfChaptersList(data || []);
      }).catch(() => {
        setPdfChaptersList([]);
      }).finally(() => {
        setPdfChaptersLoading(false);
      });
    } else {
      setPdfChaptersList([]);
    }
  };

  const handlePdfChapterChange = (val, opt) => {
    if (val === '__custom__') {
      setPdfCustomChapterMode(true);
      setPdfChapter('__custom__');
      setPdfChapterId('');
      return;
    }
    setPdfCustomChapterMode(false);
    setPdfChapter(val);
    if (val === 'auto') {
      setPdfChapterId('');
    } else {
      setPdfChapterId(opt?.id || '');
    }
  };

  const formatBytes = (bytes) => {
    if (!bytes) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  const fileToBase64 = (file) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = (error) => reject(error);
      reader.readAsDataURL(file);
    });
  };

  const MAX_UPLOAD_SIZE = 100 * 1024 * 1024; // 100 MB

  const uploadPdf = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!pdfFile) {
      toast.error('Please select a question paper PDF file');
      return;
    }

    if (!pdfFile.name.toLowerCase().endsWith('.pdf')) {
      toast.error('Please select a valid PDF document (.pdf)');
      return;
    }

    if (pdfFile.size > MAX_UPLOAD_SIZE) {
      toast.error(`Question paper PDF exceeds the maximum allowed upload size (maximum 100 MB). Selected: ${formatBytes(pdfFile.size)}`);
      return;
    }

    if (answerKeyFile) {
      if (!answerKeyFile.name.toLowerCase().endsWith('.pdf')) {
        toast.error('Answer key file must be a valid PDF document (.pdf)');
        return;
      }
      if (answerKeyFile.size > MAX_UPLOAD_SIZE) {
        toast.error(`Answer key PDF exceeds the maximum allowed upload size (maximum 100 MB). Selected: ${formatBytes(answerKeyFile.size)}`);
        return;
      }
    }

    setPdfUploading(true);
    setPdfSuccessData(null);
    setPdfProgressStatus('Uploading PDF document to server...');

    try {
      const effectiveChapter = pdfCustomChapterMode && pdfCustomChapter.trim()
        ? pdfCustomChapter.trim()
        : pdfChapter;

      const formData = new FormData();
      formData.append('file', pdfFile);
      if (answerKeyFile) {
        formData.append('answer_key', answerKeyFile);
      }
      formData.append('exam_type', pdfExamType);
      formData.append('category', pdfCategory);
      if (pdfCategory === 'PYQ' && pdfPyqSubject && pdfPyqSubject !== 'auto') {
        formData.append('subject', pdfPyqSubject);
      }
      if (pdfSubjectId) {
        formData.append('subject_id', pdfSubjectId);
      }
      if (effectiveChapter && effectiveChapter !== 'auto' && effectiveChapter !== '__custom__') {
        formData.append('chapter', effectiveChapter);
        if (pdfChapterId) {
          formData.append('chapter_id', pdfChapterId);
        }
      }
      formData.append('default_marks', Number(pdfMarks) || 4);
      formData.append('difficulty', pdfDifficulty);
      formData.append('include_answers', Boolean(pdfIncludeAnswers));
      if (pdfPageRange && pdfPageRange.trim()) {
        formData.append('page_range', pdfPageRange.trim());
      }
      formData.append('use_code_parser', true);

      setPdfProgressStatus('Extracting questions, options, chemical formulas & diagrams with precision engine...');

      const res = await questionBankService.uploadPdf(formData);
      if (!res?.created || res.created === 0) {
        const failureReason = res?.errors?.[0]?.error || 'No questions could be imported into the Question Bank.';
        toast.error(`Import failed: ${failureReason}`);
        return;
      }
      setPdfSuccessData(res);
      toast.success(`Imported ${res.created} question(s) successfully!`);
      await load(true);
    } catch (err) {
      let msg = err?.response?.data?.message || err?.response?.data?.error || err?.message || 'PDF extraction failed. Please check the file.';
      if (typeof msg === 'string' && /<html|<!DOCTYPE/i.test(msg)) {
        msg = 'The server encountered an issue processing this PDF. If the file is very large, consider splitting it into smaller parts.';
      }
      toast.error(msg, { duration: 8000 });
    } finally {
      setPdfUploading(false);
      setPdfProgressStatus('');
    }
  };

  const handleExamTypeSwitch = (newType) => {
    if (newType === examType) return;
    setExamType(newType);
    try {
      localStorage.setItem('edvedum_qb_exam_type', newType);
    } catch (_) { }

    let nextCategory = category;
    if (newType === 'NEET' && nextCategory === 'Mathematics') {
      nextCategory = 'Physics';
    } else if (newType === 'JEE' && (nextCategory === 'Botany' || nextCategory === 'Zoology')) {
      nextCategory = 'Physics';
    }
    setCategory(nextCategory);
    setSelectedChapter('all');
    setTypeFilter('all');

    if (category === 'PYQ') {
      if (newType === 'NEET' && pyqSubject === 'Mathematics') {
        setPyqSubject('Physics');
      } else if (newType === 'JEE' && (pyqSubject === 'Botany' || pyqSubject === 'Zoology')) {
        setPyqSubject('Physics');
      }
    }

    const url = new URL(window.location.href);
    url.searchParams.set('exam_type', newType);
    url.searchParams.set('category', nextCategory);
    window.history.replaceState({}, '', url.toString());
  };

  const load = async (forceRefresh = false, options = {}) => {
    const { silent = false } = options || {};
    const extraParams = {
      exam_type: examType,
      ...(category === 'PYQ' && pyqSubject !== 'All' ? { subject: pyqSubject } : {})
    };

    // 1. Instant check from in-memory cache
    const cachedSync = questionBankService.getCached(category, extraParams);
    if (cachedSync && Array.isArray(cachedSync) && cachedSync.length > 0 && !forceRefresh) {
      setQuestions(cachedSync);
      setLoading(false);
    } else if (!forceRefresh) {
      // 2. Fast check from IndexedDB persistent cache
      const cachedAsync = await questionBankService.getCachedAsync(category, extraParams);
      if (cachedAsync && Array.isArray(cachedAsync) && cachedAsync.length > 0 && !forceRefresh) {
        setQuestions(cachedAsync);
        setLoading(false);
      } else if (!silent) {
        setQuestions([]);
        setLoading(true);
      }
    } else if (!silent) {
      setLoading(true);
    }

    try {
      const [data, subjects, serverCategories] = await Promise.all([
        questionBankService.byCategory(category, extraParams, true),
        adminService.subjects().catch(() => []),
        questionBankService.categories(examType, forceRefresh).catch(() => []),
      ]);
      if (data && Array.isArray(data)) {
        setQuestions(data);
      }

      const isJee = examType === 'JEE';
      const fetched = (subjects || []).filter((s) => s && s.name && s.name.toLowerCase() !== 'biology');
      const defaultSubjects = isJee
        ? [{ name: 'Physics' }, { name: 'Chemistry' }, { name: 'Mathematics' }]
        : [{ name: 'Physics' }, { name: 'Chemistry' }, { name: 'Botany' }, { name: 'Zoology' }];

      const map = new Map();
      fetched.forEach(s => {
        if (!s || !s.name) return;
        const lower = s.name.toLowerCase();
        if (lower === 'biology') return;
        if (isJee && (lower === 'botany' || lower === 'zoology')) return;
        if (!isJee && lower === 'mathematics') return;
        map.set(lower, s);
      });
      defaultSubjects.forEach((ds, idx) => {
        if (!map.has(ds.name.toLowerCase())) {
          map.set(ds.name.toLowerCase(), { id: 1000 + idx, name: ds.name });
        }
      });

      const unifiedSubjects = Array.from(map.values());
      setSubjectsList(unifiedSubjects);

      const baseList = isJee ? JEE_CATEGORIES : NEET_CATEGORIES;
      const serverNames = (serverCategories || []).map((c) => c.name).filter(Boolean);
      const combined = Array.from(new Set([...baseList, ...serverNames])).filter((c) => {
        if (!c || c.toLowerCase() === 'biology') return false;
        if (isJee && (c.toLowerCase() === 'botany' || c.toLowerCase() === 'zoology')) return false;
        if (!isJee && c.toLowerCase() === 'mathematics') return false;
        return true;
      });
      setCategoriesList(combined);
    } catch {
      toast.error('Could not load questions');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    setSelectedChapter('all');
    setChapterSearch('');
    if (chapterSliderRef.current) {
      chapterSliderRef.current.scrollLeft = 0;
    }
  }, [examType, category, pyqSubject]);

  useEffect(() => {
    checkSliderScroll();
    const el = chapterSliderRef.current;
    if (el) {
      el.addEventListener('scroll', checkSliderScroll, { passive: true });
    }
    window.addEventListener('resize', checkSliderScroll);
    return () => {
      if (el) el.removeEventListener('scroll', checkSliderScroll);
      window.removeEventListener('resize', checkSliderScroll);
    };
  }, [displayedChapters]);

  useEffect(() => {
    if (selectedChapter && selectedChapter !== 'all' && chapterSliderRef.current) {
      const activeEl = chapterSliderRef.current.querySelector('[data-active-chapter="true"]');
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    }
  }, [selectedChapter]);

  useEffect(() => {
    const targetSubjId = form.subject_id;
    if (targetSubjId && !isNaN(Number(targetSubjId))) {
      adminService.chapters(targetSubjId).then((data) => {
        setChaptersList(data || []);
      }).catch(() => setChaptersList([]));
    } else if (form.subject) {
      const match = subjectsList.find((s) => s.name?.toLowerCase() === form.subject?.toLowerCase());
      if (match?.id) {
        adminService.chapters(match.id).then((data) => {
          setChaptersList(data || []);
        }).catch(() => setChaptersList([]));
      } else {
        setChaptersList([]);
      }
    } else {
      setChaptersList([]);
    }
  }, [form.subject_id, form.subject, subjectsList]);

  const questionsWithSerial = useMemo(() => {
    return (filteredQuestions || []).map((q, idx) => ({
      ...q,
      serialNumber: idx + 1,
    }));
  }, [filteredQuestions]);

  const openAdd = () => {
    setEditing(null);
    setCustomChapterMode(false);
    const isPyqTab = category === 'PYQ';
    const initialSubject = isPyqTab
      ? (pyqSubject && pyqSubject !== 'All' ? pyqSubject : '')
      : (category && category !== 'All' ? category : '');
    const initialChapter = (selectedChapter && selectedChapter !== 'all') ? selectedChapter : '';

    setForm({
      exam_type: examType,
      category: isPyqTab ? 'PYQ' : (category && category !== 'All' ? category : ''),
      question_type: 'single_choice',
      status: 'normal',
      question_text: '',
      options: [
        { key: 'A', text: '', image_url: '' },
        { key: 'B', text: '', image_url: '' },
        { key: 'C', text: '', image_url: '' },
        { key: 'D', text: '', image_url: '' },
      ],
      correct_index: 0,
      correct_indices: [0],
      correct_indices_str: '0',
      numeric_answer: '',
      numerical_tolerance: 0.01,
      assertion_text: '',
      reason_text: '',
      solution: '',
      explanation_url: '',
      image_url: '',
      solution_image_url: '',
      subject_id: null,
      subject: initialSubject,
      chapter_id: null,
      chapter: initialChapter,
      topic: '',
      difficulty: 'medium',
      marks: 4,
    });
    setModalOpen(true);
  };

  const openEdit = (q) => {
    setEditing(q);
    setCustomChapterMode(false);
    const rawOpts = tryParseArray(q.options);
    const isIntOrNum = q.question_type === 'integer' || q.question_type === 'numerical';
    const fallbackList = ['Option A', 'Option B', 'Option C', 'Option D'];
    const baseOpts = (Array.isArray(rawOpts) && rawOpts.length > 0) ? rawOpts : (isIntOrNum ? [] : fallbackList);
    const formattedOpts = baseOpts.map((opt, idx) => {
      const key = ['A', 'B', 'C', 'D', 'E', 'F', 'G'][idx] || String.fromCharCode(65 + idx);
      if (typeof opt === 'object' && opt !== null) {
        return {
          key: opt.key || key,
          text: typeof opt.text === 'string' ? opt.text : (typeof opt.label === 'string' ? opt.label : ''),
          image_url: typeof opt.image_url === 'string' ? opt.image_url : (typeof opt.image === 'string' ? opt.image : (typeof opt.url === 'string' ? opt.url : '')),
        };
      }
      return {
        key,
        text: String(opt ?? ''),
        image_url: '',
      };
    });

    const correctIndex = (q.correct_index !== null && q.correct_index !== undefined && q.correct_index !== '') ? Number(q.correct_index) : 0;
    const correctIndices = Array.isArray(q.correct_indices) ? q.correct_indices : [correctIndex];
    const chapterName = q.chapter || q.chapter_name || '';
    const hasTopic = q.topic && chapterName && q.topic.toLowerCase() !== chapterName.toLowerCase();

    const isPyq = (q.category && String(q.category).toUpperCase() === 'PYQ') || category === 'PYQ';
    const qCategory = isPyq ? 'PYQ' : (q.category || q.subject || category || '');
    const qSubject = (q.subject && String(q.subject).toUpperCase() !== 'PYQ')
      ? q.subject
      : (isPyq
        ? (pyqSubject && pyqSubject !== 'All' ? pyqSubject : (q.category && String(q.category).toUpperCase() !== 'PYQ' ? q.category : ''))
        : (q.category || ''));

    const rawHtmlImgMatch = typeof q.question_text === 'string' ? q.question_text.match(/<img[^>]+src=["']([^"']+)["'][^>]*\/?>/i) : null;
    const rawMdImgMatch = typeof q.question_text === 'string' ? q.question_text.match(/!\[.*?\]\(((?:https?:\/\/|\/)[^)]+)\)/i) : null;
    const mediaList = Array.isArray(q.media) ? q.media : (typeof q.media === 'string' ? (() => { try { return JSON.parse(q.media); } catch (_) { return []; } })() : []);
    const rawMediaDiagram = mediaList.length > 0 ? (typeof mediaList[0] === 'string' ? mediaList[0] : mediaList[0]?.url) : null;
    const effectiveInitialImage = (q.image_url && typeof q.image_url === 'string' ? q.image_url.trim() : '') ||
      (rawHtmlImgMatch ? rawHtmlImgMatch[1] : (rawMdImgMatch ? rawMdImgMatch[1] : (rawMediaDiagram || '')));

    setForm({
      exam_type: q.exam_type || examType,
      category: qCategory,
      question_type: q.question_type || 'single_choice',
      status: q.status || 'normal',
      question_text: q.question_text || '',
      options: isIntOrNum ? [] : formattedOpts,
      correct_index: correctIndex,
      correct_indices: correctIndices,
      correct_indices_str: correctIndices.join(','),
      numeric_answer: q.numeric_answer !== undefined && q.numeric_answer !== null ? q.numeric_answer : '',
      numerical_tolerance: q.numerical_tolerance !== undefined && q.numerical_tolerance !== null ? q.numerical_tolerance : 0.01,
      assertion_text: q.assertion_text || '',
      reason_text: q.reason_text || '',
      solution: q.solution || q.solution_text || '',
      explanation_url: q.explanation_url || '',
      image_url: effectiveInitialImage || '',
      solution_image_url: q.solution_image_url || '',
      subject_id: q.subject_id || null,
      subject: qSubject,
      chapter_id: q.chapter_id || null,
      chapter: chapterName,
      topic: hasTopic ? q.topic : '',
      difficulty: q.difficulty || 'medium',
      marks: q.marks ?? 4,
    });
    setModalOpen(true);
  };

  const removeQuestion = (id) => {
    setDeleteQuestionId(id);
  };

  const confirmDeleteQuestion = async () => {
    if (!deleteQuestionId) return;
    const targetId = deleteQuestionId;
    setDeleting(true);
    try {
      await questionBankService.remove(targetId);
      setQuestions((prev) => prev.filter((q) => q.id !== targetId));
      try {
        if (typeof persistentCache !== 'undefined' && persistentCache?.delete) {
          await persistentCache.delete('qb');
        }
        if (typeof clearCache === 'function') {
          clearCache('qb');
          clearCache();
        }
      } catch (cacheErr) {
        console.warn('Delete cache clear notice:', cacheErr);
      }
      toast.success('Question deleted from bank');
      setDeleteQuestionId(null);
      await load(true);
      setSelectedChapter('all');
      setChapterSearch('');
      if (chapterSliderRef.current) {
        chapterSliderRef.current.scrollLeft = 0;
      }
    } catch (err) {
      toast.error(err.message || 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const confirmDeleteAll = async () => {
    setDeletingAll(true);
    try {
      const res = await questionBankService.deleteAll(category, deleteAllScope, examType);
      setQuestions([]);
      try {
        if (typeof persistentCache !== 'undefined' && persistentCache?.clear) {
          await persistentCache.clear();
        }
        if (typeof clearCache === 'function') {
          clearCache();
        }
      } catch (cacheErr) {
        console.warn('Clear all cache notice:', cacheErr);
      }
      toast.success(
        deleteAllScope === 'all'
          ? `Deleted all questions in ${examType} question bank (${res.count ?? 0} removed)`
          : `Deleted all questions in ${examType} ${category} (${res.count ?? 0} removed)`
      );
      setDeleteAllModalOpen(false);
      load(true);
      setSelectedChapter('all');
      setChapterSearch('');
      if (chapterSliderRef.current) {
        chapterSliderRef.current.scrollLeft = 0;
      }
    } catch (err) {
      toast.error(err.message || 'Failed to delete questions');
    } finally {
      setDeletingAll(false);
    }
  };

  const saveQuestion = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const isIntegerType = form.question_type === 'integer' || form.question_type === 'numerical';
      const cleanOptions = isIntegerType
        ? []
        : (Array.isArray(form.options) ? form.options : []).map((opt, idx) => {
          const key = ['A', 'B', 'C', 'D', 'E', 'F', 'G'][idx] || String.fromCharCode(65 + idx);
          if (typeof opt === 'object' && opt !== null) {
            return {
              key: opt.key || key,
              text: (opt.text || '').trim(),
              image_url: (opt.image_url || '').trim(),
            };
          }
          return {
            key,
            text: String(opt || '').trim(),
            image_url: '',
          };
        }).filter((opt) => opt.text || opt.image_url);

      const correctIndex = isIntegerType ? null : Number(form.correct_index ?? 0);
      const isMulti = form.question_type === 'multi_select';
      const correctIndices = isMulti
        ? (Array.isArray(form.correct_indices) && form.correct_indices.length
          ? form.correct_indices
          : String(form.correct_indices_str ?? '').split(/[\s,]+/).map(Number).filter(n => Number.isInteger(n) && n >= 0))
        : (isIntegerType ? [] : [correctIndex]);

      const numericVal = isIntegerType
        ? (form.numeric_answer !== '' && form.numeric_answer !== null && form.numeric_answer !== undefined && !isNaN(Number(form.numeric_answer))
          ? (form.question_type === 'integer' ? parseInt(form.numeric_answer, 10) : parseFloat(form.numeric_answer))
          : (form.numeric_answer === '' ? null : 0))
        : null;

      const isPyq = (
        (editing?.category && String(editing.category).toUpperCase() === 'PYQ') ||
        (form.category && String(form.category).toUpperCase() === 'PYQ') ||
        category === 'PYQ'
      );
      const targetCategory = isPyq ? 'PYQ' : (form.category || form.subject || category);
      const targetSubject = (form.subject && String(form.subject).toUpperCase() !== 'PYQ')
        ? form.subject
        : (editing?.subject && String(editing.subject).toUpperCase() !== 'PYQ'
          ? editing.subject
          : (category !== 'PYQ' && category !== 'All' ? category : (pyqSubject !== 'All' ? pyqSubject : '')));

      let cleanQText = form.question_text?.trim() || '';
      if (form.image_url) {
        cleanQText = cleanQText
          .replace(/<img[^>]+src=["'][^"']+["'][^>]*\/?>/gi, '')
          .replace(/!\[.*?\]\(((?:https?:\/\/|\/)[^)]+)\)/gi, '')
          .trim();
      }

      const payload = {
        ...form,
        exam_type: form.exam_type || examType,
        category: targetCategory,
        status: form.status || 'normal',
        question_type: form.question_type,
        question_text: cleanQText,
        options: cleanOptions,
        correct_index: correctIndex,
        correct_indices: correctIndices,
        numeric_answer: numericVal,
        numerical_tolerance: form.question_type === 'numerical' ? Number(form.numerical_tolerance ?? 0.01) : 0,
        assertion_text: form.assertion_text || null,
        reason_text: form.reason_text || null,
        marks: Number(form.marks ?? 1),
        solution: form.solution ?? '',
        image_url: form.image_url || '',
        solution_image_url: form.solution_image_url || '',
        subject_id: form.subject_id || null,
        chapter_id: form.chapter_id || null,
        chapter: (form.chapter || form.topic || '').trim(),
        subject: targetSubject,
        topic: (form.topic || form.chapter || '').trim(),
        difficulty: form.difficulty || 'medium',
        ...(editing?.version ? { version: editing.version, expected_version: editing.version } : {}),
        ...(editing?.updated_at ? { client_updated_at: editing.updated_at } : {}),
      };

      if (editing) {
        const res = await questionBankService.update(editing.id, payload);
        const updated = res?.question || res;
        toast.success('Question updated in bank');
        if (updated?.id) {
          const mergedFields = {
            ...updated,
            image_url: payload.image_url ?? updated.image_url,
            solution_image_url: payload.solution_image_url ?? updated.solution_image_url,
            question_text: cleanQText,
            options: payload.options ?? updated.options,
            solution: payload.solution ?? updated.solution,
            status: updated.status || payload.status,
            marks: payload.marks ?? updated.marks,
            chapter: updated.chapter || payload.chapter,
            topic: payload.topic ?? updated.topic,
            test_count: (updated.status || payload.status) === 'normal' ? 0 : (updated.test_count ?? 0),
            used_in_tests: (updated.status || payload.status) === 'normal' ? [] : (updated.used_in_tests ?? []),
          };
          setQuestions((prev) =>
            prev.map((item) => item.id === updated.id ? { ...item, ...mergedFields } : item)
          );
          try {
            if (typeof persistentCache !== 'undefined' && persistentCache?.updateQuestionItem) {
              await persistentCache.updateQuestionItem(updated.id, mergedFields);
            }
          } catch (cacheErr) {
            console.warn('Update question item cache notice:', cacheErr);
          }
        }
      } else {
        const res = await questionBankService.create(payload);
        const created = res?.question || res;
        toast.success('Question created in bank');
        if (created?.id) {
          setQuestions((prev) => [created, ...prev]);
        }
      }
      const wasEditing = Boolean(editing);
      setModalOpen(false);
      setEditing(null);
      try {
        if (typeof persistentCache !== 'undefined' && persistentCache?.delete) {
          await persistentCache.delete('qb');
        }
        if (typeof clearCache === 'function') {
          clearCache('qb');
          clearCache();
        }
      } catch (cacheErr) {
        console.warn('Save question cache clear notice:', cacheErr);
      }
      await load(true, { silent: wasEditing });
    } catch (err) {
      if (err?.response?.status === 409) {
        toast.error(err?.response?.data?.message || 'Version conflict: another edit was committed. Reloading latest questions.');
        setModalOpen(false);
        setEditing(null);
        await load(true).catch(() => {});
      } else {
        toast.error(err?.response?.data?.message || err.message || 'Save failed');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (q, targetStatus) => {
    const isCurrentChosen = q.status === 'already_chosen';
    const newStatus = targetStatus || (isCurrentChosen ? 'normal' : 'already_chosen');
    const prevStatus = q.status;
    const prevTestCount = q.test_count;
    const prevUsedInTests = q.used_in_tests;

    setQuestions((prev) =>
      prev.map((item) =>
        item.id === q.id
          ? {
            ...item,
            status: newStatus,
            test_count: newStatus === 'normal' ? 0 : item.test_count,
            used_in_tests: newStatus === 'normal' ? [] : item.used_in_tests,
          }
          : item
      )
    );
    if (testsModalQuestion && testsModalQuestion.id === q.id) {
      setTestsModalQuestion((prev) =>
        prev
          ? {
            ...prev,
            status: newStatus,
            test_count: newStatus === 'normal' ? 0 : prev.test_count,
            used_in_tests: newStatus === 'normal' ? [] : prev.used_in_tests,
          }
          : null
      );
    }

    try {
      await questionBankService.updateStatus(q.id, newStatus);
      try {
        if (typeof persistentCache !== 'undefined' && persistentCache?.updateQuestionItem) {
          await persistentCache.updateQuestionItem(q.id, {
            status: newStatus,
            test_count: newStatus === 'normal' ? 0 : q.test_count,
            used_in_tests: newStatus === 'normal' ? [] : q.used_in_tests,
          });
        }
        if (typeof persistentCache !== 'undefined' && persistentCache?.delete) {
          await persistentCache.delete('qb');
        }
        if (typeof clearCache === 'function') {
          clearCache('qb');
          clearCache();
        }
      } catch (cacheErr) {
        console.warn('Toggle status cache notice:', cacheErr);
      }
      toast.success(
        newStatus === 'already_chosen'
          ? `Question #${q.serialNumber || q.id} marked as Selected for Test`
          : `Question #${q.serialNumber || q.id} marked as Available (Unused)`
      );
    } catch (err) {
      setQuestions((prev) =>
        prev.map((item) =>
          item.id === q.id
            ? {
              ...item,
              status: prevStatus,
              test_count: prevTestCount,
              used_in_tests: prevUsedInTests,
            }
            : item
        )
      );
      if (testsModalQuestion && testsModalQuestion.id === q.id) {
        setTestsModalQuestion((prev) =>
          prev
            ? {
              ...prev,
              status: prevStatus,
              test_count: prevTestCount,
              used_in_tests: prevUsedInTests,
            }
            : null
        );
      }
      toast.error(err?.response?.data?.message || err?.message || 'Failed to update question status');
    }
  };

  const uploadCsv = async () => {
    setUploading(true);
    try {
      const res = await questionBankService.bulkUpload(csvText, category, examType);
      toast.success(`Imported ${res.created} questions into ${examType} bank${res.errors?.length ? ` (${res.errors.length} errors)` : ''}`);
      setCsvOpen(false);
      load(true);
      setSelectedChapter('all');
      setChapterSearch('');
      if (chapterSliderRef.current) {
        chapterSliderRef.current.scrollLeft = 0;
      }
    } catch (err) {
      toast.error(err.message || 'Import failed');
    } finally {
      setUploading(false);
    }
  };

  const exportCsv = async (all = false) => {
    setExporting(true);
    try {
      await questionBankService.exportCsv(all ? null : category, examType);
      toast.success(`${examType} Export downloaded`);
    } catch (err) {
      toast.error(err.message || 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setCsvText(await readFileAsText(file));
      toast.success(`Loaded ${file.name}`);
    } catch {
      toast.error('Could not read file');
    }
    e.target.value = '';
  };

  const handleQuickSetAnswerKey = async (q, optionIndex) => {
    try {
      const updatedOpts = tryParseArray(q.options);
      // Optimistically update the list
      setQuestions((prev) =>
        prev.map((item) =>
          item.id === q.id
            ? { ...item, correct_index: optionIndex, correct_indices: [optionIndex] }
            : item
        )
      );
      await questionBankService.update(q.id, {
        category: q.category || category,
        question_type: q.question_type || 'mcq',
        question_text: q.question_text,
        options: updatedOpts,
        correct_index: optionIndex,
        correct_indices: [optionIndex],
        image_url: q.image_url || '',
        solution_image_url: q.solution_image_url || '',
        marks: Number(q.marks ?? 4),
        solution: q.solution ?? '',
        subject_id: q.subject_id || null,
        chapter_id: q.chapter_id || null,
        chapter: q.chapter || '',
        subject: q.subject || category,
        topic: q.topic || '',
        difficulty: q.difficulty || 'medium',
      });
      const letter = ['A', 'B', 'C', 'D', 'E'][optionIndex] || (optionIndex + 1);
      try {
        if (typeof persistentCache !== 'undefined' && persistentCache?.updateQuestionItem) {
          await persistentCache.updateQuestionItem(q.id, {
            correct_index: optionIndex,
            correct_indices: [optionIndex],
            options: updatedOpts
          });
        }
        if (typeof persistentCache !== 'undefined' && persistentCache?.delete) {
          await persistentCache.delete('qb');
        }
        if (typeof clearCache === 'function') {
          clearCache('qb');
          clearCache();
        }
      } catch (cacheErr) {
        console.warn('Set answer key cache notice:', cacheErr);
      }
      toast.success(`Option ${letter} set as correct answer key for Question #${q.serialNumber || q.id}`);
    } catch {
      toast.error('Failed to update answer key');
      load(true);
      setSelectedChapter('all');
      setChapterSearch('');
      if (chapterSliderRef.current) {
        chapterSliderRef.current.scrollLeft = 0;
      }
    }
  };

  return (
    <div className="w-full max-w-full space-y-6">
      <AdminHeader
        title="Question Repository & Bank"
        subtitle={`Managing reusable exam questions — bulk import, export, and subject organization (${questions.length} in ${category}${category === 'PYQ' && pyqSubject !== 'All' ? ` - ${pyqSubject}` : ''}).`}
        breadcrumbs={['Question Repository']}
        actions={(
          <>
            <button
              type="button"
              className={`btn font-extrabold flex items-center gap-1.5 shadow-sm transition cursor-pointer ${selectedQuestionIds.length > 0
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-500/25 ring-2 ring-emerald-400/50'
                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 hover:bg-emerald-100'
                }`}
              onClick={openCreateTestModal}
              title="Create a test using selected questions from the bank"
            >
              <Sparkles className="h-4 w-4" />
              <span>
                {selectedQuestionIds.length > 0
                  ? `Create Test (${selectedQuestionIds.length})`
                  : 'Create Test from Bank'}
              </span>
            </button>
            <button type="button" className="btn btn-primary" onClick={openAdd}>+ Add Question</button>
            <button
              type="button"
              className="btn btn-secondary flex items-center gap-1.5 cursor-pointer"
              onClick={() => {
                load(true);
                toast.success('Question bank refreshed from server');
              }}
              disabled={loading}
              title="Refresh questions from server (bypass cache)"
            >
              <RotateCcw className={`h-4 w-4 ${loading ? 'animate-spin text-blue-600 dark:text-blue-400' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              className="btn bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold flex items-center gap-1.5 shadow-sm transition cursor-pointer"
              onClick={openPdfModal}
            >
              <FileUp className="h-4 w-4" />
              <span>Upload PDF</span>
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setCsvOpen(true)}>CSV Import</button>
            <button type="button" className="btn btn-secondary" onClick={() => exportCsv(false)} disabled={exporting}>
              Export {examType} {category}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => exportCsv(true)} disabled={exporting}>
              Export All {examType}
            </button>
            <button
              type="button"
              className="btn bg-rose-50 text-rose-600 hover:bg-rose-100 hover:text-rose-700 dark:bg-rose-950/40 dark:text-rose-400 dark:hover:bg-rose-900/60 border border-rose-200 dark:border-rose-900/50 flex items-center gap-1.5 font-bold transition shadow-xs cursor-pointer"
              onClick={() => {
                setDeleteAllScope('category');
                setDeleteAllModalOpen(true);
              }}
              disabled={loading || questions.length === 0}
              title="Delete questions from repository"
            >
              <Trash2 className="h-4 w-4" />
              <span>Delete All</span>
            </button>
          </>
        )}
      />

      {/* Floating Selection Action Bar */}
      {selectedQuestionIds.length > 0 && (
        <div className="sticky top-2 z-40 p-3.5 sm:p-4 rounded-2xl border border-blue-500/40 bg-slate-900/95 dark:bg-[#0f172a]/95 text-white shadow-2xl backdrop-blur-md flex flex-wrap items-center justify-between gap-3 animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="flex h-7 px-3 items-center justify-center rounded-xl bg-blue-600 text-white font-black text-xs shadow-md">
                {selectedQuestionIds.length} Selected
              </span>
              <span className="text-xs font-semibold text-slate-300">
                ({totalSelectedMarks} Total Marks)
              </span>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {selectedCategoryBreakdown.map(({ cat, count }) => (
                <span key={cat} className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-white/10 text-white border border-white/15">
                  {cat}: {count}
                </span>
              ))}
            </div>
            {selectedAlreadyChosenCount > 0 && (
              <span className="text-[10px] font-bold px-2.5 py-1 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/35 flex items-center gap-1.5 shadow-2xs">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span>{selectedAlreadyChosenCount} question(s) already chosen in previous test(s)</span>
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={openCreateTestModal}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs flex items-center gap-1.5 shadow-lg shadow-emerald-600/30 transition cursor-pointer"
            >
              <Sparkles className="h-4 w-4" />
              <span>Create Test with Selected ({selectedQuestionIds.length})</span>
            </button>
            <button
              type="button"
              onClick={openAddToExistingTestModal}
              className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs flex items-center gap-1.5 border border-white/20 transition cursor-pointer"
            >
              <BookOpen className="h-4 w-4" />
              <span>Add to Existing Test</span>
            </button>
            <button
              type="button"
              onClick={handleClearSelection}
              className="px-2.5 py-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 text-xs font-semibold transition cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Primary Exam Stream Switcher: NEET vs JEE */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-slate-50 via-white to-slate-100/70 dark:from-slate-900/90 dark:via-[#111827]/90 dark:to-[#0f172a]/90 p-3 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
            <Layers className="h-4 w-4 text-indigo-500 shrink-0" />
            <span>Curriculum Stream:</span>
          </div>
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 shadow-2xs">
            <button
              type="button"
              onClick={() => handleExamTypeSwitch('NEET')}
              className={`px-4 py-2 rounded-lg text-xs font-black transition-all duration-200 flex items-center gap-2 cursor-pointer ${examType === 'NEET'
                ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-500/25 ring-1 ring-blue-400/40'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-slate-900'
                }`}
            >
              <span className="text-sm">🩺</span>
              <span>NEET Section</span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider ${examType === 'NEET' ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                }`}>
                Medical
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleExamTypeSwitch('JEE')}
              className={`px-4 py-2 rounded-lg text-xs font-black transition-all duration-200 flex items-center gap-2 cursor-pointer ${examType === 'JEE'
                ? 'bg-gradient-to-r from-indigo-600 to-purple-600 text-white shadow-md shadow-indigo-500/25 ring-1 ring-indigo-400/40'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-slate-900'
                }`}
            >
              <span className="text-sm">⚙️</span>
              <span>JEE Section</span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider ${examType === 'JEE' ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                }`}>
                Engineering
              </span>
            </button>
          </div>
        </div>

        {/* Section Context Indicator */}
        <div className="flex items-center gap-2 text-xs font-bold text-slate-500 dark:text-slate-400">
          <span>Active Subjects:</span>
          {examType === 'JEE' ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 font-black">
              <span>Physics</span> • <span>Chemistry</span> • <span>Mathematics</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 font-black">
              <span>Physics</span> • <span>Chemistry</span> • <span>Botany</span> • <span>Zoology</span>
            </span>
          )}
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {categoriesList.filter((c) => c && c.toLowerCase() !== 'biology').map((c) => (
            <button
              key={c}
              type="button"
              className={`rounded-xl px-4 py-2 text-xs sm:text-sm font-extrabold transition-all duration-200 cursor-pointer ${category === c
                ? c === 'PYQ'
                  ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-md shadow-amber-500/25 ring-2 ring-amber-400/40'
                  : 'bg-blue-600 text-white shadow-md shadow-blue-500/20'
                : c === 'PYQ'
                  ? 'border border-amber-300/80 bg-amber-50/60 text-amber-700 hover:bg-amber-100/70 hover:text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/20 dark:text-amber-300 dark:hover:bg-amber-900/40'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              onClick={() => {
                setCategory(c);
                setSelectedChapter('all');
                setTypeFilter('all');
              }}
            >
              {c === 'PYQ' ? (
                <span className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  <span>PYQ</span>
                </span>
              ) : (
                <span>{c}</span>
              )}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Status Filter Tabs */}
          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-900/90 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-bold">
            <span className="text-[11px] text-slate-400 dark:text-slate-500 px-2 font-semibold">Status:</span>
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer text-xs ${statusFilter === 'all'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs font-black'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
            >
              All ({statusCounts.total})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('available')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer text-xs flex items-center gap-1.5 ${statusFilter === 'available'
                ? 'bg-emerald-600 text-white shadow-2xs font-black'
                : 'text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current"></span>
              <span>Available ({statusCounts.available})</span>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('already_chosen')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer text-xs flex items-center gap-1.5 ${statusFilter === 'already_chosen'
                ? 'bg-violet-600 text-white shadow-2xs font-black'
                : 'text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/30'
                }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>In Test ({statusCounts.chosen})</span>
            </button>
          </div>

          {/* Question Type Filter Tabs */}
          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-900/90 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-bold">
            <span className="text-[11px] text-slate-400 dark:text-slate-500 px-2 font-semibold">Type:</span>
            <button
              type="button"
              onClick={() => setTypeFilter('all')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer text-xs ${typeFilter === 'all'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs font-black'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
            >
              All ({typeCounts.total})
            </button>
            <button
              type="button"
              onClick={() => setTypeFilter('mcq')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer text-xs ${typeFilter === 'mcq'
                ? 'bg-blue-600 text-white shadow-2xs font-black'
                : 'text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30'
                }`}
            >
              MCQs ({typeCounts.mcqCount})
            </button>
            <button
              type="button"
              onClick={() => setTypeFilter('assertion_reason')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer text-xs flex items-center gap-1.5 ${typeFilter === 'assertion_reason'
                ? 'bg-amber-600 text-white shadow-2xs font-black ring-1 ring-amber-400/50'
                : 'text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                }`}
            >
              <AlertCircle className="h-3.5 w-3.5" />
              <span>Assertion-Reason ({typeCounts.arCount})</span>
            </button>
            {typeCounts.numCount > 0 && (
              <button
                type="button"
                onClick={() => setTypeFilter('numerical')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer text-xs ${typeFilter === 'numerical'
                  ? 'bg-purple-600 text-white shadow-2xs font-black'
                  : 'text-purple-700 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-950/30'
                  }`}
              >
                Numerical ({typeCounts.numCount})
              </button>
            )}
          </div>
        </div>
      </div>

      {/* PYQ Chapter & Subject Navigation Banner */}
      {category === 'PYQ' && (
        <div className="mb-4 p-4 rounded-2xl border border-amber-300/70 dark:border-amber-800/60 bg-gradient-to-r from-amber-50/90 via-orange-50/60 to-amber-50/40 dark:from-amber-950/30 dark:via-orange-950/20 dark:to-slate-900/40 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 text-white font-black text-sm shadow-md shadow-amber-500/30">
              <Sparkles className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <span>PYQ Sections (Chapter &amp; Subject-Wise)</span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300">
                  {questions.length} Questions
                </span>
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Official {examType} past year question repository with KaTeX verified solutions.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1">Subject:</span>
            {(examType === 'JEE'
              ? ['All', 'Physics', 'Chemistry', 'Mathematics']
              : ['All', 'Physics', 'Chemistry', 'Botany', 'Zoology']
            ).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setPyqSubject(s);
                  try {
                    localStorage.setItem('edvedum_pyq_subject', s);
                  } catch (_) { }
                  setSelectedChapter('all');
                }}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${pyqSubject === s
                  ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-xs'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/80'
                  }`}
              >
                {s === 'All' ? 'All Subjects' : s}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Chapter Name Badges Slider View */}
      {chaptersWithCounts.length > 0 && (
        <div className="card p-3 sm:p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111827]/95 shadow-xs backdrop-blur-xs space-y-2.5">
          {/* Top header row: Title, active filter chip, search input, slider prev/next controls */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-indigo-500/10 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400">
                  <BookOpen className="h-3.5 w-3.5" />
                </span>
                <span>Chapters</span>
                <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full text-[11px] font-black bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700/60">
                  {chaptersWithCounts.length}
                </span>
              </div>

              {selectedChapter !== 'all' && (
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-indigo-500/15 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 animate-in fade-in zoom-in-95 duration-150">
                    <span className="h-1.5 w-1.5 rounded-full bg-indigo-500 animate-pulse"></span>
                    <span className="truncate max-w-[200px]">Active: <strong>{selectedChapter}</strong></span>
                    <span className="text-[10px] opacity-75 font-mono">({filteredQuestions.length} Qs)</span>
                    <button
                      type="button"
                      onClick={() => setSelectedChapter('all')}
                      className="ml-1 p-0.5 rounded-full hover:bg-indigo-500/30 text-indigo-600 dark:text-indigo-300 transition cursor-pointer"
                      title="Clear chapter filter (show all)"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>

                  {/* Inline Type Toggles for Active Chapter */}
                  <div className="inline-flex items-center gap-1 p-0.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setTypeFilter('all')}
                      className={`px-2.5 py-1 rounded-lg transition text-[11px] cursor-pointer ${typeFilter === 'all'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs font-black'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      title="View all questions in this chapter"
                    >
                      All ({typeCounts.total})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTypeFilter('mcq')}
                      className={`px-2.5 py-1 rounded-lg transition text-[11px] cursor-pointer ${typeFilter === 'mcq'
                        ? 'bg-blue-600 text-white shadow-2xs font-black'
                        : 'text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300'
                        }`}
                      title="View only MCQs in this chapter"
                    >
                      MCQ ({typeCounts.mcqCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTypeFilter('assertion_reason')}
                      className={`px-2.5 py-1 rounded-lg transition text-[11px] cursor-pointer flex items-center gap-1 ${typeFilter === 'assertion_reason'
                        ? 'bg-amber-600 text-white shadow-2xs font-black ring-1 ring-amber-400/50'
                        : 'text-amber-700 dark:text-amber-400 hover:text-amber-900 dark:hover:text-amber-300'
                        }`}
                      title="View only Assertion-Reason questions in this chapter"
                    >
                      <AlertCircle className="h-3 w-3" />
                      <span>AR ({typeCounts.arCount})</span>
                    </button>
                  </div>

                  {/* Quick Select All AR Button for this Chapter */}
                  {typeCounts.arCount > 0 && (
                    <button
                      type="button"
                      onClick={handleSelectAllAR}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-black transition-all cursor-pointer shadow-2xs active:scale-95 ${isAllArSelected
                        ? 'bg-amber-500 text-slate-950 hover:bg-amber-400 ring-2 ring-amber-400/50'
                        : 'bg-amber-500/15 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/40 hover:bg-amber-500/30'
                        }`}
                      title={isAllArSelected ? `Deselect all ${typeCounts.arCount} Assertion-Reason questions in ${selectedChapter}` : `Select all ${typeCounts.arCount} Assertion-Reason questions in ${selectedChapter} for test creation`}
                    >
                      {isAllArSelected ? <CheckSquare className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5 text-amber-500" />}
                      <span>{isAllArSelected ? 'Deselect All AR' : 'Select All AR'} ({typeCounts.arCount})</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              {/* Quick Chapter Search Filter */}
              {chaptersWithCounts.length > 5 && (
                <div className="relative w-36 sm:w-44">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    value={chapterSearch}
                    onChange={(e) => setChapterSearch(e.target.value)}
                    placeholder="Find chapter..."
                    className="w-full pl-8 pr-7 py-1 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition"
                  />
                  {chapterSearch && (
                    <button
                      type="button"
                      onClick={() => setChapterSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5"
                      title="Clear search"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              )}

              {/* Slider Prev / Next Controls */}
              <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => slideChapters('left')}
                  disabled={!canScrollLeft}
                  className={`p-1 rounded-lg transition-all ${canScrollLeft
                    ? 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 shadow-2xs cursor-pointer active:scale-95'
                    : 'text-slate-300 dark:text-slate-600 cursor-not-allowed opacity-40'
                    }`}
                  title="Slide left"
                  aria-label="Previous chapters"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => slideChapters('right')}
                  disabled={!canScrollRight}
                  className={`p-1 rounded-lg transition-all ${canScrollRight
                    ? 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 shadow-2xs cursor-pointer active:scale-95'
                    : 'text-slate-300 dark:text-slate-600 cursor-not-allowed opacity-40'
                    }`}
                  title="Slide right"
                  aria-label="Next chapters"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Slider View Track */}
          <div className="relative group">
            {/* Left Edge Fade */}
            {canScrollLeft && (
              <div className="absolute left-0 top-0 bottom-0 w-8 bg-gradient-to-r from-white dark:from-[#111827] to-transparent z-10 pointer-events-none transition-opacity duration-200" />
            )}

            {/* Right Edge Fade */}
            {canScrollRight && (
              <div className="absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-white dark:from-[#111827] to-transparent z-10 pointer-events-none transition-opacity duration-200" />
            )}

            {/* Scrollable Badges Strip */}
            <div
              ref={chapterSliderRef}
              className="flex items-center gap-2 overflow-x-auto scrollbar-none scroll-smooth py-1 px-0.5 select-none touch-pan-x"
            >
              {/* "All Chapters" Badge */}
              <button
                type="button"
                data-active-chapter={selectedChapter === 'all'}
                onClick={() => setSelectedChapter('all')}
                className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-black transition-all duration-200 cursor-pointer ${selectedChapter === 'all'
                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-md shadow-indigo-600/30 ring-2 ring-indigo-400/50 scale-[1.02]'
                  : 'border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 text-slate-700 dark:text-slate-300 hover:border-indigo-400 dark:hover:border-indigo-600 hover:bg-indigo-50/50 dark:hover:bg-indigo-950/40 hover:text-indigo-600 dark:hover:text-indigo-300'
                  }`}
                title={`Show all questions in ${category} (${questions.length})`}
              >
                <span>All Chapters</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${selectedChapter === 'all'
                    ? 'bg-white/25 text-white'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                >
                  {questions.length}
                </span>
                {totalArInSubject > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[9px] font-mono font-black transition-colors ${selectedChapter === 'all'
                      ? 'bg-amber-400 text-slate-950 shadow-2xs'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30'
                      }`}
                    title={`${totalArInSubject} Assertion-Reason questions in ${category}`}
                  >
                    {totalArInSubject} AR
                  </span>
                )}
              </button>

              {/* Individual Chapter Name Badges */}
              {displayedChapters.map(({ name, count, arCount }) => {
                const isSelected = selectedChapter !== 'all' && normChapterKey(selectedChapter) === normChapterKey(name);
                return (
                  <button
                    key={name}
                    type="button"
                    data-active-chapter={isSelected}
                    onClick={() => handleSelectChapter(name)}
                    className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all duration-200 cursor-pointer whitespace-nowrap group/badge ${isSelected
                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-md shadow-indigo-600/30 ring-2 ring-indigo-400/50 scale-[1.02]'
                      : 'border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 text-slate-700 dark:text-slate-300 hover:border-indigo-400 dark:hover:border-indigo-600 hover:bg-indigo-50/50 dark:hover:bg-indigo-950/40 hover:text-indigo-600 dark:hover:text-indigo-300'
                      }`}
                    title={`Click to filter by ${name} (${count} questions${arCount ? `, ${arCount} Assertion-Reason` : ''})`}
                  >
                    <BookOpen
                      className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 group-hover/badge:scale-110 ${isSelected ? 'text-white' : 'text-indigo-500 dark:text-indigo-400'
                        }`}
                    />
                    <span className="font-extrabold">{name}</span>
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-mono font-black transition-colors ${isSelected
                        ? 'bg-white/25 text-white'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 group-hover/badge:bg-indigo-100 dark:group-hover/badge:bg-indigo-900/60 group-hover/badge:text-indigo-700 dark:group-hover/badge:text-indigo-300'
                        }`}
                    >
                      {count}
                    </span>
                    {arCount > 0 && (
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[9px] font-mono font-black transition-colors ${isSelected
                          ? 'bg-amber-400 text-slate-950 shadow-2xs'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 group-hover/badge:bg-amber-500/25'
                          }`}
                        title={`${arCount} Assertion-Reason questions in ${name}`}
                      >
                        {arCount} AR
                      </span>
                    )}
                  </button>
                );
              })}

              {displayedChapters.length === 0 && chapterSearch && (
                <div className="py-1 px-3 text-xs text-slate-400 italic">
                  No chapters matching &ldquo;{chapterSearch}&rdquo;
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Active Assertion-Reason Filter Banner */}
      {typeFilter === 'assertion_reason' && (
        <div className="mb-3 px-4 py-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 dark:bg-amber-950/20 flex flex-wrap items-center justify-between gap-3 text-xs shadow-2xs">
          <div className="flex items-center gap-2.5 text-amber-900 dark:text-amber-200 font-bold">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-500/20 text-amber-600 dark:text-amber-400">
              <AlertCircle className="h-4 w-4" />
            </span>
            <div>
              <span>
                Filtering by <strong>Assertion-Reason Type</strong>: Showing{' '}
                <strong className="text-amber-600 dark:text-amber-400">{filteredQuestions.length}</strong> questions
                {selectedChapter !== 'all' ? (
                  <> in chapter <strong>&ldquo;{selectedChapter}&rdquo;</strong></>
                ) : (
                  <> across all <strong>{category}</strong> chapters</>
                )}.
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {filteredQuestions.length > 0 && (
              <button
                type="button"
                onClick={handleSelectAllVisible}
                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-extrabold transition cursor-pointer text-xs flex items-center gap-1.5 shadow-xs"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Select All {filteredQuestions.length} AR Questions</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setTypeFilter('all')}
              className="px-2.5 py-1.5 rounded-xl border border-amber-500/30 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 transition cursor-pointer font-semibold text-xs"
            >
              Show All Types
            </button>
          </div>
        </div>
      )}

      {loading ? <LoadingScreen /> : (
        <div className="card overflow-hidden p-0 border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
          <DataTable
            key={`${category}-${selectedChapter}-${statusFilter}-${typeFilter}`}
            rowClassName={(q) => (selectedQuestionIds.includes(q.id) ? 'bg-blue-50/60 dark:bg-blue-950/30' : '')}
            columns={[
              {
                key: 'select',
                sortable: false,
                headerRender: () => {
                  const visibleIds = (filteredQuestions || []).map((q) => q.id);
                  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedQuestionIds.includes(id));
                  const someSelected = visibleIds.some((id) => selectedQuestionIds.includes(id));
                  return (
                    <div className="flex items-center justify-center pl-1" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={allSelected}
                        ref={(el) => { if (el) el.indeterminate = !allSelected && someSelected; }}
                        onChange={handleSelectAllVisible}
                        title={allSelected ? "Deselect all questions in this category" : "Select all questions in this category"}
                        className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500 cursor-pointer"
                      />
                    </div>
                  );
                },
                render: (q) => {
                  const isChecked = selectedQuestionIds.includes(q.id);
                  return (
                    <div className="flex items-center justify-center pl-1" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleSelectQuestion(q)}
                        className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500 cursor-pointer"
                      />
                    </div>
                  );
                },
              },
              {
                key: 'serialNumber',
                label: '#',
                render: (q, idx) => {
                  const sNo = q.serialNumber || (idx != null ? idx + 1 : q.id);
                  return (
                    <div className="flex flex-col items-center justify-center min-w-[36px] select-none">
                      <span className="inline-flex items-center justify-center font-mono font-black text-xs text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800/60 rounded-md px-2 py-0.5 shadow-2xs">
                        #{sNo}
                      </span>
                      {q.id && (
                        <span className="text-[9px] text-slate-400 dark:text-slate-500 font-mono mt-0.5" title={`Database ID: ${q.id}`}>
                          ID:{q.id}
                        </span>
                      )}
                    </div>
                  );
                },
              },
              {
                key: 'chapter',
                label: 'Chapter',
                render: (q) => {
                  const chapterName = getQuestionChapter(q);
                  const hasTopic = q.topic && chapterName && q.topic.toLowerCase() !== chapterName.toLowerCase();
                  return (
                    <div className="flex flex-col gap-1 max-w-[200px]">
                      {chapterName ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectChapter(chapterName);
                          }}
                          className={`inline-flex items-center gap-1.5 text-xs font-bold rounded-lg px-2.5 py-1 text-left transition-all cursor-pointer ${selectedChapter.toLowerCase() === chapterName.toLowerCase()
                            ? 'bg-indigo-600 text-white shadow-xs ring-1 ring-indigo-400'
                            : 'text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300'
                            }`}
                          title={`Click to filter by chapter: ${chapterName}`}
                        >
                          <BookOpen className={`h-3.5 w-3.5 shrink-0 ${selectedChapter.toLowerCase() === chapterName.toLowerCase() ? 'text-white' : 'text-indigo-500 dark:text-indigo-400'}`} />
                          <span className="truncate" title={chapterName}>{chapterName}</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400 dark:text-slate-500 italic flex items-center gap-1">
                          <Bookmark className="h-3 w-3 opacity-40" />
                          <span>General</span>
                        </span>
                      )}
                      {hasTopic && (
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 font-medium truncate pl-1" title={`Specific Topic: ${q.topic}`}>
                          Topic: {q.topic}
                        </span>
                      )}
                    </div>
                  );
                },
              },
              {
                key: 'question_text',
                label: 'Question',
                render: (q, idx) => {
                  const sNo = q.serialNumber || (idx != null ? idx + 1 : q.id);
                  const chapterName = getQuestionChapter(q);
                  const hasTopic = q.topic && chapterName && q.topic.toLowerCase() !== chapterName.toLowerCase();
                  const opts = tryParseArray(q.options);
                  const OPTION_KEYS = ['A', 'B', 'C', 'D', 'E'];
                  const hasAnswerKey = q.correct_index !== null && q.correct_index !== undefined && q.correct_index !== '';
                  const correctIdx = hasAnswerKey ? Number(q.correct_index) : -1;
                  const isInteger = q.question_type === 'integer' || q.question_type === 'numerical';
                  return (
                    <div className="flex flex-col gap-1.5 max-w-xl py-1">
                      {/* Top Identification Header: Numbering & Overall Chapter */}
                      <div className="flex flex-wrap items-center gap-1.5 mb-0.5 select-none">
                        <span className="inline-flex items-center gap-1 text-[11px] font-black text-blue-700 dark:text-blue-300 bg-blue-100/70 dark:bg-blue-900/40 px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-800/50">
                          <Hash className="h-3 w-3" />
                          Question #{sNo}
                        </span>
                        {q.status === 'already_chosen' ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setTestsModalQuestion(q);
                            }}
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-violet-700 dark:text-violet-300 bg-violet-100/90 dark:bg-violet-950/60 px-2 py-0.5 rounded-md border border-violet-300 dark:border-violet-700/60 hover:bg-violet-200/80 dark:hover:bg-violet-900/60 transition-colors cursor-pointer shadow-2xs"
                            title={Array.isArray(q.used_in_tests) && q.used_in_tests.length > 0 ? `Selected in ${q.used_in_tests.length} test(s): Click to view details` : 'Already selected in test'}
                          >
                            <BookmarkCheck className="h-3 w-3 text-violet-600 dark:text-violet-400 shrink-0" />
                            <span>In Test{Array.isArray(q.used_in_tests) && q.used_in_tests.length > 0 ? ` (${q.used_in_tests.length})` : ''}</span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800/50">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                            <span>Available</span>
                          </span>
                        )}
                        {(() => {
                          const rawHtmlImgMatch = typeof q.question_text === 'string' ? q.question_text.match(/<img[^>]+src=["']([^"']+)["'][^>]*\/?>/i) : null;
                          const effectiveImageUrl = q.image_url || (rawHtmlImgMatch ? rawHtmlImgMatch[1] : null);
                          return effectiveImageUrl ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-black text-cyan-700 dark:text-cyan-300 bg-cyan-50 dark:bg-cyan-950/40 px-2 py-0.5 rounded-md border border-cyan-300 dark:border-cyan-800/60 shadow-2xs" title="This question has an attached diagram">
                              <Image className="h-3 w-3 text-cyan-600 dark:text-cyan-400 shrink-0" />
                              <span>Diagram</span>
                            </span>
                          ) : null;
                        })()}
                        {isAssertionReason(q) && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-md border border-amber-300 dark:border-amber-800/60 shadow-2xs" title="Assertion-Reason question">
                            <AlertCircle className="h-3 w-3 text-amber-600 dark:text-amber-400 shrink-0" />
                            <span>Assertion-Reason</span>
                          </span>
                        )}
                        {chapterName && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectChapter(chapterName);
                            }}
                            className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md border transition-all cursor-pointer truncate max-w-xs ${selectedChapter.toLowerCase() === chapterName.toLowerCase()
                              ? 'bg-indigo-600 text-white border-indigo-500 shadow-xs ring-1 ring-indigo-400'
                              : 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 hover:scale-102'
                              }`}
                            title={`Filter Question Bank by Chapter: ${chapterName}`}
                          >
                            <BookOpen className="h-3 w-3 shrink-0" />
                            <span className="truncate">{chapterName}</span>
                          </button>
                        )}
                        {hasTopic && (
                          <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/80 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700/50 truncate max-w-[170px]" title={`Specific Topic: ${q.topic}`}>
                            Topic: {q.topic}
                          </span>
                        )}
                        {q.subject && q.subject.toLowerCase() !== category.toLowerCase() && (
                          <span className="text-[10px] font-bold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40 px-1.5 py-0.5 rounded border border-purple-200 dark:border-purple-800/50">
                            {q.subject}
                          </span>
                        )}
                      </div>

                      {(() => {
                        const rawHtmlImgMatch = typeof q.question_text === 'string' ? q.question_text.match(/<img[^>]+src=["']([^"']+)["'][^>]*\/?>/i) : null;
                        const rawMdImgMatch = typeof q.question_text === 'string' ? q.question_text.match(/!\[.*?\]\(((?:https?:\/\/|\/)[^)]+)\)/i) : null;
                        const effectiveImageUrl = q.image_url || (rawHtmlImgMatch ? rawHtmlImgMatch[1] : (rawMdImgMatch ? rawMdImgMatch[1] : null));
                        let cleanQuestionText = q.question_text;
                        if (typeof cleanQuestionText === 'string') {
                          cleanQuestionText = cleanQuestionText
                            .replace(/<img[^>]+src=["'][^"']+["'][^>]*\/?>/gi, '')
                            .replace(/!\[.*?\]\((?:https?:\/\/|\/)[^)]+\)/gi, '')
                            .trim();
                        }

                        return (
                          <>
                            {/* Question Text with LaTeX */}
                            <div className="text-slate-900 dark:text-slate-100 font-bold leading-snug text-xs">
                              <MathRenderer text={cleanQuestionText} />
                            </div>

                            {/* Prominent Question Diagram (Directly beneath question text, before options) */}
                            {effectiveImageUrl && (
                              <div className="my-2 rounded-xl border border-blue-200/90 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/25 p-2.5 max-w-xl transition-all shadow-xs hover:shadow-md">
                                <div className="flex items-center justify-between mb-1.5 pb-1 border-b border-blue-100 dark:border-blue-900/40 select-none">
                                  <span className="inline-flex items-center gap-1.5 text-[11px] font-black text-blue-800 dark:text-blue-300">
                                    <Image className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                                    <span>{q.topic ? `${q.topic} Diagram` : 'Question Diagram'}</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPreviewImageModal({
                                        url: getMediaUrl(effectiveImageUrl),
                                        title: `Question #${sNo} - ${q.topic || 'Question Diagram'}`
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-200 hover:underline cursor-pointer"
                                    title="Click to view full-resolution diagram"
                                  >
                                    <ZoomIn className="h-3.5 w-3.5" />
                                    <span>Enlarge Diagram</span>
                                  </button>
                                </div>
                                <div
                                  className="flex items-center justify-center bg-white dark:bg-slate-900 rounded-lg p-2.5 border border-slate-200 dark:border-slate-800 cursor-zoom-in group overflow-hidden"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPreviewImageModal({
                                      url: getMediaUrl(effectiveImageUrl),
                                      title: `Question #${sNo} - ${q.topic || 'Question Diagram'}`
                                    });
                                  }}
                                  title="Click to zoom in full resolution"
                                >
                                  <img
                                    src={getMediaUrl(effectiveImageUrl)}
                                    alt={`Question #${sNo} diagram`}
                                    className="max-h-64 sm:max-h-72 w-auto max-w-full object-contain rounded transition-transform duration-200 group-hover:scale-[1.02]"
                                    onError={(e) => {
                                      if (!e.target.dataset.triedFallback && !effectiveImageUrl.startsWith('http')) {
                                        e.target.dataset.triedFallback = 'true';
                                        e.target.src = `http://127.0.0.1:5000${effectiveImageUrl.startsWith('/') ? '' : '/'}${effectiveImageUrl}`;
                                      }
                                    }}
                                  />
                                </div>
                              </div>
                            )}
                          </>
                        );
                      })()}

                      {/* Options A/B/C/D */}
                      {!isInteger && opts.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 mt-0.5">
                          {opts.map((opt, i) => {
                            let optText = typeof opt === 'object' ? (opt.text || '') : String(opt);
                            let optImg = typeof opt === 'object' ? (opt.image_url || (Array.isArray(opt.media) && opt.media[0]?.url) || '') : '';
                            if (!optImg && typeof optText === 'string') {
                              const optMd = optText.match(/!\[.*?\]\(((?:https?:\/\/|\/)[^)]+)\)/i);
                              if (optMd) {
                                optImg = optMd[1];
                                optText = optText.replace(/!\[.*?\]\((?:https?:\/\/|\/)[^)]+\)/gi, '').trim();
                              } else if (optText.startsWith('http://') || optText.startsWith('https://')) {
                                optImg = optText.trim();
                                optText = '';
                              }
                            }
                            const isCorrect = hasAnswerKey && i === correctIdx;
                            return (
                              <button
                                type="button"
                                key={i}
                                title={isCorrect ? `Option ${OPTION_KEYS[i]} is selected as correct answer` : `Click to select Option ${OPTION_KEYS[i]} as the correct answer key`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleQuickSetAnswerKey(q, i);
                                }}
                                className={`group flex items-start gap-1.5 rounded-lg px-2 py-1 text-[11px] leading-snug text-left transition-all cursor-pointer select-none ${isCorrect
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-400 dark:border-emerald-600/70 text-emerald-900 dark:text-emerald-200 font-bold ring-1 ring-emerald-500/30 shadow-xs'
                                  : 'bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/40 text-slate-700 dark:text-slate-300 hover:border-emerald-400 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20'
                                  }`}
                              >
                                <span className={`font-black shrink-0 ${isCorrect ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400'}`}>
                                  {OPTION_KEYS[i] || (i + 1)}.
                                </span>
                                <div className="flex-1 min-w-0 flex flex-col gap-1">
                                  {optText && <MathRenderer text={optText} className="min-w-0" />}
                                  {optImg && (
                                    <div className="flex items-center gap-1 mt-0.5">
                                      <img
                                        src={getMediaUrl(optImg)}
                                        alt={`Option ${OPTION_KEYS[i]} diagram`}
                                        className="h-14 max-w-[140px] object-contain rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5"
                                        onError={(e) => {
                                          if (!e.target.dataset.triedFallback && !optImg.startsWith('http')) {
                                            e.target.dataset.triedFallback = 'true';
                                            e.target.src = `http://127.0.0.1:5000${optImg.startsWith('/') ? '' : '/'}${optImg}`;
                                          }
                                        }}
                                      />
                                      <span className="text-[9px] text-slate-400 font-medium">diagram</span>
                                    </div>
                                  )}
                                </div>
                                {isCorrect ? (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500 mt-0.5" />
                                ) : (
                                  <span className="opacity-0 group-hover:opacity-100 text-[9px] text-emerald-600 dark:text-emerald-400 font-bold shrink-0 mt-0.5 transition-opacity">Select</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Warning when answer key is missing */}
                      {!isInteger && !hasAnswerKey && opts.length > 0 && (
                        <div className="text-[10px] text-amber-600 dark:text-amber-400 font-medium mt-0.5 flex items-center gap-1">
                          <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                          <span>Answer key not provided (click an option above to select)</span>
                        </div>
                      )}

                      {/* Integer answer */}
                      {isInteger && (
                        <div className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/50 rounded-lg px-2.5 py-1.5 flex items-center gap-2 mt-1">
                          <Hash className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
                          <span>Correct Integer Answer: <strong className="font-mono text-xs font-black text-indigo-900 dark:text-indigo-100">{q.numeric_answer != null ? q.numeric_answer : 'Not specified'}</strong></span>
                          {q.question_type === 'numerical' && q.numerical_tolerance ? (
                            <span className="text-[10px] text-slate-500 font-mono">(±{q.numerical_tolerance})</span>
                          ) : null}
                        </div>
                      )}

                      {/* Solution preview with optional solution diagram */}
                      {(q.solution || q.solution_image_url) && (
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 italic border-t border-slate-100 dark:border-slate-800 pt-1 space-y-1">
                          {q.solution && (
                            <div>
                              <span className="font-semibold not-italic text-slate-400 dark:text-slate-500">Sol: </span>
                              <MathRenderer text={q.solution} className="inline" />
                            </div>
                          )}
                          {q.solution_image_url && (
                            <div className="flex items-center gap-2 not-italic pt-1">
                              <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                                <Image className="h-3 w-3" />
                                Solution Diagram:
                              </span>
                              <img
                                src={getMediaUrl(q.solution_image_url)}
                                alt="Solution diagram"
                                className="h-16 max-w-[180px] object-contain rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 cursor-pointer"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPreviewImageModal({
                                    url: getMediaUrl(q.solution_image_url),
                                    title: `Question #${sNo} - Solution Diagram`
                                  });
                                }}
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                }
              },
              {
                key: 'question_type', label: 'Type', render: (q) => {
                  const typeColors = {
                    integer: 'text-indigo-700 dark:text-indigo-300 bg-indigo-500/15 border-indigo-500/30',
                    numerical: 'text-cyan-700 dark:text-cyan-300 bg-cyan-500/15 border-cyan-500/30',
                    multi_select: 'text-purple-700 dark:text-purple-300 bg-purple-500/15 border-purple-500/30',
                    assertion_reason: 'text-amber-700 dark:text-amber-300 bg-amber-500/15 border-amber-500/30',
                    match_the_following: 'text-teal-700 dark:text-teal-300 bg-teal-500/15 border-teal-500/30',
                    coding: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/15 border-emerald-500/30',
                    subjective: 'text-rose-700 dark:text-rose-300 bg-rose-500/15 border-rose-500/30',
                  };
                  const isAR = isAssertionReason(q);
                  const effectiveType = isAR ? 'assertion_reason' : q.question_type;
                  const colorClass = typeColors[effectiveType] || 'text-blue-600 dark:text-blue-400 bg-blue-500/10 border-blue-500/20';
                  const labelMap = {
                    mcq: 'Single MCQ',
                    single_choice: 'Single MCQ',
                    multi_select: 'Multi MCQ',
                    integer: 'Integer',
                    numerical: 'Numerical',
                    assertion_reason: 'Assertion-Reason',
                    match_the_following: 'Match Following',
                    coding: 'Coding',
                    subjective: 'Subjective',
                  };
                  return (
                    <span className={`uppercase text-[10px] font-black tracking-wider px-2.5 py-0.5 rounded-full border ${colorClass}`}>
                      {labelMap[effectiveType] || effectiveType}
                    </span>
                  );
                }
              },
              {
                key: 'difficulty', label: 'Difficulty', render: (q) => (
                  <Badge color={q.difficulty === 'hard' ? 'red' : q.difficulty === 'medium' ? 'amber' : 'green'}>
                    {q.difficulty || 'medium'}
                  </Badge>
                )
              },
              {
                key: 'status',
                label: 'Status',
                render: (q) => {
                  const isUsed = q.status === 'already_chosen';
                  const testCount = Array.isArray(q.used_in_tests) ? q.used_in_tests.length : (q.test_count || 0);
                  return isUsed ? (
                    <button
                      type="button"
                      onClick={() => setTestsModalQuestion(q)}
                      className="group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-violet-500/15 border border-violet-500/30 text-violet-700 dark:text-violet-300 hover:bg-violet-500/25 transition-all cursor-pointer shadow-2xs"
                      title="Click to view tests using this question"
                    >
                      <BookmarkCheck className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                      <span>In Test</span>
                      {testCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-violet-600 text-white text-[9px] font-black group-hover:scale-105 transition-transform">
                          {testCount}
                        </span>
                      )}
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                      <span>Available</span>
                    </span>
                  );
                }
              },
              { key: 'marks', label: 'Marks', render: (q) => <span className="font-black text-slate-900 dark:text-white text-xs">{q.marks}</span> },
              {
                key: 'actions', label: '', render: (q) => (
                  <div className="flex justify-end pr-2">
                    <ActionDropdown
                      items={[
                        {
                          label: 'Edit Question',
                          icon: Pencil,
                          onClick: () => openEdit(q),
                          color: 'text-blue-600 dark:text-blue-400',
                        },
                        ...(Array.isArray(q.used_in_tests) && q.used_in_tests.length > 0 ? [
                          {
                            label: `View In Tests (${q.used_in_tests.length})`,
                            icon: ExternalLink,
                            onClick: () => setTestsModalQuestion(q),
                            color: 'text-violet-600 dark:text-violet-400',
                          }
                        ] : []),
                        {
                          label: q.status === 'already_chosen' ? 'Mark as Available' : 'Mark as Selected in Test',
                          icon: BookmarkCheck,
                          onClick: () => handleToggleStatus(q),
                          color: q.status === 'already_chosen' ? 'text-emerald-600 dark:text-emerald-400' : 'text-violet-600 dark:text-violet-400',
                        },
                        {
                          label: 'Delete Question',
                          icon: Trash2,
                          onClick: () => setDeleteQuestionId(q.id),
                          danger: true,
                        },
                      ]}
                    />
                  </div>
                )
              },
            ]}
            rows={questionsWithSerial}
            emptyMessage={
              typeFilter === 'assertion_reason'
                ? selectedChapter !== 'all'
                  ? `No Assertion-Reason questions found in ${examType} chapter "${selectedChapter}".`
                  : `No Assertion-Reason questions found in ${examType} ${category}.`
                : category === 'PYQ'
                  ? `No questions in the ${examType} PYQ section yet. Questions will be added to this section soon.`
                  : selectedChapter !== 'all'
                    ? `No questions found for ${examType} chapter "${selectedChapter}".`
                    : `No questions in ${examType} ${category}. Upload a ${examType} PDF, import via CSV, or add manually.`
            }
          />
        </div>
      )}

      {/* Add / Edit Question Modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit question' : 'Add question'} size="lg">
        <form onSubmit={saveQuestion} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 relative z-30">
            <div>
              <label className="label">Target Curriculum</label>
              <CustomSelectDropdown
                value={form.exam_type || examType}
                options={[
                  { value: 'NEET', label: '🩺 NEET (Medical)' },
                  { value: 'JEE', label: '⚙️ JEE (Engineering)' },
                ]}
                onChange={(val) => {
                  const newExam = val;
                  setForm((f) => {
                    let nextSubj = f.subject;
                    if (newExam === 'JEE' && (nextSubj === 'Botany' || nextSubj === 'Zoology')) {
                      nextSubj = 'Physics';
                    } else if (newExam === 'NEET' && nextSubj === 'Mathematics') {
                      nextSubj = 'Physics';
                    }
                    return {
                      ...f,
                      exam_type: newExam,
                      subject: nextSubj,
                      category: f.category === 'PYQ' ? 'PYQ' : nextSubj,
                    };
                  });
                }}
              />
            </div>
            <div>
              <label className="label">Question type</label>
              <CustomSelectDropdown
                value={form.question_type}
                options={[
                  { value: 'mcq', label: 'Single correct MCQ' },
                  { value: 'multi_select', label: 'Multiple correct MCQ' },
                  { value: 'integer', label: 'Integer type' },
                  { value: 'numerical', label: 'Numerical answer type' },
                  { value: 'assertion_reason', label: 'Assertion-reason type' },
                  { value: 'match_the_following', label: 'Match the following' },
                  { value: 'coding', label: 'Coding' },
                  { value: 'subjective', label: 'Subjective' },
                ]}
                onChange={(val) => {
                  const isIntOrNum = val === 'integer' || val === 'numerical';
                  setForm((f) => ({
                    ...f,
                    question_type: val,
                    numeric_answer: isIntOrNum ? (f.numeric_answer !== '' && f.numeric_answer != null ? f.numeric_answer : 0) : null,
                    numerical_tolerance: val === 'numerical' ? (f.numerical_tolerance ?? 0.01) : 0,
                    options: isIntOrNum ? '' : (f.options || 'Option A|Option B|Option C|Option D'),
                    correct_index: isIntOrNum ? null : (f.correct_index ?? 0),
                  }));
                }}
              />
            </div>
            <div>
              <label className="label">Marks</label>
              <input type="number" min={1} className="input" value={form.marks} onChange={(e) => setForm((f) => ({ ...f, marks: Number(e.target.value) }))} />
            </div>
            <div>
              <label className="label">Test Status</label>
              <CustomSelectDropdown
                value={form.status || 'normal'}
                options={[
                  { value: 'normal', label: '🟢 Available (Unused)' },
                  { value: 'already_chosen', label: '🟣 Selected in Test' },
                ]}
                onChange={(val) => setForm((f) => ({ ...f, status: val }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 relative z-20">
            <div>
              <label className="label">Subject</label>
              <CustomSelectDropdown
                value={form.subject_id || form.subject || ''}
                placeholder="Select subject"
                options={[
                  { id: '', name: 'Select subject' },
                  ...subjectsList.filter((s) => {
                    const sName = (s.name || '').toLowerCase();
                    const targetExam = form.exam_type || examType;
                    if (targetExam === 'JEE' && (sName === 'botany' || sName === 'zoology')) return false;
                    if (targetExam === 'NEET' && sName === 'mathematics') return false;
                    return true;
                  })
                ]}
                onChange={(val, opt) => {
                  const subjObj = opt || subjectsList.find(s => (s.id !== undefined && String(s.id) === String(val)) || (s.name && s.name.toLowerCase() === String(val).toLowerCase()));
                  const nextSubjId = (subjObj && subjObj.id !== undefined && subjObj.id !== '' && !isNaN(Number(subjObj.id))) ? Number(subjObj.id) : (val !== '' && val !== null && !isNaN(Number(val)) ? Number(val) : val);
                  const nextSubjName = (subjObj && (subjObj.name || subjObj.label)) ? (subjObj.name || subjObj.label) : String(val || '');
                  setForm((f) => ({
                    ...f,
                    subject_id: nextSubjId || null,
                    subject: nextSubjName,
                    chapter_id: null,
                    topic: ''
                  }));
                }}
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="label mb-0">Chapter</label>
                <button
                  type="button"
                  onClick={() => setCustomChapterMode((prev) => !prev)}
                  className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline font-bold cursor-pointer"
                >
                  {customChapterMode ? 'Select from list' : '+ Enter custom'}
                </button>
              </div>
              {customChapterMode ? (
                <input
                  type="text"
                  className="input text-xs"
                  placeholder="e.g. Sexual Reproduction in Flowering Plants"
                  value={form.chapter || ''}
                  onChange={(e) => setForm((f) => ({ ...f, chapter: e.target.value }))}
                />
              ) : (
                <CustomSelectDropdown
                  value={form.chapter_id || form.chapter || ''}
                  placeholder="Select chapter"
                  disabled={!form.subject_id && !form.subject}
                  options={[{ id: '', name: 'Select chapter' }, ...chaptersList]}
                  onChange={(val, opt) => {
                    const chapObj = opt || chaptersList.find(c => (c.id !== undefined && String(c.id) === String(val)) || (c.name && c.name.toLowerCase() === String(val).toLowerCase()));
                    const nextChapId = (chapObj && chapObj.id !== undefined && chapObj.id !== '' && !isNaN(Number(chapObj.id))) ? Number(chapObj.id) : (val !== '' && val !== null && !isNaN(Number(val)) ? Number(val) : null);
                    const nextChapterName = (chapObj && (chapObj.name || chapObj.label)) ? (chapObj.name || chapObj.label) : String(val || '');
                    setForm((f) => ({
                      ...f,
                      chapter_id: nextChapId || null,
                      chapter: nextChapterName,
                    }));
                  }}
                />
              )}
            </div>
            <div>
              <label className="label">Specific Topic (Optional)</label>
              <input
                type="text"
                className="input text-xs"
                placeholder="e.g. Pollen Grain Viability / Double Fertilization"
                value={form.topic || ''}
                onChange={(e) => setForm((f) => ({ ...f, topic: e.target.value }))}
              />
            </div>
            <div>
              <label className="label">Difficulty</label>
              <CustomSelectDropdown
                value={form.difficulty || 'medium'}
                options={[
                  { value: 'easy', label: 'Easy' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'hard', label: 'Hard' },
                ]}
                onChange={(val) => setForm((f) => ({ ...f, difficulty: val }))}
              />
            </div>
          </div>

          <div>
            <label className="label">Question text</label>
            <textarea rows={3} className="input" required value={form.question_text} onChange={(e) => setForm((f) => ({ ...f, question_text: e.target.value }))} />
          </div>

          {form.question_type === 'assertion_reason' && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div>
                <label className="label">Assertion (A)</label>
                <textarea rows={2} className="input" placeholder="Statement 1" value={form.assertion_text || ''} onChange={(e) => setForm((f) => ({ ...f, assertion_text: e.target.value }))} />
              </div>
              <div>
                <label className="label">Reason (R)</label>
                <textarea rows={2} className="input" placeholder="Statement 2" value={form.reason_text || ''} onChange={(e) => setForm((f) => ({ ...f, reason_text: e.target.value }))} />
              </div>
            </div>
          )}

          {(form.question_type === 'mcq' || form.question_type === 'single_choice' || form.question_type === 'multi_select' || form.question_type === 'assertion_reason' || form.question_type === 'match_the_following') && (() => {
            const isMulti = form.question_type === 'multi_select';
            const optsList = Array.isArray(form.options) ? form.options : [];
            const OPT_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

            return (
              <div className="space-y-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 p-3.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    {isMulti
                      ? 'Answer Options (check all correct; diagram/graph upload available per option)'
                      : 'Answer Options (select one correct; diagram/graph upload available per option)'}
                  </label>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 dark:text-blue-400 hover:text-blue-700 hover:underline cursor-pointer"
                    onClick={() => {
                      const nextKey = OPT_LETTERS[optsList.length] || String.fromCharCode(65 + optsList.length);
                      setForm((f) => ({
                        ...f,
                        options: [...(Array.isArray(f.options) ? f.options : []), { key: nextKey, text: '', image_url: '' }],
                      }));
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Option</span>
                  </button>
                </div>

                <div className="space-y-3">
                  {optsList.map((opt, i) => {
                    const optKey = (typeof opt === 'object' && opt?.key) ? opt.key : (OPT_LETTERS[i] || String.fromCharCode(65 + i));
                    const optText = typeof opt === 'object' ? (opt.text || opt.label || '') : String(opt || '');
                    const optImg = typeof opt === 'object' ? (opt.image_url || opt.image || opt.url || '') : '';
                    const isCorrect = isMulti
                      ? (Array.isArray(form.correct_indices) && form.correct_indices.includes(i))
                      : Number(form.correct_index) === i;

                    return (
                      <div
                        key={i}
                        className={`rounded-xl border p-3 space-y-2.5 transition-all ${isCorrect
                          ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 shadow-xs'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60'
                          }`}
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800/60 pb-2">
                          <div className="flex items-center gap-2">
                            {isMulti ? (
                              <input
                                type="checkbox"
                                className="h-4 w-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                                checked={isCorrect}
                                onChange={(e) => {
                                  const cur = Array.isArray(form.correct_indices) ? [...form.correct_indices] : [];
                                  const next = e.target.checked
                                    ? Array.from(new Set([...cur, i]))
                                    : cur.filter((x) => x !== i);
                                  setForm((f) => ({ ...f, correct_indices: next, correct_indices_str: next.join(',') }));
                                }}
                              />
                            ) : (
                              <input
                                type="radio"
                                name="correct_bank_opt"
                                className="h-4 w-4 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                                checked={isCorrect}
                                onChange={() => setForm((f) => ({ ...f, correct_index: i, correct_indices: [i] }))}
                              />
                            )}
                            <span className={`text-xs font-black ${isCorrect ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-700 dark:text-slate-300'}`}>
                              Option ({optKey}) {isCorrect && '✓ Correct Answer'}
                            </span>
                          </div>

                          {optsList.length > 2 && (
                            <button
                              type="button"
                              className="text-[11px] font-bold text-rose-500 hover:text-rose-700 hover:underline cursor-pointer"
                              onClick={() => {
                                setForm((f) => {
                                  const curOpts = Array.isArray(f.options) ? f.options : [];
                                  const nextOpts = curOpts.filter((_, idx) => idx !== i);
                                  const nextIdx = Number(f.correct_index) === i ? 0 : (Number(f.correct_index) > i ? Number(f.correct_index) - 1 : Number(f.correct_index));
                                  const nextIndices = (f.correct_indices || []).filter((x) => x !== i).map((x) => (x > i ? x - 1 : x));
                                  return {
                                    ...f,
                                    options: nextOpts,
                                    correct_index: nextIdx,
                                    correct_indices: nextIndices,
                                    correct_indices_str: nextIndices.join(','),
                                  };
                                });
                              }}
                            >
                              Remove
                            </button>
                          )}
                        </div>

                        <textarea
                          rows={2}
                          className="input text-xs"
                          placeholder={`Enter Option (${optKey}) text, values, formulas...`}
                          value={optText}
                          onChange={(e) => {
                            const val = e.target.value;
                            setForm((f) => {
                              const cur = Array.isArray(f.options) ? [...f.options] : [];
                              cur[i] = {
                                ...(typeof cur[i] === 'object' ? cur[i] : { key: optKey }),
                                key: optKey,
                                text: val,
                              };
                              return { ...f, options: cur };
                            });
                          }}
                        />

                        {optText && (
                          <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 text-xs">
                            <span className="text-[10px] font-bold text-slate-400 block mb-0.5">Live Math Preview:</span>
                            <MathRenderer text={optText} />
                          </div>
                        )}

                        <QuestionImageUploader
                          label={`Option (${optKey}) Diagram / Graph / Circuit Image (Optional)`}
                          value={optImg}
                          onChange={(url) => {
                            setForm((f) => {
                              const cur = Array.isArray(f.options) ? [...f.options] : [];
                              cur[i] = {
                                ...(typeof cur[i] === 'object' ? cur[i] : { key: optKey, text: '' }),
                                key: optKey,
                                image_url: url,
                              };
                              return { ...f, options: cur };
                            });
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {form.question_type === 'integer' && (
            <div className="rounded-xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/50 dark:bg-indigo-950/20 p-4 space-y-2">
              <label className="label text-indigo-900 dark:text-indigo-200 font-extrabold flex items-center gap-1.5 mb-1">
                <Hash className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                Correct Integer Answer (Whole Number)
              </label>
              <input
                className="input font-mono text-base font-bold max-w-xs"
                type="number"
                step="1"
                placeholder="e.g. 4"
                required
                value={form.numeric_answer ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, numeric_answer: e.target.value !== '' ? parseInt(e.target.value, 10) : '' }))}
              />
              <p className="text-xs text-indigo-700/80 dark:text-indigo-300/80">
                Candidate will type a whole integer value (e.g. 0, 1, 2, 42) during the exam.
              </p>
            </div>
          )}

          {form.question_type === 'numerical' && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/50 dark:bg-indigo-950/20 p-4">
              <div>
                <label className="label text-indigo-900 dark:text-indigo-200 font-extrabold">Correct Numerical Value</label>
                <input
                  className="input font-mono text-base font-bold"
                  type="number"
                  step="any"
                  placeholder="e.g. 12.5"
                  required
                  value={form.numeric_answer ?? ''}
                  onChange={(e) => setForm((f) => ({ ...f, numeric_answer: e.target.value !== '' ? parseFloat(e.target.value) : '' }))}
                />
              </div>
              <div>
                <label className="label text-indigo-900 dark:text-indigo-200 font-extrabold">Tolerance (±)</label>
                <input
                  className="input font-mono text-base font-bold"
                  type="number"
                  step="any"
                  min={0}
                  value={form.numerical_tolerance ?? 0.01}
                  onChange={(e) => setForm((f) => ({ ...f, numerical_tolerance: parseFloat(e.target.value) || 0 }))}
                />
              </div>
            </div>
          )}

          <QuestionImageUploader
            value={form.image_url || ''}
            onChange={(url) => setForm((f) => ({ ...f, image_url: url }))}
          />

          <div>
            <label className="label">Detailed Solution Explanation (optional)</label>
            <textarea rows={3} className="input" placeholder="Explain the step-by-step solution..." value={form.solution || ''} onChange={(e) => setForm((f) => ({ ...f, solution: e.target.value }))} />
          </div>

          <QuestionImageUploader
            label="Solution Diagram / Step-by-Step Image (Optional)"
            value={form.solution_image_url || ''}
            onChange={(url) => setForm((f) => ({ ...f, solution_image_url: url }))}
          />

          <div className="flex justify-end gap-3 pt-2 border-t border-slate-100 mt-4">
            <button type="button" className="btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Spinner className="h-4 w-4" /> : 'Save Question'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={csvOpen} onClose={() => setCsvOpen(false)} title={`Bulk CSV Import to ${examType} Question Bank`} size="lg">
        <div className="mb-3 flex items-center justify-between p-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <span className="text-base">{examType === 'JEE' ? '⚙️' : '🩺'}</span>
            <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
              Active Curriculum: <strong className="text-indigo-600 dark:text-indigo-400">{examType} Section</strong>
            </span>
          </div>
          <span className="text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
            {examType === 'JEE' ? 'Engineering' : 'Medical'}
          </span>
        </div>
        <p className="mb-3 text-sm text-muted">
          Columns: category, question_text, question_type, marks, options, correct_index, correct_indices, solution, subject_id, chapter_id, difficulty, image_url.
          If CSV has no category column, questions go to <strong>{category}</strong> ({examType}).
        </p>
        <div className="mb-3 flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={handleFile} />
          <button type="button" className="btn-secondary text-xs" onClick={() => fileRef.current?.click()}>Choose CSV file</button>
          <button type="button" className="btn-secondary text-xs" onClick={() => setCsvText(BANK_CSV_TEMPLATE)}>Load template</button>
        </div>
        <textarea className="input font-mono text-xs" rows={12} value={csvText} onChange={(e) => setCsvText(e.target.value)} />
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={() => setCsvOpen(false)}>Cancel</button>
          <button type="button" className="btn-primary" onClick={uploadCsv} disabled={uploading}>
            {uploading ? <Spinner className="h-4 w-4" /> : 'Import to bank'}
          </button>
        </div>
      </Modal>

      {/* Upload PDF Modal */}
      <Modal
        open={pdfOpen}
        onClose={() => !pdfUploading && setPdfOpen(false)}
        title="Upload Questions & Answers from PDF"
        size="lg"
      >
        {pdfSuccessData ? (
          <div className="space-y-5 p-2 text-center">
            <div className="mx-auto h-14 w-14 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 flex items-center justify-center">
              <CheckCircle2 className="h-8 w-8" />
            </div>

            <div className="space-y-2">
              <h3 className="font-extrabold text-lg text-slate-900 dark:text-white">
                Import Successful!
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                Successfully extracted and added <strong className="text-emerald-600 dark:text-emerald-400">{pdfSuccessData.created}</strong> question(s) with options, answers, and solutions into the Question Bank.
              </p>
            </div>

            {pdfSuccessData.categories?.length > 0 && (
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 text-left">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-2">
                  Subjects Updated:
                </span>
                <div className="flex flex-wrap gap-2">
                  {pdfSuccessData.categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setCategory(cat);
                        setPdfOpen(false);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-400 border border-blue-500/20 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>{cat}</span>
                      <span className="text-[10px] bg-blue-600 text-white rounded-full px-1.5 py-0.2">View</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-center gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={openPdfModal}
                className="px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer text-xs"
              >
                Upload Another PDF
              </button>
              <button
                type="button"
                onClick={() => {
                  if (pdfCategory === 'PYQ') {
                    setCategory('PYQ');
                    if (pdfPyqSubject && pdfPyqSubject !== 'auto') {
                      setPyqSubject(pdfPyqSubject);
                    }
                  } else if (pdfSuccessData.categories?.[0]) {
                    setCategory(pdfSuccessData.categories[0]);
                  }
                  if (pdfSuccessData.chapter) {
                    setSelectedChapter(pdfSuccessData.chapter);
                  }
                  setPdfOpen(false);
                }}
                className="px-6 py-2.5 rounded-xl font-extrabold text-white bg-blue-600 hover:bg-blue-500 shadow-lg shadow-blue-500/20 transition cursor-pointer text-xs"
              >
                Done & View Questions
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={uploadPdf} className="space-y-4">
            <div className="p-3 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900/40 flex items-start gap-3">
              <div className="h-8 w-8 rounded-xl bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 mt-0.5">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="text-xs">
                <p className="font-extrabold text-indigo-950 dark:text-indigo-200">
                  AI-Powered Multi-Subject PDF Question & Solution Extractor
                </p>
                <p className="text-indigo-800/80 dark:text-indigo-300/80 mt-0.5 leading-relaxed">
                  Upload question papers (NEET, JEE, CBSE, etc.). Questions, options, diagrams, formulas, answer keys, and step-by-step solutions are automatically extracted and organized by subject.
                </p>
              </div>
            </div>

            {/* Target Curriculum / Exam Stream */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Layers className="h-3.5 w-3.5 text-indigo-500" /> Target Curriculum / Exam
                </label>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Select exam stream for this PDF
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handlePdfExamTypeChange('NEET')}
                  disabled={pdfUploading}
                  className={`px-3 py-2.5 rounded-xl border text-xs font-black transition-all flex items-center justify-center gap-2 cursor-pointer ${pdfExamType === 'NEET'
                    ? 'bg-blue-600 text-white border-blue-500 shadow-sm shadow-blue-500/30 ring-1 ring-blue-400/40'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                    }`}
                >
                  <span className="text-sm">🩺</span>
                  <span>NEET</span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${pdfExamType === 'NEET' ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                    }`}>Medical</span>
                </button>
                <button
                  type="button"
                  onClick={() => handlePdfExamTypeChange('JEE')}
                  disabled={pdfUploading}
                  className={`px-3 py-2.5 rounded-xl border text-xs font-black transition-all flex items-center justify-center gap-2 cursor-pointer ${pdfExamType === 'JEE'
                    ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm shadow-emerald-500/30 ring-1 ring-emerald-400/40'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                    }`}
                >
                  <span className="text-sm">⚙️</span>
                  <span>JEE</span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${pdfExamType === 'JEE' ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                    }`}>Engineering</span>
                </button>
              </div>
            </div>

            {/* Target Subject Selector */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <BookOpen className="h-3.5 w-3.5 text-indigo-500" /> Target Subject / Category
                </label>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Choose a subject or auto-detect
                </span>
              </div>
              <CustomSelectDropdown
                value={pdfCategory}
                options={[
                  { value: 'auto', label: '✨ Auto-Detect by Subject (Multi-Subject paper)' },
                  ...(pdfExamType === 'JEE' ? JEE_CATEGORIES : NEET_CATEGORIES).map((c) => ({ value: c, label: c })),
                ]}
                onChange={handlePdfSubjectChange}
                disabled={pdfUploading}
              />
            </div>

            {/* PYQ Target Subject Selector */}
            {pdfCategory === 'PYQ' && (
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-extrabold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5 text-amber-500" /> Which Subject do you want to add this PYQ to? <span className="text-rose-500">*</span>
                  </label>
                  <span className="text-[11px] text-amber-700 dark:text-amber-300 font-semibold">
                    Target Subject for PYQ
                  </span>
                </div>
                <CustomSelectDropdown
                  value={pdfPyqSubject}
                  placeholder={`Select PYQ Subject (${pdfExamType === 'JEE' ? 'Physics, Chemistry, Mathematics' : 'Physics, Chemistry, Botany, Zoology'})`}
                  options={[
                    { value: 'auto', label: '✨ Auto-Detect Subject from questions' },
                    ...(pdfExamType === 'JEE'
                      ? ['Physics', 'Chemistry', 'Mathematics']
                      : ['Physics', 'Chemistry', 'Botany', 'Zoology']
                    ).map((name) => ({ value: name, label: name })),
                  ]}
                  onChange={handlePdfPyqSubjectChange}
                  disabled={pdfUploading}
                />
                <p className="text-[11px] text-amber-800 dark:text-amber-300">
                  Selected: <strong className="font-bold underline">{pdfPyqSubject === 'auto' ? 'Auto-Detect' : pdfPyqSubject}</strong>. This ensures questions appear in the <strong>PYQ → {pdfPyqSubject === 'auto' ? 'Auto-Detected Subject' : pdfPyqSubject}</strong> section!
                </p>
              </div>
            )}

            {/* Target Chapter Selector */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Bookmark className="h-3.5 w-3.5 text-indigo-500" /> Target Chapter
                </label>
                {pdfCategory !== 'auto' && !pdfCustomChapterMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setPdfCustomChapterMode(true);
                      setPdfChapter('__custom__');
                    }}
                    className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline font-bold cursor-pointer"
                  >
                    + Enter New Chapter Name
                  </button>
                )}
                {pdfCustomChapterMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setPdfCustomChapterMode(false);
                      setPdfChapter('auto');
                    }}
                    className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline font-bold cursor-pointer"
                  >
                    ← Choose from Existing Chapters
                  </button>
                )}
              </div>

              {pdfCustomChapterMode ? (
                <div className="relative">
                  <input
                    type="text"
                    value={pdfCustomChapter}
                    onChange={(e) => setPdfCustomChapter(e.target.value)}
                    placeholder="Enter chapter name (e.g., Hydrocarbons, Thermodynamics, Biological Classification)..."
                    disabled={pdfUploading}
                    className="w-full rounded-2xl border border-indigo-300 dark:border-indigo-800 bg-white dark:bg-slate-900/90 px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <p className="text-[11px] text-indigo-600/90 dark:text-indigo-400/90 mt-1">
                    All extracted questions from this PDF will be assigned to this chapter under {pdfCategory === 'PYQ' ? `PYQ (${pdfPyqSubject})` : pdfCategory}.
                  </p>
                </div>
              ) : (
                <CustomSelectDropdown
                  value={pdfChapter}
                  placeholder={pdfChaptersLoading ? 'Loading chapters...' : 'Select chapter'}
                  options={
                    pdfCategory === 'auto'
                      ? [{ value: 'auto', label: '✨ Auto-Detect Chapter (from question text & syllabus)' }]
                      : [
                        { value: 'auto', label: '✨ Auto-Detect Chapter (from question text & syllabus)' },
                        ...pdfChaptersList.map((ch) => ({
                          id: ch.id,
                          value: ch.name,
                          label: ch.name
                        })),
                        { value: '__custom__', label: '+ Enter Custom Chapter Name...' }
                      ]
                  }
                  onChange={handlePdfChapterChange}
                  disabled={pdfUploading || (pdfCategory === 'auto' && (!pdfPyqSubject || pdfPyqSubject === 'auto')) || pdfChaptersLoading}
                />
              )}

              {pdfCategory === 'auto' && (
                <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1 italic">
                  Select a specific subject above to filter and assign a target chapter.
                </p>
              )}
              {pdfCategory !== 'auto' && !pdfCustomChapterMode && pdfChaptersList.length === 0 && !pdfChaptersLoading && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                  No existing chapters listed for {pdfCategory === 'PYQ' ? pdfPyqSubject : pdfCategory}. Choose "+ Enter New Chapter Name" to assign a custom chapter or keep Auto-Detect.
                </p>
              )}
            </div>

            {/* Question Paper PDF */}
            <div>
              <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block mb-1.5">
                Question Paper PDF <span className="text-rose-500">*</span>
              </label>

              <input
                ref={pdfInputRef}
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                disabled={pdfUploading}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setPdfFile(f);
                  e.target.value = '';
                }}
              />

              {pdfFile ? (
                <div className="flex items-center justify-between p-3 rounded-2xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-10 w-10 rounded-xl bg-indigo-500 text-white flex items-center justify-center shrink-0">
                      <FileText className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 text-left">
                      <p className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                        {pdfFile.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                        {formatBytes(pdfFile.size)} • Ready for AI extraction
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={pdfUploading}
                    onClick={() => setPdfFile(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
                    title="Remove file"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <div
                  onClick={() => !pdfUploading && pdfInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-500 dark:hover:border-indigo-500 rounded-2xl p-6 text-center cursor-pointer transition bg-slate-50/50 dark:bg-slate-900/30 group"
                >
                  <div className="h-12 w-12 rounded-2xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-2 group-hover:scale-110 transition-transform">
                    <UploadCloud className="h-6 w-6" />
                  </div>
                  <p className="text-xs font-extrabold text-slate-800 dark:text-slate-200">
                    Click to choose or drag & drop Question Paper PDF
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Accepts NEET, JEE, or any exam PDF with questions & answers (up to 100MB)
                  </p>
                </div>
              )}
            </div>

            {/* Answer Key / Solutions PDF (Optional) */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  Separate Answer Key / Detailed Solutions PDF <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
              </div>

              <input
                ref={answerKeyInputRef}
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                disabled={pdfUploading}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setAnswerKeyFile(f);
                  e.target.value = '';
                }}
              />

              {answerKeyFile ? (
                <div className="flex items-center justify-between p-3 rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-10 w-10 rounded-xl bg-emerald-500 text-white flex items-center justify-center shrink-0">
                      <FileText className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 text-left">
                      <p className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                        {answerKeyFile.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                        {formatBytes(answerKeyFile.size)} • Answer Key & Solutions
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={pdfUploading}
                    onClick={() => setAnswerKeyFile(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
                    title="Remove file"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={pdfUploading}
                  onClick={() => answerKeyInputRef.current?.click()}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 hover:bg-slate-100 dark:hover:bg-slate-800/80 text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <FileUp className="h-3.5 w-3.5 text-slate-500" />
                  <span>+ Attach Separate Answer Key or Solutions PDF</span>
                </button>
              )}
            </div>

            {/* Settings Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Default Marks
                </label>
                <input
                  type="number"
                  min={1}
                  disabled={pdfUploading}
                  className="input text-xs"
                  value={pdfMarks}
                  onChange={(e) => setPdfMarks(Number(e.target.value) || 4)}
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Default Difficulty
                </label>
                <CustomSelectDropdown
                  value={pdfDifficulty}
                  disabled={pdfUploading}
                  options={[
                    { value: 'easy', label: 'Easy' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'hard', label: 'Hard' },
                  ]}
                  onChange={(val) => setPdfDifficulty(val)}
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Page Range <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. 1-20, 116 (all if blank)"
                  disabled={pdfUploading}
                  className="input text-xs"
                  value={pdfPageRange}
                  onChange={(e) => setPdfPageRange(e.target.value)}
                />
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Question batch + Answer Key page (e.g. 1-20, 116)
                </p>
              </div>

              <div className="flex items-end">
                <label className="flex items-center gap-2 cursor-pointer pb-2.5">
                  <input
                    type="checkbox"
                    checked={pdfIncludeAnswers}
                    disabled={pdfUploading}
                    onChange={(e) => setPdfIncludeAnswers(e.target.checked)}
                    className="h-4 w-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
                  />
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Extract Answers
                  </span>
                </label>
              </div>
            </div>

            {pdfFile && pdfFile.size > 20 * 1024 * 1024 && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium bg-amber-50 dark:bg-amber-950/30 p-2.5 rounded-xl border border-amber-200 dark:border-amber-900/40">
                💡 <strong>Large Document Tip:</strong> For large multi-page books or booklets (50MB+ / 100+ pages), enter a <strong>Page Range</strong> (such as <code>1-25</code>, <code>26-50</code>) to extract specific chapters quickly and reliably.
              </p>
            )}

            {/* Progress Box */}
            {pdfUploading && (
              <div className="p-4 rounded-2xl bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900/60 space-y-2 animate-pulse">
                <div className="flex items-center gap-3">
                  <Spinner className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
                  <p className="text-xs font-extrabold text-indigo-950 dark:text-indigo-200">
                    {pdfProgressStatus || 'Extracting questions with AI Vision...'}
                  </p>
                </div>
                <p className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80 pl-8">
                  Processing pages, formulas, diagrams, and answer keys. For large multi-page exam papers (50MB+), AI extraction may take 2–5 minutes. Please keep this tab open.
                </p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                className="btn-secondary text-xs"
                onClick={() => setPdfOpen(false)}
                disabled={pdfUploading}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs flex items-center gap-2 shadow-md shadow-indigo-500/20"
                disabled={pdfUploading || !pdfFile}
              >
                {pdfUploading ? (
                  <>
                    <Spinner className="h-4 w-4" />
                    <span>Extracting...</span>
                  </>
                ) : (
                  <>
                    <FileUp className="h-4 w-4" />
                    <span>Extract & Import Questions</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Delete Question Confirmation Modal */}
      {deleteQuestionId && (
        <Modal
          open={!!deleteQuestionId}
          onClose={() => !deleting && setDeleteQuestionId(null)}
          title="Delete Question from Bank"
          size="sm"
        >
          {(() => {
            const targetQuestion = questions.find((q) => q.id === deleteQuestionId);
            return (
              <div className="space-y-4 text-center p-2">
                <div className="mx-auto h-12 w-12 rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 flex items-center justify-center">
                  <Trash2 className="h-6 w-6" />
                </div>

                <div className="space-y-1.5">
                  <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Delete Question</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed font-medium">
                    Are you sure you want to delete this question from the question bank? This action cannot be undone.
                  </p>
                  {targetQuestion && (
                    <div className="mt-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-700 dark:text-slate-300 line-clamp-3">
                      "{targetQuestion.question_text}"
                    </div>
                  )}
                </div>

                <div className="flex justify-center gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setDeleteQuestionId(null)}
                    className="px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={confirmDeleteQuestion}
                    className="px-5 py-2.5 rounded-xl font-extrabold text-white bg-rose-600 hover:bg-rose-500 shadow-lg shadow-rose-500/20 transition cursor-pointer text-xs flex items-center gap-2"
                  >
                    {deleting ? <Spinner className="h-4 w-4" /> : null}
                    <span>Delete Question</span>
                  </button>
                </div>
              </div>
            );
          })()}
        </Modal>
      )}

      {/* Delete All Questions Confirmation Modal */}
      {deleteAllModalOpen && (
        <Modal
          open={deleteAllModalOpen}
          onClose={() => !deletingAll && setDeleteAllModalOpen(false)}
          title="Delete Questions from Bank"
          size="md"
        >
          <div className="space-y-5 p-2">
            <div className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50">
              <div className="h-10 w-10 shrink-0 rounded-xl bg-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="text-xs">
                <p className="font-extrabold text-rose-900 dark:text-rose-300">Warning: Permanent Deletion</p>
                <p className="text-rose-700 dark:text-rose-400/90 leading-relaxed font-medium">
                  This action permanently removes questions from the repository. Questions already imported into published assessments will remain intact.
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Choose Deletion Scope
              </label>

              <div
                onClick={() => setDeleteAllScope('category')}
                className={`p-3.5 rounded-xl border-2 cursor-pointer transition flex items-start gap-3 ${deleteAllScope === 'category'
                  ? 'border-rose-500 bg-rose-50/50 dark:bg-rose-950/20'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
              >
                <input
                  type="radio"
                  name="scope"
                  checked={deleteAllScope === 'category'}
                  onChange={() => setDeleteAllScope('category')}
                  className="mt-0.5 text-rose-600 focus:ring-rose-500 cursor-pointer"
                />
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    Delete only in "{category}"
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Deletes all {questions.length} questions currently loaded under the {category} category.
                  </p>
                </div>
              </div>

              <div
                onClick={() => setDeleteAllScope('all')}
                className={`p-3.5 rounded-xl border-2 cursor-pointer transition flex items-start gap-3 ${deleteAllScope === 'all'
                  ? 'border-rose-600 bg-rose-500/10'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
              >
                <input
                  type="radio"
                  name="scope"
                  checked={deleteAllScope === 'all'}
                  onChange={() => setDeleteAllScope('all')}
                  className="mt-0.5 text-rose-600 focus:ring-rose-500 cursor-pointer"
                />
                <div>
                  <p className="text-xs font-bold text-rose-600 dark:text-rose-400">
                    Delete ENTIRE Question Bank (All Categories)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Deletes every question across all categories and subjects in the database.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                disabled={deletingAll}
                onClick={() => setDeleteAllModalOpen(false)}
                className="px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingAll}
                onClick={confirmDeleteAll}
                className="px-5 py-2.5 rounded-xl font-extrabold text-white bg-rose-600 hover:bg-rose-500 shadow-lg shadow-rose-500/20 transition cursor-pointer text-xs flex items-center gap-2"
              >
                {deletingAll ? <Spinner className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
                <span>
                  {deletingAll
                    ? 'Deleting...'
                    : deleteAllScope === 'all'
                      ? 'Delete Entire Question Bank'
                      : `Delete All in ${category}`}
                </span>
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Create Test from Selected Questions Modal */}
      <Modal
        open={createTestModalOpen}
        onClose={() => setCreateTestModalOpen(false)}
        title="Create New Test from Question Bank"
        size="lg"
      >
        <form onSubmit={handleCreateTestSubmit} className="space-y-4">
          <div className="rounded-2xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200/60 dark:border-blue-800/60 pb-2.5 mb-2.5">
              <span className="text-xs font-black text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                Selected Question Repository Bundle
              </span>
              <div className="flex items-center gap-2">
                <span className="text-xs font-black px-2.5 py-0.5 rounded-full bg-blue-600 text-white shadow-xs">
                  {selectedQuestionIds.length} Questions
                </span>
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Total Marks: <strong className="text-blue-600 dark:text-blue-400">{testForm.max_marks || totalSelectedMarks}</strong>
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400 mr-1">Subject composition:</span>
              {selectedCategoryBreakdown.map(({ cat, count }) => (
                <span key={cat} className="inline-flex items-center gap-1 text-[11px] font-black px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-800 shadow-2xs">
                  <span className="h-1.5 w-1.5 rounded-full bg-blue-500"></span>
                  {cat} ({count})
                </span>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="label">Test Title / Name <span className="text-rose-500">*</span></label>
              <input
                type="text"
                required
                className="input"
                placeholder="e.g. Botany & Zoology Major NEET Practice Test 1"
                value={testForm.test_name}
                onChange={(e) => setTestForm((prev) => ({ ...prev, test_name: e.target.value }))}
              />
            </div>

            <div>
              <label className="label">Test Type</label>
              <CustomSelectDropdown
                value={testForm.test_type}
                options={[
                  { value: 'AIETS', label: 'AIETS (All India Edvedum Test Series)' },
                  { value: 'Unit Test', label: 'Unit Test' },
                  { value: 'Part Test', label: 'Part Test' },
                  { value: 'Cumulative Test', label: 'Cumulative Test' },
                  { value: 'Full Syllabus Mock', label: 'Full Syllabus Mock' },
                ]}
                onChange={(val) => setTestForm((prev) => ({ ...prev, test_type: val }))}
              />
            </div>

            <div>
              <label className="label">Exam Date</label>
              <input
                type="date"
                required
                className="input text-xs"
                value={testForm.test_date}
                onChange={(e) => setTestForm((prev) => ({ ...prev, test_date: e.target.value }))}
              />
            </div>

            <div>
              <label className="label">Start Time</label>
              <input
                type="time"
                step="1"
                className="input text-xs"
                value={testForm.start_time}
                onChange={(e) => setTestForm((prev) => ({ ...prev, start_time: e.target.value }))}
              />
            </div>

            <div>
              <label className="label">End Time</label>
              <input
                type="time"
                step="1"
                className="input text-xs"
                value={testForm.end_time}
                onChange={(e) => setTestForm((prev) => ({ ...prev, end_time: e.target.value }))}
              />
            </div>

            <div>
              <label className="label">Duration (Minutes)</label>
              <input
                type="number"
                min="1"
                className="input text-xs"
                value={testForm.duration_minutes}
                onChange={(e) => setTestForm((prev) => ({ ...prev, duration_minutes: Number(e.target.value) }))}
              />
            </div>

            <div>
              <label className="label">Maximum Marks (Auto-summed)</label>
              <input
                type="number"
                min="1"
                className="input text-xs"
                value={testForm.max_marks}
                onChange={(e) => setTestForm((prev) => ({ ...prev, max_marks: Number(e.target.value) }))}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="label">Syllabus / Topics Summary</label>
              <textarea
                rows={2}
                className="input text-xs"
                placeholder="e.g. Sexual Reproduction in Flowering Plants, Plant Physiology..."
                value={testForm.syllabus}
                onChange={(e) => setTestForm((prev) => ({ ...prev, syllabus: e.target.value }))}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="flex items-center gap-2 cursor-pointer select-none text-xs font-bold text-slate-800 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={testForm.is_published}
                  onChange={(e) => setTestForm((prev) => ({ ...prev, is_published: e.target.checked }))}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                />
                <span>Publish test immediately (available for candidates in portal)</span>
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              className="btn btn-secondary text-xs"
              onClick={() => setCreateTestModalOpen(false)}
              disabled={creatingTest}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs flex items-center gap-2 shadow-md shadow-blue-500/20 cursor-pointer"
              disabled={creatingTest}
            >
              {creatingTest ? (
                <>
                  <Spinner className="h-4 w-4 text-white" />
                  <span>Creating Test & Importing Questions...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  <span>Create Test & Import {selectedQuestionIds.length} Questions</span>
                </>
              )}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Selected Questions to Existing Test Modal */}
      <Modal
        open={addToTestModalOpen}
        onClose={() => setAddToTestModalOpen(false)}
        title="Add Questions to Existing Test"
        size="md"
      >
        <form onSubmit={handleAddToExistingTestSubmit} className="space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Append <strong className="text-blue-600 dark:text-blue-400 font-black">{selectedQuestionIds.length} selected questions</strong> into an active test in your repository. Questions will automatically align to their respective subject sections.
          </p>

          <div>
            <label className="label">Search & Select Target Test</label>
            <div className="relative mb-2">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search tests by title or exam..."
                className="input text-xs pl-8"
                value={existingTestSearch}
                onChange={(e) => setExistingTestSearch(e.target.value)}
              />
            </div>

            {loadingExistingTests ? (
              <div className="py-8 text-center"><Spinner className="h-5 w-5 mx-auto text-blue-500" /></div>
            ) : existingTestsList.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">No tests available. Create a new test instead.</p>
            ) : (
              <div className="max-h-60 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/60 p-1">
                {existingTestsList
                  .filter((t) => !existingTestSearch || (t.test_name || t.title || '').toLowerCase().includes(existingTestSearch.toLowerCase()))
                  .map((t) => {
                    const isSelected = selectedExistingTestId === t.id;
                    return (
                      <div
                        key={t.id}
                        onClick={() => setSelectedExistingTestId(t.id)}
                        className={`p-2.5 rounded-lg text-xs cursor-pointer transition flex items-center justify-between gap-2 ${isSelected
                          ? 'bg-blue-600 text-white font-extrabold shadow-sm'
                          : 'hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-800 dark:text-slate-200'
                          }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-bold">{t.test_name || t.title}</p>
                          <p className={`text-[10px] mt-0.5 ${isSelected ? 'text-blue-100' : 'text-slate-400'}`}>
                            {t.test_type} · {t.test_date ? String(t.test_date).slice(0, 10) : 'No date'} · {t.question_count || 0} questions
                          </p>
                        </div>
                        {isSelected && <CheckCircle2 className="h-4 w-4 text-white shrink-0" />}
                      </div>
                    );
                  })}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              className="btn btn-secondary text-xs"
              onClick={() => setAddToTestModalOpen(false)}
              disabled={addingToTest}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary text-xs flex items-center gap-1.5"
              disabled={addingToTest || !selectedExistingTestId}
            >
              {addingToTest ? <Spinner className="h-4 w-4 text-white" /> : <BookOpen className="h-4 w-4" />}
              <span>Import into Test</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Test Usage Details Modal */}
      <Modal
        open={Boolean(testsModalQuestion)}
        onClose={() => setTestsModalQuestion(null)}
        title="Question Test Usage & Status"
        size="md"
      >
        {testsModalQuestion && (
          <div className="space-y-4">
            {/* Question Summary Banner */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-black text-blue-700 dark:text-blue-300 bg-blue-100/70 dark:bg-blue-900/40 px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-800/50">
                  <Hash className="h-3 w-3" />
                  Question #{testsModalQuestion.serialNumber || testsModalQuestion.id}
                </span>
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${testsModalQuestion.status === 'already_chosen'
                  ? 'bg-violet-500/15 border border-violet-500/30 text-violet-700 dark:text-violet-300'
                  : 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                  }`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${testsModalQuestion.status === 'already_chosen' ? 'bg-violet-500' : 'bg-emerald-500'}`}></span>
                  <span>{testsModalQuestion.status === 'already_chosen' ? 'Selected in Test' : 'Available (Unused)'}</span>
                </span>
              </div>
              <div className="text-xs text-slate-800 dark:text-slate-200 font-medium line-clamp-3">
                <MathRenderer text={testsModalQuestion.question_text} />
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1 text-[10px] text-slate-500">
                {testsModalQuestion.subject && <span className="font-bold text-slate-600 dark:text-slate-400">Subject: {testsModalQuestion.subject}</span>}
                {testsModalQuestion.chapter && <span>· Chapter: {testsModalQuestion.chapter}</span>}
                {testsModalQuestion.difficulty && <span>· Difficulty: {testsModalQuestion.difficulty}</span>}
              </div>
            </div>

            {/* Test Usage List */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                  <BookmarkCheck className="h-4 w-4 text-violet-500" />
                  <span>Tests Using This Question ({Array.isArray(testsModalQuestion.used_in_tests) ? testsModalQuestion.used_in_tests.length : 0})</span>
                </h4>
              </div>

              {Array.isArray(testsModalQuestion.used_in_tests) && testsModalQuestion.used_in_tests.length > 0 ? (
                <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/60 p-1">
                  {testsModalQuestion.used_in_tests.map((t, idx) => (
                    <div
                      key={idx}
                      className="p-2.5 rounded-lg text-xs flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-slate-800 dark:text-slate-100 truncate">{t.test_name}</p>
                        <p className="text-[10px] text-slate-400 font-mono mt-0.5">Test Assessment #{t.assessment_id}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setTestsModalQuestion(null);
                          navigate(`/admin/assessments/${t.assessment_id}`);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/60 border border-blue-200 dark:border-blue-800/60 px-2.5 py-1 rounded-lg transition-colors cursor-pointer shrink-0"
                      >
                        <span>Open Test</span>
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-center">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {testsModalQuestion.status === 'already_chosen'
                      ? 'Marked as selected in tests, but no active assessment linkage records were found.'
                      : 'This question is currently fresh and has not been selected in any test yet.'}
                  </p>
                </div>
              )}
            </div>

            {/* Status Quick Toggle & Actions */}
            <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => handleToggleStatus(testsModalQuestion)}
                className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg border cursor-pointer transition-all ${testsModalQuestion.status === 'already_chosen'
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700 hover:bg-emerald-100'
                  : 'bg-violet-50 dark:bg-violet-950/30 text-violet-700 dark:text-violet-300 border-violet-300 dark:border-violet-700 hover:bg-violet-100'
                  }`}
              >
                <BookmarkCheck className="h-3.5 w-3.5" />
                <span>{testsModalQuestion.status === 'already_chosen' ? 'Mark as Available (Unused)' : 'Mark as Selected in Test'}</span>
              </button>

              <button
                type="button"
                className="btn btn-secondary text-xs"
                onClick={() => setTestsModalQuestion(null)}
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* High-Resolution Diagram Preview Lightbox Modal */}
      <Modal
        open={Boolean(previewImageModal)}
        onClose={() => setPreviewImageModal(null)}
        title={previewImageModal?.title || 'Reaction & Structure Diagram Preview'}
        size="lg"
      >
        {previewImageModal && (
          <div className="flex flex-col items-center justify-center p-2 sm:p-4 space-y-4">
            <div className="w-full flex items-center justify-center bg-white dark:bg-slate-950 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-inner overflow-auto max-h-[75vh]">
              <img
                src={previewImageModal.url}
                alt={previewImageModal.title || 'Diagram'}
                className="max-w-full max-h-[68vh] object-contain rounded-lg transition-transform"
                onError={(e) => {
                  if (!e.target.dataset.triedFallback && !previewImageModal.url.startsWith('http')) {
                    e.target.dataset.triedFallback = 'true';
                    e.target.src = `http://127.0.0.1:5000${previewImageModal.url.startsWith('/') ? '' : '/'}${previewImageModal.url}`;
                  }
                }}
              />
            </div>
            <div className="w-full flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 px-1">
              <span className="font-semibold truncate max-w-md">{previewImageModal.title}</span>
              <div className="flex items-center gap-2">
                <a
                  href={previewImageModal.url}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-secondary text-xs inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open Full Size</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewImageModal(null)}
                  className="btn btn-primary text-xs"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
