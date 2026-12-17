-- Migration v101: AI-Assisted NTA PYQ Module (NEET & JEE)
-- Strictly additive: preserves all existing question_bank, assessments, questions, attempts, and scores data.

-- 1. Extend question_bank with PYQ provenance, fingerprint, secondary chapters, topic FK, and tenant scope
-- Note: Preserves category = 'PYQ' and status ('normal' | 'already_chosen') without conflicting is_pyq flags.
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS pyq_fingerprint VARCHAR(64);
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS pyq_exam_year INTEGER;
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS pyq_session VARCHAR(80);
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS pyq_shift VARCHAR(80);
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS pyq_source VARCHAR(200);
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS secondary_chapter_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL;
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS institution_id INTEGER;

CREATE INDEX IF NOT EXISTS idx_qb_pyq_fingerprint ON question_bank(pyq_fingerprint) WHERE pyq_fingerprint IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_qb_pyq_year ON question_bank(pyq_exam_year) WHERE pyq_exam_year IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_qb_institution ON question_bank(institution_id);

-- 2. Extend CBT tables for historical exam pattern preservation & immutable attempt snapshots
ALTER TABLE assessment_sections ADD COLUMN IF NOT EXISTS attempt_limit INTEGER;
ALTER TABLE assessment_sections ADD COLUMN IF NOT EXISTS marks_per_question NUMERIC(6,2);
ALTER TABLE assessment_sections ADD COLUMN IF NOT EXISTS negative_marks NUMERIC(6,2);

ALTER TABLE questions ADD COLUMN IF NOT EXISTS negative_marks NUMERIC(6,2);
ALTER TABLE assessments ADD COLUMN IF NOT EXISTS is_pyq_template BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE scores ADD COLUMN IF NOT EXISTS result_snapshot JSONB;

