// What VRChat's chatbox will take, and how a message looks once it is sent.
// Shared: main applies it to every send, the window uses it to count.

import { transformFont, type FontStyle } from './fontTransformer';
import { applyTextEffects } from './textEffects';
import { applyCaps, type BubbleLook } from './bubbleLab';

/** VRChat's limits: 144 UTF-16 units (C#'s string.Length) and 9 lines. */
export const CHATBOX_MAX_LEN = 144;
export const CHATBOX_MAX_LINES = 9;

export interface ChatboxStyle {
  font?: FontStyle | string;
  /** *bold* _italic_ ~strike~ */
  markdown?: boolean;
  caps?: BubbleLook['caps'];
}

/** Capitals and effects, before the font. Doing it twice changes nothing. */
export function effectChatbox(text: string, style: ChatboxStyle): string {
  const small = style.font === 'small-caps';
  const caps = style.caps ?? 'typed';
  // A movie title in small caps: only the first letters are big.
  const cased = applyCaps(small && caps === 'title' ? applyCaps(text, 'lower') : text, caps);
  return style.markdown ? applyTextEffects(cased, small) : cased;
}

/** The words as they leave: effects first (they become non-ASCII glyphs the
 *  font then leaves alone), then the font. Small caps makes all letters small
 *  capitals, unless big ones were asked for. */
export function styleChatbox(text: string, style: ChatboxStyle): string {
  const big = style.caps === 'upper' || style.caps === 'title';
  return transformFont(effectChatbox(text, style), (style.font ?? 'plain') as FontStyle, big);
}

/** Cut to `max` UTF-16 units, what VRChat counts, without splitting a
 *  surrogate pair (half an emoji). */
export function clampUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = '';
  for (const ch of text) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out;
}

export function countLines(text: string): number {
  return text.split('\n').length;
}

/** Cut to what VRChat shows: 9 lines, 144 units. */
export function clampChatbox(text: string): string {
  return clampTo(text, chatboxRoom(null));
}

/** Pill chatbox: a slimmer bubble. In VRChat (December 2026) one line went from
 *  67 to 37 pixels tall; most of what is left is the bubble's own padding.
 *
 *  Not a VRChat feature. Unity 6's text engine (TextMeshPro in ugui 2.0,
 *  CalculatePreferredValues) keeps a running height, and corrects it when a
 *  line's tallest character differs from the one that started the line. A line
 *  holding only U+0003 ("end of text", no height) makes that correction
 *  negative, so the text measures about one line shorter than it is drawn. The
 *  line break has to come right before U+0003. U+001F is never reached; it
 *  keeps U+0003 from being the last character, where it could be trimmed.
 *  The ways differ only in the line break, in case VRChat changes one. */
export const PILL_ENDINGS = {
  a: '\n\u0003\u001f',
  b: '\v\u0003\u001f',
  c: '\u2028\u0003\u001f',
} as const;
export type PillWay = keyof typeof PILL_ENDINGS;
export interface PillSettings {
  enabled: boolean;
  way: PillWay;
}

/** The way in use, or null when the pill is off. */
export function pillWay(pill: PillSettings | undefined): PillWay | null {
  if (!pill?.enabled) return null;
  return pill.way in PILL_ENDINGS ? pill.way : 'a';
}

/** Room for the message itself: the pill's ending takes a line and 3 units. */
export function chatboxRoom(way: PillWay | null): { units: number; lines: number } {
  if (!way) return { units: CHATBOX_MAX_LEN, lines: CHATBOX_MAX_LINES };
  return { units: CHATBOX_MAX_LEN - PILL_ENDINGS[way].length, lines: CHATBOX_MAX_LINES - 1 };
}

function clampTo(text: string, room: { units: number; lines: number }): string {
  return clampUnits(text.split('\n').slice(0, room.lines).join('\n'), room.units);
}

/** The message with the pill's ending, inside VRChat's limits. Nothing to show
 *  (a clear) stays empty. */
export function pillChatbox(text: string, way: PillWay): string {
  const body = clampTo(text, chatboxRoom(way)).trimEnd();
  return body ? body + PILL_ENDINGS[way] : '';
}
