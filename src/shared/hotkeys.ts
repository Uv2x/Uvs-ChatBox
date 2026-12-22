// Keyboard shortcuts that work while VRChat is in front. Plain functions, so
// the key picker, the main process and the tests agree on what is allowed.

import type { AppSettings } from './types';

export type HotkeyId = 'dictate' | 'clear' | 'pause';

/** The fixed shortcuts, in the order they are shown. */
export const HOTKEYS: readonly { id: HotkeyId; label: string; hint: string }[] = [
  { id: 'dictate', label: 'Dictate', hint: 'Starts listening. Press it again to stop.' },
  { id: 'clear', label: 'Clear the chatbox', hint: 'Removes pins too.' },
  { id: 'pause', label: 'Pause everything', hint: 'Sends nothing until you press it again.' },
];

/** The parts of a browser key press this needs. */
export interface KeyPress {
  code: string;
  keyCode: number;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** Keys by position, for the ones whose Windows key code isn't a character. */
const NAMED: Record<string, string> = {
  Space: 'Space',
  Insert: 'Insert',
  Delete: 'Delete',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  NumpadAdd: 'numadd',
  NumpadSubtract: 'numsub',
  NumpadMultiply: 'nummult',
  NumpadDivide: 'numdiv',
  NumpadDecimal: 'numdec',
};

const MODIFIER = /^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/;

function keyName(k: KeyPress): string | null {
  if (/^F([1-9]|1\d|2[0-4])$/.test(k.code)) return k.code;
  const pad = /^Numpad(\d)$/.exec(k.code);
  if (pad) return `num${pad[1]}`;
  if (NAMED[k.code]) return NAMED[k.code]!;
  // The key code follows the keyboard layout (AZERTY, QWERTZ), `code` doesn't.
  const isLetter = k.keyCode >= 65 && k.keyCode <= 90;
  const isDigit = k.keyCode >= 48 && k.keyCode <= 57;
  return isLetter || isDigit ? String.fromCharCode(k.keyCode) : null;
}

/** A key press as a shortcut ("Ctrl+Alt+D"), or why it can't be one. Null
 *  while only Ctrl, Alt or Shift is down. */
export function readHotkey(k: KeyPress): { accel: string } | { problem: string } | null {
  if (MODIFIER.test(k.code)) return null;
  if (k.metaKey) return { problem: 'Windows keeps the Windows key for itself. Try Ctrl + Alt.' };
  const key = keyName(k);
  if (!key) return { problem: 'That key can’t be used. Try a letter, a number or an F key.' };
  const isF = /^F\d/.test(key);
  if (!isF && !k.ctrlKey && !k.altKey) {
    return { problem: 'Hold Ctrl or Alt too, or you couldn’t type that key any more.' };
  }
  const ctrlOnly = k.ctrlKey && !k.altKey && !k.shiftKey;
  if (ctrlOnly && /^[A-Z]$/.test(key)) {
    return { problem: `Other programs use Ctrl + ${key}. Add Alt or Shift.` };
  }
  if (k.altKey && !k.ctrlKey && (key === 'F4' || key === 'Space')) {
    return { problem: `Windows uses Alt + ${key}. Try another one.` };
  }
  const mods = [k.ctrlKey && 'Ctrl', k.altKey && 'Alt', k.shiftKey && 'Shift'].filter(Boolean);
  return { accel: [...mods, key].join('+') };
}

/** "Ctrl+Alt+num1" → "Ctrl + Alt + Num 1" */
export function hotkeyText(accel: string): string {
  const pad: Record<string, string> = {
    numadd: 'Num +',
    numsub: 'Num -',
    nummult: 'Num *',
    numdiv: 'Num /',
    numdec: 'Num .',
  };
  return accel
    .split('+')
    .map((p) => pad[p] ?? p.replace(/^num(\d)$/, 'Num $1'))
    .join(' + ');
}

/** Every shortcut that is set: the fixed ones, then commands and profiles.
 *  `id` is what to run: "clear", "voice:<id>", "profile:<id>". */
export function hotkeyList(s: AppSettings): { id: string; accel: string }[] {
  const out: { id: string; accel: string | undefined }[] = [
    ...HOTKEYS.map((h) => ({ id: h.id as string, accel: s.hotkeys?.[h.id] })),
    ...(s.voiceCommands?.commands ?? []).map((c) => ({ id: `voice:${c.id}`, accel: c.hotkey })),
    ...s.profiles.map((p) => ({ id: `profile:${p.id}`, accel: p.hotkey })),
  ];
  return out.filter((h): h is { id: string; accel: string } => !!h.accel);
}

/** 'taken': another program has it. 'double': used twice in this app. */
export type HotkeyProblem = 'taken' | 'double';

/** Windows repeats a key that is held down, which would flip a switch on and
 *  off. True for a new press only. */
export class PressGate {
  private last = new Map<string, number>();
  isNew(id: string, now: number): boolean {
    const before = this.last.get(id) ?? -Infinity;
    this.last.set(id, now);
    return now - before > HOLD_REPEAT_MS;
  }
}
/** Longer than the wait before a held key starts repeating (Windows: 500 ms). */
const HOLD_REPEAT_MS = 700;
