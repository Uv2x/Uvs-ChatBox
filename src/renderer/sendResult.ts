import type { SendResult } from '../shared/types';

/** Why a message didn't go out, in words for the status bar; '' if it did. */
export function sendProblem(r: SendResult): string {
  if (r.ok) return '';
  switch (r.reason) {
    case 'paused':
      return '⏸ Not sent: sending is paused';
    case 'external':
      return '🔇 Not sent: another app has your chatbox (External chatbox is on)';
    case 'rate-limited':
    case 'cooldown':
      return '⚠ Not sent: too fast, try again in a moment';
    case 'duplicate':
      return '⚠ Not sent: you just sent that';
    default:
      return `⚠ Not sent: ${r.reason ?? 'something went wrong'}`;
  }
}
