import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { confusionsFor, entryAnswered, type ConfusionIndex } from '../domain/confusions';
import { loadAllDecks } from '../domain/decks';
import { buildExampleIndex, examplesFor, kanjiIn, type ExampleIndex } from '../domain/examples';
import { isKanjiItem, itemSurface, levelLabel, type KanjiItem, type StudyItem, type VocabItem } from '../domain/items';
import type { StickingPoint } from '../domain/leech';
import { markDifference, namedParts } from '../domain/lookalikes';
import { reviewModeLabel } from '../domain/modes';
import { itemHref } from '../domain/navigation';
import { loadSentencePack, type Sentence } from '../domain/sentences';
import type { ReviewLookup } from '../domain/sessionPlanner';
import { useItemNotes } from '../hooks/useItemNotes';
import { loadConfusions } from '../quizzes/confusionSource';
import { ExampleWords, SentenceExamples } from '../quizzes/definitions';
import { NOTE_LONGEST, saveItemNote } from '../storage/itemNotes';
import { wrongAnswers } from '../storage/wrongAnswers';
import { Versus } from './Versus';

interface Material {
  index: ConfusionIndex;
  examples: ExampleIndex;
}

/**
 * One sticking point, laid out for looking at rather than answering.
 *
 * What it gets mixed up with comes first, because an item missed eleven times is
 * rarely unknown. It is known as something else.
 */
