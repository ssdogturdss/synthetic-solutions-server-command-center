/**
 * Unit tests for the token auto-refresh logic in api.ts.
 *
 * Covers:
 *  1. Happy path  — 401 triggers silent refresh + transparent retry
 *  2. Auth-endpoint bypass — /api/auth/* never enters the refresh loop
 *  3. Deduplication — two concurrent 401s trigger exactly ONE refresh call
 *  4. Failure path — expired refresh token propagates as ApiError, not swallowed
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  setApiBaseUrl,
  setApiTokenGetter,
  setApiTokenRefresher,
  ApiError,
  api,
} from './api';

// ---------------------------------------------------------------------------
// Helpers — build minimal fetch Response objects
// ---------------------------------------------------------------------------

function makeResponse(status: number, body: unknown = {}): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
    headers: new Headers({ 'content-type': 'application/json' }),
  } as unknown as Response;
}

// ---------------------------------------------------------------------------
// Reset module-level state between tests so a failed test can't poison the next.
// We do this by re-registering setters with safe defaults before every test.
// ---------------------------------------------------------------------------

beforeEach(() => {
  setApiBaseUrl('http://test-server');
  setApiTokenGetter(() => 'initial-access-token');
  // Default: refresher returns null (simulates expired refresh token)
  setApiTokenRefresher(() => Promise.resolve(null));
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. Happy path — 401 → refresh → retry succeeds transparently
// ---------------------------------------------------------------------------

describe('token auto-refresh', () => {
  it('silently refreshes on 401 and returns the retried response', async () => {
    const freshToken = 'fresh-access-token';
    const successData = [{ id: 1, name: 'prod-1' }];

    const mockFetch = vi.fn()
      .mockResolvedValueOnce(makeResponse(401, { error: 'Unauthorized' }))
      .mockResolvedValueOnce(makeResponse(200, successData));
    vi.stubGlobal('fetch', mockFetch);

    setApiTokenRefresher(() => Promise.resolve(freshToken));

    const result = await api.servers.list();

    expect(result).toEqual(successData);
    // fetch was called twice: original (401) + retry (200)
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // Second call must carry the new Authorization header
    const secondCallHeaders = mockFetch.mock.calls[1][1]?.headers as Record<string, string>;
    expect(secondCallHeaders['Authorization']).toBe(`Bearer ${freshToken}`);
  });

  it('does not retry when refresher returns null', async () => {
    // Default beforeEach: refresher returns null
    const mockFetch = vi.fn()
      .mockResolvedValueOnce(makeResponse(401, { error: 'Unauthorized' }));
    vi.stubGlobal('fetch', mockFetch);

    await expect(api.servers.list()).rejects.toThrow(ApiError);
    // Only one fetch — no retry when fresh token is null
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// 2. Auth-endpoint bypass — /api/auth/* must never trigger the refresh loop
// ---------------------------------------------------------------------------

describe('auth endpoint bypass', () => {
  it('does NOT attempt refresh when the 401 comes from an /api/auth/ endpoint', async () => {
    const refresher = vi.fn().mockResolvedValue('new-token');
    setApiTokenRefresher(refresher);

    const mockFetch = vi.fn()
      .mockResolvedValueOnce(makeResponse(401, { error: 'Unauthorized' }));
    vi.stubGlobal('fetch', mockFetch);

    // api.auth.me hits /api/auth/me — must NOT trigger refresh loop
    await expect(api.auth.me()).rejects.toThrow(ApiError);

    // fetch was called exactly once — no retry
    expect(mockFetch).toHaveBeenCalledTimes(1);
    // Refresher was never invoked
    expect(refresher).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 3. Deduplication — two concurrent 401s → exactly one refresh call
//
// JS single-thread microtask ordering guarantees deduplication:
//   • requestA fires fetch → 401, sets _refreshPromise, suspends
//   • requestB fires fetch → 401 (next microtask), sees _refreshPromise already
//     set, joins it — no second refresh call
//   • both retries succeed transparently
// ---------------------------------------------------------------------------

describe('concurrent 401 deduplication', () => {
  it('fires only one refresh when two requests receive 401 simultaneously', async () => {
    const freshToken = 'deduplicated-fresh-token';
    let refreshCallCount = 0;

    // Immediately-resolving refresher — deduplication still holds because
    // _refreshPromise is set synchronously before the first refresh awaits,
    // so the second 401 always joins the existing promise.
    setApiTokenRefresher(async () => {
      refreshCallCount++;
      return freshToken;
    });

    const mockFetch = vi.fn()
      // Both initial requests get 401
      .mockResolvedValueOnce(makeResponse(401, { error: 'Unauthorized' }))
      .mockResolvedValueOnce(makeResponse(401, { error: 'Unauthorized' }))
      // Both retries succeed
      .mockResolvedValueOnce(makeResponse(200, [{ id: 1 }]))
      .mockResolvedValueOnce(makeResponse(200, [{ id: 2 }]));
    vi.stubGlobal('fetch', mockFetch);

    // Fire two requests concurrently
    const [resultA, resultB] = await Promise.all([
      api.servers.list(),
      api.servers.list(),
    ]);

    expect(resultA).toBeDefined();
    expect(resultB).toBeDefined();

    // Only ONE refresh call despite two concurrent 401s
    expect(refreshCallCount).toBe(1);
    // Total: 2 initial (401) + 2 retries = 4 fetch calls
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });
});

// ---------------------------------------------------------------------------
// 4. Failure path — refresh token expired → ApiError propagates to caller
// ---------------------------------------------------------------------------

describe('refresh failure path', () => {
  it('propagates 401 ApiError when refresh token is expired (refresher returns null)', async () => {
    // Default beforeEach: refresher returns null
    const mockFetch = vi.fn()
      .mockResolvedValueOnce(makeResponse(401, { error: 'Unauthorized' }));
    vi.stubGlobal('fetch', mockFetch);

    const err = await api.servers.list().catch((e) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(401);
    // fetch called once — no retry when fresh token is null
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('propagates 401 ApiError when retry after refresh is also rejected', async () => {
    const freshToken = 'new-but-also-rejected-token';
    setApiTokenRefresher(() => Promise.resolve(freshToken));

    const mockFetch = vi.fn()
      .mockResolvedValueOnce(makeResponse(401, { error: 'Unauthorized' }))    // original
      .mockResolvedValueOnce(makeResponse(401, { error: 'Still Unauthorized' })); // retry
    vi.stubGlobal('fetch', mockFetch);

    const err = await api.servers.list().catch((e) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(401);
    // fetch called twice (original + retry)
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('throws ApiError (not a generic Error) so callers can inspect the status code', async () => {
    // Default beforeEach: refresher returns null
    const mockFetch = vi.fn()
      .mockResolvedValueOnce(makeResponse(401, { error: 'Unauthorized' }));
    vi.stubGlobal('fetch', mockFetch);

    const err = await api.servers.list().catch((e) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err.name).toBe('ApiError');
    expect(err.status).toBe(401);
  });
});
