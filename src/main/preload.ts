// Preload script: the *only* bridge between the sandboxed renderer and the
// main process. Every function exposed here is a narrow, typed wrapper around
// a specific IPC channel — no raw ipcRenderer, no node APIs leak to the page.
//
// Security notes:
//   - contextIsolation:true + nodeIntegration:false are enforced in main.ts.
//   - We expose a single object on `window.chatbox` (see global.d.ts).
//   - Event subscribers return an unsubscribe function so listeners can be
//     cleaned up on React unmount.

import type { ActivityPage, ActivityQuery } from '../shared/activity';
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC } from '../shared/types';
import type { ClubState } from '../shared/clubs';
import type { GameId, GamePlayed, GameResult } from '../shared/games';
import type { HotkeyProblem } from '../shared/hotkeys';
import type {
  SendResult,
  AppSettings,
  BatteryStatus,
  Action,
  ActionResult,
  AppState,
  HistoryEntry,
  ConnStatus,
  LivePayload,
  UpdateStatus,
  HealthCheck,
  SttPushEvent,
  MediaInfo,
  AfkState,
  SessionRecap,
  VrcxStatus,
  VrchatLoginAction,
  VrchatLoginStatus,
  MotionLive,
  MotionPush,
  MicMusicStatus,
} from '../shared/types';

// Music through my mic: main sends a MessagePort that carries the PCM. Ports
// can't cross contextBridge, so hand it to the page with window.postMessage
// (the page passes it on to its AudioWorklet).
ipcRenderer.on(IPC.MIC_MUSIC_PORT, (e: IpcRendererEvent) => {
  window.postMessage({ type: 'uvs-mic-music-port' }, '*', e.ports);
});

