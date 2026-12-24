// Keeps Bubble Lab's look the same while the live text changes.
//
// A style costs characters, so what fits depends on the words. Worked out for
// each update by itself, a long lyric took the heavy letters or the frame away
// and the next short one brought them back. Here the look is chosen for
// everything that takes turns, and stays there. Long lyrics and song names are
// shortened before a style has to go; what the player typed never is.

import { chatboxRoom, pillWay } from './chatboxText';
import { labConfig, labIsPlain, labMoves, type LookLevel } from './bubbleLab';
import { dressed, lookSteps, type ChatboxLook } from './pages';
import { characters } from './textWidth';

/** A simpler look stays this long after the text that needed it. Longer than a
 *  break between two verses, or once round most cycles. */
export const LOOK_HOLD_MS = 180_000;

/** Room kept for a lyric: about one row. With romaji and a translation under it
 *  each of them gets less. */
const LYRIC_ROOM = [24, 18, 14];
/** Never shorter than this. */
const LYRIC_MIN = 4;
const NAME_MIN = 18;
/** Lining up rows costs a few characters more or less for each text, and what
 *  moves up to two from one step to the next. */
const SPARE = 6;
const MOVING = 2;
/** Going back to the fuller look asks for this much more, or a number that
 *  gets a digit more and less would switch it on and off. */
const BACK = 4;

/** The level, and the look it was worked out for. */
export interface SteadyLevel extends LookLevel {
  key: string;
}

export interface LiveText {
  /** The whole text, as it is without a look. */
  text: string;
  /** What the player typed, at the top of `text`. */
  typed: string;
  /** Everything that takes turns with `typed`. */
  turns?: readonly string[];
  /** The names in the song line, longest first to go. */
  song?: readonly string[];
  /** The lines of the lyric in `text`: as sung, romaji, translation. */
  lyrics?: readonly string[];
  /** The second row at the end of `text`, and all that takes turns there. */
  second?: { now: string; all: readonly string[] };
  /** `typed` is one of these pages of a long message: the lines under it may
   *  go. All pages look the same. */
  pages?: readonly string[];
  /** Shown for a moment only: the look of what comes after stays as it was. */
  passing?: boolean;
  /** Changes when the player changes something: what was needed before that
   *  says nothing about now. */
  setup?: string;
  /** Milliseconds between two updates. */
  every?: number;
}

/** Changes when anything about the look does. */
const lookKeys = new WeakMap<ChatboxLook, string>();
export function lookKey(look: ChatboxLook): string {
  let key = lookKeys.get(look);
  if (key === undefined) lookKeys.set(look, (key = keyOf(look)));
  return key;
}

function keyOf(look: ChatboxLook): string {
  return JSON.stringify([
    look.chatboxFont ?? 'plain',
    !!look.chatboxMarkdown,
    pillWay(look.pill),
    labConfig(look.bubbleLook),
  ]);
}

/** The level, unless it belongs to a look that was changed since. */
export function levelIn(
  level: SteadyLevel | null | undefined,
  look: ChatboxLook,
): SteadyLevel | undefined {
  return level?.key === lookKey(look) ? level : undefined;
}

/** Shortened to `max` characters, between two words when there is a good spot. */
export function shorten(text: string, max: number): string {
  const all = characters(text);
  if (all.length <= max) return text;
  const cut = all.slice(0, Math.max(1, max - 1));
  // Right behind a word already.
  const space = all[cut.length] === ' ' ? -1 : cut.lastIndexOf(' ');
  const kept = space >= cut.length - 8 && space > max / 2 ? cut.slice(0, space) : cut;
  return `${kept.join('').replace(/[\s,;:.\-–(]+$/u, '')}…`;
}

/** Stand-ins for the longest and the shortest lyric of `count` lines. Never the
 *  real one: what is decided must not depend on the line being sung. */
function sung(count: number): string[][] {
  const room = LYRIC_ROOM[Math.min(count, LYRIC_ROOM.length) - 1] ?? 0;
  const long = 'na '.repeat(room / 2);
  const lines = (first: string, more: string) =>
    Array.from({ length: count }, (_, i) => (i ? more : `♪ ${first}`));
  return [lines(long.slice(0, room - 2).trim(), long.slice(0, room).trim()), lines('Oh', 'oh')];
}

