// The water reminder: counts the time in VR and nothing else.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { WaterClock, waterConfig, waterLine, WATER_DEFAULT } = require(
  path.join(__dirname, '..', 'dist', 'shared', 'water.js'),
);
const MIN = 60_000;

/** One tick a minute; `inVr(minute)` says whether SteamVR runs. */
function play(minutes, inVr, every = 30, clock = new WaterClock()) {
  const due = [];
  for (let m = 0; m <= minutes; m++) if (clock.tick(m * MIN, inVr(m), every)) due.push(m);
  return due;
}

test('on from the start, every 30 minutes in VR', () => {
  assert.deepEqual(waterConfig(undefined), { enabled: true, everyMin: 30 });
  assert.deepEqual(
    play(100, () => true),
    [30, 60, 90],
  );
  assert.deepEqual(
    play(100, () => false),
    [],
  );
});

test('time before VR does not count, a short restart of SteamVR does not reset it', () => {
  assert.deepEqual(
    play(100, (m) => m > 50),
    [80],
  );
  // Away from minute 20 to 24: those minutes don't count, the 19 before do.
  const [first] = play(60, (m) => m < 20 || m > 24);
  assert.ok(first >= 34 && first <= 36, String(first));
});

test('a real break starts the count again', () => {
  const [first] = play(100, (m) => m < 25 || m > 40);
  assert.ok(first >= 69 && first <= 71, String(first));
});

test('a PC that slept is not hours of VR', () => {
  const c = new WaterClock();
  for (let m = 0; m <= 20; m++) assert.equal(c.tick(m * MIN, true, 30), false);
  assert.equal(c.tick(500 * MIN, true, 30), false);
  assert.equal(c.tick(501 * MIN, true, 30), false);
});

test('not shown: again after five minutes, not every minute', () => {
  const c = new WaterClock();
  const due = [];
  for (let m = 0; m <= 45; m++) {
    if (c.tick(m * MIN, true, 30)) {
      due.push(m);
      c.missed(30);
    }
  }
  assert.deepEqual(due, [30, 35, 40, 45]);
});

test('damaged settings are repaired, and off stays off', () => {
  assert.deepEqual(waterConfig({ enabled: false, everyMin: 60 }), { enabled: false, everyMin: 60 });
  assert.equal(waterConfig({ everyMin: 0 }).everyMin, WATER_DEFAULT.everyMin);
  assert.equal(waterConfig({ everyMin: 'x' }).everyMin, WATER_DEFAULT.everyMin);
  assert.equal(waterConfig({ everyMin: 1 }).everyMin, 5);
  assert.equal(waterConfig({ everyMin: 9999 }).everyMin, 240);
  assert.equal(waterConfig({ enabled: 'no' }).enabled, true);
});

test('another line each time', () => {
  assert.notEqual(waterLine(0), waterLine(1));
  for (let i = 0; i < 9; i++) assert.match(waterLine(i), /^💧 /u);
});
