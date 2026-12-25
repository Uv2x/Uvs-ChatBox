import { app } from 'electron';
import { promises as fs } from 'fs';
import path from 'path';
import log from 'electron-log';
import type { AppSettings } from '../shared/types';
import { opened, sealText, sealed, windowsVault, type Vault } from './secretKey';
import { CLUB_DEFAULT } from '../shared/clubs';
import { GAMES_DEFAULT, gamesConfig } from '../shared/games';
import { LAB_DEFAULT, labConfig } from '../shared/bubbleLab';
import { WATER_DEFAULT, waterConfig } from '../shared/water';

const DEFAULTS: AppSettings = {
  osc: {
    ip: '127.0.0.1',
    port: 9000,
    listenPort: 9001,
    sendImmediately: true,
    playSound: false,
    target: 'both',
  },
  modules: [
    { id: 'audiostatus', enabled: true, order: 0, template: '{status}' },
    { id: 'afk', enabled: false, order: 1, template: '{status} ({idle}m)' },
    { id: 'custom', enabled: false, order: 2, template: '{custom}' },
    { id: 'media', enabled: true, order: 3, template: '🎵 {title} — {artist}' },
    { id: 'clock', enabled: true, order: 4, template: '🕐 {time}' },
    { id: 'timezone', enabled: false, order: 5, template: '🌍 {label} {time} {icon}' },
    // Single combined PC line. The pcComponents.showNames toggle controls
    // whether CPU/GPU model names are interpolated; the formatter injects
    // empty strings for {cpuName}/{gpuName} when showNames is false, so the
    // same template works for both modes.
    {
      id: 'pcComponents',
      enabled: false,
      order: 7,
      template:
        '🖥️ {cpuName} {cpuLoad}% | {gpuName} {gpuLoad}% | RAM {ramUsed}/{ramTotal}GB | VRAM {vramTotal}GB',
    },
    { id: 'network', enabled: false, order: 8, template: '↓{netDown} ↑{netUp} Mbps' },
    // VRChat output-log line. Tokens: {world}, {instanceType}, {playerCount},
    // {lastJoin}, {lastLeave}, {avatar}. Disabled by default — enable along
    // with vrchatLog.enabled in Settings for it to populate.
    {
      id: 'vrchat',
      enabled: false,
      order: 9,
      template: '🌐 {world} ({instanceType}) · 👥 {playerCount}',
    },
    // VRCOSC-style modules.
    { id: 'weather', enabled: false, order: 10, template: '🌤️ {city} {temp}° {desc}' },
    { id: 'battery', enabled: false, order: 12, template: '{devices}' },
    { id: 'session', enabled: false, order: 13, template: '⏱️ in VR {session}' },
    // Round trip to the VRChat instance's region (main/ping.ts).
    { id: 'ping', enabled: false, order: 14, template: '📶 {ping}ms' },
  ],
  updateIntervalSec: 3,
  clock24h: true,
  customText: '',
  audioStatus: {
    notify: true,
    mutedLabel: '🔇 Muted',
    unmutedLabel: '🔊 Unmuted',
    deafLabel: '🙉 Deafened',
  },
  afk: {
    thresholdSec: 180,
    label: '💤 AFK',
    // VRCOSC-style: prefer VRChat's own /avatar/parameters/AFK signal when
    // we see it; fall back to Win32 idle detection if VRChat AFK never
    // arrives (e.g. avatar without the AFK param). 'auto' is the safe default.
    source: 'auto' as const,
  },

  weather: {
    enabled: false,
    query: '',
    unit: 'C' as const,
  },

  voiceCommands: {
    enabled: false,
    wakeWord: 'uvy',
    commands: [
      { id: 'vc_afk', match: 'set status afk', actions: [{ kind: 'setStatus', statusId: 'afk' }] },
      {
        id: 'vc_busy',
        match: 'set status busy',
        actions: [{ kind: 'setStatus', statusId: 'busy' }],
      },
      { id: 'vc_clear', match: 'clear chatbox', actions: [{ kind: 'clearChatbox' }] },
    ],
  },

  hotkeys: {},
  clubQuiet: CLUB_DEFAULT,
  games: GAMES_DEFAULT,
  bubbleLook: LAB_DEFAULT,
  water: WATER_DEFAULT,

  chatboxClips: {
    enabled: false,
    tickSec: 4,
    clips: [],
  },

  // Whisper STT (offline). Default OFF; user picks engine in the Whisper
  // panel and downloads a model. 'uwp' stays the legacy engine.
  sttEngine: 'uwp' as const,
  whisper: {
    binPath: '',
    modelPath: '',
    modelChoice: 'tiny.en' as const,
    language: 'auto',
  },
  timezones: [
    { zone: 'America/New_York', label: 'US East' },
    { zone: 'Europe/Berlin', label: 'EU' },
    { zone: 'Asia/Tokyo', label: 'JP' },
  ],
  timezoneCycleSec: 6,
  pcComponents: {
    showNames: true,
    showCpu: true,
    showGpu: true,
    showRam: true,
    showVram: true,
  },
  appearance: {
    theme: 'noir',
    backgroundData: '',
    backgroundOpacity: 0.35,
    backgroundBlur: 3,
  },

  // ===== Phase 1+ automation suite defaults =====
  statuses: [
    { id: 'available', label: 'Available', icon: '🟢' },
    { id: 'afk', label: 'AFK', icon: '💤', text: '💤 AFK' },
    { id: 'busy', label: 'Busy', icon: '⛔', text: '⛔ Busy' },
    { id: 'talking', label: 'Talking', icon: '🗣️', text: '🎤 Talking' },
    { id: 'sleeping', label: 'Sleeping', icon: '😴', text: '😴 Sleeping — see you tomorrow' },
    { id: 'gaming', label: 'Gaming', icon: '🎮', text: '🎮 In Game' },
    { id: 'vrchatVR', label: 'VRChat (VR)', icon: '🥽', text: '🥽 In VRChat (VR)' },
    { id: 'vrchatDesktop', label: 'VRChat (Desktop)', icon: '🖥️', text: '🖥️ In VRChat (Desktop)' },
    { id: 'music', label: 'Music', icon: '🎵', text: '🎵 Listening to music' },
    // Extra pre-made statuses (VRChat-flavored). New ids are auto-injected
    // into existing users' saved settings by merge(), so everyone gets them.
    { id: 'chilling', label: 'Chilling', icon: '😎', text: '😎 Just chilling' },
    { id: 'vibing', label: 'Vibing', icon: '🎧', text: '🎧 Vibing' },
    { id: 'brb', label: 'BRB', icon: '🏃', text: '🏃 BRB' },
    { id: 'lurking', label: 'Lurking', icon: '👀', text: '👀 Lurking' },
    { id: 'newfriends', label: 'New Friends', icon: '🤝', text: '🤝 New friends welcome!' },
    { id: 'cuddles', label: 'Cuddles', icon: '🫂', text: '🫂 Cuddle pile' },
    { id: 'photo', label: 'Photography', icon: '📸', text: '📸 Taking photos' },
    { id: 'exploring', label: 'Exploring', icon: '🗺️', text: '🗺️ Exploring worlds' },
    { id: 'dancing', label: 'Dancing', icon: '💃', text: '💃 Dancing' },
    { id: 'karaoke', label: 'Karaoke', icon: '🎶', text: '🎶 Karaoke night' },
    { id: 'movie', label: 'Movie Night', icon: '🍿', text: '🍿 Movie night' },
    { id: 'eating', label: 'Eating', icon: '🍔', text: '🍔 Eating — brb' },
    { id: 'drink', label: 'Getting a Drink', icon: '☕', text: '☕ Getting a drink' },
    { id: 'working', label: 'Working', icon: '💼', text: '💼 Working' },
    { id: 'studying', label: 'Studying', icon: '📚', text: '📚 Studying' },
    { id: 'tired', label: 'Tired', icon: '🥱', text: '🥱 Tired' },
    { id: 'dnd', label: 'Do Not Disturb', icon: '🚫', text: '🚫 Do Not Disturb' },
    { id: 'meditating', label: 'Meditating', icon: '🧘', text: '🧘 Meditating' },
  ],
  profiles: [
    {
      id: 'pc',
      name: 'PC',
      osc: { ip: '127.0.0.1', port: 9000, listenPort: 9001 },
      defaultStatusId: 'available',
    },
    {
      id: 'quest',
      name: 'Quest',
      osc: { ip: '127.0.0.1', port: 9000, listenPort: 9001 },
      defaultStatusId: 'available',
    },
  ],
  activeProfileId: 'pc',
  // Quick/smart phrases feature removed — no seeded phrases.
  phrases: [],
  folders: [
    { id: 'f_greetings', name: 'Greetings', color: '#46f0c8' },
    { id: 'f_status', name: 'Status', color: '#ff8fb3' },
  ],
  safety: {
    enabled: true,
    globalRatePerSec: 3,
    defaultCooldownMs: 1500,
    dedupeWindowMs: 1000,
  },
  refreshLoop: {
    enabled: false,
    intervalSec: 11,
  },
  // Start/stop the live loop with VRChat.exe. Off by default — opt in from
  // Settings so users who target a remote Quest (no local VRChat.exe) are
  // never surprised by it.
  autoStartWithVrchat: false,
  // SteamVR in-headset toasts. Off by default (PCVR-only feature).
  vrNotifications: {
    enabled: false,
    onStatusChange: true,
    onLowBattery: true,
    lowBatteryPct: 20,
    durationSec: 6,
  },
  // Discord Rich Presence. Off by default (needs a user-created client id).
  discord: {
    enabled: false,
    clientId: '',
    details: 'In VRChat',
    state: '{status}',
    showElapsed: true,
    largeImageKey: '',
    largeImageText: "Uv's Chat Box",
  },
  // SteamVR control overlay. Off by default (PCVR-only feature).
  vrOverlay: {
    enabled: false,
    statusIds: [],
    mode: 'dashboard' as const,
    hand: 'left' as const,
    sizeCm: 22,
    tiltDeg: -50,
    upCm: 2,
    fwdCm: 6,
    rightCm: 0,
  },
  state: {
    currentStatusId: 'available',
    activePhraseId: null,
    lastSentText: '',
    lastSentAt: 0,
    variables: { name: 'friend' },
  },
  ui: {
    launchMode: 'desktop',
    compact: false,
    oled: false,
    acrylic: false,
    minimalUi: false,
    // Default OFF: clicking X quits the app outright. Leaving this ON was
    // the cause of repeated "cannot be closed / failed to uninstall"
    // install-lock errors — the app kept running in the tray and locked
    // its own .exe. Users who want background operation can opt in via
    // Settings → Background Operation.
    closeToTray: false,
  },
  autoResponder: {
    enabled: false,
    onMute: false,
    message: '💤 User is currently AFK',
  },
  featureToggles: {
    hotkeys: true,
    connectionMonitor: true,
    history: true,
  },
  activePersonaId: 'chill',
  liveLyrics: {
    enabled: false,
    romaji: false,
    translate: false,
    translateLang: 'en',
    // Lyric chatbox updates at most every 2s — steady, and safely under
    // VRChat's chatbox rate limit (bursts of fast sends get dropped).
    intervalSec: 2,
  },
  // Markdown-ish Unicode text effects (*bold* _italic_ ~strike~). Off by default.
  chatboxMarkdown: false,
  pill: { enabled: false, way: 'a' },
  // Now-Playing progress bar style/width for the {bar}/{time} media tokens.
  mediaProgress: { style: 'knob' as const, width: 8 },
  // Scheduled status-by-time entries — empty by default.
  scheduledStatuses: [],
  // Auto-translate outgoing chatbox text. Disabled by default; user enables
  // and picks a target language (e.g. 'en', 'ja').
  translate: { enabled: false, targetLang: 'en', mode: 'replace' as const },
  // Simple Mode hides advanced UI; default OFF (full UI).
  simpleMode: false,
  // Saved manual messages — persisted for reuse across restarts.
  savedMessages: [],
  // Multi-line / secondary cycler. When enabled, the live loop composes a
  // SECOND line (separated by \n in the chatbox payload) that rotates
  // through the chosen module ids at a faster interval than the main line.
  // Useful for showing e.g. HR/clock/time alongside the slower main row.
  secondaryCycle: {
    enabled: false,
    intervalSec: 4,
    moduleIds: ['clock', 'audiostatus'],
  },
  // VRChat output-log integration. When enabled, main starts VrchatLog
  // which tails the newest %LOCALAPPDATA%Low\VRChat\...\output_log_*.txt
  // and exposes {world}, {instanceType}, {playerCount}, {lastJoin},
  // {lastLeave}, {avatar} as template tokens for any module.
  vrchatLog: {
    enabled: false,
  },
  // Headset/desktop alert when someone on the list joins your instance.
  friendAlerts: {
    enabled: false,
    names: [] as string[],
    onLeave: true,
    joins: true,
    who: 'auto' as const,
    autoAdd: true,
    skip: [] as string[],
    invites: true,
    inviteRequests: true,
    friendRequests: true,
    boops: true,
    vrcx: { enabled: false, online: true, offline: true, who: 'all' as const },
  },
  // Who came online, who joined, which worlds, with the time. This PC only.
  activityLog: { enabled: false, days: 30 },
  // Sounds for walking, running, jumping… read from VRChat over OSC.
  motionSounds: {
    enabled: false,
    volume: 0.8,
    outputDeviceId: '',
    runSpeed: 3,
    sounds: {},
    custom: [] as { param: string }[],
  },
  // Spotify mixed into the mic VRChat hears (same mic + cable as above).
  micMusic: { enabled: false, volume: 0.3, duck: true },
  // Per-session summary (time, worlds, people, songs) + local history.
  sessionRecap: { enabled: false, notify: true },
  // What the 📶 {ping} line times: the instance's region by default.
  ping: { mode: 'region' as const, host: '' },
  // Anthropic / Claude AI client. OFF by default — costs money. User
  // enables in Settings → AI by pasting an API key. Default model is
  // opus-4-7 (per Claude API skill guidance); haiku-4-5 is the cheap
  // alternative the Settings UI exposes.
  ai: {
    enabled: false,
    apiKey: '',
    model: 'claude-opus-5-5',
    persona:
      'Casual, friendly, a bit playful. Likes emoji but uses them sparingly. Concise — never more than one short sentence.',
  },
  // Unicode font transform applied to every outgoing chatbox send.
  // 'plain' = no transform; 'thin' = Mathematical Sans-Serif (the
  // Magic-Chatbox-style thin look in VRChat's chatbox). User picks from
  // Settings → Chatbox Font. Default stays 'plain' so legacy users see
  // no change after upgrading.
  // Unicode font style for outgoing chatbox text. Default 'plain' = no
  // transform. Other options: 'small-caps', 'fullwidth'.
  chatboxFont: 'plain',
  // External-chatbox mode: when true, all /chatbox/input sends are
  // suppressed so another tool (e.g. Magic Chatbox) can own the in-VRChat
  // chatbox display. Avatar parameters, status, AI, monitoring all keep
  // working. Default false.
  externalChatbox: false,
  oscQuery: true,
  // Pinning manual sends: ON by default per user request. Every text the
  // user types into the manual textarea + sends is also injected as a
  // prepended chatbox line on each live tick, so it doesn't disappear
  // after VRChat's ~20s auto-clear.
  pinSentMessages: true,
  // Rotate pinned items one at a time instead of stacking. Default ON.
  pinRotate: true,
  pinRotateSec: 5,
  // Random pin order each rotation. Default OFF (sequential round-robin).
  pinShuffle: false,
  // Max simultaneous pinned statuses. Default 10 per user request.
  pinStatusMax: 10,
  // Max simultaneous pinned manual messages. Default 10. LRU eviction.
  pinManualMax: 10,
};

