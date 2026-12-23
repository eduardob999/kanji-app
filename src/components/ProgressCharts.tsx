import { useMemo, useState, type PointerEvent, type ReactNode } from 'react';
import { quizModeLabel } from '../domain/modes';
import { shiftDays } from '../domain/days';
import {
  FORECAST_DAYS,
  HEAT_LEVELS,
  HEAT_WEEKS,
  MIN_FOR_SHARE,
  accuracyByQuiz,
  heatmap,
  shareOf,
  type AnswerRecord,
  type DayCount,
  type Forecast,
  type HeatCell,
  type Share,
} from '../domain/studyStats';
import './ProgressCharts.css';

/**
 * The three charts on Progress: the weeks behind, the fortnight ahead, and how
 * often the first answer is right.
 *
 * SVG by hand, no library. Two decisions apply to all of them. Marks are drawn
 * in SVG and every word is HTML beside them, so the text follows the system
 * font size instead of the drawing's scale. And a tap picks a day whose numbers
 * are then written out under the chart, with buttons to step from there: a cell
 * is a third of a thumb wide, so the cell alone cannot be the target.
 */

const DAY_LABEL = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const SHORT_LABEL = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Noon, so a day key cannot slip to its neighbour in any time zone. */
const dateOf = (day: string) => new Date(`${day}T12:00:00`);
const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

/** The chosen day in words, and a step either way. */
function Readout({
  index,
  last,
  onStep,
  children,
}: {
  index: number;
  last: number;
  onStep: (to: number) => void;
  children: ReactNode;
}) {
  return (
    <div className="readout">
      <button
        type="button"
        className="readout__step"
        aria-label="Day before"
        disabled={index <= 0}
        onClick={() => onStep(index - 1)}
      >
        ‹
      </button>
      <p className="readout__text" role="status">
        {children}
      </p>
      <button
        type="button"
        className="readout__step"
        aria-label="Day after"
        disabled={index >= last}
        onClick={() => onStep(index + 1)}
      >
        ›
      </button>
    </div>
  );
}

/** Which column and row a pointer is over, for a drawing of equal cells. */
function cellAt(event: PointerEvent<SVGSVGElement>, columns: number, rows: number) {
  const box = event.currentTarget.getBoundingClientRect();
  const at = (value: number, size: number, n: number) =>
    Math.min(n - 1, Math.max(0, Math.floor((value / size) * n)));
  return {
    col: at(event.clientX - box.left, box.width, columns),
    row: at(event.clientY - box.top, box.height, rows),
  };
}

/* --- The weeks behind ----------------------------------------------------- */

const CELL = 16;
const CELL_GAP = 2;

