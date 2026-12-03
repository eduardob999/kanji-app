import { useEffect, useState } from 'react';
import { isEcoSummary, type EcoSummary } from '../eco/contract';
import type { EcoItem } from '../domain/ecoSummary';
import { maybeWriteEcoSummary } from '../storage/ecoSummary';
import { previewLookup } from './fixtures';

/**
 * The Nexo summary writer, run against fixtures with the write captured
 * instead of sent. Shows the document it would write and whether it passes
 * the contract's validator, so the audit can check it without Firestore.
 */
export function EcoPreview() {
  const [written, setWritten] = useState<EcoSummary | null>(null);

  useEffect(() => {
    const items: EcoItem[] = [];
    for (let i = 0; i < 400; i += 1) {
      const s = previewLookup('kanji', `preview-${i}`);
      if (s?.dueAt && s.lastReviewedAt) {
        items.push({ due: s.dueAt.toMillis(), last: s.lastReviewedAt.toMillis(), reps: s.totalReps ?? 1 });
      }
    }
    void maybeWriteEcoSummary(
      'preview',
      'round-end',
      { appVersion: __APP_VERSION__ },
      {
        readItems: async () => items,
        write: async (_uid, summary) => {
          (window as unknown as { __ecoWritten?: EcoSummary }).__ecoWritten = summary;
          setWritten(summary);
        },
        now: () => Date.now(),
      },
    );
  }, []);

  return (
    <section className="card">
      <h1 className="card__title">Nexo summary</h1>
      <p className="card__body" data-testid="eco-valid">
        {written ? (isEcoSummary(written) ? 'valid: isEcoSummary true' : 'INVALID') : 'not written'}
      </p>
      <pre className="card__hint" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {written ? JSON.stringify({ ...written, dueSchedule: `${written.dueSchedule.length} buckets` }, null, 2) : ''}
      </pre>
    </section>
  );
}
