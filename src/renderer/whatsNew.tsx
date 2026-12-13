import { useEffect } from 'react';
import type { ChangelogEntry } from '../shared/changelog';

/** "2026-12-08" → "Dec 8, 2026" in the user's locale. */
function releaseDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** "What's new" — shown once the first time the app opens after an update
 *  (entries from shared/changelog.ts), and re-openable from Settings. */
export function WhatsNewModal(props: { entries: readonly ChangelogEntry[]; onClose: () => void }) {
  const { entries, onClose } = props;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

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
