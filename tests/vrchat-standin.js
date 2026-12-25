// A small stand-in for VRChat's login check, friends list and live messages, on
// this PC. redirect() makes the login code talk to it instead of VRChat.
const http = require('http');
const crypto = require('crypto');

const COOKIE = 'auth=authcookie_test-1';

async function standIn(port = 0) {
  const v = {
    /** The second step (a code by mail or app) is still to come. */
    halfway: false,
    dead: false,
    worlds: { wrld_club: 'Club' },
    calls: [],
    agents: new Set(),
    friends: { usr_ann: 'Ann', usr_bea: 'Bea', usr_cid: 'Cid' },
    online: ['usr_ann'],
    sockets: new Set(),
    /** A live message, wrapped the way VRChat does it. */
    say(type, content) {
      const data = Buffer.from(JSON.stringify({ type, content: JSON.stringify(content) }));
      const head =
        data.length < 126
          ? Buffer.from([0x81, data.length])
          : Buffer.from([0x81, 126, data.length >> 8, data.length & 255]);
      for (const s of v.sockets) s.write(Buffer.concat([head, data]));
    },
    drop() {
      for (const s of v.sockets) s.destroy();
    },
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname.replace('/api/1', '');
    v.calls.push(`${req.method} ${path}`);
    v.agents.add(req.headers['user-agent']);
    const send = (status, json, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(json));
    };
    req.resume();
    req.on('end', () => {
      if (v.dead || req.headers.cookie !== COOKIE) return send(401, { error: {} });
      if (path === '/logout') return send(200, {});
      if (path === '/auth/user') {
        if (v.halfway) return send(200, { requiresTwoFactorAuth: ['totp'] });
        return send(200, {
          id: 'usr_me',
          displayName: 'Me',
          friends: Object.keys(v.friends),
          onlineFriends: v.online,
        });
      }
      if (path === '/auth/user/friends') {
        const off = url.searchParams.get('offline') === 'true';
        const list = Object.entries(v.friends).filter(([id]) => v.online.includes(id) !== off);
        return send(
          200,
          list.map(([id, displayName]) => ({ id, displayName })),
        );
      }
      const world = v.worlds[path.replace('/worlds/', '')];
      if (world) return send(200, { name: world });
      return send(404, {});
    });
  });
  server.on('upgrade', (req, socket) => {
    v.agents.add(req.headers['user-agent']);
    if (v.dead || new URL(req.url, 'http://x').searchParams.get('auth') !== 'authcookie_test-1')
      return socket.destroy();
    const accept = crypto
      .createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    v.sockets.add(socket);
    socket.on('error', () => {});
    // A goodbye is answered by hanging up.
    socket.on('data', (d) => d[0] === 0x88 && socket.end());
    socket.on('close', () => v.sockets.delete(socket));
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  v.port = server.address().port;
  v.close = () => {
    v.drop();
    server.close();
    server.closeAllConnections();
  };
  return v;
}

/** Everything meant for VRChat goes to the stand-in; the rest is refused. */
function redirect(port) {
  const { fetch, WebSocket } = globalThis;
  globalThis.fetch = (url, opts) => {
    const u = String(url);
    if (!u.startsWith('https://api.vrchat.cloud/')) throw new Error(`not allowed: ${u}`);
    return fetch(u.replace('https://api.vrchat.cloud', `http://127.0.0.1:${port}`), opts);
  };
  globalThis.WebSocket = class extends WebSocket {
    constructor(url, opts) {
      if (!url.startsWith('wss://pipeline.vrchat.cloud/')) throw new Error('not allowed');
      super(url.replace('wss://pipeline.vrchat.cloud', `ws://127.0.0.1:${port}`), opts);
    }
  };
  return () => Object.assign(globalThis, { fetch, WebSocket });
}

module.exports = { standIn, redirect, COOKIE };
