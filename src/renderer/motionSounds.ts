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

// Two features use the mix: Movement Sounds (route 'mic') and Music through
// my mic. It runs while either wants it and only rebuilds when the mic or
// the cable changes, so turning one of them on or off never cuts your voice.
// The mic and cable choices live in motionSounds (micId / cableId).

interface Mix {
  /** Which mic and cable it was built for. */
  key: string;
  /** Bumped on every rebuild, so attached parts know to re-attach. */
  gen: number;
  ctx: SinkContext;
  stream: MediaStream;
  /** Your microphone, as a node (music ducking listens to it). */
  voice: MediaStreamAudioSourceNode;
  /** Voice, sounds and music meet here: a limiter, so loud songs don't clip. */
  bus: DynamicsCompressorNode;
  /** Every Movement Sound goes in here. */
  sounds: GainNode;
  /** What VRChat hears (voice + sounds + music), for the level meter. */
  meter: AnalyserNode;
  /** Movement Sounds (not your voice) on your headphones, if asked for. */
  monitor: { el: SinkAudio; dest: MediaStreamAudioDestinationNode; device: string } | null;
}

/** What the features want from the mix right now. Read when a queued sync
 *  actually runs, so quick toggles collapse into one rebuild. */
interface MixWant {
  /** Movement Sounds settings: the mic, cable and headphone choices. */
  cfg: MotionSoundsConfig;
  /** Movement Sounds go to VRChat (on, route 'mic'). */
  motion: boolean;
  /** Music through my mic is on. */
  music: boolean;
}

let want: MixWant = { cfg: MOTION_DEFAULT, motion: false, music: false };
let mix: Mix | null = null;
let mixGen = 0;
/** Key of the last start that failed, so a volume change doesn't retry it. */
let failedKey = '';
let mixQueue: Promise<unknown> = Promise.resolve();
const mixListeners = new Set<() => void>();

/** Movement Sounds send to VRChat (and not to the speakers route). */
const motionToMix = (cfg: MotionSoundsConfig) => cfg.enabled && cfg.route === 'mic';

/** Called whenever the mix is built, rebuilt or closed. */
export function onMixChange(f: () => void): () => void {
  mixListeners.add(f);
  return () => mixListeners.delete(f);
}

/** The running mix, for Music through my mic to plug into. */
export function currentMix(): Pick<Mix, 'gen' | 'ctx' | 'voice' | 'bus' | 'meter'> | null {
  return mix;
}

function setMix(m: Mix | null): void {
  mix = m;
  mixListeners.forEach((f) => f());
}

function closeMonitor(m: Mix): void {
  if (!m.monitor) return;
  m.monitor.el.pause();
  m.monitor.el.srcObject = null;
  try {
    m.sounds.disconnect(m.monitor.dest);
  } catch {
    /* already gone */
  }
  m.monitor = null;
}

/** Movement Sounds on your headphones too (hearToo): attached and detached
 *  without rebuilding the mix. `device` null = no monitor. */
async function syncMonitor(m: Mix, device: string | null): Promise<void> {
  if ((m.monitor?.device ?? null) === device) return;
  closeMonitor(m);
  if (device === null) return;
  const dest = m.ctx.createMediaStreamDestination();
  m.sounds.connect(dest);
  const el = new Audio() as SinkAudio;
  el.srcObject = dest.stream;
  m.monitor = { el, dest, device };
  await route(el, device);
  void el.play().catch(() => undefined);
}

