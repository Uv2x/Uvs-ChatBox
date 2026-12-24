// Messages that are too long for VRChat's chatbox, shown one page after the
// other. Also how full the chatbox is. Shared: main shows the pages, the
// window says how many there will be.

import {
  chatboxRoom,
  clampChatbox,
  countLines,
  effectChatbox,
  pillChatbox,
  pillWay,
  styleChatbox,
  PILL_ENDINGS,
  type ChatboxStyle,
  type PillSettings,
} from './chatboxText';
import {
  dress,
  labConfig,
  labIsPlain,
  labMoves,
  type BubbleLook,
  type Dressed,
  type LookLevel,
} from './bubbleLab';
import { characters } from './textWidth';

/** The settings that decide how much fits. */
export interface ChatboxLook {
  chatboxFont?: string;
  chatboxMarkdown?: boolean;
  pill?: PillSettings;
  bubbleLook?: Partial<BubbleLook>;
}

/** The longest message the window lets you type: about 8 pages. */
export const MESSAGE_MAX_LEN = 1000;

const styleOf = (look: ChatboxLook): ChatboxStyle => ({
  font: look.chatboxFont,
  markdown: look.chatboxMarkdown,
  caps: look.bubbleLook?.caps,
});
const styled = (text: string, look: ChatboxLook): string => styleChatbox(text, styleOf(look));

/** The message as it looks in VRChat, with Bubble Lab's styles. `spare`: room
 *  to leave free. */
export function dressed(
  text: string,
  look: ChatboxLook,
  step = 0,
  from?: LookLevel,
  spare = 0,
): Dressed {
  const room = chatboxRoom(pillWay(look.pill));
  return dress(
    styled(text, look),
    labConfig(look.bubbleLook),
    { ...room, units: room.units - spare },
    step,
    from,
  );
}

function fits(text: string, look: ChatboxLook, spare = 0): boolean {
  const room = chatboxRoom(pillWay(look.pill));
  return countLines(text) <= room.lines && styled(text, look).length + spare <= room.units;
}

/** What moves can take a few characters more at one step than at another. */
export const lookSteps = (cfg: BubbleLook): readonly number[] => (labMoves(cfg) ? [0, 1, 2] : [0]);

/** Does the text keep its frame, its place and its letter styles? Not counting
 *  what even a short text has no room for. `whole`: with all of the frame. */
function keepsLook(look: ChatboxLook, whole: boolean): (text: string) => boolean {
  const cfg = labConfig(look.bubbleLook);
  const room = chatboxRoom(pillWay(look.pill));
  const steps = lookSteps(cfg);
  const lost = (d: Dressed) =>
    whole && d.leftOut.includes('part of the frame') ? [...d.gone, 'part of the frame'] : d.gone;
  const never = new Set(lost(dressed('word '.repeat(8).trim(), look)));
  return (text) =>
    steps.every((step) => {
      const d = dressed(text, look, step);
      return (
        d.text.length <= room.units &&
        d.rows.length <= room.lines &&
        lost(d).every((name) => never.has(name))
      );
    });
}

function pack(text: string, fits: (page: string) => boolean): string[] {
  const pages: string[] = [];
  let page = '';
  const turn = () => {
    if (page.trim()) pages.push(page.trimEnd());
    page = '';
  };
  // Each word with the space or line break before it.
  for (const part of text.match(/\s*\S+/g) ?? []) {
    if (fits(page + part)) {
      page += part;
      continue;
    }
    const word = part.trimStart();
    if (fits(word)) {
      turn();
      page = word;
      continue;
    }
    // Longer than a whole page (a link, or a language without spaces).
    for (const ch of characters(part)) {
      if (!fits(page + ch)) turn();
      if (page || ch.trim()) page += ch;
    }
  }
  turn();
  return pages;
}

const pagesMade = new Map<string, string[]>();

/** The message as it will be shown: itself when it fits, otherwise pages that
 *  end in "(1/3)". With a look on, a message also gets pages when it would lose
 *  that look, unless the player would rather keep it in one piece. */
export function pagesFor(message: string, look: ChatboxLook): string[] {
  const { chatboxFont, chatboxMarkdown, pill, bubbleLook } = look;
  const key = JSON.stringify([message, chatboxFont, chatboxMarkdown, pill, bubbleLook]);
  // Asked for all pins at every update.
  let pages = pagesMade.get(key);
  if (!pages) {
    if (pagesMade.size >= 100) pagesMade.clear();
    pages = makePages(message, look);
    pagesMade.set(key, pages);
  }
  return [...pages];
}

