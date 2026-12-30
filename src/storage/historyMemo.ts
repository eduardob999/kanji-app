import type { AnswerRecord } from '../domain/studyStats';

/**
 * The review log as this session already knows it.
 *
 * Reading the log is one billed read per day studied, so screens that merely
 * want to mention it (the end-of-round recap, the summary written for Nexo) use
 * what Practice or Progress has already loaded, with this session's own answers
 * added as they are given. Null means nobody has loaded it, and the caller goes
 * without.
 */

let known: { uid: string; records: AnswerRecord[] } | null = null;

export function rememberHistory(uid: string, records: readonly AnswerRecord[]): void {
  known = { uid, records: [...records] };
}

export function rememberAnswer(uid: string, record: AnswerRecord): void {
  if (known?.uid === uid) known.records.push(record);
}

/** An undone answer. */
export function forgetAnswerAt(uid: string, at: number, itemId: string): void {
  if (known?.uid === uid) known.records = known.records.filter((r) => r.at !== at || r.itemId !== itemId);
}

export function knownHistory(uid: string): readonly AnswerRecord[] | null {
  return known?.uid === uid ? known.records : null;
}
