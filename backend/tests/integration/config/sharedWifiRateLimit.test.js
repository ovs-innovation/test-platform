import { describe, it, expect } from 'vitest';
import { resolveAuthRateLimitKey } from '../../../src/middleware/rateLimiter.js';

describe('Shared Institute Wi-Fi Login Rate Limiting', () => {
  it('assigns distinct rate-limit keys for different students on the same Wi-Fi IP', () => {
    const reqStudentA = {
      ip: '203.0.113.10',
      body: { identifier: 'DRON-2026-001' },
    };
    const reqStudentB = {
      ip: '203.0.113.10',
      body: { identifier: 'DRON-2026-002' },
    };

    const keyA = resolveAuthRateLimitKey(reqStudentA);
    const keyB = resolveAuthRateLimitKey(reqStudentB);

    expect(keyA).toBe('auth_203.0.113.10_dron-2026-001');
    expect(keyB).toBe('auth_203.0.113.10_dron-2026-002');
    expect(keyA).not.toBe(keyB);
  });

  it('assigns the same key for repeated attempts against the same student account from the same IP', () => {
    const req1 = { ip: '203.0.113.10', body: { email: 'Student@School.edu ' } };
    const req2 = { ip: '203.0.113.10', body: { email: 'student@school.edu' } };

    expect(resolveAuthRateLimitKey(req1)).toBe(resolveAuthRateLimitKey(req2));
  });

  it('falls back to IP-scoped key when no identifier is provided', () => {
    const req = { ip: '203.0.113.10', body: {} };
    expect(resolveAuthRateLimitKey(req)).toBe('auth_ip_203.0.113.10');
  });
});
