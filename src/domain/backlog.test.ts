import { describe, expect, it } from 'vitest';
import {
  MAX_CAPACITY,
  MIN_CAPACITY,
  PARKED_DUE,
  byReleasePriority,
  computeBacklog,
  fallbackCapacity,
  groupByBucket,
  memoryKey,
  parkCandidates,
  parkPatch,
  sessionCaps,
  shortDate,
  unparkDue,
  type BacklogEntry,
  type BufferMeta,
} from './backlog';
import { dayKey } from './days';
import type { Level } from './items';
import type { ReviewMode } from './modes';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 11, 12, 0); // local noon
const T = NOW.getTime();

function entry(
  itemId: string,
  overdueDays: number,
  over: Partial<BacklogEntry> = {},
): BacklogEntry {
  return {
    mode: 'kanji' as ReviewMode,
    itemId,
    level: '3' as Level,
    s: 5,
    due: T - overdueDays * DAY,
    last: T - overdueDays * DAY - 5 * DAY,
    ...over,
  };
}

function many(n: number, overdueDays: number, over: Partial<BacklogEntry> = {}): BacklogEntry[] {
  return Array.from({ length: n }, (_, k) => entry(`k${k}`, overdueDays, over));
}

const cap = (plan: number | null, fallback = 60) => ({ plan, fallback });

describe('twins share a day', () => {
  it('offers only the vocabulary side with the lower recall and holds the other until tomorrow', () => {
    const reading = entry('w1', 10, { mode: 'vocab-reading', s: 30 });
    const writing = entry('w1', 10, { mode: 'vocab-writing', s: 2 });
    const view = computeBacklog([reading, writing], null, cap(null), NOW);
    expect(view.dueToday).toBe(1);
    expect(view.twinsHeld).toBe(1);
    // The weaker memory (writing, lower stability) is the one asked.
    expect(view.hidden.has(memoryKey('vocab-reading', 'w1'))).toBe(true);
    expect(view.hidden.get(memoryKey('vocab-reading', 'w1'))).toBe(new Date(2026, 11, 12).getTime());
    expect(view.write).toBeNull();
  });

  it('leaves a word alone when only one side is due', () => {
    const reading = entry('w1', 10, { mode: 'vocab-reading' });
    const writing = entry('w1', -3, { mode: 'vocab-writing' });
    const view = computeBacklog([reading, writing], null, cap(null), NOW);
    expect(view.dueToday).toBe(1);
    expect(view.hidden.size).toBe(0);
  });
});

describe('parking', () => {
  it('parks only what is both long overdue and forgotten', () => {
    const forgotten = entry('a', 90, { s: 1, last: T - 100 * DAY });
    const stable = entry('b', 90, { s: 400, last: T - 100 * DAY }); // recall still high
    const recent = entry('c', 20, { s: 0.5, last: T - 25 * DAY }); // forgotten but not 60 days over
    expect(parkCandidates([forgotten, stable, recent], NOW).map((e) => e.itemId)).toEqual(['a']);
  });

  it('is idempotent: a parked item is never a candidate again', () => {
    const forgotten = entry('a', 90, { s: 1, last: T - 100 * DAY });
    const parked = { ...forgotten, ...parkPatch(forgotten) };
    expect(parkCandidates([parked], NOW)).toEqual([]);
  });

  it('keeps the original due and touches no memory state, so un-parking restores it exactly', () => {
    const forgotten = entry('a', 90, { s: 1.3, last: T - 100 * DAY });
    const patch = parkPatch(forgotten);
    expect(Object.keys(patch).sort()).toEqual(['due', 'od', 'parked']);
    expect(patch.due).toBe(PARKED_DUE);
    const parked = { ...forgotten, ...patch };
    expect(unparkDue(parked)).toBe(forgotten.due);
    expect(parked.s).toBe(1.3);
    expect(parked.last).toBe(forgotten.last);
  });

  it('counts parked items apart from what is due', () => {
    const parked = { ...entry('a', 90), parked: true, due: PARKED_DUE, od: T - 90 * DAY };
    const view = computeBacklog([parked, entry('b', 1)], null, cap(null), NOW);
    expect(view.parked).toBe(1);
    expect(view.dueToday).toBe(1);
  });

  it('groups writes by review document, one per mode and stored level', () => {
    const groups = groupByBucket([
      entry('a', 1),
      entry('b', 1),
      entry('c', 1, { mode: 'vocab-reading', level: '1b' }),
    ]);
    expect([...groups.keys()].sort()).toEqual(['kanji:3', 'vocab-reading:1b']);
    expect(groups.get('kanji:3')).toHaveLength(2);
  });
});

