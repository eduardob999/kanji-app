import { describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  setDoc: vi.fn(async (..._args: unknown[]) => undefined),
  arrayUnion: (x: unknown) => ({ add: x }),
  doc: (...path: unknown[]) => path.slice(1).join('/'),
  Timestamp: { fromMillis: (ms: number) => ({ toMillis: () => ms }) },
}));
vi.mock('firebase/firestore', () => sdk);
vi.mock('../firebase', () => ({ db: {} }));

const { dayEntries, markUndone } = await import('./reviewLog');
const { knownHistory, rememberHistory } = await import('./historyMemo');

const at = (t: number, g = 'good') => ({ t, i: `word${t}`, m: 'kanji', q: 'kanji-writing', n: 'keyboard', g, e: 0, p: 1, r: 900 });

describe('an undone answer', () => {
  it('is left out when the log is read, and its entry stays', () => {
    const day = { entries: [at(1), at(2, 'fail'), at(3)], undone: [2] };
    expect(dayEntries(day).map((e) => e.t)).toEqual([1, 3]);
    expect(day.entries).toHaveLength(3);
  });

  it('changes nothing for a day without any', () => {
    expect(dayEntries({ entries: [at(1), at(2)] })).toHaveLength(2);
    expect(dayEntries({ entries: [at(1), null, 'x'], undone: 'x' })).toHaveLength(1);
    expect(dayEntries(undefined)).toEqual([]);
  });

  it('is marked by adding to the day, never by rewriting it', async () => {
    const t = new Date(2026, 0, 5, 9).getTime();
    rememberHistory('u', [{ itemId: 'a', at: t, result: 'fail' }, { itemId: 'b', at: t + 1, result: 'good' }]);
    await markUndone('u', t, 'a');
    expect(sdk.setDoc).toHaveBeenCalledExactlyOnceWith('users/u/reviewLog/2026-01-05', { undone: { add: t } }, { merge: true });
    expect(knownHistory('u')?.map((r) => r.itemId)).toEqual(['b']);
  });
});
