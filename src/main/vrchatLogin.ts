// An optional VRChat login, for who your friends are and when they come online.
//
// VRChat's rules say apps may not ask for or keep a login, so this is only in
// a build made for it (npm run package:login), never in the public one.
//
// The player logs in on VRChat's own page (vrchatLoginWindow.ts); what they type
// is never read. The login VRChat gives for it is kept encrypted by Windows in
// a file of its own, not in the settings or their backups. It is sent to VRChat
// only, and never logged.
//
// Only reading: the one thing this asks VRChat to change is to sign out.

import { promises as fs } from 'fs';
import log from 'electron-log';
import type { ActivityEvent } from '../shared/activity';
import type { VrchatLoginStatus } from '../shared/types';
import type { Vault } from './secretKey';
import type { LoginWindow } from './vrchatLoginWindow';
import { placeType, type LogNotice } from './vrchatLog';
import type { VrcxPresence } from './vrcx';

const API = 'https://api.vrchat.cloud/api/1';
const PIPELINE = 'wss://pipeline.vrchat.cloud/';
/** VRChat says "offline" for a moment when a friend changes worlds. */
const OFFLINE_WAIT_MS = 170_000;
/** After a longer gap than this, what changed is no longer news. */
const GAP_MS = 5 * 60_000;
const RETRY_MS = 5_000;
const RETRY_MAX_MS = 10 * 60_000;
/** Start afresh now and then: a connection can die without a sign. */
const RENEW_MS = 60 * 60_000;
const PAGE = 100;
const MOST_FRIENDS = 5000;
/** World names are asked for one by one, not faster than this. */
const WORLD_GAP_MS = 2_000;
const MOST_WAITING = 20;

type Json = Record<string, unknown>;
interface Socket {
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  close(): void;
}
type SocketClass = new (url: string, opts: { headers: Record<string, string> }) => Socket;

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly waitMs: number,
  ) {
    super(`HTTP ${status}`);
  }
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const obj = (v: unknown): Json => {
  let o = v;
  if (typeof v === 'string') {
    try {
      o = JSON.parse(v);
    } catch {
      return {};
    }
  }
  return o && typeof o === 'object' && !Array.isArray(o) ? (o as Json) : {};
};
const ids = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** The two cookies that are the login, or '' when there is none. */
export function loginCookies(lines: readonly string[]): string {
  const found: string[] = [];
  for (const line of lines) {
    const m = /^(auth|twoFactorAuth)=([\w.~+/=-]+)(?:;|$)/.exec(line);
    if (m) found.push(`${m[1]}=${m[2]}`);
  }
  return found.some((c) => c.startsWith('auth=')) ? found.join('; ') : '';
}

/** The login window stays on VRChat's own website: it has no address bar, so
 *  nobody could tell a look-alike page from the real one. */
export function isVrchatPage(url: string): boolean {
  try {
    const u = new URL(url);
    const ours = u.hostname === 'vrchat.com' || u.hostname.endsWith('.vrchat.com');
    return u.protocol === 'https:' && ours && !u.port && !u.username && !u.password;
  } catch {
    return false;
  }
}

const NOTICES = new Set([
  'invite',
  'requestInvite',
  'inviteResponse',
  'requestInviteResponse',
  'friendRequest',
  'boop',
]);

/** A notification from VRChat, as the log reader would have given it. */
export function liveNotice(
  raw: Json,
  nameOf: (id: string) => string,
  at: number,
): LogNotice | null {
  const type = text(raw.type);
  if (!NOTICES.has(type)) return null;
  const userId = text(raw.senderUserId);
  const from = (text(raw.senderUsername) || nameOf(userId)).slice(0, 40);
  if (!from) return null;
  const details = obj(raw.details);
  const created = Date.parse(text(raw.created_at) || text(raw.createdAt));
  const said =
    text(details.inviteMessage) || text(details.requestMessage) || text(details.responseMessage);
  return {
    type: type as LogNotice['type'],
    id: text(raw.id),
    from,
    userId,
    world: text(details.worldName).slice(0, 60),
    message: said.slice(0, 120),
    seen: false,
    accepted: false,
    created: Number.isNaN(created) ? null : created,
    at,
  };
}

