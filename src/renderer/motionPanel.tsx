// Movement Sounds page: pick a sound for walking, running, jumping, landing,
// sitting and crouching (plus the avatar's own parameters), the volume, and
// where the sounds play. The player itself lives in motionSounds.ts.

import { useEffect, useRef, useState } from 'react';
import { Play, Plus, X } from 'lucide-react';
import type {
  AppSettings,
  MotionKind,
  MotionLive,
  MotionSound,
  MotionSoundsConfig,
} from '../shared/types';
import { Check, FeatGrid, FeatSection, FeatureHead, Field } from './featureLayout';
import { NumberField } from './fields';
import {
  MOTION_DEFAULT,
  cablePartner,
  deviceFamily,
  findDevice,
  isCable,
  listDevices,
  micMixLevel,
  previewSound,
  resolveCable,
  useMicMixState,
} from './motionSounds';

type Persist = (next: AppSettings) => void;

const KINDS: { id: MotionKind; label: string; hint: string }[] = [
  { id: 'walk', label: 'Walking', hint: 'Loops while you walk.' },
  {
    id: 'run',
    label: 'Running',
    hint: 'Loops while you run. Left empty, the walking sound plays a bit faster.',
  },
  { id: 'jump', label: 'Jump', hint: 'Plays once when you jump.' },
  { id: 'land', label: 'Landing', hint: 'After a jump or a fall.' },
  { id: 'sit', label: 'Sit down', hint: 'Chairs and seats in worlds.' },
  { id: 'crouch', label: 'Crouch', hint: 'Crouching or going prone.' },
];

const MAX_CUSTOM = 8;
const MOVE_TEXT = { still: 'Standing still', walk: 'Walking', run: 'Running' } as const;

/** Live movement from VRChat, for the status strip. */
function useMotionLive(): MotionLive | null {
  const [live, setLive] = useState<MotionLive | null>(null);
  useEffect(() => {
    let cancelled = false;
    void window.chatbox.motionGetState().then((s) => {
      if (!cancelled) setLive(s);
    });
    const off = window.chatbox.onMotion((e) => {
      if (e.type === 'state') setLive(e.state);
    });
    return () => {
      cancelled = true;
      off();
    };
  }, []);
  return live;
}

/** Audio devices of one kind, kept up to date as things are plugged in. Null
 *  until Windows has listed them: nothing is missing yet. */
function useAudioDevices(kind: MediaDeviceKind): MediaDeviceInfo[] | null {
  const [list, setList] = useState<MediaDeviceInfo[] | null>(null);
  useEffect(() => {
    const load = () => void listDevices(kind).then(setList);
    load();
    navigator.mediaDevices?.addEventListener('devicechange', load);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', load);
  }, [kind]);
  return list;
}

/** Live loudness of what VRChat hears from the mic mix. */
function MicMeter() {
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      if (bar.current) bar.current.style.transform = `scaleX(${micMixLevel()})`;
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <span className="ms-meter" aria-hidden="true">
      <span ref={bar} />
    </span>
  );
}

/** Your mic, the virtual cable, the VRChat steps and the mix status. Shared
 *  by Movement Sounds and Music Through Mic: both use the same mix, and the
 *  choices are saved in motionSounds (micId / cableId). */
