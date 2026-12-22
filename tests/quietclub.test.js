// Quiet in Clubs, Avatar Counters and shortcuts: the decisions behind them.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist');
const { CLUB_DEFAULT, clubState, markWorld, parseWords } = require(
  path.join(dist, 'shared', 'clubs.js'),
);
const { countersLine, forSession, paramName } = require(path.join(dist, 'shared', 'counters.js'));
const { PressGate, hotkeyList, hotkeyText, readHotkey } = require(
  path.join(dist, 'shared', 'hotkeys.js'),
);
const { AvatarCounters } = require(path.join(dist, 'main', 'avatarCounters.js'));
const { formatChatbox } = require(path.join(dist, 'main', 'formatter.js'));

const on = { ...CLUB_DEFAULT, enabled: true };

test('clubs: whole words in the name, any font, case or punctuation', () => {
  for (const name of ['CLUB ORION', 'Neon-Club!', '𝐂𝐥𝐮𝐛 Nova', "DJ's Place", 'The Dance Floor'])
    assert.equal(clubState(name, on).quiet, true, name);
  for (const name of ['The Black Cat', 'Clubhouse', 'Adjust Me', 'Brave World', ''])
    assert.equal(clubState(name, on).quiet, false, name);
  assert.equal(clubState('CLUB ORION', on).word, 'club');
  assert.equal(clubState('CLUB ORION', { ...on, enabled: false }).quiet, false);
  assert.equal(clubState('夜のクラブ街', { ...on, words: ['クラブ'] }).quiet, true);
});

test('clubs: a world you marked wins over the words, both ways', () => {
  const golf = markWorld(on, 'Golf Club', false);
  assert.equal(clubState('Golf Club', golf).quiet, false);
  assert.equal(clubState('CLUB ORION', golf).quiet, true);
  const back = markWorld(golf, 'golf club', true);
  assert.deepEqual([back.clubs, back.notClubs], [['golf club'], []]);
  assert.equal(clubState('Golf Club', back).quiet, true);
  // Names without letters aren't all the same world.
  assert.equal(clubState('☾', markWorld(on, '★★★', true)).quiet, false);
});

test('clubs: the word list ignores blanks and repeats', () => {
  assert.deepEqual(parseWords('club, Rave,,\n dj , CLUB, !!'), ['club', 'Rave', 'dj']);
});

const BOOP = '/avatar/parameters/Boop';
function counting(list) {
  const c = new AvatarCounters(() => list);
  const hits = [];
  c.on('hit', (ids) => hits.push(...ids));
  return { c, hits };
}

test('counters: one per touch, not one per message', () => {
  const { c, hits } = counting([{ id: 'a', text: 'x', param: 'Boop', perSession: false }]);
  c.feed(BOOP, 'true', 1000);
  c.feed(BOOP, 'true', 1100);
  c.feed(BOOP, 'false', 1200);
  c.feed(BOOP, 'true', 1300); // flickered: still the same touch
  c.feed(BOOP, 'false', 1400);
  c.feed(BOOP, 'true', 3000);
  c.feed('/avatar/parameters/Other', 'true', 3000);
  assert.deepEqual(hits, ['a', 'a']);
});

test('counters: a proximity sensor hovering around the line counts once', () => {
  const { c, hits } = counting([{ id: 'a', text: 'x', param: 'Boop', perSession: false }]);
  [0.1, 0.6, 0.45, 0.55, 0.4, 0.7].forEach((v, i) => c.feed(BOOP, String(v), 1000 + i * 1000));
  assert.equal(hits.length, 1);
  c.feed(BOOP, '0', 9000);
  c.feed(BOOP, '1', 10_000);
  assert.equal(hits.length, 2);
});

test('counters: what a new avatar starts with is not a touch', () => {
  const { c, hits } = counting([{ id: 'a', text: 'x', param: 'Boop', perSession: false }]);
  c.feed('/avatar/change', 'avtr_x', 1000);
  c.feed(BOOP, 'true', 1200);
  assert.equal(hits.length, 0);
  c.feed(BOOP, 'false', 4000);
  c.feed(BOOP, 'true', 5000);
  assert.equal(hits.length, 1);
});

test('counters: the picker shows what just went off, without VRChat’s own', () => {
  const { c } = counting([]);
  c.feed('/avatar/parameters/VelocityX', '3', 1000);
  c.feed('/avatar/parameters/Hat', '0', 1000);
  c.feed(BOOP, 'true', 2000);
  assert.deepEqual(
    c.recent().map((p) => [p.name, p.hits]),
    [
      ['Boop', 1],
      ['Hat', 0],
    ],
  );
});

