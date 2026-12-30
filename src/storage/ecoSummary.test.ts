import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isEcoSummary } from '../eco/contract';

/*
 * The SDK is replaced by spies so the test can prove the one property that
 * matters for the shared read quota: building and writing the summary makes
 * no server read. Only the local-cache read and the write may be called.
 */
const sdk = vi.hoisted(() => ({
  getDocsFromCache: vi.fn(),
  setDoc: vi.fn(async (..._args: unknown[]) => undefined),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  getDocFromServer: vi.fn(),
  getDocsFromServer: vi.fn(),
  onSnapshot: vi.fn(),
  collection: vi.fn((...path: unknown[]) => ({ path: path.slice(1).join('/') })),
  doc: vi.fn((...path: unknown[]) => ({ path: path.slice(1).join('/') })),
}));
vi.mock('firebase/firestore', () => sdk);
vi.mock('../firebase', () => ({ db: {} }));

const { rememberHistory } = await import('./historyMemo');
const { maybeWriteEcoSummary, shouldWriteEco, ecoItemsFromBuckets, ECO_THROTTLE_MS } = await import('./ecoSummary');

/** Recent Node has a localStorage of its own and older ones, such as the deploy's, have none. */
const freshStorage = () => {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  });
};

const HOUR = 3_600_000;
const now = Date.now();
const bucket = (items: Record<string, unknown>) => ({ data: () => ({ items }) });

describe('eco summary writer', () => {
  beforeEach(() => {
    for (const fn of Object.values(sdk)) fn.mockClear();
    freshStorage();
  });

  it('reads only the local cache, writes users/{uid}/eco/kanjiba, and makes no server read', async () => {
    sdk.getDocsFromCache.mockResolvedValueOnce({
      empty: false,
      docs: [bucket({ a: { s: 1, d: 5, due: now - HOUR, last: now - 2 * HOUR, r: 3 } })],
    });
    const written = await maybeWriteEcoSummary('u1', 'round-end', { appVersion: '0.1.0' });
    expect(isEcoSummary(written)).toBe(true);
    expect(written?.dueNow).toBe(1);
    expect(sdk.getDocsFromCache).toHaveBeenCalledTimes(1);
    expect(sdk.setDoc).toHaveBeenCalledTimes(1);
    expect(sdk.setDoc.mock.calls[0]?.[0]).toEqual({ path: 'users/u1/eco/kanjiba' });
    for (const read of [sdk.getDoc, sdk.getDocs, sdk.getDocFromServer, sdk.getDocsFromServer, sdk.onSnapshot]) {
      expect(read).not.toHaveBeenCalled();
    }
  });

  it('writes nothing over a cold cache', async () => {
    sdk.getDocsFromCache.mockResolvedValueOnce({ empty: true, docs: [] });
    expect(await maybeWriteEcoSummary('u1', 'open', { appVersion: 'x' })).toBeNull();
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });

  it('never throws into the app when the cache read fails', async () => {
    sdk.getDocsFromCache.mockRejectedValueOnce(new Error('offline, no cache'));
    await expect(maybeWriteEcoSummary('u1', 'hidden', { appVersion: 'x' })).resolves.toBeNull();
  });

  it('parses only well-formed records from the buckets', () => {
    const items = ecoItemsFromBuckets([
      bucket({ a: { due: 1, last: 2, r: 4 }, b: { due: 'x' }, c: null, d: { due: 3, last: 4 } }),
      { data: () => undefined },
    ]);
    expect(items).toEqual([{ due: 1, last: 2, reps: 4 }, { due: 3, last: 4, reps: 1 }]);
  });
});

