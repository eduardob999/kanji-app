// eco-contract v1. Canonical: PM/projects/ecosystem/CONTRACT.md section 3. Do not edit here.
// eco-contract v1
export const ECO_CONTRACT_VERSION = 1 as const;
export const ECO_FIREBASE_VERSION = '12.19.0';
export const ECO_ORIGIN = 'https://eduardob999.github.io';

export type EcoAppId = 'nexo' | 'kanjiba' | 'gre' | 'portfolio' | 'jlpt';

export const ECO_APPS: Record<EcoAppId, { name: string; base: string; public: boolean }> = {
  nexo: { name: 'Nexo', base: `${ECO_ORIGIN}/nexo-app/`, public: true },
  kanjiba: { name: 'Kanjiba', base: `${ECO_ORIGIN}/kanji-app/`, public: true },
  gre: { name: 'GRE Quant', base: '', public: false }, // not hosted; see section 7
  portfolio: { name: 'Portfolio', base: `${ECO_ORIGIN}/portfolio-website/`, public: true },
  // Same value as ECO_JLPT (v1.1 block below). Written out because a const used
  // here before its declaration throws at module load (temporal dead zone).
  jlpt: { name: 'JLPT', base: `${ECO_ORIGIN}/jlpt-app/`, public: true },
};

/** Path of a summary doc. Firestore segments: users/{uid}/eco/{app}. */
export const ecoPath = (uid: string, app: Exclude<EcoAppId, 'portfolio'>) => ['users', uid, 'eco', app] as const;

/**
 * One small doc per study app, written by that app, read by Nexo.
 * Everything Nexo shows is computable from this doc and the clock: no other read.
 */
export interface EcoSummary {
  v: 1;
  app: 'kanjiba' | 'gre' | 'nexo' | 'jlpt';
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

// eco-contract v1.1 (additive, 2026-12-11)
export const ECO_STUDY_APPS = ['kanjiba', 'jlpt'] as const;
export type EcoStudyApp = (typeof ECO_STUDY_APPS)[number];
export const ECO_JLPT = { name: 'JLPT', base: `${ECO_ORIGIN}/jlpt-app/`, public: true } as const;

/** Optional fields a study app may add to its EcoSummary. Old readers ignore them. */
export interface EcoSummaryExtras {
  /** Items held back by the backlog buffer, not counted in dueNow. */
  buffered?: number;
  /** YYYY-MM-DD the buffer is projected to be empty at the current release rate. */
  bufferClearBy?: string | null;
  /** What the app will ask today under the plan (or its own pacing), and how much of it is done. */
  todayTarget?: number;
  todayDone?: number;
  /** The Asia/Tokyo day of plan.day the app obeyed, or null if it used its own pacing. */
  planDay?: string | null;
}

/** Path of the plan doc. Written by Nexo only. */
export const ecoPlanPath = (uid: string) => ['users', uid, 'eco', 'plan'] as const;

export interface EcoAppPlan {
  /** Minutes budgeted today. 0 = rest day for this app. */
  minutes: number;
  /** Cap on questions today (reviews + new). Kanjiba obeys it; JLPT reads it as sections when unit = 'section'. */
  maxItems: number;
  /** Cap on new material today. 0 while a backlog buffer is draining. */
  maxNew: number;
  /** Suggested slot, epoch ms, or null if Nexo found none. Informational. */
  slot: { start: number; end: number } | null;
  /** App-specific steer. kanjiba: a level like 'N3' or null; jlpt: a modality like 'Dokkai' or null. */
  focus: string | null;
  /** One line shown in the app, plain text, at most 80 chars, no line of thought. */
  note: string;
}

export interface EcoStudyPlan {
  v: 1;
  kind: 'plan';
  /** Asia/Tokyo day this plan is for, YYYY-MM-DD. An app ignores a plan whose day is not today. */
  day: string;
  updatedAt: number;
  /** Total minutes he chose for the day (Nexo setting, default 30). */
  minutes: number;
  apps: Partial<Record<EcoStudyApp, EcoAppPlan>>;
}

export function isEcoStudyPlan(x: unknown): x is EcoStudyPlan {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  return o.v === 1 && o.kind === 'plan' && typeof o.day === 'string' && typeof o.minutes === 'number'
    && !!o.apps && typeof o.apps === 'object';
}

/** Asia/Tokyo calendar day of an instant, YYYY-MM-DD. Pure. */
export function tokyoDay(ms: number): string {
  return new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
}

/** The plan for one app if it is for today, else null (the app then uses its own pacing). */
export function planFor(plan: EcoStudyPlan | null, app: EcoStudyApp, now: number): EcoAppPlan | null {
  if (!plan || plan.day !== tokyoDay(now)) return null;
  return plan.apps[app] ?? null;
}

// eco-contract v1.2 (additive, 2026-12-24)
export interface EcoDay {
  /** Asia/Tokyo day, YYYY-MM-DD. */
  day: string;
  /** Answers given that day. */
  n: number;
  /** How many were right on the first try. */
  right: number;
}

/** Optional fields a study app may add to its EcoSummary, beside EcoSummaryExtras. */
export interface EcoSummaryInsight {
  /** Days with at least one answer, ascending, the last 126 days at most. */
  history?: EcoDay[];
  /** Reviews falling due per day, starting today (index 0 includes what is due now), 14 entries. */
  forecast?: number[];
  /** Share right on the first try over the last 30 days, 0..1, or null under 20 answers. */
  accuracy30?: number | null;
  /** Up to 5 things he misses most, for the Study page. href is an ECO deep link. */
  weak?: { label: string; note: string; href: string }[];
}

/** Drops anything malformed; an old or partial doc gives empty values. Pure. */
export function readInsight(x: unknown): Required<EcoSummaryInsight> {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const history = (Array.isArray(o.history) ? o.history : []).filter((d): d is EcoDay =>
    !!d && /^\d{4}-\d{2}-\d{2}$/.test((d as EcoDay).day) && num((d as EcoDay).n) && num((d as EcoDay).right)).slice(-126);
  const forecast = (Array.isArray(o.forecast) ? o.forecast : []).filter(num).slice(0, 14);
  const accuracy30 = num(o.accuracy30) && o.accuracy30 <= 1 ? o.accuracy30 : null;
  const weak = (Array.isArray(o.weak) ? o.weak : []).filter((w): w is { label: string; note: string; href: string } =>
    !!w && typeof w.label === 'string' && typeof w.note === 'string' && typeof w.href === 'string'
    && w.href.startsWith(ECO_ORIGIN + '/')).slice(0, 5);
  return { history, forecast, accuracy30, weak };
}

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
