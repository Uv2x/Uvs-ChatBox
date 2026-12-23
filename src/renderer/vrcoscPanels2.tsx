// Second batch of feature panels: Scheduled Status, Battery, and VR
// Notifications. Split from vrcoscPanels.tsx purely to keep each file readable.

import { useEffect, useState, type ReactNode } from 'react';
import type { AppSettings, QuestAdbState } from '../shared/types';
import {
  TOAST_PLACES,
  TOAST_SIZES,
  TOAST_STYLES,
  toastLook,
  type ToastLook,
} from '../shared/toastCard';
import { Chips } from './bubbleLabPanel';
import { WATER_MAX, WATER_MIN, waterConfig } from '../shared/water';
import { Clock, Plus } from 'lucide-react';
import { TokenToggles } from './tokenToggles';
import { Check, FeatGrid, FeatSection, FeatureHead, Field } from './featureLayout';
import { NumberField } from './fields';
import { useKept } from './kept';

type Persist = (next: AppSettings) => void;

// ---------- SteamVR in-headset notifications ------------------------------

type VrNotifyCfg = NonNullable<AppSettings['vrNotifications']>;
const VR_NOTIFY_DEFAULT: VrNotifyCfg = {
  enabled: false,
  onStatusChange: true,
  onLowBattery: true,
  lowBatteryPct: 20,
  durationSec: 6,
};

/** What you see in the headset, small, with a real card in it. */
function ToastPreview({ look }: { look: ToastLook }) {
  const [card, setCard] = useKept('vrnotify-card', '');
  useEffect(() => {
    if (!card) void window.chatbox.toastPreview().then(setCard, () => undefined);
  }, [card, setCard]);
  return (
    <div className={`vrt-view ${look.place} ${look.size}`}>
      {look.style === 'plain' ? (
        <span className="vrt-plain">SteamVR shows its own plain message here.</span>
      ) : (
        card && <img src={card} alt="A water break notification" />
      )}
    </div>
  );
}

export function VrNotifyPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const cfg = settings.vrNotifications ?? VR_NOTIFY_DEFAULT;
  const [testing, setTesting] = useKept('vrnotify-testing', false);
  const [result, setResult] = useKept('vrnotify-result', '');
  const save = (patch: Partial<VrNotifyCfg>) =>
    onPersist({ ...settings, vrNotifications: { ...cfg, ...patch } });

  const water = waterConfig(settings.water);
  const look = toastLook(cfg);

  const runTest = async (show: () => ReturnType<typeof window.chatbox.vrNotifyTest>) => {
    setTesting(true);
    setResult('Sending… put your headset on.');
    const r: { ok: boolean; error?: string; debug?: string } = await show().catch((e: Error) => ({
      ok: false,
      error: e.message,
    }));
    setTesting(false);
    setResult(
      r.ok
        ? '✅ Sent. You should have seen it in your headset.'
        : `⚠ Failed: ${r.error ?? 'unknown'}${r.debug ? ` (${r.debug})` : ''}`,
    );
  };

  return (
    <div className="feat">
      <FeatureHead
        id="vrnotify"
        title="VR Notifications"
        desc={
          <>
            Shows a message <b>inside your headset</b> for key events, so you don&apos;t have to
            check the desktop window. SteamVR only (Quest Link / Air Link / Virtual Desktop).
          </>
        }
        toggle={{
          on: cfg.enabled,
          onChange: (enabled) => save({ enabled }),
          title: 'Enable in-headset notifications',
        }}
      />

      <FeatGrid>
        <FeatSection title="Notify me">
          <Check
            disabled={!cfg.enabled}
            checked={cfg.onStatusChange}
            onChange={(onStatusChange) => save({ onStatusChange })}
            label="When my status changes"
          />
          <Check
            disabled={!cfg.enabled}
            checked={cfg.onLowBattery}
            onChange={(onLowBattery) => save({ onLowBattery })}
            label="When a VR device battery is low"
          />
          <Field label="Low-battery threshold (%)" className="narrow">
            <NumberField
              min={5}
              max={95}
              disabled={!cfg.enabled || !cfg.onLowBattery}
              value={cfg.lowBatteryPct}
              onCommit={(lowBatteryPct) => save({ lowBatteryPct })}
            />
          </Field>
        </FeatSection>

        <FeatSection title="Water break">
          <Check
            checked={water.enabled}
            onChange={(enabled) => onPersist({ ...settings, water: { ...water, enabled } })}
            label="Remind me to drink water"
            hint="Always on while you're in VR, also when the switch at the top is off."
          />
          <Field label="Every so many minutes in VR" className="narrow">
            <NumberField
              min={WATER_MIN}
              max={WATER_MAX}
              disabled={!water.enabled}
              value={water.everyMin}
              onCommit={(everyMin) => onPersist({ ...settings, water: { ...water, everyMin } })}
            />
          </Field>
          <div className="row">
            <button
              className="btn ghost"
              disabled={testing}
              onClick={() => void runTest(window.chatbox.waterTest)}
            >
              Show me one now
            </button>
          </div>
        </FeatSection>

        <FeatSection title="Look" wide>
          <div className="vrt">
            <ToastPreview look={look} />
            <div className="vrt-picks">
              <Chips
                label="Style"
                names={TOAST_STYLES}
                value={look.style}
                onPick={(style) => save({ style })}
              />
              {look.style === 'card' && (
                <>
                  <Chips
                    label="Where"
                    names={TOAST_PLACES}
                    value={look.place}
                    onPick={(place) => save({ place })}
                  />
                  <Chips
                    label="Size"
                    names={TOAST_SIZES}
                    value={look.size}
                    onPick={(size) => save({ size })}
                  />
                </>
              )}
            </div>
          </div>
          <Field label={`Stays on screen for ${cfg.durationSec ?? 6}s`}>
            <input
              type="range"
              min={2}
              max={20}
              step={1}
              disabled={!cfg.enabled && !water.enabled}
              value={cfg.durationSec ?? 6}
              onChange={(e) => save({ durationSec: Number(e.target.value) })}
            />
          </Field>
          <div className="row">
            <button
              className="btn ghost"
              disabled={testing}
              onClick={() => void runTest(window.chatbox.vrNotifyTest)}
            >
              {testing ? 'Sending…' : 'Show a test'}
            </button>
          </div>
          {result && (
            <p className="small" style={{ wordBreak: 'break-word' }}>
              {result}
            </p>
          )}
        </FeatSection>
      </FeatGrid>
    </div>
  );
}

