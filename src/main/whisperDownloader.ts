// Downloads pre-trained Whisper GGML models from HuggingFace's ggerganov/whisper.cpp
// repo to userData/whisper/models. Streams to disk with progress events.
//
// All URLs are HTTPS to ggerganov's well-known release page — the same place
// every whisper.cpp wrapper points at. We pin only the filename, so future
// model retrains served at the same URL are picked up without app updates.

import { app } from 'electron';
import { promises as fsp, createWriteStream } from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import { finished } from 'stream/promises';
import log from 'electron-log';

const BASE_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';

/** No data for this long means the connection is dead. */
const STALL_MS = 30_000;

/** Approx download sizes — used for the progress bar when the server omits Content-Length. */
const SIZE_HINTS: Record<string, number> = {
  tiny: 77_700_000,
  'tiny.en': 77_700_000,
  base: 147_900_000,
  'base.en': 147_900_000,
  small: 487_600_000,
  'small.en': 487_600_000,
};

type Model = 'tiny' | 'tiny.en' | 'base' | 'base.en' | 'small' | 'small.en';

export type DownloaderEvent =
  | { event: 'start'; model: string; total: number }
  | { event: 'progress'; model: string; got: number; total: number }
  | { event: 'done'; model: string; path: string }
  | { event: 'error'; model: string; message: string };

export class WhisperDownloader extends EventEmitter {
  private running = new Map<Model, Promise<string>>();

  constructor(
    private readonly dir = () => path.join(app.getPath('userData'), 'whisper', 'models'),
    private readonly stallMs = STALL_MS,
  ) {
    super();
  }

  /** Download the named model. Resolves to the final file path. Asking again
   *  while it runs joins that download: two would write the same file. */
  download(model: Model): Promise<string> {
    const running = this.running.get(model);
    if (running) return running;
    const p = this.fetchModel(model)
      .then((file) => {
        this.tell({ event: 'done', model, path: file });
        return file;
      })
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e);
        log.warn(`[whisper-dl] ${model} failed:`, message);
        this.tell({ event: 'error', model, message });
        throw e;
      })
      .finally(() => this.running.delete(model));
    this.running.set(model, p);
    return p;
  }

  /** How the last download is going or went, for a page opened meanwhile. */
  latest(): DownloaderEvent | null {
    return this.last;
  }

  private last: DownloaderEvent | null = null;

  private tell(e: DownloaderEvent): void {
    this.last = e;
    this.emit('event', e);
  }

  private async fetchModel(model: Model): Promise<string> {
    const fname = `ggml-${model}.bin`;
    const dir = this.dir();
    await fsp.mkdir(dir, { recursive: true });
    const out = path.join(dir, fname);
    const tmp = out + '.part';
    log.info(`[whisper-dl] fetching ${fname} -> ${out}`);

    const abort = new AbortController();
    const stalled = new Error('The download stopped. Check your internet and try again.');
    let timer = setTimeout(() => abort.abort(stalled), this.stallMs);
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => abort.abort(stalled), this.stallMs);
    };
    try {
      const resp = await fetch(`${BASE_URL}/${fname}`, { signal: abort.signal });
      if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);
      const size = Number(resp.headers.get('content-length')) || 0;
      const total = size || (SIZE_HINTS[model] ?? 0);
      this.tell({ event: 'start', model, total });

      let got = 0;
      let lastEmit = 0;
      const ws = createWriteStream(tmp);
      // A full or failing disk is reported by the writes below, not thrown.
      const written = finished(ws);
      written.catch(() => {});
      const reader = resp.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          alive();
          if (!ws.write(value)) {
            await Promise.race([new Promise<void>((r) => ws.once('drain', () => r())), written]);
          }
          got += value.byteLength;
          if (Date.now() - lastEmit > 250) {
            lastEmit = Date.now();
            this.tell({ event: 'progress', model, got, total });
          }
        }
        ws.end();
        await written;
      } catch (e) {
        void reader.cancel().catch(() => {});
        ws.destroy();
        await written.catch(() => {}); // closed, so it can be deleted
        throw e;
      }
      if (size && got !== size) throw new Error('The download was cut short. Try again.');
      await fsp.rename(tmp, out);
      return out;
    } catch (e) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw abort.signal.aborted ? stalled : e;
    } finally {
      clearTimeout(timer);
    }
  }
}
