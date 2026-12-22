// Quest headset battery via adb (Android Debug Bridge).
//
// WHY: an optional second source for the Quest HEADSET. Over Link, SteamVR
// does report the headset's battery (vrBattery.ts) — this reads it straight
// from the headset's Android OS via `dumpsys battery`, and also works while
// SteamVR isn't running. Touch controllers are Bluetooth peripherals of the
// headset: neither adb nor Link exposes their battery to the PC.
//
// Requirements (one-time, on the user's side):
//   1. Quest Developer Mode ON (free Meta dev account + toggle in the phone app)
//   2. Android platform-tools installed (adb.exe), or a path set in Settings
//   3. Plug in the Link cable and tap "Allow USB debugging" in the headset
//
// Everything degrades gracefully: no adb / no device / unauthorized just yields
// available:false with a reason the panel surfaces.

import { execFile } from 'child_process';
import { existsSync } from 'fs';
import path from 'path';
import log from 'electron-log';
import type { QuestAdbState as QuestBatteryResult } from '../shared/types';
import { isNetworkPath } from '../shared/settingsRules';

const NONE: QuestBatteryResult = {
  available: false,
  percent: 0,
  charging: false,
  state: 'no-adb',
  detail: 'adb not found',
};

/** Rows of `adb devices`: "SERIAL\tdevice" | "SERIAL\tunauthorized" |
 *  "SERIAL\toffline". The header, and the "* daemon started" lines adb
 *  prints when it had to start its server first, are skipped. */
export function parseAdbDevices(out: string): { serial: string; state: string }[] {
  const rows: { serial: string; state: string }[] = [];
  for (const raw of out.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l.startsWith('*') || /^List of devices/i.test(l) || l.startsWith('adb ')) continue;
    const m = l.match(/^(\S+)\s+(\S+)/);
    if (m && m[1] && m[2]) rows.push({ serial: m[1], state: m[2] });
  }
  return rows;
}

/** Percent and charging state from `dumpsys battery`; null when there is
 *  no level. Charging only counts when Android says so (status 2 =
 *  Charging, 5 = Full): "USB powered: true" is always on with a Link
 *  cable, even while the headset drains faster than the cable charges it,
 *  so ⚡ always showed and the low-battery toast never fired. */
export function parseDumpsysBattery(out: string): { percent: number; charging: boolean } | null {
  const num = (key: string) => Number(out.match(new RegExp(`^\\s*${key}:\\s*(\\d+)`, 'm'))?.[1]);
  const level = num('level');
  if (!Number.isFinite(level)) return null;
  const scaleRaw = num('scale');
  const scale = Number.isFinite(scaleRaw) && scaleRaw > 0 ? scaleRaw : 100;
  const status = num('status');
  return {
    percent: Math.max(0, Math.min(100, Math.round((level / scale) * 100))),
    charging: status === 2 || status === 5,
  };
}

/** Quest headsets report Oculus (older) or Meta (newer) as manufacturer. */
export function isQuestManufacturer(manufacturer: string): boolean {
  return /\b(oculus|meta)\b/i.test(manufacturer);
}

export class AdbBatteryProbe {
  private adbPath: string | null | undefined; // undefined = not yet resolved
  private last: QuestBatteryResult = NONE;
  private lastAt = 0;
  private inflight: Promise<QuestBatteryResult> | null = null;
  /** Manufacturer per adb serial, so picking the Quest out of several
   *  devices (a phone plugged in too) costs one getprop per device, once. */
  private makers = new Map<string, string>();
  // Battery moves slowly and adb spawns aren't free; poll modestly.
  private static MIN_INTERVAL_MS = 20_000;
  // No adb installed (most people): don't retry every 20s for nothing.
  // The panel's Re-scan and System Check still force a fresh read.
  private static NO_ADB_INTERVAL_MS = 5 * 60_000;

  constructor(private getConfiguredPath: () => string | undefined) {}

  state(): QuestBatteryResult {
    return this.last;
  }

  /** Re-resolve the adb path next call (after the user sets one in Settings). */
  invalidatePath(): void {
    this.adbPath = undefined;
  }

  private resolveAdb(): string | null {
    if (this.adbPath !== undefined) return this.adbPath;
    const configured = (this.getConfiguredPath() ?? '').trim();
    const candidates = [
      configured,
      path.join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
      path.join(process.env.USERPROFILE ?? '', 'platform-tools', 'adb.exe'),
      'C:\\platform-tools\\adb.exe',
      path.join(process.env.ProgramFiles ?? '', 'platform-tools', 'adb.exe'),
      path.join(
        process.env.LOCALAPPDATA ?? '',
        'Programs',
        'SideQuest',
        'resources',
        'app.asar.unpacked',
        'build',
        'platform-tools',
        'adb.exe',
      ),
    ].filter(Boolean);
    for (const c of candidates) {
      if (c && !isNetworkPath(c) && existsSync(c)) {
        this.adbPath = c;
        return c;
      }
    }
    // Last resort: adb on PATH (execFile resolves it). We can't existsSync a
    // bare command, so trust PATH and let the call fail into 'no-adb' if wrong.
    this.adbPath = 'adb';
    return this.adbPath;
  }

