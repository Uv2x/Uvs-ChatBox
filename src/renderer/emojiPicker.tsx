import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Smile, X } from 'lucide-react';

/** A compact emoji + kaomoji picker that drops into a parent textarea via
 *  the onPick callback; the parent inserts it at the cursor. The window opens
 *  next to its button, above it when there is room. */
const CATEGORIES: { name: string; items: string[] }[] = [
  {
    name: 'Smileys',
    items: [
      '😀',
      '😁',
      '😂',
      '🤣',
      '😃',
      '😄',
      '😅',
      '😆',
      '😉',
      '😊',
      '🙂',
      '🙃',
      '😋',
      '😌',
      '😍',
      '🥰',
      '😘',
      '😗',
      '😙',
      '😚',
      '🤪',
      '😜',
      '😝',
      '😛',
      '🤑',
      '🤗',
      '🤩',
      '🤔',
      '🤨',
      '😐',
      '😑',
      '😶',
      '🙄',
      '😏',
      '😣',
      '😥',
      '😮',
      '🤐',
      '😯',
      '😪',
      '😫',
      '😴',
      '😌',
      '😛',
      '🤤',
      '😝',
      '🤓',
      '😎',
      '🥸',
      '🤩',
      '🥳',
    ],
  },
  {
    name: 'Hearts',
    items: [
      '❤️',
      '🩷',
      '🧡',
      '💛',
      '💚',
      '💙',
      '🩵',
      '💜',
      '🤎',
      '🖤',
      '🩶',
      '🤍',
      '❤️‍🔥',
      '❤️‍🩹',
      '💔',
      '❣️',
      '💕',
      '💞',
      '💓',
      '💗',
      '💖',
      '💘',
      '💝',
      '💟',
      '♥️',
      '🫀',
      '💌',
      '🫶',
      '🫶🏻',
      '🫶🏼',
      '🫶🏽',
      '🫶🏾',
      '🫶🏿',
      '💗💗',
      '💕💕',
      '♡',
      '♥',
      '❥',
      '❦',
      '❧',
      '💜💙',
      '🖤🤍',
    ],
  },
  {
    name: 'Kisses',
    items: [
      '😗',
      '😙',
      '😚',
      '😘',
      '🥰',
      '😍',
      '🤩',
      '😻',
      '😽',
      '💋',
      '👄',
      '🫦',
      '💏',
      '💑',
      '🧑‍❤️‍💋‍🧑',
      '👩‍❤️‍💋‍👨',
      '👨‍❤️‍💋‍👨',
      '👩‍❤️‍💋‍👩',
      '😘❤️',
      '😗💕',
      '💋❤️',
      '😚💗',
      '🥰💖',
      '😍💘',
      '💏💞',
      '(っ˘з(˘⌣˘ )',
      '( ˘ ³˘)♥',
      '(づ￣ ³￣)づ',
      '(๑˘ ³˘)♡',
      '(*^3^)/~☆',
      '(-‿◦)',
    ],
  },
  {
    name: 'Hands',
    items: [
      '👋',
      '🤚',
      '🖐️',
      '✋',
      '🖖',
      '👌',
      '🤌',
      '🤏',
      '✌️',
      '🤞',
      '🤟',
      '🤘',
      '🤙',
      '👈',
      '👉',
      '👆',
      '🖕',
      '👇',
      '☝️',
      '👍',
      '👎',
      '✊',
      '👊',
      '🤛',
      '🤜',
      '👏',
      '🙌',
      '👐',
      '🤲',
      '🙏',
      '✍️',
      '💅',
      '🤳',
      '💪',
    ],
  },
  {
    name: 'VRChat',
    items: [
      '🥽',
      '🎮',
      '🕹️',
      '🤖',
      '✨',
      '🌟',
      '⭐',
      '💫',
      '🔥',
      '💥',
      '🎵',
      '🎶',
      '🎤',
      '🎧',
      '🎬',
      '🎨',
      '🎭',
      '🎲',
      '🌈',
      '🦄',
      '🦋',
      '🪐',
      '🌙',
      '☄️',
      '🛸',
      '👾',
      '🎉',
      '🎊',
      '🎇',
      '🎆',
      '💎',
      '💯',
      '🆗',
      '🆒',
      '🆕',
      '🆙',
    ],
  },
  {
    name: 'Animals',
    items: [
      '🐶',
      '🐱',
      '🐭',
      '🐹',
      '🐰',
      '🦊',
      '🐻',
      '🐼',
      '🐨',
      '🐯',
      '🦁',
      '🐮',
      '🐷',
      '🐸',
      '🐵',
      '🐔',
      '🐧',
      '🐦',
      '🐤',
      '🦆',
      '🦅',
      '🦉',
      '🐺',
      '🐗',
      '🐴',
      '🦄',
      '🐝',
      '🐛',
      '🦋',
      '🐌',
      '🐞',
      '🪲',
      '🐢',
      '🐍',
      '🦎',
      '🐙',
      '🦑',
      '🦞',
      '🦀',
      '🐠',
      '🐟',
      '🐡',
      '🐬',
      '🐳',
      '🐋',
      '🦈',
      '🐊',
    ],
  },
  {
    name: 'Food',
    items: [
      '🍎',
      '🍐',
      '🍊',
      '🍋',
      '🍌',
      '🍉',
      '🍇',
      '🍓',
      '🫐',
      '🍈',
      '🍒',
      '🍑',
      '🥭',
      '🍍',
      '🥥',
      '🥝',
      '🍅',
      '🍆',
      '🥑',
      '🥦',
      '🥬',
      '🥒',
      '🌶️',
      '🫑',
      '🌽',
      '🥕',
      '🫒',
      '🧄',
      '🧅',
      '🥔',
      '🍠',
      '🥐',
      '🥯',
      '🍞',
      '🥖',
      '🧀',
      '🥚',
      '🍳',
      '🧈',
      '🥞',
      '🧇',
      '🥓',
      '🥩',
      '🍗',
      '🍖',
      '🌭',
      '🍔',
      '🍟',
      '🍕',
      '🥪',
      '🌮',
      '🌯',
      '🫔',
      '🥗',
      '🍝',
      '🍜',
      '🍲',
      '🍛',
      '🍣',
      '🍱',
      '🥟',
      '🍤',
      '🍙',
      '🍚',
      '🍘',
      '🍥',
      '🥮',
      '🥠',
      '🍢',
      '🍡',
      '🍧',
      '🍨',
      '🍦',
      '🥧',
      '🧁',
      '🍰',
      '🎂',
      '🍮',
      '🍭',
      '🍬',
      '🍫',
      '🍿',
      '🍩',
      '🍪',
      '🌰',
      '🥜',
      '🍯',
      '🥛',
      '🍼',
      '☕',
      '🫖',
      '🍵',
      '🧃',
      '🥤',
      '🧋',
      '🍶',
      '🍺',
      '🍻',
      '🥂',
      '🍷',
      '🥃',
      '🍸',
      '🍹',
      '🍾',
    ],
  },
  {
    name: 'Kaomoji',
    items: [
      '(◕‿◕)',
      '(´｡• ω •｡`)',
      '(=^･ω･^=)',
      '(｡♥‿♥｡)',
      '(≧▽≦)',
      '(✿◡‿◡)',
      '(◠‿◠)',
      '(￣▽￣)',
      '(；￣Д￣)',
      '(╥﹏╥)',
      '(っ˘̩╭╮˘̩)っ',
      '(´ ▽`).。o♡',
      '(*≧ω≦)',
      '( ˘ ³˘)',
      '(ʘᴗʘ✿)',
      '( ⸝⸝ᵕᴗᵕ⸝⸝ )',
      '(´｡• ᵕ •｡`)',
      '(◕ᴗ◕✿)',
      '(´｡•́‿•̀｡`)',
      '♡(ᐢ ᴥ ᐢ)',
      '(ᐢ. ̫ .ᐢ)',
      '(ᵕᴗᵕ)',
      '(˃ᴗ˂)',
      '＼(^o^)／',
      '(>‿<)',
      '(✯ᴗ✯)',
      '( ˘ω˘ )',
      '( ´ ▽ ` )ﾉ',
      '( ͡° ͜ʖ ͡°)',
      '¯\\_(ツ)_/¯',
      '(¬‿¬)',
      '(◔_◔)',
      '(✪‿✪)',
      'ʕ•ᴥ•ʔ',
      '(=｀ω´=)',
      '(˵ ͡° ͜ʖ ͡°˵)',
      '(◞‸◟)',
      '(づ｡◕‿‿◕｡)づ',
      '(╯°□°)╯︵ ┻━┻',
      '┬─┬ノ( º _ ºノ)',
      '(◣_◢)',
      '(>_<)',
      '(T_T)',
      '(；﹏；)',
      '(╬ ಠ益ಠ)',
    ],
  },
];

