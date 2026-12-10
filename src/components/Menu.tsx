'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export type MenuItem =
  | {
      type?: 'item';
      label: string;
      hint?: string;
      /** A second, smaller line explaining what the item does (or why it is unavailable). */
      description?: string;
      /** A paid-API warning, shown in its own line in the paid colour. */
      warning?: string | null;
      accent?: string;
      icon?: ReactNode;
      onSelect: () => void;
      disabled?: boolean;
    }
  | { type: 'heading'; label: string }
  | { type: 'divider' };

export interface MenuTriggerProps {
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string;
}

/**
 * Small dependency-free popover menu: opens on click/Enter/Space, moves with
 * the arrow keys, closes with Escape (returning focus to its button) or a click
 * outside, and flips upward near the bottom of the window.
 */
export function Menu({
  trigger,
  items,
  align = 'left',
  label,
  className,
}: {
  trigger: (props: { open: boolean; toggle: () => void; triggerProps: MenuTriggerProps }) => ReactNode;
  items: MenuItem[];
  align?: 'left' | 'right';
  label: string;
  /** Extra classes for the wrapper (e.g. to let the trigger grow in a flex row). */
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [side, setSide] = useState<'left' | 'right'>(align);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  const focusables = () => Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? []);
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) root.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !root.current) return;
    const rect = root.current.getBoundingClientRect();
    setUp(rect.bottom > window.innerHeight - 320);
    // Keep the menu inside the window: open towards the side with room.
    const width = Math.min(340, window.innerWidth - 32);
    if (align === 'left') setSide(rect.left + width > window.innerWidth - 8 ? 'right' : 'left');
    else setSide(rect.right - width < 8 ? 'left' : 'right');
    focusables()[0]?.focus();
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const all = focusables();
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      all[(i + 1) % all.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      all[(i - 1 + all.length) % all.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      all[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      all[all.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div ref={root} className={`relative ${className ?? ''}`} onKeyDown={open ? onKeyDown : undefined}>
      {trigger({
        open,
        toggle: () => setOpen((o) => !o),
        triggerProps: { 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-controls': id },
      })}
      {open && (
        <div
          ref={list}
          id={id}
          role="menu"
          aria-label={label}
          className={`absolute z-40 w-[min(340px,calc(100vw-2rem))] max-h-[min(70dvh,560px)] overflow-y-auto rounded-xl border border-line-strong bg-raised p-1 shadow-2xl shadow-black/60 animate-rise ${
            side === 'right' ? 'right-0' : 'left-0'
          } ${up ? 'bottom-full mb-1.5' : 'top-full mt-1.5'}`}
        >
          {items.map((item, i) => {
            if (item.type === 'divider') return <div key={i} role="separator" className="my-1 h-px bg-line" />;
            if (item.type === 'heading')
              return (
                <div key={i} role="presentation" className="label px-2.5 pb-1 pt-2 text-faint">
                  {item.label}
                </div>
              );
            return (
              <button
                key={i}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  // Focus goes back to the menu's button (a control that still exists); the action may then move it on purpose.
                  close(true);
                  item.onSelect();
                }}
                className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-[14.5px] text-ink-soft transition-colors hover:bg-white/[0.06] hover:text-ink focus-visible:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {item.accent && <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: item.accent }} />}
                {item.icon}
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="flex-1">{item.label}</span>
                    {item.hint && <span className="shrink-0 text-[11.5px] text-faint">{item.hint}</span>}
                  </span>
                  {item.description && <span className="mt-0.5 block text-[13px] leading-snug text-muted">{item.description}</span>}
                  {item.warning && <span className="mt-1 block text-[13px] font-semibold leading-snug text-paid">{item.warning}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
