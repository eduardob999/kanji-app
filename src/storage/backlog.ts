import {
  deleteDoc,
  deleteField,
  doc,
  getDocFromCache,
  onSnapshot,
  serverTimestamp,
  setDoc,
  writeBatch,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  groupByBucket,
  parkPatch,
  unparkDue,
  type BacklogEntry,
  type BufferMeta,
  type BufferSetting,
} from '../domain/backlog';
import { isEcoStudyPlan, type EcoStudyPlan } from '../eco/contract';

/**
 * Storage for the backlog buffer (`domain/backlog.ts`) and the plan Nexo writes.
 *
 * - `users/{uid}/settings/kanjibaBuffer`: `{createdAt, perDay, total, since}`
 *   while a buffer is in force, `{off: true}` after Undo, absent otherwise.
 * - `users/{uid}/eco/plan`: written by Nexo only, read here.
 *
 * Writes are few and batched by review document. Parking a few thousand items
 * is one batch of at most 24 set-with-merge operations, because there are only
 * 24 review documents; the write quota is shared by several apps.
 */

const bufferDoc = (uid: string) => doc(db, 'users', uid, 'settings', 'kanjibaBuffer');
const planDoc = (uid: string) => doc(db, 'users', uid, 'eco', 'plan');

export function toBufferSetting(data: DocumentData | undefined): BufferSetting {
  if (!data) return null;
  if (data['off'] === true) return 'off';
  const { createdAt, perDay, total, since } = data as Record<string, unknown>;
  if (typeof createdAt !== 'number' || typeof perDay !== 'number' || typeof total !== 'number') return null;
  return { createdAt, perDay, total, ...(typeof since === 'number' ? { since } : {}) };
}

export function subscribeBufferSetting(
  uid: string,
  onChange: (setting: BufferSetting) => void,
): Unsubscribe {
  return onSnapshot(
    bufferDoc(uid),
    (snapshot) => onChange(toBufferSetting(snapshot.data())),
    (error) => {
      console.warn('[firestore] Buffer setting could not be read; no buffer applied.', error);
      onChange(null);
    },
  );
}

export function subscribePlan(uid: string, onChange: (plan: EcoStudyPlan | null) => void): Unsubscribe {
  return onSnapshot(
    planDoc(uid),
    (snapshot) => {
      const data = snapshot.data();
      onChange(isEcoStudyPlan(data) ? data : null);
    },
    (error) => {
      console.warn('[firestore] Study plan could not be read; using own pacing.', error);
      onChange(null);
    },
  );
}

/** Cache-only reads, for the Nexo summary writer, which never reads the server. */
export async function readBufferSettingFromCache(uid: string): Promise<BufferSetting> {
  try {
    return toBufferSetting((await getDocFromCache(bufferDoc(uid))).data());
  } catch {
    return null;
  }
}

export async function readPlanFromCache(uid: string): Promise<EcoStudyPlan | null> {
  try {
    const data = (await getDocFromCache(planDoc(uid))).data();
    return isEcoStudyPlan(data) ? data : null;
  } catch {
    return null;
  }
}

export async function writeBufferMeta(uid: string, meta: BufferMeta): Promise<void> {
  await setDoc(bufferDoc(uid), { ...meta, updatedAt: serverTimestamp() });
}

export async function clearBufferMeta(uid: string): Promise<void> {
  await deleteDoc(bufferDoc(uid));
}

/** Parks every candidate: one batch, one operation per review document touched. */
export async function parkItems(uid: string, candidates: readonly BacklogEntry[]): Promise<void> {
  if (candidates.length === 0) return;
  const batch = writeBatch(db);
  groupByBucket(candidates).forEach((entries, id) => {
    const items: Record<string, ReturnType<typeof parkPatch>> = {};
    for (const e of entries) items[e.itemId] = parkPatch(e);
    batch.set(doc(db, 'users', uid, 'reviews', id), { items, updatedAt: serverTimestamp() }, { merge: true });
  });
  await batch.commit();
}

/**
 * Undo buffer: every parked item gets its original due back, and the buffer is
 * switched off so the next launch does not build it again. One batch.
 */
export async function undoBuffer(uid: string, entries: readonly BacklogEntry[]): Promise<void> {
  const batch = writeBatch(db);
  groupByBucket(entries.filter((e) => e.parked)).forEach((group, id) => {
    const items: Record<string, unknown> = {};
    for (const e of group) items[e.itemId] = { due: unparkDue(e), parked: deleteField(), od: deleteField() };
    batch.set(doc(db, 'users', uid, 'reviews', id), { items, updatedAt: serverTimestamp() }, { merge: true });
  });
  batch.set(bufferDoc(uid), { off: true, updatedAt: serverTimestamp() });
  await batch.commit();
}

/** Turns the buffer back on after an Undo; the next launch rebuilds it if it is needed. */
export async function resumeBuffer(uid: string): Promise<void> {
  await deleteDoc(bufferDoc(uid));
}
