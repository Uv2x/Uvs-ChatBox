// The Activity Log on disk: one line per event in userData/activity-log.jsonl,
// and never anywhere else. VRChat's log is read from the top again at every
// start and VRCX's history overlaps with it, so everything is checked against
// what is already there.

import { promises as fs, appendFileSync } from 'fs';
import log from 'electron-log';
import {
  activityPage,
  type ActivityEvent,
  type ActivityPage,
  type ActivityQuery,
} from '../shared/activity';
import type { LogNotice, LogPlayerEvent, LogWorldEvent } from './vrchatLog';

const DAY_MS = 24 * 60 * 60_000;
export const ACTIVITY_DAYS = 30;
/** The oldest go first above this (about 15 MB). */
const MOST = 100_000;
const WRITE_MS = 2_000;
/** Joins this soon after you entered were there before you. */
const ARRIVAL_MS = 20_000;
/** Who "leaves" just before you do is only you leaving. */
const WITH_YOU_MS = 3_000;
/** VRCX and the login see the same thing a moment apart. */
const TWICE_MS = 4 * 60_000;

type New = Omit<ActivityEvent, 'src'>;

const who = (e: ActivityEvent): string => e.userId || (e.name ?? '').toLowerCase();
const keyOf = (e: ActivityEvent): string =>
  e.nid ? `${e.kind} #${e.nid}` : `${e.kind} ${who(e)} ${e.at} ${e.world ?? ''}`;
const near = (e: ActivityEvent, slot: number): string =>
  `${e.kind} ${who(e)} ${e.kind === 'moved' ? (e.world ?? '') : ''} ${slot}`;

function isEvent(x: unknown): x is ActivityEvent {
  const e = x as ActivityEvent;
  return !!e && typeof e.kind === 'string' && typeof e.at === 'number' && typeof e.src === 'string';
}

export class ActivityLog {
  private on = false;
  private days = ACTIVITY_DAYS;
  /** Cleared by the player: nothing from before this comes back. */
  private from = 0;
  private events: ActivityEvent[] = [];
  private keys = new Set<string>();
  private slots = new Map<string, ActivityEvent>();
  private sorted = true;
  private fresh: ActivityEvent[] = [];
  private loading: Promise<void> | null = null;
  private loaded = false;
  private waiting: ActivityEvent[] = [];
  private timer: NodeJS.Timeout | null = null;
  private prunedAt = 0;
  /** One after another: a rewrite and an append must not cross. */
  private disk: Promise<void> = Promise.resolve();

