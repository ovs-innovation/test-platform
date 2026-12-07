-- Migration v98: Allow institution_admin IDs (from institutions table, not users table)
-- in paper_checking actor metadata columns without hitting users(id) foreign key 23503 violations.

ALTER TABLE paper_checking_jobs DROP CONSTRAINT IF EXISTS paper_checking_jobs_created_by_fkey;
ALTER TABLE paper_checking_jobs DROP CONSTRAINT IF EXISTS paper_checking_jobs_key_approved_by_fkey;
ALTER TABLE paper_checking_jobs DROP CONSTRAINT IF EXISTS paper_checking_jobs_approved_by_fkey;
ALTER TABLE paper_checking_evaluations DROP CONSTRAINT IF EXISTS paper_checking_evaluations_reviewed_by_fkey;