const GAP = 8;
const WIDTH = 360;
const HEIGHT = 440;

/** Beside the button, and always inside the window. */
function placeBy(button: DOMRect): CSSProperties {
  const left = Math.max(GAP, Math.min(button.left, window.innerWidth - WIDTH - GAP));
  const above = button.top - 2 * GAP;
  const below = window.innerHeight - button.bottom - 2 * GAP;
  return above >= below
    ? { left, bottom: window.innerHeight - button.top + GAP, maxHeight: Math.min(HEIGHT, above) }
    : { left, top: button.bottom + GAP, maxHeight: Math.min(HEIGHT, below) };
}

export function EmojiPicker(props: { onPick: (s: string) => void }) {
  const [cat, setCat] = useState(0);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const update = () =>
      button.current && setPlace(placeBy(button.current.getBoundingClientRect()));
    update();
    window.addEventListener('resize', update);
    document.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      document.removeEventListener('scroll', update, true);
    };
  }, [open]);

  // Escape or a click elsewhere closes it.
  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!pop.current?.contains(at) && !button.current?.contains(at)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  return (
    <div className="emoji-picker-wrap">
      <button
        ref={button}
        type="button"
        className="btn ghost tiny"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Insert emoji / kaomoji"
        title="Insert emoji / kaomoji"
      >
        {open ? <X size={15} aria-hidden /> : <Smile size={16} strokeWidth={1.5} aria-hidden />}
      </button>
      {open &&
        // In <body>: a glass panel would otherwise be the frame it is placed in.
        createPortal(
          <div
            ref={pop}
            className="emoji-pop"
            style={place}
            role="dialog"
            aria-label="Emoji and kaomoji"
          >
            <div className="emoji-tabs">
              {CATEGORIES.map((c, i) => (
                <button
                  key={c.name}
                  type="button"
                  className={`emoji-tab ${i === cat ? 'on' : ''}`}
                  aria-pressed={i === cat}
                  onClick={() => setCat(i)}
                >
                  {c.name}
                </button>
              ))}
            </div>
            <div className="emoji-grid">
              {CATEGORIES[cat]?.items.map((e, i) => (
                <button
                  key={i}
                  type="button"
                  className="emoji-btn"
                  onClick={() => props.onPick(e)}
                  title={e}
                >
                  {e}
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
