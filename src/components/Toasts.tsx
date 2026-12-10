'use client';

import { X } from 'lucide-react';
import type { Notice } from '@/hooks/useRoundTable';

export function Toasts({ notices, onDismiss }: { notices: Notice[]; onDismiss: (id: number) => void }) {
  // Always present (so new messages are announced), and usable while a dialog is open:
  // notifications about what you just did in Council settings must stay readable and dismissible.
  return (
    <div
      data-modal-exempt=""
      className="pointer-events-none fixed left-1/2 top-16 z-[60] flex w-[min(92vw,520px)] -translate-x-1/2 flex-col gap-2"
      aria-live="polite"
    >
      {notices.map((n) => (
        <div
          key={n.id}
          role="status"
          className={`pointer-events-auto flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[13px] shadow-xl shadow-black/50 backdrop-blur-md animate-rise ${
            n.level === 'error'
              ? 'border-danger/30 bg-[#2a1614]/90 text-danger'
              : n.level === 'warning'
                ? 'border-amber-300/25 bg-[#241f12]/90 text-amber-100/90'
                : 'border-line-strong bg-raised/90 text-ink-soft'
          }`}
        >
          <span className="flex-1 leading-snug">{n.text}</span>
          <button type="button" onClick={() => onDismiss(n.id)} className="opacity-60 hover:opacity-100" aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
