import { EventEmitter } from 'events';
import type { MotionLive, MotionMove, MotionSoundsConfig } from '../shared/types';

/**
 * Turns VRChat's built-in movement parameters (sent over OSC) into movement
 * events for the Movement Sounds feature:
 *
 *   /avatar/parameters/VelocityX, VelocityZ  float  horizontal speed (m/s)
 *   /avatar/parameters/VelocityY             float  vertical speed
 *   /avatar/parameters/Grounded              bool   feet on the ground
 *   /avatar/parameters/Seated                bool   in a chair / station
 *   /avatar/parameters/Upright               float  1 standing … 0 prone
 *
 * Emits:
 *   'move'  ('still' | 'walk' | 'run')   debounced, so a single noisy frame
 *                                        doesn't start or cut a loop
 *   'once'  (id)                         'jump' | 'land' | 'sit' | 'crouch'
 *                                        | 'custom:<Param>'
 *   'state' (MotionLive)                 for the feature page, ≤ 5 per second
 */

/** Below this horizontal speed you're standing still (m/s). Small enough to
 *  catch a slow VR thumbstick walk, big enough to ignore drift. */
const WALK_MIN = 0.4;
/** Hysteresis around the run threshold so you don't flip walk/run. */
const RUN_BAND = 0.2;
/** Upright below ENTER = crouching; back above LEAVE = standing. */
const CROUCH_ENTER = 0.6;
const CROUCH_LEAVE = 0.7;
/** Airborne this long before a landing counts (skips stairs and bumps). */
const MIN_AIR_MS = 350;
/** Upward speed that makes leaving the ground a jump rather than a fall. */
const JUMP_VY = 0.8;
/** VelocityY may arrive just after Grounded: wait this long for it. */
const JUMP_WINDOW_MS = 300;
/** Debounce: start moving after 120 ms, stop after 250 ms. */
const START_MS = 120;
const STOP_MS = 250;
const STATE_EVERY_MS = 200;
/** Repeats of the same one-shot closer than this are dropped. */
const ONCE_GAP_MS = 400;
/** Ignore sit / crouch / custom parameters this long after an avatar change. */
const AVATAR_SETTLE_MS = 1500;

const PREFIX = '/avatar/parameters/';

export class MotionDetector extends EventEmitter {
  private vx = 0;
  private vy = 0;
  private vz = 0;
  private grounded = true;
  private seated = false;
  private crouched = false;
  private heard = false;
  private airSince = 0;
  private jumpSent = false;
  private move: MotionMove = 'still';
  private pending: MotionMove | null = null;
  private pendingTimer: NodeJS.Timeout | null = null;
  private stateTimer: NodeJS.Timeout | null = null;
  private lastStateAt = 0;
  private lastOnce = new Map<string, number>();
  /** Last seen value of each custom parameter (true = on). */
  private custom = new Map<string, boolean>();
  /** When the avatar last changed: VRChat then re-sends current values. */
  private avatarAt = 0;
  /** When anything last came in over OSC. */
  private lastFeedAt = 0;
  /** Last value given to setEnabled (assumed on until told otherwise). */
  private enabled = true;

  constructor(private readonly config: () => MotionSoundsConfig | undefined) {
    super();
  }

  /** Feed one inbound OSC message (value as the monitor stringifies it). */
  feed(address: string, raw: string): void {
    this.lastFeedAt = Date.now();
    if (address === '/avatar/change') {
      this.avatarAt = Date.now();
      this.reset();
      return;
    }
    if (!address.startsWith(PREFIX)) return;
    const name = address.slice(PREFIX.length);
    const num = raw === 'true' ? 1 : raw === 'false' ? 0 : Number(raw);
    if (!Number.isFinite(num)) return;
    const now = Date.now();

    switch (name) {
      case 'VelocityX':
        this.vx = num;
        break;
      case 'VelocityZ':
        this.vz = num;
        break;
      case 'VelocityY':
        this.vy = num;
        // Leaving the ground came first; the upward speed just arrived.
        if (
          !this.grounded &&
          !this.jumpSent &&
          now - this.airSince < JUMP_WINDOW_MS &&
          num > JUMP_VY
        ) {
          this.jumpSent = true;
          this.fire('jump', now);
        }
        break;
      case 'Grounded': {
        const g = num > 0.5;
        if (g === this.grounded) break;
        this.grounded = g;
        if (!g) {
          this.airSince = now;
          this.jumpSent = this.vy > JUMP_VY;
          if (this.jumpSent) this.fire('jump', now);
        } else if (this.airSince && now - this.airSince >= MIN_AIR_MS) {
          this.fire('land', now);
        }
        break;
      }
      // Seated / Upright right after an avatar change are the avatar's current
      // pose (reset() cleared ours), not you sitting or crouching just now —
      // so don't play a sound for them, or switching avatars in a chair
      // plays "sit" (maybe through your mic).
      case 'Seated': {
        const s = num > 0.5;
        if (s && !this.seated && this.settled(now)) this.fire('sit', now);
        this.seated = s;
        break;
      }
      case 'Upright': {
        if (!this.crouched && num < CROUCH_ENTER) {
          this.crouched = true;
          if (!this.seated && this.settled(now)) this.fire('crouch', now);
        } else if (this.crouched && num > CROUCH_LEAVE) {
          this.crouched = false;
        }
        break;
      }
      default:
        this.feedCustom(name, num, now);
        return;
    }
    this.heard = true;
    this.updateMove();
    this.pushState(now);
  }

