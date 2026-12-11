/**
 * Deterministic Paper Checking Grading Engine
 * Enforces strict separation between OCR confidence, mapping status, and grading status.
 * Never marks unreadable/crossed-out/diagram/unclear answers as wrong.
 * Never invents answers, tolerances, unit rules, rubrics, or step marks.
 */

const STEP_COMPONENTS = ['formula', 'method', 'substitution', 'calculation', 'units', 'final_answer'];

export function normalizeMcqChoice(rawText) {
  if (rawText === null || rawText === undefined) return { status: 'blank', choice: null };
  const trimmed = String(rawText).trim();
  if (!trimmed || /^(unanswered|blank|skipped|na|n\/a|-|none)$/i.test(trimmed)) {
    return { status: 'blank', choice: null };
  }

  // Accept formats: "A", "(a)", "Option B", "Ans: C", "B."
  const direct = trimmed.match(/^(?:ans(?:wer)?\s*[:=\-]?\s*)?(?:option\s*)?\(?([A-D1-4])\)?[.)\]]?$/i);
  if (direct) {
    const ch = direct[1].toUpperCase();
    const mapNum = { '1': 'A', '2': 'B', '3': 'C', '4': 'D' };
    return { status: 'parsed', choice: mapNum[ch] || ch };
  }

  // Handle "B) <option text>" where leading letter is unmistakable
  const leading = trimmed.match(/^\(?([A-D])\)?[.)]\s+\S+/i);
  if (leading) {
    return { status: 'parsed', choice: leading[1].toUpperCase() };
  }

  return { status: 'ambiguous', choice: null };
}

export function parseNumericAndUnit(rawText) {
  if (rawText === null || rawText === undefined) {
    return { status: 'blank', value: null, unit: null };
  }
  const trimmed = String(rawText).trim();
  if (!trimmed || /^(unanswered|blank|skipped|na|n\/a|-|none)$/i.test(trimmed)) {
    return { status: 'blank', value: null, unit: null };
  }

  // Strip optional leading label like "Ans:" or "="
  const cleaned = trimmed
    .replace(/^(?:ans(?:wer)?|final\s*answer)\s*[:=\-]?\s*/i, '')
    .replace(/^=\s*/, '')
    .trim();

  // Match signed decimal/integer/scientific notation + trailing unit
  const match = cleaned.match(/^([+-]?\d+(?:,\d{3})*(?:\.\d+)?(?:[eE][+-]?\d+)?)(?:\s*([a-zA-Z°Ωμ/%^0-9·*/\-]+(?:\s+[a-zA-Z°Ωμ/%^0-9·*/\-]+)*))?$/);
  if (!match) {
    return { status: 'unparseable', value: null, unit: null };
  }

  const numStr = match[1].replace(/,/g, '');
  const value = Number(numStr);
  if (!Number.isFinite(value)) {
    return { status: 'unparseable', value: null, unit: null };
  }

  const unit = match[2] ? match[2].trim() : null;
  return { status: 'parsed', value, unit };
}

