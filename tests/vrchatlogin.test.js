// The VRChat login (only in a build made for it), against a stand-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { standIn, redirect, COOKIE } = require('./vrchat-standin.js');

const main = (name) => require(path.join(__dirname, '..', 'dist', 'main', name));
const { VrchatLogin, isVrchatPage, liveNotice, loginCookies } = main('vrchatLogin.js');
const { FriendAlerter } = main('friendAlerts.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, why) {
  for (let i = 0; i < 300; i++) {
    if (what()) return;
    await wait(10);
  }
  assert.fail(`waited in vain: ${why}`);
}
/** Not real encryption, but the file must not hold the login as it is. */
const vault = {
  seal: (s) => Buffer.from(s).toString('hex'),
  open: (s) => Buffer.from(s, 'hex').toString(),
};
const newFile = () =>
  path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-login-')), 'vrchat-login.bin');

function make(file, extra = {}) {
  const got = { presence: [], notices: [], windows: [] };
  const l = new VrchatLogin({
    file,
    vault,
    agent: 'Test/1.0 (test)',
    openWindow: (login, closed) => {
      const w = { login, open: true, shown: 0, show: () => w.shown++ };
      w.close = () => {
        w.open = false;
        closed();
      };
      got.windows.push(w);
      return w;
    },
    onPresence: (p) => got.presence.push(`${p.name} ${p.online}`),
    onNotice: (n) => got.notices.push(n),
    offlineWaitMs: 120,
    retryMs: 20,
    ...extra,
  });
  return { l, got };
}

test('VRChat login: sign in, live alerts, drop, restart and sign out', async () => {
  const v = await standIn();
  const back = redirect(v.port);
  const file = newFile();
  const { l, got } = make(file);
  try {
    await l.setEnabled(true);
    assert.equal(l.status().state, 'out');
    assert.deepEqual(v.calls, [], 'VRChat hears nothing before you sign in');
    v.halfway = true;
    l.signIn();
    l.signIn();
    assert.equal(got.windows.length, 1);
    const [w] = got.windows;
    assert.equal(w.shown, 1, 'the same window comes to the front');
    w.login(['twoFactorAuth=x']);
    assert.deepEqual(v.calls, [], 'not a login yet');
    w.login([COOKIE]);
    await wait(60);
    assert.equal(l.status().state, 'waiting', 'the second step is still to come');
    assert.equal(w.open, true);
    v.halfway = false;
    w.login([COOKIE]);
    await until(() => l.status().state === 'in', 'signed in');
    assert.deepEqual(l.status(), { state: 'in', name: 'Me', friends: 3, problem: '' });
    assert.equal(w.open, false);
    assert.ok(!fs.readFileSync(file, 'utf8').includes('authcookie'), 'kept encrypted');
    assert.deepEqual(got.presence, [], 'who is online already is not news');
    assert.equal(l.isFriend('bea', ''), true);
    assert.equal(l.isFriend('Bea', 'usr_other'), false);

    await until(() => v.sockets.size === 1, 'live');
    v.say('friend-online', { userId: 'usr_bea', user: { displayName: 'Bea' } });
    v.say('friend-online', { userId: 'usr_ann', user: { displayName: 'Ann' } });
    // Changing worlds: off and on again.
    v.say('friend-offline', { userId: 'usr_ann' });
    v.say('friend-online', { userId: 'usr_ann', user: { displayName: 'Ann' } });
    v.say('friend-active', { userId: 'usr_bea', user: { displayName: 'Bea' } });
    v.say('notification', {
      id: 'not_1',
      type: 'invite',
      senderUserId: 'usr_cid',
      details: JSON.stringify({ worldName: 'Club' }),
      created_at: new Date().toISOString(),
    });
    await until(() => got.presence.length === 2, 'on and off');
    await wait(150);
    assert.deepEqual(got.presence.splice(0), ['Bea true', 'Bea false']);
    assert.equal(got.notices[0].from, 'Cid', 'named from the friends list');
    assert.equal(got.notices[0].world, 'Club');

    // The connection drops, and Cid comes online meanwhile.
    v.online = ['usr_ann', 'usr_cid'];
    v.drop();
    await until(() => got.presence.length === 1, 'caught up');
    assert.deepEqual(got.presence.splice(0), ['Cid true']);
    await until(() => l.status().state === 'in', 'back');

    await l.setEnabled(false);
    assert.equal(l.status().state, 'paused');
    await until(() => v.sockets.size === 0, 'closed');

    // After a restart the login is still there.
    const again = make(file);
    await again.l.setEnabled(true);
    await until(() => again.l.status().state === 'in', 'still signed in');
    await again.l.signOut();
    assert.equal(v.calls.at(-1), 'PUT /logout');
    assert.deepEqual(again.l.status(), {
      state: 'out',
      name: '',
      friends: 0,
      problem: '',
    });
    assert.equal(fs.existsSync(file), false);
    assert.deepEqual([...v.agents], ['Test/1.0 (test)'], 'always says who it is');
  } finally {
    l.dispose();
    back();
    v.close();
  }
});

