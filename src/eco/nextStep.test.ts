import { describe, expect, it, vi } from 'vitest';
import { nextStudyStep, showDueBadge } from './nextStep';
import { noteToday } from './today';
import type { EcoAppPlan, EcoStudyPlan } from './contract';

const now = Date.parse('2026-12-17T09:00:00+09:00');
const app = (minutes: number, maxItems: number): EcoAppPlan => ({ minutes, maxItems, maxNew: 0, slot: null, focus: null, note: '' });
const plan = (jlptMin: number, day = '2026-12-17'): EcoStudyPlan => ({
  v: 1, kind: 'plan', day, updatedAt: now, minutes: 30, apps: { kanjiba: app(15, 90), jlpt: app(jlptMin, jlptMin * 3) },
});

describe('nextStudyStep', () => {
  it('points to JLPT once the Kanjiba target is met and JLPT is planned', () => {
    expect(nextStudyStep({ todayTarget: 90, todayDone: 90 }, plan(15), now)).toEqual({
      label: 'Next: JLPT · 45 questions', href: 'https://eduardob999.github.io/jlpt-app/?from=nexo#/today',
    });
  });
  it('stays quiet before the target, with no JLPT minutes, or with yesterday\'s plan', () => {
    expect(nextStudyStep({ todayTarget: 90, todayDone: 40 }, plan(15), now)).toBeNull();
    expect(nextStudyStep({ todayTarget: 90, todayDone: 90 }, plan(0), now)).toBeNull();
    expect(nextStudyStep({ todayTarget: 90, todayDone: 90 }, plan(15, '2026-12-16'), now)).toBeNull();
    expect(nextStudyStep({ todayTarget: 90, todayDone: 90 }, null, now)).toBeNull();
  });
  it('counts what is left of JLPT, and stays quiet when JLPT was done first', () => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
    noteToday('jlpt', 44, 45, now);
    expect(nextStudyStep({ todayTarget: 90, todayDone: 90 }, plan(15), now)?.label).toBe('Next: JLPT · 1 question');
    noteToday('jlpt', 45, 45, now);
    expect(nextStudyStep({ todayTarget: 90, todayDone: 90 }, plan(15), now)).toBeNull();
    vi.unstubAllGlobals();
  });
  it('falls back to the plan cap when the summary has no target', () => {
    expect(nextStudyStep({ todayDone: 90 }, plan(15), now)).not.toBeNull();
    expect(nextStudyStep({ todayDone: 89 }, plan(15), now)).toBeNull();
  });
});

describe('showDueBadge', () => {
  it('sets and clears the icon count', () => {
    const nav = { setAppBadge: vi.fn(() => Promise.resolve()), clearAppBadge: vi.fn(() => Promise.resolve()) };
    showDueBadge(12, nav); showDueBadge(0, nav);
    expect(nav.setAppBadge).toHaveBeenCalledWith(12);
    expect(nav.clearAppBadge).toHaveBeenCalledOnce();
    expect(() => showDueBadge(3, {})).not.toThrow();
  });
});
