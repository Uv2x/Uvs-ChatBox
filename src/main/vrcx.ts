// VRCX (a separate app some players use) knows who your friends are and when
// they come online: it is logged in to VRChat, this app is not. VRCX keeps
// both in a database file on this PC. This reads those two lists from it, and
// for the Activity Log also which worlds friends went to and who became or
// stopped being a friend. Nothing else: the same file can hold VRCX's login,
// which is none of our business. The file is opened for reading only, for a few
// milliseconds.

import { promises as fs, readdirSync } from 'fs';
import * as path from 'path';
import * as os from 'os';
import log from 'electron-log';
import type { ActivityEvent } from '../shared/activity';
import type { VrcxStatus } from '../shared/types';
import { placeType } from './vrchatLog';

const EVERY_MS = 5_000;
/** Older than this is history: the PC slept, or VRCX caught up. */
const STALE_MS = 5 * 60_000;
/** More at once is not news either. */
const MOST = 200;
/** History for the Activity Log, from each table. */
const MOST_HISTORY = 30_000;
const DAY_MS = 24 * 60 * 60_000;

export interface VrcxPresence {
  name: string;
  userId: string;
  online: boolean;
  /** Where they are, when VRCX knows. */
  world: string;
  /** Epoch ms. */
  at: number;
}

type Row = Record<string, unknown>;
interface Database {
  prepare(sql: string): { all(...values: unknown[]): Row[]; get(...values: unknown[]): Row };
  close(): void;
}
interface Sqlite {
  DatabaseSync: new (file: string, opts: { readOnly: boolean; timeout: number }) => Database;
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** VRCX makes a set of tables for each account that logged in. The one in use
 *  is the one with the latest news. Only names VRCX itself makes. */
function account(db: Database): string | null {
  const names = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((r) => text(r.name));
  const all = names
    .map((n) => /^(\w+)_feed_online_offline$/.exec(n)?.[1])
    .filter((p): p is string => !!p && names.includes(`${p}_friend_log_current`));
  let best: { prefix: string; last: string } | null = null;
  for (const prefix of all) {
    const last = text(
      db
        .prepare(`SELECT created_at FROM "${prefix}_feed_online_offline" ORDER BY id DESC LIMIT 1`)
        .all()[0]?.created_at,
    );
    if (!best || last > best.last) best = { prefix, last };
  }
  return best?.prefix ?? null;
}

const home = (): string =>
  path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'VRCX');

/** A line of VRCX's lists, for the Activity Log. */
function activity(list: string, r: Row): ActivityEvent | null {
  const at = Date.parse(text(r.created_at));
  const name = text(r.display_name).slice(0, 40);
  if (!name || Number.isNaN(at)) return null;
  const about = { at, src: 'vrcx', name, userId: text(r.user_id) || undefined } as const;
  if (list === 'friend_log_history') {
    const old = text(r.previous_display_name).slice(0, 40);
    if (r.type === 'Friend') return { ...about, kind: 'newFriend' };
    if (r.type === 'Unfriend') return { ...about, kind: 'unfriend' };
    if (r.type === 'DisplayName') return { ...about, kind: 'renamed', text: old || undefined };
    return null;
  }
  const type = placeType(text(r.location));
  // The name can come without its place, and the other way round.
  const where = { world: text(r.world_name).slice(0, 80) || undefined, type: type || undefined };
  if (list === 'feed_gps') return type ? { ...about, ...where, kind: 'moved' } : null;
  if (r.type === 'Online') return { ...about, ...where, kind: 'online' };
  return r.type === 'Offline' ? { ...about, kind: 'offline' } : null;
}
const HISTORY = {
  feed_online_offline: 'created_at, user_id, display_name, type, location, world_name',
  feed_gps: 'created_at, user_id, display_name, location, world_name',
  friend_log_history: 'created_at, user_id, display_name, type, previous_display_name',
} as const;

/** Where VRCX keeps its database: the player can move it. */
async function databaseFile(dir: string): Promise<string> {
  try {
    const raw = (await fs.readFile(path.join(dir, 'VRCX.json'), 'utf8')).replace(/^\uFEFF/, '');
    const moved = text((JSON.parse(raw) as Row).VRCX_DatabaseLocation);
    if (moved) return moved;
  } catch {
    /* the usual place */
  }
  return path.join(dir, 'VRCX.sqlite3');
}

/** VRCX opens a pipe while it runs. Only its name is looked at. */
function vrcxRunning(): boolean {
  try {
    return readdirSync('\\\\.\\pipe\\').some((n) => n.startsWith('vrcx-ipc'));
  } catch {
    return false;
  }
}

export class VrcxWatch {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private state: VrcxStatus['state'] = 'off';
  private prefix = '';
  private lastId = 0;
  private changed = '';
  private failed = 0;
  private ids = new Set<string>();
  private names = new Set<string>();
  /** Days of history for the Activity Log, 0 = it doesn't want any. */
  private days = 0;
  private logged = new Map<string, number>();

  constructor(
    private readonly opts: {
      onPresence: (p: VrcxPresence) => void;
      /** For the Activity Log: history at first, then what is new. */
      onActivity?: (events: ActivityEvent[]) => void;
      dir?: string;
      running?: () => boolean;
      now?: () => number;
    },
  ) {}

