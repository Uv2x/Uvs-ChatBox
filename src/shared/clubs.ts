// Quiet in Clubs: is the world you're in a place where a DJ plays?

export interface ClubQuietConfig {
  enabled: boolean;
  /** Leave the song and its lyrics out of the chatbox. */
  hideSong: boolean;
  /** Stop Music Through Mic (your voice still goes through). */
  stopMusic: boolean;
  /** A world with one of these words in its name counts as a club. */
  words: string[];
  /** Worlds the player marked, by name. These win over the words. */
  clubs: string[];
  notClubs: string[];
}

export const CLUB_DEFAULT: ClubQuietConfig = {
  enabled: false,
  hideSong: true,
  stopMusic: true,
  words: [
    'club',
    'nightclub',
    'rave',
    'dj',
    'disco',
    'techno',
    'dancefloor',
    'dance floor',
    'festival',
  ],
  clubs: [],
  notClubs: [],
};

/** What main tells the window. `world` is empty when you're in none. */
export interface ClubState {
  quiet: boolean;
  world: string;
  /** The word that matched, or '' when you marked the world yourself. */
  word: string;
}

export const NO_CLUB: ClubState = { quiet: false, world: '', word: '' };

/** Same letters whatever the font (𝐂𝐥𝐮𝐛), case or punctuation. */
const plain = (s: string): string =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();

/** Two spellings of the same world name. Names made of symbols only have no
 *  letters to compare. */
const sameWorld = (a: string, b: string): boolean =>
  a.trim() === b.trim() || (plain(a) !== '' && plain(a) === plain(b));

/** Whole words only: "dj" isn't in "adjust". Japanese and Chinese have no
 *  spaces between words, so there any place counts. */
function hasWord(name: string, word: string): boolean {
  const w = plain(word);
  if (!w) return false;
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(w)) return name.includes(w);
  return ` ${name} `.includes(` ${w} `);
}

export function clubState(world: string, cfg: ClubQuietConfig | undefined): ClubState {
  if (!world || !cfg?.enabled) return { ...NO_CLUB, world };
  if (cfg.notClubs.some((w) => sameWorld(w, world))) return { quiet: false, world, word: '' };
  if (cfg.clubs.some((w) => sameWorld(w, world))) return { quiet: true, world, word: '' };
  const name = plain(world);
  const word = cfg.words.find((w) => hasWord(name, w)) ?? '';
  return { quiet: word !== '', world, word };
}

/** The player says this world is a club, or isn't. */
export function markWorld(cfg: ClubQuietConfig, world: string, isClub: boolean): ClubQuietConfig {
  const without = (list: string[]) => list.filter((w) => !sameWorld(w, world));
  return {
    ...cfg,
    clubs: isClub ? [...without(cfg.clubs), world] : without(cfg.clubs),
    notClubs: isClub ? without(cfg.notClubs) : [...without(cfg.notClubs), world],
  };
}

/** "club, rave\ndj" → the words, once each. */
export function parseWords(text: string): string[] {
  const seen = new Set<string>();
  return text
    .split(/[,\n]/)
    .map((w) => w.trim())
    .filter((w) => plain(w) !== '' && !seen.has(plain(w)) && seen.add(plain(w)));
}
