// CPU / GPU / RAM / network numbers for the PC Components and Network lines.
//
// This used to call `systeminformation` on every tick, which on Windows
// launched 12 processes (10 of them PowerShell) every 3 seconds, named the GPU
// after the first display adapter (often a "Meta Virtual Monitor" from Quest
// Link), and dropped the GPU from the line whenever it idled at 0% (the
// library treats a load of 0 as "no reading"). Now:
//   - CPU load and RAM come from Node's `os` module: no process at all.
//   - GPU and network come from one long-lived helper (PsJsonHelper) that
//     compiles its C# once and answers each request in ~10 ms. It lists real
//     GPUs through DXGI (virtual monitors and software adapters left out) and
//     reads the same Windows counters Task Manager uses, so load and VRAM in
//     use work on NVIDIA, AMD and Intel alike.
//   - GPU temperature (NVIDIA only, via nvidia-smi) and CPU temperature
//     (needs admin on Windows) are read every 15 s, and CPU temperature is
//     dropped for good when Windows doesn't provide it.

import os from 'os';
import { execFile } from 'child_process';
import si from 'systeminformation';
import log from 'electron-log';
import type { SystemStats } from '../shared/types';
import { PsJsonHelper } from './psHelper';

const CS_SOURCE = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Text;

public static class UvPcStats {
  // ---- DXGI: real GPUs with their names, dedicated VRAM and LUIDs ----
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct DXGI_ADAPTER_DESC1 {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Description;
    public uint VendorId, DeviceId, SubSysId, Revision;
    public UIntPtr DedicatedVideoMemory, DedicatedSystemMemory, SharedSystemMemory;
    public uint LuidLow; public int LuidHigh;
    public uint Flags;
  }
  [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid riid, out IntPtr factory);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int EnumAdapters1Fn(IntPtr self, uint i, out IntPtr adapter);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int GetDesc1Fn(IntPtr self, out DXGI_ADAPTER_DESC1 d);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate uint ReleaseFn(IntPtr self);
  static T Slot<T>(IntPtr obj, int i) {
    IntPtr vt = Marshal.ReadIntPtr(obj);
    return (T)(object)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(vt, i * IntPtr.Size), typeof(T));
  }

  class Gpu { public string Name; public string Luid; public double TotalMB; public uint Vendor; }
  static List<Gpu> gpus;

  static List<Gpu> ListGpus() {
    var list = new List<Gpu>();
    Guid iid = new Guid("770aae78-f26f-4dba-a829-253c83d1b387"); // IDXGIFactory1
    IntPtr f;
    if (CreateDXGIFactory1(ref iid, out f) != 0 || f == IntPtr.Zero) return list;
    try {
      var enumA = Slot<EnumAdapters1Fn>(f, 12);          // IDXGIFactory1::EnumAdapters1
      for (uint i = 0; i < 16; i++) {
        IntPtr a;
        if (enumA(f, i, out a) != 0 || a == IntPtr.Zero) break;
        try {
          DXGI_ADAPTER_DESC1 d;
          if (Slot<GetDesc1Fn>(a, 10)(a, out d) != 0) continue; // IDXGIAdapter1::GetDesc1
          if ((d.Flags & 2) != 0 || d.VendorId == 0x1414) continue; // software / Basic Render
          list.Add(new Gpu {
            Name = d.Description.Trim(),
            Luid = string.Format("luid_0x{0:X8}_0x{1:X8}", d.LuidHigh, d.LuidLow),
            TotalMB = d.DedicatedVideoMemory.ToUInt64() / 1048576.0,
            Vendor = d.VendorId,
          });
        } finally { Slot<ReleaseFn>(a, 2)(a); }
      }
    } finally { Slot<ReleaseFn>(f, 2)(f); }
    return list;
  }

  // ---- Performance counters: GPU load per engine, VRAM in use ----
  static Dictionary<string, CounterSample> prevEngine = new Dictionary<string, CounterSample>();

  static InstanceDataCollection ReadCounter(string category, string counter) {
    try { return new PerformanceCounterCategory(category).ReadCategory()[counter.ToLowerInvariant()]; }
    catch { return null; }
  }

  // Busiest engine per adapter, the way Task Manager's GPU % works.
  static Dictionary<string, double> GpuLoad() {
    var perEngine = new Dictionary<string, double>();
    var now = new Dictionary<string, CounterSample>();
    var data = ReadCounter("GPU Engine", "Utilization Percentage");
    if (data != null) {
      foreach (InstanceData d in data.Values) {
        string inst = d.InstanceName;
        now[inst] = d.Sample;
        CounterSample before;
        if (!prevEngine.TryGetValue(inst, out before)) continue;
        double v = CounterSample.Calculate(before, d.Sample);
        int l = inst.IndexOf("luid_"), e = inst.IndexOf("_engtype_");
        if (l < 0 || e < l) continue;
        string engine = inst.Substring(l, e - l); // luid_…_phys_0_eng_3
        double sum;
        perEngine.TryGetValue(engine, out sum);
        perEngine[engine] = sum + v;
      }
    }
    prevEngine = now;
    var perAdapter = new Dictionary<string, double>();
    foreach (var kv in perEngine) {
      if (kv.Key.Length < 26) continue;
      string luid = kv.Key.Substring(0, 26); // luid_0x…_0x…
      double cur;
      if (!perAdapter.TryGetValue(luid, out cur) || kv.Value > cur) perAdapter[luid] = Math.Min(100, kv.Value);
    }
    return perAdapter;
  }

  static Dictionary<string, double> VramUsedMB() {
    var r = new Dictionary<string, double>();
    var data = ReadCounter("GPU Adapter Memory", "Dedicated Usage");
    if (data == null) return r;
    foreach (InstanceData d in data.Values) {
      string inst = d.InstanceName;
      int l = inst.IndexOf("luid_");
      if (l < 0 || inst.Length < l + 26) continue;
      string luid = inst.Substring(l, 26);
      double cur;
      r.TryGetValue(luid, out cur);
      r[luid] = cur + d.Sample.RawValue / 1048576.0;
    }
    return r;
  }

  // ---- Network: byte counters of every connected interface with a gateway ----
  // All of them, not just one: the busiest one right now is picked in
  // TypeScript from the change between two readings. Picking here by total
  // bytes would choose the interface that moved the most since it came up,
  // e.g. a docked laptop's idle Wi-Fi instead of the Ethernet in use.
  static string Net() {
    var sb = new StringBuilder("[");
    bool first = true;
    NetworkInterface[] all;
    try { all = NetworkInterface.GetAllNetworkInterfaces(); } catch { return "[]"; }
    foreach (var ni in all) {
      try {
        if (ni.OperationalStatus != OperationalStatus.Up) continue;
        if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback || ni.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
        bool gw = false;
        foreach (var g in ni.GetIPProperties().GatewayAddresses)
          if (!g.Address.Equals(System.Net.IPAddress.Any) && !g.Address.Equals(System.Net.IPAddress.IPv6Any)) gw = true;
        if (!gw) continue;
        var s = ni.GetIPStatistics();
        if (!first) sb.Append(',');
        first = false;
        sb.Append("{\"id\":").Append(J(ni.Id))
          .Append(",\"rx\":").Append(s.BytesReceived)
          .Append(",\"tx\":").Append(s.BytesSent).Append('}');
      } catch { } // one odd adapter shouldn't hide the others
    }
    return sb.Append(']').ToString();
  }

  static string J(string s) { return "\"" + s.Replace("\\", "\\\\").Replace("\"", "'") + "\""; }
  static string N(double v) { return v.ToString("0.#", CultureInfo.InvariantCulture); }

  static string Read() {
    if (gpus == null) {
      gpus = ListGpus();
      // Load is measured between two samples: take a first one now so the
      // very first reading already has a GPU %.
      GpuLoad();
      System.Threading.Thread.Sleep(250);
    }
    var load = GpuLoad();
    var used = VramUsedMB();
    var sb = new StringBuilder("{\"gpus\":[");
    for (int i = 0; i < gpus.Count; i++) {
      var g = gpus[i];
      double u, m;
      bool hasU = load.TryGetValue(g.Luid, out u), hasM = used.TryGetValue(g.Luid, out m);
      if (i > 0) sb.Append(',');
      sb.Append("{\"name\":").Append(J(g.Name))
        .Append(",\"vendor\":").Append(g.Vendor)
        .Append(",\"totalMB\":").Append(N(g.TotalMB))
        .Append(",\"load\":").Append(hasU ? N(u) : "null")
        .Append(",\"usedMB\":").Append(hasM ? N(m) : "null").Append('}');
    }
    sb.Append("],\"net\":").Append(Net()).Append('}');
    return sb.ToString();
  }

  public static void Run() {
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      if (line == "QUIT") break;
      string json;
      try { json = Read(); } catch (Exception ex) { json = "{\"error\":" + J(ex.Message) + "}"; }
      Console.Out.WriteLine(json);
      Console.Out.Flush();
    }
  }
}
`;

const PS_SCRIPT = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -TypeDefinition @'
${CS_SOURCE}
'@ -Language CSharp -ReferencedAssemblies System.dll | Out-Null
  [UvPcStats]::Run()
} catch {
  [Console]::Out.WriteLine('{"error":"ps: ' + ($_.Exception.Message -replace '["\\r\\n]',' ') + '"}')
}
`;

