/**
 * Session titles, generated locally from the first message (no extra API call).
 */
import type { CouncilSettings } from '../types';
import { parseMentions } from './mentions';

export const DEFAULT_TITLE = 'New Table';
const MAX_WORDS = 8;
const MAX_CHARS = 60;

export function titleFromText(text: string, settings: CouncilSettings): string {
  const clean = parseMentions(text, settings).cleanText || text;
  const firstLine = clean.split('\n').find((l) => l.trim())?.trim() ?? '';
  if (!firstLine) return DEFAULT_TITLE;
  const words = firstLine.replace(/[`*_#>]/g, '').split(/\s+/).slice(0, MAX_WORDS);
  let title = words.join(' ');
  if (title.length > MAX_CHARS) title = title.slice(0, MAX_CHARS).replace(/\s+\S*$/, '');
  title = title.replace(/[\s,;:.!?-]+$/, '');
  if (words.length === MAX_WORDS && firstLine.split(/\s+/).length > MAX_WORDS) title += '…';
  return title.charAt(0).toUpperCase() + title.slice(1);
}
