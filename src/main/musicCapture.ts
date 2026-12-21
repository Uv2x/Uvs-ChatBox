// "Music through my mic": Spotify's audio on its own, for the mic mix.
//
// A long-lived PowerShell + inline-C# helper captures only the audio that
// Spotify's process tree renders (Windows "application loopback":
// ActivateAudioInterfaceAsync on VAD\Process_Loopback with
// INCLUDE_TARGET_PROCESS_TREE) and writes raw PCM — 48 kHz, stereo, s16le
// interleaved — to stdout. Status is one JSON object per line on stderr.
// This module re-chunks the PCM into 20 ms frames and posts them to the
// renderer over a MessagePortMain; the renderer mixes them into the mic.
//
// Nothing here plays audio, touches Spotify or changes Windows settings: the
// helper only listens. It runs only while the feature is on AND the renderer
// has a port attached, and it ends on its own when its stdin closes (app
// exit or crash).

import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { app, type MessagePortMain } from 'electron';
import log from 'electron-log';
import type { MicMusicStatus } from '../shared/types';

// ---- Format ----------------------------------------------------------------

export const SAMPLE_RATE = 48000;
export const CHANNELS = 2;
/** Bytes per sample frame: 2 channels × s16. */
export const BYTES_PER_FRAME = CHANNELS * 2;
/** 20 ms = 960 sample frames = 3840 bytes, the unit posted to the renderer. */
export const FRAME_SAMPLES = (SAMPLE_RATE / 1000) * 20;
export const FRAME_BYTES = FRAME_SAMPLES * BYTES_PER_FRAME;

export const UNSUPPORTED_MESSAGE =
  "This Windows can't capture one app's audio. It needs Windows 11 or an up-to-date Windows 10.";

/** Windows builds with process loopback (Windows 10 20348+ / Windows 11). */
const LOOPBACK_MIN_BUILD = 20348;
const SILENCE_DB = -60;
const SILENCE_HOLD_MS = 2000;
const PORT_GRACE_MS = 5000;
const KILL_AFTER_MS = 1000;
const UNSUPPORTED_RETRY_MS = 5 * 60_000;
/** Keep -Command well under CreateProcess' 32767-character command line. */
const MAX_COMMAND_CHARS = 30_000;

// ---- Pure helpers (tested in tests/micmusic.test.js) -----------------------

/**
 * Re-chunks an arbitrary byte stream into whole frames of `frameBytes`.
 * Each frame comes out as its own Uint8Array over its own exactly-sized
 * ArrayBuffer (safe to post: structured clone copies only those bytes).
 * At most one partial frame is carried between pushes.
 */
export class FrameChunker {
  private readonly carry: Uint8Array;
  private fill = 0;

  constructor(readonly frameBytes: number = FRAME_BYTES) {
    if (!Number.isInteger(frameBytes) || frameBytes <= 0) throw new Error('bad frame size');
    this.carry = new Uint8Array(frameBytes);
  }

  /** Bytes waiting for the rest of their frame. */
  get pending(): number {
    return this.fill;
  }

  push(chunk: Uint8Array): Uint8Array[] {
    const out: Uint8Array[] = [];
    const fb = this.frameBytes;
    let off = 0;
    if (this.fill > 0) {
      const n = Math.min(fb - this.fill, chunk.length);
      this.carry.set(chunk.subarray(0, n), this.fill);
      this.fill += n;
      off = n;
      if (this.fill < fb) return out;
      out.push(this.carry.slice());
      this.fill = 0;
    }
    while (chunk.length - off >= fb) {
      // new Uint8Array(view) copies — a Buffer's slice()/subarray() would not.
      out.push(new Uint8Array(chunk.subarray(off, off + fb)));
      off += fb;
    }
    if (off < chunk.length) {
      this.carry.set(chunk.subarray(off), 0);
      this.fill = chunk.length - off;
    }
    return out;
  }

  reset(): void {
    this.fill = 0;
  }
}

/** RMS level of s16le PCM in dBFS (full-scale square = 0). -Infinity for
 *  digital silence or no samples. A trailing odd byte is ignored. */
export function rmsDbfs(pcm: Uint8Array): number {
  const n = pcm.length >> 1;
  if (n === 0) return -Infinity;
  let sum = 0;
  for (let i = 0; i < n * 2; i += 2) {
    const v = ((pcm[i]! | (pcm[i + 1]! << 8)) << 16) >> 16;
    sum += v * v;
  }
  if (sum === 0) return -Infinity;
  return 20 * Math.log10(Math.sqrt(sum / n) / 32768);
}

