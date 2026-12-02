-- Migration v26: Per-institution Question Bank access control
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS question_bank_access BOOLEAN DEFAULT FALSE;
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS question_bank_exams JSONB DEFAULT '["NEET","JEE"]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_institutions_qb_access ON institutions(question_bank_access);
