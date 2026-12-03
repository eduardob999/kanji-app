import { ECO_APPS } from './contract';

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

/** A small chip in the top bar that goes back to Nexo. Renders nothing otherwise. */
export function BackToNexo() {
  if (!cameFromNexo()) return null;
  return (
    <a className="eco-back" href={ECO_APPS.nexo.base} aria-label="Back to Nexo">
      <span aria-hidden="true">←</span> Nexo
    </a>
  );
}
