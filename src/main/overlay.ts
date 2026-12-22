// SteamVR dashboard overlay service.
//
// Spawns a persistent PowerShell process that compiles + runs the overlay
// harness (native/overlayHarness.cs + the vendored Valve binding) and talks to
// it over stdio. The harness owns the SteamVR overlay + input; this service
// owns the button model and turns clicks into app actions.
//
// Protocol — see native/overlayHarness.cs. We send STATE lines and receive
// READY / CLICK / ERR lines.
//
// Events: 'ready', 'click' (id), 'problem' (message — also kept in
// lastError()), 'exit' (the harness ended on its own, e.g. SteamVR quit; not
// emitted for stop()). There is deliberately no 'error' event: an 'error'
// nobody listens to makes EventEmitter throw.
//
// The harness connects as an Overlay app, which LAUNCHES SteamVR when it isn't
// running — so start() does nothing until vrserver.exe is up. The caller
// retries (see main.ts) and restarts it after an 'exit'.

import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync } from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import log from 'electron-log';
import { findRuntimeDir } from './vrActivity';
import { steamVrRunning } from './vrNotify';

export interface OverlayButton {
  id: string;
  label: string;
  active: boolean;
}

export interface OverlayConfig {
  mode: 'dashboard' | 'wrist';
  hand: 'left' | 'right';
  /** wrist panel width in meters */
  sizeM: number;
  tiltDeg: number;
  /** offsets in meters, relative to the controller */
  up: number;
  fwd: number;
  right: number;
}

/** After a harness that died before READY, wait this long before the next
 *  start (doubling up to the max) so a broken setup doesn't recompile the C#
 *  every few seconds. */
const RETRY_MIN_MS = 30_000;
const RETRY_MAX_MS = 5 * 60_000;
/** SteamVR takes a while to close, and connecting meanwhile reopens it. */
const AFTER_QUIT_MS = 25_000;

export class OverlayService extends EventEmitter {
  private ps: ChildProcessWithoutNullStreams | null = null;
  private ready = false;
  private lastState = '';
  private lastConfig = '';
  private starting = false;
  private mode: 'dashboard' | 'wrist' = 'dashboard';
  /** The config the latest start() asked for; null once stop() is called.
   *  A start still waiting on its SteamVR checks reads it afterwards, so a
   *  stop() in the meantime wins and a mode change isn't lost. */
  private wanted: OverlayConfig | null = null;
  private lastErr = '';
  private failures = 0;
  private retryAt = 0;

  /** @param nativeDir directory holding openvr_api.cs + overlayHarness.cs */
  constructor(private nativeDir: () => string) {
    super();
  }

  isRunning(): boolean {
    return this.ps !== null;
  }

  /** Up and showing in VR (a running harness may still be starting). */
  isReady(): boolean {
    return this.ready;
  }

  /** The mode the running process was spawned with (mode changes need a restart
   *  since dashboard vs regular overlays are created differently). */
  currentMode(): 'dashboard' | 'wrist' {
    return this.mode;
  }

  /** Why the overlay isn't up (or what the harness last complained about);
   *  '' while it runs fine. For the UI. */
  lastError(): string {
    return this.lastErr;
  }

  async start(cfg: OverlayConfig): Promise<void> {
    if (process.platform !== 'win32') return;
    if (this.ps) return;
    this.wanted = cfg;
    if (this.starting) return; // the start in flight picks up `wanted`
    if (Date.now() < this.retryAt) return;
    this.starting = true;
    try {
      // Never be the thing that launches SteamVR (e.g. the app starting at login).
      if (!(await steamVrRunning())) {
        this.setProblem('Waiting for SteamVR', false);
        return;
      }
      const dir = await findRuntimeDir();
      const want = this.wanted;
      if (!want || this.ps) return; // stopped (or started) while we checked
      if (!dir) {
        log.info('[overlay] SteamVR not found — not starting');
        this.setProblem('SteamVR not found');
        return;
      }
      const nat = this.nativeDir();
      const binding = path.join(nat, 'openvr_api.cs');
      const harness = path.join(nat, 'overlayHarness.cs');
      if (!existsSync(binding) || !existsSync(harness)) {
        log.error('[overlay] native sources missing in', nat);
        this.setProblem('overlay sources missing');
        return;
      }
      this.spawnHarness(want, dir, binding, harness);
    } finally {
      this.starting = false;
    }
  }

  stop(): void {
    this.wanted = null;
    // A deliberate stop clears the crash back-off: turning it on again
    // should try straight away.
    this.failures = 0;
    this.retryAt = 0;
    if (!this.ps) return;
    const dying = this.ps;
    this.ps = null;
    this.ready = false;
    try {
      dying.stdin.write('QUIT\n');
    } catch {
      /* ignore */
    }
    setTimeout(() => {
      try {
        dying.kill();
      } catch {
        /* ignore */
      }
    }, 800);
  }

