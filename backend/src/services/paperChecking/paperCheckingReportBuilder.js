/**
 * Paper Checking Student Report & Metrics Builder
 * Enforces exact mathematical metrics, respectful evidence-based mistake feedback,
 * strict topic/chapter verification gating, and zero time-management inference.
 */

const VERIFIED_MAPPING_STATUSES = new Set(['matched', 'out_of_order', 'manually_verified']);

function round2(n) {
  return Number((Number(n) || 0).toFixed(2));
}

function sanitizeRespectfulTone(text) {
  return String(text || '')
    .replace(/\b(careless|carelessly|silly mistake|silly|lazy|stupid|dumb|weak student|incompetent)\b/gi, 'avoidable slip')
    .trim();
}

function isBlankAnswer(ev) {
  if (!ev) return true;
  if (ev.outcome === 'unanswered') return true;
  const txt = String(ev.extracted_answer_text || '').trim();
  return !txt || /^(unanswered|blank|skipped|na|n\/a|-)$/i.test(txt);
}

function buildWhereWentWrong(q, ev) {
  if (ev.where_went_wrong && String(ev.where_went_wrong).trim()) {
    return sanitizeRespectfulTone(ev.where_went_wrong);
  }
  const qType = String(q?.question_type || '').toLowerCase();
  if (qType === 'mcq') {
    return `Recorded option "${String(ev.extracted_answer_text || '').trim()}", whereas the approved key is "${q?.correct_answer || '-'}".`;
  }
  if (qType === 'numerical') {
    const tolStr = q?.tolerance !== null && q?.tolerance !== undefined ? ` (within ±${q.tolerance})` : '';
    return `Submitted numerical response "${String(ev.extracted_answer_text || '').trim()}" did not match expected value "${q?.correct_answer || '-'}"${tolStr}.`;
  }
  if (ev.step_evaluation && typeof ev.step_evaluation === 'object') {
    const missedSteps = Object.entries(ev.step_evaluation)
      .filter(([, v]) => v && v.status !== 'met')
      .map(([k, v]) => `${k.replace(/_/g, ' ')} (${v.awarded_marks ?? 0}/${v.max_marks ?? 0})`);
    if (missedSteps.length > 0) {
      return `Marks were lost in: ${missedSteps.join(', ')}.`;
    }
  }
  if (Array.isArray(ev.rubric_evaluation) && ev.rubric_evaluation.length > 0) {
    const missedPts = ev.rubric_evaluation
      .filter((r) => r.status !== 'met')
      .map((r) => `${r.description} (${r.status})`);
    if (missedPts.length > 0) {
      return `Missing or incomplete rubric points: ${missedPts.join('; ')}.`;
    }
  }
  if (ev.admin_notes && String(ev.admin_notes).trim()) {
    return sanitizeRespectfulTone(ev.admin_notes);
  }
  return `Response did not earn full marks (${ev.awarded_marks ?? 0}/${ev.max_marks ?? q?.max_marks ?? 0}). Compare solution against the approved marking scheme.`;
}

function buildCorrectMethodSteps(q, ev) {
  if (ev.correct_method_steps && String(ev.correct_method_steps).trim()) {
    return String(ev.correct_method_steps).trim();
  }
  if (q?.solution_steps && String(q.solution_steps).trim()) {
    return String(q.solution_steps).trim();
  }
  if (q?.step_breakdown && typeof q.step_breakdown === 'object') {
    const stepParts = ['formula', 'method', 'substitution', 'calculation', 'units', 'final_answer']
      .filter((k) => Number(q.step_breakdown[k] || 0) > 0)
      .map((k) => `${k.replace(/_/g, ' ')} (${q.step_breakdown[k]}m)`);
    const expStr = q.correct_answer ? ` Target result: ${q.correct_answer}.` : '';
    if (stepParts.length > 0) {
      return `Show required steps in sequence: ${stepParts.join(' -> ')}.${expStr}`;
    }
  }
  if (Array.isArray(q?.rubric_points) && q.rubric_points.length > 0) {
    return q.rubric_points.map((r, i) => `${i + 1}. ${r.description} (${r.max_marks}m)`).join(' ');
  }
  if (q?.correct_answer) {
    return `Expected answer: ${q.correct_answer}${q.tolerance !== null && q.tolerance !== undefined ? ` (±${q.tolerance})` : ''}.`;
  }
  return 'Follow the approved marking scheme points reviewed by the evaluator.';
}

