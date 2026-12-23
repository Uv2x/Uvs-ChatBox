// SteamVR in-headset notifications (toasts).
//
// Two ways: our own card (a picture on an overlay in front of the player, see
// shared/toastCard.ts), or SteamVR's plain text toast via IVRNotifications,
// which also steps in when the card can't be shown. ONLY
// works while SteamVR is running (PCVR — Link / Air Link / Virtual Desktop).
// A standalone Quest exposes nothing to the PC.
//
// A notification needs an overlay handle to attach to, so we do:
//   VR_InitInternal2  ->  IVROverlay.CreateOverlay  ->
//   IVRNotifications.CreateNotification  ->  hold so it displays.
//
// That session is an Overlay-type app, and an Overlay app LAUNCHES SteamVR
// when it isn't running (only Background apps are guaranteed not to). So
// every toast first checks vrserver.exe is up (steamVrRunning, cached 15 s)
// and the helper re-checks with a Background-type probe right before it
// connects, which closes the gap when SteamVR quits inside the cache window.
//
// Runs through a long-lived PowerShell + inline-C# helper (psHelper.ts, the
// same one vrActivity.ts / vrBattery.ts use): the C# compiles once instead of
// on every toast. A request is one line — runtime dir, hold time and the text
// as base64 UTF-8, tab-separated (base64 because PowerShell's stdin code page
// would mangle emoji) — and the reply is one JSON line. The helper is stopped
// after a while without toasts so it doesn't sit in memory all session.
//
// FnTable indices (stable across recent OpenVR versions — these three are the
// first methods of their interfaces):
//   IVROverlay:       1 = CreateOverlay  (0 = FindOverlay, 2 = DestroyOverlay)
//   IVRNotifications: 0 = CreateNotification  (1 = RemoveNotification)
// The card needs more of IVROverlay, and those numbers do move between
// versions: they are for IVROverlay_028 only (native/openvr_api.cs, checked by
// tests/toast.test.js). SteamVR keeps offering old versions.
//
// Text is marshalled as UTF-8 by hand (OpenVR takes const char* = UTF-8) so
// emoji in status/notification text survive.

import { execFile } from 'child_process';
import log from 'electron-log';
import { PsJsonHelper } from './psHelper';
import { findRuntimeDir } from './vrActivity';
import {
  TOAST_AWAY,
  toastLook,
  toastPlain,
  toastSpot,
  type Toast,
  type ToastLook,
} from '../shared/toastCard';

