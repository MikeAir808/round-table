/**
 * Server-side API key storage.
 *
 * Resolution order per provider:
 *   1. environment variable (.env.local) — recommended
 *   2. data/secrets.json — written when keys are entered in Settings
 *
 * secrets.json is created with 0600 permissions, lives in the git-ignored
 * data/ directory, and its contents are never sent to the browser: the client
 * only receives "configured / source / last four characters".
 */
import fs from 'node:fs';
import path from 'node:path';
import { PROVIDER_CATALOG } from './catalog';
import type { ProviderId } from '../types';

type KeyedProvider = Exclude<ProviderId, 'mock'>;

export function dataDir(): string {
  return process.env.ROUND_TABLE_DATA_DIR || path.join(process.cwd(), 'data');
}

function secretsPath(): string {
  return path.join(dataDir(), 'secrets.json');
}

function readSecrets(): Partial<Record<KeyedProvider, string>> {
  try {
    const raw = fs.readFileSync(secretsPath(), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSecrets(secrets: Partial<Record<KeyedProvider, string>>): void {
  fs.mkdirSync(dataDir(), { recursive: true });
  const file = secretsPath();
  fs.writeFileSync(file, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

export function getApiKey(providerId: ProviderId): string | null {
  if (providerId === 'mock') return 'mock';
  const env = process.env[PROVIDER_CATALOG[providerId].envVar]?.trim();
  if (env) return env;
  return readSecrets()[providerId]?.trim() || null;
}

export function keyStatus(providerId: KeyedProvider): {
  configured: boolean;
  source: 'env' | 'local' | null;
  hint: string | null;
} {
  const env = process.env[PROVIDER_CATALOG[providerId].envVar]?.trim();
  const key = env || readSecrets()[providerId]?.trim();
  if (!key) return { configured: false, source: null, hint: null };
  return { configured: true, source: env ? 'env' : 'local', hint: `…${key.slice(-4)}` };
}

export function setLocalApiKey(providerId: KeyedProvider, key: string | null): void {
  const secrets = readSecrets();
  if (key && key.trim()) secrets[providerId] = key.trim();
  else delete secrets[providerId];
  writeSecrets(secrets);
}

/** Every configured key value — used to scrub secrets from error messages. */
export function allKeyValues(): string[] {
  const out: string[] = [];
  for (const id of Object.keys(PROVIDER_CATALOG) as KeyedProvider[]) {
    const k = getApiKey(id);
    if (k && k.length > 8) out.push(k);
  }
  return out;
}

const extraSecretSources: (() => string[])[] = [];

/** Other modules holding secrets (e.g. ChatGPT OAuth tokens) register here so they are scrubbed too. */
export function registerSecretSource(fn: () => string[]): void {
  if (!extraSecretSources.includes(fn)) extraSecretSources.push(fn);
}

/** Remove anything that looks like a secret from a string before logging/persisting it. */
export function scrubSecrets(text: string): string {
  let out = text;
  const known = [...allKeyValues()];
  for (const fn of extraSecretSources) {
    try {
      known.push(...fn());
    } catch {
      /* ignore */
    }
  }
  for (const k of known) if (k && k.length > 8) out = out.split(k).join('[redacted]');
  return out
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{8,})\b/g, '[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{12,}/gi, '$1 [redacted]');
}
