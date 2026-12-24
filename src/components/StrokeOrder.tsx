import { useEffect, useState } from 'react';
import { CANVAS, numberPosition, shardOf, strokeStart, strokesIn, type StrokeShard } from '../domain/strokeOrder';
import './StrokeOrder.css';

/**
 * A character drawn stroke by stroke, the way a teacher would on the board.
 *
 * Each stroke is KanjiVG's own path with `pathLength="1"`, so one dash the
 * length of the whole stroke can be slid into place with `stroke-dashoffset`:
 * the brush moves in the stroke's real direction, from the real start, without
 * this code knowing how long any stroke is. A dot marks where the brush lands
 * and the stroke's number stays beside it once it is drawn.
 *
 * Under `prefers-reduced-motion` the stylesheet turns all of that off and what
 * is left is the static numbered figure, which is what a printed textbook shows.
 *
 * The figure sits under the answer and is drawn once, so it does not compete
 * with anything being read: by the time it starts the question is over.
 */

const shards = new Map<string, Promise<StrokeShard>>();

function shardUrl(name: string): string {
  return new URL(`strokes/order/${name}`, new URL(import.meta.env.BASE_URL, window.location.href)).toString();
}

/** Shards that have arrived, readable without waiting for a promise. */
const arrived = new Map<string, StrokeShard>();

/** One fetch per shard per page; a failure is forgotten so a retry can work. */
function loadShard(name: string): Promise<StrokeShard> {
  let pending = shards.get(name);
  if (!pending) {
    pending = fetch(shardUrl(name)).then(async (response) => {
      if (!response.ok) throw new Error(`stroke order ${name}: ${response.status}`);
      const shard = (await response.json()) as StrokeShard;
      arrived.set(name, shard);
      return shard;
    });
    pending.catch(() => shards.delete(name));
    shards.set(name, pending);
  }
  return pending;
}

/**
 * Fetches the figure for a character before it is needed.
 *
 * The figure appears only once a kanji question is answered, and its shard is
 * not in the precache, so on a phone the reveal used to wait for a network
 * round trip after every first answer from a new shard: measured in the
 * preview with a 400 ms delay on the shard, the reveal took about 550 ms
 * against about 100 ms for every other question type. Called while the
 * question is on screen, the fetch overlaps the time spent thinking, and
 * `useStrokes` then draws on the first frame. A failure is ignored here; the
 * figure retries when it mounts.
 */
export function preloadStrokeOrder(character: string): void {
  loadShard(shardOf(character)).catch(() => {});
}

/** The figure's state, if its shard is already here. */
function stateFromArrived(character: string): State | null {
  const shard = arrived.get(shardOf(character));
  if (!shard) return null;
  const strokes = strokesIn(shard, character);
  return strokes ? { kind: 'ready', strokes } : { kind: 'missing' };
}

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; strokes: string[] }
  | { kind: 'missing' }
  | { kind: 'offline' };

export function useStrokes(character: string): State {
  const [state, setState] = useState<{ for: string; value: State }>({ for: '', value: { kind: 'loading' } });

  useEffect(() => {
    let live = true;
    loadShard(shardOf(character)).then(
      (shard) => {
        if (!live) return;
        const strokes = strokesIn(shard, character);
        setState({ for: character, value: strokes ? { kind: 'ready', strokes } : { kind: 'missing' } });
      },
      () => {
        if (live) setState({ for: character, value: { kind: 'offline' } });
      },
    );
    return () => {
      live = false;
    };
  }, [character]);

  return state.for === character ? state.value : (stateFromArrived(character) ?? { kind: 'loading' });
}

/** Seconds per stroke, and the pause before the first. */
const STEP = 0.4;
const LEAD = 0.3;

export function StrokeOrder({ character }: { character: string }) {
  const state = useStrokes(character);
  const [run, setRun] = useState(0);

  const strokes = state.kind === 'ready' ? state.strokes : [];
  const count = strokes.length;

  return (
    <figure className="stroke-order" lang="ja">
      <div className="stroke-order__frame">
        <svg
          className="stroke-order__svg"
          viewBox={`0 0 ${CANVAS} ${CANVAS}`}
          role="img"
          aria-label={
            state.kind === 'ready' ? `Stroke order of ${character}, ${count} strokes` : `${character}`
          }
        >
          {/* The practice-paper cross: where the centre of the square is. */}
          <path className="stroke-order__guide" d={`M${CANVAS / 2},4V${CANVAS - 4}M4,${CANVAS / 2}H${CANVAS - 4}`} />

          {state.kind === 'ready' ? (
            <g key={run}>
              {strokes.map((d, i) => (
                <path key={`g${i}`} className="stroke-order__ghost" d={d} />
              ))}
              {strokes.map((d, i) => (
                <path
                  key={`s${i}`}
                  className="stroke-order__ink"
                  d={d}
                  pathLength={1}
                  style={{ animationDelay: `${LEAD + i * STEP}s, ${LEAD + i * STEP}s` }}
                />
              ))}
              {strokes.map((d, i) => {
                const start = strokeStart(d);
                return (
                  <circle
                    key={`d${i}`}
                    className="stroke-order__dot"
                    cx={start.x}
                    cy={start.y}
                    r={2.8}
                    style={{ animationDelay: `${LEAD + i * STEP}s` }}
                  />
                );
              })}
              {strokes.map((d, i) => {
                const at = numberPosition(d);
                return (
                  <text
                    key={`n${i}`}
                    className="stroke-order__number"
                    x={at.x}
                    y={at.y}
                    style={{ animationDelay: `${LEAD + i * STEP}s` }}
                  >
                    {i + 1}
                  </text>
                );
              })}
            </g>
          ) : (
            <text className="stroke-order__fallback" x={CANVAS / 2} y={CANVAS / 2}>
              {character}
            </text>
          )}
        </svg>
      </div>

      <figcaption className="stroke-order__caption">
        <span className="stroke-order__kicker">Stroke order</span>
        {state.kind === 'ready' ? (
          <>
            <span className="stroke-order__count">
              <span className="stroke-order__num">{count}</span> {count === 1 ? 'stroke' : 'strokes'}
            </span>
            <button
              type="button"
              className="button button--ghost button--small stroke-order__replay"
              onClick={() => setRun((n) => n + 1)}
            >
              <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
                <path d="M4.5 10a5.5 5.5 0 1 0 1.6-3.9M4.5 3.5v3h3" />
              </svg>
              Replay
            </button>
          </>
        ) : (
          <span className="stroke-order__note">
            {state.kind === 'loading'
              ? 'Loading…'
              : state.kind === 'offline'
                ? 'Shown once you are online; kept for offline after that.'
                : 'Not in the stroke data.'}
          </span>
        )}
      </figcaption>
    </figure>
  );
}
