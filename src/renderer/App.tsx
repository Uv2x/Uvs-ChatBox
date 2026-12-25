import { useEffect, useState, useCallback, useRef } from 'react';
import type {
  AppSettings,
  ModuleId,
  AudioStatus,
  AfkState,
  InstanceEvent,
  OscTelemetry,
} from '../shared/types';
import type { LiveUpdatePayload } from './global';
import { sendProblem } from './sendResult';
import { whisperCapture } from './whisperCapture';
import { chatboxRoom, countLines, pillWay, styleChatbox } from '../shared/chatboxText';
import {
  LobbyHud,
  OrbCard,
  TelemetryPanel,
  TelemetryCard,
  AudioIndicator,
  StatusStrip,
  usePaused,
} from './widgets';
import {
  useAppearance,
  useUiModes,
  ThemePicker,
  BackgroundPicker,
  CustomCssEditor,
} from './appearance';
import { ControlPanel } from './control';
import { SettingsPanel } from './settings';
import { PersonaPanel } from './personaPanel';
import { AfkPanel } from './afkPanel';
import { SpotifyPanel } from './spotifyPanel';
import { OnboardingTour } from './onboarding';
import { ThemeEditor } from './themeEditor';
import { THEMES, themeById } from './themes';
import logoUrl from './assets/logo.png';
import { EmojiPicker } from './emojiPicker';
import { orderedFeatures as computeOrderedFeatures } from './featureList';
import {
  Check,
  FeatGrid,
  FeatSection,
  FeatureHead,
  Field,
  ModuleControlsContext,
  type ModuleControls,
} from './featureLayout';
import { WeatherPanel, VoiceCommandsPanel, ClipsPanel, WhisperPanel } from './vrcoscPanels';
import { StatusTab } from './statusTab';
import { HealthPanel } from './healthPanel';
import { UpdateBanner } from './updateBanner';
import { NumberField, RequiredText } from './fields';
import { BatteryPanel, VrNotifyPanel, VrOverlayPanel, DiscordPanel } from './vrcoscPanels2';
import { ActivityPanel } from './activityPanel';
import { FriendAlertsPanel, SessionRecapPanel } from './socialPanels';
import { MotionSoundsPanel } from './motionPanel';
import { MicMusicPanel } from './micMusicPanel';
import { PingPanel } from './pingPanel';
import { NetworkPanel } from './networkPanel';
import { WorldPanel } from './worldPanel';
import { ClubNotice, ClubPanel } from './clubPanel';
import { GamesPanel } from './gamesPanel';
import type { SteadyLevel } from '../shared/steadyLook';
import { BubbleText } from './bubbleText';
import { ChatboxMeter } from './chatboxMeter';
import { BubbleLabPanel } from './bubbleLabPanel';
import { MESSAGE_MAX_LEN, pagesFor } from '../shared/pages';
import { useMicMix, useMotionSounds } from './motionSounds';
import { useMicMusic } from './micMusic';
import { NavIcon, FeatureIcon } from './icons';
import {
  ArrowRight,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Mic,
  Pause,
  Play,
  Send as SendIcon,
  Square,
} from 'lucide-react';
import { WhatsNewModal } from './whatsNew';
import { whatsNew, recentChanges, type ChangelogEntry } from '../shared/changelog';

/** Sub-modules inside the Features tab. Adding a new feature later means
 *  one row here + one gated section in the JSX below. The icons match each
 *  feature's section heading so the rail and the content read consistently. */
// FEATURE_MODULES + orderedFeatures now live in ./featureList (imported at
// the top) so App and Settings share one source of truth for the feature list.

// The feature → chatbox-module map and each module's template tokens live in
// ./featureLayout, next to the shared header of every Features page.

/** Curated list of the most-used IANA timezone identifiers, grouped roughly
 *  by region. Covers nearly every VRChat user's home zone without exposing
 *  the full 500+ tz database list — a usability tradeoff. The user can
 *  still type a custom IANA name into the freeform input if their zone
 *  isn't here. */
const COMMON_TIMEZONES: ReadonlyArray<{ group: string; zones: { zone: string; label: string }[] }> =
  [
    {
      group: 'Americas',
      zones: [
        { zone: 'America/Los_Angeles', label: 'US Pacific (LA)' },
        { zone: 'America/Denver', label: 'US Mountain (Denver)' },
        { zone: 'America/Phoenix', label: 'US Arizona (no DST)' },
        { zone: 'America/Chicago', label: 'US Central (Chicago)' },
        { zone: 'America/New_York', label: 'US Eastern (NY)' },
        { zone: 'America/Toronto', label: 'Canada Eastern (Toronto)' },
        { zone: 'America/Vancouver', label: 'Canada Pacific (Vancouver)' },
        { zone: 'America/Mexico_City', label: 'Mexico City' },
        { zone: 'America/Bogota', label: 'Bogotá / Lima' },
        { zone: 'America/Sao_Paulo', label: 'São Paulo (BRT)' },
        { zone: 'America/Argentina/Buenos_Aires', label: 'Buenos Aires' },
        { zone: 'America/Anchorage', label: 'Alaska' },
        { zone: 'Pacific/Honolulu', label: 'Hawaii' },
      ],
    },
    {
      group: 'Europe / Africa',
      zones: [
        { zone: 'Europe/London', label: 'UK (London)' },
        { zone: 'Europe/Dublin', label: 'Ireland (Dublin)' },
        { zone: 'Europe/Lisbon', label: 'Portugal (Lisbon)' },
        { zone: 'Europe/Paris', label: 'France (Paris)' },
        { zone: 'Europe/Berlin', label: 'Germany (Berlin)' },
        { zone: 'Europe/Amsterdam', label: 'Netherlands (Amsterdam)' },
        { zone: 'Europe/Madrid', label: 'Spain (Madrid)' },
        { zone: 'Europe/Rome', label: 'Italy (Rome)' },
        { zone: 'Europe/Warsaw', label: 'Poland (Warsaw)' },
        { zone: 'Europe/Stockholm', label: 'Sweden (Stockholm)' },
        { zone: 'Europe/Helsinki', label: 'Finland (Helsinki)' },
        { zone: 'Europe/Athens', label: 'Greece (Athens)' },
        { zone: 'Europe/Istanbul', label: 'Turkey (Istanbul)' },
        { zone: 'Europe/Moscow', label: 'Russia (Moscow)' },
        { zone: 'Africa/Lagos', label: 'Nigeria (Lagos)' },
        { zone: 'Africa/Johannesburg', label: 'South Africa (JNB)' },
        { zone: 'Africa/Cairo', label: 'Egypt (Cairo)' },
      ],
    },
    {
      group: 'Asia / Middle East',
      zones: [
        { zone: 'Asia/Dubai', label: 'UAE (Dubai)' },
        { zone: 'Asia/Riyadh', label: 'Saudi Arabia (Riyadh)' },
        { zone: 'Asia/Tehran', label: 'Iran (Tehran)' },
        { zone: 'Asia/Jerusalem', label: 'Israel (Jerusalem)' },
        { zone: 'Asia/Karachi', label: 'Pakistan (Karachi)' },
        { zone: 'Asia/Kolkata', label: 'India (IST)' },
        { zone: 'Asia/Bangkok', label: 'Thailand (Bangkok)' },
        { zone: 'Asia/Jakarta', label: 'Indonesia (Jakarta)' },
        { zone: 'Asia/Singapore', label: 'Singapore' },
        { zone: 'Asia/Manila', label: 'Philippines (Manila)' },
        { zone: 'Asia/Hong_Kong', label: 'Hong Kong' },
        { zone: 'Asia/Shanghai', label: 'China (Shanghai)' },
        { zone: 'Asia/Taipei', label: 'Taiwan (Taipei)' },
        { zone: 'Asia/Seoul', label: 'South Korea (Seoul)' },
        { zone: 'Asia/Tokyo', label: 'Japan (Tokyo)' },
      ],
    },
    {
      group: 'Oceania',
      zones: [
        { zone: 'Australia/Perth', label: 'Australia Perth (AWST)' },
        { zone: 'Australia/Adelaide', label: 'Australia Adelaide (ACST)' },
        { zone: 'Australia/Sydney', label: 'Australia Sydney (AEST)' },
        { zone: 'Pacific/Auckland', label: 'New Zealand (Auckland)' },
        { zone: 'Pacific/Fiji', label: 'Fiji' },
      ],
    },
    {
      group: 'Universal',
      zones: [
        { zone: 'UTC', label: 'UTC' },
        { zone: 'GMT', label: 'GMT' },
      ],
    },
  ];

/** True when the OSC target IP is a remote host (a standalone Quest on the
 *  LAN) rather than this PC. Mirrors isRemoteHost() in main. */
/** Auto-translate (when on) before sending. Returns the text to send and
 *  whether translation failed (then the original is sent). */
async function translateForSend(
  text: string,
  settings: AppSettings | null | undefined,
): Promise<{ text: string; failed: boolean }> {
  const tr = settings?.translate;
  if (!tr?.enabled) return { text, failed: false };
  try {
    const r = await window.chatbox.translateText(text, tr.targetLang);
    if (!r.ok || !r.data) return { text, failed: true };
    const translated = r.data.trim();
    // Skip the bilingual append when the translation is the same as (or
    // just casing-different from) the original — otherwise a single letter
    // in English-target mode produces "H\nH", read as "H H" in the chatbox.
    const same = translated.toLowerCase() === text.toLowerCase();
    return {
      text: tr.mode === 'bilingual' && !same ? `${text}\n${translated}` : translated,
      failed: false,
    };
  } catch {
    return { text, failed: true };
  }
}

