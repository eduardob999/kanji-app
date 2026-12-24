import { collection, doc, getDocsFromCache, setDoc, type DocumentData } from 'firebase/firestore';
import { db } from '../firebase';
import { buildEcoSummary, sameSummary, type EcoItem } from '../domain/ecoSummary';
import { computeBacklog, fallbackCapacity, memoryKey, type BacklogEntry, type BufferSetting } from '../domain/backlog';
import { isLevel } from '../domain/items';
import { parseBucketId } from '../domain/modes';
import { mergeHistory } from '../domain/ecoInsight';
import { isEcoSummary, planFor, readInsight, type EcoStudyPlan, type EcoSummary } from '../eco/contract';
import { nextStudyStep, publishNextStep, showDueBadge } from '../eco/nextStep';
import { noteToday } from '../eco/today';
import { knownHistory } from './historyMemo';
import { readBufferSettingFromCache, readPlanFromCache } from './backlog';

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
export function ecoItemsFromBuckets(docs: { id?: string; data: () => DocumentData | undefined }[]): EcoItem[] {
  const out: EcoItem[] = [];
  for (const bucket of docs) {
    const items = bucket.data()?.['items'];
    if (typeof items !== 'object' || items === null) continue;
    const parsed = bucket.id ? parseBucketId(bucket.id) : null;
    const level = parsed && isLevel(parsed.level) ? parsed.level : null;
    for (const [itemId, stored] of Object.entries(items as Record<string, unknown>)) {
      if (typeof stored !== 'object' || stored === null) continue;
      const v = stored as Record<string, unknown>;
      const due = v['due'];
      const last = v['last'];
      if (typeof due !== 'number' || typeof last !== 'number') continue;
      const item: EcoItem = { due, last, reps: typeof v['r'] === 'number' ? v['r'] : 1 };
      if (typeof v['l'] === 'number') item.lapses = v['l'];
      if (parsed && level && typeof v['s'] === 'number') {
        const entry: BacklogEntry = { mode: parsed.mode, itemId, level, s: v['s'], due, last };
        if (typeof v['i'] === 'number') entry.i = v['i'];
        if (v['parked'] === true) entry.parked = true;
        if (typeof v['od'] === 'number') entry.od = v['od'];
        item.entry = entry;
      }
      out.push(item);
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
  /** The buffer setting and Nexo's plan, from the local cache. Absent means neither. */
  readBuffer?: (uid: string) => Promise<{ setting: BufferSetting; plan: EcoStudyPlan | null }>;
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
  async readBuffer(uid) {
    const [setting, plan] = await Promise.all([readBufferSettingFromCache(uid), readPlanFromCache(uid)]);
    return { setting, plan };
  },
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

    // The buffered day (CONTRACT 10.4): held memories carry their release
    // date, so `dueNow` and the hourly schedule are what Kanjiba itself shows.
    const entries = items.flatMap((i) => (i.entry ? [i.entry] : []));
    const { setting, plan } = deps.readBuffer ? await deps.readBuffer(uid) : { setting: null, plan: null };
    const appPlan = planFor(plan, 'kanjiba', now);
    let shown = items;
    let backlog: Parameters<typeof buildEcoSummary>[0]['backlog'];
    if (entries.length > 0) {
      const view = computeBacklog(
        entries,
        setting,
        { plan: appPlan?.maxItems ?? null, fallback: fallbackCapacity(entries) },
        new Date(now),
      );
      shown = items.map((item) => {
        const held = item.entry ? view.hidden.get(memoryKey(item.entry.mode, item.entry.itemId)) : undefined;
        return held === undefined ? item : { ...item, due: held };
      });
      backlog = {
        buffered: view.buffered,
        clearBy: view.clearBy,
        planTarget: appPlan ? appPlan.maxItems : null,
        planDay: appPlan && plan ? plan.day : null,
        noNew: appPlan?.maxNew === 0 || (view.newFrom === 'parked' && view.parked === 0),
      };
    }

    const memo = readMemo();
    const built = buildEcoSummary(
      {
        items: shown,
        log: items.map((i) => i.last),
        history: knownHistory(uid),
        appVersion: options.appVersion,
        ...(options.newPerDay !== undefined ? { newPerDay: options.newPerDay } : {}),
        ...(backlog ? { backlog } : {}),
      },
      new Date(now),
    );
    // The document replaces the last one whole, so days this launch did not
    // load are carried over from what this device last wrote.
    const last = readInsight(memo?.last);
    const history = mergeHistory(last.history, built.history);
    const accuracy30 = built.accuracy30 ?? last.accuracy30;
    const summary = {
      ...built,
      ...(history.length > 0 ? { history } : {}),
      ...(built.history || accuracy30 !== null ? { accuracy30 } : {}),
    };
    if (isEcoSummary(summary) && typeof window !== 'undefined') {
      // Local only, written or not: the icon count and the way on to JLPT once today's block is done.
      showDueBadge(summary.dueNow);
      noteToday('kanjiba', summary.todayDone ?? 0, summary.todayTarget ?? 0, now);
      publishNextStep(nextStudyStep(summary, plan, now));
    }
    if (!isEcoSummary(summary) || !shouldWriteEco(reason, memo, summary, now)) return null;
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
