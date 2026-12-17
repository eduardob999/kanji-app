import { Timestamp } from 'firebase/firestore';
import { describe, expect, it } from 'vitest';
import type { Level, Tier, VocabItem } from './items';
import type { QuizMode, ReviewMode } from './modes';
import type { ItemReviewState } from './review';
import {
  DEFAULT_MAX_SLIPPING,
  countDue,
  planSession,
  type Candidate,
} from './sessionPlanner';

const NOW = new Date('2026-08-26T09:00:00Z');
const DAY = 86_400_000;

function vocab(id: string, rank?: number, tier?: Tier): VocabItem {
  return {
    id,
    word: id,
    reading: 'よみ',
    meaning: 'meaning',
    ...(rank ? { rank } : {}),
    ...(tier ? { tier } : {}),
  };
}

function candidate(id: string, level: Level, quiz: QuizMode = 'vocab-reading'): Candidate {
  return { quiz, item: vocab(id), level };
}

/** A state due `overdueDays` ago. Negative means it is not due yet. */
function state(id: string, overdueDays: number): ItemReviewState {
  return {
    itemId: id,
    stability: 3,
    difficulty: 5,
    totalReps: 2,
    lapses: 0,
    dueAt: Timestamp.fromMillis(NOW.getTime() - overdueDays * DAY),
    lastReviewedAt: Timestamp.fromMillis(NOW.getTime() - (overdueDays + 3) * DAY),
  };
}

function lookupFrom(states: Record<string, ItemReviewState>) {
  return (_mode: ReviewMode, itemId: string) => states[itemId] ?? null;
}

const NONE = () => null;

describe('planSession introduction order', () => {
  it('introduces common words before obscure ones within a level', () => {
    const at = (id: string, rank: number, tier: Tier): Candidate => ({
      quiz: 'vocab-reading',
      item: vocab(id, rank, tier),
      level: '3',
    });
    // The obscure words are the most frequent in Tatoeba; they still wait.
    const candidates = [at('rare1', 1, 4), at('rare2', 2, 3), at('c1', 30, 2), at('c2', 20, 1)];

    const plan = planSession(candidates, NONE, NOW, { maxNew: 4, maxPerGroup: 10 });

    expect(plan.map((q) => q.item.id).sort()).toEqual(['c1', 'c2', 'rare1', 'rare2']);

    const firstTwo = planSession(candidates, NONE, NOW, { maxNew: 2, maxPerGroup: 10 });
    expect(firstTwo.map((q) => q.item.id).sort()).toEqual(['c1', 'c2']);
  });

  it('still introduces the easier level first, whatever the tiers', () => {
    const candidates: Candidate[] = [
      { quiz: 'vocab-reading', item: vocab('hardcommon', 1, 1), level: '2' },
      { quiz: 'vocab-reading', item: vocab('easyrare', 1, 4), level: '5' },
    ];
    const plan = planSession(candidates, NONE, NOW, { maxNew: 1, maxPerGroup: 10 });
    expect(plan.map((q) => q.item.id)).toEqual(['easyrare']);
  });
});