test('VRChat login: cancelled, ended by VRChat, and not reachable', async () => {
  const v = await standIn();
  let back = redirect(v.port);
  const file = newFile();
  const { l, got } = make(file);
  try {
    await l.setEnabled(true);
    l.signIn();
    l.cancel();
    assert.equal(got.windows[0].open, false);
    got.windows[0].login([COOKIE]);
    l.signIn();
    got.windows[1].close();
    assert.equal(l.status().state, 'out', 'closed by the player');
    got.windows[1].login([COOKIE]);
    await wait(50);
    assert.equal(l.signedIn, false);
    assert.deepEqual(v.calls, []);

    l.signIn();
    got.windows[2].login([COOKIE]);
    await until(() => l.status().state === 'in', 'in');
    v.dead = true;
    v.drop();
    await until(() => l.status().state === 'out', 'ended');
    assert.match(l.status().problem, /ended the login/);
    assert.equal(fs.existsSync(file), false);
    const calls = v.calls.length;
    await wait(150);
    assert.equal(v.calls.length, calls, 'does not keep knocking');

    // Without encryption the login is not written down at all.
    v.dead = false;
    const bare = make(file, { vault: { seal: () => null, open: () => null } });
    await bare.l.setEnabled(true);
    bare.l.signIn();
    bare.got.windows[0].login([COOKIE]);
    await until(() => bare.l.status().state === 'in', 'in');
    assert.equal(fs.existsSync(file), false);
    // VRChat is down: the login stays, and it tries again.
    back();
    back = redirect(1);
    v.drop();
    await until(() => bare.l.status().state === 'offline', 'offline');
    assert.equal(bare.l.signedIn, true);
    bare.l.dispose();
  } finally {
    l.dispose();
    back();
    v.close();
  }
});

test('VRChat login: signing out leaves nothing behind', async () => {
  const v = await standIn();
  const back = redirect(v.port);
  const fsp = fs.promises;
  const { writeFile, rm } = fsp;
  const file = newFile();
  const { l, got } = make(file);
  try {
    // Signed out while the login is still being written.
    let write;
    fsp.writeFile = async (...a) => {
      await new Promise((r) => (write = r));
      return writeFile(...a);
    };
    await l.setEnabled(true);
    l.signIn();
    got.windows[0].login([COOKIE]);
    await until(() => write, 'saving');
    await l.signOut();
    write();
    await wait(80);
    fsp.writeFile = writeFile;
    assert.equal(fs.existsSync(file), false);
    assert.equal(l.status().state, 'out');
    assert.equal(l.signedIn, false);

    // The file can't be deleted: VRChat still ends the login.
    l.signIn();
    got.windows[1].login([COOKIE]);
    await until(() => l.status().state === 'in', 'in');
    fsp.rm = async () => {
      throw new Error('EBUSY');
    };
    await l.signOut();
    fsp.rm = rm;
    assert.equal(v.calls.at(-1), 'PUT /logout');

    // A file that doesn't hold a login is not sent anywhere.
    fs.writeFileSync(file, vault.seal('auth=a b\r\nX: y'));
    const calls = v.calls.length;
    const odd = make(file);
    await odd.l.setEnabled(true);
    assert.equal(odd.l.signedIn, false);
    assert.equal(v.calls.length, calls);
  } finally {
    Object.assign(fsp, { writeFile, rm });
    l.dispose();
    back();
    v.close();
  }
});

test('VRChat login: the window stays on VRChat', () => {
  for (const ok of ['https://vrchat.com/home/login', 'https://hello.vrchat.com/a'])
    assert.equal(isVrchatPage(ok), true, ok);
  for (const no of [
    'http://vrchat.com/home/login',
    'https://vrchat.com.evil.example/home/login',
    'https://evilvrchat.com/',
    'https://vrchat.com@evil.example/',
    'https://user@vrchat.com/',
    'https://vrchat.com:8443/',
    'https://accounts.google.com/',
    'file:///C:/x.html',
    'javascript:alert(1)',
    '',
  ])
    assert.equal(isVrchatPage(no), false, no);
});

test('VRChat login: what is trusted from the answers', () => {
  assert.equal(
    loginCookies(['auth=a_1; Path=/', 'twoFactorAuth=b; Path=/', 'x=y']),
    'auth=a_1; twoFactorAuth=b',
  );
  assert.equal(loginCookies(['auth=; Path=/', 'auth=a b']), '');
  assert.equal(
    liveNotice({ type: 'group.invite', senderUsername: 'A' }, () => '', 0),
    null,
  );
  assert.equal(
    liveNotice({ type: 'boop' }, () => '', 0),
    null,
    'nobody to name',
  );
});

test('VRChat login and the log tell about the same invite once', () => {
  const sent = [];
  let loggedIn = true;
  let now = 1_000_000_000;
  const fa = new FriendAlerter({
    config: () => ({ enabled: true, names: [], onLeave: true }),
    send: (t) => sent.push(t),
    loggedIn: () => loggedIn,
    now: () => now,
  });
  const raw = {
    id: 'not_1',
    type: 'invite',
    senderUsername: 'Ann',
    details: { worldName: 'Club' },
  };
  fa.onNotice(liveNotice(raw, () => '', now));
  now += 60_000;
  fa.onNotice(liveNotice(raw, () => '', now));
  assert.deepEqual(sent.splice(0), ['💌 Ann invited you to Club']);
  const on = () => (
    fa.onPresence({ name: 'Ann', userId: '', online: true, world: '', at: now }),
    fa.flush()
  );
  on();
  loggedIn = false;
  on();
  assert.deepEqual(sent, ['🟢 Ann is online']);
  fa.dispose();
});
