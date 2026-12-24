import { Client, Server } from 'node-osc';
import { EventEmitter } from 'events';
import { LAB_DEFAULT, dress, type BubbleLook, type LookLevel } from '../shared/bubbleLab';
import type { Socket } from 'dgram';
import log from 'electron-log';
import type { OscSettings, OscTelemetry, AudioStatus } from '../shared/types';
import type { FontStyle } from '../shared/fontTransformer';
import {
  chatboxRoom,
  clampChatbox,
  clampUnits,
  pillChatbox,
  styleChatbox,
  type PillWay,
} from '../shared/chatboxText';

/** VRChat takes 5 chatbox messages per 5 seconds and drops the rest. The
 *  window is a little longer than 5 s because packets that leave 5 s apart
 *  can arrive slightly closer together. */
const CHATBOX_LIMIT = 5;
const CHATBOX_WINDOW_MS = 5250;

interface ChatboxMessage {
  msg: string;
  sendImmediately: boolean;
  playSound: boolean;
}

/**
 * Wraps node-osc for both sending to VRChat and listening to inbound avatar
 * parameters, while tracking throughput telemetry.
 *
 * Outbound (to VRChat, default 127.0.0.1:9000):
 *   /chatbox/input  s b b   -> message, send-immediately, notification-sound
 *   /chatbox/typing b
 *
 * Inbound (VRChat sends to us, default 127.0.0.1:9001):
 *   /avatar/parameters/MuteSelf  b
 *   /avatar/parameters/Earmuffs  b   (deafen; name varies by avatar)
 */
/** Longest a chatbox send is waited for. */
const SEND_TIMEOUT_MS = 3000;
/** This long only port 9001 gets messages: our own port isn't in use anymore. */
const OWN_QUIET_MS = 3000;

export class OscManager extends EventEmitter {
  private client: Client | null = null;
  private server: Server | null = null;
  private ip = '127.0.0.1';
  private port = 9000;
  private listenPort = 9001;

  // Telemetry counters (reset each tick by sampleTelemetry()).
  private sent = 0;
  private recv = 0;
  private bytesOut = 0;
  private bytesIn = 0;
  private totalSent = 0;
  private totalRecv = 0;
  private history: number[] = new Array(30).fill(0);

  // Listener health, for the System Check page.
  private lastInboundAt = 0;
  private listening = false;
  private listenError = '';

  /** Our own port, which VRChat learns through OSCQuery (oscQuery.ts). */
  private ownServer: Server | null = null;
  private ownPort = 0;
  /** VRChat sends to our own port, so what port 9001 gets is a copy. */
  private ownWorks = false;
  /** Since when only port 9001 has been getting messages. */
  private onlySharedSince = 0;

  private audio: AudioStatus = { muted: false, deafened: false, changedAt: 0, mutedAt: 0 };

  /** Global pause flag. When true, sendChatbox is a silent no-op so the
   *  chatbox stays empty regardless of which subsystem (live loop,
   *  refresh, auto-responder, scheduled queue) is trying to write. This is
   *  the single chokepoint for the "Stop
   *  Everything" panic button — works because every send in the app
   *  ultimately funnels through this method. */
  private paused = false;

  /** Unicode font style applied to every chatbox send. Setter is called
   *  from main on startup + every settings save so the renderer's pick
   *  takes effect immediately. */
  private chatboxFont: FontStyle = 'plain';

  /** When true, apply markdown-ish Unicode text effects (*bold* _italic_
   *  ~strike~) to every chatbox send. Setter mirrors chatboxFont. */
  private chatboxMarkdown = false;

  /** Slim bar instead of the full bubble, applied to every send. null = off. */
  private pill: PillWay | null = null;

  /** Bubble Lab: line-up, styles and frame. */
  private look: BubbleLook = LAB_DEFAULT;
  /** Counts the messages, so a moving frame moves. */
  private step = 0;

