/**
 * Names and texts as Concept B shows them. Display only.
 */
import { seatLabel, relabel } from '@/lib/client/labels';
import { stripAddressing } from '@/lib/orchestration/recipients';
import type { CouncilSettings, Message } from '@/lib/types';

/** "ChatGPT", "Claude"… (the stored name with the shown label). */
export const authorName = (m: Message): string => seatLabel(m.displayName) || 'Model';

/** "Claude", or "Chairman (ChatGPT)" for the Chairman's answers. */
export const authorTitle = (m: Message): string => (m.role === 'chairman' ? `Chairman (${authorName(m)})` : authorName(m));

/** The question as the person wrote it, without the leading @mentions that the picker added. */
export function questionText(m: Message, settings: CouncilSettings): string {
  return stripAddressing(m.content, settings).trim() || m.content;
}

/** A planner/stored sentence with shown names ("OpenAI" → "ChatGPT"). Pass the real settings, not the shown copy. */
export const shownText = (text: string, settings: CouncilSettings) => relabel(text, settings);

/** Plain one-line excerpt of an answer. */
export function excerpt(text: string, max = 160): string {
  const flat = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#+\s*/gm, '')
    .replace(/[*_`>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat;
}

/** Ctrl or ⌘, for keyboard hints. */
export function modKey(): string {
  if (typeof navigator === 'undefined') return 'Ctrl';
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl';
}
