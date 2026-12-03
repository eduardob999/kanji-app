import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ECO_APPS, ECO_FIREBASE_VERSION, dueAt, isEcoSummary, type EcoSummary } from './contract';

// Nexo and Kanjiba share one origin, one Firebase project and so one Firestore
// IndexedDB cache. An older SDK cannot be trusted with a cache a newer one wrote,
// so both apps pin the same exact version (CONTRACT 2.1).
describe('eco contract', () => {
  it('pins firebase exactly to ECO_FIREBASE_VERSION, in package.json and installed', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    expect(pkg.dependencies.firebase).toBe(ECO_FIREBASE_VERSION);
    const installed = JSON.parse(
      readFileSync(new URL('../../node_modules/firebase/package.json', import.meta.url), 'utf8'),
    );
    expect(installed.version).toBe(ECO_FIREBASE_VERSION);
  });

  it('validates a summary and counts what has fallen due since it was written', () => {
    const s: EcoSummary = {
      v: 1, app: 'kanjiba', updatedAt: 1000, appVersion: '0.1.0', dueNow: 3,
      dueSchedule: [{ at: 2000, n: 2 }, { at: 3000, n: 5 }],
      newToday: 0, doneToday: 0, streakDays: 0, lastAnswerAt: null, headline: 'x',
      primary: { label: 'Study', href: `${ECO_APPS.kanjiba.base}?from=nexo#/study.practice` }, links: [],
    };
    expect(isEcoSummary(s)).toBe(true);
    expect(isEcoSummary({ ...s, primary: { label: 'x', href: 'https://evil.example/' } })).toBe(false);
    expect(dueAt(s, 2500)).toBe(5);
    expect(dueAt(s, 3000)).toBe(10);
  });
});
