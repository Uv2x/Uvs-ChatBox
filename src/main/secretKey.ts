// The AI key is stored encrypted (by Windows, for this user on this PC), in
// settings.json and in its backups. Anything that copies those files gets
// nothing usable. In memory the key is plain; only what is written changes.

import { safeStorage } from 'electron';
import log from 'electron-log';
import type { AppSettings } from '../shared/types';

/** settings.ai as it is on disk. */
type StoredAi = NonNullable<AppSettings['ai']> & { apiKeySealed?: string };
type Stored = Partial<Omit<AppSettings, 'ai'>> & { ai?: StoredAi };

export interface Vault {
  /** Null when it can't encrypt: the key is then stored as it is. */
  seal(plain: string): string | null;
  /** Null when it can't be decrypted (another PC or Windows user). */
  open(sealed: string): string | null;
}

export const windowsVault: Vault = {
  seal(plain) {
    try {
      if (!safeStorage?.isEncryptionAvailable()) return null;
      return safeStorage.encryptString(plain).toString('base64');
    } catch (e) {
      log.warn('[settings] the AI key could not be encrypted:', (e as Error).message);
      return null;
    }
  },
  open(sealed) {
    try {
      return safeStorage.decryptString(Buffer.from(sealed, 'base64'));
    } catch (e) {
      log.warn('[settings] the AI key could not be decrypted:', (e as Error).message);
      return null;
    }
  },
};

/** Settings as they are written to disk. */
export function sealed(s: Partial<AppSettings>, vault: Vault): Stored {
  if (!s.ai) return s;
  const ai: StoredAi = { ...s.ai };
  delete ai.apiKeySealed;
  const box = ai.apiKey ? vault.seal(ai.apiKey) : null;
  return { ...s, ai: box ? { ...ai, apiKey: '', apiKeySealed: box } : ai };
}

/** Settings read from disk, with the key readable again. */
export function opened(stored: Stored, vault: Vault): Partial<AppSettings> {
  if (!stored.ai?.apiKeySealed) return stored;
  const { apiKeySealed, ...ai } = stored.ai;
  return { ...stored, ai: { ...ai, apiKey: ai.apiKey || (vault.open(apiKeySealed) ?? '') } };
}

/** A settings file's text with a plain key encrypted; the same text when there
 *  is nothing to do. */
export function sealText(raw: string, vault: Vault): string {
  try {
    const s = JSON.parse(raw) as Partial<AppSettings> | null;
    if (!s?.ai?.apiKey) return raw;
    const out = sealed(s, vault);
    return out.ai?.apiKeySealed ? JSON.stringify(out, null, 2) : raw;
  } catch {
    return raw; // damaged: kept as it is
  }
}
