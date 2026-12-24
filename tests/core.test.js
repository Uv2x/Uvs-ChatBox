// Unit tests for main-process logic. They run under plain Node against the
// compiled output (`npm test` builds first). A tiny stand-in replaces the
// 'electron' module for our own code only; everything else is real.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist', 'main');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-test-'));
const fake = { idleSec: 0 };
const electron = {
  app: { getPath: () => userData, getVersion: () => '0.0.0-test' },
  powerMonitor: { getSystemIdleTime: () => fake.idleSec },
};
const realLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'electron' && parent && parent.filename && parent.filename.startsWith(dist)) {
    return electron;
  }
  return realLoad.call(this, request, parent, ...rest);
};

const { AfkDetector } = require(path.join(dist, 'afk.js'));
const { toDevices } = require(path.join(dist, 'vrBattery.js'));
const { SettingsStore, isReplaceableSettingsFile } = require(path.join(dist, 'settings.js'));
const { OscManager } = require(path.join(dist, 'osc.js'));

// ---------------------------------------------------------------- AFK
const ON = { available: true, activityLevel: 1, hmdOnHead: true };
const OFF = { available: true, activityLevel: 3, hmdOnHead: false };
const NONE = { available: false, activityLevel: -1, hmdOnHead: false };
const THRESHOLD = 180;

test('AFK detection', async (t) => {
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  t.after(() => {
    Date.now = realNow;
  });
  const hmd = { current: NONE };
  const detector = () => new AfkDetector({ poll: async () => ({ ...hmd.current }) });
  const afk = async (d) => (await d.poll(THRESHOLD)).afk;

  await t.test('PCVR: never AFK while the headset is worn', async () => {
    const d = detector();
    hmd.current = ON;
    fake.idleSec = 7200;
    assert.equal(await afk(d), false);
    d.setVrchatAfk(false);
    now += 11 * 60_000; // the old 10-minute expiry turned this into AFK
    assert.equal(await afk(d), false);
  });

  await t.test('PCVR: AFK once the headset has been off longer than the threshold', async () => {
    const d = detector();
    hmd.current = ON;
    fake.idleSec = 7200;
    await afk(d);
    hmd.current = OFF;
    now += 60_000;
    assert.equal(await afk(d), false);
    now += 3 * 60_000;
    assert.equal(await afk(d), true);
    hmd.current = ON;
    assert.equal(await afk(d), false);
  });

  await t.test("VRChat's AFK flag wins, and is forgotten when VRChat closes", async () => {
    const d = detector();
    hmd.current = ON;
    fake.idleSec = 0;
    d.setVrchatAfk(true);
    assert.equal(await afk(d), true);
    d.setVrchatAfk(false);
    assert.equal(await afk(d), false);
    d.setVrchatAfk(true);
    d.resetVrchat();
    assert.equal(await afk(d), false);
  });

  await t.test('desktop play (VRMode 0) with SteamVR open uses keyboard/mouse idle', async () => {
    const d = detector();
    hmd.current = OFF;
    d.setVrchatVrMode(0);
    fake.idleSec = 5;
    assert.equal(await afk(d), false);
    fake.idleSec = 600;
    assert.equal(await afk(d), true);
  });

  await t.test('VR without a working headset sensor relies on VRChat only', async () => {
    const d = detector();
    hmd.current = OFF;
    d.setVrchatVrMode(1);
    fake.idleSec = 3600;
    assert.equal(await afk(d), false);
  });

  await t.test('no SteamVR: plain keyboard/mouse idle', async () => {
    const d = detector();
    hmd.current = NONE;
    fake.idleSec = 60;
    assert.equal(await afk(d), false);
    fake.idleSec = 600;
    assert.equal(await afk(d), true);
  });

  await t.test('standalone Quest target: only VRChat counts', async () => {
    const d = detector();
    d.setRemoteTarget(true);
    fake.idleSec = 3600;
    assert.equal(await afk(d), false);
    d.setVrchatAfk(true);
    assert.equal(await afk(d), true);
  });

  await t.test("sources 'idle' and 'vrchat' do what they say", async () => {
    let d = detector();
    d.setSource('idle');
    hmd.current = ON;
    fake.idleSec = 600;
    d.setVrchatAfk(false);
    assert.equal(await afk(d), true);
    d = detector();
    d.setSource('vrchat');
    hmd.current = NONE;
    fake.idleSec = 3600;
    assert.equal(await afk(d), false);
  });
});

