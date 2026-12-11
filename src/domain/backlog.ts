import { retrievability } from './fsrs';
import { dayKey, shiftDays } from './days';
import { bucketId, type ReviewMode } from './modes';
import type { Level } from './items';
import { MAX_SESSION } from './pacing';

/**
 * The backlog buffer (CONTRACT section 10.4).
 *
 * A long break leaves thousands of memories due at once, and the schedule's own
 * answer, "all of them, most overdue first", is a number nobody starts on. This
 * module turns that pile into a day's work and a date it will be gone by, in
 * four steps applied in this order:
 *
 * 1. **Twins share a day.** `vocab-reading` and `vocab-writing` of one word are
 *    one word seen from two sides. When both are due, only the one with the
 *    lower recall is offered; the other waits until its sibling has been
 *    answered. Computed, never written.
 * 2. **Park the forgotten.** Overdue by more than 60 days with recall under
 *    0.2 is relearning, not review. Parked items are written with
 *    `parked: true`, their real due kept in `od`, and come back through the
 *    new-item path at the appetite pace, N5 first.
 * 3. **Spread the rest.** When more than three days of work is due, the
 *    overflow is held and released at `perDay` a day in priority order: lower
 *    JLPT level first, kanji before vocabulary, higher stability first. The
 *    release is computed from three numbers in `settings/kanjibaBuffer`, never
 *    by rewriting due dates, so a new daily budget re-plans at once.
 * 4. **No new material while the buffer or the parked pool is more than a
 *    day's work**, except the parked items themselves.
 *
 * Nothing here touches FSRS memory state. Stability, difficulty and the last
 * review time stay exactly as they were; FSRS measures elapsed time from
 * `last`, so a review that comes later than its due date is scheduled
 * correctly when it does come.
 *
 * Pure: `now` is a parameter. Days are the learner's local days, as everywhere
 * else in the app (`days.ts`).
 */

const DAY = 86_400_000;

/** Overdue by more than this, and forgotten, means parked. */
export const PARK_OVERDUE_DAYS = 60;
/** Recall below this, and long overdue, means parked. */
export const PARK_BELOW_RECALL = 0.2;
/** The buffer engages when more than this many days of work is due. */
export const BUFFER_TRIGGER_DAYS = 3;
/** Bounds on the release rate when no plan from Nexo sets it. */
export const MIN_CAPACITY = 30;
export const MAX_CAPACITY = 120;
/**
 * The due date a parked item is stored with.
 *
 * Far enough out that any reader which knows nothing of parking (an older
 * build still cached on a phone, the Nexo summary) sees it as not due, rather
 * than as five thousand reviews owed today.
 */
export const PARKED_DUE = Date.UTC(2100, 0, 1);

/** One stored memory, as plain numbers. */
export interface BacklogEntry {
  mode: ReviewMode;
  itemId: string;
  /** Stored level, e.g. '3' or '1b'. Picks the bucket document. */
  level: Level;
  /** Stability, days. */
  s: number;
  /** Interval in days that produced `due`, when known. */
  i?: number;
  due: number;
  last: number;
  parked?: boolean;
  /** Original due date of a parked item. */
  od?: number;
}

/** `users/{uid}/settings/kanjibaBuffer` while a buffer is in force. */
export interface BufferMeta {
  /** Epoch ms. Memories due at or before this are the backlog. */
  createdAt: number;
  /** Release per day. */
  perDay: number;
  /** Backlog memories still due at `since`. */
  total: number;
  /** Epoch ms the release count runs from. Defaults to `createdAt`. */
  since?: number;
}

/** What the settings doc says: a buffer, switched off by Undo, or nothing yet. */
export type BufferSetting = BufferMeta | 'off' | null;

export interface Capacity {
  /** `plan.apps.kanjiba.maxItems` when a plan for today exists. */
  plan: number | null;
  /** Pacing's sustainable rate, already clamped (`fallbackCapacity`). */
  fallback: number;
}

export type BufferWrite =
  | { kind: 'create' | 'rebase'; meta: BufferMeta }
  | { kind: 'clear' };

export interface BacklogView {
  /** Due today after twins, parking and the buffer. What every count shows. */
  dueToday: number;
  /** Held back: the buffer plus twins waiting on their sibling. */
  buffered: number;
  /** Of `buffered`, twins waiting on their sibling. */
  twinsHeld: number;
  parked: number;
  /** Release per day, 0 with no buffer. */
  perDay: number;
  /** YYYY-MM-DD the buffer is projected to be empty, or null. */
  clearBy: string | null;
  /** A buffer is in force (stored, or about to be written). */
  active: boolean;
  /** The buffer was switched off with Undo. */
  off: boolean;
  /** Where new material may come from today (rule 4). */
  newFrom: 'all' | 'parked';
  /** Memory key (`mode:itemId`) to the due date shown in its place. */
  hidden: ReadonlyMap<string, number>;
  /** What should be written to the settings doc, if anything. */
  write: BufferWrite | null;
}

