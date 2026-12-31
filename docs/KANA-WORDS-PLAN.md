# Plan: words written only in kana

Written 2026-12-31. A plan, not built.

## What is excluded today

The decks hold no word without a kanji (checked: 0 of the 7,278 rows of `data/Vocab.csv`). The JLPT list they came
from has 1,196 more, all in kana: あっさり, ドラマ, ずっと. They stay out because two of the three memories do not
exist for them. Reading shows the word, which is the answer, and there is no kanji to write. What can be tested is
producing the word from its meaning and a sentence, the `vocab-writing` memory.

## Data source

- **Words, meanings and level:** the same JLPT list, credited in `LICENSES.md`. A meaning that is missing comes from
  JMdict's first sense (CC BY-SA 4.0, already credited). Before anything is committed, the list is counted again and its
  terms are read again.
- **Storage:** a new file, `data/Vocab-kana.csv`, read after `Vocab-extra.csv`. Removing the file removes the words.
- **Ids:** `word|reading`, both the same (`あっさり|あっさり`), so buckets, log and notes need no new shape.
- **Sentences:** added with `SENTENCES_ADDITIVE=1`, so no existing entry changes, and each one is read by eye.

## How an answer is graded

- **Question:** the blanked sentence with the English gloss. The answer is typed or drawn as today.
- **Right:** the word in hiragana or katakana (どらま for ドラマ), long vowel marks as written. A kanji spelling JMdict lists
  for the word (流石 for さすが) is right too, as sibling spellings are now.
- **Not graded:** letters in the wrong keyboard mode. The existing hint covers it.
- **A synonym that also fits the blank** (とても for ずいぶん) cannot be graded fairly from the gloss. The prompt shows the
  first kana and the length for every kana word. A word that is still ambiguous stays out.
- **Schedule:** one `vocab-writing` memory with unchanged FSRS settings. No reading memory is made, so the word is never
  a twin and never due twice.

## Smallest first release

1. N5 to N3 words in JMdict tier 1 that have a checked sentence, 60 at most.
2. Fill-in only. Listening would say the answer aloud and becomes dictation, so it waits.
3. The planner offers a kana word to `fill-in` and to nothing else. This is one rule in `sessionPlanner.ts`, tested.
4. New words enter through the ration, as all new words do. Progress counts them in their level.
5. `corpus.test.ts` gains one line: a kana-only word has a meaning and a sentence, or the build fails.

Most of the work is reading 60 sentences.

## Risks

- **The answer shown in the question.** Without a sentence, fill-in shows the reading, which here is the word. The corpus test
  above blocks it.
- **Wrong blanks.** A short kana word also appears inside others (もう in もうける). Blanking needs a word-boundary check for
  these words, and the check by eye.
- **An old version of the app** has no such word but finds its state in the bucket. It must ignore it, also in the counts it
  sends to Nexo. To be tested before release, since those counts read the stored items.
- **Progress bars drop** when a level gains words. Small at 60, visible at 1,196.
- **Value.** Many are loanwords he can guess. If the first 60 are nearly all right at first sight, stop there.
