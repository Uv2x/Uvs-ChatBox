// Live PCM playback core for the Spotify → mic-mix feature. Pure, framework-
// free logic (no Web Audio, no DOM): the AudioWorklet processor
// (musicWorklet.ts) wraps StreamPlayer, and the tests drive it directly.
//
// Input:  raw s16le interleaved PCM from the capture helper (48 kHz stereo by
//         default), in chunks of any byte length (pipe reads don't respect
//         frame boundaries), arriving with jitter and gaps.
// Output: planar Float32 at the AudioContext's rate, rendered one quantum at a
//         time, with ~100 ms of latency held steady against clock drift.
//
// Pipeline inside StreamPlayer:
//   bytes → PcmDeframer (whole frames only) → s16leToPlanar → PlanarRing
//         → fractional read cursor + linear interpolation (resample + drift
//           nudge) → fades (underrun decay, re-prime fade-in, skip crossfade)
//
// Drift control: a DriftController smooths the buffered level (EMA, ~1 s) and
// turns its distance from the target into a small playback-rate nudge
// (P control, clamped to ±1 %). The read cursor then consumes source frames
// slightly faster or slower than nominal, so no samples are ever dropped or
// duplicated in normal operation. Above a hard maximum (bursts after a stall,
// helper backlog) it skips straight back to the target with a short
// crossfade. On underrun it fades the last output value to zero, outputs
// silence, waits until the target is buffered again, then fades in.

export const PCM_RATE = 48000;
export const PCM_CHANNELS = 2;
/** AudioWorklet processor name registered by musicWorklet.ts. Lives here so
 *  main-thread code can use it without importing the worklet module. */
export const MUSIC_PROCESSOR = 'uv-music-sink';

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

/**
 * Decodes interleaved signed 16-bit little-endian PCM into planar Float32
 * (−1 … 32767/32768). Reads bytes directly, so the input may sit at any byte
 * offset (Node Buffers from the pool often start at odd offsets, which
 * `new Int16Array(buf.buffer, buf.byteOffset)` rejects).
 *
 * `out`, when given, must hold `channels` arrays of at least `frames` length;
 * it is filled from index 0 and returned. Otherwise new arrays are allocated.
 */
export function s16leToPlanar(
  bytes: Uint8Array,
  channels: number,
  out?: Float32Array[],
): Float32Array[] {
  const frameBytes = 2 * channels;
  if (bytes.length % frameBytes !== 0) {
    throw new RangeError(
      `PCM byte length ${bytes.length} is not a whole number of ${frameBytes}-byte frames`,
    );
  }
  const frames = bytes.length / frameBytes;
  const planes = out ?? Array.from({ length: channels }, () => new Float32Array(frames));
  if (planes.length < channels) throw new RangeError('not enough output channels');
  for (let c = 0; c < channels; c++) {
    const plane = planes[c]!;
    if (plane.length < frames) throw new RangeError('output channel too short');
    let p = 2 * c;
    for (let f = 0; f < frames; f++, p += frameBytes) {
      // little-endian, then sign-extend 16 → 32 bits
      plane[f] = (((bytes[p]! | (bytes[p + 1]! << 8)) << 16) >> 16) / 32768;
    }
  }
  return planes;
}

/**
 * Re-cuts an arbitrary byte stream into whole frames. Keeps the partial frame
 * at the end of a chunk and prepends it to the next one.
 */
export class PcmDeframer {
  private readonly carry: Uint8Array;
  private carryLen = 0;

  constructor(readonly frameBytes: number) {
    this.carry = new Uint8Array(frameBytes);
  }