describe('planSession', () => {
  it('puts the most overdue item first', () => {
    const candidates = [candidate('a', '5'), candidate('b', '5'), candidate('c', '5')];
    const lookup = lookupFrom({ a: state('a', 1), b: state('b', 9), c: state('c', 4) });

    const plan = planSession(candidates, lookup, NOW, { maxPerGroup: 10 });

    expect(plan.map((q) => q.item.id)).toEqual(['b', 'c', 'a']);
  });

  it('leaves out anything not yet due', () => {
    const candidates = [candidate('a', '5'), candidate('b', '5')];
    const lookup = lookupFrom({ a: state('a', -2), b: state('b', 1) });

    const plan = planSession(candidates, lookup, NOW);

    expect(plan.map((q) => q.item.id)).toEqual(['b']);
  });

  it('includes an item due exactly now', () => {
    const lookup = lookupFrom({ a: state('a', 0) });
    expect(planSession([candidate('a', '5')], lookup, NOW)).toHaveLength(1);
  });

  it('introduces the most useful material in a level first', () => {
    // Within a level the tie-break used to be the source CSV's order, which was
    // arbitrary — and at eight new items a day it decided what a learner spent
    // most of a year on.
    const candidates: Candidate[] = [
      { quiz: 'vocab-reading', item: vocab('rare', 900), level: '5' },
      { quiz: 'vocab-reading', item: vocab('common', 1), level: '5' },
      { quiz: 'vocab-reading', item: vocab('middling', 50), level: '5' },
    ];

    const plan = planSession(candidates, NONE, NOW, { maxPerGroup: 10 });

    expect(plan.map((q) => q.item.id)).toEqual(['common', 'middling', 'rare']);
  });

  it('still puts an easier level ahead of a more useful item in a harder one', () => {
    // Frequency orders *within* a level; it does not reorder the levels.
    const candidates: Candidate[] = [
      { quiz: 'vocab-reading', item: vocab('commonN1', 1), level: '1a' },
      { quiz: 'vocab-reading', item: vocab('rareN5', 900), level: '5' },
    ];

    const plan = planSession(candidates, NONE, NOW, { maxPerGroup: 10 });

    expect(plan.map((q) => q.item.id)).toEqual(['rareN5', 'commonN1']);
  });

  it('falls back to deck order when the decks carry no frequency data', () => {
    const candidates: Candidate[] = [
      { quiz: 'vocab-reading', item: vocab('first'), level: '5' },
      { quiz: 'vocab-reading', item: vocab('second'), level: '5' },
    ];

    const plan = planSession(candidates, NONE, NOW, { maxPerGroup: 10 });

    expect(plan.map((q) => q.item.id)).toEqual(['first', 'second']);
  });

  it('introduces unseen material easiest level first', () => {
    const candidates = [candidate('hard', '1a'), candidate('easy', '5'), candidate('mid', '3')];

    const plan = planSession(candidates, NONE, NOW, { maxPerGroup: 10 });

    expect(plan.map((q) => q.item.id)).toEqual(['easy', 'mid', 'hard']);
  });

  it('rations new material', () => {
    const candidates = Array.from({ length: 50 }, (_, i) => candidate(`n${i}`, '5'));

    const plan = planSession(candidates, NONE, NOW, { maxNew: 3, maxPerGroup: 50 });

    expect(plan).toHaveLength(3);
  });

  it('prefers due material over new material', () => {
    const candidates = [candidate('new', '5'), candidate('due', '5')];
    const lookup = lookupFrom({ due: state('due', 5) });

    const plan = planSession(candidates, lookup, NOW, { maxItems: 1, maxPerGroup: 10 });

    expect(plan.map((q) => q.item.id)).toEqual(['due']);
  });

  it('caps how much of one mode and level a session may hold', () => {
    const candidates = Array.from({ length: 20 }, (_, i) => candidate(`n${i}`, '5'));

    const plan = planSession(candidates, NONE, NOW, { maxNew: 20, maxPerGroup: 4 });

    expect(plan).toHaveLength(4);
  });

  it('does not let a split level claim four times the allowance', () => {
    // N1 is stored as four sub-levels, so a cap keyed on the stored level lets
    // N1 supply 4 x maxPerGroup in one sitting while every other level supplies
    // maxPerGroup. The cap exists to stop blocked practice, and splitting a
    // level quietly turned it off for the largest level in the corpus.
    const candidates = [
      ...Array.from({ length: 10 }, (_, i) => candidate(`a${i}`, '1a')),
      ...Array.from({ length: 10 }, (_, i) => candidate(`b${i}`, '1b')),
      ...Array.from({ length: 10 }, (_, i) => candidate(`c${i}`, '1c')),
      ...Array.from({ length: 10 }, (_, i) => candidate(`d${i}`, '1d')),
    ];

    const plan = planSession(candidates, NONE, NOW, { maxNew: 40, maxItems: 40, maxPerGroup: 5 });

    expect(plan).toHaveLength(5);
  });

  it('still caps unsplit levels independently of each other', () => {
    const candidates = [
      ...Array.from({ length: 10 }, (_, i) => candidate(`five${i}`, '5')),
      ...Array.from({ length: 10 }, (_, i) => candidate(`three${i}`, '3')),
    ];

    const plan = planSession(candidates, NONE, NOW, { maxNew: 40, maxItems: 40, maxPerGroup: 5 });

    expect(plan).toHaveLength(10);
  });

  it('interleaves groups rather than blocking them', () => {
    // Blocked practice — five N5 then five N3 — feels productive and transfers
    // poorly. This is the rule the whole planner exists for.
    const candidates = [
      ...Array.from({ length: 3 }, (_, i) => candidate(`five${i}`, '5')),
      ...Array.from({ length: 3 }, (_, i) => candidate(`three${i}`, '3')),
    ];

    const plan = planSession(candidates, NONE, NOW, { maxNew: 6, maxPerGroup: 6 });
    const levels = plan.map((q) => q.level);

    expect(plan).toHaveLength(6);
    expect(levels).toEqual(['5', '3', '5', '3', '5', '3']);
  });

  it('asks one memory once, however many question types could test it', () => {
    // Fill-in and listening share a review state. Without the claim, the same
    // word arrives twice in one session wearing different clothes.
    const item = vocab('word');
    const candidates: Candidate[] = [
      { quiz: 'fill-in', item, level: '5' },
      { quiz: 'audio', item, level: '5' },
    ];

    const plan = planSession(candidates, NONE, NOW, { maxNew: 5 });

    expect(plan).toHaveLength(1);
    expect(plan[0]!.mode).toBe('vocab-writing');
  });

  it('alternates which of the tied question types asks it, on the review count', () => {
    /*
     * The bug this exists for: fill-in and listening share a memory, the
     * practice screen lists fill-in first, so listening was a duplicate of an
     * already-claimed candidate every single time and never appeared at all.
     */
    const item = vocab('word');
    const candidates: Candidate[] = [
      { quiz: 'fill-in', item, level: '5' },
      { quiz: 'audio', item, level: '5' },
    ];

    const askedAfter = (reps: number) => {
      const seen: ItemReviewState = {
        itemId: 'word',
        stability: 3,
        difficulty: 5,
        totalReps: reps,
        lapses: 0,
        dueAt: Timestamp.fromMillis(NOW.getTime() - DAY),
        lastReviewedAt: Timestamp.fromMillis(NOW.getTime() - 4 * DAY),
      };
      const plan = planSession(candidates, lookupFrom({ word: seen }), NOW);
      expect(plan).toHaveLength(1);
      return plan[0]!.quiz;
    };

    expect(askedAfter(1)).toBe('audio');
    expect(askedAfter(2)).toBe('fill-in');
    expect(askedAfter(3)).toBe('audio');
  });

  it('introduces a new word in writing rather than by ear', () => {
    // Reps zero takes the first of the tied types, which is the written one.
    // Hearing a word you have never seen written is not a question you can
    // answer, it is a spelling test on a sound.
    const item = vocab('word');
    const plan = planSession(
      [
        { quiz: 'fill-in', item, level: '5' },
        { quiz: 'audio', item, level: '5' },
      ],
      NONE,
      NOW,
      { maxNew: 5 },
    );

    expect(plan).toHaveLength(1);
    expect(plan[0]!.quiz).toBe('fill-in');
  });

  it('does ask the same item in two modes that are genuinely different memories', () => {
    const item = vocab('word');
    const candidates: Candidate[] = [
      { quiz: 'vocab-reading', item, level: '5' },
      { quiz: 'fill-in', item, level: '5' },
    ];

    const plan = planSession(candidates, NONE, NOW, { maxNew: 5 });

    expect(plan).toHaveLength(2);
    expect(new Set(plan.map((q) => q.mode))).toEqual(new Set(['vocab-reading', 'vocab-writing']));
  });

  it('schedules a reviewed item that somehow has no due date', () => {
    // Should not happen, but dropping it would exclude it from every future
    // session, which is worse than asking it.
    const lookup = lookupFrom({
      a: { itemId: 'a', stability: 1, difficulty: 5, totalReps: 1, lapses: 0 },
    });

    expect(planSession([candidate('a', '5')], lookup, NOW)).toHaveLength(1);
  });

  it('is deterministic', () => {
    const candidates = Array.from({ length: 30 }, (_, i) => candidate(`n${i}`, i > 15 ? '3' : '5'));

    const first = planSession(candidates, NONE, NOW);
    const second = planSession(candidates, NONE, NOW);

    expect(first.map((q) => q.item.id)).toEqual(second.map((q) => q.item.id));
  });

  it('returns nothing when there is nothing to ask', () => {
    expect(planSession([], NONE, NOW)).toEqual([]);
  });
});

