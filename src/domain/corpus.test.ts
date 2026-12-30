import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isAnyReadingCorrect, isReadingCorrect, isWritingCorrect } from './answerCheck';
import { isKanjiItem, type StudyItem, type VocabItem } from './items';
import { SAME_WORD, USUAL_SPELLING } from './spellings';
import { buildChoices } from './distractors';
import { isWordCorrect, wrongScript } from './answerCheck';

/**
 * Invariants of the built decks, checked against the files that actually ship.
 *
 * These are properties the rest of the app quietly relies on and that nothing
 * else would notice breaking — they are decided by `npm run decks`, which is
 * run by hand, from CSVs edited by hand.
 */

const PUBLIC = resolve(dirname(fileURLToPath(import.meta.url)), '../../public');
const DECKS = resolve(PUBLIC, 'decks');

function load(prefix: string): StudyItem[] {
  return readdirSync(DECKS)
    .filter((file) => file.startsWith(prefix))
    .flatMap((file) => JSON.parse(readFileSync(resolve(DECKS, file), 'utf8')).items as StudyItem[]);
}

const kanji = load('kanji-');
const vocab = load('vocab-');
const all = [...kanji, ...vocab];

describe('the corpus', () => {
  it('gives every word a commonness tier, and is mostly common words', () => {
    const tiers = vocab.map((item) => ('tier' in item ? item.tier : undefined));
    expect(tiers.every((tier) => tier === 1 || tier === 2 || tier === 3 || tier === 4)).toBe(true);

    // The deck is meant to be the syllabus, not the dictionary. If this falls
    // below nine in ten, something has been added that is mostly obscure.
    const common = tiers.filter((tier) => tier === 1 || tier === 2).length;
    expect(common / tiers.length).toBeGreaterThan(0.9);
  });

  it('has a meaning for every item, and none a spreadsheet destroyed', () => {
    expect(all.filter((item) => !item.meaning || /#(NAME|REF|N\/A|VALUE)/.test(item.meaning)).map((item) => item.id)).toEqual([]);
  });

  it('holds none of the words data/archaic.csv excludes', () => {
    const listed = readFileSync(resolve(PUBLIC, '../data/archaic.csv'), 'utf8')
      .split('\n')
      .slice(1)
      .filter(Boolean)
      .map((line) => line.split(',').slice(0, 2).join('|'));

    expect(listed.length).toBeGreaterThan(0);
    const ids = new Set(vocab.map((item) => item.id));
    expect(listed.filter((id) => ids.has(id))).toEqual([]);
  });

  it('is the size everything else claims it is', () => {
    expect(kanji).toHaveLength(2_211);
    // 7,218 carried over in Vocab.csv less 31 judged out, plus 339 in Vocab-extra.csv.
    expect(vocab).toHaveLength(7_526);
  });

  it('gives every item an id nothing else shares', () => {
    // Ids key the review state. A collision would merge two words into one
    // memory and there would be no symptom beyond a schedule that felt wrong.
    expect(new Set(all.map((item) => item.id)).size).toBe(all.length);
  });

  it('keeps words apart when they are written the same', () => {
    /*
     * The measure this corpus was built with, and worth guarding because it is
     * invisible when it works and silent when it breaks.
     *
     * 弾く is はじく and it is ひく — two words, two meanings, two things to
     * learn. Keyed on the surface alone they would share one schedule, and
     * answering one would mark the other as known. The reading is part of the
     * id for exactly that reason.
     */
    const byWord = new Map<string, StudyItem[]>();
    for (const item of vocab) {
      const word = (item as unknown as { word: string }).word;
      byWord.set(word, [...(byWord.get(word) ?? []), item]);
    }

    const shared = [...byWord.values()].filter((group) => group.length > 1);
    expect(shared.length).toBeGreaterThan(200);

    for (const group of shared) {
      expect(new Set(group.map((item) => item.id)).size).toBe(group.length);
      for (const item of group) {
        expect(item.id).toContain((item as unknown as { reading: string }).reading);
      }
    }
  });

  it('uses ids Firestore can store as map keys', () => {
    // Review state is a map keyed by item id inside a bucket document. An id
    // with a slash, a leading double underscore or a control character would be
    // rejected by the server — after the write had already been applied to the
    // local cache and looked like it worked.
    const control = /[\u0000-\u001f\u007f]/;

    for (const item of all) {
      expect(item.id.length).toBeGreaterThan(0);
      expect(Buffer.byteLength(item.id, 'utf8')).toBeLessThan(1_500);
      expect(item.id).not.toContain('/');
      expect(item.id.startsWith('__')).toBe(false);
      expect(control.test(item.id)).toBe(false);
    }
  });

  it('gives almost every item a place in the introduction queue', () => {
    // `rank` is what orders new material by how often it actually appears.
    // Missing ranks fall back to CSV order, which is arbitrary.
    const ranked = all.filter((item) => typeof item.rank === 'number');
    expect(ranked.length / all.length).toBeGreaterThan(0.99);
  });

  it('gives every kanji a reading, and every word one too', () => {
    for (const item of kanji) {
      expect(isKanjiItem(item)).toBe(true);
      if (isKanjiItem(item)) expect(item.readings.length).toBeGreaterThan(0);
    }
    for (const item of vocab) {
      expect((item as unknown as { reading: string }).reading.length).toBeGreaterThan(0);
    }
  });
});

describe('marking, against every answer that ships', () => {
  /*
   * The most damaging thing this app could do is mark a right answer wrong.
   * It is also exhaustively checkable — there are 9,445 answers and they are
   * in the repository — so it is checked exhaustively rather than sampled.
   *
   * The decks are rebuilt by hand from CSVs edited by hand, so this guards the
   * data as much as the code.
   */
  it('accepts every reading and every written form it ships', () => {
    const rejected: string[] = [];

    for (const item of vocab) {
      const word = (item as unknown as { word: string }).word;
      const reading = (item as unknown as { reading: string }).reading;
      if (!isReadingCorrect(reading, reading)) rejected.push(`reading ${word} / ${reading}`);
      if (!isWritingCorrect(word, word)) rejected.push(`writing ${word}`);
    }

    for (const item of kanji) {
      if (!isKanjiItem(item)) continue;
      if (!isWritingCorrect(item.kanji, item.kanji)) rejected.push(`kanji ${item.kanji}`);
      for (const reading of item.readings) {
        if (!isAnyReadingCorrect(reading, item.readings)) {
          rejected.push(`${item.kanji} / ${reading}`);
        }
      }
    }

    expect(rejected).toEqual([]);
  });

  it('does not accept a fragment of the answer', () => {
    // The plausible over-acceptance, since the reading field is split on
    // separators before comparison: half of まいげつ must not pass as まいげつ.
    const accepted: string[] = [];

    for (const item of vocab) {
      const reading = (item as unknown as { reading: string }).reading;
      if (reading.length < 3) continue;

      const half = reading.slice(0, Math.floor(reading.length / 2));
      if (isReadingCorrect(half, reading)) accepted.push(`${reading} accepted ${half}`);
      if (isReadingCorrect(reading.slice(0, 1), reading)) accepted.push(`${reading} accepted a letter`);
      if (isReadingCorrect('', reading)) accepted.push(`${reading} accepted nothing`);
    }

    expect(accepted).toEqual([]);
  });
});

describe('the example sentences', () => {
  const packs = readdirSync(resolve(PUBLIC, 'sentences')).map((file) => ({
    file,
    data: JSON.parse(readFileSync(resolve(PUBLIC, 'sentences', file), 'utf8')) as {
      sentences: Record<string, { id: number; text: string }[]>;
    },
  }));

  const byId = new Map(vocab.map((item) => [item.id, item as unknown as { word: string; reading: string }]));

  it('files every sentence under an item that exists', () => {
    // A pack built against a different deck than the one shipped is invisible
    // otherwise: the questions simply stop having examples.
    const orphans: string[] = [];
    for (const pack of packs) {
      for (const id of Object.keys(pack.data.sentences)) {
        if (!byId.has(id)) orphans.push(`${pack.file}: ${id}`);
      }
    }
    expect(orphans).toEqual([]);
  });

  it('only files a sentence under a word it contains', () => {
    const missing: string[] = [];
    for (const pack of packs) {
      for (const [id, list] of Object.entries(pack.data.sentences)) {
        const item = byId.get(id);
        if (!item) continue;
        for (const sentence of list) {
          if (!sentence.text.includes(item.word)) missing.push(`${id}: ${sentence.text}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('never asks for 代 read しろ with a sentence about バス代', () => {
    /*
     * The question he photographed: 「バス［しろ］はいくら？」. The blank is the
     * 代 of バス代, which is read だい, and the prompt was asking for しろ.
     *
     * Whether a sentence uses a word with a given reading is a morphological
     * question, and `npm run sentences:check` answers it for all 16,656 pairs
     * with kuromoji. This is the one case that has to stay answered even if
     * that script is never run again, so it is checked here on the data itself.
     */
    const shiro = packs.flatMap((pack) => pack.data.sentences['代|しろ'] ?? []);
    expect(shiro.filter((sentence) => sentence.text.includes('バス代'))).toEqual([]);
  });

  it('keeps the Tatoeba id of every sentence, which the licence requires', () => {
    const anonymous: string[] = [];
    for (const pack of packs) {
      for (const [id, list] of Object.entries(pack.data.sentences)) {
        for (const sentence of list) {
          if (!Number.isInteger(sentence.id)) anonymous.push(id);
        }
      }
    }
    expect(anonymous).toEqual([]);
  });
});

describe('questions that could not be answered', () => {
  /*
   * Listening and fill-in ask for the *written* form. What tells you which
   * written form is wanted is the meaning on screen and the sentence around it
   * — the reading alone cannot, because 1,638 entries in this corpus share
   * their reading with another.
   *
   * So an item with no meaning, no example sentence and a homophone is a
   * question with no answer: the learner hears しょう, sees "no meaning
   * recorded", and has eight candidates and no way to choose.
   *
   * There are none today — seven of the eight items missing a meaning have
   * sentences, and the eighth has no homophone. This exists so that a deck
   * rebuilt from an edited CSV cannot quietly introduce one.
   */
  // Keyed by item id — surface and reading — since the packs were rebuilt to
  // verify each sentence against one reading of one word.
  const sentences: Record<string, { id: number; text: string }[]> = {};
  for (const file of readdirSync(resolve(PUBLIC, 'sentences'))) {
    Object.assign(
      sentences,
      JSON.parse(readFileSync(resolve(PUBLIC, 'sentences', file), 'utf8')).sentences,
    );
  }

  it('never asks for a written form with nothing to identify it by', () => {
    const byReading = new Map<string, number>();
    for (const item of vocab) {
      const reading = (item as unknown as { reading: string }).reading;
      byReading.set(reading, (byReading.get(reading) ?? 0) + 1);
    }

    const unanswerable = vocab.filter((item) => {
      const { reading, meaning } = item as unknown as {
        reading: string;
        meaning: string;
      };
      const hasMeaning = Boolean(meaning && meaning.trim());
      const hasSentence = (sentences[item.id]?.length ?? 0) > 0;
      const shared = (byReading.get(reading) ?? 0) > 1;

      return !hasMeaning && !hasSentence && shared;
    });

    expect(unanswerable.map((item) => (item as unknown as { word: string }).word)).toEqual([]);
  });

  it('gives every kanji a meaning, since that is the whole prompt', () => {
    // A kanji-writing question is readings plus meaning. Without the meaning it
    // is readings alone, and readings are shared far more widely than words.
    const blank = kanji.filter((item) => {
      const meaning = (item as unknown as { meaning: string }).meaning;
      return !meaning || !meaning.trim();
    });
    expect(blank).toEqual([]);
  });
});

describe('words listed in two spellings', () => {
  const words = vocab as VocabItem[];
  const byId = new Map(words.map((item) => [item.id, item]));
  const rows = [...SAME_WORD, ...USUAL_SPELLING];
  const kanjiOf = (word: string) => word.replace(/[\u3041-\u3096]/g, '');

  it('names two entries of the lists with the same reading and kanji, each once', () => {
    for (const [reading, a, b] of rows) {
      expect(byId.has(`${a}|${reading}`), `${a} ${reading}`).toBe(true);
      expect(byId.has(`${b}|${reading}`), `${b} ${reading}`).toBe(true);
      expect(kanjiOf(a)).toBe(kanjiOf(b));
    }
    const ids = rows.flatMap(([reading, a, b]) => [`${a}|${reading}`, `${b}|${reading}`]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('accepts exactly the listed pairs, over every pair of words with one reading', () => {
    const listed = new Set([
      ...SAME_WORD.flatMap(([r, a, b]) => [`${r}:${a}>${b}`, `${r}:${b}>${a}`]),
      ...USUAL_SPELLING.map(([r, odd, usual]) => `${r}:${odd}>${usual}`),
    ]);
    const byReading = new Map<string, VocabItem[]>();
    for (const item of words) byReading.set(item.reading, [...(byReading.get(item.reading) ?? []), item]);

    const accepted = new Set<string>();
    for (const [reading, group] of byReading) {
      for (const asked of group) {
        for (const typed of group) {
          if (typed.word === asked.word) continue;
          if (isWordCorrect(typed.word, asked.word, reading)) accepted.add(`${reading}:${asked.word}>${typed.word}`);
        }
      }
    }
    expect(accepted).toEqual(listed);
  });

  it('never offers the other spelling as a wrong option', () => {
    for (const [reading, a, b] of rows) {
      expect(buildChoices(byId.get(`${a}|${reading}`)!, words, 'fill-in')).not.toContain(b);
    }
  });

  it('never holds back a right answer', () => {
    expect(words.filter((w) => wrongScript(w.word, w.word) ?? wrongScript(w.reading, w.reading)).map((w) => w.id)).toEqual([]);
    expect(kanji.filter((k) => isKanjiItem(k) && wrongScript(k.kanji, k.kanji)).map((k) => k.id)).toEqual([]);
  });
});
