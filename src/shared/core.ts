// ============================================================================
// Phase 1 core architecture: Actions, State, Profiles, Safety.
// These types are shared between the main and renderer processes.
// ============================================================================

import type { GameId } from './games';

/** A user status. Extensible — these are just the built-in defaults. */
export type StatusId = string;

export interface StatusDef {
  id: StatusId;
  label: string; // e.g. "AFK"
  icon: string; // emoji or short glyph
  /** Optional chatbox text auto-shown while this status is active. */
  text?: string;
}

// ----------------------------------------------------------------------------
// ACTION SYSTEM (spec §6) — every button/hotkey/voice-command step is an Action.
// One dispatcher in the main process executes these.
// ----------------------------------------------------------------------------

export type Action =
  // bypassDedupe: used by the keep-alive (refresh loop) — re-send the *same*
  // text so VRChat's chatbox doesn't time out. SafetyGuard normally drops
  // identical sends; this flag lets the keep-alive opt out.
  // pinKey: optional identity for the pinned-cycle slot. Defaults to
  // 'manual' (so manual sends share one slot — typing replaces the
  // previous manual line). Phrases pass 'phrase:<id>' so each phrase
  // gets its own slot and can be toggled on/off independently.
  // noPin: force the one-shot path even when pinSentMessages is on. Used
  // by keep-alive style re-senders (refresh loop) whose text is already
  // pinned under its real key — without this, their pin-key-less re-send
  // would land in the default 'manual' slot and DUPLICATE the entry.
  | {
      kind: 'sendText';
      text: string;
      bypassDedupe?: boolean;
      pinKey?: string;
      noPin?: boolean;
      /** Unpin it again after this many ms. */
      pinForMs?: number;
    }
  /** `replace`: instead of the other pinned statuses, not next to them. */
  | { kind: 'setStatus'; statusId: StatusId; replace?: boolean }
  | {
      kind: 'setParameter';
      address: string;
      value: number | boolean;
      valueType: 'int' | 'float' | 'bool';
    }
  /** Empties the chatbox and unpins everything. */
  | { kind: 'clearChatbox' }
  | { kind: 'setVariable'; name: string; value: string }
  | { kind: 'switchProfile'; profileId: string }
  /** Pause or resume everything the app sends. */
  | { kind: 'setPaused'; paused: boolean }
  | { kind: 'stopDictation' }
  /** Play a chatbox game (dice, coin, ...) and show the result. */
  | { kind: 'playGame'; game: GameId }
  | { kind: 'delay'; ms: number };

export interface ActionResult {
  ok: boolean;
  error?: string;
  /** Human-readable description for the history log. */
  describe: string;
}

// ----------------------------------------------------------------------------
// QUICK PHRASES (spec §3) — folder-organized, favoritable, hotkey-bindable.
// ----------------------------------------------------------------------------

export interface QuickPhrase {
  id: string;
  label: string; // button label
  /** The actions this phrase triggers (usually one sendText, but can chain). */
  actions: Action[];
  folderId: string | null;
  favorite: boolean;
  /** Per-phrase global hotkey accelerator, e.g. "Ctrl+Alt+1". */
  hotkey?: string;
  /** Per-action cooldown in ms (anti-spam). */
  cooldownMs?: number;
  /** Usage tracking for smart sorting. */
  useCount: number;
  lastUsed: number; // epoch ms
  /** Free-form tags ("greeting", "afk", "joke"). Used for filter chips and
   *  the search bar in the Control tab's Quick Phrases section. */
  tags?: string[];
  /** Optional accent color for the chip (CSS hex / color string). */
  color?: string;
}

export interface PhraseFolder {
  id: string;
  name: string;
  color?: string;
}

// ----------------------------------------------------------------------------
// PROFILES (spec §2, §5) — a profile owns its endpoint + content + defaults.
// ----------------------------------------------------------------------------

export interface DeviceProfile {
  id: string;
  name: string; // "PC", "Quest", custom
  osc: {
    ip: string;
    port: number;
    listenPort: number;
  };
  defaultStatusId: StatusId;
  /** Hotkey to switch TO this profile. */
  hotkey?: string;
  /** Optional emoji shown next to the profile name in the Control header. */
  icon?: string;
  /** Optional accent color for the profile chip (CSS color string). */
  color?: string;
}

