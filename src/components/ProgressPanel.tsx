import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { loadAllDecks } from '../domain/decks';
import { isKanjiItem, itemSurface, levelLabel, type Deck, type StudyItem } from '../domain/items';
import { fixModes, fixable } from '../domain/fixDrill';
import { stickingPoints, type StickingPoint } from '../domain/leech';
import { fixHref, hashFor } from '../domain/navigation';
import { DEFAULT_MAX_SLIPPING } from '../domain/sessionPlanner';
import { REVIEW_MODES, deckTypeForReviewMode, reviewModeLabel, type ReviewMode } from '../domain/modes';
import {
  BANDS,
  bandLabel,
  streaksFrom,
  summarise,
} from '../domain/progress';
import { dailyCounts, duesFrom, forecastFrom, localBounds, type AnswerRecord } from '../domain/studyStats';
import { useReviewStates } from '../hooks/useReviewStates';
import { BacklogSection } from './BacklogSection';
import { DueForecast, FirstTryAccuracy, StudyHeatmap } from './ProgressCharts';
import { loadReviewHistory } from '../storage/reviewLog';
import { describeFailure } from '../domain/failure';

/**
 * How far through the material you are, and how steadily you have been at it.
 *
 * The CLI printed completion bars on startup and they were the first thing you
 * saw; this is that screen. It measures with stability rather than with a count
 * of correct answers, so a full bar means "you would still know this next
 * month" instead of "you have answered this a lot".
 *
 * Split by review mode rather than averaged across them. Recalling a reading
 * and producing the characters are different skills that come along at
 * different rates, and one bar blending them would hide exactly the gap worth
 * seeing.
 */

const PERCENT = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 });

const StickingSheet = lazy(() => import('./StickingSheet').then((m) => ({ default: m.StickingSheet })));

/** Enough to act on. A list of forty is a list nobody reads. */
const STICKING_SHOWN = 12;

