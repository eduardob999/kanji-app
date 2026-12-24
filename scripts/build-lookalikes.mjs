/**
 * Builds the look-alike list behind Sticking points.
 *
 * Run with `npm run lookalikes`. Reads the local KanjiVG dump at
 * `data/kanjivg.xml.gz` (downloaded by `npm run strokes`; gitignored) and
 * writes `public/lookalikes/kanji.json`, committed like `public/strokes/`.
 *
 * For each of the 2,211 kanji:
 *
 * - `parts`: what it is built from, in stroke order, as `[label, strokes]`. The
 *   label is the element and, for a variant form, the character it stands for
 *   (扌手). Strokes that belong to no named part have an empty label. The counts
 *   add up to the character's stroke count, so they also say which strokes are
 *   whose.
 * - `like`: the characters nearest to it, best first.
 *
 * Nearness is the drawing first and the parts second. The drawing is every
 * stroke painted with a soft brush on a small grid and compared cell by cell,
 * which is what finds 未 and 末 or 土 and 士, where the parts say nothing. The
 * parts add the pairs that share a whole component (待, 持, 特), a rare one
 * counting for more than 口.
 *
 * KanjiVG is CC BY-SA 3.0 and so is the file written here.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { flattenPath } from './lib/kanjivg.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = resolve(ROOT, 'public/lookalikes');

const KEEP = 6;
/** Below this a pair is merely the nearest there is, not a look-alike. */
const FLOOR = 0.5;
const GRID = 20;
const CANVAS = 109;
/** Brush radius, in grid cells. Wide enough that a stroke drawn a little off still overlaps. */
const BRUSH = 1.1;

const wanted = new Set(
  readFileSync(resolve(ROOT, 'data/Kanji.csv'), 'utf8')
    .split(/\r?\n/)
    .slice(1)
    .map((row) => row.split(',')[0])
    .filter(Boolean),
);
const xml = gunzipSync(readFileSync(resolve(ROOT, 'data/kanjivg.xml.gz'))).toString('utf8');

/** One kanji block as a tree of groups and strokes. */
function parse(block) {
  const root = { element: '', original: '', children: [] };
  const stack = [root];
  const strokes = [];
  for (const [tag] of block.matchAll(/<g [^>]*>|<\/g>|<path [^>]*>/g)) {
    if (tag === '</g>') {
      stack.pop();
      if (stack.length === 0) break;
    } else if (tag.startsWith('<g')) {
      const attribute = (name) => new RegExp(`kvg:${name}="([^"]*)"`).exec(tag)?.[1] ?? '';
      const node = { element: attribute('element'), original: attribute('original'), children: [] };
      stack.at(-1).children.push(node);
      stack.push(node);
    } else {
      stack.at(-1).children.push({ stroke: strokes.length });
      strokes.push(flattenPath(/ d="([^"]+)"/.exec(tag)[1]));
    }
  }
  return { root, strokes };
}

const single = (text) => [...text].length === 1;
const count = (node) =>
  node.stroke !== undefined ? 1 : node.children.reduce((n, child) => n + count(child), 0);

/** The first level at which the character comes apart into something named. */
function partsOf(node) {
  const out = [];
  const push = (label, n) => {
    const last = out.at(-1);
    if (last && last[0] === label && label === '') last[1] += n;
    else out.push([label, n]);
  };
  const walk = (children) => {
    for (const child of children) {
      if (child.stroke !== undefined) push('', 1);
      else if (single(child.element)) {
        push(child.element + (single(child.original) ? child.original : ''), count(child));
      } else walk(child.children);
    }
  };
  walk(node.children);
  return out;
}

/** Every named element at any depth, itself included, with the strokes it holds. */
function elementsOf(node, into = new Map()) {
  for (const child of node.children) {
    if (child.stroke !== undefined) continue;
    if (single(child.element)) {
      into.set(child.element, Math.max(into.get(child.element) ?? 0, count(child)));
    }
    elementsOf(child, into);
  }
  return into;
}

