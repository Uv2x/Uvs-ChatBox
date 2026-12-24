// Friend alerts: tell the player when someone joins (or leaves) the instance
// they're in, and about invites, friend requests and boops. All of it comes
// from VRChat's own log, so no VRChat account or API is involved.
//
// The log never says who is a friend. In friends and invite worlds everyone
// counts; elsewhere the list does, and that fills itself: only friends can
// boop you, invite you or ask you for an invite. With VRCX on this PC the whole
// list is known, and who comes online (vrcx.ts).
//
// Alerts are gathered for a moment, so a group arriving together — or the
// friends already in an instance you just entered — become one toast.

import type { AppSettings } from '../shared/types';
import type { LogNotice, LogPlayerEvent } from './vrchatLog';
import type { VrcxPresence } from './vrcx';

/** Joins this soon after you enter an instance are the people who were
 *  already there ("is here"), not new arrivals. */
const ARRIVAL_MS = 20_000;
/** Older log lines are history being replayed (the app started mid-session,
 *  or the log reader was just switched on): they update who's here but never
 *  alert. */
const STALE_MS = 90_000;
/** Gather alerts for this long before showing them. */
const BATCH_MS = 2_500;

/** An invite that waited for you is still news this long after it was sent. */
const WAITED_MS = 30 * 60_000;
/** The same from the same person within this time is shown once. */
const AGAIN_MS = 10_000;
/** Enough for any friends list. */
const MAX_NAMES = 3000;

export type FriendAlertConfig = NonNullable<AppSettings['friendAlerts']>;
export type NoticeKind = 'invite' | 'request' | 'boop';

/** Worlds where only friends (of friends) or invited people can come in. */
const PRIVATE = new Set(['friends', 'friends+', 'invite', 'invite+']);

/** What to show for a notification, or null when that is switched off. */
export function noticeAlert(
  n: LogNotice,
  cfg: FriendAlertConfig,
): { kind: NoticeKind; text: string } | null {
  const said = n.message ? `: \u201C${n.message}\u201D` : '';
  switch (n.type) {
    case 'invite':
      if (cfg.invites === false) return null;
      return {
        kind: 'invite',
        text: `💌 ${n.from} invited you${n.world ? ` to ${n.world}` : ''}${said}`,
      };
    case 'requestInvite':
      if (cfg.inviteRequests === false) return null;
      return { kind: 'invite', text: `🙋 ${n.from} wants to join you${said}` };
    case 'inviteResponse':
    case 'requestInviteResponse':
      if (cfg.inviteRequests === false) return null;
      return { kind: 'invite', text: `💬 ${n.from} answered your invite${said}` };
    case 'friendRequest':
      if (cfg.friendRequests === false) return null;
      return { kind: 'request', text: `🤝 ${n.from} wants to be your friend` };
    case 'boop':
      if (cfg.boops === false) return null;
      return { kind: 'boop', text: `👉 ${n.from} booped you` };
  }
}

/** The list with new friends added, or null when nothing changes. Someone the
 *  player took off the list stays off. */
