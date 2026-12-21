// Tests for the live PCM playback core (musicPlayback.ts), run against the
// compiled output in ./out:  node --test musicPlayback.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const {
  s16leToPlanar,
  PcmDeframer,
  PlanarRing,
  DriftController,
  driftNudge,
  StreamPlayer,
  levelFromPeak,
  msToFrames,
} = require(path.join(__dirname, '..', 'dist', 'shared', 'musicPlayback.js'));

// ---- helpers ----

/** Deterministic PRNG (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** s16le interleaved bytes from per-channel sample functions of the frame index. */
function s16Bytes(startFrame, frames, fns) {
  const ch = fns.length;
  const b = new Uint8Array(frames * ch * 2);
  const dv = new DataView(b.buffer);
  for (let f = 0; f < frames; f++)
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-32768, Math.min(32767, Math.round(fns[c](startFrame + f) * 32767)));
      dv.setInt16((f * ch + c) * 2, v, true);
    }
  return b;
}

const sine =
  (freq, amp, rate = 48000, phase = 0) =>
  (n) =>
    amp * Math.sin((2 * Math.PI * freq * n) / rate + phase);

/** Largest |x[i] − x[i−1]| over a sequence (including `prev` before x[0]). */
function maxJump(x, prev = 0) {
  let m = 0;
  for (let i = 0; i < x.length; i++) {
    const d = Math.abs(x[i] - prev);
    if (d > m) m = d;
    prev = x[i];
  }
  return m;
}

/** Collects a player's output, block by block. */
function renderBlocks(player, blocks, Q = 128) {
  const L = new Float32Array(blocks * Q);
  const R = new Float32Array(blocks * Q);
  const out = [new Float32Array(Q), new Float32Array(Q)];
  for (let k = 0; k < blocks; k++) {
    player.render(out, Q);
    L.set(out[0], k * Q);
    R.set(out[1], k * Q);
  }
  return [L, R];
}

/**
 * Live-stream simulator. The capture clock runs `drift` faster (+) or slower
 * (−) than the output clock. The helper emits 10–20 ms chunks as audio is
 * captured; each reaches the worklet after 0–`jitterMs` of IPC delay (FIFO),
 * with occasional main-thread stalls of `stallMs` that hold every chunk back
 * and then release them in a burst. Calls `onBlock(t, player)` after each
 * 128-frame render quantum.
 */
function simulate({
  outRate,
  drift = 0,
  seconds,
  seed = 1,
  jitterMs = 8,
  stallMs = 0,
  stallEverySec = 20,
  gaps = [], // [{ at, len }] seconds (capture clock): the helper sends nothing
  content = null, // per-channel sample fns of the source frame index; null = zeros (fast path)
  onBlock,
  onOutput,
  playerOpts = {},
}) {
  const player = new StreamPlayer({ outRate, ...playerOpts });
  const r = rng(seed);
  const Q = 128;
  const out = [new Float32Array(Q), new Float32Array(Q)];
  const zeros = [new Float32Array(2048), new Float32Array(2048)];
  const srcRate = 48000 * (1 + drift); // capture frames per output-clock second
  const queue = []; // { arrive, frames, start }
  let qHead = 0;
  let produced = 0;
  let nextSize = 480 + Math.floor(r() * 481);
  let lastArrive = 0;
  let blockedUntil = -1;
  const blocks = Math.floor((seconds * outRate) / Q);
  for (let k = 1; k <= blocks; k++) {
    const t = (k * Q) / outRate;
    // Helper: emit every chunk fully captured by now.
    while (produced + nextSize <= t * srcRate) {
      const genTime = (produced + nextSize) / srcRate;
      const capSec = produced / 48000;
      const inGap = gaps.some((g) => capSec >= g.at && capSec < g.at + g.len);
      if (!inGap) {
        if (stallMs > 0 && r() < nextSize / 48000 / stallEverySec)
          blockedUntil = genTime + stallMs / 1000;
        let arrive = genTime + (r() * jitterMs) / 1000;
        if (arrive < blockedUntil) arrive = blockedUntil;
        if (arrive < lastArrive) arrive = lastArrive;
        lastArrive = arrive;
        queue.push({ arrive, frames: nextSize, start: produced });
      }
      produced += nextSize;
      nextSize = 480 + Math.floor(r() * 481);
    }
    // Deliver what has arrived.
    while (qHead < queue.length && queue[qHead].arrive <= t) {
      const c = queue[qHead++];
      if (content) player.pushBytes(s16Bytes(c.start, c.frames, content));
      else player.pushPlanar(zeros, c.frames);
    }
    if (qHead > 4096) {
      queue.splice(0, qHead);
      qHead = 0;
    }
    player.render(out, Q);
    if (onOutput) onOutput(out);
    if (onBlock) onBlock(t, player);
  }
  return player;
}

