// A button that reads a keyboard shortcut: click it, press the keys, done.

import { useEffect, useRef, useState } from 'react';
import { hotkeyText, readHotkey, type HotkeyProblem } from '../shared/hotkeys';

/** Stop waiting for keys after this long. */
const GIVE_UP_MS = 10_000;

/** Shortcuts that are set but don't work, by id. */
export function useHotkeyProblems(): Record<string, HotkeyProblem> {
  const [problems, setProblems] = useState<Record<string, HotkeyProblem>>({});
  useEffect(() => {
    void window.chatbox.getHotkeyProblems().then(setProblems);
    return window.chatbox.onHotkeyProblems(setProblems);
  }, []);
  return problems;
}

const WHY: Record<HotkeyProblem, string> = {
  taken: 'Another program already uses this one. Pick different keys.',
  double: 'You use this one twice. Only the first one works.',
};

export function HotkeyField(props: {
  /** What it does, for screen readers. */
  label: string;
  value: string | undefined;
  problem?: HotkeyProblem;
  onChange: (accel: string) => void;
}) {
  const [reading, setReading] = useState(false);
  const [hint, setHint] = useState('');
  const save = useRef(props.onChange);
  save.current = props.onChange;

  useEffect(() => {
    if (!reading) return;
    // Shortcuts that are already set would never arrive here otherwise.
    void window.chatbox.holdHotkeys(true);
    const stop = () => setReading(false);
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return stop();
      const r = readHotkey(e);
      if (!r) return;
      if ('problem' in r) return setHint(r.problem);
      save.current(r.accel);
      stop();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', stop);
    const timer = window.setTimeout(stop, GIVE_UP_MS);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', stop);
      window.clearTimeout(timer);
      setHint('');
      void window.chatbox.holdHotkeys(false);
    };
  }, [reading]);

  const { value, problem, label } = props;
  return (
    <div className="hk">
      <button
        type="button"
        className={`btn ghost tiny hk-key ${reading ? 'on' : ''}`}
        aria-label={`Shortcut for ${label}: ${value ? hotkeyText(value) : 'none'}`}
        onClick={() => setReading(!reading)}
      >
        {reading ? 'Press the keys… (Esc to stop)' : value ? hotkeyText(value) : 'Set shortcut'}
      </button>
      {value && !reading && (
        <button
          type="button"
          className="btn ghost tiny"
          aria-label={`Remove the shortcut for ${label}`}
          title="Remove shortcut"
          onClick={() => props.onChange('')}
        >
          ✕
        </button>
      )}
      <span className="ms-error" role="status">
        {reading ? hint : value && problem ? WHY[problem] : ''}
      </span>
    </div>
  );
}
