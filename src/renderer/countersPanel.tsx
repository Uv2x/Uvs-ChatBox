// Avatar Counters page: count how often something on your avatar is set off
// (a boop, a headpat) and show the number in the chatbox. The counting is in
// main/avatarCounters.ts.

import { useEffect, useState } from 'react';
import type { AppSettings } from '../shared/types';
import { countersLine, paramName, type AvatarCounter, type HeardParam } from '../shared/counters';
import { Check, FeatGrid, FeatSection, FeatureHead, Field } from './featureLayout';

type Persist = (next: AppSettings) => void;

function useCounts(): Record<string, number> {
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    void window.chatbox.getCounts().then(setCounts);
    return window.chatbox.onCounts(setCounts);
  }, []);
  return counts;
}

/** What the avatar sends, for a counter that has no parameter yet. */
function ParamPicker(props: { onPick: (name: string) => void }) {
  const [heard, setHeard] = useState<HeardParam[] | null>(null);
  useEffect(() => {
    let open = true;
    const read = () => void window.chatbox.heardParams().then((h) => open && setHeard(h));
    read();
    const id = window.setInterval(read, 1000);
    return () => {
      open = false;
      window.clearInterval(id);
    };
  }, []);
  if (!heard) return null;
  const hit = heard.filter((p) => p.hits > 0).slice(0, 12);
  return (
    <div className="ctr-pick" role="status">
      {heard.length === 0 ? (
        <p className="small muted">
          Nothing heard from your avatar yet. In VRChat, turn on OSC (Action Menu → Options → OSC →
          Enabled), then touch the spot you want to count.
        </p>
      ) : hit.length === 0 ? (
        <p className="small muted">
          Now touch the spot you want to count, in VRChat. What it sets off shows up here.
        </p>
      ) : (
        <>
          <div className="small muted">These just went off. Click the right one:</div>
          <div className="fa-suggest">
            {hit.map((p) => (
              <button
                key={p.name}
                className="btn ghost tiny"
                // Leaving the box saves it, which would take this button away.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => props.onPick(p.name)}
              >
                {p.name} ({p.hits}×)
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function CounterRow(props: {
  counter: AvatarCounter;
  count: number;
  onChange: (patch: Partial<AvatarCounter>) => void;
  onRemove: () => void;
}) {
  const { counter: c, count, onChange } = props;
  const [draft, setDraft] = useState(c.param);
  useEffect(() => setDraft(c.param), [c.param]);
  return (
    <div className="vc-cmd">
      <div className="vc-row ctr-row">
        <div className="fld-row">
          <Field label="What the chatbox says" className="grow">
            <input
              type="text"
              maxLength={80}
              placeholder="👉 booped {count}x"
              value={c.text}
              onChange={(e) => onChange({ text: e.target.value })}
            />
          </Field>
          <Field label="Avatar parameter" className="grow">
            <input
              className="mono"
              type="text"
              maxLength={200}
              spellCheck={false}
              placeholder="e.g. BoopNose"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                const param = paramName(draft);
                setDraft(param);
                if (param !== c.param) onChange({ param });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
          </Field>
        </div>
        {!c.param && <ParamPicker onPick={(param) => onChange({ param })} />}
        <Check
          checked={c.perSession}
          onChange={(perSession) => onChange({ perSession })}
          label="Start from 0 each time I open VRChat"
        />
        <div className="row">
          <b>{count === 1 ? 'Once so far' : `${count} times so far`}</b>
          <button
            className="btn ghost tiny"
            disabled={count === 0}
            onClick={() => void window.chatbox.resetCount(c.id)}
          >
            Back to 0
          </button>
          <button className="btn ghost tiny" onClick={props.onRemove}>
            Remove counter
          </button>
        </div>
      </div>
    </div>
  );
}

export function CountersPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const list = settings.avatarCounters ?? [];
  const counts = useCounts();
  const save = (avatarCounters: AvatarCounter[]) => onPersist({ ...settings, avatarCounters });
  const add = () =>
    save([
      ...list,
      {
        id: 'ct_' + Math.random().toString(36).slice(2, 10),
        text: list.length === 0 ? '👉 booped {count}x' : '',
        param: '',
        perSession: false,
      },
    ]);
  const line = countersLine(list, counts);

  return (
    <div className="feat">
      <FeatureHead
        id="counters"
        title="Avatar Counters"
        desc="Counts how often something on your avatar is set off, like a boop or a headpat, and shows it in the chatbox. Your avatar needs a contact or a toggle for it."
        noTemplate
      />
      <FeatGrid>
        <FeatSection title="Counters" wide>
          <div className="vc-list">
            {list.map((c) => (
              <CounterRow
                key={c.id}
                counter={c}
                count={counts[c.id] ?? 0}
                onChange={(patch) =>
                  save(list.map((x) => (x.id === c.id ? { ...x, ...patch } : x)))
                }
                onRemove={() => save(list.filter((x) => x.id !== c.id))}
              />
            ))}
            {list.length === 0 && <p className="fs-empty">No counters yet.</p>}
          </div>
          <div className="row">
            <button className="btn ghost" onClick={add}>
              + Add counter
            </button>
          </div>
          {line && (
            <div className="fs-preview">
              <span className="fs-preview-k">Chatbox</span>
              <span>{line}</span>
            </div>
          )}
          <p className="small muted">
            {'{count}'} is the number. It keeps counting with the chatbox line off, as long as this
            app is open.
          </p>
        </FeatSection>
      </FeatGrid>
    </div>
  );
}
