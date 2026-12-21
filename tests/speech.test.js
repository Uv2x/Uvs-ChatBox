// Whisper speech-to-text: silence tags never reach the chatbox, quiet windows
// are skipped, a slow model can't build up an ever-growing backlog, and a
// missing whisper.cpp / model is a fatal start. Runs against the compiled
// output (`npm test` builds first).
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist', 'main');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-speech-'));
const electron = { app: { getPath: () => userData, getVersion: () => '0.0.0-test' } };
const realLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'electron' && parent && parent.filename && parent.filename.startsWith(dist)) {
    return electron;
  }
  return realLoad.call(this, request, parent, ...rest);
};

const {
  cleanWhisperText,
  rmsLevel,
  isSilent,
  joinNewest,
  SILENCE_RMS,
  MAX_DRAIN_SAMPLES,
  WhisperRecognizer,
} = require(path.join(dist, 'whisperStt.js'));

test('speech: silence and sound tags are dropped', () => {
  assert.equal(cleanWhisperText('[BLANK_AUDIO]'), '');
  assert.equal(cleanWhisperText(' [BLANK_AUDIO]\n'), '');
  assert.equal(cleanWhisperText('(music)'), '');
  assert.equal(cleanWhisperText('[ Silence ]'), '');
  assert.equal(cleanWhisperText('(upbeat music) [Music]'), '');
  assert.equal(cleanWhisperText('♪ ♪'), '');
  assert.equal(cleanWhisperText('  ...  '), '');
  assert.equal(cleanWhisperText(''), '');
});

test('speech: real words survive, tags around them go', () => {
  assert.equal(cleanWhisperText(' Hello there.\n'), 'Hello there.');
  assert.equal(cleanWhisperText('[BLANK_AUDIO] hi everyone'), 'hi everyone');
  assert.equal(cleanWhisperText('Hello\nworld'), 'Hello world');
  assert.equal(cleanWhisperText('(laughs) that was great'), 'that was great');
  assert.equal(cleanWhisperText('こんにちは'), 'こんにちは');
  assert.equal(cleanWhisperText('42'), '42');
});

test('speech: RMS gate skips quiet windows only', () => {
  assert.equal(rmsLevel(new Int16Array(0)), 0);
  assert.equal(rmsLevel(new Int16Array(1600)), 0);
  assert.ok(isSilent(new Int16Array(16000)));
  // Faint hiss (~-60 dBFS) is silence.
  const hiss = new Int16Array(16000).map((_, i) => (i % 2 ? 30 : -30));
  assert.ok(rmsLevel(hiss) < SILENCE_RMS);
  assert.ok(isSilent(hiss));
  // Normal speech level (~-20 dBFS) is not.
  const voice = new Int16Array(16000).map((_, i) => Math.round(3300 * Math.sin(i / 5)));
  assert.ok(rmsLevel(voice) > 0.05);
  assert.equal(isSilent(voice), false);
  // Full-scale square wave is ~1.
  const loud = new Int16Array(100).map((_, i) => (i % 2 ? 32767 : -32768));
  assert.ok(rmsLevel(loud) > 0.99);
});

test('speech: a drain keeps only the newest audio when the backlog is too long', () => {
  const a = Int16Array.from([1, 2, 3]);
  const b = Int16Array.from([4, 5]);
  const c = Int16Array.from([6, 7, 8, 9]);
  // Under the cap: everything, in order.
  assert.deepEqual([...joinNewest([a, b, c], 100)], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  // Over the cap: oldest samples dropped, across chunk boundaries.
  assert.deepEqual([...joinNewest([a, b, c], 5)], [5, 6, 7, 8, 9]);
  assert.deepEqual([...joinNewest([a, b, c], 4)], [6, 7, 8, 9]);
  assert.deepEqual([...joinNewest([a, b, c], 1)], [9]);
  assert.deepEqual([...joinNewest([], 10)], []);
  // The real cap is ~10 s of 16 kHz audio.
  assert.equal(MAX_DRAIN_SAMPLES, 16000 * 10);
  const backlog = Array.from({ length: 40 }, () => new Int16Array(16000)); // 40 s
  assert.equal(joinNewest(backlog, MAX_DRAIN_SAMPLES).length, MAX_DRAIN_SAMPLES);
});

test('speech: missing whisper.cpp is a fatal start and stays stopped', () => {
  const rec = new WhisperRecognizer();
  const events = [];
  rec.on('event', (e) => events.push(e));
  rec.start({ binPath: '', modelPath: '', modelChoice: 'tiny.en', language: 'auto' });
  assert.equal(rec.isRunning(), false);
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'fatal');
  assert.match(events[0].message, /whisper/i);
  // Audio pushed while not running is ignored (no progress events).
  rec.pushPcm(new Int16Array(16000 * 4));
  assert.equal(events.length, 1);
});

test('speech: a ready start is tagged as the whisper engine', () => {
  const bin = path.join(userData, 'whisper', 'bin');
  const models = path.join(userData, 'whisper', 'models');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(models, { recursive: true });
  fs.writeFileSync(path.join(bin, 'whisper-cli.exe'), '');
  fs.writeFileSync(path.join(models, 'ggml-tiny.en.bin'), '');
  const rec = new WhisperRecognizer();
  const events = [];
  let stopped = 0;
  rec.on('event', (e) => events.push(e));
  rec.on('stopped', () => stopped++);
  rec.start({ binPath: '', modelPath: '', modelChoice: 'tiny.en', language: 'auto' });
  assert.equal(rec.isRunning(), true);
  assert.deepEqual(events[0], { event: 'ready', engine: 'whisper' });
  rec.stop();
  rec.stop();
  assert.equal(rec.isRunning(), false);
  assert.equal(stopped, 1);
});
