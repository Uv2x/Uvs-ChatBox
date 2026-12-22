// Whisper-based speech-to-text engine (ported from VRCOSC's Whisper module).
//
// Architectural shape mirrors the existing UWP `SpeechRecognizer` in stt.ts so
// main.ts can pick one at runtime via settings.sttEngine. The Whisper engine
// is a "push" engine: the *renderer* captures audio (16 kHz mono PCM Int16)
// via Web Audio and posts chunks here via IPC. We batch ~3 s windows, write a
// minimal WAV, spawn whisper.cpp's CLI on it, parse stdout, emit phrases.
//
// Why renderer-side capture: Electron's main process has no direct mic API.
// The renderer's AudioContext does the resampling for free if we ask for
// sampleRate 16000.
//
// Why whisper.cpp via CLI: bundling a Node binding would need native
// compilation per platform. The CLI is cross-platform, self-contained, and
// the user (or installer) drops one binary into userData/whisper/bin.
//
// Auto-detect order for the binary: settings.whisper.binPath > userData
// path. Same for the model: settings.whisper.modelPath > userData path.
// Either missing makes start() emit a 'fatal' event (and stay stopped) so the
// UI can prompt the user to set it up.
//
// On a successful start we emit { event: 'ready', engine: 'whisper' }; the
// renderer's whisperCapture singleton starts the mic on that and stops it on
// 'stopped' / 'fatal', so every start path (Whisper panel, mic button, VR
// overlay Dictate) captures audio.

import { app } from 'electron';
import { spawn, type ChildProcess } from 'child_process';
import { promises as fsp, existsSync } from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import log from 'electron-log';
import { isNetworkPath } from '../shared/settingsRules';

export interface WhisperConfig {
  /** Optional override; empty = auto-detect. */
  binPath: string;
  /** Optional override; empty = use modelChoice + default models dir. */
  modelPath: string;
  /** Pick a known GGML model. 'custom' means use modelPath verbatim. */
  modelChoice: 'tiny' | 'tiny.en' | 'base' | 'base.en' | 'small' | 'small.en' | 'custom';
  /** ISO 639-1 code or 'auto'. */
  language: string;
}

export interface WhisperPhraseEvent {
  event: 'phrase';
  text: string;
  /** Always 0 for whisper (no confidence in CLI output). */
  status: 0;
  /** Always 0 (high) for whisper. */
  confidence: 0;
}

/** Target audio properties — what whisper.cpp expects on its WAV input. */
const SR = 16000;
const CHANNELS = 1;
/** Window size: ~3 seconds is a sweet spot between latency and accuracy. */
const WINDOW_SAMPLES = SR * 3;
/** Most audio one whisper run gets (~10 s). If the model is slower than real
 *  time the buffer outgrows this; the oldest excess is dropped so the line
 *  in the chatbox stays close to what was just said. */
export const MAX_DRAIN_SAMPLES = SR * 10;
/** Windows quieter than this (RMS, 0..1 full scale ≈ -50 dBFS) are skipped
 *  without running whisper — saves CPU and stops silence "transcripts". */
export const SILENCE_RMS = 0.003;
/** A whisper run that takes longer than this is killed. */
const RUN_TIMEOUT_MS = 30_000;

/** RMS level of 16-bit PCM, 0 (silence) .. 1 (full scale). */
export function rmsLevel(samples: Int16Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = (samples[i] ?? 0) / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

/** True when a window is too quiet to be worth transcribing. */
export function isSilent(samples: Int16Array, threshold = SILENCE_RMS): boolean {
  return rmsLevel(samples) < threshold;
}

/** whisper.cpp output with its non-speech tags removed — "[BLANK_AUDIO]",
 *  "[ Silence ]", "(music)", "(upbeat music)", "♪". Returns '' when nothing
 *  spoken is left, so the caller sends nothing. */
export function cleanWhisperText(raw: string): string {
  const text = raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[♪♫]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /[\p{L}\p{N}]/u.test(text) ? text : '';
}

/** Join buffered chunks into one window, keeping only the newest `max`
 *  samples (older audio is dropped). */
export function joinNewest(chunks: readonly Int16Array[], max: number): Int16Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const n = Math.max(0, Math.min(total, max));
  const out = new Int16Array(n);
  let skip = total - n;
  let off = 0;
  for (const c of chunks) {
    if (skip >= c.length) {
      skip -= c.length;
      continue;
    }
    const part = skip > 0 ? c.subarray(skip) : c;
    skip = 0;
    out.set(part, off);
    off += part.length;
  }
  return out;
}

