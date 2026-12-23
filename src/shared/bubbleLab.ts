// Bubble Lab: dresses up the chatbox text.
//
// VRChat's chatbox has no bold or underline. But a carriage return makes its
// text engine go back to the start of the same row, so what comes next is drawn
// on top. The same words again look bold; a row of line characters under them
// is an underline. The text itself always comes last: the engine centres a row
// by the last thing drawn.
//
// All of it costs characters. The words come first: what doesn't fit in
// VRChat's limits is left out, one style after the other.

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
const APPLY = {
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
  apply: APPLY,
  bold: BOLD,
  underline: UNDER,
  overline: OVER,
  strike: STRIKE,
  glitch: GLITCH,
  spacing: SPACING,
  caps: CAPS,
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
  apply: 'all',
  bold: 'off',
  underline: 'off',
  overline: 'off',
  strike: 'off',
  glitch: 'off',
  spacing: 'normal',
  caps: 'typed',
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
    look: { bold: 'extra', apply: 'first', divider: 'first', dividerLine: 'double' },
  },
  { name: 'Front row', look: { frame: 'equalizer', bold: 'bold', apply: 'first' } },
  { name: 'Megaphone', look: { caps: 'upper', bold: 'extra', overline: 'thick', apply: 'first' } },
  { name: 'Daydream', look: { caps: 'lower', spacing: 'wide', frame: 'bubbles' } },
  { name: 'Game over', look: { caps: 'upper', frame: 'double', glitch: 'light' } },
  { name: 'Notebook', look: { align: 'left', underline: 'thin', apply: 'first' } },
  { name: 'Take it back', look: { strike: 'thick', apply: 'first' } },
  { name: 'Seasick', look: { underline: 'wavy', overline: 'wavy', apply: 'first' } },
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
    apply: pick(['all', 'first'], 'all'),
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

function spaceOut(line: string, spacing: BubbleLook['spacing']): string {
  if (spacing === 'normal') return line;
  const gap = spacing === 'wide' ? THIN : ' ';
  return line
    .split(' ')
    .map((word) => characters(word).join(gap))
    .join(spacing === 'wide' ? ' ' + THIN : ' ' + THIN + ' ');
}

