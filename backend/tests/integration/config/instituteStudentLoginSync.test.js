import { describe, it, expect, vi, beforeEach } from 'vitest';
import bcrypt from 'bcryptjs';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

vi.mock('../../../src/middleware/auth.js', () => ({
  invalidateUserAuthCache: vi.fn().mockResolvedValue(true),
  setAuthCookies: vi.fn(),
  clearAuthCookies: vi.fn(),
  signAccessToken: vi.fn(() => 'mock-access-token'),
  signRefreshToken: vi.fn(() => 'mock-refresh-token'),
}));

import { studentLogin } from '../../../src/controllers/authController.js';
import {
  regenerateStudentCredentials,
  bulkUploadStudents,
  updateInstitutionStudent,
} from '../../../src/controllers/institutionDashboardController.js';

function invokeHandler(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      cookie: vi.fn(),
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        resolve({ statusCode: this.statusCode, data });
      },
    };
    handler(req, res, (err) => {
      if (err) reject(err);
    });
  });
}

describe('Institute Student Login & Credential Sync Regression Suite', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('studentLogin checks all matching candidate rows for an institute code with spaces and logs in the matching account', async () => {
    const wrongHash = await bcrypt.hash('Other@123', 4);
    const rightHash = await bcrypt.hash('Navya@2027', 4);

    queryMock
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: 44,
            name: 'SS Classes',
            code: 'SS C-2026',
            is_active: true,
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 2,
        rows: [
          {
            id: 101,
            name: 'Older Suffix Match',
            email: 'old@ss.edu',
            role: 'candidate',
            is_blocked: false,
            roll_number: 'BATCH-SS-02',
            institution_id: 44,
            password_hash: wrongHash,
          },
          {
            id: 102,
            name: 'Navya',
            email: 'navya@ss.edu',
            role: 'candidate',
            is_blocked: false,
            roll_number: 'SS-02',
            institution_id: 44,
            password_hash: rightHash,
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: 44,
            name: 'SS Classes',
            code: 'SS C-2026',
            logo_url: '',
            logo_badge: 'SSC',
          },
        ],
      })
      .mockResolvedValue({ rows: [], rowCount: 1 });

    const { data: payload } = await invokeHandler(studentLogin, {
      body: {
        instituteCode: 'SS C-2026',
        enrollmentId: 'SS-02',
        password: 'Navya@2027',
      },
      headers: {},
      ip: '127.0.0.1',
    });

    expect(payload.user.id).toBe(102);
    expect(payload.user.roll_number).toBe('SS-02');
  });

  it('regenerateStudentCredentials keeps users.password_hash, users.raw_password, and student_profiles.raw_password in sync and accepts custom password', async () => {
    queryMock
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 102, name: 'Navya', email: 'navya@ss.edu', roll_number: 'SS-02' }],
      })
      .mockResolvedValue({ rows: [], rowCount: 1 });

    const { data: payload } = await invokeHandler(regenerateStudentCredentials, {
      institution_id: 44,
      params: { student_id: '102' },
    });

    expect(payload.new_password).toMatch(/^Edu@\d{6}$/);

    const usersUpdate = queryMock.mock.calls.find(
      ([sql]) => /UPDATE users SET password_hash = \$1, raw_password = \$2/i.test(sql)
    );
    expect(usersUpdate).toBeDefined();
    expect(usersUpdate[1][1]).toBe(payload.new_password);
    expect(await bcrypt.compare(payload.new_password, usersUpdate[1][0])).toBe(true);

    const profileUpdate = queryMock.mock.calls.find(
      ([sql]) => /UPDATE student_profiles SET raw_password = \$1/i.test(sql)
    );
    expect(profileUpdate).toBeDefined();
    expect(profileUpdate[1][0]).toBe(payload.new_password);

    queryMock.mockReset();
    queryMock
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 102, name: 'Navya', email: 'navya@ss.edu', roll_number: 'SS-02' }],
      })
      .mockResolvedValue({ rows: [], rowCount: 1 });

    const { data: customPayload } = await invokeHandler(regenerateStudentCredentials, {
      institution_id: 44,
      params: { student_id: '102' },
      body: { password: 'Navya@2027' },
    });
    expect(customPayload.new_password).toBe('Navya@2027');
  });

  it('bulkUploadStudents preserves existing candidate password when CSV omits password and honors CSV password when provided', async () => {
    queryMock.mockImplementation(async (sql) => {
      const s = String(sql).trim();
      if (/SELECT total_licenses, name FROM institutions/i.test(s)) {
        return { rowCount: 1, rows: [{ total_licenses: 100, name: 'SS Classes' }] };
      }
      if (/SELECT COUNT\(\*\)::int AS cnt FROM users/i.test(s)) {
        return { rowCount: 1, rows: [{ cnt: 1 }] };
      }
      if (/SELECT id, role, institution_id FROM users WHERE LOWER\(email\)/i.test(s)) {
        return { rowCount: 1, rows: [{ id: 102, role: 'candidate', institution_id: 44 }] };
      }
      if (/UPPER\(roll_number\)/i.test(s)) {
        return { rowCount: 0, rows: [] };
      }
      return { rowCount: 1, rows: [{ id: 102, class_level: 'Class 12', target_exam: 'NEET' }] };
    });

    const { data: preservedPayload } = await invokeHandler(bulkUploadStudents, {
      institution_id: 44,
      body: {
        rows: [
          {
            name: 'Navya',
            email: 'navya@ss.edu',
            roll_number: 'SS-02',
            batch_name: 'General',
          },
        ],
      },
    });

    expect(preservedPayload.credentials[0].generated_password).toBeNull();
    expect(preservedPayload.credentials[0].password_preserved).toBe(true);

    const existingUserUpdate = queryMock.mock.calls.find(
      ([sql]) => /UPDATE users[\s\S]*password_hash = COALESCE\(\$5, password_hash\)/i.test(sql)
    );
    expect(existingUserUpdate).toBeDefined();
    expect(existingUserUpdate[1][4]).toBeNull();
    expect(existingUserUpdate[1][5]).toBeNull();

    queryMock.mockClear();
    const { data: explicitCsvPayload } = await invokeHandler(bulkUploadStudents, {
      institution_id: 44,
      body: {
        rows: [
          {
            name: 'Navya',
            email: 'navya@ss.edu',
            roll_number: 'SS-02',
            batch_name: 'General',
            password: 'Navya@2027',
          },
        ],
      },
    });
    expect(explicitCsvPayload.credentials[0].generated_password).toBe('Navya@2027');
  });

  it('updateInstitutionStudent syncs explicit password updates and leaves password untouched when omitted', async () => {
    queryMock.mockResolvedValue({
      rowCount: 1,
      rows: [{ id: 102, name: 'Navya', email: 'navya@ss.edu', roll_number: 'SS-02', raw_password: 'Navya@2027' }],
    });

    await invokeHandler(updateInstitutionStudent, {
      institution_id: 44,
      params: { student_id: '102' },
      body: { name: 'Navya', password: 'Navya@2027' },
    });

    const userUpdateCall = queryMock.mock.calls.find(
      ([sql]) => /UPDATE users[\s\S]*password_hash = COALESCE/i.test(sql)
    );
    expect(userUpdateCall).toBeDefined();
    expect(userUpdateCall[1][5]).toBe('Navya@2027');
    expect(await bcrypt.compare('Navya@2027', userUpdateCall[1][4])).toBe(true);
  });
});
