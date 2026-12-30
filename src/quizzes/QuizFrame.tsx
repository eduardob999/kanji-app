import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { DEFAULT_INPUT_METHOD } from '../domain/inputMethod';
import { gradeAnswer, gradeLabel, downgrade } from '../domain/grading';
import { observeResponse, profileFor } from '../domain/fluency';
import { retrievability } from '../domain/fsrs';
import { isSlipping } from '../domain/leech';
import type { ItemReviewState, PracticeResult } from '../domain/review';
import { describeInterval } from '../domain/scheduler';
import { planSession, type Candidate, type PlannedQuestion, type ReviewLookup } from '../domain/sessionPlanner';
import { levelLabel, type StudyItem } from '../domain/items';
import { usesSentences, type QuizSource } from './source';
import { bringBack } from '../domain/fixDrill';
import { duesFrom } from '../domain/studyStats';
import { buildChoices } from '../domain/distractors';
import { playCue } from '../audio/cues';
import { useItemNotes } from '../hooks/useItemNotes';
import { useFitToBox } from '../hooks/useFitToBox';
import { useReviewStates } from '../hooks/useReviewStates';
import { useUserProfile } from '../hooks/useUserProfile';
import { AnswerInput } from '../input/AnswerInput';
import { wrongScript, type WrongScript } from '../domain/answerCheck';
import { intervalAfter, recordReview, undoReview } from '../storage/reviewState';
import { appendReview, markUndone } from '../storage/reviewLog';
import { forgetAnswer, rememberWrongAnswer } from '../storage/wrongAnswers';
import { knownHistory } from '../storage/historyMemo';
import { EMPTY_MODEL, saveFluency, weightsFor } from '../storage/modelState';
import { RoundRail } from './RoundRail';
import { RoundRecap, missedOnce, type RoundResult } from './RoundRecap';

/**
 * The shape every quiz has: prompt, answer, verdict, on to the next.
 *
 * All four question types differ only in what they show and how the answer is
 * marked, so those are the props and everything else — the session queue, the
 * clock, the grading, the write, the undo — lives here once.
 *
 * Two things are load-bearing and easy to get wrong:
 *
 * - **The session is planned once.** Review state is live, and replanning when
 *   it changes would reshuffle the queue underneath someone every time their
 *   own answer landed. The plan is taken at the moment the deck arrives and
 *   held until the round ends.
 * - **Writes are not awaited.** Offline, Firestore applies a write to the local
 *   cache immediately but leaves the promise pending until the server
 *   acknowledges — possibly for hours. Awaiting it would freeze the quiz on the
 *   first question of a train journey.
 *
 * Every answer produces three writes, and they are not redundant. The *state*
 * write is what the scheduler reads back. The *log* append is the history the
 * model is later fitted to, which current state has thrown away by design. The
 * *fluency* write is what makes "fast" mean fast for this person rather than
 * fast by my guess.
 */

export interface QuizFrameProps {
  user: User;
  /**
   * The candidate pool and the definitions to render it with, loaded together.
   *
   * One call rather than two props because the definitions close over what was
   * loaded — the fill-in prompt needs the sentence index — so separating them
   * would leave a window where the queue exists and its sentences do not.
   *
   * Must be stable: the frame replans whenever this identity changes, so an
   * inline arrow would restart the session on every render.
   */
  loadQuiz: () => Promise<QuizSource>;
  /**
   * Turns the candidate pool into a queue.
   *
   * Defaults to `planSession`: due first, new material rationed, interleaved.
   * The practice screen supplies `buildPracticeQueue`, which is that plus a
   * tail of already-met material, so a round is never empty.
   */
  buildQueue?: (candidates: readonly Candidate[], lookup: ReviewLookup, now: Date) => PlannedQuestion[];
  /** Shown when the queue comes back empty. */
  emptyTitle?: string;
  emptyBody?: string;
  /**
   * The queue has been built. Fires once per round.
   *
   * Only the practice screen cares, and it counts the round for itself: the
   * scheduled part of it is the denominator that makes "finished" and "walked
   * away from" different things, and the frame cannot tell the two apart. The
   * single-mode drills have no such notion and pass neither of these.
   */
  onPlanned?: (offered: number) => void;
  /** The queue ran out. Fires once per round. */
  onFinished?: (outcome: { offered: number; answered: number; right: number }) => void;
  /**
   * A screen that must make no sound at all.
   *
   * Set by the silent practice variant, which exists for a bus or a shared
   * room. It already drops listening questions; this carries the same decision
   * to the answer cues, because someone who asked for quiet did not ask for
   * "no Japanese, but chimes".
   */
  silent?: boolean;
  /**
   * A line to add to the recap when the queue runs out.
   *
   * The practice screen has one: the size of the next round's ration was just
   * decided by how this one went. The single-mode drills have nothing to add
   * and pass nothing. Not asked for after a drill of the misses, which decides
   * nothing.
   */
  renderNote?: (outcome: { offered: number; right: number; wrong: number }) => ReactNode;
  /** Another round was asked for. True when the screen has something else to show instead. */
  onAgain?: () => boolean;
  /** Puts a missed question back in a few further on (`bringBack`). */
  returnMisses?: boolean;
  /** Shown first in the reveal after a miss. The sticking-points drill compares there. */
  renderMiss?: (question: PlannedQuestion, given: string) => ReactNode;
  /** What the recap is headed, when "Round done" is not it. */
  recapTitle?: string;
}

