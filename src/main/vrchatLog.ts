// VRChat output-log tailer. Reads the rolling text log VRChat writes to
//   %LOCALAPPDATA%Low\VRChat\VRChat\output_log_*.txt
// and extracts useful events without ever talking to the VRChat API
// (which has API-key rotation + ban risk).
//
// We watch the newest file in that directory, read appended bytes once per
// second, and parse known line shapes. State is in-memory only and the
// tailer is restart-safe: if VRChat creates a new log file, we re-anchor
// to the new newest one on the next tick.
//
// Exposes a small reactive snapshot via getSnapshot() — consumed by the
// live loop + Settings UI tokens — and emits discrete events, each stamped
// with the log line's own time (so a reader can tell replayed history from
// live news):
//   'file'  (path)            a different log file is being read from the top
//   'world' (LogWorldEvent)   entered an instance
//   'join'  (LogPlayerEvent)  someone joined the instance (also you)
//   'leave' (LogPlayerEvent)  someone left it
//   'leftRoom' (at)           you left the instance
//   'self'  (name)            the local player's display name
//   'notice' (LogNotice)      an invite, a boop, a friend request…

import { promises as fs } from 'fs';
import * as path from 'path';
import * as os from 'os';
import { EventEmitter } from 'events';
import log from 'electron-log';

export interface VrchatLogSnapshot {
  /** Currently in a VRChat world (we saw a Joining wrld_ recently). */
  inWorld: boolean;
  /** Human-readable world name from "Entering Room: <name>". */
  world: string;
  /** Instance type — public / friends / friends+ / invite / invite+ /
   *  group / group+ / group public / unknown. Parsed from the
   *  "wrld_xxx:NNN~tag" tail. */
  instanceType: string;
  /** Instance region from the "~region(xx)" tag: us (US West), use, eu,
   *  jp. Instances without the tag are US West, VRChat's default. */
  region: string;
  /** Tracked headcount in the current room. */
  playerCount: number;
  /** Most recent player to join (display name). */
  lastJoin: string;
  /** Most recent player to leave (display name). */
  lastLeave: string;
  /** Avatar name from "Switching ... to avtr_..." (best-effort, may be
   *  empty if the line shape changed). */
  avatar: string;
  /** Local time (epoch ms) of the most recent log update we processed. */
  lastUpdate: number;
}

export interface LogWorldEvent {
  name: string;
  instanceType: string;
  /** Local epoch ms of the log line. */
  at: number;
}

export interface LogPlayerEvent {
  name: string;
  /** usr_… id when the log line carries one (newer VRChat builds), else ''. */
  userId: string;
  at: number;
}

export type NoticeType =
  | 'invite'
  | 'requestInvite'
  | 'inviteResponse'
  | 'requestInviteResponse'
  | 'friendRequest'
  | 'boop';

/** What VRChat's own notifications tell. */
export interface LogNotice {
  type: NoticeType;
  /** VRChat's id of it: old ones are written again at every start. */
  id: string;
  from: string;
  userId: string;
  /** The world you're invited to. */
  world: string;
  /** What they wrote with it. */
  message: string;
  seen: boolean;
  /** You accepted it (it didn't just arrive). */
  accepted: boolean;
  /** Epoch ms when it was sent, or null when that can't be read. */
  created: number | null;
  at: number;
}

const NOTICE =
  /^(Received Notification: |(?:\[API\] )?AcceptNotification for notification:)<Notification from username:(.*?), sender user id:(\S*?) to \S*? ?of type: (invite|requestInvite|inviteResponse|requestInviteResponse|friendRequest|boop), id: (\S*?), created at: (.*?) UTC, details: \{\{(.*?)\}\}, type:\w+, .*?seen:(\w+)/;

/** VRChat swaps signs that would break its own list for look-alikes. */
const plainSigns = (s: string): string =>
  s
    .replace(/\u201A/g, ',')
    .replace(/\u2024/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

/** "worldId=wrld_x, worldName=Club, inviteMessage=come" -> its parts. */
function noticeDetails(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of text.split(/, (?=\w+=)/)) {
    const i = part.indexOf('=');
    if (i > 0) out.set(part.slice(0, i), plainSigns(part.slice(i + 1)));
  }
  return out;
}

