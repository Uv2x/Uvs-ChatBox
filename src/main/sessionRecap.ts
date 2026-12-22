// Session recap: what happened between VRChat starting and closing — time
// played, worlds visited, people you shared an instance with, and songs
// heard — plus a small history in userData/sessions.json.
//
// Fed by VrchatLog events (worlds, joins, your own name) and the media
// reader (songs). Everything stays on this PC.

import { promises as fs } from 'fs';
import log from 'electron-log';
import type { SessionRecap } from '../shared/types';

// The text helpers live in shared/ so the Session Recap panel uses them too.
export { durationText, recapSummary, topWorld, recapNotifyText } from '../shared/recapText';

const MAX_WORLDS = 100;
const MAX_PEOPLE = 500;
const MAX_SONGS = 300;
const MAX_HISTORY = 50;
/** Sessions shorter than this with no world visited aren't worth keeping
 *  (a crash on launch, a quick settings check…). */
const MIN_SESSION_MS = 2 * 60_000;

type World = { name: string; instanceType: string; at: number };

/** Turn collected pieces into a recap: each world's minutes run until the
 *  next world (or the end of the session). */
export function buildRecap(input: {
  startedAt: number;
  endedAt: number;
  worlds: World[];
  people: string[];
  songs: Array<{ title: string; artist: string }>;
}): SessionRecap {
  const worlds = input.worlds.map((w, i) => {
    const until = input.worlds[i + 1]?.at ?? input.endedAt;
    return { ...w, minutes: Math.max(0, Math.round((until - w.at) / 60_000)) };
  });
  return {
    id: String(input.startedAt),
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    worlds,
    people: [...input.people],
    songs: input.songs.map((s) => ({ ...s })),
  };
}

/** Collects the current session. Reset whenever VRChat starts a new log. */
export class SessionRecorder {
  private worlds: World[] = [];
  private people: string[] = [];
  private peopleKeys = new Set<string>();
  private songs: Array<{ title: string; artist: string }> = [];
  private songKeys = new Set<string>();
  private self = '';

  reset(): void {
    this.worlds = [];
    this.people = [];
    this.peopleKeys.clear();
    this.songs = [];
    this.songKeys.clear();
    this.self = '';
  }

  /** Your own display name — never counted as someone you met. */
  setSelf(name: string): void {
    this.self = name;
    const key = name.toLowerCase();
    if (this.peopleKeys.delete(key)) {
      this.people = this.people.filter((p) => p.toLowerCase() !== key);
    }
  }

  onWorld(w: World): void {
    if (!w.name || this.worlds.length >= MAX_WORLDS) return;
    this.worlds.push({ name: w.name, instanceType: w.instanceType, at: w.at });
  }

  onJoin(name: string): void {
    const key = name.trim().toLowerCase();
    if (!key || key === this.self.toLowerCase() || this.peopleKeys.has(key)) return;
    if (this.people.length >= MAX_PEOPLE) return;
    this.peopleKeys.add(key);
    this.people.push(name.trim());
  }

  onSong(title: string, artist: string): void {
    const t = title.trim();
    if (!t) return;
    const key = `${t}\u0000${artist.trim()}`.toLowerCase();
    if (this.songKeys.has(key) || this.songs.length >= MAX_SONGS) return;
    this.songKeys.add(key);
    this.songs.push({ title: t, artist: artist.trim() });
  }

  /** True once anything has been collected. */
  hasData(): boolean {
    return this.worlds.length > 0 || this.people.length > 0 || this.songs.length > 0;
  }

  /** The session so far. `startedAt` falls back to the first world entered. */
  snapshot(startedAt: number | null, now: number): SessionRecap {
    return buildRecap({
      startedAt: startedAt ?? this.worlds[0]?.at ?? now,
      endedAt: now,
      worlds: this.worlds,
      people: this.people,
      songs: this.songs,
    });
  }

  /** Close the session: returns its recap (null when too short to matter)
   *  and starts over. */
  finish(startedAt: number | null, now: number): SessionRecap | null {
    const recap = this.snapshot(startedAt, now);
    this.reset();
    const worthKeeping =
      recap.worlds.length > 0 || recap.endedAt - recap.startedAt >= MIN_SESSION_MS;
    return worthKeeping ? recap : null;
  }
}

/** The same session noted twice: before this app was restarted, and after.
 *  Worlds and people are read again from VRChat's log, songs are not. */
export function mergeRecap(before: SessionRecap, after: SessionRecap): SessionRecap {
  const song = (s: { title: string; artist: string }) =>
    `${s.title}\u0000${s.artist}`.toLowerCase();
  const heard = new Set(before.songs.map(song));
  const met = new Set(before.people.map((p) => p.toLowerCase()));
  return {
    ...after,
    worlds: after.worlds.length >= before.worlds.length ? after.worlds : before.worlds,
    people: [...before.people, ...after.people.filter((p) => !met.has(p.toLowerCase()))],
    songs: [...before.songs, ...after.songs.filter((s) => !heard.has(song(s)))],
  };
}

function isRecap(x: unknown): x is SessionRecap {
  const r = x as SessionRecap;
  return (
    !!r &&
    typeof r.id === 'string' &&
    typeof r.startedAt === 'number' &&
    typeof r.endedAt === 'number' &&
    Array.isArray(r.worlds) &&
    Array.isArray(r.people) &&
    Array.isArray(r.songs)
  );
}

/** Past sessions, newest first, in one small JSON file. */
export class SessionHistory {
  private cache: SessionRecap[] | null = null;

  constructor(private readonly file: () => string) {}

  async list(): Promise<SessionRecap[]> {
    if (this.cache) return this.cache;
    try {
      const parsed: unknown = JSON.parse(await fs.readFile(this.file(), 'utf8'));
      this.cache = Array.isArray(parsed) ? parsed.filter(isRecap) : [];
    } catch {
      this.cache = []; // first run, or an unreadable file
    }
    return this.cache;
  }

  /** Save a session. One saved earlier with the same id is completed. */
  async add(recap: SessionRecap): Promise<void> {
    const all = await this.list();
    const before = all.find((r) => r.id === recap.id);
    this.cache = [
      before ? mergeRecap(before, recap) : recap,
      ...all.filter((r) => r.id !== recap.id),
    ].slice(0, MAX_HISTORY);
    await this.write();
  }

  async clear(): Promise<void> {
    this.cache = [];
    await this.write();
  }

  private async write(): Promise<void> {
    const file = this.file();
    const tmp = `${file}.tmp`;
    try {
      await fs.writeFile(tmp, JSON.stringify(this.cache ?? [], null, 1), 'utf8');
      await fs.rename(tmp, file);
    } catch (e) {
      log.warn('[sessionRecap] could not save history:', e instanceof Error ? e.message : e);
    }
  }
}
