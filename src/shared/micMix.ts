// When the mic mix (renderer/motionSounds.ts) is rebuilt, as plain functions
// so it can be tested. VRChat hears you only through the mix, so it has to
// follow the real microphone, and must never restart for anything else.

/** The parts of a MediaDeviceInfo used here. */
export interface InputDevice {
  deviceId: string;
  groupId: string;
  label: string;
}

/** Windows' name for a device: Chromium's label without the USB id it adds
 *  ("Microphone (L80) (4c4a:4155)"), lower-cased. */
export const windowsName = (label: string) =>
  label
    .replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '')
    .trim()
    .toLowerCase();

/** Chromium's "Default" / "Communications" entries: second names for a real
 *  device that is listed too. */
export const isAlias = (d: { deviceId: string }) =>
  d.deviceId === 'default' || d.deviceId === 'communications';

/** The real microphone behind the 'default' entry ("Default - Microphone
 *  (X)"). One sound card can hold several inputs (same groupId) and two equal
 *  USB mics share a name, so both are compared. Undefined when unclear. */
export function realDefault<T extends InputDevice>(
  inputs: readonly T[],
  alias: InputDevice | undefined,
): T | undefined {
  if (!alias) return undefined;
  const name = windowsName(alias.label);
  // The word before the name is translated, so only the end is compared.
  // Longest wins: "Headset Microphone (X)" also ends in "Microphone (X)".
  const ends = inputs.filter((d) => d.label && name.endsWith(windowsName(d.label)));
  const longest = Math.max(...ends.map((d) => windowsName(d.label).length));
  const named = ends.filter((d) => windowsName(d.label).length === longest);
  const grouped = inputs.filter((d) => d.groupId && d.groupId === alias.groupId);
  const both = named.filter((d) => grouped.includes(d));
  return [both, grouped, named].find((l) => l.length === 1)?.[0];
}

/** Stands for a default microphone that couldn't be matched to a real one. */
const UNMATCHED = 'default:';

/** Which microphone to use. `id` is what to open ('' = let Windows choose);
 *  `key` changes only when the microphone itself does.
 *  `chosen`: the picked mic's current id ('' = Windows default, or missing).
 *  `live`: the running mix's mic key, kept while Windows names no default, or
 *  names the cable's own microphone (`isCable`): that one would feed the mix
 *  back into itself, so following it would only cut a working voice. */
export function pickMic(
  inputs: readonly InputDevice[],
  alias: InputDevice | undefined,
  chosen: string,
  live = '',
  isCable: (d: InputDevice) => boolean = () => false,
): { id: string; key: string } {
  const liveHere = inputs.some((d) => d.deviceId === live);
  const def = realDefault(inputs, alias);
  if (!chosen && def && isCable(def) && liveHere) return { id: live, key: live };
  const id = chosen || def?.deviceId;
  if (id) return { id, key: id };
  if (alias && (alias.groupId || alias.label))
    return { id: '', key: `${UNMATCHED}${alias.groupId}:${windowsName(alias.label)}` };
  if (liveHere) return { id: live, key: live };
  return { id: '', key: live.startsWith(UNMATCHED) ? live : '' };
}

// ---- Trying again ----

/** Waits before each automatic retry; the last one repeats. It never gives
 *  up: another app may hold the microphone for a while, and a wireless
 *  headset can sleep, without Windows telling us when it's back. */
const RETRY_MS = [500, 2_000, 5_000, 15_000, 30_000, 60_000];

/** A mix that ran this long was fine: its failure starts the count afresh. */
const STABLE_MS = 30_000;

/** Longest wait after a device change: something was just plugged in. */
const DEVICE_WAIT_MS = 5_000;

/** The wait before the next automatic retry. */
export function retryDelay(tries: number): number {
  return RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]!;
}

/** Retries already used when a mix dies after running for `ranMs`. One that
 *  keeps dying right after it starts must be tried less and less often. */
export function triesAfter(tries: number, ranMs: number): number {
  return ranMs >= STABLE_MS ? 0 : tries;
}

/** Why the mix is being checked: settings changed, Windows' devices changed,
 *  or a planned retry is due. */
export type SyncReason = 'settings' | 'devices' | 'retry';

/** What to do with the mix: leave everything as it is, (re)build it now, or
 *  build it after `ms`. */
export type MixStep = { do: 'keep' } | { do: 'start' } | { do: 'wait'; ms: number };

export function mixStep(s: {
  why: SyncReason;
  /** Mic and cable wanted now. */
  key: string;
  /** Those of the running mix, or null when there's none. */
  liveKey: string | null;
  /** Those of the last mix that failed or died ('' = none). */
  failedKey: string;
  tries: number;
  /** Time since that failure. */
  sinceMs: number;
}): MixStep {
  if (s.liveKey === s.key) return { do: 'keep' };
  if (s.liveKey !== null || s.key !== s.failedKey || s.why === 'retry') return { do: 'start' };
  // The same mic and cable just failed. A volume change is no reason to try
  // again; a device change is, but opening some headsets causes one, so keep
  // a gap or the two would chase each other.
  if (s.why === 'settings') return { do: 'keep' };
  const ms = Math.min(retryDelay(s.tries), DEVICE_WAIT_MS) - s.sinceMs;
  return ms > 0 ? { do: 'wait', ms } : { do: 'start' };
}
