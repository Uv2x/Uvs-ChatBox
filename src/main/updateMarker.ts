// A quiet update has no window to show an error in. So the app leaves a note
// before it closes for one, and looks at it on the next start: still the old
// version means the update didn't go through.

import { readFileSync, rmSync, writeFileSync } from 'fs';

/** a > b for dotted numeric versions ("1.10.0" > "1.9.3"). */
export function isNewerVersion(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pb = b.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

export class UpdateMarker {
  constructor(private readonly file: () => string) {}

  /** A quiet install of this version starts now. */
  leave(version: string): void {
    try {
      writeFileSync(this.file(), JSON.stringify({ to: version }), 'utf8');
    } catch {
      // Without the note a failed update only goes unmentioned.
    }
  }

  /** Did the last quiet update fail? The note stays until a version that is
   *  new enough runs, so the normal installer is offered until then. */
  failed(running: string): boolean {
    let to: unknown;
    try {
      to = (JSON.parse(readFileSync(this.file(), 'utf8')) as { to?: unknown } | null)?.to;
    } catch {
      to = undefined; // none, or damaged
    }
    if (typeof to === 'string' && isNewerVersion(to, running)) return true;
    try {
      rmSync(this.file(), { force: true });
    } catch {
      // Harmless: it is about a version we already have.
    }
    return false;
  }
}
