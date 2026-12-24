import { ECO_JLPT, planFor, type EcoStudyPlan } from './contract';
import { leftToday } from './today';

/** Where a finished Kanjiba block sends him next: today's JLPT section, when Nexo planned one. */
export interface NextStep {
  label: string;
  href: string;
}

/**
 * One study session across the two apps (CONTRACT 10.5): once Kanjiba's target for today is met and
 * Nexo's plan gives JLPT minutes, the way out of Kanjiba is the JLPT block rather than Nexo. Not when
 * JLPT is already done today, which this device knows from the JLPT app's own note (today.ts).
 */
export function nextStudyStep(summary: { todayTarget?: number | undefined; todayDone?: number | undefined }, plan: EcoStudyPlan | null, now: number): NextStep | null {
  const kanjiba = planFor(plan, 'kanjiba', now);
  const jlpt = planFor(plan, 'jlpt', now);
  if (!kanjiba || !jlpt || jlpt.minutes <= 0) return null;
  const target = summary.todayTarget ?? kanjiba.maxItems;
  if (target <= 0 || (summary.todayDone ?? 0) < target) return null;
  const left = leftToday('jlpt', jlpt.maxItems, now);
  if (left === 0) return null;
  return { label: `Next: JLPT · ${left} ${left === 1 ? 'question' : 'questions'}`, href: `${ECO_JLPT.base}?from=nexo#/today` };
}

const KEY = 'kanjiba:next';
export const NEXT_EVENT = 'kanjiba:next';

/** Remembers the next step for this tab and tells the top bar. Null clears it. */
export function publishNextStep(step: NextStep | null): void {
  try {
    if (step) sessionStorage.setItem(KEY, JSON.stringify(step));
    else sessionStorage.removeItem(KEY);
  } catch { /* private mode: the chip just stays as Back to Nexo */ }
  window.dispatchEvent(new Event(NEXT_EVENT));
}

export function readNextStep(): NextStep | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as Partial<NextStep>) : null;
    return v && typeof v.label === 'string' && typeof v.href === 'string' ? { label: v.label, href: v.href } : null;
  } catch {
    return null;
  }
}

interface BadgeNavigator { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }

/** What is due now on the installed icon, where the platform supports it. */
export function showDueBadge(n: number, nav: BadgeNavigator = navigator as unknown as BadgeNavigator): void {
  try {
    if (n > 0) void nav.setAppBadge?.(n)?.catch(() => {});
    else void nav.clearAppBadge?.()?.catch(() => {});
  } catch { /* unsupported */ }
}