/** Is this a time zone name the clock can use (e.g. "Asia/Tashkent")? */
function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function isRemoteHostRenderer(ip: string): boolean {
  const h = (ip || '').trim().toLowerCase();
  return !(h === '' || h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '0.0.0.0');
}

/** Pings the OSC target IP to isolate a network problem from an OSC problem.
 *  Reachable → the LAN path is open (so the issue is OSC/firewall in VRChat).
 *  Unreachable → same-Wi-Fi / router-isolation / wrong-IP problem. */
function ReachabilityTest(props: { ip: string }) {
  const [state, setState] = useState<
    | { phase: 'idle' }
    | { phase: 'testing' }
    | { phase: 'done'; reachable: boolean; ms: number | null; error?: string }
  >({ phase: 'idle' });

  const run = async () => {
    setState({ phase: 'testing' });
    const r = await window.chatbox.pingHost(props.ip);
    setState({ phase: 'done', reachable: r.reachable, ms: r.ms, error: r.error });
  };

  const isLocal = !isRemoteHostRenderer(props.ip);

  return (
    <div className="reach-test">
      <button className="btn ghost" onClick={run} disabled={state.phase === 'testing'}>
        {state.phase === 'testing' ? 'Pinging…' : '📡 Test reachability'}
      </button>
      {state.phase === 'done' &&
        (state.error ? (
          <span className="reach-result bad">✗ {state.error}</span>
        ) : state.reachable ? (
          <span className="reach-result ok">
            ✓ Reachable{state.ms != null ? ` (${state.ms} ms)` : ''} — the network path is open.
            {!isLocal &&
              ' If the chatbox still doesn’t update, OSC isn’t enabled in VRChat on the headset.'}
          </span>
        ) : (
          <span className="reach-result bad">
            ✗ Not reachable — the PC can&apos;t see <code>{props.ip}</code>. Same Wi-Fi? Router
            AP/client isolation off? Correct Quest IP?
          </span>
        ))}
    </div>
  );
}

/** Page title text whose last word is wrapped in <em> when there are two or
 *  more words ("Now <em>Playing</em>"). Only Maison styles the <em>. */
function TitleWords(props: { text: string }) {
  const cut = props.text.lastIndexOf(' ');
  if (cut <= 0) return <>{props.text}</>;
  return (
    <>
      {props.text.slice(0, cut + 1)}
      <em>{props.text.slice(cut + 1)}</em>
    </>
  );
}

