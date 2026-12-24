// Bubble Lab: dresses up the chatbox text.
//
// VRChat's chatbox has no bold or underline. But a carriage return makes its
// text engine go back to the start of the same row, so what comes next is drawn
// on top. The same words again look bold; a row of line characters under them
// is an underline. The text itself always comes last: the engine centres a row
// by the last thing drawn.
//
// All of it costs characters. The words come first: what doesn't fit in
// VRChat's limits is left out, one style after the other. steadyLook.ts keeps
// that the same from one live update to the next.

import { FRAMES, OWN_PLACES, ownEmoji, ownFrame, type Frame, type FrameId } from './frames';
import { FILLER, FILLER_EMS, HAIR, ROW_EMS, THIN, THIN_EMS, characters, ems } from './textWidth';

const ALIGN = { center: 'Middle', left: 'Left', right: 'Right', spread: 'Both sides' } as const;
const FIRST = { same: 'Like the rest', center: 'Middle', left: 'Left', right: 'Right' } as const;
const SPACE = { none: 'Snug', some: 'Comfy', more: 'Roomy' } as const;
const DIVIDER = { off: 'No', first: 'Under the top line', all: 'Between every line' } as const;
const DIVIDER_LINE = {
  thin: 'Pencil',
  thick: 'Marker',
  double: 'Rails',
  dashed: 'Stitches',
  wavy: 'Waves',
} as const;
const COVERS = {
  all: 'Every line',
  first: 'Just the top one',
  rest: 'All but the top one',
} as const;
const BOLD = { off: 'Normal', bold: 'Heavy', extra: 'Heavier', wide: 'Soft focus' } as const;
const UNDER = { off: 'No', thin: 'Pencil', thick: 'Marker', wavy: 'Waves' } as const;
const OVER = { off: 'No', thin: 'Pencil', thick: 'Marker', wavy: 'Waves' } as const;
const STRIKE = {
  off: 'No',
  thin: 'Pencil',
  thick: 'Marker',
  dashed: 'Stitches',
  wavy: 'Waves',
} as const;
const GLITCH = {
  off: 'No',
  light: 'Static',
  medium: 'Double vision',
  strong: 'Seeing triple',
  broken: 'Scrambled',
  flicker: 'Bad signal',
} as const;
const SPACING = { normal: 'Close', wide: 'Apart', wider: 'Far apart' } as const;
const FULL = { look: 'Keep the look', words: 'Keep every word' } as const;
const CAPS = {
  typed: 'As typed',
  upper: 'SHOUT',
  lower: 'whisper',
  title: 'Movie Title',
} as const;

/** The choices on the page, with their names. */
export const LAB_CHOICES = {
  align: ALIGN,
  firstLine: FIRST,
  space: SPACE,
  divider: DIVIDER,
  dividerLine: DIVIDER_LINE,
  // Called `apply` in 1.1.18. Some outfits set that to the top line without
  // saying so, so what was saved then is not used any more.
  covers: COVERS,
  bold: BOLD,
  underline: UNDER,
  overline: OVER,
  strike: STRIKE,
  glitch: GLITCH,
  spacing: SPACING,
  caps: CAPS,
  full: FULL,
  emojiPlace: OWN_PLACES,
} as const;

type Choices = typeof LAB_CHOICES;
export type LabChoice = keyof Choices;
export type BubbleLook = { [K in LabChoice]: keyof Choices[K] } & {
  /** With Spread: put two short lines on one row. */
  pair: boolean;
  frame: FrameId;
  /** For the frame of your own emoji. */
  emoji: string;
};

export const LAB_DEFAULT: BubbleLook = {
  align: 'center',
  firstLine: 'same',
  space: 'none',
  divider: 'off',
  dividerLine: 'thin',
  covers: 'all',
  bold: 'off',
  underline: 'off',
  overline: 'off',
  strike: 'off',
  glitch: 'off',
  spacing: 'normal',
  caps: 'typed',
  full: 'look',
  pair: true,
  frame: 'none',
  emoji: '🫧',
  emojiPlace: 'corners',
};