export function MicRouteFields(props: {
  settings: AppSettings;
  onPersist: Persist;
  /** Status line while the mix is running. */
  liveText: string;
  /** Status line while it's off. */
  offText: string;
}) {
  const { settings, onPersist } = props;
  const cfg: MotionSoundsConfig = { ...MOTION_DEFAULT, ...(settings.motionSounds ?? {}) };
  const outsNow = useAudioDevices('audiooutput');
  const insNow = useAudioDevices('audioinput');
  const outs = outsNow ?? [];
  const ins = insNow ?? [];
  const micState = useMicMixState();
  const save = (patch: Partial<MotionSoundsConfig>) =>
    onPersist({ ...settings, motionSounds: { ...cfg, ...patch } });

  const cable = resolveCable(cfg, outs);
  const partner = cable ? cablePartner(cable.label, ins) : undefined;
  // The cable's own microphone end would feed the mix back into itself.
  const mics = ins.filter((d) => !cable || deviceFamily(d.label) !== deviceFamily(cable.label));
  const micId = findDevice(mics, cfg.micId, cfg.micLabel);
  const micKnown = !cfg.micId || micId !== '';
  const micName = mics.find((d) => d.deviceId === micId)?.label || 'the one you used before';
  const cables = outs.filter((d) => isCable(d.label));
  const others = outs.filter((d) => !isCable(d.label));

  return (
    <>
      <div className="ms-fields">
        <Field label="Your microphone">
          <select
            value={micId}
            onChange={(e) => {
              const d = mics.find((m) => m.deviceId === e.target.value);
              save({ micId: e.target.value, micLabel: d?.label ?? '' });
            }}
          >
            <option value="">Windows default</option>
            {mics.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || 'Microphone'}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Virtual cable">
          <select
            value={cable?.deviceId ?? ''}
            onChange={(e) => {
              const d = outs.find((o) => o.deviceId === e.target.value);
              save({ cableId: e.target.value, cableLabel: d?.label ?? '' });
            }}
          >
            {!cable && <option value="">Pick a virtual cable…</option>}
            {cables.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
              </option>
            ))}
            {others.length > 0 && (
              <optgroup label="Other outputs">
                {others.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || 'Audio device'}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </Field>
      </div>
      {insNow && !micKnown && cfg.micLabel && (
        <p className="ms-error">“{cfg.micLabel}” isn’t connected. Using Windows default.</p>
      )}
      {outsNow && cables.length === 0 && (
        <p className="ms-error">
          No virtual cable found. Install the free VB-Audio Virtual Cable (or Steam, which adds
          “Steam Streaming Microphone”), then pick it here.
        </p>
      )}

      {cable && (
        <ol className="ms-steps">
          <li>
            In VRChat, open Settings → Audio &amp; Voice and set your microphone to{' '}
            <b>{partner?.label ?? `the recording end of “${cable.label}”`}</b>.
          </li>
          <li>
            Keep Uv’s Chat Box running (minimized is fine): your voice now reaches VRChat through
            it. Before you close it, or turn off both Movement Sounds’ mic route and Music Through
            Mic, set VRChat’s microphone back to <b>{micName}</b>.
          </li>
        </ol>
      )}

      <div className={`ms-status ${micState.state}`}>
        {micState.state === 'live' ? (
          <>
            <span className="ms-dot" />
            <span className="ms-status-text">{props.liveText}</span>
            <MicMeter />
          </>
        ) : micState.state === 'starting' ? (
          <span className="ms-status-text">Starting…</span>
        ) : micState.state === 'error' ? (
          <span className="ms-error">{micState.error}</span>
        ) : (
          <span className="ms-status-text">{props.offText}</span>
        )}
      </div>
    </>
  );
}

/** An output device picker ('' = Windows default). */
function OutputSelect(props: {
  outs: MediaDeviceInfo[] | null;
  id: string;
  label?: string;
  onPick: (id: string, label: string) => void;
}) {
  const { id, label, onPick } = props;
  const outs = props.outs ?? [];
  const current = findDevice(outs, id, label);
  const known = !id || current !== '' || !props.outs;
  return (
    <>
      <select
        value={current}
        onChange={(e) => {
          const d = outs.find((o) => o.deviceId === e.target.value);
          onPick(e.target.value, d?.label ?? '');
        }}
      >
        <option value="">Windows default</option>
        {outs.map((d) => (
          <option key={d.deviceId} value={d.deviceId}>
            {d.label || 'Audio device'}
          </option>
        ))}
      </select>
      {!known && label && (
        <p className="ms-error">“{label}” isn’t connected. Using Windows default.</p>
      )}
    </>
  );
}

