// Shows something in the chatbox for a while when live updates are off: the
// pages of a long message, or the result of a game. With live updates on, the
// live loop does this itself.

/** VRChat fades the text after about 20 seconds. */
const AGAIN_MS = 12_000;

export interface PagerStep {
  text: string;
  ms: number;
}

export class Pager {
  private timer: NodeJS.Timeout | null = null;

  constructor(private show: (text: string) => void) {}

  /** Something is still being shown. */
  get busy(): boolean {
    return this.timer !== null;
  }

  /** Show these one after the other, then call `done`. Replaces what is being
   *  shown. `done` isn't called when it is stopped or replaced. `firstIsUp`:
   *  the first one was sent already. */
  start(steps: readonly PagerStep[], done?: () => void, firstIsUp = false): void {
    this.stop();
    const queue: PagerStep[] = [];
    for (const { text, ms } of steps) {
      for (let left = ms; left > 0; left -= AGAIN_MS) {
        queue.push({ text, ms: Math.min(left, AGAIN_MS) });
      }
    }
    const next = (i: number) => {
      const step = queue[i];
      if (!step) {
        this.timer = null;
        done?.();
        return;
      }
      this.timer = setTimeout(() => next(i + 1), step.ms);
      if (i > 0 || !firstIsUp) this.show(step.text);
    };
    next(0);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
