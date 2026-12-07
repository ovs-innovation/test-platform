-- Migration v99: Teacher-authored Study Plan, Topics to Learn More & Things to Avoid Guidance

ALTER TABLE paper_checking_jobs
  ADD COLUMN IF NOT EXISTS teacher_guidance JSONB NOT NULL DEFAULT '{}'::jsonb;
