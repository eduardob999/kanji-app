import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { Timestamp } from 'firebase/firestore';
import {
  EMPTY_SNAPSHOT,
  backlogEntries,
  isKnown,
  lookupReview,
  subscribeReviewStates,
  type ReviewSnapshot,
} from '../storage/reviewState';
import { subscribeBufferSetting, subscribePlan } from '../storage/backlog';
import type { ReviewLookup } from '../domain/sessionPlanner';
import {
  computeBacklog,
  fallbackCapacity,
  memoryKey,
  type BacklogEntry,
  type BacklogView,
  type BufferSetting,
} from '../domain/backlog';
import { planFor, type EcoAppPlan, type EcoStudyPlan } from '../eco/contract';
import { isPreview, previewBacklog, previewEntries, previewLookup, previewPlan } from '../preview/fixtures';
import { describeFailure } from '../domain/failure';
import { useToday } from './useToday';

export interface ReviewStates {
  snapshot: ReviewSnapshot;
  /**
   * The planner's view of the same data, **after the backlog buffer**: a held
   * memory answers with the day it will be released rather than its stored
   * due date, so every count, the practice queue and pacing see the same
   * buffered day. See `domain/backlog.ts`.
   */
  lookup: ReviewLookup;
  /** The stored states, unbuffered. */
  rawLookup: ReviewLookup;
  /** The buffer's numbers, or null until its setting has been read. */
  backlog: BacklogView | null;
  /** Every stored memory as plain numbers (what `backlog` was built from). */
  entries: readonly BacklogEntry[];
  /** The buffer setting as stored; undefined until read. */
  bufferSetting: BufferSetting | undefined;
  /** Nexo's plan for Kanjiba today, or null (own pacing). */
  plan: EcoAppPlan | null;
  /** No snapshot has arrived yet. What a spinner should watch. */
  loading: boolean;
  /**
   * The lookup can be trusted to say what has *not* been reviewed.
   *
   * Stricter than `!loading`, and the distinction is the whole point. The first
   * snapshot may be the bootstrap cache read, which comes back empty on a cold
   * cache — no history on this device yet, or a browser where IndexedDB
   * persistence was refused and every reload starts cold. Empty and unseen are
   * the same value to `lookup`, so anything that reads a null as "never
   * studied" must wait for this instead: planning a round against a cold cache
   * offers the first words of N5 to someone who has answered them all, and
   * grading one of those answers writes a fresh schedule over a real memory.
   *
   * Satisfied by an answer from the server or by anything stored on the phone,
   * and by nothing else. Time passing used to count, and on a slow connection
   * that is how a new phone graded over memories it had not read yet. An
   * account with no history is told so by the server, once.
   */
  ready: boolean;
  /** Still not known after a fair wait, so the screen says why instead of only waiting. */
  slow: boolean;
  error: string | null;
}

/**
 * How long to wait for the listener before the screen says that it is waiting.
 *
 * Long enough for a round trip on a poor connection, short enough that nobody
 * is left staring at a spinner. Only ever reached when the
 * cache was cold *and* the listener has said nothing, which is the first launch
 * on a device and nothing else.
 */
const SETTLE_MS = 3_000;

/**
 * Live review state for the signed-in user.
 *
 * One subscription for the whole app rather than one per quiz: it is 24
 * documents, every screen wants some of it, and Firestore de-duplicates
 * nothing for us if we ask twice.
 */
export function useReviewStates(user: User): ReviewStates {
  const [snapshot, setSnapshot] = useState<ReviewSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [settled, setSettled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bufferSetting, setBufferSetting] = useState<BufferSetting | undefined>(undefined);
  // Yesterday's plan and yesterday's releases end with the day, on a screen left open too.
  const today = useToday();
  const [studyPlan, setStudyPlan] = useState<EcoStudyPlan | null>(null);

  /*
   * The preview harness has no Firestore, so every screen that reads review
   * state used to render as a brand-new account: empty bars, no streak, no
   * sticking points, nothing due. Which meant the parts of those screens that
   * only exist when there *is* data had never been looked at.
   *
   * `import.meta.env.DEV` is a compile-time constant, so this branch and the
   * fixture behind it are eliminated from a production build.
   */
  const previewing = import.meta.env.DEV && isPreview();

  useEffect(() => {
    if (previewing) {
      setLoading(false);
      setSettled(true);
      return;
    }

    setSnapshot(EMPTY_SNAPSHOT);
    setLoading(true);
    setSettled(false);
    setError(null);

    const timer = setTimeout(() => setSettled(true), SETTLE_MS);

    const unsubscribe = subscribeReviewStates(
      user.uid,
      (next) => {
        setSnapshot(next);
        setLoading(false);
      },
      (subscriptionError) => {
        setError(
          describeFailure(subscriptionError, 'Your progress could not be read from the server.'),
        );
        setLoading(false);
        // Nothing further is coming. Waiting on it would strand every screen
        // that holds off until the state is trustworthy.
        setSettled(true);
      },
    );

    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [previewing, user.uid]);

  /*
   * The buffer setting and Nexo's plan: one small document each. Firestore
   * shares a listener between identical queries, so every screen that calls
   * this hook costs the same two reads.
   */
  useEffect(() => {
    if (previewing) return;
    setBufferSetting(undefined);
    const stopBuffer = subscribeBufferSetting(user.uid, setBufferSetting);
    const stopPlan = subscribePlan(user.uid, setStudyPlan);
    return () => {
      stopBuffer();
      stopPlan();
    };
  }, [previewing, user.uid]);

  const rawLookup = useCallback<ReviewLookup>(
    (mode, itemId) =>
      previewing ? previewLookup(mode, itemId) : lookupReview(snapshot, mode, itemId),
    [previewing, snapshot],
  );

  const entries = useMemo(() => (previewing ? previewEntries() : backlogEntries(snapshot)), [previewing, snapshot]);

  const plan = useMemo(
    () => (previewing ? previewPlan() : planFor(studyPlan, 'kanjiba', Date.now())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [previewing, studyPlan, today],
  );

  const backlog = useMemo<BacklogView | null>(() => {
    if (previewing) return previewBacklog();
    if (bufferSetting === undefined) return null;
    return computeBacklog(
      entries,
      bufferSetting,
      { plan: plan?.maxItems ?? null, fallback: fallbackCapacity(entries) },
      new Date(),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bufferSetting, entries, plan, previewing, today]);

  const lookup = useCallback<ReviewLookup>(
    (mode, itemId) => {
      const state = rawLookup(mode, itemId);
      const shown = state && backlog?.hidden.get(memoryKey(mode, itemId));
      if (!state || shown === undefined || shown === null) return state;
      return {
        ...state,
        dueAt: Timestamp.fromMillis(shown),
        ...(state.dueAt ? { realDueAt: state.dueAt } : {}),
      };
    },
    [backlog, rawLookup],
  );

  // The buffer setting has to be in too, or a count taken now would be the
  // unbuffered pile. `settled` is the same offline escape hatch as above.
  const ready =
    previewing ||
    (!loading &&
      isKnown(snapshot) &&
      (bufferSetting !== undefined || settled));
  const slow = !previewing && settled && !isKnown(snapshot);

  return useMemo(
    () => ({
      snapshot,
      lookup,
      rawLookup,
      backlog,
      entries,
      bufferSetting: previewing ? null : bufferSetting,
      plan,
      loading,
      ready,
      slow,
      error,
    }),
    [snapshot, lookup, rawLookup, backlog, entries, bufferSetting, plan, loading, ready, slow, error, previewing],
  );
}
