/**
 * Which planner notices Concept B shows. Display only: routing is unchanged.
 *
 * When the whole table is asked, the planner notes every switched-on model it
 * skipped because it can't be called ("Grok was not asked — Not connected").
 * Concept B already shows that on the model's tile, before asking, so the
 * note is not repeated after every question. A model you name yourself
 * (an @mention) still gets its note.
 */
import type { CouncilSettings } from '../types';

/** The seat a "X was not asked — reason" note is about, when that seat can't be called right now. */
export function skippedUnavailableSeat(text: string, settings: CouncilSettings): string | null {
  const m = /^(.+?) was not asked — /.exec(text);
  if (!m) return null;
  const p = settings.participants.find((x) => x.displayName === m[1]);
  return p && settings.unavailable?.[p.id] ? p.id : null;
}

/** Keep a note unless it only repeats that a model you didn't name is not connected. */
export function keepNotice(text: string, settings: CouncilSettings, named: string[] = []): boolean {
  const seat = skippedUnavailableSeat(text, settings);
  return !seat || named.includes(seat);
}
