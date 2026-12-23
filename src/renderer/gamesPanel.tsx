// Chatbox Games page. The playing is done in shared/games.ts, the showing in
// main: the result stays in the chatbox for a while.

import { useEffect, useState } from 'react';
import type { AppSettings } from '../shared/types';
import {
  DICE_MAX,
  DICE_SIDES,
  GAMES,
  QUESTION_MAX,
  gamesConfig,
  type GameId,
  type GamePlayed,
  type GamesConfig,
} from '../shared/games';
import { NumberField } from './fields';
import { useKept } from './kept';
import { sendProblem } from './sendResult';
import { Check, FeatGrid, FeatSection, FeatureHead, Field } from './featureLayout';

const toLines = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** Your own questions or dares, one on each line. Saved when you leave it. */
function OwnList(props: {
  label: string;
  placeholder: string;
  list: string[];
  onSave: (next: string[]) => void;
}) {
  const saved = props.list.join('\n');
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  return (
    <Field label={props.label}>
      <textarea
        rows={4}
        value={text}
        placeholder={props.placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const next = toLines(text);
          if (next.join('\n') !== saved) props.onSave(next);
          else setText(saved);
        }}
      />
    </Field>
  );
}

export function GamesPanel(props: {
  settings: AppSettings;
  onPersist: (next: AppSettings) => void;
  flash: (m: string) => void;
}) {
  const { settings, onPersist, flash } = props;
  const cfg = gamesConfig(settings.games);
  const save = (patch: Partial<GamesConfig>) =>
    onPersist({ ...settings, games: { ...cfg, ...patch } });
  const [question, setQuestion] = useKept('games-question', '');
  const [last, setLast] = useState<GamePlayed | null>(null);

  useEffect(() => {
    void window.chatbox.getLastGame().then(setLast);
    return window.chatbox.onGamePlayed(setLast);
  }, []);

  const play = async (game: GameId) => {
    const r = await window.chatbox.playGame(game, game === 'ball' ? question : '');
    if (!r.ok) flash(sendProblem(r));
    else if (game === 'ball') setQuestion('');
  };
  const button = (id: GameId) => {
    const g = GAMES.find((x) => x.id === id);
    return (
      <button key={id} className="btn" onClick={() => void play(id)}>
        {g?.icon} {g?.label}
      </button>
    );
  };

  return (
    <div className="feat">
      <FeatureHead
        id="games"
        title="Chatbox Games"
        desc="Play with the people around you. The result shows above your head for a moment, then your normal chatbox comes back."
      />
      <FeatGrid>
        <FeatSection title="Play" wide>
          <div className="row games-row">
            {(['dice', 'coin', 'truth', 'dare'] as const).map(button)}
          </div>
          <Field label="Ask the magic 8 ball">
            <div className="row">
              <input
                className="grow"
                value={question}
                maxLength={QUESTION_MAX}
                placeholder="Will I ever fix my sleep schedule?"
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void play('ball');
                }}
              />
              {button('ball')}
            </div>
          </Field>
          <div className="fs-preview stack" aria-live="polite">
            <span className="fs-preview-k">Last result</span>
            {last ? (
              <span className="game-result" key={last.at}>
                {last.text}
              </span>
            ) : (
              <span className="muted">Nothing played yet.</span>
            )}
          </div>
          <p className="small muted">
            In VR you can play with your voice: on the Voice & Shortcuts page, add a command with
            the step “Play a game”. That command can have a shortcut too.
          </p>
        </FeatSection>

        <FeatSection title="Settings">
          <Field label="Show the result for (seconds)">
            <NumberField
              min={5}
              max={60}
              value={cfg.showSec}
              onCommit={(showSec) => save({ showSec })}
            />
          </Field>
          <Field label="Dice">
            <select
              value={cfg.diceSides}
              onChange={(e) => save({ diceSides: Number(e.target.value) })}
            >
              {DICE_SIDES.map((n) => (
                <option key={n} value={n}>
                  {n} sides
                </option>
              ))}
            </select>
          </Field>
          <Field label={`How many dice (1 to ${DICE_MAX})`}>
            <NumberField
              min={1}
              max={DICE_MAX}
              value={cfg.diceCount}
              onCommit={(diceCount) => save({ diceCount })}
            />
          </Field>
        </FeatSection>

        <FeatSection title="Your own truths and dares">
          <OwnList
            label="Truths, one on each line"
            placeholder="What is your…"
            list={cfg.ownTruths}
            onSave={(ownTruths) => save({ ownTruths })}
          />
          <OwnList
            label="Dares, one on each line"
            placeholder="Do your best…"
            list={cfg.ownDares}
            onSave={(ownDares) => save({ ownDares })}
          />
          <Check
            checked={cfg.onlyOwn}
            onChange={(onlyOwn) => save({ onlyOwn })}
            label="Only use mine"
            hint="Leaves out the ones that come with the app. Where you wrote none, those are still used."
          />
        </FeatSection>
      </FeatGrid>
    </div>
  );
}