// ---------------------------------------------------------------- battery
test('battery devices get readable names in a stable order', () => {
  const tracker = (serial, percent) => ({
    kind: 'tracker',
    role: 0,
    serial,
    percent,
    charging: false,
  });
  const roles = new Map([
    ['human://waist', 'TrackerRole_Waist'],
    ['human://left_foot', 'TrackerRole_LeftFoot'],
    ['human://left_hand', 'TrackerRole_Handed,TrackedControllerRole_LeftHand'],
  ]);
  const names = toDevices(
    [
      { kind: 'controller', role: 2, serial: 'R', percent: 80, charging: true },
      tracker('human://WAIST', 66),
      tracker('human://LEFT_FOOT', 70),
      tracker('human://RIGHT_KNEE', 63), // no role saved: falls back to the serial
      tracker('human://LEFT_HAND', 50),
      { kind: 'hmd', role: 0, serial: 'H', percent: 95, charging: false },
      { kind: 'controller', role: 1, serial: 'L', percent: 15, charging: false },
      tracker('LHR-1', 50),
      tracker('LHR-2', 40),
    ],
    roles,
  ).map((d) => d.name);
  assert.deepEqual(names, [
    'Headset',
    'Left controller',
    'Right controller',
    'Waist',
    'Left foot',
    'Right knee',
    'Left hand',
    'Tracker 1',
    'Tracker 2',
  ]);
});

// ---------------------------------------------------------------- settings
test('loading old settings drops removed features', async () => {
  fs.writeFileSync(
    path.join(userData, 'settings.json'),
    JSON.stringify({
      macros: [{ id: 'm' }],
      timelines: [],
      chatboxPill: true,
      pillMethod: 'vrcosc',
      relay: { enabled: false },
      ui: { streamer: true, compact: false },
      statuses: [
        { id: 'available', label: 'Available', icon: '🟢' },
        { id: 'streaming', label: 'Streaming', icon: '🔴', text: '🔴 Live' },
      ],
      state: {
        currentStatusId: 'streaming',
        pinnedItems: [{ key: 'status:streaming', text: '🔴 Live' }],
      },
      activePersonaId: 'streamer',
      ai: {
        enabled: false,
        apiKey: '',
        model: 'claude-opus-4-7',
        features: { generateLine: true },
        wakeWord: 'uvy',
        persona: '',
      },
      autoResponder: { enabled: false, afterMin: 5, onMute: false, message: 'brb' },
      featureToggles: { macros: true, history: true },
    }),
  );
  const s = await new SettingsStore().load();
  for (const key of ['macros', 'timelines', 'chatboxPill', 'pillMethod', 'relay']) {
    assert.ok(!(key in s), `${key} should be gone`);
  }
  assert.ok(!('streamer' in s.ui));
  assert.ok(!s.statuses.some((st) => st.id === 'streaming'));
  assert.equal(s.state.currentStatusId, 'available');
  assert.deepEqual(s.state.pinnedItems, []);
  assert.equal(s.activePersonaId, 'chill');
  assert.equal(s.ai.model, 'claude-opus-5-5');
  assert.ok(!('features' in s.ai) && !('wakeWord' in s.ai));
  assert.ok(!('afterMin' in s.autoResponder));
  assert.ok(!('macros' in s.featureToggles));
  assert.equal(s.featureToggles.history, true);
});

