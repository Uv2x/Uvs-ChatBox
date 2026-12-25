// The Activity Log: what is in it, and how it is shown. Kept and read by
// main/activityLog.ts, drawn by renderer/activityPanel.tsx.

import { durationText } from './recapText';

export type ActivityKind =
  /** A friend came online / went offline / went to another world. */
  | 'online'
  | 'offline'
  | 'moved'
  /** You entered a world. 'out' (you left it) is never shown: it only says how
   *  long you were there. */
  | 'me'
  | 'out'
  | 'closed'
  /** Never shown: signed in to VRChat (again). Who went offline before this was
   *  missed. */
  | 'start'
  /** People in your world. 'here': they were there before you. */
  | 'here'
  | 'join'
  | 'leave'
  | 'invite'
  | 'request'
  | 'answer'
  | 'friendRequest'
  | 'boop'
  | 'newFriend'
  | 'unfriend'
  | 'renamed';

/** Where it was read: VRChat's log, VRCX, or the VRChat login. */
export type ActivitySource = 'log' | 'vrcx' | 'account';

export interface ActivityEvent {
  kind: ActivityKind;
  /** Epoch ms. */
  at: number;
  src: ActivitySource;
  /** Who, '' when it is about you. */
  name?: string;
  userId?: string;
  world?: string;
  /** public, friends, friends+, invite, private… */
  type?: string;
  /** What they wrote, or their old name. */
  text?: string;
  /** VRChat's id of a notification: old ones come by again. */
  nid?: string;
}

export const ACTIVITY_SHOW = ['all', 'online', 'worlds', 'mine', 'social'] as const;
export type ActivityShow = (typeof ACTIVITY_SHOW)[number];

const GROUPS: Record<Exclude<ActivityShow, 'all'>, readonly ActivityKind[]> = {
  online: ['online', 'offline'],
  worlds: ['moved', 'me'],
  mine: ['me', 'here', 'join', 'leave', 'closed'],
  social: [
    'invite',
    'request',
    'answer',
    'friendRequest',
    'boop',
    'newFriend',
    'unfriend',
    'renamed',
  ],
};

export interface ActivityQuery {
  show: ActivityShow;
  /** In a name, a world or a message. */
  search: string;
  friendsOnly: boolean;
  /** Everything about one person: their id, or their name without one. */
  person: { name: string; userId: string } | null;
  /** This many lines, newest first. */
  limit: number;
}

export interface ActivityRow {
  id: string;
  kind: ActivityKind;
  at: number;
  name: string;
  userId: string;
  world: string;
  type: string;
  text: string;
  /** How long it lasted (online, in your world, in that world). */
  forMs: number;
  /** 'here' with several people. */
  names: string[];
}

export interface ActivityPerson {
  name: string;
  /** 0 = never seen. */
  lastOnline: number;
  lastOffline: number;
  /** How often you were in the same world, and for how long. */
  times: number;
  togetherMs: number;
  lastTogether: number;
  lastWorld: string;
}

export interface ActivityPage {
  rows: ActivityRow[];
  more: boolean;
  /** Everything that is kept. */
  total: number;
  today: { online: number; people: number; worlds: number };
  person: ActivityPerson | null;
}

/** Only ever about friends. */
const FRIENDS_ONLY: ReadonlySet<ActivityKind> = new Set([
  'online',
  'offline',
  'moved',
  'newFriend',
  'unfriend',
  'renamed',
]);
/** These only help to work out how long something lasted. */
const HIDDEN: ReadonlySet<ActivityKind> = new Set(['out', 'start']);
/** Longer online means that going offline was missed (VRCX was closed). */
const MOST_ONLINE_MS = 20 * 60 * 60_000;

const key = (name: string | undefined): string => (name ?? '').trim().toLowerCase();
const same = (e: ActivityEvent, p: { name: string; userId: string }): boolean =>
  p.userId && e.userId ? e.userId === p.userId : key(e.name) === key(p.name);

/** How long things lasted, by the event that ended (or, for a world of yours,
 *  began) it. `events` oldest first. */
