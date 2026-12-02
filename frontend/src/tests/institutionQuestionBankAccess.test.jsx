import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 1, role: 'institution_admin' }, logout: vi.fn() }),
}));

vi.mock('../context/ToastContext.jsx', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}));

vi.mock('../lib/services.js', () => ({
  institutionDashboardService: {
    questionBankMeta: vi.fn().mockResolvedValue({ categories: [], chapters: [] }),
    questionBankQuestions: vi.fn().mockResolvedValue({ questions: [], total: 0, totalPages: 1 }),
  },
}));

import InstitutionPortalLayout from '../components/institution/InstitutionPortalLayout.jsx';
import QuestionBankTestBuilder from '../components/institution/QuestionBankTestBuilder.jsx';
import MathRenderer from '../components/common/MathRenderer.jsx';

describe('Institution Question Bank Access UI', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    });
  });

  it('hides Question Bank sidebar link when admin has not granted access', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/institution/dashboard']}>
        <InstitutionPortalLayout
          institutionData={{ id: 5, name: 'ABC Institute', question_bank_access: false }}
        >
          <div>Child</div>
        </InstitutionPortalLayout>
      </MemoryRouter>
    );

    expect(html).not.toContain('/institution/question-bank');
  });

  it('shows Question Bank sidebar link when admin grants access', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/institution/dashboard']}>
        <InstitutionPortalLayout
          institutionData={{ id: 5, name: 'ABC Institute', question_bank_access: true, question_bank_exams: ['NEET'] }}
        >
          <div>Child</div>
        </InstitutionPortalLayout>
      </MemoryRouter>
    );

    expect(html).toContain('/institution/question-bank');
    expect(html).toContain('Question Bank');
  });

  it('renders locked notice in QuestionBankTestBuilder when access is disabled and builder when enabled', () => {
    const lockedHtml = renderToStaticMarkup(
      <MemoryRouter>
        <QuestionBankTestBuilder
          instId={5}
          institution={{ id: 5, name: 'ABC Institute', question_bank_access: false }}
          batches={[]}
          students={[]}
        />
      </MemoryRouter>
    );
    expect(lockedHtml).toContain('Question Bank Access Not Enabled');

    const unlockedHtml = renderToStaticMarkup(
      <MemoryRouter>
        <QuestionBankTestBuilder
          instId={5}
          institution={{ id: 5, name: 'ABC Institute', question_bank_access: true, question_bank_exams: ['NEET'] }}
          batches={[{ id: 1, batch_name: 'NEET Alpha' }]}
          students={[]}
        />
      </MemoryRouter>
    );
    expect(unlockedHtml).toContain('Master Question Bank Unlocked');
    expect(unlockedHtml).toContain('Create Test from Master Question Bank');
    expect(unlockedHtml).toContain('NEET Alpha');

    // Verify MathRenderer renders with `text` prop (regression guard against wrong prop name hiding question text)
    const mathHtml = renderToStaticMarkup(<MathRenderer text="Find value of x^2 when A=2" />);
    expect(mathHtml).toContain('Find value of x^2 when A=2');
  });
});
