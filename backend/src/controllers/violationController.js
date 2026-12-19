import { query, withTransaction } from '../config/db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { finalizeAttempt } from './attemptController.js';

/**
 * POST /api/attempts/:id/violation   body: { violation_type }
 * Logs the violation, increments the counter, and auto-submits when the
 * configured warning limit is exceeded.
 */
export const logViolation = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { violation_type } = req.body;

  const result = await withTransaction(async (client) => {
    const attemptRes = await client.query('SELECT * FROM attempts WHERE id = $1 FOR UPDATE', [id]);
    const attempt = attemptRes.rows[0];
    if (!attempt) throw ApiError.notFound('Attempt not found');
    if (attempt.candidate_id !== req.user.id) throw ApiError.forbidden('This is not your attempt');
    if (attempt.status !== 'in_progress') {
      return { alreadyClosed: true, violation_count: attempt.violation_count };
    }

    let maxViolations = 5;
    const aRes = await client.query('SELECT max_violations FROM assessments WHERE id = $1', [
      attempt.assessment_id,
    ]);
    if (aRes.rows.length > 0 && aRes.rows[0].max_violations !== null && aRes.rows[0].max_violations !== undefined) {
      maxViolations = Number(aRes.rows[0].max_violations);
    } else {
      const tRes = await client.query('SELECT max_violations FROM tests WHERE id = $1', [
        attempt.assessment_id,
      ]).catch(() => ({ rows: [] }));
      if (tRes.rows.length > 0 && tRes.rows[0].max_violations !== null && tRes.rows[0].max_violations !== undefined) {
        maxViolations = Number(tRes.rows[0].max_violations);
      }
    }

    // Deduplicate burst browser events from a single tab/window switch (e.g. blur + visibilitychange + fullscreenchange)
    const lastViolationRes = await client.query(
      'SELECT created_at FROM violations WHERE attempt_id = $1 ORDER BY id DESC LIMIT 1',
      [id]
    );
    const lastCreatedAt = lastViolationRes.rows[0]?.created_at;
    if (lastCreatedAt && Date.now() - new Date(lastCreatedAt).getTime() < 2000) {
      return {
        deduplicated: true,
        violation_count: attempt.violation_count,
        max_violations: maxViolations,
      };
    }

    await client.query(
      `INSERT INTO violations (attempt_id, candidate_id, violation_type)
       VALUES ($1,$2,$3)`,
      [id, req.user.id, violation_type]
    );

    const upd = await client.query(
      'UPDATE attempts SET violation_count = violation_count + 1 WHERE id = $1 RETURNING violation_count, assessment_id',
      [id]
    );
    const violationCount = upd.rows[0].violation_count;

    return { violation_count: violationCount, max_violations: maxViolations };
  });

  if (result.alreadyClosed || result.deduplicated) {
    return res.json({
      violation_count: result.violation_count,
      max_violations: result.max_violations ?? 5,
      autoSubmitted: false,
      ...(result.deduplicated ? { deduplicated: true } : {}),
    });
  }

  // When student violates the admin-configured limit (if max_violations > 0), auto-submit attempt
  const shouldAutoSubmit = result.max_violations > 0 && result.violation_count >= result.max_violations;
  let autoSubmitted = false;
  if (shouldAutoSubmit) {
    try {
      await finalizeAttempt(id, 'auto_submitted');
      autoSubmitted = true;
    } catch (finalizeErr) {
      console.error('[logViolation] Failed to auto-finalize attempt after exceeding max_violations:', finalizeErr);
    }
  }

  res.json({
    violation_count: result.violation_count,
    max_violations: result.max_violations,
    autoSubmitted,
  });
});
