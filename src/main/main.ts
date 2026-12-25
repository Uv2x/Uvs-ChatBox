import {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  session,
  shell,
  Tray,
  Menu,
  nativeImage,
  dialog,
  Notification,
  powerMonitor,
  MessageChannelMain,
  type IpcMainInvokeEvent,
} from 'electron';
import path from 'path';
import { promises as fsp, readFileSync } from 'fs';
import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import log from 'electron-log';
import type { ZodSchema } from 'zod';
import type { AppUpdater, ProgressInfo, UpdateInfo } from 'electron-updater';
import { OscManager } from './osc';
import { OscQuery } from './oscQuery';
import { StatsCollector } from './stats';
import { BatteryCollector } from './battery';
import { MediaCollector } from './media';
import { AfkDetector } from './afk';
import { SettingsStore, isReplaceableSettingsFile } from './settings';
import { forExport, forImport, fromWindow, withProfile } from '../shared/settingsRules';
import {
  clipTokens,
  formatChatbox,
  formatSingleModule,
  pickClip,
  type FormatInput,
} from './formatter';
import { SafetyGuard } from './safety';
import { ActionEngine } from './engine';
import { AutoResponder } from './autoresponder';
import { SpeechRecognizer } from './stt';
import { LyricsService, type LyricsTrack } from './lyrics';
import { LyricTranslator, translateText } from './translate';
import { VRActivityProbe } from './vrActivity';
import {
  EMPTY_LOG,
  VrchatLog,
  type LogNotice,
  type LogPlayerEvent,
  type LogWorldEvent,
  type VrchatLogSnapshot,
} from './vrchatLog';
import { VrchatProcessWatcher } from './vrchatWatch';
// One shared "is SteamVR up?" check (cached 15 s): a headset toast while
// it's closed would launch SteamVR.
import { UpdateMarker, isNewerVersion } from './updateMarker';
import { VRNotifier, steamVrRunning } from './vrNotify';
import { toastImage } from './toastImage';
import { toastLook, type Toast, type ToastKind } from '../shared/toastCard';
import { WaterClock, waterConfig, waterLine } from '../shared/water';
import { SessionRecorder, SessionHistory, mergeRecap, recapNotifyText } from './sessionRecap';
import { FriendAlerter, isFriend, withFriends } from './friendAlerts';
import { VrcxWatch } from './vrcx';
import { ActivityLog, ACTIVITY_DAYS } from './activityLog';
import { activityCsv } from '../shared/activity';
import { VrchatLogin } from './vrchatLogin';
import { openLoginWindow } from './vrchatLoginWindow';
import { windowsVault } from './secretKey';
import { MotionDetector } from './motion';
// Music through my mic: captures Spotify on its own and streams it to the
// page, which mixes it into the mic VRChat hears.
import { MusicCapture } from './musicCapture';
import { readMicLevels } from './micLevels';
import { PingMonitor, pingTarget, type PingReading } from './ping';
import { OverlayService, type OverlayButton } from './overlay';
import { DiscordPresence, fillDiscordTemplate } from './discord';
import { runSystemCheck } from './health';
import { AiClient } from './ai';
import type { FontStyle } from '../shared/fontTransformer';
import { pillWay } from '../shared/chatboxText';
import { FRAME_MOVE_MS } from '../shared/frames';
import { LAB_SAMPLE, labConfig, labMoves } from '../shared/bubbleLab';
import { PinRotation, turnOver } from '../shared/pinRotation';
import { SteadyLook, levelIn, pagesLevel, type SteadyLevel } from '../shared/steadyLook';
import { pageAt, pageMs, pagesFor, pagesMs, turnMs, wholeLines } from '../shared/pages';
import {
  GameTable,
  gamesConfig,
  type GameId,
  type GamePlayed,
  type GameResult,
} from '../shared/games';
import { Pager } from './pager';
import { SCHEDULE_SHOW_MS, nextDue } from '../shared/schedule';
import { NO_CLUB, clubState, type ClubState } from '../shared/clubs';
import { PressGate, hotkeyList, type HotkeyProblem } from '../shared/hotkeys';
import { WeatherProvider } from './weather';
import { VoiceCommandMatcher } from './voiceCommands';
import { WhisperRecognizer } from './whisperStt';
import { WhisperDownloader } from './whisperDownloader';
import { toRomaji, hasKana } from './romaji';
import { IPC } from '../shared/types';
import type {
  ActionResult,
  SendResult,
  AppSettings,
  AudioStatus,
  AfkState,
  Action,
  AppState,
  ConnStatus,
  UpdateStatus,
  LivePayload,
  MediaInfo,
  MotionLive,
  MotionMove,
  MotionPush,
  VrchatLoginStatus,
} from '../shared/types';
import {
  AppSettingsSchema,
  ActionSchema,
  MessageTextSchema,
  TypingSchema,
  IdSchema,
  PlayGameSchema,
  VrchatLoginSchema,
  ActivityQuerySchema,
} from '../shared/ipcSchemas';

// ---- Logging (item §9) ---------------------------------------------------
log.transports.file.level = 'info';
log.transports.console.level = 'debug';
log.info("[startup] booting Uv's Chat Box", {
  version: app.getVersion(),
  node: process.versions.node,
  electron: process.versions.electron,
});

process.on('unhandledRejection', (reason) => {
  log.error('[unhandledRejection]', reason);
});
process.on('uncaughtException', (err) => {
  log.error('[uncaughtException]', err);
});

const osc = new OscManager();
const oscQuery = new OscQuery(
  () => osc.openOwnPort(),
  () => osc.closeOwnPort(),
);
/** VRChat on a standalone headset can't reach what we announce on this PC. */
const reconfigureOscQuery = (s: AppSettings): void =>
  oscQuery.setEnabled(s.oscQuery !== false && !isRemoteHost(s.osc.ip));
const sysStats = new StatsCollector();
const batterySvc = new BatteryCollector(() => store.get().questAdbPath);
const media = new MediaCollector();
// SteamVR HMD activity probe — shared by the AFK detector (which the
// auto-responder and the AFK panel also go through). poll() throttles itself
// and talks to one long-lived helper process.
const vrActivity = new VRActivityProbe();
const afkDet = new AfkDetector(vrActivity);
// VRCOSC-ported services (Phase 1 of the VRCOSC feature port).
const weatherSvc = new WeatherProvider();
// Voice command matcher: dispatches to `engine.runActions` so all the
// safety/cooldown/rate-limit checks apply equally to STT-driven actions.
let voiceMatcher: VoiceCommandMatcher | null = null;
// Whisper recognizer + model downloader (alternative STT engine).
const whisperRec = new WhisperRecognizer();
const whisperDl = new WhisperDownloader();
// Live-lyrics fetcher (LRCLib). Lives in main so its in-memory cache
// persists across live-loop ticks; an enabled `liveLyrics` setting causes
// gatherAndSend() to consult it and append the active line to the media row.
const lyricsService = new LyricsService();
// VRChat output-log tailer. Started on app whenReady when
// settings.vrchatLog.enabled is true; stopped + restarted on settings save.
const vrchatLog = new VrchatLog();
const pinger = new PingMonitor();
/** Last ping reading, reused by the lyric fast path (which doesn't re-measure). */
let lastPing: PingReading | null = null;

/** What the Ping line times right now: the instance's region from VRChat's
 *  log in region mode (the log reader runs whenever this line is on), else
 *  the internet / custom target. */
function currentPingTarget(s: AppSettings) {
  const snap = logSnapshot();
  return pingTarget(s.ping, snap.inWorld ? snap.region : '');
}
// VRChat.exe process watcher — powers "auto-start with VRChat" and the
// Session Timer module. Polling runs only while either feature is enabled
// (see reconfigureVrchatWatch); events are wired once in whenReady.
const vrchatWatch = new VrchatProcessWatcher();
// True only when the WATCHER started the live loop. A manual Start is never
// auto-stopped when VRChat exits — this flag keeps the two apart.
let liveAutoStartedByVrchat = false;
// SteamVR in-headset toast notifier (PCVR only).
const vrNotifier = new VRNotifier(() => toastLook(store.get().vrNotifications), toastImage);
// Session recap: collects the current VRChat session from the log + media
// reader; finished sessions go to userData/sessions.json.
const sessionRecorder = new SessionRecorder();
const sessionHistory = new SessionHistory(() =>
  path.join(app.getPath('userData'), 'sessions.json'),
);
let sessionSongTimer: NodeJS.Timeout | null = null;
// Friend alerts: toast when someone on the list joins your instance.
const vrcx = new VrcxWatch({
  // Not twice, when VRChat tells it itself.
  onPresence: (p) => {
    if (!login?.signedIn) friendAlerts.onPresence(p);
  },
  onActivity: (events) => activityLog.add(events),
});
// Activity Log: all of the above with the time, kept on this PC.
const activityLog = new ActivityLog({
  file: () => path.join(app.getPath('userData'), 'activity-log.jsonl'),
  onChange: () => win?.webContents.send(IPC.ACTIVITY_UPDATED),
});
/** VRChat doesn't allow apps to hold a login, so the public build has none:
 *  only `npm run package:login` puts this mark in its package.json. */
function hasLogin(): boolean {
  try {
    const raw = readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8');
    return (JSON.parse(raw) as { vrchatLogin?: unknown }).vrchatLogin === true;
  } catch {
    return false;
  }
}
const login = hasLogin()
  ? new VrchatLogin({
      file: path.join(app.getPath('userData'), 'vrchat-login.bin'),
      vault: windowsVault,
      agent: `Uvs-Chat-Box/${app.getVersion()} (+https://github.com/Uv2x/Uvs-ChatBox)`,
      openWindow: (onLogin, onClosed) => openLoginWindow(win, onLogin, onClosed),
      onPresence: (p) => friendAlerts.onPresence(p),
      onNotice: (n) => {
        friendAlerts.onNotice(n);
        activityLog.onNotice(n, 'account');
      },
      onActivity: (e) => activityLog.add([e]),
    })
  : null;
// A login left by the other build must not stay behind on the PC.
if (!login)
  fsp
    .rm(path.join(app.getPath('userData'), 'vrchat-login.bin'), { force: true })
    .catch((e: Error) => log.warn('[vrchat login] left behind:', e.message));
const knownFriend = (name: string, userId: string): boolean =>
  vrcx.isFriend(name, userId) || login?.isFriend(name, userId) === true;
const friendAlerts = new FriendAlerter({
  loggedIn: () => login?.signedIn === true,
  knownFriend,
  config: () => store.get().friendAlerts,
  send: (text, kind) => void alertUser(kind, text),
  learn: (found) => {
    const cur = store.get();
    const names = cur.friendAlerts && withFriends(cur.friendAlerts, found);
    if (!cur.friendAlerts || !names) return;
    log.info(`[friendAlerts] ${names.length - cur.friendAlerts.names.length} new on the list`);
    store
      .save({ ...cur, friendAlerts: { ...cur.friendAlerts, names } })
      .then(pushSettings)
      .catch((e) => log.warn('[settings] save failed:', e));
  },
});
// Movement sounds: VRChat movement parameters -> walk/run/jump… events that
// the renderer turns into sounds (it owns audio output + device choice).
const motion = new MotionDetector(() => store.get().motionSounds);
const musicCapture = new MusicCapture();
const motionDir = (): string => path.join(app.getPath('userData'), 'motion-sounds');
const MOTION_EXTS = ['mp3', 'wav', 'ogg', 'flac', 'm4a'];
const MOTION_MAX_BYTES = 15 * 1024 * 1024;
const MOTION_FILE_RE = /^[a-f0-9-]{36}\.(mp3|wav|ogg|flac|m4a)$/;

/** Delete sound files no setting points at any more (replaced or removed). */
async function pruneMotionSounds(s: AppSettings): Promise<void> {
  const ms = s.motionSounds;
  const keep = new Set<string>();
  for (const snd of Object.values(ms?.sounds ?? {})) if (snd?.file) keep.add(snd.file);
  for (const c of ms?.custom ?? []) if (c.sound?.file) keep.add(c.sound.file);
  try {
    for (const name of await fsp.readdir(motionDir())) {
      if (!MOTION_FILE_RE.test(name) || keep.has(name)) continue;
      // Restoring a backup brings back its sounds only if they're still here.
      if (await store.keptFilesMention(name)) continue;
      await fsp.unlink(path.join(motionDir(), name));
    }
  } catch {
    /* folder not created yet, or a backup couldn't be read: keep them all */
  }
}
// SteamVR dashboard control overlay. `native/` holds the C# sources — in a
// packaged build they're shipped via electron-builder extraResources.
const overlay = new OverlayService(() =>
  path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'native'),
);
// Whether a dictation (speech-to-text) session is currently running. Kept in
// sync by the start/stop helpers so the overlay's Dictate button reflects it.
let dictationOn = false;
// Discord Rich Presence via the local Discord client.
const discord = new DiscordPresence();
let discordTimer: NodeJS.Timeout | null = null;
// VR-battery devices we've already warned about (by name), re-armed when the
// device climbs back above the threshold — avoids spamming every tick.
const lowBatteryWarned = new Set<string>();
let lowBatteryTimer: NodeJS.Timeout | null = null;
const waterClock = new WaterClock();
let waterTimer: NodeJS.Timeout | null = null;
let waterCount = 0;
// Anthropic / Claude client. Reads its config (api key, model, persona,
// per-feature toggles) lazily via a getter so the user can change it in
// Settings without restarting the app.
const ai = new AiClient(() => {
  const s = store.get();
  return (
    s.ai ?? {
      enabled: false,
      apiKey: '',
      model: 'claude-opus-5-5',
      persona: 'Casual, friendly, a bit playful.',
    }
  );
});
// Secondary-row cycler index. Incremented once per `secondaryCycle.intervalSec`
// in the live loop; combined with moduleIds.length to pick which module to
// render below the main row.
let secondaryCycleIndex = 0;
let secondaryCycleLastAdvance = 0;
// Pinned-status rotation. When more than one item is pinned (statuses,
// phrases, manual), they ROTATE one at a time instead of stacking as
// separate chatbox lines, on their own clock. A new one is shown first.
const pinRotation = new PinRotation();

/** The pins that are shown. With pinning off, only the ones that end by
 *  themselves (a scheduled message, the AFK line). */
function visiblePins(settings: AppSettings, now = Date.now()) {
  const all = settings.pinSentMessages !== false;
  return (engine?.getState().pinnedItems ?? []).filter(
    (p) => (all || ActionEngine.isTimed(p.key)) && (!p.until || p.until > now),
  );
}

/** The chatbox lines for the pinned items.
 *  - Rotation on (default): one pin at a time, on the pinRotateSec clock.
 *  - Rotation off: all of them, under each other.
 *  What is too long for the chatbox comes one page at a time. */
function pinnedNow(settings: AppSettings): {
  texts: string[];
  /** All pages, when `texts` is one of them. */
  pages?: string[];
  turns: string[];
} {
  const now = Date.now();
  const items = visiblePins(settings, now);
  if (items.length === 0) return { texts: [], turns: [] };

  let texts = items.map((p) => p.text);
  let turns: string[] = [];
  if (settings.pinRotate !== false) {
    const everySec = settings.pinRotateSec ?? 5;
    const pick = pinRotation.pick(
      items,
      {
        everySec,
        shuffle: settings.pinShuffle === true,
        turnMs: (p) => turnMs(pagesFor(p.text, settings), everySec),
      },
      now,
    );
    // The long ones come in pages, which are made to fit.
    turns = texts.map((t) => t.trim()).filter((t) => t && pagesFor(t, settings).length < 2);
    texts = pick ? [pick.text] : [];
  }
  const pages = pagesFor(texts.join('\n'), settings);
  // One page can still differ from what was typed: *bold* that was too long.
  if (pages.length < 2) return { texts, turns };
  return { texts: [pageAt(pages, now - pinRotation.shownSince())], pages, turns };
}

/** Shown alone for a while, before the normal chatbox comes back: the result
 *  of a game, or a long message that isn't pinned. */
let moment: { pages: string[]; since: number; until: number } | null = null;

function momentNow(): string | null {
  const now = Date.now();
  if (moment && now >= moment.until) moment = null;
  return moment && pageAt(moment.pages, now - moment.since);
}

/** With live updates off there is no loop to turn the pages. */
const pager = new Pager((text) => {
  const level = pagesLevel(moment?.pages ?? [text], store.get());
  tellPreview(text, level);
  void osc.sendChatbox(text, true, false, level).catch((e) => log.warn('[osc] send failed:', e));
});

/** Something else is up now, or nothing should be. */
function endMoment(): void {
  moment = null;
  pager.stop();
}

/** A message went out without being pinned: show the rest of it. With live
 *  updates on it also stays up long enough to be read. */
function showPages(pages: string[]): void {
  endMoment();
  // The live loop shows its own.
  if (!liveTimer && pages[0]?.trim()) tellPreview(pages[0], pagesLevel(pages, store.get()));
  if (pages.length < 2 && !(liveTimer && pages[0]?.trim())) return;
  const since = Date.now();
  moment = { pages, since, until: since + pagesMs(pages) };
  if (liveTimer) return;
  const steps = pages.map((text) => ({ text, ms: pageMs(text) }));
  pager.start(
    steps,
    () => {
      moment = null;
      if (store.get().refreshLoop.enabled) keepAliveNow();
    },
    true,
  );
}

const gameTable = new GameTable();
let lastGame: GamePlayed | null = null;

