'use client';

import { useSyncExternalStore } from 'react';

/**
 * Whether a CSS media query matches, kept up to date as the window changes.
 * `serverValue` is used for the first render on the server.
 */
export function useMediaQuery(query: string, serverValue = true): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}

/** Wide enough for the desktop layout (rail + panes, tabs at the top). */
export const WIDE = '(min-width: 60rem)';
/** Wide enough to read two answers side by side at a comfortable width. */
export const TWO_PANES = '(min-width: 75rem)';
