'use client';

/**
 * The Follow-ups tab and the Combine & challenge tab of a question.
 */
import { Gavel, Layers, ShieldAlert, ShieldCheck, Sparkles, Swords } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { paidWarning } from '@/lib/client/billing';
import { seatLabel } from '@/lib/client/labels';
import type { QuestionView } from '@/lib/client/questions';
import { describeMaterial, TOOL_SCOPE, toolMaterial, type ScopeKey } from '@/lib/client/scope';
import { getChairman } from '@/lib/council/defaults';
import { AUDIT_LABEL, AUDIT_MEANING, describeAudit } from '@/lib/orchestration/action-info';
import { describeCouncilActions } from '@/lib/orchestration/action-info';
import { NEARBY_WINDOW } from '@/lib/orchestration/context';
import type { AuditCoverage, Message } from '@/lib/types';
import { ExchangeView } from './Answer';
import { useB } from './BContext';
import { authorName, authorTitle, shownText } from './names';
import { ChairMark, listText, Note, PaidNote, requestsText, ScopeBox } from './ui';

// ---------------------------------------------------------------------------
// Follow-ups
// ---------------------------------------------------------------------------

export function FollowUpsPanel({ q }: { q: QuestionView }) {
  const { messagesById, showTab } = useB();
  return (
    <div className="b-scroll" tabIndex={-1} data-scroll="followups">
      <div className="b-col">
        <h2>Follow-ups</h2>
        <p className="intro">
          A follow-up goes only to the model it is addressed to (normally the one whose answer you follow up), with that answer attached. It stays in this
          conversation: later questions and tools can include follow-ups among the {NEARBY_WINDOW} recent messages they receive, and the Chairman&apos;s tools
          read everything after the question.
        </p>
        {q.followUps.length === 0 ? (
          <div style={{ marginTop: 18 }}>
            <Note>
              No follow-ups on this question yet. Use <b>Follow up with …</b> under an answer to ask that model more.{' '}
              <button type="button" className="b-link" onClick={() => showTab('answers')}>
                Go to the answers
              </button>
            </Note>
          </div>
        ) : (
          <div style={{ marginTop: 22 }}>
            {q.followUps.map(({ request, responses }) => {
              const parent = request.parentMessageId ? messagesById.get(request.parentMessageId) : undefined;
              const to = listText(responses.map(authorTitle)) || 'nobody';
              const own = responses.length === 1 && parent && responses[0].participantId === parent.participantId;
              const whose = own ? 'its' : parent ? `${authorName(parent)}'s` : '';
              const about = parent
                ? parent.authorType === 'user'
                  ? 'about your earlier message'
                  : parent.requestMessageId === q.question.id
                    ? `about ${whose} answer`
                    : `about ${whose} reply`
                : '';
              return (
                <ExchangeView
                  key={request.id}
                  request={request}
                  responses={responses}
                  title={
                    <>
                      <b>You</b>
                      <span>
                        to {to} {about}
                      </span>
                    </>
                  }
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Combine & challenge
// ---------------------------------------------------------------------------

const ICONS: Record<string, ReactNode> = {
  synthesize: <Sparkles size={18} aria-hidden />,
  debate: <Swords size={18} aria-hidden />,
  consensus: <Layers size={18} aria-hidden />,
  redteam: <ShieldAlert size={18} aria-hidden />,
  verdict: <Gavel size={18} aria-hidden />,
};

const num = (x: number) => x.toLocaleString('en-US');

/**
 * Red Team: audit the answers. Says before anything is sent who is asked, how many requests that
 * is, and exactly what each request carries; when one complete request would be too long, it
 * says so and offers the two honest alternatives instead of sending a cut "complete" audit.
 */
function AuditCard() {
  const { settings, messages, mockMode, busy, act } = useB();
  const [critiques, setCritiques] = useState(false);
  const d = useMemo(() => describeAudit(messages, settings, busy, { critiques, coverage: 'complete' }), [messages, settings, busy, critiques]);
  const partial = useMemo(
    () => (d.fits ? null : describeAudit(messages, settings, busy, { critiques, coverage: 'partial' })),
    [d.fits, messages, settings, busy, critiques],
  );
  const run = (coverage: AuditCoverage) => act({ kind: 'redteam', target: 'answers', critiques, coverage });
  const who = listText(d.recipients.map((r) => seatLabel(r.name)));
  const paid = d.recipients.length ? paidWarning(d.recipients.map((r) => r.id), settings, mockMode) : null;
  const main = d.items.filter((i) => i.kind !== 'critique');
  const earlier = d.items.filter((i) => i.kind === 'critique');
  const earlierChars = earlier.reduce((t, i) => t + i.chars, 0);
  const tooLong = !d.fits && !busy && d.questionNumber !== null;
  const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  return (
    <section className="b-tcard audit" aria-labelledby="tool-audit">
      <h3 className="t" id="tool-audit">
        <ShieldCheck size={18} aria-hidden /> {AUDIT_LABEL}
        {d.available && <span className="reqs">{requestsText(d.requests)}</span>}
      </h3>
      <p className="d">{AUDIT_MEANING}</p>
      {d.questionNumber !== null && (
        <div className="b-scope" id="tool-audit-scope">
          <span className="u">Each reviewer is sent, from question {d.questionNumber} only:</span>
          <ul className="b-auditlist">
            {main.map((i) => (
              <li key={i.id}>
                {shownText(i.label, settings)}: {num(i.chars)} characters, <b>complete</b>
              </li>
            ))}
            {d.missing.map((name) => (
              <li key={name}>{shownText(name, settings)} has no finished answer to this question: nothing of theirs to audit.</li>
            ))}
          </ul>
          {earlier.length > 0 ? (
            <>
              <label className="b-check">
                <input type="checkbox" checked={critiques} onChange={(e) => setCritiques(e.target.checked)} disabled={busy} />
                <span>
                  Also include the {plural(earlier.length, 'earlier critique or Red Team result', 'earlier critiques and Red Team results')} on this question ({num(earlierChars)}{' '}
                  characters), each labelled as an earlier critique
                </span>
              </label>
              <span>
                {critiques
                  ? 'Included: the reviewers see them, so this audit is not independent of them.'
                  : "Not included: the reviewers don't see them."}
              </span>
            </>
          ) : (
            <span>No earlier critiques on this question.</span>
          )}
          <span>
            In all about {num(d.total)} characters per request. One request can carry up to {num(d.budget)}.
          </span>
        </div>
      )}
      {d.priorAudits > 0 && (
        <p className="w">
          This question has been audited {d.priorAudits === 1 ? 'once' : `${d.priorAudits} times`} before.{' '}
          {critiques
            ? 'Its results are among the earlier critiques included above, so this audit is not an independent second opinion.'
            : "This audit doesn't see the earlier results, but the same models read the same material: it is a repeat, not an independent second opinion."}
        </p>
      )}
      <p className="w" id="tool-audit-why">
        {d.available ? (
          <>
            Asks <b>{who}</b>. {requestsText(d.requests)}. Nothing is cut.
          </>
        ) : tooLong ? (
          <>Asks {who ? <b>{who}</b> : 'the models'}.</>
        ) : (
          shownText(d.reason ?? 'Not available right now.', settings)
        )}
      </p>
      {tooLong && (
        <Note warn id="tool-audit-long">
          {shownText(d.reason ?? '', settings)}
          {partial && (
            <ul className="b-auditlist">
              {partial.items
                .filter((i) => i.included && i.sent < i.chars)
                .map((i) => (
                  <li key={i.id}>
                    A partial audit would send {shownText(i.label.replace(/^Your /, 'your '), settings)}: first {num(i.sent)} of {num(i.chars)} characters.
                  </li>
                ))}
            </ul>
          )}
        </Note>
      )}
      <PaidNote text={paid} small id="tool-audit-paid" />
      <div className="act">
        {!tooLong ? (
          <button
            type="button"
            className="b-btn line sm"
            aria-disabled={d.available ? undefined : true}
            aria-describedby={`tool-audit-why${paid ? ' tool-audit-paid' : ''}`}
            onClick={() => d.available && run('complete')}
          >
            {d.available ? `Run ${AUDIT_LABEL}` : 'Not available yet'}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="b-btn line sm"
              aria-disabled={d.separate.possible ? undefined : true}
              aria-describedby={`tool-audit-long${paid ? ' tool-audit-paid' : ''}`}
              title={d.separate.reason ?? undefined}
              onClick={() => d.separate.possible && run('separate')}
            >
              Audit each answer separately ({requestsText(d.separate.requests)}, each complete)
            </button>
            <button
              type="button"
              className="b-btn line sm"
              aria-describedby={`tool-audit-long${paid ? ' tool-audit-paid' : ''}`}
              onClick={() => run('partial')}
            >
              Run a partial audit ({requestsText(d.partial.requests)}, cut to fit, labelled partial)
            </button>
            {!d.separate.possible && d.separate.reason && <span className="w">{shownText(d.separate.reason, settings)}</span>}
          </>
        )}
      </div>
    </section>
  );
}

function resultTitle(request: Message, q: QuestionView, settings: Parameters<typeof shownText>[1]): ReactNode {
  if (request.id === q.question.id) {
    return (
      <>
        <b>Chairman summary</b>
        <span>asked together with the question</span>
      </>
    );
  }
  return (
    <>
      <b>You started</b>
      <span>{shownText(request.content, settings)}</span>
    </>
  );
}

export function CombinePanel({ q }: { q: QuestionView }) {
  const { settings, messages, mockMode, busy, act, openQuestion, openSettings, questions } = useB();
  const material = useMemo(() => toolMaterial(messages), [messages]);
  const tools = useMemo(() => describeCouncilActions(messages, settings, busy), [messages, settings, busy]);
  const chair = getChairman(settings);
  const here = material.questionId === q.question.id;
  const anchorQ = material.questionId ? questions.find((x) => x.question.id === material.questionId) : null;

  return (
    <div className="b-scroll" tabIndex={-1} data-scroll="combine">
      <div className="b-col" style={{ maxWidth: 1000 }}>
        <h2>Combine or challenge the answers</h2>
        <p className="intro">Nothing runs until you choose a tool. Each one says who it asks, how many requests that is, and what it reads. Results appear below.</p>

        <div style={{ marginTop: 16 }}>
          {!material.questionId ? (
            <Note>Ask two or more models a question first. These tools work on a round of independent answers.</Note>
          ) : here ? (
            <Note>
              <b>These tools work on this question.</b> {describeMaterial(material)}
            </Note>
          ) : (
            <Note>
              {anchorQ && anchorQ.number > q.number ? (
                <>
                  The tools work on the newest round of answers, <b>question {anchorQ.number}</b>. To use them on this question, ask it again as a new question.
                </>
              ) : (
                <>
                  This question is not a round of independent answers (it went to one model, or was addressed by @mention). The tools work on <b>question {anchorQ?.number}</b>, and the Chairman tools also read this question and its answers as part of what came after it.
                </>
              )}{' '}
              <button type="button" className="b-link" onClick={() => material.questionId && openQuestion(material.questionId, 'combine')}>
                Open question {anchorQ?.number}
              </button>
            </Note>
          )}
        </div>

        {here && (
          <div className="b-tools">
            {tools.map((t) => {
              const paid = t.available ? paidWarning(t.recipients.map((r) => r.id), settings, mockMode) : null;
              const who = listText(t.recipients.map((r) => (r.chairman ? `the Chairman (${seatLabel(r.name)})` : seatLabel(r.name))));
              const scope = TOOL_SCOPE[t.key as ScopeKey];
              const reasonId = `tool-${t.key}-why`;
              return (
                <section key={t.key} className={`b-tcard ${t.available ? '' : 'na'}`} aria-labelledby={`tool-${t.key}`}>
                  <h3 className="t" id={`tool-${t.key}`}>
                    {ICONS[t.key]} {t.label}
                    {t.available && <span className="reqs">{requestsText(t.requests)}</span>}
                  </h3>
                  <p className="d">
                    {shownText(t.meaning, settings)}
                    {t.note ? ` ${shownText(t.note, settings)}` : ''}
                  </p>
                  {scope && <ScopeBox scope={scope} />}
                  <p className="w" id={reasonId}>
                    {t.available ? (
                      <>
                        Asks <b>{who}</b>. {requestsText(t.requests)}.
                      </>
                    ) : (
                      shownText(t.reason ?? 'Not available right now.', settings)
                    )}
                  </p>
                  <PaidNote text={paid} small id={`tool-${t.key}-paid`} />
                  <div className="act">
                    <button
                      type="button"
                      className="b-btn line sm"
                      aria-disabled={t.available ? undefined : true}
                      aria-describedby={`${reasonId}${paid ? ` tool-${t.key}-paid` : ''}`}
                      onClick={() => t.available && act(t.action)}
                    >
                      {t.available ? `Run ${t.label}` : 'Not available yet'}
                    </button>
                  </div>
                </section>
              );
            })}
            <AuditCard />
            <section className="b-tcard chair" aria-labelledby="tool-chair">
              <h3 className="t" id="tool-chair">
                <ChairMark size="sm" /> Who is the Chairman?
              </h3>
              <p className="d">
                {chair
                  ? `${seatLabel(chair.displayName)} writes Synthesize, Consensus and Final Verdict. It is one of your models, not an extra one.`
                  : 'No Chairman can answer right now, so Synthesize, Consensus and Final Verdict are unavailable.'}
              </p>
              <div className="act">
                <button type="button" className="b-btn quiet sm" style={{ paddingLeft: 0 }} onClick={(e) => openSettings(e.currentTarget)}>
                  Change in Settings
                </button>
              </div>
            </section>
          </div>
        )}

        <div className="b-results">
          <h3>Results for this question</h3>
          {q.results.length === 0 ? (
            <p className="b-empty">No results yet.</p>
          ) : (
            <div style={{ marginTop: 14 }}>
              {q.results.map(({ request, responses }) => (
                <ExchangeView
                  key={request.id}
                  request={request}
                  responses={responses}
                  title={resultTitle(request, q, settings)}
                  showRequest={false}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
