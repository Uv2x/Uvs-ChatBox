// Music through my mic (main side): PCM framing, levels, the silence rule,
// helper status lines, restart backoff, and the capture manager's lifecycle
// against a fake helper process (no PowerShell, no audio). Runs against the
// compiled output (`npm test` builds first).
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');

// MICMUSIC_DIST: test another build of src/main (default: the app's dist).
const dist = process.env.MICMUSIC_DIST
  ? path.resolve(process.env.MICMUSIC_DIST)
  : path.join(__dirname, '..', 'dist', 'main');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-micmusic-'));
const electron = { app: { getPath: () => userData, getVersion: () => '0.0.0-test' } };
const realLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'electron' && parent && parent.filename && parent.filename.startsWith(dist)) {
    return electron;
  }
  return realLoad.call(this, request, parent, ...rest);
};

const mm = require(path.join(dist, 'musicCapture.js'));
const {
  FRAME_BYTES,
  FrameChunker,
  rmsDbfs,
  SilenceTracker,
  parseHelperLine,
  isUnsupportedError,
  backoffDelay,
  Backoff,
  windowsBuild,
  quotedArgLength,
  HELPER_SCRIPT,
  UNSUPPORTED_MESSAGE,
  MusicCapture,
} = mm;

// Keep the test output clean: the manager logs through electron-log.
try {
  require('electron-log').transports.console.level = false;
  require('electron-log').transports.file.level = false;
} catch {
  /* not fatal */
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** s16le stereo PCM: `frames` sample frames, every sample = value. */
function pcm(frames, value) {
  const b = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames * 2; i++) b.writeInt16LE(value, i * 2);
  return b;
}

test('micmusic: a frame is 20 ms of 48 kHz stereo s16', () => {
  assert.equal(FRAME_BYTES, 960 * 2 * 2);
  assert.equal(FRAME_BYTES, 3840);
});

test('micmusic: the chunker turns odd-sized chunks into exact frames', () => {
  const total = FRAME_BYTES * 7 + 123;
  const src = Buffer.alloc(total);
  for (let i = 0; i < total; i++) src[i] = (i * 31 + 7) & 0xff;
  const sizes = [1, 7, 3839, 2, 3841, 10000, 3840, 1, 5000];
  const ch = new FrameChunker();
  const out = [];
  let off = 0;
  for (let k = 0; off < total; k++) {
    const n = Math.min(sizes[k % sizes.length], total - off);
    // A view into a bigger Buffer, like stdout chunks from a pooled read.
    for (const f of ch.push(src.subarray(off, off + n))) out.push(f);
    off += n;
  }
  assert.equal(out.length, 7);
  assert.equal(ch.pending, 123);
  for (const [i, f] of out.entries()) {
    assert.ok(f instanceof Uint8Array);
    assert.equal(f.byteLength, FRAME_BYTES);
    assert.equal(f.byteOffset, 0);
    // Its own buffer, exactly one frame: posting it clones only these bytes.
    assert.equal(f.buffer.byteLength, FRAME_BYTES);
    assert.deepEqual(Buffer.from(f), src.subarray(i * FRAME_BYTES, (i + 1) * FRAME_BYTES));
  }
});

