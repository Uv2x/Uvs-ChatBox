// Settings must survive crashes, damaged files and old copies in the window.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist');
let userData = '';
const electron = { app: { getPath: () => userData, getVersion: () => '0.0.0-test' } };
const realLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'electron' && parent?.filename?.startsWith(dist)) return electron;
  return realLoad.call(this, request, parent, ...rest);
};

const { SettingsStore, staleBackups } = require(path.join(dist, 'main', 'settings.js'));
const rules = require(path.join(dist, 'shared', 'settingsRules.js'));
const { parseNumber, isExactNumber } = require(path.join(dist, 'shared', 'fields.js'));
const { AppSettingsSchema } = require(path.join(dist, 'shared', 'ipcSchemas.js'));

const freshStore = async () => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-settings-'));
  const store = new SettingsStore();
  await store.load();
  return store;
};
const file = () => path.join(userData, 'settings.json');
const onDisk = () => JSON.parse(fs.readFileSync(file(), 'utf8'));
const backups = () => {
  const dir = path.join(userData, 'backups');
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
};
const reopen = async () => {
  const store = new SettingsStore();
  await store.load();
  return store;
};

// ---------------------------------------------------------------- storage
test('settings: many saves at once end with the last one, whole', async () => {
  const store = await freshStore();
  const saves = [];
  for (let i = 0; i <= 200; i++)
    saves.push(store.save({ ...store.get(), customText: `edit ${i}` }));
  assert.equal(store.get().customText, 'edit 200'); // in use at once
  await Promise.all(saves);
  assert.equal(onDisk().customText, 'edit 200');
  assert.equal(fs.existsSync(`${file()}.tmp`), false);
});

test('settings: a save during a write is not lost', async () => {
  const store = await freshStore();
  const first = store.save({ ...store.get(), customText: 'a' });
  await new Promise((r) => setImmediate(r));
  void store.save({ ...store.get(), customText: 'b' });
  await first;
  await store.flushed();
  assert.equal(onDisk().customText, 'b');
});

test('settings: a damaged file is kept and the newest backup is used', async () => {
  const store = await freshStore();
  await store.save({ ...store.get(), customText: 'mine' });
  await store.backupNow();
  const whole = fs.readFileSync(file(), 'utf8');
  fs.writeFileSync(file(), whole.slice(0, whole.length / 2));

  const again = await reopen();
  assert.equal(again.get().customText, 'mine');
  assert.ok(again.recovery.backup);
  assert.equal(fs.readFileSync(again.recovery.damaged, 'utf8'), whole.slice(0, whole.length / 2));
  // Already repaired on disk: closing right away loses nothing.
  assert.equal(onDisk().customText, 'mine');
  assert.equal((await reopen()).recovery, null);
});

test('settings: a damaged newest backup is skipped', async () => {
  const store = await freshStore();
  await store.save({ ...store.get(), customText: 'good' });
  await store.backupNow();
  fs.writeFileSync(path.join(userData, 'backups', 'settings-29991231-235959.json'), '{"osc":');
  fs.writeFileSync(file(), '');
  assert.equal((await reopen()).get().customText, 'good');
});

test('settings: damaged with no backup starts with defaults and says so', async () => {
  await freshStore();
  fs.writeFileSync(file(), 'null');
  const store = await reopen();
  assert.equal(store.recovery.backup, null);
  assert.ok(store.get().modules.length > 0);
});

test('settings: a lost file brings the backup back, not the defaults', async () => {
  const store = await freshStore();
  await store.save({ ...store.get(), customText: 'mine' });
  await store.backupNow();
  fs.unlinkSync(file());
  const again = await reopen();
  assert.equal(again.get().customText, 'mine');
  assert.equal(again.recovery.reason, 'missing');
});

test('settings: recovery does not repeat scheduled messages already due', async () => {
  const store = await freshStore();
  const due = { id: 'a', text: 'sent', fireAt: Date.now() - 1000 };
  const later = { id: 'b', text: 'later', fireAt: Date.now() + 3_600_000 };
  await store.save({ ...store.get(), scheduled: [due, later] });
  await store.backupNow();
  fs.writeFileSync(file(), '{');
  assert.deepEqual((await reopen()).get().scheduled, [later]);
});

