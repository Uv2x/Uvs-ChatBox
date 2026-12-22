import type {
  AppSettings,
  MediaInfo,
  SystemStats,
  AudioStatus,
  BatteryStatus,
  QuestAdbState,
  AfkState,
  InstanceEvent,
  OscTelemetry,
  Action,
  ActionResult,
  AppState,
  HistoryEntry,
  ConnStatus,
  SttPushEvent,
  UpdateStatus,
  SendResult,
} from '../shared/types';

export interface LiveUpdatePayload {
  media: MediaInfo | null;
  stats: SystemStats | null;
  audio: AudioStatus | null;
  battery: BatteryStatus | null;
  afk: AfkState | null;
  instance: InstanceEvent | null;
  telemetry: OscTelemetry | null;
  time: string;
  preview: string;
}

/**
 * Renderer-side TypeScript surface of `window.chatbox`.
 *
 * NOTE: this is hand-maintained and MUST stay in sync with the actual
 * preload API in `src/main/preload.ts` (which exports `ChatboxApi`
 * structurally via `typeof api`). Adding an IPC method = add it in both
 * places. We can't import directly because the renderer tsconfig
 * doesn't include src/main, and pulling preload.ts in would drag in
 * `electron`'s contextBridge type, which doesn't belong in renderer code.
 */
export interface ChatboxApi {
  getSettings(): Promise<AppSettings>;
  saveSettings(s: AppSettings): Promise<boolean>;
  resetSettings(): Promise<AppSettings>;
  onSettingsUpdate(cb: (s: AppSettings) => void): () => void;
  sendMessage(text: string): Promise<SendResult>;
  setTyping(typing: boolean): Promise<boolean>;
  clearChatbox(): Promise<boolean>;
  pillTest(): Promise<SendResult>;
  startLive(): Promise<boolean>;
  stopLive(): Promise<boolean>;
  /** Is the chatbox being updated? It also starts and stops by itself. */
  isLive(): Promise<boolean>;
  onLiveState(cb: (on: boolean) => void): () => void;
  testConnection(): Promise<SendResult>;
  getBattery(): Promise<BatteryStatus & { diag?: string; adb?: QuestAdbState }>;
  questBatteryRescan(): Promise<BatteryStatus & { diag?: string; adb?: QuestAdbState }>;
  runAction(a: Action): Promise<ActionResult>;
  switchProfile(id: string): Promise<boolean>;
  setStatus(id: string): Promise<ActionResult>;
  getState(): Promise<AppState>;
  getHistory(): Promise<HistoryEntry[]>;
  undoLast(): Promise<ActionResult>;
  registerHotkeys(): Promise<boolean>;
  checkUpdate(): Promise<UpdateStatus>;
  applyUpdate(): Promise<boolean>;
  onLiveUpdate(cb: (payload: LiveUpdatePayload) => void): () => void;
  onStateUpdate(cb: (s: AppState) => void): () => void;
  onConnUpdate(cb: (c: ConnStatus) => void): () => void;
  onUpdateStatus(cb: (s: UpdateStatus) => void): () => void;
  // VRCOSC-ported.
  getWeather(): Promise<{
    available: boolean;
    city: string;
    tempC: number;
    tempF: number;
    code: number;
    desc: string;
    windKph: number;
    fetchedAt: number;
  }>;
  pingHost(
    ip: string,
  ): Promise<{ ok: boolean; reachable: boolean; ms: number | null; error?: string }>;
  vrNotifyTest(): Promise<{ ok: boolean; error?: string; debug?: string }>;
  vrOverlayStatus(): Promise<{ ready: boolean; starting: boolean; problem: string }>;
  getLyricsStatus(): Promise<{ available: boolean; error: string; retryInSec: number }>;
  systemCheck(): Promise<import('../shared/types').HealthCheck[]>;
  discordPreview(): Promise<{ details: string; state: string }>;
  installUpdate(): Promise<boolean>;
  getDiscordStatus(): Promise<{ state: string; error: string }>;
  onDiscordStatus(cb: (s: { state: string; error: string }) => void): () => void;
  // Session recap + friend alerts.
  sessionsList(): Promise<{
    current: import('../shared/types').SessionRecap | null;
    history: import('../shared/types').SessionRecap[];
  }>;
  sessionsClear(): Promise<boolean>;
  onSessionsUpdated(cb: () => void): () => void;
  friendAlertTest(): Promise<boolean>;
  // Movement sounds
  motionGetState(): Promise<import('../shared/types').MotionLive>;
  motionPickSound(): Promise<{ file: string; name: string } | { error: string } | null>;
  motionSoundData(file: string): Promise<Uint8Array>;
  motionMicLevels(): Promise<{ name: string; db: number }[]>;
  onMotion(cb: (e: import('../shared/types').MotionPush) => void): () => void;
  // Music through my mic.
  micMusicConnect(): Promise<void>;
  micMusicStatus(): Promise<import('../shared/types').MicMusicStatus>;
  onMicMusicStatus(cb: (s: import('../shared/types').MicMusicStatus) => void): () => void;
  // Ping line: current reading for the feature page.
  pingNow(): Promise<{ ms: number | null; label: string } | null>;
  // "What's new" after an update.
  appVersion(): Promise<string>;
  // Whisper STT.
  whisperPushPcm(buf: ArrayBuffer): Promise<boolean>;
  whisperDownload(modelChoice: string): Promise<{ ok: boolean; path?: string; error?: string }>;
  onWhisperDownload(
    cb: (e: {
      event: string;
      model?: string;
      got?: number;
      total?: number;
      path?: string;
      message?: string;
    }) => void,
  ): () => void;
  startSpeechToText(): Promise<boolean>;
  stopSpeechToText(): Promise<boolean>;
  onSpeechEvent(cb: (e: SttPushEvent) => void): () => void;
  openWindowsSetting(name: string): Promise<boolean>;
  getMediaNow(): Promise<MediaInfo | null>;
  getAfkNow(): Promise<AfkState>;
  exportSettings(): Promise<{ ok: boolean; reason?: string; path?: string }>;
  importSettings(): Promise<{ ok: boolean; reason?: string; path?: string }>;
  setLoginItem(enabled: boolean): Promise<boolean>;
  getLoginItem(): Promise<boolean>;
  scheduleAdd(text: string, fireAt: number): Promise<{ ok: boolean; id?: string; reason?: string }>;
  scheduleRemove(id: string): Promise<boolean>;
  scheduleList(): Promise<Array<{ id: string; text: string; fireAt: number }>>;

