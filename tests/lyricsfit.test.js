// Lyrics that match the song's version: LRCLib's times belong to one
// recording. LRCLib is faked; nothing touches the network.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { fitLines, LyricsService } = require(
  path.join(__dirname, '..', 'dist', 'main', 'lyrics.js'),
);

const lines = [
  { atSec: 10, text: 'a' },
  { atSec: 100, text: 'b' },
];

test('synced lines fit the version that is playing', () => {
  const times = (...args) => fitLines(lines, ...args)?.map((l) => l.atSec) ?? null;
  assert.deepEqual(times(200, 200, 'Song'), [10, 100]);
  assert.deepEqual(times(200, 230, 'Song (Official Video)'), [10, 100], 'a video with an outro');
  assert.equal(times(200, 170, 'Song'), null, 'shorter: another version');
  assert.equal(times(200, 260, 'Song'), null);
  assert.deepEqual(times(200, 160, 'Song (sped up)'), [8, 80]);
  assert.deepEqual(times(200, 250, 'Song - Slowed + Reverb'), [12.5, 125]);
  assert.equal(times(200, 600, 'Song slowed'), null, 'not the same song at all');
  assert.deepEqual(times(200, null, 'Song'), [10, 100], 'length unknown');
  assert.deepEqual(times(null, 170, 'Song'), [10, 100]);
});

function lrclib(t, get, search) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const kind = String(url).includes('/api/search') ? 'search' : 'get';
    calls.push(kind);
    const body = kind === 'search' ? search : get;
    return { ok: !!body, status: body ? 200 : 404, json: async () => body };
  });
  return calls;
}
const hit = (duration, synced) => ({
  artistName: 'Artist',
  trackName: 'Song',
  duration,
  plainLyrics: 'words',
  syncedLyrics: synced ? `[00:10.00]${synced}` : null,
});

test('words without times do not end the search for synced ones', async (t) => {
  const calls = lrclib(t, hit(200), [hit(200), hit(203, 'found'), hit(300, 'too long')]);
  const track = await new LyricsService().fetch('Artist', 'Song', 200);
  assert.deepEqual(calls, ['get', 'search']);
  assert.equal(track.synced[0].text, 'found');
});

test('only plain words anywhere: they are kept as the answer', async (t) => {
  lrclib(t, hit(200), []);
  const track = await new LyricsService().fetch('Artist', 'Song', 200);
  assert.deepEqual([track.synced.length, track.plain], [0, 'words']);
});

test('the wrong version is skipped for the right one', async (t) => {
  lrclib(t, hit(260, 'long one'), [hit(260, 'long one'), hit(201, 'right')]);
  const track = await new LyricsService().fetch('Artist', 'Song', 200);
  assert.equal(track.synced[0].text, 'right');
});

test('a sped-up upload gets stretched times, also from the search', async (t) => {
  lrclib(t, null, [hit(200, 'fast')]);
  const track = await new LyricsService().fetch('Artist', 'Song (Sped Up)', 160);
  assert.deepEqual(track.synced, [{ atSec: 8, text: 'fast' }]);
});

test('two versions of a song are remembered apart', async (t) => {
  lrclib(t, hit(200, 'line'), null);
  const svc = new LyricsService();
  assert.equal((await svc.fetch('Artist', 'Song', 200)).synced.length, 1);
  assert.equal(await svc.fetch('Artist', 'Song', 100), null);
});
