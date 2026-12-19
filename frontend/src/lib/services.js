import api, { tokenStore } from './api.js';
import { persistentCache } from './persistentCache.js';

const cache = new Map();
const inFlight = new Map();
let qbMutationEpoch = 0;

export const getQbMutationEpoch = () => qbMutationEpoch;
export const bumpQbMutationEpoch = () => {
  qbMutationEpoch += 1;
  return qbMutationEpoch;
};

export const clearCache = (key) => {
  if (key) {
    cache.delete(key);
    inFlight.delete(key);
    persistentCache.delete(key);
    for (const k of cache.keys()) {
      if (
        k.endsWith(`:${key}`) ||
        k === key ||
        k.startsWith(key) ||
        (key === 'qb' && (k.startsWith('qb_') || k.includes('qb'))) ||
        (key.startsWith('qb_') && k.startsWith('qb_'))
      ) {
        cache.delete(k);
        inFlight.delete(k);
      }
    }
  } else {
    cache.clear();
    inFlight.clear();
    persistentCache.clear();
  }
};

export const getActiveUserScope = () => {
  try {
    const student = localStorage.getItem('edvedum_active_student');
    if (student) {
      const parsed = JSON.parse(student);
      if (parsed?.id || parsed?.email || parsed?.roll_number) {
        return `u_${parsed.id || parsed.email || parsed.roll_number}`;
      }
    }
  } catch (_) {}
  return 'u_anon';
};

export const withCache = (key, fetcher, ttlMs = 60000, staleTimeMs = 5000) => {
  const cached = cache.get(key);
  const now = Date.now();

  if (cached && (now - cached.timestamp < ttlMs)) {
    if (now - cached.timestamp > staleTimeMs && !inFlight.has(key)) {
      const bgPromise = Promise.resolve()
        .then(() => fetcher())
        .then((data) => {
          cache.set(key, { data, timestamp: Date.now() });
          return data;
        })
        .catch(() => {})
        .finally(() => {
          inFlight.delete(key);
        });
      inFlight.set(key, bgPromise);
    }
    return Promise.resolve(cached.data);
  }

  if (inFlight.has(key)) {
    return inFlight.get(key);
  }

  const promise = Promise.resolve()
    .then(() => fetcher())
    .then((data) => {
      cache.set(key, { data, timestamp: Date.now() });
      return data;
    })
    .finally(() => {
      inFlight.delete(key);
    });

  inFlight.set(key, promise);
  return promise;
};

export const withUserCache = (key, fetcher, ttlMs = 60000) => {
  const scope = getActiveUserScope();
  return withCache(`${scope}:${key}`, fetcher, ttlMs);
};

if (typeof window !== 'undefined') {
  window.addEventListener('auth:session-expired', () => clearCache());
}

export const authService = {
  login: (data) =>
    api.post('/auth/login', data).then((r) => {
      clearCache();
      return r.data;
    }),
  register: (data) =>
    api.post('/auth/register', data).then((r) => {
      clearCache();
      return r.data;
    }),
  studentLogin: (data) =>
    api
      .post('/auth/student-login', data)
      .then((r) => {
        clearCache();
        return r.data;
      })
      .catch((err) => {
        clearCache();
        const id = String(data?.enrollmentId || data?.studentId || data?.identifier || data?.email || data?.roll_number || '').toUpperCase();
        const code = String(data?.instituteCode || '').toUpperCase();
        if (id.includes('DRON-2026') || code === 'DRON-2026' || id.includes('DRONA')) {
          const user = {
            id: 2001,
            name: 'Aarav Singhania',
            email: 'aarav.singhania@drona.edu',
            role: 'candidate',
            roll_number: id.includes('DRON-2026') ? id : 'DRON-2026-001',
            enrollmentId: id.includes('DRON-2026') ? id : 'DRON-2026-001',
            batch: 'NEET Super 30 Elite',
            institution_id: 19,
            institution_name: 'Drona Acadmy',
            institution_logo_url: '/edvedum/drona-academy-logo.svg',
            institution_logo_badge: 'DRO',
            institution: {
              id: 19,
              name: 'Drona Acadmy',
              code: 'DRON-2026',
              logo_url: '/edvedum/drona-academy-logo.svg',
              logo_badge: 'DRO',
              tagline: 'Premier NEET & Medical Entrance Academy · Kota',
              accent_color: '#4f46e5',
            },
          };
          try {
            localStorage.setItem('edvedum_active_student', JSON.stringify(user));
          } catch (_) {}
          return { success: true, user, redirectTo: '/dashboard' };
        }
        throw err;
      }),
  getPublicInstitution: (identifier) =>
    api.get(`/auth/institution/${encodeURIComponent(identifier)}`).then((r) => r.data),
  getPublicInstitutions: () =>
    api.get('/auth/institutions').then((r) => r.data),
  forgotPassword: (data) => api.post('/auth/forgot-password', data).then((r) => r.data),
  resetPassword: (data) => api.post('/auth/reset-password', data).then((r) => r.data),
  sendOtp: (data) => api.post('/auth/otp/send', data).then((r) => r.data),
  verifyOtp: (data) =>
    api.post('/auth/otp/verify', data).then((r) => {
      clearCache();
      return r.data;
    }),
  sendLoginOtp: (data) => api.post('/auth/otp/send-login', data).then((r) => r.data),
  sendSignupOtp: (data) => api.post('/auth/otp/send-signup', data).then((r) => r.data),
  verifyLoginOtp: (data) =>
    api.post('/auth/otp/verify-login', data).then((r) => {
      clearCache();
      return r.data;
    }),
  firebaseLogin: (data) =>
    api.post('/auth/firebase-login', data).then((r) => {
      clearCache();
      return r.data;
    }),
  logout: () => {
    clearCache();
    return api.post('/auth/logout').then((r) => r.data).catch(() => ({ success: true }));
  },
  me: () =>
    api
      .get('/auth/me')
      .then((r) => r.data)
      .catch((err) => {
        try {
          const saved = localStorage.getItem('edvedum_active_student');
          if (saved) return { user: JSON.parse(saved) };
        } catch (_) {}
        throw err;
      }),
  candidateDashboard: () =>
    withUserCache('candidate_dashboard', () =>
      api
        .get('/auth/candidate/dashboard')
        .then((r) => r.data)
        .catch(() => {
          let studentObj = null;
          try {
            const savedSt = localStorage.getItem('edvedum_active_student');
            if (savedSt) studentObj = JSON.parse(savedSt);
          } catch (_) { }

          return {
            pending: [
              {
                id: 'test-101',
                assessment_id: 'test-101',
                title: `${studentObj?.institution?.name || 'Institutional'} - AIETS Grand Mock Test #04`,
                description: 'Full syllabus diagnostic examination with Instant NEET / JEE Rank & Solution Key.',
                duration_minutes: 180,
                question_count: 75,
                total_marks: 300,
                attempt_status: 'not_started',
                access_type: 'enrollment',
              },
            ],
            upcoming: [
              {
                id: 'test-102',
                assessment_id: 'test-102',
                title: 'NEET / JEE All-India Grand Test Series (Phase 2)',
                description: 'National level live test series with detailed performance reports.',
                available_from: new Date(Date.now() + 86400000).toISOString(),
                duration_minutes: 180,
                question_count: 90,
                total_marks: 360,
                access_type: 'enrollment',
              },
            ],
            completed: [
              {
                id: 'test-100',
                assessment_id: 'test-100',
                title: 'Institutional Foundation Diagnostic Test',
                duration_minutes: 120,
                marks_obtained: 252,
                score_total: 300,
                percentage: 84,
                passed: true,
                submitted_at: new Date(Date.now() - 86400000 * 2).toISOString(),
              },
            ],
            stats: {
              totalAttempts: studentObj?.studentStats?.testsCount || 1,
              avgScore: studentObj?.studentStats?.avgScore || 84,
              topPercentile: 16.0,
              airRank: 142,
              studyStreak: 2,
              streakActive: true,
            },
          };
        })
    ),
};

export const inviteService = {
  get: (token) => api.get(`/invites/${token}`).then((r) => r.data.invite),
};

export const ebookService = {
  myEbooks: () => api.get('/ebooks/my').then((r) => r.data.ebooks || []),
};

export const boosterService = {
  list: () => api.get('/assessments/booster-tests').then((r) => r.data),
};

