// Plays the Movement Sounds. Main reads VRChat's movement over OSC and pushes
// 'move' (still / walk / run) and 'once' (jump, land, sit, crouch, custom:…)
// events; this side owns the audio: the walking / running loop, one-shots,
// volume and which output device they go to (headphones, or a virtual cable
// mixed into the mic so other players hear them).

import { useEffect, useRef } from 'react';
import type { MotionMove, MotionPush, MotionSound, MotionSoundsConfig } from '../shared/types';

export const MOTION_DEFAULT: MotionSoundsConfig = {
  enabled: false,
  volume: 0.8,
  outputDeviceId: '',
  runSpeed: 3,
  sounds: {},
  custom: [],
};

/** Running with no running sound: the walking loop, this much faster. */
const RUN_FALLBACK_RATE = 1.3;

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
};

/** Blob URLs of loaded sound files, by stored file name. */
const urls = new Map<string, Promise<string>>();

function soundUrl(file: string): Promise<string> {
  let p = urls.get(file);
  if (!p) {
    const type = MIME[file.split('.').pop() ?? ''] ?? '';
    p = window.chatbox
      .motionSoundData(file)
      .then((bytes) => URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type })));
    p.catch(() => urls.delete(file));
    urls.set(file, p);
  }
  return p;
}

type SinkAudio = HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };

/** The saved output device's current id ('' = Windows default). Device ids
 *  can change when hardware is re-plugged, so fall back to the saved label. */
async function resolveSink(cfg: MotionSoundsConfig): Promise<string> {
  if (!cfg.outputDeviceId) return '';
  try {
    const outs = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === 'audiooutput',
    );
    if (outs.some((d) => d.deviceId === cfg.outputDeviceId)) return cfg.outputDeviceId;
    const byLabel = cfg.outputLabel && outs.find((d) => d.label === cfg.outputLabel);
    return byLabel ? byLabel.deviceId : '';
  } catch {
    return '';
  }
}

async function route(el: SinkAudio, sink: string): Promise<void> {
  if (!el.setSinkId) return;
  try {
    await el.setSinkId(sink);
  } catch {
    /* device gone: stays on the default output */
  }
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const volumeOf = (cfg: MotionSoundsConfig, s: MotionSound) => clamp01(cfg.volume * s.volume);

async function playOnce(cfg: MotionSoundsConfig, s: MotionSound, sink: string): Promise<void> {
  const el: SinkAudio = new Audio(await soundUrl(s.file));
  el.volume = volumeOf(cfg, s);
  await route(el, sink);
  await el.play().catch(() => undefined);
}

/** ▶ button on the feature page: play a sound once, as it would in game. */
export async function previewSound(cfg: MotionSoundsConfig, s: MotionSound): Promise<void> {
  await playOnce(cfg, s, await resolveSink(cfg));
}

/** Which sound a custom-parameter event ('custom:<Param>') maps to. */
function customSound(cfg: MotionSoundsConfig, id: string): MotionSound | undefined {
  const param = id.slice('custom:'.length);
  return cfg.custom.find((c) => c.param.trim() === param)?.sound;
}

/** Mount once (in App): listens for movement events and plays the sounds. */
export function useMotionSounds(cfg: MotionSoundsConfig | undefined): void {
  const cfgRef = useRef<MotionSoundsConfig>(cfg ?? MOTION_DEFAULT);
  const sinkRef = useRef('');
  const moveRef = useRef<MotionMove>('still');
  const loopRef = useRef<{ el: SinkAudio; key: string; sound: MotionSound } | null>(null);
  const tokenRef = useRef(0);

  const stopLoop = () => {
    tokenRef.current++;
    const cur = loopRef.current;
    loopRef.current = null;
    if (cur) {
      cur.el.pause();
      cur.el.removeAttribute('src');
      cur.el.load();
    }
  };

  const syncLoop = async () => {
    const c = cfgRef.current;
    const move = moveRef.current;
    const walk = c.sounds.walk;
    const run = c.sounds.run;
    const sound =
      !c.enabled || move === 'still' ? undefined : move === 'run' ? (run ?? walk) : walk;
    if (!sound) {
      stopLoop();
      return;
    }
    const rate = move === 'run' && !run ? RUN_FALLBACK_RATE : 1;
    const key = `${sound.file}@${rate}`;
    const cur = loopRef.current;
    if (cur?.key === key) {
      cur.el.volume = volumeOf(c, sound);
      return;
    }
    stopLoop();
    const token = tokenRef.current;
    const url = await soundUrl(sound.file).catch(() => '');
    if (!url || token !== tokenRef.current) return;
    const el: SinkAudio = new Audio(url);
    el.loop = true;
    el.playbackRate = rate;
    el.volume = volumeOf(c, sound);
    await route(el, sinkRef.current);
    if (token !== tokenRef.current) return;
    loopRef.current = { el, key, sound };
    await el.play().catch(() => undefined);
  };

  // Settings changed: new sounds / volume / device apply straight away.
  useEffect(() => {
    const c = cfg ?? MOTION_DEFAULT;
    cfgRef.current = c;
    let cancelled = false;
    void resolveSink(c).then((sink) => {
      if (cancelled) return;
      const changed = sink !== sinkRef.current;
      sinkRef.current = sink;
      if (changed && loopRef.current) void route(loopRef.current.el, sink);
      void syncLoop();
    });
    return () => {
      cancelled = true;
    };
    // syncLoop only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg]);

  useEffect(() => {
    const off = window.chatbox.onMotion((e: MotionPush) => {
      const c = cfgRef.current;
      if (e.type === 'move') {
        moveRef.current = e.move;
        void syncLoop();
      } else if (e.type === 'once' && c.enabled) {
        const s = e.id.startsWith('custom:')
          ? customSound(c, e.id)
          : c.sounds[e.id as keyof MotionSoundsConfig['sounds']];
        if (s) void playOnce(c, s, sinkRef.current);
      }
    });
    // A re-plugged headset can change device ids.
    const onDevices = () =>
      void resolveSink(cfgRef.current).then((sink) => {
        sinkRef.current = sink;
        if (loopRef.current) void route(loopRef.current.el, sink);
      });
    navigator.mediaDevices?.addEventListener('devicechange', onDevices);
    return () => {
      off();
      navigator.mediaDevices?.removeEventListener('devicechange', onDevices);
      stopLoop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