function playGame(game: GameId, question = ''): GameResult {
  const s = store.get();
  osc.configure(s.osc);
  if (osc.isExternalChatbox()) return { ok: false, reason: 'external' };
  if (osc.isPaused()) return { ok: false, reason: 'paused' };
  const text = gameTable.play(game, s.games, question);
  const pages = pagesFor(text, s);
  const since = Date.now();
  const ms = Math.max(gamesConfig(s.games).showSec * 1000, pagesMs(pages));
  endMoment();
  moment = { pages, since, until: since + ms };
  lastGame = { game, text, at: since };
  win?.webContents.send(IPC.GAME_LAST, lastGame);
  if (liveTimer) {
    soundWanted = true;
    paceTick().catch((e) => log.warn('[game] send failed:', e));
    return { ok: true, text };
  }
  const steps = pages.length > 1 ? pages.map((p) => ({ text: p, ms: pageMs(p) })) : [{ text, ms }];
  pager.start(steps, () => {
    moment = null;
    // Back to what was up before, or nothing.
    if (engine.getState().lastSentText && store.get().refreshLoop.enabled) keepAliveNow();
    else {
      tellPreview('');
      void osc.clear().catch((e) => log.warn('[osc] clear failed:', e));
    }
  });
  return { ok: true, text };
}
// Wall-clock anchor used to estimate the current playback position between
// Windows Media Session updates (which can be stale).
let lyricsPositionBase = 0;
let lyricsPositionAt = 0;
let lyricsLastTrackKey = '';
// ---- Event-driven lyrics (Option B) ----
// The main live loop polls every updateIntervalSec (~3s), which makes synced
// lyric lines lag by up to that interval. The lyric fast-timer below checks
// the interpolated playback position every 500ms (cheap: cached track +
// math, NO media poll, NO LRCLib fetch beyond the in-memory cache) and only
// re-sends the chatbox when the current lyric LINE actually changes. That
// gives near-instant lyric sync without spamming OSC — sends happen on line
// change, which is naturally spaced a few seconds apart.
let lyricFastTimer: NodeJS.Timeout | null = null;
let lyricTickBusy = false;
let lastSentLyricLine: string | null = null;
// Lyric-translation cache: original line -> translated line. Bounded so a
// long session doesn't grow unbounded; lyric lines repeat (choruses) so the
// hit rate is high. Avoids re-hitting the translate gateway every 500ms tick.
const lyricTranslator = new LyricTranslator(translateText, (line) => {
  // Still being sung: show it now that it has its translation.
  if (line === lastSentLyricLine) refreshLiveSoon(0);
});
// Edge-trigger guard for scheduled-status firing: remember the last "HH:MM"
// we acted on so the once-per-minute tick fires each entry exactly once.
let lastScheduledStatusMinute = '';
/** Entries that fired in that minute (one can be added during it). */
const scheduledDone = new Set<string>();
let scheduledStatusTimer: NodeJS.Timeout | null = null;
// Debounce timer for persisting engine runtime state (pinned statuses/messages)
// to settings.json on change, so the pin cycle survives a restart.
let stateSaveTimer: NodeJS.Timeout | null = null;
// Dedupe: track what gatherAndSend last pushed to OSC. If the live loop
// composes the same text on consecutive ticks (typical when nothing has
// changed), we skip the redundant /chatbox/input writes — VRChat would
// just redraw the same message and the user perceives it as the message
// being sent twice. We DO let one keep-alive through every ~15s so the
// chatbox doesn't fall victim to VRChat's ~20s auto-clear.
let lastChatboxSent = '';
let lastChatboxSentAt = 0;
const KEEP_ALIVE_MS = 15_000;
// Cached compose inputs so the fast path can recompose the chatbox without
// re-polling media / stats (those are expensive PowerShell spawns). Refreshed
// every main-loop tick by gatherAndSend.
let lastMedia: MediaInfo | null = null;
let lastStats: import('../shared/types').SystemStats | null = null;
const store = new SettingsStore();
const stt = new SpeechRecognizer();

// Phase 1 engine pieces (initialized in app.whenReady once settings load).
let safety: SafetyGuard;
let engine: ActionEngine;
let autoResponder: AutoResponder;
let refreshTimer: NodeJS.Timeout | null = null;
let conn: ConnStatus = { health: 'idle', lastOkAt: 0, monitor: [] };

let win: BrowserWindow | null = null;
let liveTimer: NodeJS.Timeout | null = null;
// True only when the user explicitly pressed "Start Live Updates" (modules).
// When false but the loop is running, it was auto-started just to rotate
// pinned items — so it auto-stops once the last pin is removed.
let explicitLive = false;
// Someone just sent something: the next chatbox update may play the sound.
let soundWanted = false;
// Re-entrancy guard for gatherAndSend. Without it, a request-tick fired
// while a scheduled tick is mid-await (e.g. media.collect() spawning
// PowerShell) lets two composes race to OSC with different content — that's
// the "music status sends twice" bug. The guard serializes them and reruns
// once if a tick arrived while busy.
let gatherInFlight = false;
let gatherRerun = false;
let telemetryTimer: NodeJS.Timeout | null = null;
/** Scheduled-send-queue ticker. Polls settings.scheduled every 5s; when
 *  an entry's fireAt has elapsed it runs the engine sendText action and
 *  removes the entry. Persisted in settings so it survives restarts. */
let scheduleTimer: NodeJS.Timeout | null = null;

/** System tray icon. Created in whenReady. The tray lets the app run in the
 *  background after closing the main window — important for an app that
 *  needs to keep OSC and hotkeys alive for hours. */
let tray: Tray | null = null;
/** True when the user has explicitly asked to quit (via the tray menu or
 *  File→Quit). The window's 'close' handler checks this to decide between
 *  hide-to-tray vs actually-quit behavior. */
let isQuitting = false;
/** Quitting waits once for settings.json to be written. */
let settingsWritten = false;

// Cached latest readings refreshed by the live loop / event sources.
let lastAudio: AudioStatus = { muted: false, deafened: false, changedAt: 0 };
let lastAfk: AfkState = { afk: false, idleSec: 0 };
/** The timezone on show, and since when. The second row keeps its own. */
let tzIndex = 0;
let tzSince = 0;
let secondaryTz = 0;
/** The lyric on show, as it was sent (with its translation). */
let lastLyric: string | null = null;
/** What the window shows as the chatbox text. */
let lastPreview = '';
let lastPreviewLevel: SteadyLevel | undefined;
/** What was on show at the last send because of a clock (see turnsKey). */
let shownTurns = '';
let paceTimer: NodeJS.Timeout | null = null;
let lastMediaAt = 0;
/** Last weather / battery readings, so the lyric fast path sends the same
 *  lines as the main loop (they used to flicker out on every lyric). */
let lastWeather: FormatInput['weather'] = null;
let lastBattery: FormatInput['battery'] = null;
/** One update shortly after a settings change or a mute change. */
let liveRefreshTimer: NodeJS.Timeout | null = null;
let liveIntervalMs = 0;
let liveLyricsOn = false;

// Dev mode is signalled by VITE_DEV_SERVER_URL (set by `npm run dev`).
// We don't use `!app.isPackaged` because `electron .` after `npm run build`
// is also unpackaged, but at that point we want to load the built file, not
// hit a Vite server that isn't running (the cause of the blank dark window).
const devServerUrl = process.env.VITE_DEV_SERVER_URL;
const isDev = !!devServerUrl;

// One copy at a time. A second one (starting it again while it sits in the
// tray) would send to the chatbox alongside the first and overwrite its
// settings, so it only brings the first one's window up and leaves.
const isFirstCopy = app.requestSingleInstanceLock();
if (isFirstCopy) {
  app.on('second-instance', () => {
    if (engine) showWindow(); // else still starting: the window is on its way
  });
} else {
  log.info('[startup] already running: showing that window instead');
  app.quit();
}

/** Bring the window up, wherever it is: closed, in the tray, minimized. */
function showWindow(): void {
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** Folder a file was last picked from. Electron opens every picker in
 *  Downloads otherwise. Settings are exported to Documents, so start there. */
const pickedFrom = new Map<'settings' | 'sound', string>();
const startIn = (what: 'settings' | 'sound') => {
  const dir = pickedFrom.get(what) ?? (what === 'settings' ? app.getPath('documents') : '');
  return dir ? { defaultPath: dir } : {};
};

function createWindow(): void {
  const s = store.get();
  win = new BrowserWindow({
    width: s.ui.compact ? 480 : 1040,
    height: s.ui.compact ? 640 : 780,
    minWidth: 380,
    minHeight: 520,
    backgroundColor: s.ui.oled ? '#000000' : '#0e0d0b',
    title: "Uv's Chat Box",
    frame: true,
    transparent: false, // toggled via acrylic requires relaunch; see applyWindowModes
    alwaysOnTop: s.ui.launchMode === 'vr' || s.ui.compact,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // Security: isolate the preload's context from the page so the renderer
      // can't tamper with the bridge API or reach Electron internals.
      contextIsolation: true,
      // Security: no Node globals in the renderer; all privileged work happens
      // in the main process via the IPC bridge above.
      nodeIntegration: false,
      // Security: sandbox is currently disabled because our preload imports
      // relative paths (../shared/types) via `require`, which sandbox mode
      // forbids. To re-enable sandbox safely, the preload needs to be bundled
      // into a single self-contained file first (e.g. with esbuild or vite),
      // so there are no runtime relative requires.
      // contextIsolation + nodeIntegration:false still provide strong isolation.
      sandbox: false,
    },
  });

  watchWindow(win);

  if (isDev && devServerUrl) {
    win.loadURL(devServerUrl).catch((err) => {
      console.error('[main] Failed to load dev server URL:', err);
    });
    win.webContents.openDevTools({ mode: 'detach' });
  } else {
    const indexPath = path.join(__dirname, '../renderer/index.html');
    win.loadFile(indexPath).catch((err) => {
      console.error('[main] Failed to load renderer index.html at', indexPath, err);
    });
  }
  // Surface load failures (e.g. file:// path wrong) instead of a silent blank window.
  win.webContents.on('did-finish-load', () => {
    shownZoom = null; // a loaded page starts with whatever zoom Chromium kept
    applyWindowModes(store.get());
    // The page was loaded again: its microphone is closed.
    if (dictationOn) stopDictation();
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`[main] did-fail-load (${code}) ${desc} url=${url}`);
  });
  // Close-to-tray: when the setting is on AND we're not in a full quit
  // flow, intercept the close event and hide the window instead. The OSC
  // pipeline, live loop, hotkeys, and tray icon all keep running. Right-
  // clicking the tray gives the user "Show" and "Quit" options.
  win.on('close', (e) => {
    if (isQuitting) return;
    const s = store.get();
    if (s.ui?.closeToTray !== false && tray) {
      e.preventDefault();
      win?.hide();
    } else if (cutsVoice()) {
      e.preventDefault();
      void quitApp();
    }
  });
  win.on('closed', () => {
    win = null;
    wasCompact = false;
  });
}

/** Build the system-tray icon and its right-click menu. Idempotent. */
function ensureTray(): void {
  if (tray && !tray.isDestroyed()) return;
  // Try several candidate paths so the tray icon shows in both dev and
  // packaged builds. electron-builder copies `extraResources` to
  // `resources/` at install time — that's the production source. In dev,
  // the icon still lives in the repo's `build/` directory.
  //
  // We also try a PNG source first because Windows downsizes 256x256 ICO
  // entries poorly for the 16/24 px tray, leading to a blurry / blank
  // icon. A purpose-built PNG gives a sharper result.
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'icon.png'), path.join(process.resourcesPath, 'icon.ico')]
    : [
        path.join(__dirname, '..', '..', 'build', 'icon-source.png'),
        path.join(__dirname, '..', '..', 'build', 'icon.ico'),
      ];
  let img = nativeImage.createEmpty();
  for (const p of candidates) {
    const tryImg = nativeImage.createFromPath(p);
    if (!tryImg.isEmpty()) {
      img = tryImg;
      break;
    }
  }
  // Resize huge source images down to a tray-appropriate size. Windows
  // uses 16x16 logical (32x32 at 200% DPI); a 256x256 PNG would get
  // smushed by the shell into a blurry blob. Resizing here in nativeImage
  // gives much better filtering.
  if (!img.isEmpty()) {
    const size = img.getSize();
    if (size.width > 32 || size.height > 32) {
      img = img.resize({ width: 32, height: 32, quality: 'best' });
    }
  } else {
    log.warn('[tray] no icon file found in any candidate path:', candidates);
  }
  tray = new Tray(img);
  tray.setToolTip("Uv's Chat Box");
  rebuildTrayMenu();
  // Single-click on the icon shows / focuses the main window. Standard
  // Windows tray convention.
  tray.on('click', showWindow);
}

/** Pause or resume everything the app sends, from wherever it was asked. */
async function pauseAll(paused: boolean): Promise<void> {
  osc.setPaused(paused);
  if (paused) {
    endMoment();
    // Don't leave the last line up. An empty message passes the pause.
    try {
      await osc.clear();
    } catch {
      /* ignore */
    }
  }
  win?.webContents.send(IPC.PAUSE_UPDATE, paused);
  rebuildTrayMenu();
}

/** Rebuild the tray context menu — call after relevant state changes (live
 *  on/off, etc.) so the menu reflects current state. */
function rebuildTrayMenu(): void {
  if (!tray || tray.isDestroyed()) return;
  const menu = Menu.buildFromTemplate([
    {
      label: "Show Uv's Chat Box",
      click: showWindow,
    },
    { type: 'separator' },
    {
      // Big red panic button. When ON, the OSC layer drops every outgoing
      // chatbox packet regardless of subsystem — live loop,
      // refresh, autoresponder, scheduled queue.
      label: osc.isPaused() ? '▶ Resume Sending' : '⏸ Stop Everything',
      click: () => void pauseAll(!osc.isPaused()),
    },
    {
      label: liveTimer ? 'Stop Live Updates' : 'Start Live Updates',
      click: () => {
        liveAutoStartedByVrchat = false; // the user decides from here
        if (liveTimer) {
          explicitLive = false;
          stopLive();
        } else {
          // Explicit user start — keep the loop running even with no pins.
          startLive(store.get(), true);
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => void quitApp(),
    },
  ]);
  tray.setContextMenu(menu);
}

const VR_ZOOM = 1.2;
let shownZoom: number | null = null;
let wasCompact = false;

/** Apply runtime window modes that don't require a relaunch (spec §1/§9). */
function applyWindowModes(s: AppSettings): void {
  if (!win) return;
  // Always-on-top for VR/compact so the box floats over other windows.
  win.setAlwaysOnTop(s.ui.launchMode === 'vr' || s.ui.compact);
  // VR layout: everything bigger, to be read inside the headset.
  const zoom = s.ui.launchMode === 'vr' ? VR_ZOOM : 1;
  if (zoom !== shownZoom) win.webContents.setZoomFactor(zoom);
  shownZoom = zoom;
  // Compact resize (only shrink if currently larger).
  // Only when it's switched on: after that the size is the user's.
  if (s.ui.compact && !wasCompact) {
    const [w] = win.getSize();
    if (w !== undefined && w > 560) win.setSize(480, 640);
  }
  wasCompact = s.ui.compact;
}

/** True when the OSC target is a REMOTE host (a standalone Quest on the LAN),
 *  not this PC. Used to disable PC-idle AFK detection, which is meaningless
 *  when the user is in a headset instead of at the desk. */
function isRemoteHost(ip: string): boolean {
  const h = (ip || '').trim().toLowerCase();
  return !(h === '' || h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '0.0.0.0');
}

/** ICMP ping the target host to prove the LAN path is open (Quest
 *  troubleshooting). Uses the system `ping` binary via execFile (no shell,
 *  no privileges). A real echo reply contains "TTL=" — we key off that
 *  rather than the exit code, since a router "unreachable" message can still
 *  exit 0 on Windows. Returns reachability + round-trip ms when available. */
function pingHost(ip: string): Promise<{ reachable: boolean; ms: number | null; raw: string }> {
  const isWin = process.platform === 'win32';
  const args = isWin ? ['-n', '2', '-w', '1000', ip] : ['-c', '2', '-W', '1', ip];
  return new Promise((resolve) => {
    execFile('ping', args, { windowsHide: true, timeout: 7000 }, (_err, stdout) => {
      const out = String(stdout || '');
      const reachable = /ttl[=<]/i.test(out);
      const m = out.match(/time[=<]\s*(\d+(?:\.\d+)?)\s*ms/i);
      const ms = reachable && m && m[1] != null ? Number(m[1]) : null;
      resolve({ reachable, ms, raw: out.slice(0, 600) });
    });
  });
}

/** Enrich a raw lyric line with optional romaji + translation lines per the
 *  liveLyrics settings. Returns a possibly multi-line string. A translation
 *  that isn't ready within `waitMs` is left out: the chatbox never waits for
 *  a slow translator, and the next update picks it up. */
async function enrichLyric(line: string, settings: AppSettings, waitMs = 600): Promise<string> {
  const cfg = settings.liveLyrics;
  if (!cfg || (!cfg.romaji && !cfg.translate)) return line;
  const parts = [line];
  if (cfg.romaji && hasKana(line)) {
    const r = toRomaji(line);
    if (r && r !== line) parts.push(r);
  }
  if (cfg.translate) {
    const tr = await lyricTranslator.get(line, cfg.translateLang || 'en', waitMs);
    if (tr && tr.toLowerCase() !== line.toLowerCase()) parts.push(tr);
  }
  return parts.join('\n');
}

/** Translate the next lyric line ahead of time, so it's ready when sung. */
function prefetchNextLyric(track: LyricsTrack, posSec: number, settings: AppSettings): void {
  const cfg = settings.liveLyrics;
  if (!cfg?.translate) return;
  const next = track.synced.find((l) => l.atSec > posSec && l.text);
  if (next) lyricTranslator.prefetch(next.text, cfg.translateLang || 'en');
}

function moduleEnabled(settings: AppSettings, id: string): boolean {
  return settings.modules.some((m) => m.id === id && m.enabled);
}

/** The VRChat process watcher polls only while something needs it: the
 *  auto-start-with-VRChat feature, the Session Timer module, or AFK
 *  detection (VRChat closing clears its last AFK flag). Called at boot and
 *  after every settings save/reset/import. */
/** Which data the chatbox needs right now: a line that's on, a line in the
 *  second-row rotation, or a token an enabled clip uses. */
function sourcesWanted(settings: AppSettings) {
  const sc = settings.secondaryCycle;
  const second = new Set<string>(sc?.enabled ? (sc.moduleIds ?? []) : []);
  const tok = clipTokens(settings);
  const on = (id: string) => moduleEnabled(settings, id) || second.has(id);
  const uses = (...t: string[]) => t.some((x) => tok.has(x));
  return {
    media: on('media') || uses('title', 'artist', 'album', 'musicPlaying'),
    stats:
      on('pcComponents') ||
      on('network') ||
      uses('cpuLoad', 'gpuLoad', 'ramUsed', 'ramTotal', 'cpuTemp', 'gpuTemp', 'vramUsed') ||
      uses('vramTotal', 'netDown', 'netUp'),
    net: on('network') || uses('netDown', 'netUp'),
    afk: on('afk') || uses('afk', 'idle'),
    weather:
      (moduleEnabled(settings, 'weather') && settings.weather?.enabled !== false) ||
      second.has('weather') ||
      uses('city', 'temp', 'tempC', 'tempF', 'desc'),
    battery: on('battery') || uses('percent', 'charging', 'devices'),
    ping: on('ping') || uses('ping', 'region'),
    session: on('session') || uses('session'),
    vrchat: on('vrchat') || uses('world', 'playerCount', 'instanceType'),
    mute: on('audiostatus') || uses('muted', 'deafened'),
  };
}

/** Your voice reaches VRChat through this app and the virtual cable. */
function usesCable(s: AppSettings): boolean {
  const sounds = s.motionSounds;
  return s.micMusic?.enabled === true || (sounds?.enabled === true && sounds.route === 'mic');
}

/** Would quitting now silence the user in VRChat? */
function cutsVoice(): boolean {
  return usesCable(store.get()) && vrchatWatch.isRunning();
}

let askingToQuit = false;

/** The user wants to quit: warn first if that cuts their voice in VRChat. */
async function quitApp(): Promise<void> {
  if (askingToQuit) return;
  askingToQuit = true;
  const quit = !cutsVoice() || (await okToCutVoice().catch(() => true));
  askingToQuit = false;
  if (!quit) return;
  isQuitting = true;
  app.quit();
}

async function okToCutVoice(): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    title: "Uv's Chat Box",
    message: 'VRChat hears your mic through this app.',
    detail:
      "If you quit, nobody in VRChat can hear you until you pick your real microphone in VRChat's audio settings. (Not using the cable as your mic in VRChat? Then just quit.)",
    buttons: ['Quit', 'Keep running'],
    defaultId: 1,
    cancelId: 1,
  });
  return response === 0;
}