// ---- conversion ----

test('s16leToPlanar: values, sign, deinterleaving', () => {
  // frames: (0, -1) (32767, -32768) (1, 256) (-256, 0x1234)
  const vals = [0, -1, 32767, -32768, 1, 256, -256, 0x1234];
  const bytes = new Uint8Array(vals.length * 2);
  const dv = new DataView(bytes.buffer);
  vals.forEach((v, i) => dv.setInt16(i * 2, v, true));
  const [l, r] = s16leToPlanar(bytes, 2);
  assert.deepEqual(Array.from(l), [0, 32767 / 32768, 1 / 32768, -256 / 32768]);
  assert.deepEqual(Array.from(r), [-1 / 32768, -1, 256 / 32768, 0x1234 / 32768]);
});

test('s16leToPlanar: fills a provided (longer) output, odd byte offsets, rejects partial frames', () => {
  const src = new Uint8Array(1 + 8);
  const view = src.subarray(1); // odd byteOffset: Int16Array would throw here
  new DataView(src.buffer).setInt16(1, -2, true);
  new DataView(src.buffer).setInt16(3, 3, true);
  new DataView(src.buffer).setInt16(5, 4, true);
  new DataView(src.buffer).setInt16(7, -5, true);
  const out = [new Float32Array(10).fill(9), new Float32Array(10).fill(9)];
  const res = s16leToPlanar(view, 2, out);
  assert.equal(res, out);
  assert.deepEqual(Array.from(out[0].subarray(0, 3)), [-2 / 32768, 4 / 32768, 9]);
  assert.deepEqual(Array.from(out[1].subarray(0, 3)), [3 / 32768, -5 / 32768, 9]);
  assert.throws(() => s16leToPlanar(new Uint8Array(6), 2), RangeError);
});

test('s16leToPlanar: full-range round trip', () => {
  const n = 65536;
  const bytes = new Uint8Array(n * 2);
  const dv = new DataView(bytes.buffer);
  for (let i = 0; i < n; i++) dv.setInt16(i * 2, i - 32768, true);
  const [m] = s16leToPlanar(bytes, 1);
  for (let i = 0; i < n; i++) assert.equal(Math.round(m[i] * 32768), i - 32768);
});

test('PcmDeframer: arbitrary byte splits reassemble to the same frames', () => {
  const r = rng(7);
  const total = s16Bytes(0, 5000, [sine(440, 0.7), sine(660, 0.5)]);
  const d = new PcmDeframer(4);
  const parts = [];
  let i = 0;
  while (i < total.length) {
    const n = Math.min(total.length - i, Math.floor(r() * 37)); // includes 0- and 1-byte chunks
    const whole = d.push(total.subarray(i, i + n));
    assert.equal(whole.length % 4, 0);
    parts.push(Uint8Array.from(whole));
    i += n;
  }
  assert.equal(d.pending(), 0);
  assert.deepEqual(Buffer.concat(parts), Buffer.from(total));
});

// ---- ring buffer ----

test('PlanarRing: wraparound keeps order across many uneven writes/reads', () => {
  const ring = new PlanarRing(2, 8);
  let w = 0;
  let rd = 0;
  const r = rng(3);
  const out = [new Float32Array(8), new Float32Array(8)];
  for (let it = 0; it < 2000; it++) {
    const n = Math.floor(r() * (ring.space() + 1));
    const src = [new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i++) {
      src[0][i] = w + i;
      src[1][i] = -(w + i);
    }
    assert.equal(ring.write(src, n), 0);
    w += n;
    const m = Math.floor(r() * (ring.available() + 1));
    assert.equal(ring.read(out, m), m);
    for (let i = 0; i < m; i++) {
      assert.equal(out[0][i], rd + i);
      assert.equal(out[1][i], -(rd + i));
    }
    rd += m;
    assert.equal(ring.available(), w - rd);
  }
  assert.ok(ring.totalWritten > 8 * 100, 'wrapped many times');
  assert.equal(ring.underruns, 0);
  assert.equal(ring.overflowFrames, 0);
});

