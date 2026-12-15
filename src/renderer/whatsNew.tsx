import { useEffect, useRef, type CSSProperties } from 'react';
import { X } from 'lucide-react';
import type { ChangelogEntry } from '../shared/changelog';

/** "2026-12-08" → "Dec 8, 2026" (or "December 8, 2026" with `long`) in the user's locale. */
function releaseDate(iso: string, long = false): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString([], {
    month: long ? 'long' : 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** 1 → "i", 4 → "iv", 12 → "xii". */
function roman(n: number): string {
  const parts: [number, string][] = [
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ];
  let out = '';
  for (const [v, s] of parts) {
    while (n >= v) {
      out += s;
      n -= v;
    }
  }
  return out;
}

/** "👋 Friend Alerts: the people…" → { title: "Friend Alerts.", rest: "The people…" }.
 *  Lines without a short "Name:" lead come back as plain text. */
function splitChange(change: string): { title: string; rest: string } {
  const text = change.replace(/^[\p{Extended_Pictographic}\u{FE0F}\u{200D}\s]+/u, '');
  const colon = text.indexOf(': ');
  if (colon > 0 && colon <= 40 && !/[.!?]/.test(text.slice(0, colon))) {
    const rest = text.slice(colon + 2);
    return {
      title: `${text.slice(0, colon)}.`,
      rest: rest.charAt(0).toUpperCase() + rest.slice(1),
    };
  }
  return { title: '', rest: text };
}

function ChangeList(props: { changes: readonly string[] }) {
  return (
    <ol className="wn-list">
      {props.changes.map((c, i) => {
        const { title, rest } = splitChange(c);
        return (
          <li key={i} style={{ '--i': i } as CSSProperties}>
            <span className="wn-num" aria-hidden="true">
              {roman(i + 1)}.
            </span>
            <span>
              {title && <b className="wn-title">{title} </b>}
              <span className="wn-desc">{rest}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Maison: "Version 1.1.7" in the display serif, a gold-numbered list, older
 *  versions smaller below. Only the list scrolls. */
function WhatsNewLux(props: { entries: readonly ChangelogEntry[]; onClose: () => void }) {
  const { entries, onClose } = props;
  const [latest, ...older] = entries;
  // Focus the window itself so keys land inside it, without a ring on "Got it".
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => card.current?.focus(), []);
  return (
    <div className="onb-backdrop" onClick={onClose}>
      <div
        ref={card}
        tabIndex={-1}
        className="onb-card wn-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wn-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button className="btn ghost wn-close" type="button" aria-label="Close" onClick={onClose}>
          <X size={16} />
        </button>
        <p className="wn-eyebrow">
          <span className="wn-lozenge" aria-hidden="true" />
          What&apos;s new
        </p>
        {latest && (
          <>
            <h2 id="wn-title" className="wn-version">
              Version <em>{latest.version}</em>
            </h2>
            <p className="wn-date">{releaseDate(latest.date, true)}</p>
          </>
        )}
        <span className="wn-rule" aria-hidden="true" />
        <div className="onb-body wn-body">
          {latest && <ChangeList changes={latest.changes} />}
          {older.map((e) => (
            <section key={e.version} className="wn-older">
              <h3 className="wn-older-head">
                Version <em>{e.version}</em>
                <span className="wn-date">{releaseDate(e.date, true)}</span>
              </h3>
              <ChangeList changes={e.changes} />
            </section>
          ))}
        </div>
        <div className="onb-actions wn-actions">
          <button className="btn primary" type="button" onClick={onClose}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

/** "What's new" — shown once the first time the app opens after an update
 *  (entries from shared/changelog.ts), and re-openable from Settings. */
export function WhatsNewModal(props: {
  entries: readonly ChangelogEntry[];
  onClose: () => void;
  lux?: boolean;
}) {
  const { entries, onClose, lux } = props;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (lux) return <WhatsNewLux entries={entries} onClose={onClose} />;

  return (
    <div className="onb-backdrop" onClick={onClose}>
      <div className="onb-card" onClick={(e) => e.stopPropagation()}>
        <h2 className="onb-title">What&apos;s new</h2>
        <div className="onb-body" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
          {entries.map((e) => (
            <div key={e.version} style={{ marginBottom: 12 }}>
              <div style={{ margin: '0 0 6px', fontWeight: 700 }}>
                Version {e.version}
                <span className="muted" style={{ fontWeight: 400, fontSize: 12, marginLeft: 8 }}>
                  {releaseDate(e.date)}
                </span>
              </div>
              <ul style={{ paddingLeft: 20, lineHeight: 1.6, margin: 0 }}>
                {e.changes.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="onb-actions">
          <div style={{ flex: 1 }} />
          <button className="btn primary" onClick={onClose}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