export const CS_SOURCE = String.raw`
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
using System.IO;
public static class UvVrNotify {
  [DllImport("openvr_api.dll", CharSet = CharSet.Ansi)]
  static extern uint VR_InitInternal2(out int peError, int eApplicationType, string startup);
  [DllImport("openvr_api.dll", CharSet = CharSet.Ansi)]
  static extern IntPtr VR_GetGenericInterface(string version, out int peError);
  [DllImport("openvr_api.dll")] static extern void VR_ShutdownInternal();
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern IntPtr LoadLibraryEx(string lpFileName, IntPtr hReservedNull, uint dwFlags);

  const uint LOAD_WITH_ALTERED_SEARCH_PATH = 0x00000008;
  const int APP_OVERLAY = 2;
  const int APP_BACKGROUND = 3; // never launches SteamVR

  // CreateOverlay(key, name, out handle) -> EVROverlayError (0 = OK). ASCII key.
  [UnmanagedFunctionPointer(CallingConvention.Cdecl, CharSet = CharSet.Ansi)]
  delegate uint CreateOverlayFn(string key, string name, out ulong handle);
  // CreateNotification(overlay, userValue, type, char* text, style, image*, out id)
  // -> EVRNotificationError (0 = OK). text is a UTF-8 pointer we build ourselves.
  [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
  delegate uint CreateNotifFn(ulong overlay, ulong userValue, uint type, IntPtr text,
                              uint style, IntPtr image, out uint id);

  // ---- our own card (IVROverlay_028) ----
  [StructLayout(LayoutKind.Sequential)]
  public struct Mat34 { public float m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11; }
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int HandleFn(ulong overlay);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FloatFn(ulong overlay, float v);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int UintFn(ulong overlay, uint v);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)]
  delegate int PlaceFn(ulong overlay, uint device, ref Mat34 m);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)]
  delegate int RawFn(ulong overlay, IntPtr rgba, uint w, uint h, uint bytesPerPixel);
  const int DESTROY = 3, ALPHA = 16, SORT = 20, WIDTH = 22, PLACE = 35, SHOW = 43, RAW = 62;

  static T Fn<T>(IntPtr table, int slot) where T : class {
    return (T)(object)Marshal.GetDelegateForFunctionPointer(Slot(table, slot), typeof(T));
  }

  // PNG -> the RGBA bytes SteamVR takes.
  public static byte[] Rgba(byte[] png, out int w, out int h) {
    using (var ms = new MemoryStream(png))
    using (var bmp = new Bitmap(ms)) {
      w = bmp.Width; h = bmp.Height;
      var d = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
      byte[] px = new byte[w * h * 4];
      Marshal.Copy(d.Scan0, px, 0, px.Length);
      bmp.UnlockBits(d);
      for (int i = 0; i < px.Length; i += 4) { byte b = px[i]; px[i] = px[i + 2]; px[i + 2] = b; }
      return px;
    }
  }

  // In front of the eyes, moved up or down, and tilted to face them.
  static Mat34 Spot(float up, float away) {
    double a = Math.Atan2(up, away);
    float c = (float)Math.Cos(a), s = (float)Math.Sin(a);
    return new Mat34 { m0 = 1, m5 = c, m6 = -s, m7 = up, m9 = s, m10 = c, m11 = -away };
  }

  // Shows the card for holdMs, with a short fade and slide. "" = it was shown.
  public static string ShowCard(IntPtr t, string key, byte[] png, int holdMs, float width, float up, float away) {
    int w, h;
    byte[] px = Rgba(png, out w, out h);
    ulong ov = 0;
    uint e = Fn<CreateOverlayFn>(t, 1)(key, "Uv's Chat Box notification", out ov);
    if (e != 0 || ov == 0) return "create " + e;
    try {
      var alpha = Fn<FloatFn>(t, ALPHA);
      var place = Fn<PlaceFn>(t, PLACE);
      var pin = GCHandle.Alloc(px, GCHandleType.Pinned);
      int r;
      try { r = Fn<RawFn>(t, RAW)(ov, pin.AddrOfPinnedObject(), (uint)w, (uint)h, 4); }
      finally { pin.Free(); }
      if (r != 0) return "picture " + r;
      Fn<FloatFn>(t, WIDTH)(ov, width);
      Fn<UintFn>(t, SORT)(ov, 50);
      alpha(ov, 0f);
      Mat34 m = Spot(up - 0.04f, away);
      r = place(ov, 0, ref m); // 0 = the headset
      if (r != 0) return "place " + r;
      r = Fn<HandleFn>(t, SHOW)(ov);
      if (r != 0) return "show " + r;
      const int STEPS = 16;
      for (int i = 1; i <= STEPS; i++) {
        float k = 1f - (float)Math.Pow(1.0 - (double)i / STEPS, 3);
        m = Spot(up - 0.04f * (1f - k), away);
        place(ov, 0, ref m);
        alpha(ov, k);
        Thread.Sleep(16);
      }
      Thread.Sleep(holdMs);
      for (int i = STEPS - 1; i >= 0; i--) { alpha(ov, (float)i / STEPS); Thread.Sleep(14); }
      return "";
    } finally {
      Fn<HandleFn>(t, DESTROY)(ov);
    }
  }

  static bool loaded;
  static int seq;

  static IntPtr Slot(IntPtr fnt, int i) { return Marshal.ReadIntPtr(fnt, i * IntPtr.Size); }

  static IntPtr GetTable(string[] versions, out int err) {
    foreach (string v in versions) {
      IntPtr t = VR_GetGenericInterface(v, out err);
      if (t != IntPtr.Zero && err == 0) return t;
    }
    err = -1;
    return IntPtr.Zero;
  }

  static string J(string s) {
    return (s ?? "").Replace("\\", "\\\\").Replace("\"", "'").Replace("\r", " ").Replace("\n", " ");
  }
  static string Fail(string why) { return "{\"ok\":false,\"error\":\"" + J(why) + "\"}"; }

  // One request per stdin line -> one JSON line. "QUIT" or EOF (the app
  // exited) ends the loop.
  public static void Run() {
    string line;
    // Read as UTF-8: Console.In would garble a non-English folder name.
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    while ((line = input.ReadLine()) != null) {
      if (line == "QUIT") break;
      string json;
      try { json = Handle(line.Trim()); } catch (Exception ex) { json = Fail("notify: " + ex.Message); }
      Console.Out.WriteLine(json);
      Console.Out.Flush();
    }
  }

  static float F(string s) { return float.Parse(s, NumberStyles.Float, CultureInfo.InvariantCulture); }

  // Request: runtimeDir <tab> holdMs <tab> base64(UTF-8 text), and for a card
  // also <tab> base64(PNG) <tab> width <tab> up <tab> away, in meters.
  static string Handle(string line) {
    string[] p = line.Split('\t');
    if (p.Length < 3) return Fail("bad request");
    int hold;
    if (!int.TryParse(p[1], out hold)) hold = 6000;
    string text = Encoding.UTF8.GetString(Convert.FromBase64String(p[2]));
    return Notify(p[0], text, hold, p.Length >= 7 ? p : null);
  }

  static string Notify(string runtimeDir, string text, int holdMs, string[] card) {
    if (holdMs < 500) holdMs = 500;
    if (holdMs > 20000) holdMs = 20000;
    if (string.IsNullOrEmpty(runtimeDir)) return Fail("runtime dir missing");
    if (!loaded) {
      string dll = Path.Combine(runtimeDir, "openvr_api.dll");
      if (!File.Exists(dll)) return Fail("openvr_api.dll missing");
      if (LoadLibraryEx(dll, IntPtr.Zero, LOAD_WITH_ALTERED_SEARCH_PATH) == IntPtr.Zero)
        return Fail("LoadLibraryEx err=" + Marshal.GetLastWin32Error());
      loaded = true;
    }

    // Is SteamVR up? A Background session fails instead of launching it; the
    // Overlay session below would start SteamVR if it had just been closed.
    int err;
    VR_InitInternal2(out err, APP_BACKGROUND, null);
    if (err != 0) return "{\"ok\":false,\"error\":\"SteamVR not running\",\"debug\":\"probe err=" + err + "\"}";
    VR_ShutdownInternal();

    // Overlay creation wants an Overlay-type session; fall back to Background
    // if that fails.
    int usedType = APP_OVERLAY;
    VR_InitInternal2(out err, APP_OVERLAY, null);
    if (err != 0) { usedType = APP_BACKGROUND; VR_InitInternal2(out err, APP_BACKGROUND, null); }
    if (err != 0) return Fail("init err=" + err + " (SteamVR not running?)");

    IntPtr textPtr = IntPtr.Zero;
    try {
      string cardFail = "";
      if (card != null) {
        try {
          int eC;
          IntPtr ct = GetTable(new[] { "FnTable:IVROverlay_028" }, out eC);
          cardFail = ct == IntPtr.Zero ? "no IVROverlay_028" : ShowCard(ct,
            "uvs.chatbox.card." + System.Diagnostics.Process.GetCurrentProcess().Id + "." + (++seq),
            Convert.FromBase64String(card[3]), holdMs, F(card[4]), F(card[5]), F(card[6]));
        } catch (Exception ex) { cardFail = ex.Message; }
        if (cardFail == "") return "{\"ok\":true,\"debug\":\"card\"}";
      }
      int eO, eN;
      IntPtr ov = GetTable(new[] {
        "FnTable:IVROverlay_027","FnTable:IVROverlay_026","FnTable:IVROverlay_025",
        "FnTable:IVROverlay_024","FnTable:IVROverlay_022"
      }, out eO);
      if (ov == IntPtr.Zero) return Fail("no IVROverlay fntable");
      IntPtr nt = GetTable(new[] { "FnTable:IVRNotifications_002" }, out eN);
      if (nt == IntPtr.Zero) return Fail("no IVRNotifications fntable");

      var createOverlay = (CreateOverlayFn)Marshal.GetDelegateForFunctionPointer(
        Slot(ov, 1), typeof(CreateOverlayFn));
      var createNotif = (CreateNotifFn)Marshal.GetDelegateForFunctionPointer(
        Slot(nt, 0), typeof(CreateNotifFn));

      // Unique key per toast: the helper process lives on between toasts, so
      // the process id alone would repeat.
      string key = "uvs.chatbox.notify." + System.Diagnostics.Process.GetCurrentProcess().Id + "." + (++seq);
      ulong handle = 0;
      uint eCreate = createOverlay(key, "Uv's Chat Box", out handle);
      if (eCreate != 0 || handle == 0) return Fail("CreateOverlay err=" + eCreate);

      byte[] utf8 = Encoding.UTF8.GetBytes(text + "\0");
      textPtr = Marshal.AllocHGlobal(utf8.Length);
      Marshal.Copy(utf8, 0, textPtr, utf8.Length);

      // type: 0 = Transient (auto-dismisses).  style: 1 = Application.
      uint id = 0;
      uint eNotify = createNotif(handle, 0, 0, textPtr, 1, IntPtr.Zero, out id);
      // Keep the OpenVR session (and thus the overlay the toast is attached to)
      // alive for the full display time — the moment we VR_ShutdownInternal the
      // overlay is destroyed and the notification vanishes with it. This hold
      // IS the visible duration.
      if (eNotify == 0) Thread.Sleep(holdMs);

      bool ok = eNotify == 0;
      string dbg = "appType=" + usedType + " ovErr=" + eCreate + " notifErr=" + eNotify + " id=" + id +
        (cardFail == "" ? "" : " cardErr=" + cardFail);
      return "{\"ok\":" + (ok ? "true" : "false") +
             (ok ? "" : ",\"error\":\"CreateNotification err=" + eNotify + "\"") +
             ",\"debug\":\"" + J(dbg) + "\"}";
    } catch (Exception ex) {
      return Fail(ex.Message);
    } finally {
      if (textPtr != IntPtr.Zero) Marshal.FreeHGlobal(textPtr);
      try { VR_ShutdownInternal(); } catch {}
    }
  }
}
`;

