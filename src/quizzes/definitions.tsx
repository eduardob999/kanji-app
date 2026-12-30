import { useEffect, useState, type ReactNode } from 'react';
import { isAnyReadingCorrect, isReadingCorrect, isWordCorrect, isWritingCorrect } from '../domain/answerCheck';
import { examplesFor, type ExampleIndex } from '../domain/examples';
import type { KanjiItem, StudyItem, VocabItem } from '../domain/items';
import type { QuizMode } from '../domain/modes';
import { blankOut, chooseSentence, markWord, pickExamples, type Sentence } from '../domain/sentences';
import { otherSpelling } from '../domain/spellings';
import type { PlannedQuestion } from '../domain/sessionPlanner';
import { announcedSequence, speakSequence, stopSpeaking } from '../audio/speech';
import { StrokeOrder, preloadStrokeOrder } from '../components/StrokeOrder';

/**
 * What each of the four question types looks like, in one place.
 *
 * Previously each of these lived inside its own panel, which was fine while
 * every screen asked one kind of question. The practice screen asks all four in
 * a single sitting, and a second copy of "what a fill-in prompt looks like" is a
 * second copy that drifts.
 *
 * So a definition is just data plus two renderers, and the panels become thin.
 * `QuizFrame` picks the definition from `question.quiz`, which the planner has
 * already put there.
 */

export interface PromptHelpers {
  /**
   * The prompt gave something away — a replay, a revealed hint. Caps the grade
   * at `hard`, because an answer you had to be told is not recall whatever the
   * clock says.
   */
  markHelped: () => void;
}

export interface QuizDefinition {
  placeholder: string;
  /** Marks the answer. */
  check: (input: string, item: StudyItem) => boolean;
  /** What the answer was, shown on a miss. */
  answerOf: (item: StudyItem) => string;
  renderPrompt: (question: PlannedQuestion, helpers: PromptHelpers) => ReactNode;
  /**
   * What is shown once the question is answered, right or wrong. The question
   * is passed so a reveal can show the sentence that was *asked*, which depends
   * on the item's review state as planned and not as it is a moment later.
   */
  renderReveal: (item: StudyItem, question: PlannedQuestion) => ReactNode;
  /**
   * Other words using the same kanji, shown on a miss only. Kanji writing and
   * vocab reading have one; the fill-in and listening reveals do not.
   */
  renderExamples?: (item: StudyItem) => ReactNode;
  /**
   * Starts fetching whatever the reveal will need that is not loaded yet.
   * Called while the question is still being answered, so the reveal does not
   * wait on the network. Kanji writing is the one that has something to fetch.
   */
  preload?: (item: StudyItem) => void;
}

/**
 * What the definitions need from the screen around them.
 *
 * Sentences and the speech voice are loaded by the panel — asynchronously, and
 * once for the whole session — while a prompt renders synchronously and many
 * times. So they arrive here rather than being fetched per question.
 */
export interface QuizContext {
  /** Word surface to its example sentences. Empty until the packs load. */
  sentences: Map<string, Sentence[]>;
  /** Null when the device has no Japanese voice; listening is hidden then. */
  voice: SpeechSynthesisVoice | null;
  /** Kanji to the vocabulary that uses it. Empty until the vocab decks load. */
  examples: ExampleIndex;
}

const asVocab = (item: StudyItem): VocabItem => item as VocabItem;
const asKanji = (item: StudyItem): KanjiItem => item as KanjiItem;

function VocabReveal({ item }: { item: VocabItem }) {
  const other = otherSpelling(item.word, item.reading);
  return (
    <dl className="datalist">
      <div className="datalist__row">
        <dt>Word</dt>
        <dd className="datalist__surface" lang="ja">
          {item.word}
        </dd>
      </div>
      {other ? (
        <div className="datalist__row">
          <dt>Also written</dt>
          <dd lang="ja">{other}</dd>
        </div>
      ) : null}
      <div className="datalist__row">
        <dt>Reading</dt>
        <dd lang="ja">{item.reading}</dd>
      </div>
      <div className="datalist__row">
        <dt>Meaning</dt>
        <dd>{item.meaning || '—'}</dd>
      </div>
    </dl>
  );
}

/**
 * A few words that share this surface's kanji, or nothing when there are none.
 *
 * Read from the index at render time rather than captured, for the same reason
 * the sentences are: the index is filled after the definitions are made.
 */