export function StudyHeatmap({ days, now }: { days: readonly DayCount[]; now: Date }) {
  const map = useMemo(() => heatmap(days, now), [days, now]);
  const last = map.cells.length - 1;
  const [picked, setPicked] = useState(last);
  const index = Math.min(picked, last);
  const cell = map.cells[index]!;

  const pick = (event: PointerEvent<SVGSVGElement>) => {
    const { col, row } = cellAt(event, map.weeks, 7);
    setPicked(Math.min(last, col * 7 + row));
  };

  return (
    <figure className="chart">
      <div className="heat">
        <div className="heat__months" aria-hidden="true">
          {map.months.map(({ col, month }) => (
            <span key={col} style={{ left: `${(col / map.weeks) * 100}%` }}>
              {MONTHS[month]}
            </span>
          ))}
        </div>
        <div className="heat__days" aria-hidden="true">
          <span>Mon</span>
          <span>Wed</span>
          <span>Fri</span>
        </div>
        <svg
          className="heat__grid"
          viewBox={`0 0 ${map.weeks * CELL} ${7 * CELL}`}
          role="img"
          aria-label={`Answers a day over the last ${HEAT_WEEKS} weeks. The same numbers are in the table below.`}
          onPointerDown={pick}
          onPointerMove={(event) => event.pointerType === 'mouse' && pick(event)}
        >
          {map.cells.map((c, i) => (
            <rect
              key={c.day}
              className={`heat__cell heat__cell--${c.level}${i === index ? ' heat__cell--picked' : ''}`}
              x={c.col * CELL + CELL_GAP / 2}
              y={c.row * CELL + CELL_GAP / 2}
              width={CELL - CELL_GAP}
              height={CELL - CELL_GAP}
              rx={3}
            />
          ))}
        </svg>
      </div>

      <Readout index={index} last={last} onStep={setPicked}>
        <strong>{DAY_LABEL.format(dateOf(cell.day))}</strong>
        <span>{describeDay(cell)}</span>
      </Readout>

      <ul className="heat__key">
        {Array.from({ length: HEAT_LEVELS }, (_, i) => i + 1).map((level) => (
          <li key={level}>
            <svg width="12" height="12" aria-hidden="true">
              <rect className={`heat__cell heat__cell--${level}`} width="12" height="12" rx="3" />
            </svg>
            {level === HEAT_LEVELS
              ? `${(level - 1) * map.step + 1}+`
              : map.step === 1
                ? level
                : `${(level - 1) * map.step + 1}–${level * map.step}`}
          </li>
        ))}
        <li>answers a day</li>
      </ul>

      <WeekTable cells={map.cells} />
    </figure>
  );
}

function describeDay(cell: DayCount): string {
  if (cell.n === 0) return 'Nothing answered';
  return `${count(cell.n, 'answer')}, ${cell.right} of ${cell.first} right first time`;
}

