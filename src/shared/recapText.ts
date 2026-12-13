// Plain-text pieces of a session recap, shared by the main process (the
// notification when VRChat closes) and the Session Recap panel.

import type { SessionRecap } from './types';

/** "3h 12m" / "45m". */
export function durationText(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(min / 60);
  return h > 0 ? `${h}h ${min % 60}m` : `${min}m`;
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "3h 12m · 6 worlds · 41 people · 23 songs" (empty counts left out). */
export function recapSummary(r: SessionRecap): string {
  const parts = [durationText(r.endedAt - r.startedAt)];
  if (r.worlds.length) parts.push(count(r.worlds.length, 'world', 'worlds'));
  if (r.people.length) parts.push(count(r.people.length, 'person', 'people'));
  if (r.songs.length) parts.push(count(r.songs.length, 'song', 'songs'));
  return parts.join(' · ');
}

/** The world you spent the most time in, or null. */
export function topWorld(r: SessionRecap): SessionRecap['worlds'][number] | null {
  let best: SessionRecap['worlds'][number] | null = null;
  for (const w of r.worlds) if (!best || w.minutes > best.minutes) best = w;
  return best;
}

/** Notification text shown when VRChat closes. */
export function recapNotifyText(r: SessionRecap): string {
  const top = topWorld(r);
  const lines = [`📊 ${recapSummary(r)}`];
  if (top && top.minutes > 0) {
    lines.push(`Most time in ${top.name} (${durationText(top.minutes * 60_000)})`);
  }
  return lines.join('\n');
}
