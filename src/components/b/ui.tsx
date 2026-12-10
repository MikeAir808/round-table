'use client';

/**
 * Small shared pieces of the Concept B interface: model identity (logo slot
 * plus name), status, billing and paid-API warnings, tool scope, and the
 * simulated-mode notice.
 */
import { CircleAlert, CircleCheck, Coins, Info } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { seatBilling } from '@/lib/client/billing';
import type { ToolScope } from '@/lib/client/scope';
import type { Message, ParticipantConfig } from '@/lib/types';

/**
 * Official logo files, once their source and permission are confirmed (see
 * LOGO-ASSETS.md). Until then every model shows the same neutral placeholder
 * and its full name beside it. Files would live in public/logos/.
 */
const OFFICIAL_LOGOS: Record<string, string> = {};

/** The logo slot for a model. Decorative: the model's name is always written beside it. */
export function LogoSlot({ seatId, name, size }: { seatId: string | null; name: string; size?: 'sm' | 'lg' }) {
  const src = seatId ? OFFICIAL_LOGOS[seatId] : undefined;
  if (src) return <img className={`b-logo ${size ?? ''}`} src={src} alt="" aria-hidden />;
  return <span className={`b-logo b-logo-slot ${size ?? ''}`} aria-hidden title={`${name} logo: official file pending`} />;
}

/** The Chairman's mark (a gold diamond). */
export function ChairMark({ size }: { size?: 'sm' | 'lg' }) {
  return (
    <span className={`b-chair ${size ?? ''}`} aria-hidden>
      <svg width="12" height="12" viewBox="0 0 12 12">
        <path d="M6 0.8 11.2 6 6 11.2 0.8 6z" fill="currentColor" />
      </svg>
    </span>
  );
}

/** Identity for an answer's author: the Chairman mark for Chairman answers, otherwise the model's logo slot. */
export function Who({ message, size }: { message: Message; size?: 'sm' | 'lg' }) {
  if (message.role === 'chairman') return <ChairMark size={size} />;
  return <LogoSlot seatId={message.participantId} name={message.displayName ?? ''} size={size} />;
}

export type StatusKind = 'done' | 'writing' | 'waiting' | 'failed' | 'stopped';

export function statusOf(m: Message): { kind: StatusKind; text: string } {
  switch (m.status) {
    case 'finished':
      return { kind: 'done', text: 'Finished' };
    case 'responding':
      return { kind: 'writing', text: 'Writing…' };
    case 'thinking':
      return { kind: 'writing', text: 'Thinking…' };
    case 'waiting':
      return { kind: 'waiting', text: 'Waiting' };
    case 'cancelled':
      return { kind: 'stopped', text: 'Stopped' };
    default:
      return { kind: 'failed', text: "Didn't answer" };
  }
}

export function Status({ message, short = false }: { message: Message; short?: boolean }) {
  const s = statusOf(message);
  const icon =
    s.kind === 'done' ? (
      <CircleCheck size={15} aria-hidden />
    ) : s.kind === 'failed' ? (
      <CircleAlert size={15} aria-hidden />
    ) : (
      <span className={`b-dot ${s.kind === 'writing' ? 'pulse' : ''}`} aria-hidden />
    );
  return (
    <span className={`b-status ${s.kind}`}>
      {icon}
      {short ? <span className="sr-only-b">{s.text}</span> : s.text}
    </span>
  );
}

/** How a seat's requests are paid for, short form ("Your Claude plan" / "Paid API"). */
export function BillingLabel({ seat }: { seat: ParticipantConfig | undefined }) {
  if (!seat) return null;
  const b = seatBilling(seat);
  return (
    <span className={`b-bill ${b.paid ? 'paid' : ''}`} title={b.long}>
      {b.paid ? 'Paid API, billed separately' : b.short}
    </span>
  );
}

/**
 * How an answer was paid for, from what was stored with it. In simulated mode
 * nothing is paid; the label says what the model's setting would have used.
 */
export function MessageBilling({ message, seat }: { message: Message; seat: ParticipantConfig | undefined }) {
  if (message.authorType !== 'model' || !message.billing) return null;
  let paid = message.billing === 'api';
  let text: string;
  if (message.billing === 'mock') {
    const b = seat ? seatBilling(seat) : null;
    paid = !!b?.paid;
    text = b ? `${b.paid ? 'Paid API' : b.short}, simulated` : 'Simulated';
  } else if (message.billing === 'api') text = 'Paid API, billed separately';
  else text = message.providerId ? seatBilling({ billing: 'plan', providerId: message.providerId }).short : 'Your plan';
  return <span className={`b-bill ${paid ? 'paid' : ''}`}>{text}</span>;
}

/** The paid-API warning, shown next to the control that would send the paid requests. */
export function PaidNote({ text, small = false, id }: { text: string | null; small?: boolean; id?: string }) {
  if (!text) return null;
  return (
    <div className={`b-paidbox ${small ? 'sm' : ''}`} role="note" id={id}>
      <Coins size={small ? 15 : 17} aria-hidden />
      <span>{text}</span>
    </div>
  );
}

/** What a tool or action uses: original answers, follow-ups, or both. */
export function ScopeBox({ scope, compact = false }: { scope: ToolScope; compact?: boolean }) {
  return (
    <div className="b-scope">
      <span className="u">{scope.uses}</span>
      {!compact && (
        <dl>
          <dt>Original answers</dt>
          <dd>{scope.answers}</dd>
          <dt>Your follow-ups</dt>
          <dd>{scope.followUps}</dd>
        </dl>
      )}
      {!compact && scope.note && <span>{scope.note}</span>}
    </div>
  );
}

export function Note({ children, warn = false, id }: { children: ReactNode; warn?: boolean; id?: string }) {
  return (
    <div className={`b-note ${warn ? 'warn' : ''}`} id={id}>
      {warn ? <CircleAlert size={16} aria-hidden /> : <Info size={16} aria-hidden />}
      <div>{children}</div>
    </div>
  );
}

export function SimBanner() {
  return (
    <div className="b-sim" role="note">
      <Info size={15} aria-hidden />
      <span className="long">
        <b>Simulated mode.</b> Every answer is sample text. Nothing is sent to any model and nothing is billed, including requests marked Paid API.
      </span>
      <span className="short">
        <b>Simulated.</b> Sample answers; nothing is sent or billed.
      </span>
    </div>
  );
}

/** Accent colour for a model's tile and pane. */
export const accentStyle = (accent: string | undefined): CSSProperties => ({ '--c': accent ?? '#888' }) as CSSProperties;

/** "1 request" / "3 requests" */
export const requestsText = (n: number) => `${n} request${n === 1 ? '' : 's'}`;

/** "A", "A and B", "A, B and C" */
export function listText(xs: string[]): string {
  if (xs.length <= 1) return xs[0] ?? '';
  return `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
}
