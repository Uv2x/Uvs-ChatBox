// Where the Spotify sign-in is kept: the iPhone's Keychain, through the native
// plugin (native/SecureStorePlugin.swift). In a desktop browser (development
// only) there is none, so it is kept until the page closes.

import { registerPlugin, Capacitor } from '@capacitor/core';

interface SecureStorePlugin {
  get(opts: { key: string }): Promise<{ value?: string }>;
  set(opts: { key: string; value: string }): Promise<void>;
  remove(opts: { key: string }): Promise<void>;
}

const native = registerPlugin<SecureStorePlugin>('SecureStore');
const onPhone = () => Capacitor.getPlatform() !== 'web';

export async function readSecret(key: string): Promise<string | null> {
  if (!onPhone()) return null;
  return (await native.get({ key })).value ?? null;
}

export async function writeSecret(key: string, value: string | null): Promise<void> {
  if (!onPhone()) return;
  if (value === null) await native.remove({ key });
  else await native.set({ key, value });
}
