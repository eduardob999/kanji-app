import type { BacklogEntry } from './backlog';
import { memoryKey } from './backlog';
import { dayKey, shiftDays } from './days';
import { QUIZ_MODES, type QuizMode, type ReviewMode } from './modes';
import type { PracticeResult } from './review';

/**
 * What the review log and the schedule say about the last weeks and the next.
 *
 * Shared by the Progress charts, the end-of-round recap and the summary Nexo
 * reads, so the three cannot count the same day differently.
 *
 * **"First try" is the first answer to a memory on a day.** A word missed at
 * nine and answered at noon was not known that day, and counting the second
 * answer would let a drill of the misses raise the figure it is meant to
 * measure. An answer that was undone still counts, because the log is
 * append-only and keeps it.
 *
 * Pure, `now` passed in.
 */

/** One answer, as the log keeps it. Entries from before a field existed lack it. */
export interface AnswerRecord {
  itemId: string;
  /** Epoch ms. */
  at: number;
  result: PracticeResult;
  mode?: ReviewMode;
  quiz?: QuizMode;
}

export interface DayCount {
  /** YYYY-MM-DD. */
  day: string;
  /** Answers given. */
  n: number;
  /** Distinct memories asked, which is what `right` is out of. */
  first: number;
  /** Of those, how many were right the first time that day. */
  right: number;
}

const localDay = (ms: number) => dayKey(new Date(ms));

/** Answers given today, for sizing the next round. */
export function answeredToday(records: readonly AnswerRecord[], now: Date): number {
  const today = dayKey(now);
  return records.filter((r) => localDay(r.at) === today).length;
}

/**
 * The same just after a round. From the log when it is loaded, because of a round
 * that crossed midnight only the answers after it are today's.
 */
export function answeredAfterRound(log: readonly AnswerRecord[] | null, before: number, answered: number, now: Date): number {
  return log ? answeredToday(log, now) : before + answered;
}

