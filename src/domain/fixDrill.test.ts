import { Timestamp } from 'firebase/firestore';
import { describe, expect, it } from 'vitest';
import { FIX_SIZE, MAX_RETURNS, RETURN_AFTER, bringBack, buildFixQueue } from './fixDrill';
import type { Confusion } from './confusions';
import type { KanjiItem } from './items';
import type { ItemReviewState } from './review';
import type { Candidate } from './sessionPlanner';

const now = new Date('2026-01-10T09:00:00Z');
const item = (id: string): KanjiItem => ({ id, kanji: id, readings: ['ア'], meaning: id });
const candidate = (id: string): Candidate => ({ quiz: 'kanji-writing', level: '3', item: item(id) });
const state = (id: string, lapses: number, extra: Partial<ItemReviewState> = {}): ItemReviewState => ({
  itemId: id,
  lapses,
  totalReps: 12,
  lastReviewedAt: Timestamp.fromDate(new Date('2026-01-01T09:00:00Z')),
  ...extra,
});
const lookupIn = (states: ItemReviewState[]) => (_: unknown, id: string) => states.find((s) => s.itemId === id) ?? null;
const partner = (id: string): Confusion => ({ item: item(id), level: '3', kind: 'looks' });
const ids = (queue: { item: { id: string } }[]) => queue.map((q) => q.item.id).join('');

describe('the sticking-points round', () => {
  it('asks the worst first, up to its size, all as extra practice', () => {
    const letters = [...'abcdefghij'];
    const queue = buildFixQueue(
      letters.map(candidate),
      lookupIn(letters.map((id, i) => state(id, i === 9 ? 11 : 8))),
      now,
      () => [],
    );
    expect(queue).toHaveLength(FIX_SIZE);
    expect(queue[0]!.item.id).toBe('j');
    expect(queue.every((q) => q.unscheduled)).toBe(true);
  });

  it('leaves out what is parked and what is not slipping', () => {
    const states = [state('a', 11, { parked: true }), state('b', 10), state('c', 1)];
    expect(ids(buildFixQueue([...'abc'].map(candidate), lookupIn(states), now, () => []))).toBe('b');
  });

  it('puts each partner one question later, and only if it has been met', () => {
    const states = [state('a', 11), state('b', 10), state('x', 0), state('p', 0, { parked: true })];
    const queue = buildFixQueue([...'ab'].map(candidate), lookupIn(states), now, (point) =>
      point.item.id === 'a' ? [partner('unmet'), partner('p'), partner('x')] : [partner('a'), partner('x')],
    );
    expect(ids(queue)).toBe('abx');
  });

  it('starts another round with what the last one did not ask', () => {
    const states = [
      state('a', 11, { lastReviewedAt: Timestamp.fromDate(new Date(now.getTime() - 60_000)) }),
      state('b', 8),
    ];
    expect(ids(buildFixQueue([...'ab'].map(candidate), lookupIn(states), now, () => [], 1))).toBe('b');
  });
});

describe('bringing a miss back', () => {
  const states = [...'abcdef'].map((id) => state(id, 10));
  const queue = buildFixQueue([...'abcdef'].map(candidate), lookupIn(states), now, () => []);

  it('returns it a few questions later with its new state', () => {
    const after = state('a', 11);
    const next = bringBack(queue, 0, after);
    expect(next[1 + RETURN_AFTER]!.item.id).toBe(queue[0]!.item.id);
    expect(next[1 + RETURN_AFTER]!.state).toBe(after);
    expect(next).toHaveLength(queue.length + 1);
  });

  it('puts it at the end when little is left', () => {
    expect(bringBack(queue, 5, null).at(-1)!.item.id).toBe(queue[5]!.item.id);
  });

  it('gives up after its returns are spent', () => {
    let round = queue.slice(0, 1);
    for (let i = 0; i < 10 && i < round.length; i += 1) round = bringBack(round, i, null);
    expect(round).toHaveLength(1 + MAX_RETURNS);
  });

  it('does not queue it twice over', () => {
    const once = bringBack(queue, 0, null);
    expect(bringBack(once, 0, null)).toHaveLength(once.length);
  });
});