test('PlanarRing: overflow drops the oldest, underrun zero-fills and counts', () => {
  const ring = new PlanarRing(1, 5);
  const seq = (a, n) => [Float32Array.from({ length: n }, (_, i) => a + i)];
  ring.write(seq(1, 4), 4); // 1 2 3 4
  assert.equal(ring.write(seq(5, 3), 3), 2); // drops 1 2 → 3 4 5 6 7
  assert.equal(ring.overflowFrames, 2);
  assert.equal(ring.peek(0, 0), 3);
  const out = [new Float32Array(8).fill(-1)];
  assert.equal(ring.read(out, 7), 5);
  assert.deepEqual(Array.from(out[0]), [3, 4, 5, 6, 7, 0, 0, -1]);
  assert.equal(ring.underruns, 1);
  assert.equal(ring.underrunFrames, 2);
  // a write bigger than the whole ring keeps its newest frames
  assert.equal(ring.write(seq(100, 12), 12), 7);
  assert.equal(ring.read(out, 5), 5);
  assert.deepEqual(Array.from(out[0].subarray(0, 5)), [107, 108, 109, 110, 111]);
});

// ---- drift controller ----

test('driftNudge / DriftController: sign, clamp, smoothing, hard max', () => {
  assert.equal(driftNudge(4800, 4800, 0.05, 0.01), 0);
  assert.ok(driftNudge(5280, 4800, 0.05, 0.01) > 0, 'too much buffered → consume faster');
  assert.ok(driftNudge(4320, 4800, 0.05, 0.01) < 0, 'too little → consume slower');
  assert.equal(driftNudge(48000, 4800, 0.05, 0.01), 0.01);
  assert.equal(driftNudge(0, 4800, 0.05, 0.01), -0.01);

  const d = new DriftController({ targetFrames: 4800, hardMaxFrames: 12000 });
  // a single 20 ms spike barely moves the smoothed level
  d.update(4800 + 960, 128 / 48000);
  assert.ok(Math.abs(d.nudge) < 0.0002, `spike nudge ${d.nudge}`);
  assert.equal(d.skip, 0);
  // a sustained offset converges to the P law
  for (let i = 0; i < (48000 / 128) * 10; i++) d.update(5280, 128 / 48000);
  assert.ok(Math.abs(d.nudge - driftNudge(5280, 4800, 0.05, 0.01)) < 1e-6);
  // above the hard max: skip back to the target
  d.update(13000, 128 / 48000);
  assert.equal(d.skip, 13000 - 4800);
  assert.equal(d.nudge, 0);
});

// ---- player ----

test('player: silence while priming, then bit-exact passthrough at equal rates', () => {
  const p = new StreamPlayer({ outRate: 48000, gain: 0, fadeMs: 1 }); // gain 0: no nudging
  const out = [new Float32Array(128), new Float32Array(128)];
  const fnL = (n) => ((n % 200) - 100) / 128;
  const fnR = (n) => -((n % 300) - 150) / 256;
  p.pushBytes(s16Bytes(0, 4000, [fnL, fnR])); // below the 4800-frame target
  p.render(out);
  assert.equal(p.state, 'priming');
  assert.ok(out[0].every((v) => v === 0) && out[1].every((v) => v === 0));
  p.pushBytes(s16Bytes(4000, 2000, [fnL, fnR]));
  const [L, R] = renderBlocks(p, 40); // 5120 frames
  assert.equal(p.state, 'playing');
  const q = (v) => Math.round(v * 32767) / 32768; // what s16 encode/decode gives
  for (let i = p.fadeLen; i < L.length; i++) {
    assert.equal(L[i] + 0, Math.fround(q(fnL(i))) + 0, `L[${i}]`); // + 0: −0 and 0 are the same sample
    assert.equal(R[i] + 0, Math.fround(q(fnR(i))) + 0, `R[${i}]`);
  }
});

