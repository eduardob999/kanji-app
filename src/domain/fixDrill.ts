import type { Confusion } from './confusions';
import { stickingPoints, type StickingPoint } from './leech';
import type { QuizMode, ReviewMode } from './modes';
import type { Candidate, PlannedQuestion, ReviewLookup } from './sessionPlanner';

/**
 * The "Fix these" round: a few sticking points, each with something it gets
 * mixed up with.
 *
 * Same standing as a drill of the misses. Every question is extra practice,
 * graded, logged and scheduled by the calls every other question uses, and the
 * round is reported to nobody, so it says nothing about the ration.
 *
 * What it may ask is what the practice tail may ask (`practiceQueue.ts`): only
 * memories already met, and none that are parked. An unmet look-alike is still
 * shown in the comparison after a miss; asking it would introduce it, and
 * introducing is the pacer's decision. A parked sticking point comes back
 * through the new-item ration like every other parked memory.
 */

export const FIX_SIZE = 8;

/** How one skill is asked in the drill. Writing is asked in a sentence, which needs no voice. */
const QUIZ_FOR: Record<ReviewMode, QuizMode> = {
  kanji: 'kanji-writing',
  'vocab-reading': 'vocab-reading',
  'vocab-writing': 'fill-in',
};

export function fixModes(skill: ReviewMode | null): QuizMode[] {
  return skill ? [QUIZ_FOR[skill]] : Object.values(QUIZ_FOR);
}

/** Answered this recently means another round should start with something else. */
const JUST_SEEN_MS = 60 * 60 * 1000;

/** The sticking points a drill may ask, worst first. */
export function fixable(points: readonly StickingPoint[]): StickingPoint[] {
  return points.filter((point) => !point.state.parked);
}

export function buildFixQueue(
  candidates: readonly Candidate[],
  lookup: ReviewLookup,
  now: Date,
  confusionsOf: (point: StickingPoint) => readonly Confusion[],
  size = FIX_SIZE,
): PlannedQuestion[] {
  const justSeen = (point: StickingPoint) =>
    now.getTime() - (point.state.lastReviewedAt?.toMillis() ?? 0) < JUST_SEEN_MS;
  const points = fixable(stickingPoints(candidates, lookup));

  // One memory of a word at a time: its reading answers for its writing.
  const chosen: StickingPoint[] = [];
  const items = new Set<string>();
  for (const point of [...points.filter((p) => !justSeen(p)), ...points.filter(justSeen)]) {
    if (chosen.length === size) break;
    if (items.has(point.item.id)) continue;
    items.add(point.item.id);
    chosen.push(point);
  }

  const ask = (
    { item, level }: Pick<StickingPoint, 'item' | 'level'>,
    mode: ReviewMode,
    state: PlannedQuestion['state'],
  ): PlannedQuestion => ({ quiz: QUIZ_FOR[mode], mode, level, item, state, overdueDays: 0, unscheduled: true });

  /*
   * Each one's partner follows a question later, not at once: telling two things
   * apart means having to notice which of them this is.
   */
  const queue: PlannedQuestion[] = [];
  let waiting: PlannedQuestion | null = null;
  for (const point of chosen) {
    queue.push(ask(point, point.mode, point.state));
    if (waiting) queue.push(waiting);
    waiting = null;
    for (const partner of confusionsOf(point)) {
      if (items.has(partner.item.id)) continue;
      const state = lookup(point.mode, partner.item.id);
      if (!state || state.parked) continue;
      items.add(partner.item.id);
      waiting = ask(partner, point.mode, state);
      break;
    }
  }
  if (waiting) queue.push(waiting);
  return queue;
}

/** Questions between a miss and its return. */
export const RETURN_AFTER = 3;
/** Returns one question gets. Past this it is tomorrow's problem. */
export const MAX_RETURNS = 2;

/** The queue with the question at `index` put back in, a few further on. */
export function bringBack(
  queue: readonly PlannedQuestion[],
  index: number,
  state: PlannedQuestion['state'],
): PlannedQuestion[] {
  const missed = queue[index];
  if (!missed) return [...queue];
  const same = (q: PlannedQuestion) => q.mode === missed.mode && q.item.id === missed.item.id;
  if (queue.slice(index + 1).some(same)) return [...queue];
  if (queue.slice(0, index + 1).filter(same).length > MAX_RETURNS) return [...queue];
  const at = Math.min(queue.length, index + 1 + RETURN_AFTER);
  return [...queue.slice(0, at), { ...missed, state }, ...queue.slice(at)];
}
