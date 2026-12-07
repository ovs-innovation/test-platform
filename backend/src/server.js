import './utils/polyfills.js';
import app from './app.js';
import { env } from './config/env.js';
import { pool } from './config/db.js';
import { verifySmtpConnection } from './utils/email.js';
import { initScheduler } from './jobs/scheduler.js';
import { startPaymentReconciliationCron } from './jobs/reconcilePayments.js';
import { AiJobManager } from './services/ai/aiJobManager.js';
import { ensurePaperCheckingSchema } from './services/paperChecking/schemaHelper.js';

const LISTEN_RETRIES = 15;
const LISTEN_RETRY_MS = 400;
const SHUTDOWN_FORCE_MS = 2500;

function listenWithRetry(port) {
  return new Promise((resolve, reject) => {
    const tryListen = (attempt) => {
      const server = app.listen(port, '0.0.0.0');

      // Extended timeouts to handle AI Vision PDF processing of large exam papers (up to 100MB)
      server.requestTimeout = 900000; // 15 minutes
      server.headersTimeout = 905000; // 15 minutes + 5 seconds
      server.timeout = 900000; // 15 minutes
      server.keepAliveTimeout = 65000; // 65 seconds

      server.once('listening', () => resolve(server));

      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && attempt < LISTEN_RETRIES) {
          // eslint-disable-next-line no-console
          console.warn(
            `[server] Port ${port} busy (restart in progress?). Retry ${attempt + 1}/${LISTEN_RETRIES}...`
          );
          server.close(() => {
            setTimeout(() => tryListen(attempt + 1), LISTEN_RETRY_MS);
          });
          return;
        }
        reject(err);
      });
    };

    tryListen(0);
  });
}

function attachShutdown(server) {
  let shuttingDown = false;

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    // eslint-disable-next-line no-console
    console.log(`\n[server] ${signal} received, shutting down...`);

    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }

    const forceTimer = setTimeout(() => {
      // eslint-disable-next-line no-console
      console.warn('[server] Forced shutdown — port release');
      process.exit(0);
    }, SHUTDOWN_FORCE_MS);
    forceTimer.unref();

    server.close(async () => {
      clearTimeout(forceTimer);
      try {
        await pool.end();
      } catch {
        // pool may already be closed on rapid restart
      }
      process.exit(0);
    });
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  // node --watch on Windows may not deliver SIGTERM reliably
  if (process.platform === 'win32') {
    process.once('SIGHUP', () => shutdown('SIGHUP'));
  }
}

// Global process error handlers to prevent abrupt crashes on background tasks
process.on('unhandledRejection', (reason, promise) => {
  // eslint-disable-next-line no-console
  console.error('[server] Unhandled Promise Rejection at:', promise, 'reason:', reason?.message || reason);
});

process.on('uncaughtException', (err) => {
  // eslint-disable-next-line no-console
  console.error('[server] Uncaught Exception:', err?.message || err, err?.stack);
});