  private spawnHarness(cfg: OverlayConfig, dir: string, binding: string, harness: string): void {
    // Compile both C# files together, then run the harness loop. Paths are
    // passed via env so quoting/escaping can't break the command.
    const psCmd = [
      "$ErrorActionPreference='Stop'",
      'try {',
      "  Add-Type -Path @($env:UVS_BINDING, $env:UVS_HARNESS) -ReferencedAssemblies 'System.Drawing.dll' | Out-Null",
      '  [UvOverlay]::Run($env:UVS_OVR_RUNTIME)',
      '} catch {',
      "  [Console]::Out.WriteLine('ERR' + [char]9 + ($_.Exception.Message -replace '[\\r\\n\\t]',' '))",
      '}',
    ].join('\n');

    this.mode = cfg.mode;
    this.lastConfig = configLine(cfg);
    this.lastErr = '';
    const ps = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCmd],
      {
        windowsHide: true,
        env: {
          ...process.env,
          UVS_BINDING: binding,
          UVS_HARNESS: harness,
          UVS_OVR_RUNTIME: dir,
          UVS_OVERLAY_MODE: cfg.mode,
          UVS_OVERLAY_HAND: cfg.hand,
          UVS_OVERLAY_SIZE: String(cfg.sizeM),
          UVS_OVERLAY_TILT: String(cfg.tiltDeg),
          UVS_OVERLAY_UP: String(cfg.up),
          UVS_OVERLAY_FWD: String(cfg.fwd),
          UVS_OVERLAY_RIGHT: String(cfg.right),
        },
      },
    );
    this.ps = ps;
    let wasReady = false;
    let noServer = false;
    // Per process: a stopped harness still flushing output must not feed
    // (or be mistaken for) its replacement.
    let buf = '';
    ps.stdin.on('error', (e) => log.warn('[overlay] stdin:', e.message));
    ps.stdout.setEncoding('utf-8');
    ps.stdout.on('data', (d: string) => {
      buf += d;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      if (this.ps !== ps) return;
      for (const raw of lines) {
        const line = raw.trim();
        if (line === 'READY') wasReady = true;
        if (line === 'NOSERVER') {
          noServer = true;
          this.setProblem('Waiting for SteamVR', false);
          continue;
        }
        if (line) this.onLine(line);
      }
    });
    ps.stderr.on('data', (d: Buffer) => log.warn('[overlay] stderr:', d.toString().slice(0, 200)));
    // 'close' normally follows an 'error', but a failed spawn may only give
    // the 'error' — so both lead here, once.
    let ended = false;
    const end = (code: number | null) => {
      if (ended) return;
      ended = true;
      log.info(`[overlay] exited code=${code}`);
      if (this.ps !== ps) return; // stopped on purpose, or already replaced
      this.ps = null;
      this.ready = false;
      if (wasReady || noServer) {
        this.failures = 0;
        this.retryAt = Date.now() + AFTER_QUIT_MS;
        if (!this.lastErr) this.lastErr = 'Waiting for SteamVR';
      } else {
        // Died before it ever showed (init/compile error): back off.
        this.failures++;
        this.retryAt = Date.now() + Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** (this.failures - 1));
        if (!this.lastErr) this.lastErr = `overlay exited (code ${code})`;
      }
      this.safeEmit('exit');
    };
    ps.on('error', (e) => {
      log.error('[overlay] spawn error:', e);
      if (this.ps === ps) this.setProblem(e.message);
      if (ps.pid === undefined) end(null); // never started: no 'close' to wait for
    });
    ps.on('close', (code) => end(code));
  }

  private onLine(line: string): void {
    if (line === 'READY') {
      this.ready = true;
      this.lastErr = '';
      this.failures = 0;
      if (this.lastConfig) this.writeLine(this.lastConfig);
      if (this.lastState) this.writeLine(this.lastState); // flush queued state
      this.safeEmit('ready');
    } else if (line.startsWith('CLICK\t')) {
      this.safeEmit('click', line.slice(6));
    } else if (line.startsWith('ERR\t')) {
      log.warn('[overlay] harness:', line.slice(4));
      this.setProblem(line.slice(4));
    } else {
      log.info('[overlay]', line);
    }
  }

  /** Remember a problem for lastError(); `announce` also emits 'problem'. */
  private setProblem(msg: string, announce = true): void {
    this.lastErr = msg;
    if (announce) this.safeEmit('problem', msg);
  }

  /** Emit without letting a throwing listener break the caller (a stdout
   *  handler would otherwise drop the rest of the chunk). */
  private safeEmit(event: string, ...args: unknown[]): void {
    try {
      this.emit(event, ...args);
    } catch (e) {
      log.error(`[overlay] '${event}' listener failed:`, e);
    }
  }

  /** Push the button model to the overlay. Safe to call before READY — the
   *  latest state is flushed once the harness reports ready. */
  setState(title: string, buttons: OverlayButton[]): void {
    const spec = buttons
      .slice(0, 8)
      .map((b) => `${sanitize(b.id)}|${sanitize(b.label)}|${b.active ? 1 : 0}`)
      .join(';');
    const line = `STATE\t${sanitize(title)}\t${spec}`;
    this.lastState = line;
    if (this.ready) this.writeLine(line);
  }

  /** Live-update the wrist placement/size (no restart). Ignored by the
   *  harness in dashboard mode. */
  setConfig(cfg: OverlayConfig): void {
    this.lastConfig = configLine(cfg);
    if (this.ready) this.writeLine(this.lastConfig);
  }

  private writeLine(line: string): void {
    if (!this.ps) return;
    try {
      this.ps.stdin.write(line + '\n');
    } catch (e) {
      log.warn('[overlay] write failed:', (e as Error).message);
    }
  }
}

function configLine(cfg: OverlayConfig): string {
  return ['CONFIG', cfg.hand, cfg.sizeM, cfg.tiltDeg, cfg.up, cfg.fwd, cfg.right].join('\t');
}

/** Strip the protocol delimiters from a field so labels/ids can't corrupt
 *  the line format. */
function sanitize(s: string): string {
  return (s ?? '').replace(/[\t\r\n|;]/g, ' ').trim();
}
