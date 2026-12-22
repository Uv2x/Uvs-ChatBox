import { useEffect, useState } from 'react';
import { ChevronRight, Pause, Play, Wrench } from 'lucide-react';
import type {
  AppSettings,
  AppState,
  HistoryEntry,
  ConnStatus,
  AfkState,
  InstanceEvent,
} from '../shared/types';
import { ScheduledSendsPanel } from './scheduled';
import { sendProblem } from './sendResult';
import { useKept } from './kept';

/**
 * Control surface: connection health, profile switcher, panic switch,
 * scheduled sends, AI line generator, macros, timelines, variables, live
 * param monitor, and recent history. All actions route through the
 * main-process ActionEngine via window.chatbox.
 *
 * Status pinning / cycle controls moved to their own Status tab
 * (statusTab.tsx); the quick-phrase library UI was retired.
 */
export function ControlPanel(props: {
  settings: AppSettings;
  onPersist: (s: AppSettings) => void;
  flash: (m: string) => void;
  /** Puts text in the message box. */
  onUseText: (text: string) => void;
  /** Maison layout: one card with availability, profile and More tools
   *  (the hero holds the connection state and the Pause button). */
  lux?: {
    afk: AfkState | null;
    instance: InstanceEvent | null;
    onOpenStatus: () => void;
    /** Prism: the Pause switch lives in this card (Maison has it in the hero). */
    pause?: boolean;
  };
}) {
  const { settings, flash, lux } = props;
  const [state, setState] = useState<AppState | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [conn, setConn] = useState<ConnStatus | null>(null);
  const [varName, setVarName] = useKept('var-name', 'name');
  const [varValue, setVarValue] = useKept('var-value', '');
  const [moreOpen, setMoreOpen] = useKept('more-tools', false);
  // Global pause flag mirror. The main process owns the truth; we just
  // listen for pushed updates and show the right UI affordance.
  const [paused, setPausedState] = useState(false);

  useEffect(() => {
    window.chatbox.getPaused().then(setPausedState);
    const off = window.chatbox.onPauseUpdate(setPausedState);
    return () => {
      off();
    };
  }, []);

  const togglePaused = async () => {
    const next = await window.chatbox.setPaused(!paused);
    setPausedState(next);
    flash(next ? '⏸ All sending paused' : '▶ Sending resumed');
  };

  useEffect(() => {
    window.chatbox.getState().then(setState);
    window.chatbox.getHistory().then(setHistory);
    const offState = window.chatbox.onStateUpdate((s) => {
      setState(s);
      window.chatbox.getHistory().then(setHistory);
    });
    window.chatbox.getConn().then(setConn);
    const offConn = window.chatbox.onConnUpdate(setConn);
    return () => {
      offState();
      offConn();
    };
  }, [flash]);

  const switchProfile = async (id: string) => {
    await window.chatbox.switchProfile(id);
    flash(`Switched to ${settings.profiles.find((p) => p.id === id)?.name ?? 'profile'}`);
  };
  const undo = async () => {
    const r = await window.chatbox.undoLast();
    flash(r.ok ? 'Undid last' : r.describe);
  };

  const currentStatus = settings.statuses.find((s) => s.id === state?.currentStatusId);

  const setVariable = async () => {
    // Only these can stand between { and } in a message.
    const name = varName.trim().replace(/\W+/g, '_');
    if (!/[a-z0-9]/i.test(name)) {
      flash('Use letters, numbers and _ for the name');
      return;
    }
    setVarName(name);
    await window.chatbox.runAction({ kind: 'setVariable', name, value: varValue });
    flash(`Set {${name}}`);
  };

  /* Profile chip picker — each profile renders as a colored chip
      with its emoji + name. Click switches. Active profile is
      outlined in its own accent color. Falls back to a vanilla
      <select> when there are 4+ profiles to avoid horizontal sprawl. */
  const profilePicker =
    settings.profiles.length <= 4 ? (
      <div className="profile-chips">
        {settings.profiles.map((p) => (
          <button
            key={p.id}
            className={`profile-chip ${settings.activeProfileId === p.id ? 'on' : ''}`}
            style={p.color ? { ['--prof-color' as string]: p.color } : undefined}
            onClick={() => switchProfile(p.id)}
            title={p.name}
          >
            {p.icon && <span className="profile-chip-icon">{p.icon}</span>}
            <span>{p.name}</span>
          </button>
        ))}
      </div>
    ) : (
      <select
        className="profile-sel"
        value={settings.activeProfileId}
        onChange={(e) => switchProfile(e.target.value)}
      >
        {settings.profiles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.icon ? `${p.icon} ` : ''}
            {p.name}
          </option>
        ))}
      </select>
    );

  const moreTools = (
    <details
      className="ctl-more"
      open={moreOpen}
      onToggle={(e) => setMoreOpen(e.currentTarget.open)}
    >
      {lux ? (
        <summary className="ctl-more-lux">
          <Wrench size={15} strokeWidth={1.5} aria-hidden />
          <span>
            <b>More tools</b>
            <small>Schedules, variables, history</small>
          </span>
        </summary>
      ) : (
        <summary>More tools — scheduled sends, variables, history</summary>
      )}
      {/* Scheduled send-later outbox — compose now, send at a delay. */}
      <ScheduledSendsPanel flash={flash} />

      {/* Variables (spec §4) */}
      <h3 className="ctl-h">Variables</h3>
      <div className="var-row">
        <input
          className="mini-input"
          value={varName}
          onChange={(e) => setVarName(e.target.value)}
          placeholder="name"
        />
        <input
          className="mini-input"
          value={varValue}
          onChange={(e) => setVarValue(e.target.value)}
          placeholder="value"
        />
        <button className="btn ghost tiny" onClick={setVariable}>
          Set
        </button>
      </div>
      {state && Object.keys(state.variables).length > 0 && (
        <div className="var-list">
          {Object.entries(state.variables).map(([k, v]) => (
            <span key={k} className="var-chip">
              {`{${k}}`}={v}
            </span>
          ))}
        </div>
      )}

      {/* Live OSC parameter monitor (spec §12) */}
      {settings.featureToggles.connectionMonitor && conn && conn.monitor.length > 0 && (
        <>
          <h3 className="ctl-h">OSC Monitor</h3>
          <div className="monitor">
            {conn.monitor.slice(0, 8).map((m, i) => (
              <div key={i} className="mon-row">
                <span className="mon-addr">{m.address}</span>
                <span className="mon-val">{m.value}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {/* History (spec §11) */}
      {settings.featureToggles.history && (
        <>
          <div className="row between">
            <h3 className="ctl-h">History</h3>
            <button className="btn ghost tiny" onClick={undo}>
              ↶ Undo
            </button>
          </div>
          <div className="history">
            {history.length === 0 ? (
              <span className="muted small">No actions yet.</span>
            ) : (
              history.slice(0, 12).map((h, i) => (
                <div key={i} className={`hist-row ${h.ok ? '' : 'err'}`}>
                  <span className="hist-time">
                    {new Date(h.at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                  <span className="hist-desc">{h.describe}</span>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </details>
  );

  if (lux) {
    const away = lux.afk?.afk;
    const inst = lux.instance;
    return (
      <div className="ctl-card ctl-side">
        <p className="ctl-eyebrow">Availability</p>
        <button
          type="button"
          className="avail-row"
          onClick={lux.onOpenStatus}
          title="Open the Status tab"
        >
          <span className={`avail-dot ${away ? 'warn' : ''}`} />
          <span className="avail-word">
            {away ? `AFK ${Math.floor((lux.afk?.idleSec || 0) / 60)}m` : 'Active'}
          </span>
          {currentStatus && (
            <span className="avail-status">
              {currentStatus.icon} {currentStatus.label}
            </span>
          )}
          <ChevronRight size={14} strokeWidth={1.5} aria-hidden />
        </button>
        {inst && (
          <p className="avail-inst">
            {inst.type === 'join'
              ? '➕'
              : inst.type === 'leave'
                ? '➖'
                : inst.type === 'world'
                  ? '🌐'
                  : '🚪'}{' '}
            {inst.detail}
          </p>
        )}
        <p className="ctl-eyebrow">Profile</p>
        {profilePicker}
        {lux.pause && (
          <button
            type="button"
            className={`btn ctl-pause ${paused ? 'on' : ''}`}
            onClick={togglePaused}
            aria-pressed={paused}
            title={
              paused
                ? 'Nothing is being sent to VRChat. Click to resume.'
                : 'Stop every feature from sending to the chatbox. The tray menu has the same switch.'
            }
          >
            {paused ? <Play size={13} aria-hidden /> : <Pause size={13} aria-hidden />}
            {paused ? 'Resume sending' : 'Pause all sending'}
          </button>
        )}
        {settings.ai?.enabled && (
          <AiGenerateRow flash={flash} onUse={props.onUseText} status={currentStatus?.label} />
        )}
        <hr className="ctl-rule" />
        {moreTools}
      </div>
    );
  }

  return (
    <div className="control">
      {/* Connection + state header */}
      <div className="ctl-head">
        <div
          className={`conn-dot ${conn?.health ?? 'idle'}`}
          title={conn?.lastError || conn?.health}
        />
        {(conn?.health === 'error' || conn?.health === 'reconnecting') && (
          <span className="ctl-conn">
            {conn.health === 'error' ? 'OSC error' : 'Reconnecting…'}
          </span>
        )}
        <span className="ctl-status">
          {currentStatus ? `${currentStatus.icon} ${currentStatus.label}` : '—'}
        </span>
        {profilePicker}
      </div>

      {/* Pause switch — gates ALL chatbox sends at the OSC layer. While
          paused, no subsystem can write to /chatbox/input. State is
          mirrored from main so the tray menu and this button stay in sync.
          Quiet until used; loud while paused so it can't be forgotten. */}
      <button
        className={`panic-btn ${paused ? 'on' : ''}`}
        onClick={togglePaused}
        title={
          paused
            ? 'Currently paused — nothing is being sent to VRChat. Click to resume.'
            : 'Stop every subsystem from sending to the chatbox. Tray menu has the same toggle.'
        }
      >
        {paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
        {paused ? 'Resume sending — everything is paused' : 'Pause all sending'}
      </button>

      {/* ✨ AI generator — one-click "suggest me a chatbox line". When AI
          is on, the button fires generateLine + pipes the result into the
          manual textarea (you can edit before sending) or sends directly. */}
      {settings.ai?.enabled && (
        <AiGenerateRow flash={flash} onUse={props.onUseText} status={currentStatus?.label} />
      )}

      {moreTools}
    </div>
  );
}

/** Inline AI generator chip on the Control panel. Two buttons:
 *  ✨ Suggest — drops the generated line into the manual textarea so the
 *               user can edit before sending.
 *  ⚡ Send now — fires the line straight to the chatbox via runActions,
 *               so it joins the cycle like any other manual send.
 *  Picks up music / status / world context from main so the model can
 *  reference what's actually happening. */
function AiGenerateRow(props: {
  flash: (m: string) => void;
  /** Put the line in the message box. */
  onUse: (text: string) => void;
  status?: string;
}) {
  const { flash, onUse, status } = props;
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<string>('');

  const fetchLine = async (): Promise<string | null> => {
    setBusy(true);
    try {
      const media = await window.chatbox.getMediaNow().catch(() => null);
      const r = await window.chatbox.aiGenerateLine({
        status,
        music: media && media.title ? { title: media.title, artist: media.artist || '' } : null,
      });
      if (!r.ok || !r.data) {
        flash(`AI: ${r.error ?? 'no response'}`);
        return null;
      }
      setLast(r.data);
      return r.data;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ai-row">
      <span className="ai-tag">✨ AI</span>
      <button
        className="btn ghost tiny"
        disabled={busy}
        onClick={async () => {
          const text = await fetchLine();
          if (text) {
            onUse(text);
            flash('Suggestion added to your message: edit it, then Send');
          }
        }}
        title="Write a line and put it in your message box"
      >
        {busy ? '…' : 'Suggest'}
      </button>
      <button
        className="btn primary tiny"
        disabled={busy}
        onClick={async () => {
          const text = await fetchLine();
          if (text) {
            const r = await window.chatbox.sendMessage(text).catch(() => null);
            const problem = r ? sendProblem(r) : "Couldn't send it";
            if (problem) onUse(text); // don't lose it
            flash(problem || `Sent: ${text}`);
          }
        }}
        title="Generate + send immediately (joins the live cycle)"
      >
        {busy ? '…' : '⚡ Send now'}
      </button>
      {last && (
        <span className="ai-last" title={last}>
          {last.length > 50 ? last.slice(0, 50) + '…' : last}
        </span>
      )}
    </div>
  );
}
