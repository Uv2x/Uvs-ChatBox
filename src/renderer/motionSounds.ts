// Plays the Movement Sounds. Main reads VRChat's movement over OSC and pushes
// 'move' (still / walk / run) and 'once' (jump, land, sit, crouch, custom:…)
// events; this side owns the audio: the walking / running loop, one-shots,
// volume and where they go. Two routes:
//   speakers — straight to an output device (Windows default, headphones…).
//   mic      — the "mic mix": your microphone plus the sounds, sent to a
//              virtual cable (Steam Streaming Microphone, VB-Audio Cable…)
//              that VRChat uses as its microphone, so other players hear
//              the sounds along with your voice.

import { useEffect, useRef, useSyncExternalStore } from 'react';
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
type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };

// ---- Devices ----

/** Playback ends of the usual virtual cables. Whatever plays into one comes
 *  out of its matching microphone. */
const CABLE_RE =
  /CABLE[ -]\w* ?Input|Steam Streaming Microphone|VoiceMeeter (Aux |VAIO3 )?Input|Virtual Audio Cable|VB-Audio/i;

export const isCable = (label: string) => CABLE_RE.test(label);

/** Windows' name for a device: Chromium's label without the USB id it adds
 *  ("Microphone (L80) (4c4a:4155)"), lower-cased. */
const windowsName = (label: string) =>
  label
    .replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '')
    .trim()
    .toLowerCase();

/** "CABLE Input (VB-Audio Virtual Cable)" → "vb-audio virtual cable". Both
 *  ends of a virtual cable share the name in brackets. */
export function deviceFamily(label: string): string {
  const s = windowsName(label);
  return (/\(([^()]*)\)$/.exec(s)?.[1] ?? s).trim();
}

/** How much quieter the mix must be so VRChat hears it at its real level:
 *  Windows applies the cable microphone's recording level on the way out,
 *  and Steam Streaming Microphone sits at +30 dB. Only ever turns it down. */
async function cableTrim(partnerLabel: string | undefined): Promise<number> {
  if (!partnerLabel) return 1;
  const levels = await window.chatbox.motionMicLevels().catch(() => []);
  const db = levels.find((l) => windowsName(l.name) === windowsName(partnerLabel))?.db ?? 0;
  return db > 0 ? 10 ** (-db / 20) : 1;
}

/** The cable's recording end: what to pick as the microphone in VRChat. */
export function cablePartner(
  cableLabel: string,
  inputs: readonly MediaDeviceInfo[],
): MediaDeviceInfo | undefined {
  const fam = deviceFamily(cableLabel);
  return inputs.find((d) => deviceFamily(d.label) === fam);
}

/** Real devices of one kind (without Windows' "Default" / "Communications"
 *  aliases). */
export async function listDevices(kind: MediaDeviceKind): Promise<MediaDeviceInfo[]> {
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === kind && d.deviceId !== 'default' && d.deviceId !== 'communications',
    );
  } catch {
    return [];
  }
}

/** A saved device's current id, or '' when it's missing. Ids can change
 *  when hardware is re-plugged, so fall back to the saved label. */
export function findDevice(list: readonly MediaDeviceInfo[], id = '', label = ''): string {
  if (!id) return '';
  if (list.some((d) => d.deviceId === id)) return id;
  return (label && list.find((d) => d.label === label)?.deviceId) || '';
}

/** The virtual cable to send the mic mix to: the saved one, else the first
 *  one found. Undefined when there's none (or the saved one is unplugged). */
export function resolveCable(
  cfg: MotionSoundsConfig,
  outs: readonly MediaDeviceInfo[],
): MediaDeviceInfo | undefined {
  if (cfg.cableId) {
    const id = findDevice(outs, cfg.cableId, cfg.cableLabel);
    return outs.find((d) => d.deviceId === id);
  }
  return outs.find((d) => isCable(d.label));
}

/** The speakers route's output id ('' = Windows default). */
async function resolveSink(cfg: MotionSoundsConfig): Promise<string> {
  if (!cfg.outputDeviceId) return '';
  return findDevice(await listDevices('audiooutput'), cfg.outputDeviceId, cfg.outputLabel);
}

async function route(el: SinkAudio, sink: string): Promise<void> {
  if (!el.setSinkId) return;
  try {
    await el.setSinkId(sink);
  } catch {
    /* device gone: stays on the default output */
  }
}

// ---- Mic mix ----

export type MicMixState =
  | { state: 'off' }
  | { state: 'starting' }
  | { state: 'live'; mic: string; cable: string }
  | { state: 'error'; error: string };

let micState: MicMixState = { state: 'off' };
const micListeners = new Set<() => void>();

function setMicState(s: MicMixState): void {
  micState = s;
  micListeners.forEach((f) => f());
}

/** The mic mix's state, for the feature page. */
export function useMicMixState(): MicMixState {
  return useSyncExternalStore(
    (f) => {
      micListeners.add(f);
      return () => micListeners.delete(f);
    },
    () => micState,
  );
}

