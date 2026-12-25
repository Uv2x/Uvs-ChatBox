// Thin line icons (Lucide, ISC licence) for the sidebar and the feature list.
// One stroke weight everywhere so the navigation reads as one set; emoji
// stay only where they are the user's own content (status presets etc.).

import {
  Activity,
  AudioLines,
  BatteryMedium,
  Bell,
  ChartColumn,
  Clapperboard,
  Clock,
  CloudSun,
  Cpu,
  Dices,
  Disc3,
  Drama,
  Footprints,
  Glasses,
  Globe,
  Layers,
  MapPin,
  MessageCircle,
  MessageSquareText,
  Mic,
  MicOff,
  Moon,
  Music,
  Music2,
  Palette,
  Plug,
  Save,
  ScrollText,
  Settings2,
  Signal,
  SlidersHorizontal,
  Smile,
  Timer,
  FlaskConical,
  Users,
  Wifi,
  type LucideIcon,
} from 'lucide-react';

/** Sidebar destinations. */
const NAV: Record<string, LucideIcon> = {
  control: SlidersHorizontal,
  status: Smile,
  features: Layers,
  connection: Plug,
  health: Activity,
  theme: Palette,
  settings: Settings2,
  save: Save,
};

/** Feature modules, keyed by FeatureMeta.id (featureList.ts). */
const FEATURE: Record<string, LucideIcon> = {
  audio: MicOff,
  afk: Moon,
  media: Music,
  micmusic: Music2,
  club: Disc3,
  clock: Clock,
  timezones: Globe,
  custom: MessageSquareText,
  stt: Mic,
  pc: Cpu,
  world: MapPin,
  network: Wifi,
  ping: Signal,
  persona: Drama,
  weather: CloudSun,
  voice: AudioLines,
  lab: FlaskConical,
  games: Dices,
  clips: Clapperboard,
  motion: Footprints,
  battery: BatteryMedium,
  session: Timer,
  recap: ChartColumn,
  friends: Users,
  activity: ScrollText,
  vrnotify: Bell,
  vroverlay: Glasses,
  discord: MessageCircle,
};

const STROKE = 1.5;

export function NavIcon(props: { id: string; size?: number }) {
  const Icon = NAV[props.id];
  if (!Icon) return null;
  return <Icon className="lx-icon" size={props.size ?? 16} strokeWidth={STROKE} aria-hidden />;
}

/** A feature's line icon, or its emoji if a new module has no icon yet. */
export function FeatureIcon(props: { id: string; fallback: string; size?: number }) {
  const Icon = FEATURE[props.id];
  if (!Icon) return <>{props.fallback}</>;
  return <Icon className="lx-icon" size={props.size ?? 15} strokeWidth={STROKE} aria-hidden />;
}
