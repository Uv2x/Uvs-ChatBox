// Quiet in Clubs and shortcuts: the decisions behind them.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist');
const { CLUB_DEFAULT, clubState, markWorld, parseWords } = require(
  path.join(dist, 'shared', 'clubs.js'),
);
const { PressGate, hotkeyList, hotkeyText, readHotkey } = require(
  path.join(dist, 'shared', 'hotkeys.js'),
);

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
