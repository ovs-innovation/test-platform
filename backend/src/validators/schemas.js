import { z } from 'zod';

const validateEmailOrIdFn = (val) => {
  if (!val) return false;
  const clean = val.trim();
  if (/^[+\-._@=/\\*!#$%^&*()<>?:;"'{}|[\]~`]/.test(clean)) return false;
  if (/^[+\-._@=/\\*!#$%^&*()<>?:;"'{}|[\]~`\s]+$/.test(clean)) return false;
  if (/[=<>"'`;:(){}[\]\\/\^$*?!]/.test(clean)) return false;
  if (clean.includes('@')) {
    return /^[a-zA-Z0-9][a-zA-Z0-9._%+-]*@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(clean);
  }
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(clean) && clean.length >= 2;
};

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().refine(validateEmailOrIdFn, {
    message: 'A valid email address or Center ID is required without leading or isolated signs',
  }),
  password: z.string().min(1, 'Password is required'),
});

export const institutionLoginSchema = z.object({
  identifier: z.string().trim().toLowerCase().optional().or(z.literal('')),
  email: z.string().trim().toLowerCase().optional().or(z.literal('')),
  code: z.string().trim().toLowerCase().optional().or(z.literal('')),
  schoolId: z.string().trim().toLowerCase().optional().or(z.literal('')),
  institutionId: z.string().trim().toLowerCase().optional().or(z.literal('')),
  password: z.string().min(1, 'Password is required'),
}).refine((data) => {
  const idVal = data.identifier || data.email || data.code || data.schoolId || data.institutionId;
  return validateEmailOrIdFn(idVal);
}, { message: 'A valid Institution ID or registered email is required without leading or isolated signs' });

export const studentLoginSchema = z.object({
  email: z.string().trim().toLowerCase().optional().or(z.literal('')),
  password: z.string().optional().or(z.literal('')),
  studentId: z.string().trim().optional().or(z.literal('')),
  identifier: z.string().trim().optional().or(z.literal('')),
  roll_number: z.string().trim().optional().or(z.literal('')),
  otp: z.string().trim().optional().or(z.literal('')),
  mobile: z.string().trim().optional().or(z.literal('')),
  phone: z.string().trim().optional().or(z.literal('')),
  instituteCode: z.string().trim().optional().or(z.literal('')),
  enrollmentId: z.string().trim().optional().or(z.literal('')),
}).refine(
  (data) => {
    const hasStudentId = Boolean((data.studentId && data.studentId.trim()) || (data.identifier && data.identifier.trim()) || (data.roll_number && data.roll_number.trim()));
    const hasEmail = Boolean(data.email && data.email.trim());
    const hasMobile = Boolean(data.mobile || data.phone);
    const hasInst = Boolean(data.instituteCode || data.enrollmentId);
    return hasStudentId || hasEmail || hasMobile || hasInst;
  },
  { message: 'Please provide Student ID, Email, Mobile, or Institute Code & Enrollment ID.' }
);

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  email: z.string().trim().toLowerCase().email('A valid email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters').optional().or(z.literal('')),
  phone: z.string().trim().min(10, 'Mobile number must be at least 10 digits').max(15),
  class: z.string().trim().min(1, 'Class is required'),
  target_exam: z.enum(['JEE', 'NEET'], { required_error: 'Target exam must be JEE or NEET' }),
  otp: z.string().length(6, 'OTP must be 6 digits').optional().or(z.literal('')),
});

export const otpSendSignupSchema = z.object({
  email: z.string().trim().toLowerCase().email('A valid email is required'),
  phone: z.string().trim().min(10, 'Mobile number must be at least 10 digits').max(15).optional().or(z.literal('')),
  channel: z.string().trim().toLowerCase().optional(),
});

export const adminCreateCandidateSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  email: z.string().trim().toLowerCase().email('A valid email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters').optional().or(z.literal('')),
  phone: z
    .string()
    .trim()
    .refine((val) => !val || (val.length >= 10 && val.length <= 15), {
      message: 'Mobile number must be between 10 and 15 digits',
    })
    .optional()
    .nullable()
    .or(z.literal('')),
  class: z.string().trim().optional().nullable().or(z.literal('')),
  target_exam: z.string().trim().max(60).optional().nullable().or(z.literal('')),
  institution_id: z.any().optional().nullable(),
  student_id: z.string().trim().max(50).optional().nullable().or(z.literal('')),
  roll_number: z.string().trim().max(50).optional().nullable().or(z.literal('')),
  send_credentials: z.boolean().optional(),
});

