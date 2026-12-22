// Quiet in Clubs page: no song line and no Music Through Mic where a DJ
// plays. What counts as a club is decided in shared/clubs.ts.

import { useEffect, useState } from 'react';
import type { AppSettings } from '../shared/types';
import {
  CLUB_DEFAULT,
  NO_CLUB,
  markWorld,
  parseWords,
  type ClubQuietConfig,
  type ClubState,
} from '../shared/clubs';
import { useKept } from './kept';
import { Check, FeatGrid, FeatSection, FeatureHead, Field } from './featureLayout';

type Persist = (next: AppSettings) => void;

export function useClubState(): ClubState {
  const [state, setState] = useKept<ClubState>('club', NO_CLUB);
  useEffect(() => {
    void window.chatbox.getClubState().then(setState);
    return window.chatbox.onClubState(setState);
  }, [setState]);
  return state;
}

/** On the Now Playing page: why the song isn't in the chatbox. */
export function ClubNotice(props: { settings: AppSettings }) {
  const club = useClubState();
  if (!club.quiet || props.settings.clubQuiet?.hideSong === false) return null;
  return (
    <p className="small muted">
      Your song is hidden in <b>{club.world}</b> because of Quiet in Clubs.
    </p>
  );
}

function WorldList(props: { title: string; worlds: string[]; onRemove: (w: string) => void }) {
  if (props.worlds.length === 0) return null;
  return (
    <div>
      <div className="small muted">{props.title}</div>
      <div className="fa-suggest">
        {props.worlds.map((w) => (
          <button
            key={w}
            className="btn ghost tiny"
            title="Remove from this list"
            onClick={() => props.onRemove(w)}
          >
            {w} ✕
          </button>
        ))}
      </div>
    </div>
  );
}

export function ClubPanel(props: { settings: AppSettings; onPersist: Persist }) {
  const { settings, onPersist } = props;
  const cfg: ClubQuietConfig = { ...CLUB_DEFAULT, ...settings.clubQuiet };
  const put = (clubQuiet: ClubQuietConfig) => onPersist({ ...settings, clubQuiet });
  const save = (patch: Partial<ClubQuietConfig>) => put({ ...cfg, ...patch });
  const club = useClubState();
  // Saved when you leave the box: half a word would match half the worlds.
  const saved = cfg.words.join(', ');
  const [words, setWords] = useState(saved);
  useEffect(() => setWords(saved), [saved]);

  return (
    <div className="feat">
      <FeatureHead
        id="club"
        title="Quiet in Clubs"
        desc="At a DJ set, your own song only gets in the way. In club worlds this keeps it out of your chatbox and your mic, and it all comes back when you leave."
        toggle={{ on: cfg.enabled, onChange: (enabled) => save({ enabled }) }}
      />
      <FeatGrid>
        <FeatSection title="Right now" wide>
          {!cfg.enabled ? (
            <p className="fs-empty">Off. Turn it on above.</p>
          ) : !club.world ? (
            <p className="fs-empty">You’re not in a world. Open VRChat and join one.</p>
          ) : (
            <>
              <div className={`ms-status ${club.quiet ? 'live' : ''}`}>
                {club.quiet && <span className="ms-dot" />}
                <span className="ms-status-text">
                  <b>{club.world}</b>{' '}
                  {!club.quiet
                    ? 'isn’t a club: everything is on as usual.'
                    : club.word
                      ? `counts as a club, because its name has “${club.word}” in it.`
                      : 'is on your list of clubs.'}
                </span>
              </div>
              <div className="row">
                <button
                  className="btn ghost"
                  onClick={() => put(markWorld(cfg, club.world, !club.quiet))}
                >
                  {club.quiet ? 'This isn’t a club' : 'This is a club'}
                </button>
              </div>
            </>
          )}
        </FeatSection>

        <FeatSection title="In a club">
          <Check
            checked={cfg.hideSong}
            onChange={(hideSong) => save({ hideSong })}
            label="Hide my song and lyrics"
            hint="The rest of your chatbox stays."
          />
          <Check
            checked={cfg.stopMusic}
            onChange={(stopMusic) => save({ stopMusic })}
            label="Stop Music Through Mic"
            hint="People still hear your voice."
          />
        </FeatSection>

        <FeatSection title="What counts as a club">
          <Field label="Words in the world’s name, with commas between them">
            <textarea
              rows={3}
              value={words}
              onChange={(e) => setWords(e.target.value)}
              onBlur={() => {
                const next = parseWords(words);
                if (next.join(', ') !== saved) save({ words: next });
                else setWords(saved);
              }}
            />
          </Field>
          <WorldList
            title="Always a club (click to remove):"
            worlds={cfg.clubs}
            onRemove={(w) => save({ clubs: cfg.clubs.filter((x) => x !== w) })}
          />
          <WorldList
            title="Never a club (click to remove):"
            worlds={cfg.notClubs}
            onRemove={(w) => save({ notClubs: cfg.notClubs.filter((x) => x !== w) })}
          />
        </FeatSection>
      </FeatGrid>
    </div>
  );
}
