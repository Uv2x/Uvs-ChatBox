// Announces a service on this PC with multicast DNS (also called Bonjour), so
// VRChat can find it. Only what that takes: it answers questions about our own
// services and says hello and goodbye. Nothing leaves the PC (see TTL below).

import dgram from 'dgram';
import os from 'os';
import log from 'electron-log';

const GROUP = '224.0.0.251';
const PORT = 5353;
const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33, ANY: 255 } as const;
/** How long others may remember an answer, in seconds. */
const REMEMBER_SEC = 120;

export interface MdnsService {
  /** What the user sees, e.g. "Uvs-Chat-Box-3F2A". */
  name: string;
  /** e.g. "_oscjson._tcp.local" */
  type: string;
  port: number;
}

export interface MdnsQuestion {
  name: string;
  type: number;
}

// ---- packets ----------------------------------------------------------------

/** A name as DNS writes it: each part with its length before it. */
function nameBytes(parts: string[]): Buffer {
  return Buffer.concat([
    ...parts.map((p) => {
      const b = Buffer.from(p, 'utf8').subarray(0, 63);
      return Buffer.concat([Buffer.from([b.length]), b]);
    }),
    Buffer.from([0]),
  ]);
}

/** `own`: only we have this record, so it replaces what others remember. */
function record(parts: string[], type: number, ttl: number, data: Buffer, own: boolean): Buffer {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(own ? 0x8001 : 1, 2);
  head.writeUInt32BE(ttl, 4);
  head.writeUInt16BE(data.length, 8);
  return Buffer.concat([nameBytes(parts), head, data]);
}

/** The announcement of one service. VRChat reads the list entry (PTR) and,
 *  from the same packet, the port (SRV) and the address (A). `ttl` 0 = gone. */
export function announcement(s: MdnsService, ttl = REMEMBER_SEC, id = 0): Buffer {
  const type = s.type.split('.');
  const instance = [s.name, ...type];
  const host = [s.name, 'local'];
  const srv = Buffer.alloc(6);
  srv.writeUInt16BE(s.port, 4);
  const head = Buffer.alloc(12);
  head.writeUInt16BE(id, 0);
  head.writeUInt16BE(0x8400, 2); // an answer, from the one who knows
  head.writeUInt16BE(1, 6);
  head.writeUInt16BE(3, 10);
  return Buffer.concat([
    head,
    record(type, TYPE.PTR, ttl, nameBytes(instance), false),
    record(instance, TYPE.SRV, ttl, Buffer.concat([srv, nameBytes(host)]), true),
    record(instance, TYPE.TXT, ttl, Buffer.from([0]), true),
    record(host, TYPE.A, ttl, Buffer.from([127, 0, 0, 1]), true),
  ]);
}

function readName(b: Buffer, at: number): { name: string; next: number } | null {
  const parts: string[] = [];
  let next = -1;
  // A name can point to another place in the packet. Damaged ones go in circles.
  for (let hops = 0; hops < 64; hops++) {
    const len = b[at];
    if (len === undefined) return null;
    if (len === 0) return { name: parts.join('.'), next: next < 0 ? at + 1 : next };
    if ((len & 0xc0) === 0xc0) {
      const low = b[at + 1];
      if (low === undefined) return null;
      if (next < 0) next = at + 2;
      at = ((len & 0x3f) << 8) | low;
      continue;
    }
    if (len > 63 || at + 1 + len > b.length) return null;
    parts.push(b.toString('utf8', at + 1, at + 1 + len));
    at += 1 + len;
  }
  return null;
}

/** What a packet asks. Nothing for answers and for packets that make no sense. */
export function questionsIn(b: Buffer): MdnsQuestion[] {
  if (b.length < 12 || (b.readUInt16BE(2) & 0xf800) !== 0) return [];
  const out: MdnsQuestion[] = [];
  let at = 12;
  for (let left = Math.min(b.readUInt16BE(4), 50); left > 0; left--) {
    const n = readName(b, at);
    if (!n || n.next + 4 > b.length) break;
    out.push({ name: n.name, type: b.readUInt16BE(n.next) });
    at = n.next + 4;
  }
  return out;
}

