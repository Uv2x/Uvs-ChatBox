import { EventEmitter } from 'events';
import type { AvatarCounter, HeardParam } from '../shared/counters';

const PREFIX = '/avatar/parameters/';
/** VRChat re-sends every value right after an avatar change: that is how the
 *  avatar starts, not something that just happened. */
const AVATAR_SETTLE_MS = 1500;
/** Off again only well below the "on" level, so a sensor hovering around it
 *  counts once. */
const ON = 0.5;
const OFF = 0.25;
/** A touch that flickers is still one touch. */
const COUNT_GAP_MS = 500;
const MAX_HEARD = 500;

/** VRChat's own parameters: they change all the time and say nothing about
 *  the avatar, so the picker leaves them out. */
const BUILT_IN = new Set(
  (
    'VelocityX VelocityY VelocityZ VelocityMagnitude AngularY Upright Grounded Seated AFK ' +
    'TrackingType VRMode MuteSelf InStation Earmuffs IsOnFriendsList AvatarVersion IsLocal ' +
    'IsAnimatorEnabled PreviewMode GestureLeft GestureRight GestureLeftWeight GestureRightWeight ' +
    'Viseme Voice ScaleModified ScaleFactor ScaleFactorInverse EyeHeightAsMeters EyeHeightAsPercent'
  ).split(' '),
);

interface Heard {
  on: boolean;
  hits: number;
  at: number;
  countedAt: number;
}

/**
 * Counts how often avatar parameters turn on. Emits 'hit' (counter ids) each
 * time one of the player's counters goes up.
 */
export class AvatarCounters extends EventEmitter {
  private heard = new Map<string, Heard>();
  private avatarAt = -Infinity;

  constructor(private readonly counters: () => readonly AvatarCounter[] | undefined) {
    super();
  }

  /** One message from VRChat (value as the OSC monitor writes it). */
  feed(address: string, raw: string, now = Date.now()): void {
    if (address === '/avatar/change') {
      this.avatarAt = now;
      this.heard.clear();
      return;
    }
    if (!address.startsWith(PREFIX)) return;
    const name = address.slice(PREFIX.length);
    const value = raw === 'true' ? 1 : raw === 'false' ? 0 : Number(raw);
    if (!Number.isFinite(value)) return;

    let p = this.heard.get(name);
    if (!p) {
      const counted = this.counters()?.some((c) => c.param === name);
      if (this.heard.size >= MAX_HEARD && !counted) return;
      p = { on: false, hits: 0, at: now, countedAt: -Infinity };
      this.heard.set(name, p);
    }
    if (p.on ? value > OFF : value < ON) return;
    p.on = !p.on;
    if (!p.on || now - this.avatarAt < AVATAR_SETTLE_MS || now - p.countedAt < COUNT_GAP_MS) return;
    p.countedAt = now;
    p.at = now;
    p.hits++;
    const ids = (this.counters() ?? []).filter((c) => c.param === name).map((c) => c.id);
    if (ids.length) this.emit('hit', ids);
  }

  /** What the avatar has, the ones that just turned on first. */
  recent(): HeardParam[] {
    return [...this.heard]
      .filter(([name]) => !BUILT_IN.has(name))
      .map(([name, p]) => ({ name, hits: p.hits, at: p.at }))
      .sort((a, b) => Number(b.hits > 0) - Number(a.hits > 0) || b.at - a.at)
      .slice(0, 60);
  }
}
