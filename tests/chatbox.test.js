// What goes into the chatbox: text effects, VRChat's limits, pins taking
// turns, scheduled messages, and what unpinning and clearing leave behind.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dist = (...p) => require(path.join(__dirname, '..', 'dist', ...p));
const { applyTextEffects } = dist('shared', 'textEffects.js');
const { clampChatbox, styleChatbox, countLines, pillChatbox, pillWay, chatboxRoom, PILL_ENDINGS } =
  dist('shared', 'chatboxText.js');
const { PinRotation } = dist('shared', 'pinRotation.js');
const { nextDue, isMissed } = dist('shared', 'schedule.js');
const { ActionEngine } = dist('main', 'engine.js');
const { SafetyGuard } = dist('main', 'safety.js');
const { AutoResponder } = dist('main', 'autoresponder.js');

test('text effects only apply to whole marked words', () => {
  assert.equal(applyTextEffects('*hi*'), '𝗵𝗶');
  assert.equal(applyTextEffects('say *hi* and *yo*!'), 'say 𝗵𝗶 and 𝘆𝗼!');
  assert.equal(applyTextEffects('_a_ ~b~'), '𝘢 b̶');
  assert.equal(applyTextEffects('*two words*'), '𝘁𝘄𝗼 𝘄𝗼𝗿𝗱𝘀');
  for (const same of [
    'hi~ how are you~',
    '~ hi ~',
    'snake_case_name',
    '2*3*4',
    '* a * b *',
    '***',
    '~~~',
    '*open',
    'nya~',
  ]) {
    assert.equal(applyTextEffects(same), same);
  }
});

test('the counter sees what leaves: bold letters count double', () => {
  assert.equal(styleChatbox('*abc*', { markdown: true }).length, 6);
  assert.equal(styleChatbox('*abc*', { markdown: false }), '*abc*');
  assert.equal(styleChatbox('*abc*', {}), '*abc*');
});

test('at most 9 lines and 144 units leave the app', () => {
  const ten = Array.from({ length: 10 }, (_, i) => `l${i}`).join('\n');
  assert.equal(countLines(clampChatbox(ten)), 9);
  assert.ok(clampChatbox(ten).endsWith('l8'));
  assert.equal(clampChatbox('😀'.repeat(100)), '😀'.repeat(72));
  assert.equal(clampChatbox('one\ntwo'), 'one\ntwo');
});

test('pins take turns, and a new one is shown right away for a full turn', () => {
  const pins = ['a', 'b', 'c'].map((key) => ({ key, text: key }));
  const r = new PinRotation();
  const at = (sec, list = pins) =>
    r.pick(list, { everySec: 5, shuffle: false }, sec * 1000)?.key ?? null;
  assert.equal(at(0), 'a');
  assert.equal(at(4), 'a');
  assert.equal(at(5), 'b');
  const more = [...pins, { key: 'new', text: 'new' }];
  r.show('new', 6000);
  assert.equal(at(6, more), 'new');
  assert.equal(at(10.9, more), 'new');
  assert.equal(at(11, more), 'a');
  assert.equal(at(12, more.slice(1)), 'b', 'the shown one was removed: the next takes over');
  assert.equal(at(13, more.slice(1)), 'b');
  assert.equal(at(14, []), null);
});

test('shuffle never shows the same pin twice in a row', () => {
  const pins = ['a', 'b', 'c'].map((key) => ({ key, text: key }));
  const r = new PinRotation();
  let last = null;
  for (let i = 0; i < 200; i++) {
    const { key } = r.pick(pins, { everySec: 2, shuffle: true }, i * 2000 + 2000);
    assert.notEqual(key, last);
    last = key;
  }
});

test('scheduled messages: one at a time, oldest first, and none from long ago', () => {
  const now = 1_000_000_000;
  const list = [
    { id: 'later', text: '', fireAt: now + 1 },
    { id: 'second', text: '', fireAt: now - 1000 },
    { id: 'first', text: '', fireAt: now - 2000 },
    { id: 'days', text: '', fireAt: now - 3 * 86_400_000 },
  ];
  assert.equal(nextDue(list, now).id, 'first');
  assert.equal(
    nextDue(
      list.filter((m) => m.id !== 'first'),
      now,
    ).id,
    'second',
  );
  assert.equal(nextDue([list[0], list[3]], now), null);
  assert.equal(isMissed(list[3], now), true);
  assert.equal(isMissed(list[1], now), false);
});