// ----------------------------------------------------------------------------
// SAFETY / ANTI-SPAM (spec §13) + REFRESH LOOP (§14A)
// ----------------------------------------------------------------------------

export interface SafetyConfig {
  enabled: boolean;
  /** Global max messages per second across all sends. */
  globalRatePerSec: number;
  /** Default per-action cooldown if a phrase doesn't specify one. */
  defaultCooldownMs: number;
  /** Drop identical consecutive sends within this window. */
  dedupeWindowMs: number;
}

export interface RefreshLoopConfig {
  enabled: boolean;
  /** Re-send current state every N seconds (10–12 recommended). */
  intervalSec: number;
}

// ----------------------------------------------------------------------------
// PERSISTENT STATE (spec §5) — survives across actions until changed.
// ----------------------------------------------------------------------------

/** One pinned chatbox line. Multiple may be active at once; the live
 *  cycle renders each on its own row. `key` is a stable identity so the
 *  renderer can show on/off state for the source button (status row,
 *  phrase grid). Examples: 'status:talking', 'phrase:p_brb', 'manual'. */
export interface PinnedItem {
  key: string;
  text: string;
  /** Epoch ms after which it unpins itself (scheduled messages). */
  until?: number;
}

export interface AppState {
  currentStatusId: StatusId;
  activePhraseId: string | null;
  lastSentText: string;
  lastSentAt: number;
  /** Set of currently-pinned cycle items. Replaces the old single
   *  lastSentText pin so the user can toggle multiple statuses / phrases
   *  on at the same time. Optional for back-compat with older saved
   *  AppState shapes; main treats undefined as empty. */
  pinnedItems?: PinnedItem[];
  /** Runtime variables for {name}-style substitution (spec §4). */
  variables: Record<string, string>;
}

// ----------------------------------------------------------------------------
// HISTORY / LOG (spec §11)
// ----------------------------------------------------------------------------

export interface HistoryEntry {
  at: number;
  describe: string;
  text?: string;
  ok: boolean;
}

// ----------------------------------------------------------------------------
// CONNECTION HEALTH (spec §12)
// ----------------------------------------------------------------------------

export type ConnHealth = 'connected' | 'reconnecting' | 'error' | 'idle';

export interface ConnStatus {
  health: ConnHealth;
  lastError?: string;
  /** Last time we successfully sent, epoch ms. */
  lastOkAt: number;
  /** Recent inbound OSC params for the live monitor. */
  monitor: { address: string; value: string; at: number }[];
}

// ----------------------------------------------------------------------------
// UI / LAUNCH MODES (spec §1, §9)
// ----------------------------------------------------------------------------

export type LaunchMode = 'desktop' | 'vr';

export interface UiModes {
  launchMode: LaunchMode;
  compact: boolean; // dense layout for in-game multitasking
  oled: boolean; // pure-black, low glow
  acrylic: boolean; // transparent/blur window
  minimalUi: boolean; // hide non-essential chrome
  /** Prism theme: the slow drifting aurora behind the glass. Undefined = on. */
  auroraMotion?: boolean;
  /** When true, closing the window hides it to the system tray instead of
   *  quitting the app. Right-click the tray icon to fully quit. */
  closeToTray: boolean;
}

// ----------------------------------------------------------------------------
// AUTOMATION (spec §14C) — auto AFK responder
// ----------------------------------------------------------------------------

export interface AutoResponderConfig {
  enabled: boolean;
  /** Trigger on mute as well as idle. */
  onMute: boolean;
  message: string;
}

/** Updater state surfaced to the UI (spec §2). */
export interface UpdateStatus {
  checking: boolean;
  available: boolean;
  currentVersion: string;
  latestVersion?: string;
  notes?: string;
  error?: string;
  /** False when this build has no real update feed (dev, or placeholder repo). */
  configured?: boolean;
  /** Download in progress, with 0-100 percent. */
  downloading?: boolean;
  percent?: number;
  /** Update downloaded and ready — "Restart to update" installs it. */
  downloaded?: boolean;
  /** The last update, without a window, didn't go through. The normal
   *  installer is used for the next one. */
  quietFailed?: boolean;
}
