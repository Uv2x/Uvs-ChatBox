// Spotify "now playing" via the Spotify Web API (Authorization Code + PKCE).
//
// iOS can't read what Spotify is playing system-wide (Apple blocks that for
// third-party apps), so instead we ask Spotify's own servers: this works no
// matter where playback happens (even on the headset). It needs a one-time
// login and a free Spotify app id the user creates.
//
// Flow:
//   connect()        -> open Spotify's authorize page (PKCE, no client secret)
//   handleRedirect() -> app deep-link comes back with ?code, we exchange it
//   getCurrentTrack()-> GET /me/player/currently-playing (auto-refreshes token)
//
// All HTTP goes through CapacitorHttp so it's a NATIVE request on device (no
// browser CORS). On the web dev preview these calls will CORS-fail, which is
// fine — real auth only happens on the phone.
//
// NOTE (Spotify, 2026): "development mode" apps require a Spotify Premium
// account. Register the app at developer.spotify.com and add the redirect URI
// below exactly.

import { CapacitorHttp } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { readSecret, writeSecret } from './secureStore';

const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const NOW_URL = 'https://api.spotify.com/v1/me/player/currently-playing';
export const REDIRECT_URI = 'uvschatbox://spotify-callback';
const SCOPE = 'user-read-currently-playing';

const K = {
  client: 'spotify.clientId',
  access: 'spotify.access',
  refresh: 'spotify.refresh',
  exp: 'spotify.exp',
  verifier: 'spotify.verifier',
};

function get(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function set(k: string, v: string | null): void {
  try {
    if (v == null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
}

/** The sign-in. In the Keychain, with a copy in memory while the app runs. */
interface Session {
  access: string;
  refresh: string;
  /** When `access` runs out (ms). */
  exp: number;
}
const SESSION = 'spotify.session';
let session: Session | null = null;

async function keep(next: Session | null): Promise<void> {
  session = next;
  await writeSecret(SESSION, next && JSON.stringify(next));
}

/** Read the saved sign-in at start. True when there is one. */
export async function init(): Promise<boolean> {
  try {
    const saved = await readSecret(SESSION);
    if (saved) session = JSON.parse(saved) as Session;
    // Older versions kept it in plain storage: move it.
    const refresh = get(K.refresh);
    if (!session && refresh) {
      await keep({ access: get(K.access) ?? '', refresh, exp: Number(get(K.exp)) || 0 });
    }
    for (const k of [K.access, K.refresh, K.exp]) set(k, null);
  } catch (e) {
    console.warn('[spotify] saved sign-in could not be read:', e);
  }
  return isConnected();
}

function base64url(bytes: ArrayBuffer): string {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]!);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomVerifier(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const arr = new Uint8Array(64);
  crypto.getRandomValues(arr);
  let out = '';
  for (let i = 0; i < arr.length; i++) out += chars[arr[i]! % chars.length];
  return out;
}

async function challenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(digest);
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
}

export function getClientId(): string {
  return get(K.client) ?? '';
}
export function isConnected(): boolean {
  return !!session?.refresh;
}

export async function connect(clientId: string): Promise<void> {
  const id = clientId.trim();
  set(K.client, id);
  const verifier = randomVerifier();
  set(K.verifier, verifier);
  const params = new URLSearchParams({
    client_id: id,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    code_challenge_method: 'S256',
    code_challenge: await challenge(verifier),
    scope: SCOPE,
  });
  await Browser.open({ url: `${AUTH_URL}?${params.toString()}` });
}

/** Spotify doesn't always send a new refresh token: then the old one stays. */
async function storeTokens(d: TokenResponse): Promise<void> {
  await keep({
    access: d.access_token ?? '',
    refresh: d.refresh_token ?? session?.refresh ?? '',
    exp: Date.now() + (d.expires_in ?? 3600) * 1000 - 60_000,
  });
}

/** Called when the app is re-opened via the uvschatbox://spotify-callback URL. */
export async function handleRedirect(url: string): Promise<boolean> {
  try {
    await Browser.close();
  } catch {
    /* ignore */
  }
  const query = url.split('?')[1] ?? '';
  const code = new URLSearchParams(query).get('code');
  const verifier = get(K.verifier);
  const clientId = getClientId();
  if (!code || !verifier || !clientId) return false;
  const res = await CapacitorHttp.post({
    url: TOKEN_URL,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    data: {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
    },
  });
  set(K.verifier, null);
  if (res.status !== 200) return false;
  await storeTokens(res.data as TokenResponse);
  return true;
}

async function refresh(): Promise<boolean> {
  const rt = session?.refresh;
  const clientId = getClientId();
  if (!rt || !clientId) return false;
  const res = await CapacitorHttp.post({
    url: TOKEN_URL,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    data: { grant_type: 'refresh_token', refresh_token: rt, client_id: clientId },
  });
  if (res.status !== 200) return false;
  await storeTokens(res.data as TokenResponse);
  return true;
}

async function accessToken(): Promise<string | null> {
  if (!session?.access || Date.now() > session.exp) {
    if (!(await refresh())) return null;
  }
  return session?.access ?? null;
}

export interface NowPlaying {
  title: string;
  artist: string;
  playing: boolean;
}

export async function getCurrentTrack(): Promise<NowPlaying | null> {
  const t = await accessToken();
  if (!t) return null;
  const res = await CapacitorHttp.get({ url: NOW_URL, headers: { Authorization: `Bearer ${t}` } });
  if (res.status === 204 || res.status !== 200 || !res.data) return null; // 204 = nothing playing
  const d = res.data as {
    is_playing?: boolean;
    item?: { name?: string; artists?: { name?: string }[] };
  };
  if (!d.item) return null;
  const artist = (d.item.artists ?? []).map((a) => a.name ?? '').filter(Boolean).join(', ');
  return { title: d.item.name ?? '', artist, playing: !!d.is_playing };
}

export async function disconnect(): Promise<void> {
  set(K.verifier, null);
  await keep(null);
}