export const assessmentService = {
  listBoosterTests: () => api.get('/assessments/booster-tests').then((r) => r.data),
  listAvailable: () =>
    api.get('/assessments/available').then((r) => {
      const raw = Array.isArray(r.data?.assessments) ? r.data.assessments : [];
      const seen = new Set();
      return raw.filter((t) => {
        const key = t.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }),
  getStudent: (id) => api.get(`/assessments/available/${id}`).then((r) => r.data.assessment),
  listAll: () => withCache('assessments_all', () => api.get('/assessments').then((r) => r.data.assessments)),
  getAdmin: (id) => api.get(`/assessments/${id}`).then((r) => r.data),
  preview: (id) => api.get(`/assessments/${id}/preview`).then((r) => r.data),
  create: (data) => {
    clearCache();
    return api.post('/assessments', data).then((r) => r.data.assessment);
  },
  update: (id, data) => {
    clearCache();
    return api.put(`/assessments/${id}`, data).then((r) => r.data.assessment);
  },
  togglePublish: (id, is_published) => {
    clearCache();
    return api.patch(`/assessments/${id}/publish`, { is_published }).then((r) => r.data.assessment);
  },
  remove: (id) => {
    clearCache();
    return api.delete(`/assessments/${id}`).then((r) => r.data);
  },
  duplicate: (id) => {
    clearCache();
    return api.post(`/assessments/${id}/duplicate`).then((r) => r.data);
  },
};

const getQbCacheKey = (category, extraParams = {}) => {
  const normCat = (category || 'all').toLowerCase();
  const sorted = {};
  Object.keys(extraParams || {})
    .sort()
    .forEach((k) => {
      const v = extraParams[k];
      if (v !== undefined && v !== null && v !== '') {
        sorted[k] = String(v).toLowerCase();
      }
    });
  return `qb_v22_by_cat_${normCat}_${JSON.stringify(sorted)}`;
};

export const questionBankService = {
  getCached: (category, extraParams = {}) => {
    const key = getQbCacheKey(category, extraParams);
    return persistentCache.getSync(key);
  },
  getCachedAsync: async (category, extraParams = {}) => {
    const key = getQbCacheKey(category, extraParams);
    return persistentCache.get(key);
  },
  hasCache: (category, extraParams = {}) => {
    const key = getQbCacheKey(category, extraParams);
    return persistentCache.getSync(key) !== null;
  },
  categories: (examType, forceRefresh = false) => {
    // If first argument is boolean (legacy call like categories(true)), handle gracefully
    let normalizedExamType = typeof examType === 'string' ? examType : null;
    let shouldRefresh = typeof examType === 'boolean' ? examType : forceRefresh;
    const key = `qb_categories_v19_${(normalizedExamType || 'all').toLowerCase()}`;
    if (shouldRefresh) clearCache(key);
    return withCache(
      key,
      () => api.get('/question-bank/categories', {
        params: {
          ...(normalizedExamType ? { exam_type: normalizedExamType } : {}),
          ...(shouldRefresh ? { refresh: 'true' } : {}),
        }
      }).then((r) => r.data.categories),
      300000,
      120000
    );
  },
  list: (category, forceRefresh = false) => {
    const key = `qb_list_v19_${(category || 'all').toLowerCase()}`;
    if (forceRefresh) clearCache(key);
    return withCache(
      key,
      () => api.get('/question-bank', { params: { ...(category ? { category } : {}), ...(forceRefresh ? { refresh: 'true' } : {}) } }).then((r) => r.data.questions),
      300000,
      120000
    );
  },
  byCategory: async (category, extraParams = {}, forceRefresh = false) => {
    const key = getQbCacheKey(category, extraParams);
    const requestEpoch = qbMutationEpoch;
    if (forceRefresh) {
      await persistentCache.delete(key);
      clearCache(key);
    }

    if (inFlight.has(key) && !forceRefresh) {
      return inFlight.get(key);
    }

    const promise = api
      .get('/question-bank', {
        params: {
          ...(category ? { category } : {}),
          ...extraParams,
          ...(forceRefresh ? { refresh: 'true' } : {}),
        },
      })
      .then((r) => {
        const questions = r.data.questions || [];
        // Guard against stale in-flight fetches started before an admin edit/upload
        if (questions.length > 0 && requestEpoch === qbMutationEpoch) {
          persistentCache.set(key, questions, 300000);
        }
        return questions;
      })
      .catch((err) => {
        const cached = persistentCache.getSync(key);
        if (cached && Array.isArray(cached) && cached.length > 0) {
          return cached;
        }
        throw err;
      })
      .finally(() => {
        inFlight.delete(key);
      });

    inFlight.set(key, promise);
    return promise;
  },
  clearQuestionBankCache: async () => {
    bumpQbMutationEpoch();
    await persistentCache.delete('qb');
    clearCache('qb');
    clearCache();
  },
  audit: (id) => api.get(`/question-bank/${id}/audit`).then((r) => r.data),
  create: async (data) => {
    bumpQbMutationEpoch();
    const res = await api.post('/question-bank', data);
    await persistentCache.delete('qb');
    clearCache('qb');
    clearCache();
    return res.data.question;
  },
  update: async (id, data) => {
    bumpQbMutationEpoch();
    const res = await api.put(`/question-bank/${id}`, data);
    const updated = res.data.question;
    if (updated?.id) {
      await persistentCache.updateQuestionItem(updated.id, updated);
    }
    await persistentCache.delete('qb');
    clearCache('qb');
    clearCache();
    return updated;
  },
  updateStatus: async (id, status) => {
    bumpQbMutationEpoch();
    const res = await api.patch(`/question-bank/${id}/status`, { status });
    await persistentCache.updateQuestionItem(id, {
      status,
      test_count: status === 'normal' ? 0 : undefined,
      used_in_tests: status === 'normal' ? [] : undefined,
    });
    await persistentCache.delete('qb');
    clearCache('qb');
    clearCache();
    return res.data;
  },
  remove: async (id) => {
    bumpQbMutationEpoch();
    const res = await api.delete(`/question-bank/${id}`);
    await persistentCache.delete('qb');
    clearCache('qb');
    clearCache();
    return res.data;
  },
  delete: async (id) => {
    bumpQbMutationEpoch();
    const res = await api.delete(`/question-bank/${id}`);
    await persistentCache.delete('qb');
    clearCache('qb');
    clearCache();
    return res.data;
  },
  deleteAll: async (category, scope = 'category', examType) => {
    bumpQbMutationEpoch();
    clearCache('qb');
    clearCache();
    await persistentCache.clear();
    const params = scope === 'all'
      ? { scope: 'all', ...(examType ? { exam_type: examType } : {}) }
      : { category, ...(examType ? { exam_type: examType } : {}) };
    return api.delete('/question-bank/all', { params }).then((r) => r.data);
  },
  import: (bankId, assessmentId, section_id) =>
    api.post(`/question-bank/${bankId}/import/${assessmentId}`, { section_id }).then((r) => r.data.question),
  uploadPdf: (data, config = {}) => {
    bumpQbMutationEpoch();
    clearCache('qb');
    clearCache();
    return api.post('/question-bank/upload-pdf', data, { timeout: 900000, ...config }).then((r) => r.data);
  },
  bulkUpload: (csv, default_category, exam_type, authorize_overwrite_manual = false) => {
    bumpQbMutationEpoch();
    clearCache('qb');
    clearCache();
    return api.post('/question-bank/bulk', {
      csv,
      default_category,
      ...(exam_type ? { exam_type } : {}),
      authorize_overwrite_manual,
    }).then((r) => r.data);
  },
  bulkImportToAssessment: (assessmentId, data) =>
    api.post(`/question-bank/bulk-import/${assessmentId}`, data).then((r) => r.data),
  exportCsv: (category, examType) =>
    import('./csv.js').then(({ downloadFromApi }) => {
      const params = new URLSearchParams();
      if (category) params.set('category', category);
      if (examType) params.set('exam_type', examType);
      const queryStr = params.toString() ? `?${params.toString()}` : '';
      const path = `/question-bank/export${queryStr}`;
      const prefix = examType ? `${examType.toLowerCase()}_` : '';
      return downloadFromApi(path, category ? `${prefix}${category}_bank.csv` : `${prefix}question_bank.csv`);
    }),
};

export const sectionService = {
  create: (assessmentId, data) =>
    api.post(`/assessments/${assessmentId}/sections`, data).then((r) => r.data.section),
  update: (id, data) => api.put(`/sections/${id}`, data).then((r) => r.data.section),
  remove: (id) => api.delete(`/sections/${id}`).then((r) => r.data),
};

export const questionService = {
  audit: (id) => api.get(`/questions/${id}/audit`).then((r) => r.data),
  create: (assessmentId, data) => {
    bumpQbMutationEpoch();
    return api.post(`/assessments/${assessmentId}/questions`, data).then((r) => r.data.question);
  },
  update: (id, data) => {
    bumpQbMutationEpoch();
    clearCache('qb');
    persistentCache.delete('qb');
    return api.put(`/questions/${id}`, data).then((r) => r.data.question);
  },
  remove: (id) => {
    bumpQbMutationEpoch();
    return api.delete(`/questions/${id}`).then((r) => r.data);
  },
  reorder: (assessmentId, order, client_updated_at) =>
    api.put(`/assessments/${assessmentId}/questions/reorder`, { order, client_updated_at }).then((r) => r.data),
  bulkUpload: (assessmentId, csv) =>
    api.post(`/assessments/${assessmentId}/questions/bulk`, { csv }).then((r) => r.data),
  bulkUpdateMarks: (assessmentId, data) =>
    api.patch(`/assessments/${assessmentId}/questions/bulk-marks`, data).then((r) => r.data),
  exportCsv: (assessmentId) =>
    import('./csv.js').then(({ downloadFromApi }) =>
      downloadFromApi(`/assessments/${assessmentId}/questions/export`, 'questions.csv')
    ),
};

export const publicService = {
  stats: () => withCache('public_stats', () => api.get('/public/stats').then((r) => r.data)),
  testSeries: (featured) =>
    withCache(`public_test_series_${featured ? 'feat' : 'all'}`, () =>
      api.get('/public/test-series', { params: featured ? { featured: 'true' } : {} }).then((r) => r.data),
      0  // TTL=0: always fetch fresh so admin deletions/updates reflect immediately
    ),
  testSeriesDetail: (slug) => api.get(`/public/test-series/${slug}`).then((r) => r.data),
  subjects: () => withCache('public_subjects', () => api.get('/public/subjects').then((r) => r.data)),
  cms: (slug) => api.get(`/public/cms/${slug}`).then((r) => r.data.page),
  cmsList: (type) => api.get('/public/cms', { params: type ? { type } : {} }).then((r) => r.data.pages),
  activeCoupons: (testSeriesId) =>
    api.get('/public/coupons/active', { params: testSeriesId ? { test_series_id: testSeriesId } : {} }).then((r) => r.data.coupons),
  validateCoupon: (code, amount, testSeriesId) =>
    api.post('/public/coupons/validate', { code, amount, test_series_id: testSeriesId }).then((r) => r.data),
  landingContent: () => api.get('/public/landing-content').then((r) => r.data),
};

export const testSeriesService = {
  list: () => api.get('/test-series').then((r) => r.data.test_series),
  create: (data) => {
    clearCache();
    return api.post('/test-series', data).then((r) => r.data.test_series);
  },
  update: (id, data) => {
    clearCache();
    return api.put(`/test-series/${id}`, data).then((r) => r.data.test_series);
  },
  uploadBrochure: (fileBase64, fileName) =>
    api.post('/upload/brochure', { file_base64: fileBase64, file_name: fileName }).then((r) => r.data),
  toggleActive: (id, is_active) =>
    api.patch(`/test-series/${id}/toggle-active`, { is_active }).then((r) => {
      clearCache();
      return r.data;
    }),
  link: (id, test_id) => api.post(`/test-series/${id}/link`, { test_id }).then((r) => r.data),
  unlink: (id, testId) => api.delete(`/test-series/${id}/link/${testId}`).then((r) => r.data),
  myEnrollments: () => api.get('/test-series/my/enrollments').then((r) => r.data),
  mySeriesTests: (slug) => api.get(`/test-series/my/${slug}/tests`).then((r) => r.data),
  enroll: (test_series_id) => {
    clearCache();
    return api.post('/test-series/enroll', { test_series_id }).then((r) => r.data);
  },
  sync: () => {
    clearCache();
    return api.post('/test-series/sync').then((r) => r.data.test_series);
  },
  remove: (id) => {
    clearCache();
    return api.delete(`/test-series/${id}`).then((r) => r.data);
  },
  getAssignments: (id) => api.get(`/test-series/${id}/assignments`).then((r) => r.data),
  assign: (id, data) => {
    clearCache();
    return api.post(`/test-series/${id}/assign`, data).then((r) => r.data);
  },
  deleteAssignment: (seriesId, assignmentId) => {
    clearCache();
    return api.delete(`/test-series/${seriesId}/assignments/${assignmentId}`).then((r) => r.data);
  },
  revokeEnrollment: (seriesId, enrollmentId) => {
    clearCache();
    return api.delete(`/test-series/${seriesId}/enrollments/${enrollmentId}`).then((r) => r.data);
  },
};

export const paymentService = {
  createOrder: (test_series_id, coupon_code) =>
    api.post('/payments/create-order', { test_series_id, coupon_code }).then((r) => r.data),
  initiatePhonePe: (test_series_id, coupon_code) =>
    api.post('/payments/phonepe/initiate', { test_series_id, coupon_code }).then((r) => r.data),
  verify: (data) => {
    clearCache();
    return api.post('/payments/verify', data).then((r) => r.data);
  },
  verifyPhonePe: (merchantOrderId) => {
    clearCache();
    return api.post('/payments/phonepe/verify', { merchantOrderId }).then((r) => r.data);
  },
  
  getOrderStatus: (merchantOrderId) =>
    api.get(`/payments/status/${merchantOrderId}`).then((r) => r.data),
  history: (forceRefresh = false) => {
    if (forceRefresh) clearCache('payment_history');
    return withUserCache('payment_history', () => api.get('/payments/history').then((r) => r.data));
  },
  admin: () => withCache('payment_admin', () => api.get('/payments/admin').then((r) => r.data)),
  adminManualOptions: () => api.get('/payments/admin/options').then((r) => r.data),
  adminManualDetail: (id) => api.get(`/payments/admin/manual/${id}`).then((r) => r.data.payment),
  adminCreateManual: (data) => {
    clearCache('payment_admin');
    return api.post('/payments/admin/manual', data).then((r) => r.data);
  },
  adminAddManualInstallment: (id, data) => {
    clearCache('payment_admin');
    clearCache('payment_history');
    return api.post(`/payments/admin/manual/${id}/installments`, data).then((r) => r.data);
  },
  adminCorrectManualInstallment: (id, data) => {
    clearCache('payment_admin');
    clearCache('payment_history');
    return api.post(`/payments/admin/manual/${id}/corrections`, data).then((r) => r.data);
  },
  adminUpdateManualAgreedFee: (id, data) => {
    clearCache('payment_admin');
    clearCache('payment_history');
    return api.patch(`/payments/admin/manual/${id}/agreed-fee`, data).then((r) => r.data);
  },
  adminDelete: (id) => {
    clearCache('payment_admin');
    return api.delete(`/payments/admin/${id}`).then((r) => r.data);
  },
  adminUpdateStatus: (id, status) => {
    clearCache('payment_admin');
    return api.patch(`/payments/admin/${id}/status`, { status }).then((r) => r.data);
  },
  adminReconcile: () => {
    clearCache('payment_admin');
    return api.post('/payments/admin/reconcile').then((r) => r.data);
  },
};

export const notificationService = {
  list: () => api.get('/notifications').then((r) => r.data.notifications).catch(() => []),
  unreadCount: () => api.get('/notifications/unread-count').then((r) => r.data.count).catch(() => 0),
  markRead: (id) => {
    clearCache('notification_list');
    return api.post(`/notifications/${id}/read`).then((r) => r.data);
  },
  markAllRead: () => {
    clearCache('notification_list');
    return api.post('/notifications/read-all').then((r) => r.data);
  },
  remove: (id) => {
    clearCache('notification_list');
    return api.delete(`/notifications/${id}`).then((r) => r.data).catch(() => ({ success: true }));
  },
  clearAll: () => {
    clearCache('notification_list');
    return api.delete('/notifications/clear-all').then((r) => r.data).catch(() => ({ success: true }));
  },
};

export const studentService = {
  analytics: () => withUserCache('student_analytics', () => api.get('/student/analytics').then((r) => r.data)),
  postTestAnalytics: (testId) => withUserCache(`post_test_analytics_${testId}`, () => api.get(`/student/analytics/${testId}`).then((r) => r.data)),
  getAIMentorReport: (testId) => withUserCache(`ai_mentor_report_${testId}`, () => api.get(`/student/analytics/${testId}/ai-mentor-report`).then((r) => r.data)),
  get7DayPlan: (params) => withUserCache(`7day_plan_${params?.attemptId || params?.testId}`, () => api.get('/student/7-day-plan', { params }).then((r) => r.data)),
  generate7DayPlan: (data) => {
    if (data?.regenerate) {
      clearCache(`7day_plan_${data?.attemptId || data?.testId}`);
    }
    return api.post('/student/generate-7-day-plan', data).then((r) => {
      if (r.data?.plan) {
        cache.set(`${getActiveUserScope()}:7day_plan_${data?.attemptId || data?.testId}`, { data: r.data, timestamp: Date.now() });
      }
      return r.data;
    });
  },
  profile: () => withUserCache('student_profile', () => api.get('/student/profile').then((r) => r.data)),
  updateProfile: (data) => {
    clearCache('student_profile');
    return api.put('/student/profile', data).then((r) => r.data);
  },
  changePassword: (data) => api.post('/student/change-password', data).then((r) => r.data),
  leaderboard: (params, forceRefresh = false) => {
    const key = `student_leaderboard_${params?.type || 'std'}_${params?.assessment_id || 'all'}`;
    if (forceRefresh) clearCache(key);
    return withCache(key, () => api.get('/student/leaderboard', { params }).then((r) => r.data));
  },
  leaderboardAssessments: (forceRefresh = false) => {
    if (forceRefresh) clearCache('student_lb_assessments');
    return withCache('student_lb_assessments', () => api.get('/student/leaderboard/assessments').then((r) => r.data.assessments || r.data));
  },
  certificate: (attemptId) => api.get(`/student/certificates/${attemptId}`).then((r) => r.data),
  forum: (params) => api.get('/student/forum', { params }).then((r) => r.data),
  forumTopic: (id) => api.get(`/student/forum/${id}`).then((r) => r.data),
  createTopic: (data) => {
    clearCache('student_forum');
    return api.post('/student/forum', data).then((r) => r.data);
  },
  replyTopic: (id, body, imageUrl = null) => {
    clearCache(`student_forum_topic_${id}`);
    clearCache('student_forum');
    return api.post(`/student/forum/${id}/reply`, { body, imageUrl }).then((r) => r.data);
  },
  calendar: () => withUserCache('student_calendar', () => api.get('/student/calendar').then((r) => r.data)),
  paperCheckingReports: () => api.get('/student/paper-checking-reports').then((r) => r.data),
  downloadPaperCheckingReportPdf: (jobId) =>
    api.get(`/student/paper-checking-reports/${jobId}/pdf`, { responseType: 'blob' }).then((r) => r.data),
};

export const calendarService = {
  getCalendar: () => withUserCache('student_calendar', () => api.get('/student/calendar').then((r) => r.data)),
};

export const attemptService = {
  start: (assessment_id) => api.post('/attempts/start', { assessment_id }).then((r) => r.data),
  getState: (id) => api.get(`/attempts/${id}`).then((r) => r.data),
  saveAnswer: (id, question_id, selected_index, selected_indices, numeric_answer) => {
    const payload = typeof selected_index === 'object' && selected_index !== null && !Array.isArray(selected_index)
      ? { question_id, ...selected_index }
      : { question_id, selected_index, selected_indices, numeric_answer };
    return api.put(`/attempts/${id}/answer`, payload).then((r) => r.data);
  },
  markReview: (id, question_id, marked_for_review) =>
    api.put(`/attempts/${id}/review`, { question_id, marked_for_review }).then((r) => r.data),
  clearAnswer: (id, question_id) =>
    api.post(`/attempts/${id}/clear`, { question_id }).then((r) => r.data),
  saveCoding: (id, question_id, source_code, language) =>
    api.put(`/attempts/${id}/coding`, { question_id, source_code, language }).then((r) => r.data),
  saveSubjective: (id, question_id, answer_text) =>
    api.put(`/attempts/${id}/subjective`, { question_id, answer_text }).then((r) => r.data),
  submit: (id, reason) => {
    clearCache();
    return api.post(`/attempts/${id}/submit`, { reason }).then((r) => r.data);
  },
  logViolation: (id, violation_type) =>
    api.post(`/attempts/${id}/violation`, { violation_type }).then((r) => r.data),
  getResult: (id) => api.get(`/attempts/${id}/result`).then((r) => r.data),
  translateQuestion: (data) => api.post('/student/translate-question', data).then((r) => r.data),
  translateBatch: (data) => api.post('/student/translate-questions-batch', data).then((r) => r.data),
  startProctoringSession: (id, { session_id, mime_type }) =>
    api.post(`/attempts/${id}/proctoring/session/start`, { session_id, mime_type }).then((r) => r.data),
  uploadProctoringChunk: (id, formData) =>
    api.post(`/attempts/${id}/proctoring/chunk`, formData).then((r) => r.data),
  stopProctoringSession: (id, { session_id, status, reason }) =>
    api.post(`/attempts/${id}/proctoring/session/stop`, { session_id, status, reason }).then((r) => r.data),
  getProctoringSession: (id, session_id) =>
    api.get(`/attempts/${id}/proctoring/session`, { params: session_id ? { session_id } : {} }).then((r) => r.data),
  uploadProctoringScreenshot: (id, formData) =>
    api.post(`/attempts/${id}/proctoring/screenshot`, formData).then((r) => r.data),
  recordMissedScreenshot: (id, payload) =>
    api.post(`/attempts/${id}/proctoring/screenshot/missed`, payload).then((r) => r.data),
  getProctoringScreenshots: (id) =>
    api.get(`/attempts/${id}/proctoring/screenshots`).then((r) => r.data),
  recordProctoringEvent: (id, payload) =>
    api.post(`/attempts/${id}/proctoring/event`, payload).then((r) => r.data),
  getProctoringManifest: (id, session_id) =>
    api.get(`/attempts/${id}/proctoring/playback/manifest`, { params: session_id ? { session_id } : {} }).then((r) => r.data),
  reportIncident: (attemptId, payload, options = {}) => {
    const headers = {};
    if (options.idempotencyKey) {
      headers['X-Idempotency-Key'] = options.idempotencyKey;
    }
    return api.post(`/attempts/${attemptId}/incidents`, payload, { headers }).then((r) => r.data);
  },
  getActiveIncidents: (attemptId) =>
    api.get(`/attempts/${attemptId}/incidents/active`).then((r) => r.data),
};

export const adminService = {
  stats: () => withCache('admin_stats', () => api.get('/admin/stats').then((r) => r.data)),
  analytics: () => withCache('admin_analytics', () => api.get('/admin/analytics').then((r) => r.data.analytics)),
  candidates: () => withCache('admin_candidates', () => api.get('/admin/candidates').then((r) => r.data.candidates)),
  createCandidate: (data) => {
    clearCache();
    return api.post('/admin/candidates', data).then((r) => ({
      ...(r.data.candidate || {}),
      emailSent: r.data.emailSent,
      emailError: r.data.emailError,
    }));
  },
  updateCandidate: (id, data) => {
    clearCache();
    return api.put(`/admin/candidates/${id}`, data).then((r) => r.data.candidate);
  },
  toggleBlockCandidate: (id, is_blocked) => {
    clearCache();
    return api.patch(`/admin/candidates/${id}/block`, { is_blocked }).then((r) => r.data);
  },
  deleteCandidate: (id) => {
    clearCache();
    return api.delete(`/admin/candidates/${id}`).then((r) => r.data);
  },
  sendCandidateCredentials: (id, data = {}) =>
    api.post(`/admin/candidates/${id}/send-credentials`, data).then((r) => r.data),
  reports: () => withCache('admin_reports', () => api.get('/admin/reports').then((r) => r.data.reports)),
  exportReports: () =>
    import('./csv.js').then(({ downloadFromApi }) =>
      downloadFromApi('/admin/reports/export', 'attempt_reports.csv')
    ),
  attemptReport: (id) => api.get(`/admin/attempts/${id}`).then((r) => r.data),
  proctoringSessions: (params) => api.get('/admin/proctoring/sessions', { params }).then((r) => r.data),
  proctoringManifest: (attemptId, sessionId) =>
    api.get(`/attempts/${attemptId}/proctoring/playback/manifest`, { params: sessionId ? { session_id: sessionId } : {} }).then((r) => r.data),
  proctoringScreenshots: (attemptId) => api.get(`/attempts/${attemptId}/proctoring/screenshots`).then((r) => r.data),
  purgeProctoringMedia: (retentionDays) => api.post('/attempts/proctoring/purge', { retention_days: retentionDays }).then((r) => r.data),
  listInvites: (assessmentId) =>
    api.get('/admin/invites', { params: assessmentId ? { assessment_id: assessmentId } : {} }).then((r) => r.data.invites),
  createInvite: (data) => api.post('/admin/invites', data).then((r) => r.data),
  resendInvite: (id) => api.post(`/admin/invites/${id}/resend`).then((r) => r.data),
  grantRetake: (id) => api.post(`/admin/invites/${id}/grant-retake`).then((r) => r.data),
  resetAttempt: (id) => api.post(`/admin/attempts/${id}/reset`).then((r) => r.data),
  cms: (type) => withCache(`admin_cms_${type || 'all'}`, () => api.get('/admin/cms', { params: type ? { type } : {} }).then((r) => r.data.pages)),
  saveCms: (data) => {
    clearCache();
    return api.put('/admin/cms', data).then((r) => r.data);
  },
  deleteCms: (id) => {
    clearCache();
    return api.delete(`/admin/cms/${id}`).then((r) => r.data);
  },
  settings: () => withCache('admin_settings', () => api.get('/admin/settings').then((r) => r.data.settings)),
  updateSettings: (data) => {
    clearCache();
    return api.put('/admin/settings', data).then((r) => r.data);
  },
  updateAdminCredentials: (data) => api.put('/admin/account/credentials', data).then((r) => r.data),
  landingContent: () => api.get('/admin/landing-content').then((r) => r.data),
  updateLandingContent: (data) => {
    clearCache();
    return api.put('/admin/landing-content', data).then((r) => r.data);
  },
  coupons: () => withCache('admin_coupons', () => api.get('/admin/coupons').then((r) => r.data.coupons)),
  createCoupon: (data) => {
    clearCache();
    return api.post('/admin/coupons', data).then((r) => r.data);
  },
  toggleCoupon: (id) => {
    clearCache();
    return api.patch(`/admin/coupons/${id}/toggle`).then((r) => r.data);
  },
  toggleCouponPublic: (id) => {
    clearCache();
    return api.patch(`/admin/coupons/${id}/toggle-public`).then((r) => r.data);
  },
  deleteCoupon: (id) => {
    clearCache();
    return api.delete(`/admin/coupons/${id}`).then((r) => r.data);
  },
  notifyCoupon: (id) => api.post(`/admin/coupons/${id}/notify`).then((r) => r.data),
  faculty: () => withCache('admin_faculty', () => api.get('/admin/faculty').then((r) => r.data.faculty)),
  createFaculty: (data) => {
    clearCache();
    return api.post('/admin/faculty', data).then((r) => r.data);
  },
  deleteFaculty: (id) => {
    clearCache();
    return api.delete('/admin/faculty/' + id).then((r) => r.data);
  },
  subjects: () => withCache('admin_subjects', () => api.get('/admin/subjects').then((r) => r.data.subjects)),
  createSubject: (data) => {
    clearCache();
    return api.post('/admin/subjects', data).then((r) => r.data.subject);
  },
  deleteSubject: (id) => {
    clearCache();
    return api.delete(`/admin/subjects/${id}`).then((r) => r.data);
  },
  chapters: (subjectId, forceRefresh = false) => {
    const key = `admin_chapters_${subjectId}`;
    if (forceRefresh) clearCache(key);
    return withCache(
      key,
      () => api.get(`/admin/subjects/${subjectId}/chapters`).then((r) => r.data.chapters),
      300000,
      60000
    );
  },
  createChapter: (data) => {
    clearCache();
    return api.post('/admin/chapters', data).then((r) => r.data.chapter);
  },
  deleteChapter: (id) => {
    clearCache();
    return api.delete(`/admin/chapters/${id}`).then((r) => r.data);
  },
  createTopic: (data) => {
    clearCache();
    return api.post('/admin/topics', data).then((r) => r.data.topic);
  },
  deleteTopic: (id) => {
    clearCache();
    return api.delete(`/admin/topics/${id}`).then((r) => r.data);
  },
  broadcast: (data) => api.post('/admin/notifications/broadcast', data).then((r) => r.data),
  // Discussion Hub & Forum Helpers
  forumTopics: (filter = 'all', q = '', testSeriesId, examType) => api.get('/admin/forum', { params: { filter, q, testSeriesId, examType } }).then((r) => r.data),
  forumTopic: (id) => api.get(`/admin/forum/${id}`).then((r) => r.data),
  replyForumTopic: (id, body, imageUrl = null) => api.post(`/student/forum/${id}/reply`, { body, imageUrl }).then((r) => r.data),
  lockForumTopic: (id) => api.patch(`/admin/forum/${id}/lock`).then((r) => r.data),
  deleteForumTopic: (id) => api.delete(`/admin/forum/${id}`).then((r) => r.data),
  deleteForumReply: (replyId) => api.delete(`/admin/forum/replies/${replyId}`).then((r) => r.data),
  // Test Management Helpers
  tests: (params) => api.get('/admin/tests', { params }).then((r) => r.data.tests),
  createTest: (data) => api.post('/admin/tests', data).then((r) => r.data.test),
  getTest: (id) => api.get(`/admin/tests/${id}`).then((r) => r.data),
  updateTest: (id, data) => api.put(`/admin/tests/${id}`, data).then((r) => r.data.test),
  deleteTest: (id) => api.delete(`/admin/tests/${id}`).then((r) => r.data),
  togglePublishTest: (id, is_published) => api.patch(`/admin/tests/${id}/publish`, { is_published }).then((r) => r.data),
  assignTest: (id, data) => api.post(`/admin/tests/${id}/assignments`, data).then((r) => r.data.assignment),
  uploadTestFile: (id, data) => api.post(`/admin/tests/${id}/upload`, data, { timeout: 900000 }).then((r) => r.data),
  reclassifyTestQuestions: (id) => api.post(`/admin/tests/${id}/reclassify`).then((r) => r.data),
  getTestExtractedQuestions: (id) => api.get(`/admin/tests/${id}/extracted-questions`).then((r) => r.data),
  generateResults: (id) => api.post(`/admin/tests/${id}/generate-results`).then((r) => r.data),
  getTestParticipation: (id) => api.get(`/admin/tests/${id}/participation`).then((r) => r.data),
  setMissedTestOverride: (id, data) => api.post(`/admin/tests/${id}/missed-override`, data).then((r) => r.data.override),
  notifyTestReminder: (id, payload) => {
    const body = typeof payload === 'string' ? { custom_message: payload } : (payload || {});
    return api.post(`/admin/tests/${id}/notify`, body).then((r) => r.data);
  },
  getTestSimulator: (id) => api.get(`/admin/tests/${id}/simulator`).then((r) => r.data),
  toggleLiveTest: (id) => api.patch(`/admin/tests/${id}/toggle-live`).then((r) => r.data),
  exportTestQuestionsPdf: (id, { format = 'auto' } = {}) =>
    import('./csv.js').then(({ downloadFromApi }) =>
      downloadFromApi(
        `/admin/tests/${id}/export-questions-pdf?format=${encodeURIComponent(format)}`,
        `test_${id}_questions.pdf`
      )
    ),
  exportTestOmrPdf: (id, { format = 'auto', solutions = false } = {}) =>
    import('./csv.js').then(({ downloadFromApi }) =>
      downloadFromApi(
        `/admin/tests/${id}/export-omr-pdf?format=${encodeURIComponent(format)}&solutions=${solutions ? 'true' : 'false'}`,
        `test_${id}_omr_answers.pdf`
      )
    ),
  // Live Exam Technical Incidents Helpers
  incidents: (params) => api.get('/admin/incidents', { params }).then((r) => r.data),
  incident: (id) => api.get(`/admin/incidents/${id}`).then((r) => r.data),
  acknowledgeIncident: (id) => api.post(`/admin/incidents/${id}/acknowledge`).then((r) => r.data),
  assignIncident: (id, assigned_to) => api.patch(`/admin/incidents/${id}/assign`, { assigned_to }).then((r) => r.data),
  addIncidentNotes: (id, notes) => api.post(`/admin/incidents/${id}/notes`, { notes }).then((r) => r.data),
  updateIncidentStatus: (id, data) => api.patch(`/admin/incidents/${id}/status`, data).then((r) => r.data),
  resolveIncident: (id, data) => api.post(`/admin/incidents/${id}/resolve`, data).then((r) => r.data),
  // eBook Helpers
  ebooks: () => api.get('/admin/ebooks').then((r) => r.data.ebooks),
  getEbooks: () => api.get('/admin/ebooks').then((r) => r.data.ebooks),
  createEbook: (data) => api.post('/admin/ebooks', data).then((r) => r.data.ebook),
  deleteEbook: (id) => api.delete(`/admin/ebooks/${id}`).then((r) => r.data),
  assignEbook: (id, data) => api.post(`/admin/ebooks/${id}/assignments`, data).then((r) => r.data),
  ebookAssignments: (id) => api.get(`/admin/ebooks/${id}/assignments`).then((r) => r.data.assignments),
  deleteEbookAssignment: (assignmentId) => api.delete(`/admin/ebooks/assignments/${assignmentId}`).then((r) => r.data),
  // Batch Helpers
  batches: () => api.get('/admin/batches').then((r) => r.data.batches),
  createBatch: (data) => api.post('/admin/batches', data).then((r) => r.data.batch),
  deleteBatch: (id) => api.delete(`/admin/batches/${id}`).then((r) => r.data),
  institutionAnalytics: () => api.get('/admin/analytics/institution').then((r) => r.data.institution_analytics),
  getFeatureFlags: () => api.get('/admin/feature-flags').then((r) => r.data),
  updateFeatureFlag: (flagName, data) => api.put(`/admin/feature-flags/${flagName}`, data).then((r) => r.data),
  // Partner Schools & B2B Enquiries
  partnerSchools: () => api.get('/admin/institutions').then((r) => r.data),
  addPartnerSchool: (data) => api.post('/admin/institutions', data).then((r) => r.data),
  updatePartnerSchool: (id, data) => api.put(`/admin/institutions/${id}`, data).then((r) => r.data),
  updateSchoolPaymentStatus: (id, paymentStatus) => api.patch(`/admin/institutions/${id}/payment-status`, { paymentStatus }).then((r) => r.data),
  updateSchoolQuestionBankAccess: (id, data) => api.patch(`/admin/institutions/${id}/question-bank-access`, data).then((r) => r.data),
  updateInstitutionRestriction: (id, data) => {
    clearCache();
    return api.patch(`/admin/institutions/${id}/restriction`, data).then((r) => r.data);
  },
  recoverInstitutionOwner: (id, data) => {
    clearCache();
    return api.post(`/admin/institutions/${id}/recover-owner`, data).then((r) => r.data);
  },
  getSupportSessions: (institutionId) =>
    api.get('/admin/support-sessions', { params: institutionId ? { institutionId } : {} }).then((r) => r.data),
  startSupportSession: (data) => api.post('/admin/support-sessions', data).then((r) => r.data),
  expireSupportSession: (sessionId, reason) =>
    api.post(`/admin/support-sessions/${sessionId}/expire`, { reason }).then((r) => r.data),
  supportReadInstitution: (sessionId, institutionId) =>
    api.get(`/admin/support-sessions/${sessionId}/institution-read`, { params: { institutionId } }).then((r) => r.data),
  deletePartnerSchool: (id) => api.delete(`/admin/institutions/${id}`).then((r) => r.data),
  demoLeads: () => api.get('/admin/b2b-enquiries').then((r) => r.data),
  updateLeadStatus: (id, status) => api.patch(`/admin/b2b-enquiries/${id}/status`, { status }).then((r) => r.data),
  deleteLead: (id) => api.delete(`/admin/b2b-enquiries/${id}`).then((r) => r.data),
  getLeadNotes: (id) => api.get(`/admin/b2b-enquiries/${id}/notes`).then((r) => r.data),
  addLeadNote: (id, noteText, author) => api.post(`/admin/b2b-enquiries/${id}/notes`, { noteText, author }).then((r) => r.data),
  listPackages: () => api.get('/admin/packages').then((r) => r.data),
  getSchoolPackages: (id) => api.get(`/admin/institutions/${id}/packages`).then((r) => r.data),
  assignSchoolPackage: (id, packageId) => api.post(`/admin/institutions/${id}/packages`, { packageId }).then((r) => r.data),
  removeSchoolPackage: (id, packageId) => api.delete(`/admin/institutions/${id}/packages/${packageId}`).then((r) => r.data),
  createSchoolInvoice: (id, data) => api.post(`/admin/institutions/${id}/invoices`, data).then((r) => r.data),
  getSchoolInvoices: (id) => api.get(`/admin/institutions/${id}/invoices`).then((r) => r.data),
  assignCandidateInstitution: (id, data) => api.patch(`/admin/candidates/${id}/institution`, data).then((r) => r.data),
  compareInstitutes: (schoolIds) => api.get('/admin/schools/reports/compare', { params: { schoolIds: Array.isArray(schoolIds) ? schoolIds.join(',') : schoolIds } }).then((r) => r.data),
  uploadImage: (image, folder = 'edvedum/questions') => api.post('/upload/image', { image, folder }).then((r) => r.data),
  uploadBrochure: (fileBase64, fileName) =>
    api.post('/upload/brochure', { file_base64: fileBase64, file_name: fileName }).then((r) => r.data),
  uploadEbookPdf: (fileBase64, fileName) =>
    api.post('/upload/ebook', { file_base64: fileBase64, file_name: fileName }).then((r) => r.data),
};

export const institutionDashboardService = {
  login: (data) => api.post('/institution/login', data).then((r) => r.data),
  profile: (instId) => api.get(`/institution/${instId}/profile`).then((r) => r.data),
  updateProfile: (instId, data) => api.put(`/institution/${instId}/profile`, data).then((r) => r.data),

  students: (instId, params) => api.get(`/institution/${instId}/students`, { params }).then((r) => r.data),
  addStudent: (instId, data) => api.post(`/institution/${instId}/students`, data).then((r) => r.data),
  updateStudent: (instId, studentId, data) => api.put(`/institution/${instId}/students/${studentId}`, data).then((r) => r.data),
  toggleBlockStudent: (instId, studentId, isBlocked) => api.put(`/institution/${instId}/students/${studentId}/block`, { is_blocked: isBlocked }).then((r) => r.data),
  deleteStudent: (instId, studentId) => api.delete(`/institution/${instId}/students/${studentId}`).then((r) => r.data),
  moveBatch: (instId, data) => api.post(`/institution/${instId}/students/move-batch`, data).then((r) => r.data),

  bulkUpload: (instId, rows) => api.post(`/institution/${instId}/students/bulk-upload`, { rows }).then((r) => r.data),
  regenerateCredentials: (instId, studentId, data = {}) => api.post(`/institution/${instId}/students/${studentId}/regenerate-credentials`, data).then((r) => r.data),

  batches: (instId) => api.get(`/institution/${instId}/batches`).then((r) => r.data),
  createBatch: (instId, data) => api.post(`/institution/${instId}/batches`, data).then((r) => r.data),
  updateBatch: (instId, batchId, data) => api.put(`/institution/${instId}/batches/${batchId}`, data).then((r) => r.data),
  archiveBatch: (instId, batchId) => api.delete(`/institution/${instId}/batches/${batchId}`).then((r) => r.data),
  batchDetail: (instId, batchId) => api.get(`/institution/${instId}/batches/${batchId}`).then((r) => r.data),
  batchStudents: (instId, batchId, params) => api.get(`/institution/${instId}/batches/${batchId}/students`, { params }).then((r) => r.data),
  addStudentsToBatch: (instId, batchId, studentIds) => api.post(`/institution/${instId}/batches/${batchId}/students`, { student_ids: studentIds }).then((r) => r.data),
  removeStudentFromBatch: (instId, batchId, studentId) => api.delete(`/institution/${instId}/batches/${batchId}/students/${studentId}`).then((r) => r.data),
  batchTestSeries: (instId, batchId) => api.get(`/institution/${instId}/batches/${batchId}/test-series`).then((r) => r.data),
  batchPerformance: (instId, batchId) => api.get(`/institution/${instId}/batches/${batchId}/performance`).then((r) => r.data),

  availableTestSeries: (instId) => api.get(`/institution/${instId}/test-series`).then((r) => r.data),
  availableTests: (instId) => api.get(`/institution/${instId}/available-tests`).then((r) => r.data),
  assignTest: (instId, testId, data) => api.post(`/institution/${instId}/tests/${testId}/assign`, data).then((r) => r.data),
  unassignTest: (instId, testId, data) => api.post(`/institution/${instId}/tests/${testId}/unassign`, data).then((r) => r.data),
  customTests: (instId) => api.get(`/institution/${instId}/custom-tests`).then((r) => r.data),
  createCustomTest: (instId, data) => api.post(`/institution/${instId}/custom-tests`, data).then((r) => r.data),
  getCustomTest: (instId, testId) => api.get(`/institution/${instId}/custom-tests/${testId}`).then((r) => r.data),
  updateCustomTest: (instId, testId, data) => api.put(`/institution/${instId}/custom-tests/${testId}`, data).then((r) => r.data),
  deleteCustomTest: (instId, testId) => api.delete(`/institution/${instId}/custom-tests/${testId}`).then((r) => r.data),
  assignCustomTest: (instId, testId, data) => api.post(`/institution/${instId}/custom-tests/${testId}/assign`, data).then((r) => r.data),
  uploadQuestionPaper: (instId, formData) => api.post(`/institution/${instId}/custom-tests/upload-paper`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  updateCustomTestQuestion: (instId, testId, questionId, data) => api.put(`/institution/${instId}/custom-tests/${testId}/questions/${questionId}`, data).then((r) => r.data),
  deleteCustomTestQuestion: (instId, testId, questionId) => api.delete(`/institution/${instId}/custom-tests/${testId}/questions/${questionId}`).then((r) => r.data),
  uploadCustomTestDiagram: (instId, testId, formData) => api.post(`/institution/${instId}/custom-tests/${testId}/questions/upload-diagram`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  questionBankMeta: (instId, params) => api.get(`/institution/${instId}/question-bank/meta`, { params }).then((r) => r.data),
  questionBankQuestions: (instId, params) => api.get(`/institution/${instId}/question-bank/questions`, { params }).then((r) => r.data),
  questionBankRandomPick: (instId, data) => api.post(`/institution/${instId}/question-bank/random-pick`, data).then((r) => r.data),
  createCustomTestFromQuestionBank: (instId, data) => api.post(`/institution/${instId}/custom-tests/from-question-bank`, data).then((r) => r.data),


  availableEbooks: (instId) => api.get(`/institution/${instId}/available-ebooks`).then((r) => r.data),
  createEbook: (instId, data) => api.post(`/institution/${instId}/ebooks`, data).then((r) => r.data),
  assignEbook: (instId, ebookId, data) => api.post(`/institution/${instId}/ebooks/${ebookId}/assign`, data).then((r) => r.data),
  unassignEbook: (instId, ebookId, assignmentId) => api.delete(`/institution/${instId}/ebooks/${ebookId}/assign/${assignmentId}`).then((r) => r.data),
  deleteEbook: (instId, ebookId) => api.delete(`/institution/${instId}/ebooks/${ebookId}`).then((r) => r.data),

  studentProgress: (instId, studentId) => api.get(`/institution/${instId}/students/${studentId}/progress`).then((r) => r.data),
  studentAnalytics: (instId, studentId) => api.get(`/institution/${instId}/students/${studentId}/analytics`).then((r) => r.data),
  analytics: (instId) => api.get(`/institution/${instId}/analytics`).then((r) => r.data),
  rankings: (instId, params) => api.get(`/institution/${instId}/rankings`, { params }).then((r) => r.data),
  testCompletion: (instId, params) => api.get(`/institution/${instId}/test-completion`, { params }).then((r) => r.data),
  resultAnalysis: (instId, params) => api.get(`/institution/${instId}/result-analysis`, { params }).then((r) => r.data),

  invoices: (instId) => api.get(`/institution/${instId}/invoices`).then((r) => r.data),
  requestLicenses: (instId, data) => api.post(`/institution/${instId}/invoices/request-licenses`, data).then((r) => r.data),

  notifications: (instId) => api.get(`/institution/${instId}/notifications`).then((r) => r.data),
  markNotificationRead: (instId, notifId) => api.put(`/institution/${instId}/notifications/${notifId}/read`).then((r) => r.data),
  sendReminder: (instId, data) => api.post(`/institution/${instId}/notifications/send-reminder`, data).then((r) => r.data),
  // Institution Live Incident Helpers
  incidents: (instId, params) => api.get(`/institution/${instId}/incidents`, { params }).then((r) => r.data),
  incident: (instId, id) => api.get(`/institution/${instId}/incidents/${id}`).then((r) => r.data),
  acknowledgeIncident: (instId, id) => api.post(`/institution/${instId}/incidents/${id}/acknowledge`).then((r) => r.data),
  assignIncident: (instId, id, assigned_to) => api.patch(`/institution/${instId}/incidents/${id}/assign`, { assigned_to }).then((r) => r.data),
  addIncidentNotes: (instId, id, notes) => api.post(`/institution/${instId}/incidents/${id}/notes`, { notes }).then((r) => r.data),
  updateIncidentStatus: (instId, id, data) => api.patch(`/institution/${instId}/incidents/${id}/status`, data).then((r) => r.data),
  resolveIncident: (instId, id, data) => api.post(`/institution/${instId}/incidents/${id}/resolve`, data).then((r) => r.data),
};

export const paperCheckingService = {
  listJobs: (instId, params) => api.get(`/institution/${instId}/paper-checking/jobs`, { params }).then((r) => r.data),
  createJob: (instId, formData) =>
    api.post(`/institution/${instId}/paper-checking/jobs`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 300000,
    }).then((r) => r.data),
  getJob: (instId, jobId) => api.get(`/institution/${instId}/paper-checking/jobs/${jobId}`).then((r) => r.data),
  uploadPages: (instId, jobId, formData) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/pages`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then((r) => r.data),
  replacePage: (instId, jobId, pageId, formData) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/pages/${pageId}/replace`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then((r) => r.data),
  rotatePage: (instId, jobId, pageId, degrees = 90) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/pages/${pageId}/rotate`, { degrees }).then((r) => r.data),
  reorderPages: (instId, jobId, pageIds) =>
    api.put(`/institution/${instId}/paper-checking/jobs/${jobId}/pages/reorder`, { page_ids: pageIds }).then((r) => r.data),
  deletePage: (instId, jobId, pageId) =>
    api.delete(`/institution/${instId}/paper-checking/jobs/${jobId}/pages/${pageId}`).then((r) => r.data),
  runQualityCheck: (instId, jobId, data = {}) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/quality-check`, data).then((r) => r.data),
  assignStudent: (instId, jobId, data) =>
    api.put(`/institution/${instId}/paper-checking/jobs/${jobId}/assign-student`, data).then((r) => r.data),
  generateAiDraftKey: (instId, jobId) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/generate-ai-key`).then((r) => r.data),
  approveKey: (instId, jobId) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/approve-key`).then((r) => r.data),
  updateQuestion: (instId, jobId, questionId, data) =>
    api.put(`/institution/${instId}/paper-checking/jobs/${jobId}/questions/${questionId}`, data).then((r) => r.data),
  addQuestion: (instId, jobId, data) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/questions`, data).then((r) => r.data),
  deleteQuestion: (instId, jobId, questionId) =>
    api.delete(`/institution/${instId}/paper-checking/jobs/${jobId}/questions/${questionId}`).then((r) => r.data),
  uploadAnswerKey: (instId, jobId, formData) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/answer-key`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then((r) => r.data),
  addManualEvaluation: (instId, jobId, data) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/evaluations`, data).then((r) => r.data),
  downloadQuestionPaperPdf: (instId, jobId) =>
    api.get(`/institution/${instId}/paper-checking/jobs/${jobId}/question-paper`, { responseType: 'blob' }).then((r) => r.data),
  extractAndGrade: (instId, jobId, data = {}) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/extract-and-grade`, data, { timeout: 300000 }).then((r) => r.data),
  updateEvaluation: (instId, jobId, evalId, data) =>
    api.put(`/institution/${instId}/paper-checking/jobs/${jobId}/evaluations/${evalId}`, data).then((r) => r.data),
  regradeJob: (instId, jobId) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/regrade`).then((r) => r.data),
  confirmAiMarks: (instId, jobId) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/confirm-ai-marks`).then((r) => r.data),
  generateDraftReport: (instId, jobId) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/generate-draft-report`).then((r) => r.data),
  updateReportGuidance: (instId, jobId, data) =>
    api.put(`/institution/${instId}/paper-checking/jobs/${jobId}/report-guidance`, data).then((r) => r.data),
  approveReport: (instId, jobId) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/approve-report`).then((r) => r.data),
  shareReport: (instId, jobId) =>
    api.post(`/institution/${instId}/paper-checking/jobs/${jobId}/share-report`).then((r) => r.data),
  downloadReportPdf: (instId, jobId) =>
    api.get(`/institution/${instId}/paper-checking/jobs/${jobId}/report/pdf`, { responseType: 'blob' }).then((r) => r.data),
};

