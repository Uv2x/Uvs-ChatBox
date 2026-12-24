// The Bubble Lab: dress up the chatbox. Your bubble stays in view while you
// pick outfits and frames from cards that show the real thing. The work is done
// in shared/bubbleLab.ts.

import { useMemo, useState } from 'react';
import { RotateCcw, Shuffle } from 'lucide-react';
import type { AppSettings } from '../shared/types';
import type { PillWay } from '../shared/chatboxText';
import {
  FRAMES,
  OWN_MAX,
  OWN_PLACES,
  ownEmoji,
  type FrameId,
  type OwnPlace,
} from '../shared/frames';
import { dressed } from '../shared/pages';
import {
  LAB_CHOICES,
  LAB_DEFAULT,
  LAB_OUTFITS,
  LAB_SAMPLE,
  dress,
  labConfig,
  labMoves,
  surprise,
  type BubbleLook,
  type LabChoice,
} from '../shared/bubbleLab';
import type { SteadyLevel } from '../shared/steadyLook';
import { BubbleText, Layered } from './bubbleText';
import { BubbleMap } from './chatboxMeter';
import { EmojiPicker } from './emojiPicker';
import { sendProblem } from './sendResult';
import { useKept } from './kept';
import { Check, FeatureHead } from './featureLayout';

const TABS = [
  { id: 'outfits', label: 'Outfits' },
  { id: 'frames', label: 'Frames' },
  { id: 'letters', label: 'Letters' },
  { id: 'shape', label: 'Shape' },
] as const;
type Tab = (typeof TABS)[number]['id'];

const FONTS = { plain: 'Normal', 'small-caps': 'sᴍᴀʟʟ ᴄᴀᴘs', fullwidth: 'Ｗｉｄｅ' };
const PILL_WAYS: Record<PillWay, string> = { a: '1', b: '2', c: '3' };

/** These stay as they are when another outfit is put on. */
const REMEMBERED: ReadonlyArray<keyof BubbleLook> = ['emoji', 'emojiPlace', 'full'];
const sameLook = (a: BubbleLook, b: BubbleLook): boolean =>
  (Object.keys(LAB_DEFAULT) as Array<keyof BubbleLook>).every(
    (k) => a[k] === b[k] || REMEMBERED.includes(k),
  );

