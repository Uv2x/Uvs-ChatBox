import { EventEmitter } from 'events';
import type { OscManager } from './osc';
import type { SafetyGuard } from './safety';
import type { Action, ActionResult, AppState, HistoryEntry, AppSettings } from '../shared/types';
import type { PinnedItem } from '../shared/core';
import { pagesFor } from '../shared/pages';
import { pagesLevel } from '../shared/steadyLook';

/**
 * The central engine (spec §6). Everything that "does something" — quick
 * buttons, hotkeys, voice commands, the refresh loop, auto-responder —
 * produces Action objects and hands them here. This keeps every feature
 * modular and routed through one safety-checked, state-aware path.
 *
 * Pin-cycle integration: when pinSentMessages is on, sendText / setStatus
 * write the text to `state.pinnedItems` (a pure state change — no OSC send,
 * no SafetyGuard) and emit `request-tick`. Main owns the cycle loop: it
 * auto-starts on the first pin, rotates/keeps-alive the pins, and auto-stops
 * when the last pin is removed. The phrase enters the chatbox already wrapped
 * inside the full module cycle, never flashing alone.
 *
 * Emits:
 *   'state'   (AppState)        when persistent state changes
 *   'history' (HistoryEntry)    when an action is logged
 *   'profile' (profileId)       when a switchProfile action runs
 *   'pinned'  (key)             when something was sent into the pin rotation
 *   'request-tick'              the pins changed: update the chatbox now
 *   'cleared'                   when the chatbox was emptied
 *   'set-paused' (boolean)      when an action pauses or resumes the app
 *   'stop-dictation'            when an action stops the dictation
 *   'play-game' (game)          when an action plays a chatbox game
 *   'sent' (pages)              when text was sent without pinning it: the first
 *                               page is up, main shows the others
 */
export class ActionEngine extends EventEmitter {
  private osc: OscManager;
  private safety: SafetyGuard;
  private getSettings: () => AppSettings;

  private state: AppState;
  private history: HistoryEntry[] = [];

  constructor(
    osc: OscManager,
    safety: SafetyGuard,
    getSettings: () => AppSettings,
    initialState: AppState,
  ) {
    super();
    this.osc = osc;
    this.safety = safety;
    this.getSettings = getSettings;
    this.state = initialState;
  }

  getState(): AppState {
    return { ...this.state, variables: { ...this.state.variables } };
  }

  // ---- Pinned-cycle management ----------------------------------------
  // Multi-pin model: every status / phrase / manual send tracked by its
  // own key in `state.pinnedItems`. The live loop renders each entry on
  // its own row, so the user can have several statuses or phrases active
  // at once. Click to add; click again on the same key to remove.

  /** Replace-or-add a pin by key. Returns the new pinnedItems list. */
  private upsertPin(key: string, text: string, forMs?: number): PinnedItem[] {
    const cur = this.state.pinnedItems ?? [];
    const without = cur.filter((p) => p.key !== key);
    return [...without, { key, text, ...(forMs ? { until: Date.now() + forMs } : {}) }];
  }

  /** Pins with their own end (a scheduled message, the AFK line). They are kept
   *  up even when sent messages aren't pinned. */
  static isTimed(key: string): boolean {
    return key === 'autoresponder' || key.startsWith('scheduled:');
  }

  /** The status shown as current once these pins are left. */
  private statusAfter(left: PinnedItem[]): string {
    const cur = `status:${this.state.currentStatusId}`;
    const had = (this.state.pinnedItems ?? []).some((p) => p.key === cur);
    if (!had || left.some((p) => p.key === cur)) return this.state.currentStatusId;
    const last = [...left].reverse().find((p) => p.key.startsWith('status:'));
    return last ? last.key.slice('status:'.length) : 'available';
  }

  /** Pin it, show it now, and tell the live loop someone just sent it. */
  private pin(key: string, text: string, forMs?: number): void {
    this.setState({
      lastSentText: text,
      lastSentAt: Date.now(),
      pinnedItems: this.upsertPin(key, text, forMs),
    });
    this.emit('pinned', key);
    this.emit('request-tick', { added: true });
  }

  /** Unpin what's in `gone`. The keep-alive re-sends the last text, so it has
   *  to forget a text that was unpinned, or it would bring it back. */
  private unpin(gone: (p: PinnedItem) => boolean): void {
    const cur = this.state.pinnedItems ?? [];
    const next = cur.filter((p) => !gone(p));
    if (next.length === cur.length) return;
    const forget = cur.some((p) => gone(p) && p.text === this.state.lastSentText);
    this.setState({
      pinnedItems: next,
      currentStatusId: this.statusAfter(next),
      ...(forget ? { lastSentText: '' } : {}),
    });
    // Ask the live loop to push the updated cycle out now, so unpinning
    // takes effect immediately instead of waiting up to updateIntervalSec.
    this.emit('request-tick', { added: false, forgot: forget });
  }

  /** Unpin the ones whose time is up. */
  dropExpiredPins(now = Date.now()): void {
    this.unpin((p) => p.until !== undefined && p.until <= now);
  }

