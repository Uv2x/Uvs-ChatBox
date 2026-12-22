// The pinned message and the Spotify line share one chatbox: sent apart, each
// one replaced the other.

export const MAX_LEN = 144; // VRChat's limit, counted like JS string length

const cut = (s: string, max: number): string => {
  if (s.length <= max) return s;
  const out = s.slice(0, Math.max(0, max - 1));
  // Not through the middle of an emoji.
  return `${/[\uD800-\uDBFF]$/.test(out) ? out.slice(0, -1) : out}…`;
};

/** Pinned message on top, the song below it. The song is shortened first. */
export function compose(pinned: string | null, song: string): string {
  const top = cut((pinned ?? '').trim(), MAX_LEN);
  const line = song.trim();
  if (!top) return cut(line, MAX_LEN);
  const room = MAX_LEN - top.length - 1;
  return line && room >= 8 ? `${top}\n${cut(line, room)}` : top;
}