/**
 * "Silent" once the level has stayed below `thresholdDb` for `holdMs`;
 * loud again as soon as one block is at or above it. push() returns the new
 * value only when it changes, otherwise null.
 */
export class SilenceTracker {
  private silent = false;
  private quietSince: number | null = null;

  constructor(
    private readonly thresholdDb = SILENCE_DB,
    private readonly holdMs = SILENCE_HOLD_MS,
  ) {}

  get isSilent(): boolean {
    return this.silent;
  }

  push(db: number, now: number): boolean | null {
    if (db >= this.thresholdDb) {
      this.quietSince = null;
      if (!this.silent) return null;
      this.silent = false;
      return false;
    }
    if (this.quietSince === null) this.quietSince = now;
    if (this.silent || now - this.quietSince < this.holdMs) return null;
    this.silent = true;
    return true;
  }

  reset(): void {
    this.silent = false;
    this.quietSince = null;
  }
}

export type HelperEvent =
  | { event: 'ready'; pid?: number }
  | { event: 'waiting' }
  | { event: 'gone'; pid?: number }
  | { event: 'stats' }
  | { event: 'error'; code: string; message: string; hr?: string };

/** One stderr line from the helper → an event, or null for anything that
 *  isn't a status line we know (PowerShell noise, bad JSON, other events). */
export function parseHelperLine(line: string): HelperEvent | null {
  const t = line.trim();
  if (!t.startsWith('{')) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(t);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const pid = typeof o.pid === 'number' && Number.isFinite(o.pid) ? o.pid : undefined;
  switch (o.event) {
    case 'ready':
      return pid === undefined ? { event: 'ready' } : { event: 'ready', pid };
    case 'waiting':
      return { event: 'waiting' };
    case 'gone':
      return pid === undefined ? { event: 'gone' } : { event: 'gone', pid };
    case 'stats':
      return { event: 'stats' };
    case 'error': {
      const ev: HelperEvent = {
        event: 'error',
        code: typeof o.code === 'string' && o.code ? o.code : 'unknown',
        message: typeof o.message === 'string' ? o.message.slice(0, 300) : '',
      };
      if (typeof o.hr === 'string') ev.hr = o.hr;
      return ev;
    }
    default:
      return null;
  }
}

/** E_NOTIMPL, E_NOINTERFACE, REGDB_E_CLASSNOTREG, AUDCLNT_E_UNSUPPORTED_FORMAT. */
const UNSUPPORTED_HR = new Set(['0x80004001', '0x80004002', '0x80040154', '0x88890008']);

/** An error that means this Windows has no per-process loopback (as opposed
 *  to Spotify closing mid-attach, which looks the same once — see caller). */
export function isUnsupportedError(ev: HelperEvent): boolean {
  if (ev.event !== 'error') return false;
  if (ev.hr && UNSUPPORTED_HR.has(ev.hr.toLowerCase())) return true;
  return ev.code === 'activate' || ev.code === 'initialize';
}

/** Windows build number from os.release() ("10.0.26300" → 26300), 0 if unknown. */
export function windowsBuild(release: string): number {
  const m = /^\d+\.\d+\.(\d+)/.exec(release);
  return m ? Number(m[1]) : 0;
}

/** Restart delay for the n-th consecutive failure (0-based): 1 s × 2^n, capped. */
export function backoffDelay(attempt: number, baseMs = 1000, capMs = 60_000): number {
  return Math.min(capMs, baseMs * 2 ** Math.max(0, Math.min(attempt, 30)));
}

/** Crash/restart backoff: a run that lasted `stableMs` counts as healthy and
 *  starts the sequence over. */
export class Backoff {
  private attempt = 0;

  constructor(
    private readonly baseMs = 1000,
    private readonly capMs = 60_000,
    private readonly stableMs = 60_000,
  ) {}

  /** The helper ended after running `runMs`; how long to wait before the next start. */
  fail(runMs: number): number {
    if (runMs >= this.stableMs) this.attempt = 0;
    const d = backoffDelay(this.attempt, this.baseMs, this.capMs);
    this.attempt++;
    return d;
  }

  reset(): void {
    this.attempt = 0;
  }
}