test('Export settings only ever replaces a previous settings export', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-export-'));
  const file = (name, body) => {
    const p = path.join(dir, name);
    if (body !== undefined) fs.writeFileSync(p, body);
    return p;
  };
  assert.equal(await isReplaceableSettingsFile(file('new.json')), true);
  assert.equal(
    await isReplaceableSettingsFile(
      file('old-export.json', JSON.stringify({ osc: {}, modules: [] })),
    ),
    true,
  );
  assert.equal(
    await isReplaceableSettingsFile(
      file('package.json', JSON.stringify({ name: 'x', version: '1.0.0' })),
    ),
    false,
  );
  assert.equal(await isReplaceableSettingsFile(file('notes.json', 'not json')), false);
});

// ---------------------------------------------------------------- chatbox text
test('chatbox text is clamped to 144 UTF-16 units without splitting an emoji', () => {
  assert.equal(OscManager.clampTo('😀'.repeat(100), 144), '😀'.repeat(72));
  assert.equal(OscManager.clampTo('a' + '😀'.repeat(100), 144).length, 143);
  assert.equal(OscManager.clampTo('short', 144), 'short');
});

// ---------------------------------------------------------------- VRChat log events
const LOG = (time, msg) => `2026.12.13 ${time} Log        -  [Behaviour] ${msg}`;
const at = (time) => new Date(`2026-12-13T${time}`).getTime(); // local time, like VRChat

