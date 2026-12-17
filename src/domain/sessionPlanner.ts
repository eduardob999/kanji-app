import { baseLevel, levelRank, type Level, type StudyItem } from './items';
import { isSlipping } from './leech';
import { byIntroduction } from './commonness';
import { reviewModeFor, type QuizMode, type ReviewMode } from './modes';
import type { ItemReviewState } from './review';

/**
 * Choosing what to answer right now.
 *
 * Three rules do the work:
 *
 * 1. **Anything due comes first, most overdue first.** That is the schedule
 *    doing its job; everything else is what to do with the leftover room.
 * 2. **New material is rationed.** With 9,445 items and no history, "show me
 *    what is due" and "show me everything" are the same query, and a session
 *    that introduces 200 new words has taught you none of them. `maxNew` is the
 *    ration.
 * 3. **Nothing is blocked practice.** Ten N1 kanji in a row feels productive
 *    and transfers poorly. Selection caps each mode-and-level group, and then
 *    the chosen questions are interleaved round-robin so consecutive questions
 *    come from different groups wherever the material allows.
 *
 * Adapted from GHAPP's planner, which capped per family but did not interleave
 * the result — with 41 skills the cap was enough, and here it is not.
 *
 * Pure: `now` is a parameter, and the output for a given input never varies.
 */

/** One thing that *could* be asked: an item, and the question type to ask it as. */
export interface Candidate {
  quiz: QuizMode;
  item: StudyItem;
  level: Level;
}

export interface PlannedQuestion {
  quiz: QuizMode;
  mode: ReviewMode;
  level: Level;
  item: StudyItem;
  /** Absent for an item that has never been reviewed in this mode. */
  state: ItemReviewState | null;
  /** How overdue it was when planned, in days. Zero for new material. */
  overdueDays: number;
  /**
   * True for a question the schedule did not ask for.
   *
   * Set only by `domain/practiceQueue.ts`, on the practice that fills a round
   * once what is due and the day's ration of new material have run out. The
   * planner never sets it, because everything the planner produces is by
   * definition what the schedule asked for.
   *
   * It exists so the quiz can say which side of that line a question fell on.
   * The answer counts either way, and a learner who is not told cannot tell the
   * difference between being ahead and being finished.
   */
  unscheduled?: boolean;
}

export interface PlanSessionOptions {
  /** Questions in a sitting. */
  maxItems?: number;
  /** Of those, how many may be material never seen before. */
  maxNew?: number;
  /** Cap per mode-and-level group, before interleaving. */
  maxPerGroup?: number;
  /** Cap on items you keep failing — see `domain/leech.ts`. */
  maxSlipping?: number;
  /**
   * Where new material may come from. `'parked'` while the backlog buffer is
   * large: only parked items, which are relearning, may be introduced
   * (`domain/backlog.ts`, rule 4).
   */
  newFrom?: 'all' | 'parked';
}

/** Short enough to finish standing up. */
export const DEFAULT_MAX_ITEMS = 15;

/**
 * Enough to make progress, few enough to still be there tomorrow.
 *
 * Every new item is a review debt: it comes back today, tomorrow, in three
 * days. Introducing thirty in a sitting is how a spaced-repetition habit
 * collapses under its own backlog two weeks later.
 */
export const DEFAULT_MAX_NEW = 8;

export const DEFAULT_MAX_PER_GROUP = 5;

/**
 * How many things you keep failing one sitting may contain.
 *
 * They are always due — that is what failing does to a schedule — so they are
 * always at the front of the queue, and a large enough tail of them is a
 * session made entirely of the material you have never managed to learn. Three
 * is enough to keep working at them and few enough that the rest of the session
 * is still the rest of the session.
 *
 * The ones left over are not dropped or suspended: they stay due and come round
 * next time. See `domain/leech.ts` for why hiding them would be wrong here.
 */
export const DEFAULT_MAX_SLIPPING = 3;

const MILLISECONDS_PER_DAY = 86_400_000;

export type ReviewLookup = (mode: ReviewMode, itemId: string) => ItemReviewState | null;

/**
 * What counts as "one kind of thing" for the purpose of not doing too much of
 * it at once.
 *
 * Keyed on the *base* JLPT level, so the four stored quarters of N1 share a
 * single allowance. Keying on the stored level let N1 contribute four times
 * what any other level could — the cap that exists to prevent blocked practice,
 * switched off for the largest level in the corpus by a change to how it was
 * filed.
 */