/** A row of buttons, one of them on. The buttons can show what they do. */
export function Chips<T extends string>(props: {
  label: string;
  names: Partial<Record<T, string>>;
  value: T;
  onPick: (id: T) => void;
  show?: (id: T, name: string) => string;
}) {
  return (
    <div className="lab-pick" role="group" aria-label={props.label}>
      <span className="lab-pick-k">{props.label}</span>
      <div className="lab-chips">
        {(Object.entries(props.names) as Array<[T, string]>).map(([id, name]) => (
          <button
            key={id}
            className={`lab-chip ${props.value === id ? 'on' : ''}`}
            aria-pressed={props.value === id}
            onClick={() => props.onPick(id)}
          >
            {props.show ? <Layered text={props.show(id, name)} /> : name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A card with a small bubble that wears the look. */
function Card(props: {
  name: string;
  note?: string;
  title?: string;
  on: boolean;
  text: string;
  look: BubbleLook;
  settings: AppSettings;
  onPick: () => void;
}) {
  const { settings, look } = props;
  const worn = useMemo(
    () => ({
      ...settings,
      bubbleLook: look,
      chatboxFont: 'plain',
      pill: { enabled: false, way: 'a' as const },
    }),
    [settings, look],
  );
  return (
    <button
      className={`lab-card ${props.on ? 'on' : ''}`}
      aria-pressed={props.on}
      aria-label={props.name}
      title={props.title}
      onClick={props.onPick}
    >
      <span className="lab-card-bubble" aria-hidden="true">
        <BubbleText text={props.text} settings={worn} />
      </span>
      <span className="lab-card-name">
        {props.name}
        {props.note && <small>{props.note}</small>}
      </span>
    </button>
  );
}

const OUTFITS = LAB_OUTFITS.map((o) => ({ name: o.name, look: { ...LAB_DEFAULT, ...o.look } }));
const FRAME_IDS = (Object.keys(FRAMES) as FrameId[]).filter((id) => id !== 'own');
const PLACES = Object.keys(OWN_PLACES) as OwnPlace[];
const FRAME_LOOKS = FRAME_IDS.map((frame) => ({ ...LAB_DEFAULT, frame }));

/** Type or pick the emoji for a frame of your own. */
function OwnEmoji(props: {
  value: string;
  onChange: (emoji: string) => void;
  flash: (m: string) => void;
}) {
  const { value, onChange, flash } = props;
  // Empty while someone clears the box to type another one.
  const [empty, setEmpty] = useState(false);
  const use = (list: string[]) => {
    setEmpty(list.length === 0);
    if (list.length) onChange(list.join(''));
  };
  return (
    <div className="lab-own">
      <input
        type="text"
        className="lab-own-box"
        aria-label={`Your emoji, up to ${OWN_MAX}`}
        placeholder="Your emoji"
        value={empty ? '' : value}
        onChange={(e) => use(ownEmoji(e.target.value))}
        onBlur={() => setEmpty(false)}
      />
      <EmojiPicker
        onPick={(picked) => {
          const more = ownEmoji(picked);
          // The faces made of letters don't fit in a frame.
          if (more.length > 2) return flash('That one is too long for a frame');
          use([...(empty ? [] : ownEmoji(value)), ...more].slice(-OWN_MAX));
        }}
      />
      <span className="small muted">
        Up to {OWN_MAX}. In Windows, Win + . opens all emoji. Very new ones may not show in VRChat.
      </span>
    </div>
  );
}

export function BubbleLabPanel(props: {
  settings: AppSettings;
  /** What is in the chatbox now; empty when nothing is. */
  preview: string;
  previewLevel?: SteadyLevel;
  onPersist: (next: AppSettings) => void;
  flash: (m: string) => void;
}) {
  const { settings, onPersist, flash } = props;
  const [tab, setTab] = useKept<Tab>('bubble-lab-tab', 'outfits');
  const cfg = labConfig(settings.bubbleLook);
  const pill = settings.pill ?? { enabled: false, way: 'a' as const };
  const own = props.preview.trim() !== '';
  const text = own ? props.preview : LAB_SAMPLE;
  const level = own ? props.previewLevel : undefined;
  const myEmoji = { emoji: cfg.emoji, emojiPlace: cfg.emojiPlace };
  const wear = (look: BubbleLook) =>
    onPersist({ ...settings, bubbleLook: { ...look, ...myEmoji, full: cfg.full } });
  const normal =
    sameLook(cfg, LAB_DEFAULT) &&
    cfg.full === LAB_DEFAULT.full &&
    (settings.chatboxFont ?? 'plain') === 'plain' &&
    !settings.chatboxMarkdown &&
    !pill.enabled;
  /** Everything on this page, also what isn't part of an outfit. */
  const backToNormal = () => {
    onPersist({
      ...settings,
      bubbleLook: { ...LAB_DEFAULT, ...myEmoji },
      chatboxFont: 'plain',
      chatboxMarkdown: false,
      pill: { enabled: false, way: 'a' },
    });
    flash('Your chatbox is back to normal');
  };
  const save = (patch: Partial<BubbleLook>) =>
    onPersist({ ...settings, bubbleLook: { ...cfg, ...patch } });

  /** Buttons that show their own style when `drawn`. */
  const chips = (key: LabChoice, label: string, drawn = false) => (
    <Chips
      label={label}
      names={LAB_CHOICES[key] as Record<string, string>}
      value={cfg[key]}
      onPick={(id) => save({ [key]: id } as Partial<BubbleLook>)}
      show={
        drawn
          ? (id, name) =>
              dress(name, labConfig({ [key]: id } as Partial<BubbleLook>), { units: 400, lines: 1 })
                .text
          : undefined
      }
    />
  );

  const ownLooks = useMemo(
    () =>
      PLACES.map((emojiPlace) => ({
        ...LAB_DEFAULT,
        frame: 'own' as const,
        emoji: cfg.emoji,
        emojiPlace,
      })),
    [cfg.emoji],
  );

  /** What a frame costs with the text of now, without other styles. */
  const cost = (look: BubbleLook): string => {
    const d = dressed(text, { ...settings, bubbleLook: look });
    if (d.gone.includes('frame')) return 'no room now';
    const bare = dressed(text, { ...settings, bubbleLook: LAB_DEFAULT }).text.length;
    return `${Math.max(0, d.text.length - bare)}`;
  };

  const send = async (how: () => ReturnType<typeof window.chatbox.lookTest>) => {
    const r = await how().catch(() => null);
    flash(r ? sendProblem(r) || 'Sent. Look in VRChat.' : "Couldn't send it");
  };

  return (
    <div className="feat lab">
      <FeatureHead
        id="lab"
        title="Bubble Lab"
        desc="Give your chatbox an outfit, or mix your own. Everyone around you sees it."
      />
      <div className="lab-bench">
        <div className="lab-left">
          <div className="lab-stage">
            <svg className="lab-you" viewBox="0 0 150 70" aria-hidden="true">
              <circle cx="75" cy="24" r="18" />
              <path d="M18 70 C 22 50, 46 44, 75 44 C 104 44, 128 50, 132 70 Z" />
            </svg>
            <div className="preview-bubble">
              <BubbleText text={text} settings={settings} level={level} />
            </div>
          </div>
          <div className="lab-actions">
            <button className="btn ghost" onClick={() => wear(surprise())}>
              <Shuffle size={14} aria-hidden /> Surprise me
            </button>
            <button className="btn ghost" onClick={() => void send(window.chatbox.lookTest)}>
              Try it in VRChat
            </button>
            <button
              className="btn ghost lab-reset"
              disabled={normal}
              title="Turns off everything on this page: outfit, frame, letters, shape and pill"
              onClick={backToNormal}
            >
              <RotateCcw size={14} aria-hidden /> Back to normal
            </button>
          </div>
          <BubbleMap text={text} settings={settings} level={level} />
          <p className="small muted">
            {own ? 'This is your chatbox right now.' : 'An example, until live updates are on.'}{' '}
            {labMoves(cfg) && 'It moves every 2 seconds while live updates are on.'}
          </p>
        </div>

        <div className="lab-right">
          <div className="seg lab-tabs" role="group" aria-label="Bubble Lab">
            {TABS.map((t) => (
              <button
                key={t.id}
                className={`seg-btn ${tab === t.id ? 'on' : ''}`}
                aria-pressed={tab === t.id}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'outfits' && (
            <div className="lab-cards">
              {OUTFITS.map(({ name, look }) => (
                <Card
                  key={name}
                  name={name}
                  note={labMoves(look) ? 'moves' : undefined}
                  on={sameLook(cfg, look)}
                  text={'good vibes\nall night'}
                  look={look}
                  settings={settings}
                  onPick={() => wear(look)}
                />
              ))}
            </div>
          )}

          {tab === 'frames' && (
            <>
              <p className="small muted">
                A frame goes around the outfit you have on. The number is what it takes from your
                144 characters.
              </p>
              <h4 className="lab-h">Made of your emoji</h4>
              <OwnEmoji
                value={cfg.emoji}
                onChange={(emoji) => save({ emoji, frame: 'own' })}
                flash={flash}
              />
              <div className="lab-cards">
                {ownLooks.map((look) => (
                  <Card
                    key={look.emojiPlace}
                    name={OWN_PLACES[look.emojiPlace]}
                    note={`${cost(look)}${labMoves(look) ? ' · moves' : ''}`}
                    on={cfg.frame === 'own' && cfg.emojiPlace === look.emojiPlace}
                    text="good vibes"
                    look={look}
                    settings={settings}
                    onPick={() => save({ frame: 'own', emojiPlace: look.emojiPlace })}
                  />
                ))}
              </div>
              <h4 className="lab-h">Ready-made</h4>
              <div className="lab-cards">
                {FRAME_LOOKS.map((look) => (
                  <Card
                    key={look.frame}
                    name={FRAMES[look.frame].label}
                    note={
                      look.frame === 'none'
                        ? undefined
                        : `${cost(look)}${labMoves(look) ? ' · moves' : ''}`
                    }
                    on={cfg.frame === look.frame}
                    text="good vibes"
                    look={look}
                    settings={settings}
                    onPick={() => save({ frame: look.frame })}
                  />
                ))}
              </div>
            </>
          )}

          {tab === 'letters' && (
            <div className="lab-picks">
              <Chips
                label="Font"
                names={FONTS as Record<string, string>}
                value={settings.chatboxFont ?? 'plain'}
                onPick={(chatboxFont) => onPersist({ ...settings, chatboxFont })}
              />
              {chips('caps', 'Tone of voice')}
              {settings.chatboxFont === 'small-caps' && ['typed', 'lower'].includes(cfg.caps) && (
                <p className="small muted">
                  Small caps makes every letter a small capital. For big ones, pick “
                  {LAB_CHOICES.caps.upper}” or “{LAB_CHOICES.caps.title}”.
                </p>
              )}
              {chips('spacing', 'Letters stand', true)}
              {chips('covers', 'Weight, glitch and lines go on')}
              {cfg.covers !== 'all' && (
                <p className="small muted">
                  The other lines stay plain. Pick “{LAB_CHOICES.covers.all}” to style them too.
                </p>
              )}
              {chips('bold', 'Weight', true)}
              {chips('glitch', 'Glitch')}
              {chips('underline', 'Line under', true)}
              {chips('strike', 'Line through', true)}
              {chips('overline', 'Line over', true)}
              <Check
                checked={!!settings.chatboxMarkdown}
                onChange={(chatboxMarkdown) => onPersist({ ...settings, chatboxMarkdown })}
                label="Style words while you type"
                hint="Type *bold*, _italic_ or ~strike~ around a word."
              />
            </div>
          )}

          {tab === 'shape' && (
            <div className="lab-picks">
              {chips('align', 'Text sits')}
              {chips('firstLine', 'The top line sits')}
              {cfg.align === 'spread' && (
                <Check
                  checked={cfg.pair}
                  onChange={(pair) => save({ pair })}
                  label="Short lines share a row"
                  hint="Saves room. A line with “ | ” in it always goes to both sides."
                />
              )}
              {chips('space', 'Room inside the bubble')}
              {chips('divider', 'Cut line')}
              {cfg.divider !== 'off' && chips('dividerLine', 'Cut it with')}
              {chips('full', 'When the bubble gets full')}
              <Check
                checked={pill.enabled}
                onChange={(enabled) => onPersist({ ...settings, pill: { ...pill, enabled } })}
                label="Pill chatbox"
                hint="A slimmer bubble in VRChat: almost half as tall with one line of text, about one line shorter with more. Uses 3 characters and 1 line."
              />
              {pill.enabled && (
                <>
                  <Chips
                    label="Pill trick"
                    names={PILL_WAYS}
                    value={pill.way}
                    onPick={(way) => onPersist({ ...settings, pill: { ...pill, way } })}
                  />
                  <p className="small muted">
                    A VRChat update could stop it. If you see the normal bubble, try another number.
                  </p>
                  <div className="row">
                    <button
                      className="btn ghost"
                      onClick={() => void send(window.chatbox.pillTest)}
                    >
                      Try the pill in VRChat
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          <p className="small muted">
            {cfg.full === 'look'
              ? 'When the bubble gets full, long lyrics and song names get shorter, and a long message comes in pages. What you type is never cut.'
              : 'When the bubble gets full, the look gets simpler and every word stays.'}{' '}
            Heavy letters, glitch and lines then cover the start of each line. VRChat takes 144
            characters, so a very full bubble can have no room for them.
          </p>
        </div>
      </div>
    </div>
  );
}
