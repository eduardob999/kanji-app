import { deleteField, doc, onSnapshot, serverTimestamp, setDoc, type DocumentData, type Unsubscribe } from 'firebase/firestore';
import { db } from '../firebase';

/**
 * His own memory notes, at `users/{uid}/settings/kanjibaNotes`.
 *
 * `{ notes: { [itemId]: text }, updatedAt }`: one document for all of them, so
 * reading them is one read however many there are, and none again while nothing
 * has changed and the last listener closed under half an hour ago. Item ids are
 * the ones the review documents use, and one note serves an item however it is
 * asked.
 *
 * Offline, a save lands in the local cache at once and is sent later. Two
 * devices writing notes for different items both land, because a merge touches
 * only the entry it names. For the same item the write that reaches the server
 * last stands, and the sheet shows the other text if it arrives while a note is
 * being written.
 *
 * Size: a note is at most `NOTE_LONGEST` characters, so a thousand full ones in
 * Japanese are 900 kB, under the 1 MB limit, and two index entries each.
 */

export const NOTE_LONGEST = 300;

export type ItemNotes = ReadonlyMap<string, string>;

const notesDoc = (uid: string) => doc(db, 'users', uid, 'settings', 'kanjibaNotes');

export function toItemNotes(data: DocumentData | undefined): ItemNotes {
  const notes: unknown = data?.['notes'];
  if (!notes || typeof notes !== 'object') return new Map();
  return new Map(
    Object.entries(notes).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''),
  );
}

export function subscribeItemNotes(uid: string, onChange: (notes: ItemNotes) => void): Unsubscribe {
  return onSnapshot(
    notesDoc(uid),
    (snapshot) => onChange(toItemNotes(snapshot.data())),
    (error) => console.warn('[firestore] Memory notes could not be read.', error),
  );
}

/** Saves one note, or removes it when it is empty. Not awaited for the UI, like every write here. */
export async function saveItemNote(uid: string, itemId: string, text: string): Promise<void> {
  const note = text.trim().slice(0, NOTE_LONGEST);
  await setDoc(
    notesDoc(uid),
    { notes: { [itemId]: note === '' ? deleteField() : note }, updatedAt: serverTimestamp() },
    { merge: true },
  );
}