const NOTHING: LookLevel = { base: 0, layers: 0 };
const higher = (a: LookLevel, b: LookLevel): LookLevel => ({
  base: Math.max(a.base, b.base),
  layers: Math.max(a.layers, b.layers),
});
const lower = (a: LookLevel, b: LookLevel): LookLevel => ({
  base: Math.min(a.base, b.base),
  layers: Math.min(a.layers, b.layers),
});
const within = (a: LookLevel, b: LookLevel): boolean => a.base <= b.base && a.layers <= b.layers;

interface Measured {
  level: LookLevel;
  units: number;
  rows: number;
}
const measured = new Map<string, Measured>();

/** How a text comes out. The same ones are asked for at every update. */
function measure(
  text: string,
  look: ChatboxLook,
  step: number,
  from: LookLevel,
  spare: number,
): Measured {
  const key = `${lookKey(look)} ${step} ${from.base} ${from.layers} ${spare} ${text}`;
  let m = measured.get(key);
  if (!m) {
    const d = dressed(text, look, step, from, spare);
    m = { level: d.level, units: d.text.length, rows: d.rows.length };
    if (measured.size >= 4000) measured.clear();
    measured.set(key, m);
  }
  return m;
}

/** One level for all these texts. The shape first: a simpler one leaves room
 *  for the letters. */
function levelOfAll(
  texts: readonly string[],
  look: ChatboxLook,
  from: LookLevel,
  spare: number,
): { own: number; base: number; layers: number } {
  const steps = lookSteps(labConfig(look.bubbleLook));
  const most = (start: LookLevel, part: keyof LookLevel) =>
    Math.max(
      ...texts.flatMap((t) => steps.map((n) => measure(t, look, n, start, spare).level[part])),
    );
  const own = most(NOTHING, 'base');
  const base = Math.max(from.base, own);
  return { own, base, layers: most({ base, layers: 0 }, 'layers') };
}

/** The level for the pages of one message, so that they all look the same. */
export function pagesLevel(pages: readonly string[], look: ChatboxLook): SteadyLevel | undefined {
  if (!pages.length || labIsPlain(labConfig(look.bubbleLook))) return undefined;
  const { base, layers } = levelOfAll(pages, look, NOTHING, 0);
  return { base, layers, key: lookKey(look) };
}

