import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compareParts, markDifference, namedParts, strokeDifference, type Lookalikes } from './lookalikes';

const data = JSON.parse(
  readFileSync(new URL('../../public/lookalikes/kanji.json', import.meta.url), 'utf8'),
) as Lookalikes;

const line = (x1: number, y1: number, x2: number, y2: number) => `M${x1},${y1}L${x2},${y2}`;

describe('the shipped look-alike list', () => {
  it('knows the pairs everybody mixes up', () => {
    for (const [a, b] of [['未', '末'], ['土', '士'], ['己', '巳'], ['待', '持'], ['微', '徴'], ['人', '入']] as const) {
      expect(data.like[a], a).toContain(b);
    }
  });

  it('never lists a character as its own look-alike', () => {
    for (const [character, like] of Object.entries(data.like)) expect(like).not.toContain(character);
  });
});

describe('the parts two kanji have', () => {
  it('names each part once and says what a variant is a form of', () => {
    expect(namedParts(data, '持')).toEqual([
      { shown: '扌', meansAs: '手' },
      { shown: '寺', meansAs: '寺' },
    ]);
  });

  it('splits them into shared and not', () => {
    expect(compareParts(data, '持', '待')).toEqual({ onlyA: ['扌'], onlyB: ['彳'], both: ['寺'] });
  });

  it('sees one inside the other', () => {
    expect(compareParts(data, '寺', '待')).toEqual({ onlyA: [], onlyB: ['彳'], both: ['寺'] });
  });
});

describe('the strokes that differ', () => {
  const none: Lookalikes = { parts: {}, like: {} };
  const cross = [line(54, 10, 54, 100), line(20, 70, 90, 70)];

  it('marks the stroke that moved', () => {
    const difference = strokeDifference(
      none,
      { character: 'a', strokes: [line(20, 20, 90, 20), ...cross] },
      { character: 'b', strokes: [line(40, 45, 70, 45), ...cross] },
    );
    expect([...difference!.a]).toEqual([0]);
    expect([...difference!.b]).toEqual([0]);
  });

  it('says nothing rather than marking everything, or nothing at all', () => {
    const a = { character: 'a', strokes: cross };
    expect(strokeDifference(none, a, { character: 'b', strokes: cross })).toBeNull();
    expect(strokeDifference(none, a, { character: 'b', strokes: [line(0, 0, 5, 5)] })).toBeNull();
  });

  it('treats a shared part as the same wherever it is drawn', () => {
    const parts: Lookalikes = { parts: { a: [['x', 1], ['p', 1]], b: [['y', 1], ['p', 1]] }, like: {} };
    const difference = strokeDifference(
      parts,
      // The first strokes coincide, and belong to different parts.
      { character: 'a', strokes: [line(10, 10, 10, 90), line(50, 10, 50, 90)] },
      { character: 'b', strokes: [line(10, 10, 10, 90), line(90, 10, 90, 90)] },
    );
    expect([...difference!.a]).toEqual([0]);
    expect([...difference!.b]).toEqual([0]);
  });
});

describe('marking what differs in two texts', () => {
  it('keeps the shared run and marks the rest', () => {
    expect(markDifference('期限', '期間')).toEqual([
      [{ text: '期', differs: false }, { text: '限', differs: true }],
      [{ text: '期', differs: false }, { text: '間', differs: true }],
    ]);
  });

  it('gives both texts back whole', () => {
    for (const [a, b] of [['こうしょう', 'こうしょ'], ['', 'あ'], ['かい', 'いか'], ['同じ', '同じ']] as const) {
      const [left, right] = markDifference(a, b);
      expect(left.map((p) => p.text).join('')).toBe(a);
      expect(right.map((p) => p.text).join('')).toBe(b);
    }
  });
});