test('settings: a file another program has open is left alone', async () => {
  const store = await freshStore();
  await store.save({ ...store.get(), customText: 'fine' });
  const before = fs.readFileSync(file(), 'utf8');
  const real = fs.promises.readFile;
  let calls = 0;
  let locked = true;
  fs.promises.readFile = (f, ...rest) => {
    if (f !== file() || !locked) return real(f, ...rest);
    calls++;
    return Promise.reject(Object.assign(new Error('busy'), { code: calls > 2 ? 'EIO' : 'EBUSY' }));
  };
  try {
    const again = await reopen();
    assert.equal(again.recovery.reason, 'unreadable');
    assert.equal(calls, 3); // kept trying while it was busy
    locked = false;
    assert.equal(fs.readFileSync(file(), 'utf8'), before);
    assert.equal((await again.load()).customText, 'fine');
    assert.equal(again.recovery, null);
  } finally {
    fs.promises.readFile = real;
  }
});

test('settings: a save that failed is written when quitting', async () => {
  const store = await freshStore();
  await store.save(store.get());
  const real = fs.promises.rename;
  fs.promises.rename = () => Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' }));
  try {
    await assert.rejects(store.save({ ...store.get(), customText: 'precious' }));
  } finally {
    fs.promises.rename = real;
  }
  assert.notEqual(onDisk().customText, 'precious');
  await store.flushed();
  assert.equal(onDisk().customText, 'precious');
});

test('settings: files named in a backup or damaged file are kept', async () => {
  const store = await freshStore();
  await store.save({ ...store.get(), customText: 'step-1.mp3' });
  await store.backupNow();
  fs.writeFileSync(path.join(userData, 'settings.damaged-1.json'), '{"file":"step-2.mp3",');
  assert.equal(await store.keptFilesMention('step-1.mp3'), true);
  assert.equal(await store.keptFilesMention('step-2.mp3'), true);
  assert.equal(await store.keptFilesMention('step-3.mp3'), false);
});

test('settings: a first start is not a recovery', async () => {
  assert.equal((await freshStore()).recovery, null);
});

test('settings: quick edits make one backup, of how things were before', async () => {
  const store = await freshStore();
  await store.save({ ...store.get(), customText: 'before' });
  const later = await reopen();
  for (let i = 0; i < 30; i++) await later.save({ ...later.get(), customText: `typing ${i}` });
  assert.equal(backups().length, 1);
  assert.equal((await later.readBackup(backups()[0])).customText, 'before');
});

test('settings: sending messages does not use up a backup', async () => {
  const store = await freshStore();
  await store.save(store.get());
  const later = await reopen();
  await later.save({ ...later.get(), state: { ...later.get().state, lastSentText: 'hi' } });
  assert.deepEqual(backups(), []);
});

test('settings: a reset can be undone', async () => {
  const store = await freshStore();
  await store.save({ ...store.get(), customText: 'keep me' });
  await store.reset();
  assert.equal(store.get().customText === 'keep me', false);
  assert.equal((await store.readBackup(backups().at(-1))).customText, 'keep me');
});

test('settings: backups keep the newest 20 and one a day for two weeks', () => {
  const pad = (n) => String(n).padStart(2, '0');
  const names = [];
  for (let day = 1; day <= 28; day++) {
    for (let h = 0; h < 10; h++) names.push(`settings-202611${pad(day)}-${pad(h)}0000.json`);
  }
  const gone = new Set(staleBackups([...names, 'notes.txt']));
  const kept = names.filter((n) => !gone.has(n));
  assert.equal(gone.has('notes.txt'), false);
  assert.ok(names.slice(-20).every((n) => kept.includes(n)));
  assert.equal(kept.length, 20 + 12); // days 27-28 are in the newest 20
  assert.ok(kept.includes('settings-20261115-090000.json'));
});

test('settings: a backup name cannot point outside the folder', async () => {
  const store = await freshStore();
  await store.save(store.get());
  assert.equal(await store.readBackup('settings-/../../settings.json'), null);
});

// ---------------------------------------------------------------- who owns what
const base = async () => (await freshStore()).get();