interface Verdict {
  question: PlannedQuestion;
  correct: boolean;
  result: PracticeResult;
  intervalDays: number;
  /** When it was given, which is also its name in the review log. */
  at: Date;
  /** What was stored before this answer, so an undo can put it back. */
  previous: ItemReviewState | null;
  overridden: boolean;
  /**
   * What was actually given, so a miss can show it beside the right answer.
   *
   * Carried on the verdict rather than read from the live answer state, because
   * the answer field is no longer on screen once the verdict is: it lives in
   * the dock, which the verdict replaces. Empty for "I don't know".
   */
  given: string;
}

type Status = 'loading' | 'ready' | 'empty' | 'error';

export function QuizFrame({
  user,
  loadQuiz,
  buildQueue = planSession,
  emptyTitle = 'Nothing due',
  emptyBody = 'Everything in this mode is scheduled for later. Come back when something is due, or pick another mode.',
  onPlanned,
  onFinished,
  onAgain,
  renderNote,
  returnMisses = false,
  renderMiss,
  recapTitle,
  silent = false,
}: QuizFrameProps) {
  const { lookup, ready: statesReady, slow, error: reviewError, entries, backlog } = useReviewStates(user);
  const { profile } = useUserProfile(user);
  const noteFor = useItemNotes(user);
  const inputMethod = profile?.kanjiba.inputMethod ?? DEFAULT_INPUT_METHOD;
  const adaptive = profile?.kanjiba.adaptive ?? EMPTY_MODEL;
  // Absent means on: a game makes a sound when you get something right, and
  // someone who wants quiet has a switch under Tools.
  const soundsOn = profile?.kanjiba.sounds ?? true;

  const [status, setStatus] = useState<Status>('loading');
  const [message, setMessage] = useState<string | null>(null);
  const [queue, setQueue] = useState<PlannedQuestion[]>([]);
  const [definitions, setDefinitions] = useState<QuizSource['definitions'] | null>(null);
  // Kept so multiple choice can draw distractors from the same deck the
  // question came from. Similar-looking wrong answers are the entire
  // difficulty of a choice question — see domain/distractors.ts.
  const [pool, setPool] = useState<StudyItem[]>([]);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState('');
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [tally, setTally] = useState({ right: 0, wrong: 0 });
  /** Every answer this round, in order. Feeds the rail and the recap. */
  const [results, setResults] = useState<RoundResult[]>([]);
  const [round, setRound] = useState(0);
  /**
   * The misses to go over instead of planning a round, set by the recap.
   *
   * They are asked exactly as the practice tail asks a word already met:
   * marked as extra, graded, logged and scheduled by the same calls. The
   * scheduler's own same-sitting rule keeps a word missed minutes ago coming
   * back later today however well it is answered now. A drill is not reported
   * to `onPlanned` or `onFinished`, so it says nothing about the ration.
   */
  const drillRef = useRef<readonly PlannedQuestion[] | null>(null);
  /**
   * The answer before this question, kept so it can still be undone after
   * Next. Undo used to exist only on the verdict, so a typo noticed one
   * question later, with the answer field already focused, could not be taken
   * back; and after a miss the correction step offered no undo at all.
   */
  const [previousAnswer, setPreviousAnswer] = useState<{
    verdict: Verdict;
    index: number;
    /** The queue as it stood, before a miss was put back into it. */
    queue: PlannedQuestion[];
  } | null>(null);

  /*
   * Reproducing the answer after a miss.
   *
   * `copy` is what is being written, `copyAttempts` counts the tries that did
   * not match, and `corrected` is what releases the Next button. Skipping is
   * offered once it has cost something — two failed attempts or twenty seconds
   * — because required is not the same as trapped and there are honest ways to
   * be stuck: a recogniser that will not produce the character, or one of the
   * 205 kanji with no reference pattern at all.
   */
  const [copy, setCopy] = useState('');
  const [copyAttempts, setCopyAttempts] = useState(0);
  /** Typed in the wrong keyboard mode, so held back rather than marked. Cleared by the next keystroke. */
  const [held, setHeld] = useState<WrongScript | null>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const [corrected, setCorrected] = useState(false);
  const [canSkipCopy, setCanSkipCopy] = useState(false);

  // The lookup changes on every snapshot; planning must not. Held in a ref so
  // the planning effect can read the current value without depending on it.
  const lookupRef = useRef(lookup);
  lookupRef.current = lookup;

  // The finish fires from an effect, and the condition that triggers it stays
  // true for every subsequent render. Guarded rather than debounced.
  const reported = useRef(false);

  const askedAt = useRef<number>(Date.now());
  // Whether the prompt gave anything away before the answer came in.
  const helped = useRef(false);

  useEffect(() => {
    /*
     * Nothing is planned until the schedule can be trusted.
     *
     * `lookup` answers null for every item until the review state is in, and
     * null is precisely what the planner reads as "never seen" — so a round
     * planned a moment too early is the first few words of N5, in order,
     * however many of them were answered yesterday. The decks are cached after
     * the first visit, so from the second one on the load wins that race every
     * time and the mode opens on 私 for good.
     *
     * `ready` rather than `!loading` because the first snapshot can be the
     * bootstrap cache read, which is empty on a cold cache and says nothing
     * about what has been studied. See `useReviewStates`.
     */
    if (!statesReady) {
      setStatus('loading');
      return;
    }

    let live = true;
    setStatus('loading');
    setMessage(null);

    loadQuiz()
      .then(async ({ candidates, definitions: loaded, ensureSentences }) => {
        if (!live) return;
        const drill = drillRef.current;
        const planned = drill
          ? drill.map((missed) => ({
              ...missed,
              state: lookupRef.current(missed.mode, missed.item.id),
              unscheduled: true,
            }))
          : buildQueue(candidates, lookupRef.current, new Date());

        /*
         * The examples for the levels this round actually landed on, and no
         * others.
         *
         * Planning needs every deck — what is due is scattered across levels —
         * but it needs no sentences at all, and the queue that comes out of it
         * names the two or three levels whose examples will be read. Fetching
         * all eight packs before this point put 1.3 MB of Japanese in front of
         * the first question, most of it for words this round will never ask.
         *
         * Awaited, unlike most things here: a fill-in question rendered before
         * its sentence arrives says "no example sentence for this word", which
         * is a worse question rather than a slower one.
         */
        await ensureSentences(
          planned.filter((question) => usesSentences(question.quiz)).map((q) => q.level),
        );
        if (!live) return;

        setDefinitions(loaded);
        setQueue(planned);
        setPool(candidates.map((candidate: Candidate) => candidate.item));
        setIndex(0);
        setPreviousAnswer(null);
        setAnswer('');
        setVerdict(null);
        resetCorrection();
        setTally({ right: 0, wrong: 0 });
        setResults([]);
        askedAt.current = Date.now();
        helped.current = false;
        reported.current = false;
        setStatus(planned.length > 0 ? 'ready' : 'empty');
        if (planned.length > 0 && !drill) onPlanned?.(planned.length);
      })
      .catch((error: unknown) => {
        if (!live) return;
        // The exception's own message is for the console. "Failed to fetch" is
        // what a browser says to a programmer; a learner needs to know whether
        // this is their fault, whether anything is lost, and what to press.
        console.error('[decks] Could not load the questions.', error);
        setMessage(null);
        setStatus('error');
      });

    return () => {
      live = false;
    };
    // Bumping `round` is what restarts the session. `lookup` is deliberately
    // absent: it changes on every snapshot, and is read through the ref so a
    // landing write cannot reshuffle the queue mid-session.
  }, [buildQueue, loadQuiz, onPlanned, round, statesReady]);

  const question = queue[index];
  /*
   * The question is fitted to whatever room the keyboard leaves it.
   *
   * Keyed on the item and on whether the verdict is up, because those are the
   * two things that change what is in the box; the resize half is the hook's
   * own. See `useFitToBox` for why this only ever shrinks.
   */
  const promptRef = useRef<HTMLDivElement>(null);
  useFitToBox(promptRef, `${question?.item.id ?? ''}:${verdict ? 'answered' : 'asking'}`);
  // Every per-question behaviour — how it is prompted, marked and timed —
  // follows from the question's own mode, not from the screen it is on.
  const definition = question && definitions ? definitions[question.quiz] : null;

  /*
   * The current question's reveal and the next question's, fetched now.
   *
   * The next one too, so a round that moves from one shard to another does not
   * pay for it on the answer after the move either. Both calls are cached, so
   * a question already fetched for costs nothing.
   */
  const upcoming = queue[index + 1];
  useEffect(() => {
    if (!definitions) return;
    for (const planned of [question, upcoming]) {
      if (planned) definitions[planned.quiz].preload?.(planned.item);
    }
  }, [definitions, question, upcoming]);

  /**
   * Records one answer and shows the verdict.
   *
   * Reached either by answering or by giving up. Giving up is a `fail` and is
   * recorded exactly like a wrong answer, because it is one: you could not
   * recall the item, and the schedule should hear that.
   */
  const resolve = useCallback(
    (correct: boolean, given = '') => {
    if (!question || verdict) return;

    const at = new Date();
    const elapsedMs = at.getTime() - askedAt.current;
    // Graded against this learner's own response times once there are enough of
    // them, and against the static guesses until then.
    const result = gradeAnswer(
      { correct, elapsedMs, usedHint: helped.current },
      profileFor(adaptive.fluency, question.quiz, inputMethod),
    );

    // Read the state this grade applies to *before* writing, so an undo has
    // something exact to restore.
    const previous = lookupRef.current(question.mode, question.item.id);

    // How overdue this was, and what the model therefore expected — both are
    // needed to replay this review when the weights are next fitted, and
    // neither can be reconstructed afterwards.
    const lastAt = previous?.lastReviewedAt?.toDate() ?? null;
    const elapsedDays = lastAt ? Math.max(0, (at.getTime() - lastAt.getTime()) / 86_400_000) : 0;
    const predictedRecall = previous?.stability
      ? retrievability(elapsedDays, previous.stability)
      : 1;

    void appendReview(user.uid, {
      itemId: question.item.id,
      mode: question.mode,
      quiz: question.quiz,
      input: inputMethod,
      result,
      elapsedDays,
      predictedRecall,
      responseMs: elapsedMs,
      at,
    }).catch((error: unknown) => {
      // Losing a log entry costs a slightly worse fit months from now. Worth
      // reporting, not worth interrupting anyone over.
      console.error('[firestore] Review log entry did not reach the server.', error);
    });

    // Not before the profile has loaded: the table would hold this one answer, and replace hundreds already learnt from.
    if (correct && profile) {
      // Only correct answers. How long someone stared at a word they did not
      // know is a fact about patience, not fluency.
      void saveFluency(
        user.uid,
        observeResponse(adaptive.fluency, question.quiz, inputMethod, elapsedMs),
      ).catch((error: unknown) => {
        console.error('[firestore] Response-time update did not reach the server.', error);
      });
    }

    const review = {
      mode: question.mode,
      level: question.level,
      itemId: question.item.id,
      result,
      current: previous,
      weights: weightsFor(adaptive, question.mode),
      now: at,
    };
    void recordReview(user.uid, review).catch((error: unknown) => {
      // Offline this promise simply stays pending; a rejection means the
      // write genuinely failed, most likely on the security rules.
      console.error('[firestore] Review did not reach the server.', error);
    });

    if (!correct && given) rememberWrongAnswer(user.uid, question.mode, question.item.id, given);

    /*
     * The sound, at the moment the verdict appears rather than after the write.
     *
     * `recordReview` is deliberately not awaited — offline its promise can stay
     * pending for hours — so anything waiting on it would be a cue that arrives
     * tomorrow. What the learner is being told is "that was right", and that is
     * known here.
     */
    playCue(correct ? 'correct' : 'wrong', { enabled: soundsOn, silent });

    setVerdict({ question, correct, result, intervalDays: intervalAfter(review), at, previous, overridden: false, given });
    setTally((current) => ({
      right: current.right + (correct ? 1 : 0),
      wrong: current.wrong + (correct ? 0 : 1),
    }));
    setResults((current) => [...current, { question, correct, given, elapsedMs }]);
    },
    [adaptive, inputMethod, profile, question, user.uid, verdict],
  );

  const submit = useCallback(
    (given?: string) => {
      if (!question || verdict) return;

      // Methods where choosing is submitting hand the answer over directly; the
      // frame's own state has not caught up yet.
      const trimmed = (given ?? answer).trim();
      if (!trimmed) return;

      const active = definitions?.[question.quiz];
      if (!active) return;

      // Not for a chosen option, which was never typed.
      const script = given === undefined ? wrongScript(trimmed, active.answerOf(question.item)) : null;
      if (script) {
        setHeld(script);
        fieldRef.current?.querySelector('input')?.select();
        return;
      }

      resolve(active.check(trimmed, question.item), trimmed);
    },
    [answer, definitions, question, resolve, verdict],
  );

  /**
   * "I don't know."
   *
   * Not a nicety. Submitting requires a non-empty answer, so on a handwriting
   * question with nothing drawn the Check button is disabled and there is no way
   * forward at all — the session simply stops. Even where the input allows
   * nonsense to be typed, making someone invent a wrong answer to escape a
   * question wastes their time and tells the scheduler the same thing this does.
   *
   * Deliberately not a skip. A skip that recorded nothing would leave the item
   * due and looping, and would let the backlog be walked past rather than
   * worked through.
   */
  const giveUp = useCallback(() => resolve(false), [resolve]);

  const resetCorrection = useCallback(() => {
    setCopy('');
    setCopyAttempts(0);
    setCorrected(false);
    setCanSkipCopy(false);
    setHeld(null);
  }, []);

  /**
   * Marking the reproduction.
   *
   * Marked by `definition.check` — the very function that marked the question —
   * so it can never be stricter than the question was, and an item with several
   * accepted readings needs no second rule.
   *
   * Nothing is recorded. The grade and all three writes happened in `resolve`
   * before this appeared: the correction is rehearsal, not evidence. Grading it
   * would mean every failure was immediately followed by a success, and the
   * model would stop being able to learn anything from failures at all.
   */
  const submitCopy = useCallback(
    (given?: string) => {
      if (!question || !definitions) return;

      const trimmed = (given ?? copy).trim();
      if (!trimmed) return;

      const active = definitions[question.quiz];
      const script = given === undefined ? wrongScript(trimmed, active.answerOf(question.item)) : null;
      if (script) {
        setHeld(script);
        fieldRef.current?.querySelector('input')?.select();
        return;
      }

      if (active.check(trimmed, question.item)) {
        setCorrected(true);
        return;
      }

      setCopy('');
      setCopyAttempts((n) => n + 1);
    },
    [copy, definitions, question],
  );

  const next = useCallback(() => {
    setPreviousAnswer(verdict ? { verdict, index, queue } : null);
    if (returnMisses && verdict && !verdict.correct) {
      const { mode, item } = verdict.question;
      setQueue(bringBack(queue, index, lookupRef.current(mode, item.id)));
    }
    setVerdict(null);
    setAnswer('');
    resetCorrection();
    setIndex((current) => current + 1);
    askedAt.current = Date.now();
    helped.current = false;
  }, [index, queue, resetCorrection, returnMisses, verdict]);

  /**
   * "That was a typo."
   *
   * Re-records the same item one grade lower. Cheap because the write is a
   * merge of one map entry, and honest because it can only ever move the grade
   * down — see `downgrade`.
   */
  const softenGrade = useCallback(() => {
    if (!verdict || verdict.overridden) return;

    const softened = downgrade(verdict.result);
    if (softened === verdict.result) return;

    const review = {
      mode: verdict.question.mode,
      level: verdict.question.level,
      itemId: verdict.question.item.id,
      result: softened,
      current: verdict.previous,
      weights: weightsFor(adaptive, verdict.question.mode),
      now: new Date(),
    };
    void recordReview(user.uid, review).catch((error: unknown) => {
      console.error('[firestore] Adjusted review did not reach the server.', error);
    });

    setVerdict({ ...verdict, result: softened, intervalDays: intervalAfter(review), overridden: true });
  }, [adaptive, user.uid, verdict]);

  /** Puts an answer back as if it had not been given, and asks it again. */
  const revert = useCallback(
    (target: Verdict, at: number) => {
      void undoReview(user.uid, {
        mode: target.question.mode,
        level: target.question.level,
        itemId: target.question.item.id,
        previous: target.previous,
      }).catch((error: unknown) => {
        console.error('[firestore] Undo did not reach the server.', error);
      });
      void markUndone(user.uid, target.at.getTime(), target.question.item.id).catch((error: unknown) => {
        console.error('[firestore] Undo did not reach the review log.', error);
      });

      if (!target.correct && target.given) {
        forgetAnswer(user.uid, target.question.mode, target.question.item.id, target.given);
      }

      setTally((current) => ({
        right: current.right - (target.correct ? 1 : 0),
        wrong: current.wrong - (target.correct ? 0 : 1),
      }));
      setResults((current) => current.slice(0, at));
      setPreviousAnswer(null);
      setIndex(at);
      setVerdict(null);
      setAnswer('');
      resetCorrection();
      askedAt.current = Date.now();
      helped.current = false;
    },
    [resetCorrection, user.uid],
  );

  /** This question's answer, from the verdict or the correction step. */
  const undo = useCallback(() => {
    if (verdict) revert(verdict, index);
  }, [index, revert, verdict]);

  /** The answer before this question, from the answer field. */
  const undoPrevious = useCallback(() => {
    if (!previousAnswer || verdict) return;
    setQueue(previousAnswer.queue);
    revert(previousAnswer.verdict, previousAnswer.index);
  }, [previousAnswer, revert, verdict]);

  // Reaching the end of the queue, reported once.
  useEffect(() => {
    if (status !== 'ready' || queue.length === 0) return;
    if (index < queue.length || reported.current) return;

    reported.current = true;
    // The one cue allowed to be pleased with itself, once a round.
    playCue('finish', { enabled: soundsOn, silent });
    if (drillRef.current) return;
    onFinished?.({
      offered: queue.length,
      answered: tally.right + tally.wrong,
      right: tally.right,
    });
  }, [index, onFinished, queue.length, silent, soundsOn, status, tally]);

  // When every memory is next offered, for the recap's "coming up". Live, so the
  // round's own writes are in it by the time it is read.
  const finished = status === 'ready' && index >= queue.length;
  const dues = useMemo(
    () => (finished ? duesFrom(entries, backlog?.hidden) : []),
    [backlog, entries, finished],
  );

  /*
   * The way out, after twenty seconds of being stuck.
   *
   * Deliberately not offered immediately: an escape that is there from the
   * first frame is the button everyone presses, and the copying is the point.
   */
  const stuck = verdict !== null && !verdict.correct && !corrected;
  useEffect(() => {
    if (!stuck) return;
    const timer = window.setTimeout(() => setCanSkipCopy(true), 20_000);
    return () => window.clearTimeout(timer);
  }, [stuck]);

  /*
   * Enter goes on once the answer is marked. A typed answer keeps the field, and
   * with it the phone's keyboard; the other methods have no field, so the focus
   * goes to Next.
   */
  const settled = verdict !== null && !stuck;
  useEffect(() => {
    if (inputMethod === 'keyboard') fieldRef.current?.querySelector('input')?.focus({ preventScroll: true });
    else if (settled) nextRef.current?.focus({ preventScroll: true });
  }, [index, inputMethod, settled, stuck]);

  if (status === 'loading') {
    return (
      <section className="card">
        <p className="card__body" role="status">{slow ? 'Your progress has not arrived yet, and practising without it would overwrite it. This starts as soon as the connection answers.' : 'Working out what is due…'}</p>
      </section>
    );
  }

  if (status === 'error') {
    return (
      <section className="card">
        <h1 className="card__title">The questions did not load</h1>
        <p className="notice notice--error" role="alert">
          {message ??
            'The word lists could not be fetched. They are stored on your device after the ' +
              'first visit, so this usually means a first launch without a connection.'}
        </p>
        <p className="card__hint">Nothing you have answered is affected.</p>
        <button
          type="button"
          className="button button--primary button--block"
          onClick={() => setRound((n) => n + 1)}
        >
          Try again
        </button>
      </section>
    );
  }

  if (status === 'empty') {
    return (
      <section className="card">
        <h1 className="card__title">{emptyTitle}</h1>
        <p className="card__body">{emptyBody}</p>
      </section>
    );
  }

  if (!question || !definition) {
    const start = (drill: readonly PlannedQuestion[] | null) => {
      drillRef.current = drill;
      setRound((n) => n + 1);
    };
    const drilled = drillRef.current !== null;

    return (
      <RoundRecap
        results={results}
        dues={dues}
        history={knownHistory(user.uid)}
        drilled={drilled}
        {...(recapTitle && !drilled ? { title: recapTitle } : {})}
        note={
          drilled
            ? null
            : renderNote?.({ offered: queue.length, right: tally.right, wrong: tally.wrong })
        }
        onAgain={() => {
          if (!onAgain?.()) start(null);
        }}
        onDrill={() => start(missedOnce(results).map((r) => r.question))}
      />
    );
  }

  return (
    <section className="card quiz">
      <RoundRail results={results.map((r) => r.correct)} total={queue.length} />
      <div className="card__header">
        <span className="pill">
          {index + 1} / {queue.length}
        </span>
        {/*
          Which JLPT level this one comes from.

          It belongs here rather than beside the word for two reasons. The word
          is what is being asked and anything sharing its line competes with it,
          which is the whole reason the prompt holds nothing but the prompt. And
          the header is already the row that stands down when the keyboard opens
          (see the [data-keyboard='open'] rule in styles.css), so a label put
          here costs nothing from the space the answer needs.

          On every mode, not just Random. Random is where it was noticed missing
          because that is the screen where the level is not implied by the menu
          you came through, but there is no mode where knowing it hurts.
        */}
        <span className="pill pill--muted">{levelLabel(question.level)}</span>
        {isSlipping(question.state) ? (
          <span className="pill pill--slipping">keeps slipping</span>
        ) : null}
        {/*
          Which side of the schedule this question came from.

          Shown for the same reason the interval after an answer is shown: the
          schedule is doing something on his behalf and a number nobody is told
          about is indistinguishable from no number at all. Without this, the
          count on the front screen says five are due and the round asks
          fifteen questions, and the two look like they disagree.

          Quiet on purpose. It changes nothing about the question, the marking
          or the interval that follows, so it gets the muted pill rather than a
          banner.
        */}
        {question.unscheduled ? <span className="pill pill--muted">extra practice</span> : null}
        <span className="pill pill--muted">
          {tally.right}✓ {tally.wrong}✗
        </span>
      </div>

      {reviewError ? (
        <p className="notice notice--warn" role="alert">
          {/* The message is a whole sentence now, so it is not a suffix. */}
          {reviewError}
        </p>
      ) : null}

      <div className="quiz__prompt" ref={promptRef}>
        {definition.renderPrompt(question, {
          markHelped: () => {
            helped.current = true;
          },
        })}
      </div>

      {verdict ? (
        <>
          <p
            className={`verdict ${verdict.correct ? 'verdict--hit' : 'verdict--wrong'}`}
          >
            {verdict.correct
              ? 'Correct'
              : definitions?.[verdict.question.quiz].answerOf(verdict.question.item)}
          </p>

          {!verdict.correct && verdict.given ? (
            <p className="quiz__given">
              You wrote{' '}
              <span lang="ja">{verdict.given}</span>
            </p>
          ) : null}

          <div className="quiz__reveal">
            {!verdict.correct ? renderMiss?.(question, verdict.given) : null}
            {!verdict.correct && noteFor(question.item.id) ? (
              <p className="itemnote">
                <span className="itemnote__label">Your note</span>
                {noteFor(question.item.id)}
              </p>
            ) : null}
            {definition.renderReveal(question.item, question)}
            {!verdict.correct ? definition.renderExamples?.(question.item) : null}
          </div>
        </>
      ) : null}

      {/*
        One dock for asking, copying and going on, with the field always in the
        same place in it. React then keeps the same element throughout, so a
        typed answer never loses the focus and the phone's keyboard stays up
        from one question to the next. The buttons keep it too: a press that
        took the focus would close the keyboard and move the button out from
        under the finger before the click landed.
      */}
      <div className="quiz__dock">
        {verdict ? (
          <p className="card__hint quiz__grade">
            {gradeLabel(verdict.result)}
            {verdict.intervalDays > 0 ? `, back in ${describeInterval(verdict.intervalDays)}` : ''}
          </p>
        ) : null}

        {/*
          Write it once before moving on.

          Copying after a failed recall is the only rehearsal that miss was ever
          going to get, and it costs a moment that was dead anyway. The answer
          stays on screen throughout: this is copying, not a second attempt.

          The input is whatever the learner already uses, so nobody is asked for
          an IME they do not have: multiple choice re-presents the options and
          wants the right one, handwriting wants it drawn, which on a writing
          question is the whole exercise.
        */}
        {stuck ? (
          <p className="card__hint quiz__copyprompt">
            Write it out once. That is what makes it stick.
          </p>
        ) : null}

        {!settled || inputMethod === 'keyboard' ? (
          <div
            className="quiz__field"
            ref={fieldRef}
            key={inputMethod === 'keyboard' ? 'field' : `${index}:${stuck ? 'copy' : 'ask'}`}
          >
            <AnswerInput
              method={inputMethod}
              value={stuck || corrected ? copy : answer}
              onChange={(value) => {
                if (settled) return;
                setHeld(null);
                (stuck ? setCopy : setAnswer)(value);
              }}
              onSubmit={settled ? () => next() : stuck ? submitCopy : submit}
              disabled={false}
              placeholder={definition.placeholder}
              {...(inputMethod === 'choice'
                ? { choices: buildChoices(question.item, pool, question.quiz) }
                : {})}
            />
          </div>
        ) : null}

        <p className={held ? 'quiz__held' : 'visually-hidden'} role="status">
          {held === 'kana'
            ? 'Answer in kana. Not marked yet.'
            : held === 'kanji'
              ? 'Answer in kanji. Not marked yet.'
              : verdict
                ? verdict.correct
                  ? 'Correct'
                  : `Wrong. The answer is ${definition.answerOf(question.item)}`
                : ''}
        </p>

        {stuck ? (
          <button
            type="button"
            className="button button--primary button--block"
            onPointerDown={keepFocus}
            onClick={() => submitCopy()}
            disabled={copy.trim() === ''}
          >
            Done
          </button>
        ) : null}

        {settled ? (
          <button
            type="button"
            ref={nextRef}
            className="button button--primary button--block"
            onPointerDown={keepFocus}
            onClick={next}
          >
            Next
          </button>
        ) : null}

        {verdict ? (
          <div className="quiz__afterthoughts">
            {stuck && copyAttempts > 0 ? (
              <span className="quiz__copyhint" role="status">
                Not quite. It is on screen above.
              </span>
            ) : null}
            {stuck && (canSkipCopy || copyAttempts >= 2) ? (
              <button
                type="button"
                className="button button--ghost button--small"
                onPointerDown={keepFocus}
                onClick={() => setCorrected(true)}
              >
                Skip this
              </button>
            ) : null}
            {verdict.correct && !verdict.overridden && downgrade(verdict.result) !== verdict.result ? (
              <button
                type="button"
                className="button button--ghost button--small"
                onPointerDown={keepFocus}
                onClick={softenGrade}
              >
                That was harder than it looked
              </button>
            ) : null}
            <button
              type="button"
              className="button button--ghost button--small"
              onPointerDown={keepFocus}
              onClick={undo}
            >
              Undo
            </button>
          </div>
        ) : (
          /*
           * The way out sits beside Check rather than under it.
           *
           * It is pressed once or twice a session and Check is pressed every
           * question, so a full-width row of its own was a quarter of the dock
           * spent on the rarer of the two. The mis-tap that arrangement invites
           * is answered by size, side and weight rather than by distance alone;
           * the argument is written out over `.quiz__actions` in the
           * stylesheet, next to the rule that does it.
           */
          <div className="quiz__actions">
            {previousAnswer ? (
              <button
                type="button"
                className="button button--ghost button--small"
                aria-label="Undo the last answer"
                onPointerDown={keepFocus}
                onClick={undoPrevious}
              >
                Undo
              </button>
            ) : null}
            <button
              type="button"
              className="button button--ghost button--small"
              onPointerDown={keepFocus}
              onClick={giveUp}
            >
              I don’t know
            </button>
            <button
              type="button"
              className="button button--primary button--block"
              onPointerDown={keepFocus}
              // Wrapped, not passed directly: submit's optional argument would
              // otherwise receive the click event as the answer.
              onClick={() => submit()}
              disabled={answer.trim() === ''}
            >
              Check
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

/** Leaves the focus in the answer field, so the keyboard stays up. */
function keepFocus(event: PointerEvent): void {
  event.preventDefault();
}
