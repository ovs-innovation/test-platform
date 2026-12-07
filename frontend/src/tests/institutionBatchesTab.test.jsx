import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import BatchesTab from '../components/institution/tabs/BatchesTab.jsx';
import BatchDetailTab from '../components/institution/tabs/BatchDetailTab.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

describe('Institution BatchesTab & BatchDetailTab Redesigned UI', () => {
  it('renders BatchesTab cards with stream tags, averages, deltas, seats, improving, and follow-up rows', () => {
    const batches = [
      {
        id: 8,
        batch_name: 'NEET 2027 Morning',
        target_exam: 'NEET',
        class_level: 'Class 12',
        faculty_name: 'Faculty A (Biology)',
        max_capacity: 40,
        student_count: 34,
        academic_year: '2026-2027',
      },
      {
        id: 9,
        batch_name: 'JEE 2027 Evening',
        target_exam: 'JEE',
        class_level: 'Class 12',
        faculty_name: 'Faculty C (Physics)',
        max_capacity: 30,
        student_count: 25,
        academic_year: '2026-2027',
      },
    ];

    const analytics = {
      batch_performance: [
        { batch_id: 8, avg_score: 68.4, score_change: 4.2, improving_count: 7, followup_count: 3 },
        { batch_id: 9, avg_score: 54.0, score_change: -3.1, improving_count: 2, followup_count: 5 },
      ],
    };

    const html = renderToStaticMarkup(
      <MemoryRouter>
        <BatchesTab
          batches={batches}
          students={Array.from({ length: 59 }, (_, i) => ({ id: i + 1 }))}
          analytics={analytics}
          onCreateBatch={vi.fn()}
          onUpdateBatch={vi.fn()}
          onArchiveBatch={vi.fn()}
          isDarkMode={true}
        />
      </MemoryRouter>
    );

    expect(html).toContain('Batches');
    expect(html).toContain('Create batch');
    expect(html).toContain('NEET 2027 Morning');
    expect(html).toContain('JEE 2027 Evening');
    expect(html).toContain('68%');
    expect(html).toContain('+4.2');
    expect(html).toContain('34 / 40 seats');
    expect(html).toContain('Need follow-up');
    expect(html).toContain('54%');
    expect(html).toContain('−3.1');
    expect(html).toContain('bg-[#111a33]');
  });

  it('renders BatchesTab cleanly in Light Mode and shows empty state when no batches exist', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <BatchesTab batches={[]} students={[]} isDarkMode={false} />
      </MemoryRouter>
    );

    expect(html).toContain('No batches created yet');
    expect(html).toContain('border-[#dfe4f1]');
    expect(html).not.toContain('bg-[#111a33]');
  });

  it('renders BatchDetailTab shell in calm SS Classes layout with KPI cards and tabs', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <MemoryRouter initialEntries={['/institution/batches/101']}>
          <Routes>
            <Route
              path="/institution/batches/:batchId"
              element={
                <BatchDetailTab
                  institution={{ id: 1, code: 'DRON-2026', name: 'Drona Acadmy' }}
                  instId={1}
                  masterStudents={[
                    {
                      id: 1,
                      name: 'Reyansh Pandey',
                      roll_number: '7',
                      batch_id: 101,
                      target_exam: 'NEET',
                      email: 'reyansh@example.com',
                    },
                  ]}
                  allAvailableTests={[]}
                  isDarkMode={true}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    );

    expect(html).toContain('Back to Batches');
    expect(html).toContain('Edit batch');
    expect(html).toContain('Add students');
    expect(html).toContain('Assign test');
    expect(html).toContain('Batch average');
    expect(html).toContain('Improving');
    expect(html).toContain('Need follow-up');
    expect(html).toContain('Test participation');
    expect(html).toContain('Students');
    expect(html).toContain('Assigned Test Series');
    expect(html).toContain('Performance');
  });
});
