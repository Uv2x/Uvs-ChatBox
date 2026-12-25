// Friend Alerts + Session Recap panels. Both read VRChat's log on this PC
// (no VRChat account), so they work for PC VRChat — desktop or SteamVR —
// but not for a standalone Quest.

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppSettings,
  SessionRecap,
  VrchatLoginAction,
  VrchatLoginStatus,
  VrcxStatus,
} from '../shared/types';
import { useKept } from './kept';
import { durationText, recapSummary } from '../shared/recapText';
import { Chips } from './bubbleLabPanel';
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
const FRIEND_DEFAULT: FriendCfg = { enabled: false, names: [], onLeave: true, who: 'auto' };

const WHO = {
  auto: 'Automatic',
  all: 'Everyone',
  friends: 'All my friends',
  list: 'Only my own list',
} as const;
/** Without VRCX the app doesn't know all your friends. */
const WHO_PLAIN = { auto: WHO.auto, all: WHO.all, list: WHO.list };
const ONLINE_WHO = { all: 'All my friends', list: 'Only my own list' } as const;
const WHO_SAYS: Record<keyof typeof WHO, string> = {
  auto: 'Everyone in friends and invite worlds. In public and group worlds, only your friends.',
  all: 'Everyone who comes in, in every world. A lot of alerts in a busy one.',
  friends: 'Your friends, in every world.',
  list: 'Only the people on your own list below, in every world.',
};

export function vrcxSays(s: VrcxStatus | null): string {
  switch (s?.state) {
    case 'on':
      return `🟢 Connected: ${s.friends} friends`;
    case 'closed':
      return s.friends
        ? `🟡 ${s.friends} friends found. VRCX has to be running to hear who comes online. Its settings have “Start at Windows Startup” and “Minimize to Tray When Closing”.`
        : '🟡 Looking for VRCX…';
    case 'missing':
      return '⚪ VRCX was not found on this PC.';
    case 'error':
      return '🔴 The app cannot read this version of VRCX. The other alerts still work.';
    default:
      return '';
  }
}

