import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CANVAS,
  SHARD_COUNT,
  numberPosition,
  shardOf,
  strokeStart,
  strokesIn,
  type StrokeShard,
} from './strokeOrder';

const ORDER_DIR = resolve(__dirname, '../../public/strokes/order');

function load(character: string): string[] | null {
  const shard = JSON.parse(readFileSync(resolve(ORDER_DIR, shardOf(character)), 'utf8')) as StrokeShard;
  return strokesIn(shard, character);
}

describe('shardOf', () => {
  it('names a two-digit file from the codepoint', () => {
    expect(shardOf('漢')).toBe(`${String(0x6f22 % 64).padStart(2, '0')}.json`);
    expect(shardOf('あ')).toBe('02.json');
  });
});

describe('the built shards', () => {
  it('are exactly the 64 files shardOf can name, each with the licence', () => {
    const files = readdirSync(ORDER_DIR).sort();
    expect(files).toHaveLength(SHARD_COUNT);
    for (const file of files) {
      const shard = JSON.parse(readFileSync(resolve(ORDER_DIR, file), 'utf8')) as StrokeShard;
      expect(shard.licence).toMatch(/CC BY-SA 3\.0/);
      for (const character of Object.keys(shard.chars)) expect(shardOf(character)).toBe(file);
    }
  });

  it.each([
    ['漢', 13],
    ['字', 6],
    ['あ', 3],
    ['ア', 2],
  ])('draw %s in %i strokes', (character, count) => {
    expect(load(character)).toHaveLength(count);
  });

  it('cover every kanji in the corpus', () => {
    const csv = readFileSync(resolve(__dirname, '../../data/Kanji.csv'), 'utf8');
    const kanji = csv.split(/\r?\n/).slice(1).map((row) => row.split(',')[0]).filter(Boolean) as string[];
    const missing = kanji.filter((k) => load(k) === null);
    expect(missing).toEqual([]);
  });

  it('start every stroke inside the canvas', () => {
    for (const d of load('漢') ?? []) {
      const { x, y } = strokeStart(d);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(CANVAS);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(CANVAS);
    }
  });
});

describe('strokeStart', () => {
  it('reads the start and a relative first direction', () => {
    const s = strokeStart('M20,19.5c3.62,1.47,8.62,5.38,10.25,8.34');
    expect(s.x).toBe(20);
    expect(s.y).toBe(19.5);
    expect(s.dx).toBeGreaterThan(0.9);
    expect(s.dy).toBeGreaterThan(0);
  });

  it('skips a control point sitting on the start', () => {
    const s = strokeStart('M10,10c0,0 0,5 0,20');
    expect(s.dx).toBeCloseTo(0);
    expect(s.dy).toBeCloseTo(1);
  });

  it('handles absolute curves', () => {
    const s = strokeStart('M10,10C10,30 10,40 10,50');
    expect(s.dy).toBeCloseTo(1);
  });

  it('falls back on a path it cannot read', () => {
    expect(strokeStart('')).toEqual({ x: 0, y: 0, dx: 1, dy: 0 });
  });
});

describe('numberPosition', () => {
  it('sits behind the start, against the direction of travel', () => {
    const p = numberPosition('M50,50c10,0 20,0 30,0');
    expect(p.x).toBeCloseTo(43);
    expect(p.y).toBeCloseTo(50);
  });

  it('stays inside the canvas', () => {
    const p = numberPosition('M2,2c10,10 20,20 30,30');
    expect(p.x).toBe(5);
    expect(p.y).toBe(5);
  });
});
