-- Migration v94: Permanent Question Persistence, Versioning & Audit History
-- Non-destructive schema upgrade for both `question_bank` and `questions`.

BEGIN;

-- 1. Extend question_bank with versioning, manual edit protection, image public_ids, and updated_at
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS is_manually_edited BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS manual_edited_at TIMESTAMPTZ;
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS manual_edited_by INTEGER;
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS manual_edited_fields JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS image_public_id TEXT;
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS solution_image_public_id TEXT;
ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 2. Extend questions with versioning, manual edit protection, image public_ids, and updated_at
ALTER TABLE questions ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS is_manually_edited BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS manual_edited_at TIMESTAMPTZ;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS manual_edited_by INTEGER;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS manual_edited_fields JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS image_public_id TEXT;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS solution_image_public_id TEXT;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_question_bank_manually_edited ON question_bank(is_manually_edited);
CREATE INDEX IF NOT EXISTS idx_questions_manually_edited ON questions(is_manually_edited);

-- 3. Preserve pre-migration manually uploaded diagrams and Assessment Editor edits
-- Safe conditional backfill so legacy manual edits are never treated as unedited after v94 runs.
UPDATE question_bank
SET is_manually_edited = TRUE,
    manual_edited_at = COALESCE(manual_edited_at, created_at, NOW()),
    manual_edited_fields = CASE
      WHEN jsonb_array_length(COALESCE(manual_edited_fields, '[]'::jsonb)) = 0
      THEN '["legacy_manual_or_diagram"]'::jsonb
      ELSE manual_edited_fields
    END
WHERE is_manually_edited = FALSE
  AND (
    COALESCE(image_url, '') ILIKE '%res.cloudinary.com%'
    OR COALESCE(image_url, '') ILIKE '%/uploads/question_images/%'
    OR COALESCE(image_url, '') ILIKE '%/uploads/question_papers/diagrams/%'
    OR COALESCE(solution_image_url, '') ILIKE '%res.cloudinary.com%'
    OR COALESCE(solution_image_url, '') ILIKE '%/uploads/question_images/%'
    OR COALESCE(solution_image_url, '') ILIKE '%/uploads/question_papers/diagrams/%'
    OR COALESCE(marks, 4) <> 4
  );

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'questions' AND column_name = 'extraction_meta'
  ) THEN
    UPDATE questions
    SET is_manually_edited = TRUE,
        manual_edited_at = COALESCE(manual_edited_at, created_at, NOW()),
        manual_edited_fields = CASE
          WHEN jsonb_array_length(COALESCE(manual_edited_fields, '[]'::jsonb)) = 0
          THEN '["legacy_manual_or_diagram"]'::jsonb
          ELSE manual_edited_fields
        END
    WHERE is_manually_edited = FALSE
      AND (
        COALESCE(image_url, '') ILIKE '%res.cloudinary.com%'
        OR COALESCE(image_url, '') ILIKE '%/uploads/question_images/%'
        OR COALESCE(image_url, '') ILIKE '%/uploads/question_papers/diagrams/%'
        OR COALESCE(solution_image_url, '') ILIKE '%res.cloudinary.com%'
        OR COALESCE(solution_image_url, '') ILIKE '%/uploads/question_images/%'
        OR COALESCE(solution_image_url, '') ILIKE '%/uploads/question_papers/diagrams/%'
        OR (
          (extraction_meta ? 'needsReview')
          AND COALESCE(extraction_meta->>'needsReview', '') = 'false'
          AND COALESCE(extraction_meta->>'extractedBy', '') = ''
        )
      );
  END IF;
END $$;

-- 4. Audit trail table for every question edit, image replacement, or import
CREATE TABLE IF NOT EXISTS question_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  entity_type VARCHAR(30) NOT NULL, -- 'question_bank' | 'question'
  entity_id INTEGER NOT NULL,
  assessment_id INTEGER,
  admin_user_id INTEGER,
  source VARCHAR(40) NOT NULL DEFAULT 'admin', -- 'admin' | 'pdf_import' | 'csv_import' | 'sync_script' | 'automated'
  version_before INTEGER,
  version_after INTEGER,
  modified_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  previous_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  previous_image_url TEXT,
  new_image_url TEXT,
  previous_solution_image_url TEXT,
  new_solution_image_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_question_audit_entity ON question_audit_logs(entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_question_audit_assessment ON question_audit_logs(assessment_id, created_at DESC);

COMMIT;