/** Older settings.json files still carry the keys of features that were
 *  removed (Macros & Timelines, Status Relay, Pill Chatbox, Streamer mode,
 *  the unused AI switches, the second AFK timer, Avatar Counters). Strip them on load so they
 *  don't linger forever. Also drops the default "Streaming" status (only if
 *  unchanged) and moves anyone on the removed Streamer persona to Chill. */
/** Old model ids (from earlier versions' dropdown) → current equivalents. */
function currentModel(model: string): string {
  const renamed: Record<string, string> = {
    'claude-opus-4-7': 'claude-opus-5-5',
    'claude-sonnet-4-6': 'claude-sonnet-5-5',
    'claude-haiku-4-5': 'claude-haiku-5-5',
  };
  return renamed[model] ?? model;
}

function dropRemovedFeatures(s: AppSettings): AppSettings {
  const strip = <T extends object>(obj: T, keys: string[]): T => {
    const copy = { ...obj } as Record<string, unknown>;
    for (const k of keys) delete copy[k];
    return copy as T;
  };
  const statuses = s.statuses.filter((st) => !(st.id === 'streaming' && st.text === '🔴 Live'));
  const streamingGone = statuses.length !== s.statuses.length;
  return {
    ...strip(s, [
      'macros',
      'timelines',
      'relay',
      'chatboxPill',
      'pillMethod',
      'avatarCounters',
      'counterValues',
    ]),
    statuses,
    state: streamingGone
      ? {
          ...s.state,
          currentStatusId:
            s.state.currentStatusId === 'streaming' ? 'available' : s.state.currentStatusId,
          pinnedItems: (s.state.pinnedItems ?? []).filter((p) => p.key !== 'status:streaming'),
        }
      : s.state,
    activePersonaId: s.activePersonaId === 'streamer' ? 'chill' : s.activePersonaId,
    ui: strip(s.ui, ['streamer']),
    autoResponder: strip(s.autoResponder, ['afterMin']),
    featureToggles: strip(s.featureToggles, [
      'quickPhrases',
      'macros',
      'timelines',
      'refreshLoop',
      'autoResponder',
    ]),
    ...(s.ai
      ? { ai: { ...strip(s.ai, ['features', 'wakeWord']), model: currentModel(s.ai.model) } }
      : {}),
  };
}

