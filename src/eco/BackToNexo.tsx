import { useEffect, useState } from 'react';
import { ECO_APPS } from './contract';
import { NEXT_EVENT, readNextStep, type NextStep } from './nextStep';

const KEY = 'kanjiba:from';

/**
 * True when Kanjiba was opened from Nexo (`?from=nexo`, CONTRACT 3.3).
 *
 * Remembered for the tab's lifetime, so the way back survives a reload or a
 * link inside the app that drops the query string.
 */
export function cameFromNexo(): boolean {
  const fromUrl = new URLSearchParams(window.location.search).get('from') === 'nexo';
  try {
    if (fromUrl) sessionStorage.setItem(KEY, 'nexo');
    return fromUrl || sessionStorage.getItem(KEY) === 'nexo';
  } catch {
    return fromUrl;
  }
}

/** Where a finished block leads, kept current while the screen is open. */
export function useNextStep(): NextStep | null {
  const [next, setNext] = useState(readNextStep);
  useEffect(() => {
    const on = () => setNext(readNextStep());
    window.addEventListener(NEXT_EVENT, on);
    return () => window.removeEventListener(NEXT_EVENT, on);
  }, []);
  return next;
}

/** A small chip in the top bar: on to JLPT when today's block is done, else back to Nexo when opened from it. */
export function BackToNexo() {
  const next = useNextStep();
  // Today's Kanjiba block is done and Nexo planned JLPT: the chip carries him on instead of back.
  if (next) {
    return (
      <a className="eco-back eco-back--next" href={next.href} aria-label={next.label}>
        Next: JLPT <span aria-hidden="true">→</span>
      </a>
    );
  }
  if (!cameFromNexo()) return null;
  return (
    <a className="eco-back" href={ECO_APPS.nexo.base} aria-label="Back to Nexo">
      <span aria-hidden="true">←</span> Nexo
    </a>
  );
}