test('micmusic: chunker frames are copies, and the carry stays one frame at most', () => {
  const ch = new FrameChunker(8);
  const a = Buffer.from([1, 2, 3, 4, 5]);
  assert.deepEqual(ch.push(a), []);
  assert.equal(ch.pending, 5);
  const b = Buffer.from([6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]);
  const out = ch.push(b);
  assert.deepEqual(
    out.map((f) => [...f]),
    [
      [1, 2, 3, 4, 5, 6, 7, 8],
      [9, 10, 11, 12, 13, 14, 15, 16],
    ],
  );
  assert.equal(ch.pending, 6);
  a.fill(0);
  b.fill(0);
  assert.deepEqual([...out[0]], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual([...ch.push(Buffer.from([23, 24]))[0]], [17, 18, 19, 20, 21, 22, 23, 24]);
  assert.equal(ch.pending, 0);
  assert.deepEqual(ch.push(Buffer.alloc(0)), []);
  ch.push(Buffer.from([1, 2, 3]));
  ch.reset();
  assert.equal(ch.pending, 0);
  assert.throws(() => new FrameChunker(0));
});

test('micmusic: RMS level of s16 PCM in dBFS', () => {
  assert.equal(rmsDbfs(new Uint8Array(0)), -Infinity);
  assert.equal(rmsDbfs(pcm(960, 0)), -Infinity);
  // Full-scale square wave ≈ 0 dBFS.
  const sq = Buffer.alloc(960 * 4);
  for (let i = 0; i < 960 * 2; i++) sq.writeInt16LE(i % 4 < 2 ? 32767 : -32768, i * 2);
  assert.ok(Math.abs(rmsDbfs(sq)) < 0.01);
  // Negative samples decode as negative (0xFFFF = -1), so a constant -1 is -90.3 dB.
  assert.ok(Math.abs(rmsDbfs(pcm(10, -1)) - 20 * Math.log10(1 / 32768)) < 1e-9);
  // Constant 33 ≈ -59.9 dB (just above the -60 dB silence line); 32 is below it.
  assert.ok(rmsDbfs(pcm(960, 33)) > -60);
  assert.ok(rmsDbfs(pcm(960, 32)) < -60);
  // Half-scale sine ≈ -9.03 dB.
  const sine = Buffer.alloc(960 * 4);
  for (let i = 0; i < 960; i++) {
    const v = Math.round(16384 * Math.sin((2 * Math.PI * 440 * i) / 48000));
    sine.writeInt16LE(v, i * 4);
    sine.writeInt16LE(v, i * 4 + 2);
  }
  assert.ok(Math.abs(rmsDbfs(sine) - -9.03) < 0.1);
  // A trailing odd byte is ignored.
  assert.equal(rmsDbfs(Buffer.concat([pcm(4, 1000), Buffer.from([0x7f])])), rmsDbfs(pcm(4, 1000)));
});

test('micmusic: silent after 2 s below -60 dB, and only changes are reported', () => {
  const s = new SilenceTracker();
  assert.equal(s.isSilent, false);
  assert.equal(s.push(-20, 0), null); // loud and already not silent: nothing new
  assert.equal(s.push(-80, 1000), null); // quiet starts
  assert.equal(s.push(-Infinity, 2000), null);
  assert.equal(s.push(-61, 2999), null); // 1.999 s
  assert.equal(s.push(-70, 3000), true); // 2 s
  assert.equal(s.isSilent, true);
  assert.equal(s.push(-70, 3020), null);
  assert.equal(s.push(-90, 9000), null);
  assert.equal(s.push(-12, 9020), false); // loud again at once
  assert.equal(s.push(-10, 9040), null);
  // Short gaps between songs don't flip it.
  assert.equal(s.push(-80, 10000), null);
  assert.equal(s.push(-80, 11500), null);
  assert.equal(s.push(-30, 11520), null);
  assert.equal(s.push(-80, 12000), null);
  assert.equal(s.push(-80, 13999), null);
  assert.equal(s.push(-80, 14000), true);
  s.reset();
  assert.equal(s.isSilent, false);
  assert.equal(s.push(-80, 0), null);
});

test('micmusic: helper status lines', () => {
  assert.deepEqual(
    parseHelperLine('{"event":"ready","pid":35128,"rate":48000,"channels":2,"format":"s16"}\r'),
    { event: 'ready', pid: 35128 },
  );
  assert.deepEqual(parseHelperLine('{"event":"waiting","app":"Spotify"}'), { event: 'waiting' });
  assert.deepEqual(parseHelperLine('  {"event":"gone","pid":7}  '), { event: 'gone', pid: 7 });
  assert.deepEqual(parseHelperLine('{"event":"stats","packets":100}'), { event: 'stats' });
  assert.deepEqual(
    parseHelperLine(
      '{"event":"error","code":"activate","message":"process loopback activation failed","hr":"0x80070005"}',
    ),
    {
      event: 'error',
      code: 'activate',
      message: 'process loopback activation failed',
      hr: '0x80070005',
    },
  );
  assert.deepEqual(parseHelperLine('{"event":"error"}'), {
    event: 'error',
    code: 'unknown',
    message: '',
  });
  assert.equal(parseHelperLine(''), null);
  assert.equal(parseHelperLine('WARNING: something from PowerShell'), null);
  assert.equal(parseHelperLine('{"event":"ready",'), null);
  assert.equal(parseHelperLine('{"event":"party"}'), null);
  assert.equal(parseHelperLine('{"pid":1}'), null);
  assert.equal(parseHelperLine('[{"event":"ready"}]'), null);
  assert.equal(parseHelperLine('null'), null);
  assert.deepEqual(parseHelperLine('{"event":"ready","pid":"x"}'), { event: 'ready' });
});

test('micmusic: which helper errors mean "this Windows can\'t"', () => {
  const err = (code, hr) =>
    parseHelperLine(JSON.stringify({ event: 'error', code, message: 'x', hr }));
  assert.equal(isUnsupportedError(err('activate', '0x80070005')), true);
  assert.equal(isUnsupportedError(err('initialize', '0x88890021')), true);
  assert.equal(isUnsupportedError(err('exception', '0x80004001')), true); // E_NOTIMPL
  assert.equal(isUnsupportedError(err('open-process', '0x80070005')), false);
  assert.equal(isUnsupportedError(err('compile')), false);
  assert.equal(isUnsupportedError(err('capture', '0x88890004')), false);
  assert.equal(isUnsupportedError({ event: 'ready' }), false);
  assert.equal(windowsBuild('10.0.26300'), 26300);
  assert.equal(windowsBuild('10.0.19045'), 19045);
  assert.equal(windowsBuild('23.1.0'), 0);
});

test('micmusic: restart backoff grows, caps at 60 s and resets after a stable run', () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7, 50].map((n) => backoffDelay(n)),
    [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000],
  );
  const b = new Backoff();
  assert.equal(b.fail(100), 1000);
  assert.equal(b.fail(5000), 2000);
  assert.equal(b.fail(59_999), 4000);
  assert.equal(b.fail(0), 8000);
  for (let i = 0; i < 10; i++) b.fail(0);
  assert.equal(b.fail(0), 60000);
  assert.equal(b.fail(60_000), 1000); // ran a minute: start over
  assert.equal(b.fail(10), 2000);
  b.reset();
  assert.equal(b.fail(10), 1000);
});

