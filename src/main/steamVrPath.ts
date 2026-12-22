// Finds SteamVR's bin\win64 folder (the one holding openvr_api.dll), which
// the overlay, headset toasts, VR battery and headset AFK all need.
//
// Most trusted source first: OPENVR_RUNTIME, then the file SteamVR itself
// maintains, then every Steam library on the PC, then a few common folders.

import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';

/** How long "not found" is believed. SteamVR may get installed, or its drive
 *  plugged in, while the app is running. */
const MISS_TTL_MS = 60_000;
/** The registry is asked less often: it starts PowerShell, and a PC without
 *  Steam would do that every minute. */
const REGISTRY_TTL_MS = 15 * 60_000;

const GUESSES = [
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\SteamVR',
  'C:\\Program Files\\Steam\\steamapps\\common\\SteamVR',
  'D:\\Steam\\steamapps\\common\\SteamVR',
  'D:\\SteamLibrary\\steamapps\\common\\SteamVR',
  'E:\\Steam\\steamapps\\common\\SteamVR',
  'E:\\SteamLibrary\\steamapps\\common\\SteamVR',
];

/** Clean up folder names read from a file or the registry. Relative ones are
 *  dropped: we load a DLL from the result, never from the working folder. */
function folders(raw: unknown[]): string[] {
  return raw
    .filter((p): p is string => typeof p === 'string' && path.isAbsolute(p))
    .map((p) => path.normalize(p));
}

/** openvrpaths.vrpath → SteamVR root folders ([] if it makes no sense). */
export function parseVrPath(text: string): string[] {
  try {
    const cfg = JSON.parse(text.replace(/^\uFEFF/, '')) as { runtime?: unknown } | null;
    return Array.isArray(cfg?.runtime) ? folders(cfg.runtime) : [];
  } catch {
    return [];
  }
}

/** libraryfolders.vdf → Steam library folders. Reads `"path" "D:\\Games"`
 *  and the older `"1" "D:\\Games"`. The app-size lists in the current format
 *  are number → number too, but those values aren't folders. */
export function parseLibraryFolders(text: string): string[] {
  const lines = text.matchAll(/^[ \t]*"(?:path|\d+)"[ \t]*"((?:\\.|[^"\\\r\n])*)"/gim);
  return folders([...lines].map((m) => (m[1] ?? '').replace(/\\\\/g, '\\')));
}

/** Output of the registry query (one folder per line) → Steam folders. */
export function parseSteamFolders(out: string): string[] {
  const lines = out.replace(/^\uFEFF/, '').split(/\r?\n/);
  return folders(lines.map((l) => l.trim()));
}

// HKCU calls the folder SteamPath, HKLM calls it InstallPath. Without the
// UTF-8 line, folder names like "Spiele-Ü" arrive garbled.
const REGISTRY_QUERY = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
foreach ($k in 'HKLM:\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'HKLM:\\SOFTWARE\\Valve\\Steam', 'HKCU:\\SOFTWARE\\Valve\\Steam') {
  $p = Get-ItemProperty $k -ErrorAction SilentlyContinue
  if ($p.InstallPath) { $p.InstallPath }
  if ($p.SteamPath) { $p.SteamPath }
}
`;

function steamFoldersFromRegistry(): Promise<string[]> {
  return new Promise((resolve) => {
    const p = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', REGISTRY_QUERY],
      { windowsHide: true },
    );
    let out = '';
    const t = setTimeout(() => {
      p.kill();
      resolve([]);
    }, 5000);
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d: string) => (out += d));
    p.on('error', () => {
      clearTimeout(t);
      resolve([]);
    });
    p.on('close', () => {
      clearTimeout(t);
      resolve(parseSteamFolders(out));
    });
  });
}

/** `root` → its bin\win64 folder, or null if openvr_api.dll isn't there. */
async function binDir(root: string): Promise<string | null> {
  const dir = path.join(root, 'bin', 'win64');
  return (await exists(path.join(dir, 'openvr_api.dll'))) ? dir : null;
}

function exists(file: string): Promise<boolean> {
  return fs.access(file).then(
    () => true,
    () => false,
  );
}

function readText(file: string): Promise<string> {
  return fs.readFile(file, 'utf8').catch(() => '');
}

/** What the search looks at; tests swap these for temp folders. */
export interface FinderSources {
  env: NodeJS.ProcessEnv;
  steamFolders: () => Promise<string[]>;
  guesses: string[];
  now: () => number;
}

/** Build a finder with its own cache (the app uses the one below). */
export function createRuntimeFinder(sources: Partial<FinderSources> = {}) {
  const {
    env = process.env,
    steamFolders = steamFoldersFromRegistry,
    guesses = GUESSES,
    now = Date.now,
  } = sources;
  let found: string | null = null;
  let missedAt: number | null = null;
  let running: Promise<string | null> | null = null;
  // Remembered so re-checking a miss only reads files, not the registry.
  let steam: string[] = [];
  let askedAt: number | null = null;

  async function firstOf(roots: string[]): Promise<string | null> {
    for (const root of roots) {
      const dir = await binDir(root);
      if (dir) return dir;
    }
    return null;
  }

  async function search(): Promise<string | null> {
    const trusted: string[] = [];
    if (env.OPENVR_RUNTIME) trusted.push(env.OPENVR_RUNTIME);
    if (env.LOCALAPPDATA) {
      const file = path.join(env.LOCALAPPDATA, 'openvr', 'openvrpaths.vrpath');
      trusted.push(...parseVrPath(await readText(file)));
    }
    const dir = await firstOf(trusted);
    if (dir) return dir;

    // Only now: this starts PowerShell.
    if (!steam.length && (askedAt === null || now() - askedAt >= REGISTRY_TTL_MS)) {
      askedAt = now();
      steam = await steamFolders().catch(() => []);
    }
    const libraries: string[] = [];
    for (const s of steam) {
      const vdf = await readText(path.join(s, 'steamapps', 'libraryfolders.vdf'));
      libraries.push(s, ...parseLibraryFolders(vdf));
    }
    const inLibraries = libraries.map((l) => path.join(l, 'steamapps', 'common', 'SteamVR'));
    return firstOf([...new Set([...inLibraries, ...guesses])]);
  }

  async function check(): Promise<string | null> {
    // Still there? The drive may have been unplugged, or SteamVR moved.
    if (found && (await exists(path.join(found, 'openvr_api.dll')))) return found;
    if (missedAt !== null && now() - missedAt < MISS_TTL_MS) return null;
    found = await search();
    missedAt = found ? null : now();
    return found;
  }

  // Callers arriving during a check share it instead of starting their own.
  return function find(): Promise<string | null> {
    running ??= check().finally(() => {
      running = null;
    });
    return running;
  };
}

const find = createRuntimeFinder();

/** SteamVR's bin\win64 folder (holds openvr_api.dll), or null. */
export async function findRuntimeDir(): Promise<string | null> {
  return process.platform === 'win32' ? find() : null;
}
