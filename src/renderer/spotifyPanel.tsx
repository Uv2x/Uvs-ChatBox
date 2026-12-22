import { useEffect, useState } from 'react';
import type { AppSettings, MediaInfo } from '../shared/types';
import { renderBar, BAR_STYLES, type BarStyle } from '../shared/progressBar';
import { Check, FeatGrid, FeatSection, FeatureHead, Field } from './featureLayout';

/** "Spotify" feature panel — controls the now-playing chatbox module AND
 *  the standalone Live Lyrics toggle. Turning the toggle on appends the
 *  current synced lyric line
 *  under the song-info line in the chatbox while the live loop is running.
 *
 *  Despite the name "Spotify", the data source is Windows Media Session
 *  (Spotify, YouTube, Apple Music, browser players, …). */
export function SpotifyPanel(props: {
  settings: AppSettings;
  onPersist: (s: AppSettings) => void;
  /** Maison: show the song on a turning record above the settings.
   *  Prism: the same hero with an album tile instead of the record. */
  lux?: 'maison' | 'prism';
}) {
  const { settings, onPersist, lux } = props;
  const ll = settings.liveLyrics ?? { enabled: false };
  const lyricsOn = !!ll.enabled;

  const patchLyrics = (patch: Partial<NonNullable<AppSettings['liveLyrics']>>) =>
    onPersist({ ...settings, liveLyrics: { ...ll, ...patch } });
  const toggleLyrics = (enabled: boolean) => patchLyrics({ enabled });

  // Lyrics source health — so an LRCLib outage shows as a clear warning
  // instead of lyrics silently disappearing. Polled only while lyrics are on.
  const [lyricsHealth, setLyricsHealth] = useState<{
    available: boolean;
    error: string;
    retryInSec: number;
  } | null>(null);
  useEffect(() => {
    if (!lyricsOn) {
      setLyricsHealth(null);
      return;
    }
    let cancelled = false;
    const tick = () =>
      void window.chatbox
        .getLyricsStatus()
        .then((s) => !cancelled && setLyricsHealth(s))
        .catch(() => {});
    tick();
    const id = setInterval(tick, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [lyricsOn]);

  const LANGS: [string, string][] = [
    ['en', 'English'],
    ['ja', 'Japanese'],
    ['ko', 'Korean'],
    ['es', 'Spanish'],
    ['fr', 'French'],
    ['de', 'German'],
    ['ar', 'Arabic'],
    ['zh', 'Chinese'],
    ['pt', 'Portuguese'],
    ['ru', 'Russian'],
    ['it', 'Italian'],
  ];

  // ---- Progress bar ({bar}/{time} media tokens) ----
  const mp = settings.mediaProgress ?? { style: 'knob' as BarStyle, width: 8 };
  const patchBar = (patch: Partial<NonNullable<AppSettings['mediaProgress']>>) =>
    onPersist({ ...settings, mediaProgress: { ...mp, ...patch } });
  const mediaTemplate = settings.modules.find((m) => m.id === 'media')?.template ?? '';
  // The bar is "on" whenever the media template carries a bar token. The
  // toggle adds/removes those tokens so the checkbox directly controls the
  // in-chatbox bar without the user hand-editing the template.
  const barOn = /\{bar\}|\{time\}|\{elapsed\}|\{total\}/.test(mediaTemplate);
  const setBarEnabled = (on: boolean) => {
    let tpl = mediaTemplate;
    if (on) {
      if (!/\{bar\}/.test(tpl)) tpl = `${tpl.trim()} {bar} {time}`.trim();
    } else {
      tpl = tpl
        .replace(/\s*\{bar\}/g, '')
        .replace(/\s*\{time\}/g, '')
        .replace(/\s*\{elapsed\}/g, '')
        .replace(/\s*\{total\}/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    }
    onPersist({
      ...settings,
      modules: settings.modules.map((m) => (m.id === 'media' ? { ...m, template: tpl } : m)),
    });
  };
  const barPreview = `♪ Song Title ${renderBar(0.62, mp.style, mp.width)} 2:14/3:45`;
  // Width box: keep what's typed while typing ("12" passes through "1"),
  // clamp to 3–20 when the box loses focus.
  const [widthText, setWidthText] = useState<string | null>(null);
  const commitWidth = () => {
    if (widthText === null) return;
    const n = Math.round(Number(widthText));
    const w =
      Number.isFinite(n) && widthText.trim() !== '' ? Math.max(3, Math.min(20, n)) : mp.width;
    setWidthText(null);
    if (w !== mp.width) patchBar({ width: w });
  };

  return (
    <div className="feat">
      {lux && <NowPlayingHero tile={lux === 'prism'} />}
      <FeatureHead
        id="media"
        title="Now Playing"
        desc="Reads the current track from any app registered with Windows Media Session."
      />

      <FeatGrid>
        <FeatSection title="Progress bar">
          <Check
            checked={barOn}
            onChange={setBarEnabled}
            label="Show a live progress bar with the song"
            hint={
              <>
                Toggles the <code>{'{bar}'}</code> + <code>{'{time}'}</code> tokens. Advances every
                update tick.
              </>
            }
          />
          <div className="fld-row">
            <Field label="Style" className="grow">
              <select
                value={mp.style}
                onChange={(e) => patchBar({ style: e.target.value as BarStyle })}
              >
                {BAR_STYLES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Width" className="narrow">
              <input
                type="number"
                min={3}
                max={20}
                value={widthText ?? mp.width}
                onChange={(e) => {
                  const v = e.target.value;
                  setWidthText(v);
                  // Already a whole number in range (spinner arrows, "12"):
                  // apply now so the preview follows.
                  const n = Number(v);
                  if (v.trim() !== '' && Number.isInteger(n) && n >= 3 && n <= 20) {
                    patchBar({ width: n });
                  }
                }}
                onBlur={commitWidth}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitWidth();
                }}
              />
            </Field>
          </div>
          <div className="fs-preview">
            <span className="fs-preview-k">Preview</span>
            <span className="mono">{barPreview}</span>
          </div>
        </FeatSection>

        <FeatSection title="Live lyrics">
          <p className="small muted">
            Shows the line being sung under the song name. It changes when the singer moves on to
            the next line, at most once every few seconds (set below), and clears during
            instrumental breaks. Source: LRCLib (free, no account). Best coverage on mainstream
            tracks.
          </p>
          <Check
            checked={lyricsOn}
            onChange={toggleLyrics}
            label="Send live lyrics with the song name"
          />
          {lyricsOn && lyricsHealth && !lyricsHealth.available && (
            <p className="small" style={{ color: 'var(--danger)' }}>
              ⚠ The lyrics database (LRCLib) isn&apos;t responding right now
              {lyricsHealth.error ? ` (${lyricsHealth.error})` : ''} — this is on their end, not the
              app. Lyrics will come back on their own when it&apos;s back up
              {lyricsHealth.retryInSec > 0 ? ` (next check in ${lyricsHealth.retryInSec}s)` : ''}.
            </p>
          )}
          {lyricsOn && (
            <>
              <Field label={`Change the lyric line at most every ${ll.intervalSec ?? 2}s`}>
                <input
                  type="range"
                  min={1}
                  max={5}
                  step={0.5}
                  value={ll.intervalSec ?? 2}
                  onChange={(e) => patchLyrics({ intervalSec: Number(e.target.value) })}
                />
              </Field>
              <p className="small muted">
                Lower = snappier, but VRChat drops chatbox messages sent faster than ~1 per second.
              </p>
              <Check
                checked={!!ll.romaji}
                onChange={(romaji) => patchLyrics({ romaji })}
                label="Add a romaji line"
                hint="Kana → rōmaji for Japanese tracks (kanji stays as-is)."
              />
              <Check
                checked={!!ll.translate}
                onChange={(translate) => patchLyrics({ translate })}
                label="Translate the current line"
                hint="Uses the free gateway and is cached per line."
              />
              {ll.translate && (
                <Field label="Translate to">
                  <select
                    value={ll.translateLang ?? 'en'}
                    onChange={(e) => patchLyrics({ translateLang: e.target.value })}
                  >
                    {LANGS.map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <p className="small muted">
                Needs Live Updates running (Control tab) and the Now Playing line on.
              </p>
            </>
          )}
        </FeatSection>
      </FeatGrid>
    </div>
  );
}

const mmss = (sec: number) =>
  `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** Maison: the song playing right now on a turning record, with its
 *  progress. Polls Windows Media Session while the page is open and moves
 *  the bar on between polls. */
/** The last poll and when its position was first reported. Kept outside: some
 *  apps never update the position, and the bar would jump back on each visit. */
const lastPoll = { media: null as MediaInfo | null, seen: '', at: 0 };

function NowPlayingHero(props: { tile?: boolean }) {
  const [media, setMedia] = useState(lastPoll.media);
  const [gotAt, setGotAt] = useState(lastPoll.at);
  const [now, setNow] = useState(() => Date.now());
  // What the last poll reported. The bar is re-anchored only when this
  // changes: many apps report the same position for several polls, and
  // re-anchoring on each one made the bar snap back every 3 s.
  useEffect(() => {
    let cancelled = false;
    const poll = () =>
      void window.chatbox
        .getMediaNow()
        .then((m) => {
          if (cancelled) return;
          setMedia(m);
          const seen = m ? `${m.title}\u0000${m.artist}\u0000${m.playing}\u0000${m.position}` : '';
          lastPoll.media = m;
          if (seen !== lastPoll.seen) {
            lastPoll.seen = seen;
            lastPoll.at = Date.now();
          }
          setGotAt(lastPoll.at);
        })
        .catch(() => {});
    poll();
    const pollId = setInterval(poll, 3000);
    const clockId = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      cancelled = true;
      clearInterval(pollId);
      clearInterval(clockId);
    };
  }, []);

  const has = !!media?.title;
  const playing = has && !!media?.playing;
  const dur = media?.duration ?? 0;
  const pos = Math.min(dur, (media?.position ?? 0) + (playing ? (now - gotAt) / 1000 : 0));
  const pct = dur > 0 ? `${((pos / dur) * 100).toFixed(2)}%` : '0%';
  const sub = [media?.artist, media?.album].filter(Boolean).join(' · ');

  return (
    <section className="np-hero" aria-label="Now playing">
      {props.tile ? (
        // Prism: a frosted album tile, the artist in the serif, bars that
        // move while the song plays.
        <div className={`np-tile ${playing ? 'playing' : ''}`} aria-hidden="true">
          <span className="np-tile-name">{has ? media!.artist || media!.title : '♪'}</span>
          <span className="np-tile-bars">
            {Array.from({ length: 12 }, (_, i) => (
              <b key={i} style={{ animationDelay: `${(-0.11 * ((i * 7) % 12)).toFixed(2)}s` }} />
            ))}
          </span>
        </div>
      ) : (
        <svg
          className={`np-disc ${playing ? 'spin' : ''}`}
          viewBox="0 0 120 120"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="np-gold" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#F3E3BA" />
              <stop offset=".55" stopColor="#C9A96E" />
              <stop offset="1" stopColor="#8F7444" />
            </linearGradient>
          </defs>
          <circle className="np-vinyl" cx="60" cy="60" r="59" />
          {[52, 46, 40, 34].map((r) => (
            <circle key={r} className="np-groove" cx="60" cy="60" r={r} />
          ))}
          <path className="np-sheen" d="M60 4 A56 56 0 0 1 108 32" />
          <circle cx="60" cy="60" r="22" fill="url(#np-gold)" />
          <circle className="np-hole" cx="60" cy="60" r="2.5" />
        </svg>
      )}
      <div className="np-info">
        <p className="np-eyebrow">
          {playing ? 'From Windows Media Session' : has ? 'Paused' : 'Waiting for music'}
        </p>
        <span className={`np-title ${has ? '' : 'empty'}`}>
          {has ? media!.title : 'Nothing playing'}
        </span>
        <span className="np-sub">
          {has ? sub || ' ' : 'Play a song in Spotify, YouTube Music, a browser or any media app.'}
        </span>
        {dur > 0 && (
          <div className="np-progress">
            <span className="mono">{mmss(pos)}</span>
            <span className="np-track">
              <span className="np-fill" style={{ width: pct }} />
              <span className="np-knob" style={{ left: pct }} />
            </span>
            <span className="mono">{mmss(dur)}</span>
          </div>
        )}
      </div>
    </section>
  );
}
