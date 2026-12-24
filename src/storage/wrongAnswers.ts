import type { ReviewMode } from '../domain/modes';

/**
 * What was answered instead, for the comparisons in Sticking points.
 *
 * The review log keeps the grade of an answer and not its text, and its layout
 * is fixed, so this is kept on the device and nowhere else: a small, capped list
 * in localStorage, no Firestore reads or writes. Losing it costs a comparison,
 * never a schedule, so every failure here is silent.
 */

/** Different wrong answers kept per memory, newest first. */
const PER_ITEM = 4;
/** Memories kept, oldest dropped first. About 40 kB at the most. */
const ITEMS = 400;
/** Longer than any word in the corpus; a pasted paragraph is not a confusion. */
const LONGEST = 24;

type Stored = Record<string, string[]>;

const keyFor = (uid: string) => `kanjiba.wrong.${uid}`;
const memory = (mode: ReviewMode, itemId: string) => `${mode}:${itemId}`;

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

export function wrongAnswers(uid: string, mode: ReviewMode, itemId: string): string[] {
  const list: unknown = read(uid)[memory(mode, itemId)];
  return Array.isArray(list) ? list.filter((text): text is string => typeof text === 'string') : [];
}

export function rememberWrongAnswer(uid: string, mode: ReviewMode, itemId: string, given: string): void {
  if (given.length > LONGEST) return;
  const stored = read(uid);
  const key = memory(mode, itemId);
  const rest = wrongAnswers(uid, mode, itemId).filter((text) => text !== given);
  // Taken out and put back, so key order is the order they were last missed in.
  delete stored[key];
  stored[key] = [given, ...rest].slice(0, PER_ITEM);
  const keys = Object.keys(stored);
  for (const old of keys.slice(0, Math.max(0, keys.length - ITEMS))) delete stored[old];
  write(uid, stored);
}

/** Undo: that answer was a slip and says nothing. */
export function forgetAnswer(uid: string, mode: ReviewMode, itemId: string, given: string): void {
  const stored = read(uid);
  const key = memory(mode, itemId);
  const rest = wrongAnswers(uid, mode, itemId).filter((text) => text !== given);
  if (rest.length > 0) stored[key] = rest;
  else delete stored[key];
  write(uid, stored);
}
