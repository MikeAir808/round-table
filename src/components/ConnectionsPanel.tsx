'use client';

import { Check, Copy, ExternalLink, Loader2, RefreshCw, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { STATE_LABEL } from '@/lib/council/availability';
import type { ConnectionId, ConnectionState, ConnectionStatus, SignInProgress } from '@/lib/types';

type Action = 'signin' | 'cancel' | 'signout' | 'check' | 'ack';

const STATE_STYLE: Record<ConnectionState, string> = {
  connected: 'border-emerald-300/40 bg-emerald-300/[0.1] text-emerald-200',
  signin: 'border-sky-300/40 bg-sky-300/[0.1] text-sky-200',
  limit: 'border-amber-300/40 bg-amber-300/[0.1] text-amber-200',
  unavailable: 'border-white/20 bg-white/[0.05] text-muted',
};

const SUPPORT_LABEL: Record<ConnectionStatus['support'], string> = {
  documented: 'Officially supported by OpenAI',
  'personal-use': 'Personal use through your own Claude Code',
  unverified: 'Experimental — not officially supported by xAI',
};

const ACTIVE: SignInProgress['phase'][] = ['starting', 'waiting', 'checking'];

export function StatePill({ state }: { state: ConnectionState }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[12px] font-medium ${STATE_STYLE[state]}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
      {STATE_LABEL[state]}
    </span>
  );
}

function CopyButton({ text, label, copiedLabel = 'Copied' }: { text: string; label: string; copiedLabel?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        });
      }}
      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line-strong px-2.5 text-[12.5px] text-ink-soft hover:text-ink"
    >
      {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />} {copied ? copiedLabel : label}
    </button>
  );
}

function CopyCommand({ command }: { command: string }) {
  return (
    <div className="mt-1 flex items-center gap-1.5 rounded-lg border border-line bg-black/40 px-2.5 py-1.5">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[12.5px] text-ink">{command}</code>
      <CopyButton text={command} label="Copy" />
    </div>
  );
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="mt-2 list-decimal space-y-2 pl-5 text-[13px] leading-snug text-ink-soft marker:text-faint">{children}</ol>;
}

function Button({ children, onClick, primary, disabled }: { children: ReactNode; onClick: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors disabled:opacity-40 ${
        primary ? 'bg-ink text-bg hover:bg-white' : 'border border-line-strong text-ink-soft hover:text-ink'
      }`}
    >
      {children}
    </button>
  );
}

function timeOf(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

const NEW_WINDOW = 'Open a new Terminal window: click Terminal, press ⌘N. (Leave the window that is running Round Table open.)';

/**
 * Live progress of a sign-in started from Round Table: what is happening,
 * the verified link (Open / Copy) once it exists, Cancel, and the result.
 * "Connected" is only ever shown from the tool's own status check.
 */
function SignInProgressBox({ c, provider, onAction, busy }: { c: ConnectionStatus; provider: string; onAction: (a: Action) => void; busy: boolean }) {
  const p = c.signIn;
  // Re-render every few seconds so "no link yet" hints and countdowns stay current.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!p || !ACTIVE.includes(p.phase)) return;
    const t = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, [p]);
  if (!p) return null;
  const active = ACTIVE.includes(p.phase);

  if (!active) {
    // The card's own status line may already say the same thing.
    const message = p.message && !c.detail.includes(p.message) ? p.message : null;
    if (p.phase === 'connected') {
      return message ? (
        <div role="status" className="mt-3 rounded-lg border border-emerald-300/30 bg-emerald-300/[0.07] px-3 py-2 text-[13px] text-emerald-100">
          {message}
        </div>
      ) : null;
    }
    return (
      <div role="status" className="mt-3 rounded-lg border border-amber-300/35 bg-amber-300/[0.07] px-3 py-2.5 text-[13px] text-amber-100">
        {message && <p className="mb-1">{message}</p>}
        <p className="text-[12.5px] text-amber-100/80">
          If a sign-in tab from this attempt is still open, close it — it no longer works. <em>Try again</em> starts a new sign-in with a new link.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => onAction('signin')}>
            <RefreshCw size={13} aria-hidden /> Try again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div role="status" aria-live="polite" className="mt-3 rounded-lg border border-sky-300/30 bg-sky-300/[0.06] px-3 py-2.5 text-[13px] leading-snug text-sky-50">
      {p.phase === 'checking' ? (
        <p className="flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" aria-hidden /> Sign-in finished — checking with {c.id === 'chatgpt' ? 'OpenAI' : 'Claude Code'} that you&rsquo;re signed in…
        </p>
      ) : p.url ? (
        <>
          <p className="font-medium">Approve the sign-in on {provider}&rsquo;s page.</p>
          <p className="mt-1 text-sky-100/85">
            A tab should have opened. If not, open it here. After you approve, this card updates by itself — usually within a few seconds.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <a
              href={p.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-ink px-3 text-[13px] font-medium text-bg hover:bg-white"
            >
              <ExternalLink size={13} aria-hidden /> Open sign-in page
            </a>
            <CopyButton text={p.url} label="Copy link" copiedLabel="Link copied" />
          </div>
          {c.id !== 'chatgpt' && (
            <p className="mt-2 text-[12.5px] text-sky-100/80">
              If the page shows a <strong>code</strong> to copy instead of saying you&rsquo;re signed in, don&rsquo;t paste it anywhere in Round Table —
              click <em>Cancel sign-in</em> and use <em>Sign in with Terminal</em> below.
            </p>
          )}
        </>
      ) : (
        <>
          <p className="flex items-center gap-2">
            <Loader2 size={14} className="animate-spin" aria-hidden />
            {p.noLink
              ? `${c.id === 'claude-code' ? 'Claude Code' : 'Grok Build'} hasn't given Round Table a sign-in page it can open.`
              : `Starting ${c.id === 'claude-code' ? "Claude Code's" : c.id === 'grok-build' ? "Grok Build's" : ''} sign-in…`}
          </p>
          {(p.noLink || p.linkProblem) && (
            <p className="mt-1 text-sky-100/85">
              {p.linkProblem ? `${p.linkProblem} ` : ''}If a browser tab opened by itself, finish there. Otherwise click <em>Cancel sign-in</em> and use{' '}
              <em>Sign in with Terminal</em> below.
            </p>
          )}
        </>
      )}
      {p.phase !== 'checking' && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Button disabled={busy} onClick={() => onAction('cancel')}>
            <X size={13} aria-hidden /> Cancel sign-in
          </Button>
          <span className="text-[12px] text-sky-100/70">Round Table stops waiting at {timeOf(p.endsAt)}.</span>
        </div>
      )}
    </div>
  );
}

