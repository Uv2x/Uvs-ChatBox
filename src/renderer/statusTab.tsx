// Status tab — everything about what the chatbox is currently showing:
// the status switcher (multi-pin with cap), the live pin cycle (statuses +
// manual messages), rotation/shuffle controls, keep-alive, and time-of-day
// scheduled statuses. Split out of the old Control panel so "what am I
// broadcasting" lives on its own page.

import { useEffect, useState } from 'react';
import type { AppSettings, AppState, PinnedItem } from '../shared/types';
import { Repeat } from 'lucide-react';
import { ScheduledStatusPanel } from './vrcoscPanels2';
import { Check } from './featureLayout';
import { NumberField } from './fields';
import { sendProblem } from './sendResult';
import { pagesFor, turnMs } from '../shared/pages';

export function StatusTab(props: {
  settings: AppSettings;
  onPersist: (s: AppSettings) => void;
  flash: (m: string) => void;
  /** Maison layout: a "Now cycling" card with Keep alive beside it. Needs
   *  the live flag and the chatbox preview to tell which pin is showing. */
  lux?: { live: boolean; preview: string; pinSince: number };
}) {
  const { settings, onPersist, flash, lux } = props;
  const [state, setState] = useState<AppState | null>(null);

  useEffect(() => {
    window.chatbox.getState().then(setState);
    const off = window.chatbox.onStateUpdate(setState);
    return () => {
      off();
    };
  }, []);

  // With the cycle off, pins are kept but not shown in VRChat.
  const cycling = settings.pinSentMessages !== false;
  const inCycle = cycling ? (state?.pinnedItems ?? []) : [];
  const pinnedKeys = new Set(inCycle.map((p) => p.key));
  const pinnedStatusCount = inCycle.filter((p) => p.key.startsWith('status:')).length;
  const statusMax = settings.pinStatusMax ?? 10;

  const toggleStatus = async (id: string) => {
    const key = `status:${id}`;
    if (pinnedKeys.has(key)) {
      await window.chatbox.removePin(key);
      flash('Status removed from cycle');
      return;
    }
    if (pinnedStatusCount >= statusMax) {
      flash(`Max ${statusMax} pinned statuses — unpin one first`);
      return;
    }
    const r = await window.chatbox.setStatus(id);
    const ok = (r as { ok?: boolean })?.ok !== false;
    flash(
      ok
        ? cycling
          ? 'Status added to cycle'
          : 'Status sent once (the cycle is off)'
        : `Couldn't pin: ${(r as { error?: string })?.error ?? 'blocked'}`,
    );
  };

  const manuals = (state?.pinnedItems ?? []).filter((p) => p.key.startsWith('manual:'));
  const manMax = settings.pinManualMax ?? 10;

  const rotate = settings.pinRotate !== false;

  const keepAliveInput = (
    <NumberField
      min={8} // the app never re-sends faster than this
      max={15} // VRChat fades the text after about 20 s
      aria-label="Re-send every (seconds)"
      value={Math.min(15, settings.refreshLoop.intervalSec)}
      onCommit={(intervalSec) =>
        onPersist({ ...settings, refreshLoop: { ...settings.refreshLoop, intervalSec } })
      }
    />
  );
  const keepAliveSwitch = (
    <label className="switch" title="Keep alive">
      <input
        type="checkbox"
        aria-label="Keep alive"
        checked={settings.refreshLoop.enabled}
        onChange={(e) =>
          onPersist({
            ...settings,
            refreshLoop: { ...settings.refreshLoop, enabled: e.target.checked },
          })
        }
      />
      <span className="slider" />
    </label>
  );

  return (
    <div className={`status-page${lux ? ' st-lux' : ''}`}>
      {lux && (
        <div className="st-top">
          <NowCycling
            items={inCycle}
            settings={settings}
            live={lux.live}
            preview={lux.preview}
            pinSince={lux.pinSince}
            rotate={rotate}
            pinned={pinnedStatusCount}
            max={statusMax}
          />
          <section className="feat st-card st-keep">
            <div className="st-row">
              <div className="grow">
                <h3 className="st-h">Keep alive</h3>
                <p className="small muted">
                  Holds your last message while live updates are off. Live keeps itself up.
                </p>
              </div>
              {keepAliveSwitch}
            </div>
            <label className="inline-num">
              Every
              {keepAliveInput}
              seconds
            </label>
          </section>
        </div>
      )}

      {/* Status presets — click to pin (joins the cycle), click again to
          remove. Capped at pinStatusMax. */}
      <section className="feat st-card">
        <div className="st-head">
          <h3 className="st-h">Status presets</h3>
          {!lux && (
            <span className="pin-counter" title="Pinned statuses / cap">
              {pinnedStatusCount} / {statusMax} pinned
            </span>
          )}
          <span className="grow" />
          <span className="small muted">
            {lux
              ? 'Tap to pin. Pinned statuses take turns in the live cycle.'
              : 'Click to pin. Pinned statuses join the live cycle.'}
          </span>
        </div>
        <div className="status-row">
          {settings.statuses.map((s) => {
            const on = pinnedKeys.has(`status:${s.id}`);
            const capped = !on && pinnedStatusCount >= statusMax;
            return (
              <button
                key={s.id}
                className={`status-btn ${on ? 'on' : ''} ${capped ? 'disabled' : ''}`}
                onClick={() => toggleStatus(s.id)}
                aria-pressed={on}
                title={
                  on
                    ? 'Click to remove from cycle'
                    : capped
                      ? `Cap reached — max ${statusMax} pinned statuses`
                      : 'Click to add to cycle'
                }
              >
                <span>{s.icon}</span>
                {s.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Everything currently in the live cycle, one row per item. */}
      {settings.pinSentMessages !== false && inCycle.length > 0 && (
        <section className="feat st-card">
          <div className="st-head">
            <h3 className="st-h">In the cycle</h3>
            <span className="pin-counter">{inCycle.length}</span>
            <span className="grow" />
            <button
              className="btn ghost tiny"
              onClick={async () => {
                await window.chatbox.clearPin();
                flash('All pins cleared.');
              }}
              title="Remove every pinned item from the cycle"
            >
              Unpin all
            </button>
          </div>
          <div className="pin-list">
            {inCycle.map((p) => (
              <div className="pin-row" key={p.key}>
                <span className="pin-key small muted">{labelForKey(p.key, settings)}</span>
                <span className="pin-text" title={p.text}>
                  {p.text.length > 60 ? p.text.slice(0, 60) + '…' : p.text}
                </span>
                <button
                  className="btn ghost tiny"
                  onClick={async () => {
                    await window.chatbox.removePin(p.key);
                    flash(`Removed: ${p.text.slice(0, 30)}`);
                  }}
                  title="Remove just this pin"
                  aria-label="Remove this pin"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Pinned manual messages, with per-row unpin. */}
      {manuals.length > 0 && (
        <section className="feat st-card">
          <div className="st-head">
            <h3 className="st-h">Pinned messages</h3>
            <span className="pin-counter" title="Pinned manual messages / cap">
              {manuals.length} / {manMax}
            </span>
          </div>
          <ul className="manual-pin-list">
            {manuals.map((p) => (
              <li key={p.key} className="manual-pin-row">
                <span className="manual-pin-text">{p.text}</span>
                <button
                  className="btn ghost tiny"
                  title="Unpin"
                  aria-label="Unpin"
                  onClick={async () => {
                    await window.chatbox.removePin(p.key);
                    flash('Unpinned');
                  }}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Saved Messages — saved from the composer's Save button or the AI
          Personality panel. Click to send; ✕ deletes. */}
      {(settings.savedMessages?.length ?? 0) > 0 && (
        <section className="feat st-card">
          <div className="st-head">
            <h3 className="st-h">Saved messages</h3>
            <span className="grow" />
            <span className="small muted">Click one to send it.</span>
          </div>
          <div className="saved-msgs">
            {settings.savedMessages!.map((m) => (
              <div className="saved-msg" key={m.id}>
                <button
                  className="saved-msg-text"
                  title="Send this message"
                  onClick={async () => {
                    flash(sendProblem(await window.chatbox.sendMessage(m.text)) || 'Sent');
                  }}
                >
                  {m.text}
                </button>
                <button
                  className="saved-msg-del btn ghost tiny"
                  title="Delete saved message"
                  aria-label="Delete saved message"
                  onClick={() =>
                    onPersist({
                      ...settings,
                      savedMessages: (settings.savedMessages ?? []).filter((x) => x.id !== m.id),
                    })
                  }
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="st-grid">
        {/* Cycle behaviour */}
        <section className="feat st-card">
          <h3 className="st-h">
            <Repeat size={16} strokeWidth={1.5} aria-hidden /> Cycle
          </h3>
          <Check
            checked={settings.pinSentMessages !== false}
            onChange={(pinSentMessages) => onPersist({ ...settings, pinSentMessages })}
            label="Keep sent messages in the live cycle"
            hint="Manual sends are auto-included every tick."
          />
          <Check
            checked={rotate}
            onChange={(pinRotate) => onPersist({ ...settings, pinRotate })}
            label="Rotate pinned items"
            hint="One at a time, looping. Off stacks them as separate lines."
          />
          {rotate && (
            <div className="st-row st-split">
              <Check
                checked={settings.pinShuffle ?? false}
                onChange={(pinShuffle) => onPersist({ ...settings, pinShuffle })}
                label="Shuffle pins"
              />
              <span className="grow" />
              <label className="inline-num">
                Cycle every
                <NumberField
                  min={2}
                  max={60}
                  value={settings.pinRotateSec ?? 5}
                  onCommit={(pinRotateSec) => onPersist({ ...settings, pinRotateSec })}
                />
                s
              </label>
            </div>
          )}
        </section>

        <div className="st-col">
          {/* Keep-alive — re-send the last message so VRChat's ~20 s
              auto-clear never blanks the chatbox. Maison shows it up top. */}
          {!lux && (
            <section className="feat st-card">
              <div className="st-row">
                <div className="grow">
                  <h3 className="st-h">Keep alive</h3>
                  <p className="small muted">
                    Holds your last message in VRChat while live updates are off. Live updates keep
                    themselves up.
                  </p>
                </div>
                <label className="inline-num">
                  {keepAliveInput}
                  sec
                </label>
                {keepAliveSwitch}
              </div>
            </section>
          )}
          {/* Time-of-day scheduled statuses. */}
          <ScheduledStatusPanel settings={settings} onPersist={onPersist} />
        </div>
      </div>
    </div>
  );
}

/** Human-readable label for a pin slot key. */
function labelForKey(key: string, settings: AppSettings): string {
  if (key === 'manual') return '✏️ Manual';
  if (key.startsWith('manual:')) return '✏️ Manual';
  if (key.startsWith('scheduled:')) return '📨 Scheduled';
  if (key === 'autoresponder') return '💤 Auto-responder';
  if (key.startsWith('status:')) {
    const id = key.slice('status:'.length);
    const s = settings.statuses.find((x) => x.id === id);
    return s ? `${s.icon ?? ''} ${s.label}`.trim() : key;
  }
  if (key.startsWith('phrase:')) {
    const id = key.slice('phrase:'.length);
    const p = settings.phrases.find((x) => x.id === id);
    return p ? `⚡ ${p.label}` : key;
  }
  return key;
}

/** Maison: the pinned item on air now, large, with a bar that fills over the
 *  cycle interval. The main process owns the rotation, so the current item
 *  is the pin whose text is in the chatbox preview. */
function NowCycling(props: {
  items: PinnedItem[];
  settings: AppSettings;
  live: boolean;
  preview: string;
  pinSince: number;
  rotate: boolean;
  pinned: number;
  max: number;
}) {
  const { items, settings, live, preview, pinSince, rotate, pinned, max } = props;
  // The bar starts where the turn is, not at 0 each time the page opens.
  const [turn, setTurn] = useState({ since: pinSince, gone: Date.now() - pinSince });
  if (turn.since !== pinSince) setTurn({ since: pinSince, gone: Date.now() - pinSince });
  const n = items.length;
  // A long one is on show one page at a time, and stays until all were shown.
  const pages = (p: PinnedItem) => pagesFor(p.text, settings);
  const found =
    live && preview
      ? items.findIndex((p) => p.text && pages(p).some((t) => preview.includes(t)))
      : -1;
  const idx = Math.max(0, found);
  const item = items[idx];
  let icon = '';
  let word = 'Nothing pinned';
  if (item?.key.startsWith('status:')) {
    const st = settings.statuses.find((x) => x.id === item.key.slice('status:'.length));
    icon = st?.icon ?? '';
    word = st?.label ?? item.text;
  } else if (item) {
    word = item.text;
  }
  const eyebrow =
    n === 0
      ? 'Now cycling'
      : !live
        ? `Cycle · starts when live · ${n} in it`
        : rotate && n > 1
          ? `Now cycling · ${idx + 1} of ${n}`
          : 'Now showing';
  const running = live && rotate && n > 1;
  const sec = turnMs(item ? pages(item) : [], settings.pinRotateSec ?? 5) / 1000;
  return (
    <section className="feat st-card st-now">
      <div className="st-now-main">
        <p className="st-now-eyebrow">{eyebrow}</p>
        <p className={`st-now-word ${item ? '' : 'empty'}`} title={item?.text}>
          {icon && <span className="st-now-icon">{icon}</span>}
          <span className="st-now-text">{word}</span>
        </p>
        <span className="st-now-track">
          <span
            key={`${idx}-${found}-${turn.since}`}
            className={`st-now-fill ${running ? 'run' : live && n ? 'full' : ''}`}
            style={
              running
                ? { animationDuration: `${sec}s`, animationDelay: `${-Math.max(0, turn.gone)}ms` }
                : undefined
            }
          />
        </span>
      </div>
      <span className="pin-counter" title="Pinned statuses / cap">
        {pinned} / {max} pinned
      </span>
    </section>
  );
}
