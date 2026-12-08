import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '../context/ToastContext.jsx';
import StudentAnalyticsTab from '../components/institution/tabs/StudentAnalyticsTab.jsx';
import StudentsTab from '../components/institution/tabs/StudentsTab.jsx';
import AnalyticsTab from '../components/institution/tabs/AnalyticsTab.jsx';

const sampleStudentAnalytics = {
  student: {
    id: 42,
    name: 'Meher Hegde',
    email: 'meher@example.com',
    roll_number: 'SS-0101',
    batch_id: 8,
    batch_name: 'NEET 2027 Morning',
    stream: 'NEET',
    class_level: 'Class 12',
    is_blocked: false,
    created_at: '2026-02-24T08:00:00Z',
    last_active_at: new Date(Date.now() - 2 * 86400000).toISOString(),
  },
  summary: {
    avg_last_3: 45,
    prev_3_delta: -0.3,
    overall_avg: 44,
    best_score: 52,
    rank_in_batch: 32,
    batch_size: 35,
    institute_rank: 45,
    institute_size: 50,
    institute_percentile: 10,
    tests_attempted: 10,
    tests_assigned: 10,
    missed_tests: 0,
    joined_at: '2026-02-24T08:00:00Z',
    last_active_at: new Date(Date.now() - 2 * 86400000).toISOString(),
  },
  score_trend: [
    { test_id: 1, test_name: 'Mock 1', test_date: '2026-09-26T10:00:00Z', student_score: 46, batch_average: 52, attempted: true },
    { test_id: 2, test_name: 'Mock 2', test_date: '2026-10-03T10:00:00Z', student_score: null, batch_average: 55, attempted: false },
    { test_id: 3, test_name: 'Mock 3', test_date: '2026-11-28T10:00:00Z', student_score: 43, batch_average: 65, attempted: true },
  ],
  recommendations: [
    { id: 'on-track', tone: 'ok', title: 'On track', description: 'No follow-up rule applies right now.' },
    {
      id: 'weakest-chapter',
      tone: 'chapter',
      title: 'Weakest chapter: Current Electricity',
      description: '12% accuracy in Physics. Assign a chapter test or revision eBook.',
    },
  ],
  subject_accuracy: [
    { subject: 'Physics', student_accuracy: 39, overall_accuracy: 39, batch_average: 52, total_questions: 40, attempted_count: 35, correct_count: 14 },
    { subject: 'Chemistry', student_accuracy: 50, overall_accuracy: 50, batch_average: 60, total_questions: 40, attempted_count: 36, correct_count: 18 },
    { subject: 'Biology', student_accuracy: 53, overall_accuracy: 53, batch_average: 66, total_questions: 80, attempted_count: 72, correct_count: 38 },
  ],
  chapters: {
    threshold: 60,
    needs_revision: [
      { chapter: 'Current Electricity', subject: 'Physics', accuracy: 12, attempted_count: 10, correct_count: 1, total_questions: 10 },
      { chapter: 'Electrostatics', subject: 'Physics', accuracy: 14, attempted_count: 14, correct_count: 2, total_questions: 15 },
    ],
    strongest: [
      { chapter: 'Cell Biology', subject: 'Biology', accuracy: 63, attempted_count: 16, correct_count: 10, total_questions: 16 },
    ],
    all: [],
  },
  tests_and_results: { cbt_attempts: [], paper_checking_reports: [] },
  learning_activity: { assigned_ebooks: [], study_plans: [] },
  account_and_messages: { notifications: [] },
};

