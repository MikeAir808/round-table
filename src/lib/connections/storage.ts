/**
 * Local storage for subscription connections.
 *
 *   data/credentials/   0700 — OAuth tokens Round Table itself holds (only the
 *                       ChatGPT plan sign-in). Files are 0600, written
 *                       atomically, never sent to the browser or logged.
 *   data/connections/   non-secret state: limit-reached markers, the ChatGPT
 *                       host id, one-time notices.
 *   <temp>/round-table-sandbox-<uid>/
 *                       empty working folders for Claude Code / Grok Build, so
 *                       those tools never run inside a project.
 *
 * Claude Code and Grok Build keep their own logins (macOS Keychain or their
 * own files); Round Table never reads, copies or stores those.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDir } from '../providers/keys';

function ensureDir(dir: string, mode: number): string {
  fs.mkdirSync(dir, { recursive: true, mode });
  try {
    fs.chmodSync(dir, mode);
  } catch {
    /* best effort (e.g. read-only parent) */
  }
  return dir;
}

export const credentialsDir = () => ensureDir(path.join(dataDir(), 'credentials'), 0o700);
export const connectionsDir = () => ensureDir(path.join(dataDir(), 'connections'), 0o700);
/**
 * Empty working folder for Claude Code / Grok Build. It lives in the system
 * temp folder, outside any project, so no project instructions (CLAUDE.md,
 * AGENTS.md — including Round Table's own) are picked up from parent folders.
 */
export const sandboxDir = (name: string) =>
  ensureDir(path.join(os.tmpdir(), `round-table-sandbox-${typeof process.getuid === 'function' ? process.getuid() : 'user'}`, name), 0o700);
export const tmpDir = () => ensureDir(path.join(dataDir(), 'tmp'), 0o700);

export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Atomic owner-only write (temp file + rename). */
export function writePrivateJson(file: string, value: unknown): void {
  ensureDir(path.dirname(file), 0o700);
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

export function removeFile(file: string): void {
  try {
    fs.rmSync(file, { force: true });
  } catch {
    /* ignore */
  }
}

/** Write a private temp file (e.g. a system prompt for a CLI) and return its path. */
export function writePrivateTemp(contents: string, ext = '.txt'): string {
  const file = path.join(tmpDir(), `${randomUUID()}${ext}`);
  fs.writeFileSync(file, contents, { mode: 0o600 });
  return file;
}
