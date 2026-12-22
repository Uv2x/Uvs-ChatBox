// Finding SteamVR (steamVrPath.ts). Everything happens in temp folders with a
// dummy openvr_api.dll: nothing here needs Steam or looks at this PC's own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist', 'main');
const { createRuntimeFinder, parseLibraryFolders, parseSteamFolders, parseVrPath } = require(
  path.join(dist, 'steamVrPath.js'),
);
const vrActivity = require(path.join(dist, 'vrActivity.js'));

const windowsOnly = { skip: process.platform !== 'win32' };

/** A temp folder that is removed when the test ends. */
function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-steamvr-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Fake SteamVR in `root`; returns the folder the finder should answer. */
function installAt(root) {
  const bin = path.join(root, 'bin', 'win64');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'openvr_api.dll'), 'dummy');
  return bin;
}

const inLibrary = (library) => path.join(library, 'steamapps', 'common', 'SteamVR');

function writeVrPath(localAppData, content) {
  const dir = path.join(localAppData, 'openvr');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'openvrpaths.vrpath'),
    typeof content === 'string' ? content : JSON.stringify(content),
  );
}

function writeLibraries(steam, libraries) {
  const dir = path.join(steam, 'steamapps');
  fs.mkdirSync(dir, { recursive: true });
  const entries = libraries.map(
    (l, i) => `\t"${i}"\n\t{\n\t\t"path"\t\t"${l.replace(/\\/g, '\\\\')}"\n\t}\n`,
  );
  fs.writeFileSync(
    path.join(dir, 'libraryfolders.vdf'),
    `"libraryfolders"\n{\n${entries.join('')}}\n`,
  );
}

/** A finder that sees only what the test gives it, with a clock to move. */
function finder(sources = {}) {
  const calls = { registry: 0 };
  const clock = { now: 1_000_000 };
  const { steam = [], ...rest } = sources;
  const find = createRuntimeFinder({
    env: {},
    guesses: [],
    now: () => clock.now,
    steamFolders: async () => {
      calls.registry++;
      return steam;
    },
    ...rest,
  });
  return { find, calls, clock };
}

test('steamvr: libraryfolders.vdf, current format', windowsOnly, () => {
  const vdf = [
    '"libraryfolders"',
    '{',
    '\t"0"',
    '\t{',
    '\t\t"path"\t\t"C:\\\\Program Files (x86)\\\\Steam"',
    '\t\t"label"\t\t""',
    '\t\t"contentid"\t\t"1234567890"',
    '\t\t"apps"',
    '\t\t{',
    '\t\t\t"250820"\t\t"5550000000"',
    '\t\t}',
    '\t}',
    '\t"1"',
    '\t{',
    '\t\t"path"\t\t"D:\\\\Jeux été\\\\ゲーム"',
    '\t\t"label"\t\t"path"',
    '\t}',
    '}',
  ];
  const want = ['C:\\Program Files (x86)\\Steam', 'D:\\Jeux été\\ゲーム'];
  assert.deepEqual(parseLibraryFolders(vdf.join('\n')), want);
  assert.deepEqual(parseLibraryFolders('\uFEFF' + vdf.join('\r\n')), want);
});

test('steamvr: libraryfolders.vdf, old format', windowsOnly, () => {
  const vdf = [
    '"LibraryFolders"',
    '{',
    '\t"TimeNextStatsReport"\t\t"1600000000"',
    '\t"ContentStatsID"\t\t"-123456789"',
    '\t"1"\t\t"D:\\\\Games"',
    '\t"2"\t\t"E:\\\\"',
    '}',
  ].join('\r\n');
  assert.deepEqual(parseLibraryFolders(vdf), ['D:\\Games', 'E:\\']);
});

test('steamvr: openvrpaths.vrpath with BOM and forward slashes', windowsOnly, () => {
  const json = JSON.stringify({ config: ['C:\\x'], runtime: ['D:/VR/SteamVR', 'E:\\Zubehör'] });
  const want = ['D:\\VR\\SteamVR', 'E:\\Zubehör'];
  assert.deepEqual(parseVrPath(json), want);
  assert.deepEqual(parseVrPath('\uFEFF' + json), want);
});

test('steamvr: malformed files give no folders', () => {
  for (const text of [
    '',
    'not json',
    '{"runtime":',
    'null',
    '[]',
    '7',
    '{}',
    '{"runtime":null}',
    '{"runtime":"D:\\\\VR"}',
    '{"runtime":{"0":"D:\\\\VR"}}',
    '{"runtime":[null,5,{},"","relative/SteamVR"]}',
  ]) {
    assert.deepEqual(parseVrPath(text), [], text);
  }
  for (const text of ['', '{{{', '"path"', '"path" "D:\\\\Ga', '"path" "Games"', '"1" ""']) {
    assert.deepEqual(parseLibraryFolders(text), [], text);
  }
});