  /** When true, /chatbox/input is suppressed entirely so another OSC tool
   *  (Magic Chatbox, etc.) can own the in-VRChat chatbox. Set persistently
   *  from settings — different intent from the temporary `paused` panic
   *  flag, but the same final behavior at the send chokepoint. */
  private externalChatbox = false;

  /** When the last few chatbox messages were written (monotonic ms). */
  private chatboxTimes: number[] = [];
  /** The newest message that was over VRChat's limit, waiting for a slot. */
  private held: ChatboxMessage | null = null;
  private heldTimer: NodeJS.Timeout | null = null;

  setChatboxFont(style: FontStyle): void {
    this.chatboxFont = style;
  }
  setChatboxMarkdown(v: boolean): void {
    this.chatboxMarkdown = v;
  }
  /** True when this changes how messages look. */
  setPill(way: PillWay | null): boolean {
    const changed = way !== this.pill;
    this.pill = way;
    return changed;
  }
  setLook(look: BubbleLook): void {
    this.look = look;
  }
  setExternalChatbox(v: boolean): void {
    if (this.externalChatbox !== v) {
      log.info('[osc] externalChatbox =', v);
    }
    this.externalChatbox = v;
    // The other tool owns the chatbox now: not even a held clear may leave.
    if (v) this.dropHeld();
  }
  isExternalChatbox(): boolean {
    return this.externalChatbox;
  }

  setPaused(p: boolean): void {
    this.paused = p;
    // Dropped for good, so resuming can't bring old text back. A held clear
    // stays: it is what empties the chatbox.
    if (p && this.held?.msg !== '') this.dropHeld();
    this.emit('paused', p);
  }
  isPaused(): boolean {
    return this.paused;
  }

  /** Snapshot for the System Check page. */
  health(): {
    target: string;
    targetIp: string;
    listenPort: number;
    listening: boolean;
    listenError: string;
    lastInboundAt: number;
    totalSent: number;
    totalRecv: number;
    ownPort: number;
    ownWorks: boolean;
  } {
    return {
      target: `${this.ip}:${this.port}`,
      targetIp: this.ip,
      listenPort: this.listenPort,
      listening: this.listening,
      listenError: this.listenError,
      lastInboundAt: this.lastInboundAt,
      totalSent: this.totalSent,
      totalRecv: this.totalRecv,
      ownPort: this.ownPort,
      ownWorks: this.ownWorks,
    };
  }

  configure(settings: OscSettings): void {
    const clientChanged = settings.ip !== this.ip || settings.port !== this.port;
    const serverChanged = settings.listenPort !== this.listenPort;
    this.ip = settings.ip;
    this.port = settings.port;
    this.listenPort = settings.listenPort;

    if (clientChanged || !this.client) {
      this.closeClient();
      this.client = new Client(this.ip, this.port);
    }
    if (serverChanged || !this.server) {
      this.startServer();
    }
  }

  /** The listen port was taken by another app: is it free now? */
  retryListen(): void {
    if (this.server && this.listenError && !this.listening) this.startServer();
  }

  private startServer(): void {
    this.closeServer();
    this.listening = false;
    this.listenError = '';
    try {
      this.server = new Server(this.listenPort, '0.0.0.0');
      this.server.on('listening', () => {
        this.listening = true;
        this.listenError = '';
      });
      // node-osc binds its UDP socket without an 'error' listener, so a bind
      // failure would surface as an unhandled exception. Record it instead so
      // the System Check can report it. (The socket is a private field.)
      const sock = (this.server as unknown as { _sock?: NodeJS.EventEmitter })._sock;
      sock?.on('error', (e: Error) => {
        this.listening = false;
        this.listenError = e.message;
        log.warn(`[osc] listener on port ${this.listenPort} failed:`, e.message);
      });
      this.readFrom(this.server, false);
    } catch (e) {
      // Port likely in use; surface but don't crash.
      this.emit('error', e);
    }
  }