  // Global pause switch
  getPaused(): Promise<boolean>;
  setPaused(paused: boolean): Promise<boolean>;
  onPauseUpdate(cb: (paused: boolean) => void): () => void;

  // VRChat output-log snapshot
  getVrchatLog(): Promise<{
    inWorld: boolean;
    world: string;
    instanceType: string;
    playerCount: number;
    lastJoin: string;
    lastLeave: string;
    avatar: string;
    lastUpdate: number;
  }>;

  // Settings backups
  listBackups(): Promise<{ name: string; mtime: number; size: number }[]>;
  restoreBackup(name: string): Promise<boolean>;

  // Unpin all
  clearPin(): Promise<boolean>;
  // Toggle / remove individual pin slots
  removePin(key: string): Promise<boolean>;

  // ---- AI ----
  aiTest(): Promise<{
    ok: boolean;
    data?: { model: string; usage: { input: number; output: number } };
    error?: string;
  }>;
  aiGenerateLine(ctx: {
    status?: string;
    music?: { title: string; artist: string } | null;
    world?: string;
  }): Promise<{ ok: boolean; data?: string; error?: string }>;

  // ---- Auto-translate ----
  translateText(
    text: string,
    targetLang: string,
  ): Promise<{ ok: boolean; data?: string; error?: string }>;
}

declare global {
  interface Window {
    chatbox: ChatboxApi;
  }
}