const start = async () => {
  let dbConnected = false;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await pool.query('SELECT 1');
      // eslint-disable-next-line no-console
      console.log('[db] Connected to PostgreSQL.');
      dbConnected = true;
      break;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(`[db] PostgreSQL connection attempt ${attempt}/5 failed (${err.message}). Retrying in 1s...`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  if (!dbConnected) {
    // eslint-disable-next-line no-console
    console.warn('[db] Could not connect to PostgreSQL after 5 retries. Starting server in fallback mode...');
  } else {
    // Initialize background cron scheduler for AI booster tests
    initScheduler();
    // Initialize background payment reconciliation cron
    startPaymentReconciliationCron();
    // Recover any interrupted AI generation jobs from prior server restarts
    AiJobManager.recoverStaleJobs().catch((err) => {
      console.warn('[AiJobManager] Stale jobs recovery notice:', err.message);
    });
    // Enforce non-destructive schema readiness (NEVER reset marks or overwrite existing admin question edits)
    pool.query(`
      ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS exam_type VARCHAR(50) DEFAULT 'NEET';
      CREATE INDEX IF NOT EXISTS idx_question_bank_exam_type ON question_bank(exam_type);
      ALTER TABLE tests ADD COLUMN IF NOT EXISTS class_level VARCHAR(50);
      ALTER TABLE assessments ADD COLUMN IF NOT EXISTS class_level VARCHAR(50);
      CREATE INDEX IF NOT EXISTS idx_tests_class_level ON tests(class_level);
      CREATE INDEX IF NOT EXISTS idx_assessments_class_level ON assessments(class_level);
      ALTER TABLE tests ADD COLUMN IF NOT EXISTS exam_type VARCHAR(50) DEFAULT 'NEET';
      ALTER TABLE assessments ADD COLUMN IF NOT EXISTS exam_type VARCHAR(50) DEFAULT 'NEET';
      CREATE INDEX IF NOT EXISTS idx_tests_exam_type ON tests(exam_type);
      CREATE INDEX IF NOT EXISTS idx_assessments_exam_type ON assessments(exam_type);
      ALTER TABLE institutions ADD COLUMN IF NOT EXISTS question_bank_access BOOLEAN DEFAULT FALSE;
      ALTER TABLE institutions ADD COLUMN IF NOT EXISTS question_bank_exams JSONB DEFAULT '["NEET","JEE"]'::jsonb;
      ALTER TABLE institutions ADD COLUMN IF NOT EXISTS login_hero_image_url TEXT;
      ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS is_manually_edited BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS manual_edited_at TIMESTAMPTZ;
      ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS manual_edited_by INTEGER;
      ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS manual_edited_fields JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS image_public_id TEXT;
      ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS solution_image_public_id TEXT;
      ALTER TABLE question_bank ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
      ALTER TABLE questions ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE questions ADD COLUMN IF NOT EXISTS is_manually_edited BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE questions ADD COLUMN IF NOT EXISTS manual_edited_at TIMESTAMPTZ;
      ALTER TABLE questions ADD COLUMN IF NOT EXISTS manual_edited_by INTEGER;
      ALTER TABLE questions ADD COLUMN IF NOT EXISTS manual_edited_fields JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE questions ADD COLUMN IF NOT EXISTS image_public_id TEXT;
      ALTER TABLE questions ADD COLUMN IF NOT EXISTS solution_image_public_id TEXT;
      ALTER TABLE questions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
      CREATE TABLE IF NOT EXISTS question_audit_logs (
        id BIGSERIAL PRIMARY KEY,
        entity_type VARCHAR(30) NOT NULL,
        entity_id INTEGER NOT NULL,
        assessment_id INTEGER,
        admin_user_id INTEGER,
        source VARCHAR(40) NOT NULL DEFAULT 'admin',
        version_before INTEGER,
        version_after INTEGER,
        modified_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
        previous_values JSONB NOT NULL DEFAULT '{}'::jsonb,
        new_values JSONB NOT NULL DEFAULT '{}'::jsonb,
        previous_image_url TEXT,
        new_image_url TEXT,
        previous_solution_image_url TEXT,
        new_solution_image_url TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `).catch(() => {});
    ensurePaperCheckingSchema(pool).catch((err) => {
      console.warn('[PaperChecking] Schema readiness notice:', err.message);
    });
  }

  // Asynchronously verify SMTP connection without blocking server startup
  verifySmtpConnection().then((emailOk) => {
    if (!emailOk) {
      // eslint-disable-next-line no-console
      console.warn('[email] Email service initialized with warnings. Verify SMTP credentials if sending emails.');
    }
  }).catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[email] Email initialization check error:', err.message);
  });

  try {
    const server = await listenWithRetry(env.port);
    attachShutdown(server);
    // eslint-disable-next-line no-console
    console.log(`[server] API running at http://localhost:${env.port} (${env.nodeEnv})`);

    // Auto-sync JEE Physics questions in the background without delaying server startup
    setTimeout(async () => {
      try {
        const chkRes = await pool.query(
          "SELECT COUNT(*)::int as count FROM question_bank WHERE UPPER(COALESCE(exam_type, 'NEET')) = 'JEE' AND LOWER(category) = 'physics'"
        );
        if ((chkRes.rows[0]?.count || 0) === 0) {
          // eslint-disable-next-line no-console
          console.log('[server] JEE Physics question bank is empty (0 rows). Auto-syncing in background...');
          const { syncAllJeePhysicsChapters } = await import('../scripts/sync_all_jee_physics_chapters.mjs');
          await syncAllJeePhysicsChapters(pool).catch((e) => console.warn('[server] JEE Physics sync note:', e.message));
        }
      } catch (err) {
        console.warn('[server] JEE Physics check note:', err?.message || err);
      }
    }, 6000);
  } catch (err) {
    if (err.code === 'EADDRINUSE') {
      // eslint-disable-next-line no-console
      console.error(
        `[server] Port ${env.port} is still in use after ${LISTEN_RETRIES} retries.\n` +
        '  Stop other backend terminals (npm start / npm run dev) and run only one:\n' +
        '  npm run dev'
      );
    } else {
      // eslint-disable-next-line no-console
      console.error('[server] Failed to start:', err.message);
    }
    process.exit(1);
  }
};

start();