export const adminUpdateCandidateSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120).optional(),
  email: z.string().trim().toLowerCase().email('A valid email is required').optional(),
  password: z.string().min(6, 'Password must be at least 6 characters').optional().or(z.literal('')),
  phone: z
    .string()
    .trim()
    .refine((val) => !val || (val.length >= 10 && val.length <= 15), {
      message: 'Mobile number must be between 10 and 15 digits',
    })
    .optional()
    .nullable()
    .or(z.literal('')),
  class: z.string().trim().optional().nullable().or(z.literal('')),
  target_exam: z.string().trim().max(60).optional().nullable().or(z.literal('')),
  institution_id: z.any().optional().nullable(),
  student_id: z.string().trim().max(50).optional().nullable().or(z.literal('')),
  roll_number: z.string().trim().max(50).optional().nullable().or(z.literal('')),
  send_credentials: z.boolean().optional(),
});

export const testSeriesSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().max(5000).optional().default(''),
  price: z.number().min(0).default(0),
  validity_days: z.coerce.number().int().min(0).max(7300).optional().default(365),
  exam_type: z.string().max(60).default('General'),
  test_count: z.number().int().min(0).default(0),
  is_featured: z.boolean().optional().default(false),
  is_active: z.boolean().optional().default(true),
  is_free: z.boolean().optional().default(false),
  display_order: z.number().int().min(0).optional().default(0),
  image_url: z.string().max(2000).optional().default(''),
  brochure_url: z.string().max(2000).optional().nullable().or(z.literal('')),
  planned_tests: z.number().int().min(0).optional().nullable(),
  target_class: z.string().max(60).optional().nullable(),
  program_type: z.string().max(60).optional().nullable(),
  target_year: z.string().max(20).optional().nullable(),
  duration_months: z.coerce.number().int().min(0).max(120).optional().nullable(),
  duration_text: z.string().max(255).optional().nullable(),
  tags: z.any().optional(),
});

export const testSeriesUpdateSchema = testSeriesSchema.partial();

export const linkTestSchema = z.object({
  test_id: z.coerce.number().int().positive('Valid test ID is required'),
});

export const parsePdfSchema = z.object({
  pdf_base64: z.string().min(100, 'PDF data is required'),
});

export const importPdfTestSeriesSchema = z.object({
  pdf_base64: z.string().min(100, 'PDF data is required'),
  title: z.string().trim().min(3).max(200),
  description: z.string().max(5000).optional().default(''),
  price: z.number().min(0).default(0),
  validity_days: z.coerce.number().int().min(0).max(7300).optional().default(365),
  exam_type: z.string().max(60).default('General'),
  duration_minutes: z.number().int().min(5).max(600).default(180),
  is_featured: z.boolean().optional().default(false),
  image_url: z.string().max(2000).optional().default(''),
  publish: z.boolean().optional().default(true),
  assessment_label: z.string().max(120).optional().default('Mock 1'),
});

export const enrollSchema = z.object({
  test_series_id: z.number().int().positive(),
  coupon_code: z.string().trim().optional().nullable(),
});

export const assignTestSeriesSchema = z.object({
  assigned_to_type: z.enum(['student', 'individual', 'batch', 'institution', 'all']),
  assigned_to_id: z.coerce.number().int().positive().nullable().optional(),
  validity_days: z.coerce.number().int().min(1).max(7300).optional().nullable(),
  notes: z.string().max(1000).optional().nullable(),
  notify: z.boolean().optional().default(true),
}).refine((data) => {
  if (data.assigned_to_type !== 'all' && !data.assigned_to_id) {
    return false;
  }
  return true;
}, {
  message: 'Target ID is required when assigning to a student, batch, or institution',
});

export const verifyPaymentSchema = z.object({
  test_series_id: z.number().int().positive().optional(),
  merchantOrderId: z.string().min(1).optional(),
  razorpay_order_id: z.string().min(1).optional(),
  razorpay_payment_id: z.string().min(1).optional(),
  razorpay_signature: z.string().min(1).optional(),
}).refine((data) => data.merchantOrderId || (data.razorpay_order_id && data.razorpay_payment_id), {
  message: 'Either merchantOrderId (PhonePe) or razorpay verification details must be provided',
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});