function reconfigureVrchatWatch(settings: AppSettings): void {
  const needed =
    settings.autoStartWithVrchat === true ||
    sourcesWanted(settings).session ||
    sourcesWanted(settings).afk || // VRChat closing ends its AFK and mute
    sourcesWanted(settings).mute ||
    settings.autoResponder?.enabled === true ||
    settings.discord?.enabled === true || // {session} + the elapsed timer
    settings.motionSounds?.enabled === true || // VRChat closing mid-walk stops the loop
    vrchatLogNeeded(settings) || // the world is only true while VRChat runs
    usesCable(settings) || // warn on quit while VRChat listens to the cable
    settings.sessionRecap?.enabled === true; // a session ends when VRChat closes
  if (needed) vrchatWatch.start();
  else vrchatWatch.stop();
  // Switched on while VRChat is already open and being watched for another
  // feature: there is no "started" to wait for.
  const on = settings.autoStartWithVrchat === true;
  if (on && !autoStartWasOn && vrchatWatch.isRunning()) autoStartLive();
  autoStartWasOn = on;
}

let autoStartWasOn = false;

/** VRChat is open: start live updates, if the user wants that. */
function autoStartLive(): void {
  // A loop that only rotates pins (started by itself) is taken over.
  if (store.get().autoStartWithVrchat !== true || (liveTimer && explicitLive)) return;
  log.info('[vrchatWatch] VRChat is running — auto-starting live updates');
  liveAutoStartedByVrchat = true;
  startLive(store.get(), true);
}

// ---- Session recap + friend alerts -------------------------------------

/** VRChat's last VRMode parameter (0 = desktop, 1 = VR); null = unknown. */
let vrchatVrMode: number | null = null;

/** Tell the player something: a toast in the headset when they're playing
 *  in VR with SteamVR up, otherwise a Windows notification. `desktopToo`
 *  also leaves a Windows notification (kept in the notification centre). */
/** Movement event -> renderer (which plays the sound). */
function sendMotion(p: MotionPush): void {
  if (win && !win.isDestroyed()) win.webContents.send(IPC.MOTION_EVENT, p);
}

async function alertUser(
  kind: ToastKind,
  text: string,
  opts: { title?: string; desktopToo?: boolean } = {},
): Promise<void> {
  let shownInHeadset = false;
  if (vrchatVrMode !== 0 && (await steamVrRunning())) {
    const r = await vrNotifier.notify(
      { kind, text },
      {
        queue: true,
        holdMs: (store.get().vrNotifications?.durationSec ?? 6) * 1000,
      },
    );
    shownInHeadset = r.ok;
  }
  if ((shownInHeadset && !opts.desktopToo) || !Notification.isSupported()) return;
  new Notification({ title: opts.title ?? "Uv's Chat Box", body: text }).show();
}

/** VRChat closed: save the session's recap and show its summary. */
async function finishSession(startedAt: number | null): Promise<void> {
  const s = store.get();
  if (!s.sessionRecap?.enabled) {
    sessionRecorder.reset();
    return;
  }
  const recap = sessionRecorder.finish(startedAt, Date.now());
  if (!recap) return;
  await sessionHistory.add(recap);
  win?.webContents.send(IPC.SESSIONS_UPDATED);
  log.info(`[sessionRecap] saved: ${recapNotifyText(recap).replace(/\n/g, ' | ')}`);
  if (s.sessionRecap.notify) {
    void alertUser('recap', recapNotifyText(recap), { title: 'Session recap', desktopToo: true });
  }
}

/** The session in progress, when VRChat is running and anything happened. */
function currentSession(): import('../shared/types').SessionRecap | null {
  const live = vrchatWatch.isRunning() || logSnapshot().inWorld;
  if (!live || !sessionRecorder.hasData()) return null;
  return sessionRecorder.snapshot(vrchatWatch.runningSince(), Date.now());
}

/** The song playing now: the live loop's last read if that is recent. */
async function songNow(s: AppSettings): Promise<MediaInfo | null> {
  const fresh = liveTimer && moduleEnabled(s, 'media') && Date.now() - lastMediaAt < 15_000;
  return fresh ? lastMedia : media.collect();
}

/** Note the current track for the recap (every 20 s while VRChat runs). */
async function sampleSessionSong(): Promise<void> {
  const s = store.get();
  if (!s.sessionRecap?.enabled || !vrchatWatch.isRunning()) return;
  const m = await songNow(s);
  if (m?.playing && m.title) sessionRecorder.onSong(m.title, m.artist);
  if (Date.now() - sessionSavedAt > 5 * 60_000) await saveSessionSoFar();
}

let sessionSavedAt = 0;
let sessionSaving: Promise<void> = Promise.resolve();

/** This app may be closed before VRChat is. What was noted so far is kept, and
 *  completed under the same id if the app comes back in time. */
async function saveSessionSoFar(): Promise<void> {
  if (!store.get().sessionRecap?.enabled || !vrchatWatch.isRunning()) return;
  const so = currentSession();
  if (!so?.worlds.length) return;
  sessionSavedAt = Date.now();
  sessionSaving = sessionHistory.add(so);
  await sessionSaving;
}

// ---- SteamVR overlay control panel -------------------------------------

/** Speech events (either engine) -> voice commands and the renderer. A
 *  phrase that ran a voice command isn't also typed into the textbox (and
 *  auto-sent as chat). */
function routeSttEvent(e: unknown): void {
  const ev = e as { event?: string; text?: string } | null;
  if (ev?.event === 'phrase' && voiceMatcher?.feed(ev.text ?? '')) return;
  win?.webContents.send(IPC.STT_EVENT, e);
}

/** Start/stop dictation, keeping `dictationOn` + the overlay in sync. Shared
 *  by the STT IPC handlers and the overlay's Dictate button. */
let dictationEngine: AppSettings['sttEngine'];

function startDictation(): void {
  const s = store.get();
  if ((s.sttEngine ?? 'uwp') === 'whisper') {
    whisperRec.configure(
      s.whisper ?? { binPath: '', modelPath: '', modelChoice: 'tiny.en', language: 'auto' },
    );
    stt.stop(); // one at a time
    whisperRec.start();
    // A missing program/model stops it straight away: don't show the
    // overlay as dictating.
    dictationOn = whisperRec.isRunning();
  } else {
    whisperRec.stop();
    stt.start();
    dictationOn = true;
  }
  dictationEngine = s.sttEngine ?? 'uwp';
  pushOverlayState();
}
function stopDictation(): void {
  // Stop both: the engine may have been switched while dictating, and
  // stopping an idle one does nothing.
  whisperRec.stop();
  stt.stop();
  dictationOn = false;
  pushOverlayState();
}

/** Build the overlay's button model from the current settings + engine state:
 *  a chosen set of statuses (active = currently pinned) plus Clear-pins and
 *  Dictate action buttons. Capped at 8 to fit the fixed 2x4 grid. */
function buildOverlayButtons(settings: AppSettings): OverlayButton[] {
  const pinned = new Set((engine?.getState().pinnedItems ?? []).map((p) => p.key));
  const ids =
    settings.vrOverlay?.statusIds && settings.vrOverlay.statusIds.length > 0
      ? settings.vrOverlay.statusIds
      : settings.statuses.slice(0, 6).map((s) => s.id);
  const btns: OverlayButton[] = [];
  for (const id of ids.slice(0, 6)) {
    const st = settings.statuses.find((s) => s.id === id);
    if (!st) continue;
    btns.push({
      id: `status:${id}`,
      label: `${st.icon ?? ''} ${st.label}`.trim(),
      active: pinned.has(`status:${id}`),
    });
  }
  btns.push({ id: 'action:clearPins', label: '🧹 Clear pins', active: false });
  btns.push({
    id: 'action:dictate',
    label: dictationOn ? '🛑 Stop dictate' : '🎤 Dictate',
    active: dictationOn,
  });
  return btns;
}

function pushOverlayState(): void {
  if (!overlay.isRunning()) return;
  overlay.setState("Uv's Chat Box", buildOverlayButtons(store.get()));
}

/** Build the overlay runtime config (meters) from settings (cm). */
function overlayConfigFrom(settings: AppSettings): import('./overlay').OverlayConfig {
  const o = settings.vrOverlay;
  return {
    mode: o?.mode === 'wrist' ? 'wrist' : 'dashboard',
    hand: o?.hand === 'right' ? 'right' : 'left',
    sizeM: Math.max(0.05, Math.min(1, (o?.sizeCm ?? 22) / 100)),
    tiltDeg: o?.tiltDeg ?? -50,
    up: (o?.upCm ?? 2) / 100,
    fwd: (o?.fwdCm ?? 6) / 100,
    right: (o?.rightCm ?? 0) / 100,
  };
}

// ---- Discord Rich Presence ---------------------------------------------

function sessionMinutesStr(startMs: number): string {
  const min = Math.max(0, Math.floor((Date.now() - startMs) / 60_000));
  const h = Math.floor(min / 60);
  return h > 0 ? `${h}h ${min % 60}m` : `${min}m`;
}

/** Discord tokens that read VRChat's output log. */
const DISCORD_LOG_TOKENS = /\{(world|instanceType|players)\}/;

/** What VRChat's log says, unless VRChat is closed: after a crash the log still
 *  ends in the last world. */
function logSnapshot(): VrchatLogSnapshot {
  return vrchatWatch.isClosed() ? { ...EMPTY_LOG } : vrchatLog.getSnapshot();
}

/** The VRChat log reader runs when its own setting is on — or when Discord
 *  presence shows world / instance / player tokens, which would otherwise
 *  always come out empty. */
function vrchatLogNeeded(s: AppSettings): boolean {
  const d = s.discord;
  return (
    s.vrchatLog?.enabled === true ||
    s.sessionRecap?.enabled === true ||
    (sourcesWanted(s).ping && (s.ping?.mode ?? 'region') === 'region') ||
    sourcesWanted(s).vrchat ||
    // Also with no friend picked yet: the page suggests who you met.
    s.friendAlerts?.enabled === true ||
    s.activityLog?.enabled === true ||
    s.clubQuiet?.enabled === true ||
    (d?.enabled === true && DISCORD_LOG_TOKENS.test(`${d.details ?? ''} ${d.state ?? ''}`))
  );
}

// ---- Quiet in Clubs ----------------------------------------------------

let club: ClubState = NO_CLUB;

/** Is the song kept out of the chatbox right now? */
const songHidden = (): boolean => club.quiet && store.get().clubQuiet?.hideSong !== false;

/** Work out again whether this is a club, and start or stop the music. */
function checkClub(): void {
  const s = store.get();
  const snap = logSnapshot();
  // Between two worlds: stay quiet until the next one is known, or the music
  // would be on for a moment when you walk from club to club.
  const between = !snap.inWorld && !vrchatWatch.isClosed() && s.clubQuiet?.enabled && club.quiet;
  const next = clubState(snap.inWorld ? snap.world : between ? club.world : '', s.clubQuiet);
  const changed = next.quiet !== club.quiet || next.world !== club.world || next.word !== club.word;
  const flipped = next.quiet !== club.quiet;
  club = next;
  musicCapture.setEnabled(
    s.micMusic?.enabled === true && !(club.quiet && s.clubQuiet?.stopMusic !== false),
  );
  if (changed) win?.webContents.send(IPC.CLUB_STATE, club);
  if (flipped) {
    log.info(`[club] ${club.quiet ? 'quiet' : 'back to normal'}`);
    refreshLiveSoon(0);
  }
}

/** Fill {tokens} from current app state; unknown/empty tokens collapse out. */
function discordSubstitute(
  tpl: string,
  settings: AppSettings,
  song: import('../shared/types').MediaInfo | null,
): string {
  const snap = vrchatLogNeeded(settings) ? logSnapshot() : null;
  const st = settings.statuses.find((s) => s.id === engine?.getState().currentStatusId);
  const since = vrchatWatch.runningSince();
  const vals: Record<string, string> = {
    world: snap?.inWorld ? snap.world : '',
    instanceType: snap?.instanceType ?? '',
    players: snap?.inWorld ? String(snap.playerCount) : '',
    status: st ? `${st.icon ?? ''} ${st.label}`.trim() : '',
    title: song?.title ?? '',
    artist: song?.artist ?? '',
    session: since ? sessionMinutesStr(since) : '',
    time: new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: !settings.clock24h,
    }),
  };
  return fillDiscordTemplate(tpl, vals);
}

/** Both presence lines with tokens filled in. Song tokens use the live
 *  loop's latest track; when live updates are off, the current track is
 *  read directly (cheap: long-lived helper). */
async function discordLines(settings: AppSettings): Promise<{ details: string; state: string }> {
  const d = settings.discord;
  const tpl = `${d?.details ?? ''} ${d?.state ?? ''}`;
  // The live loop's last read only has a song when the Now Playing line is
  // on; otherwise read it here. A paused song isn't shown (the chatbox
  // hides it too).
  let song: import('../shared/types').MediaInfo | null = null;
  if (/\{(title|artist)\}/.test(tpl)) {
    song = await songNow(settings);
    if (!song?.playing) song = null;
  }
  return {
    details: discordSubstitute(d?.details ?? '', settings, song),
    state: discordSubstitute(d?.state ?? '', settings, song),
  };
}

async function pushDiscord(settings: AppSettings): Promise<void> {
  const d = settings.discord;
  if (!d?.enabled) return;
  // VRChat closed: nothing to show. (A standalone Quest plays without it.)
  if (vrchatWatch.isClosed() && !isRemoteHost(settings.osc.ip)) {
    discord.setActivity(null);
    return;
  }
  const since = vrchatWatch.runningSince();
  const lines = await discordLines(settings);
  discord.setActivity({
    ...lines,
    startTimestampMs: d.showElapsed && since ? since : undefined,
    largeImageKey: d.largeImageKey || undefined,
    largeImageText: d.largeImageText || undefined,
  });
}

/** Apply Discord settings: connect/disconnect + run a slow refresh timer so
 *  world/status/session changes reach the presence without the live loop. */
function reconfigureDiscord(settings: AppSettings): void {
  const d = settings.discord;
  discord.reconfigure(d?.enabled === true, d?.clientId ?? '');
  if (discordTimer) {
    clearInterval(discordTimer);
    discordTimer = null;
  }
  if (d?.enabled) {
    void pushDiscord(settings);
    discordTimer = setInterval(() => void pushDiscord(store.get()), 15_000);
  }
}

/** Start / stop / reconfigure the overlay from settings. Mode changes need a
 *  process restart (dashboard vs regular overlays are created differently);
 *  wrist placement/size changes are pushed live without a restart. */
let overlayRetry: NodeJS.Timeout | null = null;

function reconfigureOverlay(settings: AppSettings): void {
  if (settings.vrOverlay?.enabled !== true) {
    if (overlayRetry) {
      clearInterval(overlayRetry);
      overlayRetry = null;
    }
    overlay.stop();
    return;
  }
  // start() waits for SteamVR (it no longer launches it). Keep checking so
  // the overlay appears once SteamVR is opened, and comes back after it
  // was closed and reopened.
  if (!overlayRetry) {
    overlayRetry = setInterval(() => {
      const s = store.get();
      if (s.vrOverlay?.enabled === true && !overlay.isRunning()) {
        void overlay.start(overlayConfigFrom(s));
      }
    }, 15_000);
  }
  const cfg = overlayConfigFrom(settings);
  if (!overlay.isRunning()) {
    void overlay.start(cfg);
  } else if (overlay.currentMode() !== cfg.mode) {
    overlay.stop();
    void overlay.start(cfg);
  } else {
    overlay.setConfig(cfg); // live tune (no restart)
  }
}

async function gatherAndSend(settings: AppSettings): Promise<void> {
  // Re-entrancy guard: if a compose+send is already running, mark that we
  // need one more pass and return. The in-flight call reruns once on
  // completion with the latest store state. Fixes overlapping double-sends.
  if (gatherInFlight) {
    gatherRerun = true;
    return;
  }
  gatherInFlight = true;
  try {
    await gatherAndSendInner(settings);
  } finally {
    gatherInFlight = false;
    if (gatherRerun) {
      gatherRerun = false;
      void gatherAndSend(store.get());
    }
  }
}

/** The chatbox text for one update: the winning clip or the module lines,
 *  plus the second-row line. The main loop and the lyric fast path both use
 *  it, so they send the same thing. */
function composeChatbox(readings: FormatInput): {
  text: string;
  second: string;
  input: FormatInput;
} {
  const settings = readings.settings;
  const input: FormatInput = {
    ...readings,
    ...(songHidden() ? { media: null, currentLyric: null } : {}),
  };
  const clipPick = settings.chatboxClips?.enabled ? pickClip(input) : null;
  // What the user sent is shown above the clip, or it would seem lost.
  const mainText = clipPick
    ? [...(input.pinnedTexts ?? []).map((t) => t.trim()).filter(Boolean), clipPick.text].join('\n')
    : formatChatbox(input);
  const second = secondRow(input);
  const text = [mainText, second].filter((line) => line.trim()).join('\n');
  return { text, second, input };
}

/** The second row now. A line with nothing to show gives its turn away, so the
 *  row doesn't blink. */
function secondRow(input: FormatInput): string {
  const sc = input.settings.secondaryCycle;
  const ids = sc?.enabled ? (sc.moduleIds ?? []) : [];
  for (let i = 0; i < ids.length; i++) {
    const at = (secondaryCycleIndex + i) % ids.length;
    const line = formatSingleModule({ ...input, tzIndex: secondaryTz }, ids[at] ?? '');
    if (!line.trim()) continue;
    secondaryCycleIndex = at;
    return line;
  }
  return '';
}

