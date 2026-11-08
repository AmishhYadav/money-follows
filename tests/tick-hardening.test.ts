// The tick's outside-world edges: the FX fetch (timeout, back-off after failure) and the cron
// secret check (a wrong header must not cost a Vault call per request).

import { beforeEach, describe, expect, it, vi } from 'vitest';

const secretFn = vi.hoisted(() => vi.fn<(admin: unknown, name: string) => Promise<string | null>>());

vi.mock('../supabase/functions/_shared/server.ts', () => ({
  adminClient: () => {
    throw new Error('no real client in tests');
  },
  json: (data: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(data), init),
  safeEqual: (a: string, b: string) => a === b,
  secret: secretFn,
  serverError: () => new Response('{}', { status: 500 }),
  vapidKeys: async () => ({}),
}));

interface TickModule {
  syncFxRates(admin: unknown, nowMs: number, fetchFn?: typeof fetch): Promise<{ day: string; count: number; skipped?: boolean }>;
  resetFxBackoff(): void;
  authorized(req: Request, admin: unknown, nowMs?: number): Promise<boolean>;
  resetCronSecretCache(): void;
  FX_RETRY_AFTER_MS: number;
  FX_FETCH_TIMEOUT_MS: number;
  CRON_SECRET_REFETCH_MS: number;
}
const TICK = '../supabase/functions/api/tick.ts';
const tick = (await import(/* @vite-ignore */ TICK)) as TickModule;

/** Minimal PostgREST stand-in: nothing stored for today yet, writes succeed. */
function emptyFxAdmin() {
  const chain: Record<string, unknown> = {};
  const q = () => chain;
  Object.assign(chain, {
    select: q, eq: q, limit: async () => ({ data: [], error: null }),
    delete: q, upsert: async () => ({ error: null }),
  });
  return { from: () => chain };
}

const NOW = Date.parse('2026-11-07T01:00:00Z');
const okFetch = () =>
  vi.fn(async () =>
    new Response(JSON.stringify({ base: 'INR', date: '2026-11-07', rates: { USD: 0.0119 } }), { status: 200 }),
  ) as unknown as typeof fetch;

describe('syncFxRates: timeout and back-off', () => {
  beforeEach(() => tick.resetFxBackoff());

  it('gives the fetch an abort signal so a hung provider cannot stall the tick', async () => {
    const fetchFn = okFetch();
    await tick.syncFxRates(emptyFxAdmin(), NOW, fetchFn);
    const init = (fetchFn as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls[0][1];
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(tick.FX_FETCH_TIMEOUT_MS).toBe(5000);
  });

  it('after a failed fetch it does not retry every minute, then tries again after the back-off', async () => {
    const failing = vi.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    await expect(tick.syncFxRates(emptyFxAdmin(), NOW, failing)).rejects.toThrow('network down');

    // the next minutes: no new request
    for (let i = 1; i <= 5; i++) {
      const res = await tick.syncFxRates(emptyFxAdmin(), NOW + i * 60_000, failing);
      expect(res.skipped).toBe(true);
    }
    expect(failing).toHaveBeenCalledTimes(1);

    // an hour later it tries again, and success clears the way
    const healthy = okFetch();
    const res = await tick.syncFxRates(emptyFxAdmin(), NOW + tick.FX_RETRY_AFTER_MS + 1, healthy);
    expect(healthy).toHaveBeenCalledTimes(1);
    expect(res.count).toBeGreaterThan(0);
  });

  it('treats a non-200 answer as a failure that backs off too', async () => {
    const bad = vi.fn(async () => new Response('nope', { status: 503 })) as unknown as typeof fetch;
    await expect(tick.syncFxRates(emptyFxAdmin(), NOW, bad)).rejects.toThrow('frankfurter 503');
    await tick.syncFxRates(emptyFxAdmin(), NOW + 60_000, bad);
    expect(bad).toHaveBeenCalledTimes(1);
  });
});

describe('cron secret check', () => {
  const req = (header: string | null) =>
    new Request('https://example.test/api/tick', { method: 'POST', headers: header ? { 'x-mf-cron': header } : {} });

  beforeEach(() => {
    tick.resetCronSecretCache();
    secretFn.mockReset();
    secretFn.mockResolvedValue('right-secret');
  });

  it('does not ask Vault again for every wrong header', async () => {
    for (let i = 0; i < 10; i++) {
      expect(await tick.authorized(req('wrong'), {}, NOW + i * 1000)).toBe(false);
    }
    expect(secretFn).toHaveBeenCalledTimes(1);
    // the real cron still gets in from the cached secret
    expect(await tick.authorized(req('right-secret'), {}, NOW + 20_000)).toBe(true);
    expect(secretFn).toHaveBeenCalledTimes(1);
  });

  it('picks up a rotated secret, but at most once a minute', async () => {
    expect(await tick.authorized(req('right-secret'), {}, NOW)).toBe(true);
    secretFn.mockResolvedValue('rotated');
    expect(await tick.authorized(req('rotated'), {}, NOW + 30_000)).toBe(false);
    expect(secretFn).toHaveBeenCalledTimes(1);
    expect(await tick.authorized(req('rotated'), {}, NOW + tick.CRON_SECRET_REFETCH_MS + 1)).toBe(true);
    expect(secretFn).toHaveBeenCalledTimes(2);
  });

  it('rejects a missing header without touching Vault', async () => {
    expect(await tick.authorized(req(null), {}, NOW)).toBe(false);
    expect(secretFn).not.toHaveBeenCalled();
  });
});
