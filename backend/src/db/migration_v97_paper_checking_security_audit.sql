-- Migration v97: Paper Checking Original Upload Preservation & Immutable Audit Logging

ALTER TABLE paper_checking_pages ADD COLUMN IF NOT EXISTS original_image_url TEXT;
ALTER TABLE paper_checking_pages ADD COLUMN IF NOT EXISTS original_storage_path TEXT;
ALTER TABLE paper_checking_pages ADD COLUMN IF NOT EXISTS original_upload_filename VARCHAR(255);
ALTER TABLE paper_checking_pages ADD COLUMN IF NOT EXISTS upload_history JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE paper_checking_jobs ADD COLUMN IF NOT EXISTS answer_key_storage_path TEXT;

CREATE TABLE IF NOT EXISTS paper_checking_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  job_id BIGINT NOT NULL REFERENCES paper_checking_jobs(id) ON DELETE CASCADE,
  institution_id INTEGER NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_role VARCHAR(40) DEFAULT 'institution_admin',
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(40) DEFAULT 'job',
  entity_id BIGINT,
  previous_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pc_audit_job ON paper_checking_audit_logs(job_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pc_audit_inst ON paper_checking_audit_logs(institution_id, created_at DESC);