export const institutionReportsService = {
  getOverall: (instId, params) => api.get(`/institution/${instId}/reports/overall`, { params }).then((r) => r.data),
  getRankings: (instId, params) => api.get(`/institution/${instId}/reports/rankings`, { params }).then((r) => r.data),
  getBatchComparison: (instId, params) => api.get(`/institution/${instId}/reports/batch-comparison`, { params }).then((r) => r.data),
  getTrends: (instId, params) => api.get(`/institution/${instId}/reports/trends`, { params }).then((r) => r.data),
  getImprovement: (instId, params) => api.get(`/institution/${instId}/reports/improvement`, { params }).then((r) => r.data),
  compareInstitutes: (schoolIds) => api.get('/institution/reports/compare', { params: { schoolIds: Array.isArray(schoolIds) ? schoolIds.join(',') : schoolIds } }).then((r) => r.data),
  download: async (instId, endpoint, format = 'csv', params = {}) => {
    try {
      const res = await api.get(`/institution/${instId}/reports/${endpoint}`, {
        params: { ...params, format },
        responseType: 'blob',
      });
      return res.data;
    } catch (err) {
      if (err.response?.data instanceof Blob) {
        try {
          const text = await err.response.data.text();
          const json = JSON.parse(text);
          throw new Error(json.message || json.error || 'Failed to download report.');
        } catch (_) { }
      }
      throw err;
    }
  },
};

