import { useEffect, useState } from 'react';
import { HeadphoneOff, Mic, MicOff, Pause, Play, Square } from 'lucide-react';
import type {
  OscTelemetry,
  AudioStatus,
  AfkState,
  InstanceEvent,
  ConnHealth,
} from '../shared/types';

const TARGET_LABEL: Record<string, string> = {
  desktop: 'Desktop',
  vr: 'VR',
  both: 'Desktop + VR',
};

/** Watch-face tick marks for the Maison dial: 60 minor, 12 major (gold). */
const DIAL_TICKS = (() => {
  let minor = '';
  let major = '';
  for (let i = 0; i < 60; i++) {
    const a = (i * 6 * Math.PI) / 180;
    const big = i % 5 === 0;
    const r1 = 77;
    const r2 = big ? 66 : 72;
    const seg =
      `M${(84 + r1 * Math.sin(a)).toFixed(2)} ${(84 - r1 * Math.cos(a)).toFixed(2)}` +
      `L${(84 + r2 * Math.sin(a)).toFixed(2)} ${(84 - r2 * Math.cos(a)).toFixed(2)}`;
    if (big) major += seg;
    else minor += seg;
  }
  return { minor, major };
})();

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Seconds since `live` last turned on (0 while off), ticking once a second. */
function useLiveSeconds(live: boolean): number {
  const [since, setSince] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) {
      setSince(null);
      return;
    }
    setSince(Date.now());
    setNow(Date.now());
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, [live]);
  return since === null ? 0 : Math.max(0, Math.floor((now - since) / 1000));
}

const HEALTH_LABEL: Record<ConnHealth, string> = {
  connected: 'Active',
  reconnecting: 'Reconnecting',
  error: 'Error',
  idle: 'Idle',
};

/** OSC link health, pushed from the main process. */
function useConnHealth(): ConnHealth {
  const [health, setHealth] = useState<ConnHealth>('idle');
  useEffect(() => {
    const off = window.chatbox.onConnUpdate((c) => setHealth(c.health));
    return () => {
      off();
    };
  }, []);
  return health;
}

/** The global "pause all sending" flag. The main process owns it (the tray
 *  menu has the same switch); this mirrors it and flips it. */
export function usePaused(): [boolean, () => Promise<boolean>] {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    void window.chatbox.getPaused().then(setPaused);
    const off = window.chatbox.onPauseUpdate(setPaused);
    return () => {
      off();
    };
  }, []);
  const toggle = async () => {
    const next = await window.chatbox.setPaused(!paused);
    setPaused(next);
    return next;
  };
  return [paused, toggle];
}

