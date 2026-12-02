import { query } from '../config/db.js';
import { ApiError } from '../utils/ApiError.js';
import { delCache, getCache, setCache, redisClient, isRedisConnected } from '../config/redis.js';
import { invalidateExamPaperCache, invalidateQuestionMeta } from './examCacheService.js';

const TRACKED_FIELDS = [
  'question_type',
  'question_text',
  'options',
  'correct_index',
  'correct_indices',
  'numeric_answer',
  'numerical_tolerance',
  'assertion_text',
  'reason_text',
  'marks',
  'solution',
  'image_url',
  'solution_image_url',
  'chapter',
  'topic',
  'subject',
  'category',
  'difficulty',
  'exam_type',
  'status',
];

const QB_VERSION_CACHE_KEY = 'cache:qb:version';
let localQbCacheVersion = 25;
let persistenceSchemaReadyPromise = null;

export const QUESTION_PERSISTENCE_DDL = `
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
`;

export function resetPersistenceSchemaMemoForTest() {
  persistenceSchemaReadyPromise = null;
}

export async function ensureQuestionPersistenceSchema(executor = query) {
  if (!persistenceSchemaReadyPromise) {
    persistenceSchemaReadyPromise = Promise.resolve()
      .then(() => executor(QUESTION_PERSISTENCE_DDL))
      .catch(() => {});
  }
  return persistenceSchemaReadyPromise;
}

const canonicalForCompare = (val) => {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') {
    const t = val.trim();
    if ((t.startsWith('[') && t.endsWith(']')) || (t.startsWith('{') && t.endsWith('}'))) {
      try {
        return JSON.stringify(JSON.parse(t));
      } catch (_) {
        return t;
      }
    }
    return t;
  }
  if (typeof val === 'object') {
    try {
      return JSON.stringify(val);
    } catch (_) {
      return String(val);
    }
  }
  return String(val);
};

export function diffQuestionFields(existingRow = {}, nextValues = {}) {
  const modifiedFields = [];
  const previousValues = {};
  const newValues = {};

  for (const field of TRACKED_FIELDS) {
    if (!(field in nextValues) || nextValues[field] === undefined) continue;
    const prevRaw = existingRow[field] ?? null;
    const nextRaw = nextValues[field] ?? null;
    if (canonicalForCompare(prevRaw) !== canonicalForCompare(nextRaw)) {
      modifiedFields.push(field);
      previousValues[field] = prevRaw;
      newValues[field] = nextRaw;
    }
  }

  return {
    modifiedFields,
    previousValues,
    newValues,
    previousImageUrl: existingRow.image_url || null,
    newImageUrl: nextValues.image_url !== undefined ? (nextValues.image_url || null) : (existingRow.image_url || null),
    previousSolutionImageUrl: existingRow.solution_image_url || null,
    newSolutionImageUrl: nextValues.solution_image_url !== undefined
      ? (nextValues.solution_image_url || null)
      : (existingRow.solution_image_url || null),
  };
}

export function mergeModifiedFields(existingFields, newlyModified = []) {
  const arr = Array.isArray(existingFields)
    ? existingFields
    : (typeof existingFields === 'string' ? (() => { try { return JSON.parse(existingFields); } catch (_) { return []; } })() : []);
  return Array.from(new Set([...arr.filter(Boolean), ...newlyModified.filter(Boolean)]));
}

/**
 * Optimistic concurrency guard: prevents stale admin tabs or out-of-order writes
 * from overwriting newer committed question edits or diagram replacements.
 */
export function assertOptimisticVersion(existingRow, { version, expected_version, client_updated_at } = {}) {
  if (!existingRow) return;

  const expectedVer = expected_version ?? version;
  const currentVer = Number(existingRow.version || 1);

  if (expectedVer !== undefined && expectedVer !== null && expectedVer !== '') {
    const parsedExpected = Number(expectedVer);
    if (Number.isFinite(parsedExpected) && parsedExpected !== currentVer) {
      const err = ApiError.conflict(
        `This question was updated in another session (current v${currentVer}, your copy v${parsedExpected}). Refreshing latest version before saving.`
      );
      err.details = {
        code: 'STALE_QUESTION_VERSION',
        current_version: currentVer,
        expected_version: parsedExpected,
        current_updated_at: existingRow.updated_at || null,
      };
      throw err;
    }
  } else if (client_updated_at && existingRow.updated_at) {
    const clientTs = new Date(client_updated_at).getTime();
    const dbTs = new Date(existingRow.updated_at).getTime();
    if (Number.isFinite(clientTs) && Number.isFinite(dbTs) && dbTs - clientTs > 1500) {
      const err = ApiError.conflict(
        'This question has newer committed changes on the server. Please refresh to load the latest edits.'
      );
      err.details = {
        code: 'STALE_QUESTION_TIMESTAMP',
        current_version: currentVer,
        current_updated_at: existingRow.updated_at,
      };
      throw err;
    }
  }
}