test('player: underrun → decay to silence → re-prime → fade-in, with no clicks', () => {
  const p = new StreamPlayer({ outRate: 48000 });
  const content = [sine(100, 0.9), sine(100, 0.9, 48000, 1)];
  const Q = 128;
  const out = [new Float32Array(Q), new Float32Array(Q)];
  const L = [];
  let src = 0;
  const feed = (frames) => {
    p.pushBytes(s16Bytes(src, frames, content));
    src += frames;
  };
  const blocks = (n, feedPerBlock) => {
    for (let k = 0; k < n; k++) {
      if (feedPerBlock) feed(feedPerBlock);
      p.render(out);
      L.push(...out[0]);
    }
  };
  feed(4800);
  blocks(375, 128); // 1 s steady
  assert.equal(p.underruns, 0);
  blocks(150, 0); // stop feeding: ~100 ms drains, then underrun
  assert.equal(p.underruns, 1);
  assert.equal(p.state, 'priming');
  const silentFrom = L.length;
  blocks(40, 0);
  assert.ok(
    L.slice(silentFrom).every((v) => v === 0),
    'silence while starved',
  );
  // resume: no sound until the target is buffered again
  src += 48000; // the helper restarted later in the song: discontinuous content
  feed(2000);
  blocks(1, 0);
  assert.equal(p.state, 'priming');
  assert.equal(L[L.length - 1], 0);
  feed(3000);
  blocks(375, 128);
  assert.equal(p.state, 'playing');
  assert.equal(p.underruns, 1);
  // clicks: a 100 Hz sine at 0.9 moves ≤ 0.0118 per sample; a hard cut would jump up to 0.9
  const jump = maxJump(L);
  assert.ok(jump < 0.03, `max sample jump ${jump}`);
  // sanity: the signal really was loud just before it ran dry
  let dry = silentFrom;
  while (dry > 0 && L[dry - 1] === 0) dry--;
  assert.ok(dry < silentFrom - 1000, 'ran dry well before the silent stretch');
  assert.ok(Math.max(...L.slice(dry - 600, dry).map(Math.abs)) > 0.5);
});

test('player: reset() fades out without a click and re-primes', () => {
  const p = new StreamPlayer({ outRate: 44100 });
  const content = [sine(100, 0.9), sine(100, 0.9)];
  p.pushBytes(s16Bytes(0, 9600, content));
  const [a] = renderBlocks(p, 20);
  p.reset();
  assert.equal(p.bufferedFrames(), 0);
  const [b] = renderBlocks(p, 5);
  assert.ok(b.slice(p.fadeLen).every((v) => v === 0));
  const jump = maxJump(b, a[a.length - 1]);
  assert.ok(jump < 0.03, `jump ${jump}`);
});

test('player: 48 kHz → 44.1 kHz keeps pitch (1 kHz stays 1 kHz) and consumes 48000 frames/s', () => {
  const p = new StreamPlayer({ outRate: 44100, gain: 0, hardMaxMs: 5000, capacityMs: 5000 });
  p.pushBytes(s16Bytes(0, 48000 * 3, [sine(1000, 0.5), sine(1000, 0.5)]));
  const before = p.ring.totalRead;
  const [L] = renderBlocks(p, Math.floor(44100 / 128) * 2); // ~2 s
  const consumed = p.ring.totalRead - before;
  const secs = L.length / 44100;
  assert.ok(Math.abs(consumed / secs - 48000) < 2, `consumed ${consumed / secs}/s`);
  let crossings = 0;
  for (let i = 44100; i < L.length; i++) if (L[i - 1] < 0 !== L[i] < 0) crossings++;
  const freq = crossings / 2 / ((L.length - 44100) / 44100);
  assert.ok(Math.abs(freq - 1000) < 5, `measured ${freq} Hz`);
});

