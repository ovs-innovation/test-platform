-- Migration v93: AI Generation Job Management and Background Processing
-- Supports background generation jobs, batch progress tracking, resilient retries,
-- failed job recovery, token accounting, and cost tracking.

CREATE TABLE IF NOT EXISTS ai_generation_jobs (
  id BIGSERIAL PRIMARY KEY,
  job_id VARCHAR(100) UNIQUE NOT NULL,
  job_type VARCHAR(50) NOT NULL, -- 'question_generation', 'test_generation'
  idempotency_key VARCHAR(255),
  draft_id BIGINT REFERENCES ai_generation_drafts(id) ON DELETE SET NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'queued', -- 'queued', 'processing', 'completed', 'partial', 'failed', 'cancelled', 'retrying'
  current_stage VARCHAR(100) DEFAULT 'Queued',
  total_questions_requested INT NOT NULL DEFAULT 10,
  total_questions_generated INT NOT NULL DEFAULT 0,
  total_questions_failed INT NOT NULL DEFAULT 0,
  total_batches INT NOT NULL DEFAULT 1,
  completed_batches INT NOT NULL DEFAULT 0,
  failed_batches INT NOT NULL DEFAULT 0,
  progress_percent INT NOT NULL DEFAULT 0,
  input_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  batch_manifest JSONB NOT NULL DEFAULT '[]'::jsonb,
  validation_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  token_usage JSONB NOT NULL DEFAULT '{"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}'::jsonb,
  cost_tracking JSONB NOT NULL DEFAULT '{"text_cost_usd": 0, "image_cost_usd": 0, "total_cost_usd": 0}'::jsonb,
  error_logs JSONB NOT NULL DEFAULT '[]'::jsonb,
  retry_count INT NOT NULL DEFAULT 0,
  max_retries INT NOT NULL DEFAULT 3,
  heartbeat_at TIMESTAMPTZ DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indices for rapid status polling, user history, and worker management
CREATE INDEX IF NOT EXISTS idx_ai_gen_jobs_job_id ON ai_generation_jobs(job_id);
CREATE INDEX IF NOT EXISTS idx_ai_gen_jobs_status ON ai_generation_jobs(status);
CREATE INDEX IF NOT EXISTS idx_ai_gen_jobs_draft_id ON ai_generation_jobs(draft_id);
CREATE INDEX IF NOT EXISTS idx_ai_gen_jobs_created_by ON ai_generation_jobs(created_by);
CREATE INDEX IF NOT EXISTS idx_ai_gen_jobs_created_at ON ai_generation_jobs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_gen_jobs_idempotency_key ON ai_generation_jobs(idempotency_key);
CREATE INDEX IF NOT EXISTS idx_ai_gen_jobs_heartbeat ON ai_generation_jobs(status, heartbeat_at);

-- Add job association and usage tracking to ai_generation_drafts
ALTER TABLE ai_generation_drafts ADD COLUMN IF NOT EXISTS job_id VARCHAR(100);
ALTER TABLE ai_generation_drafts ADD COLUMN IF NOT EXISTS token_usage JSONB DEFAULT '{"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}'::jsonb;
ALTER TABLE ai_generation_drafts ADD COLUMN IF NOT EXISTS cost_tracking JSONB DEFAULT '{"text_cost_usd": 0, "image_cost_usd": 0, "total_cost_usd": 0}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_ai_generation_drafts_job_id ON ai_generation_drafts(job_id);
