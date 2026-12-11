import { describe, expect, it } from 'vitest';
import { isEcoSummary, dueAt } from '../eco/contract';
import { buildEcoSummary, sameSummary, type EcoItem } from './ecoSummary';
import { BASE_NEW } from './pacing';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Local time, so the day boundaries are the learner's whatever zone the tests run in.
const now = new Date(2026, 11, 3, 21, 30);
const t = now.getTime();

const item = (dueOffset: number, lastOffset = -DAY, reps = 3): EcoItem => ({
  due: t + dueOffset,
  last: t + lastOffset,
  reps,
});

describe('buildEcoSummary', () => {
  it('describes a brand-new account without inventing anything', () => {
    const s = buildEcoSummary({ items: [], log: [], appVersion: '0.1.0' }, now);
    expect(isEcoSummary(s)).toBe(true);
    expect(s).toMatchObject({
      dueNow: 0, dueSchedule: [], doneToday: 0, streakDays: 0, lastAnswerAt: null,
      newToday: BASE_NEW, headline: 'Nothing studied yet', updatedAt: t,
    });
    expect(s.primary.href).toBe('https://eduardob999.github.io/kanji-app/?from=nexo#/study.practice');
    expect(s.links).toHaveLength(3);
  });

  it('counts what is due now and buckets the next 48 hours by hour, never early', () => {
    const items = [
      item(-5 * DAY), item(-1), item(0), // due now: 3
      item(10 * 60_000), item(20 * 60_000), // both before the next hour boundary
      item(5 * HOUR),
      item(47 * HOUR),
      item(49 * HOUR), // beyond the horizon
    ];
    const s = buildEcoSummary({ items, log: [], appVersion: 'x' }, now);
    expect(s.dueNow).toBe(3);
    expect(s.dueSchedule.reduce((n, b) => n + b.n, 0)).toBe(4);
    expect(s.dueSchedule.length).toBeLessThanOrEqual(48);
    const ats = s.dueSchedule.map((b) => b.at);
    expect([...ats].sort((a, b) => a - b)).toEqual(ats);
    // Every bucket is on an hour boundary at or after the items in it.
    for (const b of s.dueSchedule) expect(b.at % HOUR).toBe(0);
    expect(dueAt(s, t + 9 * 60_000)).toBe(3);
    expect(dueAt(s, t + 31 * 60_000)).toBe(5); // 22:00 boundary passed
    expect(dueAt(s, t + 48 * HOUR)).toBe(7);
    expect(s.headline).toBe(`3 due, ${BASE_NEW} new`);
  });

  it('keeps a streak across midnight and counts only today in doneToday', () => {
    const lateLastNight = new Date(2026, 11, 2, 23, 55).getTime();
    const justAfterMidnight = new Date(2026, 11, 3, 0, 5).getTime();
    const twoDaysAgo = new Date(2026, 11, 1, 12, 0).getTime();
    const s = buildEcoSummary(
      { items: [item(DAY)], log: [twoDaysAgo, lateLastNight, justAfterMidnight, t - HOUR], appVersion: 'x' },
      now,
    );
    expect(s.streakDays).toBe(3);
    expect(s.doneToday).toBe(2);
    expect(s.lastAnswerAt).toBe(t - HOUR);
  });

  it('does not break the streak just because today is still empty', () => {
    const yesterday = new Date(2026, 11, 2, 20, 0).getTime();
    const s = buildEcoSummary({ items: [item(DAY)], log: [yesterday], appVersion: 'x' }, now);
    expect(s.streakDays).toBe(1);
    expect(s.doneToday).toBe(0);
    expect(s.headline).toBe(`All caught up, ${BASE_NEW} new`);
  });

  it('takes the memories met for the first time today off the new allowance', () => {
    const items = [item(DAY, -HOUR, 1), item(DAY, -HOUR, 1), item(DAY, -2 * DAY, 1), item(DAY, -HOUR, 4)];
    expect(buildEcoSummary({ items, log: [], newPerDay: 5, appVersion: 'x' }, now).newToday).toBe(3);
    expect(buildEcoSummary({ items, log: [], newPerDay: 1, appVersion: 'x' }, now).newToday).toBe(0);
  });

  it('treats two builds of the same state as the same summary', () => {
    const a = buildEcoSummary({ items: [item(DAY)], log: [], appVersion: 'x' }, now);
    const b = { ...a, updatedAt: a.updatedAt + 1 };
    expect(sameSummary(a, b)).toBe(true);
    expect(sameSummary(a, { ...a, dueNow: 9 })).toBe(false);
  });
});

describe('buildEcoSummary with the backlog buffer', () => {
  it('reports the buffered day and the extras, with the headline in numbers', () => {
    const items = [...Array.from({ length: 60 }, () => item(-DAY)), ...Array.from({ length: 10 }, () => item(5 * DAY))];
    const s = buildEcoSummary(
      {
        items,
        log: [t - HOUR],
        appVersion: 'x',
        backlog: { buffered: 4212, clearBy: '2027-03-14', planTarget: 120, planDay: '2026-12-03', noNew: true },
      },
      now,
    );
    expect(isEcoSummary(s)).toBe(true);
    expect(s.dueNow).toBe(60);
    expect(s.newToday).toBe(0);
    expect(s.headline).toBe('60 today · 4,212 in buffer, clear by 14 Mar');
    expect(s).toMatchObject({ buffered: 4212, bufferClearBy: '2027-03-14', todayTarget: 120, todayDone: 1, planDay: '2026-12-03' });
  });

  it('falls back to its own pacing for the target with no plan', () => {
    const s = buildEcoSummary(
      { items: [item(-DAY)], log: [], appVersion: 'x', newPerDay: 4, backlog: { buffered: 0, clearBy: null, planTarget: null, planDay: null } },
      now,
    );
    expect(s.todayTarget).toBe(5);
    expect(s.planDay).toBeNull();
    expect(s.headline).toBe('1 due, 4 new');
  });
});