// ---------- Scheduled Status by time-of-day -------------------------------

type SchedStatus = NonNullable<AppSettings['scheduledStatuses']>[number];

export function ScheduledStatusPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const list = settings.scheduledStatuses ?? [];
  const save = (next: SchedStatus[]) => onPersist({ ...settings, scheduledStatuses: next });

  const add = () =>
    save([
      ...list,
      {
        id: 'ss_' + Math.random().toString(36).slice(2, 8),
        time: '22:00',
        statusId: settings.statuses[0]?.id ?? '',
        enabled: true,
      },
    ]);
  const update = (id: string, patch: Partial<SchedStatus>) =>
    save(list.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const remove = (id: string) => save(list.filter((s) => s.id !== id));

  return (
    <div className="feat st-card">
      <h3 className="st-h">
        <Clock size={16} strokeWidth={1.5} aria-hidden /> Scheduled status
      </h3>
      <p className="small muted">
        Switch to a status at a set local time, e.g. flip to Sleeping at{' '}
        <b className="mono">23:00</b>. Fires once when the clock reaches it.
      </p>
      <div className="ss-box">
        {list.length === 0 ? (
          <span className="fs-empty">No schedules yet.</span>
        ) : (
          <div className="ss-list">
            {list.map((s) => (
              <div className="ss-row row" key={s.id}>
                <input
                  type="checkbox"
                  aria-label="Schedule on"
                  checked={s.enabled}
                  onChange={(e) => update(s.id, { enabled: e.target.checked })}
                />
                <input
                  type="time"
                  value={s.time}
                  onChange={(e) => update(s.id, { time: e.target.value })}
                />
                <select
                  value={s.statusId}
                  onChange={(e) => update(s.id, { statusId: e.target.value })}
                  className="grow"
                >
                  {settings.statuses.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.icon} {st.label}
                    </option>
                  ))}
                </select>
                <button
                  className="btn ghost tiny"
                  onClick={() => remove(s.id)}
                  aria-label="Remove schedule"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
        <button className="btn tiny" onClick={add}>
          <Plus size={13} strokeWidth={1.75} aria-hidden /> Add schedule
        </button>
      </div>
    </div>
  );
}

// ---------- Discord Rich Presence -----------------------------------------

type DiscordCfg = NonNullable<AppSettings['discord']>;
const DISCORD_DEFAULT: DiscordCfg = {
  enabled: false,
  clientId: '',
  details: 'In VRChat',
  state: '{status}',
  showElapsed: true,
  largeImageKey: '',
  largeImageText: "Uv's Chat Box",
};

const DISCORD_STATE_LABEL: Record<string, { text: string; tone: 'ok' | 'warn' | 'muted' }> = {
  off: { text: 'Off', tone: 'muted' },
  connecting: { text: 'Connecting…', tone: 'muted' },
  'no-id': { text: '⚠ Paste your Discord Application ID below', tone: 'muted' },
  connected: { text: '✅ Connected — presence is live on your Discord profile', tone: 'ok' },
  'no-client': { text: '⚠ Discord desktop app isn’t running', tone: 'warn' },
  'invalid-id': { text: '⚠ Invalid Application ID — check the number below', tone: 'warn' },
  error: { text: '⚠ Connection error — will retry', tone: 'warn' },
};

/** Tokens the presence lines understand (filled in by main's discordLines). */
const DISCORD_TOKENS = [
  'status',
  'title',
  'artist',
  'world',
  'instanceType',
  'players',
  'session',
  'time',
];

export function DiscordPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const cfg = settings.discord ?? DISCORD_DEFAULT;
  const [status, setStatus] = useState<{ state: string; error: string }>({
    state: 'off',
    error: '',
  });
  const save = (patch: Partial<DiscordCfg>) =>
    onPersist({ ...settings, discord: { ...cfg, ...patch } });

  // Live preview of both lines with the tokens filled in.
  const [preview, setPreview] = useState<{ details: string; state: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const tick = () =>
      void window.chatbox.discordPreview().then((p) => !cancelled && setPreview(p));
    tick();
    const id = setInterval(tick, 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [cfg.details, cfg.state]);
  // Discord hides a line shorter than 2 characters.
  const shown = (line?: string) =>
    line && line.length >= 2 ? line : <i className="muted">(empty — Discord hides this line)</i>;

  useEffect(() => {
    let cancelled = false;
    void window.chatbox.getDiscordStatus().then((s) => !cancelled && setStatus(s));
    const off = window.chatbox.onDiscordStatus((s) => setStatus(s));
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const sl = DISCORD_STATE_LABEL[status.state] ?? DISCORD_STATE_LABEL.off!;
  const slColor =
    sl.tone === 'ok' ? 'var(--good, #5fd08a)' : sl.tone === 'warn' ? 'var(--danger)' : undefined;

  return (
    <div className="feat">
      <FeatureHead
        id="discord"
        title="Discord Presence"
        desc={
          <>
            Shows what you&apos;re up to on your <b>Discord profile</b> while VRChat is open,
            through the Discord app on this PC. No login or token needed.
          </>
        }
        toggle={{
          on: cfg.enabled,
          onChange: (enabled) => save({ enabled }),
          title: 'Enable Discord presence',
        }}
      />

      <FeatGrid>
        <FeatSection title="Setup">
          <div className="small" style={{ color: slColor }}>
            <b>Status:</b> {sl.text}
            {status.error && sl.tone === 'warn' ? ` (${status.error})` : ''}
          </div>
          <ol className="small muted fs-steps">
            <li>
              Go to <b>discord.com/developers/applications</b> → <b>New Application</b>. Name it
              whatever you want the <b>&quot;Playing …&quot;</b> line to say (e.g. <i>VRChat</i>).
            </li>
            <li>
              On the app&apos;s <b>General Information</b> page, copy the <b>Application ID</b> and
              paste it below.
            </li>
            <li>
              Make sure the <b>Discord desktop app</b> is running.
            </li>
          </ol>
          <Field label="Discord Application ID">
            <input
              type="text"
              className="mono"
              placeholder="e.g. 1180000000000000000"
              value={cfg.clientId}
              onChange={(e) => save({ clientId: e.target.value.trim() })}
            />
          </Field>
        </FeatSection>

        <FeatSection title="What Discord shows">
          <Field label="Line 1 (details)">
            <input
              type="text"
              value={cfg.details}
              onChange={(e) => save({ details: e.target.value })}
            />
          </Field>
          <TokenToggles
            template={cfg.details}
            tokens={DISCORD_TOKENS}
            onChange={(details) => save({ details })}
          />
          <Field label="Line 2 (state)">
            <input
              type="text"
              value={cfg.state}
              onChange={(e) => save({ state: e.target.value })}
            />
          </Field>
          <TokenToggles
            template={cfg.state}
            tokens={DISCORD_TOKENS}
            onChange={(state) => save({ state })}
          />
          <div className="fs-preview stack">
            <span className="fs-preview-k">Preview</span>
            <span>{shown(preview?.details)}</span>
            <span>{shown(preview?.state)}</span>
          </div>
          <Check
            checked={cfg.showElapsed}
            onChange={(showElapsed) => save({ showElapsed })}
            label="Show elapsed timer"
            hint="Counts from when VRChat launched."
          />
        </FeatSection>

        <FeatSection title="Artwork (optional)" wide>
          <p className="small muted">
            Upload art under <b>Rich Presence → Art Assets</b> in the Discord developer page, then
            put an asset&apos;s <b>name</b> here as the large image.
          </p>
          <div className="fld-row">
            <Field label="Large image key" className="grow">
              <input
                type="text"
                value={cfg.largeImageKey}
                onChange={(e) => save({ largeImageKey: e.target.value.trim() })}
              />
            </Field>
            <Field label="Large image tooltip" className="grow">
              <input
                type="text"
                value={cfg.largeImageText}
                onChange={(e) => save({ largeImageText: e.target.value })}
              />
            </Field>
          </div>
        </FeatSection>
      </FeatGrid>
    </div>
  );
}

// ---------- SteamVR dashboard control overlay -----------------------------

type VrOverlayCfg = NonNullable<AppSettings['vrOverlay']>;

export function VrOverlayPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const cfg = settings.vrOverlay ?? { enabled: false, statusIds: [] };
  const chosen = cfg.statusIds ?? [];
  const save = (patch: Partial<VrOverlayCfg>) =>
    onPersist({ ...settings, vrOverlay: { ...cfg, ...patch } });

  const effective = chosen.length > 0 ? chosen : settings.statuses.slice(0, 6).map((s) => s.id);
  const toggleStatus = (id: string) => {
    // Start from what is shown, also when nothing was picked yet.
    if (effective.includes(id)) {
      save({ statusIds: effective.filter((x) => x !== id) });
    } else if (effective.length < 6) {
      save({ statusIds: [...effective, id] });
    }
  };

  // Why it isn't there: SteamVR closed, not installed, or an error.
  const [state, setState] = useState<{
    ready: boolean;
    starting: boolean;
    problem: string;
  } | null>(null);
  useEffect(() => {
    if (!cfg.enabled) {
      setState(null);
      return;
    }
    let cancelled = false;
    const tick = () => void window.chatbox.vrOverlayStatus().then((s) => !cancelled && setState(s));
    tick();
    const id = setInterval(tick, 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [cfg.enabled]);
  const waiting = state?.problem === 'Waiting for SteamVR';

  return (
    <div className="feat">
      <FeatureHead
        id="vroverlay"
        title="VR Overlay"
        desc={
          <>
            A laser-clickable control panel in VR — switch status, clear pins and dictate without
            taking the headset off. SteamVR only (Quest Link / Air Link / Virtual Desktop).
          </>
        }
        toggle={{
          on: cfg.enabled,
          onChange: (enabled) => save({ enabled }),
          title: 'Enable VR control overlay',
        }}
      />

      <FeatGrid>
        <FeatSection title="Placement">
          {state && (
            <p className="small" role="status">
              <b>Status:</b>{' '}
              {state.ready
                ? '✅ Showing in VR'
                : state.starting
                  ? 'Starting…'
                  : waiting
                    ? 'Waiting for SteamVR. It appears by itself once SteamVR is running.'
                    : state.problem
                      ? `⚠ ${state.problem}. The app keeps trying.`
                      : 'Starting…'}
            </p>
          )}
          <Field label="Where it appears">
            <select
              disabled={!cfg.enabled}
              value={cfg.mode ?? 'dashboard'}
              onChange={(e) => save({ mode: e.target.value as 'dashboard' | 'wrist' })}
            >
              <option value="dashboard">Dashboard tab (system button)</option>
              <option value="wrist">Wrist — always visible on a controller</option>
            </select>
          </Field>
          {(cfg.mode ?? 'dashboard') === 'wrist' && (
            <>
              <p className="small muted">
                Floats on your chosen controller — point at it with the <b>other</b> controller and
                pull the trigger to click. Adjust the sliders while wearing the headset until it
                sits right.
              </p>
              <Field label="Attach to">
                <select
                  disabled={!cfg.enabled}
                  value={cfg.hand ?? 'left'}
                  onChange={(e) => save({ hand: e.target.value as 'left' | 'right' })}
                >
                  <option value="left">Left controller</option>
                  <option value="right">Right controller</option>
                </select>
              </Field>
              {(
                [
                  ['Size', 'sizeCm', 8, 40, 'cm'],
                  ['Tilt', 'tiltDeg', -90, 20, '°'],
                  ['Up', 'upCm', -15, 20, 'cm'],
                  ['Toward you', 'fwdCm', -15, 25, 'cm'],
                  ['Right', 'rightCm', -20, 20, 'cm'],
                ] as const
              ).map(([label, key, min, max, unit]) => {
                const dflt: Record<string, number> = {
                  sizeCm: 22,
                  tiltDeg: -50,
                  upCm: 2,
                  fwdCm: 6,
                  rightCm: 0,
                };
                const val = (cfg[key as keyof VrOverlayCfg] as number | undefined) ?? dflt[key];
                return (
                  <label className="slider-row" key={key}>
                    <span>{label}</span>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={1}
                      disabled={!cfg.enabled}
                      value={val}
                      onChange={(e) =>
                        save({ [key]: Number(e.target.value) } as Partial<VrOverlayCfg>)
                      }
                    />
                    <b className="mono">
                      {val}
                      {unit}
                    </b>
                  </label>
                );
              })}
            </>
          )}
        </FeatSection>

        <FeatSection title="Status buttons">
          <p className="small muted">
            Up to 6 (with none left, the first 6 are shown). The panel always adds <b>Clear pins</b>{' '}
            and <b>Dictate</b>.
          </p>
          <div className="status-row" style={{ opacity: cfg.enabled ? 1 : 0.5 }}>
            {settings.statuses.map((s) => {
              const on = effective.includes(s.id);
              const capped = !on && effective.length >= 6;
              return (
                <button
                  key={s.id}
                  className={`status-btn ${on ? 'on' : ''} ${capped ? 'disabled' : ''}`}
                  disabled={!cfg.enabled || capped}
                  onClick={() => toggleStatus(s.id)}
                  title={capped ? 'Max 6 chosen' : on ? 'Shown on overlay' : 'Add to overlay'}
                >
                  <span>{s.icon}</span>
                  {s.label}
                </button>
              );
            })}
          </div>
        </FeatSection>
      </FeatGrid>
    </div>
  );
}

// ---------- Battery (Quest via adb + SteamVR + PC fallback) ----------------

type BatDevice = { kind: string; name: string; percent: number; charging: boolean };

/** One-line, actionable status for each adb state. */
function adbHint(a: QuestAdbState | null): { tone: 'ok' | 'warn' | 'muted'; msg: ReactNode } {
  if (!a) return { tone: 'muted', msg: 'Checking for a Quest over adb…' };
  switch (a.state) {
    case 'ok':
      return { tone: 'ok', msg: `Connected — headset ${a.percent}%${a.charging ? ' ⚡' : ''}.` };
    case 'unauthorized':
      return {
        tone: 'warn',
        msg: (
          <>
            Quest detected but not authorized. Put the headset on and tap <b>Allow USB debugging</b>
            , then Re-scan.
          </>
        ),
      };
    case 'no-device':
      return {
        tone: 'warn',
        msg: (
          <>
            adb is installed but sees no Quest. Enable <b>Developer Mode</b> (Meta phone app), plug
            in the <b>Link cable</b>, then Re-scan.
          </>
        ),
      };
    case 'no-adb':
      return {
        tone: 'muted',
        msg: 'Not set up — only needed to read the headset while SteamVR is off.',
      };
    default:
      return { tone: 'warn', msg: a.detail || 'adb error.' };
  }
}

export function BatteryPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const [devices, setDevices] = useKept<BatDevice[] | null>('battery-devices', null);
  const [diag, setDiag] = useState<string>('');
  const [adb, setAdb] = useKept<QuestAdbState | null>('battery-adb', null);
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let again = 0;
    const tick = async () => {
      const r = await window.chatbox.getBattery();
      // The first reading takes a few seconds: "none" isn't known yet.
      if (r.pending) {
        if (!cancelled) again = window.setTimeout(tick, 1000);
        return;
      }
      if (!cancelled) {
        setDevices(r.available ? (r.devices as BatDevice[]) : []);
        setDiag(r.diag ?? '');
        setAdb((r.adb as QuestAdbState) ?? null);
      }
    };
    void tick();
    const id = setInterval(tick, 8000);
    return () => {
      cancelled = true;
      window.clearTimeout(again);
      clearInterval(id);
    };
  }, [setAdb, setDevices]);

  const icon = (k: string) =>
    k === 'hmd' ? '🥽' : k === 'controller' ? '🎮' : k === 'tracker' ? '📍' : '🔋';

  const rescan = async () => {
    setScanning(true);
    setDevices(null);
    const r = await window.chatbox.questBatteryRescan();
    setDevices(r.available ? (r.devices as BatDevice[]) : []);
    setDiag(r.diag ?? '');
    setAdb((r.adb as QuestAdbState) ?? null);
    setScanning(false);
  };

  const hint = adbHint(adb);
  const hintColor =
    hint.tone === 'ok'
      ? 'var(--good, #5fd08a)'
      : hint.tone === 'warn'
        ? 'var(--danger)'
        : undefined;

  return (
    <div className="feat">
      <FeatureHead
        id="battery"
        title="Battery"
        desc={
          <>
            Shows the battery of your <b>headset, controllers and trackers</b> from SteamVR — Quest
            over Link or Air Link, Index, Vive, SlimeVR and more. Falls back to the PC battery when
            nothing in VR reports one.
          </>
        }
      />

      <FeatGrid>
        <FeatSection title="Devices">
          <div className="svr-status">
            {!devices ? (
              <em className="muted small">Reading…</em>
            ) : devices.length > 0 ? (
              <ul className="kv">
                {devices.map((d, i) => (
                  <li key={i}>
                    <span>
                      {icon(d.kind)} {d.name}
                    </span>
                    <b>
                      {d.percent}% {d.charging ? '⚡' : ''}
                    </b>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="small muted">
                No battery reading — start SteamVR with your headset connected.
              </div>
            )}
          </div>
          <div className="row">
            <button className="btn ghost tiny" disabled={scanning} onClick={rescan}>
              {scanning ? 'Scanning…' : '↻ Re-scan'}
            </button>
          </div>
          <p className="small muted">
            <code>{`{devices}`}</code> lists them all; <code>{`{percent}`}</code> is the first
            device. Quest Touch controllers don&apos;t report their battery over Link, so they
            aren&apos;t listed. Needs <b>Live Updates</b> + <b>SteamVR</b> running.
          </p>
        </FeatSection>

        <FeatSection title="Quest headset over USB (optional)">
          <div className="small" style={{ color: hintColor }}>
            <b>Status:</b> {hint.msg}
          </div>
          {adb && adb.state === 'no-adb' && (
            <ol className="small muted fs-steps">
              <li>
                In the <b>Meta Horizon</b> phone app: Menu → Devices → your headset →{' '}
                <b>Developer Mode</b> → ON (needs a free Meta developer account).
              </li>
              <li>
                Download <b>Android platform-tools</b> from
                developer.android.com/tools/releases/platform-tools, unzip it.
              </li>
              <li>
                Paste the full path to that folder&apos;s <code>adb.exe</code> below.
              </li>
              <li>
                Plug in the Link cable, put the headset on, tap <b>Allow USB debugging</b>.
              </li>
              <li>Hit Re-scan.</li>
            </ol>
          )}
          <Field label="Path to adb.exe (auto-detected if in PATH / platform-tools)">
            <input
              type="text"
              className="mono"
              placeholder="C:\platform-tools\adb.exe"
              value={settings.questAdbPath ?? ''}
              onChange={(e) => onPersist({ ...settings, questAdbPath: e.target.value })}
            />
          </Field>
          {diag && (
            <div className="mono small muted" style={{ wordBreak: 'break-all' }}>
              Troubleshooting details: {diag}
            </div>
          )}
        </FeatSection>
      </FeatGrid>
    </div>
  );
}