/** One of VRChat's lines about a notification, or null. */
export function parseNotice(msg: string, at: number): LogNotice | null {
  const m = NOTICE.exec(msg);
  if (!m) return null;
  const [, how = '', name = '', userId = '', type, id = '', sent = '', more = '', seen] = m;
  const from = plainSigns(name).slice(0, 40);
  if (!from) return null;
  const d = /^(\d+)\/(\d+)\/(\d{4}) (\d+):(\d+):(\d+)$/.exec(sent)?.slice(1).map(Number);
  const [month = 0, day = 0, year = 0, h = 0, min = 0, s = 0] = d ?? [];
  const info = noticeDetails(more);
  return {
    type: type as NoticeType,
    id,
    from,
    userId,
    world: info.get('worldName') ?? '',
    message:
      info.get('inviteMessage') ?? info.get('requestMessage') ?? info.get('responseMessage') ?? '',
    seen: seen === 'True',
    accepted: how.includes('AcceptNotification'),
    created: d && month <= 12 ? Date.UTC(year, month - 1, day, h, min, s) : null,
    at,
  };
}

/** Epoch ms of a log line's leading local timestamp
 *  ("2026.12.13 21:04:55 Log  - …"), or null when it has none. */
export function logLineTime(raw: string): number | null {
  const m = raw.match(/^(\d{4})\.(\d{2})\.(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const t = new Date(y, mo - 1, d, h, mi, s).getTime();
  return Number.isFinite(t) ? t : null;
}

/** VRChat's own lines about you and the room. The tag has to come right after
 *  the timestamp: scripts in a world write to this log too, and would
 *  otherwise be read as people joining. */
const GAME_LINE =
  /^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}:\d{2}\s+\w+\s+-\s+(?:\[Behaviour\] (.*)|(User Authenticated: .*)|((?:Received Notification|(?:\[API\] )?AcceptNotification for notification): ?<.*))$/;

/** The log to read: the newest one, by the start time in its name. With two
 *  VRChats open both files grow, and picking by last change flipped between
 *  them. Only when the newest has gone quiet while another still grows (that
 *  VRChat was closed) does the other one take over. */
export function pickLog(files: readonly { name: string; mtimeMs: number }[]): string | null {
  const byName = [...files].sort((a, b) => {
    const [x, y] = [stamp(a.name), stamp(b.name)];
    return x && y ? (x < y ? 1 : x > y ? -1 : 0) : b.mtimeMs - a.mtimeMs;
  });
  const newest = byName[0];
  if (!newest) return null;
  const active = byName.reduce((best, f) => (f.mtimeMs > best.mtimeMs ? f : best), newest);
  return (active.mtimeMs - newest.mtimeMs > QUIET_MS ? active : newest).name;
}
const QUIET_MS = 5 * 60_000;
/** "output_log_2026-12-13_21-04-55.txt" -> "2026-12-13_21-04-55" */
const stamp = (name: string): string =>
  /(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})/.exec(name)?.[1] ?? '';

/** "Entering Room" and "Joining wrld_" of one instance are paired only when
 *  they're this close together. */
const WORLD_PAIR_MS = 120_000;

export const EMPTY_LOG: VrchatLogSnapshot = {
  inWorld: false,
  world: '',
  instanceType: '',
  region: '',
  playerCount: 0,
  lastJoin: '',
  lastLeave: '',
  avatar: '',
  lastUpdate: 0,
};

/** Default log directory on Windows. (LOCALAPPDATA "Low" — note: this is
 *  a separate folder from %LOCALAPPDATA%; Unity apps that opt into low
 *  integrity get this directory.) */
function defaultLogDir(): string {
  return path.join(os.homedir(), 'AppData', 'LocalLow', 'VRChat', 'VRChat');
}

/** "friends(usr_x)~region(eu)" -> "friends"; "hidden(…" -> "friends+"; etc. */
export function instanceTypeOf(tag: string): string {
  const lc = tag.toLowerCase();
  if (lc.startsWith('hidden')) return 'friends+';
  if (lc.startsWith('friends')) return 'friends';
  if (lc.startsWith('private') && lc.includes('canrequestinvite')) return 'invite+';
  if (lc.startsWith('private')) return 'invite';
  if (lc.startsWith('group(')) {
    if (lc.includes('groupaccesstype(public)')) return 'group public';
    if (lc.includes('groupaccesstype(members)')) return 'group';
    return 'group+';
  }
  return 'public';
}

