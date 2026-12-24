// VRCX: the friends list and who comes online, from a made-up VRCX file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const main = (name) => require(path.join(__dirname, '..', 'dist', 'main', name));
const { VrcxWatch } = main('vrcx.js');
const { FriendAlerter } = main('friendAlerts.js');

/** The tables as VRCX makes them, with a login in it that must stay unread. */
function vrcxFile(file) {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE IF NOT EXISTS cookies (key TEXT PRIMARY KEY, value TEXT)');
  db.exec("INSERT OR IGNORE INTO cookies VALUES ('default', 'secret')");
  const made = new Set();
  const tables = (p) => {
    if (made.has(p)) return;
    made.add(p);
    db.exec(
      `CREATE TABLE IF NOT EXISTS ${p}_feed_online_offline (id INTEGER PRIMARY KEY, created_at TEXT, user_id TEXT, display_name TEXT, type TEXT, location TEXT, world_name TEXT, time INTEGER, group_name TEXT)`,
    );
    db.exec(
      `CREATE TABLE IF NOT EXISTS ${p}_friend_log_current (user_id TEXT PRIMARY KEY, display_name TEXT, trust_level TEXT, friend_number INTEGER)`,
    );
  };
  return {
    friend(name, p = 'usrme') {
      tables(p);
      db.prepare(`INSERT INTO ${p}_friend_log_current VALUES (?, ?, 'User', 1)`).run(
        `usr_${name.toLowerCase()}`,
        name,
      );
    },
    feed(type, name, at, p = 'usrme') {
      tables(p);
      db.prepare(
        `INSERT INTO ${p}_feed_online_offline (created_at, user_id, display_name, type, location, world_name) VALUES (?, ?, ?, ?, '', 'Club')`,
      ).run(new Date(at).toISOString(), `usr_${name.toLowerCase()}`, name, type);
    },
    close: () => db.close(),
  };
}
const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-vrcx-'));

test('VRCX: friends are known, and only what is new is told', async () => {
  const dir = folder();
  const file = vrcxFile(path.join(dir, 'VRCX.sqlite3'));
  const now = Date.UTC(2026, 11, 24, 20, 0, 0);
  file.friend('Alice');
  file.friend('Bob');
  file.feed('Online', 'Alice', now - 1000);
  // Another account, used long ago.
  file.friend('Old', 'usrother');
  file.feed('Online', 'Old', now - 9e9, 'usrother');

  const seen = [];
  let running = true;
  const w = new VrcxWatch({
    onPresence: (p) => seen.push(`${p.name} ${p.online}`),
    dir,
    running: () => running,
    now: () => now,
  });
  assert.deepEqual(w.status(), { state: 'off', friends: 0 });
  await w.tick();
  assert.equal(w.status().friends, 0, 'nothing is read while it is off');
  w.setEnabled(true);
  // setEnabled looks at once.
  for (let i = 0; i < 100 && w.status().state !== 'on'; i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(w.status(), { state: 'on', friends: 2 });
  assert.deepEqual(seen, [], 'what happened before is not news');
  assert.equal(w.isFriend('ALICE', ''), true);
  assert.equal(w.isFriend('Alice', 'usr_someone_else'), false, 'the id decides');
  assert.equal(w.isFriend('New name', 'usr_bob'), true);
  assert.equal(w.isFriend('Old', ''), false);

  file.feed('Online', 'Bob', now);
  file.feed('Offline', 'Alice', now);
  file.feed('Online', 'Late', now - 60 * 60_000);
  file.feed('Something', 'Bob', now);
  await w.tick();
  await w.tick();
  assert.deepEqual(seen.splice(0), ['Bob true', 'Alice false']);

  file.friend('Cat');
  running = false;
  await w.tick();
  assert.deepEqual(w.status(), { state: 'closed', friends: 3 });
  w.dispose();
  assert.deepEqual(w.status(), { state: 'off', friends: 0 });
  file.close();
  // Nothing was written, and no files were left next to it.
  assert.deepEqual(fs.readdirSync(dir), ['VRCX.sqlite3']);
});

test('VRCX: moved, missing or changed files', async () => {
  const dir = folder();
  const watch = new VrcxWatch({ onPresence: () => {}, dir, running: () => true });
  watch.setEnabled(true);
  const until = async (state) => {
    for (let i = 0; i < 100 && watch.status().state !== state; i++) {
      await watch.tick();
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(watch.status().state, state);
  };
  await until('missing');

  const elsewhere = path.join(folder(), 'moved.sqlite3');
  const file = vrcxFile(elsewhere);
  file.friend('Alice');
  file.close();
  fs.writeFileSync(
    path.join(dir, 'VRCX.json'),
    `\uFEFF${JSON.stringify({ VRCX_DatabaseLocation: elsewhere })}`,
  );
  await until('on');
  assert.equal(watch.status().friends, 1);

  fs.writeFileSync(path.join(dir, 'VRCX.json'), 'broken');
  fs.writeFileSync(path.join(dir, 'VRCX.sqlite3'), 'not a database at all');
  await until('error');
  watch.dispose();
});

test('VRCX in friend alerts: online, offline and who counts', () => {
  const sent = [];
  let cfg = { enabled: true, names: ['Bob'], onLeave: true, who: 'auto', vrcx: { enabled: true } };
  const now = 1_000_000_000;
  const fa = new FriendAlerter({
    config: () => cfg,
    send: (t) => sent.push(t),
    knownFriend: (name) => name === 'Alice',
    now: () => now,
  });
  const is = (name, online) => fa.onPresence({ name, userId: '', online, world: '', at: now });
  const got = () => (fa.flush(), sent.splice(0).join('|'));
  is('Alice', true);
  is('Bob', true);
  is('Cat', false);
  assert.equal(got(), '🟢 Alice and Bob are online\n⚫ Cat went offline');
  is('Alice', false);
  is('Alice', true);
  assert.equal(got(), '', 'gone and back at once');
  cfg = { ...cfg, vrcx: { enabled: true, who: 'list' } };
  is('Alice', true);
  is('Bob', true);
  assert.equal(got(), '🟢 Bob is online');
  cfg = { ...cfg, vrcx: { enabled: true, offline: false } };
  is('Alice', false);
  is('Alice', true);
  assert.equal(got(), '🟢 Alice is online');
  cfg = { ...cfg, vrcx: { enabled: false } };
  is('Alice', true);
  assert.equal(got(), '');

  // Joining a public world: VRCX's friends count, except with "my own list".
  fa.onWorld(now - 60_000, 'public');
  const join = (who) => {
    cfg = { ...cfg, who };
    for (const name of ['Alice', 'Bob', 'Zed']) {
      fa.onJoin({ name, userId: '', at: now });
      fa.onLeave({ name, userId: '', at: now - 200_000 });
    }
    return got();
  };
  assert.equal(join('auto'), '👋 Alice and Bob joined');
  assert.equal(join('friends'), '👋 Alice and Bob joined');
  assert.equal(join('list'), '👋 Bob joined');
  assert.equal(join('all'), '👋 Alice, Bob and Zed joined');
  fa.dispose();
});