/** The first answer to each memory on each day, oldest first. */
function firstTries<T extends AnswerRecord>(
  records: readonly T[],
  dayOf: (ms: number) => string,
): { day: string; record: T }[] {
  const seen = new Set<string>();
  const out: { day: string; record: T }[] = [];
  for (const record of [...records].sort((a, b) => a.at - b.at)) {
    const day = dayOf(record.at);
    const key = `${day} ${record.mode ?? ''}:${record.itemId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ day, record });
  }
  return out;
}

/** Days with at least one answer, ascending. `dayOf` picks whose midnight counts. */
export function dailyCounts(
  records: readonly AnswerRecord[],
  dayOf: (ms: number) => string = localDay,
): DayCount[] {
  const byDay = new Map<string, DayCount>();
  for (const record of records) {
    const day = dayOf(record.at);
    const count = byDay.get(day) ?? { day, n: 0, first: 0, right: 0 };
    count.n += 1;
    byDay.set(day, count);
  }
  for (const { day, record } of firstTries(records, dayOf)) {
    const count = byDay.get(day)!;
    count.first += 1;
    if (record.result !== 'fail') count.right += 1;
  }
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
}

/* --- Heatmap -------------------------------------------------------------- */

export const HEAT_WEEKS = 18;
export const HEAT_LEVELS = 4;

export interface HeatCell extends DayCount {
  /** Week, 0 oldest. */
  col: number;
  /** 0 Monday to 6 Sunday. */
  row: number;
  /** 0 for a day with nothing, then 1 to `HEAT_LEVELS`. */
  level: number;
}

export interface Heatmap {
  weeks: number;
  /** Ascending, ending today: the days after today are not drawn. */
  cells: HeatCell[];
  /** The month each column opens, where it changes. */
  months: { col: number; month: number }[];
  /** Answers per shade. Level k covers `(k - 1) * step + 1` to `k * step`; the last is open. */
  step: number;
}

/**
 * Answers per shade.
 *
 * From the ninetieth percentile of the active days rather than the busiest, so
 * one long Sunday does not leave every other day in the palest shade.
 */
export function heatStep(active: readonly number[]): number {
  if (active.length === 0) return 5;
  const sorted = [...active].sort((a, b) => a - b);
  const typical = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))]!;
  const raw = Math.max(1, typical / HEAT_LEVELS);
  return raw <= 10 ? Math.ceil(raw) : Math.ceil(raw / 5) * 5;
}

export function heatmap(days: readonly DayCount[], now: Date, weeks = HEAT_WEEKS): Heatmap {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const today = (now.getDay() + 6) % 7;
  const span = (weeks - 1) * 7 + today;

  const plain = Array.from({ length: span + 1 }, (_, i) => {
    const date = shiftDays(now, i - span);
    const day = dayKey(date);
    return {
      ...(byDay.get(day) ?? { day, n: 0, first: 0, right: 0 }),
      col: Math.floor(i / 7),
      row: i % 7,
      month: date.getMonth(),
    };
  });

  const step = heatStep(plain.filter((c) => c.n > 0).map((c) => c.n));

  const months: Heatmap['months'] = [];
  for (const cell of plain) {
    if (cell.row !== 0 || months.at(-1)?.month === cell.month) continue;
    // A month that holds only the first column or two would print over the next.
    if (months.length > 0 && cell.col - months.at(-1)!.col < 3) months.pop();
    months.push({ col: cell.col, month: cell.month });
  }

  return {
    weeks,
    step,
    months,
    cells: plain.map(({ month: _month, ...cell }) => ({
      ...cell,
      level: cell.n === 0 ? 0 : Math.min(HEAT_LEVELS, Math.ceil(cell.n / step)),
    })),
  };
}

/* --- Accuracy ------------------------------------------------------------- */

export interface Share {
  n: number;
  right: number;
}

export interface QuizAccuracy {
  /** Null is every kind together. */
  quiz: QuizMode | null;
  /** One per window asked for, in the same order. */
  windows: Share[];
}

/** First-try results over the last `windows` days, today included, by kind of question. */
export function accuracyByQuiz(
  records: readonly AnswerRecord[],
  now: Date,
  windows: readonly number[] = [7, 30],
): QuizAccuracy[] {
  const starts = windows.map((days) => dayKey(shiftDays(now, 1 - days)));
  const rows: QuizAccuracy[] = [null, ...QUIZ_MODES].map((quiz) => ({
    quiz,
    windows: windows.map(() => ({ n: 0, right: 0 })),
  }));

  for (const { day, record } of firstTries(records, localDay)) {
    for (const row of rows) {
      if (row.quiz !== null && row.quiz !== record.quiz) continue;
      row.windows.forEach((share, i) => {
        if (day < starts[i]!) return;
        share.n += 1;
        if (record.result !== 'fail') share.right += 1;
      });
    }
  }
  return rows;
}

/** Under this many answers a percentage says more than it knows. */
export const MIN_FOR_SHARE = 20;

/** 0 to 1, or null when there are too few answers to say. */
export function shareOf(share: Share): number | null {
  return share.n < MIN_FOR_SHARE ? null : share.right / share.n;
}

/* --- What is coming ------------------------------------------------------- */

export const FORECAST_DAYS = 14;

/** Local midnights: today's, then the next `days`. */
export function localBounds(now: Date, days = FORECAST_DAYS): number[] {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return Array.from({ length: days + 1 }, (_, i) => shiftDays(start, i).getTime());
}

export interface Forecast {
  dueNow: number;
  /** Reviews falling due per day. Index 0 is the rest of today, without `dueNow`. */
  days: number[];
}

export function forecastFrom(dues: readonly number[], now: number, bounds: readonly number[]): Forecast {
  const days = new Array<number>(bounds.length - 1).fill(0);
  let dueNow = 0;
  for (const due of dues) {
    if (due <= now) dueNow += 1;
    else {
      const next = bounds.findIndex((bound) => due < bound);
      if (next > 0) days[next - 1]! += 1;
    }
  }
  return { dueNow, days };
}

/**
 * When each memory will actually be offered: its release day while the backlog
 * buffer holds it, otherwise its due date. Parked memories have no date.
 */
export function duesFrom(
  entries: readonly BacklogEntry[],
  hidden: ReadonlyMap<string, number> | undefined,
): number[] {
  return entries
    .filter((entry) => !entry.parked)
    .map((entry) => hidden?.get(memoryKey(entry.mode, entry.itemId)) ?? entry.due);
}
