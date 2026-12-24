/**
 * What each study app has done today, kept on the device for the other one (CONTRACT 13). The apps share an address, so
 * they share localStorage, and passing this along costs no database read. On another device it is simply unknown.
 * The same file in kanji-app and jlpt-app.
 */
export type StudyApp = 'kanjiba' | 'jlpt';
export interface DoneToday {
  done: number;
  target: number;
}
const KEY = 'eco:today';

const dayOf = (now: number): string => new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' });

function read(now: number): Partial<Record<StudyApp, DoneToday>> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { day?: unknown; apps?: unknown } | null;
    return v && v.day === dayOf(now) && v.apps && typeof v.apps === 'object' ? (v.apps as Partial<Record<StudyApp, DoneToday>>) : {};
  } catch {
    return {};
  }
}

/** Notes how far this app is today. A new day starts empty. */
export function noteToday(app: StudyApp, done: number, target: number, now: number): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ day: dayOf(now), apps: { ...read(now), [app]: { done, target } } }));
  } catch {
    /* storage blocked: the other app does not know, and offers its step anyway */
  }
}

/** Questions still to answer in an app planned for `planned` today: 0 when it is done, all of them when nothing is known. */
export function leftToday(app: StudyApp, planned: number, now: number): number {
  const t = read(now)[app];
  if (!t || typeof t.done !== 'number' || typeof t.target !== 'number') return planned;
  return Math.max(0, t.target - t.done);
}