  /** Remove a pin by key (no-op if not present). */
  removePin(key: string): void {
    this.unpin((p) => p.key === key);
  }

  clearAllPins(): void {
    this.unpin(() => true);
  }

  setState(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    this.emit('state', this.getState());
  }

  /** Hard-replace runtime state — used by the "Reset all settings" action so
   *  restored pins / current status / variables are wiped, not just settings
   *  on disk. Clears history and emits so the renderer + live loop update. */
  reset(state: AppState): void {
    this.state = { ...state, variables: { ...state.variables } };
    this.history = [];
    this.emit('state', this.getState());
  }

  getHistory(): HistoryEntry[] {
    return [...this.history];
  }

  /** Substitute {name} variables (spec §4) using current state + status. */
  substitute(text: string): string {
    const settings = this.getSettings();
    const vars: Record<string, string> = { ...this.state.variables };
    // Built-in convenience vars.
    const status = settings.statuses.find((s) => s.id === this.state.currentStatusId);
    vars.status = status ? status.label : '';
    vars.time = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: !settings.clock24h,
    });
    return text.replace(/\{(\w+)\}/g, (_, k: string) =>
      Object.prototype.hasOwnProperty.call(vars, k) ? (vars[k] ?? '') : `{${k}}`,
    );
  }

  private log(entry: HistoryEntry): void {
    this.history.unshift(entry);
    if (this.history.length > 50) this.history.pop(); // spec §11: last 50
    this.emit('history', entry);
  }

  /** Execute a single action. */
  async run(action: Action): Promise<ActionResult> {
    try {
      const res = await this.dispatch(action);
      // A keep-alive repeats what is already up: nothing the user did.
      if (action.kind === 'sendText' && action.bypassDedupe) return res;
      this.log({
        at: Date.now(),
        describe: res.describe,
        ok: res.ok,
        text: 'text' in action ? action.text : undefined,
      });
      return res;
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e);
      const result: ActionResult = { ok: false, error: err, describe: `Failed: ${err}` };
      this.log({ at: Date.now(), describe: result.describe, ok: false });
      return result;
    }
  }

  /** Execute a sequence of actions (e.g. a voice command), honoring delay steps. */
  async runSequence(actions: Action[]): Promise<ActionResult> {
    for (const a of actions) {
      if (a.kind === 'delay') {
        await new Promise((r) => setTimeout(r, Math.max(0, a.ms)));
        continue;
      }
      const res = await this.run(a);
      if (!res.ok && res.error !== 'rate-limited' && res.error !== 'cooldown') {
        // Continue the chain on soft throttle, abort on hard error.
      }
    }
    return { ok: true, describe: `Ran sequence of ${actions.length} steps` };
  }

  private async dispatch(action: Action): Promise<ActionResult> {
    const settings = this.getSettings();
    switch (action.kind) {
      case 'sendText': {
        const text = this.substitute(action.text);
        if (!text.trim()) return { ok: false, error: 'empty', describe: 'Nothing to send' };
        const pinSlotKey = action.pinKey ?? 'manual';
        const pinning = settings.pinSentMessages !== false || ActionEngine.isTimed(pinSlotKey);
        // PIN PATH: when pinning is enabled, adding text to the cycle is a
        // pure STATE change. It must NOT pass through the SafetyGuard (its
        // 3/sec rate limit + dedupe would silently drop rapid pins — the
        // "can only pin 2" bug) and must NOT require the live loop to be
        // running. We write the pin slot, emit request-tick, and let main
        // auto-start the cycle loop, which owns the actual OSC send.
        // `noPin` senders (refresh-loop keep-alive) skip this — their text
        // is already pinned under its real key; re-pinning here would
        // duplicate it into the default 'manual' slot.
        if (pinning && !action.noPin) {
          this.pin(pinSlotKey, text, action.pinForMs);
          return { ok: true, describe: `Pinned + cycled: ${text}` };
        }
        // One-shot path (pinning disabled, or a keep-alive resend): this
        // really is a single send, so the safety gate applies.
        const key = `send:${text}`;
        // A keep-alive has its own pace: a long cooldown would let the text fade.
        const cooldown = action.bypassDedupe ? 0 : undefined;
        const gate = this.safety.check(key, text, cooldown, action.bypassDedupe);
        if (!gate.allowed)
          return { ok: false, error: gate.reason, describe: `Blocked (${gate.reason}): ${text}` };
        // A keep-alive repeats what is already up: never a sound, and never
        // the keyboard.
        const again = action.bypassDedupe === true;
        const now = again || settings.osc.sendImmediately;
        const pages = now ? pagesFor(text, settings) : [text];
        await this.osc.sendChatbox(
          pages[0] ?? text,
          now,
          !again && settings.osc.playSound,
          pagesLevel(pages, settings),
        );
        this.safety.commit(key, text, cooldown);
        // In the keyboard it isn't up yet: nothing to keep alive.
        this.setState({ lastSentText: now ? text : '', lastSentAt: Date.now() });
        this.emit('sent', now ? pages : []);
        return { ok: true, describe: `Sent: ${text}` };
      }
      case 'setStatus': {
        const status = settings.statuses.find((s) => s.id === action.statusId);
        const isNew =
          this.state.currentStatusId !== action.statusId ||
          (settings.pinSentMessages !== false &&
            !this.state.pinnedItems?.some((p) => p.key === `status:${action.statusId}`));
        this.setState({ currentStatusId: action.statusId });
        if (isNew) this.emit('status-set', action.statusId);
        // Push the status to the chatbox so the click is visible in-game.
        // Prefer the curated `text` field, but FALL BACK to icon+label so
        // older settings.json entries (or freshly-added statuses without
        // a `text` configured yet) still produce a chatbox line.
        if (status) {
          const text =
            status.text && status.text.trim()
              ? status.text
              : `${status.icon ?? ''} ${status.label ?? ''}`.trim();
          if (text) {
            const pinKey = `status:${action.statusId}`;
            const pinning = settings.pinSentMessages !== false;
            // PIN PATH: pinning a status is a pure STATE change, not a
            // one-shot send. It must NOT go through the SafetyGuard (which
            // rate-limits past ~3/sec and would silently drop the 3rd+ pin
            // — the "can only pin 2" bug) and must NOT require the live
            // loop to already be running. We just write the pin slot and
            // emit request-tick; main auto-starts the cycle loop if needed,
            // and that loop owns the actual OSC send + dedupe.
            if (pinning) {
              if (action.replace) {
                this.setState({
                  pinnedItems: (this.state.pinnedItems ?? []).filter(
                    (p) => !p.key.startsWith('status:') || p.key === pinKey,
                  ),
                });
              }
              this.pin(pinKey, text);
              return { ok: true, describe: `Pinned status: ${status.label}` };
            }
            // Fallback: pinning disabled — one-shot
            // send via dispatch(sendText), which passes through the safety
            // gate (correct, since here it really is a one-shot send).
            const sent = await this.dispatch({ kind: 'sendText', text, pinKey });
            if (!sent.ok) return sent;
          }
        }
        return { ok: true, describe: `Status → ${status ? status.label : action.statusId}` };
      }
      case 'setParameter': {
        const key = `param:${action.address}`;
        const gate = this.safety.check(key);
        if (!gate.allowed)
          return {
            ok: false,
            error: gate.reason,
            describe: `Blocked (${gate.reason}): ${action.address}`,
          };
        await this.osc.sendParameter(action.address, action.value, action.valueType);
        this.safety.commit(key);
        return { ok: true, describe: `Param ${action.address} = ${action.value}` };
      }
      case 'clearChatbox': {
        // The pins too, or the next update would put them straight back.
        this.setState({
          pinnedItems: [],
          currentStatusId: this.statusAfter([]),
          lastSentText: '',
          lastSentAt: Date.now(),
        });
        await this.osc.clear();
        this.emit('cleared');
        return { ok: true, describe: 'Cleared chatbox' };
      }
      case 'setVariable': {
        this.setState({ variables: { ...this.state.variables, [action.name]: action.value } });
        return { ok: true, describe: `Set {${action.name}} = ${action.value}` };
      }
      case 'switchProfile': {
        this.emit('profile', action.profileId);
        return { ok: true, describe: `Switched profile → ${action.profileId}` };
      }
      case 'setPaused': {
        this.emit('set-paused', action.paused);
        return { ok: true, describe: action.paused ? 'Paused' : 'Resumed' };
      }
      case 'stopDictation': {
        this.emit('stop-dictation');
        return { ok: true, describe: 'Stopped dictation' };
      }
      case 'playGame': {
        this.emit('play-game', action.game);
        return { ok: true, describe: `Played: ${action.game}` };
      }
      case 'delay': {
        await new Promise((r) => setTimeout(r, Math.max(0, action.ms)));
        return { ok: true, describe: `Delay ${action.ms}ms` };
      }
      default:
        return { ok: false, error: 'unknown', describe: 'Unknown action' };
    }
  }

  /** Undo last (spec §11): unpin what was sent last. Without pinning: re-send
   *  the text before it, or clear. */
  async undoLast(): Promise<ActionResult> {
    if (this.getSettings().pinSentMessages !== false) {
      const last = [...(this.state.pinnedItems ?? [])]
        .reverse()
        .find((p) => !ActionEngine.isTimed(p.key));
      if (!last) return { ok: false, error: 'nothing', describe: 'Nothing to undo' };
      this.removePin(last.key);
      const describe = `Undid: ${last.text}`;
      this.log({ at: Date.now(), describe, ok: true });
      return { ok: true, describe };
    }
    // Find the previous successful send before the most recent one.
    const sends = this.history.filter((h) => h.ok && h.text !== undefined);
    const prev = sends[1]; // [0] is current, [1] is the one before
    if (prev && prev.text) {
      return this.run({ kind: 'sendText', text: prev.text });
    }
    return this.run({ kind: 'clearChatbox' });
  }
}
