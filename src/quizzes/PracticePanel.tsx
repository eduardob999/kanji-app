import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import type { QuizMode } from '../domain/modes';
import { buildPracticeQueue } from '../domain/practiceQueue';
import { fixable } from '../domain/fixDrill';
import { stickingPoints } from '../domain/leech';
import { fixHref } from '../domain/navigation';
import { ROUND_SIZE } from '../domain/randomPractice';
import { countDue, type Candidate, type ReviewLookup } from '../domain/sessionPlanner';
import {
  BASE_NEW,
  MAX_APPETITE,
  accuracyFrom,
  nextAppetite,
  pace,
  throughputFrom,
  type Pacing,
} from '../domain/pacing';
import { sessionCaps, shortDate, type Caps } from '../domain/backlog';
import { answeredAfterRound, answeredToday } from '../domain/studyStats';
import { knownHistory } from '../storage/historyMemo';
import { loadReviewHistory } from '../storage/reviewLog';
import { finishSession, settleAbandonedSession, startSession } from '../storage/userState';
import { useJapaneseVoice } from '../hooks/useJapaneseVoice';
import { useReviewStates } from '../hooks/useReviewStates';
import { useToday } from '../hooks/useToday';
import { useUserProfile } from '../hooks/useUserProfile';
import { insideNexo } from '../eco/inside';
import { QuizFrame } from './QuizFrame';
import { loadQuizSource } from './source';

/**
 * The one place studying happens.
 *
 * It is the old Today's Session and the old Random, which turned out to be one
 * screen described from two sides. The session was the schedule and stopped
 * dead when the schedule was clear, which on a real backlog meant it offered
 * eight items and called it a day. Random kept going but ignored the schedule,
 * so the material it chose was never the material that was actually owed.
 *
 * Here the question types alternate the way Random's did, and each question
 * arrives exactly as it would have in the mode it belongs to, with the same
 * scheduling behind it and the same interval after it. What is due comes first,
 * new material stays rationed by the pacer, and once both run out the round
 * carries on with words already met rather than announcing there is nothing to
 * do. `domain/practiceQueue.ts` holds that logic and the reason unseen words
 * cannot enter through the tail.
 *
 * It still opens on a count rather than on a question, because "how much is
 * waiting" is the thing worth knowing before deciding to start. The change is
 * that Start now always works.
 *
 * `silent` is the same screen with listening dropped: a bus, a library, a
 * shared room. A separate nav leaf rather than a toggle, because changing which
 * question types are in play mid-round is a different sitting and would have to
 * reset the tally.
 */

// Not needed to start a round, and gone for good once the import is done.
const LegacyImport = lazy(() =>
  import('../components/LegacyImport').then((m) => ({ default: m.LegacyImport })),
);

const WITH_VOICE: readonly QuizMode[] = ['vocab-reading', 'kanji-writing', 'fill-in', 'audio'];
const WITHOUT_VOICE: readonly QuizMode[] = ['vocab-reading', 'kanji-writing', 'fill-in'];

