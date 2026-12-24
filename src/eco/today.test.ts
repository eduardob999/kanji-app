import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leftToday, noteToday } from './today';

const NOW = Date.parse('2026-12-02T21:00:00+09:00');

describe('what the other study app has done today', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is all of it until the app says otherwise, then what is left', () => {
    expect(leftToday('jlpt', 45, NOW)).toBe(45);
    noteToday('jlpt', 12, 45, NOW);
    noteToday('kanjiba', 95, 90, NOW);
    expect([leftToday('jlpt', 45, NOW), leftToday('kanjiba', 90, NOW)]).toEqual([33, 0]);
  });

  it('starts again on the next Tokyo day, and survives blocked storage', () => {
    noteToday('jlpt', 45, 45, NOW);
    expect(leftToday('jlpt', 45, NOW + 4 * 3_600_000)).toBe(45);
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    noteToday('jlpt', 45, 45, NOW);
    expect(leftToday('jlpt', 45, NOW)).toBe(45);
  });
});
