// Ping line: which server it times, smoothing, the chatbox line, the region
// read from VRChat's log, and old settings picking up the new line.
// Runs against the compiled output (`npm test` builds first).
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist', 'main');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-ping-'));
const electron = { app: { getPath: () => userData, getVersion: () => '0.0.0-test' } };
const realLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'electron' && parent && parent.filename && parent.filename.startsWith(dist)) {
    return electron;
  }
  return realLoad.call(this, request, parent, ...rest);
};

const { pingTarget, parseHost, PingMonitor } = require(path.join(dist, 'ping.js'));
const { formatChatbox } = require(path.join(dist, 'formatter.js'));

test('ping: region mode times a server in the instance region', () => {
  const region = { mode: 'region', host: '' };
  assert.equal(pingTarget(region, 'us').label, 'US West');
  assert.equal(pingTarget(region, 'use').label, 'US East');
  assert.equal(pingTarget(region, 'EU').label, 'Europe');
  assert.equal(pingTarget(region, 'jp').label, 'Japan');
  assert.equal(pingTarget(region, 'jp').port, 443);
  // Not in a world yet, or a region we don't know: the internet target.
  assert.equal(pingTarget(region, '').label, 'Internet');
  assert.equal(pingTarget(region, 'mars').host, '1.1.1.1');
  assert.equal(pingTarget(undefined, 'eu').label, 'Europe'); // old settings: region mode
  assert.equal(pingTarget({ mode: 'internet', host: '' }, 'eu').label, 'Internet');
});

test('ping: custom server accepts host, host:port and [v6]:port', () => {
  assert.deepEqual(parseHost('example.com'), { host: 'example.com', port: 443 });
  assert.deepEqual(parseHost(' 203.0.113.7:27015 '), { host: '203.0.113.7', port: 27015 });
  assert.deepEqual(parseHost('[2001:db8::1]:80'), { host: '2001:db8::1', port: 80 });
  assert.deepEqual(parseHost('2001:db8::1'), { host: '2001:db8::1', port: 443 });
  assert.equal(parseHost(''), null);
  assert.equal(parseHost('example.com:99999'), null);
  assert.equal(parseHost(':80'), null);
  const t = pingTarget({ mode: 'custom', host: 'example.com:8443' }, 'us');
  assert.deepEqual(t, { host: 'example.com', port: 8443, label: 'example.com' });
  assert.equal(pingTarget({ mode: 'custom', host: '  ' }, 'us'), null);
});

test('ping: median of recent samples, "--" after two misses, reset on a new target', async () => {
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    const queue = [];
    const mon = new PingMonitor(async () => queue.shift() ?? null);
    const us = pingTarget({ mode: 'region', host: '' }, 'us');
    const read = async (ms) => {
      if (ms !== undefined) queue.push(ms);
      const r = await mon.read(us);
      await new Promise((res) => setImmediate(res)); // let the background sample land
      return r;
    };

    assert.deepEqual(await read(240), { ms: 240, label: 'US West' }); // first read waits
    now += 1000;
    assert.equal((await read()).ms, 240); // within 4 s: cached, no new handshake
    now += 4000;
    await read(250);
    now += 4000;
    await read(900); // one slow handshake…
    assert.equal((await mon.read(us)).ms, 250); // …doesn't move the median of 240/250/900
    now += 4000;
    await read(null);
    assert.equal((await mon.read(us)).ms, 250); // one miss keeps the last number
    now += 4000;
    await read(null);
    assert.equal((await mon.read(us)).ms, null); // two in a row: "--"

    // Joining a Europe instance starts over with that region's number.
    queue.push(130);
    const eu = await mon.read(pingTarget({ mode: 'region', host: '' }, 'eu'));
    assert.deepEqual(eu, { ms: 130, label: 'Europe' });

    assert.equal(await mon.read(null), null); // empty custom host: no line
  } finally {
    Date.now = realNow;
  }
});

function line(ping, template = '📶 {ping}ms') {
  return formatChatbox({
    settings: {
      modules: [{ id: 'ping', enabled: true, order: 0, template }],
      customText: '',
      clock24h: true,
    },
    media: null,
    stats: null,
    audio: null,
    battery: null,
    afk: null,
    tzIndex: 0,
    ping,
  });
}

test('ping: the chatbox line', () => {
  assert.equal(line({ ms: 238, label: 'US West' }), '📶 238ms');
  assert.equal(line({ ms: 238, label: 'US West' }, '📶 {ping}ms ({region})'), '📶 238ms (US West)');
  assert.equal(line({ ms: null, label: 'US West' }), '📶 --ms');
  assert.equal(line(null), ''); // no reading (line off / no custom host): nothing
});

test('ping: the VRChat log reader keeps the instance region', () => {
  const { VrchatLog } = require(path.join(dist, 'vrchatLog.js'));
  const reader = new VrchatLog(fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-log-')));
  const LOG = (msg) => `2026.12.19 20:00:00 Log        -  [Behaviour] ${msg}`;
  reader.processLine(LOG('Joining wrld_1234abcd-0000:56789~friends(usr_a)~region(eu)'));
  assert.equal(reader.getSnapshot().region, 'eu');
  reader.processLine(LOG('Joining wrld_1234abcd-0000:11111~region(JP)'));
  assert.equal(reader.getSnapshot().region, 'jp');
  // No region tag: VRChat's default, US West.
  reader.processLine(LOG('Joining wrld_1234abcd-0000:22222'));
  assert.equal(reader.getSnapshot().region, 'us');
});

test('ping: settings saved before this version get the line, switched off', async () => {
  const { SettingsStore } = require(path.join(dist, 'settings.js'));
  fs.writeFileSync(
    path.join(userData, 'settings.json'),
    JSON.stringify({
      osc: { ip: '127.0.0.1', port: 9000 },
      modules: [{ id: 'clock', enabled: true, order: 4, template: '🕐 {time}' }],
    }),
  );
  const s = await new SettingsStore().load();
  const ping = s.modules.find((m) => m.id === 'ping');
  assert.deepEqual(ping, { id: 'ping', enabled: false, order: 14, template: '📶 {ping}ms' });
  assert.deepEqual(s.ping, { mode: 'region', host: '' });
  assert.ok(s.modules.find((m) => m.id === 'clock').enabled); // existing lines untouched
});