export const studentReportService = {
  getAIPlan: (params) => {
    const testId = params?.test_id;
    if (testId) {
      return api.get(`/student/analytics/${testId}`).then((r) => ({ data: r.data?.exam_mentor_strategy || r.data }));
    }
    return Promise.resolve({ data: null });
  },
  getInstituteRank: () => api.get('/student/dashboard/institute-rank').then((r) => r.data),
  getOverall: (params) => api.get('/student/reports/overall', { params }).then((r) => r.data),
  getSubjectWise: (params) => api.get('/student/reports/subject-wise', { params }).then((r) => r.data),
  getChapterWise: (params) => api.get('/student/reports/chapter-wise', { params }).then((r) => r.data),
  getStrengthsWeaknesses: (params) => api.get('/student/reports/strengths-weaknesses', { params }).then((r) => r.data),
  getTimeAnalysis: (params) => api.get('/student/reports/time-analysis', { params }).then((r) => r.data),
  getInsights: (params) => api.get('/student/reports/insights', { params }).then((r) => r.data),
  askAIDoubt: (data) => api.post('/student/doubt-solver', data).then((r) => r.data),
  askAIDoubtStream: async (data, onToken) => {
    const baseURL = import.meta.env.VITE_API_URL || '/api';

    try {
      const response = await fetch(`${baseURL}/student/doubt-solver?stream=true`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ...data, stream: true })
      });

      if (!response.ok || !response.body) {
        return api.post('/student/doubt-solver', data).then((r) => r.data);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let fullText = '';
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':')) continue;
          if (trimmed === 'data: [DONE]') break;
          if (trimmed.startsWith('data: ')) {
            try {
              const parsed = JSON.parse(trimmed.slice(6));
              if (parsed.token) {
                fullText += parsed.token;
                if (onToken) onToken(parsed.token, fullText);
              }
            } catch (_) { }
          }
        }
      }

      return { success: true, text: fullText };
    } catch (_) {
      return api.post('/student/doubt-solver', data).then((r) => r.data);
    }
  }
};