  /** Whole frames available after adding `chunk`. May be a view of `chunk`. */
  push(chunk: Uint8Array): Uint8Array {
    const fb = this.frameBytes;
    if (this.carryLen === 0) {
      const whole = chunk.length - (chunk.length % fb);
      if (whole < chunk.length) {
        this.carry.set(chunk.subarray(whole));
        this.carryLen = chunk.length - whole;
      }
      return chunk.subarray(0, whole);
    }
    const total = this.carryLen + chunk.length;
    if (total < fb) {
      this.carry.set(chunk, this.carryLen);
      this.carryLen = total;
      return new Uint8Array(0);
    }
    const whole = total - (total % fb);
    const out = new Uint8Array(whole);
    out.set(this.carry.subarray(0, this.carryLen));
    const fromChunk = whole - this.carryLen;
    out.set(chunk.subarray(0, fromChunk), this.carryLen);
    const rest = chunk.subarray(fromChunk);
    this.carry.set(rest);
    this.carryLen = rest.length;
    return out;
  }

  /** Bytes of a partial frame waiting for the next chunk. */
  pending(): number {
    return this.carryLen;
  }

  reset(): void {
    this.carryLen = 0;
  }
}

// ---------------------------------------------------------------------------
// Ring buffer
// ---------------------------------------------------------------------------

/**
 * Fixed-size planar Float32 FIFO. Positions are absolute frame counters
 * (doubles: exact for ~5900 years at 48 kHz), indexed modulo capacity.
 * When full, writing drops the OLDEST frames (live audio: newest wins).
 */
export class PlanarRing {
  readonly capacity: number;
  readonly channels: number;
  private readonly data: Float32Array[];
  private readPos = 0;
  private writePos = 0;
  /** Frames discarded because the buffer was full. */
  overflowFrames = 0;
  /** read() calls that could not be fully satisfied. */
  underruns = 0;
  /** Frames zero-filled by read() for lack of data. */
  underrunFrames = 0;

  constructor(channels: number, capacity: number) {
    if (!(capacity >= 1) || !Number.isInteger(capacity)) throw new RangeError('capacity');
    this.channels = channels;
    this.capacity = capacity;
    this.data = Array.from({ length: channels }, () => new Float32Array(capacity));
  }

  available(): number {
    return this.writePos - this.readPos;
  }

  space(): number {
    return this.capacity - this.available();
  }

  get totalWritten(): number {
    return this.writePos;
  }

  get totalRead(): number {
    return this.readPos;
  }

  /** Appends `frames` frames from `planes` starting at `offset`.
   *  Returns how many frames were dropped (oldest buffered, or the head of
   *  the input if it alone exceeds the capacity). */
  write(planes: ArrayLike<Float32Array>, frames: number, offset = 0): number {
    let dropped = 0;
    if (frames > this.capacity) {
      dropped += frames - this.capacity;
      offset += frames - this.capacity;
      frames = this.capacity;
    }
    const over = this.available() + frames - this.capacity;
    if (over > 0) {
      this.readPos += over;
      dropped += over;
    }
    const start = this.writePos % this.capacity;
    const first = Math.min(frames, this.capacity - start);
    for (let c = 0; c < this.channels; c++) {
      const src = planes[c]!;
      const dst = this.data[c]!;
      dst.set(src.subarray(offset, offset + first), start);
      if (first < frames) dst.set(src.subarray(offset + first, offset + frames), 0);
    }
    this.writePos += frames;
    this.overflowFrames += dropped;
    return dropped;
  }

  /** Copies up to `frames` frames into `out` (at `outOffset`) and consumes
   *  them; zero-fills the rest. Returns frames actually read. */
  read(out: ArrayLike<Float32Array>, frames: number, outOffset = 0): number {
    const n = Math.min(frames, this.available());
    const start = this.readPos % this.capacity;
    const first = Math.min(n, this.capacity - start);
    for (let c = 0; c < this.channels; c++) {
      const src = this.data[c]!;
      const dst = out[c]!;
      dst.set(src.subarray(start, start + first), outOffset);
      if (first < n) dst.set(src.subarray(0, n - first), outOffset + first);
      if (n < frames) dst.fill(0, outOffset + n, outOffset + frames);
    }
    this.readPos += n;
    if (n < frames) {
      this.underruns++;
      this.underrunFrames += frames - n;
    }
    return n;
  }

