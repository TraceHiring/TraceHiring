// Progress mirrors and the `authority` block (specs/m3a-session-authority.md A-14, §3.7): what the SessionDO tells
// Postgres about a session that is not final (at start, at each section close of a package v2 session, at suspension
// and after a suspended session's tail batches), and what both mirror kinds say about time and connectivity. Ids,
// times and counts only: no answer, event, nonce or key. The counters are context only (rule 3, A-8). Pure.
import {
  SessionAuthorityMirror,
  SessionProgressMessage,
  type SessionStateV3,
} from '@trace/shared/contracts/candidate';
import type { ChainHead } from './session-chain-do.js';
import type { Conn } from './session-connectivity.js';
import { iso } from './session-evidence.js';
import { extrasMirror, type Extras } from './session-extras.js';

/** What the mirrors read from the session's meta. */
export interface MirrorSource {
  sessionId: string;
  orgId: string;
  invitationId: string;
  testVersionId: string;
  rulesetVersionId: string;
  consentId: string;
  receiptRef: string;
  state: SessionStateV3;
  startedAt: number;
  deadlineAt: number;
  streamCount: number;
  /** The last session-global gseq. */
  gseqHw: number;
  conn: Conn;
  chain: ChainHead;
  extras?: Extras;
}

export type ProgressKind = 'start' | 'section' | 'suspend' | 'tail';

/** The `authority` block of a progress or final mirror. */
export const authorityOf = (source: MirrorSource): SessionAuthorityMirror => {
  const { conn } = source;
  return SessionAuthorityMirror.parse({
    policyId: conn.policyId,
    creditedSeconds: conn.creditedSeconds,
    creditedResumes: conn.creditedResumes,
    reloginCount: conn.reloginCount,
    amnestyRelogins: conn.amnestyRelogins,
    streamCount: source.streamCount,
    outageCount: conn.outageCount,
    outageSecondsSum: conn.outageSecondsSum,
    outagesNearThreshold: conn.outagesNearThreshold,
    pausedEditRefusals: conn.pausedEditRefusals,
    nonceMismatches: conn.nonceMismatches,
    clockRegressions: conn.clockRegressions,
    chainHead: source.chain.head,
    chainLength: source.chain.length,
    lastEventSeq: source.gseqHw,
    suspendedAt: conn.suspendedAt === null ? null : iso(conn.suspendedAt),
    outages: conn.outages.map((o) => ({
      from: iso(o.from),
      to: iso(o.to),
      seconds: o.seconds,
      credited: o.credited,
      endedBy: o.endedBy,
      servedBefore: o.servedBefore,
    })),
    tails: conn.tails.map((t) => ({ ...t })),
  });
};

/** The ids, pins and times every message names. */
export const identityOf = (source: MirrorSource) => ({
  sessionId: source.sessionId,
  orgId: source.orgId,
  invitationId: source.invitationId,
  testVersionId: source.testVersionId,
  rulesetVersionId: source.rulesetVersionId,
  consentId: source.consentId,
  receiptRef: source.receiptRef,
  startedAt: iso(source.startedAt),
  deadlineAt: iso(source.deadlineAt),
});

/** One progress message (`mirrorSeq` from the session's one counter). Throws for a finished session. */
export const progressMessage = (
  source: MirrorSource,
  kind: ProgressKind,
  mirrorSeq: number,
  /** What a suspended session's message adds. */
  more: Partial<SessionProgressMessage> = {},
): SessionProgressMessage => {
  if (source.state !== 'in_progress' && source.state !== 'suspended_awaiting_reschedule') {
    throw new Error('progress_after_final');
  }
  return SessionProgressMessage.parse({
    v: 1,
    jobKind: 'session_progress',
    mirrorSeq,
    kind,
    ...identityOf(source),
    state: source.state,
    authority: authorityOf(source),
    ...extrasMirror(source.extras),
    ...more,
  });
};
