-- Migration v96: Extended Paper Checking Student Report Payload, Subject/Topic Tags & Mistake Diagnostics

ALTER TABLE paper_checking_questions ADD COLUMN IF NOT EXISTS subject VARCHAR(120);
ALTER TABLE paper_checking_questions ADD COLUMN IF NOT EXISTS topic VARCHAR(180);
ALTER TABLE paper_checking_questions ADD COLUMN IF NOT EXISTS solution_steps TEXT;
ALTER TABLE paper_checking_questions ADD COLUMN IF NOT EXISTS concept_to_revise VARCHAR(255);

ALTER TABLE paper_checking_evaluations ADD COLUMN IF NOT EXISTS where_went_wrong TEXT;
ALTER TABLE paper_checking_evaluations ADD COLUMN IF NOT EXISTS correct_method_steps TEXT;
ALTER TABLE paper_checking_evaluations ADD COLUMN IF NOT EXISTS concept_to_revise VARCHAR(255);
ALTER TABLE paper_checking_evaluations ADD COLUMN IF NOT EXISTS avoid_next_time TEXT;

ALTER TABLE paper_checking_jobs ADD COLUMN IF NOT EXISTS report_payload JSONB NOT NULL DEFAULT '{}'::jsonb;
