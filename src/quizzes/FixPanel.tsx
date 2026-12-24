import { useCallback, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Versus } from '../components/Versus';
import { confusionsFor, type ConfusionIndex } from '../domain/confusions';
import { buildFixQueue, fixModes } from '../domain/fixDrill';
import { fixSkill } from '../domain/navigation';
import type { Candidate, PlannedQuestion, ReviewLookup } from '../domain/sessionPlanner';
import { useReviewStates } from '../hooks/useReviewStates';
import { wrongAnswers } from '../storage/wrongAnswers';
import { QuizFrame } from './QuizFrame';
import { loadConfusions } from './confusionSource';
import { loadQuizSource } from './source';

/** Side by side after a miss: what was answered if it can be told, then the nearest. */
const COMPARED = 2;

/**
 * A short round of sticking points, mixed with what they get mixed up with.
 *
 * What it may ask and why is in `domain/fixDrill.ts`. Neither `onPlanned` nor
 * `onFinished` is passed, which is what keeps the ration out of it.
 */
export function FixPanel({ user }: { user: User }) {
  const [skill] = useState(() => fixSkill(window.location.hash));
  const { lookup } = useReviewStates(user);
  const lookupRef = useRef(lookup);
  lookupRef.current = lookup;
  const indexRef = useRef<ConfusionIndex | null>(null);

  const loadQuiz = useCallback(async () => {
    const [source, index] = await Promise.all([loadQuizSource(fixModes(skill), null), loadConfusions()]);
    indexRef.current = index;
    return source;
  }, [skill]);

  const buildQueue = useCallback(
    (candidates: readonly Candidate[], states: ReviewLookup, now: Date) =>
      buildFixQueue(candidates, states, now, ({ item, mode }) =>
        indexRef.current
          ? confusionsFor(item, mode, indexRef.current, {
              answered: wrongAnswers(user.uid, mode, item.id),
              met: (id) => states(mode, id) !== null,
              // Deep enough to find one that has been met.
              limit: 12,
            })
          : [],
      ),
    [user.uid],
  );

  const renderMiss = useCallback(
    ({ item, mode }: PlannedQuestion, given: string) => {
      const index = indexRef.current;
      if (!index) return null;
      const confusions = confusionsFor(item, mode, index, {
        // This answer is already on the list by the next render; ahead of it here
        // so the comparison never starts with an older one.
        answered: [given, ...wrongAnswers(user.uid, mode, item.id)].filter(Boolean),
        met: (id) => lookupRef.current(mode, id) !== null,
        limit: COMPARED,
      });
      return confusions.map((other) => (
        <Versus key={other.item.id} item={item} other={other} looks={index.looks} kanji={index.kanji} />
      ));
    },
    [user.uid],
  );

  return (
    <QuizFrame
      user={user}
      loadQuiz={loadQuiz}
      buildQueue={buildQueue}
      returnMisses
      renderMiss={renderMiss}
      recapTitle="Sticking points drilled"
      emptyTitle="Nothing to fix"
      emptyBody="No item in your current reviews keeps slipping. Parked ones come back with your new words."
    />
  );
}