export async function recordQuestionAudit(executor, {
  entity_type,
  entity_id,
  assessment_id = null,
  admin_user_id = null,
  source = 'admin',
  version_before = 1,
  version_after = 1,
  modified_fields = [],
  previous_values = {},
  new_values = {},
  previous_image_url = null,
  new_image_url = null,
  previous_solution_image_url = null,
  new_solution_image_url = null,
}) {
  const runQuery = typeof executor === 'function' ? executor : (sql, params) => executor.query(sql, params);
  await runQuery(
    `INSERT INTO question_audit_logs (
       entity_type, entity_id, assessment_id, admin_user_id, source,
       version_before, version_after, modified_fields,
       previous_values, new_values,
       previous_image_url, new_image_url,
       previous_solution_image_url, new_solution_image_url
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12,$13,$14)`,
    [
      entity_type,
      Number(entity_id),
      assessment_id ? Number(assessment_id) : null,
      admin_user_id && !isNaN(Number(admin_user_id)) ? Number(admin_user_id) : null,
      source,
      version_before,
      version_after,
      JSON.stringify(modified_fields || []),
      JSON.stringify(previous_values || {}),
      JSON.stringify(new_values || {}),
      previous_image_url,
      new_image_url,
      previous_solution_image_url,
      new_solution_image_url,
    ]
  ).catch(() => {});
}

export async function getQuestionBankCacheVersion() {
  if (isRedisConnected && redisClient) {
    try {
      const val = await redisClient.get(QB_VERSION_CACHE_KEY);
      if (val && !isNaN(Number(val))) {
        localQbCacheVersion = Math.max(localQbCacheVersion, Number(val));
        return localQbCacheVersion;
      }
      // SET NX ensures concurrent instances never overwrite an already-bumped version
      await redisClient.set(QB_VERSION_CACHE_KEY, String(localQbCacheVersion), 'NX');
      const after = await redisClient.get(QB_VERSION_CACHE_KEY);
      if (after && !isNaN(Number(after))) {
        localQbCacheVersion = Math.max(localQbCacheVersion, Number(after));
        return localQbCacheVersion;
      }
    } catch (_) {
      // Fall back to in-process version below
    }
  } else {
    const cachedVer = await Promise.resolve(getCache(QB_VERSION_CACHE_KEY)).catch(() => null);
    if (cachedVer && !isNaN(Number(cachedVer))) {
      localQbCacheVersion = Math.max(localQbCacheVersion, Number(cachedVer));
    }
  }
  return localQbCacheVersion;
}

export async function bumpQuestionBankCacheVersion() {
  localQbCacheVersion += 1;
  if (isRedisConnected && redisClient) {
    try {
      let next = await redisClient.incr(QB_VERSION_CACHE_KEY);
      if (next && Number(next) < localQbCacheVersion) {
        next = await redisClient.incrby(QB_VERSION_CACHE_KEY, localQbCacheVersion - Number(next));
      }
      if (next && !isNaN(Number(next))) {
        localQbCacheVersion = Math.max(localQbCacheVersion, Number(next));
      }
    } catch (_) {
      // Fallback handled by in-memory cache set below
    }
  }
  await Promise.resolve(setCache(QB_VERSION_CACHE_KEY, localQbCacheVersion, 86400 * 30)).catch(() => {});
  return localQbCacheVersion;
}

export async function invalidateAllQuestionCaches({ assessmentIds = [], questionIds = [], categories = [] } = {}) {
  await bumpQuestionBankCacheVersion().catch(() => {});

  const safeDel = (pattern) => Promise.resolve(delCache(pattern)).catch(() => {});

  const delTasks = [
    safeDel('cache:qb:*'),
    safeDel('cache:qb:list:*'),
    safeDel('cache:qb:categories:*'),
    safeDel('cache:qb:questions:all'),
    safeDel('cache:qb:categories'),
    safeDel('cache:exam:*'),
    safeDel('exam_paper:*'),
  ];

  for (const cat of categories) {
    if (cat) delTasks.push(safeDel(`cache:qb:questions:${cat}`));
  }
  for (const aId of assessmentIds) {
    if (aId) delTasks.push(Promise.resolve(invalidateExamPaperCache(aId)).catch(() => {}));
  }
  for (const qId of questionIds) {
    if (qId) delTasks.push(Promise.resolve(invalidateQuestionMeta(qId)).catch(() => {}));
  }

  await Promise.all(delTasks);
}