/** What kind of place "wrld_x:123~hidden(usr_x)~region(eu)" is. '' when
 *  somebody isn't in a world, 'private' when VRChat doesn't say. */
export function placeType(location: string): string {
  if (location === 'private') return 'private';
  const m = /^wrld_[^:~]+(?::[^~]*)?(?:~(.*))?$/.exec(location);
  return m ? instanceTypeOf(m[1] ?? '') : '';
}

export class VrchatLog extends EventEmitter {
  private snap: VrchatLogSnapshot = { ...EMPTY_LOG };
  private timer: NodeJS.Timeout | null = null;
  private currentFile: string | null = null;
  private offset = 0;
  private readonly dir: string;
  /** Carry-over for split lines across reads. */
  private tail = '';
  /** Whether we've ever seen a join/leave so the count is non-imaginary. */
  private playersSeen = new Set<string>();
  /** Halves of an instance entry waiting for their partner (VRChat logs the
   *  world name and the instance id on separate lines). */
  private pendingRoom: { name: string; at: number } | null = null;
  private pendingJoin: { instanceType: string; at: number } | null = null;

  constructor(dir = defaultLogDir()) {
    super();
    this.dir = dir;
  }

  start(): void {
    if (this.timer) return;
    log.info('[vrchatLog] starting; dir =', this.dir);
    this.timer = setInterval(() => {
      void this.tick();
    }, 1000);
    void this.tick();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.currentFile = null;
    this.offset = 0;
    this.tail = '';
    this.snap = { ...EMPTY_LOG };
    this.playersSeen.clear();
    this.pendingRoom = null;
    this.pendingJoin = null;
  }

  getSnapshot(): VrchatLogSnapshot {
    return { ...this.snap };
  }

  private async tick(): Promise<void> {
    try {
      const newest = await this.findNewestLog();
      if (!newest) return;
      if (newest !== this.currentFile) {
        // New log file: VRChat was just launched, so the world and people of
        // the last session are gone.
        this.snap = { ...EMPTY_LOG };
        log.info('[vrchatLog] switching to', newest);
        this.currentFile = newest;
        this.offset = 0;
        this.tail = '';
        this.playersSeen.clear();
        this.pendingRoom = null;
        this.pendingJoin = null;
        this.emit('file', newest);
      }
      const stat = await fs.stat(newest);
      if (stat.size < this.offset) {
        // File truncated (rare — VRChat doesn't usually do this) — reset.
        this.offset = 0;
      }
      if (stat.size === this.offset) return; // nothing new
      const fh = await fs.open(newest, 'r');
      try {
        const buf = Buffer.alloc(stat.size - this.offset);
        await fh.read(buf, 0, buf.length, this.offset);
        this.offset = stat.size;
        const chunk = this.tail + buf.toString('utf-8');
        const lines = chunk.split(/\r?\n/);
        // Last element might be a partial line — stash for next read.
        this.tail = lines.pop() ?? '';
        for (const line of lines) this.processLine(line);
        this.snap.lastUpdate = Date.now();
        this.emit('update', this.getSnapshot());
      } finally {
        await fh.close();
      }
    } catch {
      // Silently swallow — log dir may not exist (VRChat never run on this
      // PC, or non-Windows host). Logging on every tick would spam.
    }
  }