export function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [manualText, setManualText] = useState('');
  const [liveSince, setLiveSince] = useState<number | null>(null);
  const live = liveSince !== null;
  const msgRef = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState('');
  const [previewLevel, setPreviewLevel] = useState<SteadyLevel>();
  const [pinSince, setPinSince] = useState(0);
  const [status, setStatus] = useState('Ready');
  const [audio, setAudio] = useState<AudioStatus | null>(null);
  const [afk, setAfk] = useState<AfkState | null>(null);
  const [instance, setInstance] = useState<InstanceEvent | null>(null);
  const [telemetry, setTelemetry] = useState<OscTelemetry | null>(null);
  const [tab, setTab] = useState<
    'control' | 'status' | 'features' | 'connection' | 'health' | 'theme' | 'settings'
  >('control');
  /** Which feature module is showing inside the Features tab's sub-nav.
   *  Each module is one of the items in FEATURE_MODULES below. */
  const [featureModule, setFeatureModule] = useState<string>('audio');
  /** Whether the Features sub-nav is expanded in the sidebar. Independent
   *  of `tab` so the user can collapse the list while still viewing a
   *  feature's content on the right. */
  const [featuresOpen, setFeaturesOpen] = useState(false);

  /** Feature list in the user's chosen order (settings.featureOrder). */
  const orderedFeatures = computeOrderedFeatures(settings?.featureOrder);
  const typingTimer = useRef<number | null>(null);
  const flashTimer = useRef<number | null>(null);
  /** Whether the onboarding tour is currently visible. Shown automatically
   *  on first launch (when settings.featureToggles.onboarded is falsy) and
   *  re-openable via a button in Settings. */
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  /** "What's new" window: the entries to show (null = closed), and the app
   *  version they belong to (saved as lastSeenVersion on close). */
  const [whatsNewOpen, setWhatsNewOpen] = useState<readonly ChangelogEntry[] | null>(null);
  const [appVersion, setAppVersion] = useState('');

  /** Dictation UI state: 'idle' | 'starting' | 'listening' | 'error'.
   *  'starting' covers the window between clicking the mic and the recognizer
   *  emitting 'ready' (CompileConstraintsAsync takes ~1s on first run). */
  const [sttState, setSttState] = useState<'idle' | 'starting' | 'listening' | 'error'>('idle');
  const [sttError, setSttError] = useState<string>('');
  /** When true, the error bar offers a one-click "Open Windows Speech
   *  Settings" button (covers the UWP privacy-policy-not-accepted case). */
  const [sttNeedsPrivacy, setSttNeedsPrivacy] = useState(false);
  // Most recent recognized phrase, surfaced in the STT panel so the user
  // can SEE what the mic heard even when they're on a different tab. Set
  // by the onSpeechEvent handler below.
  const [lastDictated, setLastDictated] = useState<string>('');
  /** Last text we sent via the Send button. Persists for 7s so the user can
   *  see what just went out even after the textarea is cleared. */
  const [lastSent, setLastSent] = useState<string>('');
  const lastSentTimer = useRef<number | null>(null);
  const sendingRef = useRef(false);
  // Latest settings for long-lived handlers (the speech listener only
  // re-subscribes when auto-send flips, so its `settings` would go stale).
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    let cancelled = false;
    window.chatbox.getSettings().then((s) => {
      if (cancelled) return;
      setSettings(s);
      // Show the onboarding tour the very first time the app boots — we
      // detect this via the `onboarded` flag in featureToggles. Once the
      // user dismisses it (Got it / Skip / Esc), the flag flips true and
      // we won't pop up again unless they reopen it from Settings.
      if (!s.featureToggles?.onboarded) setOnboardingOpen(true);
      // After an update, show what changed — once per version.
      void window.chatbox.appVersion().then((v) => {
        if (cancelled) return;
        setAppVersion(v);
        const entries = whatsNew(s.lastSeenVersion, v, !s.featureToggles?.onboarded);
        if (entries.length > 0) {
          setWhatsNewOpen(entries);
        } else if (s.lastSeenVersion !== v) {
          // Fresh install (the welcome tour covers it): just remember the version.
          setSettings((cur) => (cur ? { ...cur, lastSeenVersion: v } : cur));
          void window.chatbox.saveSettings({ ...s, lastSeenVersion: v });
        }
      });
    });
    const off = window.chatbox.onLiveUpdate((p: LiveUpdatePayload) => {
      setPreview(p.preview);
      setPreviewLevel(p.previewLevel);
      setPinSince(p.pinSince);
      if (p.audio) setAudio(p.audio);
      if (p.afk) setAfk(p.afk);
      if (p.instance) setInstance(p.instance);
      if (p.telemetry) setTelemetry(p.telemetry);
    });
    // Live also starts and stops by itself (a pinned status, VRChat opening).
    void window.chatbox.liveSince().then((since) => !cancelled && setLiveSince(since));
    const offLive = window.chatbox.onLiveState(setLiveSince);
    // Main changed settings itself (profile switch, import, restore).
    const offSettings = window.chatbox.onSettingsUpdate(setSettings);
    return () => {
      cancelled = true;
      off();
      offLive();
      offSettings();
      if (typingTimer.current !== null) window.clearTimeout(typingTimer.current);
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
      if (lastSentTimer.current !== null) window.clearTimeout(lastSentTimer.current);
    };
  }, []);

  // Stable identity so child components that depend on `flash` (e.g.
  // ControlPanel's effect) don't re-subscribe on every parent render.
  const flash = useCallback((msg: string) => {
    setStatus(msg);
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => {
      setStatus('Ready');
      flashTimer.current = null;
    }, 2500);
  }, []);

  const persist = useCallback(
    async (next: AppSettings) => {
      setSettings(next);
      try {
        await window.chatbox.saveSettings(next);
      } catch {
        flash("⚠ That change couldn't be saved");
      }
    },
    [flash],
  );

  // Movement sounds play app-wide (any tab, or hidden in the tray).
  // The mic mix (Movement Sounds' mic route and Music through my mic share
  // it), then what plays into it.
  useMicMix(settings?.motionSounds, settings?.micMusic?.enabled);
  useMotionSounds(settings?.motionSounds);
  useMicMusic(settings?.micMusic);

  /** Explicit "Save settings" action. Settings already auto-save on every
   *  change, but the button gives an obvious confirmation + a way to force
   *  a write (e.g. after editing a textarea that only commits on blur). */
  const [saving, setSaving] = useState(false);
  const saveNow = useCallback(async () => {
    if (!settings) return;
    setSaving(true);
    try {
      await window.chatbox.saveSettings(settings);
      flash('✓ Settings saved');
    } catch {
      flash("⚠ Settings couldn't be saved");
    } finally {
      setSaving(false);
    }
  }, [settings, flash]);

  // Pause-all flag for the Pause button in the Maison hero.
  const [paused, flipPaused] = usePaused();
  const togglePaused = async () => {
    const next = await flipPaused();
    flash(next ? '⏸ All sending paused' : '▶ Sending resumed');
  };

  // Speech-to-text event subscription. Each recognized phrase is appended to
  // the manual textarea. If the user has enabled the `autoSendDictation`
  // feature toggle, the phrase is sent immediately instead of pooling in the
  // textarea — useful in VR when you can't review the desktop UI.
  // Declared AFTER flash so the closure captures a defined `flash` ref.
  useEffect(() => {
    // UWP SpeechRecognitionResultStatus enum -> human-readable. Lets us
    // surface "your mic didn't catch anything" cases instead of silently
    // dropping non-success phrases.
    const statusMessages: Record<number, string> = {
      1: 'Language not supported',
      2: 'Grammar language mismatch',
      3: 'Grammar compilation failure',
      4: 'Audio quality too low',
      5: 'Cancelled',
      6: 'Unknown error',
      7: 'No speech detected (timed out)',
      8: 'Pause limit exceeded',
      9: 'Network failure',
      10: 'Microphone unavailable',
    };
    let consecutiveTimeouts = 0;

    const off = window.chatbox.onSpeechEvent((e) => {
      switch (e.event) {
        case 'ready':
          setSttState('listening');
          setSttError('');
          setSttNeedsPrivacy(false);
          consecutiveTimeouts = 0;
          break;
        case 'needs-privacy-accept':
          // The "speech privacy policy not accepted" case. Flip the button
          // back to idle and tell the user exactly how to fix it.
          setSttState('error');
          setSttNeedsPrivacy(true);
          setSttError(
            'Windows needs you to accept the speech privacy policy once before dictation works.',
          );
          break;
        case 'phrase': {
          // Always log so we can see what the recognizer returned.
          console.info('[stt] phrase', {
            status: e.status,
            text: e.text,
            confidence: e.confidence,
          });

          if (e.status === 0 && e.text.trim()) {
            consecutiveTimeouts = 0;
            const text = e.text.trim();
            setSttError('');
            setLastDictated(text);

            if (settings?.featureToggles?.autoSendDictation) {
              // Same auto-translate as typed messages.
              void translateForSend(text, settingsRef.current).then(async (out) => {
                // Paused: sending would only pin it, and it would show up
                // in VRChat on resume. Keep it here for the user to send.
                if (await window.chatbox.getPaused()) {
                  setManualText((prev) => (prev ? `${prev} ${text}` : text));
                  flash(`⏸ Paused: "${text}" was added to your message, not sent`);
                  return;
                }
                const problem = sendProblem(await window.chatbox.sendMessage(out.text));
                if (problem) {
                  setManualText((prev) => (prev ? `${prev} ${text}` : text));
                  flash(problem);
                  return;
                }
                flash(
                  out.failed
                    ? `🎙️ sent "${text}" (translation failed)`
                    : `🎙️ sent "${out.text.replace(/\n/g, ' / ')}"`,
                );
              });
            } else {
              setManualText((prev) => (prev ? `${prev} ${text}` : text));
              flash(`🎙️ heard: "${text}" — added to message`);
            }
          } else {
            // Status != 0 means recognition ran but didn't produce text.
            // After two in a row, surface a hint so the user knows the
            // mic isn't getting through even though the button is "live".
            const hint = statusMessages[e.status] ?? `Status ${e.status}`;
            console.warn(`[stt] non-success phrase: ${hint}`);
            if (e.status === 7) {
              consecutiveTimeouts++;
              if (consecutiveTimeouts >= 2) {
                setSttError(
                  "Microphone isn't picking up speech. Check the Windows input device and try again.",
                );
              }
            } else {
              consecutiveTimeouts = 0;
              setSttError(hint);
            }
          }
          break;
        }
        case 'error':
          console.warn('[stt] error:', e.message);
          setSttError(e.message);
          break;
        case 'fatal':
          setSttState('error');
          setSttError(e.message);
          break;
        case 'stopped':
          // Stopped by an error: that stays on show.
          setSttState((now) => (now === 'error' ? now : 'idle'));
          break;
      }
    });
    return off;
    // Dependencies: re-subscribe when the autoSendDictation toggle flips so
    // the latest value is captured. `flash` is stable via useCallback([]).
  }, [settings?.featureToggles?.autoSendDictation, flash]);

  // The microphone for Whisper is opened by this window: say so when it fails.
  useEffect(
    () =>
      whisperCapture.subscribe(() => {
        const problem = whisperCapture.lastError();
        if (!problem) return;
        setSttState('error');
        setSttError(problem);
      }),
    [],
  );

  const toggleDictation = useCallback(async () => {
    if (sttState === 'idle' || sttState === 'error') {
      setSttState('starting');
      setSttError('');
      await window.chatbox.startSpeechToText();
    } else {
      await window.chatbox.stopSpeechToText();
      setSttState('idle');
    }
  }, [sttState]);

  // Apply theme + background whenever appearance changes (hook must be
  // unconditional; falls back to defaults until settings load).
  useAppearance(
    settings?.appearance ?? {
      theme: 'noir',
      backgroundData: '',
      backgroundOpacity: 0.35,
      backgroundBlur: 3,
    },
  );
  useUiModes(
    settings?.ui ?? {
      launchMode: 'desktop',
      compact: false,
      oled: false,
      acrylic: false,
      minimalUi: false,
      closeToTray: true,
    },
  );

  // Prism: the feature list is a glass flyout beside the nav pill, so it
  // closes on Escape or a click anywhere else (other themes keep it docked).
  const prismTheme = settings?.appearance.theme === 'prism';
  useEffect(() => {
    if (!prismTheme || !featuresOpen) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest?.('.sb-sub, .sb-feat-toggle')) setFeaturesOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFeaturesOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [prismTheme, featuresOpen]);

  if (!settings) return <div className="boot">Initializing OSC core…</div>;

  const updateOsc = (patch: Partial<AppSettings['osc']>) =>
    persist({ ...settings, osc: { ...settings.osc, ...patch } });

  const updateAppearance = (patch: Partial<AppSettings['appearance']>) =>
    persist({ ...settings, appearance: { ...settings.appearance, ...patch } });

  const toggleModule = (id: ModuleId) =>
    persist({
      ...settings,
      modules: settings.modules.map((m) => (m.id === id ? { ...m, enabled: !m.enabled } : m)),
    });

  const updateTemplate = (id: ModuleId, template: string) =>
    persist({
      ...settings,
      modules: settings.modules.map((m) => (m.id === id ? { ...m, template } : m)),
    });

  const moveModule = (id: ModuleId, dir: -1 | 1) => {
    const sorted = [...settings.modules].sort((a, b) => a.order - b.order);
    const from = sorted.findIndex((m) => m.id === id);
    // Past the next line that is on: past one that is off nothing would change.
    let to = from + dir;
    while (sorted[to] && !sorted[to]?.enabled) to += dir;
    const [line] = sorted[to] ? sorted.splice(from, 1) : [];
    if (!line) {
      flash(dir < 0 ? 'It’s already the first line' : 'It’s already the last line');
      return;
    }
    sorted.splice(to, 0, line);
    persist({ ...settings, modules: sorted.map((m, order) => ({ ...m, order })) });
  };

  const sendManual = async () => {
    const text = manualText.trim();
    // A second Enter / click while the first send is still translating
    // used to send the message twice.
    if (!text || sendingRef.current) return;
    sendingRef.current = true;
    try {
      const out = await translateForSend(text, settings);
      const problem = sendProblem(await window.chatbox.sendMessage(out.text));
      if (problem) {
        flash(problem); // the text stays in the box, to try again
        return;
      }
      flash(
        out.failed
          ? 'Translation failed — sent the original'
          : settings.osc.sendImmediately
            ? 'Message sent'
            : "Opened in VRChat's keyboard",
      );
    } catch {
      flash("Couldn't send it. Try again");
      return;
    } finally {
      sendingRef.current = false;
    }
    // Move the sent text into the "Just sent" panel so the user can see
    // what just went out, even after the textarea is cleared for the next
    // message. Auto-clears after 7s.
    setLastSent(text);
    // Only what was sent: dictation may have added words meanwhile.
    setManualText((now) =>
      now.startsWith(manualText) ? now.slice(manualText.length).trim() : now,
    );
    if (lastSentTimer.current !== null) window.clearTimeout(lastSentTimer.current);
    lastSentTimer.current = window.setTimeout(() => {
      setLastSent('');
      lastSentTimer.current = null;
    }, 7000);
  };

  /** "Clear" should mean both: blank the in-game chatbox AND wipe the local
   *  textarea so the user can start fresh. Previously only the game
   *  chatbox was cleared, which made the button look broken in the UI. */
  const clearAll = () => {
    setManualText('');
    void window.chatbox.clearChatbox();
    flash('Cleared');
  };

  const onManualChange = (val: string) => {
    setManualText(val);
    window.chatbox.setTyping(true);
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => window.chatbox.setTyping(false), 1200);
  };

  /** Persist the current composer text to settings.savedMessages so it
   *  survives a restart. De-duplicates by text and caps the list at 50. */
  const saveManualMessage = () => {
    if (!settings) return;
    const text = manualText.trim();
    if (!text) {
      flash('Nothing to save — type a message first');
      return;
    }
    const existing = settings.savedMessages ?? [];
    if (existing.some((m) => m.text === text)) {
      flash('Already saved');
      return;
    }
    const next = [{ id: 'sm_' + Math.random().toString(36).slice(2, 8), text }, ...existing].slice(
      0,
      50,
    );
    void persist({ ...settings, savedMessages: next });
    flash('💾 Saved message');
  };

  const toggleLive = async () => {
    if (live) {
      await window.chatbox.stopLive();
      flash('Live updates stopped');
    } else {
      await window.chatbox.startLive();
      flash('Live updates running');
    }
  };

  /** Put an emoji where the cursor is, and leave the cursor after it. */
  const insertAtCursor = (s: string) => {
    const el = msgRef.current;
    const from = el?.selectionStart ?? manualText.length;
    const to = el?.selectionEnd ?? from;
    onManualChange(manualText.slice(0, from) + s + manualText.slice(to));
    requestAnimationFrame(() => el?.setSelectionRange(from + s.length, from + s.length));
  };

  // What VRChat counts: UTF-16 units (an emoji uses 2) of the text as it goes
  // out. Bold letters are 2 each, so the limit comes sooner with effects on.
  const charCount = styleChatbox(manualText, {
    font: settings.chatboxFont,
    markdown: settings.chatboxMarkdown,
  }).length;
  const room = chatboxRoom(pillWay(settings.pill));
  const tooLong = charCount > room.units || countLines(manualText) > room.lines;
  // VRChat's own keyboard takes one message, so there it can't be split.
  const sendWarning = !tooLong || settings.osc.sendImmediately ? '' : '⚠ the end will be cut off';
  // Also a shorter one that would lose its look in one piece.
  const sendPages =
    settings.osc.sendImmediately && manualText.trim() ? pagesFor(manualText.trim(), settings) : [];
  const pagesNote = sendPages.length > 1 ? `Goes out as ${sendPages.length} pages` : '';

  // Maison has its own Control layout (watch-dial hero, cards, right column).
  const maison = settings.appearance.theme === 'maison';
  // Prism has its own Control layout too; its other pages reuse Maison's
  // card layouts (prism.css restyles them), so `lux` covers both.
  const prism = prismTheme;
  const lux = maison || prism;
  const minimal = !!settings.ui?.minimalUi;

  // Live can be on while nothing goes out.
  const held = paused ? 'Paused' : settings.externalChatbox ? 'Another app has the chatbox' : '';
  const sendTag = !live
    ? 'Preview · not sending'
    : held
      ? `${held} · not sending`
      : 'Live · sending';

  // The dictation button (Windows speech recognition); every Control layout uses it.
  const micButton = (
    <button
      className={`btn mic ${sttState === 'listening' ? 'on' : ''} ${sttState === 'starting' ? 'pending' : ''} ${sttState === 'error' ? 'err' : ''}`}
      onClick={toggleDictation}
      title={
        sttState === 'listening'
          ? 'Stop dictation'
          : sttState === 'starting'
            ? 'Starting microphone…'
            : sttState === 'error'
              ? `STT error: ${sttError}`
              : 'Start dictation'
      }
    >
      {sttState === 'listening' ? (
        '● REC'
      ) : sttState === 'starting' ? (
        '…'
      ) : (
        <Mic size={16} strokeWidth={1.5} aria-label="Dictate" />
      )}
    </button>
  );

  /** Render the chatbox-module bar at the top of a feature panel. Combines
   *  the on/off switch, reorder arrows, and template editor that used to
   *  live on the dedicated Modules tab. Returns null for features that
   *  don't correspond to a chatbox module (Persona, etc.). */
  // Lets each Features page header switch, reorder and edit its chatbox line.
  const moduleControls: ModuleControls = {
    modules: settings.modules,
    toggle: toggleModule,
    move: moveModule,
    setTemplate: updateTemplate,
  };

  return (
    <div className="app shell">
      {prism && (
        <div className="pz-aurora" aria-hidden="true">
          <span className="pz-blob b1" />
          <span className="pz-blob b2" />
          <span className="pz-blob b3" />
        </div>
      )}
      {/* Persistent left sidebar: brand on top, nav in the middle, utility
          actions pinned to the bottom. Pure re-organization of the former
          top-tab row — every tab is still here, nothing removed. */}
      <aside className="sidebar">
        <div className="sb-brand">
          <img className="logo-img" src={logoUrl} alt="Uv's Chat Box" />
          <div>
            <h1>Uv's Chat Box</h1>
            <p className="sub">VRChat OSC</p>
          </div>
        </div>
        <nav className="sb-nav">
          <button
            className={`sb-item ${tab === 'control' ? 'on' : ''}`}
            title="Control"
            onClick={() => setTab('control')}
          >
            <span className="sb-icon">
              <NavIcon id="control" />
            </span>
            <span className="sb-label">Control</span>
          </button>
          <button
            className={`sb-item ${tab === 'status' ? 'on' : ''}`}
            title="Status"
            onClick={() => setTab('status')}
          >
            <span className="sb-icon">
              <NavIcon id="status" />
            </span>
            <span className="sb-label">Status</span>
          </button>
          {!settings.simpleMode && (
            <>
              <button
                className={`sb-item sb-feat-toggle ${tab === 'features' ? 'on' : ''}`}
                onClick={() => setFeaturesOpen((o) => !o)}
                aria-expanded={featuresOpen}
                title="Features: show or hide the list"
              >
                <span className="sb-icon">
                  <NavIcon id="features" />
                </span>
                <span className="sb-label">Features</span>
                <span className="sb-caret">
                  {featuresOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </span>
              </button>
              {/* Feature sub-nav: slides open under the Features item.
                  Picking one shows its panel on the right; the parent
                  button toggles this list open/closed. */}
              {featuresOpen && (
                <div className="sb-sub">
                  {orderedFeatures.map((m) => (
                    <button
                      key={m.id}
                      className={`sb-sub-item ${tab === 'features' && featureModule === m.id ? 'on' : ''}`}
                      title={m.label}
                      onClick={() => {
                        setFeatureModule(m.id);
                        setTab('features');
                        if (prism) setFeaturesOpen(false);
                      }}
                    >
                      <span className="sb-icon">
                        <FeatureIcon id={m.id} fallback={m.icon} />
                      </span>
                      <span className="sb-label">{m.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          <button
            className={`sb-item ${tab === 'connection' ? 'on' : ''}`}
            title="Connection"
            onClick={() => setTab('connection')}
          >
            <span className="sb-icon">
              <NavIcon id="connection" />
            </span>
            <span className="sb-label">Connection</span>
          </button>
          <button
            className={`sb-item ${tab === 'health' ? 'on' : ''}`}
            title="System Check"
            onClick={() => setTab('health')}
          >
            <span className="sb-icon">
              <NavIcon id="health" />
            </span>
            <span className="sb-label">System Check</span>
          </button>
          {!settings.simpleMode && (
            <button
              className={`sb-item ${tab === 'theme' ? 'on' : ''}`}
              title="Theme"
              onClick={() => setTab('theme')}
            >
              <span className="sb-icon">
                <NavIcon id="theme" />
              </span>
              <span className="sb-label">Theme</span>
            </button>
          )}
        </nav>
        <div className="sb-bottom">
          <button
            className={`sb-item ${tab === 'settings' ? 'on' : ''}`}
            title="Settings"
            onClick={() => setTab('settings')}
          >
            <span className="sb-icon">
              <NavIcon id="settings" />
            </span>
            <span className="sb-label">Settings</span>
          </button>
          <button
            className="sb-item"
            onClick={saveNow}
            disabled={saving}
            title="Save all settings now"
          >
            <span className="sb-icon">
              <NavIcon id="save" />
            </span>
            <span className="sb-label">{saving ? 'Saving…' : 'Save'}</span>
          </button>
        </div>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <h2 className="page-title">
            {tab === 'control' ? (
              'Control'
            ) : tab === 'status' ? (
              'Status'
            ) : tab === 'features' ? (
              <>
                <span className="crumb">Features /</span>
                <TitleWords
                  text={orderedFeatures.find((m) => m.id === featureModule)?.label ?? 'Features'}
                />
              </>
            ) : tab === 'connection' ? (
              'Connection'
            ) : tab === 'health' ? (
              'System Check'
            ) : tab === 'theme' ? (
              'Theme'
            ) : tab === 'settings' ? (
              'Settings'
            ) : (
              ''
            )}
            {prism && (
              <span className="pz-sub">· {tab === 'features' ? 'a feature' : "Uv's Chat Box"}</span>
            )}
          </h2>
          <div className="top-right">
            {settings.externalChatbox && (
              <div
                className="ext-badge"
                title="External chatbox mode is ON — this app is NOT sending /chatbox/input. Magic Chatbox or another OSC tool owns the chatbox."
              >
                🔇 EXT CHATBOX
              </div>
            )}
            <AudioIndicator a={audio} />
            <div className={`live-badge ${live && !paused ? 'on' : ''}`}>
              <span className="dot" />
              {live ? (paused ? 'PAUSED' : 'LIVE') : 'NOT LIVE'}
            </div>
          </div>
        </header>

        <UpdateBanner />

        {/* Connection banner + AFK/instance strip: Control tab only — the
            status bar at the bottom already shows the address everywhere. */}
        {tab === 'control' && !prism && (
          <>
            <LobbyHud
              since={liveSince}
              ip={settings.osc.ip}
              port={settings.osc.port}
              lux={
                maison
                  ? {
                      listenPort: settings.osc.listenPort,
                      onToggle: toggleLive,
                      paused,
                      onTogglePause: () => void togglePaused(),
                    }
                  : undefined
              }
            />
            {/* Maison shows availability in the right-hand card instead. */}
            {!maison && <StatusStrip afk={afk} instance={instance} />}
          </>
        )}

        <main className={`grid ${tab === 'control' ? '' : 'single'}`}>
          {/* LEFT: manual + preview + telemetry — ONLY on the Control tab. */}
          {tab === 'control' &&
            (maison ? (
              // Maison: two cards; Start and the telemetry move to the hero
              // and the right column (minimal mode hides the hero, so the
              // Start button stays here then).
              <section className="panel ctl-stack">
                <div className="ctl-card">
                  <div className="ctl-card-head">
                    <h2 className="panel-title">Manual message</h2>
                    <span className={`counter ${sendWarning ? 'over' : ''}`}>
                      {charCount} / {room.units}
                    </span>
                  </div>
                  <textarea
                    ref={msgRef}
                    className="msg-input"
                    value={manualText}
                    maxLength={MESSAGE_MAX_LEN}
                    placeholder="Type a message to send to your VRChat chatbox…"
                    onChange={(e) => onManualChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        sendManual();
                      }
                    }}
                  />
                  <div className="row between">
                    {!maison && (
                      <span className={`counter ${sendWarning ? 'over' : ''}`}>
                        {charCount}/{room.units}
                      </span>
                    )}
                    <div className="btn-row">
                      <EmojiPicker onPick={insertAtCursor} />
                      {micButton}
                      {maison && <span className="ctl-spacer" />}
                      <button
                        className="btn ghost"
                        onClick={saveManualMessage}
                        title="Save this message for reuse (persists across restarts)"
                      >
                        <Bookmark size={15} strokeWidth={1.5} aria-hidden />
                        Save
                      </button>
                      <button className="btn ghost" onClick={clearAll}>
                        Clear
                      </button>
                      <button className="btn primary" onClick={sendManual}>
                        <SendIcon size={15} strokeWidth={1.5} aria-hidden />
                        Send
                      </button>
                    </div>
                  </div>
                  {sttError && (
                    <p
                      className="small"
                      style={{
                        color: sttState === 'error' ? 'var(--danger)' : 'var(--warn)',
                        marginTop: 4,
                      }}
                    >
                      🎙️ {sttError}
                      {sttNeedsPrivacy && (
                        <>
                          {' '}
                          <button
                            className="btn ghost tiny"
                            style={{ marginLeft: 6 }}
                            onClick={() => void window.chatbox.openWindowsSetting('privacy-speech')}
                          >
                            Open Windows Speech Settings
                          </button>
                        </>
                      )}
                    </p>
                  )}

                  {/* "Just sent" panel — persists ~7s after a Send so the user can
                  confirm what went out, then clears itself. Distinct from the
                  live chatbox preview below (which only updates while live mode
                  is broadcasting). */}
                  {lastSent && (
                    <div className="just-sent">
                      <span className="js-label">✓ JUST SENT</span>
                      <span className="js-text">{lastSent}</span>
                    </div>
                  )}

                  {/* Live preview of exactly what will be sent (spec §11) */}
                  {manualText.trim() && (
                    <div className="send-preview">
                      <span className="sp-label">WILL SEND →</span>
                      <span className="sp-text">{manualText}</span>
                      {pagesNote && <span className="sp-pages">{pagesNote}</span>}
                      {sendWarning && <span className="sp-warn">{sendWarning}</span>}
                    </div>
                  )}
                </div>
                <div className="ctl-card">
                  <div className="ctl-card-head">
                    <h2 className="panel-title">Chatbox preview</h2>
                    <span className="ctl-tag">{sendTag}</span>
                  </div>
                  <div className="preview">
                    {maison && (
                      <svg className="preview-avatar" viewBox="0 0 150 70" aria-hidden="true">
                        <circle cx="75" cy="24" r="18" />
                        <path d="M18 70 C 22 50, 46 44, 75 44 C 104 44, 128 50, 132 70 Z" />
                      </svg>
                    )}
                    {preview ? (
                      <div className="preview-bubble">
                        <BubbleText text={preview} settings={settings} level={previewLevel} />
                      </div>
                    ) : (
                      <span className="muted">
                        Enable modules and start live updates to see output.
                      </span>
                    )}
                  </div>
                  <ChatboxMeter text={preview} settings={settings} level={previewLevel} />
                </div>
                {minimal && (
                  <button className={`btn wide ${live ? 'danger' : 'accent'}`} onClick={toggleLive}>
                    {live ? <Square size={14} aria-hidden /> : <Play size={14} aria-hidden />}
                    {live ? 'Stop Live Updates' : 'Start Live Updates'}
                  </button>
                )}
                {minimal && (
                  <button
                    className={`btn wide ctl-pause ${paused ? 'on' : ''}`}
                    onClick={() => void togglePaused()}
                    aria-pressed={paused}
                  >
                    {paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
                    {paused ? 'Resume sending' : 'Pause all sending'}
                  </button>
                )}
              </section>
            ) : prism ? (
              // Prism: a little VRChat stage (the chatbox over an avatar),
              // the composer capsule under it, Save / Clear below. Start,
              // telemetry and availability are in the right column.
              <section className="panel ctl-stack pz-ctl">
                <div className={`pz-stage ${live ? 'live' : ''}`}>
                  <div className="pz-floor" aria-hidden="true" />
                  <span className={`pz-stage-tag ${lastSent ? 'sent' : ''}`}>
                    {lastSent ? '✓ Just sent' : live ? sendTag : 'Preview'}
                  </span>
                  <svg className="pz-avatar" viewBox="0 0 190 150" aria-hidden="true">
                    <defs>
                      <linearGradient id="pz-av" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0" stopColor="#fff" stopOpacity=".26" />
                        <stop offset="1" stopColor="#fff" stopOpacity=".03" />
                      </linearGradient>
                      <linearGradient id="pz-rim" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0" stopColor="#fff" stopOpacity=".55" />
                        <stop offset="1" stopColor="#fff" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    <ellipse cx="95" cy="44" rx="30" ry="34" />
                    <path d="M14 150 C 18 104, 54 92, 95 92 C 136 92, 172 104, 176 150 Z" />
                  </svg>
                  <div className="pz-bubble-zone">
                    {manualText.trim() ? (
                      <>
                        <span className="pz-typing" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                        <div
                          className="pz-bubble ghosted"
                          title="What Send will put in the chatbox"
                        >
                          {settings.osc.sendImmediately ? (
                            <BubbleText text={sendPages[0] ?? manualText} settings={settings} />
                          ) : (
                            manualText
                          )}
                        </div>
                      </>
                    ) : !live && lastSent ? (
                      <div className="pz-bubble pop" key={lastSent}>
                        {lastSent}
                      </div>
                    ) : preview ? (
                      <div className="pz-float">
                        <div className="pz-bubble">
                          <BubbleText text={preview} settings={settings} level={previewLevel} />
                        </div>
                      </div>
                    ) : (
                      <p className="pz-stage-empty">
                        Turn on some features and start live updates to see your chatbox here.
                      </p>
                    )}
                  </div>
                </div>
                <div className="pz-compose">
                  <textarea
                    ref={msgRef}
                    className="pz-compose-input"
                    rows={1}
                    aria-label="Manual message"
                    value={manualText}
                    maxLength={MESSAGE_MAX_LEN}
                    placeholder="Say something above your head…"
                    onChange={(e) => onManualChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        sendManual();
                      }
                    }}
                  />
                  <span className={`pz-count ${sendWarning ? 'over' : ''}`}>
                    {charCount}/{room.units}
                  </span>
                  <EmojiPicker onPick={insertAtCursor} />
                  {micButton}
                  <button
                    className="btn primary pz-send"
                    onClick={sendManual}
                    aria-label="Send"
                    title="Send (Enter)"
                  >
                    <ArrowRight size={18} strokeWidth={1.75} aria-hidden />
                  </button>
                </div>
                {manualText.trim() ? (
                  (pagesNote || sendWarning) && (
                    <p className={`pz-pages ${sendWarning ? 'over' : ''}`}>
                      {sendWarning || pagesNote}
                    </p>
                  )
                ) : (
                  <ChatboxMeter text={preview} settings={settings} level={previewLevel} />
                )}
                {sttError && (
                  <p className={`pz-stt ${sttState === 'error' ? 'err' : ''}`}>
                    🎙️ {sttError}
                    {sttNeedsPrivacy && (
                      <button
                        className="btn ghost tiny"
                        onClick={() => void window.chatbox.openWindowsSetting('privacy-speech')}
                      >
                        Open Windows Speech Settings
                      </button>
                    )}
                  </p>
                )}
                <div className="pz-actions">
                  <button
                    className="btn ghost"
                    onClick={saveManualMessage}
                    title="Save this message for reuse (persists across restarts)"
                  >
                    <Bookmark size={15} strokeWidth={1.5} aria-hidden />
                    Save
                  </button>
                  <button className="btn ghost" onClick={clearAll}>
                    Clear
                  </button>
                </div>
              </section>
            ) : (
              <section className="panel">
                <h2 className="panel-title">Manual Message</h2>
                <textarea
                  ref={msgRef}
                  className="msg-input"
                  value={manualText}
                  maxLength={MESSAGE_MAX_LEN}
                  placeholder="Type a message to send to your VRChat chatbox…"
                  onChange={(e) => onManualChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendManual();
                    }
                  }}
                />
                <div className="row between">
                  {!maison && (
                    <span className={`counter ${sendWarning ? 'over' : ''}`}>
                      {charCount}/{room.units}
                    </span>
                  )}
                  <div className="btn-row">
                    <EmojiPicker onPick={insertAtCursor} />
                    {micButton}
                    {maison && <span className="ctl-spacer" />}
                    <button
                      className="btn ghost"
                      onClick={saveManualMessage}
                      title="Save this message for reuse (persists across restarts)"
                    >
                      <Bookmark size={15} strokeWidth={1.5} aria-hidden />
                      Save
                    </button>
                    <button className="btn ghost" onClick={clearAll}>
                      Clear
                    </button>
                    <button className="btn primary" onClick={sendManual}>
                      <SendIcon size={15} strokeWidth={1.5} aria-hidden />
                      Send
                    </button>
                  </div>
                </div>
                {sttError && (
                  <p
                    className="small"
                    style={{
                      color: sttState === 'error' ? 'var(--danger)' : 'var(--warn)',
                      marginTop: 4,
                    }}
                  >
                    🎙️ {sttError}
                    {sttNeedsPrivacy && (
                      <>
                        {' '}
                        <button
                          className="btn ghost tiny"
                          style={{ marginLeft: 6 }}
                          onClick={() => void window.chatbox.openWindowsSetting('privacy-speech')}
                        >
                          Open Windows Speech Settings
                        </button>
                      </>
                    )}
                  </p>
                )}

                {/* "Just sent" panel — persists ~7s after a Send so the user can
                confirm what went out, then clears itself. Distinct from the
                live chatbox preview below (which only updates while live mode
                is broadcasting). */}
                {lastSent && (
                  <div className="just-sent">
                    <span className="js-label">✓ JUST SENT</span>
                    <span className="js-text">{lastSent}</span>
                  </div>
                )}

                {/* Live preview of exactly what will be sent (spec §11) */}
                {manualText.trim() && (
                  <div className="send-preview">
                    <span className="sp-label">WILL SEND →</span>
                    <span className="sp-text">{manualText}</span>
                    {pagesNote && <span className="sp-pages">{pagesNote}</span>}
                    {sendWarning && <span className="sp-warn">{sendWarning}</span>}
                  </div>
                )}

                {/* Saved Messages moved to the Status tab. The ★ Save button above
                still adds to them; they're viewed + sent from there. */}

                <h2 className="panel-title mt">Chatbox Preview</h2>
                <div className="preview">
                  {maison && (
                    <svg className="preview-avatar" viewBox="0 0 150 70" aria-hidden="true">
                      <circle cx="75" cy="24" r="18" />
                      <path d="M18 70 C 22 50, 46 44, 75 44 C 104 44, 128 50, 132 70 Z" />
                    </svg>
                  )}
                  {preview ? (
                    <div className="preview-bubble">
                      <BubbleText text={preview} settings={settings} level={previewLevel} />
                    </div>
                  ) : (
                    <span className="muted">
                      Enable modules and start live updates to see output.
                    </span>
                  )}
                </div>
                <ChatboxMeter text={preview} settings={settings} level={previewLevel} />

                <button className={`btn wide ${live ? 'danger' : 'accent'}`} onClick={toggleLive}>
                  {live ? <Square size={14} aria-hidden /> : <Play size={14} aria-hidden />}
                  {live ? 'Stop Live Updates' : 'Start Live Updates'}
                </button>

                <div className="mt">
                  <TelemetryPanel t={telemetry} />
                </div>
              </section>
            ))}

          {/* RIGHT: tabbed config */}
          <section
            className={`panel${tab === 'control' && lux ? ' ctl-stack' : ''}${tab === 'control' && prism ? ' pz-side' : ''}`}
          >
            {/* Tab buttons moved to the left sidebar (sb-nav). */}
            {tab === 'control' && prism && (
              <OrbCard
                since={liveSince}
                ip={settings.osc.ip}
                port={settings.osc.port}
                onToggle={toggleLive}
              />
            )}
            {tab === 'control' && lux && <TelemetryCard t={telemetry} bars={prism} />}
            {tab === 'control' && (
              <ControlPanel
                settings={settings}
                onPersist={persist}
                flash={flash}
                onUseText={(text) =>
                  onManualChange(manualText.trim() ? `${manualText.trimEnd()} ${text}` : text)
                }
                lux={
                  lux
                    ? { afk, instance, onOpenStatus: () => setTab('status'), pause: prism }
                    : undefined
                }
              />
            )}

            {tab === 'status' && (
              <StatusTab
                settings={settings}
                onPersist={persist}
                flash={flash}
                lux={lux ? { live, preview, pinSince } : undefined}
              />
            )}

            {tab === 'features' && (
              <ModuleControlsContext.Provider value={moduleControls}>
                <div className="features-shell">
                  {/* Feature sub-nav lives in the sidebar now; the chosen
                  feature's panel renders here on the right. */}
                  <div className="feat-content">
                    {/* Mute/Deaf */}
                    {featureModule === 'audio' && (
                      <div className="feat">
                        <FeatureHead
                          id="audio"
                          title="Mute / Deaf Alert"
                          desc="Shows in the chatbox when you're muted or deafened in VRChat (MuteSelf and Earmuffs on the listen port)."
                        />
                        <FeatGrid>
                          <FeatSection title="Announcements">
                            <Check
                              checked={settings.audioStatus.notify}
                              onChange={(notify) =>
                                persist({
                                  ...settings,
                                  audioStatus: { ...settings.audioStatus, notify },
                                })
                              }
                              label="Announce when you unmute"
                            />
                          </FeatSection>
                          <FeatSection title="Labels">
                            <div className="fld-row">
                              <Field label="Muted" className="grow">
                                <input
                                  value={settings.audioStatus.mutedLabel}
                                  onChange={(e) =>
                                    persist({
                                      ...settings,
                                      audioStatus: {
                                        ...settings.audioStatus,
                                        mutedLabel: e.target.value,
                                      },
                                    })
                                  }
                                />
                              </Field>
                              <Field label="Deafened" className="grow">
                                <input
                                  value={settings.audioStatus.deafLabel}
                                  onChange={(e) =>
                                    persist({
                                      ...settings,
                                      audioStatus: {
                                        ...settings.audioStatus,
                                        deafLabel: e.target.value,
                                      },
                                    })
                                  }
                                />
                              </Field>
                              <Field label="Unmuted" className="grow">
                                <input
                                  value={settings.audioStatus.unmutedLabel}
                                  onChange={(e) =>
                                    persist({
                                      ...settings,
                                      audioStatus: {
                                        ...settings.audioStatus,
                                        unmutedLabel: e.target.value,
                                      },
                                    })
                                  }
                                />
                              </Field>
                            </div>
                          </FeatSection>
                        </FeatGrid>
                      </div>
                    )}

                    {/* AFK */}
                    {/* Spotify (and any other Windows Media Session source).
                  The module header at the top controls the chatbox "now
                  playing" line. The lyrics toggle below adds the synced
                  lyric line, so it's all music-related controls in one
                  place. */}
                    {featureModule === 'media' && (
                      <>
                        <ClubNotice settings={settings} />
                        <SpotifyPanel
                          settings={settings}
                          onPersist={persist}
                          lux={maison ? 'maison' : prism ? 'prism' : undefined}
                        />
                      </>
                    )}

                    {/* Clock — single 24h toggle lives in the Connection tab; here
                  we expose the module enable + template. */}
                    {featureModule === 'clock' && (
                      <div className="feat">
                        <FeatureHead
                          id="clock"
                          title="Clock"
                          desc="Shows your local time in the chatbox."
                        />
                        <FeatGrid>
                          <FeatSection title="Format">
                            <Check
                              checked={settings.clock24h}
                              onChange={(clock24h) => persist({ ...settings, clock24h })}
                              label="24-hour clock"
                              hint="e.g. 23:15 instead of 11:15 PM."
                            />
                          </FeatSection>
                        </FeatGrid>
                      </div>
                    )}

                    {/* Session Timer — time since VRChat.exe launched. */}
                    {featureModule === 'session' && (
                      <div className="feat">
                        <FeatureHead
                          id="session"
                          title="Session Timer"
                          desc={
                            <>
                              Shows how long you&apos;ve been in VR — e.g.{' '}
                              <code>⏱️ in VR 2h 14m</code> — counted from when VRChat launched on
                              this PC. Hidden while VRChat isn&apos;t running (a standalone Quest
                              can&apos;t be detected).
                            </>
                          }
                        />
                      </div>
                    )}

                    {/* Custom Text — module + pinned text field. */}
                    {featureModule === 'custom' && (
                      <div className="feat">
                        <FeatureHead
                          id="custom"
                          title="Custom Text"
                          desc="A free-form line you can keep in the chatbox."
                        />
                        <FeatGrid>
                          <FeatSection title="Text">
                            <Field label="Fills the {custom} token">
                              <input
                                placeholder="Your custom text"
                                maxLength={4096}
                                value={settings.customText}
                                onChange={(e) =>
                                  persist({ ...settings, customText: e.target.value })
                                }
                              />
                            </Field>
                          </FeatSection>
                        </FeatGrid>
                      </div>
                    )}

                    {featureModule === 'afk' && (
                      <AfkPanel settings={settings} onPersist={persist} />
                    )}

                    {/* Timezones */}
                    {featureModule === 'timezones' && (
                      <div className="feat">
                        <FeatureHead
                          id="timezones"
                          title="Timezones"
                          desc="Shows the time in other regions — one at a time — so friends abroad know what time it is for you."
                        />
                        <FeatGrid>
                          <FeatSection title="Zones" wide>
                            {settings.timezones.map((z, i) => {
                              // Pre-built option for the popular-zone dropdown. When the
                              // saved zone matches one of the curated options, the
                              // <select> shows that group→region; otherwise we fall
                              // through to "Custom…" and the freeform input below is
                              // shown so power users can paste any IANA name (e.g.
                              // "America/Indiana/Indianapolis") that isn't in the list.
                              const knownZones = COMMON_TIMEZONES.flatMap((g) =>
                                g.zones.map((zz) => zz.zone),
                              );
                              const isKnown = knownZones.includes(z.zone);
                              return (
                                <div className="trip" key={i}>
                                  <input
                                    className="mini-input"
                                    placeholder="Label (e.g. EU)"
                                    value={z.label}
                                    onChange={(e) => {
                                      const tz = [...settings.timezones];
                                      const cur = tz[i];
                                      if (!cur) return;
                                      tz[i] = { ...cur, label: e.target.value };
                                      persist({ ...settings, timezones: tz });
                                    }}
                                  />
                                  <select
                                    className="mini-input mono"
                                    value={isKnown ? z.zone : '__custom'}
                                    onChange={(e) => {
                                      const tz = [...settings.timezones];
                                      const cur = tz[i];
                                      if (!cur) return;
                                      const newZone = e.target.value;
                                      if (newZone === '__custom') {
                                        // Clear the zone so the freeform input below
                                        // shows (a known zone kept the picker stuck).
                                        tz[i] = { ...cur, zone: '' };
                                      } else {
                                        // Auto-fill the label from the picked option if
                                        // the user hasn't already customized it.
                                        const opt = COMMON_TIMEZONES.flatMap((g) => g.zones).find(
                                          (zz) => zz.zone === newZone,
                                        );
                                        const label =
                                          !cur.label || cur.label === cur.zone
                                            ? (opt?.label ?? newZone)
                                            : cur.label;
                                        tz[i] = { ...cur, zone: newZone, label };
                                      }
                                      persist({ ...settings, timezones: tz });
                                    }}
                                    style={{ minWidth: 200 }}
                                  >
                                    {COMMON_TIMEZONES.map((group) => (
                                      <optgroup key={group.group} label={group.group}>
                                        {group.zones.map((zz) => (
                                          <option key={zz.zone} value={zz.zone}>
                                            {zz.label}
                                          </option>
                                        ))}
                                      </optgroup>
                                    ))}
                                    <option value="__custom">— Custom IANA name —</option>
                                  </select>
                                  {!isKnown && (
                                    <input
                                      className="mini-input mono"
                                      placeholder="Asia/Tashkent"
                                      value={z.zone}
                                      style={{ width: 160 }}
                                      title={
                                        z.zone && !validZone(z.zone)
                                          ? 'Unknown zone name — this zone is skipped until it’s fixed'
                                          : 'A time zone name, like Asia/Tashkent'
                                      }
                                      aria-invalid={!!z.zone && !validZone(z.zone)}
                                      onChange={(e) => {
                                        const tz = [...settings.timezones];
                                        const cur = tz[i];
                                        if (!cur) return;
                                        tz[i] = { ...cur, zone: e.target.value.trim() };
                                        persist({ ...settings, timezones: tz });
                                      }}
                                    />
                                  )}
                                  {!isKnown && z.zone && !validZone(z.zone) && (
                                    <span className="tiny" style={{ color: 'var(--danger, #e66)' }}>
                                      Unknown zone
                                    </span>
                                  )}
                                  <button
                                    className="btn ghost tiny"
                                    onClick={() =>
                                      persist({
                                        ...settings,
                                        timezones: settings.timezones.filter((_, j) => j !== i),
                                      })
                                    }
                                  >
                                    ✕
                                  </button>
                                </div>
                              );
                            })}
                            <div className="row">
                              <button
                                className="btn ghost tiny"
                                onClick={() =>
                                  persist({
                                    ...settings,
                                    timezones: [
                                      ...settings.timezones,
                                      { zone: 'America/New_York', label: 'US East' },
                                    ],
                                  })
                                }
                              >
                                + Add zone
                              </button>
                            </div>
                            <label className="inline-num">
                              Switch zone every
                              <NumberField
                                min={2}
                                max={3600}
                                value={settings.timezoneCycleSec}
                                onCommit={(timezoneCycleSec) =>
                                  persist({ ...settings, timezoneCycleSec })
                                }
                              />
                              s
                            </label>
                          </FeatSection>
                        </FeatGrid>
                      </div>
                    )}

                    {/* Speech-to-Text */}
                    {featureModule === 'stt' && (
                      <div className="feat">
                        <FeatureHead
                          id="stt"
                          title="Speech-to-Text"
                          desc="Dictate messages with your voice — press the mic next to Send on the Control tab. The first use may ask for microphone permission."
                        />
                        <FeatGrid>
                          <FeatSection title="Dictation">
                            <Check
                              checked={!!settings.featureToggles?.autoSendDictation}
                              onChange={(autoSendDictation) =>
                                persist({
                                  ...settings,
                                  featureToggles: { ...settings.featureToggles, autoSendDictation },
                                })
                              }
                              label="Auto-send each recognized phrase"
                              hint="Skips the message box on the Control tab."
                            />
                            <div className="stt-diag">
                              <div className="row">
                                <span className="small muted">Recognizer state:</span>
                                <span className={`stt-pill ${sttState}`}>{sttState}</span>
                                {sttError && <span className="stt-err small">{sttError}</span>}
                              </div>
                              <div className="row mt">
                                <span className="small muted">Last heard:</span>
                                <span className="stt-heard">
                                  {lastDictated ? (
                                    `"${lastDictated}"`
                                  ) : (
                                    <em className="muted">
                                      (nothing yet — speak after starting dictation)
                                    </em>
                                  )}
                                </span>
                              </div>
                              {!settings.featureToggles?.autoSendDictation && (
                                <p className="small muted mt">
                                  💡 With auto-send off, recognized phrases land in the
                                  <b> manual message textarea</b> on the Control tab. Click 🎙️ next
                                  to Send there to start/stop dictation and watch the textarea fill
                                  up live.
                                </p>
                              )}
                            </div>
                          </FeatSection>
                          <WhisperPanel
                            settings={settings}
                            onPersist={persist}
                            flash={flash}
                            lastPhrase={lastDictated}
                          />
                        </FeatGrid>
                      </div>
                    )}

                    {/* PC Components (combined CPU/GPU/RAM/VRAM) */}
                    {featureModule === 'pc' && (
                      <div className="feat">
                        <FeatureHead
                          id="pc"
                          title="PC Components"
                          desc="Shows how hard your CPU, GPU and memory are working in the chatbox. Pick which parts to include."
                          noTemplate
                        />
                        <FeatGrid>
                          <FeatSection title="Parts">
                            <Check
                              checked={settings.pcComponents.showCpu}
                              onChange={(v) =>
                                persist({
                                  ...settings,
                                  pcComponents: { ...settings.pcComponents, showCpu: v },
                                })
                              }
                              label="CPU"
                            />
                            <Check
                              checked={settings.pcComponents.showGpu}
                              onChange={(v) =>
                                persist({
                                  ...settings,
                                  pcComponents: { ...settings.pcComponents, showGpu: v },
                                })
                              }
                              label="GPU"
                            />
                            <Check
                              checked={settings.pcComponents.showRam}
                              onChange={(v) =>
                                persist({
                                  ...settings,
                                  pcComponents: { ...settings.pcComponents, showRam: v },
                                })
                              }
                              label="RAM"
                            />
                            <Check
                              checked={settings.pcComponents.showVram}
                              onChange={(v) =>
                                persist({
                                  ...settings,
                                  pcComponents: { ...settings.pcComponents, showVram: v },
                                })
                              }
                              label="VRAM"
                            />
                          </FeatSection>
                          <FeatSection title="Names">
                            <Check
                              checked={settings.pcComponents.showNames}
                              onChange={(v) =>
                                persist({
                                  ...settings,
                                  pcComponents: { ...settings.pcComponents, showNames: v },
                                })
                              }
                              label="Show hardware model names"
                              hint='e.g. "RTX 5060 Ti"'
                            />
                          </FeatSection>
                        </FeatGrid>
                      </div>
                    )}

                    {featureModule === 'network' && <NetworkPanel />}

                    {featureModule === 'ping' && (
                      <PingPanel settings={settings} onPersist={persist} />
                    )}

                    {featureModule === 'world' && <WorldPanel settings={settings} />}
                    {featureModule === 'club' && (
                      <ClubPanel settings={settings} onPersist={persist} />
                    )}

                    {featureModule === 'lab' && (
                      <BubbleLabPanel
                        settings={settings}
                        preview={live ? preview : ''}
                        previewLevel={previewLevel}
                        onPersist={persist}
                        flash={flash}
                      />
                    )}

                    {featureModule === 'games' && (
                      <GamesPanel settings={settings} onPersist={persist} flash={flash} />
                    )}

                    {/* AI Personality Mode — preset identity packs */}
                    {featureModule === 'persona' && (
                      <PersonaPanel settings={settings} onPersist={persist} flash={flash} />
                    )}

                    {/* ---- VRCOSC-ported features ---- */}
                    {featureModule === 'weather' && (
                      <WeatherPanel settings={settings} onPersist={persist} flash={flash} />
                    )}
                    {featureModule === 'voice' && (
                      <VoiceCommandsPanel settings={settings} onPersist={persist} />
                    )}
                    {featureModule === 'clips' && (
                      <ClipsPanel settings={settings} onPersist={persist} />
                    )}
                    {featureModule === 'battery' && (
                      <BatteryPanel settings={settings} onPersist={persist} />
                    )}

                    {featureModule === 'vrnotify' && (
                      <VrNotifyPanel settings={settings} onPersist={persist} />
                    )}

                    {featureModule === 'vroverlay' && (
                      <VrOverlayPanel settings={settings} onPersist={persist} />
                    )}

                    {featureModule === 'discord' && (
                      <DiscordPanel settings={settings} onPersist={persist} />
                    )}

                    {featureModule === 'recap' && (
                      <SessionRecapPanel settings={settings} onPersist={persist} />
                    )}

                    {featureModule === 'activity' && (
                      <ActivityPanel settings={settings} onPersist={persist} />
                    )}

                    {featureModule === 'friends' && (
                      <FriendAlertsPanel settings={settings} onPersist={persist} />
                    )}

                    {featureModule === 'micmusic' && (
                      <MicMusicPanel settings={settings} onPersist={persist} />
                    )}
                    {featureModule === 'motion' && (
                      <MotionSoundsPanel settings={settings} onPersist={persist} />
                    )}
                  </div>
                </div>
              </ModuleControlsContext.Provider>
            )}

            {tab === 'connection' && (
              <div className="conn-tab">
                <div className="conn">
                  <label>
                    IP Address
                    <RequiredText
                      maxLength={255}
                      value={settings.osc.ip}
                      onCommit={(ip) => updateOsc({ ip })}
                    />
                  </label>
                  <label>
                    Send Port
                    <NumberField
                      min={1}
                      max={65535}
                      value={settings.osc.port}
                      onCommit={(port) => updateOsc({ port })}
                    />
                  </label>
                  <label>
                    Listen Port
                    <NumberField
                      min={1}
                      max={65535}
                      value={settings.osc.listenPort}
                      onCommit={(listenPort) => updateOsc({ listenPort })}
                    />
                  </label>
                </div>

                {/* Quest standalone helper. Shows when the target is a remote
                  LAN IP (i.e. a Quest), or a hint to set it when it's still
                  localhost. */}
                {isRemoteHostRenderer(settings.osc.ip) ? (
                  <div className="quest-note ok">
                    🥽 <b>Quest mode</b> — sending to{' '}
                    <code>
                      {settings.osc.ip}:{settings.osc.port}
                    </code>
                    . Make sure your Quest is on the <b>same Wi-Fi</b>, VRChat OSC is <b>enabled</b>{' '}
                    on the headset, and your router isn&apos;t blocking device-to-device traffic
                    (AP/client isolation off). Chatbox output works over LAN. Note: mute/deaf, the
                    VRChat AFK signal, and the instance radar can&apos;t reach the PC from a
                    standalone Quest — those stay PC-only.
                  </div>
                ) : (
                  <div className="quest-note">
                    💻 <b>Local mode (PCVR / Desktop)</b> — sending to this PC. Using a{' '}
                    <b>standalone Quest</b>? Set the IP above to your Quest&apos;s Wi-Fi IP (Quest →
                    Settings → Wi-Fi → your network → IP address), keep port <code>9000</code>, and
                    enable OSC in VRChat on the headset.
                  </div>
                )}

                <ReachabilityTest key={settings.osc.ip} ip={settings.osc.ip} />

                <div className="opts">
                  <label className="chk">
                    <input
                      type="checkbox"
                      checked={settings.osc.sendImmediately}
                      onChange={(e) => updateOsc({ sendImmediately: e.target.checked })}
                    />
                    Send immediately (off: your message opens in VRChat&apos;s keyboard first)
                  </label>
                  <label className="chk">
                    <input
                      type="checkbox"
                      checked={settings.osc.playSound}
                      onChange={(e) => updateOsc({ playSound: e.target.checked })}
                    />
                    Play VRChat&apos;s sound when I send something
                  </label>
                  {!isRemoteHostRenderer(settings.osc.ip) && (
                    <label className="chk">
                      <input
                        type="checkbox"
                        checked={settings.oscQuery !== false}
                        onChange={(e) => persist({ ...settings, oscQuery: e.target.checked })}
                      />
                      Let VRChat find this app by itself (keeps working next to other OSC apps)
                    </label>
                  )}
                </div>
                <div className="row">
                  <button
                    className="btn ghost"
                    onClick={async () => {
                      const r = await window.chatbox.testConnection().catch(() => null);
                      flash(r ? sendProblem(r) || 'Test message sent' : "Couldn't send it");
                    }}
                  >
                    Send test message
                  </button>
                </div>
              </div>
            )}

            {tab === 'theme' &&
              (lux ? (
                // Maison: the picker, then background + editor side by side.
                <div className="theme-tab theme-lux">
                  <section className="tl-card tl-hair">
                    <div className="tl-head">
                      <div className="tl-title">
                        <h3>Choose a theme</h3>
                        <span className="tl-current">
                          {themeById(settings.appearance.theme).name}
                        </span>
                      </div>
                      <span className="tl-count">{THEMES.length} themes</span>
                    </div>
                    <ThemePicker
                      current={settings.appearance.theme}
                      onPick={(id) => updateAppearance({ theme: id })}
                      lux
                    />
                  </section>
                  <div className="tl-row">
                    <section className="tl-card">
                      <h3>Custom background</h3>
                      <p className="small muted">
                        A photo or GIF behind the interface. Panels stay readable.
                      </p>
                      <BackgroundPicker
                        appearance={settings.appearance}
                        onChange={updateAppearance}
                      />
                    </section>
                    <section className="tl-card">
                      <h3>Theme editor</h3>
                      <ThemeEditor settings={settings} onPersist={persist} />
                    </section>
                  </div>
                  <section className="tl-card">
                    <h3>Custom CSS</h3>
                    <p className="small muted">
                      Free-form CSS added after the app&apos;s own styles.{' '}
                      <b>This can break the UI</b> — Reset CSS puts it back.
                    </p>
                    <CustomCssEditor appearance={settings.appearance} onChange={updateAppearance} />
                  </section>
                </div>
              ) : (
                <div className="theme-tab">
                  <h3 className="mini-h">Choose a theme</h3>
                  <ThemePicker
                    current={settings.appearance.theme}
                    onPick={(id) => updateAppearance({ theme: id })}
                  />
                  <h3 className="mini-h">Custom background</h3>
                  <p className="small muted">
                    Upload a photo or GIF to sit behind the interface. Tune opacity and blur so the
                    UI stays readable.
                  </p>
                  <BackgroundPicker appearance={settings.appearance} onChange={updateAppearance} />

                  <h3 className="mini-h">Theme editor</h3>
                  <ThemeEditor settings={settings} onPersist={persist} />

                  <h3 className="mini-h">Custom CSS</h3>
                  <p className="small muted">
                    Free-form CSS injected after the bundled styles. Lets you override anything in
                    the app. <b>This can break the UI</b> — use the Reset button if things go
                    sideways.
                  </p>
                  <CustomCssEditor appearance={settings.appearance} onChange={updateAppearance} />
                </div>
              ))}

            {tab === 'health' && <HealthPanel flash={flash} />}

            {tab === 'settings' && (
              <SettingsPanel
                settings={settings}
                onPersist={persist}
                flash={flash}
                onShowTour={() => setOnboardingOpen(true)}
                onShowWhatsNew={() => setWhatsNewOpen(recentChanges(appVersion))}
                onOpenBubbleLab={() => {
                  setFeatureModule('lab');
                  setTab('features');
                }}
              />
            )}
          </section>
        </main>

        <footer className="statusbar">
          <span className="status-text" role="status">
            {status}
          </span>
          <span className="endpoint">
            → {settings.osc.ip}:{settings.osc.port} · ⇐ :{settings.osc.listenPort}
          </span>
        </footer>
      </div>
      {/* /main-col */}

      {/* First-launch onboarding tour. Rendered at root so it overlays
          everything; dismissal persists via the onboarded feature toggle. */}
      {onboardingOpen && (
        <OnboardingTour
          settings={settings}
          onPersist={persist}
          onClose={() => setOnboardingOpen(false)}
        />
      )}

      {/* "What's new" after an update (or reopened from Settings). Closing
          it remembers this version so it shows once per update. */}
      {whatsNewOpen && !onboardingOpen && (
        <WhatsNewModal
          lux={lux}
          entries={whatsNewOpen}
          onClose={() => {
            setWhatsNewOpen(null);
            if (appVersion && settings.lastSeenVersion !== appVersion) {
              void persist({ ...settings, lastSeenVersion: appVersion });
            }
          }}
        />
      )}
    </div>
  );
}
