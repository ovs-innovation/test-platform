import { describe, it, expect } from 'vitest';
import {
  gradeSingleEvaluation,
  summarizeJobGrading,
} from '../../../src/services/paperChecking/paperGradingEngine.js';

describe('Paper Checking Strict Grading Engine', () => {
  it('grades MCQ: correct gets configured marks, wrong gets negative marks, unanswered gets zero', () => {
    const q = {
      id: 1,
      question_type: 'mcq',
      max_marks: 4,
      negative_marks: 1,
      correct_answer: 'B',
      key_source: 'official_upload',
      key_approved: true,
    };

    const correctRes = gradeSingleEvaluation({ extracted_answer_text: '(b)', ocr_confidence: 0.95, mapping_status: 'matched' }, q);
    expect(correctRes.awarded_marks).toBe(4);
    expect(correctRes.outcome).toBe('correct');
    expect(correctRes.grading_status).toBe('auto_graded');

    const wrongRes = gradeSingleEvaluation({ extracted_answer_text: 'A', ocr_confidence: 0.92, mapping_status: 'matched' }, q);
    expect(wrongRes.awarded_marks).toBe(-1);
    expect(wrongRes.outcome).toBe('wrong');

    const blankRes = gradeSingleEvaluation({ extracted_answer_text: '', ocr_confidence: 0.9, mapping_status: 'matched' }, q);
    expect(blankRes.awarded_marks).toBe(0);
    expect(blankRes.outcome).toBe('unanswered');
  });

  it('grades Numerical strictly with approved unit conversion & tolerance, and routes missing tolerance/unit rules to review', () => {
    const qValid = {
      id: 2,
      question_type: 'numerical',
      max_marks: 4,
      negative_marks: 0,
      correct_answer: '10 m/s',
      tolerance: 0.2,
      allowed_units: ['m/s', 'km/h'],
      unit_rule: { canonical_unit: 'm/s', conversions: { 'm/s': 1, 'km/h': 1 / 3.6 } },
      key_source: 'official_upload',
      key_approved: true,
    };

    // 36 km/h == 10 m/s
    const convertedMatch = gradeSingleEvaluation({ extracted_answer_text: '36 km/h', ocr_confidence: 0.94, mapping_status: 'matched' }, qValid);
    expect(convertedMatch.awarded_marks).toBe(4);
    expect(convertedMatch.outcome).toBe('correct');

    // Unapproved unit sent to review rather than invented conversion
    const unapprovedUnit = gradeSingleEvaluation({ extracted_answer_text: '1000 cm/s', ocr_confidence: 0.94, mapping_status: 'matched' }, qValid);
    expect(unapprovedUnit.grading_status).toBe('needs_review');
    expect(unapprovedUnit.awarded_marks).toBeNull();

    // Missing tolerance -> review
    const noTol = { ...qValid, tolerance: null };
    const noTolRes = gradeSingleEvaluation({ extracted_answer_text: '10 m/s', ocr_confidence: 0.95, mapping_status: 'matched' }, noTol);
    expect(noTolRes.grading_status).toBe('needs_review');

    // Missing unit rule -> review
    const noUnitRule = { ...qValid, allowed_units: [], unit_rule: null };
    const noUnitRes = gradeSingleEvaluation({ extracted_answer_text: '10 m/s', ocr_confidence: 0.95, mapping_status: 'matched' }, noUnitRule);
    expect(noUnitRes.grading_status).toBe('needs_review');
  });

  it('grades short/long answers against approved rubric and awards partial marks ONLY when permitted', () => {
    const baseRubric = [
      { id: 'r1', description: 'State Faradays law', max_marks: 2, keywords: ['flux', 'emf'] },
      { id: 'r2', description: 'Explain Lenz sign', max_marks: 1, keywords: ['opposes'] },
    ];

    const partialAllowedQ = {
      id: 3,
      question_type: 'short_answer',
      max_marks: 3,
      allow_partial_marks: true,
      rubric_points: baseRubric,
      key_source: 'official_upload',
      key_approved: true,
    };

    const studentPartial = {
      extracted_answer_text: 'Induced emf is rate of change of magnetic flux.',
      ocr_confidence: 0.9,
      mapping_status: 'matched',
    };

    const partialRes = gradeSingleEvaluation(studentPartial, partialAllowedQ);
    expect(partialRes.awarded_marks).toBe(2);
    expect(partialRes.outcome).toBe('partial');
    expect(partialRes.rubric_evaluation[0].status).toBe('met');
    expect(partialRes.rubric_evaluation[1].status).toBe('missed');

    const partialDisallowedQ = { ...partialAllowedQ, allow_partial_marks: false };
    const strictRes = gradeSingleEvaluation(studentPartial, partialDisallowedQ);
    expect(strictRes.awarded_marks).toBe(0);
    expect(strictRes.outcome).toBe('wrong');
  });

  it('assesses multi-step Physics/Maths breakdown ONLY when marking scheme defines those step marks', () => {
    const withSteps = {
      id: 4,
      question_type: 'multi_step',
      max_marks: 4,
      allow_partial_marks: true,
      correct_answer: '20 N',
      tolerance: 0.1,
      step_breakdown: {
        formula: 1,
        method: 1,
        substitution: 1,
        final_answer: 1,
        expectations: {
          formula: { keywords: ['f = m*a'] },
          method: { keywords: ['newton second law'] },
          substitution: { keywords: ['5 * 4'] },
        },
      },
      key_source: 'official_upload',
      key_approved: true,
    };

    const stepRes = gradeSingleEvaluation({
      extracted_answer_text: 'By Newton second law, F = m*a = 5 * 4',
      normalized_answer: '20',
      ocr_confidence: 0.91,
      mapping_status: 'matched',
    }, withSteps);
    expect(stepRes.awarded_marks).toBe(4);
    expect(stepRes.step_evaluation.formula.awarded_marks).toBe(1);
    expect(stepRes.step_evaluation.final_answer.awarded_marks).toBe(1);

    // Without defined step breakdown & without rubric -> sends to manual review rather than inventing marks
    const withoutSteps = {
      id: 5,
      question_type: 'multi_step',
      max_marks: 4,
      key_source: 'official_upload',
      key_approved: true,
      step_breakdown: null,
      rubric_points: [],
    };
    const fallbackRes = gradeSingleEvaluation({
      extracted_answer_text: 'F = ma = 20 N',
      ocr_confidence: 0.91,
      mapping_status: 'matched',
    }, withoutSteps);
    expect(fallbackRes.grading_status).toBe('needs_review');
    expect(fallbackRes.step_evaluation).toBeNull();
  });

  it('never marks illegible, crossed-out, diagram, or unclear digits/units wrong and supports out-of-order answers', () => {
    const q = {
      id: 6,
      question_type: 'mcq',
      max_marks: 4,
      negative_marks: 1,
      correct_answer: 'C',
      key_source: 'official_upload',
      key_approved: true,
    };

    for (const flag of ['has_diagram', 'is_crossed_out', 'is_illegible', 'unclear_digits_or_units']) {
      const res = gradeSingleEvaluation({
        extracted_answer_text: 'A',
        ocr_confidence: 0.9,
        mapping_status: 'matched',
        [flag]: true,
      }, q);
      expect(res.grading_status).toBe('needs_review');
      expect(res.awarded_marks).toBeNull();
      expect(res.outcome).toBe('needs_review');
    }

    // Out-of-order clear answer keeps mapping_status='out_of_order' while grading normally
    const outOfOrder = gradeSingleEvaluation({
      extracted_answer_text: 'C',
      ocr_confidence: 0.92,
      mapping_status: 'out_of_order',
      out_of_order: true,
    }, q);
    expect(outOfOrder.mapping_status).toBe('out_of_order');
    expect(outOfOrder.ocr_status).toBe('high');
    expect(outOfOrder.grading_status).toBe('auto_graded');
    expect(outOfOrder.awarded_marks).toBe(4);
  });

  it('blocks grading with AI-drafted keys until approved by Institution Admin', () => {
    const draftQ = {
      id: 7,
      question_type: 'mcq',
      max_marks: 4,
      negative_marks: 1,
      correct_answer: 'A',
      key_source: 'ai_draft',
      key_approved: false,
    };

    const blocked = gradeSingleEvaluation({ extracted_answer_text: 'A', ocr_confidence: 0.95, mapping_status: 'matched' }, draftQ);
    expect(blocked.grading_status).toBe('needs_review');
    expect(blocked.awarded_marks).toBeNull();

    const approved = gradeSingleEvaluation({ extracted_answer_text: 'A', ocr_confidence: 0.95, mapping_status: 'matched' }, { ...draftQ, key_approved: true });
    expect(approved.grading_status).toBe('auto_graded');
    expect(approved.awarded_marks).toBe(4);
  });

  it('computes review_complete accurately so draft report cannot be finalized with unresolved reviews', () => {
    const qs = [{ id: 1, max_marks: 1 }, { id: 2, max_marks: 2 }, { id: 3, max_marks: 3 }];
    const incomplete = summarizeJobGrading(qs, [
      { question_id: 1, grading_status: 'auto_graded', awarded_marks: 4 },
      { question_id: 2, grading_status: 'needs_review', awarded_marks: null },
    ]);
    expect(incomplete.review_complete).toBe(false);
    expect(incomplete.needs_review_count).toBe(1);
    expect(incomplete.max_marks).toBe(6);

    const complete = summarizeJobGrading(qs, [
      { question_id: 1, grading_status: 'auto_graded', awarded_marks: 1 },
      { question_id: 2, grading_status: 'admin_overridden', awarded_marks: 2 },
      { question_id: 3, grading_status: 'admin_overridden', awarded_marks: 3 },
    ]);
    expect(complete.review_complete).toBe(true);
    expect(complete.awarded_marks).toBe(6);
    expect(complete.percentage).toBe(100);

    const missingMarks = summarizeJobGrading([{ id: 4, max_marks: 0 }], [
      { question_id: 4, grading_status: 'admin_overridden', awarded_marks: 0 },
    ]);
    expect(missingMarks.unconfigured_marks_count).toBe(1);
    expect(missingMarks.review_complete).toBe(false);
  });
});
