// Things that are right when you look for a minute and wrong after an hour:
// old readings, programs that restart, and lines that come and go.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const path = require('path');

const root = path.join(__dirname, '..', 'dist');

const electron = {
  app: { getPath: () => root, getVersion: () => '0.0.0-test' },
  powerMonitor: { getSystemIdleTime: () => 7200 },
};
const realLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'electron' && parent?.filename?.startsWith(root)) return electron;
  return realLoad.call(this, request, parent, ...rest);
};

const dist = (...p) => require(path.join(root, ...p));
const { PingMonitor } = dist('main', 'ping.js');
const { VrchatProcessWatcher } = dist('main', 'vrchatWatch.js');
const { AfkDetector } = dist('main', 'afk.js');
const { FriendAlerter } = dist('main', 'friendAlerts.js');
const { formatChatbox } = dist('main', 'formatter.js');
const { positionNow } = dist('main', 'media.js');

/** Run with a clock that only moves when told to. */
async function withClock(fn) {
  const real = Date.now;
  const clock = { now: 1_000_000_000 };
  Date.now = () => clock.now;
  try {
    await fn(clock);
  } finally {
    Date.now = real;
  }
}

test('ping: with updates a minute apart, each shows a new number', () =>
  withClock(async (clock) => {
    const answers = [200, 300, 90];
    const mon = new PingMonitor(async () => answers.shift() ?? null);
    const target = { host: 'example.com', port: 443, label: 'x' };
    assert.equal((await mon.read(target)).ms, 200);
    clock.now += 60_000;
    assert.equal((await mon.read(target)).ms, 300);
    clock.now += 60_000;
    assert.equal((await mon.read(target)).ms, 90);
  }));

test('VRChat closed and opened between two looks is a new session', () => {
  const watch = new VrchatProcessWatcher();
  watch.fetchStartTime = async () => {};
  const heard = [];
  watch.on('started', () => heard.push('started'));
  watch.on('stopped', () => heard.push('stopped'));
  watch.seen([]);
  watch.seen(['100']);
  watch.seen(['100']);
  watch.seen(['100', '101']); // the same VRChat, with a second process
  watch.seen(['101']);
  assert.deepEqual(heard, ['started']);
  watch.seen(['200']);
  assert.deepEqual(heard, ['started', 'stopped', 'started']);
  watch.seen([]);
  assert.deepEqual(heard, ['started', 'stopped', 'started', 'stopped']);
});

test('AFK: one failed look at the headset is not "no headset"', () =>
  withClock(async (clock) => {
    let hmd = { available: true, hmdOnHead: true, activityLevel: 1 };
    const d = new AfkDetector({ poll: async () => hmd });
    assert.equal((await d.poll(180)).afk, false);
    hmd = { available: false, hmdOnHead: false, activityLevel: -1 };
    clock.now += 5000;
    assert.equal((await d.poll(180)).afk, false);
    clock.now += 31_000; // SteamVR really is gone: the keyboard counts again
    assert.equal((await d.poll(180)).afk, true);
  }));

test('friend alerts: someone put on the list while they are here can leave', () => {
  const names = [];
  const sent = [];
  const a = new FriendAlerter({
    config: () => ({ enabled: true, names, onLeave: true }),
    send: (t) => sent.push(t),
    now: () => 100_000,
  });
  a.onWorld(0);
  a.onJoin({ name: 'Alice', userId: '', at: 99_000 });
  names.push('alice');
  a.onLeave({ name: 'Alice', userId: '', at: 100_000 });
  a.flush();
  a.dispose();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Alice left/);
});

const format = (modules, more = {}) =>
  formatChatbox({
    settings: {
      modules: modules.map((m, order) => ({ enabled: true, order, ...m })),
      customText: 'hello',
      clock24h: true,
      audioStatus: {
        notify: true,
        mutedLabel: 'Muted',
        deafLabel: 'Deaf',
        unmutedLabel: 'Unmuted',
      },
    },
    media: null,
    stats: null,
    audio: null,
    battery: null,
    afk: null,
    tzIndex: 0,
    ...more,
  });

test('a line with nothing in it leaves no gap', () => {
  assert.equal(
    format([
      { id: 'custom', template: '{custom}' },
      { id: 'clock', template: '' },
      { id: 'custom', template: '{custom}!' },
    ]),
    'hello\nhello!',
  );
});

test('"Unmuted" is for the microphone, not for taking earmuffs off', () => {
  const lines = [{ id: 'audiostatus', template: '{status}' }];
  const now = Date.now();
  const audio = { muted: false, deafened: false, changedAt: now };
  assert.equal(format(lines, { audio: { ...audio, mutedAt: now } }), 'Unmuted');
  assert.equal(format(lines, { audio: { ...audio, mutedAt: now - 60_000 } }), '');
  assert.equal(format(lines, { audio: { ...audio, mutedAt: 0 } }), '');
});

test('a sped-up video is where it really is', () => {
  const now = 1_000_000;
  const raw = { playing: true, position: 30, duration: 200, positionAt: now - 10_000 };
  assert.equal(positionNow({ ...raw, rate: 2 }, now).position, 50);
  assert.equal(positionNow({ ...raw, rate: null }, now).position, 40);
});
