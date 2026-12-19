import { Router } from 'express';
import {
  getStats,
  getCandidates,
  createCandidate,
  updateCandidate,
  deleteCandidate,
  toggleBlockCandidate,
  sendCandidateCredentials,
  getReports,
  exportReports,
  getAttemptReport,
  resetAttempt,
  getAnalytics,
  getInstitutionAnalytics,
  getFeatureFlags,
  updateFeatureFlag,
} from '../controllers/adminController.js';
import {
  getInstitutions,
  createInstitution,
  updateInstitution,
  updateInstitutionPaymentStatus,
  updateInstitutionQuestionBankAccess,
  updateInstitutionRestriction,
  recoverInstitutionOwnerHandler,
  createSupportSession,
  expireSupportSessionHandler,
  getSupportSessionsAndAudit,
  readInstitutionViaSupportSession,
  deleteInstitution,
  getB2bEnquiries,
  updateB2bEnquiryStatus,
  deleteB2bEnquiry,
  getB2bEnquiryNotes,
  createB2bEnquiryNote,
  getTestPackages,
  getInstitutionPackages,
  assignInstitutionPackage,
  removeInstitutionPackage,
  createInstitutionInvoice,
  getInstitutionInvoices,
  assignStudentInstitution,
} from '../controllers/adminController.js';
import {
  getInstitutionOverallReport,
  getInstitutionRankingsReport,
  getBatchComparisonReport,
  getInstitutionTrendsReport,
  getImprovementAnalyticsReport,
  getInstitutionsComparisonReport,
} from '../controllers/institutionReportController.js';
import {
  listTests,
  createTest,
  getTestDetails,
  updateTest,
  deleteTest,
  togglePublishTest,
  assignTest,
  listAssignments,
  removeAssignment,
  uploadTestFile,
  replayExtractedQuestions,
  generateResults,
  setMissedTestOverride,
  getTestParticipation,
  notifyTestReminder,
  getTestExtractedQuestions,
  getTestSimulator,
  toggleTestLive,
  reclassifyTestQuestions,
  exportTestQuestionsPdf,
  exportTestOmrPdf,
} from '../controllers/testAdminController.js';
import {
  listEbooks,
  createEbook,
  deleteEbook,
  assignEbookToAudience,
  getEbookAssignments,
  deleteEbookAssignment,
} from '../controllers/ebookController.js';
import { listBatches, createBatch, deleteBatch } from '../controllers/batchController.js';
import {
  listCmsPages, upsertCmsPage, deleteCmsPage,
  listCoupons, createCoupon, toggleCoupon, toggleCouponPublic, deleteCoupon, notifyCouponStudents,
  listFaculty, createFaculty, deleteFaculty,
  adminListSubjects, createSubject, deleteSubject, createChapter, deleteChapter, listChapters, createTopic, deleteTopic,
  getSettings, updateSettings, broadcastNotification,
  getAdminLandingContent, updateAdminLandingContent,
} from '../controllers/platformController.js';
import { createInvite, listInvites, resendInvite, grantRetake } from '../controllers/inviteController.js';
import { listProctoringSessions } from '../controllers/proctoringRecordingController.js';
import {
  inviteSchema,
  adminCreateCandidateSchema,
  adminUpdateCandidateSchema,
  assignIncidentSchema,
  addIncidentNotesSchema,
  updateIncidentStatusSchema,
  resolveIncidentSchema,
} from '../validators/schemas.js';
import {
  listAdminIncidents,
  getAdminIncidentDetails,
  acknowledgeIncident,
  assignIncident,
  addInvestigationNotes,
  updateIncidentStatus,
  resolveIncident,
} from '../controllers/incidentController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { updateAdminCredentials } from '../controllers/authController.js';

const router = Router();

router.use(authenticate, authorize('admin'));

router.get('/stats', getStats);
router.get('/analytics', getAnalytics);
router.get('/analytics/institution', getInstitutionAnalytics);
router.get('/candidates', getCandidates);
router.post('/candidates', validate(adminCreateCandidateSchema), createCandidate);
router.put('/candidates/:id', validate(adminUpdateCandidateSchema), updateCandidate);
router.patch('/candidates/:id/block', toggleBlockCandidate);
router.delete('/candidates/:id', deleteCandidate);
router.post('/candidates/:id/send-credentials', sendCandidateCredentials);
router.get('/reports/export', exportReports);
router.get('/reports', getReports);
router.get('/attempts/:id', getAttemptReport);
router.post('/attempts/:id/reset', resetAttempt);
router.get('/proctoring/sessions', listProctoringSessions);
router.get('/invites', listInvites);
router.post('/invites', validate(inviteSchema), createInvite);
router.post('/invites/:id/resend', resendInvite);
router.post('/invites/:id/grant-retake', grantRetake);