export function ExampleWords({ index, surface }: { index: ExampleIndex; surface: string }) {
  const words = examplesFor(index, surface);
  if (words.length === 0) return null;

  return (
    <div className="examples">
      <p className="examples__title">Also written with {surface.length === 1 ? 'it' : 'these'}</p>
      <ul className="examples__list">
        {words.map((example) => (
          <li key={example.word} className="examples__row">
            <span className="examples__word" lang="ja">
              {example.word}
            </span>
            <span className="examples__reading" lang="ja">
              {example.reading}
            </span>
            <span className="examples__meaning">{example.meaning}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Example sentences for a word, shown after every answer to a word question.
 *
 * Not only after a miss: a word met in a sentence is a word met in use, and that
 * is as much worth seeing when the answer was right, perhaps more, since the
 * reveal after a hit is otherwise the same three lines the prompt just showed.
 * The sentence that was asked comes first, with the gap filled in.
 *
 * The packs hold Japanese only, so there is no translation to show; the word is
 * marked, and each sentence links to its Tatoeba page, which is both the
 * attribution CC-BY requires and the way to a translation.
 */
export function SentenceExamples({
  item,
  asked,
  sentences,
}: {
  item: VocabItem;
  asked: Sentence | null;
  sentences: readonly Sentence[];
}) {
  const shown = pickExamples(sentences, item.word, asked);
  if (shown.length === 0) return null;

  return (
    <div className="examples">
      <p className="examples__title">Used in a sentence</p>
      <ul className="examples__list">
        {shown.map((sentence) => (
          <li key={sentence.id} className="examples__sentence">
            <span lang="ja">
              {markWord(sentence.text, item.word).map((part, at) =>
                part.hit ? (
                  <mark key={at} className="examples__hit">
                    {part.text}
                  </mark>
                ) : (
                  part.text
                ),
              )}
            </span>
            <a
              className="examples__source"
              href={`https://tatoeba.org/en/sentences/show/${sentence.id}`}
              rel="noreferrer"
            >
              Tatoeba
            </a>
          </li>
        ))}
      </ul>
      <p className="examples__licence">Sentences CC-BY 2.0 FR.</p>
    </div>
  );
}

export function quizDefinitions(context: QuizContext): Record<QuizMode, QuizDefinition> {
  const sentenceFor = (item: VocabItem, reps: number): Sentence | null =>
    chooseSentence(context.sentences.get(item.id) ?? [], reps, item.word);

  /**
   * The reveal for a word question: the word, then where it is used.
   *
   * `asked` is the sentence the prompt showed, so only the modes that put one in
   * the prompt pass it; for the others the shortest sentences stand in.
   */
  const wordReveal = (item: StudyItem, question: PlannedQuestion, askedInPrompt: boolean) => {
    const vocab = asVocab(item);
    const available = context.sentences.get(vocab.id) ?? [];
    const asked = askedInPrompt ? sentenceFor(vocab, question.state?.totalReps ?? 0) : null;

    return (
      <>
        <VocabReveal item={vocab} />
        <SentenceExamples item={vocab} asked={asked} sentences={available} />
      </>
    );
  };

  return {
    'vocab-reading': {
      placeholder: 'Reading in kana',
      check: (input, item) => {
        const vocab = asVocab(item);
        // A prompt the source data leaves ambiguous accepts either reading.
        return vocab.accepts
          ? isAnyReadingCorrect(input, vocab.accepts)
          : isReadingCorrect(input, vocab.reading);
      },
      answerOf: (item) => asVocab(item).accepts?.join(' / ') ?? asVocab(item).reading,
      renderPrompt: ({ item }) => (
        <>
          <p className="quiz__surface" lang="ja">
            {asVocab(item).word}
          </p>
          <p className="quiz__gloss">{asVocab(item).meaning || 'no meaning recorded'}</p>
        </>
      ),
      renderReveal: (item, question) => wordReveal(item, question, false),
      renderExamples: (item) => <ExampleWords index={context.examples} surface={asVocab(item).word} />,
    },

    'kanji-writing': {
      placeholder: 'The character',
      check: (input, item) => isWritingCorrect(input, asKanji(item).kanji),
      answerOf: (item) => asKanji(item).kanji,
      preload: (item) => preloadStrokeOrder(asKanji(item).kanji),
      renderPrompt: ({ item }) => (
        <>
          <p className="quiz__readings" lang="ja">
            {asKanji(item).readings.join('・')}
          </p>
          <p className="quiz__gloss">{asKanji(item).meaning || 'no meaning recorded'}</p>
        </>
      ),
      renderReveal: (item) => (
        <>
          <StrokeOrder character={asKanji(item).kanji} />
          {/* No Character row: the figure above is the character, drawn. */}
          <dl className="datalist">
            <div className="datalist__row">
              <dt>Readings</dt>
              <dd lang="ja">{asKanji(item).readings.join('・')}</dd>
            </div>
            <div className="datalist__row">
              <dt>Meaning</dt>
              <dd>{asKanji(item).meaning || '—'}</dd>
            </div>
          </dl>
        </>
      ),
      renderExamples: (item) => <ExampleWords index={context.examples} surface={asKanji(item).kanji} />,
    },

    'fill-in': {
      placeholder: 'Kanji, with any okurigana',
      check: (input, item) => isWordCorrect(input, asVocab(item).word, asVocab(item).reading),
      answerOf: (item) => asVocab(item).word,
      renderPrompt: ({ item, state }) => {
        const vocab = asVocab(item);
        const sentence = sentenceFor(vocab, state?.totalReps ?? 0);

        if (!sentence) {
          return (
            <>
              <p className="quiz__readings" lang="ja">
                {vocab.reading}
              </p>
              <p className="quiz__gloss">{vocab.meaning || 'no meaning recorded'}</p>
              <p className="quiz__note">No example sentence for this word.</p>
            </>
          );
        }

        return (
          <>
            <p className="quiz__sentence" lang="ja">
              {blankOut(sentence.text, vocab.word, vocab.reading)}
            </p>
            <p className="quiz__gloss">{vocab.meaning || 'no meaning recorded'}</p>
          </>
        );
      },
      renderReveal: (item, question) => wordReveal(item, question, true),
    },

    audio: {
      placeholder: 'Kanji, with any okurigana',
      check: (input, item) => isWordCorrect(input, asVocab(item).word, asVocab(item).reading),
      answerOf: (item) => asVocab(item).word,
      renderPrompt: ({ item, state }, helpers) => {
        const vocab = asVocab(item);
        return (
          <AudioPrompt
            item={vocab}
            sentence={sentenceFor(vocab, state?.totalReps ?? 0)}
            voice={context.voice}
            helpers={helpers}
          />
        );
      },
      renderReveal: (item, question) => wordReveal(item, question, true),
    },
  };
}

interface AudioPromptProps {
  item: VocabItem;
  sentence: Sentence | null;
  voice: SpeechSynthesisVoice | null;
  helpers: PromptHelpers;
}

/**
 * The listening prompt.
 *
 * Plays the word, then the example, then the word again — the framing
 * `audio_quiz.py` used and the port originally dropped. Without it a sentence
 * plays and there is no way to tell which of its words is being asked, which
 * makes it a question about the sentence rather than about the word.
 *
 * **It plays by itself when the question arrives**, because the sound *is* the
 * question. Making someone press Play to find out what they are being asked is
 * a tap between them and every single listening question, and the button is
 * still there for a second listen.
 *
 * Autoplay used to be ruled out here on the grounds that iOS Safari refuses to
 * speak outside a user gesture and gives no way to detect the refusal. The
 * first half is true and the second is not: a refused utterance never fires
 * `start`. So it is attempted, and what happens next follows what actually
 * came out of the speaker rather than what was asked for — see the count
 * below.
 */
function AudioPrompt({ item, sentence, voice, helpers }: AudioPromptProps) {
  /*
   * Times this question has been heard, which is not the same as times Play was
   * pressed.
   *
   * It is the count the grade reads: hearing the question is the question, and
   * hearing it a second time is a hint. So an autoplay that reached the speaker
   * counts, which makes the next tap a replay — and an autoplay a browser
   * declined counts for nothing, which leaves the first tap free, exactly as it
   * was before this played anything by itself.
   */
  const [plays, setPlays] = useState(0);
  const [speaking, setSpeaking] = useState(false);

  const phrases = announcedSequence(item.reading, sentence?.text ?? null);

  const play = () => {
    if (plays > 0) helpers.markHelped();
    setPlays((n) => n + 1);
    setSpeaking(true);
    void speakSequence(phrases, {
      ...(voice ? { voice } : {}),
    }).finally(() => setSpeaking(false));
  };

  /*
   * One automatic playing per question.
   *
   * Keyed on the item, because this component stays mounted from one listening
   * question to the next — React reuses it and only the props change, so an
   * effect that ran on mount would play the first question and then sit
   * silently through the rest of the round.
   *
   * The cleanup is what stops a sentence when the question changes underneath
   * it: `speakSequence` queues its three phrases, and without this the previous
   * word carries on being read over the new one.
   */
  useEffect(() => {
    let live = true;

    setPlays(0);
    setSpeaking(true);
    void speakSequence(phrases, {
      ...(voice ? { voice } : {}),
      onStart: () => {
        if (live) setPlays(1);
      },
    }).finally(() => {
      if (live) setSpeaking(false);
    });

    return () => {
      live = false;
      stopSpeaking();
    };
    // `phrases` is rebuilt every render and would restart the sound on each
    // one; the item and the voice are what actually change what is spoken.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, voice]);

  return (
    <>
      <button
        type="button"
        className="button button--primary button--block quiz__play"
        onClick={play}
        disabled={speaking}
      >
        {speaking ? 'Playing…' : plays === 0 ? 'Play' : 'Play again'}
      </button>

      <p className="quiz__gloss">{item.meaning || 'no meaning recorded'}</p>

      {plays > 1 ? (
        <p className="quiz__note">Replays count as a hint. This one is graded as a struggle.</p>
      ) : null}
      {!sentence ? (
        <p className="quiz__note">No example sentence; the word is announced alone.</p>
      ) : null}
    </>
  );
}