export class VrchatLogin {
  private state: VrchatLoginStatus['state'] = 'out';
  private cookie = '';
  private loaded = false;
  private wanted = false;
  private name = '';
  private window: LoginWindow | null = null;
  private trying = false;
  private next = '';
  private problem = '';
  /** Everything started for an older sign-in or connection stops by itself. */
  private run = 0;
  private asking = 0;
  private socket: Socket | null = null;
  private timer: NodeJS.Timeout | null = null;
  private renew: NodeJS.Timeout | null = null;
  private tries = 0;
  private lostAt = 0;
  private opened = false;
  private names = new Map<string, string>();
  private online = new Set<string>();
  private leaving = new Map<string, NodeJS.Timeout>();
  /** Where friends are, to not tell the same twice. */
  private places = new Map<string, string>();
  private worlds = new Map<string, string>();
  private asks: Promise<unknown> = Promise.resolve();
  private asksWaiting = 0;
  private askAgainAt = 0;

  constructor(
    private readonly opts: {
      file: string;
      vault: Vault;
      agent: string;
      openWindow: (onLogin: (cookies: string[]) => void, onClosed: () => void) => LoginWindow;
      onPresence: (p: VrcxPresence) => void;
      onNotice: (n: LogNotice) => void;
      /** For the Activity Log. */
      onActivity?: (e: ActivityEvent) => void;
      worldGapMs?: number;
      offlineWaitMs?: number;
      retryMs?: number;
    },
  ) {}

  status(): VrchatLoginStatus {
    return {
      state: this.state,
      name: this.name,
      friends: this.names.size,
      problem: this.problem,
    };
  }

  get signedIn(): boolean {
    return this.cookie !== '';
  }

  isFriend(name: string, userId: string): boolean {
    if (userId) return this.names.has(userId);
    const key = name.trim().toLowerCase();
    for (const n of this.names.values()) if (n.toLowerCase() === key) return true;
    return false;
  }

  /** Friend Alerts is on or off. The login is kept either way. */
  async setEnabled(on: boolean): Promise<void> {
    this.wanted = on;
    if (!this.loaded) {
      this.loaded = true;
      try {
        const sealed = await fs.readFile(this.opts.file, 'utf8');
        const saved = loginCookies((this.opts.vault.open(sealed) ?? '').split('; '));
        if (!this.cookie) this.cookie = saved;
      } catch {
        /* not signed in */
      }
    }
    if (!this.wanted) {
      this.stopAsking();
      this.disconnect();
      this.state = 'out';
      if (this.cookie) this.state = 'paused';
      return;
    }
    if (this.cookie && (this.state === 'out' || this.state === 'paused')) this.connect();
  }

  /** Open VRChat's login page, or bring it back to the front. */
  signIn(): void {
    if (this.cookie) return;
    if (this.window) return this.window.show();
    const mine = ++this.asking;
    this.problem = '';
    this.state = 'waiting';
    this.window = this.opts.openWindow(
      (cookies) => void this.tryLogin(mine, loginCookies(cookies)),
      () => {
        if (mine !== this.asking) return;
        this.window = null;
        this.cancel();
      },
    );
  }

  /** The page has a login. After only the password it may not be complete:
   *  then VRChat doesn't say who this is yet, and the page goes on. */
  private async tryLogin(mine: number, cookie: string): Promise<void> {
    if (!cookie || mine !== this.asking) return;
    // Looked at once more afterwards: the second step may be done by then.
    this.next = this.trying ? cookie : '';
    if (this.trying) return;
    this.trying = true;
    try {
      const { json } = await this.ask('GET', '/auth/user', undefined, cookie);
      if (mine !== this.asking || !text(json.id)) return;
      this.cookie = cookie;
      this.stopAsking();
      await this.keep();
      if (this.cookie !== cookie) {
        // Signed out while it was being saved.
        await fs.rm(this.opts.file, { force: true });
        return;
      }
      if (this.wanted) this.connect();
      else this.state = 'paused';
    } catch (e) {
      if (mine !== this.asking || (e instanceof HttpError && e.status === 401)) return;
      log.warn('[vrchat login] sign-in failed:', (e as Error).message);
      this.stopAsking();
      this.state = 'out';
      this.problem =
        e instanceof HttpError && e.status === 429
          ? 'VRChat asks to wait a while. Try again later.'
          : 'VRChat could not be reached. Try again.';
    } finally {
      this.trying = false;
      if (this.next) void this.tryLogin(mine, this.next);
    }
  }