/** Whose turn is it now? The second row and the timezone line each change on
 *  their own clock, not once per update. */
function takeTurns(settings: AppSettings): void {
  const now = Date.now();
  if (turnOver(tzSince, Math.max(2, settings.timezoneCycleSec || 0) * 1000, now)) {
    if (tzSince) tzIndex++;
    tzSince = now;
  }
  const sc = settings.secondaryCycle;
  const ids = sc?.enabled ? (sc.moduleIds ?? []) : [];
  if (
    ids.length > 0 &&
    turnOver(secondaryCycleLastAdvance, Math.max(2, sc!.intervalSec) * 1000, now)
  ) {
    if (secondaryCycleLastAdvance) {
      // Each time round it shows the next timezone.
      if (ids[secondaryCycleIndex % ids.length] === 'timezone') secondaryTz++;
      secondaryCycleIndex = (secondaryCycleIndex + 1) % ids.length;
    }
    secondaryCycleLastAdvance = now;
  }
}

/** What is on show because of a clock. While this stays the same, nothing has
 *  to be sent between two updates. */
function turnsKey(settings: AppSettings): string {
  const second = settings.secondaryCycle?.enabled === true;
  const a = lastAudio;
  const unmuted = !a.muted && !a.deafened && Date.now() - (a.mutedAt ?? a.changedAt) < 5000;
  return JSON.stringify([
    momentNow(),
    pinnedNow(settings).texts,
    second ? [secondaryCycleIndex, secondaryTz] : 0,
    moduleEnabled(settings, 'timezone') ? tzIndex : 0,
    sourcesWanted(settings).mute && unmuted,
  ]);
}

/** Keeps the look the same from one update to the next. */
const steadyLook = new SteadyLook();

/** Counts up when the settings change. */
let settingsNo = 0;
let settingsSeen: AppSettings | null = null;

/** The chatbox text from the last readings: nothing is read again. */
function composeNow(settings: AppSettings): string {
  const alone = momentNow();
  if (alone !== null) {
    return steadyLook.settle(
      { text: alone, typed: alone, pages: moment?.pages, passing: true },
      settings,
    );
  }
  const m = lastMedia;
  // Picked last: a pin removed while the readings came in is gone.
  const pinned = pinnedNow(settings);
  const { text, second, input } = composeChatbox({
    settings,
    media: m,
    stats: lastStats,
    audio: lastAudio,
    battery: lastBattery,
    afk: lastAfk,
    tzIndex,
    currentLyric: lastLyric,
    mediaPosSec: m && m.playing && m.title ? playbackPos(m) : null,
    vrchat: vrchatLogNeeded(settings) ? logSnapshot() : null,
    weather: lastWeather,
    sessionStartAt: vrchatWatch.runningSince(),
    ping: lastPing,
    pinnedTexts: pinned.texts,
  });
  // A page leaves little room: no half lines under it.
  const whole = pinned.pages ? wholeLines(text, settings) : text;
  if (settings !== settingsSeen) settingsNo++;
  settingsSeen = settings;
  const rows = second ? (settings.secondaryCycle?.moduleIds ?? []) : [];
  const typed = pinned.texts
    .map((t) => t.trim())
    .filter(Boolean)
    .join('\n');
  return steadyLook.settle(
    {
      text: whole,
      typed,
      turns: pinned.turns,
      song: m ? [m.title, m.artist] : [],
      lyrics: lastLyric ? `♪ ${lastLyric}`.split('\n') : [],
      second: {
        now: second,
        all: rows.map((id) => formatSingleModule({ ...input, tzIndex: secondaryTz }, id)),
      },
      pages: pinned.pages,
      setup: JSON.stringify([settingsNo, pinned.turns]),
      every: settings.updateIntervalSec * 1000,
    },
    settings,
  );
}

/** Everything the window shows live. */
function tellWindow(patch: Partial<LivePayload> = {}): void {
  win?.webContents.send(IPC.LIVE_UPDATE, {
    media: lastMedia,
    stats: lastStats,
    audio: lastAudio,
    battery: null,
    afk: lastAfk,
    instance: null,
    telemetry: null,
    time: new Date().toISOString(),
    preview: lastPreview,
    previewLevel: levelIn(lastPreviewLevel, store.get()),
    pinSince: pinRotation.shownSince(),
    ...patch,
  } satisfies LivePayload);
}

function tellPreview(text: string, level = steadyLook.levelFor(store.get())): void {
  lastPreview = text;
  lastPreviewLevel = level;
  tellWindow();
}

/** Between two updates (they can be an hour apart): show the next pin, second
 *  row or timezone when it's their turn, and send the text again before VRChat
 *  lets it fade. */
async function paceTick(): Promise<void> {
  if (!liveTimer || gatherInFlight || !shownTurns) return;
  if (osc.isPaused() || osc.isExternalChatbox()) return;
  const settings = store.get();
  takeTurns(settings);
  // Noted before the text is made: a turn that ends in between isn't missed.
  const turns = turnsKey(settings);
  if (turns !== shownTurns) {
    const text = composeNow(settings);
    shownTurns = turns;
    if (!text.trim()) return gatherAndSend(settings); // empties the chatbox
    tellPreview(text);
    if (text !== lastChatboxSent) return sendLive(text, settings);
  }
  const moves = labMoves(labConfig(settings.bubbleLook));
  if (
    lastChatboxSent &&
    // 100 ms less: timers can fire a hair early.
    Date.now() - lastChatboxSentAt >= (moves ? FRAME_MOVE_MS - 100 : KEEP_ALIVE_MS)
  ) {
    await sendLive(lastChatboxSent, settings);
  }
}

/** Send the live text. Noted as sent before it is: the main loop and the
 *  lyric fast path can get here at the same moment with the same line. */
async function sendLive(text: string, settings: AppSettings): Promise<void> {
  lastChatboxSent = text;
  lastChatboxSentAt = Date.now();
  // The sound is for something just sent, not for every update.
  const playSound = soundWanted && settings.osc.playSound;
  soundWanted = false;
  try {
    // Always straight to the chatbox: `false` opens VRChat's keyboard, which
    // an automatic update must never do.
    // The look that osc has now, also when it was changed during this update.
    await osc.sendChatbox(text, true, playSound, steadyLook.levelFor(store.get()));
  } catch (e) {
    if (lastChatboxSent === text) lastChatboxSent = '';
    throw e;
  }
}

/** The song's lyrics, or null when they aren't here within 1.5 s. A slow
 *  lookup keeps going, and a later update picks the lyrics up. */
function lyricsFor(m: MediaInfo): Promise<LyricsTrack | null> {
  return Promise.race([
    lyricsService.fetch(
      m.artist || 'Unknown',
      m.title,
      typeof m.duration === 'number' ? m.duration : null,
    ),
    new Promise<null>((r) => setTimeout(() => r(null), 1500)),
  ]);
}

const songKey = (m: MediaInfo): string => `${m.artist}::${m.title}`;

/** Where the song is right now, in seconds: the anchor the main loop keeps,
 *  moved on by the clock. */
function playbackPos(m: MediaInfo): number {
  const pos = lyricsPositionBase + (Date.now() - lyricsPositionAt) / 1000;
  return typeof m.duration === 'number' && m.duration > 0 ? Math.min(pos, m.duration) : pos;
}

/** Remember where the song is, to work out its position between reads.
 *  Done whenever music plays (not just with lyrics on), because both the
 *  {bar}/{time} tokens and the lyric line need it. Many apps (Spotify) only
 *  report their position every few seconds. */
function anchorPosition(m: MediaInfo | null): void {
  if (!m || !m.playing || !m.title) return;
  const key = songKey(m);
  const reportedPos = typeof m.position === 'number' ? m.position : 0;
  const now = Date.now();
  const estimate = lyricsPositionBase + (now - lyricsPositionAt) / 1000;
  if (key !== lyricsLastTrackKey) {
    lyricsLastTrackKey = key;
    lyricsPositionBase = reportedPos;
    lyricsPositionAt = now;
  } else if (
    typeof m.positionAt === 'number' ||
    reportedPos > lyricsPositionBase + 0.5 ||
    reportedPos < estimate - 5
  ) {
    // A timestamped position (media.ts already advanced it to now) is
    // always the best answer. Without one: forward = a fresher position;
    // well behind the estimate = a seek back or the song repeating
    // (small lags are just a slow-reporting app).
    lyricsPositionBase = reportedPos;
    lyricsPositionAt = now;
  }
}

/** Between two updates: paused, resumed, skipped or jumped? The lyrics follow
 *  right away instead of singing on until the next update. */
let emptyReads = 0;

async function watchPlayback(): Promise<void> {
  // Without a line for the song there is nothing to follow.
  if (!sourcesWanted(store.get()).media) return;
  const before = lastMedia;
  const m = await media.collect();
  if (!liveTimer || lastMedia !== before) return; // the live loop has read it meanwhile
  if (!m?.title) {
    // The player was closed. Once can be a hiccup.
    if (before && ++emptyReads >= 2) {
      lastMedia = null;
      refreshLiveSoon(0);
    }
    return;
  }
  emptyReads = 0;
  lastMediaAt = Date.now();
  const same = before && songKey(before) === songKey(m) && before.playing === m.playing;
  lastMedia = m;
  anchorPosition(m);
  if (!same) refreshLiveSoon(0);
}

const lowBatteryWanted = (s: AppSettings): boolean =>
  s.vrNotifications?.enabled === true && s.vrNotifications.onLowBattery;

/** VR low-battery toast: warn once per device when it drops below the
 *  threshold (and isn't charging); re-arm when it climbs back above so a
 *  device hovering at the line doesn't spam. PCVR devices only. */
function warnLowBattery(
  battery: import('../shared/types').BatteryStatus,
  settings: AppSettings,
): void {
  if (!battery.available) return;
  const pct = settings.vrNotifications?.lowBatteryPct ?? 20;
  for (const d of battery.devices) {
    // VR devices only: the laptop-battery fallback ("PC") isn't what this
    // setting is about.
    if (d.kind === 'other') continue;
    if (d.percent <= pct && !d.charging) {
      if (!lowBatteryWarned.has(d.name)) {
        lowBatteryWarned.add(d.name);
        // Queued, so a toast already on screen doesn't swallow it; if it
        // still couldn't show (SteamVR closed), try again next update.
        void vrNotifier
          .notify(
            { kind: 'battery', text: `🔋 ${d.name} battery ${d.percent}%` },
            {
              holdMs: (settings.vrNotifications?.durationSec ?? 6) * 1000,
              queue: true,
            },
          )
          .then((r) => {
            if (!r.ok) lowBatteryWarned.delete(d.name);
          });
      }
    } else if (d.percent > pct + 5 || d.charging) {
      lowBatteryWarned.delete(d.name); // re-arm past a hysteresis gap
    }
  }
}

/** The water reminder, in the headset only. */
function showWater(): ReturnType<VRNotifier['notify']> {
  return vrNotifier.notify(
    { kind: 'water', text: waterLine(waterCount++) },
    {
      holdMs: (store.get().vrNotifications?.durationSec ?? 6) * 1000,
      queue: true,
    },
  );
}

/** Runs every minute. Needs none of the VR Notifications switches. */
async function checkWater(): Promise<void> {
  const water = waterConfig(store.get().water);
  if (!water.enabled) return;
  if (!waterClock.tick(Date.now(), await steamVrRunning(), water.everyMin)) return;
  const r = await showWater();
  if (!r.ok) waterClock.missed(water.everyMin);
}

/** The alert has to come with live updates off too. */
async function checkLowBattery(): Promise<void> {
  if (!lowBatteryWanted(store.get()) || !(await steamVrRunning())) return;
  warnLowBattery(await batterySvc.collect(), store.get());
}

async function gatherAndSendInner(settings: AppSettings): Promise<void> {
  const want = sourcesWanted(settings);
  const [m, s, a] = await Promise.all([
    want.media ? media.collect() : Promise.resolve(null),
    want.stats ? sysStats.collect({ net: want.net }) : Promise.resolve(null),
    want.afk ? afkDet.poll(settings.afk.thresholdSec) : Promise.resolve(lastAfk),
  ]);

  if (a) lastAfk = a;
  lastAudio = osc.getAudioStatus();
  // Cache compose inputs for the lyric fast-path (so it can recompose
  // without re-polling these expensive sources).
  lastMedia = m;
  lastMediaAt = Date.now();
  lastStats = s;

  anchorPosition(m);

  // Only collect what a line, the second row or a clip uses, to avoid
  // needless network calls and processes.
  const vrLowBatt = lowBatteryWanted(settings);
  const [weatherSnap, batterySnap, pingReading] = await Promise.all([
    want.weather
      ? weatherSvc.get(settings.weather?.query ?? '', settings.weather?.auto ?? false)
      : Promise.resolve(null),
    want.battery ? batterySvc.collect() : Promise.resolve(null),
    want.ping ? pinger.read(currentPingTarget(settings)) : Promise.resolve(null),
  ]);
  lastPing = pingReading;
  lastWeather = weatherSnap;
  lastBattery = batterySnap;

  if (vrLowBatt && batterySnap) warnLowBattery(batterySnap, settings);

  // Live lyrics: the line being sung, when the toggle is on and music is
  // *actively* playing (paused = a stale line, and needless LRCLib requests).
  // Picked last: the lookups above can take seconds, and a line chosen
  // before them would be sent after the fast path already moved on.
  let currentLyric: string | null = null;
  let rawLyric: string | null = null;
  if (settings.liveLyrics?.enabled && !songHidden() && m && m.playing && m.title) {
    try {
      const track = await lyricsFor(m);
      if (track) {
        // No line before the first lyric (intro) or in a break.
        const lineNow = () => lyricsService.getCurrentLine(track, playbackPos(m)) || null;
        rawLyric = lineNow();
        currentLyric = rawLyric ? await enrichLyric(rawLyric, settings) : null;
        // The song moved on while the translation loaded: use the new line.
        const later = lineNow();
        if (later !== rawLyric) {
          rawLyric = later;
          currentLyric = later ? await enrichLyric(later, settings, 0) : null;
        }
        prefetchNextLyric(track, playbackPos(m), settings);
      }
    } catch (e) {
      log.warn('[lyrics] fetch failed in live loop:', e);
    }
  }
  // Keep the fast path's "last sent line" in sync with what the main loop
  // is about to send. It compares RAW lines (romaji/translation are added
  // later), so store the raw one, or it re-sends after every update.
  lastSentLyricLine = rawLyric;
  lastLyric = currentLyric;

  takeTurns(settings);
  const turns = turnsKey(settings);
  const text = composeNow(settings);
  shownTurns = turns;
  tellPreview(text);

  if (text.trim().length === 0) {
    // Nothing left to show (the last pin was removed): empty it now instead of
    // leaving the old text up until VRChat fades it.
    if (lastChatboxSent !== '') {
      lastChatboxSent = '';
      await osc.clear();
    }
  } else {
    // Content dedupe: if we just sent this exact text and the keep-alive
    // window hasn't expired, skip the send. VRChat keeps the chatbox
    // visible for ~20s without writes, so re-sending more often than
    // every ~15s just makes the user see the same message "again".
    const same = text === lastChatboxSent;
    const recent = Date.now() - lastChatboxSentAt < KEEP_ALIVE_MS;
    if (!same || !recent) {
      await sendLive(text, settings);
    }
    soundWanted = false;
  }

  // Auto-stop: if the loop was started JUST to rotate pins (not an explicit
  // "Start Live Updates"), the last pin is gone, AND the modules composed
  // nothing to show, stop the loop (the chatbox was emptied above) so we don't spin
  // forever sending nothing. The `text` check matters: enabled modules
  // (music, timezones, custom text) keep the loop — and the in-game bubble —
  // alive after the last pin is removed. Historically Smart Presence
  // re-pinned a status every tick so pins were never empty and this path
  // never fired; once presence was removed, stopping here on pins alone
  // wiped the module lines too and the chatbox kept "disconnecting".
  if (!explicitLive && visiblePins(settings).length === 0 && text.trim().length === 0) {
    lastChatboxSentAt = 0;
    stopLive();
  }
}

/**
 * Event-driven lyric line detector (Option B). Runs every 500ms while live
 * + liveLyrics are on. Computes the current synced lyric line from the
 * CACHED media snapshot + wall-clock-interpolated position + the in-memory
 * lyrics cache — no media poll, no network. When the line changes, it
 * recomposes the chatbox (reusing cached media/stats so it's cheap) and
 * sends immediately, so lyrics appear the instant the line flips instead of
 * lagging up to a full updateIntervalSec.
 *
 * Sends happen only on line CHANGE, and are paced to at most one every
 * `liveLyrics.intervalSec` (default 2s) so bursts of quick lines can't trip
 * VRChat's chatbox rate limit.
 */
async function lyricFastTick(settings: AppSettings): Promise<void> {
  // One at a time: ticks that piled up behind a slow lookup used to send
  // their (old) lines in one burst.
  if (lyricTickBusy) return;
  lyricTickBusy = true;
  try {
    await lyricFastTickInner(settings);
  } finally {
    lyricTickBusy = false;
  }
}

async function lyricFastTickInner(settings: AppSettings): Promise<void> {
  if (!settings.liveLyrics?.enabled || songHidden()) return;
  const m = lastMedia;
  if (!m || !m.playing || !m.title) return;

  let track;
  try {
    track = await lyricsFor(m); // from memory after the first lookup
  } catch {
    return;
  }
  // The song can be skipped, paused or stopped while we wait (here and for
  // the translation): its line must not go out under the next title.
  const stillPlaying = () =>
    liveTimer !== null && !!lastMedia?.playing && songKey(lastMedia) === songKey(m);
  if (!track || !stillPlaying()) return;

  prefetchNextLyric(track, playbackPos(m), settings);
  const lineNow = () => lyricsService.getCurrentLine(track, playbackPos(m)) || null;
  const line = lineNow();
  if (line === lastSentLyricLine) return; // no change → nothing to do (dedupe on RAW line)
  // Pace lyric updates: at most one every `intervalSec` (default 2s) since the
  // last chatbox send. Fast sections can change lines several times a second,
  // and VRChat's chatbox rate limiter (5 msgs / 5s) silently drops bursts —
  // which made lyrics look stuck. lastSentLyricLine is deliberately NOT
  // updated here, so the change is retried on the next 500ms tick and goes
  // out the moment the window opens — with the line current at THAT moment.
  const minGapMs = Math.max(1, settings.liveLyrics?.intervalSec ?? 2) * 1000;
  if (Date.now() - lastChatboxSentAt < minGapMs) return;

  // Enrich the raw line with romaji/translation for display (dedupe stays on
  // the raw line so we don't re-translate the same chorus repeatedly).
  const enriched = line ? await enrichLyric(line, settings) : null;
  // Over already: the next tick sends the new line.
  if (!stillPlaying() || lineNow() !== line) return;
  lastSentLyricLine = line;

  lastLyric = enriched;
  // The same lines, clip and second row as the main loop, from its last
  // readings (nothing is read again).
  const text = composeNow(settings);
  // Nothing new to show (e.g. a clip is winning and doesn't use lyrics).
  if (text.trim().length === 0 || text === lastChatboxSent) return;
  tellPreview(text);
  try {
    // Lyric path: lyric changed (we wouldn't be here otherwise) so this
    // is genuinely new content — always send and update the dedupe state
    // so the next live tick doesn't redundantly resend the same string.
    await sendLive(text, settings);
  } catch (e) {
    log.warn('[lyrics] fast-path send failed', e);
  }
}

