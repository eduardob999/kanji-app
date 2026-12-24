import { flattenPath } from '../../scripts/lib/kanjivg.mjs';

/**
 * What a kanji is built from, which others look like it, and where two of them
 * differ.
 *
 * The lists are built ahead of time by `scripts/build-lookalikes.mjs`. The
 * comparison is made here, because it is wanted for any two characters and not
 * only the pairs on the lists: the character somebody actually wrote is the one
 * most worth comparing, and nobody can list those in advance.
 */

/** A part's label and how many strokes it has. Strokes run in writing order. */
export type Part = readonly [label: string, strokes: number];

export interface Lookalikes {
  parts: Record<string, Part[]>;
  /** Character to its nearest look-alikes, best first, as one string. */
  like: Record<string, string>;
}

export const NO_LOOKALIKES: Lookalikes = { parts: {}, like: {} };

let pending: Promise<Lookalikes> | null = null;

export function loadLookalikes(): Promise<Lookalikes> {
  pending ??= (async () => {
    const url = new URL('lookalikes/kanji.json', new URL(import.meta.env.BASE_URL, window.location.href));
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load the look-alikes (${response.status}).`);
    return (await response.json()) as Lookalikes;
  })().catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}

/** The named parts, each once: 衛 holds 行 in two pieces and is made of it once. */
export function namedParts(data: Lookalikes, character: string): { shown: string; meansAs: string }[] {
  const seen = new Set<string>();
  const out: { shown: string; meansAs: string }[] = [];
  for (const [label] of data.parts[character] ?? []) {
    const [shown, original] = [...label];
    if (!shown || seen.has(shown)) continue;
    seen.add(shown);
    // 扌 is 手 written small, and 手 is the one with a meaning in the deck.
    out.push({ shown, meansAs: original ?? shown });
  }
  return out;
}

export interface PartsCompared {
  onlyA: string[];
  onlyB: string[];
  both: string[];
}

export function compareParts(data: Lookalikes, a: string, b: string): PartsCompared {
  const left = namedParts(data, a).map((part) => part.shown);
  const right = namedParts(data, b).map((part) => part.shown);
  // One can be a part of the other whole: 寺 inside 待.
  if (right.includes(a)) return { onlyA: [], onlyB: right.filter((p) => p !== a), both: [a] };
  if (left.includes(b)) return { onlyA: left.filter((p) => p !== b), onlyB: [], both: [b] };
  return {
    onlyA: left.filter((p) => !right.includes(p)),
    onlyB: right.filter((p) => !left.includes(p)),
    both: left.filter((p) => right.includes(p)),
  };
}

/** How far a stroke's start, middle or end may move and still be the same stroke, of 109. */
const SAME_WITHIN = 11;

/** Which part each stroke belongs to; empty where it belongs to none. */
function strokeLabels(parts: readonly Part[] | undefined, count: number): string[] {
  const labels = (parts ?? []).flatMap(([label, n]) => Array<string>(n).fill(label));
  return labels.length === count ? labels : Array<string>(count).fill('');
}

function landmarks(d: string): [number, number][] {
  const points = flattenPath(d);
  return [points[0]!, points[Math.floor(points.length / 2)]!, points[points.length - 1]!];
}

function sameStroke(a: [number, number][], b: [number, number][]): boolean {
  return a.every(([x, y], i) => Math.hypot(x - b[i]![0], y - b[i]![1]) <= SAME_WITHIN);
}

export interface StrokeDifference {
  a: ReadonlySet<number>;
  b: ReadonlySet<number>;
}

/**
 * The strokes of each character that the other does not have.
 *
 * A part both are built from is the same wherever it sits, so its strokes are
 * settled first: 寺 is narrower in 待 than on its own and every stroke of it has
 * moved. The rest are paired up in writing order by where they are drawn, except
 * that once a part is shared, two different named parts are different throughout:
 * a stroke of 沓 that happens to fall where one of 甬 does is not in common.
 *
 * Null when nothing lines up, or everything does. Marking every stroke marks
 * none, and the two are then better shown plain.
 */
export function strokeDifference(
  data: Lookalikes,
  a: { character: string; strokes: readonly string[] },
  b: { character: string; strokes: readonly string[] },
): StrokeDifference | null {
  const labelsA = strokeLabels(data.parts[a.character], a.strokes.length);
  const labelsB = strokeLabels(data.parts[b.character], b.strokes.length);
  const wholeA = labelsB.some((label) => [...label][0] === a.character);
  const wholeB = labelsA.some((label) => [...label][0] === b.character);

  const restA = a.strokes.flatMap((_, i) =>
    wholeA || (labelsA[i] !== '' && labelsB.includes(labelsA[i]!)) || [...labelsA[i]!][0] === b.character ? [] : [i],
  );
  const restB = b.strokes.flatMap((_, i) =>
    wholeB || (labelsB[i] !== '' && labelsA.includes(labelsB[i]!)) || [...labelsB[i]!][0] === a.character ? [] : [i],
  );

  const partShared = restA.length < a.strokes.length || restB.length < b.strokes.length;
  const pairs = (i: number, j: number) =>
    (!partShared || labelsA[restA[i]!] === '' || labelsB[restB[j]!] === '') && sameStroke(pointsA[i]!, pointsB[j]!);

  // Longest common run in order, over the strokes no shared part explains.
  const pointsA = restA.map((i) => landmarks(a.strokes[i]!));
  const pointsB = restB.map((i) => landmarks(b.strokes[i]!));
  const best = Array.from({ length: restA.length + 1 }, () => Array<number>(restB.length + 1).fill(0));
  for (let i = restA.length - 1; i >= 0; i -= 1) {
    for (let j = restB.length - 1; j >= 0; j -= 1) {
      best[i]![j] = Math.max(
        best[i + 1]![j]!,
        best[i]![j + 1]!,
        pairs(i, j) ? 1 + best[i + 1]![j + 1]! : 0,
      );
    }
  }
  const onlyA = new Set(restA);
  const onlyB = new Set(restB);
  for (let i = 0, j = 0; i < restA.length && j < restB.length; ) {
    if (pairs(i, j) && best[i]![j] === 1 + best[i + 1]![j + 1]!) {
      onlyA.delete(restA[i]!);
      onlyB.delete(restB[j]!);
      i += 1;
      j += 1;
    } else if (best[i + 1]![j]! >= best[i]![j + 1]!) i += 1;
    else j += 1;
  }

  const nothing = onlyA.size === 0 && onlyB.size === 0;
  const everything = onlyA.size === a.strokes.length && onlyB.size === b.strokes.length;
  return nothing || everything ? null : { a: onlyA, b: onlyB };
}

export interface MarkedText {
  text: string;
  /** Not in the other text. */
  differs: boolean;
}

/** Two words or readings, each cut into what they share and what they do not. */
export function markDifference(a: string, b: string): [MarkedText[], MarkedText[]] {
  const [left, right] = [[...a], [...b]];
  const best = Array.from({ length: left.length + 1 }, () => Array<number>(right.length + 1).fill(0));
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      best[i]![j] =
        left[i] === right[j] ? 1 + best[i + 1]![j + 1]! : Math.max(best[i + 1]![j]!, best[i]![j + 1]!);
    }
  }
  const out: [MarkedText[], MarkedText[]] = [[], []];
  const push = (side: MarkedText[], text: string, differs: boolean) => {
    const last = side.at(-1);
    if (last && last.differs === differs) last.text += text;
    else side.push({ text, differs });
  };
  let [i, j] = [0, 0];
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      push(out[0], left[i++]!, false);
      push(out[1], right[j++]!, false);
    } else if (j >= right.length || (i < left.length && best[i + 1]![j]! >= best[i]![j + 1]!)) {
      push(out[0], left[i++]!, true);
    } else push(out[1], right[j++]!, true);
  }
  return out;
}
