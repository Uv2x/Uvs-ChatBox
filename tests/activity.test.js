// The Activity Log: what is noted, what isn't noted twice, and what is shown.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { standIn, redirect, COOKIE } = require('./vrchat-standin.js');

const dist = (...name) => require(path.join(__dirname, '..', 'dist', ...name));
const { ActivityLog } = dist('main', 'activityLog.js');
const { VrcxWatch } = dist('main', 'vrcx.js');
const { VrchatLogin } = dist('main', 'vrchatLogin.js');
const { VrchatLog, placeType } = dist('main', 'vrchatLog.js');
const { activityPage, activityText, activityNote, activityCsv } = dist('shared', 'activity.js');

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T = new Date(2026, 11, 24, 20, 0, 0).getTime();
const ALL = { show: 'all', search: '', friendsOnly: false, person: null, limit: 100 };
const none = () => false;
const newFile = () =>
  path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-activity-')), 'activity-log.jsonl');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, why) {
  for (let i = 0; i < 300; i++) {
    if (await what()) return;
    await wait(10);
  }
  assert.fail(`waited in vain: ${why}`);
}
const make = (file, now = T + 3 * 60 * MIN, days = 30) => {
  const a = new ActivityLog({ file: () => file, now: () => now });
  a.setEnabled(true, days);
  return a;
};
/** Lines as they are read on the page, oldest first. */
const lines = (page) =>
  page.rows
    .map((r) => [r.names.join('+') || r.name, activityText(r), activityNote(r)].join('|'))
    .reverse();

/** An evening in VRChat, as its log tells it. */
function evening(a) {
  const p = (name, min) => ({ name, userId: `usr_${name}`, at: T + min * MIN });
  a.onFile();
  a.setSelf('Me');
  a.onWorld({ name: 'Club', instanceType: 'friends+', at: T });
  a.onJoin(p('Me', 0));
  a.onJoin(p('Ann', 0.05));
  a.onJoin(p('Bea', 0.1));
  a.onJoin(p('Cid', 10));
  a.onLeave(p('Cid', 35));
  a.onNotice({
    type: 'boop', id: 'not_1', from: 'Ann', userId: 'usr_Ann', world: '', message: '',
    created: T + 12 * MIN, at: T + 12 * MIN, accepted: false, seen: false,
  }); // prettier-ignore
  // You leave: the others "leave" with you.
  a.onLeave({ ...p('Ann', 60), at: T + 60 * MIN - 500 });
  a.onLeave({ ...p('Bea', 60), at: T + 60 * MIN - 400 });
  a.onLeftRoom(T + 60 * MIN);
  a.onWorld({ name: 'Home', instanceType: 'invite', at: T + 61 * MIN });
}
const EVENING = [
  '|You entered Club|friends+ · 1h 0m',
  'Ann+Bea|were already in Club|',
  'Cid|joined you in Club|',
  'Ann|booped you|',
  'Cid|left Club|after 25m',
  '|You entered Home|invite',
];

test('activity: an evening, and the same log read again adds nothing', async () => {
  const file = newFile();
  let a = make(file);
  evening(a);
  assert.deepEqual(lines(await a.page(ALL, none)), EVENING);
  evening(a);
  assert.deepEqual(lines(await a.page(ALL, none)), EVENING);
  a.dispose();
  // The app starts again while VRChat's log is still there.
  a = make(file);
  evening(a);
  const page = await a.page(ALL, none);
  assert.deepEqual(lines(page), EVENING);
  assert.deepEqual(page.today, { online: 0, people: 3, worlds: 2 });
  a.dispose();
  const kept = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.equal(new Set(kept).size, kept.length, 'nothing is in the file twice');
});

test('activity: about one person, friends only, search', async () => {
  const a = make(newFile());
  evening(a);
  a.add([
    { kind: 'online', at: T - 30 * MIN, src: 'vrcx', name: 'Ann', userId: 'usr_Ann' },
    { kind: 'moved', at: T - 20 * MIN, src: 'vrcx', name: 'Ann', userId: 'usr_Ann', type: 'private' },
    { kind: 'offline', at: T + 90 * MIN, src: 'vrcx', name: 'Ann', userId: 'usr_Ann' },
  ]); // prettier-ignore
  const ann = await a.page({ ...ALL, person: { name: 'Ann', userId: '' } }, none);
  assert.deepEqual(lines(ann), [
    'Ann|came online|',
    'Ann|went to a private world|',
    'Ann|was already in Club|',
    'Ann|booped you|',
    'Ann|went offline|was online for 2h 0m',
  ]);
  assert.equal(ann.person.times, 1);
  assert.equal(Math.round(ann.person.togetherMs / MIN), 60, 'until you left');
  assert.equal(ann.person.lastWorld, 'Club');

  const friends = await a.page({ ...ALL, show: 'mine', friendsOnly: true }, (n) => n === 'Cid');
  assert.deepEqual(lines(friends).map((l) => l.split('|')[0]), ['', 'Cid', 'Cid', '']); // prettier-ignore
  assert.equal((await a.page({ ...ALL, search: 'home' }, none)).rows.length, 1);
  const few = await a.page({ ...ALL, limit: 2 }, none);
  assert.equal(few.rows.length, 2);
  assert.equal(few.more, true);
  a.dispose();
});