  private run(
    adb: string,
    args: string[],
    timeoutMs = 6000,
  ): Promise<{ out: string; err: string; code: number | null }> {
    return new Promise((resolve) => {
      execFile(adb, args, { windowsHide: true, timeout: timeoutMs }, (error, stdout, stderr) => {
        const code =
          error && typeof (error as { code?: number }).code === 'number'
            ? (error as { code: number }).code
            : error
              ? 1
              : 0;
        resolve({ out: String(stdout || ''), err: String(stderr || ''), code });
      });
    });
  }

  async read(): Promise<QuestBatteryResult> {
    if (process.platform !== 'win32') return { ...NONE, state: 'no-adb', detail: 'Windows only' };
    if (this.inflight) return this.inflight;
    const interval =
      this.last.state === 'no-adb'
        ? AdbBatteryProbe.NO_ADB_INTERVAL_MS
        : AdbBatteryProbe.MIN_INTERVAL_MS;
    if (Date.now() - this.lastAt < interval) return this.last;

    this.inflight = this.doRead().then((res) => {
      const changed =
        res.state !== this.last.state ||
        res.percent !== this.last.percent ||
        res.detail !== this.last.detail;
      this.last = res;
      this.lastAt = Date.now();
      this.inflight = null;
      if (changed) {
        log.info(`[questBattery] ${res.state} ${res.available ? res.percent + '%' : res.detail}`);
      }
      return res;
    });
    return this.inflight;
  }

  /** Force a fresh read now (used by the panel's Re-scan button). */
  async readNow(): Promise<QuestBatteryResult> {
    this.lastAt = 0;
    this.invalidatePath();
    this.makers.clear();
    return this.read();
  }

  /** The adb serial to read: the only device adb sees, or with several the
   *  ready one made by Oculus/Meta (plain `adb shell` fails with "more than
   *  one device" then). Null when it isn't a Quest: a phone with USB
   *  debugging on is not read by mistake, also when it's the only one. */
  private async pickSerial(adb: string, ready: string[], seen: number): Promise<string | null> {
    if (ready.length === 0) return null;
    for (const serial of ready) {
      let maker = this.makers.get(serial);
      if (maker === undefined) {
        const r = await this.run(adb, [
          '-s',
          serial,
          'shell',
          'getprop',
          'ro.product.manufacturer',
        ]);
        maker = r.out.trim();
        // Only remember real answers; a device that is still waking up is
        // asked again next time.
        if (r.code === 0 && maker) this.makers.set(serial, maker);
      }
      if (isQuestManufacturer(maker)) return serial;
      // The only device, and it won't say what it is: probably waking up.
      if (seen === 1 && !maker) return serial;
    }
    return null;
  }

  private async doRead(): Promise<QuestBatteryResult> {
    const adb = this.resolveAdb();
    if (!adb) return { ...NONE, state: 'no-adb', detail: 'adb not found' };

    // 1. Which devices does adb see, and are they authorized?
    const dev = await this.run(adb, ['devices']);
    if (dev.code !== 0 && !dev.out) {
      return {
        ...NONE,
        state: 'no-adb',
        detail: `adb not runnable (${(dev.err || 'spawn failed').slice(0, 60)})`,
      };
    }
    const rows = parseAdbDevices(dev.out);
    if (rows.length === 0) {
      return { ...NONE, state: 'no-device', detail: 'No Quest seen by adb — plug in Link cable' };
    }
    const ready = rows.filter((r) => r.state === 'device').map((r) => r.serial);
    const serial = await this.pickSerial(adb, ready, rows.length);
    if (!serial) {
      if (rows.some((r) => r.state === 'unauthorized')) {
        return {
          ...NONE,
          state: 'unauthorized',
          detail: 'Put on the headset and tap "Allow USB debugging"',
        };
      }
      if (ready.length === 0) {
        const first = rows[0] ? `${rows[0].serial} ${rows[0].state}` : '';
        return { ...NONE, state: 'no-device', detail: `Quest not ready (${first.slice(0, 40)})` };
      }
      return {
        ...NONE,
        state: 'no-device',
        detail: 'No Quest among the connected adb devices',
      };
    }

    // 2. Read the battery (always with -s, so a second device plugged in
    //    later can't make the call ambiguous).
    const bat = await this.run(adb, ['-s', serial, 'shell', 'dumpsys', 'battery']);
    if (!bat.out) {
      return {
        ...NONE,
        state: 'error',
        detail: `dumpsys failed (${(bat.err || 'no output').slice(0, 60)})`,
      };
    }
    const parsed = parseDumpsysBattery(bat.out);
    if (!parsed) {
      return { ...NONE, state: 'error', detail: 'Could not parse battery level' };
    }
    const { percent, charging } = parsed;
    return { available: true, percent, charging, state: 'ok', detail: `headset ${percent}%` };
  }
}
