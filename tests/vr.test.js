// SteamVR helpers + Movement Sounds avatar-change handling.
// Runs against the compiled output (`npm test` builds first). Nothing here
// starts PowerShell, SteamVR or tasklist.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist', 'main');
const { MotionDetector } = require(path.join(dist, 'motion.js'));
const { vrserverListed, notifyRequest, STEAMVR_NOT_RUNNING } = require(
  path.join(dist, 'vrNotify.js'),
);

const P = '/avatar/parameters/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function detector(cfg = {}) {
  const d = new MotionDetector(() => ({ runSpeed: 3, custom: [], ...cfg }));
  const moves = [];
  const onces = [];
  d.on('move', (m) => moves.push(m));
  d.on('once', (id) => onces.push(id));
  return { d, moves, onces };
}

test('vr: tasklist output -> SteamVR running', () => {
  assert.equal(vrserverListed('"vrserver.exe","1234","Console","1","45,000 K"\r\n'), true);
  assert.equal(vrserverListed('"VRServer.EXE","1234","Console","1","45,000 K"'), true);
  assert.equal(
    vrserverListed('INFO: No tasks are running which match the specified criteria.\r\n'),
    false,
  );
  assert.equal(vrserverListed(''), false);
  assert.equal(STEAMVR_NOT_RUNNING, 'SteamVR not running');
});

test('vr: toast request is one line and keeps emoji', () => {
  const text = '🔋 Left controller battery 15%\nsecond\tline';
  const line = notifyRequest('C:\\Steam\\steamapps\\common\\SteamVR\\bin\\win64', 6000, text);
  assert.ok(!/[\r\n]/.test(line), 'no line breaks in the request');
  const parts = line.split('\t');
  assert.equal(parts.length, 3);
  assert.equal(parts[0], 'C:\\Steam\\steamapps\\common\\SteamVR\\bin\\win64');
  assert.equal(parts[1], '6000');
  assert.equal(Buffer.from(parts[2], 'base64').toString('utf8'), text);
});

test('motion: avatar change while sitting does not play "sit"', () => {
  const { d, onces } = detector();
  d.feed('/avatar/change', 'avtr_x');
  d.feed(P + 'Seated', 'true'); // just the new avatar's current pose
  assert.deepEqual(onces, []);
  assert.equal(d.getState().seated, true); // still tracked, only silent
  d.dispose();
});

test('motion: avatar change while crouched does not play "crouch"', () => {
  const { d, onces } = detector();
  d.feed('/avatar/change', 'avtr_x');
  d.feed(P + 'Upright', '0.3');
  assert.deepEqual(onces, []);
  assert.equal(d.getState().crouched, true);
  d.dispose();
});

test('motion: sitting and crouching still play outside the settle window', () => {
  const { d, onces } = detector();
  d.feed(P + 'Seated', 'true');
  d.feed(P + 'Seated', 'false');
  d.feed(P + 'Upright', '0.3');
  assert.deepEqual(onces, ['sit', 'crouch']);
  d.dispose();
});

test('motion: turning the feature off stops the loop and forgets the walk', async () => {
  const { d, moves } = detector();
  d.feed(P + 'VelocityZ', '1.6');
  await wait(180);
  assert.deepEqual(moves, ['walk']);
  d.setEnabled(false);
  assert.deepEqual(moves, ['walk', 'still']);
  assert.equal(d.getState().move, 'still');
  assert.equal(d.getState().heard, false);
  // Turning it back on doesn't resume anything by itself.
  d.setEnabled(true);
  await wait(180);
  assert.deepEqual(moves, ['walk', 'still']);
  d.dispose();
});
