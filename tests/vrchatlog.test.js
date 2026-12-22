// VRChat's log: two VRChats open, scripts that fake lines, and a recap that
// survives closing this app before VRChat.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const main = (name) => require(path.join(__dirname, '..', 'dist', 'main', name));
const { VrchatLog, pickLog } = main('vrchatLog.js');
const { SessionHistory, mergeRecap } = main('sessionRecap.js');
const { PsJsonHelper } = main('psHelper.js');
const { AdbBatteryProbe } = main('questBattery.js');

const MIN = 60_000;
const first = 'output_log_2026-12-13_20-00-00.txt';
const second = 'output_log_2026-12-13_21-00-00.txt';

test('with two VRChats open the reader stays on the newest log', () => {
  assert.equal(pickLog([]), null);
  for (const [a, b] of [
    [10 * MIN, 10 * MIN + 1],
    [10 * MIN + 1, 10 * MIN],
    [12 * MIN, 10 * MIN],
  ]) {
    assert.equal(
      pickLog([
        { name: first, mtimeMs: a },
        { name: second, mtimeMs: b },
      ]),
      second,
    );
  }
  assert.equal(
    pickLog([
      { name: first, mtimeMs: 20 * MIN },
      { name: second, mtimeMs: 10 * MIN },
    ]),
    first,
    'the newest VRChat was closed, the first one plays on',
  );
  assert.equal(
    pickLog([
      { name: 'output_log_old.txt', mtimeMs: 1 },
      { name: 'output_log_b.txt', mtimeMs: 2 },
    ]),
    'output_log_b.txt',
    'no date in the name: last changed',
  );
});

test('only lines VRChat wrote itself count', () => {
  const reader = new VrchatLog(fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-log-')));
  const events = [];
  for (const e of ['join', 'leave', 'leftRoom', 'self', 'world'])
    reader.on(e, () => events.push(e));
  const feed = (msg) => reader.processLine(`2026.12.13 20:00:00 Debug      -  ${msg}`);
  feed('[Behaviour] Joining wrld_1-2:3');
  feed('[Behaviour] Entering Room: Club');
  feed('[Behaviour] OnPlayerJoined Alice (usr_a)');
  assert.deepEqual(events.splice(0), ['world', 'join']);
  feed('[MyWorld] OnPlayerJoined Bob');
  feed('OnPlayerJoined Bob');
  feed('hello [Behaviour] OnPlayerJoined Bob');
  feed('[MyWorld] OnLeftRoom');
  feed('uSpeak [1][0]: OnDestroy');
  reader.processLine('[Behaviour] OnPlayerJoined Bob');
  assert.deepEqual(events, []);
  assert.deepEqual([reader.getSnapshot().inWorld, reader.getSnapshot().playerCount], [true, 1]);
  feed('User Authenticated: Me (usr_me)');
  feed('[Behaviour] OnLeftRoom');
  assert.deepEqual(events, ['self', 'leftRoom']);
});

test('a session saved before this app closed is completed later', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-hist-')), 'sessions.json');
  const world = (name) => ({ name, instanceType: 'public', at: 1, minutes: 1 });
  const early = {
    id: '1',
    startedAt: 1,
    endedAt: 100,
    worlds: [world('A')],
    people: ['Alice'],
    songs: [{ title: 'One', artist: 'X' }],
  };
  const late = {
    ...early,
    endedAt: 200,
    worlds: [world('A'), world('B')],
    people: ['alice', 'Bob'],
    songs: [
      { title: 'one', artist: 'x' },
      { title: 'Two', artist: '' },
    ],
  };
  const history = new SessionHistory(() => file);
  await history.add(early);
  await history.add(late);
  const [saved, ...rest] = await new SessionHistory(() => file).list();
  assert.equal(rest.length, 0);
  assert.equal(saved.endedAt, 200);
  assert.deepEqual(
    saved.worlds.map((w) => w.name),
    ['A', 'B'],
  );
  assert.deepEqual(saved.people, ['Alice', 'Bob']);
  assert.deepEqual(
    saved.songs.map((s) => s.title),
    ['One', 'Two'],
  );
  assert.equal(mergeRecap(late, early).worlds.length, 2, 'the fuller list of worlds wins');
});

test('a phone with USB debugging is not read as the Quest', async () => {
  const pick = async (maker, seen = 1, code = 0) => {
    const probe = new AdbBatteryProbe(() => undefined);
    probe.run = async () => ({ out: maker, err: '', code });
    return probe.pickSerial('adb', ['S1'], seen);
  };
  assert.equal(await pick('samsung\n'), null);
  assert.equal(await pick('Oculus\n'), 'S1');
  assert.equal(await pick('Meta\n'), 'S1');
  assert.equal(await pick('', 1, 1), 'S1', 'alone and still waking up');
  assert.equal(await pick('', 2, 1), null);
});

test(
  'a helper that cannot start is not restarted on every request',
  { skip: process.platform !== 'win32' },
  async () => {
    const h = new PsJsonHelper('test', 'exit 1');
    for (let i = 0; i < 3; i++) assert.equal(await h.request('x', 10_000), '');
    const started = Date.now();
    assert.equal(await h.request('x', 10_000), '');
    assert.ok(Date.now() - started < 50, 'answered without starting PowerShell');
    assert.match(h.lastFailure, /later/);
    h.dispose();
  },
);

test(
  'a helper that worked starts again right away when it dies',
  { skip: process.platform !== 'win32' },
  async () => {
    const h = new PsJsonHelper('test', '[Console]::In.ReadLine() | Out-Null; \'{"ok":1}\'');
    for (let i = 0; i < 5; i++) {
      let r = await h.request('x', 10_000);
      if (!r) r = await h.request('x', 10_000); // sent while the last one was exiting
      assert.equal(r, '{"ok":1}');
    }
    h.dispose();
  },
);
