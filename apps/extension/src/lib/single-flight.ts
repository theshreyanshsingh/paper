/**
 * Wrap an async action so it can only run once at a time. The busy flag is set synchronously,
 * before the action's first `await`, so a fast double click (two click events in a row) runs it
 * once: the second call returns `false` without calling `fn`.
 */
export type SingleFlight<A extends unknown[]> = {
  run: (...args: A) => boolean;
  readonly busy: boolean;
  /** Settles when the current run (if any) finishes. */
  readonly done: Promise<void>;
};

export function singleFlight<A extends unknown[]>(fn: (...args: A) => Promise<void>): SingleFlight<A> {
  let current: Promise<void> | null = null;
  return {
    run: (...args: A): boolean => {
      if (current) {
        return false;
      }
      const p = (async () => {
        try {
          await fn(...args);
        } finally {
          current = null;
        }
      })();
      current = p;
      // Errors belong to `fn` (it shows them); never leave an unhandled rejection behind.
      p.catch((e: unknown) => console.warn('paper: action failed', e));
      return true;
    },
    get busy() {
      return current != null;
    },
    get done() {
      return current ? current.then(() => undefined, () => undefined) : Promise.resolve();
    },
  };
}