/** May Export settings write to this path? Only when the file doesn't exist
 *  yet or is itself a settings export (has the osc + modules keys) — never
 *  some other file the save dialog happened to show. */
export async function isReplaceableSettingsFile(file: string): Promise<boolean> {
  let raw: string;
  try {
    raw = await fs.readFile(file, 'utf-8');
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT';
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && 'osc' in parsed && 'modules' in parsed;
  } catch {
    return false;
  }
}

/** Automatic backups: at most one per this long, so an afternoon of small
 *  edits can't push every older one out. */
const BACKUP_EVERY_MS = 10 * 60_000;
/** Kept: the newest ones, plus the last one of each recent day. */
const BACKUPS_KEEP = 20;
const BACKUP_DAYS_KEEP = 14;

/** What happened when settings.json couldn't be read at startup. */
export interface SettingsRecovery {
  /** unreadable = another program has it open; it's probably fine. Nothing
   *  was replaced, and saving now would overwrite it. */
  reason: 'damaged' | 'missing' | 'unreadable';
  /** Backup used instead; null = none was usable, so defaults. */
  backup: string | null;
  /** Where the damaged file was kept (null when it couldn't be moved). */
  damaged: string | null;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const errCode = (e: unknown): string => (e as NodeJS.ErrnoException)?.code ?? '';
/** Windows answers with these while antivirus or a sync tool has the file. */
const isBusy = (e: unknown): boolean => ['EPERM', 'EACCES', 'EBUSY'].includes(errCode(e));

/** Local time as YYYYMMDD-HHMMSS, for file names that sort by age. */
function timeStamp(d = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-` +
    `${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`
  );
}

/** The settings in a file's text. Throws when it isn't a settings file. */
function parseSettings(raw: string): Partial<AppSettings> {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('not a settings object');
  }
  return parsed as Partial<AppSettings>;
}

/** Backup names to delete, given all of them. */
export function staleBackups(names: string[]): string[] {
  const newestFirst = names
    .filter((n) => n.startsWith('settings-') && n.endsWith('.json'))
    .sort()
    .reverse();
  const keep = new Set(newestFirst.slice(0, BACKUPS_KEEP));
  const days = new Set<string>();
  for (const n of newestFirst) {
    const day = n.slice('settings-'.length, 'settings-'.length + 8);
    if (days.has(day)) continue;
    if (days.size >= BACKUP_DAYS_KEEP) break;
    days.add(day);
    keep.add(n);
  }
  return newestFirst.filter((n) => !keep.has(n));
}

export class SettingsStore {
  private file: string;
  private cache: AppSettings = DEFAULTS;
  /** Unsaved changes, and the write in progress. One write at a time. */
  private dirty = false;
  private writing: Promise<void> | null = null;
  private lastBackupAt = 0;
  /** What is on disk now (as far as we know). */
  private onDisk: AppSettings | null = null;
  /** Set when load() had to repair something; shown to the user once. */
  recovery: SettingsRecovery | null = null;

  constructor(private readonly vault: Vault = windowsVault) {
    this.file = path.join(app.getPath('userData'), 'settings.json');
  }

  async load(): Promise<AppSettings> {
    this.recovery = null;
    let raw: string;
    try {
      raw = await this.readFile();
    } catch (e) {
      this.cache = this.normalize({});
      if (errCode(e) === 'ENOENT') {
        // First start, unless there are backups: then the file got lost.
        return (await this.listBackups()).length ? this.recover('missing', null) : this.cache;
      }
      log.error('[settings] settings.json could not be read:', e);
      this.recovery = { reason: 'unreadable', backup: null, damaged: null };
      return this.cache;
    }
    try {
      this.cache = this.normalize(opened(parseSettings(raw), this.vault));
      this.onDisk = this.cache;
      // From a version that stored the AI key as plain text.
      if (sealText(raw, this.vault) !== raw) {
        this.save(this.cache).catch((e) => log.error('[settings] save failed:', e));
      }
      await this.sealBackups();
      return this.cache;
    } catch (e) {
      log.error('[settings] settings.json is damaged:', e);
      // Keep the damaged file: it may still hold something worth saving.
      const kept = path.join(path.dirname(this.file), `settings.damaged-${timeStamp()}.json`);
      const moved = await fs.rename(this.file, kept).then(
        () => true,
        () => false,
      );
      return this.recover('damaged', moved ? kept : null);
    }
  }

  /** Fall back to the newest usable backup, else to defaults, and write that
   *  down now, so closing the app doesn't lose it again. */
  private async recover(
    reason: SettingsRecovery['reason'],
    damaged: string | null,
  ): Promise<AppSettings> {
    this.recovery = { reason, backup: null, damaged };
    this.cache = this.normalize({});
    const names = (await this.listBackups()).map((b) => b.name).sort();
    for (const name of names.reverse()) {
      const restored = await this.readBackup(name);
      if (!restored) continue;
      // Messages due by now were most likely sent already: don't repeat them.
      const scheduled = (restored.scheduled ?? []).filter((m) => m.fireAt > Date.now());
      this.cache = { ...restored, scheduled };
      this.recovery.backup = name;
      break;
    }
    log.warn(`[settings] ${reason}: using ${this.recovery.backup ?? 'defaults'}`);
    await this.save(this.cache).catch((e) => log.error('[settings] save failed:', e));
    return this.cache;
  }

  private async readFile(): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fs.readFile(this.file, 'utf-8');
      } catch (e) {
        if (!isBusy(e) || attempt >= 20) throw e;
        await wait(250);
      }
    }
  }

  /** Fill in defaults and carry over settings from older versions. Every
   *  file read from disk goes through this. */
  normalize(saved: Partial<AppSettings>): AppSettings {
    return dropRemovedFeatures(this.merge(DEFAULTS, saved));
  }

  /** Store new settings. Takes effect at once for get(); resolves when they
   *  are on disk. Calls during a write are combined into the next one. */
  save(settings: AppSettings): Promise<void> {
    this.cache = settings;
    this.dirty = true;
    this.writing ??= this.writeAll();
    return this.writing;
  }

  /** Resolves when nothing is left to write (used when quitting). A save that
   *  failed gets one more try. */
  async flushed(): Promise<void> {
    while (this.writing) await this.writing.catch(() => {});
    if (this.dirty) await this.save(this.cache).catch(() => {});
  }

  private async writeAll(): Promise<void> {
    try {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      while (this.dirty) {
        this.dirty = false;
        const settings = this.cache;
        try {
          await this.autoBackup(settings);
          await this.replaceFile(JSON.stringify(sealed(settings, this.vault), null, 2));
          this.onDisk = settings;
        } catch (e) {
          this.dirty = true; // still unsaved: the next save or quitting retries
          if (this.cache === settings) throw e;
        }
      }
    } finally {
      this.writing = null;
    }
  }

  /** Write next to the file, then swap it in: a crash or power cut leaves
   *  either the old file or the new one, never half of one. */
  private async replaceFile(json: string): Promise<void> {
    const tmp = `${this.file}.tmp`;
    const handle = await fs.open(tmp, 'w');
    try {
      await handle.writeFile(json, 'utf-8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    for (let attempt = 0; ; attempt++) {
      try {
        await fs.rename(tmp, this.file);
        return;
      } catch (e) {
        if (!isBusy(e) || attempt >= 10) throw e;
        await wait(50);
      }
    }
  }

  /** Is this name mentioned in any backup or damaged file kept here? Going
   *  back to one of those must find its sound files still there. */
  async keptFilesMention(name: string): Promise<boolean> {
    const dir = path.dirname(this.file);
    const damaged = (await fs.readdir(dir)).filter((n) => n.startsWith('settings.damaged-'));
    const files = [
      ...damaged.map((n) => path.join(dir, n)),
      ...(await this.listBackups()).map((b) => path.join(this.backupsDir(), b.name)),
    ];
    for (const f of files) if ((await fs.readFile(f, 'utf-8')).includes(name)) return true;
    return false;
  }

  /** Backup directory path. */
  backupsDir(): string {
    return path.join(path.dirname(this.file), 'backups');
  }

  /** Before a save: keep the settings as they were, unless one was kept
   *  recently or only the live state (last message, pins) changed. */
  private async autoBackup(next: AppSettings): Promise<void> {
    if (Date.now() - this.lastBackupAt < BACKUP_EVERY_MS) return;
    const settingsOnly = (s: AppSettings) => JSON.stringify({ ...s, state: null });
    if (this.onDisk && settingsOnly(this.onDisk) === settingsOnly(next)) return;
    await this.backupFile();
  }

  /** Keep a copy of the current settings now (before a reset, an import or
   *  a restore replaces them). */
  async backupNow(): Promise<void> {
    await this.flushed();
    await this.backupFile();
  }

  /** Copy settings.json into the backups folder and drop old ones. Never
   *  throws: a failed backup must not block a save. */
  private async backupFile(): Promise<void> {
    try {
      const raw = await fs.readFile(this.file, 'utf-8');
      const dir = this.backupsDir();
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(
        path.join(dir, `settings-${timeStamp()}.json`),
        sealText(raw, this.vault),
        'utf-8',
      );
      this.lastBackupAt = Date.now();
      for (const stale of staleBackups(await fs.readdir(dir))) {
        await fs.unlink(path.join(dir, stale)).catch(() => {});
      }
    } catch (e) {
      if (errCode(e) !== 'ENOENT') log.warn('[settings] backup failed:', e);
    }
  }

  /** Encrypt the AI key in backups made before it was stored encrypted. */
  private async sealBackups(): Promise<void> {
    for (const b of await this.listBackups()) {
      const file = path.join(this.backupsDir(), b.name);
      try {
        const raw = await fs.readFile(file, 'utf-8');
        const safe = sealText(raw, this.vault);
        if (safe === raw) continue;
        await fs.writeFile(`${file}.tmp`, safe, 'utf-8');
        const when = new Date(b.mtime); // the list is sorted by it
        await fs.utimes(`${file}.tmp`, when, when);
        await fs.rename(`${file}.tmp`, file);
      } catch (e) {
        log.warn(`[settings] ${b.name} could not be updated:`, e);
      }
    }
  }

  /** List backup file basenames newest-first. */
  async listBackups(): Promise<{ name: string; mtime: number; size: number }[]> {
    const dir = this.backupsDir();
    try {
      const names = await fs.readdir(dir);
      const items: { name: string; mtime: number; size: number }[] = [];
      for (const n of names) {
        if (!n.startsWith('settings-') || !n.endsWith('.json')) continue;
        try {
          const st = await fs.stat(path.join(dir, n));
          items.push({ name: n, mtime: st.mtimeMs, size: st.size });
        } catch {
          /* skip */
        }
      }
      items.sort((a, b) => b.mtime - a.mtime);
      return items;
    } catch {
      return [];
    }
  }

  /** Load a backup by basename — used by the Settings UI's restore button.
   *  Returns the parsed AppSettings; caller is expected to then call save()
   *  to make it active. */
  async readBackup(name: string): Promise<AppSettings | null> {
    if (!/^settings-[\w-]+\.json$/.test(name)) return null;
    try {
      const raw = await fs.readFile(path.join(this.backupsDir(), name), 'utf-8');
      return this.normalize(opened(parseSettings(raw), this.vault));
    } catch {
      return null;
    }
  }

  get(): AppSettings {
    return this.cache;
  }

  /** Wipe settings.json back to factory defaults. The settings from before
   *  are kept as a backup, so this stays recoverable. */
  async reset(): Promise<AppSettings> {
    await this.backupNow();
    const fresh = this.normalize({});
    await this.save(fresh);
    return fresh;
  }

  private merge(base: AppSettings, over: Partial<AppSettings>): AppSettings {
    // Migrate older settings.json files that still have legacy module ids
    // (cpu, gpu, ram, instance). We drop them — they're replaced by the
    // single pcComponents module — and inject pcComponents if missing.
    // `steamvrStats` and `counters` are removed features — drop any orphaned
    // module left in older settings.json files so it never lingers in the
    // module list, or takes an empty turn in the second row.
    const LEGACY_IDS = new Set<string>([
      'cpu',
      'gpu',
      'ram',
      'instance',
      'steamvrStats',
      'counters',
    ]);
    let mods = over.modules && over.modules.length ? over.modules : base.modules;
    mods = mods.filter((m) => !LEGACY_IDS.has(m.id as string));
    // Inject ANY default module the saved file is missing by id. Without
    // this, a user whose settings.json was written before a module existed
    // (weather, battery, network, …) would never get that
    // module — so its feature toggle has nothing to flip and it can never
    // show in the chatbox. We only ADD missing ids; existing entries (and
    // the user's enabled/order/template customizations) are untouched.
    {
      const have = new Set(mods.map((m) => m.id));
      for (const def of base.modules) {
        if (!have.has(def.id)) mods = [...mods, def];
      }
    }

    // Timezone day/night icon migration: older default templates predate the
    // {icon} token. Append it only when the saved template IS one of those
    // stock defaults — a user-customized template is never touched.
    mods = mods.map((m) => {
      if (m.id !== 'timezone') return m;
      const t = (m.template ?? '').trim();
      if (t === '{label} {time}' || t === '🌍 {label} {time}') {
        return { ...m, template: `${m.template} {icon}` };
      }
      return m;
    });

    // Inject any default statuses / phrases that the saved file is missing
    // by id. Without this, users upgrading from older builds wouldn't see
    // new built-in entries (e.g. the "Sleeping" status added later) —
    // because the wholesale `over.statuses ?? base.statuses` below would
    // pick the saved array verbatim. We only ADD missing ids; we don't
    // touch existing entries, so user customizations survive.
    let statuses = over.statuses && over.statuses.length ? over.statuses : base.statuses;
    {
      const have = new Set(statuses.map((s) => s.id));
      for (const def of base.statuses) {
        if (!have.has(def.id)) statuses = [...statuses, def];
      }
      // Also: heal saved statuses missing the `text` field by inheriting
      // from defaults of the same id. Fixes the "Talking does nothing"
      // bug for users whose saved status entry was missing its text.
      statuses = statuses.map((s) => {
        if (s.text && s.text.trim()) return s;
        const def = base.statuses.find((b) => b.id === s.id);
        return def?.text ? { ...s, text: def.text } : s;
      });
    }
    let phrases = over.phrases ?? base.phrases;
    {
      const have = new Set(phrases.map((p) => p.id));
      for (const def of base.phrases) {
        if (!have.has(def.id)) phrases = [...phrases, def];
      }
    }

    // Spread base (defaults) then over (saved values) FIRST. This is the
    // critical bit: every saved field — including new optional ones like
    // savedMessages, featureOrder, mediaProgress, weather, whisper, etc. —
    // survives a reload automatically. Previously this function was a
    // hand-maintained allowlist, so any field not listed was silently
    // dropped on load (that's why saved messages / feature order / etc.
    // didn't persist). The explicit overrides BELOW then re-apply the few
    // sections that need deep-merge or migration semantics.
    return {
      ...base,
      ...over,
      // ---- sections needing deep-merge or migration (win over the spread) ----
      osc: { ...base.osc, ...(over.osc || {}) },
      modules: mods,
      audioStatus: { ...base.audioStatus, ...(over.audioStatus || {}) },
      afk: { ...base.afk, ...(over.afk || {}) },
      timezones: Array.isArray(over.timezones) ? over.timezones : base.timezones,
      pcComponents: { ...base.pcComponents, ...(over.pcComponents || {}) },
      appearance: { ...base.appearance, ...(over.appearance || {}) },
      statuses,
      profiles: over.profiles && over.profiles.length ? over.profiles : base.profiles,
      phrases,
      safety: { ...base.safety, ...(over.safety || {}) },
      refreshLoop: { ...base.refreshLoop, ...(over.refreshLoop || {}) },
      state: { ...base.state, ...(over.state || {}) },
      ui: { ...base.ui, ...(over.ui || {}) },
      autoResponder: { ...base.autoResponder, ...(over.autoResponder || {}) },
      featureToggles: { ...base.featureToggles, ...(over.featureToggles || {}) },
      liveLyrics: { ...(base.liveLyrics ?? { enabled: false }), ...(over.liveLyrics || {}) },
      translate: {
        ...(base.translate ?? { enabled: false, targetLang: 'en', mode: 'replace' as const }),
        ...(over.translate || {}),
      },
      secondaryCycle: {
        ...(base.secondaryCycle ?? { enabled: false, intervalSec: 4, moduleIds: [] }),
        ...(over.secondaryCycle || {}),
        moduleIds: (over.secondaryCycle?.moduleIds ?? base.secondaryCycle?.moduleIds ?? []).filter(
          (id) => !LEGACY_IDS.has(id),
        ),
      },
      vrchatLog: { ...(base.vrchatLog ?? { enabled: false }), ...(over.vrchatLog || {}) },
      friendAlerts: {
        ...(base.friendAlerts ?? { enabled: false, names: [], onLeave: false }),
        ...(over.friendAlerts || {}),
        vrcx: {
          ...(base.friendAlerts?.vrcx ?? { enabled: false }),
          ...(over.friendAlerts?.vrcx || {}),
        },
        // Up to 1.1.18 only the people on the list counted: who made one keeps it.
        who:
          over.friendAlerts?.who ?? (over.friendAlerts?.names?.length ? 'list' : ('auto' as const)),
      },
      motionSounds: {
        ...(base.motionSounds ?? {
          enabled: false,
          volume: 0.8,
          outputDeviceId: '',
          runSpeed: 3,
          sounds: {},
          custom: [],
        }),
        ...(over.motionSounds || {}),
      },
      micMusic: {
        ...(base.micMusic ?? { enabled: false, volume: 0.3, duck: true }),
        ...(over.micMusic || {}),
      },
      clubQuiet: { ...CLUB_DEFAULT, ...(over.clubQuiet || {}) },
      games: gamesConfig(over.games),
      water: waterConfig(over.water),
      bubbleLook: labConfig(
        // It had another name in the first test build.
        over.bubbleLook ?? (over as { textStudio?: AppSettings['bubbleLook'] }).textStudio,
      ),
      sessionRecap: {
        ...(base.sessionRecap ?? { enabled: false, notify: true }),
        ...(over.sessionRecap || {}),
      },
      activityLog: { ...(base.activityLog ?? { enabled: false }), ...(over.activityLog || {}) },
      ping: { ...(base.ping ?? { mode: 'region' as const, host: '' }), ...(over.ping || {}) },
      // AI: shallow-merge each subkey so partial saves don't drop fields
      // we just added. `features` deep-merges separately so existing users
      // pick up new per-feature toggles on next load.
      ai: {
        ...(base.ai ?? {
          enabled: false,
          apiKey: '',
          model: 'claude-opus-5-5',
          persona: '',
        }),
        ...(over.ai || {}),
      },
    };
  }
}
