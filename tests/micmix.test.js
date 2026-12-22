// When the mic mix is rebuilt: which microphone it is for, and when a mix
// that died is tried again. Runs against the compiled output (`npm test`
// builds first).
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  realDefault,
  pickMic,
  retryDelay,
  triesAfter,
  mixStep,
} = require('../dist/shared/micMix.js');

const mic = (deviceId, label, groupId = `g-${deviceId}`) => ({ deviceId, label, groupId });
const defaultFor = (d, word = 'Default') => ({
  deviceId: 'default',
  label: `${word} - ${d.label}`,
  groupId: d.groupId,
});

const usb = mic('usb', 'Microphone (L80) (4c4a:4155)');
const headset = mic('headset', 'Headset (Quest)');

test('the default entry leads to the real microphone', () => {
  const all = [usb, headset];
  assert.equal(realDefault(all, defaultFor(headset)), headset);
  assert.equal(realDefault(all, defaultFor(usb, 'Standard')), usb, 'translated word');
  assert.equal(realDefault(all, { ...defaultFor(usb), groupId: '' }), usb, 'name alone');
  assert.equal(realDefault(all, { ...defaultFor(usb), label: '' }), usb, 'group alone');
  assert.equal(realDefault(all, undefined), undefined);
  assert.equal(realDefault([], defaultFor(usb)), undefined);
});

test('inputs of one sound card and equal mics are told apart', () => {
  const front = mic('front', 'Microphone (Realtek)', 'card');
  const line = mic('line', 'Line In (Realtek)', 'card');
  const boom = mic('boom', 'Headset Microphone (Realtek)', 'card');
  for (const d of [front, line, boom])
    assert.equal(realDefault([front, line, boom], defaultFor(d)), d);

  const a = mic('a', 'Microphone (USB)');
  const b = mic('b', 'Microphone (USB)');
  assert.equal(realDefault([a, b], defaultFor(b)), b);
});

test('Windows default: the key follows the real microphone', () => {
  const all = [usb, headset];
  const before = pickMic(all, defaultFor(usb), '');
  assert.deepEqual(before, { id: 'usb', key: 'usb' });
  assert.equal(pickMic(all, defaultFor(headset), '', before.key).key, 'headset');
});

test('the key stays put when only the default entry’s text changes', () => {
  const all = [usb, headset];
  for (const alias of [
    defaultFor(usb, 'Par défaut'),
    { ...defaultFor(usb), label: 'Default - Microphone (L80)' },
    { ...defaultFor(usb), label: '' },
  ])
    assert.equal(pickMic(all, alias, '', 'usb').key, 'usb');
});

test('no usable default entry keeps the microphone in use, if it is still there', () => {
  const blank = { deviceId: 'default', label: '', groupId: '' };
  for (const alias of [undefined, blank]) {
    assert.deepEqual(pickMic([usb, headset], alias, '', 'usb'), { id: 'usb', key: 'usb' });
    assert.deepEqual(pickMic([headset], alias, '', 'usb'), { id: '', key: '' });
    assert.deepEqual(pickMic([usb], alias, ''), { id: '', key: '' });
  }
});

test('a default that matches nothing listed still has a steady key', () => {
  const alias = defaultFor(mic('x', 'Microphone (Unlisted)'));
  const first = pickMic([usb, headset], alias, '');
  assert.equal(first.id, '', 'Windows chooses');
  assert.equal(pickMic([usb, headset], alias, '', first.key).key, first.key);
  assert.equal(pickMic([usb, headset], undefined, '', first.key).key, first.key);
  const other = defaultFor(mic('y', 'Microphone (Other)'));
  assert.notEqual(pickMic([usb, headset], other, '', first.key).key, first.key);
});

test('a chosen microphone: unplugged falls back to the default, and comes back', () => {
  assert.equal(pickMic([usb, headset], defaultFor(headset), 'usb').key, 'usb');
  // Unplugged: findDevice gives ''.
  assert.equal(pickMic([headset], defaultFor(headset), '', 'usb').key, 'headset');
  assert.equal(pickMic([usb, headset], defaultFor(headset), 'usb', 'headset').key, 'usb');
  // Changing the Windows default means nothing while a mic is chosen.
  assert.equal(pickMic([usb, headset], defaultFor(usb), 'usb', 'usb').key, 'usb');
});

const step = (over) =>
  mixStep({
    why: 'settings',
    key: 'A',
    liveKey: null,
    failedKey: '',
    tries: 0,
    sinceMs: 1e9,
    ...over,
  });

test('a running mix is left alone until its mic or cable changes', () => {
  for (const why of ['settings', 'devices', 'retry']) {
    assert.deepEqual(step({ why, liveKey: 'A' }), { do: 'keep' });
    assert.deepEqual(step({ why, liveKey: 'B' }), { do: 'start' });
  }
});

test('after a failure: settings wait, a planned retry or another mic goes ahead', () => {
  assert.deepEqual(step({ failedKey: 'A' }), { do: 'keep' });
  assert.deepEqual(step({ failedKey: 'A', why: 'retry', sinceMs: 0 }), { do: 'start' });
  assert.deepEqual(step({ failedKey: 'B', sinceMs: 0 }), { do: 'start' });
});

test('a device change retries, with a gap that never gets long', () => {
  const dev = (tries, sinceMs) => step({ why: 'devices', failedKey: 'A', tries, sinceMs });
  assert.deepEqual(dev(0, 100), { do: 'wait', ms: 400 });
  assert.deepEqual(dev(0, 500), { do: 'start' });
  assert.deepEqual(dev(5, 1000), { do: 'wait', ms: 4000 });
  assert.deepEqual(dev(99, 1000), { do: 'wait', ms: 4000 });
  assert.deepEqual(dev(99, 5000), { do: 'start' }, 'works even with the retries used up');
});

test('a mix that keeps dying is retried less and less, but never given up', () => {
  let tries = 0;
  const waits = [];
  for (let i = 0; i < 20; i++) {
    tries = triesAfter(tries, 1000);
    waits.push(retryDelay(tries));
    tries++;
  }
  assert.ok(waits[0] < 1000 && waits.every((ms, i) => !i || ms >= waits[i - 1]));
  assert.equal(waits.at(-1), 60_000);
  assert.equal(triesAfter(tries, 60_000), 0, 'one that ran well starts afresh');
});

test('Windows switching its default to the cable keeps the microphone in use', () => {
  const real = mic('a', 'Microphone (A)');
  const cable = mic('c', 'Microphone (Steam Streaming Microphone)');
  const isCable = (d) => d.deviceId === 'c';
  const inputs = [real, cable];
  assert.deepEqual(pickMic(inputs, defaultFor(cable), '', 'a', isCable), { id: 'a', key: 'a' });
  // Nothing running, or that mic is gone: the caller explains the problem.
  assert.equal(pickMic(inputs, defaultFor(cable), '', '', isCable).id, 'c');
  assert.equal(pickMic([cable], defaultFor(cable), '', 'a', isCable).id, 'c');
  // A microphone you picked yourself always wins.
  assert.equal(pickMic(inputs, defaultFor(cable), 'a', 'x', isCable).id, 'a');
});