interface Mix {
  key: string;
  ctx: SinkContext;
  stream: MediaStream;
  /** Every sound goes in here. */
  sounds: GainNode;
  /** What VRChat hears (voice + sounds), for the level meter. */
  meter: AnalyserNode;
  /** The sounds (not your voice) on your headphones, if asked for. */
  monitor: SinkAudio | null;
}

let mix: Mix | null = null;
/** Key of the last start that failed, so a volume change doesn't retry it. */
let failedKey = '';
let mixQueue: Promise<unknown> = Promise.resolve();

function closeMix(m: Mix): void {
  m.stream.getTracks().forEach((t) => t.stop());
  if (m.monitor) {
    m.monitor.pause();
    m.monitor.srcObject = null;
  }
  void m.ctx.close().catch(() => undefined);
}

function micError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError')
    return 'Windows blocked the microphone. In Windows Settings → Privacy & security → Microphone, turn on “Let desktop apps access your microphone”.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return 'Couldn’t find that microphone. Is it plugged in?';
  if (name === 'NotReadableError')
    return 'Couldn’t open the microphone. Another app may be holding it.';
  return `Couldn’t start: ${e instanceof Error ? e.message : String(e)}`;
}

/** Starts, restarts or stops the mic mix to match the settings. Calls run
 *  one at a time. `retry` tries again after a failure (devices changed). */
function syncMix(cfg: MotionSoundsConfig, retry = false): Promise<void> {
  const run = async () => {
    if (!cfg.enabled || cfg.route !== 'mic') {
      failedKey = '';
      if (mix) closeMix(mix);
      mix = null;
      if (micState.state !== 'off') setMicState({ state: 'off' });
      return;
    }
    const [outs, ins] = await Promise.all([listDevices('audiooutput'), listDevices('audioinput')]);
    const cable = resolveCable(cfg, outs);
    const micId = findDevice(ins, cfg.micId, cfg.micLabel);
    const hear = cfg.hearToo ? findDevice(outs, cfg.outputDeviceId, cfg.outputLabel) : null;
    const key = JSON.stringify([micId, cable?.deviceId ?? '', hear]);
    if (mix?.key === key) return;
    if (!mix && !retry && key === failedKey) return;

    if (mix) closeMix(mix);
    mix = null;
    const fail = (error: string) => {
      failedKey = key;
      setMicState({ state: 'error', error });
    };
    if (!cable) {
      fail(
        cfg.cableId
          ? `“${cfg.cableLabel || 'The virtual cable'}” isn’t connected.`
          : 'No virtual cable found. Pick one below.',
      );
      return;
    }
    const micLabel = ins.find((d) => d.deviceId === micId)?.label ?? '';
    if (micLabel && deviceFamily(micLabel) === deviceFamily(cable.label)) {
      fail('Your microphone can’t be the virtual cable itself. Pick your real microphone.');
      return;
    }

    setMicState({ state: 'starting' });
    const trim = await cableTrim(cablePartner(cable.label, ins)?.label);
    let stream: MediaStream | null = null;
    let ctx: SinkContext | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(micId ? { deviceId: { exact: micId } } : {}),
          // VRChat cleans up the voice itself; doing it twice sounds worse.
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      // "Windows default" can turn out to be the cable itself: that would
      // feed the mix back into itself.
      const opened = stream.getAudioTracks()[0]?.label ?? '';
      if (opened && deviceFamily(opened) === deviceFamily(cable.label))
        throw new Error(
          `your Windows default microphone is the virtual cable. Pick your real microphone.`,
        );
      ctx = new AudioContext({ latencyHint: 'interactive' }) as SinkContext;
      if (!ctx.setSinkId) throw new Error('this version can’t pick where audio goes.');
      try {
        await ctx.setSinkId(cable.deviceId);
      } catch {
        throw new Error(`couldn’t play into “${cable.label}”.`);
      }
      // voice + sounds → trim → cable. The meter and the headphones get them
      // before the trim, at the level VRChat ends up hearing.
      const voice = ctx.createMediaStreamSource(stream);
      const sounds = ctx.createGain();
      const out = ctx.createGain();
      out.gain.value = trim;
      out.connect(ctx.destination);
      const meter = ctx.createAnalyser();
      meter.fftSize = 1024;
      for (const node of [voice, sounds]) {
        node.connect(out);
        node.connect(meter);
      }
      let monitor: SinkAudio | null = null;
      if (hear !== null) {
        const dest = ctx.createMediaStreamDestination();
        sounds.connect(dest);
        monitor = new Audio() as SinkAudio;
        monitor.srcObject = dest.stream;
        await route(monitor, hear);
        void monitor.play().catch(() => undefined);
      }
      await ctx.resume().catch(() => undefined);
      mix = { key, ctx, stream, sounds, meter, monitor };
      failedKey = '';
      setMicState({
        state: 'live',
        mic: stream.getAudioTracks()[0]?.label || micLabel || 'your microphone',
        cable: cable.label,
      });
      if (trim < 1)
        console.info(
          `[motion] mic mix: cable boosts ${(-20 * Math.log10(trim)).toFixed(1)} dB, mix trimmed to match`,
        );
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => undefined);
      fail(micError(e));
    }
  };
  const p = mixQueue.then(run, run);
  mixQueue = p;
  return p;
}