/** Watch dial for the Maison hero: ticks turn and the hand sweeps while live. */
function HudDial(props: { live: boolean; word: string; elapsed: string }) {
  return (
    <div className={`hud-dial ${props.live ? 'is-live' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 168 168">
        <defs>
          <linearGradient id="hud-gold" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#F3E3BA" />
            <stop offset=".5" stopColor="#C9A96E" />
            <stop offset="1" stopColor="#9C7C47" />
          </linearGradient>
        </defs>
        <circle className="hud-dial-rim" cx="84" cy="84" r="82" />
        <circle className="hud-dial-face" cx="84" cy="84" r="58" />
        <g className="hud-dial-spin">
          <path className="hud-dial-minor" d={DIAL_TICKS.minor} />
          <path className="hud-dial-major" d={DIAL_TICKS.major} />
        </g>
        <g className="hud-dial-hand">
          <path d="M84 90 L84 30" />
          <circle cx="84" cy="84" r="3" />
        </g>
      </svg>
      <div className="hud-dial-center">
        <span className="hud-dial-word">{props.word}</span>
        <span className="hud-dial-time mono">{props.elapsed}</span>
      </div>
    </div>
  );
}

/** What the Maison hero adds: the Start and Pause buttons, and the port we
 *  listen on for the facts row. */
export interface HudLux {
  listenPort: number;
  onToggle: () => void;
  paused: boolean;
  onTogglePause: () => void;
}

/** Connection hero on the Control tab: Live / Standby, address, target.
 *  With `lux` (the Maison theme) it becomes the watch-dial card with the
 *  facts row and the Start / Pause buttons. */
export function LobbyHud(props: {
  live: boolean;
  ip: string;
  port: number;
  target: string;
  lux?: HudLux;
}) {
  const { live, ip, port, target, lux } = props;
  const health = useConnHealth();
  const secs = useLiveSeconds(live && !!lux);
  const elapsed = `${pad2(Math.floor(secs / 3600))}:${pad2(Math.floor(secs / 60) % 60)}:${pad2(secs % 60)}`;
  const word = live ? 'Live' : 'Standby';
  const targetLabel = TARGET_LABEL[target] ?? target;

  if (!lux) {
    return (
      <div className={`hud ${live ? 'live' : ''}`}>
        <div className="hud-main">
          <p className="hud-eyebrow">Connection</p>
          <div className="hud-row">
            <span className={`hud-led ${live ? 'on' : ''}`} />
            <span className="hud-state">{word}</span>
          </div>
          <div className="hud-line">
            Broadcasting to <b className="mono">{ip}</b> on port <b className="mono">{port}</b>
          </div>
        </div>
        <div className="hud-fact">
          <p className="hud-eyebrow">Target</p>
          <span className="hud-target">{targetLabel}</span>
        </div>
      </div>
    );
  }

  return (
    <section className={`hud hud-maison ${live ? 'live' : ''}`} aria-label="Connection">
      <HudDial live={live} word={word} elapsed={elapsed} />
      <div className="hud-body">
        <div className="hud-head">
          <span className={`hud-led ${live ? 'on' : ''}`} />
          <p className="hud-eyebrow">Connection</p>
        </div>
        <p className="hud-line">
          Broadcasting to <b className="mono">{ip}</b> on port <b className="mono">{port}</b>
        </p>
        <div className="hud-facts">
          <div className="hud-fact">
            <p className="hud-eyebrow">Target</p>
            <span className="hud-target">{targetLabel}</span>
          </div>
          <div className="hud-fact">
            <p className="hud-eyebrow">Listening</p>
            <span className="hud-target mono">:{lux.listenPort}</span>
          </div>
          <div className="hud-fact">
            <p className="hud-eyebrow">OSC</p>
            <span className="hud-target">
              <span className={`hud-osc ${health}`} />
              {HEALTH_LABEL[health]}
            </span>
          </div>
        </div>
        {/* The compact window shows this instead of the facts. */}
        <div className="hud-mini">
          <span className="hud-mini-word">{word}</span>
          <span className="hud-mini-time mono">{elapsed}</span>
          <span className="hud-mini-end mono">
            {ip}:{port} · {target}
          </span>
        </div>
      </div>
      <div className="hud-cta">
        <button
          className={`btn hud-lux ${live ? 'is-engaged' : ''}`}
          type="button"
          onClick={lux.onToggle}
        >
          {live ? <Square size={14} aria-hidden /> : <Play size={14} aria-hidden />}
          {live ? 'Stop live updates' : 'Start live updates'}
        </button>
        <button
          className={`btn ghost hud-pause ${lux.paused ? 'on' : ''}`}
          type="button"
          onClick={lux.onTogglePause}
          aria-pressed={lux.paused}
          title={
            lux.paused
              ? 'Nothing is being sent to VRChat. Click to resume.'
              : 'Stop every feature from sending to the chatbox. The tray menu has the same switch.'
          }
        >
          {lux.paused ? <Play size={13} aria-hidden /> : <Pause size={13} aria-hidden />}
          <span>{lux.paused ? 'Resume sending' : 'Pause all sending'}</span>
        </button>
      </div>
    </section>
  );
}

/** Prism's connection card: a glass orb that wakes up while live, the
 *  address under it, and the Start / Stop button. */
export function OrbCard(props: {
  live: boolean;
  ip: string;
  port: number;
  target: string;
  onToggle: () => void;
}) {
  const { live, ip, port, target, onToggle } = props;
  const health = useConnHealth();
  const secs = useLiveSeconds(live);
  const clock =
    secs >= 3600
      ? `${Math.floor(secs / 3600)}:${pad2(Math.floor(secs / 60) % 60)}:${pad2(secs % 60)}`
      : `${pad2(Math.floor(secs / 60))}:${pad2(secs % 60)}`;
  const word = live ? 'Live' : 'Standby';
  return (
    <section className={`ctl-card pz-orb-card ${live ? 'live' : ''}`} aria-label="Connection">
      <p className="ctl-eyebrow">Connection</p>
      <div
        className={`pz-orb ${live ? 'live' : ''} ${health === 'error' || health === 'reconnecting' ? 'warn' : ''}`}
        role="img"
        aria-label={`Connection: ${word}, ${HEALTH_LABEL[health]}`}
      >
        <span className="ring" />
        <span className="core" />
        <span className="gloss" />
        <span className="word">{word}</span>
      </div>
      <div className="pz-orb-side">
        <span className="pz-orb-addr mono">
          {ip} : {port}
          <span className="pz-orb-target"> · {target}</span>
        </span>
        <button
          className={`btn pz-start ${live ? 'is-live' : ''}`}
          type="button"
          onClick={onToggle}
        >
          {live ? `Stop · ${clock}` : 'Start live updates'}
        </button>
      </div>
    </section>
  );
}

/** Maison telemetry card: messages a second, large, over a gold sparkline. */
export function TelemetryCard(props: { t: OscTelemetry | null; bars?: boolean }) {
  const t = props.t;
  const hist = t?.history?.length ? t.history : new Array(30).fill(0);
  const max = Math.max(1, ...hist);
  const w = 220;
  const h = 56;
  const step = w / (hist.length - 1 || 1);
  const pts = hist.map((v, i) => [i * step, h - 2 - (v / max) * (h - 8)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
  const area = `${line}L${w} ${h}L0 ${h}Z`;
  return (
    <div
      className="ctl-card tele-card"
      title={`Sent ${t?.totalSent ?? 0} · received ${t?.totalRecv ?? 0} since launch`}
    >
      <div className="tele-card-head">
        <p className="ctl-eyebrow">OSC telemetry</p>
        <span className="mono">msg / s</span>
      </div>
      <span className="tele-big">{(t?.sendRate ?? 0).toFixed(1)}</span>
      {props.bars ? (
        // Prism: the last 16 readings as a row of capsule bars.
        <div className="tele-bars" aria-hidden="true">
          {hist.slice(-16).map((v, i) => (
            <span
              key={i}
              className={v > 0 ? 'on' : ''}
              style={{ height: `${Math.max(8, (v / max) * 100)}%` }}
            />
          ))}
        </div>
      ) : (
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="tele-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--accent)" stopOpacity=".28" />
              <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path className="tele-base" d={`M0 ${h - 0.5}H${w}`} />
          <path className="tele-area" d={area} />
          <path className="tele-line" d={line} />
        </svg>
      )}
    </div>
  );
}

/** Live OSC Telemetry — sparkline + throughput readouts. */
export function TelemetryPanel(props: { t: OscTelemetry | null }) {
  const t = props.t;
  const hist = t?.history ?? new Array(30).fill(0);
  const max = Math.max(1, ...hist);
  const w = 260;
  const h = 54;
  const step = w / (hist.length - 1 || 1);
  const points = hist
    .map((v, i) => `${(i * step).toFixed(1)},${(h - (v / max) * h).toFixed(1)}`)
    .join(' ');

  const kb = (bytes: number) => (bytes / 1024).toFixed(1);

  return (
    <div className="telemetry">
      <div className="telemetry-head">
        <span className="tele-title">LIVE OSC TELEMETRY · NETWORK FLOW</span>
        <span className="tele-sub">broadcast frequency &amp; throughput</span>
      </div>
      <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent-2)" stopOpacity="0.5" />
            <stop offset="100%" stopColor="var(--accent-2)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon points={`0,${h} ${points} ${w},${h}`} fill="url(#sparkFill)" />
        <polyline points={points} fill="none" stroke="var(--accent-2)" strokeWidth="1.5" />
      </svg>
      <div className="tele-grid">
        <Metric label="OUT /s" value={`${t?.sendRate ?? 0} msg`} accent />
        <Metric label="IN /s" value={`${t?.recvRate ?? 0} msg`} />
        <Metric label="↑ THRPUT" value={`${kb(t?.bytesOut ?? 0)} KB/s`} accent />
        <Metric label="↓ THRPUT" value={`${kb(t?.bytesIn ?? 0)} KB/s`} />
        <Metric label="Σ SENT" value={String(t?.totalSent ?? 0)} />
        <Metric label="Σ RECV" value={String(t?.totalRecv ?? 0)} />
      </div>
    </div>
  );
}

function Metric(props: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="metric">
      <span className="metric-label">{props.label}</span>
      <span className={`metric-value ${props.accent ? 'a' : ''}`}>{props.value}</span>
    </div>
  );
}

/** Compact audio (mute/deaf) indicator. */
export function AudioIndicator(props: { a: AudioStatus | null }) {
  const a = props.a;
  // Until VRChat reports a mute/deafen value, show "unknown" — not a green
  // "MIC OPEN" that's really just the default.
  const state = !a?.heard ? 'unknown' : a.deafened ? 'deaf' : a.muted ? 'muted' : 'open';
  const label =
    state === 'deaf'
      ? 'DEAFENED'
      : state === 'muted'
        ? 'MUTED'
        : state === 'open'
          ? 'MIC OPEN'
          : 'MIC —';
  const Icon = state === 'deaf' ? HeadphoneOff : state === 'muted' ? MicOff : Mic;
  return (
    <div
      className={`audio-pill ${state}`}
      title={state === 'unknown' ? 'Waiting for VRChat to report your mic (OSC)' : undefined}
    >
      <Icon size={13} strokeWidth={1.5} aria-hidden />
      <span>{label}</span>
    </div>
  );
}

/** AFK + instance live status row. */
export function StatusStrip(props: { afk: AfkState | null; instance: InstanceEvent | null }) {
  const { afk, instance } = props;
  return (
    <div className="status-strip">
      <span className={`chip ${afk?.afk ? 'warn' : ''}`}>
        <span className="chip-dot" />
        {afk?.afk ? `AFK ${Math.floor((afk.idleSec || 0) / 60)}m` : 'Active'}
      </span>
      {instance && (
        <span className="chip info">
          {instance.type === 'join'
            ? '➕'
            : instance.type === 'leave'
              ? '➖'
              : instance.type === 'world'
                ? '🌐'
                : '🚪'}{' '}
          {instance.detail}
        </span>
      )}
    </div>
  );
}
