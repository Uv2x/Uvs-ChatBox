// VRChat process watcher — polls for VRChat.exe and emits transitions.
//
// Powers two features:
//   - "Auto-start with VRChat": main.ts starts/stops the live loop when the
//     game appears/exits (only the loop it started itself — a manually
//     started loop is never killed by the watcher).
//   - Session Timer module: `runningSince()` feeds the "⏱️ in VR 2h 14m"
//     chatbox line.
//
// Poll transport is `tasklist` via execFile (no shell, ~zero cost). On the
// not-running → running transition we do a single PowerShell call to read
// the REAL process start time, so the session timer is correct even when
// this app was launched long after VRChat.

import { execFile } from 'child_process';
import { EventEmitter } from 'events';
import log from 'electron-log';

const POLL_MS = 10_000;

export class VrchatProcessWatcher extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private since: number | null = null;
  private checking = false;
  private asked = false;
  /** Process ids of the VRChat that is running. */
  private pids: string[] = [];

  /** Epoch ms VRChat has been running since, or null when it isn't. */
  runningSince(): number | null {
    return this.since;
  }

  isRunning(): boolean {
    return this.running;
  }

  /** VRChat is known to be closed (not just "not checked yet"). */
  isClosed(): boolean {
    return this.asked && !this.running;
  }

  start(): void {
    if (this.timer || process.platform !== 'win32') return;
    log.info('[vrchatWatch] starting');
    this.timer = setInterval(() => void this.poll(), POLL_MS);
    void this.poll();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    // Forget the session: if VRChat restarts while we aren't watching, the
    // next start() must pick up the new one, not count from the old launch.
    this.running = false;
    this.asked = false;
    this.since = null;
    this.pids = [];
  }

  /** What Windows says is running now: the ids of VRChat's processes. */
  seen(pids: string[]): void {
    this.asked = true;
    // Closed and opened again between two looks: still two sessions.
    const other = pids.length > 0 && !pids.some((p) => this.pids.includes(p));
    if (this.running && (pids.length === 0 || other)) {
      // Listeners get when the session began (the session recap needs
      // it, and `since` is already cleared by the time they run).
      const startedAt = this.since;
      this.running = false;
      this.since = null;
      log.info('[vrchatWatch] VRChat exited');
      this.emit('stopped', startedAt);
    }
    this.pids = pids;
    if (pids.length > 0 && !this.running) {
      this.running = true;
      this.since = Date.now(); // provisional until the real start time lands
      void this.fetchStartTime();
      log.info('[vrchatWatch] VRChat started');
      this.emit('started');
    }
  }

  private poll(): Promise<void> {
    if (this.checking) return Promise.resolve();
    this.checking = true;
    return new Promise((resolve) => {
      execFile(
        'tasklist',
        ['/FI', 'IMAGENAME eq VRChat.exe', '/FO', 'CSV', '/NH'],
        { windowsHide: true, timeout: 8000 },
        (err, stdout) => {
          this.checking = false;
          // No answer (it timed out on a busy PC) isn't "VRChat closed": that
          // ends the session. Without VRChat it still answers, exit code 0.
          if (err) {
            resolve();
            return;
          }
          // "VRChat.exe","1234","Console",...
          const rows = String(stdout || '').matchAll(/"VRChat\.exe","(\d+)"/gi);
          this.seen([...rows].map((m) => m[1] ?? ''));
          resolve();
        },
      );
    });
  }

  /** One-shot: replace the provisional `since` with the process's actual
   *  start time (matters when VRChat was already up before this app). */
  private fetchStartTime(tries = 3): Promise<void> {
    const pids = this.pids.join();
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          // DateTimeOffset gives epoch ms directly; silence errors so a
          // permissions hiccup just keeps the provisional timestamp.
          "try { [long]([System.DateTimeOffset](Get-Process VRChat -ErrorAction Stop | Sort-Object StartTime | Select-Object -First 1).StartTime).ToUnixTimeMilliseconds() } catch { '' }",
        ],
        { windowsHide: true, timeout: 8000 },
        (_err, stdout) => {
          const ms = Number(String(stdout || '').trim());
          if (!this.running || pids !== this.pids.join()) return resolve();
          if (!(Number.isFinite(ms) && ms > 0)) {
            // Not known yet: "this session" must not start over on a guess.
            if (tries > 1) setTimeout(() => void this.fetchStartTime(tries - 1), 5000).unref();
            return resolve();
          }
          this.since = ms;
          // 'started' comes before the real start time is known; this doesn't.
          this.emit('session', this.since);
          resolve();
        },
      );
    });
  }
}
