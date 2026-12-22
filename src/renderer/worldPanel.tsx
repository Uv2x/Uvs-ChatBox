// World & Players page: the chatbox line with the world you're in, and what
// VRChat's log says right now. The reading is done in main/vrchatLog.ts.

import { useContext, useEffect, useState } from 'react';
import type { AppSettings } from '../shared/types';
import { FeatGrid, FeatSection, FeatureHead, ModuleControlsContext } from './featureLayout';

type Snapshot = Awaited<ReturnType<typeof window.chatbox.getVrchatLog>>;

const LINES: { label: string; template: string }[] = [
  {
    label: 'World and players',
    template: '🌐 {world} ({instanceType}) · 👥 {playerCount}',
  },
  { label: 'Just the world', template: '🌐 {world}' },
  { label: 'Just the players', template: '👥 {playerCount} here' },
];

/** Where you are, refreshed every 2 s while the page is open. */
export function useWorldNow(): Snapshot | null {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  useEffect(() => {
    let open = true;
    const read = () => void window.chatbox.getVrchatLog().then((s) => open && setSnap(s));
    read();
    const id = window.setInterval(read, 2000);
    return () => {
      open = false;
      window.clearInterval(id);
    };
  }, []);
  return snap;
}

export function WorldPanel(props: { settings: AppSettings }) {
  const ctl = useContext(ModuleControlsContext);
  const line = props.settings.modules.find((m) => m.id === 'vrchat');
  const on = !!line?.enabled;
  const now = useWorldNow();

  return (
    <div className="feat">
      <FeatureHead
        id="world"
        title="World & Players"
        desc="Shows the world you’re in and how many people are there. It reads the log VRChat writes on this PC, so it doesn’t work for a standalone Quest."
      />
      <FeatGrid>
        <FeatSection title="Right now" wide>
          {now?.inWorld ? (
            <div className="ms-status live">
              <span className="ms-dot" />
              <span className="ms-status-text">
                <b>{now.world || 'Unknown world'}</b> ({now.instanceType || 'public'}),{' '}
                {now.playerCount === 1 ? '1 person' : `${now.playerCount} people`} including you
              </span>
            </div>
          ) : (
            <p className="fs-empty">
              {!now
                ? 'Checking…'
                : on
                  ? 'You’re not in a world. Open VRChat and join one.'
                  : 'Turn it on above to see it here and in your chatbox.'}
            </p>
          )}
        </FeatSection>
        {on && ctl && (
          <FeatSection title="What to show" wide>
            <div className="seg ms-route">
              {LINES.map((l) => (
                <button
                  key={l.label}
                  type="button"
                  className={`seg-btn ${line?.template === l.template ? 'on' : ''}`}
                  onClick={() => ctl.setTemplate('vrchat', l.template)}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <p className="small muted">
              Or write your own line in the box above. {'{lastJoin}'} and {'{lastLeave}'} show the
              name of the last person who came or went.
            </p>
          </FeatSection>
        )}
      </FeatGrid>
    </div>
  );
}
