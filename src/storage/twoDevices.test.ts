import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextAppetite } from '../domain/pacing';

/**
 * Two devices and a server, with Firestore's rules for a merging write: maps go
 * key by key, and a write made offline is sent later, unchanged, and wins over
 * whatever is there by then.
 */
type Doc = Record<string, unknown>;
const DELETE = Symbol('delete');
const isMap = (x: unknown): x is Doc => typeof x === 'object' && x !== null && !Array.isArray(x);
const mergeInto = (to: Doc, from: Doc): Doc => {
  const out: Doc = { ...to };
  for (const [k, v] of Object.entries(from)) {
    if (v === DELETE) delete out[k];
    else out[k] = isMap(v) ? mergeInto(isMap(out[k]) ? (out[k] as Doc) : {}, v) : v;
  }
  return out;
};

interface Device {
  docs: Map<string, Doc>;
  queue: [string, Doc][];
  store: Map<string, string>;
  online: boolean;
  listener: ((snapshot: unknown) => void) | null;
}
const world = vi.hoisted(() => ({ server: new Map<string, unknown>(), on: null as unknown }));
const server = world.server as Map<string, Doc>;
const here = (): Device => world.on as Device;

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => {
  const path = (...parts: unknown[]) => ({ path: parts.slice(1).join('/') });
  return {
    Timestamp: { fromMillis: (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) }) },
    collection: path,
    doc: path,
    deleteField: () => DELETE,
    serverTimestamp: () => 0,
    writeBatch: vi.fn(),
    getDocsFromCache: () => new Promise(() => {}),
    setDoc: (ref: { path: string }, data: Doc) => {
      const d = here();
      d.docs.set(ref.path, mergeInto(d.docs.get(ref.path) ?? {}, data));
      if (!d.online) {
        d.queue.push([ref.path, data]);
        return new Promise(() => {});
      }
      server.set(ref.path, mergeInto(server.get(ref.path) ?? {}, data));
      return Promise.resolve();
    },
    onSnapshot: (_ref: unknown, _options: unknown, next: (s: unknown) => void) => {
      here().listener = next;
      return () => {};
    },
  };
});

const { intervalAfter, recordReview, subscribeReviewStates, undoReview } = await import('./reviewState');

const BUCKET = 'users/u/reviews/vocab-reading:5';
const DAY = 86_400_000;
const now = Date.now();

const device = (): Device => ({ docs: new Map(), queue: [], store: new Map(), online: true, listener: null });
const on = (d: Device): Device => {
  world.on = d;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => d.store.get(k) ?? null,
    setItem: (k: string, v: string) => void d.store.set(k, v),
  });
  return d;
};
/** Sends what waited, then hears from the server. */
const sync = (d: Device) => {
  on(d).online = true;
  for (const [path, data] of d.queue.splice(0)) server.set(path, mergeInto(server.get(path) ?? {}, data));
  d.docs = new Map(server);
  if (!d.listener) subscribeReviewStates('u', () => {});
  d.listener?.({
    docs: [...d.docs].map(([path, data]) => ({ id: path.split('/').pop(), data: () => data })),
    metadata: { fromCache: false, hasPendingWrites: false },
  });
};
const answer = (d: Device, at: number, result: 'good' | 'fail', itemId = '毎月|まいげつ') => {
  on(d);
  void recordReview('u', { mode: 'vocab-reading', level: '5', itemId, result, current: null, now: new Date(at) });
};
const stored = (itemId = '毎月|まいげつ') =>
  ((server.get(BUCKET)?.['items'] as Doc | undefined)?.[itemId] ?? null) as { last: number; g: string } | null;

beforeEach(() => server.clear());

describe('one word answered on two devices', () => {
  it('has the older answer on the account after the offline device comes back, until the other one hears of it', () => {
    const phone = device();
    const pc = device();
    on(phone).online = false;
    answer(phone, now - 2 * DAY, 'fail');
    answer(pc, now - DAY, 'good');
    expect(stored()?.last).toBe(now - DAY);
    sync(phone);
    expect(stored()?.last).toBe(now - 2 * DAY); // the fault: the date went back

    sync(pc);
    expect(stored()).toMatchObject({ last: now - DAY, g: 'good' });
    // Settled: neither writes again.
    sync(phone);
    sync(pc);
    expect(stored()?.last).toBe(now - DAY);
  });

  it('leaves a newer answer from another device alone', () => {
    const phone = device();
    const pc = device();
    answer(pc, now - DAY, 'good');
    answer(phone, now - 1000, 'fail');
    sync(pc);
    expect(stored()).toMatchObject({ last: now - 1000, g: 'fail' });
  });

  it('does not bring back an answer that was undone', async () => {
    const pc = device();
    answer(pc, now - 1000, 'fail');
    await undoReview('u', { mode: 'vocab-reading', level: '5', itemId: '毎月|まいげつ', previous: null });
    sync(pc);
    expect(stored()).toBeNull();
  });

  it('does not bring back an answer the account no longer has at all', () => {
    const pc = device();
    answer(pc, now - 1000, 'good');
    server.clear();
    sync(pc);
    expect(stored()).toBeNull();
  });
});

describe('the interval on the verdict', () => {
  it('is known at once, without waiting for the server, and is the one stored', () => {
    const phone = on(device());
    phone.online = false;
    for (const result of ['good', 'fail', 'easy'] as const) {
      const input = { mode: 'vocab-reading', level: '5', itemId: result, result, current: null, now: new Date(now) } as const;
      const said = intervalAfter(input);
      void recordReview('u', input);
      expect(said).toBeGreaterThan(0);
      expect((phone.docs.get(BUCKET)?.['items'] as Record<string, { i: number }>)[result]?.i).toBe(said);
    }
  });
});

describe('a round open on another device', () => {
  it('costs nothing: a round in progress is stored with no answers, which is no evidence', () => {
    for (const ration of [4, 8, 12, 30]) {
      expect(nextAppetite(ration, { finished: false, offered: 15, answered: 0, right: 0 })).toBe(ration);
    }
  });
});
