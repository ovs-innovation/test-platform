-- Migration v95: B2B Institution Handwritten Paper Checking System
-- Supports Checking Jobs, Ordered Scan Pages & Quality Reports, Question/Marking Scheme Rules,
-- Side-by-Side OCR Region Mapping & Grading Review, and Admin-Approved Draft/Final Reports.

CREATE TABLE IF NOT EXISTS paper_checking_jobs (
  id BIGSERIAL PRIMARY KEY,
  institution_id INTEGER NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  exam_name VARCHAR(120) NOT NULL DEFAULT 'Board / Mock',
  subject VARCHAR(120) NOT NULL DEFAULT 'Physics',
  paper_title VARCHAR(255) NOT NULL,
  test_id INTEGER REFERENCES tests(id) ON DELETE SET NULL,
  assessment_id INTEGER REFERENCES assessments(id) ON DELETE SET NULL,
  batch_id INTEGER REFERENCES batches(id) ON DELETE SET NULL,
  student_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  detected_roll_number VARCHAR(100),
  identity_status VARCHAR(40) NOT NULL DEFAULT 'unmatched', -- 'matched', 'unmatched', 'multiple_candidates', 'manually_assigned'
  expected_page_count INTEGER,
  status VARCHAR(50) NOT NULL DEFAULT 'created', -- 'created', 'scans_uploaded', 'quality_issues', 'quality_passed', 'extracted', 'in_review', 'draft_ready', 'approved', 'shared'
  quality_status VARCHAR(40) NOT NULL DEFAULT 'pending', -- 'pending', 'passed', 'warning', 'failed'
  key_source VARCHAR(40) NOT NULL DEFAULT 'none', -- 'none', 'official_upload', 'manual', 'ai_draft'
  key_approved BOOLEAN NOT NULL DEFAULT FALSE,
  key_approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  key_approved_at TIMESTAMPTZ,
  question_paper_url TEXT,
  question_paper_filename VARCHAR(255),
  question_paper_storage_path TEXT,
  answer_key_url TEXT,
  answer_key_filename VARCHAR(255),
  report_status VARCHAR(40) NOT NULL DEFAULT 'not_generated', -- 'not_generated', 'draft', 'approved', 'shared'
  draft_report_generated_at TIMESTAMPTZ,
  approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  shared_with_student BOOLEAN NOT NULL DEFAULT FALSE,
  shared_at TIMESTAMPTZ,
  summary_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  quality_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  processing_log JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pc_jobs_institution ON paper_checking_jobs(institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pc_jobs_student ON paper_checking_jobs(student_id);
CREATE INDEX IF NOT EXISTS idx_pc_jobs_batch ON paper_checking_jobs(batch_id);
CREATE INDEX IF NOT EXISTS idx_pc_jobs_report_status ON paper_checking_jobs(report_status, shared_with_student);

CREATE TABLE IF NOT EXISTS paper_checking_pages (
  id BIGSERIAL PRIMARY KEY,
  job_id BIGINT NOT NULL REFERENCES paper_checking_jobs(id) ON DELETE CASCADE,
  page_order INTEGER NOT NULL DEFAULT 1,
  original_filename VARCHAR(255),
  image_url TEXT NOT NULL,
  storage_path TEXT,
  mime_type VARCHAR(80) DEFAULT 'image/jpeg',
  width INTEGER,
  height INTEGER,
  rotation_applied INTEGER NOT NULL DEFAULT 0,
  is_replaced BOOLEAN NOT NULL DEFAULT FALSE,
  quality_status VARCHAR(40) NOT NULL DEFAULT 'pending', -- 'pending', 'passed', 'warning', 'failed'
  quality_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  quality_issues JSONB NOT NULL DEFAULT '[]'::jsonb,
  detected_page_number INTEGER,
  detected_roll_number VARCHAR(100),
  ocr_raw_text TEXT,
  ocr_confidence NUMERIC(5,4),
  ocr_status VARCHAR(40) NOT NULL DEFAULT 'pending', -- 'pending', 'high', 'medium', 'low', 'illegible', 'failed'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pc_pages_job_order ON paper_checking_pages(job_id, page_order);

CREATE TABLE IF NOT EXISTS paper_checking_questions (
  id BIGSERIAL PRIMARY KEY,
  job_id BIGINT NOT NULL REFERENCES paper_checking_jobs(id) ON DELETE CASCADE,
  question_number VARCHAR(40) NOT NULL,
  question_order INTEGER NOT NULL DEFAULT 1,
  question_type VARCHAR(40) NOT NULL DEFAULT 'short_answer', -- 'mcq', 'numerical', 'short_answer', 'long_answer', 'multi_step'
  question_text TEXT NOT NULL DEFAULT '',
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_marks NUMERIC(8,2) NOT NULL DEFAULT 1,
  negative_marks NUMERIC(8,2) NOT NULL DEFAULT 0,
  correct_answer TEXT,
  tolerance NUMERIC(10,4),
  allowed_units JSONB NOT NULL DEFAULT '[]'::jsonb,
  unit_rule JSONB,
  allow_partial_marks BOOLEAN NOT NULL DEFAULT FALSE,
  rubric_points JSONB NOT NULL DEFAULT '[]'::jsonb,
  step_breakdown JSONB,
  key_source VARCHAR(40) NOT NULL DEFAULT 'none', -- 'none', 'official_upload', 'manual', 'ai_draft'
  key_approved BOOLEAN NOT NULL DEFAULT FALSE,
  source_page INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pc_questions_job ON paper_checking_questions(job_id, question_order);

CREATE TABLE IF NOT EXISTS paper_checking_evaluations (
  id BIGSERIAL PRIMARY KEY,
  job_id BIGINT NOT NULL REFERENCES paper_checking_jobs(id) ON DELETE CASCADE,
  page_id BIGINT REFERENCES paper_checking_pages(id) ON DELETE SET NULL,
  question_id BIGINT REFERENCES paper_checking_questions(id) ON DELETE SET NULL,
  question_number VARCHAR(40),
  sequence_index INTEGER NOT NULL DEFAULT 1,
  bounding_box JSONB, -- normalized [ymin, xmin, ymax, xmax] 0..1000
  extracted_answer_text TEXT DEFAULT '',
  normalized_answer TEXT,
  detected_unit VARCHAR(60),
  ocr_confidence NUMERIC(5,4),
  ocr_status VARCHAR(40) NOT NULL DEFAULT 'pending', -- 'pending', 'high', 'medium', 'low', 'illegible'
  mapping_status VARCHAR(40) NOT NULL DEFAULT 'unmapped', -- 'matched', 'out_of_order', 'uncertain', 'unmapped', 'manually_verified'
  grading_status VARCHAR(40) NOT NULL DEFAULT 'pending', -- 'pending', 'auto_graded', 'needs_review', 'admin_overridden'
  outcome VARCHAR(40) DEFAULT 'pending', -- 'correct', 'wrong', 'partial', 'unanswered', 'needs_review'
  awarded_marks NUMERIC(8,2),
  max_marks NUMERIC(8,2),
  review_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  rubric_evaluation JSONB NOT NULL DEFAULT '[]'::jsonb,
  step_evaluation JSONB,
  has_diagram BOOLEAN NOT NULL DEFAULT FALSE,
  is_crossed_out BOOLEAN NOT NULL DEFAULT FALSE,
  is_illegible BOOLEAN NOT NULL DEFAULT FALSE,
  unclear_digits_or_units BOOLEAN NOT NULL DEFAULT FALSE,
  out_of_order BOOLEAN NOT NULL DEFAULT FALSE,
  admin_notes TEXT DEFAULT '',
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pc_evals_job ON paper_checking_evaluations(job_id, sequence_index);
CREATE INDEX IF NOT EXISTS idx_pc_evals_question ON paper_checking_evaluations(question_id);
CREATE INDEX IF NOT EXISTS idx_pc_evals_page ON paper_checking_evaluations(page_id);
