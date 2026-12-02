import { Router } from 'express';
import {
  listCategories,
  listBankQuestions,
  importToAssessment,
  createBankQuestion,
  updateBankQuestion,
  getBankQuestionAuditHistory,
  deleteBankQuestion,
  deleteAllBankQuestions,
  exportBankQuestions,
  bulkUploadBankQuestions,
  bulkImportToAssessment,
  uploadPdfToQuestionBank,
  toggleBankQuestionStatus,
} from '../controllers/questionBankController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { bulkUploadSchema, bankBulkImportSchema } from '../validators/schemas.js';

import { questionBankPdfUpload } from '../middleware/pdfUpload.js';

const router = Router();

// Read-only category & question listing accessible to authenticated users (admin, candidate, faculty)
router.get('/categories', authenticate, listCategories);
router.get('/', authenticate, listBankQuestions);
router.get('/export', authenticate, authorize('admin'), exportBankQuestions);

// All question bank management & mutation routes strictly require admin
router.use(authenticate, authorize('admin'));

router.post('/upload-pdf', questionBankPdfUpload, uploadPdfToQuestionBank);
router.post('/bulk', validate(bulkUploadSchema), bulkUploadBankQuestions);
router.post('/bulk-import/:assessmentId', validate(bankBulkImportSchema), bulkImportToAssessment);
router.post('/', createBankQuestion);
router.get('/:id/audit', getBankQuestionAuditHistory);
router.patch('/:id/status', toggleBankQuestionStatus);
router.put('/:id', updateBankQuestion);
router.delete('/all', deleteAllBankQuestions);
router.delete('/:id', deleteBankQuestion);
router.post('/:id/import/:assessmentId', importToAssessment);

export default router;