function engineWith(over = {}) {
  const sent = [];
  const settings = {
    statuses: [{ id: 's', label: 'Busy', icon: '', text: 'Busy' }],
    pinSentMessages: true,
    osc: { sendImmediately: true, playSound: true },
    autoResponder: { enabled: true, message: 'afk', onMute: false },
    afk: { thresholdSec: 60 },
    ...over,
  };
  const osc = {
    sendChatbox: async (text, now, sound) => void sent.push({ text, now, sound }),
    clear: async () => void sent.push({ text: '', now: true, sound: false }),
    getAudioStatus: () => ({ muted: false }),
  };
  const guard = new SafetyGuard({
    enabled: true,
    globalRatePerSec: 100,
    defaultCooldownMs: 0,
    dedupeWindowMs: 5000,
  });
  const engine = new ActionEngine(osc, guard, () => settings, {
    currentStatusId: '',
    activePhraseId: null,
    lastSentText: '',
    lastSentAt: 0,
    pinnedItems: [],
    variables: {},
  });
  const keys = () => engine.getState().pinnedItems.map((p) => p.key);
  return { engine, sent, settings, osc, keys };
}

test('keep-alive forgets a text once it is unpinned, and only then', async () => {
  const { engine } = engineWith();
  await engine.run({ kind: 'sendText', text: 'one', pinKey: 'manual:one' });
  await engine.run({ kind: 'sendText', text: 'two', pinKey: 'manual:two' });
  engine.removePin('manual:one');
  assert.equal(engine.getState().lastSentText, 'two');
  engine.removePin('manual:two');
  assert.equal(engine.getState().lastSentText, '');
});

test('clearing the chatbox unpins everything', async () => {
  const { engine, sent, keys } = engineWith();
  await engine.run({ kind: 'sendText', text: 'one' });
  await engine.run({ kind: 'clearChatbox' });
  assert.deepEqual(keys(), []);
  assert.equal(engine.getState().lastSentText, '');
  assert.deepEqual(
    sent.map((s) => s.text),
    [''],
  );
});

test('a scheduled message leaves the rotation again', async () => {
  const { engine, keys } = engineWith();
  await engine.run({ kind: 'sendText', text: 'x', pinKey: 'scheduled:1', pinForMs: 60_000 });
  await engine.run({ kind: 'setStatus', statusId: 's' });
  engine.dropExpiredPins(Date.now() + 1000);
  assert.deepEqual(keys(), ['scheduled:1', 'status:s']);
  engine.dropExpiredPins(Date.now() + 61_000);
  assert.deepEqual(keys(), ['status:s']);
});

test('a keep-alive makes no sound and never opens the keyboard', async () => {
  const { engine, sent, settings } = engineWith({ pinSentMessages: false });
  await engine.run({ kind: 'sendText', text: 'hi' });
  await engine.run({ kind: 'sendText', text: 'hi', noPin: true, bypassDedupe: true });
  settings.osc.sendImmediately = false;
  await engine.run({ kind: 'sendText', text: 'check me', noPin: true });
  assert.deepEqual(sent, [
    { text: 'hi', now: true, sound: true },
    { text: 'hi', now: true, sound: false },
    { text: 'check me', now: false, sound: true },
  ]);
  assert.equal(engine.getState().lastSentText, '', 'still in the keyboard: nothing to repeat');
});

test('a blocked send is reported, for a status too', async () => {
  const { engine } = engineWith({ pinSentMessages: false });
  assert.equal((await engine.run({ kind: 'sendText', text: 'Busy' })).ok, true);
  const again = await engine.run({ kind: 'sendText', text: 'Busy' });
  assert.deepEqual([again.ok, again.error], [false, 'duplicate']);
  assert.equal((await engine.run({ kind: 'setStatus', statusId: 's' })).ok, false);
});

test('coming back from AFK keeps your own pins', async () => {
  const { engine, settings, osc, keys } = engineWith();
  let afk = true;
  const responder = new AutoResponder(engine, { poll: async () => ({ afk }) }, osc, () => settings);
  await engine.run({ kind: 'setStatus', statusId: 's' });
  await responder.tick();
  assert.deepEqual(keys(), ['status:s', 'autoresponder']);
  afk = false;
  await responder.tick();
  assert.deepEqual(keys(), ['status:s']);
});

test('pill: the ending always fits, and a clear stays a clear', () => {
  assert.equal(pillChatbox('hi', 'a'), 'hi\n\u0003\u001f');
  assert.equal(pillChatbox('hi\n', 'b'), 'hi\v\u0003\u001f');
  assert.equal(pillChatbox('', 'a'), '');
  assert.equal(pillChatbox('  \n ', 'a'), '');
  for (const way of Object.keys(PILL_ENDINGS)) {
    for (const text of ['x'.repeat(200), '😀'.repeat(100), 'l\n'.repeat(12)]) {
      const out = pillChatbox(text, way);
      assert.ok(out.endsWith(PILL_ENDINGS[way]));
      assert.ok(out.length <= 144);
      assert.ok(out.split(/[\n\v\u2028]/).length <= 9);
    }
  }
  assert.deepEqual(chatboxRoom('a'), { units: 141, lines: 8 });
  assert.deepEqual(chatboxRoom(null), { units: 144, lines: 9 });
});

