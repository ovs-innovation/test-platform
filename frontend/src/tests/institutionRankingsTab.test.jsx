import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import RankingsTab from '../components/institution/tabs/RankingsTab.jsx';

describe('Institution RankingsTab Display', () => {
  it('renders aggregated overall student ranks with percentage and tests attempted count', () => {
    const rankings = [
      {
        student_id: 1,
        student_name: 'Anshika Singh',
        roll_number: 'SS-03',
        batch_name: 'NEET REPEATER BATCH',
        institute_rank: 1,
        all_india_rank: 1,
        score: '228.00',
        max_marks: '400.00',
        percentage: '57.00',
        percentile: '100.00',
        tests_attempted: 2,
      },
      {
        student_id: 2,
        student_name: 'Navya sharma',
        roll_number: 'SS-02',
        batch_name: 'NEET REPEATER BATCH',
        institute_rank: 2,
        all_india_rank: 2,
        score: '184.00',
        max_marks: '400.00',
        percentage: '46.00',
        percentile: '0.00',
        tests_attempted: 2,
      },
    ];

    const html = renderToStaticMarkup(
      <RankingsTab
        institution={{ id: 44, name: 'SS Classes', code: 'SS C-2026' }}
        rankings={rankings}
        batches={[{ id: 1, batch_name: 'NEET REPEATER BATCH' }]}
        availableTests={[{ id: 101, test_name: 'PHYSICS - Semiconductor' }]}
        instId={44}
        isDarkMode={true}
      />
    );

    expect(html).toContain('Anshika Singh');
    expect(html).toContain('Navya sharma');
    expect(html).toContain('228.00 / 400.00');
    expect(html).toContain('57.00% · 2 tests');
    expect(html).toContain('All Tests &amp; Assessments');
  });
});
