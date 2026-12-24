import { toHiragana } from './answerCheck';
import { kanjiIn } from './examples';
import { isKanjiItem, itemSurface, type Deck, type KanjiItem, type Level, type StudyItem, type VocabItem } from './items';
import { namedParts, type Lookalikes } from './lookalikes';
import type { ReviewMode } from './modes';

/**
 * What an item gets mixed up with.
 *
 * First whatever was actually answered in its place, where that is known. Then
 * three guesses from the material itself: characters and words that look like it,
 * words that sound the same, and items with a sense in common. The kinds are
 * taken in turn rather than ranked against each other, because nothing here can
 * say whether 期限 is confused with 期間 more than with 締め切り, and one of each
 * is more use than four of a kind.
 *
 * Within a kind, items already met come first. A character nobody has shown him
 * is not the one he is mixing this up with.
 */

export type ConfusionKind = 'answered' | 'looks' | 'reading' | 'meaning';

export interface Entry {
  item: StudyItem;
  level: Level;
}

export interface Confusion extends Entry {
  kind: ConfusionKind;
}

export interface ConfusionIndex {
  looks: Lookalikes;
  kanji: ReadonlyMap<string, Entry>;
  words: ReadonlyMap<string, Entry[]>;
  /** Vocabulary by reading, in hiragana. */
  sounds: ReadonlyMap<string, Entry[]>;
  /** Kanji by reading, in hiragana, okurigana left off. */
  kanjiSounds: ReadonlyMap<string, Entry[]>;
  kanjiSenses: ReadonlyMap<string, Entry[]>;
  wordSenses: ReadonlyMap<string, Entry[]>;
}

/** A sense this many items share is a category, not a confusion. */
const COMMON_SENSE = 12;

/** How far down a kanji's look-alikes a whole word may still be taken for another. */
const WORD_LOOKS = 3;

/** "to warm (up)" and "warm" are one sense. */
export function sensesOf(meaning: string): string[] {
  const senses = meaning
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .split(/[;,/]/)
    .map((sense) => sense.trim().replace(/^(to be|to|a|an|the) /, '').replace(/\s+/g, ' ').trim())
    .filter((sense) => sense.length > 1);
  return [...new Set(senses)];
}

function kanjiSoundsOf(item: KanjiItem): string[] {
  return [...new Set(item.readings.map((r) => toHiragana(r.replace(/-/g, '').split('.')[0]!)).filter(Boolean))];
}

function add(map: Map<string, Entry[]>, key: string, entry: Entry): void {
  const list = map.get(key);
  if (list) list.push(entry);
  else map.set(key, [entry]);
}

export function buildConfusionIndex(
  kanjiDecks: readonly Deck<KanjiItem>[],
  vocabDecks: readonly Deck<VocabItem>[],
  looks: Lookalikes,
): ConfusionIndex {
  const kanji = new Map<string, Entry>();
  const words = new Map<string, Entry[]>();
  const sounds = new Map<string, Entry[]>();
  const kanjiSounds = new Map<string, Entry[]>();
  const kanjiSenses = new Map<string, Entry[]>();
  const wordSenses = new Map<string, Entry[]>();

  for (const deck of kanjiDecks) {
    for (const item of deck.items) {
      const entry = { item, level: deck.level };
      kanji.set(item.kanji, entry);
      for (const sound of kanjiSoundsOf(item)) add(kanjiSounds, sound, entry);
      for (const sense of sensesOf(item.meaning)) add(kanjiSenses, sense, entry);
    }
  }
  for (const deck of vocabDecks) {
    for (const item of deck.items) {
      const entry = { item, level: deck.level };
      add(words, item.word, entry);
      add(sounds, toHiragana(item.reading), entry);
      for (const sense of sensesOf(item.meaning)) add(wordSenses, sense, entry);
    }
  }
  return { looks, kanji, words, sounds, kanjiSounds, kanjiSenses, wordSenses };
}

type Scored = Map<string, { entry: Entry; score: number }>;

function raise(scored: Scored, entry: Entry, score: number): void {
  const current = scored.get(entry.item.id);
  if (!current || current.score < score) scored.set(entry.item.id, { entry, score });
}

/** Shared senses, a rare one counting for more and a one-sense item for more still. */
function bySense(item: StudyItem, senses: ReadonlyMap<string, Entry[]>): Scored {
  const mine = sensesOf(item.meaning);
  const scored: Scored = new Map();
  for (const sense of mine) {
    const sharing = senses.get(sense) ?? [];
    if (sharing.length > COMMON_SENSE) continue;
    for (const entry of sharing) {
      const theirs = sensesOf(entry.item.meaning).length;
      const before = scored.get(entry.item.id)?.score ?? 0;
      raise(scored, entry, before + 1 / Math.sqrt(mine.length * theirs) / sharing.length ** 0.25);
    }
  }
  return scored;
}

function looksLikeKanji(item: KanjiItem, index: ConfusionIndex): Scored {
  const scored: Scored = new Map();
  [...(index.looks.like[item.kanji] ?? '')].forEach((character, at) => {
    const entry = index.kanji.get(character);
    if (entry) raise(scored, entry, 1 - at / 10);
  });
  return scored;
}

