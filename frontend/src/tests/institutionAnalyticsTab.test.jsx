import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AnalyticsTab from '../components/institution/tabs/AnalyticsTab.jsx';

describe('Institution AnalyticsTab Redesigned UI', () => {
  const institution = {
    id: 15,
    name: 'SS Classes',
    code: 'SS C-2026',
  };

  const batches = [
    { id: 101, batch_name: 'NEET 2027 Morning', target_exam: 'NEET', student_count: 34 },
    { id: 102, batch_name: 'JEE 2027 Evening', target_exam: 'JEE', student_count: 26 },
  ];

  const analytics = {
    average_score: 64.2,
    last3_avg: 66.8,
    score_change: 4.5,
    highest_score: 94.0,
    total_students: 60,
    active_participating_students: 51,
    total_attempts: 142,
    participation_rate: 85,
    subject_performance: [
      { subject: 'Biology', accuracy_rate: 76.2, avg_score: 74.0, tests_count: 5 },
      { subject: 'Chemistry', accuracy_rate: 58.4, avg_score: 55.1, tests_count: 5 },
      { subject: 'Physics', accuracy_rate: 42.1, avg_score: 39.8, tests_count: 5 },
    ],
    chapter_performance: [
      { chapter: 'Rotational Motion', subject: 'Physics', attempted_count: 64, correct_count: 24, accuracy_rate: 37.5 },
      { chapter: 'Equilibrium', subject: 'Chemistry', attempted_count: 52, correct_count: 26, accuracy_rate: 50.0 },
    ],
    batch_performance: [
      {
        batch_id: 101,
        batch_name: 'NEET 2027 Morning',
        target_exam: 'NEET',
        total_students: 34,
        active_students: 30,
        avg_score: 71.2,
        score_change: 5.4,
        participation_rate: 88,
      },
      {
        batch_id: 102,
        batch_name: 'JEE 2027 Evening',
        target_exam: 'JEE',
        total_students: 26,
        active_students: 21,
        avg_score: 59.0,
        score_change: -2.5,
        participation_rate: 81,
      },
    ],
    paper_results: [
      {
        id: 701,
        title: 'Sunday Minor Test 5: Physics & Chemistry',
        batch_names: 'NEET 2027 Morning',
        expected_students: 34,
        submitted_count: 30,
        avg_score: 74.5,
        is_pdf_only: false,
      },
      {
        id: 702,
        title: 'Foundation Half-Yearly Revision PDF',
        batch_names: 'JEE 2027 Evening',
        expected_students: 26,
        submitted_count: 0,
        avg_score: null,
        is_pdf_only: true,
      },
    ],
  };

  const rankings = [
    {
      student_id: 1,
      institute_rank: 1,
      student_name: 'Aarav Arora',
      roll_number: 'SS-0101',
      batch_name: 'NEET 2027 Morning',
      score: '676',
      max_marks: '720',
      percentage: '93.9',
    },
  ];

  it('renders the prototype Institute performance sections in dark mode', () => {
    const html = renderToStaticMarkup(
      <AnalyticsTab
        institution={institution}
        analytics={analytics}
        rankings={rankings}
        batches={batches}
        availableTests={[{ id: 501, test_name: 'AIETS Mock #01' }]}
        instId={15}
        isDarkMode={true}
        onNavigatePath={vi.fn()}
      />
    );

    expect(html).toContain('Institute performance');
    expect(html).toContain('Subject, batch and chapter results across all streams.');
    expect(html).toContain('Average score, recent tests');
    expect(html).toContain('67%');
    expect(html).toContain('+4.5');
    expect(html).toContain('Top test score');
    expect(html).toContain('Test participation');
    expect(html).toContain('85%');
    expect(html).toContain('Subject accuracy, recent tests');
    expect(html).toContain('Biology');
    expect(html).toContain('76%');
    expect(html).toContain('Chapters to revisit');
    expect(html).toContain('Rotational Motion');
    expect(html).toContain('38%');
    expect(html).toContain('Batch comparison');
    expect(html).toContain('NEET 2027 Morning');
    expect(html).toContain('JEE 2027 Evening');
    expect(html).toContain('−2.5');
    expect(html).toContain('My Papers results');
    expect(html).toContain('Sunday Minor Test 5: Physics &amp; Chemistry');
    expect(html).toContain('PDF · Not an online test');
    expect(html).toContain('Top performing students');
    expect(html).toContain('Aarav Arora');
    expect(html).toContain('bg-[#111a33]');
  });

  it('renders clean Light Mode surfaces and graceful empty states when no attempt data exists', () => {
    const html = renderToStaticMarkup(
      <AnalyticsTab
        institution={institution}
        analytics={{}}
        rankings={[]}
        batches={[]}
        availableTests={[]}
        instId={15}
        isDarkMode={false}
      />
    );

    expect(html).toContain('Institute performance');
    expect(html).toContain('border-[#dfe4f1]');
    expect(html).toContain('No subject attempt data yet');
    expect(html).toContain('No chapter breakdown available yet');
    expect(html).toContain('No custom papers created yet');
    expect(html).not.toContain('bg-[#111a33]');
  });
});
