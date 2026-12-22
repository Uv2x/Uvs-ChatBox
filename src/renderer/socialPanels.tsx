// Friend Alerts + Session Recap panels. Both read VRChat's log on this PC
// (no VRChat account), so they work for PC VRChat — desktop or SteamVR —
// but not for a standalone Quest.

import { useEffect, useState } from 'react';
import type { AppSettings, SessionRecap } from '../shared/types';
import { useKept } from './kept';
import { durationText, recapSummary } from '../shared/recapText';
import { Check, FeatGrid, FeatSection, FeatureHead, Field } from './featureLayout';

type Persist = (next: AppSettings) => void;
type Sessions = { current: SessionRecap | null; history: SessionRecap[] };

/** Poll the current session + history; refresh at once when one is saved. */
function useSessions(): [Sessions | null, () => void] {
  // Null until read, so it doesn't say "none yet" for a moment.
  const [data, setData] = useKept<Sessions | null>('sessions', null);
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
  }, [tick, setData]);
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
  const suggestions = (sessions?.current?.people ?? [])
    .filter((p) => !onList.has(p.toLowerCase()))
    .reverse();

  const [result, setResult] = useKept('friends-test', '');
  const runTest = async () => {
    setResult('Sending… (a headset toast takes a few seconds)');
    await window.chatbox.friendAlertTest();
    setResult('Sent — in your headset if you play in VR, otherwise as a Windows notification.');
  };

  return (
    <div className="feat">
      <FeatureHead
        id="friends"
        title="Friend Alerts"
        desc={
          <>
            Tells you when someone on your list <b>joins your instance</b> — in your headset when
            you play in VR, otherwise as a Windows notification. Names come from VRChat&apos;s log
            on this PC, so there&apos;s no login, but it doesn&apos;t work on a standalone Quest.
          </>
        }
        toggle={{
          on: cfg.enabled,
          onChange: (enabled) => save({ enabled }),
          title: 'Alert me when these people join',
        }}
      />

      <FeatGrid>
        <FeatSection title="People">
          <Field label="Names, one per line — as they appear in VRChat (capitals don't matter)">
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
            />
          </Field>
          {cfg.enabled && suggestions.length > 0 && (
            <div>
              <div className="small muted">
                People in your session ({suggestions.length}) — click to add:
              </div>
              <div className="fa-suggest">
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
        </FeatSection>

        <FeatSection title="Options">
          <Check
            disabled={!cfg.enabled}
            checked={cfg.onLeave}
            onChange={(onLeave) => save({ onLeave })}
            label="Also when they leave"
          />
          <div className="row">
            <button className="btn ghost" onClick={() => void runTest()}>
              Send a test alert
            </button>
          </div>
          {result && <p className="small">{result}</p>}
        </FeatSection>
      </FeatGrid>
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
      <FeatureHead
        id="recap"
        title="Session Recap"
        desc={
          <>
            When VRChat closes, see how long you played, the worlds you visited, the people you
            shared an instance with and the songs you heard. Saved only on this PC.
          </>
        }
        toggle={{
          on: cfg.enabled,
          onChange: (enabled) => save({ enabled }),
          title: 'Record my VRChat sessions',
        }}
      />

      <FeatGrid>
        <FeatSection title="Options">
          <Check
            disabled={!cfg.enabled}
            checked={cfg.notify}
            onChange={(notify) => save({ notify })}
            label="Show the summary when VRChat closes"
            hint="Read from VRChat's log and your music app."
          />
        </FeatSection>

        {cfg.enabled && sessions?.current && (
          <FeatSection title="This session so far">
            <div className="small">{recapSummary(sessions.current)}</div>
            <RecapDetails r={sessions.current} />
          </FeatSection>
        )}

        <FeatSection title="Past sessions" wide>
          {!sessions ? null : sessions.history.length === 0 ? (
            <p className="fs-empty">
              {cfg.enabled
                ? 'Your first recap appears here after you close VRChat.'
                : 'Turn recording on to start keeping recaps.'}
            </p>
          ) : (
            <>
              {sessions.history.map((r) => (
                <details key={r.id} className="recap-item">
                  <summary className="small">
                    <b>{when(r.startedAt)}</b> <span className="muted">· {recapSummary(r)}</span>
                  </summary>
                  <RecapDetails r={r} />
                </details>
              ))}
              <div className="row">
                <button className="btn ghost tiny" onClick={() => void clearAll()}>
                  Clear history
                </button>
              </div>
            </>
          )}
        </FeatSection>
      </FeatGrid>
    </div>
  );
}