export function lasted(events: readonly ActivityEvent[]): Map<ActivityEvent, number> {
  const out = new Map<ActivityEvent, number>();
  const online = new Map<string, number>();
  const here = new Map<string, number>();
  let world: ActivityEvent | null = null;
  for (const e of events) {
    const who = e.userId || key(e.name);
    switch (e.kind) {
      case 'online':
        online.set(who, e.at);
        break;
      case 'offline': {
        const from = online.get(who);
        if (from !== undefined && e.at - from < MOST_ONLINE_MS) out.set(e, e.at - from);
        online.delete(who);
        break;
      }
      case 'start':
        online.clear();
        break;
      case 'me':
        world = e;
        here.clear();
        break;
      case 'here':
      case 'join':
        here.set(key(e.name), e.at);
        break;
      case 'leave': {
        const from = here.get(key(e.name));
        if (from !== undefined) out.set(e, e.at - from);
        here.delete(key(e.name));
        break;
      }
      case 'out':
      case 'closed':
        if (world) out.set(world, e.at - world.at);
        world = null;
        here.clear();
        break;
    }
  }
  return out;
}

/** What is known about one person. `events` oldest first. */
export function aboutPerson(
  events: readonly ActivityEvent[],
  who: { name: string; userId: string },
): ActivityPerson {
  const p: ActivityPerson = {
    name: who.name,
    lastOnline: 0,
    lastOffline: 0,
    times: 0,
    togetherMs: 0,
    lastTogether: 0,
    lastWorld: '',
  };
  let since = 0;
  const end = (at: number) => {
    if (since) p.togetherMs += at - since;
    since = 0;
  };
  for (const e of events) {
    // You left (or the app missed that): being together ends too.
    if (e.kind === 'out' || e.kind === 'closed') end(e.at);
    else if (e.kind === 'me') since = 0;
    if (!e.name || !same(e, who)) continue;
    if (e.kind === 'online') p.lastOnline = e.at;
    else if (e.kind === 'offline') p.lastOffline = e.at;
    else if (e.kind === 'leave') end(e.at);
    else if (e.kind === 'here' || e.kind === 'join') {
      p.times++;
      p.lastTogether = since = e.at;
      p.lastWorld = e.world ?? '';
    }
  }
  return p;
}

/** The page: newest first. `events` oldest first. */
export function activityPage(
  events: readonly ActivityEvent[],
  q: ActivityQuery,
  isFriend: (name: string, userId: string) => boolean,
  now: number,
): ActivityPage {
  const kinds = q.show === 'all' ? null : new Set(GROUPS[q.show]);
  const find = key(q.search);
  const friends = new Map<string, boolean>();
  const friend = (e: ActivityEvent): boolean => {
    if (FRIENDS_ONLY.has(e.kind)) return true;
    const id = `${e.userId ?? ''} ${key(e.name)}`;
    let yes = friends.get(id);
    if (yes === undefined) friends.set(id, (yes = isFriend(e.name ?? '', e.userId ?? '')));
    return yes;
  };
  const wanted = (e: ActivityEvent): boolean => {
    if (HIDDEN.has(e.kind) || (kinds && !kinds.has(e.kind))) return false;
    if (q.person && !(e.name && same(e, q.person))) return false;
    if (q.friendsOnly && e.name && !friend(e)) return false;
    return !find || [e.name, e.world, e.text].some((t) => key(t).includes(find));
  };

  const time = lasted(events);
  const rows: ActivityRow[] = [];
  const seen = new Map<string, number>();
  let more = false;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!e || !wanted(e)) continue;
    const last = rows[rows.length - 1];
    // Everyone who was there already is one line.
    if (e.kind === 'here' && last?.kind === 'here' && last.world === (e.world ?? '')) {
      if (last.at - e.at < 60_000) {
        last.names.unshift(e.name ?? '');
        last.at = e.at;
        continue;
      }
    }
    if (rows.length >= q.limit) {
      more = true;
      break;
    }
    const id = `${e.at} ${e.kind} ${e.userId || key(e.name)}`;
    const again = seen.get(id) ?? 0;
    seen.set(id, again + 1);
    rows.push({
      id: again ? `${id} ${again}` : id,
      kind: e.kind,
      at: e.at,
      name: e.name ?? '',
      userId: e.userId ?? '',
      world: e.world ?? '',
      type: e.type ?? '',
      text: e.text ?? '',
      forMs: time.get(e) ?? 0,
      names: e.kind === 'here' ? [e.name ?? ''] : [],
    });
  }

  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const today = { online: new Set<string>(), people: new Set<string>(), worlds: 0 };
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!e || e.at < midnight) break;
    if (e.kind === 'online') today.online.add(e.userId || key(e.name));
    else if (e.kind === 'here' || e.kind === 'join') today.people.add(key(e.name));
    else if (e.kind === 'me') today.worlds++;
  }
  return {
    rows,
    more,
    total: events.length,
    today: { online: today.online.size, people: today.people.size, worlds: today.worlds },
    person: q.person ? aboutPerson(events, q.person) : null,
  };
}