/** Break a line where VRChat would, so each row can be styled by itself. */
function rowsOf(line: string, max: number, spacing: BubbleLook['spacing']): string[] {
  const rows: string[] = [];
  let row = '';
  const wide = (t: string) => ems(spaceOut(t, spacing)) > max;
  for (const word of line.split(' ')) {
    const next = row ? `${row} ${word}` : word;
    if (!wide(next)) {
      row = next;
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

/** Empty room of about this width. */
function fill(width: number, exact: boolean): string {
  if (width < FILLER_EMS / 2) return '';
  if (!exact) return FILLER.repeat(Math.round(width / FILLER_EMS));
  const n = Math.max(1, Math.floor(width / FILLER_EMS));
  const thin = Math.max(0, Math.round((width - n * FILLER_EMS) / THIN_EMS));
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
        const parts = r.parts[0]?.split(' | ') ?? [];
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
      if (r.parts.length > 1) {
        row.text = r.parts.join(fill(room + GAP, exact) || FILLER);
      } else {
        row.text = r.parts[0] ?? '';
        if (how === 'right') row.before = fill(room, exact);
        else if (how !== 'center') row.after = fill(room, exact);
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

/** The words again, a bit to the right. Never so far that the row wraps. */
const ghost =
  (shift: string, change: (text: string) => string = (t) => t) =>
  (r: Row): string => {
    const all = r.before + shift + change(r.text);
    return ems(all) <= ROW_EMS ? all : r.before + r.text;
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

/** The chosen layers, the most important one first. */
function layersOf(s: BubbleLook, step: number): Layer[] {
  const again = (shift: string) => (r: Row) => r.before + shift + r.text;
  const out: Layer[] = [];
  if (s.bold !== 'off') {
    out.push({ name: 'heavy letters', draw: again(s.bold === 'wide' ? HAIR : '') });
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
    out.push({ name: i ? 'the third image' : 'glitch', draw }),
  );
  if (s.bold === 'extra') out.push({ name: 'heavier letters', draw: again('') });
  return out;
}

// ---- all together ------------------------------------------------------------

export interface Dressed {
  /** What goes to VRChat. */
  text: string;
  /** Each row as people see it, and how wide it is in ems. */
  rows: Array<{ text: string; ems: number }>;
  /** Styles that are missing or only on some lines, because the words need the
   *  room. */
  leftOut: string[];
}

const plainRows = (text: string): Dressed['rows'] =>
  text.split('\n').map((t) => ({ text: t, ems: ems(t) }));

/** Room to keep free on each page of a long message, so the frame still fits. */
export function frameSpare(s: BubbleLook): number {
  const f = frameOf(s);
  const length = (part: string | undefined) => (part === undefined ? 0 : part.length + 1);
  const left = f.side?.(0);
  const sides = length(left) + length(f.right?.(0) ?? left);
  // The widest edge there is, and a page takes about five rows.
  const edges = length(f.top?.(ROW_EMS - 2, 0)) + length(f.bottom?.(ROW_EMS - 2, 0));
  return Math.min(70, edges + sides * 5);
}

/** These alone change nothing here: capitals are set before this, the others
 *  only say how or where a style is used. */
const NOT_A_STYLE: ReadonlyArray<keyof BubbleLook> = [
  'caps',
  'apply',
  'dividerLine',
  'pair',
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

/** The text with everything that fits. `step` counts up for
 *  what moves. */
export function dress(
  text: string,
  chosen: BubbleLook,
  room: { units: number; lines: number },
  step = 0,
): Dressed {
  if (!text.trim() || labIsPlain(chosen)) return { text, rows: plainRows(text), leftOut: [] };
  const leftOut: string[] = [];
  let s = chosen;
  let small = false;
  let exact = true;
  const drops: Array<[string, boolean, () => void]> = [
    ['room at the sides', s.space !== 'none', () => (s = { ...s, space: 'none' })],
    ['', s.align !== 'center' || s.firstLine !== 'same', () => (exact = false)],
    ['gaps between letters', s.spacing !== 'normal', () => (s = { ...s, spacing: 'normal' })],
    ['part of the frame', s.frame !== 'none' || s.divider !== 'off', () => (small = true)],
    ['cut line', s.divider !== 'off', () => (s = { ...s, divider: 'off' })],
    [
      'left / right',
      s.align !== 'center' || s.firstLine !== 'same',
      () => (s = { ...s, align: 'center', firstLine: 'same' }),
    ],
    ['frame', s.frame !== 'none', () => (s = { ...s, frame: 'none' })],
  ];
  const fits = (rows: Row[]) => join(rows).length <= room.units && rows.length <= room.lines;
  let rows = build(text, s, small, exact, step);
  for (const [name, inUse, drop] of drops) {
    if (fits(rows)) break;
    if (!inUse) continue;
    drop();
    if (name) leftOut.push(name);
    rows = build(text, s, small, exact, step);
  }
  if (leftOut.includes('frame')) leftOut.splice(leftOut.indexOf('part of the frame'), 1);
  const layers = layersOf(s, step);
  // Even the bare words don't fit once they are on rows: leave them alone.
  if (!fits(rows)) {
    return { text, rows: plainRows(text), leftOut: [...leftOut, ...layers.map((l) => l.name)] };
  }

  let used = join(rows).length;
  for (const layer of layers) {
    let missed = false;
    for (const row of rows) {
      if (!row.words || (s.apply !== 'all' && row.first !== (s.apply === 'first'))) continue;
      const drawn = layer.draw(row);
      if (used + drawn.length + 1 > room.units) {
        missed = true;
        continue;
      }
      row.layers.unshift(drawn);
      used += drawn.length + 1;
    }
    if (missed) leftOut.push(layer.name);
  }
  return {
    text: join(rows),
    rows: rows.map((r) => {
      const t = r.before + r.text + r.after;
      return { text: t, ems: ems(t) };
    }),
    leftOut,
  };
}
