// Theme presets. Each theme maps to the CSS variables consumed in styles.css.
// `--app-bg` is the full layered page background.

export interface Theme {
  id: string;
  name: string;
  blurb: string;
  /** Three swatch colors for the picker preview. */
  preview: [string, string, string];
  /** Whether this is a dark theme (affects a couple of UI affordances). */
  dark: boolean;
  vars: Record<string, string>;
}

export const THEMES: Theme[] = [
  // Noir + Ivory: the luxury pair (warm onyx / ivory paper, one champagne
  // gold accent, serif display type). Noir is the default for new installs.
  {
    id: 'noir',
    name: 'Noir',
    blurb: 'Warm onyx · champagne gold',
    preview: ['#C9A96E', '#93B08E', '#EDE6DA'],
    dark: true,
    vars: {
      '--bg': '#0E0D0B',
      '--bg-2': '#131210',
      '--panel': '#191714',
      '--panel-2': '#211E1A',
      '--line': '#2C2823',
      '--text': '#EDE6DA',
      '--muted': '#A39B8E',
      '--accent': '#C9A96E',
      '--accent-2': '#DCC296',
      '--accent-3': '#8C7448',
      '--ok': '#93B08E',
      '--danger': '#CF928C',
      '--warn': '#D4A65E',
      '--accent-ink': '#16130E',
      '--glow': 'none',
      '--app-bg': '#0E0D0B',
    },
  },
  {
    id: 'ivory',
    name: 'Ivory',
    blurb: 'Warm paper · antique gold',
    preview: ['#7D5F27', '#4D7748', '#1E1B17'],
    dark: false,
    vars: {
      '--bg': '#F4EFE6',
      '--bg-2': '#EEE8DD',
      '--panel': '#FBF8F2',
      '--panel-2': '#F3EDE3',
      '--line': '#E0D7C8',
      '--text': '#1E1B17',
      '--muted': '#6B6358',
      '--accent': '#7D5F27',
      '--accent-2': '#94743A',
      '--accent-3': '#5E471C',
      '--ok': '#4D7748',
      '--danger': '#A5544E',
      '--warn': '#9C6A1F',
      '--accent-ink': '#FBF8F2',
      '--glow': 'none',
      '--app-bg': '#F4EFE6',
    },
  },
  // Maison: Noir's richer sibling (Claude Design hand-off "V2 · Maison").
  // Colours live here; the brushed gold, film grain, watch dial and motion
  // live in maison.css under :root[data-theme='maison'].
  {
    id: 'maison',
    name: 'Maison',
    blurb: 'Brushed gold · film grain',
    preview: ['#D4B47A', '#9BB596', '#F1EADC'],
    dark: true,
    vars: {
      '--bg': '#0B0A09',
      '--bg-2': '#100F0D',
      '--panel': '#161411',
      '--panel-2': '#1F1C17',
      '--line': '#322C24',
      '--text': '#F1EADC',
      '--muted': '#A89E8D',
      '--accent': '#D4B47A',
      '--accent-2': '#EAD5A6',
      '--accent-3': '#8F7444',
      '--ok': '#9BB596',
      '--danger': '#D3968F',
      '--warn': '#D9AE66',
      '--accent-ink': '#1A140B',
      '--glow': 'none',
      '--app-bg':
        'radial-gradient(1100px 520px at 16% -14%, rgb(212 180 122 / .075), transparent 62%), radial-gradient(900px 600px at 112% 118%, rgb(155 181 150 / .04), transparent 60%), #0B0A09',
      '--font-ui': "'Manrope', 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
    },
  },
  // Prism: spatial glass over a slow aurora (Claude Design hand-off "V3 ·
  // Prism"). Solid colours here so the theme editor can read them; the glass,
  // aurora, floating nav pill and spring motion live in prism.css under
  // :root[data-theme='prism'].
  {
    id: 'prism',
    name: 'Prism',
    blurb: 'Frosted glass · aurora',
    preview: ['#A9B8FF', '#9BE7D3', '#F6C1A8'],
    dark: true,
    vars: {
      '--bg': '#070A12',
      '--bg-2': '#0C1020',
      '--panel': '#131829',
      '--panel-2': '#1B2135',
      '--line': '#2A3148',
      '--text': '#F4F6FB',
      '--muted': '#A6AFC1',
      '--accent': '#EEF2FF',
      '--accent-2': '#C7D2FE',
      '--accent-3': '#93A4F5',
      '--ok': '#7EE0B5',
      '--danger': '#F2A091',
      '--warn': '#F3C77A',
      '--accent-ink': '#0A0E1A',
      '--glow': 'none',
      '--app-bg': '#070A12',
      '--font-ui': "'Instrument Sans', 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
      '--font-display': "'Instrument Serif', Georgia, serif",
    },
  },
  {
    id: 'obsidian',
    name: 'Obsidian',
    blurb: 'Calm dark dashboard · violet accent',
    preview: ['#8b7fd4', '#4ade80', '#e8e6f0'],
    dark: true,
    vars: {
      '--bg': '#12101a',
      '--bg-2': '#15131f',
      '--panel': '#1c1a26',
      '--panel-2': '#1e1c2a',
      '--line': '#2a2738',
      '--text': '#e8e6f0',
      '--muted': '#8a8598',
      '--accent': '#8b7fd4',
      '--accent-2': '#9d8fe0',
      '--accent-3': '#7a6cc8',
      '--ok': '#4ade80',
      '--danger': '#f47174',
      '--glow': '0 0 20px rgba(139,127,212,0.25)',
      '--app-bg':
        'radial-gradient(900px 480px at 85% -10%, rgba(139,127,212,0.06), transparent 60%), #12101a',
    },
  },
  {
    id: 'synthwave',
    name: 'Synthwave',
    blurb: 'Magenta + cyan neon',
    preview: ['#ff3d8b', '#00e5ff', '#b14bff'],
    dark: true,
    vars: {
      '--font-display': "'Orbitron', sans-serif",
      '--brand-size': '13px',
      '--bg': '#0d0b14',
      '--bg-2': '#14101f',
      '--panel': '#181327',
      '--panel-2': '#1f1832',
      '--line': '#2d2245',
      '--text': '#e8e2ff',
      '--muted': '#8c80ae',
      '--accent': '#ff3d8b',
      '--accent-2': '#00e5ff',
      '--accent-3': '#b14bff',
      '--ok': '#38f9b0',
      '--danger': '#ff5470',
      '--glow': '0 0 18px rgba(255,61,139,0.45)',
      '--app-bg':
        'radial-gradient(1200px 600px at 80% -10%, rgba(177,75,255,0.18), transparent 60%), radial-gradient(900px 500px at -10% 110%, rgba(0,229,255,0.12), transparent 60%), #0d0b14',
    },
  },
  {
    id: 'sakura',
    name: 'Sakura',
    blurb: 'Soft pink bloom',
    preview: ['#ff8fb3', '#ffd1dc', '#ff6f9c'],
    dark: true,
    vars: {
      '--bg': '#1a1016',
      '--bg-2': '#23151d',
      '--panel': '#2a1a23',
      '--panel-2': '#33202b',
      '--line': '#48303d',
      '--text': '#ffeef4',
      '--muted': '#c79bac',
      '--accent': '#ff8fb3',
      '--accent-2': '#ffd1dc',
      '--accent-3': '#ff6f9c',
      '--ok': '#b6e3a8',
      '--danger': '#ff6b6b',
      '--glow': '0 0 18px rgba(255,143,179,0.5)',
      '--app-bg':
        'radial-gradient(900px 500px at 85% -5%, rgba(255,143,179,0.18), transparent 60%), radial-gradient(700px 400px at 0% 110%, rgba(255,209,220,0.12), transparent 60%), #1a1016',
    },
  },
  {
    id: 'matrix',
    name: 'Matrix',
    blurb: 'Terminal green',
    preview: ['#00ff7f', '#39ff14', '#00c46a'],
    dark: true,
    vars: {
      '--font-display': "'Orbitron', sans-serif",
      '--brand-size': '13px',
      '--bg': '#020803',
      '--bg-2': '#04110a',
      '--panel': '#06150c',
      '--panel-2': '#091e11',
      '--line': '#103a20',
      '--text': '#c8ffd6',
      '--muted': '#4f8a64',
      '--accent': '#00ff7f',
      '--accent-2': '#39ff14',
      '--accent-3': '#00c46a',
      '--ok': '#7dff9e',
      '--danger': '#ff5470',
      '--glow': '0 0 18px rgba(0,255,127,0.5)',
      '--app-bg':
        'radial-gradient(1100px 600px at 50% -10%, rgba(0,255,127,0.12), transparent 60%), #020803',
    },
  },
  {
    id: 'oceanic',
    name: 'Oceanic',
    blurb: 'Deep teal & azure',
    preview: ['#2ad4ff', '#46f0c8', '#1f8fd6'],
    dark: true,
    vars: {
      '--bg': '#06121a',
      '--bg-2': '#0a1c28',
      '--panel': '#0d2533',
      '--panel-2': '#123040',
      '--line': '#1c4456',
      '--text': '#dff4ff',
      '--muted': '#6f9bb0',
      '--accent': '#2ad4ff',
      '--accent-2': '#46f0c8',
      '--accent-3': '#1f8fd6',
      '--ok': '#46f0c8',
      '--danger': '#ff6b8a',
      '--glow': '0 0 18px rgba(42,212,255,0.45)',
      '--app-bg':
        'radial-gradient(1100px 600px at 80% -10%, rgba(42,212,255,0.16), transparent 60%), radial-gradient(800px 500px at -10% 110%, rgba(70,240,200,0.1), transparent 60%), #06121a',
    },
  },
  {
    id: 'ember',
    name: 'Ember',
    blurb: 'Molten orange-red',
    preview: ['#ff6a2b', '#ffc14d', '#ff3d3d'],
    dark: true,
    vars: {
      '--bg': '#150a06',
      '--bg-2': '#1f0e08',
      '--panel': '#27130b',
      '--panel-2': '#321810',
      '--line': '#4a261a',
      '--text': '#ffece0',
      '--muted': '#bb8a76',
      '--accent': '#ff6a2b',
      '--accent-2': '#ffc14d',
      '--accent-3': '#ff3d3d',
      '--ok': '#ffd166',
      '--danger': '#ff3d3d',
      '--glow': '0 0 18px rgba(255,106,43,0.5)',
      '--app-bg':
        'radial-gradient(1000px 600px at 80% -10%, rgba(255,106,43,0.2), transparent 60%), radial-gradient(700px 400px at 0% 110%, rgba(255,61,61,0.12), transparent 60%), #150a06',
    },
  },
];

/** Themes that were removed: anyone still on one moves to the closest match. */
const RETIRED: Record<string, string> = {
  'vrcosc-dark': 'noir',
  'vrcosc-light': 'ivory',
  midnight: 'noir',
  paper: 'ivory',
  royal: 'obsidian',
  vapor: 'synthwave',
  cyberlime: 'matrix',
};

export function themeById(id: string): Theme {
  const found = THEMES.find((t) => t.id === (RETIRED[id] ?? id));
  if (found) return found;
  // THEMES is non-empty (defined as a const literal in this file).
  return THEMES[0] as Theme;
}
