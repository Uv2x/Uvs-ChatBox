// What's new in each version — shown once in a window the first time the
// app opens after an update. Newest first. Every release needs an entry
// for its version (`npm test` checks it against package.json).
//
// Write for players, not developers: what they can do now, in plain words.

export interface ChangelogEntry {
  version: string;
  /** YYYY-MM-DD */
  date: string;
  changes: string[];
}

export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    version: '1.1.20',
    date: '2026-12-25',
    changes: [
      '📜 New: Activity Log. See with the date and time who joined or left your world, which worlds you went to, and your invites, boops and friend requests. Turn it on in the Features list.',
      '🟢 Have VRCX? The log then also shows when friends came online or went offline and which worlds they went to, even from before you turned it on.',
      '🔎 Click a name to see everything about one person: when they were last online, how often you met and how long you were together. You can also search, and save the log as a table for Excel.',
      '🔒 The log is only kept on your PC, and you choose for how long.',
    ],
  },
  {
    version: '1.1.19',
    date: '2026-12-24',
    changes: [
      '💌 Friend Alerts now also tells you about invites, boops and friend requests, in your headset or as a Windows notification. No login needed.',
      '👋 No more typing every name: it can tell you about everyone who joins or leaves in friends and invite worlds. For public worlds, friends who boop or invite you are put on your list by themselves.',
      '🟢 Have VRCX? Connect it on the Friend Alerts page: the app then knows all your friends, and tells you when they come online or go offline.',
      '🖋️ Fixed: your Bubble Lab look no longer comes and goes when the lyrics, your status or another line changes.',
      '📺 Everything you pick in Bubble Lab now goes on every line, not only the top one. In a full bubble it covers the start of each line. If you had picked “Just the top one”, choose it again under Letters.',
      '🔠 Small caps now works with SHOUT, Movie Title, accents and *bold* words, and wide letters no longer break in the middle of a word.',
      '✂️ When the bubble gets full, long lyrics and song names are shortened and long messages come in pages, so your look can stay. Rather keep it all in one piece? Choose it in Bubble Lab, under Shape.',
      '📏 Lines now break where VRChat breaks them, so a dash no longer ends up on a row of its own.',
      '🪟 Settings and Control no longer run off the side of the window.',
    ],
  },
  {
    version: '1.1.18',
    date: '2026-12-23',
    changes: [
      '🖋️ New: Bubble Lab. Dress up your chatbox with outfits, frames that can move or are made of your own emoji, heavy letters and as much glitch as you like, or press Surprise me. The font, text effects and Pill chatbox moved here from Settings.',
      '📄 Long messages are shown in pages instead of being cut off, and under the preview you see how full your chatbox is.',
      '🎲 New: Chatbox Games. Roll dice, flip a coin, ask the magic 8 ball, or play truth or dare with the people around you.',
      '🔄 Updates after this one install by themselves: the app closes, updates and opens again. No more setup pages.',
      '🔔 Notifications in your headset have a new look: a speech bubble with its own colour for each kind. Pick its place and size under VR Notifications.',
      '💧 New: a water break. In SteamVR you get a reminder to drink every 30 minutes. Change the time or turn it off under VR Notifications.',
      '🔌 VRChat now finds the app by itself, so mute, AFK and avatar signals should also arrive while another OSC app is open.',
    ],
  },
  {
    version: '1.1.17',
    date: '2026-12-22',
    changes: [
      '⚙️ The app now runs on a much newer engine (Electron 45), with years of security and stability fixes. Your settings stay as they are.',
    ],
  },
  {
    version: '1.1.16',
    date: '2026-12-22',
    changes: [
      '🧹 Avatar Counters is gone: its page, its chatbox line and its saved counts. Everything else stays as you set it.',
      '⚡ The app’s window does far less work when your avatar sends lots of signals.',
      '🩹 If the window ever freezes, it starts again by itself, and it no longer stays running after you quit.',
    ],
  },
  {
    version: '1.1.15',
    date: '2026-12-22',
    changes: [
      '🪩 New: Quiet in Clubs. In club worlds your song leaves the chatbox and Music Through Mic stops, so you don’t play over the DJ. It all comes back when you leave.',
      '⌨️ New: keyboard shortcuts to dictate, clear the chatbox, pause everything or run any of your voice commands. Set them on the Voice & Shortcuts page.',
      '🗺️ World & Players has its own page: show the world you’re in and how many people are there.',
      '🔧 Many fixes: the live timer and half-typed text stay when you switch tabs, slow update speeds keep your text up and your lines taking turns, Undo only takes back your last message, and live updates stay off after Stop.',
    ],
  },
  {
    version: '1.1.14',
    date: '2026-12-22',
    changes: [
      '🧹 A big fix-up release. Your settings are now saved safely: no lost scheduled messages, no profile jumping back, and a damaged settings file is restored from a backup.',
      '💊 The Pill Chatbox is back! With one line of text, the bubble is almost half as tall. Turn it on in Settings, under Chatbox. It’s a trick, so a VRChat update could stop it again.',
      '💬 New messages show right away, even with several pins. Clear also removes your pins, scheduled messages no longer replace each other, and you’re told when a message wasn’t sent.',
      '🎵 Live lyrics follow pause, skip and sped-up songs. The app also warns you before quitting if VRChat is using the virtual cable as your mic.',
      '🗣️ Voice Commands can now set a status, switch profile, clear the chatbox and more. Low-battery alerts in VR work without live updates.',
      '👀 Easier to read and use: clear button text in every theme, a bigger VR layout, and everything works with the keyboard.',
    ],
  },
  {
    version: '1.1.13',
    date: '2026-12-21',
    changes: [
      '🎶 New: Music Through Mic. Play Spotify and people near you in VRChat hear it with your voice. Only Spotify is sent, not your game or other apps, and nothing needs installing.',
      '🎚️ Set how loud the music is for others, and it dips automatically while you talk so people can still hear you.',
      '💡 For the best sound, turn off Noise Suppression in VRChat’s Audio & Voice settings. Uses the same mic and virtual cable as Movement Sounds.',
      '🔊 Movement Sounds and the music share one mic mix with a limiter, so loud sounds don’t crackle.',
    ],
  },
  {
    version: '1.1.12',
    date: '2026-12-21',
    changes: [
      '🧹 A fix-up release: every feature was checked and about 50 problems were fixed.',
      '🎵 With live lyrics on, the weather, battery and clip lines no longer flicker, and the chatbox isn’t sent twice. Lyrics follow seeks and repeats, and clear during instrumental breaks.',
      '🥽 VR notifications and the VR overlay no longer open SteamVR by themselves; the overlay shows up once you start SteamVR.',
      '🎙️ Whisper works from the mic button and the overlay’s Dictate button, silence is no longer sent, and voice commands aren’t typed into the chatbox too.',
      '⌨️ Typing in a settings box no longer sends a chatbox update for every key.',
      '🔇 “Muted” shows straight away. The session timer, AFK, timezones (you can enter your own), Ping in the second row, network speed, Quest charging and battery warnings were fixed too.',
    ],
  },
  {
    version: '1.1.11',
    date: '2026-12-20',
    changes: [
      '🖥️ PC Components shows your real graphics card, even with Quest Link or Virtual Desktop installed, and the GPU no longer drops out of the line when it’s idle.',
      '💾 VRAM now shows how much is in use, like “VRAM 4.9/16GB”, and model names are shorter (“Ryzen 7 9800X3D”, “RTX 5060 Ti”).',
      '⚡ Reading your PC stats is much lighter: one small helper instead of a dozen programs starting every few seconds.',
    ],
  },
  {
    version: '1.1.10',
    date: '2026-12-20',
    changes: [
      '📶 New Ping line: shows your ping in the chatbox, like “📶 152ms”. It follows the region of the VRChat instance you’re in (US West, US East, Europe or Japan), so the number lands close to what VRChat shows. You can also time your internet connection or a server of your own. Turn it on under Features → Ping.',
    ],
  },
  {
    version: '1.1.9',
    date: '2026-12-16',
    changes: [
      '🎙️ Movement Sounds can play through your mic, so other players hear them along with your voice. Pick “Through my mic” on the Movement Sounds page, then set VRChat’s microphone to the virtual cable it names. If you have Steam, its Steam Streaming Microphone works, nothing to install.',
    ],
  },
  {
    version: '1.1.8',
    date: '2026-12-15',
    changes: [
      '🔮 New Prism theme: frosted glass over a slowly moving aurora, with a floating menu bar. You can turn off Aurora motion in Settings.',
      '🥂 New Maison theme: warm black with brushed gold and a soft film grain, and its own layout for Control, Status, Now Playing and Settings.',
      '🧹 Fewer look-alike themes: Midnight Ink, Paper, Royal, Cyber Lime, Vaporwave, VRCOSC Dark and VRCOSC Light are gone. If you used one, the app switches you to the closest theme that is left.',
    ],
  },
  {
    version: '1.1.7',
    date: '2026-12-14',
    changes: [
      '👋 Friend Alerts: the people from your session now sit in a scrollable box, and the list shows everyone you met, not just the last 30.',
    ],
  },
  {
    version: '1.1.6',
    date: '2026-12-14',
    changes: [
      "👣 Movement Sounds: pick a sound for walking, running, jumping, landing, sitting and crouching — or for your avatar's own toggles — and it plays as you move in VRChat. Play it in your headphones, or through a virtual audio cable so others hear it too (Features → Movement Sounds).",
    ],
  },
  {
    version: '1.1.5',
    date: '2026-12-13',
    changes: [
      '✨ A new look: the Noir theme — warm black, champagne gold, elegant serif headings and thin line icons. Pick it in Theme (there is a light Ivory version too).',
      '🎨 Every theme gets calmer cards, buttons, switches and a clearer Control screen.',
      '🧭 Feature pages are redesigned: the on/off switch, chatbox order and template sit at the top, with settings grouped side by side below. The Status tab is reorganized the same way.',
    ],
  },
  {
    version: '1.1.4',
    date: '2026-12-13',
    changes: [
      '📊 Session Recap: when VRChat closes, see how long you played, the worlds you visited, the people you met and the songs you heard. Past sessions are kept on your PC (Features → Session Recap).',
      '👋 Friend Alerts: get a heads-up in your headset when someone on your list joins your instance — or a Windows notification when you play on desktop (Features → Friend Alerts).',
      '🆕 This window: after each update, the app tells you what changed.',
    ],
  },
  {
    version: '1.1.3',
    date: '2026-12-08',
    changes: [
      '💬 Discord presence: click a token to add it, see a live preview of what Discord will show, and every token now fills in.',
    ],
  },
  {
    version: '1.1.2',
    date: '2026-11-22',
    changes: [
      '🧹 Calmer Control tab and Settings grouped into five tabs.',
      '🎵 Now Playing reads your music faster and lighter.',
      '🤖 AI lines use Claude Opus 5.5.',
      '🛡️ Export settings can no longer overwrite other files.',
      '🗑️ Removed the Pill Chatbox — VRChat’s October update stopped it from working.',
    ],
  },
];

/** -1 / 0 / 1 comparing dotted versions ("1.10.0" > "1.9.2"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pb = b.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** The newest notes up to `current` (the "What's new" button in Settings). */
export function recentChanges(current: string, count = 3): ChangelogEntry[] {
  return CHANGELOG.filter((e) => !current || compareVersions(e.version, current) <= 0).slice(
    0,
    count,
  );
}

/** The entries to show on startup.
 *  - fresh install: nothing (the welcome tour covers it)
 *  - updated from a version that predates this window: just the current one
 *  - otherwise: everything newer than `lastSeen`, up to `current` */
export function whatsNew(
  lastSeen: string | undefined,
  current: string,
  freshInstall: boolean,
): ChangelogEntry[] {
  if (freshInstall || lastSeen === current) return [];
  const upTo = CHANGELOG.filter((e) => compareVersions(e.version, current) <= 0);
  if (!lastSeen) return upTo.slice(0, 1);
  return upTo.filter((e) => compareVersions(e.version, lastSeen) > 0);
}