/** Font, text effects, pill and Bubble Lab: how every message looks. */
function applyChatboxLook(settings: AppSettings): void {
  osc.setChatboxFont((settings.chatboxFont ?? 'plain') as FontStyle);
  osc.setChatboxMarkdown(!!settings.chatboxMarkdown);
  osc.setPill(pillWay(settings.pill));
  osc.setLook(labConfig(settings.bubbleLook));
  // The words are the same but not how or where they show, so the live loop
  // has to send them again.
  const look = JSON.stringify([
    settings.chatboxFont,
    !!settings.chatboxMarkdown,
    pillWay(settings.pill),
    settings.bubbleLook,
    !!settings.externalChatbox,
    settings.osc.ip,
    settings.osc.port,
  ]);
  if (look !== shownLook) lastChatboxSent = '';
  shownLook = look;
}

let shownLook = '';

function startLive(settings: AppSettings, explicit = false): void {
  if (explicit) explicitLive = true;
  pager.stop(); // the loop goes on with it
  clearLiveTimers();
  osc.configure(settings.osc);
  applyChatboxLook(settings);
  osc.setExternalChatbox(!!settings.externalChatbox);
  const interval = Math.max(1, settings.updateIntervalSec) * 1000;
  paceTimer = setInterval(() => {
    paceTick().catch((e) => log.warn('[live] send between updates failed:', e));
  }, 1000);
  liveIntervalMs = interval;
  liveLyricsOn = !!settings.liveLyrics?.enabled;
  void gatherAndSend(settings);
  // Ticks read the saved settings each time, so a settings change doesn't
  // need a restart (see liveSettingsChanged).
  liveTimer = setInterval(() => void gatherAndSend(store.get()), interval);
  // Event-driven lyric line detector — only when live lyrics are enabled.
  // 500ms granularity, but only SENDS on line change (see lyricFastTick).
  if (liveLyricsOn) {
    let ticks = 0;
    lyricFastTimer = setInterval(() => {
      if (++ticks % 2 === 0) void watchPlayback();
      void lyricFastTick(store.get());
    }, 500);
  }
  tellLive();
}

/** When live updates started (ms); null while they're off. A restart of the
 *  loop, for a new update speed say, doesn't count as a new start. */
let liveSince: number | null = null;

/** Live started or stopped, maybe by itself: the window and the tray show it. */
function tellLive(): void {
  const on = liveTimer !== null;
  if (on === (liveSince !== null)) return;
  liveSince = on ? Date.now() : null;
  win?.webContents.send(IPC.LIVE_STATE, liveSince);
  rebuildTrayMenu();
}

/** Settings were saved while live. Restarting the loop on every save sent a
 *  chatbox update per keystroke (VRChat drops bursts like that, and a
 *  half-typed line could stick). Restart only when the loop's timing
 *  changed; otherwise send one update once typing pauses. */
function liveSettingsChanged(settings: AppSettings): void {
  if (!liveTimer) return;
  const interval = Math.max(1, settings.updateIntervalSec) * 1000;
  if (interval !== liveIntervalMs || !!settings.liveLyrics?.enabled !== liveLyricsOn) {
    startLive(settings);
    return;
  }
  refreshLiveSoon(700);
}

/** One chatbox update in `ms` (later calls push it back). */
function refreshLiveSoon(ms: number): void {
  if (!liveTimer) return;
  if (liveRefreshTimer) clearTimeout(liveRefreshTimer);
  liveRefreshTimer = setTimeout(() => {
    liveRefreshTimer = null;
    if (liveTimer) void gatherAndSend(store.get());
  }, ms);
}

function stopLive(): void {
  // The keep-alive takes over with the last message, but not with one that was
  // gone long before.
  const st = engine?.getState();
  if (liveSince && st?.lastSentText && st.lastSentAt < liveSince) {
    engine.setState({ lastSentText: '' });
  }
  clearLiveTimers();
  endMoment();
  tellLive();
}

function clearLiveTimers(): void {
  if (liveRefreshTimer) {
    clearTimeout(liveRefreshTimer);
    liveRefreshTimer = null;
  }
  if (liveTimer) {
    clearInterval(liveTimer);
    liveTimer = null;
  }
  if (lyricFastTimer) {
    clearInterval(lyricFastTimer);
    lyricFastTimer = null;
  }
  if (paceTimer) {
    clearInterval(paceTimer);
    paceTimer = null;
  }
}

function startTelemetryStream(): void {
  // Always sample telemetry once/sec for the live network-flow widget,
  // even when not broadcasting, so the UI shows real idle/active rates.
  telemetryStop();
  let ticks = 0;
  telemetryTimer = setInterval(() => {
    if (!vrchatWatch.isRunning()) motion.stopIfSilent(10_000);
    // The only place that takes a sample: "per second" counts since the last one.
    tellWindow({ audio: osc.getAudioStatus(), telemetry: osc.sampleTelemetry() });
    ticks++;
    if (ticks % 5 === 0) void watchAfk();
    if (ticks % 30 === 0) osc.retryListen();
  }, 1000);
}

/** Keep the AFK state fresh between updates, for the chatbox and the window. */
async function watchAfk(): Promise<void> {
  const s = store.get();
  const inChatbox = sourcesWanted(s).afk;
  const replies = s.autoResponder?.enabled === true;
  if (!inChatbox && !replies) {
    lastAfk = { afk: false, idleSec: 0 };
    return;
  }
  // Nobody looks at it.
  if (!liveTimer && !replies && !win?.isVisible()) return;
  const before = lastAfk.afk;
  lastAfk = await afkDet.poll(s.afk.thresholdSec);
  if (inChatbox && lastAfk.afk !== before) refreshLiveSoon(0);
}

function telemetryStop(): void {
  if (telemetryTimer) {
    clearInterval(telemetryTimer);
    telemetryTimer = null;
  }
}

// IPC validation wrapper (item §4). Centralizes:
//   - zod parsing of renderer payloads (malformed input -> safe rejection)
//   - try/catch around every handler so a thrown error becomes an ActionResult
//     or a logged failure rather than an uncaught rejection in the renderer.
// Handlers are called as fn(PAYLOAD, event) — payload first. The payload's
// type is derived from the schema argument: a zod schema gives its parsed
// type; `null` gives `unknown`. So a schema-less handler that mistakenly
// declares the event first — `(_e: IpcMainInvokeEvent, raw) =>` — fails to
// compile instead of silently reading its payload off the event object (that
// swap broke the Quest ping test and Whisper audio + downloads).
type IpcInput<S> = S extends ZodSchema<infer T> ? T : unknown;

function safeHandle<S extends ZodSchema | null, TOut>(
  channel: string,
  schema: S,
  fn: (input: IpcInput<S>, event: IpcMainInvokeEvent) => Promise<TOut> | TOut,
): void {
  ipcMain.handle(channel, async (event, raw) => {
    let input: unknown = raw;
    if (schema) {
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        log.warn(`[ipc] rejected ${channel}: invalid payload`, parsed.error.issues);
        throw new Error(`Invalid payload for ${channel}`);
      }
      input = parsed.data;
    }
    try {
      return await fn(input as IpcInput<S>, event);
    } catch (err) {
      log.error(`[ipc] handler ${channel} failed:`, err);
      throw err instanceof Error ? err : new Error(String(err));
    }
  });
}

let wasPinning = true;
let activityWasOn = false;

const vrcxForLog = (s: AppSettings): boolean =>
  s.activityLog?.enabled === true && (s.activityLog.vrcx ?? s.friendAlerts?.vrcx?.enabled) === true;

/** Friend Alerts and the Activity Log, and where their news comes from. */
function reconfigureFriends(s: AppSettings): void {
  const alerts = s.friendAlerts?.enabled === true;
  const days = s.activityLog?.days ?? ACTIVITY_DAYS;
  activityLog.setEnabled(s.activityLog?.enabled === true, days);
  vrcx.setHistory(vrcxForLog(s) ? days : 0);
  vrcx.setEnabled((alerts && s.friendAlerts?.vrcx?.enabled === true) || vrcxForLog(s));
  void login?.setEnabled(alerts || s.activityLog?.enabled === true);
}

/** Bring every service in line with `settings`. The one place for this: a
 *  save, a reset, an import and a restore all go through here. */
function applySettings(settings: AppSettings): void {
  osc.configure(settings.osc);
  reconfigureOscQuery(settings);
  applyChatboxLook(settings);
  osc.setExternalChatbox(!!settings.externalChatbox);
  safety?.update(settings.safety);
  // Another engine was chosen while dictating: the old one is no longer shown.
  if (dictationOn && dictationEngine !== (settings.sttEngine ?? 'uwp')) stopDictation();
  if (settings.whisper) whisperRec.configure(settings.whisper);
  registerHotkeys();
  startRefreshLoop();
  autoResponder?.reconfigure();
  applyWindowModes(settings);
  liveSettingsChanged(settings);
  // Pins that were only kept are shown again.
  const pinning = settings.pinSentMessages !== false;
  if (pinning && !wasPinning) resumePins();
  wasPinning = pinning;
  // Start/stop the VRChat output-log tailer based on the current setting.
  // The log first: the reader starts with what happened already.
  reconfigureFriends(settings);
  const reading = vrchatLogNeeded(settings);
  // Switched on while the reader runs for something else: read it all again.
  if (settings.activityLog?.enabled === true && !activityWasOn && reading) vrchatLog.stop();
  activityWasOn = settings.activityLog?.enabled === true;
  if (reading) vrchatLog.start();
  else vrchatLog.stop();
  // VRCOSC-ported: AFK source preference is updated live so toggling
  // 'auto'/'vrchat'/'idle' in settings takes effect on the next tick.
  afkDet.setSource(settings.afk?.source);
  // Standalone-Quest awareness: a remote target means PC idle ≠ AFK.
  afkDet.setRemoteTarget(isRemoteHost(settings.osc.ip));
  reconfigureVrchatWatch(settings);
  reconfigureOverlay(settings);
  motion.setEnabled(settings.motionSounds?.enabled === true);
  checkClub(); // Music Through Mic too
  reconfigureDiscord(settings);
  pushOverlayState();
}

/** Main changed the settings itself: give the window the new ones, or its
 *  next save would put the old ones back. */
function pushSettings(): void {
  win?.webContents.send(IPC.SETTINGS_UPDATE, store.get());
}

/** Replace all settings with ones from a file (import, backup). Pins and the
 *  current status keep running as they are. */
async function replaceSettings(build: (current: AppSettings) => AppSettings): Promise<void> {
  await store.backupNow();
  // Built after the backup, from what is current then: a scheduled message
  // may have gone out meanwhile. The window hears of it before the write is
  // done, so an edit in between can't put the old settings back.
  const before = store.get();
  const swapIn = (next: AppSettings): Promise<void> => {
    const saved = store.save(next);
    applySettings(next);
    pushSettings();
    return saved;
  };
  try {
    await swapIn(build(before));
  } catch (e) {
    // Couldn't be written: reported as failed, so don't keep it in use.
    const { scheduled } = store.get();
    void swapIn({ ...before, scheduled, state: engine.getState() }).catch(() => {});
    throw e;
  }
}

/** A test message is up: live updates put their own text back after it. */
function putBackSoon(): void {
  lastChatboxSent = '';
  refreshLiveSoon(5000);
}

