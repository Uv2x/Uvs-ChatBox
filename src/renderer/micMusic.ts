// Music through my mic, renderer side. Main captures Spotify on its own
// (not the whole PC) and streams the PCM through a MessagePort; this plugs
// an AudioWorklet player into the mic mix (motionSounds.ts) so VRChat hears
// the music with your voice. The music goes into the mix's limiter and level
// meter, never to your headphones: you already hear Spotify itself.

import { useEffect, useState, useSyncExternalStore } from 'react';
import workletUrl from './musicWorklet.ts?worker&url';
import { MUSIC_PROCESSOR, levelFromPeak } from '../shared/musicPlayback';
import type { MicMusicConfig, MicMusicStatus } from '../shared/types';
import { currentMix, onMixChange } from './motionSounds';

export const MIC_MUSIC_DEFAULT: MicMusicConfig = { enabled: false, volume: 0.3, duck: true };

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

interface WorkletStats {
  peak: number;
  duck: number;
  bufferedMs: number;
  underruns: number;
  state: 'priming' | 'playing';
}

interface Sink {
  gen: number;
  ctx: AudioContext;
  node: AudioWorkletNode;
  gain: GainNode;
  stats: WorkletStats | null;
  statsAt: number;
}

let cfg: MicMusicConfig = MIC_MUSIC_DEFAULT;
let sink: Sink | null = null;
let queue: Promise<unknown> = Promise.resolve();
/** The worklet module, loaded once per AudioContext. */
const loaded = new WeakMap<BaseAudioContext, Promise<void>>();
/** Set when the player can't be built (shown on the feature page). */
let sinkError = '';
const errorListeners = new Set<() => void>();

function setSinkError(e: string): void {
  if (e === sinkError) return;
  sinkError = e;
  errorListeners.forEach((f) => f());
}

function loadWorklet(ctx: BaseAudioContext): Promise<void> {
  let p = loaded.get(ctx);
  if (!p) {
    p = ctx.audioWorklet.addModule(workletUrl);
    p.catch(() => loaded.delete(ctx));
    loaded.set(ctx, p);
  }
  return p;
}

function closeSink(): void {
  const s = sink;
  sink = null;
  if (!s) return;
  s.node.port.postMessage({ type: 'close' });
  s.node.port.onmessage = null;
  s.node.disconnect();
  s.gain.disconnect();
}

/** Builds, re-attaches or removes the player to match `cfg` and the mix.
 *  Calls run one at a time and read the latest state when they run. */
function syncSink(): Promise<void> {
  const run = async () => {
    const m = currentMix();
    if (!cfg.enabled || !m) {
      closeSink();
      setSinkError('');
      return;
    }
    if (sink && sink.gen === m.gen) {
      sink.gain.gain.setTargetAtTime(clamp01(cfg.volume), sink.ctx.currentTime, 0.03);
      sink.node.port.postMessage({ type: 'duck', on: cfg.duck });
      return;
    }
    closeSink();
    try {
      await loadWorklet(m.ctx);
    } catch (e) {
      setSinkError(`Couldn’t start the music player: ${e instanceof Error ? e.message : e}`);
      return;
    }
    // The mix may have changed (or the feature turned off) while loading.
    if (currentMix() !== m || !cfg.enabled) return;
    const node = new AudioWorkletNode(m.ctx, MUSIC_PROCESSOR, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { duck: cfg.duck },
    });
    // Your voice goes in only so the player can tell when you talk.
    m.voice.connect(node);
    const gain = m.ctx.createGain();
    gain.gain.value = clamp01(cfg.volume);
    node.connect(gain);
    gain.connect(m.bus);
    gain.connect(m.meter);
    const s: Sink = { gen: m.gen, ctx: m.ctx, node, gain, stats: null, statsAt: 0 };
    node.port.onmessage = (e: MessageEvent) => {
      const d = e.data as (WorkletStats & { type?: string }) | null;
      if (d?.type === 'stats') {
        s.stats = d;
        s.statsAt = performance.now();
      }
    };
    sink = s;
    setSinkError('');
    // Main answers with a fresh port (see the 'message' listener below).
    await window.chatbox.micMusicConnect().catch(() => undefined);
  };
  const p = queue.then(run, run);
  queue = p;
  return p;
}

// The PCM port from main (forwarded by the preload): straight into the
// current player's audio thread.
window.addEventListener('message', (e: MessageEvent) => {
  if (e.source !== window || (e.data as { type?: string } | null)?.type !== 'uvs-mic-music-port')
    return;
  const port = e.ports[0];
  if (!port) return;
  if (sink) sink.node.port.postMessage({ type: 'port', port }, [port]);
  else port.close();
});

onMixChange(() => void syncSink());

/** Mount once (in App): keeps the player in the mix while the feature is on. */
export function useMicMusic(c: MicMusicConfig | undefined): void {
  useEffect(() => {
    cfg = { ...MIC_MUSIC_DEFAULT, ...(c ?? {}) };
    void syncSink();
  }, [c]);
  useEffect(
    () => () => {
      cfg = MIC_MUSIC_DEFAULT;
      void syncSink();
    },
    [],
  );
}

/** Loudness of the music going to VRChat, 0..1 (−60 … 0 dB), after the
 *  volume and any ducking. */
export function micMusicLevel(): number {
  const s = sink;
  if (!s?.stats || performance.now() - s.statsAt > 500) return 0;
  return levelFromPeak(s.stats.peak * s.stats.duck * s.gain.gain.value);
}

/** Is the music being lowered because you're talking? */
export function micMusicDucked(): boolean {
  const s = sink;
  return !!s?.stats && performance.now() - s.statsAt < 500 && s.stats.duck < 0.9;
}

/** A player problem (rare: the worklet couldn't load). */
export function useMicMusicPlayerError(): string {
  return useSyncExternalStore(
    (f) => {
      errorListeners.add(f);
      return () => errorListeners.delete(f);
    },
    () => sinkError,
  );
}

/** What the capture side (main) is doing. */
export function useMicMusicStatus(): MicMusicStatus {
  const [status, setStatus] = useState<MicMusicStatus>({ state: 'off' });
  useEffect(() => {
    let alive = true;
    void window.chatbox
      .micMusicStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => undefined);
    const off = window.chatbox.onMicMusicStatus(setStatus);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return status;
}