/** The largest n from `min` to `max` that works; `min` when none does. */
function largest(min: number, max: number, works: (n: number) => boolean): number {
  let lo = min;
  let hi = Math.max(min, max);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (works(mid)) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export class SteadyLook {
  private key = '';
  private setup = '';
  private needed: Array<LookLevel & { at: number }> = [];
  private song = { names: '', max: Infinity };
  /** Of the last text, and of the last one that wasn't shown for a moment. */
  private now: SteadyLevel | null = null;
  private last: LookLevel | null = null;

  /** The level of the last text. */
  levelFor(look: ChatboxLook): SteadyLevel | undefined {
    return levelIn(this.now, look);
  }

  private forget(): void {
    this.needed = [];
    this.last = null;
    this.song = { names: '', max: Infinity };
  }

  /** The text to send, shortened where the look needs the room. */
  settle(live: LiveText, look: ChatboxLook, at = Date.now()): string {
    const key = lookKey(look);
    if (key !== this.key) this.forget();
    this.key = key;
    const cfg = labConfig(look.bubbleLook);
    if (!live.text.trim() || labIsPlain(cfg)) {
      this.now = null;
      return live.text;
    }
    if (live.passing) {
      this.now = pagesLevel(live.pages ?? [live.text], look) ?? null;
      return live.text;
    }
    if ((live.setup ?? '') !== this.setup) this.forget();
    this.setup = live.setup ?? '';
    const hold = Math.max(LOOK_HOLD_MS, 2.5 * (live.every ?? 0));
    this.needed = this.needed.filter((n) => at - n.at < hold && n.at <= at);
    const held = this.needed.reduce<LookLevel>(higher, NOTHING);

    const typed = live.typed ? live.typed.split('\n') : [];
    let rest = live.text.split('\n').slice(typed.length);
    const bend = cfg.full === 'look';
    const names = bend ? (live.song ?? []).filter((n) => n.trim()) : [];
    const joined = names.join('\n');
    if (joined && joined !== this.song.names) this.song = { names: joined, max: Infinity };
    const lyrics = new Set(live.lyrics);

    const line = (l: string, lyric: number, name: number): string => {
      if (lyrics.has(l)) return shorten(l, lyric);
      return names.reduce((out, n) => out.replace(n, () => shorten(n, name)), l);
    };
    const build = (top: readonly string[], lyric: number, name: number): string =>
      [...top, ...rest.map((l) => line(l, lyric, name))].join('\n');
    const nameMin = bend ? NAME_MIN : Infinity;

    // The longest and the shortest it gets, with everything that takes turns: a
    // long lyric needs its letters, a short one more room to line it up.
    const tight = (top: readonly string[], name = nameMin, under = rest): string[] => {
      const count = under.filter((l) => lyrics.has(l)).length;
      return (count ? sung(count) : [[]]).map((stand) => {
        let i = 0;
        const lines = under.map((l) => (lyrics.has(l) ? stand[i++]! : line(l, 0, name)));
        return [...top, ...lines].join('\n');
      });
    };

    let level: LookLevel;
    let tops = [typed];
    if (live.pages) {
      const alone = levelOfAll(live.pages, look, held, 0);
      // The pages were made to fit with the look. Lines that would cost it go.
      const costs = () => !within(levelOfAll(tight(typed), look, held, 0), alone);
      while (bend && rest.length && costs()) rest = rest.slice(0, -1);
      const all = [...live.pages, ...tight(typed), ...(bend ? [] : [live.text])];
      level = higher(held, levelOfAll(all, look, held, 0));
    } else {
      tops = [typed, ...(live.turns ?? []).map((t) => t.split('\n'))];
      const texts = tops.flatMap((top) => tight(top));
      const { now: shown, all } = live.second ?? { now: '', all: [] };
      const ending = shown ? shown.split('\n').length : 0;
      if (ending) {
        // Whatever comes up in the second row: the longest one is enough.
        const longest = all.reduce((a, b) => (b.length > a.length ? b : a), shown);
        const under = [...rest.slice(0, -ending), ...longest.split('\n')];
        texts.push(...tops.flatMap((top) => tight(top, nameMin, under)));
      }
      if (!bend) texts.push(live.text);
      const { own, base, layers } = levelOfAll(texts, look, held, SPARE);
      this.needed.push({ base: own, layers, at });
      level = higher(held, { base, layers });
      if (this.last && !within(this.last, level)) {
        const back = levelOfAll(texts, look, held, SPARE + BACK);
        level = higher(level, lower(this.last, back));
      }
      this.last = level;
    }
    this.now = { ...level, key };
    if (!bend) return live.text;

    const room = chatboxRoom(pillWay(look.pill));
    const steps = lookSteps(cfg);
    const spareMoving = labMoves(cfg) ? MOVING : 0;
    const fits = (text: string, spare: number): boolean =>
      steps.every((n) => {
        const m = measure(text, look, n, level, spare);
        // Without any look left the words can still be too many.
        return within(m.level, level) && m.units + spare <= room.units && m.rows <= room.lines;
      });
    const longest = (list: readonly string[]) =>
      Math.max(0, ...list.map((l) => characters(l).length));
    // The song's name first, and never longer again: it would blink along with
    // the lyrics.
    let name = Math.min(this.song.max, longest(names));
    const spare = live.pages ? 0 : SPARE;
    const nameFits = (n: number) => tops.every((top) => tight(top, n).every((t) => fits(t, spare)));
    if (names.length && !nameFits(name)) {
      name = largest(NAME_MIN, name, nameFits);
      if (!live.pages) this.song.max = name;
    }
    const lyric = largest(LYRIC_MIN, longest(rest.filter((l) => lyrics.has(l))), (n) =>
      fits(build(typed, n, name), spareMoving),
    );
    return build(typed, lyric, name);
  }
}