  cancel(): void {
    if (this.state !== 'waiting') return;
    this.stopAsking();
    this.state = 'out';
  }

  async signOut(): Promise<void> {
    const cookie = this.cookie;
    this.disconnect();
    this.forget();
    this.state = 'out';
    this.problem = '';
    // Whatever happens to the file, VRChat is told: then the login is worthless.
    try {
      await fs.rm(this.opts.file, { force: true });
    } catch (e) {
      log.warn('[vrchat login] the file could not be deleted:', (e as Error).message);
    }
    if (!cookie) return;
    try {
      await this.ask('PUT', '/logout', undefined, cookie);
    } catch (e) {
      log.warn('[vrchat login] VRChat did not confirm signing out:', (e as Error).message);
      this.problem = 'Signed out here, but VRChat could not be told.';
    }
  }

  /** The PC woke up: the old connection is dead, even if nothing says so. */
  reconnect(): void {
    if (!this.wanted || !this.cookie) return;
    this.tries = 0;
    this.connect();
  }

  dispose(): void {
    this.stopAsking();
    this.disconnect();
  }

  private stopAsking(): void {
    this.asking++;
    this.next = '';
    const w = this.window;
    this.window = null;
    w?.close();
  }

  private forget(): void {
    this.cookie = '';
    this.name = '';
    this.lostAt = 0;
    this.names.clear();
    this.online.clear();
    this.places.clear();
  }

  private async keep(): Promise<void> {
    const sealed = this.opts.vault.seal(this.cookie);
    // Never written as it is: without Windows' help it lasts until the app closes.
    if (!sealed) return;
    try {
      await fs.writeFile(this.opts.file, sealed, { mode: 0o600 });
    } catch (e) {
      log.warn('[vrchat login] could not be saved:', (e as Error).message);
    }
  }

  private async ask(
    method: string,
    path: string,
    body?: Json,
    cookie = this.cookie,
  ): Promise<{ json: Json; list: Json[] }> {
    const headers: Record<string, string> = { 'User-Agent': this.opts.agent };
    if (cookie) headers.Cookie = cookie;
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(API + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      // The login must not follow a redirect to somewhere else.
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    const raw = await res.text();
    if (!res.ok) {
      const after = Number(res.headers.get('retry-after'));
      throw new HttpError(res.status, after > 0 ? after * 1000 : 0);
    }
    let parsed: unknown = {};
    try {
      parsed = JSON.parse(raw);
    } catch {
      /* some answers are empty */
    }
    return {
      json: obj(parsed),
      list: Array.isArray(parsed) ? parsed.map(obj) : [],
    };
  }

  private disconnect(): void {
    this.run++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.renew) clearTimeout(this.renew);
    this.renew = null;
    for (const t of this.leaving.values()) clearTimeout(t);
    this.leaving.clear();
    const s = this.socket;
    this.socket = null;
    if (this.opened) this.lostAt = Date.now();
    this.opened = false;
    if (!s) return;
    s.onclose = null;
    s.onerror = null;
    s.onmessage = null;
    s.onopen = null;
    try {
      s.close();
    } catch {
      /* already closed */
    }
  }

