// Movement Sounds page: pick a sound for walking, running, jumping, landing,
// sitting and crouching (plus the avatar's own parameters), the volume, and
// where the sounds play. The player itself lives in motionSounds.ts.

import { useEffect, useState } from 'react';
import { Play, Plus, X } from 'lucide-react';
import type {
  AppSettings,
  MotionKind,
  MotionLive,
  MotionSound,
  MotionSoundsConfig,
} from '../shared/types';
import { FeatGrid, FeatSection, FeatureHead, Field } from './featureLayout';
import { MOTION_DEFAULT, previewSound } from './motionSounds';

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

/** Audio outputs (speakers, headsets, virtual cables). */
function useAudioOutputs(): MediaDeviceInfo[] {
  const [outs, setOuts] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const load = () =>
      void navigator.mediaDevices
        ?.enumerateDevices()
        .then((all) =>
          setOuts(
            all.filter(
              (d) =>
                d.kind === 'audiooutput' &&
                d.deviceId !== 'default' &&
                d.deviceId !== 'communications',
            ),
          ),
        )
        .catch(() => setOuts([]));
    load();
    navigator.mediaDevices?.addEventListener('devicechange', load);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', load);
  }, []);
  return outs;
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
  const outs = useAudioOutputs();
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

  const deviceKnown = !cfg.outputDeviceId || outs.some((d) => d.deviceId === cfg.outputDeviceId);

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

        <FeatSection title="Output">
          <Field label="Play through">
            <select
              value={deviceKnown ? cfg.outputDeviceId : ''}
              onChange={(e) => {
                const d = outs.find((o) => o.deviceId === e.target.value);
                save({ outputDeviceId: e.target.value, outputLabel: d?.label ?? '' });
              }}
            >
              <option value="">Windows default</option>
              {outs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || 'Audio device'}
                </option>
              ))}
            </select>
          </Field>
          {!deviceKnown && cfg.outputLabel && (
            <p className="ms-error">“{cfg.outputLabel}” isn’t connected. Using Windows default.</p>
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
          <p className="small muted">
            Pick your headphones to hear the sounds yourself. For other players to hear them too,
            pick a virtual audio cable (like VB-Audio Virtual Cable) that you mix into the
            microphone VRChat uses.
          </p>
        </FeatSection>

        <FeatSection title="Running">
          <label className="inline-num">
            Count as running from
            <input
              type="number"
              min={1}
              max={20}
              step={0.5}
              value={cfg.runSpeed}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 1 && v <= 20) save({ runSpeed: v });
              }}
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
