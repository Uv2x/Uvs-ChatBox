// The chatbox text as VRChat draws it: Bubble Lab's layers lie on top of each
// other, and what moves, moves.

import { useEffect, useState } from 'react';
import type { AppSettings } from '../shared/types';
import { FRAME_MOVE_MS } from '../shared/frames';
import { dressed } from '../shared/pages';
import { levelIn, type SteadyLevel } from '../shared/steadyLook';
import { labConfig, labMoves } from '../shared/bubbleLab';

/** Text that was dressed already. */
export function Layered(props: { text: string }) {
  return (
    <>
      {props.text.split('\n').map((row, i) => {
        const layers = row.split('\r');
        const words = layers.pop() ?? '';
        return (
          <span key={i} className="bt-row">
            <span className="bt-stack">
              {layers.map((l, n) => (
                <span key={n} className="bt-layer" aria-hidden="true">
                  {l}
                </span>
              ))}
              {words || '\u00a0'}
            </span>
          </span>
        );
      })}
    </>
  );
}

export function BubbleText(props: {
  text: string;
  settings: AppSettings;
  /** For the live text: the level main sends it with. */
  level?: SteadyLevel;
}) {
  const { text, settings } = props;
  const moves = labMoves(labConfig(settings.bubbleLook));
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!moves) return;
    const t = setInterval(() => setStep((n) => n + 1), FRAME_MOVE_MS);
    return () => clearInterval(t);
  }, [moves]);
  const from = levelIn(props.level, settings);
  return <Layered text={dressed(text, settings, moves ? step : 0, from).text} />;
}
