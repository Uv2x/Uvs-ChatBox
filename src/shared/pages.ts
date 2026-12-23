// Messages that are too long for VRChat's chatbox, shown one page after the
// other. Also how full the chatbox is. Shared: main shows the pages, the
// window says how many there will be.

import {
  chatboxRoom,
  clampChatbox,
  countLines,
  pillChatbox,
  pillWay,
  styleChatbox,
  type PillSettings,
} from './chatboxText';
import { applyTextEffects } from './textEffects';
import { dress, frameSpare, labConfig, type Dressed, type BubbleLook } from './bubbleLab';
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

const styled = (text: string, look: ChatboxLook): string =>
  styleChatbox(text, {
    font: look.chatboxFont,
    markdown: look.chatboxMarkdown,
    caps: look.bubbleLook?.caps,
  });

/** The message as it looks in VRChat, with Bubble Lab's styles. */
export function dressed(text: string, look: ChatboxLook, step = 0): Dressed {
  return dress(
    styled(text, look),
    labConfig(look.bubbleLook),
    chatboxRoom(pillWay(look.pill)),
    step,
  );
}

function fits(text: string, look: ChatboxLook, spare = 0): boolean {
  const room = chatboxRoom(pillWay(look.pill));
  return countLines(text) <= room.lines && styled(text, look).length + spare <= room.units;
}

function pack(text: string, look: ChatboxLook, spare: number): string[] {
  const pages: string[] = [];
  let page = '';
  const turn = () => {
    if (page.trim()) pages.push(page.trimEnd());
    page = '';
  };
  // Each word with the space or line break before it.
  for (const part of text.match(/\s*\S+/g) ?? []) {
    if (fits(page + part, look, spare)) {
      page += part;
      continue;
    }
    const word = part.trimStart();
    if (fits(word, look, spare)) {
      turn();
      page = word;
      continue;
    }
    // Longer than a whole page (a link, or a language without spaces).
    for (const ch of characters(part)) {
      if (!fits(page + ch, look, spare)) turn();
      if (page || ch.trim()) page += ch;
    }
  }
  turn();
  return pages;
}

/** The message as it will be shown: itself when it fits, otherwise pages that
 *  end in "(1/3)". */
export function pagesFor(message: string, look: ChatboxLook): string[] {
  if (fits(message, look)) return [message];
  // Effects first: *bold* can start on one page and end on the next.
  const text = (look.chatboxMarkdown ? applyTextEffects(message) : message).trim();
  if (fits(text, look)) return [text];
  const spare = frameSpare(labConfig(look.bubbleLook));
  const width = (n: number) => styled(` (${n}/${n})`, look).length + spare;
  let pages = pack(text, look, width(9));
  if (pages.length > 9) pages = pack(text, look, width(99));
  if (pages.length < 2) return pages.length ? pages : [text];
  return pages.map((p, i) => `${p} (${i + 1}/${pages.length})`);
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
}

/** How full the chatbox is with this text, counted the way VRChat does. */
export function fullness(text: string, look: ChatboxLook): Fullness {
  const way = pillWay(look.pill);
  const room = chatboxRoom(way);
  const out = styled(text, look);
  const sent = (way ? pillChatbox(out, way) : clampChatbox(out)).split('\n');
  const lines = text ? out.split('\n') : [];
  const whole = lines.findIndex((l, i) => sent[i]?.trimEnd() !== l.trimEnd());
  const look2 = dressed(text, look);
  return {
    rows: text ? look2.rows : [],
    leftOut: look2.leftOut,
    units: look2.text.length,
    maxUnits: room.units,
    lines: text ? look2.rows.length : 0,
    maxLines: room.lines,
    lost: whole < 0 ? 0 : lines.length - whole,
  };
}
