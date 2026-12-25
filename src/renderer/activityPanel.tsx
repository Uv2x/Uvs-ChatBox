// The Activity Log page: who came online, who joined, which worlds, by day.
// Everything it shows comes from main/activityLog.ts, already filtered.

import { useEffect, useState } from 'react';
import type { AppSettings } from '../shared/types';
import {
  ACTIVITY_ICON,
  activityNote,
  activityText,
  type ActivityPage,
  type ActivityPerson,
  type ActivityRow,
  type ActivityShow,
} from '../shared/activity';
import { durationText } from '../shared/recapText';
import { Chips } from './bubbleLabPanel';
import { Check, FeatGrid, FeatSection, FeatureHead, Field } from './featureLayout';
import { useKept } from './kept';
import { isSignedIn, LoginSection, useLogin, useVrcx, vrcxSays } from './socialPanels';

type Cfg = NonNullable<AppSettings['activityLog']>;
type Who = { name: string; userId: string };

const SHOW: Record<ActivityShow, string> = {
  all: 'Everything',
  online: 'Online and offline',
  worlds: 'Worlds',
  mine: 'My world',
  social: 'Invites and friends',
};
const STEP = 100;
const DAYS = [7, 30, 90, 365];
/** People already there: this many names, the rest after a click. */
const NAMES = 10;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function dayName(ms: number): string {
  const day = new Date(ms).toDateString();
  const today = new Date();
  if (day === today.toDateString()) return 'Today';
  today.setDate(today.getDate() - 1);
  if (day === today.toDateString()) return 'Yesterday';
  return new Date(ms).toLocaleDateString([], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function Name(props: { who: Who; onPick: (who: Who) => void }) {
  return (
    <button
      className="act-name"
      title={`Everything about ${props.who.name}`}
      onClick={() => props.onPick(props.who)}
    >
      {props.who.name}
    </button>
  );
}

function Row(props: { row: ActivityRow; time: (ms: number) => string; onPick: (w: Who) => void }) {
  const { row, onPick } = props;
  const [all, setAll] = useState(false);
  const note = activityNote(row);
  const names = row.names.length ? row.names : row.name ? [row.name] : [];
  const shown = all ? names : names.slice(0, NAMES);
  return (
    <li className="act-row">
      <time className="act-time" dateTime={new Date(row.at).toISOString()}>
        {props.time(row.at)}
      </time>
      <span className="act-icon" aria-hidden>
        {ACTIVITY_ICON[row.kind]}
      </span>
      <span className="act-text">
        {shown.map((name, i) => (
          <span key={`${name} ${i}`}>
            {i > 0 && ', '}
            <Name who={{ name, userId: row.userId }} onPick={onPick} />
          </span>
        ))}
        {shown.length < names.length && (
          <>
            {' '}
            <button className="act-name more" onClick={() => setAll(true)}>
              and {names.length - shown.length} more
            </button>
          </>
        )}
        {names.length > 0 && ' '}
        {activityText(row)}
        {note && <span className="muted"> · {note}</span>}
      </span>
    </li>
  );
}

function Person(props: { p: ActivityPerson; when: (ms: number) => string; onBack: () => void }) {
  const { p, when } = props;
  const lines: string[] = [];
  if (p.lastOnline) lines.push(`Last came online: ${when(p.lastOnline)}`);
  if (p.lastOffline) lines.push(`Last went offline: ${when(p.lastOffline)}`);
  if (p.times)
    lines.push(
      `In the same world as you: ${count(p.times, 'time', 'times')}` +
        (p.togetherMs >= 60_000 ? `, ${durationText(p.togetherMs)} together` : ''),
      `Last seen: ${when(p.lastTogether)}${p.lastWorld ? ` in ${p.lastWorld}` : ''}`,
    );
  return (
    <div className="fs-preview stack">
      <span className="fs-preview-k">{p.name}</span>
      {lines.map((l) => (
        <span key={l}>{l}</span>
      ))}
      <button className="btn ghost tiny" onClick={props.onBack}>
        Back to everyone
      </button>
    </div>
  );
}

export function ActivityPanel(props: {
  settings: AppSettings;
  onPersist: (next: AppSettings) => void;
}) {
  const { settings, onPersist } = props;
  const cfg: Cfg = settings.activityLog ?? { enabled: false };
  const save = (patch: Partial<Cfg>) =>
    onPersist({ ...settings, activityLog: { ...cfg, ...patch } });

  const [show, setShow] = useKept<ActivityShow>('activity-show', 'all');
  const [search, setSearch] = useKept('activity-search', '');
  const [friendsOnly, setFriendsOnly] = useKept('activity-friends', false);
  const [person, setPerson] = useKept<Who | null>('activity-person', null);
  const [limit, setLimit] = useKept('activity-limit', STEP);
  const [page, setPage] = useKept<ActivityPage | null>('activity-page', null);
  const [said, setSaid] = useKept('activity-said', '');

  const vrcxOn = cfg.vrcx ?? settings.friendAlerts?.vrcx?.enabled === true;
  const vrcx = useVrcx(cfg.enabled && vrcxOn);
  const [login, loginAct] = useLogin();
  const signedIn = isSignedIn(login);

  useEffect(() => {
    let gone = false;
    const load = () =>
      void window.chatbox
        .activityPage({ show, search, friendsOnly, person, limit })
        .then((p) => {
          if (!gone) setPage(p);
        })
        .catch(() => undefined);
    // A moment, so typing doesn't search for every letter.
    const first = window.setTimeout(load, 120);
    const off = window.chatbox.onActivityUpdated(load);
    return () => {
      gone = true;
      window.clearTimeout(first);
      off();
    };
  }, [show, search, friendsOnly, person, limit, cfg.enabled, setPage]);

  const hour12 = !settings.clock24h;
  const time = (ms: number) =>
    new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12 });
  const when = (ms: number) => `${dayName(ms)}, ${time(ms)}`;
  const pick = (who: Who | null) => {
    setPerson(who);
    setLimit(STEP);
  };

  const clear = async () => {
    if (!window.confirm('Delete the whole Activity Log? This can’t be undone.')) return;
    await window.chatbox.activityClear();
    pick(null);
    setSaid('The log is empty now.');
  };
  const save2file = async () => {
    const r = await window.chatbox.activityExport();
    setSaid(r.ok ? 'Saved. You can open the file in Excel or Google Sheets.' : r.reason);
  };

  const days: Array<{ name: string; rows: ActivityRow[] }> = [];
  for (const row of page?.rows ?? []) {
    const name = dayName(row.at);
    const last = days[days.length - 1];
    if (last?.name === name) last.rows.push(row);
    else days.push({ name, rows: [row] });
  }
  const filtered = show !== 'all' || !!search.trim() || friendsOnly || !!person;
  const keep = cfg.days ?? 30;

  return (
    <div className="feat">
      <FeatureHead
        id="activity"
        title="Activity Log"
        desc={
          <>
            See with the <b>date and time</b> who came online or went offline, who joined or left
            your world, which worlds you and your friends went to, invites, boops and more. Kept
            only on this PC.
          </>
        }
        toggle={{
          on: cfg.enabled,
          onChange: (enabled) => save({ enabled }),
          title: 'Keep an activity log',
        }}
      />

      <FeatGrid>
        <FeatSection title="Log" wide>
          {!cfg.enabled && (
            <p className="small" role="status">
              {page?.total
                ? 'The log is off: nothing new is added. This is what was kept.'
                : 'The log is off. Turn it on at the top of this page.'}
            </p>
          )}
          {cfg.enabled && page && page.total > 0 && !person && (
            <div className="fs-preview">
              <span className="fs-preview-k">Today</span>
              <span>{count(page.today.online, 'friend', 'friends')} came online</span>
              <span>{count(page.today.people, 'person', 'people')} in your worlds</span>
              <span>{count(page.today.worlds, 'world', 'worlds')} visited</span>
            </div>
          )}
          {!!page?.total && (
            <>
              {person && page.person && (
                <Person p={page.person} when={when} onBack={() => pick(null)} />
              )}
              <Field className="act-search" label="Search a name, a world or a message">
                <input
                  type="text"
                  value={search}
                  maxLength={100}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setLimit(STEP);
                  }}
                />
              </Field>
              <Chips
                label="Show"
                names={SHOW}
                value={show}
                onPick={(s) => {
                  setShow(s);
                  setLimit(STEP);
                }}
              />
              {!person && (
                <Check
                  checked={friendsOnly}
                  onChange={setFriendsOnly}
                  label="Only my friends"
                  hint={
                    vrcxOn || signedIn
                      ? 'Leaves out strangers in your world'
                      : 'Friends are the people on your list in Friend Alerts'
                  }
                />
              )}
              {days.map((d) => (
                <div key={d.name} className="act-day">
                  <h4>{d.name}</h4>
                  <ol className="act-list">
                    {d.rows.map((r) => (
                      <Row key={r.id} row={r} time={time} onPick={pick} />
                    ))}
                  </ol>
                </div>
              ))}
              {page.more && (
                <div className="row">
                  <button
                    className="btn ghost"
                    disabled={limit >= 5000}
                    onClick={() => setLimit(Math.min(5000, limit + 2 * STEP))}
                  >
                    Show more
                  </button>
                </div>
              )}
            </>
          )}
          {cfg.enabled && page && !page.rows.length && (
            <p className="fs-empty">
              {filtered && page.total
                ? 'Nothing found. Try other words or show everything.'
                : 'Nothing yet. It fills up while you play VRChat.'}
            </p>
          )}
        </FeatSection>

        {login && (
          <LoginSection
            status={login}
            act={loginAct}
            enabled={cfg.enabled || settings.friendAlerts?.enabled === true}
          />
        )}

        <FeatSection title="Friends in other worlds">
          <p className="small muted">
            VRChat&apos;s own log only knows about your world.{' '}
            {login
              ? 'When friends come online and which worlds they go to comes from your VRChat account above, or from VRCX.'
              : 'When friends come online and which worlds they go to comes from VRCX, a separate app.'}{' '}
            Private worlds only show as “a private world”.
          </p>
          <Check
            disabled={!cfg.enabled}
            checked={vrcxOn}
            onChange={(on) => save({ vrcx: on })}
            label="Read it from VRCX"
            hint="Also what VRCX noted while this app was closed. Only about your friends: online and offline, worlds, new and lost friends, new names. Never its login."
          />
          {cfg.enabled && vrcxOn && (
            <p className="small" role="status">
              {vrcxSays(vrcx)}
            </p>
          )}
        </FeatSection>

        <FeatSection title="Keeping it">
          <Field label="Keep the log for">
            <select value={keep} onChange={(e) => save({ days: Number(e.target.value) })}>
              {(DAYS.includes(keep) ? DAYS : [...DAYS, keep]).map((d) => (
                <option key={d} value={d}>
                  {d === 365 ? '1 year' : `${d} days`}
                </option>
              ))}
            </select>
          </Field>
          <p className="small muted">
            Older lines are deleted by themselves. The log isn&apos;t in your settings backups and
            is never sent anywhere.
          </p>
          <div className="row wrap">
            <button className="btn ghost" disabled={!page?.total} onClick={() => void save2file()}>
              Save as a table
            </button>
            <button className="btn ghost" disabled={!page?.total} onClick={() => void clear()}>
              Delete the log
            </button>
          </div>
          {said && (
            <p className="small" role="status">
              {said}
            </p>
          )}
        </FeatSection>
      </FeatGrid>
    </div>
  );
}