test('player: a burst above the hard max skips back to the target with a crossfade', () => {
  const p = new StreamPlayer({ outRate: 48000 });
  const content = [sine(100, 0.9), sine(100, 0.9)];
  let src = 0;
  const feed = (n) => {
    p.pushBytes(s16Bytes(src, n, content));
    src += n;
  };
  const L = [];
  const out = [new Float32Array(128), new Float32Array(128)];
  feed(4800);
  for (let k = 0; k < 200; k++) {
    feed(128);
    p.render(out);
    L.push(...out[0]);
  }
  feed(48000 * 0.4); // backlog after a stall: 400 ms at once
  assert.ok(p.stats().bufferedMs > 450);
  for (let k = 0; k < 200; k++) {
    feed(128);
    p.render(out);
    L.push(...out[0]);
  }
  assert.equal(p.skips, 1);
  assert.equal(p.underruns, 0);
  const ms = p.stats().bufferedMs;
  assert.ok(ms > 90 && ms < 115, `buffered ${ms} ms after skip`);
  const jump = maxJump(L);
  assert.ok(jump < 0.03, `jump ${jump}`);
});

test('player: steady jittery stream with drift is click-free (2 min, real s16 bytes)', () => {
  for (const [outRate, drift] of [
    [48000, 0.005],
    [44100, -0.005],
  ]) {
    let prev = 0;
    let jump = 0;
    let started = false;
    const p = simulate({
      outRate,
      drift,
      seconds: 120,
      seed: 11,
      stallMs: 50,
      content: [sine(100, 0.9), sine(150, 0.9)],
      onOutput: (out) => {
        const x = out[0];
        if (!started && x.some((v) => v !== 0)) started = true;
        if (started) {
          const j = maxJump(x, prev);
          if (j > jump) jump = j;
        }
        prev = x[x.length - 1];
      },
    });
    assert.equal(p.underruns, 0, `${outRate}/${drift}: underruns`);
    assert.equal(p.skips, 0, `${outRate}/${drift}: skips`);
    assert.ok(jump < 0.03, `${outRate}/${drift}: jump ${jump}`);
  }
});

for (const outRate of [48000, 44100]) {
  for (const drift of [0.005, -0.005]) {
    test(`player: ±0.5 % drift over a simulated hour stays bounded (${outRate} Hz, ${drift > 0 ? '+' : ''}${drift * 100} %)`, () => {
      const warmup = 30;
      let min = Infinity;
      let max = -Infinity;
      let sum = 0;
      let n = 0;
      let lastMinute = 0;
      let lastMinuteN = 0;
      const p = simulate({
        outRate,
        drift,
        seconds: 3600,
        seed: 1234 + outRate + Math.round(drift * 1e4),
        stallMs: 50,
        stallEverySec: 30,
        onBlock: (t, pl) => {
          if (t < warmup) return;
          const ms = (pl.bufferedFrames() / 48000) * 1000;
          if (ms < min) min = ms;
          if (ms > max) max = ms;
          sum += ms;
          n++;
          if (t > 3540) {
            lastMinute += ms;
            lastMinuteN++;
          }
        },
      });
      const mean = sum / n;
      const tail = lastMinute / lastMinuteN;
      const s = p.stats();
      const info = `min ${min.toFixed(1)} max ${max.toFixed(1)} mean ${mean.toFixed(1)} last-min ${tail.toFixed(1)} ms, nudge ${(s.nudge * 100).toFixed(3)} %`;
      test.diagnostic?.(info);
      console.log(`  [${outRate} Hz, drift ${drift}] ${info}`);
      assert.equal(p.underruns, 0, 'no underruns');
      assert.equal(p.skips, 0, 'no hard skips');
      assert.equal(s.overflowFrames, 0);
      // low side: never ran dry (a 50 ms stall eats into the buffer); high side: ≤ 150 ms
      assert.ok(min > 10, `latency fell to ${min} ms`);
      assert.ok(max < 150, `latency rose to ${max} ms`);
      assert.ok(Math.abs(mean - 100) < 15, `mean ${mean}`);
      assert.ok(Math.abs(tail - mean) < 5, 'no long-term creep');
      // the controller is compensating the drift (≈ +0.5 % / −0.5 % on top of 48/44.1)
      assert.ok(Math.abs(s.nudge - drift) < 0.002, `nudge ${s.nudge}`);
    });
  }
}

