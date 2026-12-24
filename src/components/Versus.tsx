import type { ReactNode } from 'react';
import type { Confusion, ConfusionKind, Entry } from '../domain/confusions';
import { isKanjiItem, itemSurface, type StudyItem } from '../domain/items';
import {
  compareParts,
  markDifference,
  strokeDifference,
  type Lookalikes,
  type MarkedText,
} from '../domain/lookalikes';
import { CANVAS } from '../domain/strokeOrder';
import { useStrokes } from './StrokeOrder';
import './Sticking.css';

const WHY: Record<ConfusionKind, string> = {
  answered: 'You answered this',
  looks: 'Looks alike',
  reading: 'Sounds the same',
  meaning: 'Close in meaning',
};

const PLAIN: ReadonlySet<number> = new Set();

/** One character drawn from its strokes, the ones only it has set in the accent. */
function Glyph({ character, strokes, marked }: { character: string; strokes: readonly string[]; marked: ReadonlySet<number> }) {
  return (
    <svg className="versus__glyph" viewBox={`0 0 ${CANVAS} ${CANVAS}`} role="img" aria-label={character}>
      {strokes.map((d, i) => (
        <path key={i} d={d} className={`versus__stroke${marked.has(i) ? ' versus__stroke--differs' : ''}`} />
      ))}
    </svg>
  );
}

function Marked({ parts }: { parts: readonly MarkedText[] }) {
  return parts.map((part, i) =>
    part.differs ? (
      <mark key={i} className="versus__differs">
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

function Side({ face, reading, meaning, own }: { face: ReactNode; reading: ReactNode; meaning: string; own?: ReactNode }) {
  return (
    <div className="versus__side">
      <div className="versus__face" lang="ja">
        {face}
      </div>
      <p className="versus__reading" lang="ja">
        {reading}
      </p>
      <p className="versus__meaning">{meaning || 'no meaning recorded'}</p>
      {own}
    </div>
  );
}

/** Two items side by side, with what sets them apart marked on both. */
export function Versus({
  item,
  other,
  looks,
  kanji,
}: {
  item: StudyItem;
  other: Confusion;
  looks: Lookalikes;
  /** For naming the parts that differ. */
  kanji: ReadonlyMap<string, Entry>;
}) {
  return (
    <section className="versus" aria-label={`${itemSurface(item)} and ${itemSurface(other.item)}`}>
      <p className="versus__why">{WHY[other.kind]}</p>
      <div className="versus__pair">
        {isKanjiItem(item) && isKanjiItem(other.item) ? (
          <KanjiPair a={item} b={other.item} looks={looks} kanji={kanji} />
        ) : (
          <WordPair a={item} b={other.item} />
        )}
      </div>
    </section>
  );
}

type Kanji = Extract<StudyItem, { kanji: string }>;

function KanjiPair({ a, b, looks, kanji }: { a: Kanji; b: Kanji; looks: Lookalikes; kanji: ReadonlyMap<string, Entry> }) {
  const strokesA = useStrokes(a.kanji);
  const strokesB = useStrokes(b.kanji);
  const drawn = strokesA.kind === 'ready' && strokesB.kind === 'ready';
  const apart = drawn
    ? strokeDifference(
        looks,
        { character: a.kanji, strokes: strokesA.strokes },
        { character: b.kanji, strokes: strokesB.strokes },
      )
    : null;
  const parts = compareParts(looks, a.kanji, b.kanji);

  const own = (list: readonly string[]) =>
    // Without a part in common the lists say nothing the drawings do not.
    parts.both.length > 0 && list.length > 0 ? (
      <p className="versus__parts">
        Only here{' '}
        {list.map((part, i) => (
          <span key={part}>
            {i > 0 ? ', ' : ''}
            <span lang="ja">{part}</span> {partMeaning(part, kanji)}
          </span>
        ))}
      </p>
    ) : null;

  const side = (item: Kanji, strokes: typeof strokesA, marked: ReadonlySet<number>, only: readonly string[]) => (
    <Side
      // Drawn both or neither: a drawing beside a typeface differs in every stroke.
      face={drawn && strokes.kind === 'ready' ? <Glyph character={item.kanji} strokes={strokes.strokes} marked={marked} /> : item.kanji}
      reading={item.readings.slice(0, 4).join('・')}
      meaning={item.meaning}
      own={own(only)}
    />
  );
  return (
    <>
      {side(a, strokesA, apart?.a ?? PLAIN, parts.onlyA)}
      {side(b, strokesB, apart?.b ?? PLAIN, parts.onlyB)}
    </>
  );
}

/** The first sense a part has as a character of its own, or nothing. */
function partMeaning(part: string, kanji: ReadonlyMap<string, Entry>): string {
  return kanji.get(part)?.item.meaning.split(/[;,]/)[0]?.trim() ?? '';
}

function WordPair({ a, b }: { a: StudyItem; b: StudyItem }) {
  const reading = (item: StudyItem) => (isKanjiItem(item) ? item.readings.join('・') : item.reading);
  const [faceA, faceB] = markDifference(itemSurface(a), itemSurface(b));
  const [readA, readB] = markDifference(reading(a), reading(b));
  return (
    <>
      <Side face={<Marked parts={faceA} />} reading={<Marked parts={readA} />} meaning={a.meaning} />
      <Side face={<Marked parts={faceB} />} reading={<Marked parts={readB} />} meaning={b.meaning} />
    </>
  );
}