describe('eco summary writer with the backlog buffer', () => {
  it('reports the buffered day from cached state alone', async () => {
    freshStorage();
    const DAY = 24 * HOUR;
    const items: Record<string, unknown> = {};
    for (let k = 0; k < 400; k += 1) items[`k${k}`] = { s: 5, d: 5, i: 5, due: now - 10 * DAY, last: now - 15 * DAY, r: 3 };
    const written: unknown[] = [];
    const summary = await maybeWriteEcoSummary(
      'u1',
      'round-end',
      { appVersion: 'x' },
      {
        readItems: async () => ecoItemsFromBuckets([{ id: 'kanji:3', data: () => ({ items }) }]),
        write: async (_uid, s) => void written.push(s),
        now: () => now,
        readBuffer: async () => ({
          setting: null,
          plan: {
            v: 1, kind: 'plan', day: new Date(now + 9 * HOUR).toISOString().slice(0, 10), updatedAt: now, minutes: 10,
            apps: { kanjiba: { minutes: 10, maxItems: 60, maxNew: 0, slot: null, focus: null, note: '' } },
          },
        }),
      },
    );
    expect(summary?.dueNow).toBe(60);
    expect(summary).toMatchObject({ buffered: 340, todayTarget: 60, newToday: 0 });
    expect(summary?.headline).toMatch(/^60 today · 340 in buffer, clear by /);
  });
});

describe('the v1.2 fields', () => {
  it('carries a loaded history, and still makes no server read', async () => {
    for (const fn of Object.values(sdk)) fn.mockClear();
    const cached = { empty: false, docs: [bucket({ a: { s: 1, d: 5, due: now - HOUR, last: now - 2 * HOUR, r: 3, l: 1 } })] };
    sdk.getDocsFromCache.mockResolvedValue(cached);
    const before = await maybeWriteEcoSummary('u2', 'round-end', { appVersion: 'before' });
    expect(before).not.toHaveProperty('history');
    expect(before).toMatchObject({ forecast: expect.arrayContaining([1]), weak: [] });

    rememberHistory('u2', [{ itemId: 'a', at: now, result: 'good' }]);
    const after = await maybeWriteEcoSummary('u2', 'round-end', { appVersion: 'after' });
    expect(after).toMatchObject({ history: [{ n: 1, right: 1 }], accuracy30: null });
    // Another learner's log is never attached.
    expect(await maybeWriteEcoSummary('u3', 'round-end', { appVersion: 'other' })).not.toHaveProperty('accuracy30', 1);
    for (const read of [sdk.getDoc, sdk.getDocs, sdk.getDocFromServer, sdk.getDocsFromServer, sdk.onSnapshot]) {
      expect(read).not.toHaveBeenCalled();
    }
    sdk.getDocsFromCache.mockReset();
  });
});

describe('shouldWriteEco', () => {
  const s = { v: 1, dueNow: 3 } as never;
  const t = s as { dueNow: number };
  const other = { ...t, dueNow: 4 } as never;

  it('always writes a changed summary at round end, even inside the throttle', () => {
    expect(shouldWriteEco('round-end', { at: now - 1000, last: s }, other, now)).toBe(true);
    expect(shouldWriteEco('round-end', { at: now - 1000, last: s }, s, now)).toBe(false);
  });

  it('holds hidden-page writes to one per ten minutes, and only when something changed', () => {
    expect(shouldWriteEco('hidden', { at: now - ECO_THROTTLE_MS + 1, last: s }, other, now)).toBe(false);
    expect(shouldWriteEco('hidden', { at: now - ECO_THROTTLE_MS - 1, last: s }, other, now)).toBe(true);
    expect(shouldWriteEco('hidden', { at: now - 10 * HOUR, last: s }, s, now)).toBe(false);
  });

  it('writes on open only when this device has not written for six hours', () => {
    expect(shouldWriteEco('open', null, s, now)).toBe(true);
    expect(shouldWriteEco('open', { at: now - HOUR, last: s }, other, now)).toBe(false);
    expect(shouldWriteEco('open', { at: now - 7 * HOUR, last: s }, s, now)).toBe(true);
  });
});
