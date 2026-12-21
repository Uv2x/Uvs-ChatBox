// Music features: LRC parsing (instrumental breaks), title cleanup for
// LRCLib lookups, and the now-playing position estimate. Runs against the
// compiled output (`npm test` builds first).
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist', 'main');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-music-'));
const electron = { app: { getPath: () => userData, getVersion: () => '0.0.0-test' } };
const realLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'electron' && parent && parent.filename && parent.filename.startsWith(dist)) {
    return electron;
  }
  return realLoad.call(this, request, parent, ...rest);
};

const { parseLrc, cleanTitle, cleanTrack, cleanChannel, LyricsService } = require(
  path.join(dist, 'lyrics.js'),
);
const { positionNow } = require(path.join(dist, 'media.js'));

const LRC = [
  '[ar:Someone]',
  '[00:00.00]',
  '[00:12.50]First line',
  '[00:15.00]Second line',
  '[00:18.20]',
  '[00:40.00]After the break',
  '[01:02.00][01:30.00]Chorus',
].join('\n');

test('lyrics: blank LRC timestamps are kept as breaks', () => {
  const lines = parseLrc(LRC);
  assert.deepEqual(
    lines.map((l) => [l.atSec, l.text]),
    [
      [0, ''],
      [12.5, 'First line'],
      [15, 'Second line'],
      [18.2, ''],
      [40, 'After the break'],
      [62, 'Chorus'],
      [90, 'Chorus'],
    ],
  );
  const svc = new LyricsService();
  const track = { artist: 'a', title: 't', synced: lines, plain: null };
  assert.equal(svc.getCurrentLine(track, 16), 'Second line');
  // During the break the line is cleared ('' — falsy, and not null, so the
  // caller's "before the first line" fallback doesn't kick in).
  assert.equal(svc.getCurrentLine(track, 25), '');
  assert.equal(svc.getCurrentLine(track, 41), 'After the break');
});

test('lyrics: only blank markers means no synced lyrics; text wins a shared timestamp', () => {
  assert.deepEqual(parseLrc('[00:01.00]\n[00:05.00]'), []);
  const lines = parseLrc('[00:05.00]Hello\n[00:05.00]');
  assert.equal(new LyricsService().getCurrentLine({ synced: lines }, 6), 'Hello');
  // Enhanced-LRC word timings are stripped.
  assert.equal(parseLrc('[00:01.00]<00:01.00>Hi <00:01.50>there')[0].text, 'Hi there');
});

test('lyrics: YouTube tags come off the title', () => {
  assert.equal(cleanTitle('Hello (Official Video)'), 'Hello');
  assert.equal(cleanTitle('Hello (Official Music Video)'), 'Hello');
  assert.equal(cleanTitle('Hello (Lyrics)'), 'Hello');
  assert.equal(cleanTitle('Hello (Lyric Video)'), 'Hello');
  assert.equal(cleanTitle('Hello [Official Audio]'), 'Hello');
  assert.equal(cleanTitle('Hello (Audio)'), 'Hello');
  assert.equal(cleanTitle('Hello (Visualizer)'), 'Hello');
  assert.equal(cleanTitle('Dynamite (MV)'), 'Dynamite');
  assert.equal(cleanTitle('Hello | Official Video'), 'Hello');
  assert.equal(cleanTitle('Hello (feat. Someone) (Official Video)'), 'Hello');
  // Unrelated brackets stay.
  assert.equal(cleanTitle('Song (Part 2)'), 'Song (Part 2)');
  assert.equal(cleanTitle('Videotape'), 'Videotape');
});

test('lyrics: channel names and "Artist - Title" uploads', () => {
  assert.equal(cleanChannel('Adele - Topic'), 'Adele');
  assert.equal(cleanChannel('TaylorSwiftVEVO'), 'Taylor Swift');
  assert.equal(cleanChannel('AdeleVEVO'), 'Adele');
  assert.equal(cleanChannel('Radiohead'), 'Radiohead');

  assert.deepEqual(cleanTrack('AdeleVEVO', 'Adele - Hello (Official Music Video)'), {
    artist: 'Adele',
    title: 'Hello',
  });
  assert.deepEqual(cleanTrack('TaylorSwiftVEVO', 'Taylor Swift - Shake It Off'), {
    artist: 'Taylor Swift',
    title: 'Shake It Off',
  });
  // The part before the dash is the artist: split.
  assert.deepEqual(cleanTrack('Eminem', 'Eminem - Lose Yourself [Official Audio]'), {
    artist: 'Eminem',
    title: 'Lose Yourself',
  });
  // No artist reported: split.
  assert.deepEqual(cleanTrack('', 'Adele - Hello'), { artist: 'Adele', title: 'Hello' });
  // A real artist and a title that just has a dash: left alone.
  assert.deepEqual(cleanTrack('Radiohead', 'Part 1 - Intro'), {
    artist: 'Radiohead',
    title: 'Part 1 - Intro',
  });
  assert.deepEqual(cleanTrack('Adele - Topic', 'Hello'), { artist: 'Adele', title: 'Hello' });
  // Existing clean-ups still apply.
  assert.deepEqual(cleanTrack('Queen', 'Killer Queen - Remastered 2011'), {
    artist: 'Queen',
    title: 'Killer Queen',
  });
});

test('media: a playing position is advanced to now from its timestamp', () => {
  const now = 1_000_000;
  // Reported 2.5 s ago at 30.0 s → 32.5 s now.
  assert.deepEqual(
    positionNow({ playing: true, position: 30, duration: 200, positionAt: now - 2500 }, now),
    {
      position: 32.5,
      positionAt: now,
    },
  );
  // Capped at the duration.
  assert.equal(
    positionNow({ playing: true, position: 198, duration: 200, positionAt: now - 4000 }, now)
      .position,
    200,
  );
  // Paused: not advanced.
  assert.equal(
    positionNow({ playing: false, position: 30, duration: 200, positionAt: now - 60000 }, now)
      .position,
    30,
  );
  // Missing or nonsense timestamps: the reported position as-is.
  assert.deepEqual(positionNow({ playing: true, position: 30, duration: 200 }, now), {
    position: 30,
  });
  assert.deepEqual(
    positionNow({ playing: true, position: 30, duration: 200, positionAt: -62135596800000 }, now),
    { position: 30 },
  );
  assert.deepEqual(
    positionNow({ playing: true, position: 30, duration: 200, positionAt: now - 3_600_000 }, now),
    { position: 30 },
  );
  assert.deepEqual(positionNow({ playing: true, duration: 200, positionAt: now }, now), {});
});