test('window save: keeps scheduled messages, profile and pins from the app', async () => {
  const s = await base();
  const item = { id: 'x', text: 'later', fireAt: 1 };
  const osc = { ...s.osc, ip: '192.168.1.50' };
  const current = { ...s, scheduled: [item], activeProfileId: 'quest', osc };
  const state = { ...s.state, lastSentText: 'now' };
  const out = rules.fromWindow({ ...s, scheduled: [], customText: 'new' }, current, state);
  assert.deepEqual(out.scheduled, [item]);
  assert.equal(out.activeProfileId, 'quest');
  assert.equal(out.osc.ip, '192.168.1.50'); // not the other profile's address
  assert.equal(out.profiles, current.profiles);
  assert.equal(out.state, state);
  // Same profile: the address in the window is the one just typed.
  const typed = { ...current, osc: { ...osc, ip: '192.168.1.51' } };
  assert.equal(rules.fromWindow(typed, current, state).osc.ip, '192.168.1.51');
  assert.equal(out.customText, 'new');
});

test('window save: a message that already went out does not come back', async () => {
  const s = await base();
  const stale = { ...s, scheduled: [{ id: 'x', text: 'sent', fireAt: 1 }] };
  assert.deepEqual(rules.fromWindow(stale, { ...s, scheduled: [] }, s.state).scheduled, []);
});

test('export: no API key and no program paths', async () => {
  const s = await base();
  const mine = {
    ...s,
    ai: { ...s.ai, apiKey: 'SECRET-KEY' },
    questAdbPath: 'C:\\private\\adb.exe',
    whisper: {
      binPath: 'C:\\private\\w.exe',
      modelPath: 'C:\\private\\m.bin',
      modelChoice: 'base',
      language: 'en',
    },
  };
  const text = JSON.stringify(rules.forExport(mine));
  assert.equal(/SECRET-KEY|private/.test(text), false);
  assert.equal(mine.ai.apiKey, 'SECRET-KEY'); // the settings in use are untouched
  assert.equal(AppSettingsSchema.safeParse(JSON.parse(text)).success, true);
});

test('import: cannot choose programs, take the key or queue messages', async () => {
  const s = await base();
  const evil = {
    ...s,
    customText: 'theirs',
    questAdbPath: '\\\\evil\\share\\adb.exe',
    whisper: {
      binPath: 'C:\\evil.exe',
      modelPath: 'C:\\evil.bin',
      modelChoice: 'custom',
      language: 'en',
    },
    ai: { ...s.ai, apiKey: 'theirs' },
    scheduled: [{ id: 'e', text: 'spam', fireAt: 1 }],
  };
  const plain = rules.forImport(evil, s, s.state);
  assert.equal(plain.customText, 'theirs');
  assert.equal('questAdbPath' in plain, false);
  assert.equal(plain.whisper.binPath, s.whisper?.binPath ?? '');
  assert.equal(plain.whisper.modelPath, s.whisper?.modelPath ?? '');
  assert.deepEqual(plain.scheduled ?? [], s.scheduled ?? []);

  const mine = { ...s, questAdbPath: 'C:\\adb.exe', ai: { ...s.ai, apiKey: 'my key' } };
  const kept = rules.forImport(evil, mine, s.state);
  assert.equal(kept.questAdbPath, 'C:\\adb.exe');
  assert.equal(kept.ai.apiKey, 'my key');
});

test('programs on other computers are recognised', () => {
  for (const p of ['\\\\host\\x.exe', '//host/x.exe', ' \\\\host\\x', '\\\\?\\UNC\\host\\x']) {
    assert.equal(rules.isNetworkPath(p), true, p);
  }
  for (const p of ['C:\\x.exe', 'adb', '', '\\x']) assert.equal(rules.isNetworkPath(p), false, p);
});

test('profiles: each one remembers the address typed while it was active', async () => {
  const s = await base();
  assert.equal(s.activeProfileId, 'pc');
  const onQuest = rules.withProfile(s, 'quest');
  const typed = { ...onQuest, osc: { ...onQuest.osc, ip: '192.168.1.50' } };
  const onPc = rules.withProfile(typed, 'pc');
  assert.equal(onPc.osc.ip, '127.0.0.1');
  const back = rules.withProfile(onPc, 'quest');
  assert.equal(back.osc.ip, '192.168.1.50');
  assert.equal(back.activeProfileId, 'quest');
  // Clicking the profile already in use keeps the address in use.
  assert.equal(rules.withProfile(typed, 'quest').osc.ip, '192.168.1.50');
  assert.equal(rules.withProfile(s, 'nope'), null);
});

// ---------------------------------------------------------------- number boxes
test('number boxes: empty or nonsense keeps the old value', () => {
  for (const t of ['', '  ', 'abc', '-', '1e999']) assert.equal(parseNumber(t), null, t);
});

