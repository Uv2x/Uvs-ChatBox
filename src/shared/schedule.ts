// When a scheduled message goes out.

export interface ScheduledMessage {
  id: string;
  text: string;
  fireAt: number;
}

/** Later than this (the app was closed, the PC slept) and it isn't sent any
 *  more: a message from days ago would only confuse people. */
export const SCHEDULE_GRACE_MS = 10 * 60_000;
/** How long it stays in the pin rotation once sent. */
export const SCHEDULE_SHOW_MS = 60_000;

export function isMissed(m: ScheduledMessage, now: number): boolean {
  return now - m.fireAt > SCHEDULE_GRACE_MS;
}

/** The one message to send now: the longest due. One per check, so several
 *  due together go out one after the other. */
export function nextDue(list: ScheduledMessage[], now: number): ScheduledMessage | null {
  const due = list.filter((m) => m.fireAt <= now && !isMissed(m, now));
  return due.sort((a, b) => a.fireAt - b.fireAt)[0] ?? null;
}
