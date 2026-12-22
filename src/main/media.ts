import type { MediaInfo } from '../shared/types';
import log from 'electron-log';
import { PsJsonHelper } from './psHelper';

/**
 * Reads "now playing" info on Windows via the GlobalSystemMediaTransportControls
 * (GSMTC) WinRT API, accessed through PowerShell. This avoids a native build
 * step. On non-Windows platforms (or if the call fails) it returns null and the
 * media module is simply skipped.
 *
 * The script runs in a long-lived helper (psHelper.ts): it loads the WinRT
 * projection once, then answers each request line with the current track as
 * one JSON line ({} when nothing is playing). It used to start a fresh
 * PowerShell — and re-read the album art, which nothing displays — on every
 * live-update tick.
 */
const PS_SCRIPT =
  String.raw`
$ErrorActionPreference = 'Stop'
# Force UTF-8 on stdout so non-ASCII track titles (Arabic, Japanese,
# Korean, emoji, etc.) survive the trip to Node. Without this PowerShell
# emits the legacy console codepage (CP1252/OEM) and any character
# outside it becomes '?' BEFORE it ever reaches us. Both the console
# output encoding and $OutputEncoding (pipeline) must be set.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() |
    Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` +
  '`' +
  String.raw`1' })[0]

  Function Await($op, $resultType) {
    $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
    $task.Wait(-1) | Out-Null
    $task.Result
  }

  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
} catch {
  [Console]::Out.WriteLine('{"error":"setup"}')
  exit
}

# One request per stdin line -> one JSON line. "QUIT" or EOF (the app
# exited) ends the loop. The session manager is reused between reads and
# fetched again after any error.
$mgr = $null
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ($line -eq 'QUIT') { break }
  $out = '{}'
  try {
    if ($null -eq $mgr) {
      $mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
    }
    $session = $mgr.GetCurrentSession()
    # Windows can point at a paused video while the music plays on.
    if ($null -ne $session -and $session.GetPlaybackInfo().PlaybackStatus.ToString() -ne 'Playing') {
      foreach ($other in $mgr.GetSessions()) {
        if ($other.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing') { $session = $other; break }
      }
    }
    if ($null -ne $session) {
      $props = Await ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $playback = $session.GetPlaybackInfo()
      $timeline = $session.GetTimelineProperties()
      $out = [PSCustomObject]@{
        playing  = ($playback.PlaybackStatus.ToString() -eq 'Playing')
        title    = $props.Title
        artist   = $props.Artist
        album    = $props.AlbumTitle
        position = [math]::Round($timeline.Position.TotalSeconds, 1)
        duration = [math]::Round($timeline.EndTime.TotalSeconds)
        # When the app last reported Position (Unix ms). Apps such as
        # Spotify only update it every few seconds or on seek/pause.
        positionAt = $timeline.LastUpdatedTime.ToUnixTimeMilliseconds()
        rate     = $playback.PlaybackRate
      } | ConvertTo-Json -Compress
    }
  } catch {
    $mgr = $null
    $out = '{}'
  }
  [Console]::Out.WriteLine($out)
  [Console]::Out.Flush()
}
`;

/** After the WinRT setup fails, wait this long before starting PowerShell
 *  again, doubling per failure up to the cap. */
const SETUP_RETRY_MS = 60_000;
const SETUP_RETRY_MAX_MS = 10 * 60_000;

/** MediaInfo plus `positionAt`: the Unix ms at which `position` was true.
 *  (Assignable to MediaInfo either way; shared/types.ts may declare it.) */
type MediaRead = MediaInfo & { positionAt?: number };

/** Where the song is NOW. GSMTC reports Position as of LastUpdatedTime,
 *  which many apps only refresh every few seconds, so a playing track's
 *  position is advanced by the time since then (capped at the duration).
 *  A timestamp that is missing, in the future or so old the song would be
 *  over is ignored and the reported position used as-is. */
export function positionNow(
  raw: {
    playing?: boolean;
    position?: number;
    duration?: number;
    positionAt?: number;
    /** 1.5 for a sped-up video; many apps leave it out. */
    rate?: number | null;
  },
  now: number,
): { position?: number; positionAt?: number } {
  const pos =
    typeof raw.position === 'number' && Number.isFinite(raw.position) ? raw.position : undefined;
  if (pos === undefined) return {};
  const at = raw.positionAt;
  const dur = typeof raw.duration === 'number' && raw.duration > 0 ? raw.duration : 0;
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return { position: pos };
  if (!raw.playing) return { position: pos, positionAt: at };
  const rate = typeof raw.rate === 'number' && raw.rate > 0 ? raw.rate : 1;
  const age = ((now - at) / 1000) * rate;
  if (age < -2 || !dur || pos + age > dur + 5) return { position: pos };
  return { position: Math.min(dur, pos + Math.max(0, age)), positionAt: now };
}

export class MediaCollector {
  private available = process.platform === 'win32';
  private helper = new PsJsonHelper('media', PS_SCRIPT);
  /** WinRT setup failures in a row, and when to try again. */
  private setupFails = 0;
  private setupRetryAt = 0;

  async collect(): Promise<MediaInfo | null> {
    if (!this.available) return null;
    // WinRT media setup failed: don't restart PowerShell on every tick (and
    // every panel poll) — try again after the backoff.
    if (Date.now() < this.setupRetryAt) return null;
    // The first read also loads the WinRT projection (a second or two).
    const line = await this.helper.request('read', 8000);
    if (!line) return null;
    try {
      const raw = JSON.parse(line);
      if (raw && raw.error === 'setup') {
        this.setupFails++;
        const wait = Math.min(SETUP_RETRY_MS * 2 ** (this.setupFails - 1), SETUP_RETRY_MAX_MS);
        this.setupRetryAt = Date.now() + wait;
        log.warn(
          `[media] Windows media session unavailable (WinRT setup failed) — retrying in ${Math.round(wait / 1000)}s`,
        );
        return null;
      }
      if (this.setupFails > 0) log.info('[media] Windows media session is working again');
      this.setupFails = 0;
      this.setupRetryAt = 0;
      if (!raw || !raw.title) return null;
      const info: MediaRead = {
        playing: !!raw.playing,
        title: String(raw.title || ''),
        artist: String(raw.artist || ''),
        album: String(raw.album || ''),
        duration: typeof raw.duration === 'number' ? raw.duration : undefined,
        ...positionNow(raw, Date.now()),
      };
      return info;
    } catch {
      return null;
    }
  }

  /** Stop the helper process (app quit). */
  dispose(): void {
    this.helper.dispose();
  }
}