test('pill: off unless switched on, and an unknown way falls back to the first', () => {
  assert.equal(pillWay(undefined), null);
  assert.equal(pillWay({ enabled: false, way: 'b' }), null);
  assert.equal(pillWay({ enabled: true, way: 'b' }), 'b');
  assert.equal(pillWay({ enabled: true, way: 'nope' }), 'a');
});

const statusPins = {
  statuses: [
    { id: 'available', label: 'Available', text: 'here' },
    { id: 'busy', label: 'Busy', text: 'busy' },
    { id: 'sleep', label: 'Sleeping', text: 'zzz' },
  ],
};

test('a scheduled status takes the place of the others; a click joins them', async () => {
  const { engine, keys } = engineWith(statusPins);
  await engine.run({ kind: 'setStatus', statusId: 'busy' });
  await engine.run({ kind: 'sendText', text: 'mine', pinKey: 'manual:mine' });
  await engine.run({ kind: 'setStatus', statusId: 'available' });
  assert.deepEqual(keys(), ['status:busy', 'manual:mine', 'status:available']);
  await engine.run({ kind: 'setStatus', statusId: 'sleep', replace: true });
  assert.deepEqual(keys(), ['manual:mine', 'status:sleep']);
});

test('a status that was taken away is not the current one any more', async () => {
  const { engine } = engineWith(statusPins);
  const told = [];
  engine.on('status-set', (id) => told.push(id));
  await engine.run({ kind: 'setStatus', statusId: 'sleep' });
  await engine.run({ kind: 'setStatus', statusId: 'busy' });
  engine.removePin('status:busy');
  assert.equal(engine.getState().currentStatusId, 'sleep');
  engine.clearAllPins();
  assert.equal(engine.getState().currentStatusId, 'available');
  assert.deepEqual(told, ['sleep', 'busy'], 'taking one away is not a new status');
});

test('undo takes back the last message and nothing else', async () => {
  const { engine, keys } = engineWith();
  for (const text of ['A', 'B']) {
    await engine.run({ kind: 'sendText', text, pinKey: `manual:${text}` });
  }
  await engine.run({ kind: 'sendText', text: 'later', pinKey: 'scheduled:1', pinForMs: 60_000 });
  assert.equal((await engine.undoLast()).ok, true);
  assert.deepEqual(keys(), ['manual:A', 'scheduled:1']);
  await engine.undoLast();
  assert.deepEqual(keys(), ['scheduled:1']);
  assert.equal((await engine.undoLast()).ok, false);
});

test('only adding a pin may start live updates', async () => {
  const { engine } = engineWith();
  const ticks = [];
  engine.on('request-tick', (t) => ticks.push(t));
  await engine.run({ kind: 'sendText', text: 'A', pinKey: 'manual:A' });
  await engine.run({ kind: 'sendText', text: 'B', pinKey: 'manual:B' });
  engine.removePin('manual:A');
  engine.removePin('manual:B');
  assert.deepEqual(ticks, [
    { added: true },
    { added: true },
    { added: false, forgot: false },
    { added: false, forgot: true },
  ]);
});

test('without pinning, scheduled messages and the AFK line still stay up', async () => {
  const { engine, sent, keys } = engineWith({ pinSentMessages: false });
  await engine.run({ kind: 'sendText', text: 'party!', pinKey: 'scheduled:1', pinForMs: 60_000 });
  await engine.run({ kind: 'sendText', text: 'brb', pinKey: 'autoresponder' });
  assert.deepEqual(keys(), ['scheduled:1', 'autoresponder']);
  await engine.run({ kind: 'sendText', text: 'mine', pinKey: 'manual:mine' });
  assert.deepEqual(keys(), ['scheduled:1', 'autoresponder']);
  assert.deepEqual(
    sent.map((s) => s.text),
    ['mine'],
  );
});

test('a turn is over on time, and also when the clock was set back', () => {
  const { turnOver } = dist('shared', 'pinRotation.js');
  assert.equal(turnOver(10_000, 5000, 14_000), false);
  assert.equal(turnOver(10_000, 5000, 14_990), true, 'timers can be a hair early');
  assert.equal(turnOver(10_000, 5000, 15_000), true);
  assert.equal(turnOver(10_000, 5000, 9_000), true);
});