  // What is going on in your world, to know who joined where.
  private self = '';
  private world: LogWorldEvent | null = null;
  private left: ActivityEvent[] = [];
  private leftTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly opts: {
      file: () => string;
      onChange?: () => void;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  setEnabled(on: boolean, days = ACTIVITY_DAYS): void {
    const fewer = days < this.days;
    this.days = days;
    if (on !== this.on) {
      this.on = on;
      if (on) void this.load();
      else this.settle();
    }
    if (on && fewer && this.loaded) this.prune();
  }

  /** Read once, also when it is off: what was kept can still be looked at. */
  load(): Promise<void> {
    this.loading ??= this.read();
    return this.loading;
  }

  private async read(): Promise<void> {
    let raw = '';
    try {
      raw = await fs.readFile(this.opts.file(), 'utf8');
    } catch {
      /* nothing kept yet */
    }
    for (const line of raw.split('\n')) {
      if (!line) continue;
      try {
        const x: unknown = JSON.parse(line);
        if (isEvent(x)) this.put(x);
        else this.from = Number((x as { from?: unknown }).from) || this.from;
      } catch {
        /* a line cut off when the PC went down */
      }
    }
    this.loaded = true;
    const waiting = this.waiting;
    this.waiting = [];
    this.prune();
    this.add(waiting);
  }

  /** Into memory, unless it is there already. */
  private put(e: ActivityEvent): boolean {
    const key = keyOf(e);
    if (this.keys.has(key)) return false;
    const slot = Math.floor(e.at / TWICE_MS);
    if (e.src !== 'log' || e.kind === 'newFriend') {
      for (const s of [slot - 1, slot, slot + 1]) {
        const other = this.slots.get(near(e, s));
        if (other && other.src !== e.src && Math.abs(other.at - e.at) < TWICE_MS) return false;
      }
      this.slots.set(near(e, slot), e);
    }
    this.keys.add(key);
    const last = this.events[this.events.length - 1];
    if (last && last.at > e.at) this.sorted = false;
    this.events.push(e);
    return true;
  }

  /** New events, from anywhere. */
  add(list: readonly ActivityEvent[]): void {
    if (!this.on || !list.length) return;
    if (!this.loaded) {
      this.waiting.push(...list);
      return;
    }
    const oldest = Math.max(this.from, this.now() - this.days * DAY_MS);
    let added = false;
    for (const e of list) {
      if (e.at <= oldest || !this.put(e)) continue;
      this.fresh.push(e);
      added = true;
    }
    if (!added) return;
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.write();
      if (this.now() - this.prunedAt > DAY_MS || this.events.length > MOST * 1.1) this.prune();
      this.opts.onChange?.();
    }, WRITE_MS);
  }

  private all(): ActivityEvent[] {
    if (!this.sorted) this.events.sort((a, b) => a.at - b.at);
    this.sorted = true;
    return this.events;
  }

  private line(list: readonly ActivityEvent[]): string {
    return list.map((e) => `${JSON.stringify(e)}\n`).join('');
  }

  private write(): void {
    const list = this.fresh;
    if (!list.length) return;
    this.fresh = [];
    this.queue(() => fs.appendFile(this.opts.file(), this.line(list), 'utf8'));
  }

  private queue(job: () => Promise<void>): void {
    this.disk = this.disk
      .then(job)
      .catch((e: Error) => log.warn('[activity] could not be saved:', e.message));
  }

  /** Take out what is too old, and write the file anew when anything was. */
  private prune(): void {
    this.prunedAt = this.now();
    const oldest = Math.max(this.from, this.now() - this.days * DAY_MS);
    const all = this.all();
    const keep = all.filter((e) => e.at > oldest).slice(-MOST);
    if (keep.length === all.length) return;
    this.replace(keep);
  }

  private replace(keep: ActivityEvent[]): void {
    this.events = [];
    this.keys.clear();
    this.slots.clear();
    for (const e of keep) this.put(e);
    this.fresh = [];
    const text = `${JSON.stringify({ from: this.from })}\n${this.line(this.events)}`;
    this.queue(async () => {
      const file = this.opts.file();
      await fs.writeFile(`${file}.tmp`, text, 'utf8');
      await fs.rename(`${file}.tmp`, file);
    });
  }

  async page(
    q: ActivityQuery,
    isFriend: (name: string, userId: string) => boolean,
  ): Promise<ActivityPage> {
    await this.load();
    return activityPage(this.all(), q, isFriend, this.now());
  }

  async list(): Promise<readonly ActivityEvent[]> {
    await this.load();
    return this.all();
  }

  /** Everything goes, and VRChat's log or VRCX doesn't bring it back. */
  async clear(): Promise<void> {
    await this.load();
    this.from = this.now();
    this.left = [];
    this.replace([]);
    await this.disk;
    this.opts.onChange?.();
  }

  // ---- VRChat's log ----

  setSelf(name: string): void {
    this.self = name.trim().toLowerCase();
  }

  /** VRChat started, or its log is read from the top again. */
  onFile(): void {
    this.settle();
    this.world = null;
  }

  onWorld(e: LogWorldEvent): void {
    this.settle();
    this.world = e;
    this.log({ kind: 'me', at: e.at, world: e.name.slice(0, 80), type: e.instanceType });
  }

  onJoin(e: LogPlayerEvent): void {
    if (e.name.trim().toLowerCase() === this.self) return;
    const early = !!this.world && e.at - this.world.at < ARRIVAL_MS;
    this.log({ ...this.person(e), kind: early ? 'here' : 'join' });
  }

  onLeave(e: LogPlayerEvent): void {
    if (!this.world || e.name.trim().toLowerCase() === this.self) return;
    // Held for a moment: everyone "leaves" when you do.
    this.settle(e.at - WITH_YOU_MS);
    this.left.push({ ...this.person(e), kind: 'leave', src: 'log' });
    this.leftTimer ??= setTimeout(() => this.settle(), WITH_YOU_MS + 2_000);
  }

  onLeftRoom(at: number): void {
    this.left = this.left.filter((e) => e.at < at - WITH_YOU_MS);
    this.settle();
    if (this.world) this.log({ kind: 'out', at });
    this.world = null;
  }

  onClosed(at: number): void {
    this.settle();
    this.world = null;
    this.log({ kind: 'closed', at });
  }

  onNotice(n: LogNotice, src: 'log' | 'account' = 'log'): void {
    // Old ones come by again at every start; when they were sent is theirs.
    const at = n.created !== null && n.created < n.at ? n.created : n.at;
    const about = { name: n.from, userId: n.userId || undefined, src };
    if (n.accepted) {
      if (n.type === 'friendRequest') this.add([{ ...about, kind: 'newFriend', at: n.at }]);
      return;
    }
    const kind = {
      invite: 'invite',
      requestInvite: 'request',
      inviteResponse: 'answer',
      requestInviteResponse: 'answer',
      friendRequest: 'friendRequest',
      boop: 'boop',
    }[n.type] as ActivityEvent['kind'];
    this.add([
      {
        ...about,
        kind,
        at,
        world: n.world || undefined,
        text: n.message || undefined,
        nid: n.id || undefined,
      },
    ]);
  }

  private person(e: LogPlayerEvent): Omit<New, 'kind'> {
    return {
      at: e.at,
      name: e.name.trim().slice(0, 40),
      userId: e.userId || undefined,
      world: this.world?.name.slice(0, 80),
      type: this.world?.instanceType,
    };
  }

  private log(e: New): void {
    this.add([{ ...e, src: 'log' }]);
  }

  /** Who left really left (the ones up to `until`). */
  private settle(until = Infinity): void {
    const done = this.left.filter((e) => e.at <= until);
    this.left = this.left.filter((e) => e.at > until);
    if (!this.left.length && this.leftTimer) {
      clearTimeout(this.leftTimer);
      this.leftTimer = null;
    }
    this.add(done);
  }

  /** The app closes: what is not on disk yet is written at once. */
  dispose(): void {
    this.settle();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const list = this.fresh;
    this.fresh = [];
    if (!list.length) return;
    try {
      appendFileSync(this.opts.file(), this.line(list), 'utf8');
    } catch (e) {
      log.warn('[activity] could not be saved:', (e as Error).message);
    }
  }
}