describe('the buffer', () => {
  it('stays out of the way while three days of work or less is due', () => {
    const view = computeBacklog(many(180, 5), null, cap(60), NOW);
    expect(view.active).toBe(false);
    expect(view.dueToday).toBe(180);
    expect(view.write).toBeNull();
  });

  it('engages above three days of work, shows one day and proposes its meta', () => {
    const view = computeBacklog(many(500, 5), null, cap(60), NOW);
    expect(view.active).toBe(true);
    expect(view.dueToday).toBe(60);
    expect(view.buffered).toBe(440);
    expect(view.perDay).toBe(60);
    expect(view.write).toEqual({ kind: 'create', meta: { createdAt: T, perDay: 60, total: 500, since: T } });
    // 440 left after today at 60 a day: eight more days.
    expect(view.clearBy).toBe(dayKey(new Date(2026, 11, 19)));
  });

  it('releases in priority order: N5 before N3, kanji before vocabulary, stable before shaky', () => {
    const entries = [
      entry('n3-shaky', 5, { s: 1 }),
      entry('n3-vocab', 5, { mode: 'vocab-reading', s: 50 }),
      entry('n5', 5, { level: '5', s: 0.5 }),
      entry('n3-stable', 5, { s: 40 }),
    ];
    const sorted = [...entries].sort(byReleasePriority).map((e) => e.itemId);
    expect(sorted).toEqual(['n5', 'n3-stable', 'n3-shaky', 'n3-vocab']);

    const meta: BufferMeta = { createdAt: T, perDay: 1, total: 4, since: T };
    const view = computeBacklog(entries, meta, cap(null), NOW);
    expect(view.dueToday).toBe(1);
    expect(view.hidden.has(memoryKey('kanji', 'n5'))).toBe(false);
    expect(view.hidden.get(memoryKey('kanji', 'n3-stable'))).toBe(new Date(2026, 11, 12).getTime());
    expect(view.hidden.get(memoryKey('vocab-reading', 'n3-vocab'))).toBe(new Date(2026, 11, 14).getTime());
  });

  it('releases per day from the meta without rewriting anything', () => {
    const meta: BufferMeta = { createdAt: T - 2 * DAY, perDay: 60, total: 500, since: T - 2 * DAY };
    // Two days in, 120 answered (500 to 380): today releases the third 60.
    const view = computeBacklog(many(380, 7), meta, cap(null), NOW);
    expect(view.dueToday).toBe(60);
    expect(view.buffered).toBe(320);
    expect(view.write).toBeNull();
  });

  it('does not pile skipped days onto today; the clear date moves instead', () => {
    const meta: BufferMeta = { createdAt: T - 3 * DAY, perDay: 60, total: 500, since: T - 3 * DAY };
    const view = computeBacklog(many(500, 7), meta, cap(null), NOW);
    expect(view.dueToday).toBe(60);
    expect(view.clearBy).toBe(dayKey(new Date(2026, 11, 19)));
  });

  it('shows nothing more from the backlog once today’s release is answered', () => {
    const meta: BufferMeta = { createdAt: T - DAY, perDay: 60, total: 500, since: T - DAY };
    const view = computeBacklog(many(380, 7), meta, cap(null), NOW);
    expect(view.dueToday).toBe(0);
  });

  it('always shows what fell due after the buffer was made', () => {
    const meta: BufferMeta = { createdAt: T - 10 * DAY, perDay: 60, total: 400, since: T - 10 * DAY };
    const view = computeBacklog([...many(400, 20), entry('fresh', 1)], meta, cap(null), NOW);
    expect(view.dueToday).toBe(61);
  });

  it('re-plans at once when Nexo sets a different daily budget', () => {
    const meta: BufferMeta = { createdAt: T - DAY, perDay: 60, total: 500, since: T - DAY };
    const view = computeBacklog(many(440, 7), meta, cap(120), NOW);
    expect(view.dueToday).toBe(120);
    expect(view.write).toEqual({ kind: 'rebase', meta: { createdAt: T - DAY, perDay: 120, total: 440, since: T } });
  });

  it('releases nothing on a rest day', () => {
    const meta: BufferMeta = { createdAt: T - DAY, perDay: 60, total: 500, since: T - DAY };
    const view = computeBacklog(many(440, 7), meta, cap(0), NOW);
    expect(view.dueToday).toBe(0);
    expect(view.write).toBeNull();
  });

  it('clears its meta once the backlog is gone', () => {
    const meta: BufferMeta = { createdAt: T - 10 * DAY, perDay: 60, total: 400, since: T - 10 * DAY };
    const view = computeBacklog([entry('fresh', 1)], meta, cap(null), NOW);
    expect(view.active).toBe(false);
    expect(view.write).toEqual({ kind: 'clear' });
    expect(view.dueToday).toBe(1);
  });

  it('does nothing once switched off with Undo', () => {
    const view = computeBacklog(many(500, 5), 'off', cap(60), NOW);
    expect(view.active).toBe(false);
    expect(view.off).toBe(true);
    expect(view.dueToday).toBe(500);
    expect(view.write).toBeNull();
  });

  it('allows only parked items as new material while the buffer is more than a day', () => {
    expect(computeBacklog(many(500, 5), null, cap(60), NOW).newFrom).toBe('parked');
    expect(computeBacklog(many(20, 5), null, cap(60), NOW).newFrom).toBe('all');
  });
});