  private connect(): void {
    this.disconnect();
    const mine = this.run;
    if (this.state !== 'in') this.state = 'connecting';
    this.load(mine).catch((e: unknown) => {
      if (mine !== this.run) return;
      if (e instanceof HttpError && e.status === 401) {
        log.info('[vrchat login] the login has ended');
        this.disconnect();
        this.forget();
        this.state = 'out';
        this.problem = 'VRChat ended the login. Sign in again.';
        void fs.rm(this.opts.file, { force: true });
        return;
      }
      log.warn('[vrchat login] cannot connect:', (e as Error).message);
      this.again(e instanceof HttpError ? Math.max(e.waitMs, e.status === 429 ? 600_000 : 0) : 0);
    });
  }

  /** Try again later, each time a bit later, and not all apps at once. */
  private again(atLeast = 0): void {
    this.disconnect();
    this.state = 'offline';
    const step = Math.min(RETRY_MAX_MS, (this.opts.retryMs ?? RETRY_MS) * 2 ** this.tries++);
    this.timer = setTimeout(
      () => this.connect(),
      Math.max(atLeast, step) * (1 + Math.random() * 0.3),
    );
  }

  private async load(mine: number): Promise<void> {
    const me = (await this.ask('GET', '/auth/user')).json;
    if (mine !== this.run) return;
    // Without this it is not a full login (a second step is missing).
    if (!text(me.id)) throw new HttpError(401, 0);
    this.name = text(me.displayName).slice(0, 40);
    const friends = new Set(ids(me.friends));
    if ([...friends].some((id) => !this.names.has(id))) {
      for (const offline of [false, true]) {
        for (let offset = 0; offset < MOST_FRIENDS; offset += PAGE) {
          const { list } = await this.ask(
            'GET',
            `/auth/user/friends?offline=${offline}&n=${PAGE}&offset=${offset}`,
          );
          if (mine !== this.run) return;
          for (const f of list) this.known(text(f.id), f);
          if (list.length < PAGE) break;
        }
      }
    }
    // The list can lag behind; who is on it but unnamed gets a name later.
    for (const id of friends) if (!this.names.has(id)) this.names.set(id, '');
    for (const id of [...this.names.keys()]) if (!friends.has(id)) this.names.delete(id);

    const now = new Set(ids(me.onlineFriends));
    const news = this.lostAt > 0 && Date.now() - this.lostAt < GAP_MS;
    // What friends did meanwhile was missed.
    if (!news) this.opts.onActivity?.({ kind: 'start', at: Date.now(), src: 'account' });
    const before = this.online;
    this.online = now;
    if (news) {
      for (const id of now) if (!before.has(id)) this.tell(id, true);
      for (const id of before) {
        if (now.has(id) || !friends.has(id)) continue;
        now.add(id);
        this.wentOff(id);
      }
    }
    this.listen(mine);
  }

  private listen(mine: number): void {
    const token = /(?:^|; )auth=([^;]+)/.exec(this.cookie)?.[1] ?? '';
    const Ws = (globalThis as unknown as { WebSocket: SocketClass }).WebSocket;
    const s = new Ws(`${PIPELINE}?auth=${encodeURIComponent(token)}`, {
      headers: { 'User-Agent': this.opts.agent },
    });
    this.socket = s;
    const lost = () => {
      if (mine === this.run) this.again();
    };
    s.onclose = lost;
    s.onerror = lost;
    s.onopen = () => {
      if (mine !== this.run) return;
      this.state = 'in';
      this.opened = true;
      this.problem = '';
      this.renew = setTimeout(() => this.connect(), RENEW_MS * (0.8 + Math.random() * 0.4));
      // Only a connection that lasts counts as a good one.
      this.timer = setTimeout(() => (this.tries = 0), 60_000);
    };
    s.onmessage = (e) => {
      if (mine === this.run && typeof e.data === 'string') this.hear(e.data);
    };
  }