function makePages(message: string, look: ChatboxLook): string[] {
  const cfg = labConfig(look.bubbleLook);
  const plain = labIsPlain(cfg);
  const keeps = plain ? () => true : keepsLook(look, false);
  const keepsAll = plain ? () => true : keepsLook(look, true);
  const whole = (text: string) => fits(text, look) && (cfg.full === 'words' || keeps(text));
  if (whole(message)) return [message];
  // Effects first: *bold* can start on one page and end on the next.
  const text = effectChatbox(message, styleOf(look)).trim();
  if (whole(text)) return [text];
  const packed = (n: number, most = Infinity) =>
    pack(text, (page) => {
      const numbered = `${page} (${n}/${n})`;
      return page.length <= most && fits(numbered, look) && keepsAll(numbered);
    });
  let pages = packed(9);
  if (pages.length > 9) pages = packed(99);
  // Two words on the last page look lost, and a full page has the least room
  // for its look.
  if (!plain && pages.length > 1 && pages.length <= 3) {
    const even = Math.ceil(text.length / pages.length);
    for (const most of [even + 4, even + 12, even + 24]) {
      const same = packed(9, most);
      if (same.length > pages.length) continue;
      pages = same;
      break;
    }
  }
  if (pages.length < 2) return pages.length ? pages : [text];
  return pages.map((page, i) => `${page} (${i + 1}/${pages.length})`);
}

/** How long a page stays up: long enough to read it. */
export function pageMs(page: string): number {
  return Math.min(9000, Math.max(4000, 2000 + page.length * 45));
}

/** How long it takes to show all of them once. */
export function pagesMs(pages: readonly string[]): number {
  return pages.reduce((ms, p) => ms + pageMs(p), 0);
}

/** How long a pinned message keeps its turn: until its pages were all shown. */
export function turnMs(pages: readonly string[], everySec: number): number {
  const every = Math.max(2, everySec) * 1000;
  const all = pagesMs(pages);
  return pages.length < 2 ? every : Math.ceil(every / all) * all;
}

/** The page on show `elapsed` ms after the first one came up. After the last
 *  one it starts again. */
export function pageAt(pages: readonly string[], elapsed: number): string {
  const all = pagesMs(pages);
  let left = all > 0 ? ((elapsed % all) + all) % all : 0;
  for (const p of pages) {
    left -= pageMs(p);
    if (left < 0) return p;
  }
  return pages[pages.length - 1] ?? '';
}

/** Leave out the lines that don't fit, instead of cutting one in half. */
export function wholeLines(text: string, look: ChatboxLook): string {
  let out = '';
  for (const line of text.split('\n')) {
    const next = out ? `${out}\n${line}` : line;
    if (!out || fits(next, look)) out = next;
  }
  return out;
}

export interface Fullness {
  units: number;
  maxUnits: number;
  lines: number;
  maxLines: number;
  /** Lines at the end that are missing or cut short. */
  lost: number;
  rows: Dressed['rows'];
  /** Styles that didn't fit next to the words. */
  leftOut: string[];
  /** The ones of those that are not there at all. */
  gone: string[];
}

/** How full the chatbox is with this text, counted the way VRChat does. */
export function fullness(text: string, look: ChatboxLook, from?: LookLevel): Fullness {
  const way = pillWay(look.pill);
  const room = chatboxRoom(way);
  const out = styled(text, look);
  // Without the pill's ending: that isn't a line of the message.
  const cut = way ? pillChatbox(out, way).slice(0, -PILL_ENDINGS[way].length) : clampChatbox(out);
  const sent = cut.split('\n');
  const lines = text ? out.split('\n') : [];
  const whole = lines.findIndex((l, i) => sent[i]?.trimEnd() !== l.trimEnd());
  const look2 = dressed(text, look, 0, from);
  return {
    rows: text ? look2.rows : [],
    leftOut: look2.leftOut,
    gone: look2.gone,
    units: look2.text.length,
    maxUnits: room.units,
    lines: text ? look2.rows.length : 0,
    maxLines: room.lines,
    lost: whole < 0 ? 0 : lines.length - whole,
  };
}
