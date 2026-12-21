// Battery reader — VR devices with a PC/laptop fallback.
//
// Priority:
//   1. SteamVR device battery (HMD / controllers / trackers) via
//      VRBatteryProbe — only devices that genuinely report battery. Over Quest
//      Link that is the headset plus trackers (e.g. SlimeVR); Touch
//      controllers report nothing there, so they are simply absent.
//   2. Quest HEADSET battery via adb (AdbBatteryProbe), optional: when it
//      works it is read straight from the headset, so it replaces SteamVR's
//      headset entry (and covers the headset while SteamVR isn't running).
//   3. If neither, fall back to the host PC / laptop battery.
//
// Returns the shared BatteryStatus { available, devices[] } shape so the
// chatbox module + panel can render one or many devices uniformly.
//
// collect() runs inside the chatbox tick, so it never waits long: a fresh
// read can take seconds (the SteamVR helper compiles its C# on first use,
// adb calls time out after several seconds), and until it lands the last
// known result is used, the same way StatsCollector.collect works.

import si from 'systeminformation';
import log from 'electron-log';
import type { BatteryStatus, BatteryDevice } from '../shared/types';
import { VRBatteryProbe } from './vrBattery';
import { AdbBatteryProbe } from './questBattery';

// A new object each time, so no caller can change a shared one.
const none = (): BatteryStatus => ({ available: false, devices: [] });
const wait = (ms: number) => new Promise<null>((r) => setTimeout(() => r(null), ms));

export class BatteryCollector {
  private vr = new VRBatteryProbe();
  private adb: AdbBatteryProbe;
  private pcCache: BatteryStatus = none();
  private pcAt = 0;
  /** How long pcCache is good for; depends on what the last read found. */
  private pcTtl = 0;
  private last: BatteryStatus = none();
  private inFlight: Promise<BatteryStatus> | null = null;
  private static readonly PC_TTL_MS = 20_000;
  // A desktop has no battery and won't grow one, and each si.battery() call
  // starts three PowerShell processes on Windows: ask again only rarely.
  private static readonly NO_BATTERY_TTL_MS = 30 * 60_000;
  // A failed read may be a passing hiccup; retry sooner than "no battery".
  private static readonly PC_ERROR_TTL_MS = 2 * 60_000;
  /** Longest collect() waits for a fresh read before using the last one. */
  private static readonly WAIT_MS = 500;

  constructor(getAdbPath: () => string | undefined = () => undefined) {
    this.adb = new AdbBatteryProbe(getAdbPath);
  }

  /** Diagnostic string from the last VR + adb probes (for the panel). */
  vrError(): string {
    const a = this.adb.state();
    const adbPart = a.available ? `adb: ${a.percent}%` : `adb: ${a.state} (${a.detail})`;
    const vrPart = this.vr.error();
    return vrPart ? `${adbPart} | vr: ${vrPart}` : adbPart;
  }

  /** Structured adb state for the panel's setup guidance. */
  adbState() {
    return this.adb.state();
  }

  /** Force an immediate fresh adb read (panel Re-scan button / System Check).
   *  Also forgets a cached "no PC battery" and waits for a full fresh read,
   *  so the collect() that follows returns the re-scanned result. */
  async rescanAdb() {
    const res = await this.adb.readNow();
    this.pcAt = 0;
    // A read that started before the re-scan may carry the old answers.
    if (this.inFlight) await this.inFlight;
    await this.refresh();
    return res;
  }

  /** Stop the SteamVR helper process (app quit). */
  dispose(): void {
    this.vr.dispose();
  }

  async collect(): Promise<BatteryStatus> {
    const fresh = await Promise.race([this.refresh(), wait(BatteryCollector.WAIT_MS)]);
    return fresh ?? this.last;
  }

  /** Start a fresh read unless one is running; it updates `last` when done,
   *  even if collect() stopped waiting for it. */
  private refresh(): Promise<BatteryStatus> {
    if (this.inFlight) return this.inFlight;
    const p = this.read()
      .catch((e: unknown) => {
        log.warn('[battery] read failed:', (e as Error)?.message ?? e);
        return this.last;
      })
      .then((res) => {
        this.last = res;
        return res;
      })
      .finally(() => {
        if (this.inFlight === p) this.inFlight = null;
      });
    this.inFlight = p;
    return p;
  }

  private async read(): Promise<BatteryStatus> {
    // Kick both probes; each self-throttles.
    const [vr, adb] = await Promise.all([this.vr.poll(), this.adb.read()]);

    if (adb.available) {
      const devices: BatteryDevice[] = [
        { kind: 'hmd', name: 'Headset', percent: adb.percent, charging: adb.charging },
        ...vr.devices.filter((d) => d.kind !== 'hmd'),
      ];
      return { available: true, devices };
    }

    if (vr.available && vr.devices.length > 0) return vr;

    // Nothing from VR — PC / laptop battery fallback.
    return this.collectPc();
  }

  private async collectPc(): Promise<BatteryStatus> {
    if (Date.now() - this.pcAt < this.pcTtl) return this.pcCache;
    try {
      const b = await si.battery();
      if (b.hasBattery) {
        this.pcCache = {
          available: true,
          devices: [
            {
              kind: 'other',
              name: 'PC',
              percent: Math.max(0, Math.min(100, Math.round(b.percent ?? 0))),
              charging: !!b.isCharging || !!b.acConnected,
            },
          ],
        };
        this.pcTtl = BatteryCollector.PC_TTL_MS;
      } else {
        this.pcCache = none();
        this.pcTtl = BatteryCollector.NO_BATTERY_TTL_MS;
      }
    } catch (e) {
      log.warn('[battery] PC read failed:', (e as Error).message);
      this.pcCache = none();
      this.pcTtl = BatteryCollector.PC_ERROR_TTL_MS;
    }
    this.pcAt = Date.now();
    return this.pcCache;
  }
}