function groupKey(mode: ReviewMode, level: Level): string {
  return `${mode}:${baseLevel(level)}`;
}

/** The identity a schedule is kept against: one memory, however it is asked. */
function memoryKey(mode: ReviewMode, itemId: string): string {
  return `${mode}:${itemId}`;
}

export function dueDateOf(state: ItemReviewState | null): Date | null {
  return state?.dueAt ? state.dueAt.toDate() : null;
}

/**
 * Round-robin across groups.
 *
 * Takes one question from each group in turn, so a session of ten N3 vocab and
 * five N5 kanji comes out alternating rather than in two blocks. Groups are
 * visited in the order they first appear, which keeps the most overdue material
 * near the front where it belongs.
 */
function interleave(questions: PlannedQuestion[]): PlannedQuestion[] {
  const groups = new Map<string, PlannedQuestion[]>();

  for (const question of questions) {
    const key = groupKey(question.mode, question.level);
    const group = groups.get(key);
    if (group) group.push(question);
    else groups.set(key, [question]);
  }

  const queues = [...groups.values()];
  const out: PlannedQuestion[] = [];

  while (out.length < questions.length) {
    for (const queue of queues) {
      const next = queue.shift();
      if (next) out.push(next);
    }
  }

  return out;
}

export function planSession(
  candidates: readonly Candidate[],
  lookup: ReviewLookup,
  now: Date,
  options: PlanSessionOptions = {},
): PlannedQuestion[] {
  const maxItems = options.maxItems ?? DEFAULT_MAX_ITEMS;
  const maxNew = options.maxNew ?? DEFAULT_MAX_NEW;
  const maxPerGroup = options.maxPerGroup ?? DEFAULT_MAX_PER_GROUP;
  const maxSlipping = options.maxSlipping ?? DEFAULT_MAX_SLIPPING;
  const parkedOnly = options.newFrom === 'parked';

  const due: PlannedQuestion[] = [];
  const fresh: PlannedQuestion[] = [];

  /*
   * One memory is asked at most once per session, however many question types
   * could test it. Fill-in and listening share a review state, so without this
   * the same word arrives twice wearing different clothes.
   *
   * **Which of them asks it is the interesting half**, and for the whole life
   * of this file the answer was "whichever the caller listed first". The
   * practice screen lists fill-in before listening and both draw on the same
   * vocabulary, so every listening candidate was a duplicate of a fill-in
   * candidate already claimed — and listening never appeared in a session at
   * all. Not rarely: never, on any device, however good its Japanese voice.
   */
  const byMemory = new Map<string, Candidate[]>();

  for (const candidate of candidates) {
    const key = memoryKey(reviewModeFor(candidate.quiz), candidate.item.id);
    const group = byMemory.get(key);
    if (group) group.push(candidate);
    else byMemory.set(key, [candidate]);
  }

  byMemory.forEach((group) => {
    const first = group[0]!;
    const mode = reviewModeFor(first.quiz);
    const state = lookup(mode, first.item.id);

    /*
     * Alternating on the review count, so a word met through the eyes last time
     * arrives through the ears this time.
     *
     * Deterministic, which the whole planner is: the same inputs give the same
     * session, and a re-render mid-round cannot change the question. It also
     * introduces new words in the written form — reps zero is the first entry
     * in the list — and only starts asking them by ear once they have been seen
     * at least once, which is the order they are worth learning in.
     *
     * `sentenceFor` varies its example the same way, off the same count.
     */
    const candidate = group[(state?.totalReps ?? 0) % group.length]!;
    const base = { quiz: candidate.quiz, mode, level: candidate.level, item: candidate.item };

    if (!state) {
      if (!parkedOnly) fresh.push({ ...base, state: null, overdueDays: 0 });
      return;
    }

    // Parked: forgotten long ago, so it is relearned through the new-item
    // ration. The state goes with it, so grading builds on the real history.
    if (state.parked) {
      fresh.push({ ...base, state, overdueDays: 0 });
      return;
    }

    const dueAt = dueDateOf(state);

    // A reviewed item with no due date should not exist, but if one does,
    // asking it is better than dropping it from every future session.
    const overdueMs = dueAt === null ? Infinity : now.getTime() - dueAt.getTime();
    if (overdueMs < 0) return;

    due.push({
      ...base,
      state,
      overdueDays: dueAt === null ? 0 : overdueMs / MILLISECONDS_PER_DAY,
    });
  });

  // Most overdue first.
  due.sort((a, b) => b.overdueDays - a.overdueDays);
  // Easiest unseen material first, and within a level the most useful first.
  //
  // `rank` is the item's place in its level's introduction queue, ordered by how
  // often it actually appears in Japanese. Before it existed the tie-break was
  // deck order, which was the order of the source CSV — arbitrary, and at eight
  // new items a day it decided what a learner spent most of a year on. Decks
  // built without frequency data have no rank and fall back to that order.
  //
  // Within a level, words JMdict lists as common come before any it does not —
  // see `byIntroduction`. Without that the order was Tatoeba count alone, which
  // credits a short word for the longer ones it sits inside.
  //
  // Parked items go first: relearning what was once known is owed before
  // anything brand new, and they are also sorted N5 first.
  fresh.sort(
    (a, b) =>
      Number(b.state?.parked === true) - Number(a.state?.parked === true) ||
      levelRank(a.level) - levelRank(b.level) ||
      byIntroduction(a.item, b.item),
  );

  const chosen: PlannedQuestion[] = [];
  const perGroup = new Map<string, number>();

  const take = (question: PlannedQuestion): boolean => {
    const key = groupKey(question.mode, question.level);
    const used = perGroup.get(key) ?? 0;
    if (used >= maxPerGroup) return false;

    perGroup.set(key, used + 1);
    chosen.push(question);
    return true;
  };

  let slipping = 0;
  for (const question of due) {
    if (chosen.length >= maxItems) break;
    if (isSlipping(question.state)) {
      if (slipping >= maxSlipping) continue;
      if (take(question)) slipping += 1;
      continue;
    }
    take(question);
  }

  let introduced = 0;
  for (const question of fresh) {
    if (chosen.length >= maxItems || introduced >= maxNew) break;
    if (take(question)) introduced += 1;
  }

  return interleave(chosen);
}

