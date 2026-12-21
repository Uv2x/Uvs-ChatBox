// Data sources behind the chatbox lines: network speed, VR / Quest battery,
// the battery collector's "never stall the tick" rule and the weather cache.
// Runs against the compiled output (`npm test` builds first). Nothing here
// spawns a process or touches the network: fetch and the probes are faked.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist', 'main');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-src-'));
const electron = { app: { getPath: () => userData, getVersion: () => '0.0.0-test' } };
const realLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'electron' && parent && parent.filename && parent.filename.startsWith(dist)) {
    return electron;
  }
  return realLoad.call(this, request, parent, ...rest);
};

const { netRates } = require(path.join(dist, 'stats.js'));
const { toDevices, hasBatteryReading } = require(path.join(dist, 'vrBattery.js'));
const { parseAdbDevices, parseDumpsysBattery, isQuestManufacturer } = require(
  path.join(dist, 'questBattery.js'),
);
const { BatteryCollector } = require(path.join(dist, 'battery.js'));
const { WeatherProvider } = require(path.join(dist, 'weather.js'));

// ---------------------------------------------------------------- network
const MB = 1e6 / 8; // bytes in one megabit

test('net: the busiest interface this interval wins, not the biggest total', () => {
  // Wi-Fi has moved far more since it came up, but Ethernet is in use now.
  const prev = [
    { id: '{wifi}', rx: 900e9, tx: 100e9 },
    { id: '{eth}', rx: 1e9, tx: 1e8 },
  ];
  const cur = [
    { id: '{wifi}', rx: 900e9, tx: 100e9 },
    { id: '{eth}', rx: 1e9 + 100 * MB, tx: 1e8 + 10 * MB },
  ];
  assert.deepEqual(netRates(prev, cur, 1), { down: 100, up: 10 });
  assert.deepEqual(netRates(prev, cur, 2), { down: 50, up: 5 });
});

test('net: a new interface has no baseline and cannot spike', () => {
  const prev = [{ id: '{wifi}', rx: 5e9, tx: 1e9 }];
  const cur = [
    { id: '{wifi}', rx: 5e9 + 2 * MB, tx: 1e9 },
    { id: '{eth}', rx: 80e9, tx: 9e9 }, // just plugged in
  ];
  assert.deepEqual(netRates(prev, cur, 1), { down: 2, up: 0 });
  // Only new interfaces: nothing to compare yet.
  assert.equal(netRates(prev, [{ id: '{eth}', rx: 80e9, tx: 9e9 }], 1), null);
});

test('net: counter resets and impossible speeds are skipped', () => {
  const prev = [
    { id: 'a', rx: 10e9, tx: 1e9 },
    { id: 'b', rx: 0, tx: 0 },
  ];
  const reset = [
    { id: 'a', rx: 5, tx: 5 },
    { id: 'b', rx: 3 * MB, tx: 1 * MB },
  ];
  assert.deepEqual(netRates(prev, reset, 1), { down: 3, up: 1 });
  // Over 100 Gbps on the only interface: nonsense, no reading.
  assert.equal(netRates([{ id: 'a', rx: 0, tx: 0 }], [{ id: 'a', rx: 20e12, tx: 0 }], 1), null);
  assert.equal(netRates(prev, prev, 0), null);
  // An idle connection still reads 0, not "no reading".
  assert.deepEqual(netRates(prev, prev, 1), { down: 0, up: 0 });
});

// ---------------------------------------------------------------- VR battery
test('vr battery: a 0% reading that is not charging is dropped', () => {
  assert.equal(hasBatteryReading({ percent: 0, charging: false }), false);
  assert.equal(hasBatteryReading({ percent: 0, charging: true }), true);
  assert.equal(hasBatteryReading({ percent: 1, charging: false }), true);
  // Quest over Link: the headset "provides battery" but always reads 0.00.
  const names = toDevices(
    [
      { kind: 'hmd', role: 0, serial: 'H', percent: 0, charging: false },
      { kind: 'tracker', role: 0, serial: 'human://LEFT_KNEE', percent: 74, charging: false },
      { kind: 'tracker', role: 0, serial: 'LHR-1', percent: 0, charging: false },
      { kind: 'tracker', role: 0, serial: 'LHR-2', percent: 40, charging: false },
    ],
    new Map(),
  ).map((d) => `${d.name}:${d.percent}`);
  // The dead tracker is gone, so the other one isn't numbered "Tracker 2".
  assert.deepEqual(names, ['Left knee:74', 'Tracker:40']);
});

// ---------------------------------------------------------------- Quest (adb)
test('quest: adb device list skips the header and daemon lines', () => {
  const out = [
    '* daemon not running; starting now at tcp:5037',
    '* daemon started successfully',
    'List of devices attached',
    '1WMHH000000000\tdevice',
    'R58N00000AB\tunauthorized',
    '192.168.1.20:5555\toffline',
    '',
  ].join('\r\n');
  assert.deepEqual(parseAdbDevices(out), [
    { serial: '1WMHH000000000', state: 'device' },
    { serial: 'R58N00000AB', state: 'unauthorized' },
    { serial: '192.168.1.20:5555', state: 'offline' },
  ]);
  assert.deepEqual(parseAdbDevices('List of devices attached\n\n'), []);
});

