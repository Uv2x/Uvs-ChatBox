// Movement Sounds detector: VRChat movement parameters -> walk / run / jump…
// Runs against the compiled output (`npm test` builds first).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { MotionDetector } = require(path.join(__dirname, '..', 'dist', 'main', 'motion.js'));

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

test('motion: walking starts and stops the loop', async () => {
  const { d, moves } = detector();
  d.feed(P + 'Grounded', 'true');
  d.feed(P + 'VelocityZ', '1.6');
  await wait(180);
  assert.deepEqual(moves, ['walk']);
  d.feed(P + 'VelocityZ', '0');
  await wait(320);
  assert.deepEqual(moves, ['walk', 'still']);
  d.dispose();
});

test('motion: running uses the run speed setting', async () => {
  const { d, moves } = detector({ runSpeed: 3 });
  d.feed(P + 'VelocityX', '2.4');
  d.feed(P + 'VelocityZ', '2.4'); // ~3.4 m/s
  await wait(180);
  assert.deepEqual(moves, ['run']);
  assert.equal(d.getState().move, 'run');
  d.dispose();
});

test('motion: VRChat going quiet mid-walk stops the loop', async () => {
  const { d, moves } = detector();
  d.feed(P + 'VelocityZ', '1.6');
  await wait(180);
  d.stopIfSilent(1000); // still talking to us
  assert.deepEqual(moves, ['walk']);
  d.stopIfSilent(100);
  assert.deepEqual(moves, ['walk', 'still']);
  d.stopIfSilent(0); // already still: nothing to stop
  assert.deepEqual(moves, ['walk', 'still']);
  // Walking on afterwards works.
  d.feed(P + 'VelocityZ', '1.6');
  await wait(180);
  assert.deepEqual(moves, ['walk', 'still', 'walk']);
  d.dispose();
});

test('motion: one noisy frame does not start the loop', async () => {
  const { d, moves } = detector();
  d.feed(P + 'VelocityZ', '1.5');
  await wait(40);
  d.feed(P + 'VelocityZ', '0');
  await wait(200);
  assert.deepEqual(moves, []);
  d.dispose();
});

test('motion: jump and landing, but a fall is not a jump', async () => {
  const { d, onces } = detector();
  d.feed(P + 'VelocityY', '3');
  d.feed(P + 'Grounded', 'false');
  assert.deepEqual(onces, ['jump']);
  await wait(400);
  d.feed(P + 'VelocityY', '0');
  d.feed(P + 'Grounded', 'true');
  assert.deepEqual(onces, ['jump', 'land']);

  // Walking off a ledge: leaves the ground going down.
  d.feed(P + 'VelocityY', '-2');
  d.feed(P + 'Grounded', 'false');
  assert.deepEqual(onces, ['jump', 'land']);
  d.dispose();
});

test('motion: avatar parameter plays when it turns on, not on avatar load', async () => {
  const { d, onces } = detector({ custom: [{ param: 'Dance' }] });
  d.feed(P + 'Dance', 'false');
  d.feed(P + 'Dance', 'true');
  assert.deepEqual(onces, ['custom:Dance']);
  d.feed(P + 'Other', 'true'); // not on the list
  d.feed('/avatar/change', 'avtr_x');
  d.feed(P + 'Dance', 'true'); // just the new avatar's state
  assert.deepEqual(onces, ['custom:Dance']);
  d.dispose();
});