  getState(): MotionLive {
    return {
      heard: this.heard,
      speed: Math.round(this.speed() * 10) / 10,
      move: this.move,
      grounded: this.grounded,
      seated: this.seated,
      crouched: this.crouched,
    };
  }

  /** New avatar or VRChat closed: forget everything and stop any loop. */
  reset(): void {
    this.vx = this.vy = this.vz = 0;
    this.grounded = true;
    this.seated = this.crouched = this.heard = false;
    this.airSince = 0;
    this.custom.clear();
    this.clearPending();
    if (this.move !== 'still') {
      this.move = 'still';
      this.emit('move', 'still');
    }
    this.pushState(Date.now(), true);
  }

  /** Stop a walk nobody is walking any more: VRChat went quiet for this long.
   *  For when its process can't be watched (it runs on a Quest). */
  stopIfSilent(ms: number): void {
    if (this.move !== 'still' && Date.now() - this.lastFeedAt >= ms) this.reset();
  }

  /** Movement Sounds turned on/off. Turning it off forgets the movement
   *  state (and tells the player to stop any loop), so turning it back on
   *  doesn't resume a walk that ended while nothing was being fed. */
  setEnabled(on: boolean): void {
    const was = this.enabled;
    this.enabled = on;
    if (was && !on) this.reset();
  }

  dispose(): void {
    this.clearPending();
    if (this.stateTimer) clearTimeout(this.stateTimer);
    this.stateTimer = null;
    this.removeAllListeners();
  }

  /** Past the window after an avatar change in which VRChat re-sends values. */
  private settled(now: number): boolean {
    return now - this.avatarAt > AVATAR_SETTLE_MS;
  }

  private speed(): number {
    return Math.hypot(this.vx, this.vz);
  }

  private target(): MotionMove {
    if (!this.grounded || this.seated) return 'still';
    const v = this.speed();
    if (v < WALK_MIN) return 'still';
    const run = Math.max(WALK_MIN + 0.5, this.config()?.runSpeed ?? 3);
    // Hysteresis: once running, keep running until clearly below the line.
    const line = this.move === 'run' ? run - RUN_BAND : run + RUN_BAND;
    return v >= line ? 'run' : 'walk';
  }

  private updateMove(): void {
    const next = this.target();
    if (next === this.move) {
      this.clearPending();
      return;
    }
    if (next === this.pending) return;
    this.clearPending();
    this.pending = next;
    this.pendingTimer = setTimeout(
      () => {
        this.pendingTimer = null;
        const p = this.pending;
        this.pending = null;
        if (p && p !== this.move) {
          this.move = p;
          this.emit('move', p);
          this.pushState(Date.now(), true);
        }
      },
      next === 'still' ? STOP_MS : START_MS,
    );
  }

  private clearPending(): void {
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    this.pending = null;
  }

  private feedCustom(name: string, num: number, now: number): void {
    const cfg = this.config();
    if (!cfg?.custom.some((c) => c.param.trim() === name)) return;
    const on = num !== 0;
    const was = this.custom.get(name);
    this.custom.set(name, on);
    // Values VRChat re-sends right after an avatar change are just the
    // avatar's current state, not something you turned on.
    if (on && !was && this.settled(now)) this.fire(`custom:${name}`, now);
  }

  private fire(id: string, now: number): void {
    if (now - (this.lastOnce.get(id) ?? 0) < ONCE_GAP_MS) return;
    this.lastOnce.set(id, now);
    this.emit('once', id);
  }

  /** Throttled state push for the feature page; `force` skips the throttle. */
  private pushState(now: number, force = false): void {
    if (force || now - this.lastStateAt >= STATE_EVERY_MS) {
      if (this.stateTimer) clearTimeout(this.stateTimer);
      this.stateTimer = null;
      this.lastStateAt = now;
      this.emit('state', this.getState());
    } else if (!this.stateTimer) {
      this.stateTimer = setTimeout(() => {
        this.stateTimer = null;
        this.lastStateAt = Date.now();
        this.emit('state', this.getState());
      }, STATE_EVERY_MS);
    }
  }
}
