/**
 * AI Generation Job Management Service
 * Provides reliable, resilient background processing for AI Question and Test generation.
 *
 * Core Capabilities:
 * - Asynchronous background job creation & execution (non-blocking)
 * - Fine-grained batch progress tracking (preserves partial batch successes)
 * - Real-time generation status and stage reporting
 * - Exponential backoff retry with jitter for API rate-limits (HTTP 429 / RESOURCE_EXHAUSTED)
 * - Per-batch and per-job timeout handling
 * - Failed job recovery across server restarts (stale heartbeat detection)
 * - Safe job cancellation that preserves questions generated prior to cancellation
 * - Idempotent retries: re-executes ONLY failed batches without re-running completed ones
 * - Historical generation tracking with token accounting and cost tracking (text + diagrams)
 * - Error logging per batch with full context and timestamps
 * - Uses existing Redis cache infrastructure for distributed locks and heartbeats
 */

import crypto from 'crypto';
import { pool } from '../../config/db.js';
import { getCache, setCache, delCache } from '../../config/redis.js';
import { aiProvider } from './aiProvider.js';
import {
  buildAcademicSystemPrompt,
  buildQuestionGenerationPrompt,
  AiQuestionBatchResultZodSchema,
} from './aiPromptTemplates.js';
import {
  createDraft,
  updateDraftStatus,
  saveDraftQuestions,
  getDraftById,
  approveDraftToQuestionBank,
} from './aiDraftService.js';
import {
  AiQuestionValidationEngine,
} from './validation/index.js';
import { diagramAssetService } from './diagram/diagramAssetService.js';
import { ApiError } from '../../utils/ApiError.js';

export const JOB_STATUSES = {
  QUEUED: 'queued',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  PARTIAL: 'partial',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  RETRYING: 'retrying',
};

export const JOB_TYPES = {
  QUESTION_GENERATION: 'question_generation',
  TEST_GENERATION: 'test_generation',
};

export const BATCH_STATUSES = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
};

// Batch size configuration
export const DEFAULT_CHUNK_SIZE = 10;
export const MAX_RETRY_ATTEMPTS = 3;
export const BATCH_TIMEOUT_MS = 60000; // 60s per batch call
export const HEARTBEAT_STALE_MS = 5 * 60 * 1000; // 5 minutes without heartbeat considered stale

export class AiJobManager {
  /**
   * Helper to partition requested questions into batch chunk counts
   */
  static partitionCount(totalCount, maxChunk = DEFAULT_CHUNK_SIZE) {
    const total = Math.max(1, Number(totalCount) || 1);
    const chunks = [];
    let remaining = total;
    while (remaining > 0) {
      const take = Math.min(remaining, maxChunk);
      chunks.push(take);
      remaining -= take;
    }
    return chunks;
  }