  /** The output_log_*.txt to read (see pickLog). */
  private async findNewestLog(): Promise<string | null> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.dir);
    } catch {
      return null;
    }
    const logs: { name: string; mtimeMs: number }[] = [];
    for (const name of entries) {
      if (!name.startsWith('output_log_') || !name.endsWith('.txt')) continue;
      try {
        logs.push({ name, mtimeMs: (await fs.stat(path.join(this.dir, name))).mtimeMs });
      } catch {
        /* skip */
      }
    }
    const pick = pickLog(logs);
    return pick && path.join(this.dir, pick);
  }

  /** Parse a single log line for known events. Line shape (typical):
   *    2024.07.04 17:23:01 Log        -  [Behaviour] OnPlayerJoined Alice
   *  We match on the message after the [Behaviour] tag (see GAME_LINE). */
  private processLine(raw: string): void {
    // Fast-skip empty lines.
    if (!raw || raw.length < 10) return;
    const line = GAME_LINE.exec(raw);
    if (!line) return;
    const at = logLineTime(raw) ?? Date.now();
    if (line[3]) {
      const notice = parseNotice(line[3], at);
      if (notice) this.emit('notice', notice);
      return;
    }
    const msg = line[1] ?? line[2] ?? '';

    // World entry — emitted as either "Joining wrld_xxx:1234~..." or
    // "Entering Room: <world name>". We pair them: the wrld_ line gives us
    // the instance tag (public/friends/etc.), the room line gives us the
    // human-readable world name.
    const joining = msg.match(/^Joining (wrld_[a-z0-9-]+):([^~\s]+)~?(\S*)/i);
    if (joining) {
      const tag = joining[3] ?? '';
      this.snap.inWorld = true;
      this.snap.instanceType = instanceTypeOf(tag);
      this.snap.region = (tag.match(/region\((\w+)\)/i)?.[1] ?? 'us').toLowerCase();
      // New instance = new headcount.
      this.playersSeen.clear();
      this.snap.playerCount = 0;
      this.snap.lastJoin = '';
      this.snap.lastLeave = '';
      this.pendingJoin = { instanceType: this.snap.instanceType, at };
      this.pairWorld();
      return;
    }
    const room = msg.match(/^Entering Room: (.+)$/);
    if (room) {
      this.snap.world = (room[1] ?? '').trim();
      this.pendingRoom = { name: this.snap.world, at };
      this.pairWorld();
      return;
    }

    const self =
      msg.match(/^User Authenticated: (.+?) \(usr_/) ??
      msg.match(/^Initialized PlayerAPI "(.+)" is local/);
    if (self) {
      const name = (self[1] ?? '').trim();
      if (name) this.emit('self', name);
      return;
    }

    const join = msg.match(/^OnPlayerJoined\s+(.+?)(?:\s\((usr_[^)]+)\))?\s*$/);
    if (join) {
      const name = (join[1] ?? '').trim();
      if (name) {
        if (!this.playersSeen.has(name)) {
          this.playersSeen.add(name);
          this.snap.playerCount = this.playersSeen.size;
        }
        this.snap.lastJoin = name;
        this.emit('join', { name, userId: join[2] ?? '', at } satisfies LogPlayerEvent);
      }
      return;
    }

    const leave = msg.match(/^OnPlayerLeft\s+(.+?)(?:\s\((usr_[^)]+)\))?\s*$/);
    if (leave) {
      const name = (leave[1] ?? '').trim();
      if (name) {
        if (this.playersSeen.delete(name)) {
          this.snap.playerCount = this.playersSeen.size;
        }
        this.snap.lastLeave = name;
        this.emit('leave', { name, userId: leave[2] ?? '', at } satisfies LogPlayerEvent);
      }
      return;
    }

    if (msg.startsWith('OnLeftRoom')) {
      this.snap.inWorld = false;
      this.snap.playerCount = 0;
      this.playersSeen.clear();
      this.emit('leftRoom', at);
      return;
    }

    // Avatar switch: "Switching <something> to avtr_<id>" or
    // "Initialized player <displayName> ..." — name often appears only in
    // the metadata fetch line. We try a couple of forms.
    const avtr = msg.match(/^Switching .* to (.+?)(?:\s\(avtr_|$)/);
    if (avtr) {
      const name = (avtr[1] ?? '').trim();
      if (name && !name.startsWith('avtr_')) this.snap.avatar = name;
      return;
    }
  }

  /** Emit 'world' once both halves of an instance entry have arrived, in
   *  whichever order VRChat wrote them. */
  private pairWorld(): void {
    const room = this.pendingRoom;
    const join = this.pendingJoin;
    if (!room || !join || Math.abs(room.at - join.at) > WORLD_PAIR_MS) return;
    this.pendingRoom = null;
    this.pendingJoin = null;
    this.emit('world', {
      name: room.name,
      instanceType: join.instanceType,
      at: Math.min(room.at, join.at),
    } satisfies LogWorldEvent);
  }
}
