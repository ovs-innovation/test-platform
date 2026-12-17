import { Router } from 'express';
import multer from 'multer';
import { authenticate, authorize } from '../middleware/auth.js';
import {
  getPyqCurriculumCatalog,
  uploadPyqPaperImport,
  listPyqImportBatches,
  getPyqBatchDetail,
  retryPyqBatch,
  updatePyqExtractedItem,
  approvePyqBatch,
  rollbackPyqBatchHandler,
  publishPyqPaper,
  listPyqPapers,
  listExtractedPyqQuestions,
  streamPyqPaperPdf,
  startPyqFullPaper,
  startPyqPractice,
  getPyqAnalytics,
} from '../controllers/pyqController.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 },
});

router.use(authenticate);

// Shared catalog & student/institution read/practice routes
router.get('/catalog', getPyqCurriculumCatalog);
router.get('/papers', listPyqPapers);
router.get('/questions', listExtractedPyqQuestions);
router.get('/papers/:paperId/pdf', streamPyqPaperPdf);
router.post('/papers/:paperId/start', authorize('candidate', 'admin', 'institution_admin'), startPyqFullPaper);
router.post('/practice/start', authorize('candidate', 'admin', 'institution_admin'), startPyqPractice);
router.get('/analytics', authorize('candidate', 'admin', 'institution_admin'), getPyqAnalytics);

// Admin & Institution Admin PYQ import, classification review, approval, publish, rollback
router.post(
  '/admin/import',
  authorize('admin', 'institution_admin'),
  upload.fields([
    { name: 'pdf', maxCount: 1 },
    { name: 'answer_key', maxCount: 1 },
  ]),
  uploadPyqPaperImport
);
router.get('/admin/batches', authorize('admin', 'institution_admin'), listPyqImportBatches);
router.get('/admin/batches/:batchId', authorize('admin', 'institution_admin'), getPyqBatchDetail);
router.post('/admin/batches/:batchId/retry', authorize('admin', 'institution_admin'), retryPyqBatch);
router.patch('/admin/items/:itemId', authorize('admin', 'institution_admin'), updatePyqExtractedItem);
router.post('/admin/batches/:batchId/approve', authorize('admin', 'institution_admin'), approvePyqBatch);
router.post('/admin/batches/:batchId/rollback', authorize('admin', 'institution_admin'), rollbackPyqBatchHandler);
router.patch('/admin/papers/:paperId/publish', authorize('admin', 'institution_admin'), publishPyqPaper);

export default router;