/** Length of `arg` once Node/libuv quotes it for a Windows command line. */
export function quotedArgLength(arg: string): number {
  if (arg === '') return 2;
  if (!/[\s"]/.test(arg)) return arg.length;
  let len = 2;
  let slashes = 0;
  for (const c of arg) {
    if (c === '\\') {
      slashes++;
      continue;
    }
    len += c === '"' ? slashes * 2 + 2 : slashes + 1;
    slashes = 0;
  }
  return len + slashes * 2;
}

// ---- The helper script -----------------------------------------------------
// Fixed text: no user strings go in. The target is the constant 'Spotify'.
// Adapted from the measured prototype (scratchpad musicCapture.ps1): the root
// Spotify.exe (parent isn't Spotify.exe, most children) is captured with its
// process tree on an MTA thread; the completion handler must answer QI for
// IAgileObject or activation fails with E_ILLEGAL_METHOD_CALL. Delivers
// continuous packets (zeros while paused). Waits for Spotify when it isn't
// running and re-attaches when it restarts; ends when stdin closes.
// "UvsMusicMic" doubles as the marker to find a stray helper by command line.

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
try {
$null = Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace UvsMusicMic {

[ComImport, Guid("94ea2b94-e9cc-49e0-c0ff-ee64ca8f5b90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAgileObject { }

[ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IActivateAudioInterfaceAsyncOperation {
  [PreserveSig] int GetActivateResult(out int activateResult, [MarshalAs(UnmanagedType.IUnknown)] out object activatedInterface);
}

[ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IActivateAudioInterfaceCompletionHandler {
  [PreserveSig] int ActivateCompleted(IActivateAudioInterfaceAsyncOperation op);
}

[ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAudioClient {
  [PreserveSig] int Initialize(int shareMode, uint streamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr audioSessionGuid);
  [PreserveSig] int GetBufferSize(out uint frames);
  [PreserveSig] int GetStreamLatency(out long latency);
  [PreserveSig] int GetCurrentPadding(out uint padding);
  [PreserveSig] int IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr closest);
  [PreserveSig] int GetMixFormat(out IntPtr format);
  [PreserveSig] int GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
  [PreserveSig] int Start();
  [PreserveSig] int Stop();
  [PreserveSig] int Reset();
  [PreserveSig] int SetEventHandle(IntPtr eventHandle);
  [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
}

[ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAudioCaptureClient {
  [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpcPosition);
  [PreserveSig] int ReleaseBuffer(uint frames);
  [PreserveSig] int GetNextPacketSize(out uint frames);
}

[ComVisible(true), ClassInterface(ClassInterfaceType.None)]
public sealed class ActivationHandler : IActivateAudioInterfaceCompletionHandler, IAgileObject {
  public readonly ManualResetEvent Done = new ManualResetEvent(false);
  public int Hr = unchecked((int)0x80004005);
  public object Result;
  public int ActivateCompleted(IActivateAudioInterfaceAsyncOperation op) {
    try {
      int ahr; object o;
      int hr = op.GetActivateResult(out ahr, out o);
      Hr = hr < 0 ? hr : ahr;
      Result = o;
    } catch (Exception e) { Hr = Marshal.GetHRForException(e); }
    finally { Done.Set(); }
    return 0;
  }
}

[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct PROCESSENTRY32W {
  public uint dwSize; public uint cntUsage; public uint th32ProcessID; public IntPtr th32DefaultHeapID;
  public uint th32ModuleID; public uint cntThreads; public uint th32ParentProcessID; public int pcPriClassBase;
  public uint dwFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
}

public static class Capture {
  [DllImport("Mmdevapi.dll", ExactSpelling = true)]
  static extern int ActivateAudioInterfaceAsync([MarshalAs(UnmanagedType.LPWStr)] string deviceInterfacePath, ref Guid riid,
    IntPtr activationParams, IActivateAudioInterfaceCompletionHandler completionHandler, out IActivateAudioInterfaceAsyncOperation op);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snap, ref PROCESSENTRY32W e);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snap, ref PROCESSENTRY32W e);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern IntPtr CreateEventW(IntPtr sa, bool manualReset, bool initialState, IntPtr name);
  [DllImport("kernel32.dll")] static extern bool SetEvent(IntPtr h);
  [DllImport("kernel32.dll")] static extern uint WaitForMultipleObjects(uint count, IntPtr[] handles, bool waitAll, uint ms);

  const string VAD_PROCESS_LOOPBACK = "VAD\\Process_Loopback";
  const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
  const uint AUDCLNT_STREAMFLAGS_EVENTCALLBACK = 0x00040000;
  const uint AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM = 0x80000000;
  const uint AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY = 0x08000000;
  const uint BUFFERFLAGS_SILENT = 2;

  static readonly object errLock = new object();
  static StreamWriter err;
  static IntPtr stopEvent;
  static volatile bool stopping;

  static void Emit(string json) {
    lock (errLock) { try { err.WriteLine(json); } catch { } }
  }
  static string Esc(string s) {
    var sb = new StringBuilder();
    foreach (char c in s ?? "") {
      if (c == '"' || c == '\\') sb.Append('\\').Append(c);
      else if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
      else sb.Append(c);
    }
    return sb.ToString();
  }
  static void Fail(string code, string msg, int hr) {
    Emit("{\"event\":\"error\",\"code\":\"" + code + "\",\"message\":\"" + Esc(msg) + "\"" + (hr != 0 ? ",\"hr\":\"0x" + hr.ToString("X8") + "\"" : "") + "}");
  }

  // Root of the app's process tree: a <name>.exe whose parent isn't also
  // <name>.exe, the one with the most children (CEF renders audio in a child).
  static uint FindRoot(string name) {
    string exe = name + ".exe";
    var parent = new Dictionary<uint, uint>();
    IntPtr snap = CreateToolhelp32Snapshot(2, 0);
    if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return 0;
    try {
      var e = new PROCESSENTRY32W(); e.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
      for (bool ok = Process32FirstW(snap, ref e); ok; ok = Process32NextW(snap, ref e))
        if (string.Equals(e.szExeFile, exe, StringComparison.OrdinalIgnoreCase)) parent[e.th32ProcessID] = e.th32ParentProcessID;
    } finally { CloseHandle(snap); }
    uint best = 0; int bestKids = -1;
    foreach (var kv in parent) {
      if (parent.ContainsKey(kv.Value)) continue;
      int kids = 0; foreach (var p in parent.Values) if (p == kv.Key) kids++;
      if (kids > bestKids) { best = kv.Key; bestKids = kids; }
    }
    return best;
  }

  static void WatchStdin() {
    var t = new Thread(() => {
      try {
        var stdin = Console.OpenStandardInput(); var b = new byte[256];
        while (stdin.Read(b, 0, b.Length) > 0) { }
      } catch { }
      stopping = true; SetEvent(stopEvent);
    });
    t.IsBackground = true; t.Start();
  }

  public static int Run(string name, int rate, int channels, int bufferMs) {
    err = new StreamWriter(Console.OpenStandardError(), new UTF8Encoding(false)); err.AutoFlush = true;
    stopEvent = CreateEventW(IntPtr.Zero, true, false, IntPtr.Zero);
    WatchStdin();
    int exitCode = 0;
    // COM on our own MTA thread: powershell's main thread is STA, and an
    // IAudioClient activated from there can't be used (no proxy/stub).
    var th = new Thread(() => { exitCode = Loop(name, rate, channels, bufferMs); });
    th.SetApartmentState(ApartmentState.MTA);
    th.IsBackground = true; th.Start(); th.Join();
    return exitCode;
  }

  static void Pause(uint ms) { WaitForMultipleObjects(1, new[] { stopEvent }, false, ms); }

  static int Loop(string name, int rate, int channels, int bufferMs) {
    bool saidWaiting = false;
    while (!stopping) {
      uint pid = FindRoot(name);
      if (pid == 0) {
        if (!saidWaiting) { Emit("{\"event\":\"waiting\",\"app\":\"" + Esc(name) + "\"}"); saidWaiting = true; }
        Pause(2000);
        continue;
      }
      saidWaiting = false;
      string end = CaptureOnce(pid, rate, channels, bufferMs);
      if (end == "stopped") return 0;
      Pause(end == "error" ? 3000u : 1000u); // error: retry; gone: let the app finish restarting
    }
    return 0;
  }

  static string CaptureOnce(uint pid, int rate, int channels, int bufferMs) {
    IntPtr proc = OpenProcess(0x00100000 /*SYNCHRONIZE*/ | 0x1000 /*QUERY_LIMITED*/, false, pid);
    if (proc == IntPtr.Zero) { Fail("open-process", "can't open process " + pid, Marshal.GetHRForLastWin32Error()); return "error"; }
    IntPtr paramsBlob = IntPtr.Zero, pv = IntPtr.Zero, wfx = IntPtr.Zero, audioEvent = IntPtr.Zero;
    IAudioClient client = null; IAudioCaptureClient cap = null; bool started = false;
    try {
      // AUDIOCLIENT_ACTIVATION_PARAMS { PROCESS_LOOPBACK(1); { pid; INCLUDE_TARGET_PROCESS_TREE(0) } }
      paramsBlob = Marshal.AllocHGlobal(12);
      Marshal.WriteInt32(paramsBlob, 0, 1);
      Marshal.WriteInt32(paramsBlob, 4, (int)pid);
      Marshal.WriteInt32(paramsBlob, 8, 0);
      // PROPVARIANT VT_BLOB: vt @0, cbSize @8, pBlobData @8 + pointer alignment
      pv = Marshal.AllocHGlobal(24);
      for (int i = 0; i < 24; i += 4) Marshal.WriteInt32(pv, i, 0);
      Marshal.WriteInt16(pv, 0, 65);
      Marshal.WriteInt32(pv, 8, 12);
      Marshal.WriteIntPtr(pv, IntPtr.Size == 8 ? 16 : 12, paramsBlob);

      var handler = new ActivationHandler();
      Guid iid = typeof(IAudioClient).GUID;
      IActivateAudioInterfaceAsyncOperation op;
      int hr = ActivateAudioInterfaceAsync(VAD_PROCESS_LOOPBACK, ref iid, pv, handler, out op);
      if (hr < 0) { Fail("activate", "ActivateAudioInterfaceAsync failed", hr); return "error"; }
      if (!handler.Done.WaitOne(5000)) { Fail("activate-timeout", "activation never completed", 0); return "error"; }
      GC.KeepAlive(op);
      if (handler.Hr < 0 || handler.Result == null) { Fail("activate", "process loopback activation failed", handler.Hr); return "error"; }
      client = (IAudioClient)handler.Result;

      // GetMixFormat is E_NOTIMPL on this virtual device: ask for s16 and let
      // AUTOCONVERTPCM resample.
      int block = channels * 2;
      wfx = Marshal.AllocHGlobal(18);
      Marshal.WriteInt16(wfx, 0, (short)1);
      Marshal.WriteInt16(wfx, 2, (short)channels);
      Marshal.WriteInt32(wfx, 4, rate);
      Marshal.WriteInt32(wfx, 8, rate * block);
      Marshal.WriteInt16(wfx, 12, (short)block);
      Marshal.WriteInt16(wfx, 14, (short)16);
      Marshal.WriteInt16(wfx, 16, 0);
      uint flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
      hr = client.Initialize(0 /*SHARED*/, flags, (long)bufferMs * 10000, 0, wfx, IntPtr.Zero);
      if (hr < 0) { Fail("initialize", "IAudioClient::Initialize failed", hr); return "error"; }
      uint bufFrames; hr = client.GetBufferSize(out bufFrames); if (hr < 0) bufFrames = 0;
      audioEvent = CreateEventW(IntPtr.Zero, false, false, IntPtr.Zero);
      hr = client.SetEventHandle(audioEvent);
      if (hr < 0) { Fail("set-event", "SetEventHandle failed", hr); return "error"; }
      Guid capIid = typeof(IAudioCaptureClient).GUID; object capObj;
      hr = client.GetService(ref capIid, out capObj);
      if (hr < 0) { Fail("get-service", "GetService(IAudioCaptureClient) failed", hr); return "error"; }
      cap = (IAudioCaptureClient)capObj;
      hr = client.Start();
      if (hr < 0) { Fail("start", "IAudioClient::Start failed", hr); return "error"; }
      started = true;

      Emit("{\"event\":\"ready\",\"pid\":" + pid + ",\"rate\":" + rate + ",\"channels\":" + channels + ",\"format\":\"s16\",\"bufferFrames\":" + bufFrames + "}");

      var stdout = Console.OpenStandardOutput();
      byte[] buf = new byte[block * Math.Max(4800, (int)bufFrames)];
      IntPtr[] waits = new[] { proc, stopEvent, audioEvent };
      while (true) {
        uint w = WaitForMultipleObjects((uint)waits.Length, waits, false, 200u);
        if (w == 0) { Emit("{\"event\":\"gone\",\"pid\":" + pid + "}"); return "gone"; }
        if (w == 1 || stopping) return "stopped";
        while (true) {
          uint next; hr = cap.GetNextPacketSize(out next);
          if (hr < 0) { Fail("capture", "GetNextPacketSize failed", hr); return "error"; }
          if (next == 0) break;
          IntPtr data; uint frames, bflags; ulong devPos, qpcPos;
          hr = cap.GetBuffer(out data, out frames, out bflags, out devPos, out qpcPos);
          if (hr < 0) { Fail("capture", "GetBuffer failed", hr); return "error"; }
          int n = (int)frames * block;
          if (n > buf.Length) buf = new byte[n];
          if ((bflags & BUFFERFLAGS_SILENT) != 0) Array.Clear(buf, 0, n);
          else Marshal.Copy(data, buf, 0, n);
          cap.ReleaseBuffer(frames);
          try { stdout.Write(buf, 0, n); stdout.Flush(); }
          catch (IOException) { return "stopped"; } // reader went away
        }
      }
    } catch (Exception e) {
      Fail("exception", e.GetType().Name + ": " + e.Message, Marshal.GetHRForException(e));
      return "error";
    } finally {
      if (started) try { client.Stop(); } catch { }
      if (cap != null) Marshal.ReleaseComObject(cap);
      if (client != null) Marshal.ReleaseComObject(client);
      if (audioEvent != IntPtr.Zero) CloseHandle(audioEvent);
      if (wfx != IntPtr.Zero) Marshal.FreeHGlobal(wfx);
      if (pv != IntPtr.Zero) Marshal.FreeHGlobal(pv);
      if (paramsBlob != IntPtr.Zero) Marshal.FreeHGlobal(paramsBlob);
      CloseHandle(proc);
    }
  }
}
}
'@
} catch {
  $m = ($_.Exception.Message -replace '\\', '\\' -replace '"', '\"' -replace '[\r\n]+', ' ')
  [Console]::Error.WriteLine('{"event":"error","code":"compile","message":"' + $m + '"}')
  exit 1
}
exit [UvsMusicMic.Capture]::Run('Spotify', 48000, 2, 20)
`;

/** The helper's PowerShell source (exported for the length test). */
export const HELPER_SCRIPT = SCRIPT;

// ---- The capture manager ---------------------------------------------------

/** What MusicCapture needs from a child process (real or a test double). */
export interface HelperProcess {
  readonly pid?: number;
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  stdin: NodeJS.WritableStream & { on(ev: 'error', fn: (e: Error) => void): unknown };
  stdout: NodeJS.ReadableStream;
  stderr: NodeJS.ReadableStream;
  kill(): boolean;
  on(ev: 'error', fn: (e: Error) => void): unknown;
  on(ev: 'exit', fn: (code: number | null) => void): unknown;
}

/** The parts of MessagePortMain used here. */
type Port = Pick<MessagePortMain, 'postMessage' | 'start' | 'close' | 'on' | 'off'>;

export interface MusicCaptureOptions {
  /** Start the helper (tests pass a fake). */
  spawnHelper?: () => HelperProcess;
  platform?: NodeJS.Platform;
  /** os.release(), for the Windows build check. */
  osRelease?: string;
  graceMs?: number;
  killAfterMs?: number;
}

function spawnPowerShell(): HelperProcess {
  const base = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
  const cmdLen = 'powershell.exe'.length + base.join(' ').length + 12 + quotedArgLength(SCRIPT);
  let args: string[];
  if (cmdLen <= MAX_COMMAND_CHARS) {
    args = [...base, '-Command', SCRIPT];
  } else {
    // Too long for one command line: run it from a file we write ourselves.
    const file = path.join(app.getPath('userData'), 'music-capture.ps1');
    fs.writeFileSync(file, SCRIPT, 'utf-8');
    args = [...base, '-File', file];
  }
  return spawn('powershell.exe', args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
}

function sameStatus(a: MicMusicStatus, b: MicMusicStatus): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Runs the Spotify capture helper while the feature is on and the renderer's
 * mix has a port attached, and streams 20 ms s16 stereo 48 kHz frames
 * (3840-byte Uint8Arrays) to that port. Emits 'status' (MicMusicStatus) when
 * the status changes.
 */
export class MusicCapture extends EventEmitter {
  private enabled = false;
  private disposed = false;
  private st: MicMusicStatus = { state: 'off' };
  private port: Port | null = null;
  private portClose: (() => void) | null = null;
  private graceTimer: NodeJS.Timeout | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  /** Tries again after an "unsupported" verdict. */
  private unsupportedTimer: NodeJS.Timeout | null = null;
  private child: HelperProcess | null = null;
  private startedAt = 0;
  /** The current helper has reported 'ready' at least once. */
  private sawReady = false;
  /** activate/initialize failures since the last 'ready'. */
  private attachFails = 0;
  /** Gave up as unsupported; don't start again before this (0 = not blocked). */
  private unsupportedUntil = 0;
  private lastLoggedError = '';
  private readonly backoff = new Backoff();
  private readonly chunker = new FrameChunker(FRAME_BYTES);
  private readonly silence = new SilenceTracker();
  private readonly spawnHelper: () => HelperProcess;
  private readonly platform: NodeJS.Platform;
  private readonly build: number;
  private readonly graceMs: number;
  private readonly killAfterMs: number;

  constructor(opts: MusicCaptureOptions = {}) {
    super();
    this.spawnHelper = opts.spawnHelper ?? spawnPowerShell;
    this.platform = opts.platform ?? process.platform;
    this.build = windowsBuild(opts.osRelease ?? os.release());
    this.graceMs = opts.graceMs ?? PORT_GRACE_MS;
    this.killAfterMs = opts.killAfterMs ?? KILL_AFTER_MS;
  }

  status(): MicMusicStatus {
    return { ...this.st };
  }

  setEnabled(on: boolean): void {
    if (this.disposed) return;
    if (on === this.enabled) return;
    this.enabled = on;
    // Any toggle is a fresh start: forget backoff and an "unsupported" verdict.
    this.clearRestart();
    this.clearUnsupported();
    this.backoff.reset();
    this.attachFails = 0;
    this.lastLoggedError = '';
    if (!on) {
      this.clearGrace();
      this.stopHelper(false);
      this.setStatus({ state: 'off' });
      return;
    }
    if (this.platform !== 'win32') {
      this.setStatus({ state: 'error', message: 'Windows only' });
      return;
    }
    log.info('[micMusic] on');
    this.update();
  }

  attach(port: MessagePortMain): void {
    if (this.disposed) {
      try {
        port.close();
      } catch {
        /* ignore */
      }
      return;
    }
    if (this.port === port) return;
    this.releasePort(true);
    const p: Port = port;
    this.port = p;
    const onClose = (): void => {
      if (this.port !== p) return;
      this.releasePort(false);
      this.startGrace();
    };
    this.portClose = onClose;
    p.on('close', onClose);
    p.start();
    this.clearGrace();
    this.update();
  }

  detach(port?: MessagePortMain): void {
    if (!this.port || (port && port !== this.port)) return;
    this.releasePort(true);
    this.startGrace();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.enabled = false;
    this.clearGrace();
    this.clearRestart();
    this.clearUnsupported();
    this.releasePort(true);
    this.stopHelper(true);
  }

  // ---- internals ----

  private setStatus(s: MicMusicStatus): void {
    if (sameStatus(s, this.st)) return;
    this.st = s;
    if (!this.disposed) this.emit('status', this.status());
  }

  private releasePort(close: boolean): void {
    const p = this.port;
    if (!p) return;
    this.port = null;
    if (this.portClose) p.off('close', this.portClose);
    this.portClose = null;
    if (close) {
      try {
        p.close();
      } catch {
        /* already closed */
      }
    }
  }

  private startGrace(): void {
    this.clearGrace();
    if (!this.child) {
      this.update();
      return;
    }
    // Keep the helper for a moment: the renderer rebuilds its mix and reconnects.
    this.graceTimer = setTimeout(() => {
      this.graceTimer = null;
      this.update();
    }, this.graceMs);
  }

  private clearGrace(): void {
    if (this.graceTimer) clearTimeout(this.graceTimer);
    this.graceTimer = null;
  }

  private clearRestart(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
  }

  private clearUnsupported(): void {
    if (this.unsupportedTimer) clearTimeout(this.unsupportedTimer);
    this.unsupportedTimer = null;
    this.unsupportedUntil = 0;
  }

  private wanted(): boolean {
    return (
      !this.disposed &&
      this.enabled &&
      this.platform === 'win32' &&
      (this.port !== null || this.graceTimer !== null) &&
      Date.now() >= this.unsupportedUntil
    );
  }

  /** Start or stop the helper to match what's wanted, and set the idle status. */
  private update(): void {
    if (this.disposed || !this.enabled || this.platform !== 'win32') return;
    if (this.wanted()) {
      if (!this.child && !this.restartTimer) this.startHelper();
      return;
    }
    this.clearRestart();
    this.stopHelper(false);
    if (this.unsupportedUntil > Date.now()) return; // keep the error showing
    if (!this.port) this.setStatus({ state: 'idle' });
  }

  private startHelper(): void {
    let cp: HelperProcess;
    try {
      cp = this.spawnHelper();
    } catch (e) {
      this.onHelperEnd(null, `spawn failed: ${(e as Error).message}`);
      return;
    }
    this.child = cp;
    this.startedAt = Date.now();
    this.sawReady = false;
    this.chunker.reset();
    this.silence.reset();
    if (this.st.state !== 'error' && this.st.state !== 'capturing') {
      this.setStatus({ state: 'waiting' });
    }

    let errBuf = '';
    const noise: string[] = [];
    let ended = false;
    const end = (code: number | null, why?: string): void => {
      if (ended) return;
      ended = true;
      if (this.child !== cp) return; // stopped on purpose, or replaced
      this.child = null;
      if (noise.length) log.warn('[micMusic] helper said:', noise.join(' | ').slice(0, 400));
      this.onHelperEnd(code, why);
    };

    cp.stdin.on('error', () => {
      /* helper gone; 'exit' handles it */
    });
    cp.stdout.on('data', (chunk: Buffer) => {
      if (this.child === cp) this.onPcm(chunk);
    });
    cp.stderr.on('data', (d: Buffer) => {
      errBuf += d.toString('utf-8');
      const lines = errBuf.split(/\r?\n/);
      errBuf = (lines.pop() ?? '').slice(-4000); // a line without an end can't grow forever
      for (const line of lines) {
        if (!line.trim()) continue;
        const ev = parseHelperLine(line);
        if (ev) {
          if (this.child === cp) this.onHelperEvent(ev);
        } else if (noise.length < 5) {
          noise.push(line.trim().slice(0, 200));
        }
      }
    });
    cp.on('error', (e: Error) => end(null, e.message));
    cp.on('exit', (code: number | null) => end(code));
  }

  /** Stop the current helper: close stdin (it exits by itself), kill it if
   *  it's still there after a second — or right away (`now`, at dispose). */
  private stopHelper(now: boolean): void {
    const cp = this.child;
    if (!cp) return;
    this.child = null;
    this.chunker.reset();
    try {
      cp.stdin.end();
    } catch {
      /* already closed */
    }
    const kill = (): void => {
      if (cp.exitCode === null && cp.signalCode === null) {
        try {
          cp.kill();
        } catch {
          /* gone */
        }
      }
    };
    if (now) kill();
    else setTimeout(kill, this.killAfterMs).unref?.();
  }

  private onHelperEnd(code: number | null, why?: string): void {
    const ranMs = Date.now() - this.startedAt;
    if (!this.wanted()) {
      this.update();
      return;
    }
    const wait = this.backoff.fail(ranMs);
    log.warn(
      `[micMusic] helper ended (code ${code}${why ? `, ${why}` : ''}) after ${Math.round(ranMs / 1000)}s — restarting in ${Math.round(wait / 1000)}s`,
    );
    if (this.st.state !== 'error') {
      this.setStatus({ state: 'error', message: 'Music capture stopped. Restarting…' });
    }
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.update();
    }, wait);
  }

  private onHelperEvent(ev: HelperEvent): void {
    switch (ev.event) {
      case 'ready':
        this.sawReady = true;
        this.attachFails = 0;
        this.lastLoggedError = '';
        this.silence.reset();
        log.info(`[micMusic] capturing Spotify${ev.pid ? ` (pid ${ev.pid})` : ''}`);
        this.setStatus({ state: 'capturing', silent: false });
        return;
      case 'waiting':
      case 'gone':
        this.silence.reset();
        this.setStatus({ state: 'waiting' });
        return;
      case 'stats':
        return;
      case 'error':
        this.onHelperError(ev);
        return;
    }
  }

  private onHelperError(ev: Extract<HelperEvent, { event: 'error' }>): void {
    if (ev.code === 'not-running') {
      this.setStatus({ state: 'waiting' });
      return;
    }
    const detail = `${ev.code}${ev.hr ? ` ${ev.hr}` : ''}: ${ev.message}`;
    if (detail !== this.lastLoggedError) {
      this.lastLoggedError = detail;
      log.warn('[micMusic] helper error', detail);
    }
    if (isUnsupportedError(ev) && !this.sawReady) {
      this.attachFails++;
      // Once can be Spotify closing mid-attach (the helper retries in 3 s);
      // twice in a row, or on a Windows without process loopback, is final.
      if (this.attachFails >= 2 || (this.build > 0 && this.build < LOOPBACK_MIN_BUILD)) {
        this.giveUpUnsupported();
      }
      return;
    }
    const message =
      ev.code === 'compile'
        ? "Couldn't start the music capture helper (PowerShell)."
        : `Couldn't capture Spotify's audio (${ev.code}).`;
    this.setStatus({ state: 'error', message });
  }

  private giveUpUnsupported(): void {
    log.warn('[micMusic] per-app audio capture is not supported here; retrying in 5 min');
    this.unsupportedUntil = Date.now() + UNSUPPORTED_RETRY_MS;
    this.setStatus({ state: 'error', message: UNSUPPORTED_MESSAGE, unsupported: true });
    this.stopHelper(false);
    this.clearRestart();
    if (this.unsupportedTimer) clearTimeout(this.unsupportedTimer);
    this.unsupportedTimer = setTimeout(() => {
      this.unsupportedTimer = null;
      this.unsupportedUntil = 0;
      this.attachFails = 0;
      this.update();
    }, UNSUPPORTED_RETRY_MS);
    this.unsupportedTimer.unref?.();
  }

  private onPcm(chunk: Buffer): void {
    const frames = this.chunker.push(chunk);
    if (!frames.length) return;
    const now = Date.now();
    for (const f of frames) {
      const changed = this.silence.push(rmsDbfs(f), now);
      if (changed !== null && this.st.state === 'capturing') {
        this.setStatus({ state: 'capturing', silent: changed });
      }
      const p = this.port;
      if (!p) continue; // nobody listening: drop it
      try {
        p.postMessage(f);
      } catch {
        /* port closing; its 'close' event handles it */
      }
    }
  }
}
