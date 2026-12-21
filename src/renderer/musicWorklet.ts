// AudioWorklet processor for "Music through my mic": plays the Spotify PCM
// stream into the mic mix. Runs on the audio thread; the logic is in
// shared/musicPlayback.ts (StreamPlayer, Ducker), which is unit-tested.
//
// Loaded as a Vite-built asset (musicSink.ts imports it with ?worker&url),
// so it's served from 'self': the packaged CSP is script-src 'self' and
// worklet modules fall under script-src (a blob: URL would be refused).
//
// Input 0: your voice (for ducking). Output 0: the music, stereo.
// Messages in (node.port):
//   { type: 'port', port }   MessagePort carrying raw s16le PCM ArrayBuffers
//                            straight from the main process (skips the page's
//                            main thread, so a busy UI can't stutter it)
//   ArrayBuffer              PCM sent through node.port itself (fallback)
//   { type: 'duck', on }     lower the music while you talk
//   { type: 'reset' }        drop what's buffered (fades out, re-primes)
//   { type: 'close' }        stop processing
// Messages out, ~10 a second: { type: 'stats', peak, duck, ...PlayerStats }

import { Ducker, MUSIC_PROCESSOR, StreamPlayer, blockRmsDb } from '../shared/musicPlayback';

// AudioWorkletGlobalScope isn't in lib.dom.d.ts.
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}

interface Options {
  processorOptions?: { duck?: boolean };
}

class MusicSinkProcessor extends AudioWorkletProcessor {
  private readonly player = new StreamPlayer({ outRate: sampleRate });
  private readonly ducker = new Ducker(sampleRate);
  private closed = false;
  private sinceStats = 0;
  private readonly statsEvery = Math.round(sampleRate / 10);
  private pcmPort: MessagePort | null = null;

  constructor(options: Options) {
    super();
    this.ducker.enabled = options.processorOptions?.duck !== false;
    this.port.onmessage = (e: MessageEvent) => {
      const m = e.data as unknown;
      if (m instanceof ArrayBuffer || ArrayBuffer.isView(m)) {
        this.push(m);
        return;
      }
      const msg = m as { type?: string; port?: MessagePort; on?: boolean };
      if (msg.type === 'port' && msg.port) {
        this.pcmPort?.close();
        this.pcmPort = msg.port;
        this.pcmPort.onmessage = (ev: MessageEvent) => this.push(ev.data as unknown);
        this.player.reset();
      } else if (msg.type === 'duck') this.ducker.enabled = msg.on === true;
      else if (msg.type === 'reset') this.player.reset();
      else if (msg.type === 'close') {
        this.closed = true;
        this.pcmPort?.close();
        this.pcmPort = null;
      }
    };
  }

  private push(m: unknown): void {
    if (m instanceof ArrayBuffer) this.player.pushBytes(new Uint8Array(m));
    else if (ArrayBuffer.isView(m))
      this.player.pushBytes(new Uint8Array(m.buffer, m.byteOffset, m.byteLength));
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || out.length === 0) return !this.closed;
    const frames = out[0]!.length;
    this.player.render(out, frames);

    // Ramp the duck gain across the block (no zipper noise).
    const voice = inputs[0];
    const { from, to } = this.ducker.step(
      voice && voice.length > 0 ? blockRmsDb(voice, frames) : -Infinity,
      frames,
    );
    if (from !== 1 || to !== 1) {
      const step = (to - from) / frames;
      for (const ch of out) {
        let g = from;
        for (let i = 0; i < frames; i++, g += step) ch[i]! *= g;
      }
    }

    this.sinceStats += frames;
    if (this.sinceStats >= this.statsEvery) {
      this.sinceStats = 0;
      this.port.postMessage({
        type: 'stats',
        peak: this.player.takePeak(),
        duck: this.ducker.value,
        ...this.player.stats(),
      });
    }
    return !this.closed;
  }
}

registerProcessor(MUSIC_PROCESSOR, MusicSinkProcessor);