test('micmusic: the helper script fits on a command line and takes no input', () => {
  assert.ok(quotedArgLength(HELPER_SCRIPT) < 30000);
  assert.equal(quotedArgLength('abc'), 3);
  assert.equal(quotedArgLength('a b'), 5);
  assert.equal(quotedArgLength('say "hi"'), 'say \\"hi\\"'.length + 2);
  assert.equal(quotedArgLength(''), 2);
  assert.ok(HELPER_SCRIPT.includes("Run('Spotify', 48000, 2, 20)"));
  assert.ok(HELPER_SCRIPT.includes('UvsMusicMic'));
  assert.ok(!HELPER_SCRIPT.includes('$args'));
  assert.ok(!/\bparam\s*\(/i.test(HELPER_SCRIPT));
});

// ---- The manager, with a fake helper process ----

function fakeChild() {
  const c = new EventEmitter();
  c.stdin = new PassThrough();
  c.stdout = new PassThrough();
  c.stderr = new PassThrough();
  c.exitCode = null;
  c.signalCode = null;
  c.killed = false;
  c.stdinEnded = false;
  c.stdin.on('finish', () => (c.stdinEnded = true));
  c.stdin.resume();
  c.kill = () => {
    if (c.exitCode !== null || c.signalCode !== null) return false;
    c.killed = true;
    c.signalCode = 'SIGTERM';
    c.emit('exit', null);
    return true;
  };
  c.exit = (code) => {
    c.exitCode = code;
    c.emit('exit', code);
  };
  c.say = (obj) => c.stderr.write(JSON.stringify(obj) + '\r\n');
  return c;
}

function fakePort() {
  const handlers = {};
  return {
    got: [],
    started: 0,
    closed: 0,
    postMessage(m) {
      this.got.push(m);
    },
    start() {
      this.started++;
    },
    close() {
      this.closed++;
    },
    on(ev, fn) {
      handlers[ev] = fn;
      return this;
    },
    off(ev, fn) {
      if (handlers[ev] === fn) delete handlers[ev];
      return this;
    },
    fireClose() {
      if (handlers.close) handlers.close();
    },
    hasClose() {
      return !!handlers.close;
    },
  };
}

function manager(extra = {}) {
  const children = [];
  const mc = new MusicCapture({
    platform: 'win32',
    osRelease: '10.0.26300',
    graceMs: 60,
    killAfterMs: 20,
    spawnHelper: () => {
      const c = fakeChild();
      children.push(c);
      return c;
    },
    ...extra,
  });
  const statuses = [];
  mc.on('status', (s) => statuses.push(s));
  return { mc, children, statuses };
}

const tick = () => sleep(5);

test('micmusic: off until enabled, idle without a port, helper only with both', async () => {
  const { mc, children, statuses } = manager();
  assert.deepEqual(mc.status(), { state: 'off' });
  const port = fakePort();
  mc.attach(port);
  assert.equal(port.started, 1);
  assert.equal(children.length, 0); // attached but off
  mc.detach();
  assert.equal(port.closed, 1);
  mc.setEnabled(true);
  assert.deepEqual(mc.status(), { state: 'idle' });
  assert.equal(children.length, 0);
  const p2 = fakePort();
  mc.attach(p2);
  assert.equal(children.length, 1);
  assert.deepEqual(mc.status(), { state: 'waiting' });
  mc.setEnabled(true); // no-op
  assert.equal(children.length, 1);
  mc.setEnabled(false);
  assert.deepEqual(mc.status(), { state: 'off' });
  await sleep(30);
  assert.equal(children[0].stdinEnded, true);
  assert.equal(children[0].killed, true); // still "alive" after killAfterMs
  assert.deepEqual(statuses, [{ state: 'idle' }, { state: 'waiting' }, { state: 'off' }]);
  mc.dispose();
});

test('micmusic: status lines, 20 ms frames to the port, silence, data dropped without a port', async () => {
  const { mc, children } = manager();
  const port = fakePort();
  mc.setEnabled(true);
  mc.attach(port);
  const c = children[0];
  c.say({ event: 'waiting', app: 'Spotify' });
  await tick();
  assert.deepEqual(mc.status(), { state: 'waiting' });
  c.stderr.write('some PowerShell noise\n{"event":"rea');
  c.stderr.write('dy","pid":42}\n');
  await tick();
  assert.deepEqual(mc.status(), { state: 'capturing', silent: false });
  c.stdout.write(pcm(960 * 2 + 25, 1000)); // 2 frames + 100 bytes
  await tick();
  assert.equal(port.got.length, 2);
  for (const f of port.got) {
    assert.ok(f instanceof Uint8Array);
    assert.equal(f.byteLength, FRAME_BYTES);
  }
  c.stdout.write(pcm(935, 1000)); // completes the 3rd frame exactly
  await tick();
  assert.equal(port.got.length, 3);
  // 2 s of digital silence (100 frames, timestamps are wall-clock: push slowly).
  c.stdout.write(pcm(960 * 10, 0));
  await sleep(2050);
  c.stdout.write(pcm(960 * 10, 0));
  await tick();
  assert.deepEqual(mc.status(), { state: 'capturing', silent: true });
  c.stdout.write(pcm(960, 5000));
  await tick();
  assert.deepEqual(mc.status(), { state: 'capturing', silent: false });
  // Spotify quits: back to waiting (the helper re-attaches by itself).
  c.say({ event: 'gone', pid: 42 });
  await tick();
  assert.deepEqual(mc.status(), { state: 'waiting' });
  // No port during the grace: frames are dropped, reading goes on.
  const before = port.got.length;
  port.fireClose();
  c.stdout.write(pcm(960 * 3, 1000));
  await tick();
  assert.equal(port.got.length, before);
  assert.equal(children.length, 1);
  mc.dispose();
});

test('micmusic: the helper survives a quick reconnect and stops after the grace', async () => {
  const { mc, children } = manager();
  mc.setEnabled(true);
  const p1 = fakePort();
  mc.attach(p1);
  children[0].say({ event: 'ready', pid: 1 });
  await tick();
  p1.fireClose();
  assert.equal(p1.closed, 0); // it closed itself; we don't close it again
  await sleep(30);
  const p2 = fakePort();
  mc.attach(p2);
  await sleep(100);
  assert.equal(children.length, 1);
  assert.equal(children[0].stdinEnded, false);
  assert.deepEqual(mc.status(), { state: 'capturing', silent: false });
  // A new attach replaces (and closes) the old port.
  const p3 = fakePort();
  mc.attach(p3);
  assert.equal(p2.closed, 1);
  assert.equal(p2.hasClose(), false);
  p2.fireClose(); // stale port: ignored
  // detach(other) is ignored; detach(current) starts the grace.
  mc.detach(p2);
  assert.equal(p3.closed, 0);
  mc.detach(p3);
  assert.equal(p3.closed, 1);
  await sleep(30);
  assert.equal(children[0].stdinEnded, false);
  await sleep(80);
  assert.equal(children[0].stdinEnded, true);
  assert.deepEqual(mc.status(), { state: 'idle' });
  assert.equal(children.length, 1);
  mc.dispose();
});

test('micmusic: a crashed helper restarts after the backoff', async () => {
  const { mc, children } = manager();
  mc.setEnabled(true);
  mc.attach(fakePort());
  children[0].exit(3);
  assert.equal(mc.status().state, 'error');
  assert.equal(children.length, 1);
  await sleep(1100); // first retry: 1 s
  assert.equal(children.length, 2);
  children[1].say({ event: 'ready', pid: 9 });
  await tick();
  assert.deepEqual(mc.status(), { state: 'capturing', silent: false });
  // Spawn failure (no powershell.exe) goes the same way, without throwing.
  children[1].emit('error', new Error('spawn powershell.exe ENOENT'));
  assert.equal(mc.status().state, 'error');
  mc.dispose();
  await sleep(2100);
  assert.equal(children.length, 2); // disposed: no restart
});

test('micmusic: other helper errors show a message and keep the helper', async () => {
  const { mc, children } = manager();
  mc.setEnabled(true);
  mc.attach(fakePort());
  children[0].say({ event: 'error', code: 'open-process', message: "can't open process 5" });
  await tick();
  assert.deepEqual(mc.status(), {
    state: 'error',
    message: "Couldn't capture Spotify's audio (open-process).",
  });
  assert.equal(children[0].stdinEnded, false);
  children[0].say({ event: 'error', code: 'not-running', message: 'Spotify is not running' });
  await tick();
  assert.deepEqual(mc.status(), { state: 'waiting' });
  mc.dispose();
});

test('micmusic: no per-app capture → unsupported, helper stopped, no retry loop', async () => {
  const { mc, children } = manager();
  mc.setEnabled(true);
  mc.attach(fakePort());
  const c = children[0];
  // Once can be Spotify closing mid-attach.
  c.say({ event: 'error', code: 'activate', message: 'x', hr: '0x80004001' });
  await tick();
  assert.notEqual(mc.status().state, 'error');
  c.say({ event: 'error', code: 'activate', message: 'x', hr: '0x80004001' });
  await tick();
  assert.deepEqual(mc.status(), {
    state: 'error',
    message: UNSUPPORTED_MESSAGE,
    unsupported: true,
  });
  await sleep(30);
  assert.equal(c.stdinEnded, true);
  await sleep(1100);
  assert.equal(children.length, 1); // not restarted
  // Reconnecting the mix doesn't retry either…
  mc.attach(fakePort());
  assert.equal(children.length, 1);
  assert.equal(mc.status().unsupported, true);
  // …but turning the feature off and on does.
  mc.setEnabled(false);
  mc.setEnabled(true);
  assert.equal(children.length, 2);
  mc.dispose();
});

test('micmusic: an old Windows build is unsupported on the first activate failure', async () => {
  const { mc, children } = manager({ osRelease: '10.0.19045' });
  mc.setEnabled(true);
  mc.attach(fakePort());
  children[0].say({ event: 'error', code: 'activate', message: 'x', hr: '0x80070057' });
  await tick();
  assert.equal(mc.status().unsupported, true);
  mc.dispose();
});

test('micmusic: not Windows → "Windows only", no helper', () => {
  const { mc, children } = manager({ platform: 'linux' });
  mc.setEnabled(true);
  mc.attach(fakePort());
  assert.deepEqual(mc.status(), { state: 'error', message: 'Windows only' });
  assert.equal(children.length, 0);
  mc.dispose();
});

test('micmusic: dispose stops the helper at once, closes the port, and is idempotent', async () => {
  const { mc, children, statuses } = manager();
  mc.setEnabled(true);
  const port = fakePort();
  mc.attach(port);
  const c = children[0];
  mc.dispose();
  assert.equal(c.killed, true);
  assert.equal(port.closed, 1);
  mc.dispose();
  assert.equal(port.closed, 1);
  const n = statuses.length;
  mc.setEnabled(false);
  mc.setEnabled(true);
  const p2 = fakePort();
  mc.attach(p2); // after dispose: refused and closed
  assert.equal(p2.closed, 1);
  assert.equal(children.length, 1);
  assert.equal(statuses.length, n);
  await tick();
  assert.equal(c.stdinEnded, true);
});
