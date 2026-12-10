/**
 * Helpers for running the user's own, unmodified command-line tools
 * (Claude Code, Grok Build) safely:
 *  - find the executable without asking the user for a path,
 *  - run it with a *cleaned* environment so a paid API key that happens to be
 *    set on the Mac can never be picked up instead of the subscription login,
 *  - always run it from an empty sandbox folder,
 *  - enforce timeouts.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function findExecutable(name: string, overrideEnv: string, extraDirs: string[] = []): string | null {
  const override = process.env[overrideEnv]?.trim();
  if (override) return isExecutable(override) ? override : null;
  const home = os.homedir();
  const dirs = [
    ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean),
    path.join(home, '.local', 'bin'),
    ...extraDirs.map((d) => d.replace(/^~(?=$|\/)/, home)),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

function isExecutable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * A copy of this process's environment with credential variables removed.
 * `prefixes` removes every variable starting with that text.
 */
export function cleanEnv(names: string[], prefixes: string[] = []): NodeJS.ProcessEnv {
  const env = {} as NodeJS.ProcessEnv;
  for (const [k, v] of Object.entries(process.env)) {
    if (names.includes(k) || prefixes.some((p) => k.startsWith(p))) continue;
    env[k] = v;
  }
  return env;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Run a command to completion (used for short status / version / logout calls). */
export function runCommand(
  cmd: string,
  args: string[],
  opts: { env: NodeJS.ProcessEnv; cwd: string; timeoutMs?: number; input?: string },
): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(cmd, args, { env: opts.env, cwd: opts.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ code: null, stdout: '', stderr: String(err), timedOut: false });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, opts.timeoutMs ?? 20_000);
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.on('error', (err: Error) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: stderr + String(err), timedOut });
    });
    child.on('close', (code: number | null) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
    child.stdin.on('error', () => undefined);
    if (opts.input != null) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}

/** First "1.2.3"-style version in a string. */
export function parseVersion(text: string): string | null {
  return /\b(\d+\.\d+\.\d+)\b/.exec(text)?.[1] ?? null;
}

export function lastLines(text: string, n = 4): string {
  return text.trim().split('\n').slice(-n).join(' ').slice(0, 500);
}
