import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../shared/types';

/** What the button does once the update is downloaded. */
export const installLabel = (u: UpdateStatus): string =>
  u.quietFailed ? 'Open the installer' : 'Restart to update';

/** App-wide update bar. The main process checks GitHub Releases in the
 *  background and pushes UPDATE_STATUS; this shows Download → progress →
 *  "Restart to update". Nothing downloads until the user clicks. */
export function UpdateBanner() {
  const [u, setU] = useState<UpdateStatus | null>(null);
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);

  useEffect(() => {
    // It may have been found before this window was there to hear it.
    void window.chatbox.getUpdateStatus().then((s) => s && setU((now) => now ?? s));
    return window.chatbox.onUpdateStatus(setU);
  }, []);
  // "Later" was for the offer; a download that was started has news.
  const downloading = u?.downloading === true;
  useEffect(() => {
    if (downloading) setHiddenFor(null);
  }, [downloading]);

  if (!u || !(u.available || u.downloading || u.downloaded)) return null;
  // "Later" hides it for this version only — a newer release shows again.
  if (hiddenFor && hiddenFor === u.latestVersion && !u.downloading) return null;

  return (
    <div className="update-banner">
      {u.downloaded ? (
        <>
          <span>
            ✓ Update <b>v{u.latestVersion}</b> is ready.{' '}
            {u.quietFailed
              ? 'This time you click through the setup.'
              : 'The app closes for a moment and opens again by itself.'}
          </span>
          <span className="grow" />
          <button className="btn primary tiny" onClick={() => void window.chatbox.installUpdate()}>
            {installLabel(u)}
          </button>
          <button className="btn ghost tiny" onClick={() => setHiddenFor(u.latestVersion ?? '')}>
            {u.quietFailed ? 'Later' : 'On next quit'}
          </button>
        </>
      ) : u.downloading ? (
        <>
          <span>Downloading update…</span>
          <div className="update-progress grow">
            <div style={{ width: `${u.percent ?? 0}%` }} />
          </div>
          <b>{u.percent ?? 0}%</b>
        </>
      ) : (
        <>
          <span>
            {u.quietFailed ? (
              <>
                ⚠ The last update didn&apos;t go through, you still have v{u.currentVersion}. Get{' '}
                <b>v{u.latestVersion}</b> with the normal installer.
              </>
            ) : (
              <>
                ⬆ Update <b>v{u.latestVersion}</b> is available (you have v{u.currentVersion}).
              </>
            )}
            {u.error && ` The download failed: ${u.error}.`}
          </span>
          <span className="grow" />
          <button className="btn primary tiny" onClick={() => void window.chatbox.applyUpdate()}>
            {u.error ? 'Try again' : 'Download'}
          </button>
          <button className="btn ghost tiny" onClick={() => setHiddenFor(u.latestVersion ?? '')}>
            Later
          </button>
        </>
      )}
    </div>
  );
}