function closeMix(m: Mix): void {
  closeMonitor(m);
  m.stream.getTracks().forEach((t) => t.stop());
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

/** What Movement Sounds and Music through my mic want from the mix. Mounted
 *  once (in App); the mix follows it. */
export function useMicMix(
  motion: MotionSoundsConfig | undefined,
  musicOn: boolean | undefined,
): void {
  useEffect(() => {
    void setMixWant(motion ?? MOTION_DEFAULT, musicOn === true);
  }, [motion, musicOn]);

  useEffect(() => {
    // A re-plugged mic or cable can change device ids: try again.
    const onDevices = () => void syncMix(true);
    navigator.mediaDevices?.addEventListener('devicechange', onDevices);
    return () => {
      navigator.mediaDevices?.removeEventListener('devicechange', onDevices);
      void setMixWant(MOTION_DEFAULT, false);
    };
  }, []);
}

function setMixWant(cfg: MotionSoundsConfig, music: boolean): Promise<void> {
  want = { cfg, motion: motionToMix(cfg), music };
  return syncMix(false);
}

/** Starts, restarts or stops the mic mix to match `want`. Calls run one at a
 *  time. `retry` tries again after a failure (devices changed). */
function syncMix(retry: boolean): Promise<void> {
  const run = async () => {
    const { cfg } = want;
    if (!want.motion && !want.music) {
      failedKey = '';
      if (mix) {
        closeMix(mix);
        setMix(null);
      }
      if (micState.state !== 'off') setMicState({ state: 'off' });
      return;
    }
    const [outs, ins] = await Promise.all([listDevices('audiooutput'), listDevices('audioinput')]);
    const cable = resolveCable(cfg, outs);
    const micId = findDevice(ins, cfg.micId, cfg.micLabel);
    const hear =
      want.motion && cfg.hearToo ? findDevice(outs, cfg.outputDeviceId, cfg.outputLabel) : null;
    const key = JSON.stringify([micId, cable?.deviceId ?? '']);
    if (mix?.key === key) {
      await syncMonitor(mix, hear);
      return;
    }
    if (!mix && !retry && key === failedKey) return;

    if (mix) {
      closeMix(mix);
      setMix(null);
    }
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
      // voice + sounds (+ music) → limiter → trim → cable. The meter gets
      // them before the trim, at the level VRChat ends up hearing.
      const voice = ctx.createMediaStreamSource(stream);
      const sounds = ctx.createGain();
      const bus = ctx.createDynamicsCompressor();
      // A limiter just under full scale: only touches peaks that would clip
      // (VRChat clips the voice, and a loud song would crackle).
      bus.threshold.value = -1;
      bus.knee.value = 0;
      bus.ratio.value = 20;
      bus.attack.value = 0.002;
      bus.release.value = 0.1;
      const out = ctx.createGain();
      out.gain.value = trim;
      bus.connect(out).connect(ctx.destination);
      const meter = ctx.createAnalyser();
      meter.fftSize = 1024;
      for (const node of [voice, sounds]) {
        node.connect(bus);
        node.connect(meter);
      }
      await ctx.resume().catch(() => undefined);
      const m: Mix = { key, gen: ++mixGen, ctx, stream, voice, bus, sounds, meter, monitor: null };
      await syncMonitor(m, hear);
      setMix(m);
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
  // The mix can be running for Music through my mic alone: Movement Sounds
  // only go in when their own route is "through my mic".
  const m = toMix && want.motion ? mix : null;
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
const routeKey = (sink: string) => (mix && want.motion ? `mix:${mix.gen}` : `out:${sink}`);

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
  const live = mix !== null && want.motion;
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

  /** Re-check the output, then the loop. (The mix itself follows useMicMix;
   *  the loop re-routes through onMixChange.) */
  const refresh = async () => {
    const c = cfgRef.current;
    const sink = await resolveSink(c);
    if (c !== cfgRef.current) return; // newer settings: their refresh follows
    sinkRef.current = sink;
    await syncLoop();
  };

  // Settings changed: new sounds / volume / route apply straight away.
  useEffect(() => {
    cfgRef.current = cfg ?? MOTION_DEFAULT;
    void refresh();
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
    // A re-plugged headset can change device ids.
    const onDevices = () => void refresh();
    navigator.mediaDevices?.addEventListener('devicechange', onDevices);
    // The mix started, stopped or was rebuilt: re-route the walking loop.
    const offMix = onMixChange(() => void syncLoop());
    return () => {
      off();
      offMix();
      navigator.mediaDevices?.removeEventListener('devicechange', onDevices);
      stopLoop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
