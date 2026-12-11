import { useEffect, useRef } from 'react';
import type { User } from 'firebase/auth';
import { parkCandidates } from '../domain/backlog';
import { clearBufferMeta, parkItems, writeBufferMeta } from '../storage/backlog';
import { isPreview } from '../preview/fixtures';
import { useReviewStates } from './useReviewStates';

/**
 * Keeps the backlog buffer's stored half current, from the shell.
 *
 * Two kinds of write, both rare:
 *
 * 1. **Parking** (`domain/backlog.ts`, rule 2), once per launch at most, as
 *    one batch with one operation per review document. Idempotent: a parked
 *    item is never a candidate again, so running it twice parks nothing new.
 * 2. **The buffer meta**: created when the pile first exceeds three days of
 *    work, rebased when Nexo's daily budget changes, removed once the backlog
 *    is gone. Each at most once per launch.
 *
 * Only against state the server has confirmed: a snapshot that is live, not
 * from the cache and with nothing pending. Parking from a stale cache could
 * overwrite a review made on another device, so offline it simply waits; the
 * buffered view itself needs no write and works offline from the start.
 */
export function useBacklogMaintenance(user: User): void {
  const { snapshot, entries, backlog, bufferSetting } = useReviewStates(user);
  const parked = useRef(false);
  const written = useRef(new Set<string>());

  useEffect(() => {
    if (import.meta.env.DEV && isPreview()) return;
    if (!snapshot.live || snapshot.fromCache || snapshot.hasPendingWrites) return;
    if (bufferSetting === undefined || bufferSetting === 'off') return;

    const candidates = parkCandidates(entries, new Date());
    if (candidates.length > 0) {
      if (parked.current) return;
      parked.current = true;
      void parkItems(user.uid, candidates).catch((error: unknown) => {
        console.warn('[backlog] Parking did not reach the server.', error);
      });
      return;
    }

    const write = backlog?.write;
    if (!write) return;
    const key = write.kind === 'clear' ? 'clear' : `${write.kind}:${write.meta.perDay}`;
    if (written.current.has(key)) return;
    written.current.add(key);

    const done = write.kind === 'clear' ? clearBufferMeta(user.uid) : writeBufferMeta(user.uid, write.meta);
    void done.catch((error: unknown) => {
      console.warn('[backlog] Buffer setting did not reach the server.', error);
    });
  }, [backlog, bufferSetting, entries, snapshot, user.uid]);
}