/** The complete Terminal route: a fresh sign-in in Terminal, finished in that same Terminal window. */
function TerminalSignIn({ c, defaultOpen, onAction, busy }: { c: ConnectionStatus; defaultOpen: boolean; onAction: (a: Action) => void; busy: boolean }) {
  const active = !!c.signIn && ACTIVE.includes(c.signIn.phase);
  const checking = c.signIn?.phase === 'checking';
  return (
    <details className="group mt-3 rounded-lg border border-line bg-black/20" open={defaultOpen || undefined}>
      <summary className="cursor-pointer list-none px-3 py-2 text-[13px] font-medium text-ink-soft hover:text-ink">
        <span className="mr-1 inline-block transition-transform group-open:rotate-90" aria-hidden>
          ›
        </span>
        Sign in with Terminal instead
      </summary>
      <div className="px-3 pb-3">
        <Steps>
          <li>
            {checking ? (
              'A sign-in just finished here and is being confirmed — wait a few seconds; you may not need Terminal at all.'
            ) : active ? (
              <>
                First cancel the sign-in started here, so the two don&rsquo;t mix:{' '}
                <Button disabled={busy} onClick={() => onAction('cancel')}>
                  Cancel sign-in
                </Button>
              </>
            ) : (
              'Nothing is running here, so you can start in Terminal.'
            )}
          </li>
          <li>{NEW_WINDOW}</li>
          <li>
            Paste this into that window and press Return:
            <CopyCommand command="claude auth login" />
          </li>
          <li>
            Your browser opens Anthropic&rsquo;s page. Sign in with the Claude account that has your plan and approve. If no page opens, use the link{' '}
            <strong>that Terminal window prints</strong> — not a link from Round Table.
          </li>
          <li>
            If the page shows a code, copy it and paste it into <strong>that same Terminal window</strong>, then press Return. Never paste it into
            Round Table.
          </li>
          <li>
            When Terminal says you&rsquo;re signed in, close that window and click <em>Check again</em> here.
          </li>
        </Steps>
        <div className="mt-3">
          <Button disabled={busy} onClick={() => onAction('check')}>
            <RefreshCw size={13} aria-hidden /> Check again
          </Button>
        </div>
      </div>
    </details>
  );
}