export function withFriends(
  cfg: Pick<FriendAlertConfig, 'names' | 'skip'>,
  found: readonly string[],
): string[] | null {
  const known = new Set([...cfg.names, ...(cfg.skip ?? [])].map((n) => n.trim().toLowerCase()));
  const names = [...cfg.names];
  for (const name of found) {
    const key = name.trim().toLowerCase();
    if (!key || known.has(key) || names.length >= MAX_NAMES) continue;
    known.add(key);
    names.push(name.trim());
  }
  return names.length > cfg.names.length ? names : null;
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
export function alertText(
  here: string[],
  joined: string[],
  left: string[],
  online: string[] = [],
  offline: string[] = [],
): string {
  const lines: string[] = [];
  if (here.length) lines.push(`👥 ${nameList(here)} ${here.length === 1 ? 'is' : 'are'} here`);
  if (joined.length) lines.push(`👋 ${nameList(joined)} joined`);
  if (left.length) lines.push(`🚪 ${nameList(left)} left`);
  if (online.length)
    lines.push(`🟢 ${nameList(online)} ${online.length === 1 ? 'is' : 'are'} online`);
  if (offline.length) lines.push(`⚫ ${nameList(offline)} went offline`);
  return lines.join('\n');
}

const emptyBatch = () => ({
  here: [] as string[],
  joined: [] as string[],
  left: [] as string[],
  online: [] as string[],
  offline: [] as string[],
});

export class FriendAlerter {
  /** Lower-cased names of everyone in the instance: someone can be put on the
   *  list while they're here. */
  private present = new Set<string>();
  private enteredAt = 0;
  private worldType = '';
  private self = '';
  private shown = new Map<string, number>();
  private found: string[] = [];
  private foundTimer: NodeJS.Timeout | null = null;
  private batch = emptyBatch();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly opts: {
      config: () => FriendAlertConfig | undefined;
      send: (text: string, kind: 'friend' | NoticeKind) => void;
      /** People who turned out to be friends. */
      learn?: (names: string[]) => void;
      /** Signed in to VRChat: online and offline come from there. */
      loggedIn?: () => boolean;
      /** A friend according to VRCX or VRChat. */
      knownFriend?: (name: string, userId: string) => boolean;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  /** You entered a new instance. */
  onWorld(at: number, instanceType = ''): void {
    this.present.clear();
    this.enteredAt = at;
    this.worldType = instanceType;
  }

  /** Your own name: you "join" every world too. */
  setSelf(name: string): void {
    this.self = name.trim().toLowerCase();
  }

  /** Is this someone to tell about? */
  private counts(cfg: FriendAlertConfig, e: LogPlayerEvent): boolean {
    if (cfg.joins === false || e.name.trim().toLowerCase() === this.self) return false;
    if (cfg.who === 'all') return true;
    if (cfg.who === 'auto' && PRIVATE.has(this.worldType)) return true;
    if (isFriend(cfg.names, e.name, e.userId)) return true;
    return cfg.who !== 'list' && this.opts.knownFriend?.(e.name, e.userId) === true;
  }

  /** VRCX or VRChat itself: a friend came online or went offline. The switches
   *  under `vrcx` are for both. */
  onPresence(p: VrcxPresence): void {
    const cfg = this.opts.config();
    if (!cfg?.enabled || (!cfg.vrcx?.enabled && !this.opts.loggedIn?.())) return;
    if ((p.online ? cfg.vrcx?.online : cfg.vrcx?.offline) === false) return;
    if (cfg.vrcx?.who === 'list' && !isFriend(cfg.names, p.name, p.userId)) return;
    // Back within the moment that is gathered: nothing happened.
    const { online, offline } = this.batch;
    const [here, other] = p.online ? [online, offline] : [offline, online];
    const back = other.indexOf(p.name);
    if (back >= 0) other.splice(back, 1);
    else if (!here.includes(p.name)) here.push(p.name);
    this.schedule();
  }

  /** An invite, a boop, a friend request… */
  onNotice(n: LogNotice): void {
    const cfg = this.opts.config();
    if (!cfg?.enabled) return;
    // Anyone can ask to be your friend; they are one once you accept.
    if (cfg.autoAdd !== false && (n.type !== 'friendRequest' || n.accepted)) this.learn(n.from);
    if (n.accepted || n.seen || this.now() - n.at > STALE_MS) return;
    if (n.created !== null && n.at - n.created > WAITED_MS) return;
    const alert = noticeAlert(n, cfg);
    if (!alert) return;
    const now = this.now();
    for (const [key, until] of this.shown) if (until < now) this.shown.delete(key);
    const keys = [`${n.type} ${n.from}`, `id ${n.id}`];
    if (keys.some((k) => this.shown.has(k))) return;
    this.shown.set(keys[0] ?? '', now + AGAIN_MS);
    if (n.id) this.shown.set(keys[1] ?? '', now + 24 * 60 * 60_000);
    this.opts.send(alert.text, alert.kind);
  }

  /** Gathered for a moment: at the start a whole log is read at once. */
  private learn(name: string): void {
    this.found.push(name);
    this.foundTimer ??= setTimeout(() => this.flushFound(), BATCH_MS);
  }

  private flushFound(): void {
    if (this.foundTimer) clearTimeout(this.foundTimer);
    this.foundTimer = null;
    const found = this.found;
    this.found = [];
    if (found.length) this.opts.learn?.(found);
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
    if (!cfg?.enabled || !this.counts(cfg, e)) return;
    if (this.now() - e.at > STALE_MS) return;
    const list = e.at - this.enteredAt < ARRIVAL_MS ? this.batch.here : this.batch.joined;
    list.push(e.name.trim());
    this.schedule();
  }

  onLeave(e: LogPlayerEvent): void {
    if (!this.present.delete(e.name.trim().toLowerCase())) return;
    const cfg = this.opts.config();
    if (!cfg?.enabled || !this.counts(cfg, e)) return;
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
    this.flushFound();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    // With many names only the first few are shown: friends first.
    const names = this.opts.config()?.names ?? [];
    const rank = (name: string) =>
      isFriend(names, name, '') || this.opts.knownFriend?.(name, '') ? 0 : 1;
    const sorted = (list: string[]) => [...list].sort((a, b) => rank(a) - rank(b));
    const here = sorted(this.batch.here);
    const joined = sorted(this.batch.joined);
    const left = sorted(this.batch.left);
    const online = sorted(this.batch.online);
    const offline = sorted(this.batch.offline);
    this.batch = emptyBatch();
    const text = alertText(here, joined, left, online, offline);
    if (text) this.opts.send(text, 'friend');
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.foundTimer) clearTimeout(this.foundTimer);
    this.foundTimer = null;
  }
}
