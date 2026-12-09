import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../context/ToastContext.jsx', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}));

vi.mock('../lib/services.js', () => ({
  institutionDashboardService: {
    customTests: vi.fn().mockResolvedValue({ tests: [] }),
    deleteCustomTest: vi.fn().mockResolvedValue({}),
  },
}));

// Override default tab check by inspecting rendered source with assigned vs unassigned series
import TestSeriesTab from '../components/institution/tabs/TestSeriesTab.jsx';

describe('Institution TestSeriesTab', () => {
  it('excludes unassigned Full Test Series Catalog items and reports only assigned packages count', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/institution/test-series?tab=assigned']}>
        <TestSeriesTab
          institution={{ id: 12, name: 'Vedantu Coaching', question_bank_access: true }}
          availableSeries={[
            { id: 1, title: 'JEE FREE TEST', exam_type: 'JEE', is_assigned: true, total_tests_count: 3 },
            { id: 2, title: 'PHYSICS TEST', exam_type: 'FOUNDATION', is_assigned: false, total_tests_count: 1 },
            { id: 3, title: 'AIETS Foundation Class 6 Test Series', exam_type: 'FOUNDATION', is_assigned: false, total_tests_count: 1 },
          ]}
          availableTests={[]}
          batches={[]}
          students={[]}
        />
      </MemoryRouter>
    );

    expect(html).toContain('Assigned Test Series');
    expect(html).toContain('1 Assigned');
    expect(html).not.toContain('Full Test Series Catalog');
    expect(html).not.toContain('Not Assigned');
  });

  it('renders Take Back button and active assignment chips when active_assignments and onUnassignTest are provided', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/institution/test-series?tab=assigned']}>
        <TestSeriesTab
          institution={{ id: 12, name: 'Vedantu Coaching', question_bank_access: true }}
          availableSeries={[
            {
              id: 1,
              series_id: 22,
              title: 'JEE FREE TEST',
              exam_type: 'JEE',
              is_assigned: true,
              total_tests_count: 3,
              active_assignments: [
                {
                  assignment_id: 10,
                  test_series_id: 22,
                  assigned_to_type: 'batch',
                  assigned_to_id: 5,
                  target_name: 'NEET 2028 Batch',
                },
                {
                  assignment_id: 11,
                  test_series_id: 22,
                  assigned_to_type: 'institution',
                  assigned_to_id: null,
                  target_name: null,
                },
              ],
            },
          ]}
          availableTests={[]}
          batches={[{ id: 5, batch_name: 'NEET 2028 Batch' }]}
          students={[]}
          onUnassignTest={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(html).toContain('Take Back');
    expect(html).toContain('NEET 2028 Batch');
    expect(html).toContain('School-wide');
  });
});
