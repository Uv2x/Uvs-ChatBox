// The frames of Bubble Lab: a row above and below the text, or something at
// both sides of each row. `n` is how wide the text is, in full-width
// characters; `step` counts up with every send, for the ones that move.

import { characters } from './textWidth';

export interface Frame {
  label: string;
  moves?: boolean;
  top?: (n: number, step: number) => string;
  bottom?: (n: number, step: number) => string;
  side?: (step: number) => string;
  /** The right side, when it isn't the same as the left. */
  right?: (step: number) => string;
}

/** A line between two ends, `n` wide with the ends. */
const between = (a: string, line: string, b: string) => (n: number) =>
  a + line.repeat(Math.max(1, n - 2)) + b;

/** The same with a space next to the ends. */
const airy = (a: string, line: string, b: string) => (n: number) =>
  `${a} ${line.repeat(Math.max(1, n - 3))} ${b}`;

/** A line with one symbol on it, that walks along with `step`. */
const walk = (line: string, ch: string, n: number, step: number): string => {
  const w = Math.max(3, n);
  const at = ((step % w) + w) % w;
  return line.repeat(at) + ch + line.repeat(w - 1 - at);
};

const BARS = '▁▃▅▇▅▂▄▆▃';
const bars = (n: number, from: number): string =>
  Array.from({ length: Math.max(3, n) }, (_, i) => BARS[(i * 2 + from) % BARS.length]).join('');

const alternate =
  (a: string, b: string) =>
  (step: number): string =>
    step % 2 === 0 ? a : b;

const beat = (n: number, step: number): string =>
  (step % 2 ? airy('♥', '━', '♥') : airy('♡', '─', '♡'))(n);

const FRAME_LIST = {
  none: { label: 'No frame' },
  above: { label: 'Roof', top: (n) => '─'.repeat(n) },
  lines: { label: 'Sandwich', top: (n) => '─'.repeat(n), bottom: (n) => '─'.repeat(n) },
  round: { label: 'Cozy box', top: between('╭', '─', '╮'), bottom: between('╰', '─', '╯') },
  double: { label: 'Arcade', top: between('╔', '═', '╗'), bottom: between('╚', '═', '╝') },
  stars: { label: 'Stargazer', top: airy('★', '─', '☆'), bottom: airy('☆', '─', '★') },
  hearts: { label: 'Crush', top: airy('♡', '─', '♥'), bottom: airy('♥', '─', '♡') },
  music: { label: 'Mixtape', top: airy('♪', '─', '♫'), bottom: airy('♫', '─', '♪') },
  night: { label: '3 AM', top: airy('🌙', '┅', '⭐'), bottom: airy('⭐', '┅', '🌙') },
  paws: { label: 'Paw prints', top: () => '🐾', bottom: () => '🐾', side: () => '🐾' },
  fire: { label: 'Campfire', top: () => '🔥', bottom: () => '🔥', side: () => '🔥' },
  bubbles: {
    label: 'Bubble bath',
    top: (n) => '○ 。'.repeat(Math.max(1, Math.round(n / 3.3))).trim(),
    bottom: (n) => '。○ '.repeat(Math.max(1, Math.round(n / 3.3))).trim(),
  },
  shooting: {
    label: 'Make a wish',
    moves: true,
    top: (n, step) => walk('─', '★', n, step),
    bottom: (n, step) => walk('─', '★', n, n - 1 - step),
  },
  blink: {
    label: 'Fairy lights',
    moves: true,
    top: (_n, step) => alternate('✦', '✧')(step),
    bottom: (_n, step) => alternate('✧', '✦')(step),
    side: alternate('✧', '✦'),
  },
  heartbeat: {
    label: 'Flutter',
    moves: true,
    top: beat,
    bottom: beat,
  },
  equalizer: {
    label: 'Front row',
    moves: true,
    bottom: (n, step) => bars(n, step * 4),
  },
  catwalk: {
    label: 'Cat walk',
    moves: true,
    top: (n, step) => walk('─', '🐈', n, -1 - step),
    bottom: (n) => '─'.repeat(n),
  },
  loading: {
    label: 'Now loading',
    moves: true,
    bottom: (n, step) => {
      const w = Math.max(3, Math.min(12, n));
      const full = (step % w) + 1;
      return '█'.repeat(full) + '░'.repeat(w - full);
    },
  },
  // Made by ownFrame().
  own: { label: 'Your emoji' },
} satisfies Record<string, Frame>;

export type FrameId = keyof typeof FRAME_LIST;
export const FRAMES: Record<FrameId, Frame> = FRAME_LIST;

// ---- a frame of your own emoji -----------------------------------------------

export const OWN_MAX = 4;
export const OWN_PLACES = {
  corners: 'In the corners',
  sides: 'Left & right',
  around: 'All around',
  rows: 'Full rows',
  walk: 'On a walk',
} as const;
export type OwnPlace = keyof typeof OWN_PLACES;

/** The emoji in what someone typed, without spaces and invisible characters.
 *  Letters with a pile of accents are left out: they draw over other people's
 *  screens. */
export function ownEmoji(typed: string): string[] {
  return characters(
    typed.replace(/[\p{Cc}\p{Z}\u3164\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu, ''),
  )
    .filter(
      (ch) =>
        ch.length <= 16 &&
        !/^[\p{M}\p{Cf}]/u.test(ch) &&
        (ch.match(/\p{M}/gu) ?? []).filter((m) => m !== '\ufe0f').length <= 2,
    )
    .slice(0, OWN_MAX);
}

export function ownFrame(emoji: string, place: OwnPlace): Frame {
  const list = ownEmoji(emoji);
  const label = FRAME_LIST.own.label;
  const first = list[0];
  if (first === undefined) return { label };
  const last = list[list.length - 1] ?? first;
  const at = (i: number): string => list[i % list.length] ?? first;
  switch (place) {
    case 'sides':
      return { label, side: () => first, right: () => last };
    case 'around':
      return {
        label,
        top: () => list.join(''),
        bottom: () => [...list].reverse().join(''),
        side: () => first,
        right: () => last,
      };
    case 'rows': {
      // About as wide as the text, but some emoji take up to 16 characters.
      const row = (n: number, from: number): string => {
        let out = at(from);
        for (let i = 1; i < Math.round(n / 1.15) && out.length + at(from + i).length <= 30; i++) {
          out += at(from + i);
        }
        return out;
      };
      return { label, top: (n) => row(n, 0), bottom: (n) => row(n, 1) };
    }
    case 'walk':
      return {
        label,
        moves: true,
        top: (n, step) => walk('─', first, n, step),
        bottom: (n, step) => walk('─', last, n, n - 1 - step),
      };
    default: {
      // Two emoji: crosswise. Three or four: each its own corner.
      const [c, d] = list.length === 2 ? [last, first] : [at(2), at(3)];
      return { label, top: airy(first, '─', at(1)), bottom: airy(c, '─', d) };
    }
  }
}

/** How often a moving frame moves. VRChat takes 5 messages in 5 seconds, and
 *  the rest of the app needs some of those. */
export const FRAME_MOVE_MS = 2000;
