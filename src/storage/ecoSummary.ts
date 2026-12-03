import { collection, doc, getDocsFromCache, setDoc, type DocumentData } from 'firebase/firestore';
import { db } from '../firebase';
import { buildEcoSummary, sameSummary, type EcoItem } from '../domain/ecoSummary';
import { isEcoSummary, type EcoSummary } from '../eco/contract';

/**
 * Writes `users/{uid}/eco/kanjiba`, the summary Nexo shows (CONTRACT 3.4).
 *
 * **It never reads the server.** The schedule comes from the local Firestore
 * cache (`getDocsFromCache`, which is not billed), and when the last write
 * happened is remembered in localStorage rather than read back from the
 * document. The read quota is shared by every app on the project and ran out
 * twice in November; this feature adds writes only, at most one per ten
 * minutes except at the end of a round.
 *
 * When to write:
 * - `round-end`: a practice round finished. Always, unless nothing changed.
 * - `open`: the first render after sign-in, if this device last wrote more
 *   than six hours ago (or never).
 * - `hidden`: the page was hidden and the summary differs from the last one
 *   written.
 */

export type EcoWriteReason = 'round-end' | 'open' | 'hidden';

export const ECO_THROTTLE_MS = 10 * 60_000;
export const ECO_STALE_OPEN_MS = 6 * 3_600_000;
const MEMO_KEY = 'kanjiba:eco-summary';

interface Memo {
  at: number;
  last: EcoSummary | null;
}

/** Whether to write, given what this device last wrote. Pure. */
export function shouldWriteEco(reason: EcoWriteReason, memo: Memo | null, next: EcoSummary, now: number): boolean {
  const changed = !memo?.last || !sameSummary(memo.last, next);
  if (!changed) return reason === 'open' && (!memo || now - memo.at > ECO_STALE_OPEN_MS);
  if (reason === 'round-end') return true;
  const since = memo ? now - memo.at : Infinity;
  if (since < ECO_THROTTLE_MS) return false;
  if (reason === 'open') return since > ECO_STALE_OPEN_MS || !memo;
  return true;
}

/** The schedule as plain numbers, from review bucket documents. */
export function ecoItemsFromBuckets(docs: { data: () => DocumentData | undefined }[]): EcoItem[] {
  const out: EcoItem[] = [];
  for (const bucket of docs) {
    const items = bucket.data()?.['items'];
    if (typeof items !== 'object' || items === null) continue;
    for (const stored of Object.values(items as Record<string, unknown>)) {
      if (typeof stored !== 'object' || stored === null) continue;
      const v = stored as Record<string, unknown>;
      if (typeof v['due'] !== 'number' || typeof v['last'] !== 'number') continue;
      out.push({ due: v['due'], last: v['last'], reps: typeof v['r'] === 'number' ? v['r'] : 1 });
    }
  }
  return out;
}

function readMemo(): Memo | null {
  try {
    const raw = localStorage.getItem(MEMO_KEY);
    if (!raw) return null;
    const memo = JSON.parse(raw) as Memo;
    return typeof memo.at === 'number' ? { at: memo.at, last: isEcoSummary(memo.last) ? memo.last : null } : null;
  } catch {
    return null;
  }
}

function writeMemo(memo: Memo): void {
  try {
    localStorage.setItem(MEMO_KEY, JSON.stringify(memo));
  } catch {
    // Private mode or a full quota: the throttle then resets per page load, still bounded by the reasons above.
  }
}

export interface EcoWriterDeps {
  /** Reads the schedule from the local cache. Returns null when the cache is cold. */
  readItems: (uid: string) => Promise<EcoItem[] | null>;
  write: (uid: string, summary: EcoSummary) => Promise<void>;
  now: () => number;
}

const firestoreDeps: EcoWriterDeps = {
  async readItems(uid) {
    const cached = await getDocsFromCache(collection(db, 'users', uid, 'reviews'));
    // A cold cache answers empty, which would publish "nothing studied" over a
    // real summary. Say nothing until the listener has filled the cache.
    return cached.empty ? null : ecoItemsFromBuckets(cached.docs);
  },
  async write(uid, summary) {
    await setDoc(doc(db, 'users', uid, 'eco', 'kanjiba'), summary);
  },
  now: () => Date.now(),
};

/**
 * Builds the summary from local state and writes it if the policy says so.
 * Returns the summary written, or null. Never throws: this is a courtesy to
 * another app and must not disturb a round.
 */
export async function maybeWriteEcoSummary(
  uid: string,
  reason: EcoWriteReason,
  options: { newPerDay?: number; appVersion: string },
  deps: EcoWriterDeps = firestoreDeps,
): Promise<EcoSummary | null> {
  try {
    const items = await deps.readItems(uid);
    if (!items) return null;
    const now = deps.now();
    const summary = buildEcoSummary(
      {
        items,
        log: items.map((i) => i.last),
        appVersion: options.appVersion,
        ...(options.newPerDay !== undefined ? { newPerDay: options.newPerDay } : {}),
      },
      new Date(now),
    );
    if (!isEcoSummary(summary) || !shouldWriteEco(reason, readMemo(), summary, now)) return null;
    writeMemo({ at: now, last: summary });
    // Not awaited for the caller's sake: offline, the promise stays pending
    // until the server acknowledges, and the cache already holds the write.
    void deps.write(uid, summary).catch((error: unknown) => {
      console.warn('[eco] Summary write failed; it will be retried on the next trigger.', error);
    });
    return summary;
  } catch (error) {
    console.warn('[eco] Summary not built.', error);
    return null;
  }
}
