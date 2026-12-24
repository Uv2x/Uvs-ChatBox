// How wide text is in VRChat's chatbox, in "ems" (the height of a letter's
// box). Estimated from Noto Sans, which VRChat's text looks like. Needed to
// line rows up and to break them before VRChat does.

/** Where VRChat starts a new row. Measured in the game (December 2026): a row of
 *  14.9 stayed whole, one of 15.5 did not. */
export const ROW_EMS = 15;

/** Takes up room but shows nothing. The text engine counts it as a letter, so
 *  it also works at the end of a row, where spaces are ignored. */
export const FILLER = '\u3164';
export const THIN = '\u2009';
export const HAIR = '\u200a';
export const FILLER_EMS = 0.92;
export const THIN_EMS = 0.2;

/** Thousandths of an em, from the space (32) to the tilde (126). */
const ASCII = [
  260, 268, 408, 646, 572, 831, 732, 225, 300, 300, 551, 572, 268, 322, 268, 372, 572, 572, 572,
  572, 572, 572, 572, 572, 572, 572, 268, 268, 572, 572, 572, 434, 899, 639, 650, 632, 730, 556,
  519, 728, 741, 339, 273, 619, 524, 907, 760, 781, 605, 781, 622, 549, 556, 731, 600, 930, 586,
  566, 572, 329, 372, 329, 572, 444, 281, 561, 615, 480, 615, 564, 344, 615, 618, 258, 258, 534,
  258, 935, 618, 605, 615, 615, 413, 479, 361, 618, 508, 786, 529, 510, 470, 381, 551, 381, 572,
];

/** The small capitals of the "small-caps" font. Measured in the game: 0.82 of
 *  the capital, the same for four lines of text. */
const SMALL = new Map(
  [...'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀᴛᴜᴠᴡʏᴢ'].map((ch, i) => [
    ch,
    (ASCII['ABCDEFGHIJKLMNOPQRTUVWYZ'.charCodeAt(i) - 32] ?? 572) * 0.00082,
  ]),
);

/** What people see as one character: a letter with its accents, an emoji with
 *  its skin tone or its family, a flag. */
const CHARACTERS =
  /\p{RI}\p{RI}|\P{M}(?:\p{M}|[\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]|\u200d\P{M})*/gu;

export const characters = (text: string): string[] => text.match(CHARACTERS) ?? [];

function charEms(ch: string): number {
  const c = ch.codePointAt(0) ?? 0;
  if (c >= 32 && c < 127) return (ASCII[c - 32] ?? 572) / 1000;
  const small = SMALL.get(ch);
  if (small !== undefined) return small;
  if (c < 32 || (c >= 0x200b && c <= 0x200f)) return 0;
  if (c === 0x3164) return FILLER_EMS;
  if (c === 0x2009) return THIN_EMS;
  if (c === 0x200a) return 0.1;
  if (c === 0x2003) return 1;
  // Bold and italic letters made by the text effects.
  if (c >= 0x1d400 && c <= 0x1d7ff) return 0.61;
  if (c >= 0x1f000 || ch.includes('\ufe0f') || /^\p{Emoji_Presentation}/u.test(ch)) return 1.15;
  // Lines, blocks, symbols and everything East Asian: one full box each.
  if ((c >= 0x2190 && c <= 0x2bff) || (c >= 0x2e80 && c <= 0xd7ff)) return 1;
  if ((c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xffe6)) return 1;
  const plain = ch.normalize('NFD').codePointAt(0) ?? 0;
  if (plain >= 65 && plain < 123) return (ASCII[plain - 32] ?? 572) / 1000;
  return 0.56;
}

export function ems(text: string): number {
  return characters(text).reduce((sum, ch) => sum + charEms(ch), 0);
}