test('the VRChat log reader reports worlds, joins, leaves and your own name', () => {
  const { VrchatLog, logLineTime } = require(path.join(dist, 'vrchatLog.js'));
  const reader = new VrchatLog(fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-log-')));
  const events = [];
  for (const name of ['world', 'join', 'leave', 'self', 'leftRoom']) {
    reader.on(name, (e) => events.push([name, e]));
  }
  const feed = (line) => reader.processLine(line);

  assert.equal(logLineTime(LOG('20:00:05', 'x')), at('20:00:05'));
  feed(LOG('20:00:05', 'Entering Room: Example World'));
  feed(LOG('20:00:06', 'Joining wrld_1234abcd-0000:56789~friends(usr_aaaa)~region(eu)'));
  feed(LOG('20:00:10', 'Initialized PlayerAPI "Me" is local'));
  feed(LOG('20:00:11', 'OnPlayerJoined Alice (usr_alice)'));
  feed(LOG('20:00:12', 'OnPlayerJoined Bob (2)'));
  feed(LOG('20:30:00', 'OnPlayerLeft Alice (usr_alice)'));
  feed(LOG('20:40:00', 'OnLeftRoom'));

  assert.deepEqual(events, [
    ['world', { name: 'Example World', instanceType: 'friends', at: at('20:00:05') }],
    ['self', 'Me'],
    ['join', { name: 'Alice', userId: 'usr_alice', at: at('20:00:11') }],
    ['join', { name: 'Bob (2)', userId: '', at: at('20:00:12') }],
    ['leave', { name: 'Alice', userId: 'usr_alice', at: at('20:30:00') }],
    ['leftRoom', at('20:40:00')],
  ]);
  assert.equal(reader.getSnapshot().playerCount, 0);
});

// ---------------------------------------------------------------- session recap
test('session recap: time per world, people without you, songs once', () => {
  const { SessionRecorder, recapSummary, recapNotifyText } = require(
    path.join(dist, 'sessionRecap.js'),
  );
  const rec = new SessionRecorder();
  rec.onJoin('Me');
  rec.onWorld({ name: 'Home', instanceType: 'invite', at: at('20:00:00') });
  rec.onJoin('Alice');
  rec.onJoin('alice'); // same person, different capitals
  rec.setSelf('Me');
  rec.onWorld({ name: 'Club', instanceType: 'public', at: at('20:15:00') });
  rec.onJoin('Bob');
  rec.onSong('Song A', 'Artist');
  rec.onSong('Song A', 'Artist');
  rec.onSong('Song B', '');

  const r = rec.finish(at('19:55:00'), at('21:20:00'));
  assert.deepEqual(
    r.worlds.map((w) => [w.name, w.minutes]),
    [
      ['Home', 15],
      ['Club', 65],
    ],
  );
  assert.deepEqual(r.people, ['Alice', 'Bob']);
  assert.equal(r.songs.length, 2);
  assert.equal(recapSummary(r), '1h 25m · 2 worlds · 2 people · 2 songs');
  assert.equal(recapNotifyText(r).split('\n')[1], 'Most time in Club (1h 5m)');
  assert.equal(rec.hasData(), false, 'finishing starts a fresh session');
  // A launch that closed within a minute, with no world, isn't kept.
  assert.equal(rec.finish(at('22:00:00'), at('22:01:00')), null);
});

test('session history keeps newest first and can be cleared', async () => {
  const { SessionHistory } = require(path.join(dist, 'sessionRecap.js'));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-hist-')), 'sessions.json');
  const recap = (id) => ({ id, startedAt: 1, endedAt: 2, worlds: [], people: [], songs: [] });
  let h = new SessionHistory(() => file);
  assert.deepEqual(await h.list(), []);
  await h.add(recap('a'));
  await h.add(recap('b'));
  h = new SessionHistory(() => file); // read back from disk
  assert.deepEqual(
    (await h.list()).map((r) => r.id),
    ['b', 'a'],
  );
  await h.clear();
  assert.deepEqual(await new SessionHistory(() => file).list(), []);
});

// ---------------------------------------------------------------- friend alerts
test('friend alerts: who is here, who joined, and no noise', () => {
  const { FriendAlerter, isFriend } = require(path.join(dist, 'friendAlerts.js'));
  assert.equal(isFriend(['ALICE'], 'alice', ''), true);
  assert.equal(isFriend(['usr_abc'], 'Someone', 'usr_abc'), true);
  assert.equal(isFriend(['Alice'], 'Bob', 'usr_x'), false);

  const sent = [];
  let now = at('20:00:00');
  const cfg = { enabled: true, names: ['Alice', 'Bob', 'Carol'], onLeave: true };
  const fa = new FriendAlerter({ config: () => cfg, send: (t) => sent.push(t), now: () => now });
  const ev = (name, time) => ({ name, userId: '', at: at(time) });

  // Replayed history (app started mid-session): tracked, never announced.
  fa.onWorld(at('18:00:00'));
  fa.onJoin(ev('Alice', '18:00:03'));
  fa.flush();
  assert.deepEqual(sent, []);

  // Entering an instance: friends already there come as one "here" toast.
  now = at('20:00:05');
  fa.onWorld(at('20:00:00'));
  fa.onJoin(ev('Alice', '20:00:02'));
  fa.onJoin(ev('Bob', '20:00:03'));
  fa.onJoin(ev('Dave', '20:00:03')); // not on the list
  fa.flush();
  assert.deepEqual(sent, ['👥 Alice and Bob are here']);

  // Later arrivals and departures.
  now = at('20:10:01');
  fa.onJoin(ev('Carol', '20:10:00'));
  fa.onJoin(ev('Carol', '20:10:00')); // duplicate line
  fa.onLeave(ev('Bob', '20:10:01'));
  fa.flush();
  assert.equal(sent[1], '👋 Carol joined\n🚪 Bob left');

  // Leaving the world yourself isn't everyone "leaving".
  fa.onLeave(ev('Alice', '20:10:01'));
  fa.onLeftRoom();
  fa.flush();
  assert.equal(sent.length, 2);
  fa.dispose();
});

// The lines as VRChat writes them (names and ids made up).
const notice = (type, details = '', opts = {}) => {
  const {
    from = 'Alice',
    id = `not_${type}`,
    created = '12/24/2026 19:59:58',
    seen = 'False',
  } = opts;
  const to = type === 'friendRequest' ? '' : 'usr_me';
  return `${opts.how ?? 'Received Notification: '}<Notification from username:${from}, sender user id:usr_${from.toLowerCase()} to ${to} of type: ${type}, id: ${id}, created at: ${created} UTC, details: {{${details}}}, type:${type}, m seen:${seen}, message: "${opts.message ?? ''}">`;
};

test('invites, boops and friend requests are read from the log', () => {
  const { parseNotice, VrchatLog } = require(path.join(dist, 'vrchatLog.js'));
  const invite = parseNotice(
    notice(
      'invite',
      'worldId=wrld_1:23~private(usr_alice), worldName=The Pug․1‚ late, inviteMessage=come‚ now',
    ),
    5,
  );
  assert.deepEqual(invite, {
    type: 'invite',
    id: 'not_invite',
    from: 'Alice',
    userId: 'usr_alice',
    world: 'The Pug.1, late',
    message: 'come, now',
    seen: false,
    accepted: false,
    created: Date.UTC(2026, 11, 24, 19, 59, 58),
    at: 5,
  });
  assert.equal(parseNotice(notice('friendRequest'), 5).userId, 'usr_alice');
  assert.equal(parseNotice(notice('boop', 'emojiId=x', { seen: 'True' }), 5).seen, true);
  assert.equal(parseNotice(notice('requestInvite', 'requestMessage=hi'), 5).message, 'hi');
  assert.equal(parseNotice(notice('boop', '', { created: '24.12.2026 19:59' }), 5).created, null);
  assert.equal(parseNotice(notice('group'), 5), null);
  // A message that looks like another notification changes nothing.
  assert.equal(
    parseNotice(notice('boop', '', { message: 'of type: invite, id: x' }), 5).type,
    'boop',
  );

  const reader = new VrchatLog(fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-log-')));
  const got = [];
  reader.on('notice', (n) => got.push([n.type, n.accepted]));
  const feed = (msg) => reader.processLine(`2026.12.24 20:00:00 Debug      -  ${msg}`);
  feed(notice('boop'));
  feed(notice('friendRequest', '', { how: 'AcceptNotification for notification:' }));
  feed(notice('boop', '', { how: '[API] Mark Notification as seen:' }));
  feed(`[MyWorld] ${notice('boop')}`);
  assert.deepEqual(got, [
    ['boop', false],
    ['friendRequest', true],
  ]);
});

test('friend alerts: invites and boops are shown once, old ones not at all', () => {
  const { FriendAlerter } = require(path.join(dist, 'friendAlerts.js'));
  const { parseNotice } = require(path.join(dist, 'vrchatLog.js'));
  const sent = [];
  const learned = [];
  let cfg = { enabled: true, names: [], onLeave: true };
  let now = Date.UTC(2026, 11, 24, 20, 0, 0);
  const fa = new FriendAlerter({
    config: () => cfg,
    send: (text, kind) => sent.push(`${kind} ${text}`),
    learn: (names) => learned.push(...names),
    now: () => now,
  });
  const get = (...a) => fa.onNotice(parseNotice(notice(...a), now));
  get('invite', 'worldId=wrld_1:2, worldName=Club, inviteMessage=come');
  get('invite', 'worldId=wrld_1:2, worldName=Club, inviteMessage=come');
  get('requestInvite', '', { from: 'Bob' });
  get('inviteResponse', 'inResponseTo=x, responseMessage=on my way', { from: 'Bob' });
  get('boop', '', { from: 'Cat' });
  get('friendRequest', '', { from: 'Dan' });
  assert.deepEqual(sent.splice(0), [
    'invite 💌 Alice invited you to Club: “come”',
    'invite 🙋 Bob wants to join you',
    'invite 💬 Bob answered your invite: “on my way”',
    'boop 👉 Cat booped you',
    'request 🤝 Dan wants to be your friend',
  ]);
  // Written again when VRChat starts, seen already, or weeks old.
  now += 20_000;
  get('boop', '', { from: 'Cat' });
  get('boop', '', { from: 'Eve', id: 'a', seen: 'True' });
  get('friendRequest', '', { from: 'Fay', id: 'b', created: '11/01/2026 10:00:00' });
  fa.onNotice(parseNotice(notice('boop', '', { from: 'Gus', id: 'c' }), now - 10 * 60_000));
  assert.deepEqual(sent, []);
  // The same person again, later: a new one.
  get('boop', '', { from: 'Cat', id: 'd' });
  assert.equal(sent.splice(0).length, 1);

  cfg = { ...cfg, invites: false, inviteRequests: false, boops: false, friendRequests: false };
  now += 60_000;
  for (const type of ['invite', 'requestInvite', 'inviteResponse', 'boop', 'friendRequest'])
    get(type, '', { from: 'Hal', id: `h${type}` });
  assert.deepEqual(sent, []);

  // Only friends can boop or invite; anybody can ask to be one.
  fa.flush();
  for (const name of ['Alice', 'Bob', 'Cat', 'Eve', 'Gus', 'Hal'])
    assert.ok(learned.includes(name));
  assert.ok(!learned.includes('Dan'));
  get('friendRequest', '', { from: 'Dan', how: 'AcceptNotification for notification:' });
  fa.flush();
  assert.ok(learned.includes('Dan'));
  fa.dispose();
});

test('friend alerts: who counts depends on the world, never yourself', () => {
  const { FriendAlerter, withFriends } = require(path.join(dist, 'friendAlerts.js'));
  const now = 1_000_000_000;
  const joined = (who, world, more = {}) => {
    const sent = [];
    const cfg = { enabled: true, names: ['Zoe'], onLeave: true, who, ...more };
    const fa = new FriendAlerter({ config: () => cfg, send: (t) => sent.push(t), now: () => now });
    fa.setSelf('Me');
    fa.onWorld(now - 60_000, world);
    for (const name of ['Me', 'Alice', 'Zoe']) fa.onJoin({ name, userId: '', at: now });
    fa.flush();
    fa.dispose();
    return sent.join();
  };
  for (const world of ['friends', 'friends+', 'invite', 'invite+'])
    assert.equal(joined('auto', world), '👋 Zoe and Alice joined', world);
  for (const world of ['public', 'group', 'group+', 'group public', ''])
    assert.equal(joined('auto', world), '👋 Zoe joined', world);
  assert.equal(joined('all', 'public'), '👋 Zoe and Alice joined');
  assert.equal(joined('list', 'friends'), '👋 Zoe joined');
  assert.equal(joined('all', 'public', { joins: false }), '');

  // The list fills itself; who was taken off stays off.
  const cfg = { names: ['Alice'], skip: ['bob'] };
  assert.deepEqual(withFriends(cfg, ['ALICE', 'Bob', 'Cat', 'cat']), ['Alice', 'Cat']);
  assert.equal(withFriends(cfg, ['alice', 'Bob']), null);
});

// ---------------------------------------------------------------- What's new
test("What's new: notes for every release, shown once per update", () => {
  const { CHANGELOG, whatsNew, compareVersions } = require(
    path.join(__dirname, '..', 'dist', 'shared', 'changelog.js'),
  );
  const { version } = require(path.join(__dirname, '..', 'package.json'));
  assert.ok(
    CHANGELOG.some((e) => e.version === version),
    `add release notes for v${version} to src/shared/changelog.ts`,
  );
  assert.equal(compareVersions('1.10.0', '1.9.2'), 1);
  const newest = CHANGELOG[0].version;
  assert.deepEqual(whatsNew(newest, newest, false), [], 'already seen');
  assert.deepEqual(whatsNew(undefined, newest, true), [], 'fresh install: the tour covers it');
  assert.deepEqual(
    whatsNew(undefined, newest, false).map((e) => e.version),
    [newest],
    'updated from a version without this window: just the newest notes',
  );
  const oldest = CHANGELOG[CHANGELOG.length - 1].version;
  assert.equal(whatsNew(oldest, newest, false).length, CHANGELOG.length - 1);
});

// ---------------------------------------------------------------- Discord presence
test('Discord presence tokens fill in, and empty ones drop out', () => {
  const { fillDiscordTemplate } = require(path.join(dist, 'discord.js'));
  const vals = {
    status: '🟢 Available',
    title: 'Hello',
    artist: 'Adele',
    world: '',
    time: '21:05',
  };
  assert.equal(fillDiscordTemplate('{status} · {time}', vals), '🟢 Available · 21:05');
  assert.equal(fillDiscordTemplate('♪ {title} — {artist}', vals), '♪ Hello — Adele');
  assert.equal(fillDiscordTemplate('In {world} {unknown}', vals), 'In');
});
