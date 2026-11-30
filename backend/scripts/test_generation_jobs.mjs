/**
 * Test Suite for AI Generation Job Management (Phase 12)
 * Validates:
 * 1. Background job creation & partitioning into batches
 * 2. Idempotency protection
 * 3. Batch progress tracking and yield accounting
 * 4. Cancellation handling (preserving partial success)
 * 5. Failed batch recovery & idempotent retries
 * 6. Server restart recovery of stale/interrupted jobs
 * 7. Token accounting, cost tracking, and error logging
 */

import { pool } from '../src/config/db.js';
import { AiJobManager, JOB_STATUSES, BATCH_STATUSES } from '../src/services/ai/aiJobManager.js';

async function runTests() {
  console.log('====================================================');
  console.log('STARTING PHASE 12 GENERATION JOB MANAGEMENT TESTS');
  console.log('====================================================\n');

  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${message}`);
      failed++;
    }
  }

  // --- TEST 1: Job Creation & Batch Partitioning ---
  console.log('--- TEST 1: Job Creation & Batch Partitioning ---');
  const jobPayload = {
    exam_type: 'NEET',
    class_level: '12',
    subject: 'Physics',
    chapter: 'Current Electricity',
    count: 25,
    difficulty: 'Medium',
    question_types: ['Single MCQ', 'Assertion-Reason'],
  };

  const job1 = await AiJobManager.createJob({
    jobType: 'question_generation',
    input: jobPayload,
    idempotencyKey: 'test_key_phase12_' + Date.now(),
  });

  assert(job1.job_id.startsWith('genjob_'), 'Job ID format is correct (genjob_*)');
  assert(job1.status === JOB_STATUSES.QUEUED || job1.status === JOB_STATUSES.PROCESSING, 'Initial job status is queued/processing');
  assert(job1.total_questions_requested === 25, 'Total questions requested is 25');
  assert(job1.total_batches === 3, '25 questions partitioned into 3 batches (10, 10, 5)');
  assert(job1.batch_manifest.length === 3, 'Batch manifest contains 3 items');
  assert(job1.batch_manifest[0].question_count === 10, 'Batch 1 has 10 questions');
  assert(job1.batch_manifest[2].question_count === 5, 'Batch 3 has 5 questions');

  // --- TEST 2: Idempotency Protection ---
  console.log('\n--- TEST 2: Idempotency Protection ---');
  const idempotencyKey = 'idempotent_test_token_123';
  const job2A = await AiJobManager.createJob({
    jobType: 'question_generation',
    input: { subject: 'Chemistry', chapter: 'Biomolecules', count: 10 },
    idempotencyKey,
  });

  const job2B = await AiJobManager.createJob({
    jobType: 'question_generation',
    input: { subject: 'Chemistry', chapter: 'Biomolecules', count: 10 },
    idempotencyKey,
  });

  assert(job2A.job_id === job2B.job_id, 'Duplicate request with same idempotency key returned existing job');

  // --- TEST 3: Job Status Querying & Filtering ---
  console.log('\n--- TEST 3: Job Status Querying & Filtering ---');
  const fetchedJob = await AiJobManager.getJob(job1.job_id);
  assert(fetchedJob.job_id === job1.job_id, 'getJob retrieves matching job record');
  assert(typeof fetchedJob.token_usage === 'object', 'Token usage accounting object exists');
  assert(typeof fetchedJob.cost_tracking === 'object', 'Cost tracking object exists');

  const listRes = await AiJobManager.listJobs({ limit: 10 });
  assert(listRes.total > 0, `listJobs returned ${listRes.total} total jobs in history`);
  assert(listRes.jobs.some(j => j.job_id === job1.job_id), 'Newly created job exists in history list');

  // --- TEST 4: Job Cancellation ---
  console.log('\n--- TEST 4: Job Cancellation ---');
  const cancelJobRecord = await AiJobManager.createJob({
    jobType: 'question_generation',
    input: { subject: 'Physics', chapter: 'Kinematics', count: 15 },
  });

  const cancelResult = await AiJobManager.cancelJob(cancelJobRecord.job_id, 'Test Cancellation');
  assert(cancelResult.job.status === JOB_STATUSES.CANCELLED, 'Job marked as cancelled');
  assert(cancelResult.job.cancelled_at !== null, 'Cancellation timestamp recorded');

  const postCancelJob = await AiJobManager.getJob(cancelJobRecord.job_id);
  assert(postCancelJob.status === JOB_STATUSES.CANCELLED, 'Persisted DB state reflects cancelled status');

  // --- TEST 5: Failed Batch Simulation & Retries ---
  console.log('\n--- TEST 5: Failed Batch Simulation & Retries ---');
  // Insert a simulated job directly with partial status (1 succeeded, 1 failed)
  const retryJobId = `genjob_retry_${Date.now()}`;
  const simulatedManifest = [
    {
      batch_index: 0,
      status: BATCH_STATUSES.COMPLETED,
      question_count: 10,
      generated_count: 10,
      prompt_tokens: 1200,
      completion_tokens: 1800,
      cost_usd: 0.0055,
      attempt_count: 1,
      error: null,
      duration_ms: 3200,
      generated_question_ids: [1001, 1002],
    },
    {
      batch_index: 1,
      status: BATCH_STATUSES.FAILED,
      question_count: 10,
      generated_count: 0,
      prompt_tokens: 0,
      completion_tokens: 0,
      cost_usd: 0,
      attempt_count: 3,
      error: 'HTTP 429: Resource Exhausted (simulated rate limit)',
      duration_ms: 4500,
      generated_question_ids: [],
    },
  ];

  await pool.query(
    `INSERT INTO ai_generation_jobs (
       job_id, job_type, status, current_stage, total_questions_requested,
       total_questions_generated, total_questions_failed, total_batches,
       completed_batches, failed_batches, batch_manifest, error_logs,
       created_at, updated_at
     ) VALUES (
       $1, 'question_generation', 'partial', 'Partially completed: 10 succeeded, 10 failed', 20,
       10, 10, 2,
       1, 1, $2::jsonb, $3::jsonb,
       NOW(), NOW()
     )`,
    [
      retryJobId,
      JSON.stringify(simulatedManifest),
      JSON.stringify([{ timestamp: new Date().toISOString(), stage: 'Batch 2 failure', message: 'HTTP 429 Resource Exhausted' }]),
    ]
  );

  const preRetry = await AiJobManager.getJob(retryJobId);
  assert(preRetry.status === 'partial', 'Pre-retry job has partial status');
  assert(preRetry.error_logs.length === 1, 'Error logs recorded');

  // Execute retry: should only reset Batch 2 to pending, keeping Batch 1 completed!
  const retryResult = await AiJobManager.retryJob(retryJobId);
  assert(retryResult.job.status === JOB_STATUSES.RETRYING || retryResult.job.status === JOB_STATUSES.PROCESSING, 'Job transitioned to retrying/processing');
  assert(retryResult.job.retry_count === 1, 'Retry count incremented to 1');

  const updatedManifest = retryResult.job.batch_manifest;
  assert(updatedManifest[0].status === BATCH_STATUSES.COMPLETED, 'Batch 1 remained completed (no duplicate re-generation)');
  assert(updatedManifest[1].status === BATCH_STATUSES.PENDING || updatedManifest[1].status === BATCH_STATUSES.PROCESSING, 'Batch 2 was reset to pending/processing for retry');

  // --- TEST 6: Server Restart Stale Job Recovery ---
  console.log('\n--- TEST 6: Server Restart Stale Job Recovery ---');
  // Create a simulated stuck job with heartbeat 10 minutes in the past
  const stuckJobId = `genjob_stuck_${Date.now()}`;
  await pool.query(`
    INSERT INTO ai_generation_jobs (
      job_id, job_type, status, current_stage, total_questions_requested,
      total_questions_generated, total_batches, completed_batches,
      heartbeat_at, created_at, updated_at
    ) VALUES (
      $1, 'question_generation', 'processing', 'Generating batch 2...', 20,
      10, 2, 1,
      NOW() - INTERVAL '10 minutes', NOW() - INTERVAL '15 minutes', NOW() - INTERVAL '10 minutes'
    )
  `, [stuckJobId]);

  const recoveredList = await AiJobManager.recoverStaleJobs();
  assert(recoveredList.includes(stuckJobId), 'Stale job detected and recovered by scanner');

  const recoveredJob = await AiJobManager.getJob(stuckJobId);
  assert(recoveredJob.status === 'partial', 'Stale job with 10/20 questions marked as partial success');
  assert(recoveredJob.current_stage.includes('Interrupted by server restart'), 'Stage text clearly indicates server restart recovery');

  // --- SUMMARY ---
  console.log('\n====================================================');
  console.log(`TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('====================================================');

  if (failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
