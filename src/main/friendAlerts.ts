// Friend alerts: tell the player when someone on their list joins (or
// leaves) the instance they're in. Names come from VRChat's own log
// (OnPlayerJoined / OnPlayerLeft), so no VRChat account or API is involved.
//
// Alerts are gathered for a moment, so a group arriving together — or the
// friends already in an instance you just entered — become one toast.

import type { LogPlayerEvent } from './vrchatLog';

/** Joins this soon after you enter an instance are the people who were
 *  already there ("is here"), not new arrivals. */
const ARRIVAL_MS = 20_000;
/** Older log lines are history being replayed (the app started mid-session,
 *  or the log reader was just switched on): they update who's here but never
 *  alert. */
const STALE_MS = 90_000;
/** Gather alerts for this long before showing them. */
const BATCH_MS = 2_500;

export interface FriendAlertConfig {
  enabled: boolean;
  names: string[];
  onLeave: boolean;
}

/** Does this player match an entry on the list? Display names compare
 *  case-insensitively; entries starting with usr_ match the user id. */
export function isFriend(list: readonly string[], name: string, userId: string): boolean {
  const n = name.trim().toLowerCase();
  const id = userId.trim().toLowerCase();
  return list.some((entry) => {
    const e = entry.trim().toLowerCase();
    if (!e) return false;
    return e.startsWith('usr_') ? e === id : e === n;
  });
}

/** "Alice" · "Alice and Bob" · "Alice, Bob and Carol" · "Alice, Bob, Carol and 2 more" */
export function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length > 4) return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The toast text for one batch. Empty when there's nothing to say. */
export function alertText(here: string[], joined: string[], left: string[]): string {
  const lines: string[] = [];
  if (here.length) lines.push(`👥 ${nameList(here)} ${here.length === 1 ? 'is' : 'are'} here`);
  if (joined.length) lines.push(`👋 ${nameList(joined)} joined`);
  if (left.length) lines.push(`🚪 ${nameList(left)} left`);
  return lines.join('\n');
}

export class FriendAlerter {
  /** Lower-cased names of everyone in the instance: someone can be put on the
   *  list while they're here. */
  private present = new Set<string>();
  private enteredAt = 0;
  private batch = { here: [] as string[], joined: [] as string[], left: [] as string[] };
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly opts: {
      config: () => FriendAlertConfig | undefined;
      send: (text: string) => void;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  /** You entered a new instance. */
  onWorld(at: number): void {
    this.present.clear();
    this.enteredAt = at;
  }

  /** You left the instance: everyone "leaves" with you, which isn't news. */
  onLeftRoom(): void {
    this.present.clear();
    this.batch.left = [];
  }

  onJoin(e: LogPlayerEvent): void {
    const key = e.name.trim().toLowerCase();
    if (this.present.has(key)) return;
    this.present.add(key);
    const cfg = this.opts.config();
    if (!cfg?.enabled || !isFriend(cfg.names, e.name, e.userId)) return;
    if (this.now() - e.at > STALE_MS) return;
    const list = e.at - this.enteredAt < ARRIVAL_MS ? this.batch.here : this.batch.joined;
    list.push(e.name.trim());
    this.schedule();
  }

  onLeave(e: LogPlayerEvent): void {
    if (!this.present.delete(e.name.trim().toLowerCase())) return;
    const cfg = this.opts.config();
    if (!cfg?.enabled || !isFriend(cfg.names, e.name, e.userId)) return;
    if (!cfg.onLeave || this.now() - e.at > STALE_MS) return;
    this.batch.left.push(e.name.trim());
    this.schedule();
  }

  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, BATCH_MS);
  }

  /** Show whatever has gathered now. */
  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const { here, joined, left } = this.batch;
    this.batch = { here: [], joined: [], left: [] };
    const text = alertText(here, joined, left);
    if (text) this.opts.send(text);
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