export const resetPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  token: z.string().trim().optional(),
  otp: z.string().trim().optional(),
  password: z.string().min(6, 'Password must be at least 6 characters'),
}).refine((d) => d.token || d.otp, {
  message: 'Reset token or OTP code is required',
});

export const bulkUploadSchema = z.object({
  csv: z.string().min(10),
  default_category: z.string().max(60).optional(),
  exam_type: z.string().max(50).optional(),
});

export const bankBulkImportSchema = z.object({
  category: z.string().max(60).optional(),
  ids: z.array(z.number().int().positive()).optional(),
  section_id: z.number().int().positive().nullable().optional(),
}).refine((d) => d.category || (d.ids && d.ids.length > 0), {
  message: 'Provide category or ids array',
});


export const markReviewSchema = z.object({
  question_id: z.number().int().positive(),
  marked_for_review: z.boolean().optional(),
  client_timestamp: z.union([z.number(), z.string()]).optional(),
});

export const clearAnswerSchema = z.object({
  question_id: z.number().int().positive(),
  client_timestamp: z.union([z.number(), z.string()]).optional(),
});

export const otpSendSchema = z.object({
  email: z.string().trim().toLowerCase().email('A valid email is required'),
  invite_token: z.string().uuid('Invalid invitation token'),
});

export const otpVerifySchema = z.object({
  email: z.string().trim().toLowerCase().email('A valid email is required'),
  otp: z.string().length(6, 'OTP must be 6 digits'),
  invite_token: z.string().uuid('Invalid invitation token'),
});

const EMAIL_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._%+-]*@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export const otpSendLoginSchema = z.object({
  identifier: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  mobile: z.string().trim().optional(),
  channel: z.string().trim().toLowerCase().optional(),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .refine((val) => !val || EMAIL_REGEX.test(val), {
      message: 'Please provide a valid Gmail or Email address format (e.g. student@gmail.com)',
    })
    .optional()
    .or(z.literal('')),
}).refine((d) => d.identifier || d.phone || d.mobile || (d.email && d.email.trim()), {
  message: 'Mobile number or Email is required',
});

export const otpVerifyLoginSchema = z.object({
  identifier: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .refine((val) => !val || EMAIL_REGEX.test(val), {
      message: 'Please provide a valid Gmail or Email address format (e.g. student@gmail.com)',
    })
    .optional()
    .or(z.literal('')),
  otp: z.string().length(6, 'OTP must be 6 digits'),
}).refine((d) => d.identifier || d.phone || (d.email && d.email.trim()), {
  message: 'Mobile number or Email is required',
});

export const firebaseLoginSchema = z.object({
  idToken: z.string().min(1, 'Firebase ID token is required'),
});

export const inviteSchema = z.object({
  assessment_id: z.number().int().positive(),
  candidate_name: z.string().trim().min(2).max(120),
  candidate_email: z.string().trim().toLowerCase().email(),
  allow_retake: z.boolean().optional().default(false),
});

export const sectionSchema = z.object({
  name: z.string().trim().min(2).max(120),
  section_type: z.enum(['aptitude', 'technical_mcq', 'coding', 'subjective']),
  description: z.string().trim().max(2000).optional().default(''),
  position: z.number().int().min(0).optional(),
});

const optionItemSchema = z.union([
  z.string().trim(),
  z.object({
    key: z.string().optional(),
    text: z.string().optional().default(''),
    image_url: z.string().nullable().optional(),
    media: z.array(z.any()).optional(),
  }).passthrough(),
]);

const optionsSchema = z
  .array(optionItemSchema)
  .max(10);