test('player: without main-thread stalls, ±0.5 % drift for an hour stays inside 60–150 ms', () => {
  for (const drift of [0.005, -0.005]) {
    let min = Infinity;
    let max = -Infinity;
    const p = simulate({
      outRate: 44100,
      drift,
      seconds: 3600,
      seed: 99,
      onBlock: (t, pl) => {
        if (t < 30) return;
        const ms = (pl.bufferedFrames() / 48000) * 1000;
        if (ms < min) min = ms;
        if (ms > max) max = ms;
      },
    });
    console.log(
      `  [no stalls, 44100 Hz, drift ${drift}] min ${min.toFixed(1)} max ${max.toFixed(1)} ms`,
    );
    assert.equal(p.underruns, 0);
    assert.equal(p.skips, 0);
    assert.ok(min > 60 && max < 150, `range ${min}–${max} ms`);
  }
});

test('player: helper gaps (Spotify paused / helper restart) re-prime cleanly', () => {
  let jump = 0;
  let prev = 0;
  const p = simulate({
    outRate: 48000,
    drift: 0.001,
    seconds: 20,
    seed: 5,
    gaps: [
      { at: 5, len: 2 },
      { at: 12, len: 0.3 },
    ],
    content: [sine(100, 0.9), sine(100, 0.9)],
    onOutput: (out) => {
      const j = maxJump(out[0], prev);
      if (j > jump) jump = j;
      prev = out[0][out[0].length - 1];
    },
  });
  assert.equal(p.underruns, 2);
  assert.equal(p.state, 'playing');
  assert.ok(jump < 0.03, `jump ${jump}`);
  const ms = p.stats().bufferedMs;
  assert.ok(ms > 60 && ms < 150, `buffered ${ms}`);
});

test('levelFromPeak / msToFrames', () => {
  assert.equal(levelFromPeak(0), 0);
  assert.equal(levelFromPeak(1), 1);
  assert.equal(levelFromPeak(2), 1);
  assert.ok(Math.abs(levelFromPeak(0.001) - 0) < 1e-9);
  assert.ok(Math.abs(levelFromPeak(0.1) - 2 / 3) < 1e-9);
  assert.equal(msToFrames(100, 48000), 4800);
  assert.equal(msToFrames(4, 44100), 176);
});

// ---- Ducking ----
const { Ducker, blockRmsDb } = require(
  path.join(__dirname, '..', 'dist', 'shared', 'musicPlayback.js'),
);

test('ducker: talking lowers the music, silence brings it back smoothly', () => {
  const rate = 48000;
  const block = 128;
  const d = new Ducker(rate);
  const loud = [new Float32Array(block).fill(0.1)]; // −20 dBFS: talking
  const quiet = [new Float32Array(block).fill(0.001)]; // −60 dBFS: room noise
  assert.ok(blockRmsDb(loud, block) > -21 && blockRmsDb(loud, block) < -19);
  assert.equal(blockRmsDb([new Float32Array(block)], block), -Infinity);

  for (let i = 0; i < 100; i++) d.step(blockRmsDb(quiet, block), block);
  assert.equal(d.value, 1, 'room noise does not duck');

  // ~0.27 s of talking: reaches the duck depth.
  for (let i = 0; i < 100; i++) d.step(blockRmsDb(loud, block), block);
  assert.ok(Math.abs(d.value - 0.3) < 0.01, `ducked to ${d.value}`);

  // Short pause between words (< hold): stays down.
  for (let i = 0; i < 50; i++) d.step(blockRmsDb(quiet, block), block); // 133 ms
  assert.ok(d.value < 0.31, 'held through a short gap');

  // Long silence: comes back up, and never jumps more than a little per block.
  let prev = d.value;
  let maxJump = 0;
  for (let i = 0; i < 1500; i++) {
    const { from, to } = d.step(blockRmsDb(quiet, block), block);
    assert.equal(from, prev);
    maxJump = Math.max(maxJump, Math.abs(to - from));
    prev = to;
  }
  assert.ok(d.value > 0.99, `released to ${d.value}`);
  assert.ok(maxJump < 0.05, `smooth release (max step ${maxJump})`);
});

test('ducker: turned off, it lets go and ignores the voice', () => {
  const d = new Ducker(48000);
  const loud = [new Float32Array(128).fill(0.1)];
  for (let i = 0; i < 100; i++) d.step(blockRmsDb(loud, 128), 128);
  assert.ok(d.value < 0.5);
  d.enabled = false;
  for (let i = 0; i < 1500; i++) d.step(blockRmsDb(loud, 128), 128);
  assert.ok(d.value > 0.99);
});
