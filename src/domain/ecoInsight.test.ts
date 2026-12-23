import { describe, expect, it } from 'vitest';
import { readInsight, tokyoDay } from '../eco/contract';
import type { BacklogEntry } from './backlog';
import { buildInsight, mergeHistory } from './ecoInsight';
import type { EcoItem } from './ecoSummary';
import type { AnswerRecord } from './studyStats';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// 21:30 on 2026-12-23 in Tokyo, whatever zone the tests run in.
const now = Date.UTC(2026, 11, 23, 12, 30);

const item = (due: number, extra: Partial<EcoItem> = {}, entry?: Partial<BacklogEntry>): EcoItem => ({
  due,
  last: now - DAY,
  reps: 10,
  ...(entry ? { entry: { mode: 'kanji', itemId: '土', level: '5', s: 1, due, last: now - DAY, ...entry } } : {}),
  ...extra,
});
const answers = (n: number, daysAgo: number, right: number): AnswerRecord[] =>
  Array.from({ length: n }, (_, i) => ({
    itemId: `i${i}`, at: now - daysAgo * DAY, result: i < right ? 'good' : 'fail', mode: 'kanji', quiz: 'kanji-writing',
  }));

describe('buildInsight', () => {
  it('forecasts by Tokyo day, with what is due now in the first', () => {
    const { forecast } = buildInsight(
      [item(now - 9 * DAY), item(now + 2 * HOUR), item(now + 3 * HOUR), item(now + 13 * DAY), item(now + 14 * DAY)],
      null,
      now,
    );
    expect(forecast).toHaveLength(14);
    expect(forecast!.slice(0, 2)).toEqual([2, 1]);
    expect(forecast![13]).toBe(1);
  });

  it('leaves the history out when the log was never loaded', () => {
    const insight = buildInsight([], null, now);
    expect(insight).not.toHaveProperty('history');
    expect(insight).not.toHaveProperty('accuracy30');
  });

  it('reports the days and the first-try share, within their spans', () => {
    const insight = buildInsight([], [...answers(20, 0, 15), ...answers(4, 40, 4), ...answers(4, 126, 4)], now);
    expect(insight.history).toEqual([
      { day: tokyoDay(now - 40 * DAY), n: 4, right: 4 },
      { day: '2026-12-23', n: 20, right: 15 },
    ]);
    expect(insight.accuracy30).toBe(0.75);
    expect(buildInsight([], answers(19, 0, 19), now).accuracy30).toBeNull();
  });

  it('names what slips most, once each, with a link Nexo will accept', () => {
    const insight = buildInsight(
      [
        item(now, { lapses: 1 }, { itemId: '山' }),
        item(now, { lapses: 7 }, {}),
        item(now, { lapses: 9 }, { itemId: '憂鬱|ゆううつ', mode: 'vocab-reading', level: '1a' }),
        item(now, { lapses: 5 }, { itemId: '憂鬱|ゆううつ', mode: 'vocab-writing', level: '1a' }),
        item(now, { lapses: 9 }, { itemId: '代', parked: true }),
      ],
      null,
      now,
    );
    expect(insight.weak!.map((w) => w.label)).toEqual(['憂鬱', '土']);
    expect(insight.weak![1]!.note).toBe('missed 7 of 10, kanji writing');
    // Through the contract's own reader, which drops anything malformed.
    expect(readInsight(insight).weak).toEqual(insight.weak);
    expect(readInsight(insight).forecast).toEqual(insight.forecast);
  });
});

describe('mergeHistory', () => {
  const day = (d: string, n: number) => ({ day: d, n, right: 0 });

  it('keeps days this launch did not load, and the fuller count of one it did', () => {
    expect(
      mergeHistory([day('2026-12-20', 9), day('2026-12-21', 4)], [day('2026-12-21', 6), day('2026-12-22', 1)]),
    ).toEqual([day('2026-12-20', 9), day('2026-12-21', 6), day('2026-12-22', 1)]);
    expect(mergeHistory([day('2026-12-21', 6)], [day('2026-12-21', 2)])).toEqual([day('2026-12-21', 6)]);
    expect(mergeHistory([day('2026-12-21', 6)], undefined)).toEqual([day('2026-12-21', 6)]);
  });
});