function normalizeUnitString(u) {
  return String(u || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

function hasExplicitUnitRule(question) {
  const allowed = Array.isArray(question.allowed_units) ? question.allowed_units.filter(Boolean) : [];
  const rule = question.unit_rule && typeof question.unit_rule === 'object' ? question.unit_rule : null;
  if (rule && (rule.unitless === true || rule.canonical_unit || (rule.conversions && Object.keys(rule.conversions).length > 0))) {
    return true;
  }
  return allowed.length > 0;
}

function resolveApprovedUnitConversion(rawUnit, question) {
  const rule = question.unit_rule && typeof question.unit_rule === 'object' ? question.unit_rule : {};
  const allowed = Array.isArray(question.allowed_units) ? question.allowed_units.map((u) => normalizeUnitString(u)) : [];
  const conversions = rule.conversions && typeof rule.conversions === 'object' ? rule.conversions : null;
  const canonical = normalizeUnitString(rule.canonical_unit || '');
  const isUnitless = Boolean(rule.unitless) || allowed.includes('unitless');

  const normStudentUnit = normalizeUnitString(rawUnit || '');
  if (!normStudentUnit) {
    if (isUnitless || rule.unit_optional === true) {
      return { ok: true, factor: 1, unit: canonical || 'unitless' };
    }
    return { ok: false, reason: 'Missing unit in student numerical answer' };
  }

  if (isUnitless && !conversions && !canonical) {
    return { ok: false, reason: `Unexpected unit "${rawUnit}" for unitless question` };
  }

  if (conversions) {
    for (const [key, factor] of Object.entries(conversions)) {
      if (normalizeUnitString(key) === normStudentUnit && Number.isFinite(Number(factor))) {
        return { ok: true, factor: Number(factor), unit: key };
      }
    }
  }

  if (canonical && normStudentUnit === canonical) {
    return { ok: true, factor: 1, unit: rule.canonical_unit };
  }

  if (allowed.includes(normStudentUnit)) {
    return { ok: true, factor: 1, unit: rawUnit };
  }

  return { ok: false, reason: `Unit "${rawUnit}" is not in approved unit list` };
}

function tokenizeKeywords(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9.+/-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function evaluateRubricPoints(extractedText, question) {
  const rubric = Array.isArray(question.rubric_points) ? question.rubric_points : [];
  const textLower = String(extractedText || '').toLowerCase();
  const maxMarks = Number(question.max_marks || 0);

  if (rubric.length === 0) {
    return {
      needsReview: true,
      reason: 'No approved rubric points defined for subjective question',
      rubricEvaluation: [],
      awardedMarks: null,
      outcome: 'needs_review',
    };
  }

  const results = [];
  let totalPointsAwarded = 0;
  let allHaveDeterministicKeywords = true;

  for (let i = 0; i < rubric.length; i++) {
    const pt = rubric[i] || {};
    const ptMarks = Number(pt.max_marks ?? (maxMarks / rubric.length));
    const keywords = Array.isArray(pt.keywords)
      ? pt.keywords.map((k) => String(k).trim().toLowerCase()).filter(Boolean)
      : [];

    if (keywords.length === 0) {
      allHaveDeterministicKeywords = false;
      results.push({
        id: pt.id || `pt_${i + 1}`,
        description: pt.description || `Rubric Point ${i + 1}`,
        max_marks: ptMarks,
        status: 'needs_review',
        awarded_marks: 0,
      });
      continue;
    }

    const matchedKeywords = keywords.filter((kw) => textLower.includes(kw));
    const matchRatio = matchedKeywords.length / keywords.length;
    let status = 'missed';
    let awarded = 0;

    if (matchRatio >= 0.75) {
      status = 'met';
      awarded = ptMarks;
    } else if (matchRatio > 0) {
      status = 'partial';
      awarded = question.allow_partial_marks ? Number((ptMarks * 0.5).toFixed(2)) : 0;
    }

    totalPointsAwarded += awarded;
    results.push({
      id: pt.id || `pt_${i + 1}`,
      description: pt.description || `Rubric Point ${i + 1}`,
      max_marks: ptMarks,
      status,
      awarded_marks: awarded,
      matched_keywords: matchedKeywords,
    });
  }

  if (!allHaveDeterministicKeywords) {
    return {
      needsReview: true,
      reason: 'Rubric points require manual evaluator verification (no deterministic keywords configured)',
      rubricEvaluation: results,
      awardedMarks: null,
      outcome: 'needs_review',
    };
  }

  const allMet = results.every((r) => r.status === 'met');
  const anyPartial = results.some((r) => r.status === 'partial');

  // Partial marks awarded ONLY when rubric explicitly permits it
  if (!question.allow_partial_marks) {
    if (allMet) {
      return {
        needsReview: false,
        reason: null,
        rubricEvaluation: results,
        awardedMarks: Number(maxMarks.toFixed(2)),
        outcome: 'correct',
      };
    }
    if (anyPartial || results.some((r) => r.status === 'met')) {
      // Partial concepts matched when partial marks are NOT permitted -> 0 (or admin confirm)
      const zeroed = results.map((r) => ({ ...r, awarded_marks: 0 }));
      return {
        needsReview: false,
        reason: null,
        rubricEvaluation: zeroed,
        awardedMarks: 0,
        outcome: 'wrong',
      };
    }
    return {
      needsReview: false,
      reason: null,
      rubricEvaluation: results,
      awardedMarks: 0,
      outcome: 'wrong',
    };
  }

  const capped = Math.min(maxMarks, Number(totalPointsAwarded.toFixed(2)));
  return {
    needsReview: false,
    reason: null,
    rubricEvaluation: results,
    awardedMarks: capped,
    outcome: capped >= maxMarks ? 'correct' : capped > 0 ? 'partial' : 'wrong',
  };
}

function evaluateMultiStep(region, question) {
  const breakdown = question.step_breakdown && typeof question.step_breakdown === 'object'
    ? question.step_breakdown
    : null;

  if (!breakdown) {
    // Only assess components separately when marking scheme defines those marks
    return null;
  }

  const activeComponents = STEP_COMPONENTS.filter(
    (key) => breakdown[key] !== undefined && breakdown[key] !== null && Number(breakdown[key]) > 0
  );

  if (activeComponents.length === 0) {
    return null;
  }

  const maxMarks = Number(question.max_marks || activeComponents.reduce((s, k) => s + Number(breakdown[k]), 0));
  const stepRules = question.unit_rule?.step_expectations || breakdown.expectations || null;
  const textLower = String(region.extracted_answer_text || '').toLowerCase();

  // If existing manual/structured step evaluation already graded each defined step, sum it cleanly
  if (region.step_evaluation && typeof region.step_evaluation === 'object' && region.grading_status === 'admin_overridden') {
    let sum = 0;
    for (const key of activeComponents) {
      sum += Number(region.step_evaluation[key]?.awarded_marks || 0);
    }
    const capped = Math.min(maxMarks, Number(sum.toFixed(2)));
    return {
      needsReview: false,
      stepEvaluation: region.step_evaluation,
      awardedMarks: capped,
      outcome: capped >= maxMarks ? 'correct' : capped > 0 ? 'partial' : 'wrong',
    };
  }

  const stepEval = {};
  let totalAwarded = 0;
  let needsManualCheck = !stepRules;

  for (const key of activeComponents) {
    const componentMax = Number(breakdown[key]);
    let status = 'needs_review';
    let awarded = 0;

    if (stepRules && Array.isArray(stepRules[key]?.keywords) && stepRules[key].keywords.length > 0) {
      const kws = stepRules[key].keywords.map((k) => String(k).toLowerCase());
      const hits = kws.filter((k) => textLower.includes(k));
      if (hits.length === kws.length) {
        status = 'met';
        awarded = componentMax;
      } else if (hits.length > 0) {
        status = 'partial';
        awarded = question.allow_partial_marks ? Number((componentMax * 0.5).toFixed(2)) : 0;
      } else {
        status = 'missed';
      }
    } else if (key === 'final_answer' && question.correct_answer && region.normalized_answer) {
      const parsedStu = parseNumericAndUnit(region.normalized_answer || region.extracted_answer_text);
      const parsedExp = parseNumericAndUnit(question.correct_answer);
      if (parsedStu.status === 'parsed' && parsedExp.status === 'parsed' && question.tolerance !== null && question.tolerance !== undefined) {
        if (Math.abs(parsedStu.value - parsedExp.value) <= Number(question.tolerance)) {
          status = 'met';
          awarded = componentMax;
        } else {
          status = 'missed';
        }
      } else {
        needsManualCheck = true;
      }
    } else {
      needsManualCheck = true;
    }

    totalAwarded += awarded;
    stepEval[key] = { max_marks: componentMax, status, awarded_marks: awarded };
  }

  if (needsManualCheck) {
    return {
      needsReview: true,
      reason: 'Multi-step Physics/Maths derivation requires step-level verification',
      stepEvaluation: stepEval,
      awardedMarks: null,
      outcome: 'needs_review',
    };
  }

  const capped = Math.min(maxMarks, Number(totalAwarded.toFixed(2)));
  return {
    needsReview: false,
    reason: null,
    stepEvaluation: stepEval,
    awardedMarks: capped,
    outcome: capped >= maxMarks ? 'correct' : capped > 0 ? 'partial' : 'wrong',
  };
}

/**
 * Grades a single extracted answer region against its matched question (strict deterministic rules).
 * Preserves ocr_confidence and mapping_status separately from grading_status.
 */
export function gradeSingleEvaluation(region, question = null, options = {}) {
  const { ocrReviewThreshold = 0.65 } = options;

  // Respect explicit admin override when admin already locked/approved the grade
  if (region.grading_status === 'admin_overridden' && region.awarded_marks !== null && region.awarded_marks !== undefined) {
    return {
      ocr_confidence: region.ocr_confidence ?? null,
      ocr_status: region.ocr_status || 'high',
      mapping_status: region.mapping_status || 'manually_verified',
      grading_status: 'admin_overridden',
      outcome: region.outcome || (Number(region.awarded_marks) > 0 ? 'correct' : 'wrong'),
      awarded_marks: Number(region.awarded_marks),
      max_marks: Number(question?.max_marks ?? region.max_marks ?? 0),
      review_reasons: Array.isArray(region.review_reasons) ? region.review_reasons : [],
      rubric_evaluation: region.rubric_evaluation || [],
      step_evaluation: region.step_evaluation || null,
    };
  }

  // Preserve AI Teacher line-by-line & step-wise checking marks when generated without an official key
  if (
    !options.forceStrict &&
    region.grading_status === 'ai_graded' &&
    region.awarded_marks !== null &&
    region.awarded_marks !== undefined &&
    !(question && question.key_source === 'official_upload' && question.key_approved)
  ) {
    const maxM = Number(question?.max_marks ?? region.max_marks ?? 0);
    const awM = Number(region.awarded_marks);
    return {
      ocr_confidence: region.ocr_confidence ?? null,
      ocr_status: region.ocr_status || 'high',
      mapping_status: region.mapping_status || (question ? 'matched' : 'unmapped'),
      grading_status: 'ai_graded',
      outcome: region.outcome || (maxM > 0 && awM >= maxM ? 'correct' : awM > 0 ? 'partial' : 'wrong'),
      awarded_marks: awM,
      max_marks: maxM,
      review_reasons: Array.isArray(region.review_reasons) ? region.review_reasons : [],
      rubric_evaluation: region.rubric_evaluation || [],
      step_evaluation: region.step_evaluation || null,
    };
  }

  const reviewReasons = [];
  const ocrConfidence = region.ocr_confidence !== null && region.ocr_confidence !== undefined
    ? Number(region.ocr_confidence)
    : null;
  const ocrStatus = region.ocr_status || (ocrConfidence !== null && ocrConfidence < ocrReviewThreshold ? 'low' : 'high');
  const mappingStatus = region.mapping_status || (question ? (region.out_of_order ? 'out_of_order' : 'matched') : 'unmapped');

  // 1. NEVER mark unreadable / diagram / crossed-out / unclear work wrong
  if (region.has_diagram) reviewReasons.push('Contains handwritten diagram/figure — requires manual review');
  if (region.is_crossed_out) reviewReasons.push('Contains crossed-out or overwritten work — requires manual review');
  if (region.is_illegible) reviewReasons.push('Illegible handwriting — never marked wrong automatically');
  if (region.unclear_digits_or_units) reviewReasons.push('Unclear digits or units — requires manual review');
  if (ocrStatus === 'illegible' || ocrStatus === 'low' || (ocrConfidence !== null && ocrConfidence < ocrReviewThreshold)) {
    reviewReasons.push(`Low OCR confidence (${ocrConfidence !== null ? Math.round(ocrConfidence * 100) + '%' : 'unknown'})`);
  }

  // 2. Question mapping verification
  if (!question) {
    reviewReasons.push('Unmapped answer region — assign to a paper question');
  } else if (mappingStatus === 'uncertain' || mappingStatus === 'unmapped') {
    reviewReasons.push('Uncertain question mapping — verify question number');
  }

  // 3. Key approval & presence check (never invent correct answer or marks)
  if (question) {
    if (question.key_source === 'ai_draft' && !question.key_approved) {
      reviewReasons.push('AI-drafted answer key must be verified and approved by Institution Admin before grading');
    } else if (!question.key_approved) {
      reviewReasons.push('Answer key / marking scheme not approved yet');
    }
  }

  const maxMarks = Number(question?.max_marks ?? region.max_marks ?? 0);

  if (reviewReasons.length > 0) {
    return {
      ocr_confidence: ocrConfidence,
      ocr_status: ocrStatus,
      mapping_status: mappingStatus,
      grading_status: 'needs_review',
      outcome: 'needs_review',
      awarded_marks: null,
      max_marks: maxMarks,
      review_reasons: reviewReasons,
      rubric_evaluation: Array.isArray(region.rubric_evaluation) ? region.rubric_evaluation : [],
      step_evaluation: region.step_evaluation || null,
    };
  }

  const rawText = String(region.extracted_answer_text || '').trim();
  const qType = String(question.question_type || 'short_answer').toLowerCase();

  // Blank / unanswered check applies uniformly before type grading
  if (!rawText || /^(unanswered|blank|skipped)$/i.test(rawText)) {
    return {
      ocr_confidence: ocrConfidence,
      ocr_status: ocrStatus,
      mapping_status: mappingStatus,
      grading_status: 'auto_graded',
      outcome: 'unanswered',
      awarded_marks: 0,
      max_marks: maxMarks,
      review_reasons: [],
      rubric_evaluation: [],
      step_evaluation: null,
    };
  }

  // 4A. MCQ Grading
  if (qType === 'mcq') {
    if (!question.correct_answer) {
      return makeReviewResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, ['Missing MCQ correct answer in key']);
    }
    const stuParsed = normalizeMcqChoice(region.normalized_answer || rawText);
    const expParsed = normalizeMcqChoice(question.correct_answer);
    if (stuParsed.status === 'blank') {
      return makeGradedResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, 0, 'unanswered');
    }
    if (stuParsed.status !== 'parsed' || expParsed.status !== 'parsed') {
      return makeReviewResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, ['Ambiguous MCQ answer selection — verify manually']);
    }
    if (stuParsed.choice === expParsed.choice) {
      return makeGradedResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, maxMarks, 'correct');
    }
    const neg = Math.abs(Number(question.negative_marks || 0));
    return makeGradedResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, neg > 0 ? -neg : 0, 'wrong');
  }

  // 4B. Numerical Grading
  if (qType === 'numerical') {
    if (question.tolerance === null || question.tolerance === undefined || isNaN(Number(question.tolerance))) {
      return makeReviewResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, ['Numerical tolerance not configured — sent for admin review']);
    }
    if (!hasExplicitUnitRule(question)) {
      return makeReviewResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, ['Approved unit/format rule missing — sent for admin review']);
    }
    if (!question.correct_answer) {
      return makeReviewResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, ['Missing numerical answer key — sent for admin review']);
    }

    const stuNum = parseNumericAndUnit(region.normalized_answer || rawText);
    const expNum = parseNumericAndUnit(question.correct_answer);
    if (stuNum.status === 'blank') {
      return makeGradedResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, 0, 'unanswered');
    }
    if (stuNum.status !== 'parsed' || expNum.status !== 'parsed') {
      return makeReviewResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, ['Unable to parse numeric expression cleanly — verify manually']);
    }

    const stuUnitCheck = resolveApprovedUnitConversion(region.detected_unit || stuNum.unit, question);
    const expUnitCheck = resolveApprovedUnitConversion(expNum.unit, question);
    if (!stuUnitCheck.ok || !expUnitCheck.ok) {
      return makeReviewResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, [
        stuUnitCheck.reason || expUnitCheck.reason || 'Unit does not match approved unit rule',
      ]);
    }

    const stuNormalizedVal = stuNum.value * stuUnitCheck.factor;
    const expNormalizedVal = expNum.value * expUnitCheck.factor;
    const diff = Math.abs(stuNormalizedVal - expNormalizedVal);
    if (diff <= Number(question.tolerance)) {
      return makeGradedResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, maxMarks, 'correct');
    }
    const neg = Math.abs(Number(question.negative_marks || 0));
    return makeGradedResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, neg > 0 ? -neg : 0, 'wrong');
  }

  // 4C. Multi-step Physics/Maths (separate formula/method/substitution/calculation/units/final_answer ONLY when defined)
  if (qType === 'multi_step') {
    const multi = evaluateMultiStep(region, question);
    if (multi) {
      if (multi.needsReview) {
        return {
          ocr_confidence: ocrConfidence,
          ocr_status: ocrStatus,
          mapping_status: mappingStatus,
          grading_status: 'needs_review',
          outcome: 'needs_review',
          awarded_marks: null,
          max_marks: maxMarks,
          review_reasons: [multi.reason],
          rubric_evaluation: [],
          step_evaluation: multi.stepEvaluation,
        };
      }
      return {
        ocr_confidence: ocrConfidence,
        ocr_status: ocrStatus,
        mapping_status: mappingStatus,
        grading_status: 'auto_graded',
        outcome: multi.outcome,
        awarded_marks: multi.awardedMarks,
        max_marks: maxMarks,
        review_reasons: [],
        rubric_evaluation: [],
        step_evaluation: multi.stepEvaluation,
      };
    }
    // If step_breakdown was NOT defined, only use rubric if present, else review
  }

  // 4D. Short / Long / Multi-step fallback -> Approved Rubric
  const rubricRes = evaluateRubricPoints(rawText, question);
  if (rubricRes.needsReview) {
    return {
      ocr_confidence: ocrConfidence,
      ocr_status: ocrStatus,
      mapping_status: mappingStatus,
      grading_status: 'needs_review',
      outcome: 'needs_review',
      awarded_marks: null,
      max_marks: maxMarks,
      review_reasons: [rubricRes.reason],
      rubric_evaluation: rubricRes.rubricEvaluation,
      step_evaluation: null,
    };
  }

  return {
    ocr_confidence: ocrConfidence,
    ocr_status: ocrStatus,
    mapping_status: mappingStatus,
    grading_status: 'auto_graded',
    outcome: rubricRes.outcome,
    awarded_marks: rubricRes.awardedMarks,
    max_marks: maxMarks,
    review_reasons: [],
    rubric_evaluation: rubricRes.rubricEvaluation,
    step_evaluation: null,
  };
}

function makeReviewResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, reasons) {
  return {
    ocr_confidence: ocrConfidence,
    ocr_status: ocrStatus,
    mapping_status: mappingStatus,
    grading_status: 'needs_review',
    outcome: 'needs_review',
    awarded_marks: null,
    max_marks: maxMarks,
    review_reasons: reasons,
    rubric_evaluation: [],
    step_evaluation: null,
  };
}

function makeGradedResult(ocrConfidence, ocrStatus, mappingStatus, maxMarks, awarded, outcome) {
  return {
    ocr_confidence: ocrConfidence,
    ocr_status: ocrStatus,
    mapping_status: mappingStatus,
    grading_status: 'auto_graded',
    outcome,
    awarded_marks: Number(awarded),
    max_marks: maxMarks,
    review_reasons: [],
    rubric_evaluation: [],
    step_evaluation: null,
  };
}

/**
 * Computes job summary metrics & draft-report readiness across all questions & evaluations.
 */
export function summarizeJobGrading(questions = [], evaluations = []) {
  const totalQuestions = questions.length;
  const maxTotalMarks = questions.reduce((s, q) => s + Number(q.max_marks || 0), 0);
  const unconfiguredMarksCount = questions.filter((q) => !Number.isFinite(Number(q.max_marks)) || Number(q.max_marks) <= 0).length;
  const evalByQ = new Map();
  for (const ev of evaluations) {
    if (ev.question_id) evalByQ.set(String(ev.question_id), ev);
  }

  let awardedTotalMarks = 0;
  let autoGradedCount = 0;
  let aiGradedCount = 0;
  let adminOverriddenCount = 0;
  let needsReviewCount = 0;
  let pendingCount = 0;
  let attemptedCount = 0;
  let fullyCorrectCount = 0;
  let partialCreditCount = 0;
  let wrongCount = 0;

  for (const ev of evaluations) {
    if (ev.grading_status === 'auto_graded') autoGradedCount++;
    else if (ev.grading_status === 'ai_graded') aiGradedCount++;
    else if (ev.grading_status === 'admin_overridden') adminOverriddenCount++;
    else if (ev.grading_status === 'needs_review') needsReviewCount++;
    else pendingCount++;

    const txt = String(ev.extracted_answer_text || '').trim();
    const isBlank = ev.outcome === 'unanswered' || !txt || /^(unanswered|blank|skipped|na|n\/a|-)$/i.test(txt);
    if (!isBlank) {
      attemptedCount++;
      if (ev.outcome === 'correct') fullyCorrectCount++;
      else if (ev.outcome === 'partial') partialCreditCount++;
      else if (ev.outcome === 'wrong') wrongCount++;
    }

    if (ev.awarded_marks !== null && ev.awarded_marks !== undefined && ev.grading_status !== 'needs_review') {
      awardedTotalMarks += Number(ev.awarded_marks);
    }
  }

  const unansweredQuestions = Math.max(0, totalQuestions - attemptedCount, questions.filter((q) => !evalByQ.has(String(q.id))).length);
  const percentage = maxTotalMarks > 0 ? Number(((awardedTotalMarks / maxTotalMarks) * 100).toFixed(2)) : 0;
  const attemptRate = totalQuestions > 0 ? Number(((attemptedCount / totalQuestions) * 100).toFixed(2)) : 0;
  const accuracyPercentage = attemptedCount > 0 ? Number(((fullyCorrectCount / attemptedCount) * 100).toFixed(2)) : 0;

  return {
    total_questions: totalQuestions,
    total_regions: evaluations.length,
    auto_graded_count: autoGradedCount,
    ai_graded_count: aiGradedCount,
    admin_overridden_count: adminOverriddenCount,
    needs_review_count: needsReviewCount,
    pending_count: pendingCount,
    attempted_questions: attemptedCount,
    fully_correct_count: fullyCorrectCount,
    partial_credit_count: partialCreditCount,
    wrong_count: wrongCount,
    unanswered_questions: unansweredQuestions,
    awarded_marks: Number(awardedTotalMarks.toFixed(2)),
    max_marks: Number(maxTotalMarks.toFixed(2)),
    unconfigured_marks_count: unconfiguredMarksCount,
    percentage,
    score_percentage: percentage,
    attempt_rate: attemptRate,
    accuracy_percentage: accuracyPercentage,
    time_management_inferred: false,
    review_complete: evaluations.length > 0 && needsReviewCount === 0 && pendingCount === 0 && unconfiguredMarksCount === 0,
  };
}
