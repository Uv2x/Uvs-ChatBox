// Who owns which setting, as plain functions so they can be tested.
//
// The window keeps its own copy of all settings and sends the whole object
// back on every change. Anything only the main process changes has to be
// kept on save, or that copy (possibly minutes old) would undo it.

import type { AppSettings, AppState } from './types';

/** What to store when the window saves: its settings, except the fields the
 *  main process owns (the scheduled queue, the counters' numbers, the active
 *  profile, live state). */
export function fromWindow(
  incoming: AppSettings,
  current: AppSettings,
  state: AppState,
): AppSettings {
  const out: AppSettings = {
    ...incoming,
    state,
    scheduled: current.scheduled,
    counterValues: current.counterValues,
    vrModeSeen: current.vrModeSeen,
  };
  if (incoming.activeProfileId !== current.activeProfileId) {
    // The window hasn't heard of a profile switch yet: its address belongs to
    // the other profile.
    out.activeProfileId = current.activeProfileId;
    out.profiles = current.profiles;
    out.osc = current.osc;
  }
  return out;
}

/** Settings as written to an export file. Exports get shared, so the API key
 *  and the program paths of this PC stay out. */
export function forExport(s: AppSettings): AppSettings {
  const out: AppSettings = { ...s };
  delete out.questAdbPath;
  if (s.ai) out.ai = { ...s.ai, apiKey: '' };
  if (s.whisper) out.whisper = { ...s.whisper, binPath: '', modelPath: '' };
  return out;
}

/** An imported file, made safe to use here. It may come from someone else:
 *  it must not choose which programs this PC runs, replace the API key or
 *  queue messages. Those keep their current values. */
export function forImport(
  imported: AppSettings,
  current: AppSettings,
  state: AppState,
): AppSettings {
  const out: AppSettings = {
    ...imported,
    state,
    scheduled: current.scheduled,
    counterValues: current.counterValues,
    vrModeSeen: current.vrModeSeen,
  };
  if (current.questAdbPath) out.questAdbPath = current.questAdbPath;
  else delete out.questAdbPath;
  if (imported.ai) out.ai = { ...imported.ai, apiKey: current.ai?.apiKey ?? '' };
  if (imported.whisper) {
    out.whisper = {
      ...imported.whisper,
      binPath: current.whisper?.binPath ?? '',
      modelPath: current.whisper?.modelPath ?? '',
    };
  }
  return out;
}

/** Switch profile. The Connection tab edits the address in use, so it is
 *  remembered in the profile being left; switching back brings it back.
 *  Null when there is no such profile. */
export function withProfile(s: AppSettings, profileId: string): AppSettings | null {
  const { ip, port, listenPort } = s.osc;
  const profiles = s.profiles.map((p) =>
    p.id === s.activeProfileId ? { ...p, osc: { ...p.osc, ip, port, listenPort } } : p,
  );
  const next = profiles.find((p) => p.id === profileId);
  if (!next) return null;
  return {
    ...s,
    profiles,
    activeProfileId: profileId,
    osc: {
      ...s.osc,
      ip: next.osc.ip,
      port: next.osc.port,
      listenPort: next.osc.listenPort,
    },
  };
}

/** A program on another computer (\\server\share\x.exe). Never run those. */
export function isNetworkPath(p: string): boolean {
  return /^[\\/]{2}/.test(p.trim());
}