  /** Sample `i` frames past the read position (caller ensures i < available). */
  peek(channel: number, i: number): number {
    return this.data[channel]![(this.readPos + i) % this.capacity]!;
  }

  /** Consumes up to `n` frames without copying. Returns frames skipped. */
  skip(n: number): number {
    const k = Math.min(n, this.available());
    this.readPos += k;
    return k;
  }

  clear(): void {
    this.readPos = this.writePos;
  }
}

// ---------------------------------------------------------------------------
// Drift / latency controller
// ---------------------------------------------------------------------------

export interface DriftOptions {
  /** Buffered source frames to hold (e.g. 100 ms × 48 kHz = 4800). */
  targetFrames: number;
  /** Above this many buffered frames, skip straight back to the target. */
  hardMaxFrames: number;
  /** Rate nudge per unit of relative error ((level − target) / target). */
  gain?: number;
  /** Largest rate nudge either way (0.01 = ±1 %, ≈ ±17 cents). */
  maxNudge?: number;
  /** Time constant of the level smoothing, seconds. */
  tauSeconds?: number;
}

/** The P-controller law on its own: relative error → clamped rate nudge. */
export function driftNudge(level: number, target: number, gain: number, maxNudge: number): number {
  const n = (gain * (level - target)) / target;
  return n > maxNudge ? maxNudge : n < -maxNudge ? -maxNudge : n;
}

/**
 * Keeps the buffer level near the target. Call update() once per rendered
 * block with the current buffered level; then read `nudge` (relative rate
 * change: + = consume faster) and `skip` (frames to discard, 0 normally).
 *
 * Loop dynamics: with gain g and target T seconds, the level settles with a
 * time constant of T/g (0.1/0.05 = 2 s); the EMA (τ = 1 s) adds a second pole
 * for a damping ratio of 0.5·√(2/1) ≈ 0.71. A constant clock offset d leaves a
 * steady-state error of d/g × T (0.5 % → 10 ms), well inside 60–150 ms.
 */
export class DriftController {
  readonly targetFrames: number;
  readonly hardMaxFrames: number;
  readonly gain: number;
  readonly maxNudge: number;
  readonly tauSeconds: number;
  smoothed: number;
  nudge = 0;
  skip = 0;

  constructor(o: DriftOptions) {
    this.targetFrames = o.targetFrames;
    this.hardMaxFrames = o.hardMaxFrames;
    this.gain = o.gain ?? 0.05;
    this.maxNudge = o.maxNudge ?? 0.01;
    this.tauSeconds = o.tauSeconds ?? 1;
    this.smoothed = o.targetFrames;
  }

  /** Start smoothing from `level` (after priming or a skip). */
  reset(level: number): void {
    this.smoothed = level;
    this.nudge = 0;
    this.skip = 0;
  }

  update(buffered: number, dtSeconds: number): number {
    if (buffered > this.hardMaxFrames) {
      this.skip = Math.floor(buffered - this.targetFrames);
      this.smoothed = this.targetFrames;
      this.nudge = 0;
      return 0;
    }
    this.skip = 0;
    const a = 1 - Math.exp(-dtSeconds / this.tauSeconds);
    this.smoothed += a * (buffered - this.smoothed);
    this.nudge = driftNudge(this.smoothed, this.targetFrames, this.gain, this.maxNudge);
    return this.nudge;
  }
}

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------

export interface PlayerOptions {
  /** Output (AudioContext) sample rate. */
  outRate: number;
  /** Source sample rate (capture helper). */
  srcRate?: number;
  channels?: number;
  /** Latency to hold, ms. Also the re-prime level after an underrun. */
  targetMs?: number;
  /** Skip back to the target when more than this is buffered, ms. */
  hardMaxMs?: number;
  /** Fade length for underrun decay, fade-in and skip crossfade, ms. */
  fadeMs?: number;
  /** Ring capacity, ms (absolute upper bound on latency). */
  capacityMs?: number;
  /** Drift controller tuning (see DriftOptions). */
  gain?: number;
  maxNudge?: number;
  tauSeconds?: number;
}