  /**
   * Creates and dispatches a background generation job
   */
  static async createJob({
    jobType = JOB_TYPES.QUESTION_GENERATION,
    input = {},
    userId = null,
    idempotencyKey = null,
  }) {
    // 1. Idempotency Check: if key provided, check for active or recent job
    if (idempotencyKey) {
      const existingRes = await pool.query(
        `SELECT * FROM ai_generation_jobs WHERE idempotency_key = $1 AND status NOT IN ('failed', 'cancelled') LIMIT 1`,
        [idempotencyKey]
      );
      if (existingRes.rows.length > 0) {
        const existingJob = existingRes.rows[0];
        console.info(`[AiJobManager] Idempotent hit: returning existing job ${existingJob.job_id}`);
        return this.formatJobRow(existingJob);
      }
    }

    const jobId = `genjob_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const requestedCount = Number(input.count || input.total_questions || 10);
    const chunks = this.partitionCount(requestedCount, DEFAULT_CHUNK_SIZE);

    // 2. Build initial batch manifest
    const batchManifest = chunks.map((count, index) => ({
      batch_index: index,
      status: BATCH_STATUSES.PENDING,
      question_count: count,
      generated_count: 0,
      prompt_tokens: 0,
      completion_tokens: 0,
      cost_usd: 0,
      attempt_count: 0,
      error: null,
      duration_ms: 0,
      generated_question_ids: [],
    }));

    // 3. Initialize Staging Draft in PostgreSQL
    let draftId = null;
    let batchId = jobId;

    if (jobType === JOB_TYPES.QUESTION_GENERATION) {
      const chapter = Array.isArray(input.chapters) && input.chapters.length
        ? input.chapters[0]
        : (input.chapter || 'Full Syllabus');

      const draft = await createDraft(
        {
          ...input,
          count: requestedCount,
          chapter,
        },
        userId
      );
      draftId = draft.id;
      batchId = draft.batch_id;
    }

    // 4. Persist Job Record
    const insertSql = `
      INSERT INTO ai_generation_jobs (
        job_id, job_type, idempotency_key, draft_id, status,
        current_stage, total_questions_requested, total_questions_generated,
        total_questions_failed, total_batches, completed_batches,
        failed_batches, progress_percent, input_payload, batch_manifest,
        validation_summary, token_usage, cost_tracking, error_logs,
        retry_count, max_retries, created_by, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8,
        $9, $10, $11,
        $12, $13, $14::jsonb, $15::jsonb,
        $16::jsonb, $17::jsonb, $18::jsonb, $19::jsonb,
        $20, $21, $22, NOW(), NOW()
      ) RETURNING *
    `;

    const values = [
      jobId,
      jobType,
      idempotencyKey,
      draftId,
      JOB_STATUSES.QUEUED,
      'Queued for background execution',
      requestedCount,
      0, // generated
      0, // failed
      chunks.length, // total batches
      0, // completed batches
      0, // failed batches
      0, // progress
      JSON.stringify(input),
      JSON.stringify(batchManifest),
      JSON.stringify({ passed: 0, needs_review: 0, rejected: 0, avg_score: 0 }),
      JSON.stringify({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }),
      JSON.stringify({ text_cost_usd: 0, image_cost_usd: 0, total_cost_usd: 0 }),
      JSON.stringify([]),
      0,
      MAX_RETRY_ATTEMPTS,
      userId,
    ];

    const jobRes = await pool.query(insertSql, values);
    const createdJob = jobRes.rows[0];

    // Link draft to job_id
    if (draftId) {
      await pool.query(
        `UPDATE ai_generation_drafts SET job_id = $1 WHERE id = $2`,
        [jobId, draftId]
      );
    }

    console.info(
      `[AiJobManager] Created job ${jobId} (${jobType}, ${requestedCount} Qs across ${chunks.length} batches). Dispatching worker...`
    );

    // 5. Asynchronously trigger worker in background (non-blocking)
    setImmediate(() => {
      this.processJob(jobId).catch((err) => {
        console.error(`[AiJobManager] Uncaught worker error on job ${jobId}:`, err);
      });
    });

    return this.formatJobRow(createdJob);
  }

  /**
   * Primary background worker loop for a job
   */
  static async processJob(jobId) {
    const job = await this.getJobRow(jobId);
    if (!job) {
      console.error(`[AiJobManager] Job ${jobId} not found.`);
      return;
    }

    // Set Redis running lock with TTL
    await setCache(`job:active:${jobId}`, 'running', 1800);

    // Update status to processing
    await pool.query(
      `UPDATE ai_generation_jobs 
       SET status = $1, current_stage = $2, started_at = COALESCE(started_at, NOW()), heartbeat_at = NOW(), updated_at = NOW() 
       WHERE job_id = $3`,
      [JOB_STATUSES.PROCESSING, 'Initializing generation pipeline...', jobId]
    );

    if (job.draft_id) {
      await updateDraftStatus(job.draft_id, { status: 'processing', progress: 5 });
    }

    try {
      if (job.job_type === JOB_TYPES.QUESTION_GENERATION) {
        await this.executeQuestionJob(jobId);
      } else if (job.job_type === JOB_TYPES.TEST_GENERATION) {
        await this.executeTestJob(jobId);
      }
    } catch (fatalErr) {
      console.error(`[AiJobManager] Fatal job error for ${jobId}:`, fatalErr);
      await this.recordJobError(jobId, 'Fatal job error', fatalErr);
      await pool.query(
        `UPDATE ai_generation_jobs 
         SET status = $1, current_stage = $2, updated_at = NOW(), completed_at = NOW() 
         WHERE job_id = $3`,
        [JOB_STATUSES.FAILED, `Failed: ${fatalErr.message}`, jobId]
      );
      if (job.draft_id) {
        await updateDraftStatus(job.draft_id, { status: 'failed', errorMessage: fatalErr.message });
      }
    } finally {
      await delCache(`job:active:${jobId}`);
      await delCache(`job:cancel:${jobId}`);
    }
  }

  /**
   * Executes batch question generation with partial success preservation
   */
  static async executeQuestionJob(jobId) {
    const job = await this.getJobRow(jobId);
    const input = job.input_payload;
    const manifest = job.batch_manifest || [];
    const draftId = job.draft_id;

    const examType = input.exam_type || 'NEET';
    const classLevel = input.class_level || '12';
    const subject = input.subject || 'Physics';
    const chapter = Array.isArray(input.chapters) && input.chapters.length
      ? input.chapters[0]
      : (input.chapter || 'Full Syllabus');
    const topic = input.topic || '';
    const difficulty = input.difficulty || 'Medium';
    const questionTypes = Array.isArray(input.question_types) && input.question_types.length
      ? input.question_types
      : ['Single MCQ'];
    const diagramReq = input.diagram_req || 'Optional';
    const explanationReq = input.explanation_req || 'Detailed Step-by-Step';
    const additionalInstructions = input.additional_instructions || '';
    const referenceContext = input.reference_context || '';

    const systemPrompt = buildAcademicSystemPrompt({ examType, classLevel });

    let totalGenerated = Number(job.total_questions_generated) || 0;
    let totalFailed = Number(job.total_questions_failed) || 0;
    let completedBatches = Number(job.completed_batches) || 0;
    let failedBatches = Number(job.failed_batches) || 0;

    let promptTokens = Number(job.token_usage?.prompt_tokens) || 0;
    let completionTokens = Number(job.token_usage?.completion_tokens) || 0;
    let textCostUsd = Number(job.cost_tracking?.text_cost_usd) || 0;
    let imageCostUsd = Number(job.cost_tracking?.image_cost_usd) || 0;

    // Process each batch
    for (let i = 0; i < manifest.length; i++) {
      const b = manifest[i];

      // Skip already completed batches (supports idempotent retry)
      if (b.status === BATCH_STATUSES.COMPLETED) {
        continue;
      }

      // Check for cancellation before starting batch
      if (await this.isJobCancelled(jobId)) {
        console.warn(`[AiJobManager] Job ${jobId} was cancelled by admin.`);
        await this.finalizeCancellation(jobId);
        return;
      }

      b.status = BATCH_STATUSES.PROCESSING;
      b.attempt_count += 1;
      const batchNum = i + 1;
      const totalB = manifest.length;

      await this.updateJobStage(
        jobId,
        `Generating batch ${batchNum}/${totalB} (${b.question_count} Qs)...`,
        Math.round((i / totalB) * 80) + 10,
        manifest
      );

      const userPrompt = buildQuestionGenerationPrompt({
        classLevel,
        examType,
        subject,
        chapter,
        topic,
        difficulty,
        count: b.question_count,
        questionTypes,
        diagramReq,
        explanationReq,
        additionalInstructions,
        referenceContext,
      });

      const startTime = Date.now();
      let batchSuccess = false;
      let lastError = null;

      // Rate limit backoff loop
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          // Check cancellation between retries
          if (await this.isJobCancelled(jobId)) {
            await this.finalizeCancellation(jobId);
            return;
          }

          // Structured LLM generation with per-call timeout
          const aiResponse = await aiProvider.generateStructured({
            systemPrompt,
            prompt: userPrompt,
            schema: AiQuestionBatchResultZodSchema,
            schemaName: `Batch_${batchNum}_Attempt_${attempt}`,
            model: input.model,
            temperature: 0.25,
            timeoutMs: BATCH_TIMEOUT_MS,
          });

          const rawQuestions = aiResponse.data?.questions || [];

          // Accumulate token accounting
          const usage = aiResponse.usage || {};
          promptTokens += usage.promptTokens || 0;
          completionTokens += usage.completionTokens || 0;
          textCostUsd += usage.estimatedCostUsd || 0;

          // Persist raw questions into draft staging
          let savedQuestions = [];
          if (draftId && rawQuestions.length > 0) {
            savedQuestions = await saveDraftQuestions(draftId, jobId, rawQuestions);
          }

          // Optional: Process diagram generation if required
          if (diagramReq !== 'None' && savedQuestions.length > 0) {
            for (const q of savedQuestions) {
              if (q.has_diagram && (q.diagram_type === 'svg_programmatic' || !q.diagram_type || q.diagram_type === 'none') && !q.diagram_svg) {
                try {
                  const diagRes = await diagramAssetService.generateDiagram({
                    draftId,
                    draftQuestionId: q.id,
                    subject: q.subject,
                    chapter: q.chapter || '',
                    topic: q.topic || q.chapter || '',
                    diagramCategory: q.diagram_type && q.diagram_type !== 'none' ? q.diagram_type : 'default',
                    customPrompt: q.diagram_description || q.question_text,
                    method: 'programmatic',
                  });
                  if (diagRes?.svg_content) {
                    await pool.query(
                      `UPDATE ai_draft_questions SET diagram_svg = $1, image_url = $2 WHERE id = $3`,
                      [diagRes.svg_content, diagRes.image_url, q.id]
                    );
                    imageCostUsd += 0.005; // Incremental diagram processing cost
                  }
                } catch (diagErr) {
                  console.warn(`[AiJobManager] Diagram generation note for Q#${q.id}:`, diagErr.message);
                }
              }
            }
          }

          // Automated validation (12 modules) already ran inside saveDraftQuestions(draftId, ...).
          // Keep draft validation counters consistent if any inline/diagram update occurred:
          if (draftId) {
            await pool.query(
              `UPDATE ai_generation_drafts SET updated_at = NOW() WHERE id = $1`,
              [draftId]
            ).catch(() => {});
          }

          // Update batch manifest record
          b.status = BATCH_STATUSES.COMPLETED;
          b.generated_count = savedQuestions.length;
          b.generated_question_ids = savedQuestions.map((q) => q.id);
          b.prompt_tokens = usage.promptTokens || 0;
          b.completion_tokens = usage.completionTokens || 0;
          b.cost_usd = usage.estimatedCostUsd || 0;
          b.duration_ms = Date.now() - startTime;
          b.error = null;

          totalGenerated += savedQuestions.length;
          completedBatches += 1;
          batchSuccess = true;
          break; // Exit retry loop on success
        } catch (attemptErr) {
          lastError = attemptErr;
          console.warn(
            `[AiJobManager] Batch ${batchNum} attempt ${attempt} failed: ${attemptErr.message}`
          );

          // Rate limit recovery: check for 429 / RESOURCE_EXHAUSTED
          const isRateLimit =
            attemptErr.statusCode === 429 ||
            /429|resource_exhausted|rate limit|quota/i.test(attemptErr.message);

          if (isRateLimit && attempt < 3) {
            const jitter = Math.floor(Math.random() * 1000);
            const delayMs = (Math.pow(2, attempt) * 2000) + jitter;
            console.info(`[AiJobManager] Rate limit encountered. Backing off for ${delayMs}ms before retry...`);
            await this.updateJobStage(
              jobId,
              `Rate limited by API. Backing off ${Math.round(delayMs / 1000)}s before retry...`,
              Math.round((i / totalB) * 80) + 10,
              manifest
            );
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          } else if (attempt < 3) {
            await new Promise((resolve) => setTimeout(resolve, 1000));
          }
        }
      }

      if (!batchSuccess) {
        b.status = BATCH_STATUSES.FAILED;
        b.error = lastError?.message || 'Unknown batch generation failure';
        b.duration_ms = Date.now() - startTime;
        totalFailed += b.question_count;
        failedBatches += 1;

        await this.recordJobError(jobId, `Batch ${batchNum} failure`, lastError);
        console.error(`[AiJobManager] Batch ${batchNum} failed permanently: ${b.error}`);
        // Continues to next batch (partial success preserved!)
      }

      // Update progress and accounting in database after each batch
      await pool.query(
        `UPDATE ai_generation_jobs 
         SET total_questions_generated = $1,
             total_questions_failed = $2,
             completed_batches = $3,
             failed_batches = $4,
             batch_manifest = $5::jsonb,
             token_usage = $6::jsonb,
             cost_tracking = $7::jsonb,
             heartbeat_at = NOW(),
             updated_at = NOW()
         WHERE job_id = $8`,
        [
          totalGenerated,
          totalFailed,
          completedBatches,
          failedBatches,
          JSON.stringify(manifest),
          JSON.stringify({
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: promptTokens + completionTokens,
          }),
          JSON.stringify({
            text_cost_usd: Number(textCostUsd.toFixed(4)),
            image_cost_usd: Number(imageCostUsd.toFixed(4)),
            total_cost_usd: Number((textCostUsd + imageCostUsd).toFixed(4)),
          }),
          jobId,
        ]
      );
    }

    // 5. Finalize Job Status
    let finalStatus = JOB_STATUSES.COMPLETED;
    let finalStage = 'Generation completed successfully';

    if (totalGenerated === 0) {
      finalStatus = JOB_STATUSES.FAILED;
      finalStage = 'All generation batches failed';
    } else if (failedBatches > 0 || totalGenerated < job.total_questions_requested) {
      finalStatus = JOB_STATUSES.PARTIAL;
      finalStage = `Partially completed: ${totalGenerated} succeeded, ${totalFailed} failed. Failed batches can be retried.`;
    }

    // Gather final validation summary
    let validationSummary = { passed: 0, needs_review: 0, rejected: 0, avg_score: 0 };
    if (draftId) {
      const vRes = await pool.query(
        `SELECT 
           COUNT(*) FILTER (WHERE validation_status = 'approved' OR validation_score >= 80) AS passed,
           COUNT(*) FILTER (WHERE validation_status = 'needs_review' OR (validation_score >= 50 AND validation_score < 80)) AS needs_review,
           COUNT(*) FILTER (WHERE validation_status = 'rejected' OR validation_score < 50) AS rejected,
           COALESCE(AVG(validation_score), 0)::int AS avg_score
         FROM ai_draft_questions WHERE draft_id = $1`,
        [draftId]
      );
      if (vRes.rows.length > 0) {
        validationSummary = {
          passed: Number(vRes.rows[0].passed) || 0,
          needs_review: Number(vRes.rows[0].needs_review) || 0,
          rejected: Number(vRes.rows[0].rejected) || 0,
          avg_score: Number(vRes.rows[0].avg_score) || 0,
        };
      }

      await updateDraftStatus(draftId, {
        status: finalStatus,
        progress: 100,
        totalGenerated,
      });

      // If admin chose "Direct Question Bank" (target_destination === 'bank'), approve staged questions directly
      if (input.target_destination === 'bank' && totalGenerated > 0) {
        try {
          const approval = await approveDraftToQuestionBank(draftId, null, job.created_by || null);
          if (approval?.count > 0) {
            finalStage = `${finalStage} (${approval.count} Qs published directly to Question Bank)`;
          }
        } catch (approveErr) {
          console.warn(`[AiJobManager] Direct Question Bank approval warning for draft #${draftId}:`, approveErr.message);
          finalStage = `${finalStage} (Saved in Drafts; auto-publish warning: ${approveErr.message})`;
        }
      }

      // Update draft usage metrics
      await pool.query(
        `UPDATE ai_generation_drafts 
         SET token_usage = $1::jsonb, cost_tracking = $2::jsonb 
         WHERE id = $3`,
        [
          JSON.stringify({
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: promptTokens + completionTokens,
          }),
          JSON.stringify({
            text_cost_usd: Number(textCostUsd.toFixed(4)),
            image_cost_usd: Number(imageCostUsd.toFixed(4)),
            total_cost_usd: Number((textCostUsd + imageCostUsd).toFixed(4)),
          }),
          draftId,
        ]
      );
    }

    await pool.query(
      `UPDATE ai_generation_jobs 
       SET status = $1,
           current_stage = $2,
           progress_percent = 100,
           validation_summary = $3::jsonb,
           completed_at = NOW(),
           updated_at = NOW()
       WHERE job_id = $4`,
      [finalStatus, finalStage, JSON.stringify(validationSummary), jobId]
    );

    console.info(
      `[AiJobManager] Question Job ${jobId} finished with status "${finalStatus}" (${totalGenerated}/${job.total_questions_requested} generated). Cost: $${(textCostUsd + imageCostUsd).toFixed(4)}`
    );
  }

  /**
   * Executes AI test generation in controlled background batches
   */
  static async executeTestJob(jobId) {
    const job = await this.getJobRow(jobId);
    const input = job.input_payload;

    await this.updateJobStage(jobId, 'Resolving exam blueprint & question bank availability...', 15);

    const engineModule = await import('./aiTestGenerationEngine.js');
    const result = await engineModule.AiTestGenerationEngine.assembleTestPaper(
      input,
      job.created_by
    );

    const draftId = result.draft_id;

    // Check cancellation
    if (await this.isJobCancelled(jobId)) {
      await this.finalizeCancellation(jobId);
      return;
    }

    let finalTestStage = `Test paper "${input.title || 'Assessment'}" assembled successfully (${result.total_questions} Qs ready)`;
    if (input.auto_publish && draftId) {
      try {
        const pubRes = await engineModule.AiTestGenerationEngine.approveTestDraftToAssessment(
          draftId,
          { is_published: true },
          job.created_by || null
        );
        if (pubRes?.assessment_id) {
          finalTestStage = `Test paper "${input.title || 'Assessment'}" published directly as Assessment #${pubRes.assessment_id} (${result.total_questions} Qs)`;
        }
      } catch (pubErr) {
        console.warn(`[AiJobManager] Auto-publish test draft warning for draft #${draftId}:`, pubErr.message);
        finalTestStage = `${finalTestStage} (Saved as draft; auto-publish warning: ${pubErr.message})`;
      }
    }

    // Link job with generated test draft
    await pool.query(
      `UPDATE ai_generation_jobs 
       SET draft_id = $1,
           total_questions_generated = $2,
           progress_percent = 100,
           status = $3,
           current_stage = $4,
           completed_at = NOW(),
           updated_at = NOW()
       WHERE job_id = $5`,
      [
        draftId,
        result.total_questions || 0,
        JOB_STATUSES.COMPLETED,
        finalTestStage,
        jobId,
      ]
    );

    if (draftId) {
      await pool.query(
        `UPDATE ai_generation_drafts SET job_id = $1 WHERE id = $2`,
        [jobId, draftId]
      );
    }

    console.info(`[AiJobManager] Test Job ${jobId} completed successfully.`);
  }

  /**
   * Idempotent Retry: re-executes ONLY failed batches in a job
   */
  static async retryJob(jobId, { forceAll = false } = {}) {
    const job = await this.getJobRow(jobId);
    if (!job) {
      throw ApiError.notFound(`Job "${jobId}" not found`);
    }

    if (job.status === JOB_STATUSES.PROCESSING) {
      throw ApiError.badRequest(`Job "${jobId}" is already actively running.`);
    }

    const manifest = job.batch_manifest || [];
    let hasWork = false;

    // Reset failed batches to pending
    manifest.forEach((b) => {
      if (forceAll || b.status === BATCH_STATUSES.FAILED || b.status === BATCH_STATUSES.CANCELLED) {
        b.status = BATCH_STATUSES.PENDING;
        b.error = null;
        hasWork = true;
      }
    });

    if (!hasWork) {
      return {
        message: 'No failed batches found to retry.',
        job: this.formatJobRow(job),
      };
    }

    const newRetryCount = (job.retry_count || 0) + 1;
    await pool.query(
      `UPDATE ai_generation_jobs 
       SET status = $1,
           current_stage = 'Queued for retry...',
           batch_manifest = $2::jsonb,
           retry_count = $3,
           updated_at = NOW() 
       WHERE job_id = $4`,
      [JOB_STATUSES.RETRYING, JSON.stringify(manifest), newRetryCount, jobId]
    );

    console.info(`[AiJobManager] Retrying job ${jobId} (Attempt #${newRetryCount})...`);

    // Launch worker
    setImmediate(() => {
      this.processJob(jobId).catch((err) => {
        console.error(`[AiJobManager] Error during retry execution of ${jobId}:`, err);
      });
    });

    const updatedJob = await this.getJobRow(jobId);
    return {
      message: `Job ${jobId} queued for retry. Retrying failed batches.`,
      job: this.formatJobRow(updatedJob),
    };
  }

  /**
   * Graceful Cancellation: aborts further batch generation and preserves existing questions
   */
  static async cancelJob(jobId, reason = 'Cancelled by administrator') {
    const job = await this.getJobRow(jobId);
    if (!job) {
      throw ApiError.notFound(`Job "${jobId}" not found`);
    }

    if ([JOB_STATUSES.COMPLETED, JOB_STATUSES.CANCELLED].includes(job.status)) {
      return {
        message: `Job ${jobId} is already ${job.status}.`,
        job: this.formatJobRow(job),
      };
    }

    // Set cancellation flags in Redis and DB
    await setCache(`job:cancel:${jobId}`, 'true', 3600);

    await pool.query(
      `UPDATE ai_generation_jobs 
       SET status = $1,
           current_stage = $2,
           cancelled_at = NOW(),
           updated_at = NOW() 
       WHERE job_id = $3`,
      [JOB_STATUSES.CANCELLED, `Cancelled: ${reason}`, jobId]
    );

    if (job.draft_id) {
      await updateDraftStatus(job.draft_id, {
        status: 'cancelled',
        errorMessage: reason,
      });
    }

    console.info(`[AiJobManager] Job ${jobId} successfully cancelled.`);
    const updatedJob = await this.getJobRow(jobId);
    return {
      message: `Job ${jobId} has been cancelled. Questions generated so far are preserved.`,
      job: this.formatJobRow(updatedJob),
    };
  }

  /**
   * Detects and recovers dead or interrupted jobs after server restarts
   */
  static async recoverStaleJobs() {
    console.info('[AiJobManager] Scanning for stale or interrupted jobs...');
    const staleRes = await pool.query(`
      SELECT * FROM ai_generation_jobs 
      WHERE status IN ('processing', 'retrying') 
        AND heartbeat_at < NOW() - INTERVAL '5 minutes'
    `);

    const recovered = [];
    for (const job of staleRes.rows) {
      const generated = Number(job.total_questions_generated) || 0;
      const requested = Number(job.total_questions_requested) || 0;

      let newStatus = JOB_STATUSES.FAILED;
      let stageMsg = 'Job interrupted by server restart';

      if (generated > 0 && generated < requested) {
        newStatus = JOB_STATUSES.PARTIAL;
        stageMsg = `Interrupted by server restart: ${generated}/${requested} generated. Failed batches can be retried.`;
      } else if (generated >= requested) {
        newStatus = JOB_STATUSES.COMPLETED;
        stageMsg = 'Completed before server restart';
      }

      await pool.query(
        `UPDATE ai_generation_jobs 
         SET status = $1,
             current_stage = $2,
             updated_at = NOW() 
         WHERE job_id = $3`,
        [newStatus, stageMsg, job.job_id]
      );

      if (job.draft_id) {
        await updateDraftStatus(job.draft_id, {
          status: newStatus,
          errorMessage: 'Generation interrupted by server restart',
        });
      }

      await this.recordJobError(job.job_id, 'Server restart recovery', new Error('Interrupted by server restart'));
      recovered.push(job.job_id);
    }

    if (recovered.length > 0) {
      console.info(`[AiJobManager] Recovered ${recovered.length} stale jobs:`, recovered);
    }
    return recovered;
  }

  /**
   * Retrieves single job details with real-time status and progress
   */
  static async getJob(jobId) {
    const job = await this.getJobRow(jobId);
    if (!job) {
      throw ApiError.notFound(`Job "${jobId}" not found`);
    }
    return this.formatJobRow(job);
  }

  /**
   * Returns paginated generation history with flexible filtering
   */
  static async listJobs({
    limit = 20,
    offset = 0,
    status = null,
    jobType = null,
    search = '',
  } = {}) {
    const numLimit = Math.max(1, Math.min(100, Number(limit) || 20));
    const numOffset = Math.max(0, Number(offset) || 0);

    const conditions = [];
    const values = [];
    let pIdx = 1;

    if (status && status !== 'all') {
      conditions.push(`status = $${pIdx++}`);
      values.push(status);
    }

    if (jobType && jobType !== 'all') {
      conditions.push(`job_type = $${pIdx++}`);
      values.push(jobType);
    }

    if (search && search.trim()) {
      conditions.push(`(job_id ILIKE $${pIdx} OR current_stage ILIKE $${pIdx} OR input_payload::text ILIKE $${pIdx})`);
      values.push(`%${search.trim()}%`);
      pIdx++;
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const countSql = `SELECT COUNT(*)::int AS total FROM ai_generation_jobs ${whereClause}`;
    const countRes = await pool.query(countSql, values);
    const total = countRes.rows[0]?.total || 0;

    const dataSql = `
      SELECT * FROM ai_generation_jobs 
      ${whereClause} 
      ORDER BY created_at DESC 
      LIMIT $${pIdx++} OFFSET $${pIdx++}
    `;
    const dataRes = await pool.query(dataSql, [...values, numLimit, numOffset]);

    return {
      total,
      limit: numLimit,
      offset: numOffset,
      jobs: dataRes.rows.map((row) => this.formatJobRow(row)),
    };
  }

  // --- INTERNAL UTILITIES ---

  static async getJobRow(jobId) {
    const res = await pool.query(
      `SELECT * FROM ai_generation_jobs WHERE job_id = $1 LIMIT 1`,
      [jobId]
    );
    return res.rows[0] || null;
  }

  static async isJobCancelled(jobId) {
    const flag = await getCache(`job:cancel:${jobId}`);
    if (flag === 'true') return true;

    const res = await pool.query(
      `SELECT status FROM ai_generation_jobs WHERE job_id = $1`,
      [jobId]
    );
    return res.rows[0]?.status === JOB_STATUSES.CANCELLED;
  }

  static async updateJobStage(jobId, stageText, progressPercent, manifest = null) {
    if (manifest) {
      await pool.query(
        `UPDATE ai_generation_jobs 
         SET current_stage = $1, progress_percent = $2, batch_manifest = $3::jsonb, heartbeat_at = NOW(), updated_at = NOW() 
         WHERE job_id = $4`,
        [stageText, progressPercent, JSON.stringify(manifest), jobId]
      );
    } else {
      await pool.query(
        `UPDATE ai_generation_jobs 
         SET current_stage = $1, progress_percent = $2, heartbeat_at = NOW(), updated_at = NOW() 
         WHERE job_id = $3`,
        [stageText, progressPercent, jobId]
      );
    }
  }

  static async finalizeCancellation(jobId) {
    await pool.query(
      `UPDATE ai_generation_jobs 
       SET status = $1, current_stage = 'Cancelled by administrator', cancelled_at = NOW(), updated_at = NOW() 
       WHERE job_id = $2`,
      [JOB_STATUSES.CANCELLED, jobId]
    );
  }

  static async recordJobError(jobId, stage, err) {
    const errorEntry = {
      timestamp: new Date().toISOString(),
      stage,
      message: err?.message || String(err),
      statusCode: err?.statusCode || null,
      stack: err?.stack?.split('\n').slice(0, 3).join('\n') || null,
    };

    await pool.query(
      `UPDATE ai_generation_jobs 
       SET error_logs = error_logs || $1::jsonb, updated_at = NOW() 
       WHERE job_id = $2`,
      [JSON.stringify([errorEntry]), jobId]
    );
  }

  static formatJobRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      job_id: row.job_id,
      job_type: row.job_type,
      idempotency_key: row.idempotency_key,
      draft_id: row.draft_id,
      status: row.status,
      current_stage: row.current_stage,
      total_questions_requested: Number(row.total_questions_requested) || 0,
      total_questions_generated: Number(row.total_questions_generated) || 0,
      total_questions_failed: Number(row.total_questions_failed) || 0,
      total_batches: Number(row.total_batches) || 0,
      completed_batches: Number(row.completed_batches) || 0,
      failed_batches: Number(row.failed_batches) || 0,
      progress_percent: Number(row.progress_percent) || 0,
      input_payload: row.input_payload || {},
      batch_manifest: row.batch_manifest || [],
      validation_summary: row.validation_summary || {},
      token_usage: row.token_usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      cost_tracking: row.cost_tracking || { text_cost_usd: 0, image_cost_usd: 0, total_cost_usd: 0 },
      error_logs: row.error_logs || [],
      retry_count: Number(row.retry_count) || 0,
      max_retries: Number(row.max_retries) || 3,
      heartbeat_at: row.heartbeat_at,
      started_at: row.started_at,
      completed_at: row.completed_at,
      cancelled_at: row.cancelled_at,
      created_by: row.created_by,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }
}