export function PracticePanel({ user, silent = false }: { user: User; silent?: boolean }) {
  const { voice, checking } = useJapaneseVoice();
  const { lookup, ready: statesReady, backlog, plan } = useReviewStates(user);
  const { profile } = useUserProfile(user);

  // Silence is a choice about the room, no voice is a fact about the device,
  // and both drop listening from the mix.
  const speaking = silent ? null : voice;

  const [started, setStarted] = useState(false);
  const [counts, setCounts] = useState<ReturnType<typeof countDue> | null>(null);
  const [sticking, setSticking] = useState(0);
  const [historyStats, setHistoryStats] = useState<
    { throughput: number; measured: boolean; accuracy: number; doneToday: number } | null
  >(null);
  /** Past today's plan from Nexo, by choice: pacing alone from here. */
  const [keepGoing, setKeepGoing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Bumped by "Try again", which is the only thing that re-runs the load. */
  const [attempt, setAttempt] = useState(0);
  /** Left open overnight, the counts and what is done today are worked out again. */
  const today = useToday();

  const modes = speaking ? WITH_VOICE : WITHOUT_VOICE;

  const appetite = profile?.kanjiba.appetite;

  /*
   * A session record still marked unfinished belongs to a sitting that was
   * walked away from: there is no other way for one to survive.
   *
   * Settled here, on the next visit, rather than when it happened: nothing
   * fires reliably when a tab closes, and this needs no hook at all. Clearing
   * the record is what stops the same abandonment being charged twice.
   */
  const abandoned = profile?.kanjiba.session;
  useEffect(() => {
    // Not while one is running: starting a session writes exactly this record,
    // and this panel stays mounted behind the quiz. Without the guard the app
    // would settle the session the learner is in the middle of.
    if (started) return;
    if (!abandoned || abandoned.finished || abandoned.offered <= 0) return;

    void settleAbandonedSession(user.uid, nextAppetite(appetite, abandoned)).catch(
      (caught: unknown) => {
        console.error('[firestore] Could not settle the abandoned session.', caught);
      },
    );
    // `appetite` is deliberately absent: this must run once for a given record,
    // and the write it makes changes the appetite.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abandoned, started, user.uid]);

  const loadQuiz = useCallback(() => loadQuizSource(modes, speaking), [modes, speaking]);

  /**
   * Derived rather than stored, so it simply improves when the log arrives.
   *
   * Until then it paces on "no measurable history", which is the same state a
   * new account is in and which `pace` is built to handle, rather than the
   * screen having nothing to say.
   */
  const pacing = useMemo<Pacing | null>(
    () =>
      counts
        ? pace({
            due: counts.due,
            // Rule 4 of the buffer: while it is large, parked items are the
            // only new material, so they are the pool pacing rations.
            unseen: backlog?.newFrom === 'parked' ? counts.parked : counts.unseen + counts.parked,
            arrivals: counts.arrivals,
            throughput: historyStats?.throughput ?? 0,
            accuracy: historyStats?.accuracy ?? 1,
            measured: historyStats?.measured ?? false,
            ...(appetite === undefined ? {} : { appetite }),
          })
        : null,
    [appetite, backlog?.newFrom, counts, historyStats],
  );

  /*
   * Pacing, narrowed by Nexo's plan for today when there is one
   * (`domain/backlog.ts`, `sessionCaps`). With no plan, or a plan for another
   * day, this is pacing unchanged.
   */
  const activePlan = keepGoing ? null : plan;
  const caps = useMemo<Caps | null>(
    () =>
      pacing
        ? sessionCaps({
            pacing,
            view: backlog,
            appetite: appetite ?? BASE_NEW,
            plan: activePlan,
            doneToday: historyStats?.doneToday ?? 0,
          })
        : null,
    [activePlan, appetite, backlog, historyStats?.doneToday, pacing],
  );

  /** What the schedule itself will hold, as opposed to what it may. */
  const scheduled = counts && caps ? Math.min(caps.maxItems, counts.due + caps.maxNew) : 0;
  /** With a plan, the round stops at what is left of its target. */
  const roundSize = activePlan && caps ? Math.min(ROUND_SIZE, caps.maxItems) : ROUND_SIZE;
  /*
   * And what fills the rest of the round.
   *
   * Bounded by what has actually been met, because that is the only pool the
   * queue may draw a filler from. On a brand-new account it is zero, and the
   * screen has to say so rather than promise fifteen questions it cannot ask.
   */
  const practice = counts
    ? Math.max(0, Math.min(roundSize - scheduled, counts.seen - scheduled))
    : 0;
  const round = scheduled + practice;

  /*
   * Whether Nexo's plan is what sized the round, so the screen can say so.
   * A round shorter than the count above with no reason given reads as the
   * app losing questions; naming the plan, and how much of it is already done
   * today, makes the number checkable.
   */
  const doneToday = historyStats?.doneToday ?? 0;
  const planLeft = activePlan ? Math.max(0, activePlan.maxItems - doneToday) : null;
  const planSized = planLeft !== null && scheduled > 0 && scheduled === planLeft;
  const typesInPlay = modes.length === WITH_VOICE.length ? 'all four types' : 'three types';

  /*
   * How much of the round the schedule asked for, kept from the build.
   *
   * The appetite loop is fed with this rather than with the length of the
   * round, and the difference is not cosmetic. Padding the round with practice
   * and then judging completion against the padded number would read "did more
   * than the schedule asked and stopped early" as an abandoned session, and
   * cut the ration for it. A round that is all practice reports zero, which
   * `nextAppetite` correctly treats as no evidence either way.
   */
  const askedFor = useRef(0);

  const onPlanned = useCallback(() => {
    if (askedFor.current <= 0) return;
    void startSession(user.uid, askedFor.current).catch((caught: unknown) => {
      console.error('[firestore] Could not record the start of the session.', caught);
    });
  }, [user.uid]);

  /** The ration this round was asked under. Finishing writes the next one, and the recap names both. */
  const rationBefore = useRef<{ appetite: number | undefined } | null>(null);

  const onFinished = useCallback(
    (outcome: { offered: number; answered: number; right: number }) => {
      const scored = { ...outcome, offered: askedFor.current, finished: true };
      rationBefore.current = { appetite };
      // The next round is sized by what is left of today, this one included.
      const log = knownHistory(user.uid);
      setHistoryStats(
        (stats) => stats && { ...stats, doneToday: answeredAfterRound(log, stats.doneToday, outcome.answered, new Date()) },
      );
      void finishSession(user.uid, scored, nextAppetite(appetite, scored)).catch(
        (caught: unknown) => {
          console.error('[firestore] Could not record the end of the session.', caught);
        },
      );
    },
    [appetite, user.uid],
  );

  /*
   * Sized from the backlog and from what this learner actually gets through,
   * rather than a flat fifteen.
   *
   * The pacing is read through a ref, and that is load-bearing rather than
   * tidiness. The frame rebuilds its queue whenever this callback's identity
   * changes, and finishing a round writes a new ration, which changes the
   * pacing, which would change the callback: the summary would be replaced by
   * a fresh round before it could be read. A ref keeps the identity fixed and
   * still gives the next round the newest ration, which is the same reason the
   * frame holds its review lookup in one.
   */
  const capsRef = useRef({ caps, roundSize });
  capsRef.current = { caps, roundSize };

  const buildQueue = useCallback(
    (candidates: readonly Candidate[], states: ReviewLookup, now: Date) => {
      const { caps: current, roundSize: size } = capsRef.current;
      rationBefore.current = null;
      const queue = buildPracticeQueue(candidates, states, now, {
        roundSize: size,
        ...(current
          ? { maxItems: current.maxItems, maxNew: current.maxNew, newFrom: current.newFrom }
          : {}),
      });
      askedFor.current = queue.filter((question) => !question.unscheduled).length;
      return queue;
    },
    [],
  );

  /** Today's plan met by the round just finished: back to the screen that says so. */
  const onAgain = useCallback(() => {
    if (!capsRef.current.caps?.planMet) return false;
    setStarted(false);
    return true;
  }, []);

  // The summary. Loads the same source the session will use: everything caches,
  // so starting costs nothing more.
  useEffect(() => {
    // `ready`, not merely loaded: counting against a cold cache reports a
    // full backlog as an empty one. See `useReviewStates`.
    if (checking || !statesReady || started) return;

    let live = true;

    /*
     * Two loads, resolved separately and deliberately.
     *
     * The counts come from the decks alone; only the pacing note needs the
     * review log. Waiting for both before showing anything made the app's home
     * screen sit on "Working out what is due…" for as long as the slowest read
     * took: on a phone that had just been opened, that is a title and one line
     * of text on an otherwise empty screen, which is the first thing you see.
     *
     * So the counts land as soon as they can and the pacing note fills in
     * after. The Start button does not wait for pacing either, because
     * `buildPracticeQueue` has sensible defaults, which is exactly what someone
     * with no history gets anyway.
     */
    loadQuizSource(modes, speaking).then(
      ({ candidates }) => {
        if (!live) return;
        setCounts(countDue(candidates, lookup, new Date()));
        setSticking(fixable(stickingPoints(candidates, lookup)).length);
      },
      (caught: unknown) => {
        console.error('[decks] Could not load the word lists.', caught);
        if (live) setError('unreachable');
      },
    );

    // Pacing is advisory: a log that cannot be read leaves the session running
    // on defaults rather than not running.
    loadReviewHistory(user.uid).then(
      (history) => {
        if (!live) return;
        const now = new Date();
        const { throughput, measured } = throughputFrom(history.map((r) => r.at), now);
        const doneToday = answeredToday(history, now);
        setHistoryStats({ throughput, measured, accuracy: accuracyFrom(history, now), doneToday });
      },
      (caught: unknown) => {
        console.warn('[pacing] Could not read the review log; using default pacing.', caught);
        if (live) setHistoryStats({ throughput: 0, measured: false, accuracy: 1, doneToday: 0 });
      },
    );

    return () => {
      live = false;
    };
    // `lookup` changes on every snapshot; the count is a snapshot of when the
    // screen opened and should not flicker as writes land.
  }, [attempt, checking, statesReady, started, modes, speaking, today, user.uid]);

  // Inside Nexo he already pressed Start there. Not once today's plan is met, and not when leaving a round by "Keep going".
  const waiting = useRef(insideNexo());
  const ready = counts !== null && caps !== null && !error && !caps.planMet && round > 0;
  useEffect(() => {
    if (!waiting.current || !ready) return;
    waiting.current = false;
    setStarted(true);
  }, [ready]);

  const renderNote = (outcome: { offered: number; right: number; wrong: number }) => {
    const was = rationBefore.current ? rationBefore.current.appetite : appetite;
    return <RationNote {...outcome} askedFor={askedFor.current} {...(was === undefined ? {} : { appetite: was })} />;
  };

  /** One quiet line, and only when there is something behind it. */
  const fixLink =
    sticking > 0 ? (
      <a className="practice__fix" href={fixHref()}>
        {sticking.toLocaleString()} {sticking === 1 ? 'keeps slipping. Fix it' : 'keep slipping. Fix a few'}
      </a>
    ) : null;

  if (started) {
    return (
      <QuizFrame
        user={user}
        loadQuiz={loadQuiz}
        buildQueue={buildQueue}
        onPlanned={onPlanned}
        onFinished={onFinished}
        onAgain={onAgain}
        renderNote={renderNote}
        silent={silent}
        emptyTitle="Nothing to ask"
        emptyBody="The word lists arrived with no questions in them, which should not happen. Try again once you are back online."
      />
    );
  }

  return (
    <section className={`card${counts && !error && !(caps?.planMet && activePlan) ? ' today' : ''}`} aria-label={silent ? 'Practice (silent)' : 'Practice'}>
      {/*
        No heading here. The shell's top bar is directly above this card and
        already says "Practice", or "Practice (silent)", as the page's `h1` —
        so this was the same words twice, a second `h1` for the same thing, and
        35px of a 320px phone on the screen the app opens on. The label keeps
        the card named for anything reading the page rather than looking at it.
      */}

      {error ? (
        <>
          <p className="notice notice--error" role="alert">
            The word lists could not be fetched. They are stored on your device after the first
            visit, so this usually means a first launch without a connection.
          </p>
          <p className="card__hint">Nothing you have answered is affected.</p>
          <button
            type="button"
            className="button button--primary button--block"
            onClick={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        </>
      ) : counts === null ? (
        <p className="card__body">Working out what is due…</p>
      ) : caps?.planMet && activePlan ? (
        <>
          {/*
            Nexo's target for today is met. A calm stop, not a wall: the
            button below drops the plan for the rest of this visit and goes
            back to pacing alone.
          */}
          <h2 className="card__title">Today&rsquo;s plan done</h2>
          <p className="card__body">
            {activePlan.maxItems > 0
              ? `${(historyStats?.doneToday ?? 0).toLocaleString()} answered today, against a plan of ${activePlan.maxItems.toLocaleString()}.`
              : 'Today is a rest day in the plan.'}
            {backlog && backlog.buffered > 0
              ? ` ${backlog.buffered.toLocaleString()} wait in the buffer${backlog.clearBy ? `, clear by ${shortDate(backlog.clearBy)}` : ''}.`
              : ''}
          </p>
          <button
            type="button"
            className="button button--primary button--block"
            onClick={() => setKeepGoing(true)}
          >
            Keep going
          </button>
          {fixLink}
        </>
      ) : (
        <>
          {activePlan && activePlan.maxItems > 0 ? (
            <div className="today__plan">
              <span>
                {activePlan.note ?? 'Today’s plan'}
                <small>
                  {doneToday.toLocaleString()} of {activePlan.maxItems.toLocaleString()}
                </small>
              </span>
              <span className="today__bar" aria-hidden="true">
                {doneToday > 0 ? <i style={{ width: `${Math.min(100, (doneToday / activePlan.maxItems) * 100)}%` }} /> : null}
              </span>
            </div>
          ) : activePlan?.note ? (
            <p className="practice__plan">{activePlan.note}</p>
          ) : null}

          {/*
            What the round will be, not what it is allowed to be. `maxItems` is
            a ceiling: with nothing due and a ration of eight, it reads fifteen
            while the schedule is eight.
          */}
          {pacing ? (
            <p className="today__round">
              <b>{round.toLocaleString()}</b>
              <span>question{round === 1 ? '' : 's'}</span>
            </p>
          ) : null}
          {pacing ? (
            <p className="today__line">
              {planSized ? 'The rest of today’s plan' : `${typesInPlay.charAt(0).toUpperCase()}${typesInPlay.slice(1)} mixed`}
              {counts.due > 0 ? ', most overdue first' : ''}.
              {practice === 0
                ? ''
                : scheduled > 0
                  ? ' Then it keeps going with words you have met.'
                  : ' Nothing is due, so this round is practice.'}
            </p>
          ) : null}

          <button
            type="button"
            className="button button--primary button--block"
            onClick={() => setStarted(true)}
          >
            Start
          </button>
          {fixLink}

          <div className="today__due">
            {counts.due > 0 ? (
              // Reading and writing are separate memories of the same words,
              // so a word can be owed on both.
              <DueSplit due={counts.dueBy} total={counts.due} />
            ) : null}
            <p className="today__line">
              {counts.due.toLocaleString()} due, {counts.unseen.toLocaleString()} not yet seen.
              {backlog?.active
                ? ` ${backlog.buffered.toLocaleString()} held in the buffer, ${backlog.perDay.toLocaleString()} released a day${backlog.clearBy ? `, clear by ${shortDate(backlog.clearBy)}` : ''}.`
                : ''}
            </p>
            {pacing && !backlog?.active ? (
              <p className={`today__line${pacing.state === 'behind' || pacing.state === 'struggling' ? ' today__line--warn' : ''}`}>
                {pacing.note}
                {pacing.state === 'behind'
                  ? ` About ${pacing.sustainableRate.toLocaleString()} a day keeps pace with what falls due; the backlog on top of that comes down slower.`
                  : ''}
              </p>
            ) : null}
          </div>

          {/*
            The one-time import, below Start rather than above it.

            Offered here rather than only on the Account screen, because it is a
            thing you do once on the first day and burying it two taps into
            Tools means starting from zero without ever knowing there was an
            alternative. But it is two paragraphs and a button, and above Start
            it pushed the screen's whole purpose below the fold on a phone,
            which is what a new account sees and nobody else ever would. An
            offer goes under the action it is an alternative to.
          */}
          {profile ? (
            <Suspense fallback={null}>
              <LegacyImport user={user} />
            </Suspense>
          ) : null}

          {!silent && !voice ? (
            <p className="card__hint">
              Listening questions are left out: this device has no Japanese speech voice.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

/** What is due, by the memory it belongs to, as one bar and its key. */
function DueSplit({ due, total }: { due: ReturnType<typeof countDue>['dueBy']; total: number }) {
  const parts = (
    [
      [due['vocab-reading'], 'reading'],
      [due['vocab-writing'], 'writing'],
      [due.kanji, 'kanji'],
    ] as const
  ).filter(([n]) => n > 0);

  return (
    <>
      <span className="today__bar" aria-hidden="true">
        {parts.map(([n, label]) => (
          <i key={label} style={{ width: `${(n / total) * 100}%` }} />
        ))}
      </span>
      <dl>
        {parts.map(([n, label]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{n.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/**
 * The schedule reporting back at the end of a round.
 *
 * Its own component, and exported, for two reasons: the ration moved, or held,
 * or eased, as a direct result of how this round went, and an adaptive number
 * nobody is told about is indistinguishable from a fixed one; and the preview
 * harness renders the recap directly, since reaching it through the quiz means
 * answering every question in the round.
 */
export function RationNote({
  offered,
  askedFor,
  right,
  wrong,
  appetite,
}: {
  /** Questions in the round, practice included. */
  offered: number;
  /**
   * How many of them the schedule asked for. The number the ration is judged
   * against: doing extra practice must not be able to look like an abandoned
   * session. Defaults to the whole round for a caller that has no separate
   * figure.
   */
  askedFor?: number;
  right: number;
  wrong: number;
  appetite?: number;
}) {
  const was = appetite ?? BASE_NEW;
  const now = nextAppetite(appetite, {
    finished: true,
    offered: askedFor ?? offered,
    answered: right + wrong,
    right,
  });

  return (
    <p className="card__hint">
      {now > was
        ? `That went well, so the next round introduces ${now} new items instead of ${was}.`
        : now < was
          ? `The next round eases back to ${now} new items, to let what you have settle.`
          : now >= MAX_APPETITE
            ? `Holding at ${now} new items a round, which is as much as this will offer.`
            : `Holding at ${now} new items a round.`}
    </p>
  );
}
