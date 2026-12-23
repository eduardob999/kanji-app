import { ECO_APPS, tokyoDay, type EcoDay, type EcoSummaryInsight } from '../eco/contract';
import type { EcoItem } from './ecoSummary';
import { itemHref } from './navigation';
import { gripOn, slipScore } from './leech';
import { reviewModeLabel } from './modes';
import { FORECAST_DAYS, dailyCounts, forecastFrom, shareOf, type AnswerRecord } from './studyStats';

/**
 * The v1.2 part of the summary Nexo reads: the days behind, the days ahead and
 * what keeps slipping (CONTRACT section 11).
 *
 * Pure. The history is whatever the app has already loaded for its own screens,
 * and null when it has not: a field that would need a server read is left out.
 * Days are Asia/Tokyo's, as the contract says, not the device's.
 */

const DAY = 86_400_000;
const TOKYO = 9 * 3_600_000;
const HISTORY_DAYS = 126;
const WEAK_SHOWN = 5;

function weakest(items: readonly EcoItem[]): NonNullable<EcoSummaryInsight['weak']> {
  const taken = new Set<string>();
  return items
    .flatMap(({ entry, lapses = 0, reps }) => {
      if (!entry || entry.parked) return [];
      const state = { itemId: entry.itemId, lapses, totalReps: reps };
      return gripOn(state) === 'firm' ? [] : [{ entry, lapses, reps, score: slipScore(state) }];
    })
    .sort((a, b) => b.score - a.score)
    .filter(({ entry }) => !taken.has(entry.itemId) && taken.add(entry.itemId))
    .slice(0, WEAK_SHOWN)
    .map(({ entry, lapses, reps }) => ({
      label: entry.itemId.split('|')[0]!,
      note: `missed ${lapses} of ${Math.max(reps, lapses)}, ${reviewModeLabel(entry.mode).toLowerCase()}`,
      href: `${ECO_APPS.kanjiba.base}?from=nexo${itemHref(entry.itemId, entry.level)}`,
    }));
}

export function buildInsight(
  items: readonly EcoItem[],
  history: readonly AnswerRecord[] | null,
  now: number,
): EcoSummaryInsight {
  const midnight = Math.floor((now + TOKYO) / DAY) * DAY - TOKYO;
  const bounds = Array.from({ length: FORECAST_DAYS + 1 }, (_, i) => midnight + i * DAY);
  const { dueNow, days } = forecastFrom(items.map((i) => i.due), now, bounds);

  const insight: EcoSummaryInsight = {
    forecast: days.map((n, i) => (i === 0 ? n + dueNow : n)),
    weak: weakest(items),
  };
  if (!history) return insight;

  const counts = dailyCounts(history, tokyoDay);
  const since = (span: number) => tokyoDay(now - (span - 1) * DAY);
  const month = counts.filter((d) => d.day >= since(30));
  return {
    ...insight,
    history: counts.filter((d) => d.day >= since(HISTORY_DAYS)).map(({ day, n, right }) => ({ day, n, right })),
    accuracy30: shareOf({
      n: month.reduce((sum, d) => sum + d.first, 0),
      right: month.reduce((sum, d) => sum + d.right, 0),
    }),
  };
}

/**
 * This build's days over the ones this device last wrote.
 *
 * The document is written whole, so a launch that never loaded the log would
 * otherwise blank the history Nexo is showing, and an offline launch can load
 * only part of it. A day's count only ever grows, so the larger one is the
 * better one.
 */
export function mergeHistory(
  before: readonly EcoDay[] | undefined,
  after: readonly EcoDay[] | undefined,
): EcoDay[] {
  const byDay = new Map<string, EcoDay>();
  for (const day of [...(before ?? []), ...(after ?? [])]) {
    const kept = byDay.get(day.day);
    if (!kept || day.n >= kept.n) byDay.set(day.day, day);
  }
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-HISTORY_DAYS);
}
