// Windows recording levels, in dB, for Movement Sounds' "through my mic".
//
// The mix goes into a virtual cable and comes out of the cable's microphone
// end, and Windows applies that microphone's level on the way. Steam
// Streaming Microphone sits at +30 dB at 100 %, which would make your voice
// 30 dB too loud in VRChat, so the renderer turns the mix down by whatever
// the cable's level is. Read only: nothing here changes Windows settings.

import { spawn } from 'child_process';
import log from 'electron-log';

export interface MicLevel {
  /** Windows' name for the microphone, e.g. "Microphone (Steam Streaming Microphone)". */
  name: string;
  /** Current recording level in dB (0 = unchanged). */
  db: number;
}

// Core Audio via inline C#: each active capture endpoint's friendly name and
// IAudioEndpointVolume::GetMasterVolumeLevel. Prints one JSON array.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
# Windows names its microphones in its own language: without this, anything but
# English letters arrives garbled and the cable isn't found in the list.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -Language CSharp -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { void EnumAudioEndpoints(int flow, int mask, out IMMDeviceCollection devices); }
[ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceCollection { void GetCount(out int n); void Item(int i, out IMMDevice d); }
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { void Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); void OpenPropertyStore(int access, out IPropertyStore ps); }
[ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPropertyStore { void GetCount(out int c); void GetAt(int i, out UvsPropKey k); void GetValue(ref UvsPropKey k, out UvsPropVariant v); }
[StructLayout(LayoutKind.Sequential)] public struct UvsPropKey { public Guid fmtid; public int pid; }
[StructLayout(LayoutKind.Explicit)] public struct UvsPropVariant { [FieldOffset(0)] public short vt; [FieldOffset(8)] public IntPtr p; [FieldOffset(16)] public IntPtr pad; }
[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume { void RegisterControlChangeNotify(IntPtr x); void UnregisterControlChangeNotify(IntPtr x); void GetChannelCount(out int c); void SetMasterVolumeLevel(float l, ref Guid g); void SetMasterVolumeLevelScalar(float l, ref Guid g); void GetMasterVolumeLevel(out float l); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class UvsMMDeviceEnumerator {}
public static class UvsMicLevels {
  static string Esc(string s) { return s.Replace("\\", "\\\\").Replace("\"", "\\\""); }
  public static string Run() {
    var en = (IMMDeviceEnumerator)new UvsMMDeviceEnumerator(); IMMDeviceCollection col; en.EnumAudioEndpoints(1, 1, out col);
    int n; col.GetCount(out n);
    var nameKey = new UvsPropKey { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
    var sb = new StringBuilder("[");
    for (int i = 0; i < n; i++) {
      try {
        IMMDevice d; col.Item(i, out d); IPropertyStore ps; d.OpenPropertyStore(0, out ps); UvsPropVariant v; ps.GetValue(ref nameKey, out v);
        string name = Marshal.PtrToStringUni(v.p) ?? "";
        var iid = typeof(IAudioEndpointVolume).GUID; object o; d.Activate(ref iid, 23, IntPtr.Zero, out o);
        float db; ((IAudioEndpointVolume)o).GetMasterVolumeLevel(out db);
        if (sb.Length > 1) sb.Append(",");
        sb.Append("{\"name\":\"" + Esc(name) + "\",\"db\":" + db.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture) + "}");
      } catch { }
    }
    return sb.Append("]").ToString();
  }
}
'@
[UvsMicLevels]::Run()
`;

/** Every active microphone's Windows recording level. [] when it can't tell. */
export function readMicLevels(): Promise<MicLevel[]> {
  if (process.platform !== 'win32') return Promise.resolve([]);
  return new Promise((resolve) => {
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
      windowsHide: true,
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => ps.kill(), 10_000);
    ps.stdout.setEncoding('utf-8');
    ps.stdout.on('data', (d: string) => (out += d));
    ps.stderr.on('data', (d) => (err += d.toString()));
    const done = () => {
      clearTimeout(timer);
      try {
        const list = JSON.parse(out.trim()) as unknown;
        if (!Array.isArray(list)) throw new Error('not a list');
        resolve(
          list.filter(
            (x): x is MicLevel =>
              typeof x === 'object' &&
              x !== null &&
              typeof (x as MicLevel).name === 'string' &&
              Number.isFinite((x as MicLevel).db),
          ),
        );
      } catch {
        log.warn('[micLevels] no levels', err.trim().slice(0, 300));
        resolve([]);
      }
    };
    ps.on('error', done);
    ps.on('close', done);
  });
}