export const memoryKey = (mode: ReviewMode | string, itemId: string): string => `${mode}:${itemId}`;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function startOfDay(t: number): Date {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d;
}

function recallNow(e: BacklogEntry, t: number): number {
  return retrievability(Math.max(0, (t - e.last) / DAY), e.s);
}

/**
 * Release order: lower JLPT level first (N5 before N1), kanji before
 * vocabulary, then the most stable first, because those are the memories a
 * review can still save. Item id last, so the order never depends on input
 * order.
 */
export function byReleasePriority(a: BacklogEntry, b: BacklogEntry): number {
  return (
    Number(b.level[0]) - Number(a.level[0]) ||
    (a.mode === 'kanji' ? 0 : 1) - (b.mode === 'kanji' ? 0 : 1) ||
    b.s - a.s ||
    (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0) ||
    (a.mode < b.mode ? -1 : a.mode > b.mode ? 1 : 0)
  );
}

/**
 * The daily release when Nexo has not set one: the rate things fall due
 * (pacing's `sustainableRate`, the same sum of one over each interval),
 * clamped to 30..120.
 */
export function fallbackCapacity(entries: readonly BacklogEntry[]): number {
  let arrivals = 0;
  for (const e of entries) {
    if (e.parked) continue;
    arrivals += 1 / Math.max(e.i ?? e.s, 1);
  }
  return clamp(Math.round(arrivals), MIN_CAPACITY, MAX_CAPACITY);
}

/** Memories that rule 2 parks. Already-parked ones are never candidates, which makes parking idempotent. */
export function parkCandidates(entries: readonly BacklogEntry[], now: Date): BacklogEntry[] {
  const t = now.getTime();
  return entries.filter(
    (e) =>
      !e.parked &&
      t - e.due > PARK_OVERDUE_DAYS * DAY &&
      recallNow(e, t) < PARK_BELOW_RECALL,
  );
}

/** The fields a park writes. `s`, `d`, `last` are not among them. */
export function parkPatch(e: BacklogEntry): { parked: true; od: number; due: number } {
  return { parked: true, od: e.due, due: PARKED_DUE };
}

/** The due date an un-park restores: exactly the one parking replaced. */
export function unparkDue(e: BacklogEntry): number {
  return e.od ?? e.due;
}

/** Groups entries by review document, so a change is one write per document. */
export function groupByBucket(entries: readonly BacklogEntry[]): Map<string, BacklogEntry[]> {
  const out = new Map<string, BacklogEntry[]>();
  for (const e of entries) {
    const id = bucketId(e.mode, e.level);
    const group = out.get(id);
    if (group) group.push(e);
    else out.set(id, [e]);
  }
  return out;
}

function dayIndex(since: number, t: number): number {
  return Math.max(0, Math.round((startOfDay(t).getTime() - startOfDay(since).getTime()) / DAY));
}