/** The character painted on a GRID x GRID sheet, as a unit vector. */
function paint(strokes) {
  const cells = new Float64Array(GRID * GRID);
  const scale = GRID / CANVAS;
  for (const stroke of strokes) {
    for (const [px, py] of stroke) {
      const [x, y] = [px * scale - 0.5, py * scale - 0.5];
      for (let cy = Math.max(0, Math.floor(y - 2)); cy <= Math.min(GRID - 1, y + 3); cy += 1) {
        for (let cx = Math.max(0, Math.floor(x - 2)); cx <= Math.min(GRID - 1, x + 3); cx += 1) {
          const ink = Math.exp(-((cx - x) ** 2 + (cy - y) ** 2) / (2 * BRUSH * BRUSH));
          const at = cy * GRID + cx;
          // The strongest pass, not the sum: a slow stroke is not a darker one.
          if (ink > cells[at]) cells[at] = ink;
        }
      }
    }
  }
  // Centred, so two dense characters are not alike merely for being dense.
  const mean = cells.reduce((a, b) => a + b, 0) / cells.length;
  let norm = 0;
  for (let i = 0; i < cells.length; i += 1) {
    cells[i] -= mean;
    norm += cells[i] ** 2;
  }
  norm = Math.sqrt(norm);
  return cells.map((v) => v / norm);
}

const glyphs = [];
for (const block of xml.split('<kanji id="kvg:kanji_').slice(1)) {
  const code = block.slice(0, block.indexOf('"'));
  if (!/^[0-9a-f]+$/i.test(code)) continue;
  const character = String.fromCodePoint(Number.parseInt(code, 16));
  if (!wanted.has(character)) continue;
  const { root, strokes } = parse(block);
  const top = root.children[0];
  const elements = elementsOf(top);
  elements.set(character, strokes.length);
  glyphs.push({ character, parts: partsOf(top), elements, n: strokes.length, ink: paint(strokes) });
}
glyphs.sort((a, b) => a.character.codePointAt(0) - b.character.codePointAt(0));

const uses = new Map();
for (const { elements } of glyphs) {
  for (const element of elements.keys()) uses.set(element, (uses.get(element) ?? 0) + 1);
}
const weight = (element, strokes) =>
  (Math.log(glyphs.length / uses.get(element)) / Math.log(glyphs.length)) * strokes;

/** Shared parts, by the strokes in them and how rare they are, 0 to 1. */
function shared(a, b) {
  let both = 0;
  let either = 0;
  for (const [element, n] of a.elements) {
    const other = b.elements.get(element);
    if (other === undefined) either += weight(element, n);
    else {
      both += weight(element, Math.min(n, other));
      either += weight(element, Math.max(n, other));
    }
  }
  for (const [element, n] of b.elements) if (!a.elements.has(element)) either += weight(element, n);
  return either > 0 ? both / either : 0;
}

const nearest = glyphs.map(() => []);
for (let i = 0; i < glyphs.length; i += 1) {
  const a = glyphs[i];
  for (let j = i + 1; j < glyphs.length; j += 1) {
    const b = glyphs[j];
    let ink = 0;
    for (let k = 0; k < a.ink.length; k += 1) ink += a.ink[k] * b.ink[k];
    const strokes = 1 - Math.abs(a.n - b.n) / Math.max(a.n, b.n);
    const score = 0.65 * Math.max(0, ink) + 0.25 * shared(a, b) + 0.1 * strokes;
    if (score < FLOOR) continue;
    nearest[i].push([score, b.character]);
    nearest[j].push([score, a.character]);
  }
}

const parts = {};
const like = {};
glyphs.forEach((glyph, i) => {
  parts[glyph.character] = glyph.parts;
  const best = nearest[i].sort((a, b) => b[0] - a[0]).slice(0, KEEP);
  if (best.length > 0) like[glyph.character] = best.map(([, character]) => character).join('');
  if (process.env.SHOW?.includes(glyph.character)) {
    console.log(glyph.character, JSON.stringify(glyph.parts), best.map(([s, c]) => `${c} ${s.toFixed(2)}`).join('  '));
  }
});

mkdirSync(OUT_DIR, { recursive: true });
const body = `${JSON.stringify({
  source: 'KanjiVG (https://kanjivg.tagaini.net)',
  copyright: '(c) Ulrich Apel and contributors',
  licence: 'CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/)',
  note: 'Parts and nearest look-alikes, computed from the strokes and element names. See scripts/build-lookalikes.mjs.',
  parts,
  like,
})}\n`;
writeFileSync(resolve(OUT_DIR, 'kanji.json'), body);

console.log(`  kanji             ${glyphs.length} of ${wanted.size}`);
console.log(`  with a look-alike ${Object.keys(like).length}`);
console.log(`  size              ${(Buffer.byteLength(body) / 1024).toFixed(0)} kB`);
