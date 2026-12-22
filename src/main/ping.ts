// Ping for the chatbox's 📶 line.
//
// VRChat doesn't expose its own ping (not over OSC, not in its log), so we
// time a TCP handshake instead: SYN → SYN-ACK is one round trip. It needs no
// admin rights or raw ICMP socket, works where ICMP is blocked, and reads the
// same on every Windows language (unlike parsing ping.exe output). No data is
// sent: the socket is closed the moment it connects.
//
// "region" mode times a server in the region of the instance you're in
// (VRChat's instance id carries ~region(us|use|eu|jp)), which lands close to
// the ping VRChat itself shows. Measured from the Gulf: VRChat's US West
// master server answered ICMP in 264 ms, AWS us-west-1 in 237 ms, while
// 1.1.1.1 (the "internet" mode) answers in ~35 ms from a nearby edge.

import net from 'net';

export type PingMode = 'region' | 'internet' | 'custom';

export interface PingConfig {
  mode: PingMode;
  /** host or host:port, used by "custom" mode. */
  host: string;
}

export const PING_DEFAULT: PingConfig = { mode: 'region', host: '' };

export interface PingTarget {
  host: string;
  port: number;
  /** What {region} shows: "US West", "Internet", or the custom host. */
  label: string;
}

export interface PingReading {
  /** Median round trip in ms, or null when the target isn't answering. */
  ms: number | null;
  label: string;
}

/** VRChat instance region → a well-connected server in the same area.
 *  VRChat runs its game servers in Photon's San José (us), Washington
 *  (use), Amsterdam (eu) and Tokyo (jp) regions; these AWS API endpoints
 *  sit in or next to each and always accept a connection on 443. */
const REGIONS: Record<string, PingTarget> = {
  us: { host: 'ec2.us-west-1.amazonaws.com', port: 443, label: 'US West' },
  use: { host: 'ec2.us-east-1.amazonaws.com', port: 443, label: 'US East' },
  eu: { host: 'ec2.eu-central-1.amazonaws.com', port: 443, label: 'Europe' },
  jp: { host: 'ec2.ap-northeast-1.amazonaws.com', port: 443, label: 'Japan' },
};

const INTERNET: PingTarget = { host: '1.1.1.1', port: 443, label: 'Internet' };

/** Parse "host", "host:port" or "[v6]:port". Bare IPv6 keeps port 443. */
export function parseHost(raw: string): { host: string; port: number } | null {
  const s = raw.trim();
  if (!s) return null;
  const v6 = s.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (v6) return { host: v6[1] ?? '', port: v6[2] ? Number(v6[2]) : 443 };
  const parts = s.split(':');
  if (parts.length === 2) {
    const port = Number(parts[1]);
    if (!parts[0] || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { host: parts[0], port };
  }
  return { host: s, port: 443 };
}

/** Which server to time, given the settings and the instance region from
 *  VRChat's log ('' when not in a world). Region mode falls back to the
 *  internet target until the region is known. */
export function pingTarget(cfg: PingConfig | undefined, region: string): PingTarget | null {
  const c = cfg ?? PING_DEFAULT;
  if (c.mode === 'internet') return INTERNET;
  if (c.mode === 'custom') {
    const p = parseHost(c.host);
    return p ? { ...p, label: p.host } : null;
  }
  return REGIONS[region.toLowerCase()] ?? INTERNET;
}

/** One TCP handshake, in ms; null on error or timeout. The clock starts
 *  after the DNS lookup so a slow resolver isn't counted as ping. */
export function handshake(
  t: { host: string; port: number },
  timeoutMs = 3000,
): Promise<number | null> {
  return new Promise((resolve) => {
    let t0 = process.hrtime.bigint();
    let done = false;
    const sock = net.connect({ host: t.host, port: t.port });
    const finish = (v: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.destroy();
      resolve(v);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    sock.once('lookup', () => {
      t0 = process.hrtime.bigint();
    });
    sock.once('connect', () => finish(Number(process.hrtime.bigint() - t0) / 1e6));
    sock.once('error', () => finish(null));
  });
}

/** Never measure more often than this, however often the line is drawn. */
const GAP_MS = 4000;
/** Median of the last few samples, so one slow handshake doesn't jump the line. */
const KEEP = 3;
/** Samples older than this say nothing about the ping now. With updates that
 *  far apart, each one waits for a fresh handshake. */
const STALE_MS = 30_000;

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  const v = s.length % 2 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
  return Math.round(v);
}

/** Keeps a smoothed reading for the current target. `read` never blocks
 *  longer than one handshake, and only the first reading for a new target (or
 *  after a long gap) waits; after that it returns the cached value and refreshes behind. */
export class PingMonitor {
  private key = '';
  private samples: number[] = [];
  private misses = 0;
  private lastStart = 0;
  private inFlight: Promise<void> | null = null;

  constructor(private readonly measure = handshake) {}

  async read(target: PingTarget | null): Promise<PingReading | null> {
    if (!target) return null;
    const key = `${target.host}:${target.port}`;
    if (key !== this.key) {
      // New target (joined another region, changed the setting): start over.
      this.key = key;
      this.samples = [];
      this.misses = 0;
      this.lastStart = 0;
      this.inFlight = null;
    }
    if (!this.inFlight && Date.now() - this.lastStart >= STALE_MS) {
      this.samples = [];
      this.misses = 0;
    }
    if (!this.inFlight && Date.now() - this.lastStart >= GAP_MS) {
      this.lastStart = Date.now();
      const p = this.sample(target, key);
      this.inFlight = p;
      void p.finally(() => {
        if (this.inFlight === p) this.inFlight = null;
      });
    }
    // First reading for this target: wait for it rather than show "--".
    if (this.samples.length === 0 && this.misses === 0 && this.inFlight) await this.inFlight;
    return { ms: median(this.samples), label: target.label };
  }

  private async sample(t: PingTarget, key: string): Promise<void> {
    const ms = await this.measure(t);
    if (key !== this.key) return; // target changed while we waited
    if (ms == null) {
      // Two misses in a row: the target is down, stop showing a stale number.
      this.misses++;
      if (this.misses >= 2) this.samples = [];
      return;
    }
    this.misses = 0;
    this.samples = [...this.samples, ms].slice(-KEEP);
  }
}
