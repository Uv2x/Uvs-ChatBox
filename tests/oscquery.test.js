// OSCQuery: what we announce, the page VRChat reads, and our own port next to
// the shared one. Nothing here goes past this PC or uses VRChat's ports.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const dgram = require('dgram');

const dist = (...p) => require(path.join(__dirname, '..', 'dist', ...p));
const { announcement, questionsIn, asksFor } = dist('main', 'mdns.js');
const { oscQueryPage } = dist('main', 'oscQuery.js');
const { OscManager } = dist('main', 'osc.js');

const SERVICE = { name: 'Uvs-Chat-Box-3F2A', type: '_oscjson._tcp.local', port: 51234 };

/** Reads a packet the way the standard says, without using our own code. */
function read(b) {
  let at = 12;
  const name = () => {
    const parts = [];
    while (b[at]) {
      parts.push(b.toString('utf8', at + 1, at + 1 + b[at]));
      at += 1 + b[at];
    }
    at++;
    return parts.join('.');
  };
  const records = (n) =>
    Array.from({ length: n }, () => {
      const r = { name: name(), type: b.readUInt16BE(at), ttl: b.readUInt32BE(at + 4) };
      const len = b.readUInt16BE(at + 8);
      at += 10;
      const end = at + len;
      if (r.type === 12) r.to = name();
      if (r.type === 33) {
        r.port = b.readUInt16BE(at + 4);
        at += 6;
        r.to = name();
      }
      if (r.type === 1) r.address = [...b.subarray(at, end)].join('.');
      at = end;
      return r;
    });
  const answers = records(b.readUInt16BE(6));
  const more = records(b.readUInt16BE(10));
  assert.equal(at, b.length, 'nothing left over');
  return { flags: b.readUInt16BE(2), answers, more };
}

const ask = (name, type) =>
  Buffer.concat([
    Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
    ...name.split('.').map((p) => Buffer.from([p.length, ...Buffer.from(p)])),
    Buffer.from([0, 0, type, 0, 1]),
  ]);

test('the announcement has all VRChat needs in one packet', () => {
  const { flags, answers, more } = read(announcement(SERVICE));
  assert.equal(flags, 0x8400);
  assert.deepEqual(
    answers.map((r) => [r.name, r.type, r.to]),
    [[SERVICE.type, 12, `${SERVICE.name}.${SERVICE.type}`]],
  );
  const srv = more.find((r) => r.type === 33);
  assert.equal(srv.name, `${SERVICE.name}.${SERVICE.type}`);
  assert.equal(srv.port, 51234);
  const a = more.find((r) => r.type === 1);
  assert.equal(a.address, '127.0.0.1');
  assert.equal(a.name, srv.to);
  assert.ok(srv.ttl > 0);
  // Goodbye: the same, with nothing left to remember.
  const bye = read(announcement(SERVICE, 0));
  assert.ok([...bye.answers, ...bye.more].every((r) => r.ttl === 0));
});

