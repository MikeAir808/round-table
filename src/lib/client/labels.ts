/**
 * Names as the interface shows them. DISPLAY ONLY: the planner, the prompts,
 * saved settings and stored messages keep the configured names and ids.
 *
 * The built-in OpenAI seat is shown as "ChatGPT", the product people know.
 * @OpenAI, @GPT and @ChatGPT all still reach the same seat, exactly as before.
 */
import { getParticipant } from '../council/defaults';
import { parseMentions } from '../orchestration/mentions';
import { mentionTokenFor } from '../orchestration/recipients';
import type { CouncilSettings } from '../types';

const SHOWN_AS: Record<string, string> = { OpenAI: 'ChatGPT' };

/** The name shown for a seat or an answer's author ("OpenAI" → "ChatGPT"; custom names are kept). */
export function seatLabel(name: string | null | undefined): string {
  const n = name ?? '';
  return SHOWN_AS[n] ?? n;
}

/**
 * A copy of the settings carrying the shown names, for functions that only
 * build text (labels, chips, descriptions). Never pass it to a planner.
 */
export function labelSettings(settings: CouncilSettings): CouncilSettings {
  return { ...settings, participants: settings.participants.map((p) => ({ ...p, displayName: seatLabel(p.displayName) })) };
}

/**
 * The handle written into the message box for a seat ("@ChatGPT"): the shown
 * name when the real mention parser maps it to exactly this seat, otherwise
 * the planner's own token. Either way the same seat answers, and the model
 * never sees the handle (leading addresses are removed from what it reads).
 */
export function mentionLabelFor(id: string, settings: CouncilSettings): string {
  const p = getParticipant(settings, id);
  const shown = p ? seatLabel(p.displayName) : '';
  if (p && shown !== p.displayName) {
    const parsed = parseMentions(`@${shown} x`, settings);
    if (parsed.targets.length === 1 && parsed.targets[0] === id && !parsed.table && !parsed.chairman) return shown;
  }
  return mentionTokenFor(id, settings);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Show seat names inside a sentence made by the planner or saved with a
 * message ("Critique OpenAI's response", "OpenAI was not asked — …") with
 * their shown names. "OpenAI API …" (the paid key) is left as it is.
 */
export function relabel(text: string, settings: CouncilSettings): string {
  let out = text;
  for (const p of settings.participants) {
    const shown = seatLabel(p.displayName);
    if (shown === p.displayName || !p.displayName) continue;
    out = out.replace(new RegExp(`\\b${escape(p.displayName)}\\b(?!\\s+API)`, 'g'), shown);
  }
  return out;
}