export function StickingSheet({
  user,
  point,
  lookup,
  onClose,
}: {
  user: User;
  point: StickingPoint;
  lookup: ReviewLookup;
  onClose: () => void;
}) {
  const { item, level, mode, state } = point;
  const dialog = useRef<HTMLDialogElement>(null);
  const [material, setMaterial] = useState<Material | null>(null);
  const [failed, setFailed] = useState(false);
  const noteFor = useItemNotes(user);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let live = true;
    Promise.all([loadConfusions(), loadAllDecks<VocabItem>('vocab')]).then(
      ([index, decks]) => live && setMaterial({ index, examples: buildExampleIndex(decks) }),
      (error: unknown) => {
        console.error('[decks] Could not load the study sheet.', error);
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const answered = useMemo(() => wrongAnswers(user.uid, mode, item.id), [item.id, mode, user.uid]);

  return (
    <dialog
      ref={dialog}
      className="eco-sheet sticking"
      aria-label={itemSurface(item)}
      onClose={onClose}
      // The backdrop is the dialog itself; everything inside is in its body.
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
      <div className="sticking__body">
        <header className="sticking__head">
          <div className="sticking__title">
            <p className="sticking__surface" lang="ja">
              {itemSurface(item)}
            </p>
            <p className="sticking__reading" lang="ja">
              {isKanjiItem(item) ? item.readings.join('・') : item.reading}
            </p>
            <p className="sticking__meaning">{item.meaning || 'no meaning recorded'}</p>
          </div>
          <button type="button" className="button button--ghost button--small" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </header>
        <p className="card__hint sticking__record">
          {reviewModeLabel(mode)}, {levelLabel(level)}. Missed {state.lapses ?? 0} of {state.totalReps ?? 0}.
          {state.parked ? ' Parked, so it comes back with your new words.' : ''}
        </p>

        {failed ? (
          <p className="notice notice--error" role="alert">
            The word lists did not load. Close this and try again.
          </p>
        ) : !material ? (
          <p className="card__body">Opening…</p>
        ) : (
          <>
            <h2 className="card__subtitle">What it gets mixed up with</h2>
            <OtherAnswers item={item} mode={mode} answered={answered} index={material.index} />
            <Mixups point={point} answered={answered} index={material.index} lookup={lookup} />
          </>
        )}

        <NoteField user={user} item={item} stored={noteFor(item.id)} />

        {material ? (
          <>
            <Parts item={item} index={material.index} />
            <div className="sticking__examples">
              <ExampleWords index={material.examples} surface={itemSurface(item)} />
              <Sentences point={point} material={material} />
            </div>
          </>
        ) : null}
        <a className="recap__browse" href={itemHref(item.id, level)}>
          Open in Browse
        </a>
      </div>
    </dialog>
  );
}

/** Answers that name nothing in the lists, set against the right one. */
function OtherAnswers({
  item,
  mode,
  answered,
  index,
}: {
  item: StudyItem;
  mode: StickingPoint['mode'];
  answered: readonly string[];
  index: ConfusionIndex;
}) {
  const right = mode === 'vocab-reading' && !isKanjiItem(item) ? item.reading : itemSurface(item);
  const unnamed = answered.filter((given) => !entryAnswered(item, mode, given, index));
  if (unnamed.length === 0) return null;
  return (
    <p className="sticking__answered">
      You answered{' '}
      {unnamed.map((given, i) => (
        <span key={given}>
          {i > 0 ? ', ' : ''}
          <span lang="ja">
            {markDifference(given, right)[0].map((part, at) =>
              part.differs ? (
                <mark key={at} className="versus__differs">
                  {part.text}
                </mark>
              ) : (
                part.text
              ),
            )}
          </span>
        </span>
      ))}
      . It is <span lang="ja">{right}</span>.
    </p>
  );
}

function Mixups({
  point: { item, mode },
  answered,
  index,
  lookup,
}: {
  point: StickingPoint;
  answered: readonly string[];
  index: ConfusionIndex;
  lookup: ReviewLookup;
}) {
  const confusions = useMemo(
    () => confusionsFor(item, mode, index, { answered, met: (id) => lookup(mode, id) !== null }),
    [answered, index, item, lookup, mode],
  );
  if (confusions.length === 0) return <p className="card__body">Nothing in the lists is close to it.</p>;
  return confusions.map((other) => (
    <Versus key={other.item.id} item={item} other={other} looks={index.looks} kanji={index.kanji} />
  ));
}

/**
 * The note, saved when he leaves the field or closes the sheet as well as by the
 * button, so there is no way to lose one by not pressing it.
 */
function NoteField({ user, item, stored }: { user: User; item: StudyItem; stored: string }) {
  /** What is being written, and what was stored when it was started. */
  const [draft, setDraft] = useState<{ text: string; from: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(draft);
  latest.current = draft;

  const save = () => {
    const current = latest.current;
    if (!current) return;
    latest.current = null;
    setDraft(null);
    if (current.text.trim() === current.from.trim()) return;
    setSaved(true);
    void saveItemNote(user.uid, item.id, current.text).catch((error: unknown) => {
      console.error('[firestore] The memory note did not reach the server.', error);
    });
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => () => saveRef.current(), []);

  // The keyboard arrives after the focus does, and shortens the sheet under it.
  useEffect(() => {
    const keep = () => {
      if (document.activeElement === field.current) field.current?.scrollIntoView({ block: 'center' });
    };
    window.addEventListener('resize', keep);
    window.visualViewport?.addEventListener('resize', keep);
    return () => {
      window.removeEventListener('resize', keep);
      window.visualViewport?.removeEventListener('resize', keep);
    };
  }, []);

  const elsewhere = draft && stored !== draft.from ? stored : null;

  return (
    <div className="sticking__note">
      <label className="card__subtitle" htmlFor="sticking-note">
        Your memory note
      </label>
      <textarea
        id="sticking-note"
        ref={field}
        className="wordlist__text"
        rows={3}
        maxLength={NOTE_LONGEST}
        value={draft?.text ?? stored}
        placeholder="A picture or a story that tells it apart"
        onChange={(event) => {
          setSaved(false);
          setDraft({ text: event.target.value, from: draft?.from ?? stored });
        }}
        onBlur={save}
      />
      {elsewhere !== null ? (
        <p className="card__hint">Changed on another device{elsewhere ? ` to “${elsewhere}”` : ', where it was removed'}. Saving replaces it.</p>
      ) : null}
      <div className="sticking__saverow">
        <button type="button" className="button button--ghost button--small" disabled={!draft} onClick={save}>
          Save note
        </button>
        <span className="card__hint" role="status">
          {saved ? 'Saved. It shows after a miss.' : ''}
        </span>
      </div>
    </div>
  );
}

/** What it is made of: the parts of a kanji, or the kanji of a word. */
function Parts({ item, index }: { item: StudyItem; index: ConfusionIndex }) {
  const rows = isKanjiItem(item)
    ? namedParts(index.looks, item.kanji)
    : kanjiIn(item.word).map((character) => ({ shown: character, meansAs: character }));
  const known = rows.map((row) => ({ ...row, entry: index.kanji.get(row.meansAs)?.item as KanjiItem | undefined }));
  if (known.length === 0) return null;
  return (
    <>
      <h2 className="card__subtitle">{isKanjiItem(item) ? 'Its parts' : 'Its kanji'}</h2>
      <ul className="examples__list">
        {known.map(({ shown, meansAs, entry }) => (
          <li key={shown} className="examples__row">
            <span className="sticking__part" lang="ja">
              {shown}
            </span>
            {meansAs !== shown ? (
              <span className="examples__reading">
                a form of <span lang="ja">{meansAs}</span>
              </span>
            ) : null}
            {entry && !isKanjiItem(item) ? (
              <span className="examples__reading" lang="ja">
                {entry.readings.slice(0, 4).join('・')}
              </span>
            ) : null}
            {entry ? <span className="sticking__sense">{entry.meaning}</span> : null}
          </li>
        ))}
      </ul>
    </>
  );
}

/** A word's own sentences, or for a kanji those of the first word it is met in. */
function Sentences({ point: { item }, material }: { point: StickingPoint; material: Material }) {
  const [found, setFound] = useState<{ word: VocabItem; sentences: readonly Sentence[] } | null>(null);

  useEffect(() => {
    let live = true;
    const words = isKanjiItem(item) ? examplesFor(material.examples, item.kanji).map((example) => example.word) : [item.word];
    const entries = words
      .flatMap((word) => material.index.words.get(word) ?? [])
      .filter((entry) => isKanjiItem(item) || entry.item.id === item.id);

    void (async () => {
      for (const entry of entries) {
        const pack = await loadSentencePack(entry.level);
        const sentences = pack.sentences[entry.item.id];
        if (!sentences?.length) continue;
        if (live) setFound({ word: entry.item as VocabItem, sentences });
        return;
      }
    })().catch((error: unknown) => console.warn('[decks] Sentences unavailable.', error));

    return () => {
      live = false;
    };
  }, [item, material]);

  return found ? <SentenceExamples item={found.word} asked={null} sentences={found.sentences} /> : null;
}