const questionBaseSchema = z.object({
  question_text: z.string().trim().min(3),
  question_type: z
    .enum(['mcq', 'single_choice', 'multi_select', 'integer', 'numerical', 'assertion_reason', 'match_the_following', 'coding', 'subjective'])
    .default('mcq'),
  section_id: z.number().int().positive().nullable().optional(),
  options: optionsSchema.nullable().optional(),
  correct_index: z.number().int().min(0).nullable().optional(),
  correct_indices: z.array(z.number().int().min(0)).nullable().optional(),
  numeric_answer: z.number().optional().nullable(),
  numerical_tolerance: z.number().min(0).optional().nullable(),
  assertion_text: z.string().optional().nullable(),
  reason_text: z.string().optional().nullable(),
  marks: z.number().min(0.25).max(100).default(1),
  negative_marks: z.coerce.number().min(0).max(100).optional().default(0),
  position: z.number().int().min(0).optional(),
  target_position: z.number().int().min(1).optional().nullable(),
  insert_mode: z.enum(['before', 'after']).optional().nullable(),
  reference_question_id: z.number().int().positive().optional().nullable(),
  original_question_number: z.coerce.number().int().optional().nullable(),
  version: z.coerce.number().int().positive().optional().nullable(),
  expected_version: z.coerce.number().int().positive().optional().nullable(),
  client_updated_at: z.string().optional().nullable(),
  starter_code: z.string().max(20000).optional(),
  test_cases: z.array(z.object({ input: z.string(), expected: z.string() })).optional(),
  language: z.string().max(30).optional(),
  bank_category: z.string().max(60).optional(),
  solution: z.string().max(10000).optional().nullable(),
  image_url: z.string().optional().nullable(),
  solution_image_url: z.string().optional().nullable(),
  image_public_id: z.string().optional().nullable(),
  solution_image_public_id: z.string().optional().nullable(),
  update_source: z.string().max(40).optional().nullable(),
  chapter: z.string().max(200).optional().nullable(),
  subject_id: z.number().int().positive().nullable().optional(),
  subject: z.string().max(100).optional().nullable(),
  chapter_id: z.number().int().positive().nullable().optional(),
  topic: z.string().max(200).optional().nullable(),
  difficulty: z.string().max(20).optional().default('medium'),
  media: z.any().optional(),
});

export const questionSchema = questionBaseSchema.superRefine((data, ctx) => {
  if (data.question_type === 'mcq' || data.question_type === 'single_choice' || data.question_type === 'assertion_reason' || data.question_type === 'match_the_following') {
    if ((data.question_type === 'mcq' || data.question_type === 'single_choice' || data.question_type === 'match_the_following') && (!data.options || data.options.length < 2)) {
      ctx.addIssue({ code: 'custom', message: 'MCQ requires at least 2 options', path: ['options'] });
    }
    if (data.correct_index === undefined || (data.options && data.correct_index >= data.options.length)) {
      ctx.addIssue({ code: 'custom', message: 'Invalid correct_index', path: ['correct_index'] });
    }
  }
  if (data.question_type === 'multi_select') {
    if (!data.options || data.options.length < 2) {
      ctx.addIssue({ code: 'custom', message: 'Multi-select requires at least 2 options', path: ['options'] });
    }
    const indices = data.correct_indices || [];
    if (indices.length < 1) {
      ctx.addIssue({ code: 'custom', message: 'Select at least one correct option', path: ['correct_indices'] });
    }
  }
  if (data.question_type === 'integer' || data.question_type === 'numerical') {
    if (data.numeric_answer === undefined || data.numeric_answer === null || Number.isNaN(data.numeric_answer)) {
      ctx.addIssue({ code: 'custom', message: 'Numeric answer is required', path: ['numeric_answer'] });
    }
  }
});

export const questionUpdateSchema = questionBaseSchema.partial().superRefine((data, ctx) => {
  if (data.question_type === 'mcq' || data.question_type === 'single_choice' || data.question_type === 'assertion_reason' || data.question_type === 'match_the_following') {
    if (data.options !== undefined && (!data.options || data.options.length < 2)) {
      ctx.addIssue({ code: 'custom', message: 'MCQ requires at least 2 options', path: ['options'] });
    }
    if (data.correct_index !== undefined && data.options && data.correct_index >= data.options.length) {
      ctx.addIssue({ code: 'custom', message: 'Invalid correct_index', path: ['correct_index'] });
    }
  }
  if (data.question_type === 'multi_select') {
    if (data.options !== undefined && (!data.options || data.options.length < 2)) {
      ctx.addIssue({ code: 'custom', message: 'Multi-select requires at least 2 options', path: ['options'] });
    }
  }
  if ((data.question_type === 'integer' || data.question_type === 'numerical') && data.numeric_answer !== undefined) {
    if (data.numeric_answer === null || Number.isNaN(data.numeric_answer)) {
      ctx.addIssue({ code: 'custom', message: 'Numeric answer is required', path: ['numeric_answer'] });
    }
  }
});

export const reorderQuestionsSchema = z.object({
  order: z.array(z.object({ id: z.number().int().positive(), position: z.number().int().min(0) })).min(1),
  client_updated_at: z.string().optional().nullable(),
});