test('activity: old lines go, a deleted log stays empty, off notes nothing', async () => {
  const file = newFile();
  let a = make(file);
  evening(a);
  a.add([{ kind: 'closed', at: T - 31 * DAY, src: 'log' }]);
  assert.equal((await a.page(ALL, none)).rows.length, EVENING.length, 'too old');
  await a.clear();
  assert.equal((await a.page(ALL, none)).total, 0);
  evening(a);
  assert.equal((await a.page(ALL, none)).total, 0, 'does not come back');
  a.dispose();
  a = make(file);
  evening(a);
  assert.equal((await a.page(ALL, none)).total, 0, 'nor after a restart');
  a.add([{ kind: 'closed', at: T + 6 * 60 * MIN, src: 'log' }]);
  assert.equal((await a.page(ALL, none)).total, 1, 'new things do');
  a.setEnabled(false);
  a.add([{ kind: 'closed', at: T + 7 * 60 * MIN, src: 'log' }]);
  assert.equal((await a.page(ALL, none)).total, 1);
  a.dispose();
  // Ten days later, kept for a week.
  a = make(file, T + 10 * DAY, 7);
  assert.equal((await a.page(ALL, none)).total, 0);
  a.dispose();
  await wait(50);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('closed'), 'also gone from the file');
});

test('activity: a broken line does not cost the rest', async () => {
  const file = newFile();
  fs.writeFileSync(file, `{"kind":"closed","at":${T},"src":"log"}\n{"kind":"clo\nnull\n5\n`);
  const a = make(file);
  assert.equal((await a.page(ALL, none)).total, 1);
  a.dispose();
});

test('activity: VRCX and the login do not tell the same twice', async () => {
  const a = make(newFile());
  const ev = (kind, at, src, world) => ({ kind, at, src, name: 'Ann', userId: 'usr_ann', world });
  a.add([ev('online', T, 'account'), ev('online', T + 2000, 'vrcx', 'Club')]);
  a.add([ev('moved', T + 5000, 'vrcx', 'Club'), ev('moved', T + 5500, 'account', 'Club')]);
  a.add([ev('moved', T + 9000, 'account', 'Home')]);
  a.add([ev('moved', T + 9000, 'account', 'Pub')]);
  assert.equal((await a.page(ALL, none)).total, 4);
  a.dispose();
});

test('activity: online times are only shown when they are certain', () => {
  const ev = (kind, at) => ({ kind, at, src: 'account', name: 'Ann', userId: 'usr_ann' });
  const note = (events) => activityNote(activityPage(events, ALL, none, T + 3 * DAY).rows[0]);
  const start = { kind: 'start', at: T + 20 * MIN, src: 'account' };
  assert.equal(note([ev('online', T), ev('offline', T + 45 * MIN)]), 'was online for 45m');
  assert.equal(note([ev('online', T), start, ev('offline', T + 45 * MIN)]), '', 'app was closed');
  assert.equal(note([ev('online', T), ev('offline', T + 2 * DAY)]), '');
});

test('activity: the table for Excel', () => {
  const csv = activityCsv([
    { kind: 'me', at: T, src: 'log', world: 'Club, "the" one', type: 'public' },
    { kind: 'join', at: T + MIN, src: 'log', name: '=SUM(A1)', world: 'Club' },
    { kind: 'out', at: T + 30 * MIN, src: 'log' },
  ]);
  assert.deepEqual(csv.replace('\uFEFF', '').trim().split('\r\n'), [
    'Date,Time,What,Who,World,World type,Minutes,Text',
    '2026-12-24,20:00:00,You entered a world,,"Club, ""the"" one",public,30,',
    "2026-12-24,20:01:00,Joined your world,'=SUM(A1),Club,,,",
  ]);
});

test('activity: what kind of world it is', () => {
  const g = (t) => `wrld_a:1~group(grp_x)~groupAccessType(${t})~region(eu)`;
  const kinds = {
    'wrld_a:1~region(eu)': 'public',
    'wrld_a:1': 'public',
    'wrld_a:1~hidden(usr_x)~region(eu)': 'friends+',
    'wrld_a:1~friends(usr_x)': 'friends',
    'wrld_a:1~private(usr_x)': 'invite',
    'wrld_a:1~private(usr_x)~canRequestInvite': 'invite+',
    [g('public')]: 'group public',
    [g('plus')]: 'group+',
    [g('members')]: 'group',
    private: 'private',
    traveling: '',
    offline: '',
    '': '',
  };
  for (const [location, kind] of Object.entries(kinds)) assert.equal(placeType(location), kind);
  assert.ok(VrchatLog);
});

