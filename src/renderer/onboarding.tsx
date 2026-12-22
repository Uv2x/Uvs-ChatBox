import { useState } from 'react';
import { useModal } from './modal';
import type { AppSettings } from '../shared/types';

/** Onboarding tour — a modal walking new users through the basics so they
 *  don't drown in feature pages. Triggered on first run (when
 *  settings.featureToggles.onboarded is falsy) and re-openable via Settings.
 *  Dismissal marks `onboarded: true` so it doesn't keep nagging. */
export function OnboardingTour(props: {
  settings: AppSettings;
  onPersist: (s: AppSettings) => void;
  onClose: () => void;
}) {
  const { settings, onPersist, onClose } = props;
  const [step, setStep] = useState(0);

  const steps = [
    {
      title: "Welcome to Uv's Chat Box",
      body: (
        <>
          <p>
            A controller for the VRChat chatbox over OSC. Type a line, hit
            <b> Send</b>, and it appears above your avatar.
          </p>
          <p>
            This quick tour shows what to set up first. Skip it if you like: you can reopen it from
            the Settings page.
          </p>
        </>
      ),
    },
    {
      title: '1. Turn on OSC in VRChat',
      body: (
        <>
          <p>
            In VRChat, open the <b>Action Menu → Options → OSC</b> and set it to <b>Enabled</b>.
            VRChat remembers it, so you do this once.
          </p>
          <p>
            Playing on this PC? The address is already right. Playing on a standalone Quest? Enter
            its address on the <b>Connection</b> page. If nothing arrives, <b>System Check</b> tells
            you what is wrong.
          </p>
        </>
      ),
    },
    {
      title: '2. Pick what shows in the chatbox',
      body: (
        <>
          <p>
            Open <b>Features</b> on the left: Now Playing, Clock, PC Components and more. Each page
            has a switch at the top.
          </p>
          <p>
            Then press <b>Start live updates</b> on the <b>Control</b> page. The preview there shows
            exactly what others see.
          </p>
        </>
      ),
    },
    {
      title: '3. Your own lines',
      body: (
        <>
          <p>
            Write a message on the <b>Control</b> page and press <b>Save</b> to keep it. Saved
            messages and statuses like AFK or Busy are on the <b>Status</b> page.
          </p>
          <p>
            <b>Features → AI Personality</b> adds ready-made lines in a style you like.
          </p>
        </>
      ),
    },
    {
      title: "You're set",
      body: (
        <>
          <p>Worth a look later, all under Features:</p>
          <ul style={{ paddingLeft: 20, lineHeight: 1.7 }}>
            <li>
              🎙️ <b>Speech-to-Text</b>: talk instead of typing
            </li>
            <li>
              👋 <b>Friend Alerts</b>: know when a friend joins your world
            </li>
            <li>
              🎶 <b>Music Through Mic</b>: let others hear your music
            </li>
          </ul>
        </>
      ),
    },
  ];

  const finish = () => {
    onPersist({
      ...settings,
      featureToggles: { ...settings.featureToggles, onboarded: true },
    });
    onClose();
  };

  const card = useModal(finish);

  const cur = steps[step]!;
  const isLast = step === steps.length - 1;

  return (
    <div className="onb-backdrop" onClick={finish}>
      <div
        ref={card}
        tabIndex={-1}
        className="onb-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="onb-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="onb-progress">
          {steps.map((_, i) => (
            <span
              key={i}
              className={`onb-dot ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`}
            />
          ))}
        </div>
        <h2 id="onb-title" className="onb-title">
          {cur.title}
        </h2>
        <div className="onb-body" aria-live="polite">
          {cur.body}
        </div>
        <div className="onb-actions">
          <button className="btn ghost tiny" onClick={finish}>
            Skip tour
          </button>
          <div style={{ flex: 1 }} />
          {step > 0 && (
            <button className="btn ghost" onClick={() => setStep(step - 1)}>
              ← Back
            </button>
          )}
          {!isLast ? (
            <button className="btn primary" onClick={() => setStep(step + 1)}>
              Next →
            </button>
          ) : (
            <button className="btn primary" onClick={finish}>
              Got it
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
