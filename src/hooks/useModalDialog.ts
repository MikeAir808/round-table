'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { nextIndex, pickReturnTarget, tabbables } from '@/lib/client/focus';

/** Controls that may hold focus while a dialog is open even though they are outside it (the notifications). */
const EXEMPT = '[data-modal-exempt]';

/** Last-resort places to return focus to, in page order (see `data-focus-fallback` in the components). */
export function focusFallbacks(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-focus-fallback]'));
}

/**
 * Makes a panel behave as a modal dialog while `open`:
 *   - focus moves into it (its first control);
 *   - Tab and Shift+Tab stay inside it (the last control wraps to the first);
 *   - Escape closes it;
 *   - focus that lands outside it is brought back;
 *   - on close, focus returns to the control that opened it — or, if that
 *     control is gone, hidden or inert, to the first usable fallback.
 * Making the rest of the page inert (unclickable, unfocusable, hidden from
 * assistive technology) is done by the parent with the `inert` attribute.
 */
export function useModalDialog({
  open,
  panelRef,
  onClose,
  returnFocus,
}: {
  open: boolean;
  panelRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** The control focus should return to. Defaults to whatever had focus when the dialog opened. */
  returnFocus?: () => HTMLElement | null;
}) {
  const close = useRef(onClose);
  const getReturn = useRef(returnFocus);
  useEffect(() => {
    close.current = onClose;
    getReturn.current = returnFocus;
  });

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;
    const active = document.activeElement;
    const opener = getReturn.current?.() ?? (active instanceof HTMLElement && active !== document.body ? active : null);

    const focusInside = (shift = false) => {
      const stops = tabbables(panel);
      (stops[shift ? stops.length - 1 : 0] ?? panel).focus();
    };
    focusInside();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return; // e.g. a menu inside the dialog already handled Escape
      if (e.key === 'Escape') {
        e.preventDefault();
        close.current();
        return;
      }
      if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.target instanceof Element && !panel.contains(e.target) && e.target.closest(EXEMPT)) return;
      e.preventDefault();
      const stops = tabbables(panel);
      if (stops.length === 0) {
        panel.focus();
        return;
      }
      stops[nextIndex(stops.length, stops.indexOf(document.activeElement as HTMLElement), e.shiftKey)].focus();
    };
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target;
      if (!(t instanceof Node) || panel.contains(t)) return;
      if (t instanceof Element && t.closest(EXEMPT)) return;
      focusInside();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn);
      // By now the rest of the page is no longer inert (unless another dialog
      // has just opened, in which case nothing outside it qualifies and the new
      // dialog keeps focus).
      const target = pickReturnTarget<HTMLElement>([opener, ...focusFallbacks()]);
      const active = document.activeElement;
      const focusIsElsewhereInADialog = active instanceof Element && active !== document.body && active.closest('[aria-modal="true"]') && !panel.contains(active);
      if (target && !focusIsElsewhereInADialog) target.focus();
    };
  }, [open, panelRef]);
}
