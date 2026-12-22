import { useEffect, useRef } from 'react';
import type { AppSettings, AfkState } from '../shared/types';
import { Check, FeatGrid, FeatSection, FeatureHead, Field } from './featureLayout';
import { NumberField } from './fields';
import { useKept } from './kept';

/** Smart AFK feature panel. Wires the AFK module's threshold/label config
 *  AND surfaces the auto-responder toggle (which used to be buried under
 *  Settings) so users can enable "send my AFK message after N minutes of
 *  inactivity" right where they expect it. Also shows a live idle counter
 *  so users can confirm detection is actually working before relying on it. */
export function AfkPanel(props: { settings: AppSettings; onPersist: (s: AppSettings) => void }) {
  const { settings, onPersist } = props;
  const [live, setLive] = useKept<AfkState | null>('afk-live', null);
  // Track when the panel was mounted so we can show "polling for X seconds"
  // — useful sanity feedback if the AFK probe fails silently.
  const mountedAt = useRef(Date.now());

  // Poll system idle every 2s while the panel is open. Cheap (one PowerShell
  // spawn) and gives the user immediate visual feedback when they touch the
  // mouse / leave it alone.
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const s = await window.chatbox.getAfkNow();
        if (alive) setLive(s);
      } catch {
        /* main side will log */
      }
    };
    void tick();
    const id = window.setInterval(tick, 2000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [setLive]);

  const fmt = (secs: number) => {
    if (secs < 60) return `${secs}s`;
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}m ${s}s`;
  };

  const idleSec = live?.idleSec ?? 0;
  const thresholdSec = settings.afk.thresholdSec;
  const pct = Math.min(100, (idleSec / Math.max(1, thresholdSec)) * 100);
  const isAfk = !!live?.afk;
  const cfgAuto = settings.autoResponder;
  const hmd = live?.hmd;
  const hmdLabel = !hmd?.available
    ? live === null
      ? '—'
      : '— (SteamVR not detected)'
    : hmd.onHead
      ? '🥽 On head (in VR)'
      : '🪑 Off head';

  return (
    <div className="feat">
      <FeatureHead
        id="afk"
        title="Smart AFK"
        desc="Marks you AFK in the chatbox when the keyboard, mouse and headset have been idle for a while."
      />

      <FeatGrid>
        <FeatSection title="Detection">
          <div className="fld-row">
            <Field label="Idle after (sec)" className="narrow">
              <NumberField
                min={10}
                max={86_400}
                value={settings.afk.thresholdSec}
                onCommit={(thresholdSec) =>
                  onPersist({ ...settings, afk: { ...settings.afk, thresholdSec } })
                }
              />
            </Field>
            <Field label="AFK label" className="grow">
              <input
                value={settings.afk.label}
                onChange={(e) =>
                  onPersist({ ...settings, afk: { ...settings.afk, label: e.target.value } })
                }
              />
            </Field>
          </div>
          {/* Live state — confirms detection is actually working. */}
          <div className={`afk-live ${isAfk ? 'on' : ''}`}>
            <div className="afk-live-head">
              <span className="afk-live-label">
                {live === null ? 'Checking…' : isAfk ? '😴 AFK' : '🟢 Active'}
              </span>
              <span className="afk-live-num">
                away: <b>{fmt(idleSec)}</b> / {fmt(thresholdSec)}
              </span>
            </div>
            <div className="afk-bar">
              <div className="afk-bar-fill" style={{ width: `${pct}%` }} />
            </div>
            {/* HMD row — separate so users can see the override that's about
                to take effect (or be told SteamVR isn't reachable). */}
            <div className="afk-hmd">
              <span className="small muted">VR headset</span>
              <span className={`hmd-pill ${hmd?.onHead ? 'on' : hmd?.available ? 'off' : 'na'}`}>
                {hmdLabel}
              </span>
            </div>
            {hmd?.available && (
              <p className="small muted mt">
                {hmd.onHead
                  ? 'Headset on — you count as here, even if the keyboard and mouse are idle.'
                  : `Headset off — AFK after ${fmt(thresholdSec)} without it or the keyboard/mouse.`}
              </p>
            )}
            {live === null && (
              <span className="small muted">
                Checking…
                {Date.now() - mountedAt.current > 6000 &&
                  ' (slower than expected; check terminal log)'}
              </span>
            )}
          </div>
        </FeatSection>

        <FeatSection title="Auto-respond when AFK">
          <p className="small muted">
            Sends a message once when you go AFK, and clears it when you come back.
          </p>
          <Check
            checked={cfgAuto.enabled}
            onChange={(enabled) =>
              onPersist({ ...settings, autoResponder: { ...cfgAuto, enabled } })
            }
            label="Enable auto-response"
          />
          <Check
            checked={cfgAuto.onMute}
            onChange={(onMute) => onPersist({ ...settings, autoResponder: { ...cfgAuto, onMute } })}
            label="Also trigger when muted in VRChat"
            hint="Not while you’re wearing the headset."
          />
          <Field label="Message">
            <input
              placeholder="AFK message to send"
              value={cfgAuto.message}
              onChange={(e) =>
                onPersist({
                  ...settings,
                  autoResponder: { ...cfgAuto, message: e.target.value },
                })
              }
            />
          </Field>
        </FeatSection>
      </FeatGrid>
    </div>
  );
}