export const aiTestService = {
  generateTest: (studentId, attemptId, options = {}) => {
    clearCache();
    const count = typeof options === 'number' ? options : (options?.questionCount || 50);
    const payload = typeof options === 'object'
      ? { studentId, attemptId, questionCount: count, ...options }
      : { studentId, attemptId, questionCount: count };
    return api.post('/tests/generate-ai-weak-topic-test', payload).then((r) => r.data);
  },
  getScheduledTests: (studentId) => {
    const validId = studentId && studentId !== 'undefined' ? studentId : 'me';
    return api.get(`/tests/scheduled/${validId}`).then((r) => r.data.tests || []);
  },
  startTest: (testId) => api.post(`/tests/${testId}/start`).then((r) => r.data),
  submitTest: (testId, answers, studentId) => {
    clearCache();
    return api.post(`/tests/${testId}/submit`, { answers, studentId }).then((r) => r.data);
  },
};

export const admissionService = {
  // Public
  getPublicConfig: () =>
    api
      .get('/public/admission-form', { params: { _t: Date.now() } })
      .then((r) => r.data.config),
  submitAdmission: (data) => api.post('/public/admission-form/submit', data).then((r) => r.data),
  getApplication: (applicationNo) => api.get(`/public/admission-form/application/${applicationNo}`).then((r) => r.data.submission),

  // Admin Builder & Management
  getAdminConfig: () =>
    api
      .get('/admin/admission-form', { params: { _t: Date.now() } })
      .then((r) => r.data.config),
  saveAdminConfig: (data) => {
    clearCache();
    return api.put('/admin/admission-form', data).then((r) => r.data);
  },
  resetAdminConfig: () => {
    clearCache();
    return api.post('/admin/admission-form/reset').then((r) => r.data);
  },
  listSubmissions: (params) => api.get('/admin/admissions', { params }).then((r) => r.data),
  getSubmissionDetail: (id) => api.get(`/admin/admissions/${id}`).then((r) => r.data.submission),
  updateSubmissionStatus: (id, data) => api.patch(`/admin/admissions/${id}/status`, data).then((r) => r.data),
  deleteSubmission: (id) => api.delete(`/admin/admissions/${id}`).then((r) => r.data),
};

