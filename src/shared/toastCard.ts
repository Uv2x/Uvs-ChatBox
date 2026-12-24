// The notifications in the headset: a speech bubble with a colour, an icon and
// a title for each kind. Drawn as a small web page (main/toastImage.ts) and
// shown by main/vrNotify.ts. "Plain" is SteamVR's own message, which nobody
// can style.

import { characters } from './textWidth';

export type ToastKind =
  | 'water'
  | 'battery'
  | 'status'
  | 'friend'
  | 'invite'
  | 'request'
  | 'boop'
  | 'recap'
  | 'info';

export interface Toast {
  kind: ToastKind;
  /** With its emoji in front. */
  text: string;
  title?: string;
}

export const TOAST_STYLES = { card: 'Speech bubble', plain: "SteamVR's own" } as const;
export const TOAST_PLACES = { low: 'Below your view', high: 'Above your view' } as const;
export const TOAST_SIZES = { s: 'Small', m: 'Medium', l: 'Large' } as const;

export interface ToastLook {
  style: keyof typeof TOAST_STYLES;
  place: keyof typeof TOAST_PLACES;
  size: keyof typeof TOAST_SIZES;
}

const pick = <T extends object>(from: T, value: unknown, otherwise: keyof T): keyof T =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(from, value)
    ? (value as keyof T)
    : otherwise;

/** The look from saved settings, which can be old or damaged. */
export function toastLook(saved: Partial<ToastLook> | undefined): ToastLook {
  return {
    style: pick(TOAST_STYLES, saved?.style, 'card'),
    place: pick(TOAST_PLACES, saved?.place, 'low'),
    size: pick(TOAST_SIZES, saved?.size, 'm'),
  };
}

/** Where the card hangs, in meters from your eyes. */
export const TOAST_AWAY = 1.3;
export function toastSpot(look: ToastLook): { width: number; up: number } {
  return {
    width: { s: 0.46, m: 0.6, l: 0.78 }[look.size],
    up: look.place === 'high' ? 0.32 : -0.36,
  };
}

const KINDS: Record<ToastKind, { title: string; icon: string; from: string; to: string }> = {
  water: { title: 'Water break', icon: '💧', from: '#6FD3FF', to: '#2C7BE5' },
  battery: { title: 'Low battery', icon: '🔋', from: '#FFC070', to: '#E2533F' },
  status: { title: 'New status', icon: '💬', from: '#8BE8B4', to: '#2F9E74' },
  friend: { title: 'Friends', icon: '👋', from: '#D0B5FF', to: '#7A56E0' },
  invite: { title: 'Invite', icon: '💌', from: '#FFB3D1', to: '#D9437F' },
  request: { title: 'Friend request', icon: '🤝', from: '#9FE3E0', to: '#2A8F98' },
  boop: { title: 'Boop', icon: '👉', from: '#FFD59A', to: '#E0803A' },
  recap: { title: 'Session recap', icon: '📊', from: '#FFE08A', to: '#D0922F' },
  info: { title: "Uv's Chat Box", icon: '✨', from: '#EAD5A6', to: '#A88445' },
};

/** The text for SteamVR's own message. */
export const toastPlain = (t: Toast): string =>
  t.kind === 'status' ? `Status: ${t.text}` : t.text;

/** The emoji in front becomes the big icon. */
export function toastParts(t: Toast): { icon: string; title: string; text: string } {
  const kind = KINDS[t.kind];
  const text = t.text.trim();
  const first = characters(text)[0] ?? '';
  const emoji = /\p{Extended_Pictographic}|\p{RI}/u.test(first);
  const rest = emoji ? text.slice(first.length).trim() : text;
  return {
    icon: emoji ? first : kind.icon,
    title: t.title ?? kind.title,
    text: rest || text,
  };
}

const escape = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\r?\n/g, '<br>');

export const CARD_W = 960;
export const CARD_H = 400;

/** The card as a page of CARD_W x CARD_H with a see-through background. */
export function toastHtml(t: Toast): string {
  const { from, to } = KINDS[t.kind];
  const { icon, title, text } = toastParts(t);
  const long = text.length > 60;
  const percent = t.kind === 'battery' ? /(\d{1,3})\s*%/.exec(text)?.[1] : undefined;
  const bar =
    percent === undefined
      ? ''
      : `<div class="bar"><i style="width:${Math.min(100, Math.max(4, Number(percent)))}%"></i></div>`;
  return `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
html,body{width:${CARD_W}px;height:${CARD_H}px;overflow:hidden;background:transparent}
body{display:flex;align-items:center;justify-content:center;font-family:'Segoe UI Variable Display','Segoe UI',sans-serif;color:#fff}
.card{position:relative;display:flex;align-items:center;gap:34px;min-width:560px;max-width:880px;padding:32px 48px 32px 34px;border-radius:44px;background:linear-gradient(160deg,#262433,#14131c);border:3px solid ${from}66;box-shadow:0 14px 34px #0009}
.card::after{content:'';position:absolute;left:92px;bottom:-23px;width:40px;height:40px;background:#1b1a24;border:solid ${from}66;border-width:0 3px 3px 0;border-radius:0 0 10px 0;transform:rotate(45deg) skew(8deg,8deg);clip-path:polygon(100% 0,100% 100%,0 100%)}
.icon{flex:none;display:grid;place-items:center;width:128px;height:128px;border-radius:38px;background:linear-gradient(145deg,${from},${to});font-size:70px;line-height:1;box-shadow:inset 0 3px 0 #fff5}
.icon span{filter:drop-shadow(0 3px 5px #0006)}
.words{min-width:0;flex:1}
.title{font-size:27px;font-weight:700;letter-spacing:.02em;color:${from}}
.text{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${long ? 4 : 3};overflow:hidden;margin-top:4px;font-size:${long ? 34 : 43}px;font-weight:600;line-height:1.24;overflow-wrap:anywhere}
.bar{height:14px;margin-top:16px;border-radius:9px;background:#ffffff1f;overflow:hidden}
.bar i{display:block;height:100%;border-radius:9px;background:linear-gradient(90deg,${to},${from})}
</style><div class="card"><div class="icon"><span>${escape(icon)}</span></div><div class="words"><div class="title">${escape(title)}</div><div class="text">${escape(text)}</div>${bar}</div></div>`;
}
