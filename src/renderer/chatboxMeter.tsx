// How much room the chatbox has left. VRChat takes 144 characters and 9 lines;
// what doesn't fit is simply missing in the game. One line under the preview,
// and BubbleMap: the bubble seen from far away, with its empty rows.

import type { AppSettings } from '../shared/types';
import { fullness, type Fullness } from '../shared/pages';
import { levelIn, type SteadyLevel } from '../shared/steadyLook';
import { ROW_EMS } from '../shared/textWidth';
import { useKept } from './kept';

interface Props {
  text: string;
  settings: AppSettings;
  /** For the live text: the level main sends it with. */
  level?: SteadyLevel;
}

type State = '' | 'near' | 'over';

const usedPart = (f: Fullness): number => Math.max(f.units / f.maxUnits, f.lines / f.maxLines);

function stateOf(f: Fullness): State {
  if (f.lost > 0) return 'over';
  return usedPart(f) >= 0.85 ? 'near' : '';
}

const lostText = (f: Fullness): string =>
  `Too full: ${f.lost === 1 ? 'the last line is' : `the last ${f.lost} lines are`} cut off`;

const left = (n: number, one: string, more = `${one}s`): string => {
  const free = Math.max(0, n);
  return `${free} ${free === 1 ? one : more}`;
};

export function ChatboxMeter(props: Props) {
  const [open, setOpen] = useKept('bubble-map-open', false);
  if (!props.text.trim()) return null;
  const f = fullness(props.text, props.settings, levelIn(props.level, props.settings));
  const state = stateOf(f);
  return (
    <>
      <div className={`cb-meter ${state}`}>
        <span className={`cb-meter-bar ${state}`} aria-hidden="true">
          <span style={{ width: `${Math.round(Math.min(1, usedPart(f)) * 100)}%` }} />
        </span>
        <span className="cb-meter-text">
          Room for {left(f.maxUnits - f.units, 'character')} and{' '}
          {left(f.maxLines - f.lines, 'line')}
        </span>
        <button className="cb-meter-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide map' : 'Bubble map'}
        </button>
        {f.lost > 0 && <span className="cb-meter-lost">⚠ {lostText(f)}</span>}
      </div>
      {open && <BubbleMap {...props} />}
    </>
  );
}

export function BubbleMap(props: Props) {
  const f = fullness(props.text, props.settings, levelIn(props.level, props.settings));
  const state = stateOf(f);
  const rows = f.rows.slice(0, 12);
  const free = Math.max(0, f.maxLines - f.rows.length);
  const less = f.leftOut.filter((name) => !f.gone.includes(name));
  return (
    <div className={`bmap ${state}`}>
      <ol className="bmap-rows" aria-label="Your lines, top to bottom">
        {rows.map((r, i) => (
          <li
            key={i}
            className={i >= f.maxLines ? 'out' : ''}
            title={r.text.trim()}
            style={{ width: `${Math.max(4, Math.min(100, (r.ems / ROW_EMS) * 100))}%` }}
          >
            <span className="bmap-sr">{r.text}</span>
          </li>
        ))}
        {Array.from({ length: free }, (_, i) => (
          <li key={`free-${i}`} className="free" aria-hidden="true" />
        ))}
      </ol>
      <div className="bmap-side">
        <strong className="bmap-big">{Math.max(0, f.maxUnits - f.units)}</strong>
        <span className="bmap-unit">characters left</span>
        <p className="bmap-say">
          {state === 'over'
            ? `${lostText(f)}.`
            : state === 'near'
              ? 'Nearly full, but all your words fit.'
              : `All your words fit, with ${left(f.maxLines - f.lines, 'free line')}.`}
        </p>
        {f.gone.length > 0 && <p className="bmap-say">No room left for: {f.gone.join(', ')}.</p>}
        {less.length > 0 && (
          <p className="bmap-say">
            Smaller, or only at the start of each line, to make room: {less.join(', ')}.
          </p>
        )}
      </div>
    </div>
  );
}