describe('countDue', () => {
  it('counts memories, not question types', () => {
    const item = vocab('word');
    const candidates: Candidate[] = [
      { quiz: 'fill-in', item, level: '5' },
      { quiz: 'audio', item, level: '5' },
    ];

    expect(countDue(candidates, NONE, NOW)).toEqual({
      due: 0,
      dueBy: { 'vocab-reading': 0, 'vocab-writing': 0, kanji: 0 },
      unseen: 1,
      seen: 0,
      arrivals: 0,
      parked: 0,
    });
  });

  it('separates what is due from what has never been seen', () => {
    const candidates = [candidate('a', '5'), candidate('b', '5'), candidate('c', '5')];
    const lookup = lookupFrom({ a: state('a', 2), b: state('b', -2) });

    // `seen` is both of the ones with a state, due or not: it is the pool the
    // practice screen falls through to, and being ahead of schedule does not
    // take a word out of it.
    expect(countDue(candidates, lookup, NOW)).toMatchObject({ due: 1, unseen: 1, seen: 2 });
  });

  it('splits what is due by the memory it is owed on', () => {
    const word = vocab('word');
    const other = vocab('other');
    const candidates: Candidate[] = [
      { quiz: 'vocab-reading', item: word, level: '5' },
      { quiz: 'fill-in', item: word, level: '5' },
      { quiz: 'audio', item: word, level: '5' },
      { quiz: 'vocab-reading', item: other, level: '5' },
    ];
    // Reading and writing are separate memories of one word; fill-in and
    // listening share the writing one, so the word counts once there.
    const lookup = (mode: ReviewMode, itemId: string) =>
      itemId === 'word' ? state(itemId, 1) : mode === 'vocab-reading' ? state(itemId, -2) : null;

    const counted = countDue(candidates, lookup, NOW);
    expect(counted.dueBy).toEqual({ 'vocab-reading': 1, 'vocab-writing': 1, kanji: 0 });
    expect(counted.due).toBe(2);
  });
});