/** How the connection to VRCX is doing, while the page is open. */
export function useVrcx(on: boolean): VrcxStatus | null {
  const [status, setStatus] = useKept<VrcxStatus | null>('vrcx-status', null);
  useEffect(() => {
    if (!on) return;
    let gone = false;
    const look = () =>
      void window.chatbox.vrcxStatus().then((s) => {
        if (!gone) setStatus(s);
      });
    const first = window.setTimeout(look, 700);
    const id = window.setInterval(look, 3_000);
    return () => {
      gone = true;
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [on, setStatus]);
  return on ? status : null;
}

/** The VRChat login, in a build that has one (null = it has none). */
export function useLogin(): [VrchatLoginStatus | null, (action: VrchatLoginAction) => void] {
  const [status, setStatus] = useKept<VrchatLoginStatus | null>('vrchat-login', null);
  const act = useCallback(
    (action: VrchatLoginAction) => {
      window.chatbox
        .vrchatLogin(action)
        .then(setStatus)
        .catch(() => undefined);
    },
    [setStatus],
  );
  useEffect(() => {
    act('status');
    const id = window.setInterval(() => act('status'), 2_000);
    return () => window.clearInterval(id);
  }, [act]);
  return [status && status.state !== 'none' ? status : null, act];
}

function loginSays(s: VrchatLoginStatus): string {
  const who = s.name ? ` as ${s.name}` : '';
  switch (s.state) {
    case 'in':
      return `🟢 Signed in${who}: ${s.friends} friends`;
    case 'connecting':
      return `🟡 Signed in${who}. Connecting to VRChat…`;
    case 'offline':
      return `🟡 Signed in${who}, but VRChat can't be reached. Trying again by itself.`;
    case 'paused':
      return '⚪ Signed in. Turn on Friend Alerts or the Activity Log to use it.';
    case 'waiting':
      return '🟡 Log in to VRChat in the window that opened.';
    default:
      return s.problem ? `🔴 ${s.problem}` : '';
  }
}

export function LoginSection(props: {
  status: VrchatLoginStatus;
  act: (action: VrchatLoginAction) => void;
  enabled: boolean;
}) {
  const { status, act, enabled } = props;
  const says = loginSays(status);
  return (
    <FeatSection title="Your VRChat account" wide>
      <p className="small muted">
        Knows all your friends and tells you when they come online, without VRCX. The Activity Log
        also shows which worlds they go to. Invites and boops come in when VRChat is closed too. You
        log in on VRChat&apos;s own page, in a window of its own, and this app doesn&apos;t read
        your password. Use your username and password there: the window never leaves VRChat&apos;s
        website, so the Steam or Google buttons don&apos;t work. VRChat&apos;s rules don&apos;t
        allow apps to do this: use it at your own risk.
      </p>
      {says && (
        <p className="small" role="status">
          {says}
        </p>
      )}
      <div className="row wrap">
        {status.state === 'out' ? (
          <button className="btn" disabled={!enabled} onClick={() => act('signIn')}>
            Sign in with VRChat
          </button>
        ) : status.state === 'waiting' ? (
          <>
            <button className="btn ghost" onClick={() => act('signIn')}>
              Show the window
            </button>
            <button className="btn ghost" onClick={() => act('cancel')}>
              Cancel
            </button>
          </>
        ) : (
          <button className="btn ghost" onClick={() => act('signOut')}>
            Sign out
          </button>
        )}
      </div>
    </FeatSection>
  );
}

/** Friends come from the VRChat account. */
export const isSignedIn = (s: VrchatLoginStatus | null): boolean =>
  !!s && ['in', 'connecting', 'offline'].includes(s.state);

const lower = (names: readonly string[]) => new Set(names.map((n) => n.toLowerCase()));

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
  const typing = useRef(false);
  useEffect(() => {
    // The app adds friends by itself: not over what is being typed.
    setDraft((old) => {
      if (!typing.current) return namesKey;
      const there = lower(parseNames(old));
      const extra = parseNames(namesKey).filter((n) => !there.has(n.toLowerCase()));
      return extra.length ? `${old.trimEnd()}\n${extra.join('\n')}` : old;
    });
  }, [namesKey]);
  const saveNames = (names: string[]) => {
    const now = lower(names);
    const removed = cfg.names.filter((n) => !now.has(n.toLowerCase()));
    const skip = [...(cfg.skip ?? []).filter((n) => !now.has(n.toLowerCase())), ...removed];
    save({ names, skip });
  };
  const who = cfg.who ?? 'auto';
  const vrcx = cfg.vrcx ?? { enabled: false };
  const vrcxOn = cfg.enabled && vrcx.enabled;
  const vrcxNow = useVrcx(vrcxOn);
  const [login, loginAct] = useLogin();
  const signedIn = isSignedIn(login);
  const saveVrcx = (patch: Partial<typeof vrcx>) => save({ vrcx: { ...vrcx, ...patch } });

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
            Tells you when friends <b>join your world</b>, invite you, boop you or want to be your
            friend: in your headset when you play in VR, otherwise as a Windows notification. It
            reads VRChat&apos;s log on this PC{login ? '' : ', so there\u2019s no login'}, but it
            doesn&apos;t work on a standalone Quest.
          </>
        }
        toggle={{
          on: cfg.enabled,
          onChange: (enabled) => save({ enabled }),
          title: 'Turn friend alerts on',
        }}
      />

      <FeatGrid>
        <FeatSection title="Joining and leaving">
          <Check
            disabled={!cfg.enabled}
            checked={cfg.joins !== false}
            onChange={(joins) => save({ joins })}
            label="When someone joins your world"
          />
          <Check
            disabled={!cfg.enabled || cfg.joins === false}
            checked={cfg.onLeave}
            onChange={(onLeave) => save({ onLeave })}
            label="Also when they leave"
          />
          {cfg.enabled && cfg.joins !== false && (
            <>
              <Chips
                label="Tell me about"
                names={vrcx.enabled || signedIn || who === 'friends' ? WHO : WHO_PLAIN}
                value={who}
                onPick={(w) => save({ who: w })}
              />
              <p className="small muted">{WHO_SAYS[who]}</p>
            </>
          )}
        </FeatSection>

        <FeatSection title="Invites, boops and requests">
          <Check
            disabled={!cfg.enabled}
            checked={cfg.invites !== false}
            onChange={(invites) => save({ invites })}
            label="Invites"
            hint="With the name of the world"
          />
          <Check
            disabled={!cfg.enabled}
            checked={cfg.inviteRequests !== false}
            onChange={(inviteRequests) => save({ inviteRequests })}
            label="Someone wants to join you, or answers your invite"
          />
          <Check
            disabled={!cfg.enabled}
            checked={cfg.boops !== false}
            onChange={(boops) => save({ boops })}
            label="Boops"
          />
          <Check
            disabled={!cfg.enabled}
            checked={cfg.friendRequests !== false}
            onChange={(friendRequests) => save({ friendRequests })}
            label="Friend requests"
          />
          <div className="row">
            <button className="btn ghost" onClick={() => void runTest()}>
              Send a test alert
            </button>
          </div>
          {result && <p className="small">{result}</p>}
        </FeatSection>

        {login && <LoginSection status={login} act={loginAct} enabled={cfg.enabled} />}

        <FeatSection title={login ? 'Online and offline' : 'Online and offline, with VRCX'} wide>
          <Check
            disabled={!cfg.enabled}
            checked={vrcx.enabled}
            onChange={(enabled) => saveVrcx({ enabled })}
            label="Connect to VRCX"
            hint="VRCX is a separate app that knows your friends and when they come online. This app only reads those two lists on your PC, and friends’ worlds for the Activity Log. It never sees your login."
          />
          {vrcxOn && (
            <p className="small" role="status">
              {vrcxSays(vrcxNow)}
            </p>
          )}
          {(vrcxOn || (cfg.enabled && signedIn)) && (
            <>
              <Check
                checked={vrcx.online !== false}
                onChange={(online) => saveVrcx({ online })}
                label="When a friend comes online"
              />
              <Check
                checked={vrcx.offline !== false}
                onChange={(offline) => saveVrcx({ offline })}
                label="When a friend goes offline"
              />
              <Chips
                label="Tell me about"
                names={ONLINE_WHO}
                value={vrcx.who ?? 'all'}
                onPick={(w) => saveVrcx({ who: w })}
              />
            </>
          )}
        </FeatSection>

        <FeatSection title={`My own list${cfg.names.length ? ` (${cfg.names.length})` : ''}`} wide>
          <Check
            disabled={!cfg.enabled}
            checked={cfg.autoAdd !== false}
            onChange={(autoAdd) => save({ autoAdd })}
            label="Add friends by themselves"
            hint="Whoever boops you, invites you or asks for an invite is put on the list."
          />
          <Field label="One name per line, as in VRChat. You can paste a whole list at once.">
            <textarea
              rows={6}
              disabled={!cfg.enabled}
              value={draft}
              placeholder={'Alice\nBob'}
              onFocus={() => (typing.current = true)}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                typing.current = false;
                const names = parseNames(draft);
                if (names.join('\n') !== namesKey) saveNames(names);
                else setDraft(namesKey);
              }}
            />
          </Field>
          {cfg.enabled && suggestions.length > 0 && (
            <div>
              <div className="row between">
                <span className="small muted">
                  People in your session ({suggestions.length}). Click to add:
                </span>
                <button
                  className="btn ghost tiny"
                  onClick={() => saveNames([...cfg.names, ...suggestions])}
                >
                  Add all
                </button>
              </div>
              <div className="fa-suggest">
                {suggestions.map((p) => (
                  <button
                    key={p}
                    className="btn ghost tiny"
                    onClick={() => saveNames([...cfg.names, p])}
                  >
                    + {p}
                  </button>
                ))}
              </div>
            </div>
          )}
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