export interface RawGpu {
  name: string;
  /** PCI vendor id: 0x10DE NVIDIA, 0x1002 AMD, 0x8086 Intel. */
  vendor: number;
  totalMB: number;
  /** Busiest engine %, null on the first reading (needs two samples). */
  load: number | null;
  usedMB: number | null;
}

/** Byte counters of one network interface since it came up. */
export interface NetCounters {
  /** NetworkInterface.Id (a GUID on Windows), stable while it stays up. */
  id: string;
  rx: number;
  tx: number;
}

interface RawPc {
  gpus?: RawGpu[];
  net?: NetCounters[];
  error?: string;
}

const NVIDIA = 0x10de;
const SLOW_MS = 15_000;
/** A reading this fresh is used again. Speed and GPU load are the change since
 *  the last one, and over a few milliseconds that is only noise. */
const FRESH_MS = 800;
/** How long the first network speed is measured, when there is no earlier
 *  reading to compare with. */
const FIRST_NET_MS = 1000;
/** A reading older than this is not shown any more. */
const OLD_MS = 30_000;

/** "AMD Ryzen 7 9800X3D 8-Core Processor" → "Ryzen 7 9800X3D",
 *  "13th Gen Intel(R) Core(TM) i7-13700K" → "i7-13700K". */
export function shortCpuName(raw: string): string {
  const s = raw
    .replace(/\((R|TM)\)/gi, ' ')
    .replace(/@.*$/, '')
    .replace(/\b(with|w\/)\s*Radeon.*$/i, '')
    .replace(/\b\d+-Core\b/gi, '')
    .replace(/\b(Processor|CPU)\b/gi, '')
    .replace(/\b\d+(st|nd|rd|th) Gen\b/i, '')
    .replace(/^\s*(AMD|Intel)\b/i, '')
    .replace(/\bCore\s+(?=i\d|Ultra)/i, '');
  return s.replace(/\s+/g, ' ').trim() || raw.trim();
}

