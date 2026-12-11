import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToastProvider } from '../context/ToastContext.jsx';
import { INSTITUTION_NAV_ITEMS } from '../components/institution/InstitutionPortalLayout.jsx';
import PaperCheckingTab from '../components/institution/tabs/PaperCheckingTab.jsx';
import PaperCheckingReportView from '../components/institution/paperChecking/PaperCheckingReportView.jsx';
import PaperCheckingScanPanel from '../components/institution/paperChecking/PaperCheckingScanPanel.jsx';
import PaperCheckingReviewWorkspace from '../components/institution/paperChecking/PaperCheckingReviewWorkspace.jsx';

describe('Institution Paper Checking UI Integration', () => {
  it('registers Paper Checking in INSTITUTION_NAV_ITEMS', () => {
    const nav = INSTITUTION_NAV_ITEMS.find((i) => i.id === 'paper-checking');
    expect(nav).toBeTruthy();
    expect(nav.label).toBe('Paper Checking');
    expect(nav.path).toBe('/institution/paper-checking');
  });

  it('renders PaperCheckingTab workbench cleanly', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <PaperCheckingTab
          institution={{ id: 15, name: 'Vedantu Coaching' }}
          students={[{ id: 1, name: 'Vivaan Reddy', roll_number: '5' }]}
          batches={[{ id: 7, batch_name: 'NEET 2028 Batch' }]}
          availableTests={[{ id: 130, test_name: 'Physics Unit Test' }]}
          instId={15}
          isDarkMode={true}
        />
      </ToastProvider>
    );

    expect(html).toContain('Handwritten Paper Checking Workbench');
    expect(html).toContain('New Checking Job');
    expect(html).toContain('aria-label="Refresh paper checking jobs"');
    expect(html).toContain('<h2 class="text-base font-black">Handwritten Paper Checking Workbench</h2>');
  });

  it('renders PaperCheckingReportView metrics, mistakes breakdown, study plan, and non-inferred time note', () => {
    const html = renderToStaticMarkup(
      <PaperCheckingReportView
        report={{
          report_status: 'approved',
          metrics: {
            marks_earned: 6,
            maximum_marks: 16,
            score_percentage: 37.5,
            attempt_rate: 75,
            attempted_questions: 3,
            total_questions: 4,
            accuracy_percentage: 33.33,
            fully_correct_count: 1,
            partial_credit_count: 1,
            wrong_count: 1,
            unanswered_questions: 1,
            time_management_note: 'Time management is not inferred from handwritten answer sheets.',
          },
          subject_summary: [
            { subject: 'Physics', marks_earned: 4, maximum_marks: 8, score_percentage: 50, attempt_rate: 100, attempted_questions: 2, total_questions: 2, accuracy_percentage: 50, partial_credit_count: 0 },
          ],
          topic_analysis: [],
          topic_analysis_note: 'Topic/chapter analysis is displayed only when question-to-topic mappings are verified across at least 2 questions per topic.',
          question_breakdown: [
            { question_number: '1', subject: 'Physics', status: 'correct', awarded_marks: 4, max_marks: 4, student_answer: 'B', expected_answer: 'B', rubric_points: [] },
          ],
          mistakes_breakdown: [
            { question_number: '2', subject: 'Physics', awarded_marks: 0, max_marks: 4, marks_lost: 4, where_went_wrong: 'Unit mismatch', correct_method_steps: 'Convert km/h to m/s', concept_to_revise: 'Kinematics' },
          ],
          verified_strengths: [{ area: 'Q1', evidence: '4/4 marks' }],
          priority_topics: [{ topic: 'Kinematics', reason: '4 marks lost in Q2' }],
          next_step_study_plan: [{ step: 1, focus: 'Kinematics', action: 'Revise unit conversion steps' }],
          what_to_avoid_next_time: [{ question_number: '2', advice: 'Q2: Verify unit conversions carefully.' }],
        }}
        isDarkMode={true}
      />
    );

    expect(html).toContain('6 / 16');
    expect(html).toContain('37.5%');
    expect(html).toContain('75%');
    expect(html).toContain('33.33%');
    expect(html).toContain('Partial-Credit Answers');
    expect(html).toContain('Time management is not inferred from handwritten answer sheets.');
    expect(html).toContain('Unit mismatch');
    expect(html).toContain('Convert km/h to m/s');
  });

  it('renders ScanPanel and ReviewWorkspace controls including Light Mode, Add Question, Upload Key, and Add Missed Region', () => {
    const scanHtml = renderToStaticMarkup(
      <PaperCheckingScanPanel
        job={{ id: 1, subject: 'Physics', key_source: 'none', key_approved: false, identity_status: 'unmatched', question_paper_url: '/api/institution/15/paper-checking/jobs/1/question-paper' }}
        pages={[]}
        questions={[]}
        students={[]}
        isDarkMode={false}
      />
    );
    expect(scanHtml).toContain('Upload Official Key');
    expect(scanHtml).toContain('Add Question');
    expect(scanHtml).toContain('View Question Paper PDF');
    expect(scanHtml).toContain('aria-label="Select student for roll matching"');
    expect(scanHtml).toContain('aria-label="Expected page count"');

    const revHtml = renderToStaticMarkup(
      <PaperCheckingReviewWorkspace
        job={{ id: 1, report_status: 'not_generated', summary_metrics: {} }}
        pages={[{ id: 10, page_order: 1, image_url: '/api/institution/15/paper-checking/jobs/1/pages/10/image' }]}
        questions={[{ id: 1, question_number: '1', question_type: 'mcq', max_marks: 4 }]}
        evaluations={[{ id: 5, page_id: 10, question_id: 1, question_number: '1', ocr_status: 'high', mapping_status: 'matched', grading_status: 'needs_review', outcome: 'needs_review' }]}
        isDarkMode={false}
      />
    );
    expect(revHtml).toContain('Add Missed Answer Region');
    expect(revHtml).toContain('Where Answer Went Wrong');
    expect(revHtml).toContain('Extracted Handwritten Text (Admin Editable)');
    expect(revHtml).toContain('Correct Method / Steps');
    expect(revHtml).toContain('What to Avoid Next Time');
  });

  it('renders PaperCheckingReportView in auto light-compatible student mode and hides empty not_evaluated rubric marks', () => {
    const html = renderToStaticMarkup(
      <PaperCheckingReportView
        report={{
          report_status: 'approved',
          metrics: {
            marks_earned: 24.5,
            maximum_marks: 27,
            score_percentage: 90.74,
            attempt_rate: 100,
            attempted_questions: 12,
            total_questions: 12,
            accuracy_percentage: 100,
            fully_correct_count: 12,
            partial_credit_count: 0,
            wrong_count: 0,
            unanswered_questions: 0,
          },
          question_breakdown: [
            {
              question_number: '1',
              subject: 'Physics',
              status: 'correct',
              awarded_marks: 1,
              max_marks: 1,
              student_answer: 'B (Volt)',
              expected_answer: 'B',
              rubric_points: [{ description: 'Volt', status: 'not_evaluated', awarded_marks: 0, max_marks: null }],
            },
          ],
        }}
        isDarkMode="auto"
      />
    );

    expect(html).toContain('bg-white dark:bg-[#0d1424]');
    expect(html).not.toContain('bg-[#0B1730]');
    expect(html).toContain('Volt');
    expect(html).not.toContain('not_evaluated');
    expect(html).not.toContain('(0/)');
  });

  it('renders Study Plan & Advice trigger in ReviewWorkspace and what_to_learn_more + teacher_remarks in ReportView', () => {
    const wsHtml = renderToStaticMarkup(
      <PaperCheckingReviewWorkspace
        job={{ id: 5, report_status: 'draft', summary_metrics: { awarded_marks: 24.5, max_marks: 27, percentage: 90.74 } }}
        pages={[]}
        questions={[]}
        evaluations={[]}
        isDarkMode={true}
      />
    );
    expect(wsHtml).toContain('Study Plan &amp; Advice');

    const repHtml = renderToStaticMarkup(
      <PaperCheckingReportView
        report={{
          report_status: 'draft',
          metrics: {
            marks_earned: 24.5,
            maximum_marks: 27,
            score_percentage: 90.74,
            attempt_rate: 100,
            attempted_questions: 12,
            total_questions: 12,
            accuracy_percentage: 91.67,
            fully_correct_count: 11,
            partial_credit_count: 1,
            wrong_count: 0,
            unanswered_questions: 0,
          },
          next_step_study_plan: [
            { step: 1, focus: 'Optics Units', action: 'Practice 5 numericals with SI unit checks.' },
          ],
          what_to_learn_more: [
            { topic: 'Convex Lens Power', reason: 'Keep f in metres before calculating dioptres.' },
          ],
          what_to_avoid_next_time: [
            { advice: 'Avoid omitting SI units in numerical conclusions.' },
          ],
          teacher_remarks: 'Very clear step layout throughout the worksheet.',
        }}
        isDarkMode="auto"
      />
    );
    expect(repHtml).toContain('Evaluator / Mentor Remarks');
    expect(repHtml).toContain('Very clear step layout throughout the worksheet.');
    expect(repHtml).toContain('What to Learn More');
    expect(repHtml).toContain('Convex Lens Power');
    expect(repHtml).toContain('Optics Units');
    expect(repHtml).toContain('Avoid omitting SI units in numerical conclusions.');
  });

  it('warns when extracted question marks are not configured', () => {
    const html = renderToStaticMarkup(
      <PaperCheckingReviewWorkspace
        job={{ id: 8, report_status: 'not_generated', summary_metrics: { unconfigured_marks_count: 2 } }}
        questions={[]}
        evaluations={[]}
        isDarkMode={true}
      />
    );

    expect(html).toContain('Maximum marks are missing for 2 question(s).');
    expect(html).toContain('before creating the report.');
  });

  it('renders Question -> Student Written Answer -> AI Explanation & Lack Note -> Teacher Edit Marks cleanly without Line-by-Line section', () => {
    const scanHtml = renderToStaticMarkup(
      <PaperCheckingScanPanel
        job={{ id: 9, subject: 'Physics', checking_mode: 'ai_teacher', key_source: 'none', key_approved: false }}
        pages={[{ id: 1, page_order: 1, quality_status: 'passed', image_url: '/scan1.png' }]}
        questions={[{ id: 1, question_number: '1', question_type: 'multi_step', max_marks: 4 }]}
        students={[]}
        isDarkMode={true}
      />
    );
    expect(scanHtml).toContain('Mode: AI Teacher Checking (No Key Required)');
    expect(scanHtml).toContain('Extract &amp; Check with AI');

    const reviewHtml = renderToStaticMarkup(
      <PaperCheckingReviewWorkspace
        job={{
          id: 9,
          report_status: 'not_generated',
          checking_mode: 'ai_teacher',
          summary_metrics: { ai_graded_count: 1, awarded_marks: 3, max_marks: 4, percentage: 75, review_complete: true },
        }}
        pages={[{ id: 1, page_order: 1, image_url: '/scan1.png' }]}
        questions={[
          {
            id: 1,
            question_number: '1',
            question_type: 'multi_step',
            question_text: 'Derive force F = ma for m = 5 kg and a = 4 m/s^2.',
            max_marks: 4,
            key_source: 'ai_teacher',
            correct_answer: '20 N',
          },
        ]}
        evaluations={[
          {
            id: 50,
            page_id: 1,
            question_id: 1,
            question_number: '1',
            extracted_answer_text: 'F = ma = 5 * 4 = 20',
            ocr_status: 'high',
            mapping_status: 'matched',
            grading_status: 'ai_graded',
            outcome: 'partial',
            awarded_marks: 3,
            max_marks: 4,
            ai_teacher_summary: 'Formula and numerical multiplication are right; SI unit N was omitted.',
            where_went_wrong: 'Student missed writing final SI unit Newton (N).',
          },
        ]}
        onConfirmAiMarks={() => {}}
        isDarkMode={true}
      />
    );

    expect(reviewHtml).toContain('Grading: ai_graded (partial)');
    expect(reviewHtml).toContain('Derive force F = ma');
    expect(reviewHtml).toContain('F = ma = 5 * 4 = 20');
    expect(reviewHtml).toContain('AI Verification &amp; Explanation');
    expect(reviewHtml).toContain('Where Answer Went Wrong');
    expect(reviewHtml).toContain('Student missed writing final SI unit Newton (N).');
    expect(reviewHtml).toContain('Awarded Marks');
    expect(reviewHtml).toContain('Accept AI Marks (3)');
    expect(reviewHtml).toContain('Save Review / Override');
    expect(reviewHtml).not.toContain('Line-by-Line Answer Checking');
  });
});