export function ProgressPanel({ user }: { user: User }) {
  const { lookup, loading: statesLoading, backlog, entries } = useReviewStates(user);

  const [mode, setMode] = useState<ReviewMode>('vocab-reading');
  const [decks, setDecks] = useState<Record<string, Deck<StudyItem>[]>>({});
  const [history, setHistory] = useState<readonly AnswerRecord[] | null>(null);
  /** One clock for the screen, so its charts cannot disagree about today. */
  const [now] = useState(() => new Date());
  const [error, setError] = useState<string | null>(null);
  /** The sticking point whose study sheet is open. */
  const [open, setOpen] = useState<StickingPoint | null>(null);

  const type = deckTypeForReviewMode(mode);

  useEffect(() => {
    let live = true;

    loadAllDecks(type).then(
      (loaded) => live && setDecks((current) => ({ ...current, [type]: loaded })),
      (caught: unknown) => {
        console.error('[progress] Could not load the word lists.', caught);
        if (live) setError(describeFailure(caught, 'The word lists could not be loaded.'));
      },
    );

    return () => {
      live = false;
    };
  }, [type]);

  useEffect(() => {
    let live = true;

    loadReviewHistory(user.uid).then(
      (loaded) => live && setHistory(loaded),
      (caught: unknown) => {
        console.error('[progress] Could not read the review log.', caught);
        if (live) setHistory([]);
      },
    );

    return () => {
      live = false;
    };
  }, [user.uid]);

  const streaks = useMemo(
    () => (history ? streaksFrom(history.map((r) => r.at), now) : null),
    [history, now],
  );
  const daily = useMemo(() => dailyCounts(history ?? []), [history]);
  // Every skill together, and after the buffer: what each day will really ask.
  const forecast = useMemo(
    () => forecastFrom(duesFrom(entries, backlog?.hidden), now.getTime(), localBounds(now)),
    [backlog, entries, now],
  );

  const loaded = decks[type];

  // Recomputed when the states change, which is what makes the bars move the
  // moment a review lands rather than on the next visit.
  const progress = useMemo(
    () => (loaded ? summarise(loaded, mode, lookup, new Date()) : null),
    [loaded, mode, lookup],
  );

  /**
   * The handful you keep failing, worst first.
   *
   * Worth a section of its own because they are otherwise invisible: they never
   * show up as a falling number, only as a session that feels like it is not
   * going anywhere. Each one opens a study sheet, and the drill below the list
   * asks them beside what they get mixed up with.
   */
  const sticking = useMemo(() => {
    if (!loaded) return [];
    const quiz = fixModes(mode)[0]!;
    return stickingPoints(
      loaded.flatMap((deck) => deck.items.map((item) => ({ quiz, item, level: deck.level }))),
      lookup,
    );
  }, [loaded, lookup, mode]);

  /*
   * Whether there is anything at all to report.
   *
   * Both halves have to be empty, and the second is the one that matters: an
   * imported account has no *review log* — the old app recorded that you were
   * right, never when — but it has thousands of review states, and telling
   * someone who has just imported six thousand items that there is nothing to
   * report would be wrong. `statesLoading` keeps it from flashing the empty
   * state on the way in.
   */
  const nothingYet =
    !statesLoading &&
    streaks !== null &&
    streaks.totalReviews === 0 &&
    progress !== null &&
    // "Seen" is everything not in the unseen band — the three that mean the
    // schedule has some record of you.
    progress.counts.known + progress.counts.familiar + progress.counts.learning === 0;

  return (
    <section className="card">
      <h1 className="card__title">Progress</h1>

      {error ? (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      ) : null}

      {nothingYet ? (
        /*
         * A new account, told what will be here rather than shown eight bars
         * at zero.
         *
         * The full report is honest about an empty history and reads as a
         * verdict on it: 0 day streak, 0 today, 0 all time, an empty
         * eight-week strip and 0% across every level, before you have been
         * offered a single question. Nothing on it is information — every
         * number is derivable from "you have not started" — and it is the
         * first thing a new learner meets under Progress.
         *
         * So the zeros wait until there is something to count, and what stands
         * in their place is what the screen will be for, and the way to make it
         * true.
         */
        <>
          <p className="card__body">
            Nothing to report yet. Your first round fills this in: the days you turned up, how
            much of each level the schedule can vouch for, and the words that keep slipping.
          </p>
          <a className="button button--primary button--block" href={hashFor('study.practice')}>
            Start practising
          </a>
        </>
      ) : (
        <>
      <h2 className="card__subtitle">Turning up</h2>
      {streaks === null ? (
        <p className="card__body">Reading your history…</p>
      ) : (
        <>
          <div className="tally">
            <div className="tally__figure">
              <span className="tally__number">{streaks.current}</span>
              <span className="tally__label">streak</span>
            </div>
            <div className="tally__figure tally__figure--muted">
              <span className="tally__number">{streaks.today}</span>
              <span className="tally__label">today</span>
            </div>
            <div className="tally__figure tally__figure--muted">
              <span className="tally__number">{streaks.longest}</span>
              <span className="tally__label">longest</span>
            </div>
            <div className="tally__figure tally__figure--muted">
              <span className="tally__number">{streaks.totalReviews.toLocaleString()}</span>
              <span className="tally__label">all time</span>
            </div>
          </div>

          <StudyHeatmap days={daily} now={now} />

          {/*
            An imported account has a schedule and no log. Two charts of nothing
            would sit between it and the bars it came to see.
          */}
          {streaks.totalReviews > 0 && history ? (
            <>
              <h2 className="card__subtitle">Right first time</h2>
              <FirstTryAccuracy records={history} now={now} />
            </>
          ) : null}
        </>
      )}

      {statesLoading ? null : (
        <>
          <h2 className="card__subtitle">Coming up</h2>
          <DueForecast forecast={forecast} now={now} />
        </>
      )}

      {backlog && (backlog.active || backlog.parked > 0 || backlog.off) ? (
        <BacklogSection user={user} view={backlog} entries={entries} />
      ) : null}

      <h2 className="card__subtitle">How much you hold</h2>

      <fieldset className="field">
        <legend className="field__label">Skill</legend>
        <div className="segmented segmented--wrap">
          {REVIEW_MODES.map((option) => (
            <button
              key={option}
              type="button"
              className={`segmented__option${mode === option ? ' segmented__option--active' : ''}`}
              aria-pressed={mode === option}
              onClick={() => setMode(option)}
            >
              {reviewModeLabel(option)}
            </button>
          ))}
        </div>
      </fieldset>

      {statesLoading || !progress ? (
        <p className="card__body">Working it out…</p>
      ) : (
        <>
          <p className="card__body">
            <strong>{PERCENT.format(progress.seen)} started</strong>,{' '}
            <strong>{PERCENT.format(progress.score)} held</strong>, of{' '}
            {progress.total.toLocaleString()}. {progress.due.toLocaleString()} due now.
          </p>

          <ul className="levels">
            {progress.levels.map((level) => (
              <li className="levels__row" key={level.level}>
                <span className="levels__name">{levelLabel(level.level)}</span>
                <span
                  className="levels__bar"
                  title={
                    `${level.total} items — ` +
                    BANDS.map((b) => `${bandLabel(b)} ${level.counts[b]}`).join(', ')
                  }
                >
                  {BANDS.map((band) =>
                    level.counts[band] > 0 ? (
                      <span
                        key={band}
                        className={`levels__band levels__band--${band}`}
                        style={{ width: `${(level.counts[band] / level.total) * 100}%` }}
                      />
                    ) : null,
                  )}
                </span>
                {/*
                  Both numbers, because they diverge and the bar shows the
                  difference. A level that is fully started and nothing held
                  draws a full bar next to 0%, which reads as a bug unless the
                  other number is there to explain it.
                */}
                <span className="levels__figure">
                  <span className="levels__held">{PERCENT.format(level.score)}</span>
                  <span className="levels__seen">{PERCENT.format(level.seen)} seen</span>
                </span>
              </li>
            ))}
          </ul>

          <ul className="key">
            {BANDS.map((band) => (
              <li className="key__item" key={band}>
                <span className={`key__swatch levels__band--${band}`} />
                {bandLabel(band)}
                <span className="key__count">{progress.counts[band].toLocaleString()}</span>
              </li>
            ))}
          </ul>

          {sticking.length > 0 ? (
            <>
              <h2 className="card__subtitle">Sticking points</h2>
              <p className="card__body">
                {sticking.length} {sticking.length === 1 ? 'item keeps' : 'items keep'} slipping in{' '}
                {reviewModeLabel(mode).toLowerCase()} — failed often relative to how often{' '}
                {sticking.length === 1 ? 'it has' : 'they have'} come up. A session takes at most{' '}
                {DEFAULT_MAX_SLIPPING} of them at a time, so the rest of it stays useful.
              </p>

              <ul className="itemlist">
                {sticking.slice(0, STICKING_SHOWN).map((point) => (
                  <li key={point.item.id}>
                    <button type="button" className="itemlist__row stickrow" onClick={() => setOpen(point)}>
                      <span className="itemlist__surface" lang="ja">
                        {itemSurface(point.item)}
                      </span>
                      <span className="itemlist__detail">
                        <span className="itemlist__reading" lang="ja">
                          {isKanjiItem(point.item) ? point.item.readings.join('・') : point.item.reading}
                        </span>
                        <span className="itemlist__meaning">{point.item.meaning || '—'}</span>
                      </span>
                      <span className="itemlist__count">
                        {point.state.lapses}/{point.state.totalReps}
                        {point.state.parked ? <span className="stickrow__parked">parked</span> : null}
                      </span>
                      <span className="recap__chevron" aria-hidden="true">
                        ›
                      </span>
                    </button>
                  </li>
                ))}
              </ul>

              <p className="card__hint">
                Missed out of asked. Tap one to see what it gets mixed up with.
                {sticking.some((point) => point.state.parked)
                  ? ' Parked ones come back with your new words and are not in the drill.'
                  : ''}
              </p>

              {fixable(sticking).length > 0 ? (
                <a className="button button--primary button--block" href={fixHref(mode)}>
                  Fix these
                </a>
              ) : null}

              {open ? (
                <Suspense fallback={null}>
                  <StickingSheet
                    key={open.item.id}
                    user={user}
                    point={open}
                    lookup={lookup}
                    onClose={() => setOpen(null)}
                  />
                </Suspense>
              ) : null}
            </>
          ) : null}

          {/*
            What the words on the bars mean, folded.

            This is a screen somebody opens to see whether the numbers moved,
            and the definitions behind them are read once — properly, because
            "held" not meaning "answered right" is the whole difference from the
            old app's score, and worth the paragraph. Once. Below a chart, on a
            320px phone, they were most of a screenful of every visit.
          */}
          <details className="disclosure">
            <summary className="disclosure__summary">What these numbers count</summary>
            <p className="card__hint disclosure__body">
              <strong>Held</strong> counts only what the schedule can vouch for: known is a month or
              more of expected retention, familiar a week or more, counted as half.{' '}
              <strong>Seen</strong> is everything you have started. They are not a count of how
              often you have answered — that was the old app’s measure, and it rewarded attendance
              rather than knowing.
            </p>
            {progress.counts.learning > 0 ? (
              <p className="card__hint">
                Imported items begin in <strong>Learning</strong> and stay there until you answer
                them here. The old app recorded <em>that</em> you were right, never <em>when</em>,
                so there is nothing to vouch for yet — the first real answer replaces the guess with
                a measurement, and the bars move then.
              </p>
            ) : null}
          </details>
        </>
      )}
        </>
      )}
    </section>
  );
}
