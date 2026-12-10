/**
 * "Who should answer?" on the ask form: Everyone available, or Choose models
 * (tick boxes), plus the optional Chairman summary. UI state only: every
 * click produces an ordinary RecipientSelection that goes through
 * previewRecipients() and the real planner, so who answers and the request
 * count shown before asking are always the planner's.
 *
 * A pick of nobody is kept as it is (see the routing patch): it blocks asking,
 * or, when the question @mentions a model, it is a conflict to resolve.
 */
import type { RecipientPreview, RecipientSelection } from '../orchestration/recipients';

export interface PickerView {
  mode: 'everyone' | 'selected';
  /** What the tiles show, and the starting point for the next click. */
  shown: RecipientSelection;
}

const NOBODY: RecipientSelection = { everyone: false, members: [], chairman: false };

/**
 * What the tiles show. A pick shows as picked (during a conflict too, because
 * the conflict box compares it with the @mentions). With no pick, the tiles
 * show what the planner will do: the default (everyone), or typed @mentions.
 */
export function pickerView(preview: RecipientPreview, selection: RecipientSelection | null): PickerView {
  const shown = selection ?? preview.conflict?.picked ?? null;
  if (shown) return { mode: shown.everyone ? 'everyone' : 'selected', shown };
  const everyone = preview.everyone && preview.recipients.some((r) => !r.chairman);
  const members = [...new Set(preview.recipients.filter((r) => !r.chairman).map((r) => r.id))];
  return {
    mode: everyone ? 'everyone' : 'selected',
    shown: { everyone, members: everyone ? [] : members, chairman: preview.recipients.some((r) => r.chairman) },
  };
}

/** "Everyone available": every connected model (the Chairman choice is kept). */
export function pickEveryone(view: PickerView, current: RecipientSelection | null): RecipientSelection | null {
  if (view.mode === 'everyone') return current;
  return { everyone: true, members: [], chairman: view.shown.chairman };
}

/** "Choose models": start with nobody ticked (the Chairman choice is kept). */
export function pickSelected(view: PickerView, current: RecipientSelection | null): RecipientSelection | null {
  if (view.mode === 'selected') return current ?? { ...view.shown };
  return { ...NOBODY, chairman: view.shown.chairman };
}

/**
 * Tick or untick one model. Unticking a model while Everyone is on means
 * "everyone except this one"; under Choose models it changes just that model.
 */
export function toggleModel(view: PickerView, id: string, callable: string[]): RecipientSelection {
  const members =
    view.mode === 'everyone'
      ? callable.filter((m) => m !== id)
      : view.shown.members.includes(id)
        ? view.shown.members.filter((m) => m !== id)
        : [...view.shown.members, id];
  return { everyone: false, members, chairman: view.shown.chairman };
}

/** The Chairman summary on or off. */
export function toggleChairman(view: PickerView): RecipientSelection {
  const s = view.shown;
  return { everyone: view.mode === 'everyone', members: view.mode === 'everyone' ? [] : s.members, chairman: !s.chairman };
}

/**
 * The pick as the planner should see it. The Chairman is an extra answer after
 * the chosen models, so "Choose models" with no model ticked is a pick of
 * nobody even while the Chairman switch is on: nothing is sent until a model is
 * ticked (or, with a typed @mention, the conflict is resolved).
 */
export function selectionForPlan(selection: RecipientSelection | null): RecipientSelection | null {
  if (selection && !selection.everyone && selection.members.length === 0) return { ...NOBODY };
  return selection;
}
