import { useState } from 'react';
import type { User } from 'firebase/auth';
import { shortDate, type BacklogEntry, type BacklogView } from '../domain/backlog';
import { resumeBuffer, undoBuffer } from '../storage/backlog';
import { isPreview } from '../preview/fixtures';

/**
 * The backlog buffer, in Progress: what is due today, what is held, what is
 * parked, how fast it comes back, and the way out of it.
 *
 * "Undo buffer" puts every parked item back on its original due date and turns
 * the buffer off, so the full pile is due again. It asks first, because the
 * screen it leads to is five thousand reviews long.
 */
export function BacklogSection({
  user,
  view,
  entries,
}: {
  user: User;
  view: BacklogView;
  entries: readonly BacklogEntry[];
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const previewing = import.meta.env.DEV && isPreview();

  const run = (action: () => Promise<void>) => {
    setConfirming(false);
    if (previewing) return;
    setBusy(true);
    // Offline the promise waits for the server; the cache already has it.
    void action()
      .catch((error: unknown) => console.error('[backlog] Change did not reach the server.', error))
      .finally(() => setBusy(false));
  };

  if (view.off) {
    return (
      <>
        <h2 className="card__subtitle">Backlog</h2>
        <p className="card__body">
          The buffer is off: everything due is shown as due, and nothing is parked.
        </p>
        <button
          type="button"
          className="button button--ghost button--block"
          disabled={busy}
          onClick={() => run(() => resumeBuffer(user.uid))}
        >
          Turn the buffer back on
        </button>
      </>
    );
  }

  return (
    <>
      <h2 className="card__subtitle">Backlog</h2>
      <div className="tally">
        <div className="tally__figure">
          <span className="tally__number">{view.dueToday.toLocaleString()}</span>
          <span className="tally__label">due today</span>
        </div>
        <div className="tally__figure tally__figure--muted">
          <span className="tally__number">{view.buffered.toLocaleString()}</span>
          <span className="tally__label">in buffer</span>
        </div>
        <div className="tally__figure tally__figure--muted">
          <span className="tally__number">{view.parked.toLocaleString()}</span>
          <span className="tally__label">parked</span>
        </div>
      </div>
      <p className="card__body">
        {view.active
          ? `${view.perDay.toLocaleString()} released a day${
              view.clearBy ? `, clear by ${shortDate(view.clearBy)}` : ''
            }.`
          : 'Nothing is held back today.'}
      </p>
      {view.twinsHeld > 0 || view.parked > 0 ? (
        <p className="card__hint backlog__hint">
          {view.twinsHeld > 0
            ? `${view.twinsHeld.toLocaleString()} held are the other side of a word already due. `
            : ''}
          {view.parked > 0 ? 'Parked items were long forgotten and return as new material.' : ''}
        </p>
      ) : null}

      {confirming ? (
        <div className="notice notice--warn" role="alertdialog" aria-label="Undo buffer">
          <p className="backlog__confirm">
            Every parked item goes back to its original date and the buffer turns off, so
            everything overdue is due today. Memory state is not touched.
          </p>
          <div className="backlog__actions">
            <button
              type="button"
              className="button button--primary"
              onClick={() => run(() => undoBuffer(user.uid, entries))}
            >
              Undo buffer
            </button>
            <button type="button" className="button button--ghost" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="button button--ghost button--block"
          disabled={busy}
          onClick={() => setConfirming(true)}
        >
          Undo buffer
        </button>
      )}
    </>
  );
}
