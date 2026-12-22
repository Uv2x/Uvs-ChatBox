// Music Through Mic page: turn it on, set how loud the music is for others,
// whether it dips while you talk, and the mic + virtual cable (shared with
// Movement Sounds). The player lives in micMusic.ts; capture in main.

import { useEffect, useRef } from 'react';
import type { AppSettings, MicMusicConfig, MicMusicStatus } from '../shared/types';
import { Check, FeatGrid, FeatSection, FeatureHead } from './featureLayout';
import {
  MIC_MUSIC_DEFAULT,
  micMusicDucked,
  micMusicLevel,
  useMicMusicPlayerError,
  useMicMusicStatus,
} from './micMusic';
import { MicRouteFields } from './motionPanel';
import { useMicMixState } from './motionSounds';
import { useClubState } from './clubPanel';

type Persist = (next: AppSettings) => void;

/** Live loudness of the music going to VRChat, plus a "lowered" hint while
 *  you talk. Updated every frame without re-rendering. */
function MusicMeter() {
  const bar = useRef<HTMLSpanElement>(null);
  const duck = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      if (bar.current) bar.current.style.transform = `scaleX(${micMusicLevel()})`;
      if (duck.current) duck.current.style.visibility = micMusicDucked() ? 'visible' : 'hidden';
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <>
      <span className="ms-meter" aria-hidden="true">
        <span ref={bar} />
      </span>
      <span ref={duck} className="ms-chip" style={{ visibility: 'hidden' }}>
        Lowered while you talk
      </span>
    </>
  );
}

function statusLine(s: MicMusicStatus): { text: string; error?: boolean; live?: boolean } {
  switch (s.state) {
    case 'waiting':
      return { text: 'Spotify isn’t open. Open it and play something.' };
    case 'capturing':
      return s.silent
        ? { text: 'Spotify is paused. Press play and people will hear it.' }
        : { text: 'Sending Spotify to VRChat', live: true };
    case 'error':
      return { text: s.message, error: true };
    default:
      return { text: 'Connecting to Spotify…' };
  }
}

export function MicMusicPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const cfg: MicMusicConfig = { ...MIC_MUSIC_DEFAULT, ...(settings.micMusic ?? {}) };
  const status = useMicMusicStatus();
  const mixState = useMicMixState();
  const playerError = useMicMusicPlayerError();
  const save = (patch: Partial<MicMusicConfig>) =>
    onPersist({ ...settings, micMusic: { ...cfg, ...patch } });

  const club = useClubState();
  const clubStopped = club.quiet && settings.clubQuiet?.stopMusic !== false;

  const line = statusLine(status);

  return (
    <div className="feat">
      <FeatureHead
        id="micmusic"
        title="Music Through Mic"
        desc="Plays Spotify through your microphone, so people near you in VRChat hear it with your voice. Only Spotify is sent, not your game or other apps."
        toggle={{ on: cfg.enabled, onChange: (on) => save({ enabled: on }) }}
      />
      <FeatGrid>
        <FeatSection title="Right now" wide>
          {!cfg.enabled ? (
            <p className="fs-empty">Off. Turn it on above, then play something in Spotify.</p>
          ) : clubStopped ? (
            <p className="fs-empty">
              Stopped while you’re in {club.world} (Quiet in Clubs). It starts again when you leave.
            </p>
          ) : playerError ? (
            <p className="ms-error">{playerError}</p>
          ) : mixState.state !== 'live' ? (
            <p className="fs-empty">
              Waiting for your mic and the virtual cable. See “Your mic” below.
            </p>
          ) : (
            <div className={`ms-status ${line.error ? 'error' : line.live ? 'live' : ''}`}>
              {line.error ? (
                <span className="ms-error">{line.text}</span>
              ) : (
                <>
                  {line.live && <span className="ms-dot" />}
                  <span className="ms-status-text">{line.text}</span>
                  {line.live && <MusicMeter />}
                </>
              )}
            </div>
          )}
        </FeatSection>

        <FeatSection title="Music" wide>
          <label className="slider-row">
            Volume for others
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(cfg.volume * 100)}
              onChange={(e) => save({ volume: Number(e.target.value) / 100 })}
            />
            <b>{Math.round(cfg.volume * 100)}%</b>
          </label>
          <p className="small muted">
            Songs are much louder than a voice, so around 30% is a good start. Spotify’s own volume
            changes what others hear too; your Windows volume doesn’t.
          </p>
          <Check
            checked={cfg.duck}
            onChange={(duck) => save({ duck })}
            label="Lower the music while I talk"
            hint="Drops it to about a third while you speak, so people can hear you over it."
          />
        </FeatSection>

        <FeatSection title="Your mic" wide>
          <p className="small muted">
            Windows can’t add sound to a real microphone, so the app mixes your mic and the music
            into a virtual cable, and VRChat listens to that cable instead. Movement Sounds uses the
            same mic and cable.
          </p>
          <MicRouteFields
            settings={settings}
            onPersist={onPersist}
            liveText="Sending your mic to VRChat"
            offText="Off. Turn Music Through Mic on at the top of the page to start."
          />
        </FeatSection>

        <FeatSection title="For the best sound" wide>
          <ul className="ms-steps">
            <li>
              In VRChat, open Settings → Audio &amp; Voice and turn off <b>Noise Suppression</b>. It
              treats music as noise and chops it up.
            </li>
            <li>
              Set the <b>Mic Activation Threshold</b> low (0–5%), or quiet parts of a song get cut
              off.
            </li>
            <li>
              The music goes out with your mic: when you’re muted or not holding push-to-talk,
              nobody hears it.
            </li>
            <li>
              You still hear Spotify on your own speakers as usual. Other players can mute you like
              any mic, so keep it low in public instances and ask first.
            </li>
            <li>Needs Windows 11 or an up-to-date Windows 10.</li>
          </ul>
        </FeatSection>
      </FeatGrid>
    </div>
  );
}
