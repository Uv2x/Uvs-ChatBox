// State of a page that outlives the page. Pages are only on screen while they
// are open, so what is typed or shown in one is gone after a visit to another.

import { useCallback, useSyncExternalStore } from 'react';

const values = new Map<string, unknown>();
const watchers = new Set<() => void>();

const watch = (cb: () => void) => {
  watchers.add(cb);
  return () => {
    watchers.delete(cb);
  };
};

/** `useState` that is still there after switching tabs (until the app closes).
 *  Also when it is set after the page was left, by a test that took a while. */
export function useKept<T>(key: string, initial: T): [T, (next: T) => void] {
  const value = useSyncExternalStore(watch, () =>
    values.has(key) ? (values.get(key) as T) : initial,
  );
  const set = useCallback(
    (next: T) => {
      values.set(key, next);
      for (const cb of watchers) cb();
    },
    [key],
  );
  return [value, set];
}
