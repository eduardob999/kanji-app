import {
  ECO_APPS,
  type EcoLink,
  type EcoSummary,
  type EcoSummaryExtras,
  type EcoSummaryInsight,
} from '../eco/contract';
import { buildInsight } from './ecoInsight';
import type { AnswerRecord } from './studyStats';
import { shortDate, type BacklogEntry } from './backlog';
import { BASE_NEW } from './pacing';
import { streaksFrom } from './progress';
import { dayKey } from './days';

/**
 * The one small document Nexo reads to show Kanjiba on its Today screen.
 *
 * Pure: no Firebase, no clock of its own. The storage layer hands it the
 * schedule as plain numbers and a list of answer times, and writes whatever
 * comes back to `users/{uid}/eco/kanjiba` (CONTRACT section 3.4).
 *
 * Counts are of memories, one per review mode per item, the same unit the
 * Study menu's "42 due" uses.
 */

/** One scheduled memory: when it falls due and when it was last answered. Epoch ms. */
export interface EcoItem {
  due: number;
  last: number;
  /** Reps so far; 1 means it was met for the first time on `last`. */
  reps: number;
  /** Times it was missed, when stored. */
  lapses?: number;
  /** The full record, when the storage layer knew its document; feeds the buffer. */
  entry?: BacklogEntry;
}

export interface EcoSummaryInput {
  items: readonly EcoItem[];
  /**
   * Answer times, epoch ms. The storage layer passes the last-answer time of
   * every memory, which is the history it can see without a server read; a
   * day whose every answer was answered again later drops out, so the streak
   * is a lower bound.
   */
  log: readonly number[];
  /** The review log if this session has already loaded it. Never read for this. */
  history?: readonly AnswerRecord[] | null;
  /** New memories a round may introduce (the learner's appetite). */
  newPerDay?: number;
  appVersion: string;
  /**
   * The backlog buffer and Nexo's plan (CONTRACT 10.3, 10.4). When present,
   * `items` already carry the buffered due dates, so `dueNow` is what is due
   * today after buffering.
   */
  backlog?: {
    buffered: number;
    clearBy: string | null;
    /** Nexo's plan target for today, or null when pacing alone decides. */
    planTarget: number | null;
    /** The plan's day, or null. */
    planDay: string | null;
    /** Rule 4: no new material today. */
    noNew?: boolean;
  };
}

const HOUR = 3_600_000;
const SCHEDULE_HOURS = 48;

const link = (label: string, hash: string): EcoLink => ({
  label,
  href: `${ECO_APPS.kanjiba.base}?from=nexo#/${hash}`,
});

export function buildEcoSummary(input: EcoSummaryInput, now: Date): EcoSummary & EcoSummaryExtras & EcoSummaryInsight {
  const t = now.getTime();
  const today = dayKey(now);

  let dueNow = 0;
  let metToday = 0;
  const buckets = new Map<number, number>();
  const horizon = t + SCHEDULE_HOURS * HOUR;

  for (const item of input.items) {
    if (item.due <= t) {
      dueNow += 1;
    } else if (item.due <= horizon) {
      // Counted at the end of its hour, so Nexo never shows an item as due
      // before it is: at most an hour late, never early.
      const at = Math.ceil(item.due / HOUR) * HOUR;
      buckets.set(at, (buckets.get(at) ?? 0) + 1);
    }
    if (item.reps <= 1 && dayKey(new Date(item.last)) === today) metToday += 1;
  }

  const dueSchedule = [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .slice(0, SCHEDULE_HOURS)
    .map(([at, n]) => ({ at, n }));

  const streaks = streaksFrom(input.log, now);
  const lastAnswerAt = input.log.length > 0 ? Math.max(...input.log) : null;
  const backlog = input.backlog;
  const newToday = backlog?.noNew ? 0 : Math.max(0, (input.newPerDay ?? BASE_NEW) - metToday);
  const fmt = (n: number) => n.toLocaleString('en-US');

  const headline =
    input.items.length === 0
      ? 'Nothing studied yet'
      : backlog && backlog.buffered > 0
        ? `${fmt(dueNow)} today · ${fmt(backlog.buffered)} in buffer` +
          (backlog.clearBy ? `, clear by ${shortDate(backlog.clearBy)}` : '')
        : dueNow === 0
          ? `All caught up, ${newToday} new`
          : `${dueNow} due, ${newToday} new`;

  const extras: EcoSummaryExtras = backlog
    ? {
        buffered: backlog.buffered,
        bufferClearBy: backlog.clearBy,
        todayTarget: backlog.planTarget ?? dueNow + newToday,
        todayDone: streaks.today,
        planDay: backlog.planDay,
      }
    : {};

  return {
    v: 1,
    app: 'kanjiba',
    updatedAt: t,
    appVersion: input.appVersion,
    dueNow,
    dueSchedule,
    newToday,
    doneToday: streaks.today,
    streakDays: streaks.current,
    lastAnswerAt,
    headline: headline.slice(0, 80),
    primary: link('Practice', 'study.practice'),
    links: [
      link('Silent practice', 'study.practice-silent'),
      link('Progress', 'progress'),
      link('Browse', 'browse'),
    ],
    ...extras,
    ...buildInsight(input.items, input.history ?? null, t),
  };
}

/** What changed between two summaries, ignoring when each was built. */
export function sameSummary(a: EcoSummary, b: EcoSummary): boolean {
  return JSON.stringify({ ...a, updatedAt: 0 }) === JSON.stringify({ ...b, updatedAt: 0 });
}