  setEnabled(on: boolean): void {
    if (on === !!this.timer) return;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.state = on ? 'closed' : 'off';
    this.forget();
    if (!on) return;
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    void this.tick();
  }

  /** The Activity Log wants to know too, this many days back. */
  setHistory(days: number): void {
    if (days === this.days) return;
    // What it has already isn't taken twice; longer ago is new to it.
    if (days > this.days) this.logged.clear();
    this.days = days;
    this.changed = '';
    if (this.timer) void this.tick();
  }

  dispose(): void {
    this.setEnabled(false);
  }

  status(): VrcxStatus {
    return { state: this.state, friends: this.ids.size };
  }

  isFriend(name: string, userId: string): boolean {
    // A name can be taken over by someone else, an id can't.
    return userId ? this.ids.has(userId) : this.names.has(name.trim().toLowerCase());
  }

  private forget(): void {
    this.prefix = '';
    this.lastId = 0;
    this.changed = '';
    this.logged.clear();
    this.ids.clear();
    this.names.clear();
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const file = await databaseFile(this.opts.dir ?? home());
      const stamp = async (f: string) =>
        fs.stat(f).then(
          (s) => `${s.mtimeMs} ${s.size}`,
          () => '',
        );
      const main = await stamp(file);
      if (this.state === 'off') return;
      if (!main) {
        this.forget();
        this.state = 'missing';
        return;
      }
      const changed = `${file} ${main} ${await stamp(`${file}-wal`)}`;
      // Switched off while the file was looked at.
      if ((this.state as string) === 'off') return;
      if (changed !== this.changed) {
        // Before reading: the log can be switched on in the middle of it.
        this.changed = changed;
        try {
          this.read(file);
        } catch (e) {
          this.changed = '';
          throw e;
        }
      }
      this.failed = 0;
      this.state = (this.opts.running ?? vrcxRunning)() ? 'on' : 'closed';
    } catch (e) {
      // Once or twice: VRCX is writing right now. Longer: an update changed
      // the file.
      if (this.state === 'off' || ++this.failed < 3) return;
      if (this.state !== 'error') log.warn('[vrcx] cannot read:', e);
      this.state = 'error';
    } finally {
      this.busy = false;
    }
  }

  private read(file: string): void {
    // Part of Electron, so no package is needed for it.
    const sqlite = process.getBuiltinModule('node:sqlite') as unknown as Sqlite;
    const db = new sqlite.DatabaseSync(file, { readOnly: true, timeout: 250 });
    let news: Row[] = [];
    let history: ActivityEvent[] = [];
    try {
      const prefix = account(db);
      if (!prefix) throw new Error('no friends lists in it');
      const feed = `"${prefix}_feed_online_offline"`;
      const friends = db
        .prepare(`SELECT user_id, display_name FROM "${prefix}_friend_log_current"`)
        .all();
      if (prefix === this.prefix) {
        news = db
          .prepare(
            `SELECT id, created_at, user_id, display_name, type, world_name FROM ${feed} WHERE id > ? ORDER BY id DESC LIMIT ${MOST}`,
          )
          .all(this.lastId)
          .reverse();
      }
      if (prefix !== this.prefix) this.logged.clear();
      if (this.days) history = this.history(db, prefix);
      const newest = Number(db.prepare(`SELECT MAX(id) AS id FROM ${feed}`).get().id ?? 0);
      // The first look only finds out where the news begins.
      this.lastId = newest;
      this.prefix = prefix;
      this.ids = new Set(friends.map((f) => text(f.user_id)));
      this.names = new Set(friends.map((f) => text(f.display_name).toLowerCase()));
    } finally {
      db.close();
    }
    if (history.length) this.opts.onActivity?.(history);
    const now = (this.opts.now ?? Date.now)();
    for (const r of news) {
      const at = Date.parse(text(r.created_at));
      const type = text(r.type);
      const name = text(r.display_name).slice(0, 40);
      if (!name || !(now - at < STALE_MS) || (type !== 'Online' && type !== 'Offline')) continue;
      this.opts.onPresence({
        name,
        userId: text(r.user_id),
        online: type === 'Online',
        world: text(r.world_name).slice(0, 60),
        at,
      });
    }
  }

  /** What the Activity Log hasn't had yet. */
  private history(db: Database, prefix: string): ActivityEvent[] {
    const since = new Date((this.opts.now ?? Date.now)() - this.days * DAY_MS).toISOString();
    const there = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((r) => text(r.name)),
    );
    const out: ActivityEvent[] = [];
    for (const [list, columns] of Object.entries(HISTORY)) {
      const table = `${prefix}_${list}`;
      // Not in every version of VRCX.
      if (!there.has(table)) continue;
      try {
        const rows = db
          .prepare(
            `SELECT id, ${columns} FROM "${table}" WHERE id > ? AND created_at > ? ORDER BY id DESC LIMIT ${MOST_HISTORY}`,
          )
          .all(this.logged.get(table) ?? 0, since);
        if (rows[0]) this.logged.set(table, Number(rows[0].id));
        for (const r of rows) {
          const e = activity(list, r);
          if (e) out.push(e);
        }
      } catch (e) {
        // The alerts don't need this: they go on.
        if (!this.logged.has(table)) log.warn('[vrcx] no history from', list, (e as Error).message);
        this.logged.set(table, this.logged.get(table) ?? 0);
      }
    }
    return out.sort((a, b) => a.at - b.at);
  }
}
