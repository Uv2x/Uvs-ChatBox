// Water break: a reminder in the headset to drink something, after every so
// many minutes in VR. On from the start; the minutes count only while SteamVR
// is running.

export interface WaterConfig {
  enabled: boolean;
  everyMin: number;
}

export const WATER_DEFAULT: WaterConfig = { enabled: true, everyMin: 30 };
export const WATER_MIN = 5;
export const WATER_MAX = 240;

/** Saved settings can be old, or from a backup someone edited. */
export function waterConfig(saved: Partial<WaterConfig> | undefined): WaterConfig {
  const every = Number(saved?.everyMin);
  return {
    enabled: typeof saved?.enabled === 'boolean' ? saved.enabled : WATER_DEFAULT.enabled,
    everyMin:
      Number.isFinite(every) && every > 0
        ? Math.min(WATER_MAX, Math.max(WATER_MIN, Math.round(every)))
        : WATER_DEFAULT.everyMin,
  };
}

const LINES = [
  '💧 Time to drink some water.',
  "💧 Your avatar doesn't get thirsty. You do.",
  '💧 Sip check! Where is your water?',
  '💧 Pause for a second and take a sip.',
];

/** The reminder, another one each time. */
export const waterLine = (n: number): string => LINES[n % LINES.length] ?? '💧 Drink some water.';

const MINUTE = 60_000;
/** Out of VR for this long: a real break, so the count starts again. */
const BREAK_MS = 10 * MINUTE;
/** It couldn't be shown: not again right away. */
const RETRY_MS = 5 * MINUTE;

/** Counts the time in VR. Ask it about once a minute. */
export class WaterClock {
  private inVrMs = 0;
  private awayMs = 0;
  private last: number | null = null;

  /** True when it is time to drink. */
  tick(now: number, inVr: boolean, everyMin: number): boolean {
    const passed = this.last === null ? 0 : Math.max(0, now - this.last);
    this.last = now;
    // A long gap is the PC that slept, not a long time in VR.
    const slept = passed > 3 * MINUTE;
    if (!inVr || slept) {
      this.awayMs += passed;
      if (this.awayMs >= BREAK_MS) this.inVrMs = 0;
      if (!inVr) return false;
    } else {
      this.inVrMs += passed;
    }
    this.awayMs = 0;
    if (this.inVrMs < everyMin * MINUTE) return false;
    this.inVrMs = 0;
    return true;
  }

  /** The reminder didn't show: try again in a few minutes. */
  missed(everyMin: number): void {
    this.inVrMs = Math.max(this.inVrMs, everyMin * MINUTE - RETRY_MS);
  }
}
