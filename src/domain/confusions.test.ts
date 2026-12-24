import { describe, expect, it } from 'vitest';
import { buildConfusionIndex, confusionsFor, sensesOf } from './confusions';
import type { Deck, KanjiItem, VocabItem } from './items';

const kanji = (character: string, readings: string[], meaning: string): KanjiItem => ({
  id: character,
  kanji: character,
  readings,
  meaning,
});
const word = (surface: string, reading: string, meaning: string): VocabItem => ({
  id: `${surface}|${reading}`,
  word: surface,
  reading,
  meaning,
});

const mirai = word('未来', 'みらい', 'future');
const deck = <T extends KanjiItem | VocabItem>(type: 'kanji' | 'vocab', items: T[]): Deck<T> => ({
  id: `${type}-4`,
  type,
  level: '4',
  count: items.length,
  items,
});
const index = buildConfusionIndex(
  [
    deck('kanji', [
      kanji('未', ['ミ', 'ま.だ'], 'not yet'),
      kanji('末', ['マツ', 'すえ'], 'end; tip'),
      kanji('朱', ['シュ'], 'vermilion'),
      kanji('終', ['シュウ', 'お.わる'], 'end'),
    ]),
  ],
  [
    deck('vocab', [
      mirai,
      word('将来', 'しょうらい', 'future, prospects'),
      word('来未', 'くるみ', 'made up'),
      word('期間', 'きかん', 'period, term'),
      word('期限', 'きげん', 'deadline, term'),
      word('機関', 'きかん', 'engine, institution'),
      word('棚', 'たな', 'shelf'),
      word('植える', 'うえる', 'to plant'),
    ]),
  ],
  { parts: {}, like: { 未: '朱末', 末: '未', 棚: '植' } },
);
const find = (surface: string) => index.words.get(surface)![0]!.item;
const named = (...args: Parameters<typeof confusionsFor>) =>
  confusionsFor(...args).map((c) => `${c.kind}:${'kanji' in c.item ? c.item.kanji : c.item.word}`);

describe('what an item gets mixed up with', () => {
  it('reads one sense out of its several spellings', () => {
    expect(sensesOf('to warm (up), Warm; a period')).toEqual(['warm', 'period']);
  });

  it('puts what was actually answered first, and once', () => {
    const item = index.kanji.get('未')!.item;
    expect(named(item, 'kanji', index, { answered: ['末'] })).toEqual(['answered:末', 'looks:朱']);
  });

  it('puts what has been met ahead of what has not', () => {
    const item = index.kanji.get('未')!.item;
    expect(named(item, 'kanji', index, { met: (id) => id === '末' })[0]).toBe('looks:末');
  });

  it('finds a kanji by its sense', () => {
    expect(named(index.kanji.get('末')!.item, 'kanji', index)).toContain('meaning:終');
  });

  it('takes one of each kind before a second of any', () => {
    expect(named(find('期間'), 'vocab-reading', index)).toEqual(['looks:期限', 'reading:機関']);
  });

  it('leads with the homophone when the characters are what is asked', () => {
    expect(named(find('期間'), 'vocab-writing', index)[0]).toBe('reading:機関');
  });

  it('never offers the item itself, whatever was answered', () => {
    expect(named(mirai, 'vocab-writing', index, { answered: ['未来'] })).not.toContain('answered:未来');
  });

  it('keeps to its limit', () => {
    expect(confusionsFor(mirai, 'vocab-reading', index, { limit: 1 })).toHaveLength(1);
  });

  it('does not call a shape in a much longer word a look-alike', () => {
    expect(named(find('棚'), 'vocab-reading', index)).toEqual([]);
  });

  it('counts a reading as an answer only when the word shares a kanji', () => {
    expect(named(find('期限'), 'vocab-reading', index, { answered: ['きかん'] })[0]).toBe('answered:期間');
    expect(named(find('棚'), 'vocab-reading', index, { answered: ['きかん'] })).toEqual([]);
  });
});