const sub = <T>(channel: string, cb: (payload: T) => void): (() => void) => {
  const handler = (_e: IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
};

const api = {
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke(IPC.GET_SETTINGS),
  saveSettings: (s: AppSettings): Promise<boolean> => ipcRenderer.invoke(IPC.SAVE_SETTINGS, s),
  resetSettings: (): Promise<AppSettings> => ipcRenderer.invoke(IPC.RESET_SETTINGS),
  /** Settings the main process changed itself (profile, import, restore). */
  onSettingsUpdate: (cb: (s: AppSettings) => void): (() => void) => sub(IPC.SETTINGS_UPDATE, cb),
  sendMessage: (text: string): Promise<SendResult> => ipcRenderer.invoke(IPC.SEND_MESSAGE, text),
  setTyping: (typing: boolean): Promise<boolean> => ipcRenderer.invoke(IPC.SET_TYPING, typing),
  clearChatbox: (): Promise<boolean> => ipcRenderer.invoke(IPC.CLEAR_CHATBOX),
  pillTest: (): Promise<SendResult> => ipcRenderer.invoke(IPC.PILL_TEST),
  lookTest: (): Promise<SendResult> => ipcRenderer.invoke(IPC.LOOK_TEST),
  startLive: (): Promise<boolean> => ipcRenderer.invoke(IPC.START_LIVE),
  stopLive: (): Promise<boolean> => ipcRenderer.invoke(IPC.STOP_LIVE),
  /** When live updates started (ms), null while they're off. */
  liveSince: (): Promise<number | null> => ipcRenderer.invoke(IPC.LIVE_STATE),
  onLiveState: (cb: (since: number | null) => void) => sub<number | null>(IPC.LIVE_STATE, cb),
  testConnection: (): Promise<SendResult> => ipcRenderer.invoke(IPC.TEST_CONNECTION),
  getBattery: (): Promise<BatteryStatus & { diag?: string; pending?: boolean }> =>
    ipcRenderer.invoke(IPC.GET_BATTERY),

  // ---- Phase 1 automation ----
  runAction: (a: Action): Promise<ActionResult> => ipcRenderer.invoke(IPC.RUN_ACTION, a),
  switchProfile: (id: string): Promise<boolean> => ipcRenderer.invoke(IPC.SWITCH_PROFILE, id),
  setStatus: (id: string): Promise<ActionResult> => ipcRenderer.invoke(IPC.SET_STATUS, id),
  getState: (): Promise<AppState> => ipcRenderer.invoke(IPC.GET_STATE),
  getHistory: (): Promise<HistoryEntry[]> => ipcRenderer.invoke(IPC.GET_HISTORY),
  undoLast: (): Promise<ActionResult> => ipcRenderer.invoke(IPC.UNDO_LAST),
  checkUpdate: (): Promise<UpdateStatus> => ipcRenderer.invoke(IPC.CHECK_UPDATE),
  applyUpdate: (): Promise<boolean> => ipcRenderer.invoke(IPC.APPLY_UPDATE),

  onLiveUpdate: (cb: (p: LivePayload) => void) => sub<LivePayload>(IPC.LIVE_UPDATE, cb),
  onStateUpdate: (cb: (s: AppState) => void) => sub<AppState>(IPC.STATE_UPDATE, cb),
  getConn: (): Promise<ConnStatus> => ipcRenderer.invoke(IPC.CONN_UPDATE),
  onConnUpdate: (cb: (c: ConnStatus) => void) => sub<ConnStatus>(IPC.CONN_UPDATE, cb),
  getUpdateStatus: (): Promise<UpdateStatus | null> => ipcRenderer.invoke(IPC.UPDATE_STATUS),
  onUpdateStatus: (cb: (s: UpdateStatus) => void) => sub<UpdateStatus>(IPC.UPDATE_STATUS, cb),

  // ---- VRCOSC-ported: Weather ----
  getWeather: (): Promise<{
    available: boolean;
    city: string;
    tempC: number;
    tempF: number;
    code: number;
    desc: string;
    windKph: number;
    fetchedAt: number;
  }> => ipcRenderer.invoke(IPC.WEATHER_GET),

  pingHost: (
    ip: string,
  ): Promise<{ ok: boolean; reachable: boolean; ms: number | null; error?: string }> =>
    ipcRenderer.invoke(IPC.NET_PING, { ip }),
  vrNotifyTest: (): Promise<{ ok: boolean; error?: string; debug?: string }> =>
    ipcRenderer.invoke(IPC.VR_NOTIFY_TEST),
  waterTest: (): Promise<{ ok: boolean; error?: string; debug?: string }> =>
    ipcRenderer.invoke(IPC.WATER_TEST),
  toastPreview: (): Promise<string> => ipcRenderer.invoke(IPC.VR_TOAST_PREVIEW),
  vrOverlayStatus: (): Promise<{ ready: boolean; starting: boolean; problem: string }> =>
    ipcRenderer.invoke(IPC.VR_OVERLAY_STATUS),
  getLyricsStatus: (): Promise<{ available: boolean; error: string; retryInSec: number }> =>
    ipcRenderer.invoke(IPC.LYRICS_STATUS),
  systemCheck: (): Promise<HealthCheck[]> => ipcRenderer.invoke(IPC.SYSTEM_CHECK),
  discordPreview: (): Promise<{ details: string; state: string }> =>
    ipcRenderer.invoke(IPC.DISCORD_PREVIEW),
  installUpdate: (): Promise<boolean> => ipcRenderer.invoke(IPC.INSTALL_UPDATE),
  getDiscordStatus: (): Promise<{ state: string; error: string; showing: boolean }> =>
    ipcRenderer.invoke(IPC.DISCORD_GET_STATUS),
  onDiscordStatus: (cb: (s: { state: string; error: string; showing: boolean }) => void) =>
    sub<{ state: string; error: string; showing: boolean }>(IPC.DISCORD_STATUS, cb),
  questBatteryRescan: (): Promise<BatteryStatus & { diag?: string; adb?: unknown }> =>
    ipcRenderer.invoke(IPC.QUEST_BATTERY_RESCAN),

  // ---- Session recap + friend alerts ----
  sessionsList: (): Promise<{ current: SessionRecap | null; history: SessionRecap[] }> =>
    ipcRenderer.invoke(IPC.SESSIONS_LIST),
  sessionsClear: (): Promise<boolean> => ipcRenderer.invoke(IPC.SESSIONS_CLEAR),
  onSessionsUpdated: (cb: () => void) => sub<void>(IPC.SESSIONS_UPDATED, () => cb()),
  vrchatLogin: (action: VrchatLoginAction): Promise<VrchatLoginStatus> =>
    ipcRenderer.invoke(IPC.VRCHAT_LOGIN, action),
  vrcxStatus: (): Promise<VrcxStatus> => ipcRenderer.invoke(IPC.VRCX_STATUS),
  activityPage: (q: ActivityQuery): Promise<ActivityPage> =>
    ipcRenderer.invoke(IPC.ACTIVITY_PAGE, q),
  activityClear: (): Promise<boolean> => ipcRenderer.invoke(IPC.ACTIVITY_CLEAR),
  activityExport: (): Promise<{ ok: boolean; reason: string }> =>
    ipcRenderer.invoke(IPC.ACTIVITY_EXPORT),
  onActivityUpdated: (cb: () => void) => sub<void>(IPC.ACTIVITY_UPDATED, () => cb()),
  friendAlertTest: (): Promise<boolean> => ipcRenderer.invoke(IPC.FRIEND_ALERT_TEST),
  // ---- Movement sounds ----
  motionGetState: (): Promise<MotionLive> => ipcRenderer.invoke(IPC.MOTION_GET_STATE),
  /** Open a file picker; the chosen sound is copied into the app's folder. */
  motionPickSound: (): Promise<{ file: string; name: string } | { error: string } | null> =>
    ipcRenderer.invoke(IPC.MOTION_PICK_SOUND),
  motionSoundData: (file: string): Promise<Uint8Array> =>
    ipcRenderer.invoke(IPC.MOTION_SOUND_DATA, file),
  /** Each microphone's Windows recording level in dB. */
  motionMicLevels: (): Promise<{ name: string; db: number }[]> =>
    ipcRenderer.invoke(IPC.MOTION_MIC_LEVELS),
  onMotion: (cb: (e: MotionPush) => void) => sub<MotionPush>(IPC.MOTION_EVENT, cb),
  // ---- Music through my mic ----
  /** Ask main for a fresh PCM port; it arrives as a window 'message' event
   *  { type: 'uvs-mic-music-port' } with the port in event.ports. */
  micMusicConnect: (): Promise<void> => ipcRenderer.invoke(IPC.MIC_MUSIC_CONNECT),
  micMusicStatus: (): Promise<MicMusicStatus> => ipcRenderer.invoke(IPC.MIC_MUSIC_GET_STATUS),
  onMicMusicStatus: (cb: (s: MicMusicStatus) => void) =>
    sub<MicMusicStatus>(IPC.MIC_MUSIC_STATUS, cb),
  /** Network speed now, in Mbps; null when it can't be read. */
  netNow: (): Promise<{ online: boolean; down: number; up: number } | null> =>
    ipcRenderer.invoke(IPC.NET_NOW),
  /** Current Ping-line reading: median ms (null = not answering) and what
   *  it's measured to; null when a custom host is empty or invalid. */
  pingNow: (): Promise<{ ms: number | null; label: string } | null> =>
    ipcRenderer.invoke(IPC.PING_NOW),
  // ---- "What's new" ----
  appVersion: (): Promise<string> => ipcRenderer.invoke(IPC.APP_VERSION),

  // ---- Whisper STT ----
  whisperPushPcm: (buf: ArrayBuffer): Promise<boolean> =>
    ipcRenderer.invoke(IPC.WHISPER_PUSH_PCM, buf),
  whisperDownload: (modelChoice: string): Promise<{ ok: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke(IPC.WHISPER_DOWNLOAD, { modelChoice }),
  whisperDownloadState: (): Promise<{
    event: string;
    model?: string;
    got?: number;
    total?: number;
    path?: string;
    message?: string;
  } | null> => ipcRenderer.invoke(IPC.WHISPER_DOWNLOAD_STATE),
  onWhisperDownload: (
    cb: (e: {
      event: string;
      model?: string;
      got?: number;
      total?: number;
      path?: string;
      message?: string;
    }) => void,
  ) =>
    sub<{
      event: string;
      model?: string;
      got?: number;
      total?: number;
      path?: string;
      message?: string;
    }>(IPC.WHISPER_DOWNLOAD_EVENT, cb),

  // ---- Speech to text ----
  startSpeechToText: (): Promise<boolean> => ipcRenderer.invoke(IPC.STT_START),
  stopSpeechToText: (): Promise<boolean> => ipcRenderer.invoke(IPC.STT_STOP),
  onSpeechEvent: (cb: (e: SttPushEvent) => void) => sub<SttPushEvent>(IPC.STT_EVENT, cb),

  // Open a whitelisted ms-settings:* URI (e.g. "privacy-speech").
  openWindowsSetting: (name: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.OPEN_WINDOWS_SETTING, name),

  /** One-shot current-media snapshot. Returns null if nothing is playing. */
  getMediaNow: (): Promise<MediaInfo | null> => ipcRenderer.invoke(IPC.GET_MEDIA_NOW),

  /** One-shot AFK / idle snapshot. */
  getAfkNow: (): Promise<AfkState> => ipcRenderer.invoke(IPC.GET_AFK_NOW),

  // ---- Settings export / import + login item + quit ----
  exportSettings: (): Promise<{ ok: boolean; reason?: string; path?: string }> =>
    ipcRenderer.invoke(IPC.EXPORT_SETTINGS),
  importSettings: (): Promise<{ ok: boolean; reason?: string; path?: string }> =>
    ipcRenderer.invoke(IPC.IMPORT_SETTINGS),
  setLoginItem: (enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC.SET_LOGIN_ITEM, enabled),
  getLoginItem: (): Promise<boolean> => ipcRenderer.invoke(IPC.GET_LOGIN_ITEM),

  // ---- Scheduled send-later queue ----
  scheduleAdd: (
    text: string,
    fireAt: number,
  ): Promise<{ ok: boolean; id?: string; reason?: string }> =>
    ipcRenderer.invoke(IPC.SCHEDULE_ADD, { text, fireAt }),
  scheduleRemove: (id: string): Promise<boolean> => ipcRenderer.invoke(IPC.SCHEDULE_REMOVE, id),
  scheduleList: (): Promise<Array<{ id: string; text: string; fireAt: number }>> =>
    ipcRenderer.invoke(IPC.SCHEDULE_LIST),

  // ---- Global pause (panic switch) ----
  getPaused: (): Promise<boolean> => ipcRenderer.invoke(IPC.PAUSE_GET),
  setPaused: (paused: boolean): Promise<boolean> => ipcRenderer.invoke(IPC.PAUSE_SET, paused),
  onPauseUpdate: (cb: (p: boolean) => void) => sub<boolean>(IPC.PAUSE_UPDATE, cb),

  // ---- Shortcuts, Quiet in Clubs ----
  getHotkeyProblems: (): Promise<Record<string, HotkeyProblem>> =>
    ipcRenderer.invoke(IPC.HOTKEY_PROBLEMS),
  onHotkeyProblems: (cb: (p: Record<string, HotkeyProblem>) => void) =>
    sub<Record<string, HotkeyProblem>>(IPC.HOTKEY_PROBLEMS, cb),
  holdHotkeys: (hold: boolean): Promise<void> => ipcRenderer.invoke(IPC.HOTKEY_HOLD, hold),
  getClubState: (): Promise<ClubState> => ipcRenderer.invoke(IPC.CLUB_STATE),
  onClubState: (cb: (s: ClubState) => void) => sub<ClubState>(IPC.CLUB_STATE, cb),
  playGame: (game: GameId, question = ''): Promise<GameResult> =>
    ipcRenderer.invoke(IPC.GAME_PLAY, { game, question }),
  getLastGame: (): Promise<GamePlayed | null> => ipcRenderer.invoke(IPC.GAME_LAST),
  onGamePlayed: (cb: (g: GamePlayed) => void) => sub<GamePlayed>(IPC.GAME_LAST, cb),

  // ---- VRChat output-log snapshot ----
  getVrchatLog: (): Promise<{
    inWorld: boolean;
    world: string;
    instanceType: string;
    playerCount: number;
    lastJoin: string;
    lastLeave: string;
    avatar: string;
    lastUpdate: number;
  }> => ipcRenderer.invoke(IPC.VRCHAT_LOG_GET),

  // ---- Settings backups ----
  listBackups: (): Promise<{ name: string; mtime: number; size: number }[]> =>
    ipcRenderer.invoke(IPC.BACKUPS_LIST),
  restoreBackup: (name: string): Promise<boolean> => ipcRenderer.invoke(IPC.BACKUPS_RESTORE, name),

  // ---- Pin/unpin manual sent message ----
  clearPin: (): Promise<boolean> => ipcRenderer.invoke('pin:clear'),
  /** Remove a single pin slot by key (no-op if absent). */
  removePin: (key: string): Promise<boolean> => ipcRenderer.invoke('pin:remove', key),

  // ---- AI ----
  aiTest: (): Promise<{
    ok: boolean;
    data?: { model: string; usage: { input: number; output: number } };
    error?: string;
  }> => ipcRenderer.invoke(IPC.AI_TEST),
  aiGenerateLine: (ctx: {
    status?: string;
    music?: { title: string; artist: string } | null;
    world?: string;
  }): Promise<{ ok: boolean; data?: string; error?: string }> =>
    ipcRenderer.invoke(IPC.AI_GENERATE_LINE, ctx),

  // ---- Auto-translate ----
  translateText: (
    text: string,
    targetLang: string,
  ): Promise<{ ok: boolean; data?: string; error?: string }> =>
    ipcRenderer.invoke('translate:text', { text, targetLang }),
};

// Expose on `window.chatbox` to match the renderer's existing global.d.ts.
contextBridge.exposeInMainWorld('chatbox', api);

export type ChatboxApi = typeof api;