test('activity: VRCX gives its history once, then what is new', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-activity-'));
  const db = new DatabaseSync(path.join(dir, 'VRCX.sqlite3'));
  db.exec(`CREATE TABLE cookies (key TEXT, value TEXT);
    INSERT INTO cookies VALUES ('default', 'secret');
    CREATE TABLE usrme_friend_log_current (user_id TEXT, display_name TEXT);
    CREATE TABLE usrme_feed_online_offline (id INTEGER PRIMARY KEY, created_at TEXT, user_id TEXT, display_name TEXT, type TEXT, location TEXT, world_name TEXT);
    CREATE TABLE usrme_feed_gps (id INTEGER PRIMARY KEY, created_at TEXT, user_id TEXT, display_name TEXT, location TEXT, world_name TEXT);
    CREATE TABLE usrme_friend_log_history (id INTEGER PRIMARY KEY, created_at TEXT, type TEXT, user_id TEXT, display_name TEXT, previous_display_name TEXT);
    INSERT INTO usrme_friend_log_current VALUES ('usr_ann', 'Ann');`);
  const at = (min) => new Date(T + min * MIN).toISOString();
  const online = (type, min) =>
    db
      .prepare(
        "INSERT INTO usrme_feed_online_offline (created_at, user_id, display_name, type, location, world_name) VALUES (?, 'usr_ann', 'Ann', ?, '', '')",
      )
      .run(at(min), type);
  const gps = (location, world, min) =>
    db
      .prepare(
        "INSERT INTO usrme_feed_gps (created_at, user_id, display_name, location, world_name) VALUES (?, 'usr_ann', 'Ann', ?, ?)",
      )
      .run(at(min), location, world);
  online('Online', -40 * 24 * 60); // too long ago
  online('Online', -30);
  gps('wrld_a:1~hidden(usr_x)', 'Club', -25);
  gps('private', '', -20);
  db.prepare(
    "INSERT INTO usrme_friend_log_history (created_at, type, user_id, display_name, previous_display_name) VALUES (?, 'DisplayName', 'usr_ann', 'Ann', 'Annie'), (?, 'TrustLevel', 'usr_ann', 'Ann', '')",
  ).run(at(-10), at(-9));

  const log = make(newFile());
  const batches = [];
  const alerts = [];
  const w = new VrcxWatch({
    onPresence: (p) => alerts.push(p.name),
    onActivity: (e) => {
      batches.push(e.length);
      log.add(e);
    },
    dir,
    running: () => true,
    now: () => T,
  });
  w.setEnabled(true);
  await until(() => w.status().state === 'on', 'VRCX is read');
  assert.deepEqual(batches, [], 'without the log no history is read');
  w.setHistory(30);
  await until(() => batches.length === 1, 'the history');
  assert.deepEqual(lines(await log.page(ALL, none)), [
    'Ann|came online|',
    'Ann|went to Club|friends+',
    'Ann|went to a private world|',
    'Ann|has a new name (was Annie)|',
  ]);
  online('Offline', 0);
  await until(async () => (await w.tick(), batches.length === 2), 'what is new');
  assert.deepEqual(batches, [4, 1]);
  assert.deepEqual(alerts, ['Ann'], 'the alert still comes, once');
  // An older VRCX without the worlds: the rest goes on.
  db.exec('DROP TABLE usrme_feed_gps');
  online('Online', 0);
  await until(async () => (await w.tick(), batches.length === 3), 'without worlds');
  w.dispose();
  log.dispose();
  db.close();
});

test('activity: the login tells where friends go', async () => {
  const v = await standIn();
  const back = redirect(v.port);
  const got = [];
  const vault = { seal: (s) => s, open: (s) => s };
  const file = newFile();
  fs.writeFileSync(file, COOKIE);
  const l = new VrchatLogin({
    file,
    vault,
    agent: 'Test/1.0 (test)',
    openWindow: () => null,
    onPresence: () => {},
    onNotice: () => {},
    onActivity: (e) => got.push([e.kind, e.name, e.world, e.type].filter(Boolean).join(' ')),
    offlineWaitMs: 60,
    worldGapMs: 5,
  });
  try {
    await l.setEnabled(true);
    await until(() => l.status().state === 'in' && v.sockets.size, 'connected');
    const go = (id, location, world) =>
      v.say('friend-location', { userId: id, location, ...(world && { world }), user: {} });
    go('usr_ann', 'traveling');
    go('usr_ann', 'wrld_club:1~friends(usr_x)');
    go('usr_ann', 'wrld_club:1~friends(usr_x)');
    await until(() => got.length === 2, 'the world is asked for');
    go('usr_ann', 'private');
    go('usr_ann', 'wrld_pub:7~region(eu)', { name: 'The Pub' });
    v.say('friend-online', { userId: 'usr_bea', location: 'wrld_club:2', user: { displayName: 'Bea' } }); // prettier-ignore
    v.say('friend-delete', { userId: 'usr_cid' });
    v.say('friend-offline', { userId: 'usr_ann' });
    await until(() => got.includes('offline Ann'), 'offline');
    assert.deepEqual(got.sort(), [
      'moved Ann Club friends',
      'moved Ann The Pub public',
      'moved Ann private',
      'moved Bea Club public',
      'offline Ann',
      'online Bea',
      'start',
      'unfriend Cid',
    ]);
    assert.equal(v.calls.filter((c) => c.includes('/worlds/')).length, 1, 'asked once');
  } finally {
    l.dispose();
    back();
    v.close();
  }
});