describe('items you keep failing', () => {
  const slipping = (id: string): ItemReviewState => ({
    itemId: id,
    lapses: 9,
    totalReps: 12,
    dueAt: Timestamp.fromMillis(NOW.getTime() - 10 * DAY),
  });

  const ordinary = (id: string): ItemReviewState => ({
    itemId: id,
    lapses: 0,
    totalReps: 4,
    dueAt: Timestamp.fromMillis(NOW.getTime() - DAY),
  });

  it('cannot take over a sitting', () => {
    // Ten of them, all long overdue, so without a cap they sort to the front
    // and are the entire session.
    const ids = Array.from({ length: 10 }, (_, i) => `slip-${i}`);
    const lookup = lookupFrom(Object.fromEntries(ids.map((id) => [id, slipping(id)])));

    const plan = planSession(
      ids.map((id) => candidate(id, '5')),
      lookup,
      NOW,
      { maxItems: 15, maxNew: 0, maxPerGroup: 15 },
    );

    expect(plan).toHaveLength(DEFAULT_MAX_SLIPPING);
  });

  it('leaves room for the material that is actually being learnt', () => {
    const stuck = Array.from({ length: 10 }, (_, i) => `slip-${i}`);
    const fine = Array.from({ length: 6 }, (_, i) => `fine-${i}`);

    const lookup = lookupFrom({
      ...Object.fromEntries(stuck.map((id) => [id, slipping(id)])),
      ...Object.fromEntries(fine.map((id) => [id, ordinary(id)])),
    });

    const plan = planSession(
      [...stuck, ...fine].map((id) => candidate(id, '5')),
      lookup,
      NOW,
      { maxItems: 15, maxNew: 0, maxPerGroup: 15 },
    );

    expect(plan.filter((q) => (q.state?.lapses ?? 0) >= 6)).toHaveLength(DEFAULT_MAX_SLIPPING);
    expect(plan).toHaveLength(DEFAULT_MAX_SLIPPING + fine.length);
  });

  it('does not ration ordinary overdue material', () => {
    const ids = Array.from({ length: 8 }, (_, i) => `fine-${i}`);
    const lookup = lookupFrom(Object.fromEntries(ids.map((id) => [id, ordinary(id)])));

    const plan = planSession(
      ids.map((id) => candidate(id, '5')),
      lookup,
      NOW,
      { maxItems: 15, maxNew: 0, maxPerGroup: 15 },
    );

    expect(plan).toHaveLength(8);
  });
});