  /** Listen on a free port of our own, on this PC only. Says which one. */
  openOwnPort(): Promise<number> {
    this.closeOwnPort();
    return new Promise((resolve, reject) => {
      const server = new Server(0, '127.0.0.1');
      this.ownServer = server;
      const sock = (server as unknown as { _sock: Socket })._sock;
      sock.on('error', reject);
      server.on('listening', () => {
        this.ownPort = sock.address().port;
        resolve(this.ownPort);
      });
      this.readFrom(server, true);
    });
  }

  closeOwnPort(): void {
    try {
      this.ownServer?.close();
    } catch {
      /* ignore */
    }
    this.ownServer = null;
    this.ownPort = 0;
    this.ownWorks = false;
    this.onlySharedSince = 0;
  }

  private readFrom(server: Server, own: boolean): void {
    // Not an OSC packet: some other program tried this port.
    server.on('error', (e: Error) => log.debug('[osc] unreadable packet:', e.message));
    const read = (msg: unknown[]) => {
      if (this.isCopy(own)) return;
      // msg = [address, ...args]
      const address = String(msg[0] ?? '');
      const args = msg.slice(1);
      this.lastInboundAt = Date.now();
      this.recv++;
      this.totalRecv++;
      // OSC type-tag + value bytes (estimate): address bytes + ~8 byte arg.
      this.bytesIn += Buffer.byteLength(address, 'utf8') + 8;
      this.handleInbound(address, args);
    };
    server.on('message', read);
    const unpack = (b: { elements: unknown[] }) => {
      for (const e of b.elements) {
        if (Array.isArray(e)) read(e);
        else if (e) unpack(e as { elements: unknown[] });
      }
    };
    server.on('bundle', unpack);
  }

  /** VRChat sends everything to our own port and to port 9001, so without this
   *  each message would count twice. If our own port goes quiet while 9001
   *  doesn't, listen to 9001 again. */
  private isCopy(own: boolean): boolean {
    if (own) {
      this.ownWorks = true;
      this.onlySharedSince = 0;
      return false;
    }
    if (!this.ownWorks) return false;
    const now = performance.now();
    if (!this.onlySharedSince) this.onlySharedSince = now;
    if (now - this.onlySharedSince < OWN_QUIET_MS) return true;
    this.ownWorks = false;
    return false;
  }

  private handleInbound(address: string, args: unknown[]): void {
    const val = args[0];
    const asBool = val === true || val === 1 || val === '1';
    let changed = false;
    let firstHeard = false;

    // Live parameter monitor (spec §12) — emit every inbound message.
    const at = Date.now();
    this.emit('monitor', { address, value: String(val), at });

    if (address === '/avatar/parameters/MuteSelf') {
      firstHeard = !this.audio.heard;
      this.audio.heard = true;
      if (this.audio.muted !== asBool) {
        this.audio.muted = asBool;
        this.audio.mutedAt = Date.now();
        changed = true;
      }
    } else if (
      address === '/avatar/parameters/Earmuffs' ||
      address === '/avatar/parameters/Deafen'
    ) {
      firstHeard = !this.audio.heard;
      this.audio.heard = true;
      if (this.audio.deafened !== asBool) {
        this.audio.deafened = asBool;
        changed = true;
      }
    } else if (address === '/avatar/parameters/AFK') {
      // VRChat's own AFK signal (also used by VRCOSC's AFK Detection module).
      // Surfaced as a separate event so AfkDetector / main can prefer this
      // over the Win32-only idle-time fallback.
      this.emit('vrchat-afk', { afk: asBool, at: Date.now() });
    } else if (address === '/avatar/parameters/VRMode') {
      // 1 = playing in VR, 0 = desktop. Lets AfkDetector tell PCVR (where
      // keyboard/mouse idle means nothing) from desktop play.
      const mode = Number(val);
      if (Number.isFinite(mode)) this.emit('vrchat-vrmode', mode);
    }

    if (changed) {
      this.audio.changedAt = Date.now();
      this.emit('audio', { ...this.audio });
    } else if (firstHeard) {
      // Not a change (changedAt drives the "Unmuted" announcement), but the
      // UI can now show VRChat's real state instead of a default.
      this.emit('audio', { ...this.audio });
    }
  }

