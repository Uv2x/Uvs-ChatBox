// OSCQuery: how VRChat finds apps by itself and sends to all of them, each on
// its own port. Without it only one app can have port 9001, and the others hear
// nothing. We announce ourselves (mdns.ts); VRChat then reads from a small web
// page on this PC what we want to hear: everything under /avatar.
//
// https://github.com/vrchat-community/osc/wiki/OSCQuery

import http from 'http';
import type { AddressInfo } from 'net';
import { randomBytes } from 'crypto';
import log from 'electron-log';
import { MdnsAnnouncer } from './mdns';

const CHANGE = {
  DESCRIPTION: 'The avatar was changed',
  FULL_PATH: '/avatar/change',
  ACCESS: 2,
  TYPE: 's',
};
const AVATAR = {
  DESCRIPTION: 'Avatar parameters',
  FULL_PATH: '/avatar',
  ACCESS: 0,
  CONTENTS: { change: CHANGE },
};
const ROOT = {
  DESCRIPTION: 'root node',
  FULL_PATH: '/',
  ACCESS: 0,
  CONTENTS: { avatar: AVATAR },
};
const PAGES: Record<string, object> = { '/': ROOT, '/avatar': AVATAR, '/avatar/change': CHANGE };

/** The answer to a request; null when there is no such page. */
export function oscQueryPage(url: string, name: string, oscPort: number): object | null {
  const [path = '/', query = ''] = url.split('?');
  if (/^HOST_INFO\b/i.test(query)) {
    return {
      NAME: name,
      OSC_IP: '127.0.0.1',
      OSC_PORT: oscPort,
      OSC_TRANSPORT: 'UDP',
      EXTENSIONS: { ACCESS: true, TYPE: true, VALUE: false, RANGE: false, CLIPMODE: false },
    };
  }
  return PAGES[path.replace(/(.)\/+$/, '$1') || '/'] ?? null;
}

interface Running {
  server: http.Server;
  mdns: MdnsAnnouncer;
}

export class OscQuery {
  private wanted = false;
  private running: Running | null = null;
  private busy = false;

  /** `openPort` starts listening on a free port and says which one. */
  constructor(
    private openPort: () => Promise<number>,
    private closePort: () => void,
  ) {}

  setEnabled(on: boolean): void {
    this.wanted = on;
    void this.settle();
  }

  stop(): void {
    this.wanted = false;
    this.close();
  }

  /** Starting takes a moment, and the setting can change meanwhile. */
  private async settle(): Promise<void> {
    if (this.busy) return;
    if (!this.wanted) return this.close();
    if (this.running) return;
    this.busy = true;
    try {
      this.running = await this.open();
    } catch (e) {
      log.warn('[oscquery] could not start:', (e as Error).message);
      this.closePort();
      this.wanted = false;
    } finally {
      this.busy = false;
    }
    if (!this.wanted) this.close();
  }

  private async open(): Promise<Running> {
    const oscPort = await this.openPort();
    // A new name each time: VRChat keeps the port it knows for a name.
    const name = `Uvs-Chat-Box-${randomBytes(2).toString('hex').toUpperCase()}`;
    const server = http.createServer((req, res) => {
      const page = req.method === 'GET' ? oscQueryPage(req.url ?? '/', name, oscPort) : null;
      const body = JSON.stringify(page ?? { error: 'not found' });
      res.writeHead(page ? 200 : 404, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-cache',
      });
      res.end(body);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    server.on('error', (e) => log.warn('[oscquery]', e.message));
    const mdns = new MdnsAnnouncer([
      { name, type: '_oscjson._tcp.local', port: (server.address() as AddressInfo).port },
      { name, type: '_osc._udp.local', port: oscPort },
    ]);
    mdns.start();
    log.info(`[oscquery] announced as ${name}, listening on port ${oscPort}`);
    return { server, mdns };
  }

  private close(): void {
    if (!this.running) return;
    this.running.mdns.stop();
    this.running.server.close();
    this.running.server.closeAllConnections();
    this.running = null;
    this.closePort();
  }
}