export class WhisperRecognizer extends EventEmitter {
  private cfg: WhisperConfig = {
    binPath: '',
    modelPath: '',
    modelChoice: 'tiny.en',
    language: 'auto',
  };
  private running = false;
  private buf: Int16Array[] = [];
  private bufLen = 0;
  private busy = false;
  /** Bumped on every start/stop, so a whisper run that finishes after Stop
   *  (or after a quick Stop → Start) can tell its result is stale. */
  private session = 0;
  /** The whisper.cpp process currently running, if any (killed on Stop). */
  private child: ChildProcess | null = null;

  configure(cfg: Partial<WhisperConfig>): void {
    this.cfg = { ...this.cfg, ...cfg };
  }

  start(cfg?: Partial<WhisperConfig>): void {
    if (cfg) this.configure(cfg);
    if (this.running) return;
    // Without the program or the model nothing can work: report it as fatal
    // (the mic button shows the message instead of hanging on "…") and stay
    // stopped so the next click tries again.
    const bin = this.resolveBin();
    const model = this.resolveModel();
    if (!bin || !model) {
      this.emit('event', {
        event: 'fatal',
        message: !bin
          ? "Whisper can't start: whisper.cpp (whisper-cli.exe) wasn't found. Set it up under Speech-to-Text → Recognition engine."
          : "Whisper can't start: the model file wasn't found. Download it under Speech-to-Text → Recognition engine.",
      });
      return;
    }
    this.running = true;
    this.session++;
    this.buf = [];
    this.bufLen = 0;
    // `engine` tells the renderer to start capturing the mic (any start path:
    // Whisper panel, mic button, VR overlay).
    this.emit('event', { event: 'ready', engine: 'whisper' });
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.session++;
    this.buf = [];
    this.bufLen = 0;
    // Don't let a run already in progress finish and post a phrase.
    try {
      this.child?.kill();
    } catch {
      /* ignore */
    }
    this.emit('stopped');
  }

  isRunning(): boolean {
    return this.running;
  }

  /** Receive a chunk of 16 kHz mono Int16 PCM from the renderer. */
  pushPcm(chunk: Int16Array): void {
    if (!this.running) return;
    this.buf.push(chunk);
    this.bufLen += chunk.length;
    this.emit('event', { event: 'progress', bufferedSec: this.bufLen / SR });
    if (this.bufLen >= WINDOW_SAMPLES && !this.busy) {
      void this.flushWindow();
    }
  }

  private async flushWindow(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const bin = this.resolveBin();
    const model = this.resolveModel();
    if (!bin || !model) {
      // Drop the data — keep buffer short so we don't OOM while user fixes paths.
      if (this.bufLen > WINDOW_SAMPLES * 4) {
        this.buf = [];
        this.bufLen = 0;
      }
      this.busy = false;
      return;
    }
    const session = this.session;
    const current = () => this.running && this.session === session;
    const samples = this.drainBuf();
    if (isSilent(samples)) {
      this.busy = false;
      return;
    }
    let tmpPath = '';
    try {
      tmpPath = await this.writeWav(samples);
      const text = cleanWhisperText(await this.runWhisper(bin, model, tmpPath));
      // A phrase that arrives after Stop must not reach the chatbox.
      if (text && current()) {
        this.emit('event', {
          event: 'phrase',
          text,
          status: 0,
          confidence: 0,
        } as WhisperPhraseEvent);
      }
    } catch (e) {
      if (current()) {
        log.warn('[whisper] flushWindow failed:', (e as Error).message);
        this.emit('event', { event: 'error', message: (e as Error).message });
      }
    } finally {
      if (tmpPath) {
        try {
          await fsp.unlink(tmpPath);
        } catch {
          /* ignore */
        }
      }
      this.busy = false;
      // If we've buffered MORE while busy, kick another flush so latency stays bounded.
      if (this.running && this.bufLen >= WINDOW_SAMPLES) void this.flushWindow();
    }
  }

  private drainBuf(): Int16Array {
    const out = joinNewest(this.buf, MAX_DRAIN_SAMPLES);
    if (this.bufLen > out.length) {
      log.info(
        `[whisper] falling behind — dropped ${((this.bufLen - out.length) / SR).toFixed(1)} s of audio`,
      );
    }
    this.buf = [];
    this.bufLen = 0;
    return out;
  }