  /** VRChat closed: what it last reported no longer applies. */
  resetAudio(): void {
    this.ownWorks = false; // the next one has to find us first
    this.audio = { muted: false, deafened: false, changedAt: 0, mutedAt: 0, heard: false };
    this.emit('audio', { ...this.audio });
  }

  getAudioStatus(): AudioStatus {
    return { ...this.audio };
  }

  /** Clamp to `max` UTF-16 units (see clampUnits). */
  static clampTo(text: string, max: number): string {
    return clampUnits(text, max);
  }

  private ensureClient(): Client {
    if (!this.client) this.client = new Client(this.ip, this.port);
    return this.client;
  }

  /** `level`: how simple the look has to be at least, to stay the same from one
   *  live update to the next. */
  sendChatbox(
    text: string,
    sendImmediately: boolean,
    playSound: boolean,
    level?: LookLevel,
  ): Promise<void> {
    // Hard pause gate. Resolves immediately so callers don't deadlock
    // waiting on a promise — but no OSC packet leaves this process. The
    // user toggles this via the "Stop Everything" UI / tray menu.
    // Empty payloads are still allowed through so `clear()` (sent at the
    // moment of pausing) wipes the chatbox visually.
    if (this.paused && text !== '') {
      return Promise.resolve();
    }
    // External-chatbox mode: another tool owns /chatbox/input. Suppress
    // ALL chatbox sends, including empty (clear) — clearing would race
    // the other tool's writes. Avatar params are not affected; they go
    // through sendParameter, which doesn't pass this gate.
    if (this.externalChatbox) {
      return Promise.resolve();
    }
    let styled = styleChatbox(text, {
      font: this.chatboxFont,
      markdown: this.chatboxMarkdown,
      caps: this.look.caps,
    });
    // Not for VRChat's keyboard: there the words are still being edited.
    if (sendImmediately) {
      styled = dress(styled, this.look, chatboxRoom(this.pill), this.step++, level).text;
    }
    const pill = sendImmediately ? this.pill : null;
    const msg = pill ? pillChatbox(styled, pill) : clampChatbox(styled);
    return this.limitChatbox({ msg, sendImmediately, playSound });
  }

  /** Send now if VRChat will accept it, otherwise hold it until it will. Only
   *  the newest message is held. Holding resolves right away so the live loop
   *  never waits seconds for a slot. */
  private limitChatbox(next: ChatboxMessage): Promise<void> {
    // `next` replaces whatever was waiting but keeps its sound. A clear stays
    // silent: the message that wanted the sound is gone.
    const playSound = next.playSound || (next.msg !== '' && !!this.held?.playSound);
    this.dropHeld();
    const message = { ...next, playSound };
    const wait = this.chatboxWaitMs();
    if (wait <= 0) return this.writeChatbox(message);
    this.held = message;
    this.armHeldTimer(wait);
    return Promise.resolve();
  }

  /** Milliseconds until VRChat accepts another chatbox message (0 = now).
   *  Monotonic, so a change to the PC's clock can't stall or skip the limit. */
  private chatboxWaitMs(): number {
    const now = performance.now();
    this.chatboxTimes = this.chatboxTimes.filter((at) => now - at < CHATBOX_WINDOW_MS);
    const oldest = this.chatboxTimes[0];
    if (oldest === undefined || this.chatboxTimes.length < CHATBOX_LIMIT) return 0;
    return oldest + CHATBOX_WINDOW_MS - now;
  }