  private hear(data: string): void {
    const m = obj(data);
    const c = obj(m.content);
    const id = text(c.userId);
    const user = obj(c.user);
    switch (m.type) {
      case 'friend-online': {
        if (!id) return;
        this.known(id, user);
        const wait = this.leaving.get(id);
        if (wait) clearTimeout(wait);
        this.leaving.delete(id);
        const back = this.online.has(id);
        if (!back) {
          this.online.add(id);
          this.tell(id, true);
        }
        this.went(id, c);
        return;
      }
      // "Active" is on the website, not in the game.
      case 'friend-active':
      case 'friend-offline':
        this.known(id, user);
        this.wentOff(id);
        return;
      case 'friend-add':
        this.known(id, user);
        this.note(id, { kind: 'newFriend', at: Date.now() });
        return;
      case 'friend-update':
        this.known(id, user);
        return;
      case 'friend-location':
        this.known(id, user);
        this.went(id, c);
        return;
      case 'friend-delete':
        this.note(id, { kind: 'unfriend', at: Date.now() });
        this.places.delete(id);
        this.names.delete(id);
        this.online.delete(id);
        return;
      case 'notification':
      case 'notification-v2': {
        const n = liveNotice(c, (who) => this.names.get(who) ?? '', Date.now());
        if (n) this.opts.onNotice(n);
        return;
      }
    }
  }

  private known(id: string, user: Json): void {
    const name = text(user.displayName).slice(0, 40);
    if (id && name) this.names.set(id, name);
  }

  private note(id: string, e: Omit<ActivityEvent, 'src' | 'name' | 'userId'>): void {
    const name = this.names.get(id);
    if (name) this.opts.onActivity?.({ ...e, name, userId: id, src: 'account' });
  }

  /** A friend is in another world. Private ones stay private: VRChat doesn't
   *  say which, and nobody is asked. */
  private went(id: string, c: Json): void {
    const location = text(c.location);
    const type = placeType(location);
    if (!type || !this.opts.onActivity || this.places.get(id) === location) return;
    this.places.set(id, location);
    const at = Date.now();
    const world = /^wrld_[\w-]+/.exec(location)?.[0] ?? '';
    const said = text(obj(c.world).name).slice(0, 80);
    if (world && said) this.worlds.set(world, said);
    void this.worldName(world).then((name) =>
      this.note(id, { kind: 'moved', at, type, world: name || undefined }),
    );
  }

  /** The name of a world, asked for once. '' when it can't be found out. */
  private worldName(id: string): Promise<string> {
    const have = this.worlds.get(id);
    if (!id || have !== undefined) return Promise.resolve(have ?? '');
    if (this.asksWaiting >= MOST_WAITING || Date.now() < this.askAgainAt)
      return Promise.resolve('');
    this.asksWaiting++;
    const mine = this.run;
    const answer = this.asks.then(async () => {
      try {
        const known = this.worlds.get(id);
        if (known !== undefined || mine !== this.run || Date.now() < this.askAgainAt)
          return known ?? '';
        const { json } = await this.ask('GET', `/worlds/${id}`);
        const name = text(json.name).slice(0, 80);
        if (this.worlds.size > 2000) this.worlds.clear();
        this.worlds.set(id, name);
        return name;
      } catch (e) {
        if (e instanceof HttpError) {
          if (e.status === 429) this.askAgainAt = Date.now() + Math.max(e.waitMs, 600_000);
          // A world that is gone: not again.
          else if (e.status === 404) this.worlds.set(id, '');
        }
        return '';
      } finally {
        this.asksWaiting--;
      }
    });
    this.asks = answer.then(
      () => new Promise((r) => setTimeout(r, this.opts.worldGapMs ?? WORLD_GAP_MS)),
    );
    return answer;
  }

  private wentOff(id: string): void {
    if (!this.online.has(id) || this.leaving.has(id)) return;
    const at = Date.now();
    this.leaving.set(
      id,
      setTimeout(() => {
        this.leaving.delete(id);
        this.places.delete(id);
        if (this.online.delete(id)) this.tell(id, false, at);
      }, this.opts.offlineWaitMs ?? OFFLINE_WAIT_MS),
    );
  }

  private tell(id: string, online: boolean, at = Date.now()): void {
    const name = this.names.get(id);
    this.note(id, { kind: online ? 'online' : 'offline', at });
    if (name) this.opts.onPresence({ name, userId: id, online, world: '', at: Date.now() });
  }
}
