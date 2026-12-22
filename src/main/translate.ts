// Text translation through the free Google gateway, plus the lyric translator
// that keeps a slow or dead gateway from holding up the live chatbox loop.

const MAX_CACHED = 300;
const BACKOFF_START_MS = 15_000;
const BACKOFF_MAX_MS = 120_000;

/** Translate `text` to `targetLang` via the free Google gateway. Returns the
 *  translation, or null on any failure (caller falls back to the original).
 *  Shared by the manual-send auto-translate IPC and the lyric enrichment. */
export async function translateText(
  text: string,
  targetLang: string,
  timeoutMs = 5000,
): Promise<string | null> {
  try {
    const t = text.trim();
    if (!t) return null;
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(t)}`;
    // The signal stays attached after the headers arrive, so a body that
    // stalls halfway is cut off too.
    const r = await fetch(url, {
      headers: { 'User-Agent': 'uvs-chatbox/1.0' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return null;
    const j = (await r.json()) as unknown;
    const segs = Array.isArray((j as unknown[])?.[0]) ? (j as string[][][])[0] : null;
    if (!segs) return null;
    const out = segs
      .map((seg) => seg?.[0] ?? '')
      .join('')
      .trim();
    return out || null;
  } catch {
    return null;
  }
}

/** Cached lyric translations that never make the caller wait long. */
export class LyricTranslator {
  // Maps keep insertion order, so the first key is always the oldest.
  private cache = new Map<string, string>();
  private pending = new Map<string, Promise<string | null>>();
  /** Lines that get() gave up waiting for. */
  private late = new Set<string>();
  private failures = 0;
  private pausedUntil = 0;

  constructor(
    private lookup: (text: string, lang: string) => Promise<string | null> = translateText,
    /** A translation arrived after get() had already answered without it. */
    private onLate: (line: string) => void = () => {},
  ) {}

  /** The translation if it is cached or arrives within `waitMs`, else null.
   *  A slow lookup carries on, so a later call finds it cached. */
  async get(line: string, lang: string, waitMs = 600): Promise<string | null> {
    const cached = this.cache.get(keyOf(line, lang));
    if (cached !== undefined) return cached;
    const job = this.start(line, lang);
    if (!job) return null;
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        this.late.add(keyOf(line, lang));
        resolve(null);
      }, waitMs);
    });
    try {
      return await Promise.race([job, waited]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Look a line up ahead of time, e.g. the next lyric. */
  prefetch(line: string, lang: string): void {
    if (!this.cache.has(keyOf(line, lang))) void this.start(line, lang);
  }

  /** Start or join the lookup for a line. Null if it is blank or we're paused. */
  private start(line: string, lang: string): Promise<string | null> | null {
    if (!line.trim() || Date.now() < this.pausedUntil) return null;
    const key = keyOf(line, lang);
    let job = this.pending.get(key);
    if (!job) {
      job = this.run(key, line, lang).finally(() => this.pending.delete(key));
      this.pending.set(key, job);
    }
    return job;
  }

  /** One lookup, start to finish. Never rejects. */
  private async run(key: string, line: string, lang: string): Promise<string | null> {
    const failuresAtStart = this.failures;
    let out: string | null = null;
    try {
      out = await this.lookup(line, lang);
    } catch {
      // Treated the same as a null answer below.
    }
    const wasLate = this.late.delete(key);
    if (out) {
      this.failures = 0;
      this.pausedUntil = 0;
      this.remember(key, out);
      if (wasLate) this.onLate(line);
      return out;
    }
    // If another lookup failed while this one was running, it's the same
    // outage: don't lengthen the pause a second time.
    if (this.failures === failuresAtStart) {
      this.pausedUntil =
        Date.now() + Math.min(BACKOFF_START_MS * 2 ** this.failures, BACKOFF_MAX_MS);
      this.failures++;
    }
    return null;
  }

  private remember(key: string, translation: string): void {
    this.cache.set(key, translation);
    if (this.cache.size > MAX_CACHED) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
  }
}

function keyOf(line: string, lang: string): string {
  return `${lang}::${line}`;
}