const meterBuf = new Float32Array(1024);

/** Loudness of what VRChat hears right now, 0..1 (−60 dB … 0 dB). */
export function micMixLevel(): number {
  if (!mix) return 0;
  mix.meter.getFloatTimeDomainData(meterBuf);
  let sum = 0;
  for (const v of meterBuf) sum += v * v;
  const rms = Math.sqrt(sum / meterBuf.length);
  if (rms <= 0) return 0;
  return Math.min(1, Math.max(0, (20 * Math.log10(rms) + 60) / 60));
}

// ---- Playing ----

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const volumeOf = (cfg: MotionSoundsConfig, s: MotionSound) => clamp01(cfg.volume * s.volume);

/** A playing sound's link to where it plays. */
interface Hookup {
  setVolume: (v: number) => void;
  detach: () => void;
}

/** Sends an element into the mic mix (when it's running and `toMix`) or to
 *  the speakers route's output. */
async function hookUp(el: SinkAudio, vol: number, sink: string, toMix: boolean): Promise<Hookup> {
  const m = toMix ? mix : null;
  if (m) {
    const src = m.ctx.createMediaElementSource(el);
    const gain = m.ctx.createGain();
    gain.gain.value = vol;
    src.connect(gain).connect(m.sounds);
    return {
      setVolume: (v) => {
        gain.gain.value = v;
      },
      detach: () => {
        src.disconnect();
        gain.disconnect();
      },
    };
  }
  el.volume = vol;
  await route(el, sink);
  return {
    setVolume: (v) => {
      el.volume = v;
    },
    detach: () => undefined,
  };
}

/** Where sounds go right now; a playing loop is rebuilt when it changes. */
const routeKey = (sink: string) => (mix ? `mix:${mix.key}` : `out:${sink}`);

async function playOnce(
  cfg: MotionSoundsConfig,
  s: MotionSound,
  sink: string,
  toMix = true,
): Promise<void> {
  const el: SinkAudio = new Audio(await soundUrl(s.file));
  const link = await hookUp(el, volumeOf(cfg, s), sink, toMix);
  el.addEventListener('ended', () => link.detach(), { once: true });
  await el.play().catch(() => link.detach());
}

/** ▶ button on the feature page: play a sound once, as it would in game.
 *  With the mic mix on it goes to VRChat too; you hear it either way. */
export async function previewSound(cfg: MotionSoundsConfig, s: MotionSound): Promise<void> {
  const sink = await resolveSink(cfg);
  const live = mix !== null;
  if (live) await playOnce(cfg, s, sink, true);
  // The mix's own monitor already plays it on your headphones.
  if (!live || !cfg.hearToo) await playOnce(cfg, s, sink, false);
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
  const loopRef = useRef<{ el: SinkAudio; key: string; sound: MotionSound; link: Hookup } | null>(
    null,
  );
  const tokenRef = useRef(0);

  const stopLoop = () => {
    tokenRef.current++;
    const cur = loopRef.current;
    loopRef.current = null;
    if (cur) {
      cur.el.pause();
      cur.link.detach();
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
    const key = `${sound.file}@${rate}@${routeKey(sinkRef.current)}`;
    const cur = loopRef.current;
    if (cur?.key === key) {
      cur.link.setVolume(volumeOf(c, sound));
      return;
    }
    stopLoop();
    const token = tokenRef.current;
    const url = await soundUrl(sound.file).catch(() => '');
    if (!url || token !== tokenRef.current) return;
    const el: SinkAudio = new Audio(url);
    el.loop = true;
    el.playbackRate = rate;
    const link = await hookUp(el, volumeOf(c, sound), sinkRef.current, true);
    if (token !== tokenRef.current) {
      link.detach();
      return;
    }
    loopRef.current = { el, key, sound, link };
    await el.play().catch(() => undefined);
  };

  /** Re-check the mic mix and the output, then the loop. */
  const refresh = async (retry: boolean) => {
    const c = cfgRef.current;
    await syncMix(c, retry);
    const sink = await resolveSink(c);
    if (c !== cfgRef.current) return; // newer settings: their refresh follows
    sinkRef.current = sink;
    await syncLoop();
  };

  // Settings changed: new sounds / volume / route apply straight away.
  useEffect(() => {
    cfgRef.current = cfg ?? MOTION_DEFAULT;
    void refresh(false);
    // refresh only reads refs.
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
    // A re-plugged headset or cable can change device ids.
    const onDevices = () => void refresh(true);
    navigator.mediaDevices?.addEventListener('devicechange', onDevices);
    return () => {
      off();
      navigator.mediaDevices?.removeEventListener('devicechange', onDevices);
      stopLoop();
      void syncMix(MOTION_DEFAULT);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