/** One sound slot: file, test, remove, volume. */
function SoundPicker(props: {
  cfg: MotionSoundsConfig;
  sound?: MotionSound;
  onChange: (s: MotionSound | undefined) => void;
  onError: (msg: string) => void;
}) {
  const { cfg, sound, onChange, onError } = props;
  const pick = async () => {
    const r = await window.chatbox.motionPickSound();
    if (!r) return;
    if ('error' in r) {
      onError(r.error);
      return;
    }
    onError('');
    onChange({ file: r.file, name: r.name, volume: sound?.volume ?? 1 });
  };
  return (
    <div className="ms-pick">
      <button
        type="button"
        className={`btn tiny ms-file${sound ? ' set' : ''}`}
        onClick={() => void pick()}
        title={sound ? 'Choose a different sound' : 'Choose a sound file'}
      >
        {sound ? sound.name : 'Choose sound…'}
      </button>
      {sound && (
        <>
          <button
            type="button"
            className="btn tiny ms-icon"
            onClick={() => void previewSound(cfg, sound)}
            title="Play it"
            aria-label="Play it"
          >
            <Play size={13} />
          </button>
          <button
            type="button"
            className="btn tiny ms-icon"
            onClick={() => onChange(undefined)}
            title="Remove sound"
            aria-label="Remove sound"
          >
            <X size={13} />
          </button>
          <input
            type="range"
            className="ms-vol"
            min={0}
            max={100}
            value={Math.round(sound.volume * 100)}
            onChange={(e) => onChange({ ...sound, volume: Number(e.target.value) / 100 })}
            title={`Volume ${Math.round(sound.volume * 100)}%`}
            aria-label="Volume"
          />
        </>
      )}
    </div>
  );
}