export const bulkUpdateMarksSchema = z.object({
  marks: z.coerce.number().min(0.25).max(100),
  question_ids: z.array(z.coerce.number().int().positive()).optional(),
  section_id: z.union([z.coerce.number().int().positive(), z.literal('all'), z.null()]).optional(),
  question_type: z.string().optional(),
});

export const assessmentSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(2000).optional().default(''),
  instructions: z.string().trim().max(5000).optional().default(''),
  duration_minutes: z.number().int().min(1).max(600),
  passing_marks: z.number().int().min(0).default(0),
  max_violations: z.number().int().min(0).max(50).default(3),
  result_visible: z.boolean().default(true),
  negative_marking: z.boolean().default(false),
  negative_marks_per_wrong: z.number().min(0).max(10).default(0.25),
  available_from: z.string().trim().optional().nullable(),
  available_until: z.string().trim().optional().nullable(),
  recommended_ebook_id: z.union([z.coerce.number().int().positive(), z.literal(''), z.null()]).optional(),
});

export const assessmentUpdateSchema = assessmentSchema.partial();

export const saveAnswerSchema = z.object({
  question_id: z.coerce.number().int().positive(),
  selected_index: z.coerce.number().int().min(0).nullable().optional(),
  selected_indices: z.array(z.coerce.number().int().min(0)).optional(),
  numeric_answer: z.union([z.number(), z.string()]).nullable().optional(),
  client_timestamp: z.union([z.number(), z.string()]).optional(),
});

export const saveCodingSchema = z.object({
  question_id: z.number().int().positive(),
  source_code: z.string().max(50000),
  language: z.string().max(30).default('javascript'),
  client_timestamp: z.union([z.number(), z.string()]).optional(),
});

export const saveSubjectiveSchema = z.object({
  question_id: z.number().int().positive(),
  answer_text: z.string().max(10000),
  client_timestamp: z.union([z.number(), z.string()]).optional(),
});

export const violationSchema = z.object({
  violation_type: z.string().trim().min(1).max(60),
});

export const INCIDENT_CATEGORIES = [
  'NETWORK_DISCONNECTED',
  'NETWORK_RESTORED',
  'ANSWER_SAVE_FAILED',
  'QUESTION_LOAD_FAILED',
  'SUBMISSION_FAILED',
  'APPLICATION_ERROR',
  'TIMER_MISMATCH',
  'RECORDING_FAILED',
  'SCREENSHOT_FAILED',
  'SCREEN_SHARING_STOPPED',
  'STUDENT_REPORTED_ISSUE',
];

export const INCIDENT_STATUSES = [
  'new',
  'acknowledged',
  'investigating',
  'waiting_for_student',
  'resolved',
  'closed',
  'dismissed',
];

export const reportIncidentSchema = z.object({
  category: z.enum(INCIDENT_CATEGORIES, {
    errorMap: () => ({ message: `Invalid incident category. Must be one of: ${INCIDENT_CATEGORIES.join(', ')}` }),
  }),
  question_id: z.coerce.number().int().positive().optional().nullable(),
  description: z.string().trim().min(1, 'Description is required').max(3000),
  diagnostics: z.record(z.any()).optional().default({}),
  client_timestamp: z.string().optional(),
});

export const updateIncidentStatusSchema = z.object({
  status: z.enum(INCIDENT_STATUSES, {
    errorMap: () => ({ message: `Invalid status. Must be one of: ${INCIDENT_STATUSES.join(', ')}` }),
  }),
  notes: z.string().trim().max(3000).optional(),
  guidance_message: z.string().trim().max(1000).optional(),
  resolution_category: z.string().trim().max(64).optional(),
});

export const assignIncidentSchema = z.object({
  assigned_to: z.preprocess(
    (val) => (val === '' || val === 'unassigned' ? null : val),
    z.coerce.number().int().positive().nullable().optional()
  ),
});

export const addIncidentNotesSchema = z.object({
  notes: z.string().trim().min(1, 'Notes cannot be empty').max(3000),
  guidance_message: z.string().trim().max(1000).optional(),
});

export const resolveIncidentSchema = z.object({
  resolution_notes: z.string().trim().max(3000).optional(),
  notes: z.string().trim().max(3000).optional(),
  resolution_category: z.string().trim().max(64).optional(),
}).refine(
  (data) => Boolean((data.resolution_notes && data.resolution_notes.length > 0) || (data.notes && data.notes.length > 0)),
  { message: 'Resolution notes or notes are required' }
);
