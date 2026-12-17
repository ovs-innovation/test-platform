import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '../context/ToastContext.jsx';
import NtaPyqLibrary from '../pages/candidate/NtaPyqLibrary.jsx';
import AdminNtaPyq from '../pages/admin/AdminNtaPyq.jsx';

vi.mock('../lib/services.js', async () => {
  const actual = await vi.importActual('../lib/services.js');
  return {
    ...actual,
    pyqService: {
      listPapers: vi.fn(async () => ({ papers: [] })),
      listQuestions: vi.fn(async () => ({ questions: [] })),
      getCatalog: vi.fn(async () => ({ subjects: [], chapters: [], topics: [] })),
      getAnalytics: vi.fn(async () => ({ subjects: [], chapters: [], weak_chapters: [] })),
      getPaperPdfUrl: (id) => `/api/pyq/papers/${id}/pdf`,
    },
  };
});

describe('NTA PYQ Admin & Student UI', () => {
  it('renders dedicated AdminNtaPyq page with separate NEET and JEE Main tabs', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ToastProvider>
          <AdminNtaPyq />
        </ToastProvider>
      </MemoryRouter>
    );

    expect(html).toContain('NTA PYQ Library');
    expect(html).toContain('NEET (UG) PYQ');
    expect(html).toContain('JEE Main PYQ');
    expect(html).toContain('Import NEET PYQ PDF');
  });

  it('renders Student NtaPyqLibrary with NEET/JEE tabs, practice launcher, and analytics', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ToastProvider>
          <NtaPyqLibrary />
        </ToastProvider>
      </MemoryRouter>
    );

    expect(html).toContain('NTA Previous Year Questions (PYQ)');
    expect(html).toContain('NEET (UG) PYQ');
    expect(html).toContain('JEE Main PYQ');
    expect(html).toContain('Subject-Wise &amp; Chapter-Wise PYQ Practice');
    expect(html).toContain('Start Practice CBT');
    expect(html).toContain('PYQ Performance &amp; Weak Chapters');
  });
});