test('steamvr: registry output', windowsOnly, () => {
  assert.deepEqual(
    parseSteamFolders('\uFEFFC:\\Program Files (x86)\\Steam\r\n\r\nd:/spiele-ü/steam\r\n'),
    ['C:\\Program Files (x86)\\Steam', 'd:\\spiele-ü\\steam'],
  );
  assert.deepEqual(parseSteamFolders(''), []);
});

test('steamvr: each source is used in order of trust', async (t) => {
  const dir = tempDir(t);
  const [fromEnv, fromVrPath, steam, library, guess] = [
    'env',
    'vrpath',
    'steam',
    'lib',
    'guess',
  ].map((n) => path.join(dir, n));
  writeVrPath(dir, { runtime: [path.join(dir, 'gone'), fromVrPath] });
  writeLibraries(steam, [steam, library]);
  const want = [
    [fromEnv, installAt(fromEnv)],
    [fromVrPath, installAt(fromVrPath)],
    [inLibrary(steam), installAt(inLibrary(steam))],
    [inLibrary(library), installAt(inLibrary(library))],
    [guess, installAt(guess)],
  ];
  const sources = {
    env: { OPENVR_RUNTIME: fromEnv, LOCALAPPDATA: dir },
    steam: [steam],
    guesses: [guess],
  };
  for (const [i, [root, bin]] of want.entries()) {
    const f = finder(sources);
    assert.equal(await f.find(), bin);
    // The registry (PowerShell) is only asked once the first two found nothing.
    assert.equal(f.calls.registry, i < 2 ? 0 : 1);
    fs.rmSync(root, { recursive: true });
  }
  assert.equal(await finder(sources).find(), null);
});

test('steamvr: found under non-English folder names', async (t) => {
  const dir = tempDir(t);
  const library = path.join(dir, 'Spiele-Ü ゲーム 🎮');
  const bin = installAt(inLibrary(library));
  const steam = path.join(dir, 'Стим');
  writeLibraries(steam, [library]);
  assert.equal(await finder({ steam: [steam] }).find(), bin);

  writeVrPath(dir, '\uFEFF' + JSON.stringify({ runtime: [inLibrary(library)] }));
  const f = finder({ env: { LOCALAPPDATA: dir } });
  assert.equal(await f.find(), bin);
  assert.equal(f.calls.registry, 0);
});

test('steamvr: a miss is checked again after a minute', async (t) => {
  const steam = path.join(tempDir(t), 'steam');
  const f = finder({ steam: [steam] });
  assert.equal(await f.find(), null);
  const bin = installAt(inLibrary(steam));
  f.clock.now += 59_000;
  assert.equal(await f.find(), null, 'still remembered');
  f.clock.now += 1_000;
  assert.equal(await f.find(), bin);
  assert.equal(f.calls.registry, 1, 'the Steam folder is remembered');
});

test('steamvr: Steam itself installed later is noticed too', async (t) => {
  const steam = path.join(tempDir(t), 'steam');
  const answers = [Promise.reject(new Error('no PowerShell')), Promise.resolve([steam])];
  const f = finder({ steamFolders: () => answers.shift() });
  assert.equal(await f.find(), null);
  const bin = installAt(inLibrary(steam));
  f.clock.now += 60_000;
  assert.equal(await f.find(), null, 'PowerShell is not started every minute');
  assert.equal(answers.length, 1);
  f.clock.now += 14 * 60_000;
  assert.equal(await f.find(), bin);
});

test('steamvr: a hit is cached until the folder disappears', async (t) => {
  const dir = tempDir(t);
  const [first, second] = [path.join(dir, 'a'), path.join(dir, 'b')];
  const f = finder({ guesses: [first, second] });
  const secondBin = installAt(second);
  assert.equal(await f.find(), secondBin);
  const firstBin = installAt(first);
  assert.equal(await f.find(), secondBin, 'no new search while it is still there');
  assert.equal(f.calls.registry, 1);
  fs.rmSync(second, { recursive: true });
  assert.equal(await f.find(), firstBin, 'searched again straight away');
  fs.rmSync(first, { recursive: true });
  assert.equal(await f.find(), null);
});

test('steamvr: simultaneous callers share one search', async (t) => {
  const steam = path.join(tempDir(t), 'steam');
  const bin = installAt(inLibrary(steam));
  let searches = 0;
  let release;
  const gate = new Promise((r) => (release = r));
  const f = finder({
    steamFolders: async () => {
      searches++;
      await gate;
      return [steam];
    },
  });
  const calls = [f.find(), f.find()];
  await new Promise((r) => setTimeout(r, 30)); // the search is under way
  calls.push(f.find());
  release();
  assert.deepEqual(await Promise.all(calls), [bin, bin, bin]);
  assert.equal(searches, 1);
});

test('steamvr: vrActivity still exports findRuntimeDir', () => {
  assert.equal(typeof vrActivity.findRuntimeDir, 'function');
});