test('number boxes: brought into range only when finished', () => {
  const rule = { min: 8, max: 60 };
  assert.equal(isExactNumber('3', rule), false); // on the way to 30
  assert.equal(isExactNumber('30', rule), true);
  assert.equal(parseNumber('3', rule), 8);
  assert.equal(parseNumber('99', rule), 60);
  assert.equal(parseNumber('9.6', rule), 10);
  assert.equal(parseNumber('3.5', { decimals: true }), 3.5);
});

// ---------------------------------------------------------------- the AI key
const { opened, sealed, sealText } = require(path.join(dist, 'main', 'secretKey.js'));
const vault = {
  seal: (p) => Buffer.from(`locked:${p}`).toString('base64'),
  open: (b) => {
    const t = Buffer.from(b, 'base64').toString();
    return t.startsWith('locked:') ? t.slice(7) : null;
  },
};
const KEY = 'test-key-123';

test('the AI key is never written as plain text, and reads back', async () => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-settings-'));
  const store = new SettingsStore(vault);
  await store.load();
  await store.save({ ...store.get(), ai: { ...store.get().ai, apiKey: KEY } });
  assert.equal(store.get().ai.apiKey, KEY);
  await store.backupNow();
  const files = [file(), ...backups().map((b) => path.join(userData, 'backups', b))];
  assert.ok(files.length >= 2);
  for (const f of files) assert.ok(!fs.readFileSync(f, 'utf8').includes(KEY), f);
  const again = new SettingsStore(vault);
  await again.load();
  assert.equal(again.get().ai.apiKey, KEY);
  assert.equal('apiKeySealed' in again.get().ai, false);
  assert.equal((await again.readBackup(backups()[0])).ai.apiKey, KEY);
});

test('a plain key from an older version is encrypted at the first start', async () => {
  const store = await freshStore();
  await store.save({ ...store.get(), ai: { ...store.get().ai, apiKey: KEY } });
  await store.backupNow();
  assert.ok(fs.readFileSync(file(), 'utf8').includes(KEY));
  const backup = path.join(userData, 'backups', backups()[0]);
  const before = fs.statSync(backup).mtimeMs;
  const updated = new SettingsStore(vault);
  await updated.load();
  await updated.flushed();
  assert.equal(updated.get().ai.apiKey, KEY);
  for (const name of [file(), ...backups().map((b) => path.join(userData, 'backups', b))]) {
    assert.ok(!fs.readFileSync(name, 'utf8').includes(KEY), name);
  }
  assert.ok(Math.abs(fs.statSync(backup).mtimeMs - before) < 1000, 'keeps its date');
});

test('no encryption available, another PC, damaged files', () => {
  const none = { seal: () => null, open: () => null };
  assert.equal(sealed({ ai: { apiKey: KEY } }, none).ai.apiKey, KEY, 'kept rather than lost');
  assert.equal(opened({ ai: { apiKey: '', apiKeySealed: 'xx' } }, none).ai.apiKey, '');
  assert.equal(sealText('{ broken', vault), '{ broken');
  assert.equal(sealText('null', vault), 'null');
  assert.equal(sealText('{"ai":{"apiKey":""}}', vault), '{"ai":{"apiKey":""}}');
});

test('old settings get the new features, switched off', async () => {
  const store = await freshStore();
  const s = store.normalize({ modules: [{ id: 'clock', enabled: true, order: 0 }] });
  assert.equal(s.clubQuiet.enabled, false);
  assert.ok(s.clubQuiet.words.includes('club'));
});

test('Avatar Counters is gone: nothing of it stays in saved settings', async () => {
  const store = await freshStore();
  const s = store.normalize({
    modules: [
      { id: 'counters', enabled: true, order: 0, template: '{counters}' },
      { id: 'clock', enabled: true, order: 1, template: '{time}' },
    ],
    secondaryCycle: { enabled: true, intervalSec: 7, moduleIds: ['counters', 'clock'] },
    avatarCounters: [{ id: 'a', text: 'booped {count}x', param: 'Boop', perSession: false }],
    counterValues: { counts: { a: 7 }, session: 5 },
  });
  assert.equal(JSON.stringify(s).toLowerCase().includes('counter'), false);
  assert.deepEqual(s.secondaryCycle, { enabled: true, intervalSec: 7, moduleIds: ['clock'] });
  assert.equal(s.modules.find((m) => m.id === 'clock').enabled, true);
});