/** Saved settings can be old, or from a backup someone edited. */
export function labConfig(saved: Partial<BubbleLook> | undefined): BubbleLook {
  const s = (saved ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...LAB_DEFAULT };
  for (const [key, names] of Object.entries(LAB_CHOICES)) {
    if (typeof s[key] === 'string' && Object.keys(names).includes(s[key])) out[key] = s[key];
  }
  if (typeof s.pair === 'boolean') out.pair = s.pair;
  // It was only on or off at first.
  if (s.glitch === true) out.glitch = 'medium';
  if (typeof s.frame === 'string' && Object.keys(FRAMES).includes(s.frame)) out.frame = s.frame;
  if (typeof s.emoji === 'string') out.emoji = ownEmoji(s.emoji).join('') || LAB_DEFAULT.emoji;
  return out as BubbleLook;
}

/** The chosen frame, also when it is made of your own emoji. */
const frameOf = (s: BubbleLook): Frame =>
  s.frame === 'own' ? ownFrame(s.emoji, s.emojiPlace) : FRAMES[s.frame];

/** What the page and its test message show while nothing is live. */
export const LAB_SAMPLE = '🌙 Night owl mode\n🎧 Same song on repeat\nCPU 18% | GPU 41%';

/** Ready-made outfits. One keeps nothing of the one before. */
export const LAB_OUTFITS: ReadonlyArray<{ name: string; look: Partial<BubbleLook> }> = [
  { name: 'Bare', look: {} },
  {
    name: 'Marquee',
    look: { bold: 'extra', divider: 'first', dividerLine: 'double' },
  },
  { name: 'Front row', look: { frame: 'equalizer', bold: 'bold' } },
  { name: 'Megaphone', look: { caps: 'upper', bold: 'extra', overline: 'thick' } },
  { name: 'Daydream', look: { caps: 'lower', spacing: 'wide', frame: 'bubbles' } },
  { name: 'Game over', look: { caps: 'upper', frame: 'double', glitch: 'light' } },
  { name: 'Notebook', look: { align: 'left', underline: 'thin' } },
  { name: 'Take it back', look: { strike: 'thick' } },
  { name: 'Seasick', look: { underline: 'wavy', overline: 'wavy' } },
  { name: 'Bad signal', look: { glitch: 'flicker' } },
  { name: 'Cockpit', look: { align: 'spread', divider: 'first', dividerLine: 'dashed' } },
  { name: '3 AM', look: { frame: 'night', caps: 'lower' } },
  { name: 'Cat café', look: { frame: 'catwalk', caps: 'title' } },
  { name: 'Hold on', look: { frame: 'loading', bold: 'bold' } },
];

/** A random outfit. Never the heavy glitches: you still want to be read. */
export function surprise(random: () => number = Math.random): BubbleLook {
  const pick = <T>(list: readonly T[], or: T): T => list[Math.floor(random() * list.length)] ?? or;
  const frames = (Object.keys(FRAMES) as FrameId[]).filter((f) => f !== 'none' && f !== 'own');
  const lines = Object.keys(DIVIDER_LINE) as BubbleLook['dividerLine'][];
  return {
    ...LAB_DEFAULT,
    frame: pick(frames, 'round'),
    bold: pick(['off', 'bold', 'extra'], 'off'),
    caps: pick(['typed', 'typed', 'upper', 'lower', 'title'], 'typed'),
    underline: pick(['off', 'off', 'thin', 'wavy'], 'off'),
    glitch: pick(['off', 'off', 'off', 'light'], 'off'),
    divider: pick(['off', 'off', 'first'], 'off'),
    dividerLine: pick(lines, 'thin'),
    align: pick(['center', 'center', 'left', 'spread'], 'center'),
  };
}

// ---- letters -----------------------------------------------------------------