/** Is this question about the service? Names don't care about capitals. */
export function asksFor(q: MdnsQuestion, s: MdnsService): boolean {
  const name = q.name.toLowerCase();
  const is = (...types: number[]) => q.type === TYPE.ANY || types.includes(q.type);
  if (name === s.type.toLowerCase()) return is(TYPE.PTR);
  if (name === `${s.name}.${s.type}`.toLowerCase()) return is(TYPE.SRV, TYPE.TXT);
  return name === `${s.name}.local`.toLowerCase() && is(TYPE.A);
}

// ---- on the network -----------------------------------------------------------

const addresses = (): string[] =>
  Object.values(os.networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((i) => i.family === 'IPv4')
    .map((i) => i.address)
    .sort();

export class MdnsAnnouncer {
  private ears: dgram.Socket | null = null;
  /** One for each network of this PC: VRChat listens on all of them. */
  private mouths: dgram.Socket[] = [];
  private all: dgram.Socket[] = [];
  private onNetworks = '';
  private timers = new Set<NodeJS.Timeout>();
  private watch: NodeJS.Timeout | null = null;
  private asked = new Set<MdnsService>();

  constructor(private services: MdnsService[]) {}

  start(): void {
    this.open();
    // Wi-Fi that came back or a VPN that started: go on there too.
    this.watch = setInterval(() => {
      if (addresses().join() !== this.onNetworks) this.open();
    }, 15_000);
  }

  /** Say goodbye and stop. */
  stop(): void {
    if (this.watch) clearInterval(this.watch);
    this.watch = null;
    for (const s of this.services) this.say(s, 0);
    this.close();
  }

  private later(ms: number, what: () => void): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      what();
    }, ms);
    this.timers.add(t);
  }

  private open(): void {
    this.close();
    const list = addresses();
    this.onNetworks = list.join();
    const ears = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.ears = ears;
    this.all.push(ears);
    ears.on('error', (e) => log.warn('[mdns] cannot listen:', e.message));
    ears.on('message', (b, from) => this.hear(b, from));
    ears.bind(PORT, '0.0.0.0', () => {
      for (const a of list) {
        try {
          ears.addMembership(GROUP, a);
        } catch {
          /* this network can't do multicast */
        }
      }
    });
    for (const a of list) {
      const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      s.on('error', (e) => log.warn('[mdns] cannot announce on a network:', e.message));
      this.all.push(s);
      s.bind(PORT, a, () => {
        if (!this.all.includes(s)) return; // closed again already
        try {
          s.setMulticastInterface(a);
          s.setMulticastLoopback(true);
          // 0 = not past this PC. Our address is 127.0.0.1, so it is of no use
          // to other devices, and they needn't know what runs here.
          s.setMulticastTTL(0);
          this.mouths.push(s);
        } catch {
          /* no multicast here: closed with the others */
        }
      });
    }
    // Said twice, as a packet can get lost.
    for (const ms of [300, 1500]) {
      this.later(ms, () => this.services.forEach((s) => this.say(s)));
    }
  }

  private close(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.asked.clear();
    // Closing waits for what is still being sent.
    const sockets = this.all;
    this.all = [];
    this.ears = null;
    this.mouths = [];
    setImmediate(() => {
      for (const s of sockets) {
        try {
          s.close();
        } catch {
          /* closed already */
        }
      }
    });
  }

  private say(s: MdnsService, ttl?: number): void {
    const packet = announcement(s, ttl);
    for (const m of this.mouths) {
      m.send(packet, PORT, GROUP, () => {
        /* a network that just went away */
      });
    }
  }

  private hear(b: Buffer, from: dgram.RemoteInfo): void {
    const questions = questionsIn(b);
    for (const s of this.services) {
      if (!questions.some((q) => asksFor(q, s))) continue;
      if (from.port !== PORT) {
        // A simple asker that waits for the answer on its own port.
        this.ears?.send(announcement(s, 10, b.readUInt16BE(0)), from.port, from.address, () => {});
        continue;
      }
      // The same question comes in once for each network: answer it once.
      if (this.asked.has(s)) continue;
      this.asked.add(s);
      this.later(40, () => {
        this.asked.delete(s);
        this.say(s);
      });
    }
  }
}
