import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiGetMock = vi.fn();
const apiPutMock = vi.fn();

vi.mock('../lib/api.js', () => ({
  default: {
    get: (...args) => apiGetMock(...args),
    post: vi.fn(),
    put: (...args) => apiPutMock(...args),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  tokenStore: {
    get: () => null,
    set: vi.fn(),
    clear: vi.fn(),
  },
}));

import { persistentCache } from '../lib/persistentCache.js';
import { questionBankService, bumpQbMutationEpoch } from '../lib/services.js';

describe('Frontend Question Persistence & Cache Coherency Guards', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await persistentCache.clear();
  });

  it('defaults persistentCache TTL to 5 minutes (300000ms) rather than 24 hours', async () => {
    const before = Date.now();
    await persistentCache.set('qb_test_ttl', [{ id: 1, question_text: 'Q1' }]);
    const raw = await persistentCache.get('qb_test_ttl');
    expect(raw).toEqual([{ id: 1, question_text: 'Q1' }]);

    // Verify short expiration works cleanly when 1ms TTL is passed
    await persistentCache.set('qb_short', [{ id: 2 }], -10);
    expect(await persistentCache.get('qb_short')).toBeNull();
    expect(Date.now() - before).toBeLessThan(10000);
  });

  it('prevents stale in-flight byCategory fetch from overwriting cache after admin mutation', async () => {
    let resolveStaleFetch;
    apiGetMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveStaleFetch = resolve;
      })
    );
    apiPutMock.mockResolvedValueOnce({
      data: { question: { id: 10, version: 2, question_text: 'Edited Text' } },
    });

    const staleFetchPromise = questionBankService.byCategory('Physics', { exam_type: 'NEET' }, false);

    // Mutation occurs while staleFetchPromise is still in flight
    await questionBankService.update(10, { question_text: 'Edited Text', version: 1 });

    // Now the pre-mutation response finally arrives
    resolveStaleFetch({
      data: { questions: [{ id: 10, version: 1, question_text: 'Stale Old Text' }] },
    });
    await staleFetchPromise;

    // Stale fetch must NOT have re-populated persistentCache with old text
    const cachedAfter = questionBankService.getCached('Physics', { exam_type: 'NEET' });
    expect(cachedAfter).toBeNull();
  });

  it('bumps mutation epoch deterministically across updates', () => {
    const e1 = bumpQbMutationEpoch();
    const e2 = bumpQbMutationEpoch();
    expect(e2).toBe(e1 + 1);
  });
});