/** Capitals as chosen. The length stays the same (ß has no capital here). */
export function applyCaps(text: string, caps: BubbleLook['caps']): string {
  if (caps === 'typed') return text;
  let start = true;
  let out = '';
  for (const ch of text) {
    const up = caps === 'upper' || (caps === 'title' && start);
    const next = up ? ch.toUpperCase() : caps === 'title' ? ch : ch.toLowerCase();
    out += next.length === ch.length ? next : ch;
    start = !/[\p{L}\p{N}\p{M}'’]/u.test(ch);
  }
  return out;
}

/** The space, and the wide one of the wide letters. Splits into words with the
 *  spaces in between. */
const SPACES = /([ \u3000])/;

function spaceOut(line: string, spacing: BubbleLook['spacing']): string {
  if (spacing === 'normal') return line;
  const gap = spacing === 'wide' ? THIN : ' ';
  return line
    .split(SPACES)
    .map((t, i) => {
      if (i % 2 === 0) return characters(t).join(gap);
      return spacing === 'wide' ? t + THIN : t + THIN + t;
    })
    .join('');
}

/** Break a line where VRChat would, so each row can be styled by itself. */
function rowsOf(line: string, max: number, spacing: BubbleLook['spacing']): string[] {
  const rows: string[] = [];
  let row = '';
  const wide = (t: string) => ems(spaceOut(t, spacing)) > max;
  const parts = line.split(SPACES);
  for (let i = 0; i < parts.length; i += 2) {
    const word = parts[i] ?? '';
    const gap = parts[i - 1] ?? '';
    const next = row ? row + gap + word : word;
    if (!wide(next)) {
      row = next;
      continue;
    }
    // A dash between two names goes along with the second one.
    const [, before, sign] = /^(.*\S)[ \u3000]([-–—－|｜•·~])$/u.exec(row) ?? [];
    if (before && sign && !wide(sign + gap + word)) {
      rows.push(before);
      row = sign + gap + word;
      continue;
    }
    if (row) rows.push(row);
    row = '';
    // One long word, or a language without spaces.
    for (const ch of wide(word) ? characters(word) : [word]) {
      if (row && wide(row + ch)) {
        rows.push(row);
        row = '';
      }
      row += ch;
    }
  }
  rows.push(row);
  return rows.map((r) => spaceOut(r.trimEnd(), spacing));
}

/** Empty room of about this width, never more than `most`: the row would wrap. */
function fill(width: number, exact: boolean, most: number): string {
  if (width < FILLER_EMS / 2 || most < FILLER_EMS) return '';
  const fitting = Math.floor(most / FILLER_EMS);
  if (!exact) return FILLER.repeat(Math.min(fitting, Math.round(width / FILLER_EMS)));
  const n = Math.max(1, Math.floor(Math.min(width, most) / FILLER_EMS));
  const rest = Math.max(0, width - n * FILLER_EMS);
  const thin = Math.min(
    Math.round(rest / THIN_EMS),
    Math.floor((most - n * FILLER_EMS) / THIN_EMS + 1e-6),
  );
  // The filler comes last: spaces at the end of a row don't count.
  return THIN.repeat(thin) + FILLER.repeat(n);
}

// ---- rows --------------------------------------------------------------------

const LINES = {
  divider: { thin: '─', thick: '━', double: '═', dashed: '┅', wavy: '～' },
  underline: { thin: '＿', thick: '▁', wavy: '﹏' },
  overline: { thin: '￣', thick: '▔', wavy: '﹋' },
  strike: { thin: '─', thick: '━', dashed: '┅', wavy: '～' },
} as const;

/** One row of the bubble. `before` and `after` are not styled. */
interface Row {
  before: string;
  text: string;
  after: string;
  /** Drawn first, so they end up behind the text. */
  layers: string[];
  /** Belongs to the first line of the message. */
  first: boolean;
  /** Has words, so it can be styled. */
  words: boolean;
}

const deco = (text: string): Row => ({
  before: '',
  text,
  after: '',
  layers: [],
  first: false,
  words: false,
});
const show = (r: Row): string => [...r.layers, r.before + r.text + r.after].join('\r');
const join = (rows: readonly Row[]): string => rows.map(show).join('\n');

/** " | " between two texts, also with wide letters or gaps between them. */
const BOTH_SIDES = /(?<=\S)\s+[|｜]\s+(?=\S)/u;

/** The rows without any drawn-on layer. */
function build(text: string, s: BubbleLook, small: boolean, exact: boolean, step: number): Row[] {
  const frame = frameOf(s);
  const side = small ? '' : (frame.side?.(step) ?? '');
  const right = small ? '' : (frame.right?.(step) ?? side);
  const pad = s.space === 'none' || side ? 0 : 1;
  const max = ROW_EMS - 2 * (side ? Math.max(ems(side), ems(right)) + 0.26 : pad * FILLER_EMS);

  // Each group is one line of the message, on one or more rows.
  let groups = text.split('\n').map((line, i) => ({
    first: i === 0,
    rows: rowsOf(line.trimEnd(), max, s.spacing).map((t) => ({ parts: [t] })),
  }));
  const align = (first: boolean) => (first && s.firstLine !== 'same' ? s.firstLine : s.align);
  const GAP = 1.4;
  const width = (parts: string[]) =>
    parts.reduce((w, p) => w + ems(p), 0) + GAP * (parts.length - 1);

  if (s.align === 'spread') {
    for (const g of groups) {
      if (align(g.first) !== 'spread') continue;
      for (const r of g.rows) {
        const parts = r.parts[0]?.split(BOTH_SIDES) ?? [];
        if (parts.length === 2 && width(parts) <= max) r.parts = parts;
      }
    }
    if (s.pair) {
      const lone = (g: (typeof groups)[number] | undefined) => {
        const r = g?.rows.length === 1 && align(g.first) === 'spread' ? g.rows[0] : undefined;
        return r?.parts.length === 1 && r.parts[0] ? r.parts[0] : '';
      };
      const widest = Math.max(12, ...groups.flatMap((g) => g.rows.map((r) => width(r.parts))));
      const paired: typeof groups = [];
      for (let i = 0; i < groups.length; i++) {
        const g = groups[i]!;
        const parts = [lone(g), lone(groups[i + 1])];
        if (parts[0] && parts[1] && width(parts) <= Math.min(widest, max)) {
          paired.push({ first: g.first, rows: [{ parts }] });
          i++;
        } else paired.push(g);
      }
      groups = paired;
    }
  }

  const all = groups.flatMap((g) => g.rows.map((r) => width(r.parts)));
  const widest = Math.max(...all);
  const lineLen = Math.max(3, Math.min(ROW_EMS - 2, Math.round(widest)));
  const divider = deco(LINES.divider[s.dividerLine].repeat(small ? 5 : lineLen));

  const rows: Row[] = [];
  groups.forEach((g, i) => {
    for (const r of g.rows) {
      const how = align(g.first);
      const row: Row = { ...deco(''), first: g.first, words: r.parts.join('').trim() !== '' };
      const room = widest - width(r.parts);
      const most = max - width(r.parts);
      if (r.parts.length > 1) {
        row.text = r.parts.join(fill(room + GAP, exact, most + GAP) || FILLER);
      } else {
        row.text = r.parts[0] ?? '';
        if (how === 'right') row.before = fill(room, exact, most);
        else if (how !== 'center') row.after = fill(room, exact, most);
      }
      // Room at the sides: the widest row decides how wide the bubble is.
      if (pad && (how !== 'center' || room < 0.01)) {
        row.before = FILLER.repeat(pad) + row.before;
        row.after += FILLER.repeat(pad);
      }
      if (side) {
        row.before = `${side} ${row.before}`;
        row.after += ` ${right}`;
      }
      rows.push(row);
    }
    if (i < groups.length - 1 && (s.divider === 'all' || (s.divider === 'first' && i === 0))) {
      rows.push(divider);
    }
  });

  if (s.space === 'more') {
    rows.unshift(deco(FILLER));
    rows.push(deco(FILLER));
  }
  const edge = small ? 4 : lineLen;
  const top = frame.top?.(edge, step);
  const bottom = frame.bottom?.(edge, step);
  if (top) rows.unshift(deco(top));
  if (bottom) rows.push(deco(bottom));
  return rows;
}

/** A row of line characters as wide as the text, with the text drawn over it. */
function lineLayer(row: Row, ch: string): string {
  const w = ems(row.text);
  const n = Math.max(1, Math.floor(w + 0.15));
  const lead = ems(row.before) + Math.max(0, (w - n) / 2);
  const whole = Math.floor(lead + 0.05);
  const thin = Math.max(0, Math.round((lead - whole) / THIN_EMS));
  return '\u2003'.repeat(whole) + THIN.repeat(thin) + ch.repeat(n);
}

interface Layer {
  name: string;
  /** Makes another layer stronger. The first to go when it gets full. */
  extra?: boolean;
  draw: (row: Row) => string;
}

/** Drawn over a letter to break it. All are in VRChat's font. */
const NOISE = ['#', '%', '/', '\\', '=', '+', 'x', '~', '¦', '¬'];

/** The words with about one letter in three swapped for a sign. Which ones
 *  depends only on the place and the step, so the same text looks the same. */
function noisy(text: string, step: number): string {
  return characters(text)
    .map((ch, i) => {
      if (ch.length > 1 || !/[\p{L}\p{N}]/u.test(ch)) return ch;
      const n = (Math.imul((i + 1) * 31 + step * 101 + ch.charCodeAt(0), 2654435761) >>> 8) % 997;
      return n % 3 === 0 ? (NOISE[n % NOISE.length] ?? ch) : ch;
    })
    .join('');
}

/** The words again, a bit to the right. In a full row the last letters are left
 *  out, or it would wrap. */
const ghost =
  (shift: string, change: (text: string) => string = (t) => t) =>
  (r: Row): string => {
    const start = r.before + shift;
    const letters = characters(change(r.text));
    const least = Math.min(LEAST, letters.length);
    let width = ems(start) + letters.reduce((w, ch) => w + ems(ch), 0);
    while (letters.length > least && width > ROW_EMS) width -= ems(letters.pop() ?? '');
    // A short text at the right edge.
    return width > ROW_EMS ? r.before + r.text : start + letters.join('');
  };

/** The double images of each glitch, the most important one first. */
function glitchOf(glitch: BubbleLook['glitch'], step: number): Layer['draw'][] {
  const noise = (t: string) => noisy(t, step);
  switch (glitch) {
    case 'light':
      return [ghost(HAIR)];
    case 'medium':
      return [ghost(THIN + HAIR)];
    case 'strong':
      return [ghost(THIN + THIN), ghost(THIN + THIN + THIN + THIN)];
    case 'broken':
      return [ghost(HAIR, (t) => noisy(t, 0))];
    case 'flicker': {
      // Always two characters, so the length doesn't jump along.
      const shift = [THIN + THIN, HAIR + HAIR, THIN + HAIR][step % 3] ?? THIN + HAIR;
      return [ghost(shift, step % 2 ? noise : undefined)];
    }
    default:
      return [];
  }
}

/** How much of the text a layer is on. A number: this many characters at the
 *  start of each row. */
type Cover = 'all' | number | 'off';

/** In a full bubble a style covers less of each row, but stays on all of them:
 *  on some rows only it looks like a mistake. */
const LESS = [14, 10, 6, 4];
const LEAST = 4;

/** The start of a row, up to the end of a word when one ends in time. All layers
 *  start at the same spot, so it lies on top of the same letters. */
function startOf(text: string, letters: number): string {
  // An emoji in front doesn't count: it would leave nothing for the words.
  const max = letters + Math.min(6, text.search(/[\p{L}\p{N}]|$/u));
  if (text.length <= max) return text;
  let out = '';
  for (const ch of characters(text)) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  const space = text[out.length] === ' ' ? -1 : out.lastIndexOf(' ');
  return (space > max / 2 ? out.slice(0, space) : out).replace(/[\s\u3164]+$/u, '');
}

/** The chosen layers, the most important one first. */
function layersOf(s: BubbleLook, step: number): Layer[] {
  const again = (r: Row) => r.before + r.text;
  const out: Layer[] = [];
  if (s.bold !== 'off') {
    out.push({ name: 'heavy letters', draw: s.bold === 'wide' ? ghost(HAIR) : again });
  }
  if (s.underline !== 'off') {
    const ch = LINES.underline[s.underline];
    out.push({ name: 'line under', draw: (r) => lineLayer(r, ch) });
  }
  if (s.strike !== 'off') {
    const ch = LINES.strike[s.strike];
    out.push({ name: 'line through', draw: (r) => lineLayer(r, ch) });
  }
  if (s.overline !== 'off') {
    const ch = LINES.overline[s.overline];
    out.push({ name: 'line over', draw: (r) => lineLayer(r, ch) });
  }
  glitchOf(s.glitch, step).forEach((draw, i) =>
    out.push(i ? { name: 'the third image', extra: true, draw } : { name: 'glitch', draw }),
  );
  if (s.bold === 'extra') out.push({ name: 'heavier letters', extra: true, draw: again });
  return out;
}

// ---- all together ------------------------------------------------------------

export interface Dressed {
  /** What goes to VRChat. */
  text: string;
  /** Each row as people see it, and how wide it is in ems. */
  rows: Array<{ text: string; ems: number }>;
  /** Styles that are missing or only partly there, because the words need the
   *  room. */
  leftOut: string[];
  /** The ones of those that are not there at all. */
  gone: string[];
  level: LookLevel;
}

const plainRows = (text: string): Dressed['rows'] =>
  text.split('\n').map((t) => ({ text: t, ems: ems(t) }));

/** These alone change nothing here: capitals are set before this, the others
 *  only say how or where a style is used. */
const NOT_A_STYLE: ReadonlyArray<keyof BubbleLook> = [
  'caps',
  'covers',
  'dividerLine',
  'pair',
  'full',
  'emoji',
  'emojiPlace',
];

export function labIsPlain(s: BubbleLook): boolean {
  return (Object.keys(LAB_DEFAULT) as Array<keyof BubbleLook>).every(
    (k) => NOT_A_STYLE.includes(k) || s[k] === LAB_DEFAULT[k],
  );
}

/** Looks different each time it is sent, so it has to be sent more often. */
export const labMoves = (s: BubbleLook): boolean =>
  s.glitch === 'flicker' || frameOf(s).moves === true;

/** How much of the look was dropped to make room: steps of simplifying the
 *  shape, and of leaving out what is drawn on the letters. */
export interface LookLevel {
  base: number;
  layers: number;
}

/** The text with everything that fits. `step` counts up for what moves. `from`
 *  starts with a look that is already that much simpler, so that texts of
 *  different length look the same. */
export function dress(
  text: string,
  chosen: BubbleLook,
  room: { units: number; lines: number },
  step = 0,
  from: LookLevel = { base: 0, layers: 0 },
): Dressed {
  if (!text.trim() || labIsPlain(chosen)) {
    return { text, rows: plainRows(text), leftOut: [], gone: [], level: { base: 0, layers: 0 } };
  }
  let s = chosen;
  let small = false;
  let exact = true;
  let gone: string[] = [];
  let less: string[] = [];
  const moved = s.align !== 'center' || s.firstLine !== 'same';
  const { top, bottom } = frameOf(s);
  const edges = top !== undefined || bottom !== undefined;
  // Which of these there are depends on the look only, never on the text: a
  // level has to mean the same for all texts. The `soft` ones also go when that
  // makes room for the letters.
  const steps: Array<{ soft: boolean; inUse: boolean; drop: () => void }> = [
    {
      soft: true,
      inUse: s.space !== 'none',
      drop: () => {
        s = { ...s, space: 'none' };
        less.push('room at the sides');
      },
    },
    { soft: true, inUse: moved, drop: () => (exact = false) },
    {
      soft: true,
      inUse: s.spacing !== 'normal',
      drop: () => {
        s = { ...s, spacing: 'normal' };
        less.push('gaps between letters');
      },
    },
    {
      soft: true,
      inUse: edges || s.divider !== 'off',
      drop: () => {
        small = true;
        less.push(edges ? 'part of the frame' : 'part of the cut line');
      },
    },
    {
      soft: true,
      inUse: s.divider !== 'off',
      drop: () => {
        s = { ...s, divider: 'off' };
        less = less.filter((name) => name !== 'part of the cut line');
        less.push('cut line');
      },
    },
    {
      soft: false,
      inUse: moved,
      drop: () => {
        s = { ...s, align: 'center', firstLine: 'same' };
        gone.push('left / right');
      },
    },
    {
      soft: false,
      inUse: s.frame !== 'none',
      drop: () => {
        s = { ...s, frame: 'none' };
        less = less.filter((name) => name !== 'part of the frame');
        gone.push('frame');
      },
    },
  ];
  const drops = steps.filter((d) => d.inUse);
  let base = 0;
  const simpler = () => drops[base++]?.drop();
  const fits = (rows: Row[]) => join(rows).length <= room.units && rows.length <= room.lines;
  while (base < Math.min(from.base, drops.length)) simpler();
  let rows = build(text, s, small, exact, step);
  while (!fits(rows) && base < drops.length) {
    simpler();
    rows = build(text, s, small, exact, step);
  }

  const layers = layersOf(s, step);
  const wanted = (row: Row): boolean =>
    row.words && (s.covers === 'all' || row.first === (s.covers === 'first'));
  const drawn = (row: Row, i: number, cover: Cover): string | null => {
    if (!wanted(row) || cover === 'off') return null;
    const part = typeof cover === 'number' ? { ...row, text: startOf(row.text, cover) } : row;
    return layers[i]?.draw(part) ?? null;
  };
  /** How long it gets with this much of each layer. */
  const units = (covers: readonly Cover[]) =>
    rows.reduce(
      (sum, row) =>
        covers.reduce<number>((n, cover, i) => n + (drawn(row, i, cover)?.length ?? -1) + 1, sum),
      join(rows).length,
    );

  // All styles get smaller together before one of them goes.
  const last = layers.map((_, i) => i).reverse();
  const main = last.filter((i) => !layers[i]?.extra);
  const cuts: Array<{ i: number; cover: Cover }> = [
    ...last.filter((i) => layers[i]?.extra).map((i) => ({ i, cover: 'off' as const })),
    ...LESS.flatMap((cover) => main.map((i) => ({ i, cover }))),
    ...main.map((i) => ({ i, cover: 'off' as const })),
  ];
  // No room for even a bit of each style on the letters: a simpler shape first.
  // Not for a style that is off already to look like the texts before.
  const off = new Set(cuts.slice(0, from.layers).flatMap((c) => (c.cover === 'off' ? [c.i] : [])));
  const least = layers.map((l, i): Cover => (l.extra || off.has(i) ? 'off' : LEAST));
  if (fits(rows) && units(least) > room.units) {
    const before = { s, small, exact, base, rows, gone, less: [...less] };
    let made = false;
    while (!made && drops[base]?.soft) {
      simpler();
      rows = build(text, s, small, exact, step);
      made = fits(rows) && units(least) <= room.units;
    }
    if (!made) ({ s, small, exact, base, rows, gone, less } = before);
  }

  // Even the bare words don't fit once they are on rows: leave them alone.
  if (!fits(rows)) {
    for (const l of layers) (l.extra ? less : gone).push(l.name);
    return {
      text,
      rows: plainRows(text),
      leftOut: [...less, ...gone],
      gone,
      level: { base, layers: cuts.length },
    };
  }

  const on = layers.map((): Cover => 'all');
  let cut = 0;
  while (cut < cuts.length && (cut < from.layers || units(on) > room.units)) {
    const { i, cover } = cuts[cut++]!;
    on[i] = cover;
  }
  layers.forEach((layer, i) => {
    const cover = on[i] ?? 'off';
    if (cover === 'off') {
      if (rows.some(wanted)) (layer.extra ? less : gone).push(layer.name);
    } else if (
      typeof cover === 'number' &&
      rows.some((r) => wanted(r) && startOf(r.text, cover).length < r.text.length)
    ) {
      less.push(layer.name);
    }
  });
  const kept = rows.map((row) => on.map((cover, i) => drawn(row, i, cover)));
  rows.forEach((row, r) => {
    for (const d of kept[r] ?? []) if (d !== null) row.layers.unshift(d);
  });
  return {
    text: join(rows),
    rows: rows.map((r) => {
      const t = r.before + r.text + r.after;
      return { text: t, ems: ems(t) };
    }),
    leftOut: [...less, ...gone],
    gone,
    level: { base, layers: cut },
  };
}