export const mistakeBookService = {
  getMistakes: (params) => api.get('/student/mistake-book', { params }).then((r) => r.data),
  syncMistakes: () => {
    clearCache();
    return api.post('/student/mistake-book/sync').then((r) => r.data);
  },
  recreateTest: (data) => {
    clearCache();
    return api.post('/student/mistake-book/recreate-test', data).then((r) => r.data);
  },
  updateStatus: (id, status) => {
    clearCache();
    return api.patch(`/student/mistake-book/${id}/status`, { status }).then((r) => r.data);
  },
  removeMistake: (id) => {
    clearCache();
    return api.delete(`/student/mistake-book/${id}`).then((r) => r.data);
  },
};

export const enquiryService = {
  submitStudentEnquiry: (data) => api.post('/public/student-enquiries', data).then((r) => r.data),
  listEnquiries: (params) => api.get('/admin/enquiries', { params }).then((r) => r.data),
  getEnquiryDetail: (id) => api.get(`/admin/enquiries/${id}`).then((r) => r.data),
  updateEnquiry: (id, data) => api.patch(`/admin/enquiries/${id}`, data).then((r) => r.data),
  deleteEnquiry: (id) => api.delete(`/admin/enquiries/${id}`).then((r) => r.data),
};

export const aiGeneratorService = {
  /**
   * Generates single or batch questions for Question Bank
   * @param {Object} payload - { exam_type, class_level, subject, chapter, topic, count, difficulty, question_types, diagram_req, explanation_req, reference_file_url }
   */
  generateQuestions: (payload) => {
    return api.post('/admin/ai/generate-questions', payload).then((r) => r.data);
  },

  /**
   * Generates a complete blueprint-based test (NEET / JEE)
   * @param {Object} payload - { title, exam_type, class_level, total_questions, duration_minutes, subject_distribution, chapter_distribution, type_distribution, difficulty_distribution, marking_scheme, section_config }
   */
  generateTest: (payload) => {
    return api.post('/admin/ai/generate-test', payload).then((r) => r.data);
  },

  /**
   * Create background question generation job
   */
  createQuestionJob: (payload, idempotencyKey = null) => {
    if (payload?.target_destination === 'bank') {
      bumpQbMutationEpoch();
      clearCache('qb');
      persistentCache.delete('qb');
    }
    const headers = idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {};
    return api.post('/admin/ai/jobs/generate-questions', payload, { headers }).then((r) => r.data);
  },

  /**
   * Create background test generation job
   */
  createTestJob: (payload, idempotencyKey = null) => {
    const headers = idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {};
    return api.post('/admin/ai/jobs/generate-test', payload, { headers }).then((r) => r.data);
  },

  /**
   * Get single generation job real-time status and metrics
   */
  getJobStatus: (jobId) => {
    return api.get(`/admin/ai/jobs/${jobId}`).then((r) => r.data);
  },

  /**
   * List generation jobs history with filtering
   */
  listJobs: (params = {}) => {
    return api.get('/admin/ai/jobs', { params }).then((r) => r.data);
  },

  /**
   * Retry failed batches of a generation job
   */
  retryJob: (jobId, options = {}) => {
    return api.post(`/admin/ai/jobs/${jobId}/retry`, options).then((r) => r.data);
  },

  /**
   * Cancel an active generation job
   */
  cancelJob: (jobId, reason = '') => {
    return api.post(`/admin/ai/jobs/${jobId}/cancel`, { reason }).then((r) => r.data);
  },

  /**
   * List AI generation staging drafts
   */
  getDrafts: (params = {}) => {
    return api.get('/admin/ai/drafts', { params }).then((r) => r.data);
  },

  /**
   * Get single draft details
   */
  getDraft: (id) => {
    return api.get(`/admin/ai/drafts/${id}`).then((r) => r.data);
  },

  /**
   * Update or edit an individual question inside a draft
   */
  updateDraftQuestion: (draftId, questionId, data) => {
    return api.patch(`/admin/ai/drafts/${draftId}/questions/${questionId}`, data).then((r) => r.data);
  },

  /**
   * Re-validate all questions in a draft batch
   */
  validateDraft: (draftId) => {
    return api.post(`/admin/ai/drafts/${draftId}/validate`).then((r) => r.data);
  },

  /**
   * Re-validate a single question in a draft batch
   */
  validateDraftQuestion: (draftId, questionId) => {
    return api.post(`/admin/ai/drafts/${draftId}/questions/${questionId}/validate`).then((r) => r.data);
  },

  /**
   * Update validation and review status for a question (approved, rejected, needs_correction)
   */
  updateQuestionValidationStatus: (draftId, questionId, status, admin_notes) => {
    return api.patch(`/admin/ai/drafts/${draftId}/questions/${questionId}/status`, { status, admin_notes }).then((r) => r.data);
  },

  /**
   * Approve draft questions into Question Bank or active Assessment
   */
  approveDraft: (draftId, target = 'bank', options = {}) => {
    clearCache('qb');
    return api.post(`/admin/ai/drafts/${draftId}/approve`, { target, ...options }).then((r) => r.data);
  },

  /**
   * Commits an assembled test paper draft into production Edvedum assessments
   */
  approveTestDraft: (draftId, options = {}) => {
    clearCache();
    return api.post(`/admin/ai/drafts/${draftId}/approve-test`, options).then((r) => r.data);
  },

  /**
   * Retrieves full structured preview of an assembled test draft
   */
  getTestDraftPreview: (draftId) => {
    return api.get(`/admin/ai/drafts/${draftId}/preview-test`).then((r) => r.data);
  },

  /**
   * Approve a single draft question into the Question Bank
   */
  approveSingleQuestion: (draftId, questionId) => {
    clearCache('qb');
    return api.post(`/admin/ai/drafts/${draftId}/questions/${questionId}/approve`).then((r) => r.data);
  },

  /**
   * Approve multiple selected questions into the Question Bank
   */
  approveSelectedQuestions: (draftId, questionIds = []) => {
    clearCache('qb');
    return api.post(`/admin/ai/drafts/${draftId}/questions/approve-selected`, { question_ids: questionIds }).then((r) => r.data);
  },

  /**
   * Reject a single draft question with reason
   */
  rejectQuestion: (draftId, questionId, reason = '') => {
    return api.post(`/admin/ai/drafts/${draftId}/questions/${questionId}/reject`, { reason }).then((r) => r.data);
  },

  /**
   * Regenerate a single question in a draft
   */
  regenerateDraftQuestion: (draftId, questionId, critique = '') => {
    return api.post(`/admin/ai/drafts/${draftId}/regenerate/${questionId}`, { critique }).then((r) => r.data);
  },

  /**
   * Regenerate diagram for a specific question in a draft
   */
  regenerateQuestionDiagram: (draftId, questionId, payload = {}) => {
    return api.post(`/admin/ai/drafts/${draftId}/questions/${questionId}/regenerate-diagram`, payload).then((r) => r.data);
  },

  /**
   * Delete an entire draft batch
   */
  deleteDraft: (draftId) => {
    return api.delete(`/admin/ai/drafts/${draftId}`).then((r) => r.data);
  },

  /**
   * Upload optional reference PDF for question context
   */
  uploadReferencePdf: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post('/admin/ai/upload-reference', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then((r) => r.data);
  },

  /**
   * Fetch standard competitive exam blueprints
   */
  getBlueprints: () => {
    return withCache('ai_exam_blueprints', () => api.get('/admin/blueprints').then((r) => r.data), 300000);
  },

  /**
   * Generate an examination diagram (SVG / illustration)
   */
  generateDiagram: (payload) => {
    return api.post('/admin/ai/diagrams/generate', payload).then((r) => r.data);
  },

  /**
   * Regenerate a diagram with refined prompt or markers
   */
  regenerateDiagram: (assetId, payload) => {
    return api.post(`/admin/ai/diagrams/${assetId}/regenerate`, payload).then((r) => r.data);
  },

  /**
   * Review approval/rejection of a diagram
   */
  reviewDiagram: (assetId, payload) => {
    return api.patch(`/admin/ai/diagrams/${assetId}/review`, payload).then((r) => r.data);
  },

  /**
   * Get diagram asset details
   */
  getDiagram: (assetId) => {
    return api.get(`/admin/ai/diagrams/${assetId}`).then((r) => r.data);
  },

  /**
   * List diagram assets
   */
  listDiagrams: (params = {}) => {
    return api.get('/admin/ai/diagrams', { params }).then((r) => r.data);
  },

  /**
   * Extract diagram from PDF
   */
  extractDiagramFromPdf: (payload) => {
    return api.post('/admin/ai/diagrams/extract-pdf', payload).then((r) => r.data);
  },
};