// Test Management Endpoints
router.get('/tests', listTests);
router.post('/tests', createTest);
router.get('/tests/:id', getTestDetails);
router.put('/tests/:id', updateTest);
router.delete('/tests/:id', deleteTest);
router.patch('/tests/:id/publish', togglePublishTest);
router.get('/tests/:id/assignments', listAssignments);
router.post('/tests/:id/assignments', assignTest);
router.delete('/tests/:id/assignments/:assignmentId', removeAssignment);
router.post('/tests/:id/upload', uploadTestFile);
router.post('/tests/:id/reclassify', reclassifyTestQuestions);
router.post('/tests/:id/replay', replayExtractedQuestions);
router.get('/tests/:id/extracted-questions', getTestExtractedQuestions);
router.post('/tests/:id/generate-results', generateResults);
router.post('/tests/:id/missed-override', setMissedTestOverride);
router.get('/tests/:id/participation', getTestParticipation);
router.post('/tests/:id/notify', notifyTestReminder);
router.get('/tests/:id/simulator', getTestSimulator);
router.patch('/tests/:id/toggle-live', toggleTestLive);
router.get('/tests/:id/export-questions-pdf', exportTestQuestionsPdf);
router.get('/tests/:id/export-omr-pdf', exportTestOmrPdf);

// eBooks Endpoints
router.get('/ebooks', listEbooks);
router.post('/ebooks', createEbook);
router.delete('/ebooks/:id', deleteEbook);
router.get('/ebooks/:id/assignments', getEbookAssignments);
router.post('/ebooks/:id/assignments', assignEbookToAudience);
router.delete('/ebooks/assignments/:assignmentId', deleteEbookAssignment);

// Batches Endpoints
router.get('/batches', listBatches);
router.post('/batches', createBatch);
router.delete('/batches/:id', deleteBatch);

router.get('/cms', listCmsPages);
router.put('/cms', upsertCmsPage);
router.delete('/cms/:id', deleteCmsPage);
router.get('/settings', getSettings);
router.put('/settings', updateSettings);
router.put('/account/credentials', updateAdminCredentials);
router.get('/landing-content', getAdminLandingContent);
router.put('/landing-content', updateAdminLandingContent);
router.get('/coupons', listCoupons);
router.post('/coupons', createCoupon);
router.post('/coupons/:id/notify', notifyCouponStudents);
router.patch('/coupons/:id/toggle', toggleCoupon);
router.patch('/coupons/:id/toggle-public', toggleCouponPublic);
router.delete('/coupons/:id', deleteCoupon);
router.get('/faculty', listFaculty);
router.post('/faculty', createFaculty);
router.delete('/faculty/:id', deleteFaculty);
router.get('/subjects', adminListSubjects);
router.post('/subjects', createSubject);
router.delete('/subjects/:id', deleteSubject);
router.get('/subjects/:subjectId/chapters', listChapters);
router.post('/chapters', createChapter);
router.delete('/chapters/:id', deleteChapter);
router.post('/topics', createTopic);
router.delete('/topics/:id', deleteTopic);
router.post('/notifications/broadcast', broadcastNotification);

import {
  listAdminForumTopics,
  getAdminForumTopic,
  lockAdminForumTopic,
  deleteAdminForumTopic,
  deleteAdminForumReply,
} from '../controllers/adminController.js';

router.get('/feature-flags', getFeatureFlags);
router.put('/feature-flags/:flag_name', updateFeatureFlag);