test('quest: charging comes from the battery status, not "USB powered"', () => {
  const dump = (status, level = 57) =>
    [
      'Current Battery Service state:',
      '  AC powered: false',
      '  USB powered: true',
      '  Wireless powered: false',
      `  status: ${status}`,
      '  health: 2',
      '  present: true',
      `  level: ${level}`,
      '  scale: 100',
      '  voltage: 3912',
    ].join('\n');
  // On a Link cable and draining (3 = discharging, 4 = not charging).
  assert.deepEqual(parseDumpsysBattery(dump(3)), { percent: 57, charging: false });
  assert.deepEqual(parseDumpsysBattery(dump(4)), { percent: 57, charging: false });
  assert.deepEqual(parseDumpsysBattery(dump(2)), { percent: 57, charging: true });
  assert.deepEqual(parseDumpsysBattery(dump(5, 100)), { percent: 100, charging: true });
  assert.equal(parseDumpsysBattery('error: more than one device/emulator'), null);
});

test('quest: the headset is told apart from a phone by its manufacturer', () => {
  assert.equal(isQuestManufacturer('Oculus'), true);
  assert.equal(isQuestManufacturer('Meta'), true);
  assert.equal(isQuestManufacturer('samsung'), false);
  assert.equal(isQuestManufacturer('Google'), false);
  assert.equal(isQuestManufacturer(''), false);
});

// ---------------------------------------------------------------- battery collector
function fakeCollector(vrPoll) {
  const c = new BatteryCollector();
  // Swap the probes for fakes so nothing is spawned. VR always reports a
  // device, so the PC fallback (systeminformation) is never reached.
  c.vr = { poll: vrPoll, error: () => '', dispose() {} };
  c.adb = {
    read: async () => ({ available: false, percent: 0, charging: false, state: 'no-adb' }),
    readNow: async () => ({ available: false, percent: 0, charging: false, state: 'no-adb' }),
    state: () => ({ available: false, state: 'no-adb', detail: '' }),
  };
  return c;
}
const status = (percent) => ({
  available: true,
  devices: [{ kind: 'tracker', name: 'Waist', percent, charging: false }],
});

test('battery: a slow read never holds up the chatbox tick', async () => {
  let release;
  let calls = 0;
  const c = fakeCollector(() => {
    calls++;
    return new Promise((r) => (release = r));
  });
  let t = Date.now();
  // Nothing known yet: an empty status after the short wait.
  assert.deepEqual(await c.collect(), { available: false, devices: [] });
  assert.ok(Date.now() - t < 1500);
  // The read is still running: no second one is started.
  await c.collect();
  assert.equal(calls, 1);
  release(status(66));
  await new Promise((r) => setImmediate(r));
  // A fast read is returned straight away.
  c.vr.poll = async () => status(65);
  t = Date.now();
  assert.deepEqual(await c.collect(), status(65));
  assert.ok(Date.now() - t < 400);
  // A slow one: the last known result instead.
  c.vr.poll = () => new Promise((r) => setTimeout(() => r(status(64)), 1500));
  assert.deepEqual(await c.collect(), status(65));
  await new Promise((r) => setTimeout(r, 1600));
  assert.deepEqual(await c.collect(), status(64));
});

// ---------------------------------------------------------------- weather
function fakeFetch(handler) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    assert.ok(init && init.signal, 'every request has a timeout signal');
    return handler(String(url));
  };
  return { calls, restore: () => (globalThis.fetch = real) };
}
const json = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
const LONDON = { results: [{ name: 'London', latitude: 51.5, longitude: -0.12, country: 'UK' }] };
const CURRENT = { current: { temperature_2m: 12.3, weather_code: 3, wind_speed_10m: 9 } };

test('weather: a failed lookup is remembered instead of retried every tick', async () => {
  const f = fakeFetch(() => json({ results: [] })); // misspelled city
  try {
    const w = new WeatherProvider();
    const a = await w.get('Lndon');
    assert.equal(a.available, false);
    assert.equal(f.calls.length, 1);
    await w.get('Lndon');
    await w.get(' lndon ');
    assert.equal(f.calls.length, 1);
    // Another query is asked for straight away.
    await w.get('Paris');
    assert.equal(f.calls.length, 2);
  } finally {
    f.restore();
  }
});

test('weather: a failed refresh keeps the last good reading for a while', async () => {
  let up = true;
  const f = fakeFetch((url) => {
    if (!up) throw new Error('offline');
    return json(url.includes('geocoding') ? LONDON : CURRENT);
  });
  try {
    const w = new WeatherProvider();
    const first = await w.get('London');
    assert.equal(first.available, true);
    assert.equal(first.tempC, 12.3);
    const n = f.calls.length;
    // Within 30 minutes: no request at all.
    assert.equal(await w.get('London'), first);
    assert.equal(f.calls.length, n);

    // 40 minutes later and offline: the old reading, not a missing line.
    up = false;
    first.fetchedAt -= 40 * 60_000;
    assert.equal(await w.get('London'), first);
    await new Promise((r) => setImmediate(r));
    assert.equal(await w.get('London'), first);
    // A different city never gets London's weather.
    assert.equal((await w.get('Berlin')).available, false);

    // Over 2 hours old: gone.
    first.fetchedAt -= 2 * 60 * 60_000;
    assert.equal((await w.get('London')).available, false);
  } finally {
    f.restore();
  }
});