test('counters: the chatbox line, and only "this session" starts again', () => {
  const list = [
    { id: 'a', text: '👉 booped {count}x', param: 'Boop', perSession: true },
    { id: 'b', text: 'hugs', param: 'Hug', perSession: false },
    { id: 'c', text: 'not finished', param: '', perSession: false },
  ];
  assert.equal(countersLine(list, { a: 12 }), '👉 booped 12x · hugs 0');
  const v = { counts: { a: 12, b: 3 }, session: 1_000_000 };
  assert.equal(forSession(v, list, 1_000_900), v, 'the app was restarted, VRChat was not');
  assert.deepEqual(forSession(v, list, 9_000_000), { counts: { b: 3 }, session: 9_000_000 });
  assert.equal(paramName(' /avatar/parameters/VF_Boop '), 'VF_Boop');
});

test('counters: shown only when the line is on', () => {
  const settings = {
    modules: [{ id: 'counters', enabled: true, order: 1, template: '{counters}' }],
  };
  assert.equal(formatChatbox({ settings, counters: 'booped 2x' }), 'booped 2x');
  assert.equal(formatChatbox({ settings, counters: '' }), '');
});

const key = (code, keyCode, mods = '') => ({
  code,
  keyCode,
  ctrlKey: mods.includes('c'),
  altKey: mods.includes('a'),
  shiftKey: mods.includes('s'),
  metaKey: mods.includes('m'),
});

test('shortcuts: read from the keys that are down', () => {
  assert.deepEqual(readHotkey(key('KeyD', 68, 'ca')), { accel: 'Ctrl+Alt+D' });
  assert.deepEqual(readHotkey(key('KeyQ', 65, 'ca')), { accel: 'Ctrl+Alt+A' }); // AZERTY
  assert.deepEqual(readHotkey(key('F9', 120)), { accel: 'F9' });
  assert.deepEqual(readHotkey(key('Numpad4', 100, 'cs')), { accel: 'Ctrl+Shift+num4' });
  assert.equal(readHotkey(key('ControlLeft', 17, 'c')), null);
  assert.equal(hotkeyText('Ctrl+Alt+num4'), 'Ctrl + Alt + Num 4');
});

test('shortcuts: ones that would break typing or other programs are refused', () => {
  for (const k of [
    key('KeyD', 68),
    key('KeyD', 68, 's'),
    key('KeyC', 67, 'c'),
    key('F4', 115, 'a'),
    key('KeyD', 68, 'cm'),
    key('Semicolon', 186, 'ca'),
  ])
    assert.ok(readHotkey(k).problem, JSON.stringify(k));
});

test('shortcuts: all that are set, with what they run', () => {
  const s = {
    hotkeys: { clear: 'F8', pause: '' },
    voiceCommands: { commands: [{ id: 'v1', hotkey: 'F9' }, { id: 'v2' }] },
    profiles: [{ id: 'pc', hotkey: 'F10' }],
  };
  assert.deepEqual(
    hotkeyList(s).map((h) => `${h.id}=${h.accel}`),
    ['clear=F8', 'voice:v1=F9', 'profile:pc=F10'],
  );
});

test('shortcuts: a key held down counts once', () => {
  const gate = new PressGate();
  const held = [0, 500, 533, 566, 599].map((t) => gate.isNew('pause', t));
  assert.deepEqual(held, [true, false, false, false, false]);
  assert.equal(gate.isNew('pause', 2000), true);
  assert.equal(gate.isNew('clear', 2001), true);
});

test('voice actions: pausing and stopping dictation are passed on to the app', async () => {
  const { ActionEngine } = require(path.join(dist, 'main', 'engine.js'));
  const { ActionSchema } = require(path.join(dist, 'shared', 'ipcSchemas.js'));
  const state = { pinnedItems: [], variables: {} };
  const engine = new ActionEngine({}, {}, () => ({ statuses: [] }), state);
  const heard = [];
  engine.on('set-paused', (p) => heard.push(p));
  engine.on('stop-dictation', () => heard.push('stop'));
  const steps = [
    { kind: 'setPaused', paused: true },
    { kind: 'setPaused', paused: false },
    { kind: 'stopDictation' },
  ];
  for (const s of steps) assert.ok(ActionSchema.safeParse(s).success);
  await engine.runSequence(steps);
  assert.deepEqual(heard, [true, false, 'stop']);
});
