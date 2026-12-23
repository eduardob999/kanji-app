/**
 * Tab icons, drawn rather than shipped.
 *
 * Inline SVG so they render from the service worker cache like everything else,
 * and so they take `currentColor` from the active state instead of needing two
 * files each. One stroke width, round ends, on a 24 unit grid. In a file of its
 * own so the preview harness draws the same bar the app does.
 */
const PATHS: Record<string, string> = {
  // A brush, and the stroke it has just made.
  study: 'M19.5 4.5 12 12M12 12c-2.6-.4-4.5 1-4.6 3.4-.1 1.6-.9 2.6-2.4 3.1 3.9 1.4 8.3.5 8.5-3.3A3.2 3.2 0 0 0 12 12M15.5 19.5h4',
  // An open book.
  browse: 'M12 6.5C10.3 5.2 7.8 4.7 4 4.9v13c3.8-.2 6.3.3 8 1.6 1.7-1.3 4.2-1.8 8-1.6v-13c-3.8-.2-6.3.3-8 1.6ZM12 6.5v13',
  // Bars, climbing.
  progress: 'M4.5 19.5h15M7 16v-3.5M12 16V9M17 16V5',
  // Two sliders.
  tools: 'M4 8h7.5M16.5 8H20M4 16h3.5M12.5 16H20M14 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM10 13.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
};

export function TabIcon({ section }: { section: string }) {
  return (
    <svg
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="tabbar__icon"
    >
      <path d={PATHS[section] ?? ''} />
    </svg>
  );
}
