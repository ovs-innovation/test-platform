-- Migration v100: AI Teacher Line-by-Line Handwritten Checking & Flexible Answer Key Mode

ALTER TABLE paper_checking_jobs
  ADD COLUMN IF NOT EXISTS checking_mode VARCHAR(40) NOT NULL DEFAULT 'ai_teacher';

ALTER TABLE paper_checking_evaluations
  ADD COLUMN IF NOT EXISTS line_by_line_checks JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS ai_teacher_summary TEXT;
