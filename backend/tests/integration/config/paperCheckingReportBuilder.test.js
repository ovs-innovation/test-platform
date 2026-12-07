import { describe, it, expect } from 'vitest';
import { buildStudentPaperCheckingReport } from '../../../src/services/paperChecking/paperCheckingReportBuilder.js';

describe('Paper Checking Student Report & Exact Metrics Builder', () => {
  it('computes score percentage, attempt rate, and accuracy strictly (separating partial-credit answers and excluding time inference)', () => {
    const questions = [
      { id: 1, question_number: '1', question_type: 'mcq', subject: 'Physics', topic: 'Kinematics', max_marks: 4, correct_answer: 'B' },
      { id: 2, question_number: '2', question_type: 'numerical', subject: 'Physics', topic: 'Kinematics', max_marks: 4, correct_answer: '10 m/s', tolerance: 0.2 },
      {
        id: 3,
        question_number: '3',
        question_type: 'short_answer',
        subject: 'Chemistry',
        topic: 'Electrochemistry',
        max_marks: 4,
        rubric_points: [
          { id: 'r1', description: 'State Nernst formula', max_marks: 2 },
          { id: 'r2', description: 'Compute E_cell', max_marks: 2 },
        ],
      },
      { id: 4, question_number: '4', question_type: 'mcq', subject: 'Chemistry', topic: 'Kinetics', max_marks: 4, correct_answer: 'C' },
    ];

    const evaluations = [
      { question_id: 1, question_number: '1', extracted_answer_text: 'B', mapping_status: 'matched', grading_status: 'auto_graded', outcome: 'correct', awarded_marks: 4 },
      { question_id: 2, question_number: '2', extracted_answer_text: '12 m/s', mapping_status: 'matched', grading_status: 'auto_graded', outcome: 'wrong', awarded_marks: 0 },
      {
        question_id: 3,
        question_number: '3',
        extracted_answer_text: 'E = E0 - (0.059/n) log Q',
        mapping_status: 'matched',
        grading_status: 'admin_overridden',
        outcome: 'partial',
        awarded_marks: 2,
        rubric_evaluation: [
          { id: 'r1', description: 'State Nernst formula', max_marks: 2, status: 'met', awarded_marks: 2 },
          { id: 'r2', description: 'Compute E_cell', max_marks: 2, status: 'missed', awarded_marks: 0 },
        ],
      },
      // Q4 unanswered
    ];

    const report = buildStudentPaperCheckingReport({
      job: { exam_name: 'NEET Mock', subject: 'Science', paper_title: 'Test 1', report_status: 'draft' },
      student: { id: 7, name: 'Riya Verma', roll_number: 'RN-07' },
      batch: { batch_name: 'Batch A' },
      questions,
      evaluations,
    });

    // Marks earned: 4 + 0 + 2 = 6 / 16 => 37.5%
    expect(report.metrics.marks_earned).toBe(6);
    expect(report.metrics.maximum_marks).toBe(16);
    expect(report.metrics.score_percentage).toBe(37.5);

    // Attempted: 3 / 4 => 75%
    expect(report.metrics.total_questions).toBe(4);
    expect(report.metrics.attempted_questions).toBe(3);
    expect(report.metrics.unanswered_questions).toBe(1);
    expect(report.metrics.attempt_rate).toBe(75);

    // Fully correct: 1 / 3 attempted => 33.33% (partial-credit = 1 shown separately)
    expect(report.metrics.fully_correct_count).toBe(1);
    expect(report.metrics.partial_credit_count).toBe(1);
    expect(report.metrics.wrong_count).toBe(1);
    expect(report.metrics.accuracy_percentage).toBe(33.33);

    // Never infer time management
    expect(report.metrics.time_management_inferred).toBe(false);
    expect(report.metrics.time_management_note).toMatch(/not inferred/i);

    // Subject summary breakdown
    expect(report.subject_summary).toHaveLength(2);
    const phys = report.subject_summary.find((s) => s.subject === 'Physics');
    expect(phys.marks_earned).toBe(4);
    expect(phys.maximum_marks).toBe(8);
    expect(phys.score_percentage).toBe(50);

    // Verified topic gate: Kinematics has 2 verified mapped questions -> included; Electrochemistry has 1 -> excluded
    expect(report.topic_analysis).toHaveLength(1);
    expect(report.topic_analysis[0].topic).toBe('Kinematics');
    expect(report.topic_analysis[0].verified_question_count).toBe(2);

    // Mistake breakdown & respectful tone
    expect(report.mistakes_breakdown).toHaveLength(2);
    const chemMistake = report.mistakes_breakdown.find((m) => m.question_number === '3');
    expect(chemMistake.where_went_wrong).toContain('Compute E_cell');
    expect(chemMistake.correct_method_steps).toContain('State Nernst formula');
    expect(chemMistake.concept_to_revise).toBe('Electrochemistry');

    // Verified strengths, priority topics, study plan, respectful what-to-avoid tips
    expect(report.verified_strengths.length).toBeGreaterThan(0);
    expect(report.priority_topics.length).toBeGreaterThan(0);
    expect(report.next_step_study_plan.length).toBeGreaterThan(0);
    expect(report.what_to_avoid_next_time.length).toBe(2);
    for (const tip of report.what_to_avoid_next_time) {
      expect(tip.advice.toLowerCase()).not.toMatch(/\b(careless|silly|weak student|lazy)\b/);
    }
  });

  it('hides topic/chapter analysis when mappings are uncertain or fewer than 2 questions exist per topic', () => {
    const report = buildStudentPaperCheckingReport({
      job: { exam_name: 'Unit Test', subject: 'Physics', paper_title: 'Paper A', report_status: 'draft' },
      questions: [
        { id: 1, question_number: '1', question_type: 'mcq', subject: 'Physics', topic: 'Optics', max_marks: 4, correct_answer: 'A' },
        { id: 2, question_number: '2', question_type: 'mcq', subject: 'Physics', topic: 'Optics', max_marks: 4, correct_answer: 'B' },
      ],
      evaluations: [
        { question_id: 1, question_number: '1', extracted_answer_text: 'A', mapping_status: 'matched', grading_status: 'auto_graded', outcome: 'correct', awarded_marks: 4 },
        { question_id: 2, question_number: '2', extracted_answer_text: 'B', mapping_status: 'uncertain', grading_status: 'needs_review', outcome: 'needs_review', awarded_marks: null },
      ],
    });

    expect(report.topic_analysis).toHaveLength(0);
    expect(report.topic_analysis_note).toMatch(/verified across at least 2 questions/i);
  });

  it('generates constructive fallback study plan on high-score papers and treats 4.5/5 as partial credit', () => {
    const report = buildStudentPaperCheckingReport({
      job: { exam_name: 'NEET', subject: 'Physics', paper_title: 'Worksheet 1', report_status: 'draft' },
      questions: [
        { id: 1, question_number: '1', question_type: 'mcq', subject: 'Physics', max_marks: 1, correct_answer: 'B' },
        { id: 2, question_number: '2', question_type: 'numerical', subject: 'Physics', max_marks: 5, correct_answer: '10 N' },
      ],
      evaluations: [
        { question_id: 1, question_number: '1', extracted_answer_text: 'B', mapping_status: 'manually_verified', grading_status: 'admin_overridden', outcome: 'correct', awarded_marks: 1 },
        { question_id: 2, question_number: '2', extracted_answer_text: '10', mapping_status: 'manually_verified', grading_status: 'admin_overridden', outcome: 'correct', awarded_marks: 4.5 },
      ],
    });

    expect(report.metrics.partial_credit_count).toBe(1);
    expect(report.metrics.fully_correct_count).toBe(1);
    expect(report.next_step_study_plan.length).toBeGreaterThan(0);
    expect(report.next_step_study_plan[0].focus).toMatch(/Physics/i);
  });

  it('merges custom teacher_guidance (study plan, what to learn more, things to avoid, remarks) cleanly', () => {
    const report = buildStudentPaperCheckingReport({
      job: {
        exam_name: 'CBSE Physics',
        subject: 'Physics',
        paper_title: 'Mock 2',
        report_status: 'draft',
        teacher_guidance: {
          study_plan: [
            { step: 1, focus: 'Optics Sign Convention', action: 'Practice 10 lens & mirror numericals daily.' },
          ],
          learn_more_topics: [
            { topic: 'Thin Lens Formula', reason: 'Focus on Cartesian sign conventions for focal length.' },
          ],
          avoid_next_time: [
            { advice: 'Avoid dropping dioptre units after computing P = 1/f.' },
          ],
          overall_remarks: 'Not a careless attempt — strong derivations, keep refining units.',
        },
      },
      questions: [
        { id: 1, question_number: '1', question_type: 'short_answer', subject: 'Physics', max_marks: 2, correct_answer: '+5 D' },
      ],
      evaluations: [
        { question_id: 1, question_number: '1', extracted_answer_text: '+5', mapping_status: 'matched', grading_status: 'auto_graded', outcome: 'partial', awarded_marks: 1.5 },
      ],
    });

    expect(report.next_step_study_plan).toEqual([
      { step: 1, focus: 'Optics Sign Convention', action: 'Practice 10 lens & mirror numericals daily.', source: 'teacher' },
    ]);
    expect(report.what_to_learn_more).toEqual([
      { topic: 'Thin Lens Formula', reason: 'Focus on Cartesian sign conventions for focal length.', source: 'teacher' },
    ]);
    expect(report.what_to_avoid_next_time.some((t) => t.advice.includes('dioptre units'))).toBe(true);
    expect(report.teacher_remarks).not.toMatch(/careless/i);
  });
});
