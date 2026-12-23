// Small games to play with the people around you. The result goes in the
// chatbox. Plain functions, so the tests can choose the luck.

export type GameId = 'dice' | 'coin' | 'ball' | 'truth' | 'dare';

export const GAMES: readonly { id: GameId; label: string; icon: string }[] = [
  { id: 'dice', label: 'Roll the dice', icon: '🎲' },
  { id: 'coin', label: 'Flip a coin', icon: '🪙' },
  { id: 'ball', label: 'Magic 8 ball', icon: '🎱' },
  { id: 'truth', label: 'Truth', icon: '💬' },
  { id: 'dare', label: 'Dare', icon: '🔥' },
];

/** A game that was played, for the window. */
export interface GamePlayed {
  game: GameId;
  text: string;
  at: number;
}
export type GameResult = { ok: true; text: string } | { ok: false; reason: string };

export const DICE_SIDES = [4, 6, 8, 10, 12, 20, 100] as const;
export const DICE_MAX = 5;
export const QUESTION_MAX = 90;

export interface GamesConfig {
  /** How long a result stays in the chatbox. */
  showSec: number;
  diceSides: number;
  diceCount: number;
  ownTruths: string[];
  ownDares: string[];
  /** Leave out the ones that come with the app. */
  onlyOwn: boolean;
}

export const GAMES_DEFAULT: GamesConfig = {
  showSec: 15,
  diceSides: 6,
  diceCount: 1,
  ownTruths: [],
  ownDares: [],
  onlyOwn: false,
};

const ANSWERS = [
  'Yes, for sure',
  'Oh, definitely',
  'All signs say yes',
  'Looking good so far',
  'I would bet on it',
  'Yes, but not today',
  'Maybe. Ask me again later',
  'Too cloudy to tell',
  'You already know the answer',
  'Better not tell you now',
  'Ask the person next to you',
  'Hmm, I doubt it',
  'Do not count on it',
  'My sources say no',
  'Not a chance',
  'No, and please stop asking',
];

const TRUTHS = [
  'What was your first impression of the person on your left?',
  'What is the last thing you searched for?',
  'What song do you secretly love?',
  'What is your most embarrassing VRChat moment?',
  'Who here would you trust with your phone?',
  'What is the longest you have stayed in VR in one go?',
  'What is a rumor about you that is actually true?',
  'What is the weirdest food you really like?',
  'What is a small thing that makes you really happy?',
  'What did you want to be when you were a kid?',
  'What is the last lie you told?',
  'Which avatar do you regret using?',
  'What is something you are proud of but never talk about?',
  'What is your worst habit?',
  'Have you ever pretended to be AFK to avoid someone?',
  'What is the nicest thing a stranger ever did for you?',
  'What movie made you cry?',
  'What is your most used emoji?',
  'What is the silliest thing you are scared of?',
  'Who here makes you laugh the most?',
  'What is a skill you wish you had?',
  'What is the worst gift you ever got?',
  'What do you do when nobody is watching?',
  'What was your very first username?',
  'What would you do with a day where nobody knew you?',
  'What is your favorite memory in VRChat?',
];

const DARES = [
  'Talk in a robot voice until your next turn',
  'Give the person on your right a compliment',
  'Dance for 20 seconds with no music',
  'Sing the chorus of the last song you heard',
  'Switch to the third avatar in your favorites',
  'Do your best villain laugh',
  'Tell a joke. If nobody laughs, tell another one',
  'Act like a cat until your next turn',
  'Speak only in questions until your next turn',
  'Introduce yourself like a game show host',
  'Walk like a penguin to the nearest wall and back',
  'Let the group choose your avatar for 5 minutes',
  'Say the alphabet backwards as far as you can',
  'Pretend to be a tour guide for this world',
  'Give a 20 second speech about bananas',
  'Do a slow motion run across the room',
  'Imitate someone here until they guess who it is',
  'Whisper everything you say until your next turn',
  'Describe your day as a sports commentator',
  'Strike a hero pose and hold it for 15 seconds',
  'Make up a handshake with the person nearest to you',
  'Pretend the floor is lava for 30 seconds',
  'Talk about yourself as if you were not here',
  'Sell the nearest object to the group',
  'Beatbox for 10 seconds',
  'Freeze like a statue until someone makes you laugh',
];

const whole = (n: unknown, min: number, max: number, or: number): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : or;

const texts = (list: unknown): string[] =>
  Array.isArray(list)
    ? list.filter((t): t is string => typeof t === 'string' && t.trim() !== '').slice(0, 200)
    : [];

/** Saved settings, made safe to play with. */
export function gamesConfig(saved: Partial<GamesConfig> | undefined): GamesConfig {
  const d = GAMES_DEFAULT;
  return {
    showSec: whole(saved?.showSec, 5, 60, d.showSec),
    diceSides: whole(saved?.diceSides, 2, 1000, d.diceSides),
    diceCount: whole(saved?.diceCount, 1, DICE_MAX, d.diceCount),
    ownTruths: texts(saved?.ownTruths),
    ownDares: texts(saved?.ownDares),
    onlyOwn: saved?.onlyOwn === true,
  };
}

export class GameTable {
  /** What came up already, so nothing repeats before the rest had a turn. */
  private used = new Map<GameId, Set<string>>();

  constructor(private random: () => number = Math.random) {}

  private upTo(n: number): number {
    return Math.min(n - 1, Math.floor(this.random() * n));
  }

  private draw(game: GameId, all: readonly string[]): string {
    const used = this.used.get(game) ?? new Set<string>();
    this.used.set(game, used);
    let left = all.filter((t) => !used.has(t));
    if (left.length === 0) {
      // Everything had a turn. Start over, but not with the last one again.
      const last = [...used].pop();
      used.clear();
      left = all.length > 1 ? all.filter((t) => t !== last) : [...all];
    }
    const pick = left[this.upTo(left.length)] ?? '';
    used.add(pick);
    return pick;
  }

  /** Play it: the text for the chatbox. */
  play(game: GameId, config: Partial<GamesConfig> | undefined, question = ''): string {
    const cfg = gamesConfig(config);
    switch (game) {
      case 'dice': {
        const rolls = Array.from({ length: cfg.diceCount }, () => 1 + this.upTo(cfg.diceSides));
        const sum = rolls.reduce((a, b) => a + b, 0);
        const dice = `${cfg.diceCount > 1 ? cfg.diceCount : ''}d${cfg.diceSides}`;
        return rolls.length > 1
          ? `🎲 ${rolls.join(' + ')} = ${sum} (${dice})`
          : `🎲 Rolled a ${sum} (${dice})`;
      }
      case 'coin':
        return this.upTo(2) === 0 ? '🪙 Heads!' : '🪙 Tails!';
      case 'ball': {
        const asked = question.replace(/\s+/g, ' ').trim().slice(0, QUESTION_MAX);
        const answer = this.draw(game, ANSWERS);
        return asked ? `🎱 ${asked}\n${answer}` : `🎱 ${answer}`;
      }
      case 'truth':
        return `💬 Truth: ${this.draw(game, pool(TRUTHS, cfg.ownTruths, cfg.onlyOwn))}`;
      case 'dare':
        return `🔥 Dare: ${this.draw(game, pool(DARES, cfg.ownDares, cfg.onlyOwn))}`;
    }
  }
}

/** Yours and the ones that come with the app. "Only mine" needs some. */
function pool(ours: readonly string[], own: string[], onlyOwn: boolean): string[] {
  return onlyOwn && own.length > 0 ? own : [...ours, ...own];
}
