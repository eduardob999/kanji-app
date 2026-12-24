import { useMemo, type ReactNode } from 'react';
import { itemHref } from '../domain/navigation';
import { isKanjiItem, itemSurface } from '../domain/items';
import { quizModeLabel } from '../domain/modes';
import { streaksFrom } from '../domain/progress';
import type { PlannedQuestion } from '../domain/sessionPlanner';
import { forecastFrom, localBounds, type AnswerRecord } from '../domain/studyStats';
import { useNextStep } from '../eco/BackToNexo';

/** One answered question, as the round remembers it. Nothing here is stored. */
export interface RoundResult {
  question: PlannedQuestion;
  correct: boolean;
  /** What was given; empty for "I don't know". */
  given: string;
  elapsedMs: number;
}

/**
 * The misses, one line per question however often it came back.
 *
 * The latest answer stands for the rest. A question missed and then answered
 * right in the same round is still one to look at.
 */
export function missedOnce(results: readonly RoundResult[]): RoundResult[] {
  const latest = new Map<string, RoundResult>();
  for (const result of results) {
    if (!result.correct) latest.set(`${result.question.quiz}:${result.question.item.id}`, result);
  }
  return [...latest.values()];
}

/** A phone put down mid-question is not two hours of thinking. */
const LONGEST_ANSWER_MS = 120_000;

/** Enough to look over standing up; the rest are one tap away. */
const MISSES_SHOWN = 5;

function clock(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${`${seconds % 60}`.padStart(2, '0')}`;
}

/**
 * The end of a round: how it went, what to look at again, and what is coming.
 *
 * The buttons are pinned to the bottom of the card's view, so a round with a
 * dozen misses still offers the next one without scrolling past them.
 */
export function RoundRecap({
  results,
  dues,
  history,
  drilled = false,
  title = drilled ? 'Misses drilled' : 'Round done',
  note,
  onAgain,
  onDrill,
}: {
  results: readonly RoundResult[];
  /** When every stored memory is next offered, epoch ms. */
  dues: readonly number[];
  /** The review log if it is already loaded, this round included. */
  history: readonly AnswerRecord[] | null;
  /** This was a drill of the last round's misses. */
  drilled?: boolean;
  title?: string;
  note?: ReactNode;
  onAgain: () => void;
  onDrill: () => void;
}) {
  const next = useNextStep();
  const right = results.filter((r) => r.correct).length;
  const misses = missedOnce(results);
  const spent = results.reduce((sum, r) => sum + Math.min(r.elapsedMs, LONGEST_ANSWER_MS), 0);

  const streak = useMemo(
    () => (history ? streaksFrom(history.map((r) => r.at), new Date()).current : null),
    [history],
  );
  const coming = useMemo(() => {
    const now = new Date();
    return forecastFrom(dues, now.getTime(), localBounds(now, 2));
  }, [dues]);

  return (
    // `summary` is what the stagger in styles.css hangs off: this is the one
    // screen that is purely a result, and a result that assembles itself is
    // read rather than skipped.
    <section className="card summary recap">
      <h1 className="card__title">{title}</h1>

      <div className="tally recap__tally">
        <div className="tally__figure">
          <span className="tally__number">
            {results.length === 0 ? '0' : Math.round((right / results.length) * 100)}%
          </span>
          <span className="tally__label">
            {right} of {results.length} right
          </span>
        </div>
        <div className="tally__figure tally__figure--muted">
          <span className="tally__number">{clock(spent)}</span>
          <span className="tally__label">answering</span>
        </div>
        {streak !== null && streak > 0 ? (
          <div className="tally__figure tally__figure--muted">
            <span className="tally__number">{streak}</span>
            <span className="tally__label">day streak</span>
          </div>
        ) : null}
      </div>

      {misses.length > 0 ? (
        <div>
          <h2 className="card__subtitle recap__subtitle">Missed</h2>
          <Misses rows={misses.slice(0, MISSES_SHOWN)} />
          {misses.length > MISSES_SHOWN ? (
            <details className="disclosure">
              <summary className="disclosure__summary">
                {misses.length - MISSES_SHOWN} more
              </summary>
              <Misses rows={misses.slice(MISSES_SHOWN)} />
            </details>
          ) : null}
        </div>
      ) : (
        <p className="card__body recap__clean">Nothing missed.</p>
      )}

      <div>
        <h2 className="card__subtitle recap__subtitle">Coming up</h2>
        <dl className="recap__coming">
          {(
            [
              ['Due now', coming.dueNow],
              ['Later today', coming.days[0] ?? 0],
              ['Tomorrow', coming.days[1] ?? 0],
            ] as const
          ).map(([label, n]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{n.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
        {note}
      </div>

      <div className="recap__actions">
        {next ? (
          <a className="button button--ghost recap__next" href={next.href}>
            {next.label}
          </a>
        ) : null}
        {misses.length > 0 ? (
          <button type="button" className="button button--ghost" onClick={onDrill}>
            Drill the misses
          </button>
        ) : null}
        <button type="button" className="button button--primary" onClick={onAgain}>
          Another round
        </button>
      </div>
    </section>
  );
}

function Misses({ rows }: { rows: readonly RoundResult[] }) {
  return (
    <ul className="recap__misses">
      {rows.map(({ question, given }) => {
        const { item, level, quiz } = question;
        const readings = isKanjiItem(item) ? item.readings.join('・') : item.reading;
        return (
          // A round can ask one word two ways, so the kind is part of the key.
          <li key={`${quiz}:${item.id}`}>
            <details className="recap__miss">
              <summary>
                <span className="recap__surface" lang="ja">
                  {itemSurface(item)}
                </span>
                <span className="itemlist__detail">
                  <span className="itemlist__reading recap__line" lang="ja">
                    {readings}
                  </span>
                  <span className="itemlist__meaning recap__line">{item.meaning || '—'}</span>
                </span>
                <span className="recap__chevron" aria-hidden="true">
                  ›
                </span>
              </summary>
              <p className="recap__more">
                {quizModeLabel(quiz)}
                {given ? (
                  <>
                    , you wrote <span lang="ja">{given}</span>
                  </>
                ) : (
                  ', no answer given'
                )}
                .
              </p>
              <a className="recap__browse" href={itemHref(item.id, level)}>
                Open in Browse
              </a>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
