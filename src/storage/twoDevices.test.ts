import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextAppetite } from '../domain/pacing';
import type { ItemReviewState } from '../domain/review';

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
    else if (isMap(v) && 'add' in v) out[k] = [...new Set([...((out[k] as unknown[] | undefined) ?? []), v['add']])];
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
    arrayUnion: (x: unknown) => ({ add: x }),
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
const { appendReview, dayEntries, markUndone } = await import('./reviewLog');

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
const WORD = '毎月|まいげつ';
/** What this device would show for the word now, which is what a grade applies to and what an undo puts back. */
const seen = (d: Device, itemId = WORD): ItemReviewState | null => {
  const e = (d.docs.get(BUCKET)?.['items'] as Record<string, Record<string, number>> | undefined)?.[itemId];
  if (!e) return null;
  const at = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) }) as ItemReviewState['dueAt'];
  return { itemId, stability: e['s']!, difficulty: e['d']!, totalReps: e['r']!, lapses: e['l']!, intervalDays: e['i']!, dueAt: at(e['due']!), lastReviewedAt: at(e['last']!) } as ItemReviewState;
};
/** One answer. Returns its undo. */
const answer = (d: Device, at: number, result: 'good' | 'fail', itemId = WORD, current: ItemReviewState | null = seen(d, itemId)) => {
  on(d);
  void recordReview('u', { mode: 'vocab-reading', level: '5', itemId, result, current, now: new Date(at) });
  return () => {
    on(d);
    void undoReview('u', { mode: 'vocab-reading', level: '5', itemId, previous: current });
  };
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

describe('an undo on one device and an answer on another', () => {
  it('keeps a first answer that the offline device never saw when it undoes its own', () => {
    const phone = device();
    const pc = device();
    on(phone).online = false;
    const undo = answer(phone, now - 3000, 'fail');
    answer(pc, now - 2000, 'good');
    undo(); // the word was new to the phone, so its undo removes the entry
    sync(phone);
    expect(stored()).toBeNull();
    sync(pc);
    expect(stored()).toMatchObject({ last: now - 2000, g: 'good' });
    sync(phone);
    expect(stored()?.last).toBe(now - 2000);
  });

  it('goes on protecting the answer before the undone one', () => {
    const phone = device();
    const pc = device();
    on(pc).online = false;
    answer(pc, now - 3 * DAY, 'fail');
    answer(phone, now - 2 * DAY, 'good');
    const undo = answer(phone, now - 1000, 'fail');
    undo();
    expect(stored()?.last).toBe(now - 2 * DAY);
    sync(pc); // sends its older answer
    sync(phone);
    expect(stored()).toMatchObject({ last: now - 2 * DAY, g: 'good' });
  });

  it('and does so after a grade was lowered and then undone', () => {
    const phone = device();
    const pc = device();
    on(pc).online = false;
    answer(pc, now - 3 * DAY, 'fail');
    answer(phone, now - 2 * DAY, 'good');
    const before = seen(phone);
    answer(phone, now - 2000, 'good');
    const undo = answer(phone, now - 1000, 'fail', WORD, before); // "that was a typo"
    undo();
    sync(pc);
    sync(phone);
    expect(stored()?.last).toBe(now - 2 * DAY);
  });

  it('does not bring back what the other device undid', () => {
    const phone = device();
    const pc = device();
    const undoPc = answer(pc, now - 3000, 'good');
    sync(phone);
    const undoPhone = answer(phone, now - 2000, 'fail');
    undoPhone();
    sync(pc);
    undoPc();
    sync(phone);
    sync(pc);
    expect(stored()).toBeNull();
  });
});

describe('any order of answers, undos, lost connections and midnights', () => {
  it('ends with the newest answer that was not undone, and each such answer once in the log', () => {
    for (let run = 1; run <= 300; run++) {
      server.clear();
      let seed = run * 7919;
      const chance = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
      const words = ['a', 'b'];
      const devices = [device(), device()];
      const last: (null | { at: number; word: string; undo: () => void })[] = [null, null];
      const kept = new Map<number, string>();
      const bases = new Set<number>();
      let undoneBasis = false;
      let at = now - 6 * DAY;
      for (let step = 0; step < 24; step++) {
        at += Math.ceil(chance() * DAY * 0.45);
        const i = chance() < 0.5 ? 0 : 1;
        const d = on(devices[i]!);
        const what = chance();
        const mine = last[i];
        if (what < 0.5) {
          const word = words[chance() < 0.5 ? 0 : 1]!;
          const basis = seen(d, word)?.lastReviewedAt?.toMillis();
          if (basis !== undefined && !kept.has(basis)) undoneBasis = true;
          if (basis !== undefined) bases.add(basis);
          last[i] = { at, word, undo: answer(d, at, chance() < 0.6 ? 'good' : 'fail', word) };
          kept.set(at, word);
          void appendReview('u', { itemId: word, mode: 'vocab-reading', quiz: 'vocab-reading', input: 'keyboard', result: 'good', elapsedDays: 0, predictedRecall: 1, responseMs: 900, at: new Date(at) } as Parameters<typeof appendReview>[1]);
        } else if (what < 0.7 && mine) {
          // An answer the other device already built on: its undo is a question of what he meant, not of a lost answer.
          if (bases.has(mine.at)) undoneBasis = true;
          mine.undo();
          void markUndone('u', mine.at, mine.word);
          kept.delete(mine.at);
          last[i] = null;
        } else if (what < 0.85) d.online = false;
        else sync(d);
      }
      for (let i = 0; i < 6; i++) devices.forEach(sync);

      const logged = [...server].filter(([path]) => path.includes('/reviewLog/')).flatMap(([, data]) => dayEntries(data).map((e) => e.t));
      expect(logged.sort((a, b) => a - b), `run ${run}`).toEqual([...kept.keys()].sort((a, b) => a - b));
      if (undoneBasis) continue;
      for (const word of words) {
        const newest = [...kept].filter(([, w]) => w === word).map(([t]) => t).at(-1) ?? null;
        expect(stored(word)?.last ?? null, `run ${run}, ${word}`).toBe(newest);
      }
    }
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
