/**
 * Focus rules for Round Table's modal dialogs (the Sessions panel on small
 * screens and Council settings). Kept free of React so the rules can be
 * unit-tested without a browser; the real-browser tests live in tests/e2e.
 */

/** Elements that can take keyboard focus (filtered further by `isUsable`). */
const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'summary',
  'iframe',
  '[tabindex]',
  '[contenteditable=""]',
  '[contenteditable="true"]',
].join(',');

/** The parts of an element these rules look at (a real HTMLElement has them all). */
export interface FocusableLike {
  isConnected: boolean;
  tabIndex: number;
  disabled?: boolean;
  closest(selector: string): unknown;
  getClientRects(): { length: number };
  checkVisibility?: (options?: { visibilityProperty?: boolean }) => boolean;
  focus(options?: { preventScroll?: boolean }): void;
}

/**
 * Can this element receive focus right now? It must still be in the page,
 * enabled, shown (not display:none, not inside a closed <details>, not
 * visibility:hidden) and not inside an inert part of the page.
 */
export function isUsable(el: FocusableLike | null | undefined): el is FocusableLike {
  if (!el || !el.isConnected) return false;
  if (el.disabled) return false;
  if (el.closest('[inert]')) return false;
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ visibilityProperty: true });
  return el.getClientRects().length > 0;
}

/** The elements Tab visits inside `container`, in document order. */
export function tabbables(container: ParentNode): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0 && isUsable(el));
}

/**
 * Where Tab (or Shift+Tab) goes inside a dialog with `count` stops when focus
 * is on stop `index` (-1: on none of them, e.g. the dialog itself). Always
 * stays inside: the last stop wraps to the first and the first to the last.
 */
export function nextIndex(count: number, index: number, shift: boolean): number {
  if (count <= 0) return -1;
  if (index < 0 || index >= count) return shift ? count - 1 : 0;
  return shift ? (index - 1 + count) % count : (index + 1) % count;
}

/**
 * Where focus goes when a dialog closes: the first candidate that can still
 * take focus — normally the control that opened the dialog, otherwise a
 * sensible fallback (e.g. when the opener was inside a panel that has closed).
 */
export function pickReturnTarget<T extends FocusableLike>(candidates: (T | null | undefined)[]): T | null {
  for (const c of candidates) if (isUsable(c)) return c;
  return null;
}
