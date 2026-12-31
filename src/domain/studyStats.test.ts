import { describe, expect, it } from 'vitest';
import type { BacklogEntry } from './backlog';
import { dayKey, shiftDays } from './days';
import {
  accuracyByQuiz,
  answeredAfterRound,
  dailyCounts,
  duesFrom,
  forecastFrom,
  heatStep,
  heatmap,
  localBounds,
  shareOf,
  type AnswerRecord,
} from './studyStats';

// A Wednesday, in local time, so the day boundaries are the learner's.
const now = new Date(2026, 11, 23, 21, 30);
const HOUR = 3_600_000;

const answer = (
  daysAgo: number,
  itemId: string,
  result: AnswerRecord['result'] = 'good',
  extra: Partial<AnswerRecord> = {},
): AnswerRecord => ({
  itemId,
  at: shiftDays(now, -daysAgo).getTime(),
  result,
  mode: 'kanji',
  quiz: 'kanji-writing',
  ...extra,
});

describe('dailyCounts', () => {
  it('counts every answer, and only the first to a memory as a first try', () => {
    const days = dailyCounts([
      answer(0, 'a', 'good', { at: now.getTime() }),
      answer(0, 'a', 'fail', { at: now.getTime() - HOUR }),
      answer(0, 'b'),
      answer(1, 'a'),
    ]);
    expect(days).toEqual([
      { day: '2026-12-22', n: 1, first: 1, right: 1 },
      { day: '2026-12-23', n: 3, first: 2, right: 1 },
    ]);
  });

  it('keeps two memories of one word apart', () => {
    const [day] = dailyCounts([
      answer(0, 'x|y', 'fail', { mode: 'vocab-reading' }),
      answer(0, 'x|y', 'good', { mode: 'vocab-writing' }),
    ]);
    expect(day).toMatchObject({ n: 2, first: 2, right: 1 });
  });

  it('has nothing for an empty log', () => {
    expect(dailyCounts([])).toEqual([]);
  });
});

describe('heatmap', () => {
  it('ends today, starts on a Monday and draws no day still to come', () => {
    const map = heatmap(dailyCounts([answer(0, 'a')]), now);
    expect(map.cells).toHaveLength(17 * 7 + 3);
    expect(map.cells.at(-1)).toMatchObject({ day: '2026-12-23', col: 17, row: 2, n: 1 });
    expect(new Date(`${map.cells[0]!.day}T12:00`).getDay()).toBe(1);
    expect(map.cells[0]).toMatchObject({ n: 0, level: 0 });
  });

  it('covers a full last column on a Sunday', () => {
    const map = heatmap([], new Date(2026, 11, 27, 9));
    expect(map.cells).toHaveLength(18 * 7);
    expect(map.cells.at(-1)).toMatchObject({ row: 6, col: 17 });
  });

  it('names each month once, with room between the names', () => {
    const { months } = heatmap([], now);
    expect(months.map((m) => m.month)).toEqual([...new Set(months.map((m) => m.month))]);
    months.slice(1).forEach((m, i) => expect(m.col - months[i]!.col).toBeGreaterThanOrEqual(3));
  });

  it('is not flattened by one very long day', () => {
    const typical = Array.from({ length: 30 }, () => 20);
    expect(heatStep([...typical, 900])).toBe(heatStep(typical));
    expect(heatStep([])).toBeGreaterThan(0);
    expect(heatStep([1])).toBe(1);
  });
});

describe('accuracyByQuiz', () => {
  it('splits by kind and window, counting today as one of the days', () => {
    const rows = accuracyByQuiz(
      [
        answer(0, 'a'),
        answer(6, 'b', 'fail'),
        answer(7, 'c'),
        answer(29, 'd', 'good', { quiz: 'audio', mode: 'vocab-writing' }),
        answer(30, 'e'),
      ],
      now,
    );
    const of = (quiz: string | null) => rows.find((r) => r.quiz === quiz)!.windows;
    expect(of(null)).toEqual([{ n: 2, right: 1 }, { n: 4, right: 3 }]);
    expect(of('kanji-writing')).toEqual([{ n: 2, right: 1 }, { n: 3, right: 2 }]);
    expect(of('audio')).toEqual([{ n: 0, right: 0 }, { n: 1, right: 1 }]);
  });

  it('counts an entry logged without its kind only in the total', () => {
    const { quiz: _quiz, ...old } = answer(0, 'a');
    const rows = accuracyByQuiz([old], now);
    expect(rows.map((r) => r.windows[0]!.n)).toEqual([1, 0, 0, 0, 0]);
  });

  it('gives no percentage for a handful of answers', () => {
    expect(shareOf({ n: 19, right: 19 })).toBeNull();
    expect(shareOf({ n: 20, right: 15 })).toBe(0.75);
  });
});

describe('forecastFrom', () => {
  it('separates what is due now from the rest of today and the days after', () => {
    const t = now.getTime();
    const midnight = localBounds(now)[1]!;
    const dues = [t - HOUR, t, t + HOUR, midnight - 1, midnight, midnight + 24 * HOUR, midnight + 13 * 24 * HOUR];
    const { dueNow, days } = forecastFrom(dues, t, localBounds(now));
    expect(dueNow).toBe(2);
    expect(days).toHaveLength(14);
    expect(days.slice(0, 3)).toEqual([2, 1, 1]);
    // Past the last bound: not in the fortnight.
    expect(days.reduce((a, b) => a + b)).toBe(4);
  });

  it('starts its days at local midnight', () => {
    expect(localBounds(now, 2).map((t) => dayKey(new Date(t)))).toEqual(['2026-12-23', '2026-12-24', '2026-12-25']);
  });
});

describe('duesFrom', () => {
  it('uses the release day of a held memory and drops parked ones', () => {
    const entry = (itemId: string, extra: Partial<BacklogEntry> = {}): BacklogEntry => ({
      mode: 'kanji', itemId, level: '3', s: 5, due: 100, last: 1, ...extra,
    });
    const hidden = new Map([['kanji:b', 500]]);
    expect(duesFrom([entry('a'), entry('b'), entry('c', { parked: true })], hidden)).toEqual([100, 500]);
    expect(duesFrom([entry('b')], undefined)).toEqual([100]);
  });
});

describe('today’s count after a round that crossed midnight', () => {
  it('takes only the answers given after it', () => {
    const at = (day: number, hour: number, minute: number) => new Date(2026, 11, day, hour, minute).getTime();
    const log = [at(30, 23, 50), at(30, 23, 55), at(31, 0, 5)].map((t, i) => ({ itemId: `w${i}`, at: t, result: 'good' as const }));
    const now = new Date(2026, 11, 31, 0, 6);
    expect(answeredAfterRound(log, 80, 3, now)).toBe(1); // it was 83, and the new day's plan read as met
    expect(answeredAfterRound(null, 80, 3, now)).toBe(83);
  });
});
