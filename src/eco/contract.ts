// eco-contract v1. Canonical: PM/projects/ecosystem/CONTRACT.md section 3. Do not edit here.
// eco-contract v1
export const ECO_CONTRACT_VERSION = 1 as const;
export const ECO_FIREBASE_VERSION = '12.19.0';
export const ECO_ORIGIN = 'https://eduardob999.github.io';

export type EcoAppId = 'nexo' | 'kanjiba' | 'gre' | 'portfolio';

export const ECO_APPS: Record<EcoAppId, { name: string; base: string; public: boolean }> = {
  nexo: { name: 'Nexo', base: `${ECO_ORIGIN}/nexo-app/`, public: true },
  kanjiba: { name: 'Kanjiba', base: `${ECO_ORIGIN}/kanji-app/`, public: true },
  gre: { name: 'GRE Quant', base: '', public: false }, // not hosted; see section 7
  portfolio: { name: 'Portfolio', base: `${ECO_ORIGIN}/portfolio-website/`, public: true },
};

/** Path of a summary doc. Firestore segments: users/{uid}/eco/{app}. */
export const ecoPath = (uid: string, app: Exclude<EcoAppId, 'portfolio'>) => ['users', uid, 'eco', app] as const;

/**
 * One small doc per study app, written by that app, read by Nexo.
 * Everything Nexo shows is computable from this doc and the clock: no other read.
 */
export interface EcoSummary {
  v: 1;
  app: 'kanjiba' | 'gre' | 'nexo';
  /** Epoch ms of this write. */
  updatedAt: number;
  /** App build version (package.json version + short hash if available). */
  appVersion: string;
  /** Items due at updatedAt. */
  dueNow: number;
  /**
   * Items that become due after updatedAt, bucketed by hour: at most 48 entries, ascending.
   * Nexo shows dueNow + sum(n for at <= Date.now()) so the count stays right for two days without a write.
   */
  dueSchedule: { at: number; n: number }[];
  /** Unseen items the app would introduce today (its own pacing). */
  newToday: number;
  /** Answers given today (Asia/Tokyo day). */
  doneToday: number;
  /** Consecutive days with at least one answer, ending today or yesterday. */
  streakDays: number;
  /** Epoch ms of the last answer, or null. */
  lastAnswerAt: number | null;
  /** One line the app chooses, at most 80 chars, plain text, no line of thought. Example: "N3 kanji: 34 due, 12 new". */
  headline: string;
  /** Where "Study now" goes. Must be an ECO deep link (3.3). */
  primary: EcoLink;
  /** At most 3 secondary links. */
  links: EcoLink[];
}

export interface EcoLink {
  label: string;
  /** Absolute URL on ECO_ORIGIN. */
  href: string;
}

/** Validates a doc read from Firestore; Nexo renders nothing for an invalid or future-version doc. */
export function isEcoSummary(x: unknown): x is EcoSummary {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  return o.v === 1 && typeof o.updatedAt === 'number' && typeof o.dueNow === 'number'
    && Array.isArray(o.dueSchedule) && typeof o.headline === 'string'
    && !!o.primary && typeof (o.primary as EcoLink).href === 'string'
    && (o.primary as EcoLink).href.startsWith(ECO_ORIGIN + '/');
}

/** Due count now, from the doc alone. Pure. */
export function dueAt(s: EcoSummary, now: number): number {
  return s.dueNow + s.dueSchedule.filter((b) => b.at <= now).reduce((t, b) => t + b.n, 0);
}

/** A summary older than this is shown greyed with "as of <time>". */
export const ECO_STALE_MS = 48 * 3600_000;

// eco-contract v1, guest actions
export type GuestActionType =
  | 'reminder.forHim'      // a TASK card in his lane at a time she picks
  | 'calendar.shared.add'  // an event on the shared Kaji calendar + its card (hard rule: event <-> card)
  | 'plan.trip.propose'    // a TRIP-tagged INFO card with dates and place; his calendar untouched until he says yes
  | 'list.addMany'         // several items into a shared list in one go (convenience; she could do it directly)
  | 'house.task.add'       // a one-off household chore with a day (Kaji tasks)
  | 'money.split.request'; // a ledger line "X owes Y" she proposes, flagged pending until either confirms

export interface GuestActionArgs {
  'reminder.forHim': { title: string; at: number };                       // title ≤ 80 chars, at within 1 year
  'calendar.shared.add': { title: string; start: number; end: number; place?: string };
  'plan.trip.propose': { place: string; from: number; to: number; note?: string };
  'list.addMany': { listId: string; items: string[] };                    // ≤ 20 items, each ≤ 80 chars
  'house.task.add': { title: string; day: string };                       // YYYY-MM-DD
  'money.split.request': { amountYen: number; what: string; payer: string; owes: string };
}

/** Written by the guest client as households/{hid}/asks/{id}. id = client-generated, idempotent. */
export interface GuestActionAsk<T extends GuestActionType = GuestActionType> {
  id: string;
  kind: 'action';               // old servers map unknown kinds to 'other' -> a QUESTION card (safe fallback)
  v: 1;
  action: { type: T; args: GuestActionArgs[T] };
  text: string;                 // human summary the client renders from the args, never parsed by anyone
  by: string; byName: string; at: number;
  source: 'guest-tap';          // a model never writes these; see 5.4
  state: 'new' | 'sent' | 'done';   // existing Ask field; the applier sets 'done'
  result?: { ok: boolean; at: number; message: string; cardId?: string; eventId?: string; undoable: boolean };
  undo?: { requestedAt: number };   // she taps Undo; the applier runs the stored inverse
}
