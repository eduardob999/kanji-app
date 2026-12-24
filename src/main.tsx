import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerServiceWorker } from './pwa/registerServiceWorker';
import { watchKeyboardInset, watchTabBar } from './viewport';
import './eco/tokens.css';
import './styles.css';
import './eco/eco.css';
import './look.css';

const container = document.getElementById('root');

if (!container) {
  throw new Error('No #root element found in index.html.');
}

/**
 * The preview harness, for looking at screens without signing in.
 *
 * `import.meta.env.DEV` is a compile-time constant, so this whole branch —
 * and the modules it reaches — is eliminated from a production build. Imported
 * on demand because it names every screen: a static import would put them all
 * back in the entry, which is what the shell splits out.
 */
const root = createRoot(container);
const show = (app: ReactNode) => root.render(<StrictMode>{app}</StrictMode>);

if (import.meta.env.DEV && window.location.hash.startsWith('#/preview')) {
  void import('./preview/PreviewApp').then(({ PreviewApp }) => show(<PreviewApp />));
} else {
  show(<App />);
}

registerServiceWorker();

// Publishes --keyboard-inset, which is what keeps the quiz's buttons above the
// on-screen keyboard. Started here so the preview harness gets it too.
watchKeyboardInset();

// And --tabbar-height, which is how much room the bar at the bottom is taking
// today: it depends on the system font size, so it is not a number this
// stylesheet can know in advance.
watchTabBar();