export function computeBacklog(
  entries: readonly BacklogEntry[],
  setting: BufferSetting,
  capacity: Capacity,
  now: Date,
): BacklogView {
  const t = now.getTime();
  const today = startOfDay(t);
  const dayStart = (n: number) => shiftDays(today, n).getTime();

  let parked = 0;
  const due: BacklogEntry[] = [];
  for (const e of entries) {
    if (e.parked) parked += 1;
    else if (e.due <= t) due.push(e);
  }

  // 1. Twins. Of a word due in both vocabulary modes, the one with the lower
  // recall is offered; the other is held, keyed to its sibling.
  const vocab = new Map<string, { reading?: BacklogEntry; writing?: BacklogEntry }>();
  for (const e of due) {
    if (e.mode === 'kanji') continue;
    const pair = vocab.get(e.itemId) ?? {};
    if (e.mode === 'vocab-reading') pair.reading = e;
    else pair.writing = e;
    vocab.set(e.itemId, pair);
  }
  const twinOf = new Map<BacklogEntry, BacklogEntry>(); // held -> offered sibling
  vocab.forEach(({ reading, writing }) => {
    if (!reading || !writing) return;
    const holdWriting = recallNow(writing, t) >= recallNow(reading, t);
    if (holdWriting) twinOf.set(writing, reading);
    else twinOf.set(reading, writing);
  });
  const offered = due.filter((e) => !twinOf.has(e));

  // 3. The buffer's meta: the stored one, a proposed one, or none.
  const off = setting === 'off';
  let meta: BufferMeta | null = setting && setting !== 'off' ? setting : null;
  let write: BufferWrite | null = null;
  const planCap = capacity.plan !== null && capacity.plan > 0 ? Math.round(capacity.plan) : null;

  if (!off && !meta) {
    const cap = planCap ?? capacity.fallback;
    if (offered.length > BUFFER_TRIGGER_DAYS * cap) {
      meta = { createdAt: t, perDay: cap, total: due.length, since: t };
      write = { kind: 'create', meta };
    }
  }

  let era: BacklogEntry[] = [];
  if (meta) {
    const cutoff = meta.createdAt;
    era = due.filter((e) => e.due <= cutoff);
    if (era.length === 0) {
      meta = null;
      write = { kind: 'clear' };
    } else if (planCap !== null && planCap !== meta.perDay && write === null) {
      meta = { createdAt: meta.createdAt, perDay: planCap, total: era.length, since: t };
      write = { kind: 'rebase', meta };
    }
  }

  const hidden = new Map<string, number>();
  const tomorrow = dayStart(1);
  let dueToday: number;
  let heldBacklog = 0;
  let perDay = 0;
  let clearBy: string | null = null;

  if (meta) {
    perDay = Math.max(1, meta.perDay);
    const todayCap = capacity.plan !== null ? Math.max(0, Math.round(capacity.plan)) : perDay;
    const reviewed = Math.max(0, meta.total - era.length);
    const released = perDay * (dayIndex(meta.since ?? meta.createdAt, t) + 1);
    const quota = clamp(released - reviewed, 0, Math.min(todayCap, perDay));

    const eraSet = new Set(era);
    const queue = era.filter((e) => !twinOf.has(e)).sort(byReleasePriority);
    const held = queue.slice(quota);
    held.forEach((e, k) => hidden.set(memoryKey(e.mode, e.itemId), dayStart(1 + Math.floor(k / perDay))));
    heldBacklog = held.length;

    const natural = offered.filter((e) => !eraSet.has(e)).length;
    dueToday = natural + Math.min(quota, queue.length);

    const remaining = era.length - Math.min(quota, queue.length);
    clearBy = remaining > 0 ? dayKey(shiftDays(today, Math.ceil(remaining / perDay))) : null;
  } else {
    dueToday = offered.length;
  }

  // Twins wait one day past their sibling.
  twinOf.forEach((sibling, held) => {
    const siblingDue = hidden.get(memoryKey(sibling.mode, sibling.itemId));
    hidden.set(memoryKey(held.mode, held.itemId), siblingDue === undefined ? tomorrow : siblingDue + DAY);
  });

  const twinsHeld = twinOf.size;
  const buffered = heldBacklog + twinsHeld;
  const dayCap = planCap ?? meta?.perDay ?? capacity.fallback;
  const newFrom: 'all' | 'parked' = (meta !== null && buffered > dayCap) || parked > dayCap ? 'parked' : 'all';

  return {
    dueToday,
    buffered,
    twinsHeld,
    parked,
    perDay,
    clearBy,
    active: meta !== null,
    off,
    newFrom,
    hidden,
    write,
  };
}

/* --- Session caps ---------------------------------------------------------- */

export interface CapsInput {
  /** Pacing's own answer for this sitting. */
  pacing: { maxItems: number; maxNew: number; state: string };
  view: Pick<BacklogView, 'newFrom' | 'parked'> | null;
  /** The learner's earned new-item ration. */
  appetite: number;
  /** Today's plan from Nexo, or null to use pacing alone. */
  plan: { maxItems: number; maxNew: number } | null;
  /** Answers given today. */
  doneToday: number;
}

export interface Caps {
  maxItems: number;
  maxNew: number;
  newFrom: 'all' | 'parked';
  /** A plan exists and its target is met (or it is a rest day). */
  planMet: boolean;
}

/**
 * What one round may hold: pacing, narrowed by Nexo's plan.
 *
 * Parked items are the one kind of new material allowed while the buffer is
 * large, so when rule 4 is in force they get the appetite ration even though
 * pacing, seeing a backlog, offers no new material at all. A struggling
 * learner still gets none.
 */
export function sessionCaps(input: CapsInput): Caps {
  const { pacing, view, appetite, plan, doneToday } = input;
  const newFrom = view?.newFrom ?? 'all';

  let maxNew = pacing.maxNew;
  if (newFrom === 'parked') {
    maxNew = pacing.state === 'struggling' ? 0 : Math.min(Math.max(0, appetite), view?.parked ?? 0);
  }
  let maxItems = Math.min(pacing.maxItems + Math.max(0, maxNew - pacing.maxNew), Math.max(pacing.maxItems, MAX_SESSION));

  let planMet = false;
  if (plan) {
    const remaining = Math.max(0, plan.maxItems - doneToday);
    planMet = remaining === 0;
    maxItems = Math.min(maxItems, remaining);
    maxNew = Math.min(maxNew, Math.max(0, plan.maxNew));
  }
  maxNew = Math.min(maxNew, maxItems);

  return { maxItems, maxNew, newFrom, planMet };
}

/** "14 Mar" from "2026-03-14". */
export function shortDate(day: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [, m, d] = day.split('-');
  return `${Number(d)} ${months[Number(m) - 1] ?? ''}`.trim();
}