function buildAvoidNextTimeTip(q, ev) {
  if (ev.avoid_next_time && String(ev.avoid_next_time).trim()) {
    return sanitizeRespectfulTone(ev.avoid_next_time);
  }
  const qNum = q?.question_number || ev.question_number || '?';
  const qType = String(q?.question_type || '').toLowerCase();

  if (qType === 'numerical') {
    const unitHint = Array.isArray(q?.allowed_units) && q.allowed_units.length > 0
      ? ` and check unit conversion (${q.allowed_units.join(' / ')})`
      : '';
    return `Q${qNum} (Numerical): Re-verify arithmetic precision${unitHint} before finalizing your numerical value.`;
  }
  if (qType === 'mcq') {
    return `Q${qNum} (MCQ): Cross-check each option carefully against the core condition instead of committing early (negative marks: ${q?.negative_marks || 0}).`;
  }
  if (ev.step_evaluation && typeof ev.step_evaluation === 'object') {
    const gaps = Object.entries(ev.step_evaluation)
      .filter(([, v]) => v && v.status !== 'met')
      .map(([k]) => k.replace(/_/g, ' '));
    if (gaps.length > 0) {
      return `Q${qNum} (Multi-step): Explicitly write out ${gaps.join(', ')} steps to secure full step-wise credit.`;
    }
  }
  if (Array.isArray(ev.rubric_evaluation) && ev.rubric_evaluation.length > 0) {
    const missed = ev.rubric_evaluation.filter((r) => r.status !== 'met').map((r) => r.description);
    if (missed.length > 0) {
      return `Q${qNum}: Address every required point explicitly—specifically: ${missed.slice(0, 2).join('; ')}.`;
    }
  }
  return `Q${qNum}: Review the approved marking criteria for this question type before finalizing your answer.`;
}

/**
 * Builds the complete structured Student Report & Metrics payload for a Paper Checking job.
 */