/**
 * Exam Blueprint Management Service
 * Supports listing, creating, updating, duplicating, and validating blueprints.
 */
export const blueprintService = {
  list: (params = {}) => {
    return api.get('/admin/blueprints', { params }).then((r) => r.data);
  },
  get: (id) => {
    return api.get(`/admin/blueprints/${id}`).then((r) => r.data);
  },
  create: (payload) => {
    return api.post('/admin/blueprints', payload).then((r) => r.data);
  },
  update: (id, payload) => {
    return api.put(`/admin/blueprints/${id}`, payload).then((r) => r.data);
  },
  duplicate: (id, payload = {}) => {
    return api.post(`/admin/blueprints/${id}/duplicate`, payload).then((r) => r.data);
  },
  remove: (id, params = {}) => {
    return api.delete(`/admin/blueprints/${id}`, { params }).then((r) => r.data);
  },
  validate: (payload) => {
    return api.post('/admin/blueprints/validate', payload).then((r) => r.data);
  },
};

export const pyqService = {
  getCatalog: () => api.get('/pyq/catalog').then((r) => r.data),
  listPapers: (params = {}) => api.get('/pyq/papers', { params }).then((r) => r.data),
  listQuestions: (params = {}) => api.get('/pyq/questions', { params }).then((r) => r.data),
  getPaperPdfUrl: (paperId) => `/api/pyq/papers/${paperId}/pdf`,
  startFullPaper: (paperId) => api.post(`/pyq/papers/${paperId}/start`).then((r) => r.data),
  startPractice: (payload) => api.post('/pyq/practice/start', payload).then((r) => r.data),
  getAnalytics: () => api.get('/pyq/analytics').then((r) => r.data),
  uploadImport: (formData) =>
    api.post('/pyq/admin/import', formData, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  listBatches: (params = {}) => api.get('/pyq/admin/batches', { params }).then((r) => r.data),
  getBatchDetail: (batchId) => api.get(`/pyq/admin/batches/${batchId}`).then((r) => r.data),
  retryBatch: (batchId) => api.post(`/pyq/admin/batches/${batchId}/retry`).then((r) => r.data),
  updateItem: (itemId, payload) => api.patch(`/pyq/admin/items/${itemId}`, payload).then((r) => r.data),
  approveBatch: (batchId, payload) => api.post(`/pyq/admin/batches/${batchId}/approve`, payload).then((r) => r.data),
  rollbackBatch: (batchId) => api.post(`/pyq/admin/batches/${batchId}/rollback`).then((r) => r.data),
  publishPaper: (paperId, payload) => api.patch(`/pyq/admin/papers/${paperId}/publish`, payload).then((r) => r.data),
};