function WeekTable({ cells }: { cells: readonly HeatCell[] }) {
  const weeks: { from: string; n: number; first: number; right: number }[] = [];
  for (const cell of cells) {
    if (cell.row === 0) weeks.push({ from: cell.day, n: 0, first: 0, right: 0 });
    const week = weeks.at(-1)!;
    week.n += cell.n;
    week.first += cell.first;
    week.right += cell.right;
  }
  return (
    <details className="disclosure">
      <summary className="disclosure__summary">Week by week</summary>
      <table className="figures">
        <thead>
          <tr>
            <th scope="col">Week of</th>
            <th scope="col">Answers</th>
            <th scope="col">Right first time</th>
          </tr>
        </thead>
        <tbody>
          {weeks.reverse().map((week) => (
            <tr key={week.from}>
              <th scope="row">{SHORT_LABEL.format(dateOf(week.from))}</th>
              <td>{week.n.toLocaleString()}</td>
              <td>{week.first === 0 ? '–' : `${Math.round((week.right / week.first) * 100)}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/* --- The fortnight ahead -------------------------------------------------- */

const BAR_SLOT = 24;
const BAR_WIDTH = 16;
const BAR_HEIGHT = 84;

/** A column square on the baseline and rounded at its end. */
function column(x: number, height: number): string {
  const r = Math.min(4, height);
  const top = BAR_HEIGHT - height;
  return `M${x} ${BAR_HEIGHT}V${top + r}q0-${r} ${r}-${r}h${BAR_WIDTH - 2 * r}q${r} 0 ${r} ${r}V${BAR_HEIGHT}Z`;
}

export function DueForecast({ forecast, now }: { forecast: Forecast; now: Date }) {
  const [picked, setPicked] = useState(0);
  const { days, dueNow } = forecast;
  const most = Math.max(...days);
  const total = days.reduce((sum, n) => sum + n, 0);
  const busiest = days.indexOf(most);
  const dateAt = (i: number) => shiftDays(now, i);
  const nameOf = (i: number) => (i === 0 ? 'Rest of today' : DAY_LABEL.format(dateAt(i)));

  const pick = (event: PointerEvent<SVGSVGElement>) => setPicked(cellAt(event, FORECAST_DAYS, 1).col);

  return (
    <figure className="chart">
      <p className="card__body chart__lead">
        <strong>{dueNow.toLocaleString()} due now</strong>, then {total.toLocaleString()} more over{' '}
        {FORECAST_DAYS} days.
      </p>
      <div className="ahead">
        {most > 0 ? (
          <span
            className="ahead__most"
            aria-hidden="true"
            style={{ left: `${((busiest + 0.5) / FORECAST_DAYS) * 100}%` }}
          >
            {most.toLocaleString()}
          </span>
        ) : null}
        <svg
          className="ahead__plot"
          viewBox={`0 0 ${FORECAST_DAYS * BAR_SLOT} ${BAR_HEIGHT + 1}`}
          role="img"
          aria-label={
            most > 0
              ? `Reviews falling due a day. The most is ${most} on ${nameOf(busiest)}. Every day is in the table below.`
              : 'Nothing falls due in the next fortnight.'
          }
          onPointerDown={pick}
          onPointerMove={(event) => event.pointerType === 'mouse' && pick(event)}
        >
          <line className="ahead__base" x1="0" x2={FORECAST_DAYS * BAR_SLOT} y1={BAR_HEIGHT + 0.5} y2={BAR_HEIGHT + 0.5} />
          {days.map((n, i) => (
            <g key={i} className={i === picked ? 'ahead__day ahead__day--picked' : 'ahead__day'}>
              <rect className="ahead__hit" x={i * BAR_SLOT} y="0" width={BAR_SLOT} height={BAR_HEIGHT} />
              {n > 0 ? (
                <path
                  className="ahead__bar"
                  d={column(i * BAR_SLOT + (BAR_SLOT - BAR_WIDTH) / 2, Math.max(2, (n / most) * BAR_HEIGHT))}
                />
              ) : null}
            </g>
          ))}
        </svg>
        <div className="ahead__dates" aria-hidden="true">
          {days.map((_, i) => (i % 2 === 0 ? <span key={i}>{dateAt(i).getDate()}</span> : null))}
        </div>
      </div>

      <Readout index={picked} last={FORECAST_DAYS - 1} onStep={setPicked}>
        <strong>{nameOf(picked)}</strong>
        <span>{count(days[picked]!, 'review')} falling due</span>
      </Readout>

      <details className="disclosure">
        <summary className="disclosure__summary">Day by day</summary>
        <table className="figures">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Falling due</th>
            </tr>
          </thead>
          <tbody>
            {days.map((n, i) => (
              <tr key={i}>
                <th scope="row">{nameOf(i)}</th>
                <td>{n.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/* --- First answers -------------------------------------------------------- */

const WINDOWS = [7, 30] as const;

export function FirstTryAccuracy({ records, now }: { records: readonly AnswerRecord[]; now: Date }) {
  const rows = useMemo(() => accuracyByQuiz(records, now, WINDOWS), [records, now]);
  return (
    <table className="figures figures--shares">
      <thead>
        <tr>
          <th scope="col">
            <span className="visually-hidden">Kind of question</span>
          </th>
          {WINDOWS.map((days) => (
            <th scope="col" key={days}>
              {days} days
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ quiz, windows }) => (
          <tr key={quiz ?? 'all'}>
            <th scope="row">{quiz === null ? 'Everything' : quizModeLabel(quiz)}</th>
            {windows.map((share, i) => (
              <td key={WINDOWS[i]}>
                <ShareCell share={share} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ShareCell({ share }: { share: Share }) {
  const value = shareOf(share);
  if (value === null) {
    return (
      <span className="share share--few" title={`A percentage needs ${MIN_FOR_SHARE} answers`}>
        {share.n === 0 ? '–' : `${share.right} of ${share.n}`}
      </span>
    );
  }
  return (
    <span className="share" title={`${share.right} of ${share.n}`}>
      {Math.round(value * 100)}%
      <svg className="share__meter" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
        <rect className="share__track" width="100" height="4" />
        <rect className="share__fill" width={value * 100} height="4" />
      </svg>
    </span>
  );
}
