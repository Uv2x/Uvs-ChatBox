// Friend Alerts + Session Recap panels. Both read VRChat's log on this PC
// (no VRChat account), so they work for PC VRChat — desktop or SteamVR —
// but not for a standalone Quest.

import { useEffect, useState } from 'react';
import type { AppSettings, SessionRecap } from '../shared/types';
import { durationText, recapSummary } from '../shared/recapText';

type Persist = (next: AppSettings) => void;
type Sessions = { current: SessionRecap | null; history: SessionRecap[] };

/** Poll the current session + history; refresh at once when one is saved. */
function useSessions(): [Sessions, () => void] {
  const [data, setData] = useState<Sessions>({ current: null, history: [] });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void window.chatbox.sessionsList().then((d) => {
        if (!cancelled) setData(d);
      });
    load();
    const id = window.setInterval(load, 10_000);
    const off = window.chatbox.onSessionsUpdated(load);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      off();
    };
  }, [tick]);
  return [data, () => setTick((t) => t + 1)];
}

// ---------- Friend Alerts --------------------------------------------------

type FriendCfg = NonNullable<AppSettings['friendAlerts']>;
const FRIEND_DEFAULT: FriendCfg = { enabled: false, names: [], onLeave: false };

function parseNames(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of text.split(/\r?\n|,/)) {
    const name = line.trim();
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out;
}

export function FriendAlertsPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const cfg = settings.friendAlerts ?? FRIEND_DEFAULT;
  const save = (patch: Partial<FriendCfg>) =>
    onPersist({ ...settings, friendAlerts: { ...cfg, ...patch } });

  const namesKey = cfg.names.join('\n');
  const [draft, setDraft] = useState(namesKey);
  useEffect(() => setDraft(namesKey), [namesKey]);

  const [sessions] = useSessions();
  const onList = new Set(cfg.names.map((n) => n.toLowerCase()));
  const suggestions = (sessions.current?.people ?? [])
    .filter((p) => !onList.has(p.toLowerCase()))
    .slice(-30)
    .reverse();

  const [result, setResult] = useState('');
  const runTest = async () => {
    setResult('Sending… (a headset toast takes a few seconds)');
    await window.chatbox.friendAlertTest();
    setResult('Sent — in your headset if you play in VR, otherwise as a Windows notification.');
  };

  return (
    <div className="feat">
      <h3>👋 Friend Alerts</h3>
      <p className="small muted">
        Tells you when someone on your list <b>joins your instance</b> — in your headset when you
        play in VR, otherwise as a Windows notification. Names come from VRChat&apos;s log on this
        PC, so there&apos;s no login, but it doesn&apos;t work on a standalone Quest.
      </p>
      <label className="chk">
        <input
          type="checkbox"
          checked={cfg.enabled}
          onChange={(e) => save({ enabled: e.target.checked })}
        />
        Alert me when these people join
      </label>

      <div style={{ opacity: cfg.enabled ? 1 : 0.5 }}>
        <label className="small mt" style={{ display: 'block' }}>
          Names, one per line — as they appear in VRChat (capitals don&apos;t matter)
          <textarea
            rows={6}
            disabled={!cfg.enabled}
            value={draft}
            placeholder={'Alice\nBob'}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              const names = parseNames(draft);
              if (names.join('\n') !== namesKey) save({ names });
              else setDraft(namesKey);
            }}
            style={{ width: '100%', marginTop: 4 }}
          />
        </label>

        {cfg.enabled && suggestions.length > 0 && (
          <div className="mt">
            <div className="small muted">People in your session — click to add:</div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
              {suggestions.map((p) => (
                <button
                  key={p}
                  className="btn ghost tiny"
                  onClick={() => save({ names: [...cfg.names, p] })}
                >
                  + {p}
                </button>
              ))}
            </div>
          </div>
        )}

        <label className="chk mt">
          <input
            type="checkbox"
            disabled={!cfg.enabled}
            checked={cfg.onLeave}
            onChange={(e) => save({ onLeave: e.target.checked })}
          />
          Also when they leave
        </label>
      </div>

      <div className="row mt">
        <button className="btn ghost" onClick={() => void runTest()}>
          🔔 Send a test alert
        </button>
      </div>
      {result && <p className="small mt">{result}</p>}
    </div>
  );
}

