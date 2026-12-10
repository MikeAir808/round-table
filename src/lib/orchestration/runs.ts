/**
 * In-process registry of running turns, so the user can stop them and so a
 * conversation can be deleted safely (stop its runs, wait for them to settle,
 * then delete). Stored on globalThis to survive Next.js dev hot reloads.
 */
interface Run {
  controller: AbortController;
  done: Promise<void>;
  resolve: () => void;
}

const g = globalThis as unknown as { __roundTableRuns?: Map<string, Set<Run>> };
const runs = (g.__roundTableRuns ??= new Map());

export function registerRun(conversationId: string): AbortController {
  const controller = new AbortController();
  let resolve!: () => void;
  const done = new Promise<void>((r) => (resolve = r));
  if (!runs.has(conversationId)) runs.set(conversationId, new Set());
  runs.get(conversationId)!.add({ controller, done, resolve });
  return controller;
}

export function finishRun(conversationId: string, controller: AbortController): void {
  const set = runs.get(conversationId);
  if (!set) return;
  for (const run of set) {
    if (run.controller !== controller) continue;
    set.delete(run);
    run.resolve();
  }
  if (set.size === 0) runs.delete(conversationId);
}

export function activeRunCount(conversationId: string): number {
  return runs.get(conversationId)?.size ?? 0;
}

export function stopRuns(conversationId: string): number {
  const set = runs.get(conversationId);
  if (!set) return 0;
  for (const run of set) run.controller.abort(new DOMException('Stopped by user', 'AbortError'));
  return set.size;
}

/**
 * Abort every run for a conversation and wait (up to `timeoutMs`) for them to
 * finish. Returns true if all runs settled in time. Callers must still be safe
 * if a run outlives the timeout — the executor tolerates deleted rows.
 */
export async function stopRunsAndWait(conversationId: string, timeoutMs = 5000): Promise<boolean> {
  const set = runs.get(conversationId);
  if (!set || set.size === 0) return true;
  const pending = [...set].map((r) => r.done);
  stopRuns(conversationId);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), timeoutMs)));
  const settled = await Promise.race([Promise.all(pending).then(() => true as const), timeout]);
  clearTimeout(timer);
  return settled;
}