  private armHeldTimer(wait: number): void {
    this.heldTimer = setTimeout(() => this.sendHeld(), Math.ceil(wait));
    this.heldTimer.unref(); // never keep the app open just for this
  }

  private sendHeld(): void {
    const message = this.held;
    if (!message) return;
    const wait = this.chatboxWaitMs();
    if (wait > 0) {
      this.armHeldTimer(wait); // timers can fire a hair early
      return;
    }
    this.dropHeld();
    // Its caller is long gone, so a failure can only be logged.
    this.writeChatbox(message).catch((e) => log.warn('[osc] held chatbox send failed:', e));
  }

  private dropHeld(): void {
    if (this.heldTimer) clearTimeout(this.heldTimer);
    this.heldTimer = null;
    this.held = null;
  }

  private writeChatbox({ msg, sendImmediately, playSound }: ChatboxMessage): Promise<void> {
    this.chatboxTimes.push(performance.now());
    this.sent++;
    this.totalSent++;
    // /chatbox/input is "s b b": string body + ~16 bytes for address + tags.
    this.bytesOut +=
      Buffer.byteLength(msg, 'utf8') + Buffer.byteLength('/chatbox/input', 'utf8') + 4;
    return new Promise((resolve, reject) => {
      this.ensureClient().send(
        '/chatbox/input',
        msg,
        sendImmediately,
        playSound,
        (err: Error | null) => (err ? reject(err) : resolve()),
      );
      // A socket closed during the name lookup never answers, and live updates
      // wait for this.
      setTimeout(resolve, SEND_TIMEOUT_MS).unref();
    });
  }

  setTyping(isTyping: boolean): Promise<void> {
    this.sent++;
    this.totalSent++;
    this.bytesOut += Buffer.byteLength('/chatbox/typing', 'utf8') + 4;
    return new Promise((resolve, reject) => {
      this.ensureClient().send('/chatbox/typing', isTyping, (err: Error | null) =>
        err ? reject(err) : resolve(),
      );
    });
  }

  clear(): Promise<void> {
    return this.sendChatbox('', true, false);
  }

  /**
   * Send an arbitrary avatar parameter (spec §6 setParameter action).
   * VRChat address convention: /avatar/parameters/<Name>
   */
  sendParameter(
    address: string,
    value: number | boolean,
    valueType: 'int' | 'float' | 'bool',
  ): Promise<void> {
    let arg: number | boolean = value;
    if (valueType === 'int') arg = Math.round(Number(value));
    else if (valueType === 'float') arg = Number(value);
    else arg = Boolean(value);

    this.sent++;
    this.totalSent++;
    this.bytesOut += Buffer.byteLength(address, 'utf8') + 8;
    return new Promise((resolve, reject) => {
      this.ensureClient().send(address, arg, (err: Error | null) =>
        err ? reject(err) : resolve(),
      );
    });
  }

  /** Sample and reset per-second telemetry counters. Call ~1/sec. */
  sampleTelemetry(): OscTelemetry {
    const snapshot: OscTelemetry = {
      sendRate: this.sent,
      recvRate: this.recv,
      bytesOut: this.bytesOut,
      bytesIn: this.bytesIn,
      totalSent: this.totalSent,
      totalRecv: this.totalRecv,
      history: [...this.history],
    };
    this.history.push(this.sent);
    if (this.history.length > 30) this.history.shift();
    this.sent = 0;
    this.recv = 0;
    this.bytesOut = 0;
    this.bytesIn = 0;
    return snapshot;
  }

  private closeClient(): void {
    if (this.client) {
      try {
        this.client.close();
      } catch {
        /* ignore */
      }
      this.client = null;
    }
  }

  private closeServer(): void {
    if (this.server) {
      try {
        this.server.close();
      } catch {
        /* ignore */
      }
      this.server = null;
    }
  }

  close(): void {
    this.dropHeld();
    this.closeClient();
    this.closeServer();
    this.closeOwnPort();
  }
}