// ---------- Session Recap --------------------------------------------------

type RecapCfg = NonNullable<AppSettings['sessionRecap']>;
const RECAP_DEFAULT: RecapCfg = { enabled: false, notify: true };

function when(ms: number): string {
  return new Date(ms).toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function RecapDetails(props: { r: SessionRecap }) {
  const { r } = props;
  return (
    <div className="small" style={{ marginTop: 6 }}>
      {r.worlds.length > 0 && (
        <>
          <b>Worlds</b>
          <ul style={{ margin: '4px 0 8px', paddingLeft: 18 }}>
            {r.worlds.map((w, i) => (
              <li key={i}>
                {w.name}{' '}
                <span className="muted">
                  · {w.instanceType || 'public'} · {durationText(w.minutes * 60_000)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {r.people.length > 0 && (
        <>
          <b>People ({r.people.length})</b>
          <p style={{ margin: '4px 0 8px' }}>{r.people.join(', ')}</p>
        </>
      )}
      {r.songs.length > 0 && (
        <>
          <b>Songs</b>
          <ul style={{ margin: '4px 0 8px', paddingLeft: 18 }}>
            {r.songs.map((s, i) => (
              <li key={i}>
                {s.title}
                {s.artist ? <span className="muted"> — {s.artist}</span> : null}
              </li>
            ))}
          </ul>
        </>
      )}
      {!r.worlds.length && !r.people.length && !r.songs.length && (
        <p className="muted">Nothing recorded for this session.</p>
      )}
    </div>
  );
}

export function SessionRecapPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const cfg = settings.sessionRecap ?? RECAP_DEFAULT;
  const save = (patch: Partial<RecapCfg>) =>
    onPersist({ ...settings, sessionRecap: { ...cfg, ...patch } });
  const [sessions, reload] = useSessions();

  const clearAll = async () => {
    if (!window.confirm('Delete every saved session? This can’t be undone.')) return;
    await window.chatbox.sessionsClear();
    reload();
  };

  return (
    <div className="feat">
      <h3>📊 Session Recap</h3>
      <p className="small muted">
        When VRChat closes, see how long you played, the worlds you visited, the people you shared
        an instance with and the songs you heard. Read from VRChat&apos;s log and your music app;
        saved only on this PC.
      </p>
      <label className="chk">
        <input
          type="checkbox"
          checked={cfg.enabled}
          onChange={(e) => save({ enabled: e.target.checked })}
        />
        Record my VRChat sessions
      </label>
      <label className="chk mt" style={{ opacity: cfg.enabled ? 1 : 0.5 }}>
        <input
          type="checkbox"
          disabled={!cfg.enabled}
          checked={cfg.notify}
          onChange={(e) => save({ notify: e.target.checked })}
        />
        Show the summary when VRChat closes
      </label>

      {cfg.enabled && sessions.current && (
        <div className="mt">
          <h4 style={{ margin: '12px 0 4px' }}>🟢 This session so far</h4>
          <div className="small">{recapSummary(sessions.current)}</div>
          <RecapDetails r={sessions.current} />
        </div>
      )}

      <h4 style={{ margin: '16px 0 4px' }}>Past sessions</h4>
      {sessions.history.length === 0 ? (
        <p className="small muted">
          {cfg.enabled
            ? 'Your first recap appears here after you close VRChat.'
            : 'Turn recording on to start keeping recaps.'}
        </p>
      ) : (
        <>
          {sessions.history.map((r) => (
            <details key={r.id} style={{ margin: '6px 0' }}>
              <summary className="small" style={{ cursor: 'pointer' }}>
                <b>{when(r.startedAt)}</b> <span className="muted">· {recapSummary(r)}</span>
              </summary>
              <RecapDetails r={r} />
            </details>
          ))}
          <div className="row mt">
            <button className="btn ghost tiny" onClick={() => void clearAll()}>
              🗑️ Clear history
            </button>
          </div>
        </>
      )}
    </div>
  );
}