/** The same reading and a part in common: 義, 議 and 儀 are all ギ. */
function soundsLikeKanji(item: KanjiItem, index: ConfusionIndex): Scored {
  const parts = new Set([item.kanji, ...namedParts(index.looks, item.kanji).map((p) => p.shown)]);
  const scored: Scored = new Map();
  for (const sound of kanjiSoundsOf(item)) {
    for (const entry of index.kanjiSounds.get(sound) ?? []) {
      const other = (entry.item as KanjiItem).kanji;
      const related = [other, ...namedParts(index.looks, other).map((p) => p.shown)].some((p) => parts.has(p));
      if (related) raise(scored, entry, (scored.get(entry.item.id)?.score ?? 0) + 1);
    }
  }
  return scored;
}

/**
 * Words one step away on paper: a look-alike kanji in one place (末/未), the
 * same kanji with another ending (生む/生える) or turned round (会社/社会), or all
 * but one kanji in common (期間/期限).
 */
function looksLikeWord(item: VocabItem, index: ConfusionIndex): Scored {
  const mine = kanjiIn(item.word);
  const scored: Scored = new Map();
  if (mine.length === 0) return scored;

  for (const [word, entries] of index.words) {
    if (word === item.word) {
      // One spelling, two readings: 弾く is はじく and ひく.
      for (const entry of entries) raise(scored, entry, 3.5);
      continue;
    }
    // 棚 and 植える share a shape and nothing else anyone would mix up.
    if (Math.abs(word.length - item.word.length) > 1) continue;
    const theirs = kanjiIn(word);
    if (theirs.length !== mine.length) continue;

    let score = 0;
    const apart = mine.flatMap((character, at) => (theirs[at] === character ? [] : [at]));
    if (apart.length === 0) score = 2.5;
    else if (apart.length === 1) {
      const [a, b] = [mine[apart[0]!]!, theirs[apart[0]!]!];
      const rank = (index.looks.like[a] ?? '').indexOf(b);
      if (rank >= 0 && rank < WORD_LOOKS) score = 3 - rank / 10;
      else if (mine.length > 1) score = 1.5;
    } else if (mine.length === 2 && mine[0] === theirs[1] && mine[1] === theirs[0]) score = 2;
    if (score === 0) continue;

    // A word of the same length is nearer than one with a longer tail of kana.
    score -= Math.abs(word.length - item.word.length) / 10;
    for (const entry of entries) raise(scored, entry, score);
  }
  return scored;
}

export interface ConfusionOptions {
  /** Wrong answers given to this item, newest first. */
  answered?: readonly string[];
  /** Whether he has met an item, in the skill being asked. */
  met?: (itemId: string) => boolean;
  limit?: number;
}

/** The entry a wrong answer names, if it names one worth comparing with. */
export function entryAnswered(
  item: StudyItem,
  mode: ReviewMode,
  given: string,
  index: ConfusionIndex,
): Entry | null {
  if (mode === 'kanji') return index.kanji.get(given) ?? null;
  if (mode === 'vocab-writing') return index.words.get(given)?.[0] ?? null;
  // A reading names every word that sounds so. Only one sharing a kanji with
  // the question says anything about why it was given.
  const mine = new Set(kanjiIn(itemSurface(item)));
  const heard = index.sounds.get(toHiragana(given)) ?? [];
  return heard.find((entry) => kanjiIn(itemSurface(entry.item)).some((k) => mine.has(k))) ?? null;
}

export function confusionsFor(
  item: StudyItem,
  mode: ReviewMode,
  index: ConfusionIndex,
  { answered = [], met = () => false, limit = 4 }: ConfusionOptions = {},
): Confusion[] {
  const order = (scored: Scored): Entry[] =>
    [...scored.values()]
      .filter(({ entry }) => entry.item.id !== item.id)
      .map(({ entry, score }) => ({ entry, score, known: met(entry.item.id) ? 1 : 0 }))
      .sort((a, b) => b.known - a.known || b.score - a.score || (a.entry.item.id < b.entry.item.id ? -1 : 1))
      .map(({ entry }) => entry);

  const looks: [ConfusionKind, Entry[]] = [
    'looks',
    order(isKanjiItem(item) ? looksLikeKanji(item, index) : looksLikeWord(item, index)),
  ];
  const meaning: [ConfusionKind, Entry[]] = [
    'meaning',
    order(bySense(item, isKanjiItem(item) ? index.kanjiSenses : index.wordSenses)),
  ];
  const reading: [ConfusionKind, Entry[]] = [
    'reading',
    isKanjiItem(item)
      ? order(soundsLikeKanji(item, index))
      : order(new Map((index.sounds.get(toHiragana(item.reading)) ?? []).map((entry) => [entry.item.id, { entry, score: 1 }]))),
  ];
  // Asked for the characters of a word that is heard, the homophone is the trap.
  const kinds = mode === 'vocab-writing' ? [reading, looks, meaning] : [looks, meaning, reading];

  const out: Confusion[] = [];
  const taken = new Set([item.id]);
  const take = (kind: ConfusionKind, entry: Entry) => {
    if (taken.has(entry.item.id) || out.length >= limit) return;
    taken.add(entry.item.id);
    out.push({ ...entry, kind });
  };

  for (const given of answered) {
    const entry = entryAnswered(item, mode, given, index);
    if (entry) take('answered', entry);
  }
  const deepest = Math.max(...kinds.map(([, entries]) => entries.length));
  for (let depth = 0; depth < deepest && out.length < limit; depth += 1) {
    for (const [kind, entries] of kinds) {
      const entry = entries[depth];
      if (entry) take(kind, entry);
    }
  }
  return out;
}
