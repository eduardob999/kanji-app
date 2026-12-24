import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetAnswer, rememberWrongAnswer, wrongAnswers } from './wrongAnswers';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  });
});

describe('wrong answers kept on this device', () => {
  it('keeps the newest four, each once', () => {
    for (const given of ['a', 'b', 'c', 'a', 'd', 'e']) rememberWrongAnswer('u', 'kanji', 'x', given);
    expect(wrongAnswers('u', 'kanji', 'x')).toEqual(['e', 'd', 'a', 'c']);
  });

  it('keeps people and skills apart', () => {
    rememberWrongAnswer('u', 'kanji', 'x', 'a');
    expect(wrongAnswers('v', 'kanji', 'x')).toEqual([]);
    expect(wrongAnswers('u', 'vocab-reading', 'x')).toEqual([]);
  });

  it('forgets one that was undone', () => {
    rememberWrongAnswer('u', 'kanji', 'x', 'a');
    forgetAnswer('u', 'kanji', 'x', 'a');
    expect(wrongAnswers('u', 'kanji', 'x')).toEqual([]);
  });

  it('drops the oldest item past the cap', () => {
    for (let i = 0; i <= 400; i += 1) rememberWrongAnswer('u', 'kanji', `item${i}`, 'a');
    expect(wrongAnswers('u', 'kanji', 'item0')).toEqual([]);
    expect(wrongAnswers('u', 'kanji', 'item400')).toEqual(['a']);
  });

  it('survives storage that is refused or holds nonsense', () => {
    store.set('kanjiba.wrong.u', '[1');
    expect(wrongAnswers('u', 'kanji', 'x')).toEqual([]);
    vi.stubGlobal('localStorage', undefined);
    expect(() => rememberWrongAnswer('u', 'kanji', 'x', 'a')).not.toThrow();
  });
});
