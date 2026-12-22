// Boxes that keep what you are typing to themselves until it is a usable
// value. Saving every keystroke turned "30" into 40 (the "3" was raised to
// the minimum first), and an emptied box made every later save fail.
import { useEffect, useRef, useState, type InputHTMLAttributes, type KeyboardEvent } from 'react';
import { isExactNumber, parseNumber, type NumberRule } from '../shared/fields';

/** A valid number is also saved after this pause, without leaving the box. */
const PAUSE_MS = 800;

type InputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'onChange' | 'onBlur' | 'onKeyDown' | 'min' | 'max'
>;

/** Draft handling shared by both boxes. `parse` gives the value to save, or
 *  null to go back to the saved one. */
function useDraft<T extends string | number>(
  saved: T,
  parse: (text: string) => T | null,
  onCommit: (value: T) => void,
) {
  const [draft, setDraft] = useState<string | null>(null);
  // Typed but not saved yet. Null once saved, so leaving the box later
  // doesn't write an old value over a newer one.
  const pending = useRef<string | null>(null);
  const timer = useRef<number | null>(null);

  const commit = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const text = pending.current;
    pending.current = null;
    if (text === null) return;
    const value = parse(text);
    if (value !== null && value !== saved) onCommit(value);
  };
  // Timers and unmounting need the newest closure, not the one they started with.
  const latest = useRef(commit);
  useEffect(() => {
    latest.current = commit;
  });
  useEffect(() => {
    // Closing the window doesn't leave the box first.
    const save = () => latest.current();
    window.addEventListener('beforeunload', save);
    return () => {
      window.removeEventListener('beforeunload', save);
      save();
    };
  }, []);

  return {
    text: draft ?? String(saved),
    change: (text: string, saveAfterPause: boolean) => {
      setDraft(text);
      pending.current = text;
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = saveAfterPause ? window.setTimeout(() => latest.current(), PAUSE_MS) : null;
    },
    finish: () => {
      commit();
      setDraft(null);
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        commit();
        setDraft(null);
      } else if (e.key === 'Escape') {
        pending.current = null;
        setDraft(null);
      }
    },
  };
}

export function NumberField(
  props: InputProps & NumberRule & { value: number; onCommit: (value: number) => void },
) {
  const { value, onCommit, min, max, decimals, ...rest } = props;
  const rule = { min, max, decimals };
  const d = useDraft(value, (t) => parseNumber(t, rule), onCommit);
  return (
    <input
      {...rest}
      type="number"
      min={min}
      max={max}
      value={d.text}
      onChange={(e) => d.change(e.target.value, isExactNumber(e.target.value, rule))}
      onBlur={d.finish}
      onKeyDown={d.onKeyDown}
    />
  );
}

/** A text that must not be empty (an address). Saved on Enter or when you
 *  leave the box, so a half-typed address is never used. */
export function RequiredText(
  props: InputProps & { value: string; onCommit: (value: string) => void },
) {
  const { value, onCommit, ...rest } = props;
  const d = useDraft(value, (t) => t.trim() || null, onCommit);
  return (
    <input
      {...rest}
      value={d.text}
      onChange={(e) => d.change(e.target.value, false)}
      onBlur={d.finish}
      onKeyDown={d.onKeyDown}
    />
  );
}
