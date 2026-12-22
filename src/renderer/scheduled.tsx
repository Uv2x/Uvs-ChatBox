import { useEffect, useState } from 'react';
import { NumberField } from './fields';
import { isMissed, type ScheduledMessage } from '../shared/schedule';
import { sendProblem } from './sendResult';
import { useKept } from './kept';

const SHORT_DATE = {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
} as const;

/** Scheduled-send outbox panel. Compose a message + pick a delay (minutes)
 *  or an absolute time — the entry is stored in settings and fired by the
 *  main-process scheduler ticker (every 5s). Survives app restarts. */
export function ScheduledSendsPanel(props: { flash: (m: string) => void }) {
  const { flash } = props;
  const [queue, setQueue] = useState<ScheduledMessage[]>([]);
  const [text, setText] = useKept('scheduled-text', '');
  // Delay in minutes (most common case). Falls back to absolute clock when
  // > 0 — keeps the picker simple instead of a full date-time control.
  const [delayMin, setDelayMin] = useKept('scheduled-delay', 5);

  const refresh = async () => {
    try {
      setQueue(await window.chatbox.scheduleList());
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    void refresh();
    // Poll every 5s so fired items disappear from the UI promptly.
    const id = window.setInterval(refresh, 5000);
    return () => window.clearInterval(id);
  }, []);

  const add = async () => {
    const t = text.trim();
    if (!t) {
      flash('Type a message first');
      return;
    }
    const fireAt = Date.now() + Math.max(1, delayMin) * 60_000;
    const res = await window.chatbox.scheduleAdd(t, fireAt);
    if (res.ok) {
      flash(`Scheduled for ${new Date(fireAt).toLocaleTimeString()}`);
      setText('');
      void refresh();
    } else {
      flash(`Schedule failed: ${res.reason}`);
    }
  };

  const cancel = async (id: string) => {
    await window.chatbox.scheduleRemove(id);
    void refresh();
  };

  const sendNow = async (m: ScheduledMessage) => {
    const problem = sendProblem(await window.chatbox.sendMessage(m.text));
    flash(problem || 'Message sent');
    if (!problem) await cancel(m.id);
  };

  // Pretty time-until display: "in 12 min" / "in 1 h 5 min" / "any second now".
  const untilStr = (fireAt: number): string => {
    const ms = fireAt - Date.now();
    if (ms <= 0) return 'any second now';
    const totalSec = Math.floor(ms / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `in ${h}h ${m}m`;
    if (m > 0) return `in ${m}m ${s}s`;
    return `in ${s}s`;
  };

  return (
    <div className="sched-panel">
      <h3 className="ctl-h">📨 Scheduled Sends</h3>
      <div className="sched-compose">
        <input
          className="mini-input"
          placeholder="Message to send later…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add();
          }}
        />
        <label className="interval">
          in
          <NumberField min={1} max={1440} value={delayMin} onCommit={setDelayMin} />
          min
        </label>
        <button className="btn primary tiny" onClick={() => void add()}>
          Queue
        </button>
      </div>

      {queue.length === 0 ? (
        <p className="small muted mt">No queued messages.</p>
      ) : (
        <div className="sched-list">
          {queue
            .slice()
            .sort((a, b) => a.fireAt - b.fireAt)
            .map((s) => (
              <div className="sched-item" key={s.id}>
                <span className="sched-text">{s.text}</span>
                {isMissed(s, Date.now()) ? (
                  <>
                    <span
                      className="sched-when"
                      title="The app or the PC was off, or sending was paused, at that time"
                    >
                      missed {new Date(s.fireAt).toLocaleString([], SHORT_DATE)}
                    </span>
                    <button className="btn ghost tiny" onClick={() => void sendNow(s)}>
                      Send now
                    </button>
                  </>
                ) : (
                  <span className="sched-when">{untilStr(s.fireAt)}</span>
                )}
                <button
                  className="btn ghost tiny"
                  aria-label="Remove this message"
                  onClick={() => void cancel(s.id)}
                >
                  ✕
                </button>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