export function buildStudentPaperCheckingReport({
  job = {},
  student = null,
  batch = null,
  questions = [],
  evaluations = [],
}) {
  const defaultSubject = job.subject || 'General';
  const evalByQId = new Map();
  const evalByQNum = new Map();
  const unmappedEvals = [];

  for (const ev of evaluations) {
    if (ev.question_id) {
      evalByQId.set(String(ev.question_id), ev);
    } else if (ev.question_number) {
      evalByQNum.set(String(ev.question_number), ev);
    } else {
      unmappedEvals.push(ev);
    }
  }

  const questionBreakdown = [];
  let totalEarned = 0;
  let totalMax = 0;
  let totalQuestions = 0;
  let attemptedCount = 0;
  let fullyCorrectCount = 0;
  let partialCreditCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;

  const subjectBuckets = new Map();
  const topicBuckets = new Map();
  const mistakesBreakdown = [];
  const whatToAvoidNextTime = [];
  const verifiedStrengthQuestions = [];

  const rowsToProcess = questions.length > 0
    ? questions.map((q) => ({
        q,
        ev: evalByQId.get(String(q.id)) || evalByQNum.get(String(q.question_number)) || null,
      }))
    : evaluations.map((ev, i) => ({
        q: {
          id: ev.question_id || `ev_${i + 1}`,
          question_number: ev.question_number || String(i + 1),
          question_type: 'short_answer',
          subject: defaultSubject,
          max_marks: Number(ev.max_marks || 0),
          correct_answer: null,
          rubric_points: [],
        },
        ev,
      }));

  for (const { q, ev } of rowsToProcess) {
    totalQuestions += 1;
    const maxM = Number(q.max_marks ?? ev?.max_marks ?? 0);
    totalMax += maxM;

    const subject = (q.subject && String(q.subject).trim()) || defaultSubject;
    const explicitTopic = q.topic && !/^(general|unknown|na|n\/a|-)$/i.test(String(q.topic).trim())
      ? String(q.topic).trim()
      : null;

    const blank = isBlankAnswer(ev);
    let status = 'unanswered';
    let awarded = 0;

    if (!ev || blank) {
      status = 'unanswered';
      awarded = 0;
      unansweredCount += 1;
    } else {
      attemptedCount += 1;
      awarded = ev.awarded_marks !== null && ev.awarded_marks !== undefined ? Number(ev.awarded_marks) : 0;
      if (ev.grading_status === 'needs_review') {
        status = 'needs_review';
      } else if (maxM > 0 && awarded > 0 && awarded < maxM) {
        status = 'partial';
        partialCreditCount += 1;
      } else if (ev.outcome === 'correct' || (maxM > 0 && awarded >= maxM)) {
        status = 'correct';
        fullyCorrectCount += 1;
        verifiedStrengthQuestions.push({
          question_number: q.question_number,
          subject,
          topic: explicitTopic,
          awarded_marks: awarded,
          max_marks: maxM,
        });
      } else if (ev.outcome === 'partial') {
        status = 'partial';
        partialCreditCount += 1;
      } else {
        status = 'wrong';
        wrongCount += 1;
      }
    }

    totalEarned += awarded;

    // Subject aggregation
    if (!subjectBuckets.has(subject)) {
      subjectBuckets.set(subject, {
        subject,
        marks_earned: 0,
        maximum_marks: 0,
        total_questions: 0,
        attempted_questions: 0,
        fully_correct_count: 0,
        partial_credit_count: 0,
        wrong_count: 0,
        unanswered_count: 0,
      });
    }
    const sb = subjectBuckets.get(subject);
    sb.marks_earned += awarded;
    sb.maximum_marks += maxM;
    sb.total_questions += 1;
    if (status !== 'unanswered') sb.attempted_questions += 1;
    if (status === 'correct') sb.fully_correct_count += 1;
    else if (status === 'partial') sb.partial_credit_count += 1;
    else if (status === 'wrong') sb.wrong_count += 1;
    else if (status === 'unanswered') sb.unanswered_count += 1;

    // Verified topic accumulation (strictly requires explicit topic + verified mapping)
    const mappingVerified = Boolean(ev && VERIFIED_MAPPING_STATUSES.has(ev.mapping_status));
    if (explicitTopic && mappingVerified && ev?.grading_status !== 'needs_review') {
      const topicKey = `${subject}::${explicitTopic}`;
      if (!topicBuckets.has(topicKey)) {
        topicBuckets.set(topicKey, {
          subject,
          topic: explicitTopic,
          verified_question_count: 0,
          marks_earned: 0,
          maximum_marks: 0,
          fully_correct_count: 0,
          partial_credit_count: 0,
          wrong_count: 0,
          question_numbers: [],
        });
      }
      const tb = topicBuckets.get(topicKey);
      tb.verified_question_count += 1;
      tb.marks_earned += awarded;
      tb.maximum_marks += maxM;
      tb.question_numbers.push(`Q${q.question_number}`);
      if (status === 'correct') tb.fully_correct_count += 1;
      else if (status === 'partial') tb.partial_credit_count += 1;
      else if (status === 'wrong') tb.wrong_count += 1;
    }

    const rubricEval = Array.isArray(ev?.rubric_evaluation) && ev.rubric_evaluation.length > 0
      ? ev.rubric_evaluation
      : (Array.isArray(q.rubric_points) ? q.rubric_points.map((r) => ({ ...r, status: status === 'unanswered' ? 'missed' : 'not_evaluated' })) : []);

    questionBreakdown.push({
      question_number: String(q.question_number),
      question_type: q.question_type || 'short_answer',
      subject,
      topic: explicitTopic,
      question_text: q.question_text || '',
      status,
      awarded_marks: round2(awarded),
      max_marks: round2(maxM),
      student_answer: blank ? '(Not attempted)' : String(ev.extracted_answer_text || '').trim(),
      expected_answer: q.correct_answer || null,
      rubric_points: rubricEval,
      step_evaluation: ev?.step_evaluation || null,
      line_by_line_checks: Array.isArray(ev?.line_by_line_checks) ? ev.line_by_line_checks : [],
      ai_teacher_summary: ev?.ai_teacher_summary || null,
      mapping_status: ev?.mapping_status || (blank ? 'unanswered' : 'unmapped'),
      ocr_confidence: ev?.ocr_confidence ?? null,
      grading_status: ev?.grading_status || (blank ? 'auto_graded' : 'pending'),
      admin_notes: ev?.admin_notes ? sanitizeRespectfulTone(ev.admin_notes) : '',
    });

    if (ev && (status === 'wrong' || status === 'partial')) {
      const marksLost = round2(Math.max(0, maxM - awarded));
      const whereWentWrong = buildWhereWentWrong(q, ev);
      const correctMethodSteps = buildCorrectMethodSteps(q, ev);
      const conceptToRevise = String(
        ev.concept_to_revise || q.concept_to_revise || explicitTopic || `${subject} — Q${q.question_number}`
      ).trim();
      const avoidTip = buildAvoidNextTimeTip(q, ev);

      mistakesBreakdown.push({
        question_number: String(q.question_number),
        subject,
        topic: explicitTopic,
        status,
        awarded_marks: round2(awarded),
        max_marks: round2(maxM),
        marks_lost: marksLost,
        where_went_wrong: whereWentWrong,
        correct_method_steps: correctMethodSteps,
        concept_to_revise: conceptToRevise,
      });

      whatToAvoidNextTime.push({
        question_number: String(q.question_number),
        evidence: `${status === 'partial' ? 'Partial credit' : 'Incorrect'} (${round2(awarded)}/${round2(maxM)})`,
        advice: avoidTip,
      });
    }
  }

  // Exact overall metric formulas required
  const marksEarned = round2(totalEarned);
  const maximumMarks = round2(totalMax);
  const scorePercentage = maximumMarks > 0 ? round2((marksEarned / maximumMarks) * 100) : 0;
  const attemptRate = totalQuestions > 0 ? round2((attemptedCount / totalQuestions) * 100) : 0;
  const accuracyPercentage = attemptedCount > 0 ? round2((fullyCorrectCount / attemptedCount) * 100) : 0;

  const subjectSummary = Array.from(subjectBuckets.values()).map((s) => ({
    ...s,
    marks_earned: round2(s.marks_earned),
    maximum_marks: round2(s.maximum_marks),
    score_percentage: s.maximum_marks > 0 ? round2((s.marks_earned / s.maximum_marks) * 100) : 0,
    attempt_rate: s.total_questions > 0 ? round2((s.attempted_questions / s.total_questions) * 100) : 0,
    accuracy_percentage: s.attempted_questions > 0 ? round2((s.fully_correct_count / s.attempted_questions) * 100) : 0,
  }));

  // Strict topic/chapter analysis gate: only when mapping is verified AND >= 2 questions per topic
  const qualifiedTopics = Array.from(topicBuckets.values())
    .filter((t) => t.verified_question_count >= 2)
    .map((t) => ({
      ...t,
      marks_earned: round2(t.marks_earned),
      maximum_marks: round2(t.maximum_marks),
      score_percentage: t.maximum_marks > 0 ? round2((t.marks_earned / t.maximum_marks) * 100) : 0,
      accuracy_percentage: t.verified_question_count > 0 ? round2((t.fully_correct_count / t.verified_question_count) * 100) : 0,
    }));

  const topicAnalysisNote = qualifiedTopics.length > 0
    ? null
    : 'Topic/chapter analysis is displayed only when question-to-topic mappings are verified across at least 2 questions per topic.';

  // Verified Strengths (strictly evidence-based)
  const verifiedStrengths = [];
  for (const t of qualifiedTopics.filter((x) => x.score_percentage >= 75)) {
    verifiedStrengths.push({
      area: `${t.subject}: ${t.topic}`,
      evidence: `${t.marks_earned}/${t.maximum_marks} marks (${t.score_percentage}%) across verified questions ${t.question_numbers.join(', ')}`,
    });
  }
  if (verifiedStrengths.length === 0) {
    for (const s of subjectSummary.filter((x) => x.score_percentage >= 75 && x.fully_correct_count > 0)) {
      verifiedStrengths.push({
        area: s.subject,
        evidence: `${s.marks_earned}/${s.maximum_marks} marks (${s.score_percentage}%, ${s.fully_correct_count} fully correct)`,
      });
    }
  }
  if (verifiedStrengths.length === 0 && verifiedStrengthQuestions.length > 0) {
    verifiedStrengths.push({
      area: `Full-mark responses`,
      evidence: `Earned full marks on ${verifiedStrengthQuestions.map((x) => `Q${x.question_number} (${x.awarded_marks}/${x.max_marks})`).join(', ')}.`,
    });
  }

  // Priority Topics (strictly from verified weak topics OR mistake-linked concepts)
  const priorityTopics = qualifiedTopics
    .filter((t) => t.score_percentage < 75 || t.wrong_count > 0 || t.partial_credit_count > 0)
    .sort((a, b) => a.score_percentage - b.score_percentage)
    .map((t) => ({
      topic: `${t.subject}: ${t.topic}`,
      score_percentage: t.score_percentage,
      questions: t.question_numbers,
      reason: `${t.marks_earned}/${t.maximum_marks} marks across ${t.question_numbers.join(', ')}`,
    }));

  if (priorityTopics.length === 0 && mistakesBreakdown.length > 0) {
    const byConcept = new Map();
    for (const m of mistakesBreakdown) {
      const key = m.concept_to_revise;
      if (!byConcept.has(key)) {
        byConcept.set(key, { topic: key, questions: [], marks_lost: 0 });
      }
      const entry = byConcept.get(key);
      entry.questions.push(`Q${m.question_number}`);
      entry.marks_lost = round2(entry.marks_lost + m.marks_lost);
    }
    for (const entry of byConcept.values()) {
      priorityTopics.push({
        topic: entry.topic,
        questions: entry.questions,
        marks_lost: entry.marks_lost,
        reason: `${entry.marks_lost} marks lost in ${entry.questions.join(', ')}`,
      });
    }
  }

  // Practical Next-Step Study Plan (combines teacher-authored study plan + evidence-based fallback)
  const teacherGuidance = job?.teacher_guidance && typeof job.teacher_guidance === 'object' ? job.teacher_guidance : {};
  const customStudyPlan = Array.isArray(teacherGuidance.study_plan)
    ? teacherGuidance.study_plan
        .filter((s) => s && (String(s.focus || '').trim() || String(s.action || '').trim()))
        .map((s, idx) => ({
          step: idx + 1,
          focus: sanitizeRespectfulTone(s.focus || `Step ${idx + 1}`),
          action: sanitizeRespectfulTone(s.action || ''),
          source: 'teacher',
        }))
    : [];

  const autoStudyPlan = priorityTopics.slice(0, 4).map((pt, idx) => ({
    step: idx + 1,
    focus: pt.topic,
    action: `Revise core concepts for ${pt.questions.join(', ')}, work through the correct solution steps in the mistake breakdown, and solve 5 targeted practice problems checking units and rubric points.`,
  }));

  if (autoStudyPlan.length === 0 && unansweredCount > 0) {
    autoStudyPlan.push({
      step: 1,
      focus: 'Attempt Coverage',
      action: `${unansweredCount} question(s) were left unanswered. Attempt all familiar questions first using the marking scheme steps.`,
    });
  }

  if (autoStudyPlan.length === 0 && totalQuestions > 0) {
    autoStudyPlan.push({
      step: 1,
      focus: `Consolidate & Advance in ${defaultSubject}`,
      action:
        mistakesBreakdown.length > 0
          ? `Review the ${mistakesBreakdown.length} question(s) with deducted marks above and re-solve them step-by-step.`
          : `Strong score (${marksEarned}/${maximumMarks}). Maintain accuracy while practicing higher-difficulty application and derivation problems in ${defaultSubject}.`,
    });
  }

  const nextStepStudyPlan = customStudyPlan.length > 0 ? customStudyPlan : autoStudyPlan;

  const customLearnMore = Array.isArray(teacherGuidance.learn_more_topics)
    ? teacherGuidance.learn_more_topics
        .filter((t) => t && String(t.topic || '').trim())
        .map((t) => ({
          topic: sanitizeRespectfulTone(t.topic),
          reason: sanitizeRespectfulTone(t.reason || 'Recommended by evaluator for deeper practice'),
          source: 'teacher',
        }))
    : [];

  const whatToLearnMore = customLearnMore.length > 0
    ? customLearnMore
    : priorityTopics.map((pt) => ({ topic: pt.topic, reason: pt.reason }));

  const customAvoidTips = Array.isArray(teacherGuidance.avoid_next_time)
    ? teacherGuidance.avoid_next_time
        .filter((a) => a && String(a.advice || '').trim())
        .map((a) => ({
          question_number: a.question_number || null,
          evidence: 'Evaluator Guidance',
          advice: sanitizeRespectfulTone(a.advice),
          source: 'teacher',
        }))
    : [];

  const combinedAvoidTips = [
    ...whatToAvoidNextTime,
    ...customAvoidTips.filter((ca) => !whatToAvoidNextTime.some((wa) => wa.advice === ca.advice)),
  ];

  const teacherRemarks = teacherGuidance.overall_remarks
    ? sanitizeRespectfulTone(teacherGuidance.overall_remarks)
    : '';

  return {
    generated_at: new Date().toISOString(),
    approval_required: true,
    report_status: job.report_status || 'draft',
    student: student
      ? {
          id: student.id,
          name: student.name,
          roll_number: student.roll_number || job.detected_roll_number || null,
          batch_name: batch?.batch_name || batch?.name || 'General',
        }
      : null,
    exam: {
      exam_name: job.exam_name || '',
      subject: defaultSubject,
      paper_title: job.paper_title || '',
    },
    metrics: {
      marks_earned: marksEarned,
      maximum_marks: maximumMarks,
      score_percentage: scorePercentage,
      total_questions: totalQuestions,
      attempted_questions: attemptedCount,
      unanswered_questions: unansweredCount,
      fully_correct_count: fullyCorrectCount,
      partial_credit_count: partialCreditCount,
      wrong_count: wrongCount,
      attempt_rate: attemptRate,
      accuracy_percentage: accuracyPercentage,
      unmapped_regions_count: unmappedEvals.length,
      time_management_inferred: false,
      time_management_note: 'Time management is not inferred from handwritten answer sheets.',
    },
    subject_summary: subjectSummary,
    topic_analysis: qualifiedTopics,
    topic_analysis_note: topicAnalysisNote,
    question_breakdown: questionBreakdown,
    mistakes_breakdown: mistakesBreakdown,
    verified_strengths: verifiedStrengths,
    priority_topics: priorityTopics,
    what_to_learn_more: whatToLearnMore,
    next_step_study_plan: nextStepStudyPlan,
    what_to_avoid_next_time: combinedAvoidTips,
    teacher_remarks: teacherRemarks,
  };
}
