// Shared layout for the Features pages: a header with the feature's icon,
// title and description, its on/off switch and — for features that put a
// line in the chatbox — the reorder arrows and that line's template. The
// settings below the header are grouped into titled sections that sit in two
// columns when there is room.

import { createContext, useContext, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { ModuleConfig, ModuleId } from '../shared/types';
import { FeatureIcon } from './icons';
import { TokenToggles, tokensFromHint } from './tokenToggles';

/** Feature page id → the chatbox module it drives. Features that are not
 *  listed (Speech-to-Text, Persona, …) have no chatbox line of their own. */
export const FEATURE_TO_MODULE: Record<string, ModuleId> = {
  audio: 'audiostatus',
  afk: 'afk',
  media: 'media',
  clock: 'clock',
  timezones: 'timezone',
  custom: 'custom',
  pc: 'pcComponents',
  network: 'network',
  ping: 'ping',
  world: 'vrchat',
  counters: 'counters',
  weather: 'weather',
  battery: 'battery',
  session: 'session',
};

/** The tokens each module's template understands (shown as toggle chips). */
export const MODULE_HINTS: Record<ModuleId, string> = {
  custom: '{custom}',
  media: '{title} {artist} {album} {status} {bar} {time} {elapsed} {total}',
  clock: '{time}',
  pcComponents:
    '{cpuName} {cpuLoad} {cpuTemp} {gpuName} {gpuLoad} {gpuTemp} {ramUsed} {ramTotal} {vramTotal}',
  network: '{netDown} {netUp}',
  audiostatus: '{status}',
  afk: '{status} {idle}',
  timezone: '{label} {time} {icon}',
  vrchat: '{world} {instanceType} {playerCount} {lastJoin} {lastLeave} {avatar}',
  weather: '{city} {temp} {tempC} {tempF} {desc} {code} {windKph}',
  battery: '{devices} {percent} {charging} {status}',
  session: '{session}',
  ping: '{ping} {region}',
  counters: '{counters}',
};

export interface ModuleControls {
  modules: ModuleConfig[];
  toggle: (id: ModuleId) => void;
  move: (id: ModuleId, dir: -1 | 1) => void;
  setTemplate: (id: ModuleId, template: string) => void;
}

/** Provided by App around the Features pages so every panel's header can
 *  switch, reorder and edit its chatbox line without prop-drilling. */
export const ModuleControlsContext = createContext<ModuleControls | null>(null);

export interface HeadToggle {
  on: boolean;
  onChange: (on: boolean) => void;
  /** What the switch does, for screen readers and the tooltip. */
  title?: string;
}

export function FeatureHead(props: {
  /** Feature id — picks the icon and the chatbox module (if any). */
  id: string;
  title: string;
  desc?: ReactNode;
  /** Icon override, for pages that aren't in the Features list. */
  icon?: ReactNode;
  /** Replaces the chatbox-line switch, or adds a switch to a feature that
   *  has no chatbox line (e.g. "Enable Discord presence"). */
  toggle?: HeadToggle;
  /** The line is built from the page's own options, not a template, so the
   *  header leaves the template box out. */
  noTemplate?: boolean;
}) {
  const ctl = useContext(ModuleControlsContext);
  const moduleId = FEATURE_TO_MODULE[props.id];
  const mod = moduleId ? ctl?.modules.find((m) => m.id === moduleId) : undefined;

  const sw: HeadToggle | null =
    props.toggle ??
    (mod && ctl
      ? {
          on: mod.enabled,
          onChange: () => ctl.toggle(mod.id),
          title: 'Show this line in the chatbox',
        }
      : null);
  const stateText = mod
    ? sw?.on
      ? 'Enabled in chatbox'
      : 'Not in chatbox'
    : sw?.on
      ? 'Enabled'
      : 'Disabled';

  return (
    <div className="fh-wrap">
      <header className="fh">
        <span className="fh-icon" aria-hidden>
          {props.icon ?? <FeatureIcon id={props.id} fallback="" size={18} />}
        </span>
        <div className="fh-text">
          <h3 className="fh-title">{props.title}</h3>
          {props.desc && <p className="fh-desc">{props.desc}</p>}
        </div>
        {sw && (
          <div className="fh-actions">
            <span className={`fh-state ${sw.on ? 'on' : ''}`}>{stateText}</span>
            <label className="switch" title={sw.title}>
              <input
                type="checkbox"
                checked={sw.on}
                aria-label={sw.title ?? props.title}
                onChange={(e) => sw.onChange(e.target.checked)}
              />
              <span className="slider" />
            </label>
            {mod && ctl && (
              <>
                <span className="fh-sep" aria-hidden />
                <button
                  className="fh-arrow"
                  onClick={() => ctl.move(mod.id, -1)}
                  title="Move up in chatbox order"
                  aria-label="Move up in chatbox order"
                >
                  <ChevronUp size={15} strokeWidth={1.75} />
                </button>
                <button
                  className="fh-arrow"
                  onClick={() => ctl.move(mod.id, 1)}
                  title="Move down in chatbox order"
                  aria-label="Move down in chatbox order"
                >
                  <ChevronDown size={15} strokeWidth={1.75} />
                </button>
              </>
            )}
          </div>
        )}
      </header>

      {mod && ctl && mod.enabled && !props.noTemplate && (
        <div className="fh-tpl">
          <label className="fld">
            <span className="fld-label">Template</span>
            <input
              className="mono"
              value={mod.template || ''}
              onChange={(e) => ctl.setTemplate(mod.id, e.target.value)}
              placeholder="Add emoji or text; toggle tokens below"
            />
          </label>
          <TokenToggles
            template={mod.template || ''}
            tokens={tokensFromHint(MODULE_HINTS[mod.id])}
            onChange={(t) => ctl.setTemplate(mod.id, t)}
          />
        </div>
      )}
    </div>
  );
}

/** Two-column grid of sections (one column when the window is narrow). */
export function FeatGrid(props: { children: ReactNode }) {
  return <div className="fs-grid">{props.children}</div>;
}

export function FeatSection(props: { title?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`fs${props.wide ? ' wide' : ''}`}>
      {props.title && <h4 className="fs-h">{props.title}</h4>}
      {props.children}
    </section>
  );
}

/** Checkbox with a bold label and an optional hint line under it. */
export function Check(props: {
  checked: boolean;
  onChange: (on: boolean) => void;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={`chk2${props.disabled ? ' dis' : ''}`}>
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span>
        <span className="chk2-label">{props.label}</span>
        {props.hint && <span className="chk2-hint">{props.hint}</span>}
      </span>
    </label>
  );
}

/** A small label above an input / select. */
export function Field(props: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`fld${props.className ? ` ${props.className}` : ''}`}>
      <span className="fld-label">{props.label}</span>
      {props.children}
    </label>
  );
}