function registerIpc(): void {
  safeHandle(IPC.GET_SETTINGS, null, () => store.get());

  safeHandle(IPC.SAVE_SETTINGS, AppSettingsSchema, async (validated) => {
    // Validation guarantees the keys we touch are well-typed; we still cast
    // because AppSettings has many user-defined extension fields not in the
    // schema. Persisting the original object keeps those keys intact.
    // The window's copy of what main owns (pins, scheduled messages, the
    // active profile) can be old, so those keep their current values.
    const settings = fromWindow(
      validated as unknown as AppSettings,
      store.get(),
      engine.getState(),
    );
    await store.save(settings);
    // Not `settings`: a profile switch may have come in during the write.
    applySettings(store.get());
    return true;
  });

  safeHandle(IPC.RESET_SETTINGS, null, async () => {
    // Factory reset. Stop live sending first so nothing keeps pushing the old
    // pins, wipe settings.json back to defaults (store.reset keeps a backup of
    // the pre-reset file), then HARD-reset the engine's runtime state so any
    // restored pins / current status are cleared — not just the on-disk copy.
    // Returns the fresh settings; the renderer swaps them in and the engine's
    // emitted 'state' event clears the pins in the UI + live loop.
    explicitLive = false;
    stopLive();
    const fresh = await store.reset();
    engine.reset(fresh.state);
    applySettings(fresh);
    return fresh;
  });

  safeHandle(IPC.SEND_MESSAGE, MessageTextSchema, async (text): Promise<SendResult> => {
    const s = store.get();
    osc.configure(s.osc);
    // Nothing can go out: say so, and don't pin it (it would pop up later).
    if (osc.isExternalChatbox()) return { ok: false, reason: 'external' };
    if (osc.isPaused()) return { ok: false, reason: 'paused' };
    // Not "immediately": it goes into VRChat's keyboard to be checked there,
    // so it isn't on show yet and can't take turns with the pins.
    if (!s.osc.sendImmediately) {
      return toSendResult(await engine.run({ kind: 'sendText', text, noPin: true }));
    }
    // Route through the engine so AppState.lastSentText updates — that's
    // what the live loop reads when `pinSentMessages` is enabled to keep
    // the manual line in the rotation instead of letting it disappear
    // after VRChat's ~20s auto-clear.
    //
    // Per-text pin key: every UNIQUE manual message gets its own pin slot
    // so multiple manual sends can sit in the pin rotation simultaneously.
    // Re-sending the same text refreshes the existing slot (no duplicates).
    // The legacy default `pinKey: 'manual'` was the cause of "can only
    // ever pin one manual message" — every send overwrote the previous.
    //
    // Cap enforcement: respect `pinManualMax` (default 10) so the
    // rotation doesn't balloon. Drops the OLDEST manual pin to make room
    // (LRU eviction) so the latest message always wins a slot.
    const pinKey = `manual:${text}`;
    const max = s.pinManualMax ?? 10;
    const cur = engine.getState().pinnedItems ?? [];
    const manualPins = cur.filter((p) => p.key.startsWith('manual:'));
    const alreadyPinned = manualPins.some((p) => p.key === pinKey);
    if (s.pinSentMessages !== false && !alreadyPinned && manualPins.length >= max) {
      // Evict oldest manual pin (front of array — upsertPin appends).
      const oldest = manualPins[0];
      if (oldest) engine.removePin(oldest.key);
    }
    return toSendResult(await engine.run({ kind: 'sendText', text, pinKey }));
  });

  // ---- Pin management ----
  // Remove a specific pin slot by key.
  ipcMain.handle('pin:remove', (_e, key: string) => {
    if (typeof key !== 'string') return false;
    engine.removePin(key);
    return true;
  });
  // Clear ALL pins (used by the "Unpin all" UI + clearChatbox).
  ipcMain.handle('pin:clear', () => {
    engine.clearAllPins();
    return true;
  });

  safeHandle(IPC.SET_TYPING, TypingSchema, async (typing) => {
    // The dots are something sent to VRChat too.
    if (typing && (osc.isPaused() || osc.isExternalChatbox())) return true;
    const s = store.get();
    osc.configure(s.osc);
    await osc.setTyping(typing);
    return true;
  });

  safeHandle(IPC.CLEAR_CHATBOX, null, async () => {
    const s = store.get();
    osc.configure(s.osc);
    await engine.run({ kind: 'clearChatbox' });
    return true;
  });

  const sendTest = async (text: string, level?: SteadyLevel): Promise<SendResult> => {
    const s = store.get();
    osc.configure(s.osc);
    if (osc.isExternalChatbox()) return { ok: false, reason: 'external' };
    if (osc.isPaused()) return { ok: false, reason: 'paused' };
    await osc.sendChatbox(text, true, false, level);
    putBackSoon();
    return { ok: true };
  };
  safeHandle(IPC.PILL_TEST, null, () => sendTest('Pill test ✓'));
  // Your own chatbox when there is one, as the page shows it.
  safeHandle(IPC.LOOK_TEST, null, () =>
    lastPreview.trim()
      ? sendTest(lastPreview, levelIn(lastPreviewLevel, store.get()))
      : sendTest(LAB_SAMPLE),
  );

  safeHandle(IPC.START_LIVE, null, () => {
    liveAutoStartedByVrchat = false;
    startLive(store.get(), true); // explicit user request — keeps running w/o pins
    return true;
  });
  safeHandle(IPC.LIVE_STATE, null, () => liveSince);
  safeHandle(IPC.CONN_UPDATE, null, () => conn);
  safeHandle(IPC.STOP_LIVE, null, () => {
    explicitLive = false;
    liveAutoStartedByVrchat = false;
    stopLive();
    return true;
  });

  safeHandle(IPC.TEST_CONNECTION, null, async (): Promise<SendResult> => {
    const s = store.get();
    osc.configure(s.osc);
    if (osc.isExternalChatbox()) return { ok: false, reason: 'external' };
    if (osc.isPaused()) return { ok: false, reason: 'paused' };
    await osc.sendChatbox("Uv's Chat Box connected ✓", true, true);
    putBackSoon();
    return { ok: true };
  });

  // Battery: SteamVR device battery (HMD/controllers/trackers) when SteamVR
  // is running, else the PC/laptop battery. Includes a `diag` string from the
  // OpenVR probe so the panel can explain "no devices found".
  safeHandle(IPC.GET_BATTERY, null, async () => {
    const status = await batterySvc.collect();
    return {
      ...status,
      diag: batterySvc.vrError(),
      adb: batterySvc.adbState(),
      pending: batterySvc.isPending(),
    };
  });

  // Force a fresh adb probe (Battery panel "Re-scan" after the user plugs in
  // the Link cable / accepts the USB-debugging prompt / sets an adb path).
  safeHandle(IPC.QUEST_BATTERY_RESCAN, null, async () => {
    await batterySvc.rescanAdb();
    const status = await batterySvc.collect();
    return { ...status, diag: batterySvc.vrError(), adb: batterySvc.adbState() };
  });

  // ===== Phase 1 automation handlers =====

  safeHandle(IPC.RUN_ACTION, ActionSchema, (action) => engine.run(action as Action));

  safeHandle(IPC.SWITCH_PROFILE, IdSchema, (profileId) => {
    applyProfile(profileId);
    return true;
  });

  safeHandle(IPC.SET_STATUS, IdSchema, (statusId) => engine.run({ kind: 'setStatus', statusId }));

  safeHandle(IPC.GET_STATE, null, () => engine.getState());
  safeHandle(IPC.GET_HISTORY, null, () => engine.getHistory());
  safeHandle(IPC.UNDO_LAST, null, () => engine.undoLast());

  safeHandle(IPC.UPDATE_STATUS, null, () => (lastUpdate.currentVersion ? lastUpdate : null));
  safeHandle(IPC.CHECK_UPDATE, null, () => checkForUpdate());
  // APPLY_UPDATE now only downloads (with progress); INSTALL_UPDATE restarts
  // into the installer once the download is done.
  safeHandle(IPC.APPLY_UPDATE, null, () => downloadUpdate());
  safeHandle(IPC.INSTALL_UPDATE, null, () => installUpdate());

  // ---- VRCOSC-ported IPC ----
  safeHandle(IPC.WEATHER_GET, null, async () => {
    const s = store.get();
    return weatherSvc.get(s.weather?.query ?? '', s.weather?.auto ?? false, true);
  });

  // ---- Speech to text ----
  // The renderer drives a single STT engine at a time, picked by
  // settings.sttEngine. Both engines emit through the same STT_EVENT
  // channel so the renderer doesn't need to know which one is active.
  safeHandle(IPC.STT_START, null, () => {
    startDictation();
    return true;
  });
  safeHandle(IPC.STT_STOP, null, () => {
    stopDictation();
    return true;
  });

  // ---- Whisper (VRCOSC port) ----
  safeHandle(IPC.WHISPER_PUSH_PCM, null, (raw: unknown) => {
    if (!(raw instanceof ArrayBuffer)) return false;
    whisperRec.pushPcm(new Int16Array(raw));
    return true;
  });
  safeHandle(IPC.WHISPER_DOWNLOAD_STATE, null, () => whisperDl.latest());
  safeHandle(IPC.WHISPER_DOWNLOAD, null, async (raw: unknown) => {
    const c = (raw as { modelChoice?: string })?.modelChoice;
    const ok: ReadonlyArray<string> = ['tiny', 'tiny.en', 'base', 'base.en', 'small', 'small.en'];
    if (typeof c !== 'string' || !ok.includes(c)) return { ok: false, error: 'bad modelChoice' };
    try {
      const p = await whisperDl.download(
        c as 'tiny' | 'tiny.en' | 'base' | 'base.en' | 'small' | 'small.en',
      );
      return { ok: true, path: p };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });

  // ---- Open a Windows Settings page via ms-settings: URI ----
  // Whitelisted to the few we actually need so a compromised renderer can't
  // launch arbitrary URIs.
  const ALLOWED_SETTINGS = new Set(['privacy-speech', 'sound', 'privacy-microphone']);
  // One-shot media snapshot. The live loop only polls media when the media
  // module is enabled; the Ambient Reactive UI needs the signal regardless,
  // so we expose a direct query.
  safeHandle(IPC.GET_MEDIA_NOW, null, () => media.collect());

  // ---- Settings export / import ---------------------------------------
  // Save the entire AppSettings as a JSON file the user picks. Lets people
  // back up their config or move it between machines.
  safeHandle(IPC.EXPORT_SETTINGS, null, async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(win ?? undefined!, {
      title: 'Export settings',
      // Always start in Documents with a fresh dated name. With a bare file
      // name the dialog reopened the last folder used — that is how an
      // export once replaced the project's package.json.
      defaultPath: path.join(
        app.getPath('documents'),
        `uvs-chatbox-settings-${new Date().toISOString().slice(0, 10)}.json`,
      ),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (canceled || !filePath) return { ok: false, reason: 'cancelled' };
    if (!(await isReplaceableSettingsFile(filePath))) {
      return {
        ok: false,
        reason: `${path.basename(filePath)} isn't a settings export, so it wasn't replaced. Pick a new file name.`,
      };
    }
    try {
      await fsp.writeFile(filePath, JSON.stringify(forExport(store.get()), null, 2), 'utf-8');
      log.info(`[settings] exported to ${filePath}`);
      return { ok: true, path: filePath };
    } catch (e) {
      log.error('[settings] export failed:', e);
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  });

  // Load a JSON file and replace current settings with its contents. A file
  // that isn't a settings export is rejected; one from an older version gets
  // the same upgrade as settings.json. See forImport for what it can't change.
  safeHandle(IPC.IMPORT_SETTINGS, null, async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Import settings',
      ...startIn('settings'),
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (canceled || !filePaths[0]) return { ok: false, reason: 'cancelled' };
    pickedFrom.set('settings', path.dirname(filePaths[0]));
    try {
      const raw = await fsp.readFile(filePaths[0], 'utf-8');
      const parsed = JSON.parse(raw);
      const validated = AppSettingsSchema.safeParse(parsed);
      if (!validated.success) {
        return {
          ok: false,
          reason: `Invalid settings file: ${validated.error.issues[0]?.message ?? 'schema error'}`,
        };
      }
      const imported = store.normalize(validated.data as unknown as AppSettings);
      await replaceSettings((cur) => forImport(imported, cur, engine.getState()));
      log.info(`[settings] imported from ${filePaths[0]}`);
      return { ok: true, path: filePaths[0] };
    } catch (e) {
      log.error('[settings] import failed:', e);
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  });

  // ---- Launch on Windows startup --------------------------------------
  // Wraps app.setLoginItemSettings — adds a registry entry under
  // HKCU\Software\Microsoft\Windows\CurrentVersion\Run that auto-launches
  // the installed exe at login. Has no effect when running from `npm run
  // dev` (no installed path to register).
  safeHandle(IPC.SET_LOGIN_ITEM, null, (raw: unknown) => {
    const enabled = !!raw;
    app.setLoginItemSettings({ openAtLogin: enabled });
    log.info(`[startup] login-item ${enabled ? 'enabled' : 'disabled'}`);
    return true;
  });
  safeHandle(IPC.GET_LOGIN_ITEM, null, () => {
    return app.getLoginItemSettings().openAtLogin;
  });

  // ---- Global pause (panic switch) ------------------------------------
  safeHandle(IPC.PAUSE_GET, null, () => osc.isPaused());
  safeHandle(IPC.PAUSE_SET, null, async (paused) => {
    await pauseAll(!!paused);
    return !!paused;
  });

  // ---- VRChat output-log snapshot -------------------------------------
  safeHandle(IPC.VR_OVERLAY_STATUS, null, () => ({
    ready: overlay.isReady(),
    starting: overlay.isRunning() && !overlay.isReady(),
    problem: overlay.lastError(),
  }));
  safeHandle(IPC.VRCHAT_LOG_GET, null, () => logSnapshot());
  safeHandle(IPC.HOTKEY_PROBLEMS, null, () => hotkeyProblems);
  safeHandle(IPC.HOTKEY_HOLD, null, (hold) => holdHotkeys(hold === true));
  safeHandle(IPC.CLUB_STATE, null, () => club);
  safeHandle(IPC.GAME_PLAY, PlayGameSchema, ({ game, question }) => playGame(game, question));
  safeHandle(IPC.GAME_LAST, null, () => lastGame);
  // What Discord presence would show right now (panel preview).
  safeHandle(IPC.DISCORD_PREVIEW, null, () => discordLines(store.get()));

  // ---- AI (Anthropic / Claude) ----------------------------------------
  // All five AI features sit on top of one Anthropic client. Each handler
  // is a thin pass-through to the AiClient method; the renderer treats
  // {ok, data|error} responses uniformly.
  safeHandle(IPC.AI_TEST, null, () => ai.testConnection());
  safeHandle(IPC.AI_GENERATE_LINE, null, async (raw: unknown) => {
    const payload = (raw ?? {}) as {
      status?: string;
      music?: { title: string; artist: string } | null;
      world?: string;
    };
    const cfg = store.get().ai;
    return ai.generateLine({
      status: payload.status,
      music: payload.music ?? null,
      world: payload.world,
      persona: cfg?.persona ?? '',
    });
  });
  // ---- Auto-translate ------------------------------------------------
  // Cheap free-tier Google Translate endpoint (no key needed). For other
  // providers, swap the URL in the fetch call.
  ipcMain.handle(
    'translate:text',
    async (_e, payload: { text?: unknown; targetLang?: unknown }) => {
      if (!payload || typeof payload.text !== 'string' || typeof payload.targetLang !== 'string') {
        return { ok: false, error: 'text and targetLang required' };
      }
      const text = payload.text.trim();
      if (!text) return { ok: true, data: '' };
      const out = await translateText(text, payload.targetLang);
      if (!out) return { ok: false, error: 'translation failed' };
      return { ok: true, data: out };
    },
  );

  // ---- Network reachability test (Quest troubleshooting) ----
  safeHandle(IPC.NET_PING, null, async (raw: unknown) => {
    const ip = String((raw as { ip?: string })?.ip ?? '').trim();
    // Only hostnames / IPs — no shell anyway (execFile), but validate to be safe.
    if (!ip || !/^[a-zA-Z0-9.\-:]{1,64}$/.test(ip)) {
      return { ok: false, reachable: false, ms: null, error: 'Enter a valid IP first.' };
    }
    const r = await pingHost(ip);
    return { ok: true, ...r };
  });

  // ---- Live lyrics source health (panel shows a warning while LRCLib is down) ----
  safeHandle(IPC.LYRICS_STATUS, null, () => lyricsService.status());

  // ---- System Check: health of every outside service, with fixes ----
  safeHandle(IPC.SYSTEM_CHECK, null, () => {
    const s = store.get();
    return runSystemCheck({
      settings: s,
      osc: osc.health(),
      liveRunning: !!liveTimer,
      weatherEnabled: moduleEnabled(s, 'weather') && s.weather?.enabled !== false,
      overlayRunning: overlay.isReady(),
      overlayProblem: overlay.lastError(),
      discordStatus: () => discord.status(),
      micMusicStatus: () => musicCapture.status(),
      probeLyrics: () => lyricsService.probe(),
      probeWeather: async () => {
        const w = await weatherSvc.get(s.weather?.query ?? '', s.weather?.auto ?? false, true);
        return { available: w.available, city: w.city };
      },
      rescanAdb: () => batterySvc.rescanAdb(),
      questBatteryWanted:
        moduleEnabled(s, 'battery') ||
        (s.vrNotifications?.enabled === true && s.vrNotifications.onLowBattery),
      pingHost,
      updates: async () => {
        const u = await checkForUpdate();
        if (u.configured === false) {
          return {
            status: 'off',
            detail: isDev
              ? 'Disabled in dev builds'
              : 'Not set up for this build (see RELEASING.md)',
          };
        }
        if (u.error) {
          return {
            status: 'warn',
            detail: `Couldn't check for updates (${u.error})`,
            fix: 'Open Settings → Updates and press "Check now" to retry.',
          };
        }
        if (u.downloaded) {
          return {
            status: 'warn',
            detail: `v${u.latestVersion} is downloaded`,
            fix: 'Click "Restart to update" in the banner to install it.',
          };
        }
        if (u.available) {
          return {
            status: 'warn',
            detail: `v${u.latestVersion} is available (you have v${u.currentVersion})`,
            fix: 'Click "Download" in the update banner.',
          };
        }
        return { status: 'ok', detail: `Up to date (v${u.currentVersion})` };
      },
    });
  });

  // ---- Discord Rich Presence status (panel polls on mount) ----
  safeHandle(IPC.DISCORD_GET_STATUS, null, () => discord.status());

  // ---- SteamVR in-headset notification (manual test) ----
  safeHandle(IPC.VR_NOTIFY_TEST, null, () =>
    vrNotifier.notify(
      { kind: 'info', text: '✅ VR notifications are working' },
      {
        force: true,
        holdMs: (store.get().vrNotifications?.durationSec ?? 6) * 1000,
      },
    ),
  );

  // The card on the VR Notifications page, the same picture as in VR.
  safeHandle(IPC.VR_TOAST_PREVIEW, null, async () => {
    const png = await toastImage({ kind: 'water', text: waterLine(0) });
    return png ? `data:image/png;base64,${png.toString('base64')}` : '';
  });
  safeHandle(IPC.WATER_TEST, null, () => showWater());

  // ---- Session recap + friend alerts ----
  safeHandle(IPC.SESSIONS_LIST, null, async () => {
    const current = currentSession();
    const all = await sessionHistory.list();
    // Saved along the way: part of the current one, not a past session yet.
    const saved = all.find((r) => r.id === current?.id);
    return {
      current: current && saved ? mergeRecap(saved, current) : current,
      history: all.filter((r) => r !== saved),
    };
  });
  safeHandle(IPC.SESSIONS_CLEAR, null, async () => {
    await sessionHistory.clear();
    return true;
  });
  // ---- Movement sounds ----
  safeHandle(IPC.MOTION_GET_STATE, null, () => motion.getState());
  // Pick a sound file and copy it into userData/motion-sounds under a random
  // name, so the setting never points at a file the user later moves.
  safeHandle(IPC.MOTION_PICK_SOUND, null, async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Choose a sound',
      ...startIn('sound'),
      properties: ['openFile'],
      filters: [{ name: 'Sound', extensions: MOTION_EXTS }],
    });
    const src = filePaths[0];
    if (canceled || !src) return null;
    pickedFrom.set('sound', path.dirname(src));
    const ext = path.extname(src).slice(1).toLowerCase();
    if (!MOTION_EXTS.includes(ext)) return { error: 'Pick an MP3, WAV, OGG, FLAC or M4A file.' };
    const st = await fsp.stat(src);
    if (st.size > MOTION_MAX_BYTES)
      return { error: 'That file is over 15 MB. Pick a shorter sound.' };
    await fsp.mkdir(motionDir(), { recursive: true });
    const file = `${randomUUID()}.${ext}`;
    await fsp.copyFile(src, path.join(motionDir(), file));
    return { file, name: path.basename(src) };
  });
  safeHandle(IPC.MOTION_SOUND_DATA, IdSchema, async (file) => {
    if (!MOTION_FILE_RE.test(file)) throw new Error('bad sound file name');
    return fsp.readFile(path.join(motionDir(), file));
  });
  // Windows recording levels (dB), so "through my mic" can undo the
  // virtual cable's boost (Steam Streaming Microphone is +30 dB).
  safeHandle(IPC.MOTION_MIC_LEVELS, null, () => readMicLevels());
  // Music through my mic: a fresh MessagePort for the PCM stream. The page
  // asks again whenever it rebuilds its mix; the old port is replaced.
  safeHandle(IPC.MIC_MUSIC_CONNECT, null, (_input, event) => {
    if (!win || event.sender !== win.webContents) throw new Error('not the app window');
    const { port1, port2 } = new MessageChannelMain();
    musicCapture.attach(port1);
    event.sender.postMessage(IPC.MIC_MUSIC_PORT, null, [port2]);
  });
  safeHandle(IPC.MIC_MUSIC_GET_STATUS, null, () => musicCapture.status());
  safeHandle(IPC.NET_NOW, null, () => sysStats.netNow());
  safeHandle(IPC.PING_NOW, null, () => pinger.read(currentPingTarget(store.get())));

  safeHandle(IPC.VRCX_STATUS, null, () => vrcx.status());
  safeHandle(IPC.VRCHAT_LOGIN, VrchatLoginSchema, async (action): Promise<VrchatLoginStatus> => {
    if (!login) return { state: 'none', name: '', friends: 0, problem: '' };
    // Signing in takes a while: the page asks how it is going.
    if (action === 'signIn') login.signIn();
    else if (action === 'cancel') login.cancel();
    else if (action === 'signOut') await login.signOut();
    return login.status();
  });
  // ---- Activity Log ----
  safeHandle(IPC.ACTIVITY_PAGE, ActivityQuerySchema, (q) => {
    const list = store.get().friendAlerts?.names ?? [];
    return activityLog.page(q, (name, id) => knownFriend(name, id) || isFriend(list, name, id));
  });
  safeHandle(IPC.ACTIVITY_CLEAR, null, async () => {
    await activityLog.clear();
    return true;
  });
  safeHandle(IPC.ACTIVITY_EXPORT, null, async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(win ?? undefined!, {
      title: 'Save the Activity Log',
      defaultPath: path.join(
        app.getPath('documents'),
        `vrchat-activity-${new Date().toISOString().slice(0, 10)}.csv`,
      ),
      filters: [{ name: 'Table (CSV)', extensions: ['csv'] }],
    });
    if (canceled || !filePath) return { ok: false, reason: '' };
    try {
      await fsp.writeFile(filePath, activityCsv(await activityLog.list()), 'utf8');
      return { ok: true, reason: '' };
    } catch (e) {
      log.warn('[activity] export failed:', (e as Error).message);
      return { ok: false, reason: 'The file could not be saved. Is it open in another program?' };
    }
  });
  safeHandle(IPC.FRIEND_ALERT_TEST, null, async () => {
    await alertUser('friend', '👋 Test: a friend joined your instance');
    return true;
  });
  safeHandle(IPC.APP_VERSION, null, () => app.getVersion());

  // ---- Settings backups -----------------------------------------------
  safeHandle(IPC.BACKUPS_LIST, null, () => store.listBackups());
  safeHandle(IPC.BACKUPS_RESTORE, null, async (name) => {
    if (typeof name !== 'string') return false;
    const restored = await store.readBackup(name);
    if (!restored) return false;
    // Messages queued since the backup stay; ones it still lists were sent.
    await replaceSettings((cur) => ({
      ...restored,
      state: engine.getState(),
      scheduled: cur.scheduled,
    }));
    return true;
  });

  // ---- Scheduled send-later queue -------------------------------------
  safeHandle(IPC.SCHEDULE_LIST, null, () => store.get().scheduled ?? []);
  safeHandle(IPC.SCHEDULE_ADD, null, async (raw: unknown) => {
    const input = raw as { text?: string; fireAt?: number };
    const text = String(input?.text ?? '').trim();
    const fireAt = Number(input?.fireAt);
    if (!text || !Number.isFinite(fireAt) || fireAt <= Date.now()) {
      return { ok: false, reason: 'invalid' };
    }
    const cur = store.get();
    const id = `sched_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const next = {
      ...cur,
      scheduled: [...(cur.scheduled ?? []), { id, text, fireAt }],
    };
    await store.save(next);
    return { ok: true, id };
  });
  safeHandle(IPC.SCHEDULE_REMOVE, null, async (raw: unknown) => {
    const id = String(raw ?? '');
    const cur = store.get();
    await store.save({
      ...cur,
      scheduled: (cur.scheduled ?? []).filter((s) => s.id !== id),
    });
    return true;
  });

  // One-shot AFK snapshot. Used by the Smart AFK feature panel to show the
  // live away counter, so users can verify detection is actually working
  // before relying on it. Includes the SteamVR HMD reading so the panel can
  // show whether the headset is currently on the user's head.
  safeHandle(IPC.GET_AFK_NOW, null, async () => {
    return afkDet.poll(store.get().afk.thresholdSec);
  });

  safeHandle(IPC.OPEN_WINDOWS_SETTING, null, async (raw: unknown) => {
    const key = String(raw ?? '');
    if (!ALLOWED_SETTINGS.has(key)) {
      log.warn(`[shell] refused to open unknown setting "${key}"`);
      return false;
    }
    await shell.openExternal(`ms-settings:${key}`);
    return true;
  });
}

// ---- Profiles: where to send. Pins and the status stay as they are. ----
function applyProfile(profileId: string): void {
  const next = withProfile(store.get(), profileId);
  if (!next) return;
  void store.save(next).catch((e) => log.error('[settings] save failed:', e));
  osc.configure(next.osc);
  reconfigureOscQuery(next);
  applyChatboxLook(next);
  refreshLiveSoon(0);
  afkDet.setRemoteTarget(isRemoteHost(next.osc.ip));
  pushSettings();
  win?.webContents.send(IPC.STATE_UPDATE, engine.getState());
}

// ---- Global hotkeys (spec §10) via Electron globalShortcut ----
let hotkeyProblems: Record<string, HotkeyProblem> = {};
/** What is registered now, so a save that changes nothing leaves it alone. */
let hotkeysSet = '';
let hotkeyHoldTimer: NodeJS.Timeout | null = null;
const pressGate = new PressGate();

function registerHotkeys(): void {
  const s = store.get();
  const list = s.featureToggles.hotkeys && !hotkeyHoldTimer ? hotkeyList(s) : [];
  const wanted = JSON.stringify(list);
  // One that was taken is tried again: the other program may be closed now.
  if (wanted === hotkeysSet && !Object.values(hotkeyProblems).includes('taken')) return;
  hotkeysSet = wanted;
  globalShortcut.unregisterAll();
  const problems: typeof hotkeyProblems = {};
  const used = new Set<string>();
  for (const { id, accel } of list) {
    if (used.has(accel.toLowerCase())) {
      problems[id] = 'double';
      continue;
    }
    used.add(accel.toLowerCase());
    let ok = false;
    try {
      ok = globalShortcut.register(accel, () => {
        if (pressGate.isNew(id, Date.now())) void runHotkey(id);
      });
    } catch {
      /* not a shortcut Electron knows */
    }
    if (!ok) problems[id] = 'taken';
  }
  hotkeyProblems = problems;
  win?.webContents.send(IPC.HOTKEY_PROBLEMS, problems);
}

/** While the window reads a new shortcut, the old ones must not swallow it.
 *  They come back by themselves if the window never says it's done. */
function holdHotkeys(hold: boolean): void {
  if (hotkeyHoldTimer) clearTimeout(hotkeyHoldTimer);
  hotkeyHoldTimer = hold ? setTimeout(() => holdHotkeys(false), 20_000) : null;
  registerHotkeys();
}

async function runHotkey(id: string): Promise<void> {
  const target = id.slice(id.indexOf(':') + 1);
  if (id === 'dictate') {
    if (dictationOn) stopDictation();
    else startDictation();
  } else if (id === 'clear') {
    await engine.run({ kind: 'clearChatbox' });
  } else if (id === 'pause') {
    await pauseAll(!osc.isPaused());
  } else if (id.startsWith('profile:')) {
    applyProfile(target);
  } else if (id.startsWith('voice:')) {
    const cmd = store.get().voiceCommands?.commands.find((c) => c.id === target);
    if (cmd) await engine.runSequence(cmd.actions as Action[]);
  }
}

// ---- Refresh loop (spec §14A): re-send current state periodically ----
let refreshMs = 0;

function startRefreshLoop(): void {
  const s = store.get();
  // VRChat fades the text after about 20 seconds.
  const sec = Math.min(15, Math.max(8, s.refreshLoop.intervalSec));
  const ms = s.refreshLoop.enabled ? sec * 1000 : 0;
  // Unchanged: typing in the settings must not push the next one back.
  if (ms === refreshMs && (refreshTimer !== null || ms === 0)) return;
  stopRefreshLoop();
  refreshMs = ms;
  if (!ms) return;
  refreshTimer = setInterval(() => {
    // The pages of a long message, or a game, are being shown.
    if (pager.busy) return;
    keepAliveNow();
  }, ms);
}

/** Send the last message again, so VRChat doesn't let it fade. */
function keepAliveNow(): void {
  // While the live cycle loop is running it already owns keep-alive:
  // every tick re-sends the composed line (pins + modules) with its own
  // 15s keep-alive window. A raw lastSentText re-send here would (a)
  // flash the lone text over the composed cycle output and (b) — before
  // the noPin flag existed — land a DUPLICATE pin in the default
  // 'manual' slot ("pressing Available puts it twice" bug).
  if (liveTimer) return;
  const st = engine.getState();
  if (st.lastSentText) {
    // Re-send through the engine so the safety rate-limit still applies.
    // noPin: this text is already pinned under its real key (status:*/
    // manual:*) — don't re-pin it. bypassDedupe: re-sending identical
    // text is the entire point of a keep-alive.
    void engine.run({ kind: 'sendText', text: st.lastSentText, noPin: true, bypassDedupe: true });
  }
}

function stopRefreshLoop(): void {
  if (refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
}

// ---- Auto AFK responder (spec §14C) ----
// ---- Connection health + auto-reconnect (spec §12/§2) ----
function setConn(patch: Partial<ConnStatus>): void {
  conn = { ...conn, ...patch };
  win?.webContents.send(IPC.CONN_UPDATE, conn);
}

/** Show what came in from VRChat, at most four times a second. A busy avatar
 *  sends thousands of values a second, and the window redrew for each one. */
let connTimer: NodeJS.Timeout | null = null;
function tellConnSoon(): void {
  connTimer ??= setTimeout(() => {
    connTimer = null;
    if (win && !win.isDestroyed()) win.webContents.send(IPC.CONN_UPDATE, conn);
  }, 250);
}

/** How often the window is asked for a sign of life, and how many times in a
 *  row it may stay silent before it counts as frozen. */
const ALIVE_MS = 10_000;
const ALIVE_MISSES = 3;

/** Start a frozen or crashed window again. Sending goes on meanwhile: that is
 *  done here, not in the window. (Electron's own 'unresponsive' only comes
 *  when someone clicks in the frozen window.) */
function watchWindow(w: BrowserWindow): void {
  let asked = 0; // which question is waiting for an answer (0 = none)
  let count = 0;
  let missed = 0;
  let restarts = 0;
  const timer = setInterval(() => {
    if (w.isDestroyed() || w.webContents.isLoading() || w.webContents.isCrashed()) return;
    if (asked) {
      if (++missed < ALIVE_MISSES) return;
      log.warn('[window] frozen, starting it again');
      asked = 0;
      missed = 0;
      w.webContents.forcefullyCrashRenderer();
      return;
    }
    const mine = ++count;
    asked = mine;
    const answered = () => {
      if (asked !== mine) return;
      asked = 0;
      missed = 0;
    };
    w.webContents.executeJavaScript('0').then(answered, answered);
  }, ALIVE_MS);
  // A page stopped in the developer tools is not frozen.
  if (isDev) clearInterval(timer);
  w.on('closed', () => clearInterval(timer));
  w.webContents.on('render-process-gone', (_e, d) => {
    asked = 0;
    missed = 0;
    if (d.reason === 'clean-exit' || isQuitting || w.isDestroyed()) return;
    log.warn(`[window] stopped (${d.reason})`);
    // One that keeps crashing is left alone.
    if (++restarts > 3) return;
    setTimeout(() => !w.isDestroyed() && w.webContents.reload(), 500);
  });
}

// ---- Built-in updater: GitHub Releases via electron-updater ----
// The feed (owner/repo) is baked into resources/app-update.yml at package
// time from package.json "build.publish". Checks run in the background (20s
// after launch, then every 4h) and also on demand. Downloading is opt-in with
// progress; "Restart to update" installs it without a window — and a downloaded update also
// installs on the next normal quit (autoInstallOnAppQuit). See RELEASING.md.
let updaterLoaded: AppUpdater | null = null;
let updateStarted = false;
const updateMarker = new UpdateMarker(() =>
  path.join(app.getPath('userData'), 'update-started.json'),
);
let lastUpdate: UpdateStatus = { checking: false, available: false, currentVersion: '' };

/** electron-updater errors can be a full HTTP dump; reduce them to one line
 *  a person can act on. */
function friendlyUpdateError(raw: string): string {
  if (
    /Unable to find latest version|No published versions|HttpError: 404|status code 404/i.test(raw)
  ) {
    return 'No release published on GitHub yet';
  }
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|net::ERR_/i.test(raw)) {
    return "Can't reach GitHub — check your internet";
  }
  if (/sha512 checksum mismatch/i.test(raw)) return 'Download was corrupted — try again';
  const first = raw.split(/\r?\n/)[0] ?? raw;
  return first.length > 160 ? `${first.slice(0, 157)}…` : first;
}

/** Merge + push the update state to the renderer (banner + Settings). */
function sendUpdate(patch: Partial<UpdateStatus>): UpdateStatus {
  lastUpdate = { ...lastUpdate, ...patch, currentVersion: app.getVersion() };
  win?.webContents.send(IPC.UPDATE_STATUS, lastUpdate);
  return lastUpdate;
}

/** True when this build has a real update feed — not dev, not the old
 *  placeholder owner/repo. Avoids error spam on unconfigured builds. */
function updaterConfigured(): boolean {
  if (isDev) return false;
  try {
    const yml = readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8');
    return /provider:\s*\S+/.test(yml) && !/REPLACE_ME/.test(yml);
  } catch {
    return false;
  }
}

function getAutoUpdater(): AppUpdater | null {
  if (updaterLoaded) return updaterLoaded;
  try {
    // Lazy require so the app runs even if the dep isn't installed yet.
    const { autoUpdater } = require('electron-updater') as { autoUpdater: AppUpdater };
    autoUpdater.autoDownload = false; // the user chooses when to download
    // Quiet too, so not after one that failed.
    autoUpdater.autoInstallOnAppQuit = !lastUpdate.quietFailed;
    autoUpdater.logger = log;
    autoUpdater.on('update-available', (info: UpdateInfo) =>
      sendUpdate({
        checking: false,
        available: true,
        latestVersion: info.version,
        notes: typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined,
      }),
    );
    autoUpdater.on('update-not-available', () => sendUpdate({ checking: false, available: false }));
    autoUpdater.on('download-progress', (p: ProgressInfo) =>
      sendUpdate({ downloading: true, percent: Math.round(p.percent ?? 0) }),
    );
    autoUpdater.on('update-downloaded', (info: UpdateInfo) =>
      sendUpdate({
        downloading: false,
        downloaded: true,
        percent: 100,
        latestVersion: info.version ?? lastUpdate.latestVersion,
      }),
    );
    autoUpdater.on('error', (err: Error) => {
      log.error('[updater] error event:', err);
      sendUpdate({ checking: false, downloading: false, error: friendlyUpdateError(err.message) });
    });
    updaterLoaded = autoUpdater;
    return autoUpdater;
  } catch (e) {
    log.warn('[updater] electron-updater unavailable:', e);
    return null;
  }
}

async function checkForUpdate(): Promise<UpdateStatus> {
  if (!updaterConfigured()) {
    return sendUpdate({
      checking: false,
      available: false,
      configured: false,
      error: isDev ? 'Updates are disabled in dev builds' : 'Updates are not set up for this build',
    });
  }
  const updater = getAutoUpdater();
  if (!updater) return sendUpdate({ configured: true, error: 'Updater unavailable' });
  // Mid-download or already downloaded: a fresh check would only reset that.
  if (lastUpdate.downloading || lastUpdate.downloaded) return lastUpdate;
  try {
    sendUpdate({ checking: true, configured: true, error: undefined });
    const result = await updater.checkForUpdates();
    const latest: string | undefined = result?.updateInfo?.version;
    return sendUpdate({
      checking: false,
      available: !!latest && isNewerVersion(latest, app.getVersion()),
      latestVersion: latest,
    });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    log.error('[updater] checkForUpdate failed:', error);
    return sendUpdate({ checking: false, error: friendlyUpdateError(error) });
  }
}

/** Download the available update (progress arrives via UPDATE_STATUS). */
async function downloadUpdate(): Promise<boolean> {
  const updater = getAutoUpdater();
  if (!updater || !updaterConfigured() || !lastUpdate.available) return false;
  try {
    sendUpdate({ downloading: true, percent: 0, error: undefined });
    await updater.downloadUpdate();
    return true;
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    log.error('[updater] download failed:', error);
    sendUpdate({ downloading: false, error: friendlyUpdateError(error) });
    return false;
  }
}

/** Quit, install the downloaded update without a window, and open the app
 *  again. After a quiet update that failed, the normal installer opens. */
function installUpdate(): boolean {
  const updater = getAutoUpdater();
  if (!updater || !lastUpdate.downloaded || updateStarted) return false;
  updateStarted = true;
  const quiet = !lastUpdate.quietFailed;
  // Only once the app has closed: files still in use would stop the install.
  // Ahead of electron-updater's own handler, which doesn't open the app again.
  app.prependOnceListener('quit', () => {
    if (quiet) updateMarker.leave(lastUpdate.latestVersion ?? '');
    updater.quitAndInstall(quiet, true);
  });
  // Set first so close-to-tray can't swallow the quit.
  isQuitting = true;
  setImmediate(() => app.quit());
  return true;
}

/** Status toasts, one after the other. Of several quick changes only the last
 *  one waits. */
let statusToast: string | null = null;
let toasting = false;

async function toastStatus(label: string): Promise<void> {
  statusToast = label;
  if (toasting) return;
  toasting = true;
  while (statusToast !== null) {
    const toast: Toast = { kind: 'status', text: statusToast };
    statusToast = null;
    const holdMs = (store.get().vrNotifications?.durationSec ?? 6) * 1000;
    await vrNotifier.notify(toast, { holdMs, queue: true }).catch(() => undefined);
  }
  toasting = false;
}

function wireEventSources(): void {
  // Audio status changes (inbound OSC) -> immediate UI nudge.
  osc.on('audio', (a: AudioStatus) => {
    lastAudio = a;
    // Show "Muted" / "Unmuted" now, not at the next update (which could
    // miss the short "Unmuted" window entirely).
    if (sourcesWanted(store.get()).mute) refreshLiveSoon(150);
    tellWindow();
  });

  // VRChat /avatar/parameters/AFK -> feed the detector (VRCOSC-style).
  osc.on('vrchat-afk', (e: { afk: boolean; at: number }) => {
    afkDet.setVrchatAfk(e.afk);
  });
  osc.on('vrchat-vrmode', (mode: number) => {
    afkDet.setVrchatVrMode(mode);
    vrchatVrMode = mode;
    // VRChat only says it now and then: remember it for when this app is
    // restarted while VRChat runs.
    const cur = store.get();
    const seen = cur.vrModeSeen;
    if (seen?.mode === mode && seen.at >= (vrchatWatch.runningSince() ?? Date.now())) return;
    store
      .save({ ...cur, vrModeSeen: { mode, at: Date.now() } })
      .catch((e) => log.warn('[settings] save failed:', e));
  });
  // VRChat closed: its last AFK / VRMode values no longer apply, and the
  // session is over (recap).
  vrchatWatch.on('stopped', (startedAt: number | null) => {
    afkDet.resetVrchat();
    osc.resetAudio();
    motion.reset();
    checkClub();
    void finishSession(startedAt);
    friendAlerts.onLeftRoom();
    activityLog.onClosed(Date.now());
    void pushDiscord(store.get());
    vrchatVrMode = null;
  });
  vrchatWatch.on('started', () => void pushDiscord(store.get()));
  // VRChat is running, and its real start time is known.
  vrchatWatch.on('session', (since: number) => {
    const seen = store.get().vrModeSeen;
    if (vrchatVrMode === null && seen && seen.at >= since) {
      vrchatVrMode = seen.mode;
      afkDet.setVrchatVrMode(seen.mode);
    }
    refreshLiveSoon(0); // the session timer has its real start now
  });
  // A slow reading that came in after the update that wanted it.
  batterySvc.onLate = () => refreshLiveSoon(0);
  sysStats.onLate = () => refreshLiveSoon(0);

  // Movement sounds: forward detector events to the renderer's player.
  motion.on('move', (move: MotionMove) => sendMotion({ type: 'move', move }));
  motion.on('once', (id: string) => sendMotion({ type: 'once', id }));
  motion.on('state', (state: MotionLive) => sendMotion({ type: 'state', state }));

  // What was "sent" while paused never left, and pausing cleared the chatbox:
  // forget it, or the same text would wait for the next keep-alive on resume.
  osc.on('paused', () => {
    lastChatboxSent = '';
    lastChatboxSentAt = 0;
    if (!osc.isPaused()) refreshLiveSoon(0);
  });

  // Live OSC parameter monitor (spec §12).
  osc.on('monitor', (m: { address: string; value: string; at: number }) => {
    if (store.get().motionSounds?.enabled) motion.feed(m.address, m.value);
    conn.monitor = [m, ...conn.monitor].slice(0, 20);
    tellConnSoon();
  });

  // OSC transport errors -> health + auto-reconnect (spec §2/§12).
  osc.on('error', (e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    setConn({ health: 'error', lastError: msg });
    // Attempt a reconfigure shortly after (VRChat may have reset OSC).
    setTimeout(() => {
      try {
        osc.configure(store.get().osc);
        setConn({ health: 'connected', lastOkAt: Date.now(), lastError: undefined });
      } catch {
        setConn({ health: 'reconnecting' });
      }
    }, 2000);
  });

  // Engine -> renderer state/history streaming. Also debounce-persist the
  // runtime state (pinned statuses/messages, current status, variables) into
  // settings.json so it survives a restart even if the user never clicks Save.
  engine.on('state', (st: AppState) => {
    win?.webContents.send(IPC.STATE_UPDATE, st);
    // Keep the VR overlay's active-status highlights in sync with pins.
    pushOverlayState();
    // Reflect the new status in Discord presence (throttled in the service).
    if (store.get().discord?.enabled) void pushDiscord(store.get());
    if (stateSaveTimer) clearTimeout(stateSaveTimer);
    stateSaveTimer = setTimeout(() => {
      stateSaveTimer = null;
      saveState();
    }, 1500);
  });
  // VR toast when a status is set (PCVR only), not when one is taken away.
  engine.on('status-set', (id: string) => {
    const cur = store.get();
    if (!cur.vrNotifications?.enabled || !cur.vrNotifications.onStatusChange) return;
    const status = cur.statuses.find((s) => s.id === id);
    void toastStatus(status ? `${status.icon ?? ''} ${status.label ?? id}`.trim() : id);
  });
  engine.on('history', () => {
    win?.webContents.send(IPC.STATE_UPDATE, engine.getState());
  });
  engine.on('profile', (profileId: string) => applyProfile(profileId));
  engine.on('set-paused', (paused: boolean) => void pauseAll(paused));
  engine.on('stop-dictation', stopDictation);

  // Pin-cycle: when a sendText fires (phrase, status, etc.) while pin
  // mode is on, the engine asks the live loop to compose + send NOW
  // instead of letting the lone phrase flash by itself. We honor that
  // only if live updates are actually running; otherwise sendText
  // already wrote directly to OSC.
  engine.on('sent', showPages);
  engine.on('play-game', (game: GameId) => void playGame(game));
  engine.on('pinned', (key: string) => {
    endMoment();
    pinRotation.show(key, Date.now());
    soundWanted = true;
  });
  engine.on('cleared', () => {
    endMoment();
    tellPreview('');
    lastChatboxSent = '';
    lastChatboxSentAt = 0;
  });
  engine.on('request-tick', (tick: { added: boolean; forgot?: boolean }) => {
    // No loop running? A pin was just added while "Live Updates" is off.
    // Auto-start a loop (explicit=false) so pins rotate/keep-alive even
    // without the user pressing Start. startLive already fires one tick.
    if (!liveTimer) {
      // Taking one away must not start it: the user may have pressed Stop.
      const s = store.get();
      if (!tick.added) {
        // Nothing else will empty it when that was the text on show.
        if (tick.forgot) {
          endMoment();
          tellPreview('');
          void osc.clear().catch((e) => log.warn('[osc] clear failed:', e));
        }
      } else if (s.pinSentMessages !== false) {
        startLive(s, false);
      } else {
        const pages = pagesFor(engine.getState().lastSentText, s);
        void osc
          .sendChatbox(pages[0] ?? '', true, s.osc.playSound, pagesLevel(pages, s))
          .catch((e) => log.warn('[osc] send failed:', e));
        showPages(pages);
      }
      return;
    }
    // Fire the tick NOW.
    void gatherAndSend(store.get());
    // Reset the scheduled live timer so the next tick fires a full
    // `updateIntervalSec` from now — not a fraction of a second later,
    // which would produce a double-send for every manual / phrase /
    // status click that lands close to a scheduled tick boundary.
    clearInterval(liveTimer);
    const intervalMs = Math.max(1, store.get().updateIntervalSec) * 1000;
    liveTimer = setInterval(() => void gatherAndSend(store.get()), intervalMs);
  });
}

/** Pins from last time are shown as pinned, so they have to be sent too. */
function resumePins(): void {
  const pinned = engine.getState().pinnedItems?.length ?? 0;
  if (!liveTimer && pinned > 0 && store.get().pinSentMessages !== false) startLive(store.get());
}

/** What the window is told about a send. */
function toSendResult(r: ActionResult): SendResult {
  return r.ok ? { ok: true } : { ok: false, reason: r.error };
}

/** Write the pins and last message down (they change without a save). */
function saveState(): void {
  store
    .save({ ...store.get(), state: engine.getState() })
    .catch((e) => log.error('[settings] save failed:', e));
}

/** settings.json was damaged at startup: say what happened to it. */
function tellAboutRecovery(): void {
  const r = store.recovery;
  if (!r) return;
  const options = {
    type: 'warning' as const,
    title: "Uv's Chat Box",
    message: r.backup
      ? `Your settings file was ${r.reason}, so the latest backup was restored.`
      : `Your settings file was ${r.reason} and there was no usable backup, so you're starting with the defaults.`,
    detail:
      (r.backup ? 'Changes made since that backup may be missing.' : '') +
      (r.damaged ? `\n\nThe damaged file was kept here:\n${r.damaged}` : ''),
    buttons: ['OK'],
  };
  const shown = win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
  shown.catch((e) => log.warn('[settings] recovery message failed:', e));
}

