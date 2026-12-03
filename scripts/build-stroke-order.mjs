/**
 * Builds the stroke-order figures shown on the kanji-writing reveal.
 *
 * Run with `node scripts/build-stroke-order.mjs`. Reads the local KanjiVG dump
 * at `data/kanjivg.xml.gz` (downloaded by `npm run strokes`; gitignored) and
 * writes `public/strokes/order/<nn>.json`, committed like the rest of
 * `public/strokes/`.
 *
 * ## What is kept
 *
 * The SVG `d` attribute of every stroke, in KanjiVG's stroke order, unchanged.
 * The browser draws them on KanjiVG's own 109x109 canvas, so nothing here
 * flattens or rescales; the recogniser's point lists in `public/strokes/` are a
 * different thing for a different job.
 *
 * Characters: the 2,211 kanji in `data/Kanji.csv` plus every hiragana and
 * katakana KanjiVG draws (okurigana appear in vocabulary answers).
 *
 * ## Why 64 shards
 *
 * One file would be about 1.5 MB, fetched to draw one character. Sharding by
 * `codepoint % 64` (see `src/domain/strokeOrder.ts`, which must agree) makes a
 * reveal cost one file of roughly 25 kB, fetched the first time a character in
 * it is revealed and then cached by the service worker. The directory is not
 * in the precache list (`DATA_DIRS` in vite.config.ts), so someone who never
 * gets a writing question never downloads any of it.
 *
 * ## Licence
 *
 * KanjiVG is CC BY-SA 3.0. Every shard carries the notice, so a file read on
 * its own still says where it came from and on what terms.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KANJIVG = resolve(ROOT, 'data/kanjivg.xml.gz');
const KANJI_CSV = resolve(ROOT, 'data/Kanji.csv');
const OUT_DIR = resolve(ROOT, 'public/strokes/order');
const SHARDS = 64;

const licence = {
  source: 'KanjiVG (https://kanjivg.tagaini.net)',
  copyright: '(c) Ulrich Apel and contributors',
  licence: 'CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/)',
  note: 'Stroke paths in stroke order, on a 109x109 canvas. Unmodified apart from selection and sharding.',
};

const isKana = (cp) => (cp >= 0x3041 && cp <= 0x3096) || (cp >= 0x30a1 && cp <= 0x30fa);

function corpusKanji() {
  const rows = readFileSync(KANJI_CSV, 'utf8').split(/\r?\n/).slice(1);
  return new Set(rows.map((row) => row.split(',')[0]).filter(Boolean));
}

const wanted = corpusKanji();
const xml = gunzipSync(readFileSync(KANJIVG)).toString('utf8');

/** char -> stroke `d` strings in order. */
const figures = new Map();
for (const block of xml.split('<kanji id="kvg:kanji_').slice(1)) {
  const code = block.slice(0, block.indexOf('"'));
  // Variant glyphs are suffixed (04e1e-Kaisho); only the standard one is wanted.
  if (!/^[0-9a-f]+$/i.test(code)) continue;
  const cp = Number.parseInt(code, 16);
  const character = String.fromCodePoint(cp);
  if (!wanted.has(character) && !isKana(cp)) continue;

  const strokes = [];
  for (const match of block.matchAll(/<path id="kvg:[0-9a-f]+-s(\d+)"[^>]* d="([^"]+)"/gi)) {
    strokes.push([Number(match[1]), match[2]]);
  }
  strokes.sort((a, b) => a[0] - b[0]);
  if (strokes.length > 0) figures.set(character, strokes.map(([, d]) => d));
}

const missing = [...wanted].filter((k) => !figures.has(k));

rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(OUT_DIR, { recursive: true });

const shards = Array.from({ length: SHARDS }, () => ({}));
for (const [character, strokes] of [...figures].sort(([a], [b]) => a.codePointAt(0) - b.codePointAt(0))) {
  shards[character.codePointAt(0) % SHARDS][character] = strokes;
}

let total = 0;
shards.forEach((chars, index) => {
  const name = `${String(index).padStart(2, '0')}.json`;
  const body = `${JSON.stringify({ ...licence, chars })}\n`;
  writeFileSync(resolve(OUT_DIR, name), body);
  total += Buffer.byteLength(body);
});

const kana = [...figures.keys()].filter((c) => isKana(c.codePointAt(0))).length;
console.log(`  kanji with stroke order  ${figures.size - kana} of ${wanted.size}`);
console.log(`  kana                     ${kana}`);
console.log(`  missing                  ${missing.length ? missing.join(' ') : 'none'}`);
console.log(`  shards                   ${readdirSync(OUT_DIR).length}, ${(total / 1024).toFixed(0)} kB total`);
