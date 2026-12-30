/**
 * The state each answer on this device produced, for a week.
 *
 * One item is one map entry on the account and the last write to arrive wins,
 * so an answer given offline and sent later can put an item back behind a newer
 * answer from another device. The device that gave the newer one puts it back
 * when it next hears from the server (`reviewState.ts`). On the device only:
 * losing it costs a review that comes round early, never an answer.
 */
const KEEP_MS = 7 * 86_400_000;
/** About 100 kB at the most. */
const ITEMS = 800;

export interface OwnAnswer {
  /** The document it lives in. */
  bucket: string;
  itemId: string;
  /** The stored form, whose `last` is when it was answered. */
  state: { last: number };
}

type Stored = Record<string, OwnAnswer>;

const keyFor = (uid: string) => `kanjiba.answers.${uid}`;
const slot = (bucket: string, itemId: string) => `${bucket}/${itemId}`;

function read(uid: string): Stored {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(keyFor(uid)) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Stored) : {};
  } catch {
    return {};
  }
}

function write(uid: string, stored: Stored): void {
  try {
    localStorage.setItem(keyFor(uid), JSON.stringify(stored));
  } catch {
    // Full or refused. See above.
  }
}

export function ownAnswers(uid: string): OwnAnswer[] {
  return Object.values(read(uid)).filter((a) => typeof a?.state?.last === 'number');
}

export function rememberOwnAnswer(uid: string, answer: OwnAnswer): void {
  const stored = read(uid);
  const key = slot(answer.bucket, answer.itemId);
  // Taken out and put back, so key order is the order they were answered in.
  delete stored[key];
  stored[key] = answer;
  const keys = Object.keys(stored);
  const oldest = answer.state.last - KEEP_MS;
  keys.forEach((k, i) => {
    if (i < keys.length - ITEMS || !((stored[k]?.state?.last ?? 0) >= oldest)) delete stored[k];
  });
  write(uid, stored);
}

export function forgetOwnAnswer(uid: string, bucket: string, itemId: string): void {
  const stored = read(uid);
  if (!(slot(bucket, itemId) in stored)) return;
  delete stored[slot(bucket, itemId)];
  write(uid, stored);
}