app.whenReady().then(async () => {
  if (!isFirstCopy) return;
  // Grant microphone access by default. Without this, Chromium silently
  // denies getUserMedia() in Electron — even when Windows-level mic privacy
  // settings allow apps. The Ambient Reactive UI's voice glow relies on
  // microphone access; the Speech-to-Text feature is unaffected (it uses
  // Windows's UWP SpeechRecognizer, not the renderer mic).
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    // Electron's permission strings: "media" covers mic + camera
    // requests issued by getUserMedia().
    if (permission === 'media') {
      log.info('[perm] granting renderer permission "media"');
      callback(true);
    } else {
      callback(false);
    }
  });
  // Some Chromium code paths call setPermissionCheckHandler instead of the
  // request handler (synchronous lookup). Approve "media" the same way.
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
    return permission === 'media';
  });

  let settings = await store.load();
  // Another program has the file open. Going on would start with the defaults
  // and then save those over settings that are fine.
  while (store.recovery?.reason === 'unreadable') {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      title: "Uv's Chat Box",
      message: "Your settings file can't be opened right now.",
      detail:
        'Another program (antivirus, backup or sync) is probably using it. Nothing is lost: close that program or wait a moment, then try again.',
      buttons: ['Try again', 'Quit'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 1) {
      app.quit();
      return;
    }
    settings = await store.load();
  }
  if (!store.recovery) void pruneMotionSounds(settings);

  // Initialize Phase 1 engine pieces now that settings exist.
  safety = new SafetyGuard(settings.safety);
  engine = new ActionEngine(osc, safety, () => store.get(), settings.state);
  autoResponder = new AutoResponder(engine, afkDet, osc, () => store.get());
  wasPinning = settings.pinSentMessages !== false;
  // A message from last time that isn't pinned is over.
  const { lastSentText, pinnedItems } = engine.getState();
  if (lastSentText && !pinnedItems?.some((p) => p.text === lastSentText)) {
    engine.setState({ lastSentText: '' });
  }

  registerIpc();
  wireEventSources();

  // Forward all speech-to-text events from the recognizer to the renderer.
  // The renderer drives UI state from these (ready -> show "listening",
  // phrase -> populate textarea, error/fatal -> revert + show message).
  stt.on('event', (e) => routeSttEvent(e));
  stt.on('stopped', () => {
    win?.webContents.send(IPC.STT_EVENT, { event: 'stopped' });
    if (dictationOn) {
      dictationOn = false;
      pushOverlayState();
    }
  });

  // ---- SteamVR overlay control panel: clicks -> app actions ----
  overlay.on('ready', () => pushOverlayState());
  overlay.on('click', (id: string) => {
    if (id.startsWith('status:')) {
      // A lit button takes the status away again, like on the Status page.
      if ((engine.getState().pinnedItems ?? []).some((p) => p.key === id)) engine.removePin(id);
      else void engine.run({ kind: 'setStatus', statusId: id.slice('status:'.length) });
    } else if (id === 'action:clearPins') {
      engine.clearAllPins();
      pushOverlayState();
    } else if (id === 'action:dictate') {
      if (dictationOn) stopDictation();
      else startDictation();
    }
  });

  // VRCOSC-style voice commands: match STT phrases against the user table.
  voiceMatcher = new VoiceCommandMatcher(
    () => store.get().voiceCommands,
    async (actions, _src) => {
      try {
        await engine.runSequence(actions as Action[]);
      } catch (e) {
        log.warn('[voice] runSequence failed:', (e as Error).message);
      }
    },
  );
  // Whisper engine — shares the STT_EVENT channel and voice commands, so the
  // renderer (and voice matcher) don't care which engine heard the phrase.
  whisperRec.on('event', (e) => routeSttEvent(e));
  whisperRec.on('stopped', () => {
    win?.webContents.send(IPC.STT_EVENT, { event: 'stopped' });
    if (dictationOn) {
      dictationOn = false;
      pushOverlayState();
    }
  });
  // Download progress -> renderer.
  whisperDl.on('event', (e) => win?.webContents.send(IPC.WHISPER_DOWNLOAD_EVENT, e));

  // Apply AFK source preference now and on every save (settings 'save' below).
  afkDet.setSource(settings.afk?.source);
  afkDet.setRemoteTarget(isRemoteHost(settings.osc.ip));

  osc.configure(settings.osc); // begin listening immediately for audio params
  reconfigureOscQuery(settings);
  applyChatboxLook(settings);
  osc.setExternalChatbox(!!settings.externalChatbox);
  setConn({ health: 'connected', lastOkAt: Date.now() });
  createWindow();
  tellAboutRecovery();
  ensureTray();
  startTelemetryStream();

  // Scheduled-send tick. 5s resolution is plenty for human-scale delays;
  // the entry survives restarts because it lives in settings. One message per
  // check, so several due together don't overwrite each other.
  scheduleTimer = setInterval(async () => {
    engine.dropExpiredPins();
    // Can't be sent now: wait (it counts as missed after a while).
    if (osc.isPaused() || osc.isExternalChatbox()) return;
    const cur = store.get();
    const item = nextDue(cur.scheduled ?? [], Date.now());
    if (!item) return;
    try {
      await store.save({
        ...cur,
        scheduled: (cur.scheduled ?? []).filter((s) => s.id !== item.id),
      });
    } catch (e) {
      log.warn('[schedule] save remaining failed', e);
    }
    const r = await engine.run({
      kind: 'sendText',
      text: item.text,
      pinKey: `scheduled:${item.id}`,
      pinForMs: Math.max(SCHEDULE_SHOW_MS, pagesMs(pagesFor(item.text, cur))),
    });
    log.info(`[schedule] ${r.ok ? 'sent' : `blocked (${r.error})`} ${item.id}`);
  }, 5000);

  // Scheduled status-by-time. Checks once every 20s; fires each enabled entry
  // exactly once when the local clock reaches its HH:MM (edge-triggered via
  // lastScheduledStatusMinute so a 20s cadence can't double-fire within the
  // same minute).
  scheduledStatusTimer = setInterval(() => {
    const cur = store.get();
    const list = cur.scheduledStatuses ?? [];
    if (list.length === 0) return;
    const d = new Date();
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (hhmm !== lastScheduledStatusMinute) scheduledDone.clear();
    lastScheduledStatusMinute = hhmm;
    for (const entry of list) {
      if (!entry.enabled || entry.time !== hhmm || scheduledDone.has(entry.id)) continue;
      scheduledDone.add(entry.id);
      const status = cur.statuses.find((s) => s.id === entry.statusId);
      if (!status) continue;
      void engine.run({ kind: 'setStatus', statusId: entry.statusId, replace: true });
      log.info(`[schedule-status] ${hhmm} → ${status.label}`);
    }
  }, 20_000);

  registerHotkeys();
  startRefreshLoop();
  // The AFK line belongs to a break that is over; if this one isn't, it is
  // sent again.
  engine.removePin('autoresponder');
  engine.dropExpiredPins();
  autoResponder.start();
  resumePins();
  // Session recap + friend alerts ride on the VRChat log's events. A new log
  // file means a new VRChat session (or the reader re-reading from the top).
  vrchatLog.on('file', () => {
    sessionRecorder.reset();
    activityLog.onFile();
  });
  vrchatLog.on('self', (name: string) => {
    sessionRecorder.setSelf(name);
    friendAlerts.setSelf(name);
    activityLog.setSelf(name);
  });
  vrchatLog.on('notice', (n: LogNotice) => {
    friendAlerts.onNotice(n);
    activityLog.onNotice(n);
  });
  vrchatLog.on('world', (e: LogWorldEvent) => {
    sessionRecorder.onWorld(e);
    friendAlerts.onWorld(e.at, e.instanceType);
    activityLog.onWorld(e);
  });
  vrchatLog.on('leftRoom', (at: number) => {
    friendAlerts.onLeftRoom();
    activityLog.onLeftRoom(at);
  });
  vrchatLog.on('join', (e: LogPlayerEvent) => {
    sessionRecorder.onJoin(e.name);
    friendAlerts.onJoin(e);
    activityLog.onJoin(e);
  });
  vrchatLog.on('leave', (e: LogPlayerEvent) => {
    friendAlerts.onLeave(e);
    activityLog.onLeave(e);
  });
  vrchatLog.on('update', checkClub);
  sessionSongTimer = setInterval(() => void sampleSessionSong(), 20_000);
  lowBatteryTimer = setInterval(() => void checkLowBattery(), 60_000);
  waterTimer = setInterval(() => void checkWater(), 60_000);
  reconfigureFriends(settings);
  activityWasOn = settings.activityLog?.enabled === true;
  powerMonitor.on('resume', () => login?.reconnect());
  if (vrchatLogNeeded(settings)) vrchatLog.start();

  // Auto-start/stop the live loop with VRChat.exe. Only a loop the watcher
  // itself started is stopped on game exit — a manual Start stays running
  // (e.g. users who target a remote Quest and never run VRChat locally).
  vrchatWatch.on('started', autoStartLive);
  vrchatWatch.on('stopped', () => {
    if (liveAutoStartedByVrchat && liveTimer) {
      log.info('[vrchatWatch] VRChat exited — stopping live updates');
      explicitLive = false;
      stopLive();
    }
    liveAutoStartedByVrchat = false;
  });
  reconfigureVrchatWatch(settings);
  reconfigureOverlay(settings);
  musicCapture.on('status', (st: import('../shared/types').MicMusicStatus) =>
    win?.webContents.send(IPC.MIC_MUSIC_STATUS, st),
  );
  checkClub(); // Music Through Mic too
  discord.on('status', (s: ReturnType<typeof discord.status>) =>
    win?.webContents.send(IPC.DISCORD_STATUS, s),
  );
  reconfigureDiscord(settings);

  // Background update checks (packaged builds with a real feed only): once
  // shortly after launch, then every 4 hours. Nothing downloads without the
  // user clicking — the renderer shows a banner when an update is available.
  if (updaterConfigured()) {
    const quietFailed = updateMarker.failed(app.getVersion());
    if (quietFailed) {
      log.warn('[updater] the last quiet update did not go through');
      sendUpdate({ quietFailed });
    }
    setTimeout(() => void checkForUpdate(), quietFailed ? 3_000 : 20_000);
    setInterval(() => void checkForUpdate(), 4 * 60 * 60_000);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  // Also here: a tray Quit may not pass through window-all-closed.
  musicCapture.dispose();
});