  /** Resolve whisper.cpp binary. Order: explicit > userData/whisper/bin > PATH. */
  private resolveBin(): string {
    const want = (this.cfg.binPath || '').trim();
    if (want && !isNetworkPath(want) && existsSync(want)) return want;
    const candidates = [
      path.join(app.getPath('userData'), 'whisper', 'bin', 'whisper-cli.exe'),
      path.join(app.getPath('userData'), 'whisper', 'bin', 'main.exe'),
      path.join(app.getPath('userData'), 'whisper', 'bin', 'whisper-cli'),
    ];
    for (const c of candidates) if (existsSync(c)) return c;
    return '';
  }

  /** Resolve a model file path from settings + modelChoice. */
  private resolveModel(): string {
    if (this.cfg.modelChoice === 'custom') {
      const want = (this.cfg.modelPath || '').trim();
      return want && existsSync(want) ? want : '';
    }
    const fname = `ggml-${this.cfg.modelChoice}.bin`;
    const full = path.join(app.getPath('userData'), 'whisper', 'models', fname);
    return existsSync(full) ? full : '';
  }

  /** Write a 16-bit PCM WAV to a temp file and return the path. */
  private async writeWav(samples: Int16Array): Promise<string> {
    const tmpDir = path.join(app.getPath('temp'), 'uvs-chatbox-whisper');
    await fsp.mkdir(tmpDir, { recursive: true });
    const filePath = path.join(
      tmpDir,
      `chunk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.wav`,
    );
    const dataBytes = samples.byteLength;
    const buf = Buffer.alloc(44 + dataBytes);
    // RIFF header
    buf.write('RIFF', 0, 'ascii');
    buf.writeUInt32LE(36 + dataBytes, 4);
    buf.write('WAVE', 8, 'ascii');
    // fmt chunk
    buf.write('fmt ', 12, 'ascii');
    buf.writeUInt32LE(16, 16); // chunk size
    buf.writeUInt16LE(1, 20); // PCM
    buf.writeUInt16LE(CHANNELS, 22);
    buf.writeUInt32LE(SR, 24);
    buf.writeUInt32LE(SR * CHANNELS * 2, 28); // byte rate
    buf.writeUInt16LE(CHANNELS * 2, 32); // block align
    buf.writeUInt16LE(16, 34); // bits per sample
    // data chunk
    buf.write('data', 36, 'ascii');
    buf.writeUInt32LE(dataBytes, 40);
    Buffer.from(samples.buffer, samples.byteOffset, dataBytes).copy(buf, 44);
    await fsp.writeFile(filePath, buf);
    return filePath;
  }

  /** Spawn whisper.cpp and parse its stdout. Compatible with both the
   *  modern `whisper-cli` and the legacy `main` build of whisper.cpp. */
  private runWhisper(bin: string, model: string, wavPath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const args = [
        '-m',
        model,
        '-f',
        wavPath,
        '-otxt',
        '-of',
        wavPath, // write to wavPath + ".txt"
        '-l',
        this.cfg.language || 'auto',
        '-nt', // no timestamps
        '-np', // no progress
        '-bs',
        '5', // beam size 5 — quality
      ];
      const ps = spawn(bin, args, { windowsHide: true });
      this.child = ps;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ps.kill();
      }, RUN_TIMEOUT_MS);
      const done = () => {
        clearTimeout(timer);
        if (this.child === ps) this.child = null;
      };
      let stderr = '';
      ps.stdout.on('data', () => {
        /* discard — we parse the .txt file */
      });
      ps.stderr.on('data', (d) => {
        stderr += d.toString();
      });
      ps.on('error', (e) => {
        done();
        reject(e);
      });
      ps.on('close', async (code) => {
        done();
        if (timedOut) {
          void fsp.unlink(wavPath + '.txt').catch(() => undefined);
          return reject(
            new Error(
              `whisper took over ${RUN_TIMEOUT_MS / 1000} s on one chunk and was stopped — try a smaller model.`,
            ),
          );
        }
        if (code !== 0) {
          return reject(new Error(`whisper exit ${code}: ${stderr.trim().slice(0, 300)}`));
        }
        const txtPath = wavPath + '.txt';
        try {
          const t = await fsp.readFile(txtPath, 'utf8');
          try {
            await fsp.unlink(txtPath);
          } catch {
            /* ignore */
          }
          resolve(t);
        } catch (e) {
          reject(e as Error);
        }
      });
    });
  }
}
