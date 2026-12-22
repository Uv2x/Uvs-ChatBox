// Avatar Counters: how often something on your avatar was set off ("booped
// 12 times"). The counting is in main/avatarCounters.ts.

export interface AvatarCounter {
  id: string;
  /** What the chatbox says; {count} is the number. */
  text: string;
  /** Avatar parameter that turns on each time, without the address. */
  param: string;
  /** Start again from 0 when VRChat is started. */
  perSession: boolean;
}

/** Kept by main: the window never changes these itself. */
export interface CounterValues {
  counts: Record<string, number>;
  /** When the VRChat session being counted began (epoch ms, 0 = unknown). */
  session: number;
}

export const NO_COUNTS: CounterValues = { counts: {}, session: 0 };

/** A parameter heard from VRChat, for the picker. */
export interface HeardParam {
  name: string;
  /** Times it turned on since you changed avatar. */
  hits: number;
  /** When it last turned on, or was last heard (epoch ms). */
  at: number;
}

const PREFIX = '/avatar/parameters/';

/** "/avatar/parameters/Boop " → "Boop" */
export function paramName(typed: string): string {
  const t = typed.trim();
  return t.startsWith(PREFIX) ? t.slice(PREFIX.length) : t;
}

export function counterText(c: AvatarCounter, count: number): string {
  const text = c.text.trim();
  if (!text) return '';
  return text.includes('{count}') ? text.split('{count}').join(String(count)) : `${text} ${count}`;
}

/** The chatbox line: every finished counter, next to each other. */
export function countersLine(
  counters: readonly AvatarCounter[] | undefined,
  counts: Record<string, number>,
): string {
  return (counters ?? [])
    .filter((c) => c.param.trim())
    .map((c) => counterText(c, counts[c.id] ?? 0))
    .filter(Boolean)
    .join(' · ');
}

/** VRChat was started: the "this session" counters begin at 0 again. The same
 *  session seen again (this app was restarted) keeps its numbers. */
export function forSession(
  v: CounterValues,
  counters: readonly AvatarCounter[] | undefined,
  startedAt: number,
): CounterValues {
  if (Math.abs(startedAt - v.session) < SAME_SESSION_MS) return v;
  const counts = { ...v.counts };
  for (const c of counters ?? []) if (c.perSession) delete counts[c.id];
  return { counts, session: startedAt };
}
const SAME_SESSION_MS = 5000;
