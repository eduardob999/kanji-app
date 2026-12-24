import { noteFault } from '../eco/faults';
import { Component, Suspense, lazy, type ComponentType, type ReactNode } from 'react';

const loaders: (() => Promise<unknown>)[] = [];

/** A screen in a chunk of its own, on the list `warmScreens` fetches. */
export function screenChunk<P extends object>(load: () => Promise<ComponentType<P>>) {
  loaders.push(load);
  return lazy(async () => ({ default: await load() }));
}

/** Long enough that the first question is up and the phone is idle. */
const WARM_AFTER_MS = 4_000;

/**
 * Loads the other screens once the app has settled.
 *
 * After this a tab change waits on nothing, and an old page left open across a
 * release no longer depends on files the server has since replaced.
 */
export function warmScreens(): () => void {
  const timer = window.setTimeout(() => {
    // A failure here is silent: opening the screen tries again and says so.
    void Promise.allSettled(loaders.map((load) => load()));
  }, WARM_AFTER_MS);
  return () => window.clearTimeout(timer);
}

/** Holds a screen's place while its code arrives, and says so if it cannot. */
export class LazyScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown) {
    console.warn('[shell] A screen did not open.', error);
    noteFault(error, 'crash');
  }

  override render() {
    if (this.state.failed) {
      return (
        <section className="card">
          <p className="notice notice--error" role="alert">
            This screen did not open. Your answers are safe.
          </p>
          <button
            type="button"
            className="button button--primary button--block"
            // The import is remembered as failed, so only a reload retries it.
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </section>
      );
    }
    return (
      <Suspense
        fallback={
          <section className="card lazy-wait">
            <p className="card__body">Opening…</p>
          </section>
        }
      >
        {this.props.children}
      </Suspense>
    );
  }
}
