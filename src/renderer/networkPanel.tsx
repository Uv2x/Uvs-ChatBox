// Network page: the chatbox line with your download and upload speed, and the
// same numbers live. The measuring is in main/stats.ts.

import { useEffect, useState } from 'react';
import { FeatGrid, FeatSection, FeatureHead } from './featureLayout';

type Speed = Awaited<ReturnType<typeof window.chatbox.netNow>>;

export function NetworkPanel() {
  /** undefined = the first reading is still running. */
  const [now, setNow] = useState<Speed | undefined>(undefined);
  useEffect(() => {
    let open = true;
    let timer = 0;
    const read = async () => {
      const s = await window.chatbox.netNow().catch(() => null);
      if (!open) return;
      setNow(s);
      timer = window.setTimeout(() => void read(), 2000);
    };
    void read();
    return () => {
      open = false;
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <div className="feat">
      <FeatureHead
        id="network"
        title="Network"
        desc="Shows how much this PC is downloading and uploading right now. It isn’t a speed test: with nothing downloading, it’s close to 0."
      />
      <FeatGrid>
        <FeatSection title="Right now" wide>
          <div className={`ms-status ${now?.online ? 'live' : ''}`}>
            {now === undefined ? (
              <span className="ms-status-text">Measuring…</span>
            ) : now === null ? (
              <span className="ms-error">Can’t read your speed right now. The line shows --.</span>
            ) : !now.online ? (
              <span className="ms-error">No internet connection. The line shows --.</span>
            ) : (
              <>
                <span className="ms-dot" />
                <span className="ms-status-text">
                  ↓ <b>{now.down} Mbps</b> down, ↑ <b>{now.up} Mbps</b> up
                </span>
              </>
            )}
          </div>
          <p className="small muted">
            Counts everything on this PC, not just VRChat. Mbps is what internet plans use: 8 Mbps
            is 1 MB per second.
          </p>
        </FeatSection>
      </FeatGrid>
    </div>
  );
}