const PS_HARNESS = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -TypeDefinition @'
${CS_SOURCE}
'@ -Language CSharp -ReferencedAssemblies System.dll,System.Drawing.dll | Out-Null
  [UvVrNotify]::Run()
} catch {
  [Console]::Out.WriteLine('{"ok":false,"error":"ps: ' + ($_.Exception.Message -replace '["\\r\\n]',' ') + '"}')
}
`;

export interface RawNotify {
  ok: boolean;
  error?: string;
  debug?: string;
}

/** The error a toast returns when SteamVR is closed (nothing was launched). */
export const STEAMVR_NOT_RUNNING = 'SteamVR not running';

// ---- Is SteamVR running? -------------------------------------------------

const RUNNING_TTL_MS = 15_000;
let steamVrSeen: { at: number; running: boolean } | null = null;
let steamVrCheck: Promise<boolean> | null = null;

/** Does `tasklist` output list vrserver.exe? (Its "no tasks" message doesn't.) */
export function vrserverListed(tasklistOut: string): boolean {
  return /vrserver\.exe/i.test(tasklistOut);
}

/** Is SteamVR up (vrserver.exe)? Anything that connects as an Overlay app —
 *  a toast, the dashboard overlay — would LAUNCH SteamVR while it's closed,
 *  so they check this first. Cached for 15 s; a failed check counts as "not
 *  running", which errs on the side of not starting SteamVR. */
export function steamVrRunning(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  if (steamVrSeen && Date.now() - steamVrSeen.at < RUNNING_TTL_MS) {
    return Promise.resolve(steamVrSeen.running);
  }
  // Callers arriving while a check runs share it instead of each spawning one.
  if (steamVrCheck) return steamVrCheck;
  steamVrCheck = new Promise<boolean>((resolve) => {
    execFile(
      'tasklist',
      ['/FI', 'IMAGENAME eq vrserver.exe', '/FO', 'CSV', '/NH'],
      { windowsHide: true, timeout: 5000 },
      (_err, stdout) => {
        const running = vrserverListed(String(stdout || ''));
        steamVrSeen = { at: Date.now(), running };
        steamVrCheck = null;
        resolve(running);
      },
    );
  });
  return steamVrCheck;
}

/** One helper request line: runtime dir, hold, text as base64 UTF-8, and the
 *  card with its place when there is one. */
export function notifyRequest(
  runtimeDir: string,
  holdMs: number,
  text: string,
  card?: { png: Buffer; look: ToastLook },
): string {
  const parts = [runtimeDir, String(holdMs), Buffer.from(text, 'utf8').toString('base64')];
  if (card) {
    const { width, up } = toastSpot(card.look);
    parts.push(card.png.toString('base64'), String(width), String(up), String(TOAST_AWAY));
  }
  return parts.join('\t');
}

// ---- Notifier --------------------------------------------------------------

export class VRNotifier {
  private inflight: Promise<RawNotify> | null = null;
  private lastAt = 0;
  /** Tail of the queued toasts (see `queue`). */
  private chain: Promise<unknown> = Promise.resolve();
  private helper = new PsJsonHelper('vrNotify', PS_HARNESS);
  private idleTimer: NodeJS.Timeout | null = null;
  private lastLogged = '';
  // SteamVR's notification queue is small; keep toasts modestly spaced.
  private static MIN_INTERVAL_MS = 4_000;
  // On top of the hold: the first toast also compiles the helper (a few s).
  private static START_MS = 20_000;
  // Toasts are occasional: stop the idle helper rather than keep it all session.
  private static IDLE_MS = 10 * 60_000;

  /** @param look the player's choice, @param draw makes the card's picture */
  constructor(
    private readonly look: () => ToastLook = () => toastLook({ style: 'plain' }),
    private readonly draw: (toast: Toast) => Promise<Buffer | null> = () => Promise.resolve(null),
  ) {}

  /** Push a toast into the headset. No-ops on non-Windows, when SteamVR
   *  isn't running (error STEAMVR_NOT_RUNNING — it is never launched), or
   *  if fired faster than MIN_INTERVAL_MS (error 'throttled').
   *  `holdMs` is how long the toast stays visible (we hold the OpenVR session
   *  open that long — see the harness). With `queue`, the toast waits for
   *  any toast on screen instead of being dropped or throttled — use it for
   *  anything that must not be lost (friend alerts, recaps, low battery). */
  async notify(
    toast: Toast,
    opts: { force?: boolean; holdMs?: number; queue?: boolean } = {},
  ): Promise<RawNotify> {
    if (process.platform !== 'win32') return { ok: false, error: 'Windows only' };
    if (opts.queue) {
      const run = this.chain.then(async () => {
        while (this.inflight) await this.inflight;
        return this.send(toast, opts.holdMs);
      });
      this.chain = run.catch(() => undefined);
      return run;
    }
    if (this.inflight) return this.inflight;
    if (!opts.force && Date.now() - this.lastAt < VRNotifier.MIN_INTERVAL_MS) {
      return { ok: false, error: 'throttled' };
    }
    return this.send(toast, opts.holdMs);
  }

  /** Stop the helper process (app quit). */
  dispose(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.helper.dispose();
  }

  /** Show one toast. `inflight` is set before anything is awaited so a
   *  second caller can't slip in while the SteamVR check runs. */
  private send(toast: Toast, holdMsIn: number | undefined): Promise<RawNotify> {
    const holdMs = Math.max(1500, Math.min(20000, Math.round(holdMsIn ?? 6000)));
    const run: Promise<RawNotify> = this.show(toast, holdMs)
      .catch((e: unknown): RawNotify => ({ ok: false, error: (e as Error)?.message ?? String(e) }))
      .then((res) => {
        // A skipped toast (SteamVR closed) didn't use SteamVR's queue.
        if (res.error !== STEAMVR_NOT_RUNNING) this.lastAt = Date.now();
        if (this.inflight === run) this.inflight = null;
        const summary = `ok=${res.ok} ${res.error ?? ''}`;
        if (res.ok || summary !== this.lastLogged) {
          log.info(`[vrNotify] ${summary} ${res.ok ? (res.debug ?? '') : ''}`.trim());
        }
        this.lastLogged = summary;
        return res;
      });
    this.inflight = run;
    return run;
  }

  private async show(toast: Toast, holdMs: number): Promise<RawNotify> {
    if (!(await steamVrRunning())) return { ok: false, error: STEAMVR_NOT_RUNNING };
    const dir = await findRuntimeDir();
    if (!dir) return { ok: false, error: 'SteamVR (openvr_api.dll) not found' };

    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const look = this.look();
    const png = look.style === 'card' ? await this.draw(toast) : null;
    const line = await this.helper.request(
      notifyRequest(dir, holdMs, toastPlain(toast), png ? { png, look } : undefined),
      holdMs + VRNotifier.START_MS,
    );
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.inflight) this.helper.dispose();
    }, VRNotifier.IDLE_MS);
    this.idleTimer.unref();

    if (!line) return { ok: false, error: `helper: ${this.helper.lastFailure}` };
    try {
      return JSON.parse(line) as RawNotify;
    } catch {
      return { ok: false, error: `bad json: ${line.slice(0, 120)}` };
    }
  }
}