/** Custom parameter name: saved when you leave the box, not every key. */
function ParamInput(props: { value: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(props.value);
  useEffect(() => setText(props.value), [props.value]);
  return (
    <input
      className="ms-param"
      value={text}
      placeholder="Parameter name"
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text.trim() !== props.value && props.onCommit(text.trim())}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

export function MotionSoundsPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const cfg: MotionSoundsConfig = { ...MOTION_DEFAULT, ...(settings.motionSounds ?? {}) };
  const live = useMotionLive();
  const outs = useAudioDevices('audiooutput');
  const [error, setError] = useState('');

  const save = (patch: Partial<MotionSoundsConfig>) =>
    onPersist({ ...settings, motionSounds: { ...cfg, ...patch } });
  const setSound = (id: MotionKind, s: MotionSound | undefined) => {
    const sounds = { ...cfg.sounds };
    if (s) sounds[id] = s;
    else delete sounds[id];
    save({ sounds });
  };
  const setCustom = (i: number, patch: Partial<MotionSoundsConfig['custom'][number]>) =>
    save({ custom: cfg.custom.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  const viaMic = cfg.route === 'mic';
  const others = outs?.filter((d) => !isCable(d.label)) ?? null;

  return (
    <div className="feat">
      <FeatureHead
        id="motion"
        title="Movement Sounds"
        desc="Plays a sound you pick when your avatar walks, runs, jumps and more. Reads your movement from VRChat over OSC."
        toggle={{ on: cfg.enabled, onChange: (on) => save({ enabled: on }) }}
      />
      <FeatGrid>
        <FeatSection title="Right now" wide>
          {!cfg.enabled ? (
            <p className="fs-empty">Off. Turn it on above to start listening.</p>
          ) : !live?.heard ? (
            <p className="fs-empty">
              Waiting for VRChat. In VRChat, open the Action Menu → Options → OSC and make sure it’s
              Enabled, then walk a few steps.
            </p>
          ) : (
            <div className="fs-preview ms-live">
              <span className={`ms-move ${live.move}`}>{MOVE_TEXT[live.move]}</span>
              <span className="ms-speed">{live.speed.toFixed(1)} m/s</span>
              <span className="ms-chip">{live.grounded ? 'On the ground' : 'In the air'}</span>
              {live.seated && <span className="ms-chip">Sitting</span>}
              {live.crouched && <span className="ms-chip">Crouching</span>}
            </div>
          )}
          {error && <p className="ms-error">{error}</p>}
        </FeatSection>

        <FeatSection title="Sounds" wide>
          <div className="ms-list">
            {KINDS.map((k) => (
              <div className="ms-row" key={k.id}>
                <div className="ms-text">
                  <span className="ms-label">{k.label}</span>
                  <span className="ms-hint">{k.hint}</span>
                </div>
                <SoundPicker
                  cfg={cfg}
                  sound={cfg.sounds[k.id]}
                  onChange={(s) => setSound(k.id, s)}
                  onError={setError}
                />
              </div>
            ))}
          </div>
        </FeatSection>

        <FeatSection title="Your avatar’s parameters" wide>
          <p className="small muted">
            Plays when one of your avatar’s own parameters turns on, like a toggle or a gesture.
            Type the name exactly as it is on your avatar.
          </p>
          {cfg.custom.length > 0 && (
            <div className="ms-list">
              {cfg.custom.map((c, i) => (
                <div className="ms-row" key={i}>
                  <div className="ms-text">
                    <ParamInput value={c.param} onCommit={(param) => setCustom(i, { param })} />
                  </div>
                  <div className="ms-pick-wrap">
                    <SoundPicker
                      cfg={cfg}
                      sound={c.sound}
                      onChange={(sound) => setCustom(i, { sound })}
                      onError={setError}
                    />
                    <button
                      type="button"
                      className="btn tiny ghost"
                      onClick={() => save({ custom: cfg.custom.filter((_, j) => j !== i) })}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {cfg.custom.length < MAX_CUSTOM && (
            <div>
              <button
                type="button"
                className="btn tiny"
                onClick={() => save({ custom: [...cfg.custom, { param: '' }] })}
              >
                <Plus size={13} /> Add parameter
              </button>
            </div>
          )}
        </FeatSection>

        <FeatSection title="Where the sounds play" wide>
          <div className="seg ms-route">
            <button
              type="button"
              className={`seg-btn ${viaMic ? '' : 'on'}`}
              onClick={() => save({ route: 'speakers' })}
            >
              My headphones
            </button>
            <button
              type="button"
              className={`seg-btn ${viaMic ? 'on' : ''}`}
              onClick={() => save({ route: 'mic' })}
            >
              Through my mic
            </button>
          </div>

          {!viaMic ? (
            <>
              <p className="small muted">
                Only you hear them. Pick “Through my mic” for other players to hear them too.
              </p>
              <Field label="Play on">
                <OutputSelect
                  outs={outs}
                  id={cfg.outputDeviceId}
                  label={cfg.outputLabel}
                  onPick={(outputDeviceId, outputLabel) => save({ outputDeviceId, outputLabel })}
                />
              </Field>
            </>
          ) : (
            <>
              <p className="small muted">
                Everyone near you in VRChat hears the sounds along with your voice. Windows can’t
                add sound to a real microphone, so the app mixes your mic and the sounds into a
                virtual cable, and VRChat listens to that cable instead.
              </p>
              <MicRouteFields
                settings={settings}
                onPersist={onPersist}
                liveText="Sending your mic and the sounds to VRChat"
                offText="Off. Turn Movement Sounds on at the top of the page to start."
              />

              <Check
                checked={!!cfg.hearToo}
                onChange={(hearToo) => save({ hearToo })}
                label="Hear the sounds myself too"
                hint="Plays them on your headphones as well. Your own voice isn’t played back."
              />
              {cfg.hearToo && (
                <Field label="Play on">
                  <OutputSelect
                    outs={others}
                    id={cfg.outputDeviceId}
                    label={cfg.outputLabel}
                    onPick={(outputDeviceId, outputLabel) => save({ outputDeviceId, outputLabel })}
                  />
                </Field>
              )}
            </>
          )}

          <label className="slider-row">
            Volume
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(cfg.volume * 100)}
              onChange={(e) => save({ volume: Number(e.target.value) / 100 })}
            />
            <b>{Math.round(cfg.volume * 100)}%</b>
          </label>
        </FeatSection>

        <FeatSection title="Running">
          <label className="inline-num">
            Count as running from
            <NumberField
              min={1}
              max={20}
              step={0.5}
              decimals
              value={cfg.runSpeed}
              onCommit={(runSpeed) => save({ runSpeed })}
            />
            m/s
          </label>
          <p className="small muted">
            VRChat’s usual speeds are about 2 m/s walking and 4 m/s running, but some worlds change
            them. Watch “Right now” while you move to find the right number.
          </p>
        </FeatSection>
      </FeatGrid>
    </div>
  );
}