function ConnectionCard({
  c,
  busy,
  onAction,
  grokEnabled,
  onToggleGrok,
  mock,
}: {
  mock: boolean;
  c: ConnectionStatus;
  busy: boolean;
  onAction: (id: ConnectionId, action: Action) => void;
  grokEnabled: boolean;
  onToggleGrok: (enabled: boolean) => void;
}) {
  const usable = c.state === 'connected' || c.state === 'limit';
  const signedIn = c.signedIn ?? usable;
  const signingIn = !!c.signIn && ACTIVE.includes(c.signIn.phase);
  const act = (a: Action) => onAction(c.id, a);
  const recovery = !!c.signIn && (['failed', 'timed_out'].includes(c.signIn.phase) || c.signIn.noLink || !!c.signIn.linkProblem);

  return (
    <section aria-label={c.name} className="rounded-2xl border border-line-strong bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="font-serif text-[17px] text-ink">{c.name}</h3>
          <div className="text-[12.5px] text-faint">{SUPPORT_LABEL[c.support]}</div>
        </div>
        <StatePill state={c.state} />
      </div>
      <p className="mt-2.5 text-[13.5px] leading-snug text-ink-soft">{c.detail}</p>

      {c.notice && (
        <div className="mt-3 rounded-lg border border-emerald-300/30 bg-emerald-300/[0.07] p-3 text-[13px] text-emerald-100">
          <div className="font-medium">You&rsquo;re using your ChatGPT plan</div>
          <div className="mt-0.5 text-emerald-100/85">Eligible usage in this app uses your ChatGPT plan. Manage usage in your ChatGPT settings.</div>
          <button type="button" onClick={() => act('ack')} className="mt-2 text-[12.5px] font-medium underline underline-offset-2">
            Got it
          </button>
        </div>
      )}

      {c.conflicts.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-lg border border-amber-300/30 bg-amber-300/[0.06] p-2.5 text-[12.5px] leading-snug text-amber-100">
          {c.conflicts.map((x) => (
            <li key={x}>⚠︎ {x}</li>
          ))}
        </ul>
      )}

      {!mock && c.id !== 'grok-build' && <SignInProgressBox c={c} provider={c.id === 'chatgpt' ? 'OpenAI' : 'Anthropic'} onAction={act} busy={busy} />}

      {/* ---- ChatGPT ---- */}
      {!mock && c.id === 'chatgpt' && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!usable && !signingIn && (
            <Button primary disabled={busy} onClick={() => act('signin')}>
              Continue with ChatGPT
            </Button>
          )}
          {signedIn && (
            <Button disabled={busy} onClick={() => act('signout')}>
              Sign out
            </Button>
          )}
          {c.state === 'limit' && (
            <Button disabled={busy} onClick={() => act('check')}>
              <RefreshCw size={13} aria-hidden /> Check again
            </Button>
          )}
          <a href="https://chatgpt.com" target="_blank" rel="noopener noreferrer" className="text-[12.5px] text-muted underline underline-offset-2 hover:text-ink">
            Manage usage (ChatGPT → Settings → Usage)
          </a>
        </div>
      )}

      {/* ---- Claude ---- */}
      {!mock && c.id === 'claude-code' && (
        <>
          {c.action === 'install' && (
            <Steps>
              <li>
                {NEW_WINDOW} Then paste this line there and press Return:
                <CopyCommand command="curl -fsSL https://claude.ai/install.sh | bash" />
              </li>
              <li>When it finishes, close that extra window and click Check again below.</li>
              <li>Then click &ldquo;Sign in with your Claude account&rdquo; and sign in on Anthropic&rsquo;s page.</li>
            </Steps>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {c.state === 'signin' && !signingIn && (
              <Button primary disabled={busy} onClick={() => act('signin')}>
                Sign in with your Claude account
              </Button>
            )}
            {signedIn && !signingIn && (
              <Button disabled={busy} onClick={() => act('signout')}>
                Sign out of Claude Code
              </Button>
            )}
            <Button disabled={busy || signingIn} onClick={() => act('check')}>
              <RefreshCw size={13} aria-hidden /> Check again
            </Button>
          </div>
          {c.state === 'signin' && !signingIn && (
            <p className="mt-2 text-[12.5px] leading-snug text-faint">
              The button runs Claude Code&rsquo;s own sign-in and opens Anthropic&rsquo;s page. Round Table never sees your Claude password, and never
              accepts sign-in codes.
            </p>
          )}
          {signedIn && !signingIn && (
            <p className="mt-2 text-[12.5px] leading-snug text-faint">Signing out here signs Claude Code out on this whole Mac, including in Terminal.</p>
          )}
          {c.action !== 'install' && !usable && <TerminalSignIn c={c} defaultOpen={recovery} onAction={act} busy={busy} />}
        </>
      )}

      {/* ---- Grok ---- */}
      {!mock && c.id === 'grok-build' && (
        <>
          <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-black/20 p-2.5">
            <input type="checkbox" className="mt-1" checked={grokEnabled} onChange={(e) => onToggleGrok(e.target.checked)} />
            <span className="text-[13px] leading-snug text-ink-soft">
              Try the experimental Grok Build connection <span className="text-faint">(off by default — leave it off unless you want to experiment)</span>.
              <span className="mt-0.5 block text-[12.5px] text-faint">
                xAI does not document whether using Grok Build from another app counts against SuperGrok. Round Table never uses an xAI API key, but
                check your Grok usage page after trying it.
              </span>
            </span>
          </label>
          {grokEnabled && c.action === 'install' && (
            <Steps>
              <li>
                {NEW_WINDOW} Then paste this line there and press Return:
                <CopyCommand command="curl -fsSL https://x.ai/cli/install.sh | bash" />
              </li>
              <li>
                Then, in that same extra window, type <code className="font-mono text-ink">grok login</code>, press Return, and sign in with your Grok
                account in the browser.
              </li>
              <li>Come back here and click Check again.</li>
            </Steps>
          )}
          {grokEnabled && c.signIn && (
            <div role="status" className="mt-3 rounded-lg border border-line-strong bg-black/20 px-3 py-2 text-[13px] text-ink-soft">
              {ACTIVE.includes(c.signIn.phase) ? 'Grok Build’s sign-in is running — finish it in the browser, or cancel it.' : c.signIn.message}
            </div>
          )}
          {grokEnabled && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {c.state === 'signin' && !signingIn && (
                <Button primary disabled={busy} onClick={() => act('signin')}>
                  Sign in with your Grok account
                </Button>
              )}
              {signingIn && (
                <Button disabled={busy} onClick={() => act('cancel')}>
                  <X size={13} aria-hidden /> Cancel sign-in
                </Button>
              )}
              {signedIn && !signingIn && (
                <Button disabled={busy} onClick={() => act('signout')}>
                  Sign out of Grok Build
                </Button>
              )}
              <Button disabled={busy || signingIn} onClick={() => act('check')}>
                <RefreshCw size={13} aria-hidden /> Check again
              </Button>
            </div>
          )}
        </>
      )}

      {c.toolVersion && <div className="mt-2 text-[12px] text-faint">Tool version {c.toolVersion}</div>}
    </section>
  );
}

