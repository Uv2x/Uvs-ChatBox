// Browser-side audio capture for the Whisper STT engine — one per window.
//
// We use the WebAudio AudioContext with sampleRate: 16000 so the browser does
// the resampling for us (most sound cards run at 44.1k or 48k). A
// ScriptProcessorNode buffers 4096-sample frames; we convert Float32 → Int16
// and stream them to main via IPC. ScriptProcessorNode is deprecated but
// still works in Electron's Chromium and is far simpler than wiring an
// AudioWorklet for a single, well-defined task.
//
// Main drives it: whatever starts dictation (Whisper panel, the mic button
// next to Send, the VR overlay's Dictate button) ends in main emitting
// STT_EVENT { event: 'ready', engine: 'whisper' }, and we start the mic on
// that. 'stopped' / 'fatal' stop it. start()/stop() are idempotent; a second
// start() while getUserMedia is still pending reuses the first.

type Listener = () => void;

let ctx: AudioContext | null = null;
let source: MediaStreamAudioSourceNode | null = null;
let proc: ScriptProcessorNode | null = null;
let stream: MediaStream | null = null;
let running = false;
/** Pending getUserMedia + setup, so overlapping start() calls share it. */
let starting: Promise<void> | null = null;
/** Bumped by stop(); a start() that resolves after a stop() tears itself down. */
let generation = 0;
let lastError = '';
const listeners = new Set<Listener>();

function notify(): void {
  for (const l of listeners) {
    try {
      l();
    } catch {
      /* ignore */
    }
  }
}

function teardown(): void {
  try {
    proc?.disconnect();
  } catch {
    /* ignore */
  }
  try {
    source?.disconnect();
  } catch {
    /* ignore */
  }
  try {
    void ctx?.close();
  } catch {
    /* ignore */
  }
  try {
    stream?.getTracks().forEach((t) => t.stop());
  } catch {
    /* ignore */
  }
  proc = null;
  source = null;
  ctx = null;
  stream = null;
}

async function open(gen: number): Promise<void> {
  const s = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      // Whisper needs 16 kHz mono. We REQUEST 16k but the browser may
      // override; the AudioContext does the final resample for us.
      sampleRate: 16000,
      channelCount: 1,
    },
  });
  if (gen !== generation) {
    // Stopped while the permission prompt / device open was pending.
    s.getTracks().forEach((t) => t.stop());
    return;
  }
  // Assigned as we go so teardown() can release whatever got opened if a
  // later step throws.
  stream = s;
  const c = (ctx = new AudioContext({ sampleRate: 16000 }));
  const src = (source = c.createMediaStreamSource(s));
  const p = (proc = c.createScriptProcessor(4096, 1, 1));
  p.onaudioprocess = (e) => {
    const ch = e.inputBuffer.getChannelData(0);
    // Float32 [-1..1] -> Int16 [-32768..32767].
    const int16 = new Int16Array(ch.length);
    for (let i = 0; i < ch.length; i++) {
      const v = Math.max(-1, Math.min(1, ch[i] ?? 0));
      int16[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    void window.chatbox.whisperPushPcm(int16.buffer);
  };
  src.connect(p);
  p.connect(c.destination);
  running = true;
  // Unplugged (a headset going to sleep counts).
  s.getAudioTracks()[0]?.addEventListener('ended', () => reopen(gen));
  void defaultMic().then((name) => (usedMic = name));
}

/** Name of the microphone Windows uses by default. */
async function defaultMic(): Promise<string> {
  const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  return list.find((d) => d.kind === 'audioinput' && d.deviceId === 'default')?.label ?? '';
}
let usedMic = '';

/** Open the mic once more, trying for half a minute: it is often back soon. */
async function openAgain(gen: number): Promise<void> {
  const until = Date.now() + 30_000;
  for (;;) {
    try {
      return await open(gen);
    } catch (e) {
      teardown();
      if (gen !== generation) return;
      if (Date.now() > until) throw e;
      await new Promise((r) => setTimeout(r, 2000));
      if (gen !== generation) return;
    }
  }
}

function reopen(gen: number): void {
  if (gen !== generation || !running || starting) return;
  console.info('[whisper] the microphone changed, opening it again');
  running = false;
  teardown();
  void launch(gen, openAgain(gen));
}

/** Keep track of an opening mic; when it fails, stop the dictation too. */
function launch(gen: number, job: Promise<void>): Promise<void> {
  const p: Promise<void> = job
    .catch((e: unknown) => {
      if (gen !== generation) return; // stopped meanwhile — not an error
      teardown();
      running = false;
      lastError = `Microphone unavailable: ${(e as Error)?.message || String(e)}`;
      console.warn('[whisper] mic capture failed:', e);
      void window.chatbox.stopSpeechToText();
    })
    .finally(() => {
      if (starting === p) starting = null;
      notify();
    });
  starting = p;
  notify();
  return p;
}

export const whisperCapture = {
  isRunning(): boolean {
    return running;
  },
  /** True while the mic is being opened. */
  isStarting(): boolean {
    return starting !== null;
  },
  /** Last mic error (e.g. permission denied), '' when none. */
  lastError(): string {
    return lastError;
  },

  /** Open the mic and stream PCM to main. Safe to call repeatedly. On
   *  failure the dictation session in main is stopped too, so the mic
   *  button doesn't stay "listening" with no audio. */
  start(): Promise<void> {
    if (running) return Promise.resolve();
    if (starting) return starting;
    lastError = '';
    const gen = generation;
    return launch(gen, open(gen));
  },

  /** Close the mic. Safe to call repeatedly or while start() is pending
   *  (the pending open is discarded when it resolves). */
  stop(): void {
    generation++;
    const was = running || starting !== null;
    starting = null;
    teardown();
    running = false;
    if (was) notify();
  },

  /** Called on every start / stop / error. Returns an unsubscribe. */
  subscribe(cb: Listener): () => void {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  },
};

// Follow main's dictation state — subscribed once, for the window's life.
let wired = false;
function wire(): void {
  if (wired || typeof window === 'undefined' || !window.chatbox?.onSpeechEvent) return;
  wired = true;
  window.chatbox.onSpeechEvent((e) => {
    const ev = e as { event?: string; engine?: string };
    if (ev.event === 'ready' && ev.engine === 'whisper') void whisperCapture.start();
    else if (ev.event === 'stopped' || ev.event === 'fatal') whisperCapture.stop();
  });
  // Another default microphone was chosen in Windows.
  navigator.mediaDevices?.addEventListener('devicechange', () => {
    if (!running) return;
    const gen = generation;
    void defaultMic().then((name) => {
      if (name && usedMic && name !== usedMic) reopen(gen);
    });
  });
}
wire();
