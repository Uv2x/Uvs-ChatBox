// Ping feature page: what the 📶 {ping} chatbox line measures, plus a live
// reading so you can see the number before turning the line on. The
// measuring itself lives in main/ping.ts.

import { useEffect, useState } from 'react';
import type { AppSettings } from '../shared/types';
import { FeatGrid, FeatSection, FeatureHead, Field } from './featureLayout';

type Persist = (next: AppSettings) => void;
type PingCfg = NonNullable<AppSettings['ping']>;
type Reading = { ms: number | null; label: string } | null;

const PING_DEFAULT: PingCfg = { mode: 'region', host: '' };

const MODES: { id: PingCfg['mode']; label: string; hint: string }[] = [
  {
    id: 'region',
    label: 'VRChat region',
    hint: 'Times a server in the region of the instance you’re in (US West, US East, Europe or Japan), so the number lands close to the ping VRChat shows. Until you join a world, it times your internet connection.',
  },
  {
    id: 'internet',
    label: 'Internet',
    hint: 'Times Cloudflare (1.1.1.1), usually the closest big server to you. Shows how quick your connection is, not how far away the VRChat server is.',
  },
  {
    id: 'custom',
    label: 'My own server',
    hint: 'Times the server you type below. Add :port if it doesn’t accept connections on 443.',
  },
];

/** Current reading from main, refreshed every 4 s while the page is open.
 *  undefined = first measurement still running. */
function useReading(key: string): Reading | undefined {
  const [r, setR] = useState<Reading | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    setR(undefined);
    const tick = () =>
      window.chatbox
        .pingNow()
        .then((x) => alive && setR(x))
        .catch(() => alive && setR({ ms: null, label: '' }));
    void tick();
    const t = setInterval(() => void tick(), 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [key]);
  return r;
}

export function PingPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const cfg = settings.ping ?? PING_DEFAULT;
  const mode = MODES.find((m) => m.id === cfg.mode) ?? MODES[0]!;
  const save = (patch: Partial<PingCfg>) => onPersist({ ...settings, ping: { ...cfg, ...patch } });
  // The server box saves when you leave it (or press Enter), not on every
  // key: each save used to time every half-typed name ("e", "ex", …).
  const [draft, setDraft] = useState(cfg.host);
  useEffect(() => setDraft(cfg.host), [cfg.host]);
  const commitHost = () => {
    const host = draft.trim();
    if (host !== cfg.host) save({ host });
  };
  const lineOn = settings.modules.some((m) => m.id === 'ping' && m.enabled);
  const r = useReading(`${cfg.mode}|${cfg.host}|${lineOn}`);

  return (
    <div className="feat">
      <FeatureHead
        id="ping"
        title="Ping"
        desc="Shows your ping in the chatbox, like 📶 238ms. Add {region} to the line to show where it’s measured to."
      />
      <FeatGrid>
        <FeatSection title="Measure to" wide>
          <div className="seg ms-route">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`seg-btn ${cfg.mode === m.id ? 'on' : ''}`}
                onClick={() => save({ mode: m.id })}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="small muted">{mode.hint}</p>
          {cfg.mode === 'custom' && (
            <Field label="Server">
              <input
                className="mono"
                value={draft}
                placeholder="example.com or 203.0.113.7:27015"
                spellCheck={false}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitHost}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitHost();
                }}
              />
            </Field>
          )}

          <div className={`ms-status ${r?.ms != null ? 'live' : ''}`}>
            {r === undefined ? (
              <span className="ms-status-text">Measuring…</span>
            ) : r === null ? (
              <span className={cfg.host ? 'ms-error' : 'ms-status-text'}>
                {cfg.host
                  ? 'Can’t read that address. Try a name like example.com, or an IP with a port.'
                  : 'Type a server to time.'}
              </span>
            ) : r.ms == null ? (
              <span className="ms-error">
                {r.label ? `${r.label} isn’t answering` : 'Can’t measure right now'}. The line shows
                -- until it does.
              </span>
            ) : (
              <>
                <span className="ms-dot" />
                <span className="ms-status-text">
                  <b>{r.ms} ms</b> to {r.label}
                  {cfg.mode === 'region' && r.label === 'Internet'
                    ? lineOn
                      ? ' (not in a VRChat world yet)'
                      : ' (turn the line on to follow your VRChat region)'
                    : ''}
                </span>
              </>
            )}
          </div>
        </FeatSection>
      </FeatGrid>
    </div>
  );
}