export function ConnectionsPanel({
  connections,
  onAction,
  grokEnabled,
  onToggleGrok,
  mockMode,
}: {
  connections: ConnectionStatus[];
  onAction: (id: ConnectionId, action: Action) => Promise<unknown>;
  grokEnabled: boolean;
  onToggleGrok: (enabled: boolean) => void;
  mockMode: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const run = (id: ConnectionId, action: Action) => {
    if (action === 'signout' && !confirm('Sign out? You can sign in again at any time.')) return;
    setBusy(true);
    onAction(id, action).finally(() => setBusy(false));
  };
  return (
    <section aria-labelledby="subscriptions-heading" className="space-y-3">
      <div>
        <h2 id="subscriptions-heading" className="label text-gold">
          Your subscriptions
        </h2>
        <p className="mt-1 text-[13px] leading-snug text-muted">
          Round Table uses the plans you already pay for. It never switches to paid API billing by itself. Before asking questions, make sure paid
          extras (ChatGPT credits after a limit, Claude extra usage, Grok Auto Top Up) are off in each provider&rsquo;s Usage settings — Round Table
          can&rsquo;t see those.
        </p>
      </div>
      {mockMode && (
        <div className="rounded-lg border border-amber-300/30 bg-amber-300/[0.06] px-3 py-2 text-[12.5px] text-amber-100">
          Mock mode is on: answers are simulated and no account is used.
        </div>
      )}
      {connections.map((c) => (
        <ConnectionCard key={c.id} c={c} busy={busy} onAction={run} grokEnabled={grokEnabled} onToggleGrok={onToggleGrok} mock={mockMode} />
      ))}
    </section>
  );
}