-- 3. PYQ Papers registry (one record per historical JEE Main / NEET paper)
CREATE TABLE IF NOT EXISTS pyq_papers (
  id                     SERIAL PRIMARY KEY,
  exam_type              VARCHAR(20) NOT NULL CHECK (exam_type IN ('NEET', 'JEE')),
  title                  VARCHAR(255) NOT NULL,
  exam_year              INTEGER NOT NULL,
  session                VARCHAR(80) DEFAULT '',
  shift                  VARCHAR(80) DEFAULT '',
  paper_code             VARCHAR(80) DEFAULT '',
  source_pdf_sha256      VARCHAR(64),
  original_pdf_url       TEXT,
  answer_key_url         TEXT,
  pattern_config         JSONB NOT NULL DEFAULT '{}'::jsonb,
  total_questions        INTEGER NOT NULL DEFAULT 0,
  total_marks            NUMERIC(8,2) NOT NULL DEFAULT 0,
  duration_minutes       INTEGER NOT NULL DEFAULT 180,
  publish_status         VARCHAR(30) NOT NULL DEFAULT 'draft'
                           CHECK (publish_status IN ('draft', 'verified', 'published', 'archived')),
  answer_key_visible     BOOLEAN NOT NULL DEFAULT TRUE,
  explanations_visible   BOOLEAN NOT NULL DEFAULT TRUE,
  institution_id         INTEGER,
  linked_assessment_id   INTEGER REFERENCES assessments(id) ON DELETE SET NULL,
  created_by             INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verified_by            INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verified_at            TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pyq_papers_exam_year ON pyq_papers(exam_type, exam_year DESC);
CREATE INDEX IF NOT EXISTS idx_pyq_papers_publish ON pyq_papers(publish_status);
CREATE INDEX IF NOT EXISTS idx_pyq_papers_institution ON pyq_papers(institution_id);
CREATE INDEX IF NOT EXISTS idx_pyq_papers_sha ON pyq_papers(source_pdf_sha256) WHERE source_pdf_sha256 IS NOT NULL;

-- 4. Async PYQ Import Batches (progress, retry, partial recovery, rollback tracking)
CREATE TABLE IF NOT EXISTS pyq_import_batches (
  id                     SERIAL PRIMARY KEY,
  paper_id               INTEGER NOT NULL REFERENCES pyq_papers(id) ON DELETE CASCADE,
  exam_type              VARCHAR(20) NOT NULL CHECK (exam_type IN ('NEET', 'JEE')),
  institution_id         INTEGER,
  status                 VARCHAR(30) NOT NULL DEFAULT 'queued'
                           CHECK (status IN ('queued', 'extracting', 'classifying', 'ready_for_review', 'partial', 'completed', 'failed', 'rolled_back')),
  current_stage          VARCHAR(255) DEFAULT 'Queued for extraction',
  progress_percent       INTEGER NOT NULL DEFAULT 0,
  total_extracted        INTEGER NOT NULL DEFAULT 0,
  total_classified       INTEGER NOT NULL DEFAULT 0,
  approved_count         INTEGER NOT NULL DEFAULT 0,
  rejected_count         INTEGER NOT NULL DEFAULT 0,
  duplicate_count        INTEGER NOT NULL DEFAULT 0,
  failed_chunks          JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_logs             JSONB NOT NULL DEFAULT '[]'::jsonb,
  retry_count            INTEGER NOT NULL DEFAULT 0,
  source_pdf_path        TEXT,
  answer_key_path        TEXT,
  heartbeat_at           TIMESTAMPTZ,
  created_by             INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at           TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pyq_batches_paper ON pyq_import_batches(paper_id);
CREATE INDEX IF NOT EXISTS idx_pyq_batches_status ON pyq_import_batches(status);

-- 5. Staged Extracted & Classified PYQ Items (never auto-published; awaits admin verification)
CREATE TABLE IF NOT EXISTS pyq_extracted_items (
  id                        SERIAL PRIMARY KEY,
  batch_id                  INTEGER NOT NULL REFERENCES pyq_import_batches(id) ON DELETE CASCADE,
  paper_id                  INTEGER NOT NULL REFERENCES pyq_papers(id) ON DELETE CASCADE,
  institution_id            INTEGER,
  paper_order               INTEGER NOT NULL,
  original_question_number  VARCHAR(30) NOT NULL,
  section_name              VARCHAR(120) DEFAULT '',
  exam_type                 VARCHAR(20) NOT NULL CHECK (exam_type IN ('NEET', 'JEE')),
  question_type             VARCHAR(40) NOT NULL DEFAULT 'mcq',
  question_text             TEXT NOT NULL,
  options                   JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_index             INTEGER,
  correct_indices           JSONB NOT NULL DEFAULT '[]'::jsonb,
  numeric_answer            NUMERIC,
  numerical_tolerance       NUMERIC DEFAULT 0,
  assertion_text            TEXT,
  reason_text               TEXT,
  match_pairs               JSONB NOT NULL DEFAULT '[]'::jsonb,
  passage_title             VARCHAR(255),
  passage_text              TEXT,
  solution                  TEXT,
  image_url                 TEXT,
  solution_image_url        TEXT,
  marks                     NUMERIC(6,2) NOT NULL DEFAULT 4,
  negative_marks            NUMERIC(6,2) NOT NULL DEFAULT 1,
  is_optional               BOOLEAN NOT NULL DEFAULT FALSE,
  difficulty                VARCHAR(20) NOT NULL DEFAULT 'medium',
  ai_suggested_subject      VARCHAR(120),
  ai_suggested_chapter      VARCHAR(160),
  ai_suggested_topic        VARCHAR(200),
  subject_id                INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  chapter_id                INTEGER REFERENCES chapters(id) ON DELETE SET NULL,
  secondary_chapter_ids     JSONB NOT NULL DEFAULT '[]'::jsonb,
  topic_id                  INTEGER REFERENCES topics(id) ON DELETE SET NULL,
  topic_name                VARCHAR(200),
  classification_confidence NUMERIC(4,3) NOT NULL DEFAULT 0,
  classification_rationale  TEXT,
  validation_warnings       JSONB NOT NULL DEFAULT '[]'::jsonb,
  needs_manual_review       BOOLEAN NOT NULL DEFAULT TRUE,
  fingerprint               VARCHAR(64) NOT NULL,
  duplicate_bank_question_id INTEGER REFERENCES question_bank(id) ON DELETE SET NULL,
  verification_status       VARCHAR(30) NOT NULL DEFAULT 'pending'
                              CHECK (verification_status IN ('pending', 'approved', 'rejected', 'rolled_back')),
  promoted_bank_question_id INTEGER REFERENCES question_bank(id) ON DELETE SET NULL,
  reviewed_by               INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at               TIMESTAMPTZ,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pyq_items_batch ON pyq_extracted_items(batch_id, paper_order);
CREATE INDEX IF NOT EXISTS idx_pyq_items_status ON pyq_extracted_items(verification_status);
CREATE INDEX IF NOT EXISTS idx_pyq_items_fingerprint ON pyq_extracted_items(fingerprint);

-- 6. Paper-to-Question Ordered Mapping (reconstructs complete papers without duplicating question_bank)
CREATE TABLE IF NOT EXISTS pyq_paper_questions (
  id                       SERIAL PRIMARY KEY,
  paper_id                 INTEGER NOT NULL REFERENCES pyq_papers(id) ON DELETE CASCADE,
  question_bank_id         INTEGER NOT NULL REFERENCES question_bank(id) ON DELETE CASCADE,
  paper_order              INTEGER NOT NULL,
  original_question_number VARCHAR(30) NOT NULL,
  section_name             VARCHAR(120) DEFAULT '',
  marks                    NUMERIC(6,2) NOT NULL DEFAULT 4,
  negative_marks           NUMERIC(6,2) NOT NULL DEFAULT 1,
  is_optional              BOOLEAN NOT NULL DEFAULT FALSE,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (paper_id, question_bank_id),
  UNIQUE (paper_id, paper_order)
);

CREATE INDEX IF NOT EXISTS idx_pyq_pq_paper ON pyq_paper_questions(paper_id, paper_order);
CREATE INDEX IF NOT EXISTS idx_pyq_pq_bank ON pyq_paper_questions(question_bank_id);

-- 7. PYQ Audit Logs (import validation, edits, approvals, publish, rollback)
CREATE TABLE IF NOT EXISTS pyq_audit_logs (
  id             SERIAL PRIMARY KEY,
  paper_id       INTEGER REFERENCES pyq_papers(id) ON DELETE SET NULL,
  batch_id       INTEGER REFERENCES pyq_import_batches(id) ON DELETE SET NULL,
  institution_id INTEGER,
  actor_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action         VARCHAR(80) NOT NULL,
  details        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pyq_audit_paper ON pyq_audit_logs(paper_id, created_at DESC);