/**
 * How much is waiting, without building a session for it.
 *
 * Used by the Study menu to say "42 due" before you commit to opening anything.
 * Counts memories rather than candidates, for the same reason the planner
 * claims them.
 *
 * `seen` is the size of the pool the practice screen can fall through to once
 * the schedule is exhausted, which is what lets it say how long a round will
 * be without building one.
 */
export function countDue(
  candidates: readonly Candidate[],
  lookup: ReviewLookup,
  now: Date,
): {
  due: number;
  /** `due` split by the memory it is owed on: reading, writing, kanji. */
  dueBy: Record<ReviewMode, number>;
  unseen: number;
  seen: number;
  arrivals: number;
  parked: number;
} {
  const counted = new Set<string>();
  const dueBy: Record<ReviewMode, number> = { 'vocab-reading': 0, 'vocab-writing': 0, kanji: 0 };
  let due = 0;
  let unseen = 0;
  let parked = 0;
  let seen = 0;
  let arrivals = 0;

  for (const candidate of candidates) {
    const mode = reviewModeFor(candidate.quiz);
    const key = memoryKey(mode, candidate.item.id);
    if (counted.has(key)) continue;
    counted.add(key);

    const state = lookup(mode, candidate.item.id);
    if (!state) {
      unseen += 1;
      continue;
    }

    // Parked memories are waiting to be relearned, not reviewed: neither due
    // nor part of the practice pool.
    if (state.parked) {
      parked += 1;
      continue;
    }

    seen += 1;

    /*
     * How often this memory comes round, summed into a rate.
     *
     * An item on a ten-day interval contributes a tenth of a review per day.
     * Added up over everything with a schedule, that is the *inflow* — the
     * number of questions that will fall due tomorrow whatever anyone does,
     * and so the rate that holds the backlog level.
     *
     * The distinction matters more than it sounds. The backlog itself is a
     * stock; treating it as the rate to sustain is how the screen came to tell
     * someone with an imported backlog that five thousand reviews a day would
     * keep them level.
     */
    const interval = Math.max(state.intervalDays ?? state.stability ?? 1, 1);
    arrivals += 1 / interval;

    const dueAt = dueDateOf(state);
    if (dueAt === null || dueAt.getTime() <= now.getTime()) {
      due += 1;
      dueBy[mode] += 1;
    }
  }

  return { due, dueBy, unseen, seen, arrivals, parked };
}