app.on('window-all-closed', () => {
  // Keep the app alive in the tray ONLY when close-to-tray is actually
  // enabled. Previously this checked only `tray exists`, which is always
  // true — so the app stayed running headless even with close-to-tray
  // off, and could never be quit by closing the window (the root of the
  // "cannot be closed / failed to uninstall" install-lock errors).
  const keepAlive =
    !isQuitting && tray && !tray.isDestroyed() && store.get().ui?.closeToTray !== false;
  if (keepAlive) return;

  stopLive();
  stopRefreshLoop();
  autoResponder?.stop();
  void saveSessionSoFar(); // before the watcher forgets when it began
  vrchatWatch.stop();
  vrcx.dispose();
  login?.dispose();
  friendAlerts.dispose();
  activityLog.dispose();
  motion.dispose();
  if (sessionSongTimer) clearInterval(sessionSongTimer);
  if (lowBatteryTimer) clearInterval(lowBatteryTimer);
  if (waterTimer) clearInterval(waterTimer);
  if (overlayRetry) clearInterval(overlayRetry);
  overlay.stop();
  vrNotifier.dispose();
  musicCapture.dispose();
  batterySvc.dispose();
  sysStats.dispose();
  media.dispose();
  vrActivity.dispose();
  discord.stop();
  if (discordTimer) {
    clearInterval(discordTimer);
    discordTimer = null;
  }
  stt.stop();
  telemetryStop();
  if (scheduleTimer) {
    clearInterval(scheduleTimer);
    scheduleTimer = null;
  }
  if (scheduledStatusTimer) {
    clearInterval(scheduledStatusTimer);
    scheduledStatusTimer = null;
  }
  globalShortcut.unregisterAll();
  oscQuery.stop();
  osc.close();
  if (process.platform !== 'darwin') app.quit();
});

// Make sure the tray icon goes away when the app really quits.
app.on('before-quit', (e) => {
  isQuitting = true;
  oscQuery.stop(); // says goodbye, so VRChat forgets our port
  // Finish writing settings first (a pin or change from the last second).
  if (!isFirstCopy || !engine || settingsWritten) return;
  e.preventDefault();
  settingsWritten = true;
  if (stateSaveTimer) {
    clearTimeout(stateSaveTimer);
    stateSaveTimer = null;
    saveState();
  }
  const giveUp = new Promise((r) => setTimeout(r, 3000));
  void Promise.race([
    Promise.allSettled([store.flushed(), saveSessionSoFar(), sessionSaving]),
    giveUp,
  ]).then(() => {
    app.quit();
    // A frozen window can't close itself. Left behind, it would keep running
    // without the app and block the next install.
    setTimeout(() => {
      if (win && !win.isDestroyed()) win.destroy();
    }, 2000);
  });
});
app.on('quit', () => {
  // electron-updater installs a downloaded update now, quietly.
  if (lastUpdate.downloaded && !lastUpdate.quietFailed && !updateStarted) {
    updateMarker.leave(lastUpdate.latestVersion ?? '');
  }
  if (tray && !tray.isDestroyed()) tray.destroy();
  tray = null;
});