export type PlayerState = 'priming' | 'playing';

export interface PlayerStats {
  state: PlayerState;
  /** Source audio waiting to be played, ms. */
  bufferedMs: number;
  /** Times playback ran dry and had to re-prime. */
  underruns: number;
  /** Times the buffer was cut back to the target (bursts). */
  skips: number;
  /** Source frames dropped because the ring was full. */
  overflowFrames: number;
  /** Current rate nudge (0.001 = +0.1 %). */
  nudge: number;
}

export const msToFrames = (ms: number, rate: number): number => Math.round((ms * rate) / 1000);

/** Peak amplitude → 0..1 meter value on a −60 … 0 dB scale (as micMixLevel). */
export function levelFromPeak(peak: number): number {
  if (!(peak > 0)) return 0;
  const v = (20 * Math.log10(peak) + 60) / 60;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * One live stream → planar output at `outRate`. Not thread-safe by design:
 * in the app it lives entirely inside the AudioWorklet (pushes arrive via the
 * worklet's port on the same thread as render()).
 */
export class StreamPlayer {
  readonly srcRate: number;
  readonly outRate: number;
  readonly channels: number;
  readonly targetFrames: number;
  readonly fadeLen: number;
  readonly ring: PlanarRing;
  readonly drift: DriftController;
  private readonly deframer: PcmDeframer;
  private readonly baseStep: number;
  private scratch: Float32Array[];

  state: PlayerState = 'priming';
  underruns = 0;
  skips = 0;
  /** Fractional read position past the ring's read pointer, in [0, 1). */
  private frac = 0;
  /** Output frames of fade-in done (== fadeLen when at full gain). */
  private fadePos = 0;
  /** Output frames of the underrun/reset decay still to go. */
  private decayLeft = 0;
  private readonly decayFrom: Float32Array;
  private readonly last: Float32Array;
  /** Skip crossfade: frames left, and how far ahead the new cursor is. */
  private xfadeLeft = 0;
  private xfadeOffset = 0;
  private peakAbs = 0;

  constructor(o: PlayerOptions) {
    this.srcRate = o.srcRate ?? PCM_RATE;
    this.outRate = o.outRate;
    this.channels = o.channels ?? PCM_CHANNELS;
    if (!(this.outRate > 0) || !(this.srcRate > 0)) throw new RangeError('sample rate');
    const targetMs = o.targetMs ?? 100;
    const hardMaxMs = o.hardMaxMs ?? Math.max(250, targetMs * 2.5);
    const capacityMs = Math.max(o.capacityMs ?? 1000, hardMaxMs + 200);
    this.targetFrames = msToFrames(targetMs, this.srcRate);
    this.fadeLen = Math.max(1, msToFrames(o.fadeMs ?? 4, this.outRate));
    this.ring = new PlanarRing(this.channels, msToFrames(capacityMs, this.srcRate));
    this.drift = new DriftController({
      targetFrames: this.targetFrames,
      hardMaxFrames: msToFrames(hardMaxMs, this.srcRate),
      gain: o.gain,
      maxNudge: o.maxNudge,
      tauSeconds: o.tauSeconds,
    });
    this.deframer = new PcmDeframer(2 * this.channels);
    this.baseStep = this.srcRate / this.outRate;
    this.scratch = Array.from({ length: this.channels }, () => new Float32Array(1024));
    this.decayFrom = new Float32Array(this.channels);
    this.last = new Float32Array(this.channels);
  }

  /** Raw s16le interleaved bytes, any length (partial frames are carried). */
  pushBytes(bytes: Uint8Array): void {
    const whole = this.deframer.push(bytes);
    if (whole.length === 0) return;
    const frames = whole.length / (2 * this.channels);
    if (this.scratch[0]!.length < frames) {
      const n = Math.max(frames, this.scratch[0]!.length * 2);
      this.scratch = Array.from({ length: this.channels }, () => new Float32Array(n));
    }
    s16leToPlanar(whole, this.channels, this.scratch);
    this.ring.write(this.scratch, frames);
  }

  /** Already-decoded planar frames. */
  pushPlanar(planes: ArrayLike<Float32Array>, frames: number, offset = 0): void {
    this.ring.write(planes, frames, offset);
  }

  /** Source frames waiting to be played (fractional). */
  bufferedFrames(): number {
    return this.ring.available() - this.frac;
  }

  /** Drop everything buffered (track change, helper restart) with a fade-out. */
  reset(): void {
    this.deframer.reset();
    this.toSilence();
  }

  /** Peak |sample| output since the last call. */
  takePeak(): number {
    const p = this.peakAbs;
    this.peakAbs = 0;
    return p;
  }

  stats(): PlayerStats {
    return {
      state: this.state,
      bufferedMs: (this.bufferedFrames() / this.srcRate) * 1000,
      underruns: this.underruns,
      skips: this.skips,
      overflowFrames: this.ring.overflowFrames,
      nudge: this.drift.nudge,
    };
  }

  /** Renders `frames` output frames into `out` (one array per channel;
   *  missing channels are skipped, extra are left alone). Allocation-free. */
  render(out: ArrayLike<Float32Array>, frames = out[0]!.length): void {
    const chans = Math.min(this.channels, out.length);
    const ring = this.ring;
    const fadeLen = this.fadeLen;

    if (this.state === 'priming' && this.decayLeft === 0 && ring.available() >= this.targetFrames) {
      this.state = 'playing';
      this.frac = 0;
      this.fadePos = 0;
      this.drift.reset(ring.available());
    }

    let step = this.baseStep;
    if (this.state === 'playing') {
      this.drift.update(this.bufferedFrames(), frames / this.outRate);
      if (this.drift.skip > 0 && this.xfadeLeft === 0) {
        this.xfadeOffset = this.drift.skip;
        this.xfadeLeft = fadeLen;
        this.skips++;
      }
      step = this.baseStep * (1 + this.drift.nudge);
    }

    let avail = ring.available();
    let peak = this.peakAbs;
    for (let i = 0; i < frames; i++) {
      if (this.state === 'playing') {
        const i0 = this.frac | 0;
        const xo = this.xfadeLeft > 0 ? this.xfadeOffset : 0;
        if (avail >= i0 + 2 + xo) {
          const f = this.frac - i0;
          let g = 1;
          if (this.fadePos < fadeLen) g = ++this.fadePos / fadeLen;
          // crossfade weight of the new (skipped-to) cursor: 1/fadeLen … 1
          const w = xo > 0 ? 1 - (this.xfadeLeft - 1) / fadeLen : 0;
          for (let c = 0; c < chans; c++) {
            const a = ring.peek(c, i0);
            let s = a + (ring.peek(c, i0 + 1) - a) * f;
            if (xo > 0) {
              const a2 = ring.peek(c, i0 + xo);
              const s2 = a2 + (ring.peek(c, i0 + xo + 1) - a2) * f;
              s += (s2 - s) * w;
            }
            s *= g;
            out[c]![i] = s;
            this.last[c] = s;
            const abs = s < 0 ? -s : s;
            if (abs > peak) peak = abs;
          }
          if (xo > 0 && --this.xfadeLeft === 0) {
            avail -= ring.skip(xo);
            this.xfadeOffset = 0;
          }
          this.frac += step;
          const n = this.frac | 0;
          if (n > 0) {
            avail -= ring.skip(n);
            this.frac -= n;
          }
          continue;
        }
        // Ran dry mid-block.
        this.underruns++;
        this.toSilence();
        avail = 0;
      }
      if (this.decayLeft > 0) {
        const k = --this.decayLeft / fadeLen;
        for (let c = 0; c < chans; c++) {
          const s = this.decayFrom[c]! * k;
          out[c]![i] = s;
          this.last[c] = s;
        }
      } else {
        for (let c = 0; c < chans; c++) {
          out[c]![i] = 0;
          this.last[c] = 0;
        }
      }
    }
    this.peakAbs = peak;
  }

  /** Stop playing: fade the last output value to zero, forget buffered
   *  audio and wait for a fresh prime. */
  private toSilence(): void {
    this.state = 'priming';
    this.ring.clear();
    this.frac = 0;
    this.xfadeLeft = 0;
    this.xfadeOffset = 0;
    this.decayFrom.set(this.last);
    this.decayLeft = this.last.some((v) => v !== 0) ? this.fadeLen : 0;
  }
}

// ---------------------------------------------------------------------------
// Ducking: lower the music while you talk
// ---------------------------------------------------------------------------

export interface DuckOptions {
  /** Voice level (block RMS, dBFS on the raw mic) that counts as talking. */
  thresholdDb?: number;
  /** Music gain while talking (0.3 ≈ −10 dB). */
  depth?: number;
  /** Time constant going down, ms. */
  attackMs?: number;
  /** Time constant coming back up, ms. */
  releaseMs?: number;
  /** Keep ducked this long after the last loud block, so it stays down
   *  through the gaps between words instead of pumping. Default 600 ms. */
  holdMs?: number;
}

/** Block RMS of a voice input (all channels), in dBFS; −Infinity for silence. */
export function blockRmsDb(input: ArrayLike<Float32Array>, frames: number): number {
  let sum = 0;
  let n = 0;
  for (let c = 0; c < input.length; c++) {
    const ch = input[c]!;
    const len = Math.min(frames, ch.length);
    for (let i = 0; i < len; i++) sum += ch[i]! * ch[i]!;
    n += len;
  }
  if (n === 0 || sum <= 0) return -Infinity;
  return 10 * Math.log10(sum / n);
}

/**
 * Follows the voice level block by block and gives the music gain to ramp
 * across each block (from → to), so there's no zipper noise. Allocation-free;
 * runs inside the AudioWorklet.
 */
export class Ducker {
  enabled = true;
  private gain = 1;
  private holdLeft = 0;
  private readonly threshold: number;
  private readonly depth: number;
  private readonly attackFrames: number;
  private readonly releaseFrames: number;
  private readonly holdFrames: number;

  constructor(rate: number, opts: DuckOptions = {}) {
    this.threshold = opts.thresholdDb ?? -40;
    this.depth = opts.depth ?? 0.3;
    this.attackFrames = Math.max(1, ((opts.attackMs ?? 25) * rate) / 1000);
    this.releaseFrames = Math.max(1, ((opts.releaseMs ?? 450) * rate) / 1000);
    this.holdFrames = Math.round(((opts.holdMs ?? 600) * rate) / 1000);
  }

  /** Current music gain (0..1). */
  get value(): number {
    return this.gain;
  }

  /** Feed one block's voice level; returns the gain at the start and end of
   *  the block. */
  step(voiceDb: number, frames: number): { from: number; to: number } {
    const from = this.gain;
    if (this.enabled && voiceDb > this.threshold) this.holdLeft = this.holdFrames;
    else this.holdLeft = Math.max(0, this.holdLeft - frames);
    const target = this.enabled && this.holdLeft > 0 ? this.depth : 1;
    const tau = target < this.gain ? this.attackFrames : this.releaseFrames;
    this.gain += (target - this.gain) * (1 - Math.exp(-frames / tau));
    if (Math.abs(this.gain - target) < 1e-4) this.gain = target;
    return { from, to: this.gain };
  }
}