test('questions are understood, answers and damaged packets are ignored', () => {
  const [q] = questionsIn(ask('_oscjson._tcp.local', 12));
  assert.deepEqual(q, { name: '_oscjson._tcp.local', type: 12 });
  assert.ok(asksFor(q, SERVICE));
  assert.ok(asksFor({ name: '_OSCJSON._tcp.local', type: 255 }, SERVICE));
  assert.ok(asksFor({ name: `${SERVICE.name}.${SERVICE.type}`, type: 33 }, SERVICE));
  assert.ok(asksFor({ name: `${SERVICE.name}.local`, type: 1 }, SERVICE));
  assert.ok(!asksFor({ name: '_osc._udp.local', type: 12 }, SERVICE));
  assert.ok(!asksFor({ name: '_oscjson._tcp.local', type: 1 }, SERVICE));

  assert.deepEqual(questionsIn(announcement(SERVICE)), []);
  const whole = ask('_oscjson._tcp.local', 12);
  for (let n = 0; n < whole.length; n++) assert.deepEqual(questionsIn(whole.subarray(0, n)), []);
  // A name that points to itself, and one that points outside.
  const head = [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
  assert.deepEqual(questionsIn(Buffer.from([...head, 0xc0, 12, 0, 12, 0, 1])), []);
  assert.deepEqual(questionsIn(Buffer.from([...head, 0xff, 0xff, 0, 12, 0, 1])), []);
  // A second name that points back into the first one, as other programs do.
  const two = Buffer.concat([
    whole,
    Buffer.from([4, ...Buffer.from('_osc'), 0xc0, 21, 0, 12, 0, 1]),
  ]);
  two[5] = 2;
  assert.equal(questionsIn(two)[1].name, '_osc._tcp.local');
});

test('the page says what we want to hear, and where', () => {
  const page = (url) => oscQueryPage(url, 'Me', 5000);
  for (const url of ['/?HOST_INFO', '/?HOST_INFO=', '?HOST_INFO', '/avatar?HOST_INFO']) {
    const i = page(url);
    assert.deepEqual(
      [i.NAME, i.OSC_IP, i.OSC_PORT, i.OSC_TRANSPORT],
      ['Me', '127.0.0.1', 5000, 'UDP'],
    );
  }
  assert.equal(page('/').CONTENTS.avatar.FULL_PATH, '/avatar');
  assert.equal(page('/avatar').FULL_PATH, '/avatar');
  assert.equal(page('/avatar/').FULL_PATH, '/avatar');
  assert.equal(page('/avatar/change').TYPE, 's');
  for (const url of ['/nope', '/constructor', '/__proto__', '/../x']) assert.equal(page(url), null);
});

/** An OSC message with one true or false. */
const osc = (address, on) => {
  const text = (s) => {
    const b = Buffer.from(`${s}\0`);
    return Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
  };
  return Buffer.concat([text(address), text(on ? ',T' : ',F')]);
};
const MUTE = '/avatar/parameters/MuteSelf';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((r) => {
    const s = dgram.createSocket('udp4');
    s.bind(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => r(port));
    });
  });

test('our own port works while another app has the shared one, and copies count once', async (t) => {
  const shared = await freePort();
  // The other app: closer to VRChat's address than we are, so it gets it all.
  const other = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  await new Promise((r) => other.bind(shared, '127.0.0.1', r));
  const m = new OscManager();
  const vrc = dgram.createSocket('udp4');
  let otherOpen = true;
  t.after(() => {
    m.close();
    vrc.close();
    if (otherOpen) other.close();
  });
  m.configure({ ip: '127.0.0.1', port: await freePort(), listenPort: shared });
  const own = await m.openOwnPort();
  assert.notEqual(own, shared);
  await wait(50);
  const send = (port, on) => vrc.send(osc(MUTE, on), port, '127.0.0.1');

  send(shared, true);
  await wait(80);
  assert.equal(m.health().totalRecv, 0); // the problem
  send(own, true);
  await wait(80);
  assert.equal(m.getAudioStatus().muted, true); // the fix
  assert.equal(m.health().totalRecv, 1);
  assert.equal(m.health().ownWorks, true);

  // The other app closes: VRChat now reaches us twice.
  otherOpen = false;
  await new Promise((r) => other.close(r));
  send(own, false);
  await wait(30);
  send(shared, false);
  await wait(80);
  assert.equal(m.health().totalRecv, 2);

  // Our own port goes quiet for good: the shared one is used again.
  send(shared, true);
  await wait(3100);
  send(shared, true);
  await wait(80);
  assert.equal(m.getAudioStatus().muted, true);
  assert.equal(m.health().ownWorks, false);

  // Rubbish on the port doesn't break it.
  vrc.send(Buffer.from('hello'), own, '127.0.0.1');
  await wait(50);
  send(own, false);
  await wait(80);
  assert.equal(m.getAudioStatus().muted, false);
  m.closeOwnPort();
  assert.equal(m.health().ownPort, 0);
});