describe('what falls due per day', () => {
  it('is a rate, not the pile that has already built up', () => {
    // Three items on a ten-day interval produce three tenths of a review a day
    // between them, however many of them happen to be overdue right now.
    const candidates = ['a', 'b', 'c'].map((id) => candidate(id, '5'));
    const lookup = lookupFrom(
      Object.fromEntries(
        ['a', 'b', 'c'].map((id) => [
          id,
          {
            itemId: id,
            intervalDays: 10,
            totalReps: 4,
            lapses: 0,
            dueAt: Timestamp.fromMillis(NOW.getTime() - 30 * DAY),
          } satisfies ItemReviewState,
        ]),
      ),
    );

    const counted = countDue(candidates, lookup, NOW);
    expect(counted.due).toBe(3);
    expect(counted.arrivals).toBeCloseTo(0.3, 5);
  });

  it('treats an interval under a day as one a day rather than as many', () => {
    const lookup = lookupFrom({
      a: { itemId: 'a', intervalDays: 0.02, dueAt: Timestamp.fromMillis(NOW.getTime()) },
    });
    expect(countDue([candidate('a', '5')], lookup, NOW).arrivals).toBe(1);
  });
});

describe('parked memories (backlog buffer)', () => {
  const parked = (id: string): ItemReviewState => ({
    ...state(id, 90),
    parked: true,
    dueAt: Timestamp.fromMillis(Date.UTC(2100, 0, 1)),
  });

  it('come back through the new-item ration, ahead of unseen words, and keep their state', () => {
    const candidates = [candidate('new1', '5'), candidate('p1', '3'), candidate('due1', '4')];
    const lookup = lookupFrom({ p1: parked('p1'), due1: state('due1', 2) });

    const plan = planSession(candidates, lookup, NOW, { maxNew: 1, maxPerGroup: 10 });
    expect(plan.map((q) => q.item.id).sort()).toEqual(['due1', 'p1']);
    const p1 = plan.find((q) => q.item.id === 'p1')!;
    expect(p1.state?.stability).toBe(3);
    expect(p1.overdueDays).toBe(0);
  });

  it('are the only new material when rule 4 is in force', () => {
    const candidates = [candidate('new1', '5'), candidate('p1', '3')];
    const lookup = lookupFrom({ p1: parked('p1') });
    const plan = planSession(candidates, lookup, NOW, { maxNew: 5, newFrom: 'parked' });
    expect(plan.map((q) => q.item.id)).toEqual(['p1']);
  });

  it('are counted apart: not due, not unseen, not practice', () => {
    const candidates = [candidate('p1', '3'), candidate('d', '3')];
    const lookup = lookupFrom({ p1: parked('p1'), d: state('d', 1) });
    expect(countDue(candidates, lookup, NOW)).toMatchObject({ due: 1, unseen: 0, seen: 1, parked: 1 });
  });
});
