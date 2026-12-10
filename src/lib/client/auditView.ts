/**
 * What a Red Team audit result says about its own coverage, from the record
 * kept when it was sent (sentRecord.ts), never from what was planned. So an
 * audit is only called complete when every message it lists went in full.
 * Pure, so it is tested directly.
 */
import { sentView } from './sentRecord';
import type { Message } from '../types';
import { isAudit } from '../orchestration/audit';

export interface AuditCoverageView {
  /** complete: everything listed was sent in full; partial: something was cut or is missing; unrecorded: no reliable record. */
  state: 'running' | 'complete' | 'partial' | 'unrecorded';
  /** Shown next to the model's name, e.g. "Red Team audit · complete". */
  label: string;
  lines: string[];
}

const n = (x: number) => x.toLocaleString('en-US');

export function auditCoverage(m: Message, byId: Map<string, Message>): AuditCoverageView | null {
  if (!isAudit(m) || !m.job?.audit) return null;
  const a = m.job.audit;
  const name = (id: string) => {
    const x = byId.get(id);
    return x ? (x.authorType === 'user' ? (id === a.questionId ? 'your question' : 'your later message') : `${x.displayName ?? 'a model'}'s answer`) : 'a message';
  };
  const lines: string[] = [];
  if (a.coverage === 'separate' || a.retriedFrom === 'separate') lines.push(`One answer per request: this one audited ${a.answerIds.map(name).join(' and ')}.`);

  if (a.critiqueIds.length) {
    lines.push(`Included ${a.critiqueIds.length === 1 ? 'an earlier critique' : `${a.critiqueIds.length} earlier critiques`}, labelled as such: this audit is not independent of ${a.critiqueIds.length === 1 ? 'it' : 'them'}.`);
  } else if (a.priorAudits > 0) {
    lines.push(
      `Audit ${a.priorAudits + 1} of this question. It did not see the earlier ${a.priorAudits === 1 ? 'audit' : 'audits'}, but the same models read the same material, so it is a repeat, not an independent second opinion.`,
    );
  } else {
    lines.push('Earlier critiques: not included.');
  }

  if (m.status === 'waiting' || m.status === 'thinking' || m.status === 'responding') {
    return { state: 'running', label: 'Red Team audit', lines };
  }
  const view = sentView(m, byId);
  if (!view.recorded) return { state: 'unrecorded', label: 'Red Team audit · coverage not recorded', lines };
  const listed = [a.questionId, ...a.evidenceIds, ...a.answerIds, ...a.critiqueIds];
  const rows = new Map(view.rows.map((r) => [r.id, r]));
  const cut = listed.map((id) => rows.get(id)).filter((r): r is NonNullable<typeof r> => !!r && r.sent < r.total);
  const absent = listed.filter((id) => !rows.has(id));
  const answers = a.answerIds.filter((id) => rows.has(id));
  const total = listed.reduce((t, id) => t + (rows.get(id)?.sent ?? 0), 0);
  if (cut.length === 0 && absent.length === 0) {
    lines.unshift(
      `Complete: the question and ${answers.length === 1 ? 'the answer' : `all ${answers.length} answers`}${a.evidenceIds.length ? ', with your later messages,' : ''} were sent in full (${n(total)} characters).`,
    );
    return { state: 'complete', label: 'Red Team audit · complete', lines };
  }
  const parts = [
    ...cut.map((r) => `${name(r.id)}: first ${n(r.sent)} of ${n(r.total)} characters`),
    ...absent.map((id) => `${name(id)}: not sent`),
  ];
  lines.unshift(`Partial: ${parts.join('; ')}. The rest was not audited.`);
  if (a.retriedFrom) {
    lines.splice(1, 0, `Retried as a partial audit, as you chose. It was asked for as ${a.retriedFrom === 'separate' ? 'a complete audit of this answer' : 'a complete audit'}, which by then could no longer be sent.`);
  }
  return { state: 'partial', label: 'Partial Red Team audit', lines };
}
