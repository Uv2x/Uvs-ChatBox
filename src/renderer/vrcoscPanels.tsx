// UI panels for the VRCOSC-ported features (Phase 1 + 2 scaffolding).
//
// One file holds the panels (Weather, Voice Commands, Whisper STT, ChatBox
// Clips) so the diff against App.tsx stays minimal — App.tsx just imports
// and renders these by featureModule id.

import { useEffect, useState } from 'react';
import type { Action, AppSettings } from '../shared/types';
import { whisperCapture } from './whisperCapture';
import { Check, FeatGrid, FeatSection, FeatureHead, Field } from './featureLayout';
import { NumberField } from './fields';
import { HotkeyField, useHotkeyProblems } from './hotkeyField';
import { HOTKEYS } from '../shared/hotkeys';
import { GAMES, type GameId } from '../shared/games';

type Persist = (next: AppSettings) => void;

// ---------- Weather --------------------------------------------------------

export function WeatherPanel(props: {
  settings: AppSettings;
  onPersist: Persist;
  flash: (m: string) => void;
}) {
  const { settings, onPersist, flash } = props;
  const cfg = settings.weather ?? { enabled: false, query: '', unit: 'C' as const, auto: false };
  const [query, setQuery] = useState(cfg.query);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{
    city: string;
    tempC: number;
    tempF: number;
    desc: string;
    windKph: number;
    available: boolean;
  } | null>(null);

  const save = (next: Partial<NonNullable<AppSettings['weather']>>) =>
    onPersist({ ...settings, weather: { ...cfg, ...next } });

  // The weather chatbox line has TWO switches that BOTH must be on:
  //  1. settings.weather.enabled — the lookup / fetch.
  //  2. the `weather` chatbox module in settings.modules — whether the line
  //     is composed into the chatbox at all.
  // The old Modules/Build tab (which toggled #2) is gone, so this panel now
  // drives both from a single "Show in chatbox" toggle.
  const weatherModule = settings.modules.find((m) => m.id === 'weather');
  const moduleOn = !!weatherModule?.enabled;
  const showInChatbox = cfg.enabled && moduleOn;
  const setShow = (on: boolean) =>
    onPersist({
      ...settings,
      weather: { ...cfg, enabled: on },
      modules: settings.modules.map((m) => (m.id === 'weather' ? { ...m, enabled: on } : m)),
    });
  const previewNow = async () => {
    setBusy(true);
    try {
      const r = await window.chatbox.getWeather();
      setPreview(r);
      if (!r.available) flash('Weather unavailable — check your query.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="feat">
      <FeatureHead
        id="weather"
        title="Weather"
        desc="Shows your local weather in the chatbox. Uses Open-Meteo — no API key — cached for 30 minutes."
        toggle={{ on: showInChatbox, onChange: setShow, title: 'Show weather in chatbox' }}
      />

      <FeatGrid>
        <FeatSection title="Location">
          <Check
            checked={!!cfg.auto}
            onChange={(auto) => save({ auto })}
            label="Auto-detect my location"
            hint="Asks ipapi.co for your approximate city from your IP address — no typing needed. The {city} token shows that city to everyone in the instance."
          />
          <div className="fld-row">
            <Field label="City / postcode / zip" className="grow">
              <input
                type="text"
                placeholder={
                  cfg.auto ? 'Auto-detecting from your IP…' : 'e.g. Tokyo, 90210, London'
                }
                value={query}
                disabled={!!cfg.auto}
                onChange={(e) => setQuery(e.target.value)}
                onBlur={() => save({ query: query.trim() })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            </Field>
            <Field label="Unit" className="narrow">
              <select
                value={cfg.unit}
                onChange={(e) => save({ unit: e.target.value as 'C' | 'F' })}
              >
                <option value="C">°C</option>
                <option value="F">°F</option>
              </select>
            </Field>
          </div>
        </FeatSection>

        <FeatSection title="Preview">
          <p className="small muted">
            Fetch the weather now to check the location. The weather line only appears while{' '}
            <b>Live Updates</b> are running.
          </p>
          <div className="row">
            <button
              className="btn ghost"
              disabled={busy || (!cfg.auto && !query.trim())}
              onClick={previewNow}
            >
              {busy ? 'Fetching…' : cfg.auto ? 'Detect + preview' : 'Preview now'}
            </button>
          </div>
          {preview && preview.available && (
            <div className="fs-preview">
              <span className="fs-preview-k">Now</span>
              <span>
                {preview.city}: {cfg.unit === 'F' ? preview.tempF : preview.tempC}° {preview.desc} ·
                wind {preview.windKph} km/h
              </span>
            </div>
          )}
        </FeatSection>
      </FeatGrid>
    </div>
  );
}

// ---------- Voice Commands ------------------------------------------------

export function VoiceCommandsPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const cfg = settings.voiceCommands ?? { enabled: false, wakeWord: 'uvy', commands: [] };
  const save = (next: Partial<NonNullable<AppSettings['voiceCommands']>>) =>
    onPersist({ ...settings, voiceCommands: { ...cfg, ...next } });

  const problems = useHotkeyProblems();

  const updateCmd = (id: string, patch: { match?: string; actions?: Action[]; hotkey?: string }) =>
    save({ commands: cfg.commands.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const removeCmd = (id: string) => save({ commands: cfg.commands.filter((c) => c.id !== id) });
  const addCmd = () =>
    save({
      commands: [
        ...cfg.commands,
        {
          id: 'vc_' + Math.random().toString(36).slice(2, 8),
          match: '',
          actions: [{ kind: 'sendText', text: '' }],
        },
      ],
    });

  return (
    <div className="feat">
      <FeatureHead
        id="voice"
        title="Voice & Shortcuts"
        desc="Do things without leaving VRChat: say a command while you’re dictating, or press a keyboard shortcut. The switch is for the voice commands; shortcuts work either way."
        toggle={{
          on: cfg.enabled,
          onChange: (enabled) => save({ enabled }),
          title: 'Enable voice commands',
        }}
      />

      <FeatGrid>
        <FeatSection title="Shortcuts" wide>
          {HOTKEYS.map((h) => (
            <div className="hk-row" key={h.id}>
              <span className="hk-what">
                <b>{h.label}</b>
                <span className="small muted">{h.hint}</span>
              </span>
              <HotkeyField
                label={h.label}
                value={settings.hotkeys?.[h.id]}
                problem={problems[h.id]}
                onChange={(accel) =>
                  onPersist({ ...settings, hotkeys: { ...settings.hotkeys, [h.id]: accel } })
                }
              />
            </div>
          ))}
          <p className="small muted">
            They work while VRChat is in front. In the headset, the VR Overlay has a Dictate button.
          </p>
        </FeatSection>

        <FeatSection title="Wake word">
          <Field label="Say this before a command">
            <input
              type="text"
              value={cfg.wakeWord}
              onChange={(e) => save({ wakeWord: e.target.value })}
              placeholder="uvy"
            />
          </Field>
          <p className="small muted">
            Say it, then the command: &quot;{cfg.wakeWord || 'uvy'}, set status AFK&quot;. Leave it
            empty and commands work without it.
          </p>
        </FeatSection>

        <FeatSection title="Commands" wide>
          <div className="vc-list">
            {cfg.commands.map((c) => (
              <div className="vc-cmd" key={c.id}>
                <div className="vc-row row">
                  <input
                    className="grow"
                    type="text"
                    aria-label="Words to say"
                    placeholder='What you say, e.g. "set status afk"'
                    value={c.match}
                    onChange={(e) => updateCmd(c.id, { match: e.target.value })}
                  />
                  <button
                    className="btn ghost tiny"
                    onClick={() => removeCmd(c.id)}
                    aria-label="Remove command"
                    title="Remove command"
                  >
                    ✕
                  </button>
                </div>
                <ActionList
                  settings={settings}
                  actions={c.actions as Action[]}
                  onChange={(actions) => updateCmd(c.id, { actions })}
                />
                <div className="vc-steps">
                  <HotkeyField
                    label={c.match || 'this command'}
                    value={c.hotkey}
                    problem={problems[`voice:${c.id}`]}
                    onChange={(hotkey) => updateCmd(c.id, { hotkey })}
                  />
                </div>
              </div>
            ))}
            {cfg.commands.length === 0 && <p className="fs-empty">No commands yet.</p>}
          </div>
          <div className="row">
            <button className="btn ghost" onClick={addCmd}>
              + Add command
            </button>
          </div>
        </FeatSection>
      </FeatGrid>
    </div>
  );
}

/** What a voice command can do, in the order of the menu. */
const ACTION_LABELS: Partial<Record<Action['kind'], string>> = {
  sendText: 'Send a message',
  setStatus: 'Set status',
  clearChatbox: 'Clear the chatbox',
  switchProfile: 'Switch profile',
  setPaused: 'Pause or resume',
  stopDictation: 'Stop dictating',
  playGame: 'Play a game',
  setParameter: 'Set avatar parameter',
  delay: 'Wait',
};
const PARAM_PREFIX = '/avatar/parameters/';

function newAction(kind: Action['kind'], s: AppSettings): Action {
  switch (kind) {
    case 'setStatus':
      return { kind, statusId: s.statuses[0]?.id ?? '' };
    case 'switchProfile':
      return { kind, profileId: s.profiles[0]?.id ?? '' };
    case 'setParameter':
      return { kind, address: PARAM_PREFIX, value: true, valueType: 'bool' };
    case 'delay':
      return { kind, ms: 1000 };
    case 'setPaused':
      return { kind, paused: true };
    case 'playGame':
      return { kind, game: 'dice' };
    case 'clearChatbox':
    case 'stopDictation':
      return { kind };
    default:
      return { kind: 'sendText', text: '' };
  }
}

/** The steps of one voice command, run from top to bottom. */
function ActionList(props: {
  settings: AppSettings;
  actions: Action[];
  onChange: (next: Action[]) => void;
}) {
  const { settings, actions, onChange } = props;
  const set = (i: number, a: Action) => onChange(actions.map((x, n) => (n === i ? a : x)));
  return (
    <div className="vc-steps">
      {actions.map((a, i) => (
        <div className="vc-step row" key={i}>
          <select
            aria-label={`Step ${i + 1}`}
            value={a.kind}
            onChange={(e) => set(i, newAction(e.target.value as Action['kind'], settings))}
          >
            {/* Written by hand in settings.json: shown, and kept. */}
            {!ACTION_LABELS[a.kind] && <option value={a.kind}>{a.kind}</option>}
            {Object.entries(ACTION_LABELS).map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </select>
          <ActionFields settings={settings} action={a} onChange={(next) => set(i, next)} />
          <button
            className="btn ghost tiny"
            aria-label="Remove step"
            title="Remove step"
            onClick={() => onChange(actions.filter((_, n) => n !== i))}
          >
            ✕
          </button>
        </div>
      ))}
      <button
        className="btn ghost tiny"
        onClick={() => onChange([...actions, newAction('sendText', settings)])}
      >
        + Add step
      </button>
    </div>
  );
}

function ActionFields(props: {
  settings: AppSettings;
  action: Action;
  onChange: (a: Action) => void;
}) {
  const { settings, action: a, onChange } = props;
  if (a.kind === 'sendText') {
    return (
      <input
        className="grow"
        type="text"
        aria-label="Message"
        placeholder="Message to send"
        value={a.text}
        onChange={(e) => onChange({ ...a, text: e.target.value })}
      />
    );
  }
  if (a.kind === 'setStatus') {
    return (
      <select
        className="grow"
        aria-label="Status"
        value={a.statusId}
        onChange={(e) => onChange({ ...a, statusId: e.target.value })}
      >
        {!settings.statuses.some((s) => s.id === a.statusId) && (
          <option value={a.statusId}>(deleted status)</option>
        )}
        {settings.statuses.map((s) => (
          <option key={s.id} value={s.id}>
            {s.icon} {s.label}
          </option>
        ))}
      </select>
    );
  }
  if (a.kind === 'switchProfile') {
    return (
      <select
        className="grow"
        aria-label="Profile"
        value={a.profileId}
        onChange={(e) => onChange({ ...a, profileId: e.target.value })}
      >
        {!settings.profiles.some((p) => p.id === a.profileId) && (
          <option value={a.profileId}>(deleted profile)</option>
        )}
        {settings.profiles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    );
  }
  if (a.kind === 'setParameter') {
    const name = a.address.startsWith(PARAM_PREFIX)
      ? a.address.slice(PARAM_PREFIX.length)
      : a.address;
    return (
      <>
        <input
          className="grow mono"
          type="text"
          aria-label="Parameter name"
          placeholder="Parameter name"
          value={name}
          onChange={(e) => {
            const v = e.target.value.trim();
            onChange({ ...a, address: v.startsWith('/') ? v : PARAM_PREFIX + v });
          }}
        />
        <select
          aria-label="Parameter type"
          value={a.valueType}
          onChange={(e) => {
            const valueType = e.target.value as typeof a.valueType;
            onChange({ ...a, valueType, value: valueType === 'bool' ? true : 1 });
          }}
        >
          <option value="bool">On / off</option>
          <option value="int">Whole number</option>
          <option value="float">Decimal</option>
        </select>
        {a.valueType === 'bool' ? (
          <select
            aria-label="Value"
            value={a.value ? '1' : '0'}
            onChange={(e) => onChange({ ...a, value: e.target.value === '1' })}
          >
            <option value="1">On</option>
            <option value="0">Off</option>
          </select>
        ) : (
          <NumberField
            aria-label="Value"
            step={a.valueType === 'float' ? 0.1 : 1}
            value={Number(a.value)}
            onCommit={(value) => onChange({ ...a, value })}
          />
        )}
      </>
    );
  }
  if (a.kind === 'setPaused') {
    return (
      <select
        className="grow"
        aria-label="Pause or resume"
        value={a.paused ? '1' : '0'}
        onChange={(e) => onChange({ ...a, paused: e.target.value === '1' })}
      >
        <option value="1">Pause everything</option>
        <option value="0">Resume</option>
      </select>
    );
  }
  if (a.kind === 'playGame') {
    return (
      <select
        className="grow"
        aria-label="Game"
        value={a.game}
        onChange={(e) => onChange({ ...a, game: e.target.value as GameId })}
      >
        {GAMES.map((g) => (
          <option key={g.id} value={g.id}>
            {g.icon} {g.label}
          </option>
        ))}
      </select>
    );
  }
  if (a.kind === 'delay') {
    return (
      <label className="row grow">
        <NumberField
          min={1}
          max={60}
          aria-label="Seconds to wait"
          value={Math.round(a.ms / 1000)}
          onCommit={(sec) => onChange({ ...a, ms: sec * 1000 })}
        />
        seconds
      </label>
    );
  }
  return <span className="grow" />;
}

// ---------- Whisper STT (Phase 2b) ----------------------------------------

type ModelChoice = 'tiny' | 'tiny.en' | 'base' | 'base.en' | 'small' | 'small.en' | 'custom';
const MODEL_LABELS: { id: ModelChoice; label: string; size: string }[] = [
  { id: 'tiny.en', label: 'tiny.en — English-only, fastest', size: '~75 MB' },
  { id: 'tiny', label: 'tiny — multilingual', size: '~75 MB' },
  { id: 'base.en', label: 'base.en — English-only', size: '~142 MB' },
  { id: 'base', label: 'base — multilingual', size: '~142 MB' },
  { id: 'small.en', label: 'small.en — English-only, best', size: '~466 MB' },
  { id: 'small', label: 'small — multilingual', size: '~466 MB' },
  { id: 'custom', label: 'Custom path…', size: '' },
];

export function WhisperPanel(props: {
  settings: AppSettings;
  onPersist: Persist;
  flash: (m: string) => void;
  /** What dictation heard last (also while this page was closed). */
  lastPhrase: string;
}) {
  const { settings, onPersist, flash, lastPhrase } = props;
  const engine = settings.sttEngine ?? 'uwp';
  const cfg = settings.whisper ?? {
    binPath: '',
    modelPath: '',
    modelChoice: 'tiny.en' as ModelChoice,
    language: 'auto',
  };
  // Mic capture lives in the whisperCapture singleton (started by main's
  // 'ready' event from any start path); this panel only mirrors it.
  const [running, setRunning] = useState(whisperCapture.isRunning());
  const [starting, setStarting] = useState(whisperCapture.isStarting());
  const [dlState, setDlState] = useState<{ model: string; got: number; total: number } | null>(
    null,
  );
  const [error, setError] = useState(whisperCapture.lastError());

  const saveEngine = (e: 'uwp' | 'whisper') => onPersist({ ...settings, sttEngine: e });
  const saveCfg = (patch: Partial<typeof cfg>) =>
    onPersist({ ...settings, whisper: { ...cfg, ...patch } });

  // Subscribe to download progress (multiplexed event).
  useEffect(() => {
    // One that was started before this page was opened.
    void window.chatbox.whisperDownloadState().then((ev) => {
      if (ev?.event === 'start' || ev?.event === 'progress') {
        setDlState(
          (now) => now ?? { model: ev.model ?? '', got: ev.got ?? 0, total: ev.total ?? 0 },
        );
      }
    });
    const off = window.chatbox.onWhisperDownload((ev) => {
      if (ev.event === 'start' || ev.event === 'progress') {
        setDlState({ model: ev.model ?? '', got: ev.got ?? 0, total: ev.total ?? 0 });
      } else if (ev.event === 'done') {
        setDlState(null);
        flash(`Model downloaded: ${ev.model}`);
      } else if (ev.event === 'error') {
        setDlState(null);
        setError(ev.message ?? 'Download failed');
      }
    });
    return off;
  }, [flash]);

  // Mirror the capture singleton (mic on/off, mic errors).
  useEffect(
    () =>
      whisperCapture.subscribe(() => {
        setRunning(whisperCapture.isRunning());
        setStarting(whisperCapture.isStarting());
        const err = whisperCapture.lastError();
        if (err) setError(err);
      }),
    [],
  );

  // Subscribe to STT events for live feedback while the Whisper engine runs.
  useEffect(() => {
    if (engine !== 'whisper') return;
    const off = window.chatbox.onSpeechEvent((e) => {
      const ev = e as { event?: string; text?: string; message?: string };
      if (ev.event === 'error' || ev.event === 'fatal') setError(ev.message ?? '');
    });
    return off;
  }, [engine]);

  // Main starts the engine and reports 'ready'; the capture singleton opens
  // the mic on that, the same as for the mic button and the VR overlay.
  const startWhisper = async () => {
    setError('');
    await window.chatbox.startSpeechToText();
  };
  const stopWhisper = async () => {
    whisperCapture.stop();
    await window.chatbox.stopSpeechToText();
  };

  const downloadModel = async () => {
    setError('');
    const r = await window.chatbox.whisperDownload(cfg.modelChoice);
    if (!r.ok) setError(r.error ?? 'Download failed');
  };

  const dlPct =
    dlState && dlState.total > 0
      ? Math.min(100, Math.round((dlState.got / dlState.total) * 100))
      : 0;

  return (
    <FeatSection title="Recognition engine">
      <p className="small muted">
        <b>Windows</b> works out of the box. <b>Whisper</b> runs offline and is usually more
        accurate, but needs the whisper.cpp program and a model file (download below).
      </p>
      <div className="seg">
        <button
          className={`seg-btn ${engine === 'uwp' ? 'on' : ''}`}
          onClick={() => saveEngine('uwp')}
        >
          Windows (default)
        </button>
        <button
          className={`seg-btn ${engine === 'whisper' ? 'on' : ''}`}
          onClick={() => saveEngine('whisper')}
        >
          Whisper (offline)
        </button>
      </div>

      {engine === 'whisper' && (
        <>
          <h4 className="mt">whisper.cpp binary</h4>
          <p className="small muted">
            Drop <code>whisper-cli.exe</code> (or <code>main.exe</code>) into
            <code> %APPDATA%\osc-chatbox\whisper\bin\ </code>or set an absolute path here. Download
            whisper.cpp from
            <code> github.com/ggerganov/whisper.cpp</code>.
          </p>
          <input
            type="text"
            className="grow"
            placeholder="Optional: absolute path to whisper-cli.exe"
            value={cfg.binPath}
            onChange={(e) => saveCfg({ binPath: e.target.value })}
          />

          <h4 className="mt">Model</h4>
          <select
            value={cfg.modelChoice}
            onChange={(e) => saveCfg({ modelChoice: e.target.value as ModelChoice })}
          >
            {MODEL_LABELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
                {m.size ? ` · ${m.size}` : ''}
              </option>
            ))}
          </select>
          {cfg.modelChoice === 'custom' ? (
            <input
              type="text"
              className="grow mt"
              placeholder="Absolute path to a ggml-*.bin file"
              value={cfg.modelPath}
              onChange={(e) => saveCfg({ modelPath: e.target.value })}
            />
          ) : (
            <div className="row mt">
              <button className="btn ghost" onClick={downloadModel} disabled={dlState !== null}>
                {dlState ? `Downloading ${dlState.model}… ${dlPct}%` : '⬇ Download selected model'}
              </button>
            </div>
          )}
          {dlState && dlState.total > 0 && (
            <div className="dl-bar">
              <div className="dl-fill" style={{ width: `${dlPct}%` }} />
            </div>
          )}

          <h4 className="mt">Language</h4>
          <select value={cfg.language} onChange={(e) => saveCfg({ language: e.target.value })}>
            <option value="auto">Auto-detect</option>
            <option value="en">English</option>
            <option value="ja">Japanese</option>
            <option value="es">Spanish</option>
            <option value="fr">French</option>
            <option value="de">German</option>
            <option value="ar">Arabic</option>
            <option value="ko">Korean</option>
            <option value="zh">Chinese</option>
            <option value="pt">Portuguese</option>
            <option value="ru">Russian</option>
          </select>
          {cfg.modelChoice.endsWith('.en') && (
            <p className="small muted">
              The chosen model only knows English. For another language, pick one without “.en”.
            </p>
          )}

          <h4 className="mt">Control</h4>
          <div className="row">
            <button className="btn" onClick={running || starting ? stopWhisper : startWhisper}>
              {running || starting ? '■ Stop' : '🎙️ Start Whisper'}
            </button>
            {starting && <span className="small muted">Opening the microphone…</span>}
            {running && <span className="small muted">Listening…</span>}
          </div>
          <p className="small muted">
            The mic button next to Send and the VR overlay&apos;s Dictate button use Whisper too
            while it&apos;s selected.
          </p>
          <div className="row">
            <span className="small muted">Last phrase:</span>
            <span className="stt-heard">
              {lastPhrase ? `"${lastPhrase}"` : <em className="muted">(none yet)</em>}
            </span>
          </div>
          {error && (
            <p className="small" style={{ color: 'var(--danger)' }}>
              {error}
            </p>
          )}
        </>
      )}
    </FeatSection>
  );
}

// ---------- ChatBox Clip system (Phase 2) ---------------------------------

/** Tokens a clip's text can use (filled in by main's clip picker). */
const CLIP_TOKENS = [
  'time',
  'title',
  'artist',
  'album',
  'musicPlaying',
  'cpuLoad',
  'gpuLoad',
  'ramUsed',
  'ramTotal',
  'cpuTemp',
  'gpuTemp',
  'vramUsed',
  'vramTotal',
  'netDown',
  'netUp',
  'afk',
  'idle',
  'muted',
  'deafened',
  'city',
  'temp',
  'tempC',
  'tempF',
  'desc',
  'session',
  'percent',
  'charging',
  'devices',
  'ping',
  'region',
  'world',
  'playerCount',
  'instanceType',
];

export function ClipsPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const cfg = settings.chatboxClips ?? { enabled: false, tickSec: 4, clips: [] };
  const save = (next: Partial<NonNullable<AppSettings['chatboxClips']>>) =>
    onPersist({ ...settings, chatboxClips: { ...cfg, ...next } });

  const addClip = () =>
    save({
      clips: [
        ...cfg.clips,
        {
          id: 'cl_' + Math.random().toString(36).slice(2, 8),
          label: `Clip ${cfg.clips.length + 1}`,
          text: '',
          priority: 0,
          enabled: true,
          condition: '',
        },
      ],
    });
  const update = (
    id: string,
    patch: Partial<NonNullable<AppSettings['chatboxClips']>['clips'][number]>,
  ) => save({ clips: cfg.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const remove = (id: string) => save({ clips: cfg.clips.filter((c) => c.id !== id) });

  return (
    <div className="feat">
      <FeatureHead
        id="clips"
        title="ChatBox Clips"
        desc="Each clip is a chatbox line with a priority and an optional condition. Each time the chatbox updates, the highest-priority clip whose condition is true is sent. Your own messages and statuses are shown above it."
        toggle={{
          on: cfg.enabled,
          onChange: (enabled) => save({ enabled }),
          title: 'Enable clip-driven chatbox',
        }}
      />

      <FeatGrid>
        <FeatSection title="Conditions and tokens">
          <p className="small muted">
            Conditions use the template rules, e.g. <code>musicPlaying</code>, <code>afk</code> or{' '}
            <code>{'cpuLoad > 80'}</code>. Clip text can use these tokens in braces, e.g.{' '}
            <code>{'{title}'}</code>:
          </p>
          <p className="small muted" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {CLIP_TOKENS.map((t) => (
              <code key={t}>{`{${t}}`}</code>
            ))}
          </p>
        </FeatSection>

        <FeatSection title="Clips" wide>
          {cfg.clips.length === 0 && <p className="fs-empty">No clips yet.</p>}
          <div className="clip-list">
            {cfg.clips.map((c) => (
              <div className="clip-row" key={c.id}>
                <div className="row">
                  <input
                    className="grow"
                    placeholder="Label"
                    value={c.label}
                    onChange={(e) => update(c.id, { label: e.target.value })}
                  />
                  <label className="row tiny">
                    Priority
                    <NumberField
                      value={c.priority}
                      onCommit={(priority) => update(c.id, { priority })}
                    />
                  </label>
                  <label className="chk small">
                    <input
                      type="checkbox"
                      checked={c.enabled}
                      onChange={(e) => update(c.id, { enabled: e.target.checked })}
                    />
                    On
                  </label>
                  <button
                    className="btn ghost tiny"
                    onClick={() => remove(c.id)}
                    aria-label="Remove clip"
                  >
                    ✕
                  </button>
                </div>
                <input
                  className="mt grow"
                  placeholder='Text (tokens allowed, e.g. "🎵 {title} — {artist}")'
                  value={c.text}
                  onChange={(e) => update(c.id, { text: e.target.value })}
                />
                <input
                  className="mt grow"
                  placeholder='Condition (optional, e.g. "musicPlaying" or "cpuLoad > 80")'
                  value={c.condition ?? ''}
                  onChange={(e) => update(c.id, { condition: e.target.value })}
                />
              </div>
            ))}
          </div>
          <div className="row">
            <button className="btn ghost" onClick={addClip}>
              + Add clip
            </button>
          </div>
        </FeatSection>
      </FeatGrid>
    </div>
  );
}
