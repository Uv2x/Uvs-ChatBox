// Which pinned item is on show. Pins take turns; a new one goes first.

import type { PinnedItem } from './core';

export interface RotationOptions {
  /** How long each pin stays, in seconds (at least 2). */
  everySec: number;
  /** How long this one stays, when that isn't the same for all (ms). */
  turnMs?: (pin: PinnedItem) => number;
  shuffle: boolean;
}

/** Is a turn of `everyMs` that began at `since` over? A hair early counts:
 *  timers aren't exact, and missing it by 5 ms would add a whole update. So
 *  does a clock that was set back. */
export function turnOver(since: number, everyMs: number, now: number): boolean {
  const gone = now - since;
  return gone >= everyMs - 50 || gone < 0;
}

export class PinRotation {
  private key: string | null = null;
  private index = 0;
  private since = 0;

  constructor(private random: () => number = Math.random) {}

  /** Put this pin on show now, for a full turn. */
  show(key: string, now: number): void {
    this.key = key;
    this.since = now;
  }

  /** When the pin on show got its turn (ms). */
  shownSince(): number {
    return this.since;
  }

  /** The pin on show at `now`; null when nothing is pinned. Follows the pin
   *  itself, so removing another one doesn't make it jump. */
  pick(items: PinnedItem[], opts: RotationOptions, now: number): PinnedItem | null {
    if (items.length === 0) return null;
    let i = items.findIndex((p) => p.key === this.key);
    const shown = items[i];
    const turn = (shown && opts.turnMs?.(shown)) ?? Math.max(2, opts.everySec) * 1000;
    if (i < 0) {
      // Unpinned: whatever took its place is next.
      i = this.index % items.length;
      this.since = now;
    } else if (items.length > 1 && turnOver(this.since, turn, now)) {
      // A random step of 1 to n-1 never lands on the same pin again.
      const step = opts.shuffle ? 1 + Math.floor(this.random() * (items.length - 1)) : 1;
      i = (i + step) % items.length;
      this.since = now;
    }
    this.index = i;
    const item = items[i] ?? null;
    this.key = item?.key ?? null;
    return item;
  }
}
