import { useEffect, useRef } from 'react';
import type { User } from 'firebase/auth';
import type { UserProfile } from '../types';
import { maybeWriteEcoSummary, type EcoWriteReason } from '../storage/ecoSummary';

/**
 * Keeps `users/{uid}/eco/kanjiba` current for Nexo, from the shell.
 *
 * A round's end is seen through the profile the shell already subscribes to:
 * `finishSession` marks `kanjiba.session.finished`, so this needs no hook into
 * the quiz screens and no listener of its own.
 */
export function useEcoSummary(user: User, profile: UserProfile | null): void {
  const appetite = profile?.kanjiba.appetite;
  const finished = profile?.kanjiba.session?.finished === true;
  const startedAt = profile?.kanjiba.session?.startedAt?.toMillis?.() ?? null;
  const optionsRef = useRef({ appVersion: __APP_VERSION__, ...(appetite !== undefined ? { newPerDay: appetite } : {}) });
  optionsRef.current = { appVersion: __APP_VERSION__, ...(appetite !== undefined ? { newPerDay: appetite } : {}) };

  const run = (reason: EcoWriteReason) => void maybeWriteEcoSummary(user.uid, reason, optionsRef.current);

  // First render after sign-in, once the profile (and so the appetite) is known.
  const opened = useRef(false);
  useEffect(() => {
    if (!profile || opened.current) return;
    opened.current = true;
    // After the first paint and the review listener have had their turn.
    const timer = window.setTimeout(() => run('open'), 4_000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, user.uid]);

  // A round finishing. Keyed on the finished round's timestamp so one round
  // writes once, and the round already finished when the profile first
  // arrives is a baseline, not a round ending now.
  const roundKey = finished && startedAt !== null ? String(startedAt) : null;
  const seenRound = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!profile) return;
    if (seenRound.current === undefined) {
      seenRound.current = roundKey;
      return;
    }
    if (roundKey === null || roundKey === seenRound.current) return;
    seenRound.current = roundKey;
    run('round-end');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, roundKey, user.uid]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') run('hidden');
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.uid]);
}