router.get('/institutions', getInstitutions);
router.post('/institutions', createInstitution);
router.put('/institutions/:id', updateInstitution);
router.patch('/institutions/:id/payment-status', updateInstitutionPaymentStatus);
router.patch('/institutions/:id/question-bank-access', updateInstitutionQuestionBankAccess);
router.patch('/institutions/:id/restriction', updateInstitutionRestriction);
router.post('/institutions/:id/recover-owner', recoverInstitutionOwnerHandler);
router.get('/support-sessions', getSupportSessionsAndAudit);
router.post('/support-sessions', createSupportSession);
router.post('/support-sessions/:sessionId/expire', expireSupportSessionHandler);
router.get('/support-sessions/:sessionId/institution-read', readInstitutionViaSupportSession);
router.delete('/institutions/:id', deleteInstitution);

router.get('/b2b-enquiries', getB2bEnquiries);
router.patch('/b2b-enquiries/:id/status', updateB2bEnquiryStatus);
router.delete('/b2b-enquiries/:id', deleteB2bEnquiry);
router.get('/b2b-enquiries/:id/notes', getB2bEnquiryNotes);
router.post('/b2b-enquiries/:id/notes', createB2bEnquiryNote);

router.get('/packages', getTestPackages);
router.get('/institutions/:id/packages', getInstitutionPackages);
router.post('/institutions/:id/packages', assignInstitutionPackage);
router.delete('/institutions/:id/packages/:packageId', removeInstitutionPackage);

router.post('/institutions/:id/invoices', createInstitutionInvoice);
router.get('/institutions/:id/invoices', getInstitutionInvoices);

router.patch('/candidates/:id/institution', assignStudentInstitution);

// Admin School Reports & Multi-School Comparison Endpoints
router.get('/schools/reports/compare', getInstitutionsComparisonReport);
router.get('/schools/:id/reports/overall', getInstitutionOverallReport);
router.get('/schools/:id/reports/overview', getInstitutionOverallReport);
router.get('/schools/:id/reports/rankings', getInstitutionRankingsReport);
router.get('/schools/:id/reports/batch-comparison', getBatchComparisonReport);
router.get('/schools/:id/reports/trends', getInstitutionTrendsReport);
router.get('/schools/:id/reports/improvement', getImprovementAnalyticsReport);

// Admin Discussion Hub & Moderation Endpoints
router.get('/forum', listAdminForumTopics);
router.get('/forum/:id', getAdminForumTopic);
router.patch('/forum/:id/lock', lockAdminForumTopic);
router.delete('/forum/:id', deleteAdminForumTopic);
router.delete('/forum/replies/:replyId', deleteAdminForumReply);

import {
  listAdminStudentEnquiries,
  getAdminStudentEnquiryDetail,
  updateAdminStudentEnquiry,
  deleteAdminStudentEnquiry,
} from '../controllers/studentEnquiryController.js';

// Admin Dynamic Admission Form Builder & Submissions Endpoints
import {
  getAdminAdmissionFormConfig,
  updateAdminAdmissionFormConfig,
  resetAdminAdmissionFormConfig,
  listAdminAdmissions,
  getAdminAdmissionDetail,
  updateAdminAdmissionStatus,
  deleteAdminAdmission,
} from '../controllers/admissionController.js';

// Admin Student Enquiries Endpoints
router.get('/enquiries', listAdminStudentEnquiries);
router.get('/enquiries/:id', getAdminStudentEnquiryDetail);
router.patch('/enquiries/:id', updateAdminStudentEnquiry);
router.delete('/enquiries/:id', deleteAdminStudentEnquiry);

router.get('/admission-form', getAdminAdmissionFormConfig);
router.put('/admission-form', updateAdminAdmissionFormConfig);
router.post('/admission-form/reset', resetAdminAdmissionFormConfig);

router.get('/admissions', listAdminAdmissions);
router.get('/admissions/:id', getAdminAdmissionDetail);
router.patch('/admissions/:id/status', updateAdminAdmissionStatus);
router.delete('/admissions/:id', deleteAdminAdmission);

// Live Technical Incident Management Endpoints (Platform Admin)
router.get('/incidents', listAdminIncidents);
router.get('/incidents/:id', getAdminIncidentDetails);
router.post('/incidents/:id/acknowledge', acknowledgeIncident);
router.patch('/incidents/:id/assign', validate(assignIncidentSchema), assignIncident);
router.post('/incidents/:id/notes', validate(addIncidentNotesSchema), addInvestigationNotes);
router.patch('/incidents/:id/status', validate(updateIncidentStatusSchema), updateIncidentStatus);
router.post('/incidents/:id/resolve', validate(resolveIncidentSchema), resolveIncident);

export default router;