describe('Institution StudentAnalyticsTab & Roster Navigation', () => {
  it('renders StudentAnalyticsTab overview matching dark and light mode designs with KPIs, trend chart, subject ticks, and chapter thresholds', () => {
    const darkHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/institution/students/42?from=batch&batchId=8']}>
        <ToastProvider>
          <Routes>
            <Route
              path="/institution/students/:studentId"
              element={
                <StudentAnalyticsTab
                  instId={15}
                  initialData={sampleStudentAnalytics}
                  isDarkMode={true}
                />
              }
            />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );

    expect(darkHtml).toContain('Meher Hegde');
    expect(darkHtml).toContain('SS-0101');
    expect(darkHtml).toContain('NEET 2027 Morning');
    expect(darkHtml).toContain('Open batch');
    expect(darkHtml).toContain('Send reminder');
    expect(darkHtml).toContain('Tests and results');
    expect(darkHtml).toContain('Subjects and chapters');
    expect(darkHtml).toContain('Learning activity');
    expect(darkHtml).toContain('Account and messages');
    expect(darkHtml).toContain('Average, last 3 tests');
    expect(darkHtml).toContain('#32');
    expect(darkHtml).toContain('Institute percentile 10');
    expect(darkHtml).toContain('Weakest chapter: Current Electricity');
    expect(darkHtml).toContain('Student score trend versus batch average');
    expect(darkHtml).toContain('Subject accuracy');
    expect(darkHtml).toContain('Batch average: 52%');
    expect(darkHtml).toContain('Below 60% accuracy is weak');
    expect(darkHtml).toContain('Cell Biology');
    expect(darkHtml).toContain('Back to Batch');

    const lightHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/institution/students/42']}>
        <ToastProvider>
          <Routes>
            <Route
              path="/institution/students/:studentId"
              element={
                <StudentAnalyticsTab
                  instId={15}
                  initialData={sampleStudentAnalytics}
                  isDarkMode={false}
                />
              }
            />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );
    expect(lightHtml).toContain('bg-white border-[#dfe4f1] text-[#121933]');
    expect(lightHtml).toContain('Back to Students');
  });

  it('renders clickable Analytics action on StudentsTab rows', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ToastProvider>
          <StudentsTab
            students={[{ id: 42, name: 'Meher Hegde', roll_number: 'SS-0101', email: 'meher@example.com', batch_name: 'NEET 2027 Morning', average_score: 45, tests_completed: 10 }]}
            batches={[{ id: 8, batch_name: 'NEET 2027 Morning' }]}
            isDarkMode={true}
          />
        </ToastProvider>
      </MemoryRouter>
    );
    expect(html).toContain('Meher Hegde');
    expect(html).toContain('View Student Analytics');
  });

  it('supports navigation back to Analytics and highlights focused testId when opened from AnalyticsTab', () => {
    const withFocused = {
      ...sampleStudentAnalytics,
      tests_and_results: {
        cbt_attempts: [
          { attempt_id: 44, test_id: 94, test_name: 'Genetics & Molecular Inheritance UNIT test', score: 80, max_marks: 80, percentage: 100, submitted_at: '2026-08-20T05:51:31Z' },
        ],
        paper_checking_reports: [],
      },
    };
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/institution/students/42?from=analytics&testId=94']}>
        <ToastProvider>
          <Routes>
            <Route
              path="/institution/students/:studentId"
              element={
                <StudentAnalyticsTab
                  instId={15}
                  initialData={withFocused}
                  isDarkMode={true}
                />
              }
            />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );
    expect(html).toContain('Back to Analytics');
    expect(html).toContain('Selected Test Result');
    expect(html).toContain('Genetics &amp; Molecular Inheritance UNIT test');

    const analyticsHtml = renderToStaticMarkup(
      <AnalyticsTab
        institution={{ id: 15, name: 'Vedantu Coaching' }}
        rankings={[{ student_id: 32, student_name: 'Vivaan Reddy', roll_number: '5', batch_name: 'NEET 2028 Batch', score: '80.00', max_marks: '80.00', percentage: '100', institute_rank: 1 }]}
        batches={[]}
        availableTests={[]}
        onNavigatePath={() => {}}
        isDarkMode={true}
      />
    );
    expect(analyticsHtml).toContain('Vivaan Reddy');
    expect(analyticsHtml).toContain('cursor-pointer');
  });
});