describe('fallbackCapacity', () => {
  it('is the rate things fall due, clamped to 30..120', () => {
    expect(fallbackCapacity([])).toBe(MIN_CAPACITY);
    expect(fallbackCapacity(many(1000, 1, { s: 1 }))).toBe(MAX_CAPACITY);
    expect(fallbackCapacity(many(100, 1, { i: 2 }))).toBe(50);
  });
});

describe('sessionCaps', () => {
  const behind = { maxItems: 60, maxNew: 0, state: 'behind' };

  it('uses pacing alone with no plan', () => {
    expect(sessionCaps({ pacing: behind, view: null, appetite: 8, plan: null, doneToday: 0 })).toEqual({
      maxItems: 60,
      maxNew: 0,
      newFrom: 'all',
      planMet: false,
    });
  });

  it('lets parked items in at the appetite pace while the buffer drains', () => {
    const caps = sessionCaps({
      pacing: behind,
      view: { newFrom: 'parked', parked: 300 },
      appetite: 8,
      plan: null,
      doneToday: 0,
    });
    expect(caps).toMatchObject({ maxItems: 68, maxNew: 8, newFrom: 'parked' });
  });

  it('narrows to the plan: what is left of its target, and its cap on new', () => {
    const caps = sessionCaps({
      pacing: behind,
      view: { newFrom: 'parked', parked: 300 },
      appetite: 8,
      plan: { maxItems: 50, maxNew: 0 },
      doneToday: 20,
    });
    expect(caps).toMatchObject({ maxItems: 30, maxNew: 0, planMet: false });
  });

  it('says the plan is met once its target is reached', () => {
    const caps = sessionCaps({ pacing: behind, view: null, appetite: 8, plan: { maxItems: 50, maxNew: 5 }, doneToday: 52 });
    expect(caps).toMatchObject({ maxItems: 0, maxNew: 0, planMet: true });
  });
});

it('writes a short date', () => {
  expect(shortDate('2027-03-14')).toBe('14 Mar');
});