export const ACTIVITY_ICON: Record<ActivityKind, string> = {
  online: '🟢',
  offline: '⚫',
  moved: '🗺️',
  me: '🚀',
  out: '',
  start: '',
  closed: '🏁',
  here: '👥',
  join: '👋',
  leave: '🚪',
  invite: '💌',
  request: '🙋',
  answer: '💬',
  friendRequest: '🤝',
  boop: '👉',
  newFriend: '💚',
  unfriend: '💔',
  renamed: '✏️',
};

/** VRChat keeps where they are to itself. */
export const PRIVATE_WORLD = 'private';
const place = (r: Pick<ActivityRow, 'world' | 'type'>): string =>
  r.world || (r.type === PRIVATE_WORLD ? 'a private world' : '');

/** The line after the name (or the whole line, when it is about you). */
export function activityText(r: ActivityRow): string {
  const at = place(r);
  const said = r.text ? `: \u201C${r.text}\u201D` : '';
  switch (r.kind) {
    case 'online':
      return `came online${at ? ` in ${at}` : ''}`;
    case 'offline':
      return 'went offline';
    case 'moved':
      return `went to ${at || 'another world'}`;
    case 'me':
      return `You entered ${at || 'a world'}`;
    case 'out':
    case 'start':
      return '';
    case 'closed':
      return 'VRChat closed';
    case 'here':
      return `${r.names.length === 1 ? 'was' : 'were'} already in ${at || 'your world'}`;
    case 'join':
      return `joined you in ${at || 'your world'}`;
    case 'leave':
      return `left ${at || 'your world'}`;
    case 'invite':
      return `invited you${at ? ` to ${at}` : ''}${said}`;
    case 'request':
      return `wanted to join you${said}`;
    case 'answer':
      return `answered your invite${said}`;
    case 'friendRequest':
      return 'wanted to be your friend';
    case 'boop':
      return 'booped you';
    case 'newFriend':
      return 'is now your friend';
    case 'unfriend':
      return 'is no longer your friend';
    case 'renamed':
      return `has a new name${r.text ? ` (was ${r.text})` : ''}`;
  }
}

/** "public · 25m", what comes behind it in grey. */
export function activityNote(r: ActivityRow): string {
  const parts: string[] = [];
  if (r.type && r.type !== PRIVATE_WORLD && (r.kind === 'me' || r.kind === 'moved'))
    parts.push(r.type);
  if (r.forMs >= 60_000)
    parts.push(
      r.kind === 'offline'
        ? `was online for ${durationText(r.forMs)}`
        : r.kind === 'leave'
          ? `after ${durationText(r.forMs)}`
          : durationText(r.forMs),
    );
  return parts.join(' · ');
}

const two = (n: number): string => String(n).padStart(2, '0');

/** A table for Excel or Google Sheets. `events` oldest first. */
export function activityCsv(events: readonly ActivityEvent[]): string {
  const time = lasted(events);
  const cell = (v: string): string => {
    // A name that starts like a formula would run as one in Excel.
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = ['Date,Time,What,Who,World,World type,Minutes,Text'];
  for (const e of events) {
    if (HIDDEN.has(e.kind)) continue;
    const d = new Date(e.at);
    const ms = time.get(e);
    lines.push(
      [
        `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`,
        `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`,
        CSV_WHAT[e.kind],
        e.name ?? '',
        e.world ?? '',
        e.type ?? '',
        ms === undefined ? '' : String(Math.round(ms / 60_000)),
        e.text ?? '',
      ]
        .map(cell)
        .join(','),
    );
  }
  // The mark at the start makes Excel read names in any language.
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const CSV_WHAT: Record<ActivityKind, string> = {
  online: 'Came online',
  offline: 'Went offline',
  moved: 'Went to a world',
  me: 'You entered a world',
  out: '',
  start: '',
  closed: 'VRChat closed',
  here: 'Was already there',
  join: 'Joined your world',
  leave: 'Left your world',
  invite: 'Invited you',
  request: 'Asked to join you',
  answer: 'Answered your invite',
  friendRequest: 'Friend request',
  boop: 'Booped you',
  newFriend: 'New friend',
  unfriend: 'No longer a friend',
  renamed: 'New name',
};
