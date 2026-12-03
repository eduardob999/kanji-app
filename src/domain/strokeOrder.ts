/**
 * Stroke-order figures: which file holds a character, and where each stroke
 * starts.
 *
 * The data is KanjiVG's SVG paths, built by `scripts/build-stroke-order.mjs`
 * into 64 shards keyed by `codepoint % 64`. That script and `shardOf` below
 * must agree; the test reads the built files through `shardOf` to prove they do.
 *
 * Pure: no fetch, no DOM. The component does the loading.
 */

export const SHARD_COUNT = 64;

/** KanjiVG draws on a 109x109 canvas. */
export const CANVAS = 109;

/** The shard file name for a character, e.g. `07.json`. */
export function shardOf(character: string): string {
  const cp = character.codePointAt(0) ?? 0;
  return `${String(cp % SHARD_COUNT).padStart(2, '0')}.json`;
}

export interface StrokeShard {
  source: string;
  licence: string;
  chars: Record<string, string[]>;
}

/** The strokes for one character, or null when the shard does not draw it. */
export function strokesIn(shard: StrokeShard, character: string): string[] | null {
  const strokes = shard.chars[character];
  return strokes && strokes.length > 0 ? strokes : null;
}

const NUMBER = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi;

/**
 * Where a stroke starts and which way it leaves.
 *
 * KanjiVG paths open with `M x,y` and then a `c` or `C` curve (verified for
 * the whole file by `scripts/lib/kanjivg.mjs`). The first control point that
 * is not on top of the start gives the direction the brush moves off.
 */
export function strokeStart(d: string): { x: number; y: number; dx: number; dy: number } {
  const head = /^\s*M\s*([^a-zA-Z]+)([a-zA-Z])?([^a-zA-Z]*)/.exec(d);
  if (!head) return { x: 0, y: 0, dx: 1, dy: 0 };

  const [x = 0, y = 0] = (head[1]?.match(NUMBER) ?? []).map(Number);
  const command = head[2] ?? '';
  const rest = (head[3]?.match(NUMBER) ?? []).map(Number);
  const relative = command === command.toLowerCase();

  // Up to three points of the first segment, taken in order until one moves.
  for (let i = 0; i + 1 < rest.length && i < 6; i += 2) {
    const px = relative ? x + (rest[i] ?? 0) : (rest[i] ?? x);
    const py = relative ? y + (rest[i + 1] ?? 0) : (rest[i + 1] ?? y);
    const length = Math.hypot(px - x, py - y);
    if (length > 0.5) return { x, y, dx: (px - x) / length, dy: (py - y) / length };
  }
  return { x, y, dx: 1, dy: 0 };
}

/**
 * Where to print a stroke's number: just behind its start, away from the
 * direction of travel, so the digit sits where the brush lands rather than on
 * the line it is about to draw. Kept inside the canvas.
 */
export function numberPosition(d: string, distance = 7): { x: number; y: number } {
  const { x, y, dx, dy } = strokeStart(d);
  const clamp = (v: number) => Math.min(CANVAS - 5, Math.max(5, v));
  return { x: clamp(x - dx * distance), y: clamp(y - dy * distance) };
}
