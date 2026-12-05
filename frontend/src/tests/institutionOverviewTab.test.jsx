import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import OverviewTab from '../components/institution/tabs/OverviewTab.jsx';

describe('Institution OverviewTab Redesigned UI', () => {
  it('renders greeting, 4 KPI cards, enrolment chart, Needs follow-up, Batches at a glance, and Upcoming tests', () => {
    const institution = {
      id: 12,
      name: 'SS Classes',
      code: 'SS C-2026',
      contact_person: 'Sumit Sir',
      total_licenses: 140,
      package_name: 'AIETS NEET Series',
      valid_until: '2027-03-31',
    };

    const now = new Date();
    const students = [
      {
        id: 1,
        name: 'Aarav Arora',
        batch_name: 'NEET 2027 Morning',
        tests_completed: 5,
        average_score: 74,
        created_at: new Date(now.getFullYear(), Math.max(0, now.getMonth() - 1), 10).toISOString(),
      },
      {
        id: 2,
        name: 'Ishita Bhatia',
        batch_name: 'NEET 2027 Morning',
        tests_completed: 2,
        average_score: 36,
        created_at: now.toISOString(),
      },
    ];

    const batches = [
      {
        id: 101,
        batch_name: 'NEET 2027 Morning',
        target_exam: 'NEET',
        max_capacity: 40,
        student_count: 2,
        average_score: 55,
      },
    ];

    const analytics = {
      total_attempts: 7,
      last3_avg: 61.4,
      score_change: 4.2,
      participation_rate: 100,
      batch_performance: [
        {
          batch_id: 101,
          avg_score: 55,
          score_change: 3.1,
          improving_count: 1,
          followup_count: 1,
        },
      ],
      followup_students: [
        {
          student_id: 2,
          name: 'Ishita Bhatia',
          batch_name: 'NEET 2027 Morning',
          reason_label: 'Falling behind',
          reason_detail: 'Down 12.0 pts over recent tests',
        },
      ],
    };

    const availableTests = [
      {
        id: 501,
        test_name: 'NEET Full Mock 4',
        test_type: 'NEET Full Mock',
        package_name: 'AIETS NEET Series',
        duration_minutes: 180,
        test_date: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3).toISOString(),
      },
    ];

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/institution/dashboard']}>
        <OverviewTab
          institution={institution}
          students={students}
          batches={batches}
          analytics={analytics}
          availableTests={availableTests}
          onOpenAddStudent={vi.fn()}
          onOpenUploadCsv={vi.fn()}
          isDarkMode={true}
        />
      </MemoryRouter>
    );

    expect(html).toContain('Sumit Sir');
    expect(html).toContain('SS Classes');
    expect(html).toContain('Add student');
    expect(html).toContain('Send reminder');
    expect(html).toContain('Enrolled students');
    expect(html).toContain('Licence seats');
    expect(html).toContain('Average score, recent tests');
    expect(html).toContain('Test participation');
    expect(html).toContain('Monthly enrolment growth chart');
    expect(html).toContain('Needs follow-up');
    expect(html).toContain('Ishita Bhatia');
    expect(html).toContain('Falling behind');
    expect(html).toContain('Batches at a glance');
    expect(html).toContain('NEET 2027 Morning');
    expect(html).toContain('Upcoming tests');
    expect(html).toContain('NEET Full Mock 4');
    expect(html).toContain('Manage test assignments');
    expect(html).not.toContain('Pending data verification');
    expect(html).not.toContain('Redesign prototype');
  });

  it('handles empty rosters, empty batches, and no scheduled tests gracefully', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/institution/dashboard']}>
        <OverviewTab
          institution={{ id: 1, name: 'SS Classes', total_licenses: 50 }}
          students={[]}
          batches={[]}
          analytics={{}}
          availableTests={[]}
          isDarkMode={false}
        />
      </MemoryRouter>
    );

    expect(html).toContain('SS Classes');
    expect(html).toContain('All enrolled students look on track');
    expect(html).toContain('No active batches configured yet');
    expect(html).toContain('No tests scheduled ahead');
  });
});