/** "NVIDIA GeForce RTX 5060 Ti" → "RTX 5060 Ti", "AMD Radeon RX 7800 XT" →
 *  "RX 7800 XT", "Intel(R) UHD Graphics 620" → "UHD 620". */
export function shortGpuName(raw: string): string {
  const s = raw
    .replace(/\((R|TM)\)/gi, ' ')
    .replace(/^\s*NVIDIA\s+(GeForce\s+)?/i, '')
    .replace(/^\s*(AMD|Intel)\s+/i, '')
    .replace(/\bRadeon\s+(?=RX\b|R\d|HD\b)/i, '')
    .replace(/\s+Graphics\b/i, '')
    .replace(/\s+GPU\b/i, '');
  return s.replace(/\s+/g, ' ').trim() || raw.trim();
}

/** The GPU to report: one Windows shows activity for (DXGI can list a card
 *  twice), and of those the one with the most dedicated VRAM, so a laptop's
 *  graphics card wins over its integrated chip. */
export function pickGpu(gpus: RawGpu[]): RawGpu | null {
  const active = gpus.filter((g) => g.load != null || g.usedMB != null);
  const pool = active.length ? active : gpus;
  let best: RawGpu | null = null;
  for (const g of pool) if (!best || g.totalMB > best.totalMB) best = g;
  return best;
}

/** Download / upload in Mbps between two readings, from the interface that
 *  moved the most bytes in between (the one in use now). Interfaces missing
 *  from the earlier reading are skipped, so switching networks can't show a
 *  spike of everything the new one moved since it came up. Null when no
 *  interface gives a sane answer (counter reset, impossible speed). */
