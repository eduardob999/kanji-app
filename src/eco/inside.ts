/**
 * Kanjiba shown inside Nexo's own screen (`?in=nexo`, in a frame on the same site).
 *
 * Nexo draws the title and the way back, so the bars here are hidden (`data-inside`, eco.css) and the round starts by
 * itself: he pressed Start in Nexo already. Both conditions are needed, so the same address opened as a page is the
 * whole app.
 */
export function insideNexo(win: Pick<Window, 'location' | 'parent'> & { self?: unknown } = window): boolean {
  return win.parent !== (win as unknown) && new URLSearchParams(win.location.search).get('in') === 'nexo';
}

/** What to do with a link pressed inside the frame. Pure. */
export function linkInside(href: string, here: string): 'stay' | 'leave' {
  const to = new URL(href, here);
  const now = new URL(here);
  if (to.origin === now.origin && to.pathname === now.pathname) return 'stay';
  return 'leave';
}

/** Marks the page and sends links to other apps to the whole window, so no app ever opens inside this frame. */
export function markInside(): void {
  if (!insideNexo()) return;
  document.documentElement.dataset['inside'] = '';
  document.addEventListener('click', (e) => {
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (!(a instanceof HTMLAnchorElement) || linkInside(a.href, window.location.href) === 'stay') return;
    e.preventDefault();
    window.top!.location.href = a.href;
  });
}
