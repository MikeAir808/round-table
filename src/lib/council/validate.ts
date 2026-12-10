/**
 * The single source of truth for "can these settings be saved?". Used by the
 * settings API (authoritative) and by the Settings drawer (to disable Save and
 * explain why before a request is made). Pure — safe on client and server.
 *
 * Chairman policy: a configuration whose Chairman is disabled is *rejected*
 * with a clear message rather than silently re-assigned, so the user always
 * decides who chairs the table.
 */
import { CHAIRMAN_HANDLES, TABLE_HANDLES } from '../orchestration/mentions';
import { retiredReplacement } from '../providers/catalog';
import type { CouncilSettings } from '../types';
import { namesFor } from './defaults';

export function validateSettings(settings: CouncilSettings): string | null {
  const { participants } = settings;
  if (participants.length === 0) return 'The council needs at least one member.';

  const ids = new Set(participants.map((p) => p.id));
  if (ids.size !== participants.length) return 'Seat ids must be unique.';

  if (!participants.some((p) => p.enabled)) return 'At least one council member must be enabled.';

  const chair = participants.find((p) => p.id === settings.chairmanId);
  if (!chair) return 'The Chairman must be a council member.';
  if (!chair.enabled) return `The Chairman (${chair.displayName}) is disabled — enable that member or choose an enabled Chairman.`;

  for (const p of participants) {
    const replacement = retiredReplacement(p.providerId, p.modelId);
    if (replacement) return `${p.displayName}: "${p.modelId}" has been retired by the provider — use "${replacement}" or another current model.`;
  }

  // Names and handles drive @routing, so they must be unambiguous.
  const reserved = new Set([...TABLE_HANDLES, ...CHAIRMAN_HANDLES]);
  const owner = new Map<string, string>();
  for (const p of participants) {
    for (const name of namesFor(p)) {
      const key = name.toLowerCase();
      if (reserved.has(key)) return `"${name}" is reserved (@${key} has a special meaning).`;
      const other = owner.get(key);
      if (other && other !== p.id) return `"${name}" is used by two members — names and handles must be unique.`;
      owner.set(key, p.id);
    }
  }
  return null;
}