export function netRates(
  prev: NetCounters[],
  cur: NetCounters[],
  sec: number,
): { down: number; up: number } | null {
  if (!(sec > 0)) return null;
  const before = new Map(prev.map((n) => [n.id, n]));
  let best: { down: number; up: number } | null = null;
  let bestBytes = -1;
  for (const n of cur) {
    const p = before.get(n.id);
    if (!p) continue;
    const dRx = n.rx - p.rx;
    const dTx = n.tx - p.tx;
    if (dRx < 0 || dTx < 0) continue;
    const down = (dRx * 8) / 1e6 / sec;
    const up = (dTx * 8) / 1e6 / sec;
    if (down > 100_000 || up > 100_000) continue;
    if (dRx + dTx > bestBytes) {
      bestBytes = dRx + dTx;
      best = { down: +down.toFixed(1), up: +up.toFixed(1) };
    }
  }
  return best;
}

function cpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

const gb = (bytes: number) => +(bytes / 1024 ** 3).toFixed(1);
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class StatsCollector {
  private readonly helper = new PsJsonHelper('pcStats', PS_SCRIPT);
  private inFlight: Promise<void> | null = null;
  private last: RawPc | null = null;
  private lastReadAt = 0;
  private prevCpu = cpuTimes();
  private prevNet: { list: NetCounters[]; at: number } | null = null;
  private net: { down: number; up: number } | null = null;
  /** Last GPU load, held through a reading that has none. */
  private lastLoad: { value: number; at: number } | null = null;
  private gpuTemp: { value: number | null; at: number } = { value: null, at: 0 };
  private cpuTemp: { value: number | null; at: number; supported: boolean } = {
    value: null,
    at: 0,
    supported: true,
  };
  private nvidiaSmi = true;
  private readonly cpuName = shortCpuName(os.cpus()[0]?.model ?? '');
  private lastCollectAt = 0;
  private idleTimer: NodeJS.Timeout | null = null;
  /** The first reading is in after all, later than collect() waits: the
   *  chatbox can be updated now. */
  onLate: () => void = () => {};

  /** `net`: a line shows the network speed. */
  async collect(want: { net?: boolean } = {}): Promise<SystemStats> {
    this.stayAwake();

    // After a gap, measure CPU load over this reading instead of averaging
    // over the whole gap.
    const stale = Date.now() - this.lastCollectAt > 10_000;
    this.lastCollectAt = Date.now();
    if (stale) this.prevCpu = cpuTimes();

    // GPU + network: refresh in the background and use the newest reading.
    // Only a helper that is starting up is waited for, and never for long,
    // so a slow helper can't hold up the chatbox.
    const pending = this.refresh();
    await Promise.all([
      Promise.race([pending, wait(this.last && !stale ? 500 : 2500)]),
      stale ? wait(300) : null,
    ]);
    // The helper stopped answering: old numbers would stand still forever.
    if (this.last && Date.now() - this.lastReadAt > OLD_MS) this.forget();
    if (!this.last) void pending.then(() => this.last && this.onLate());
    if (want.net) await this.firstNet();

    const now = cpuTimes();
    const dTotal = now.total - this.prevCpu.total;
    const dIdle = now.idle - this.prevCpu.idle;
    this.prevCpu = now;
    const stats: SystemStats = {
      cpuLoad: dTotal > 0 ? Math.max(0, Math.min(100, Math.round(100 * (1 - dIdle / dTotal)))) : 0,
      ramUsed: gb(os.totalmem() - os.freemem()),
      ramTotal: gb(os.totalmem()),
    };
    if (this.cpuName) stats.cpuName = this.cpuName;

    const gpu = pickGpu(this.last?.gpus ?? []);
    if (gpu) {
      stats.gpuName = shortGpuName(gpu.name);
      if (gpu.load != null) this.lastLoad = { value: gpu.load, at: Date.now() };
      // Windows gives the card a new id after a driver update, and a running
      // helper only knows the old one: a new helper finds it.
      const blind = gpu.load == null && gpu.usedMB == null;
      if (blind && this.lastLoad && Date.now() - this.lastLoad.at > OLD_MS) {
        this.lastLoad = null;
        this.helper.dispose();
      }
      const load =
        gpu.load ??
        (this.lastLoad && Date.now() - this.lastLoad.at < 10_000 ? this.lastLoad.value : null);
      if (load != null) stats.gpuLoad = Math.round(load);
      // Cards come in whole sizes; Windows reports a bit less (15.7 for a
      // 16 GB card), so round to what the box says.
      const totalGB = gpu.totalMB / 1024;
      if (gpu.totalMB > 0)
        stats.vramTotal = totalGB >= 2 ? Math.round(totalGB) : +totalGB.toFixed(1);
      if (gpu.usedMB != null && gpu.totalMB > 0) stats.vramUsed = +(gpu.usedMB / 1024).toFixed(1);
      const t = await this.readGpuTemp(gpu.vendor === NVIDIA);
      if (t != null) stats.gpuTemp = t;
    }

    const ct = await this.readCpuTemp();
    if (ct != null) stats.cpuTemp = ct;

    if (this.net) {
      stats.netDownMbps = this.net.down;
      stats.netUpMbps = this.net.up;
    }
    return stats;
  }

  /** The speed right now, for the Network page. Null when it can't be read. */
  async netNow(): Promise<{ online: boolean; down: number; up: number } | null> {
    this.stayAwake();
    await this.refresh();
    await this.firstNet();
    if (!this.last) return null;
    if (!this.prevNet) return { online: false, down: 0, up: 0 };
    return this.net && { online: true, ...this.net };
  }

  /** Nobody asked for a minute (lines off, live updates stopped, or updates
   *  further apart than that): let the helper process go. It starts again on
   *  the next reading. */
  private stayAwake(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.dispose(), 60_000);
    this.idleTimer.unref?.();
  }

  /** The helper has just started, so there is one reading and no speed yet:
   *  take a second one. */
  private async firstNet(): Promise<void> {
    if (this.net || !this.prevNet) return;
    await wait(FIRST_NET_MS);
    await Promise.race([this.refresh(), wait(500)]);
  }

  /** Stop the helper process (idle for a minute / app quit). */
  dispose(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.helper.dispose();
    this.forget();
  }

  private forget(): void {
    this.last = null;
    this.prevNet = null;
    this.net = null;
  }

  private refresh(): Promise<void> {
    if (process.platform !== 'win32') return Promise.resolve();
    if (this.inFlight) return this.inFlight;
    if (this.last && Date.now() - this.lastReadAt < FRESH_MS) return Promise.resolve();
    const p = this.helper
      .request('READ', 8000)
      .then((line) => {
        if (!line) {
          log.warn('[stats] helper gave no reading:', this.helper.lastFailure);
          return;
        }
        let raw: RawPc;
        try {
          raw = JSON.parse(line) as RawPc;
        } catch {
          return;
        }
        if (raw.error) {
          log.warn('[stats] helper error:', raw.error);
          return;
        }
        this.last = raw;
        this.lastReadAt = Date.now();
        this.updateNet(Array.isArray(raw.net) ? raw.net : []);
      })
      .finally(() => {
        if (this.inFlight === p) this.inFlight = null;
      });
    this.inFlight = p;
    return p;
  }

  private updateNet(list: NetCounters[]): void {
    // No connected interface: the connection dropped. Clear the speed rather
    // than showing the last one forever.
    if (list.length === 0) {
      this.prevNet = null;
      this.net = null;
      return;
    }
    const at = Date.now();
    const prev = this.prevNet;
    this.prevNet = { list, at };
    if (!prev) return;
    // A reading with nothing sane (counter reset, only new interfaces) keeps
    // the last speed for this one interval.
    const rates = netRates(prev.list, list, (at - prev.at) / 1000);
    if (rates) this.net = rates;
  }

  /** NVIDIA's own tool, at most every 15 s (temperature changes slowly). */
  private async readGpuTemp(isNvidia: boolean): Promise<number | null> {
    if (!isNvidia || !this.nvidiaSmi) return null;
    if (Date.now() - this.gpuTemp.at < SLOW_MS) return this.gpuTemp.value;
    this.gpuTemp.at = Date.now();
    this.gpuTemp.value = await new Promise<number | null>((resolve) => {
      execFile(
        'nvidia-smi',
        ['--query-gpu=temperature.gpu', '--format=csv,noheader,nounits'],
        { windowsHide: true, timeout: 4000 },
        (err, stdout) => {
          if (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') this.nvidiaSmi = false;
            resolve(null);
            return;
          }
          const v = parseInt(String(stdout).trim().split(/\r?\n/)[0] ?? '', 10);
          resolve(Number.isFinite(v) && v > 0 ? v : null);
        },
      );
    });
    return this.gpuTemp.value;
  }

  /** Windows only gives CPU temperature to apps run as admin, and often not
   *  even then; after the first empty answer we stop asking. */
  private async readCpuTemp(): Promise<number | null> {
    const c = this.cpuTemp;
    if (!c.supported) return null;
    if (Date.now() - c.at < SLOW_MS) return c.value;
    c.at = Date.now();
    const t = await si.cpuTemperature().catch(() => null);
    const v = t && typeof t.main === 'number' && t.main > 0 ? Math.round(t.main) : null;
    if (v == null) c.supported = false;
    c.value = v;
    return v;
  }
}
