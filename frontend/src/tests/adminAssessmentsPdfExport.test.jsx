import { describe, it, expect, vi, beforeEach } from 'vitest';
import { adminService } from '../lib/services.js';
import api from '../lib/api.js';
import fs from 'node:fs';
import path from 'node:path';

describe('Admin Panel Test Question Paper & OMR PDF Export Integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('adminService exposes exportTestQuestionsPdf and exportTestOmrPdf calling expected endpoints', async () => {
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
      data: new Blob(['%PDF-1.4 mock'], { type: 'application/pdf' }),
      headers: { 'content-disposition': 'attachment; filename="mock_questions.pdf"' },
    });

    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    const origDocument = globalThis.document;
    const clickSpy = vi.fn();
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();
    globalThis.document = {
      createElement: vi.fn(() => ({
        href: '',
        download: '',
        click: clickSpy,
      })),
    };

    try {
      await adminService.exportTestQuestionsPdf(42, { format: 'neet' });
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/tests/42/export-questions-pdf?format=neet',
        { responseType: 'blob' }
      );

      await adminService.exportTestOmrPdf(42, { format: 'jee' });
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/tests/42/export-omr-pdf?format=jee&solutions=false',
        { responseType: 'blob' }
      );
      expect(clickSpy).toHaveBeenCalledTimes(2);
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
      globalThis.document = origDocument;
    }
  });

  it('Assessments.jsx and AssessmentEditor.jsx wire Question PDF and JEE/NEET OMR Answer PDF download controls without solutions checkbox', () => {
    const assessmentsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/admin/Assessments.jsx'),
      'utf8'
    );
    const editorSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/admin/AssessmentEditor.jsx'),
      'utf8'
    );

    expect(assessmentsSrc).toContain('handleOpenDownloadModal');
    expect(assessmentsSrc).toContain('exportTestQuestionsPdf');
    expect(assessmentsSrc).toContain('exportTestOmrPdf');
    expect(assessmentsSrc).toContain('Questions PDF');
    expect(assessmentsSrc).toContain('OMR Answers PDF');
    expect(assessmentsSrc).not.toContain('Include detailed answer key');

    expect(editorSrc).toContain('handleExportQuestionsPdf');
    expect(editorSrc).toContain('handleExportOmrPdf');
    expect(editorSrc).toContain('Questions PDF');
    expect(editorSrc).toContain('OMR Answers PDF');
    expect(editorSrc).toContain('NEET OMR');
    expect(editorSrc).toContain('JEE OMR');
  });
});
