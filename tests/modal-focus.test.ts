/**
 * The focus rules behind the modal dialogs (src/lib/client/focus.ts). The
 * same behaviour is checked end to end in a real browser by
 * tests/e2e/dialogs.e2e.mjs (`npm run test:e2e`).
 */
import { describe, expect, it } from 'vitest';
import { isUsable, nextIndex, pickReturnTarget, type FocusableLike } from '../src/lib/client/focus';

function el(name: string, over: Partial<FocusableLike> & { inert?: boolean; visible?: boolean } = {}): FocusableLike & { name: string } {
  const { inert = false, visible = true, ...rest } = over;
  return {
    name,
    isConnected: true,
    tabIndex: 0,
    disabled: false,
    closest: (sel: string) => (sel === '[inert]' && inert ? {} : null),
    getClientRects: () => ({ length: visible ? 1 : 0 }),
    checkVisibility: () => visible,
    focus: () => undefined,
    ...rest,
  };
}

describe('Tab inside a dialog never leaves it', () => {
  it('Tab on the last control wraps to the first (the audit case: Council settings → Open sessions)', () => {
    expect(nextIndex(3, 2, false)).toBe(0);
  });
  it('Shift+Tab on the first control wraps to the last', () => {
    expect(nextIndex(3, 0, true)).toBe(2);
  });
  it('moves one step otherwise', () => {
    expect(nextIndex(5, 1, false)).toBe(2);
    expect(nextIndex(5, 3, true)).toBe(2);
  });
  it('from the dialog itself (no control focused) Tab goes to the first control and Shift+Tab to the last', () => {
    expect(nextIndex(4, -1, false)).toBe(0);
    expect(nextIndex(4, -1, true)).toBe(3);
  });
  it('a single control keeps focus; no controls means nothing to move to', () => {
    expect(nextIndex(1, 0, false)).toBe(0);
    expect(nextIndex(1, 0, true)).toBe(0);
    expect(nextIndex(0, -1, false)).toBe(-1);
  });
});

describe('where focus returns when a dialog closes', () => {
  it('the opener, when it can still take focus', () => {
    const opener = el('Council settings');
    expect(pickReturnTarget([opener, el('Open sessions')])).toBe(opener);
  });

  it('skips an opener that is gone, hidden, disabled or inert, and uses the first usable fallback', () => {
    const goneOpener = el('Council settings (inside the closed Sessions panel)', { isConnected: false });
    const hiddenDesktopButton = el('sidebar Council settings', { visible: false });
    const disabled = el('disabled', { disabled: true });
    const inert = el('behind another dialog', { inert: true });
    const openSessions = el('Open sessions');
    expect(pickReturnTarget([goneOpener, hiddenDesktopButton, disabled, inert, openSessions])?.name).toBe('Open sessions');
  });

  it('returns nothing while everything outside is inert (another dialog has just opened and keeps focus)', () => {
    expect(pickReturnTarget([el('Open sessions', { inert: true }), el('Message', { inert: true })])).toBeNull();
  });

  it('falls back to layout boxes where checkVisibility is not available', () => {
    expect(isUsable(el('old browser', { checkVisibility: undefined }))).toBe(true);
    expect(isUsable(el('old browser, hidden', { checkVisibility: undefined, getClientRects: () => ({ length: 0 }) }))).toBe(false);
    expect(isUsable(null)).toBe(false);
  });
});
