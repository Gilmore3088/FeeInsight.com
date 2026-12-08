// Hamilton's sources rule: plain code, no model. An institution's fees are published from its fee
// schedules: its consumer fee schedule and its business fee schedule, or one combined schedule.
// These are the documents labelled primary (Magellan labels at most one per audience; a person's
// supplied file is labelled from its manifest). An institution that publishes no schedule, only fee
// pages (product pages, rate sheets, FAQs, pages built by scripts), is published from all of them.
// Fees Darwin kept from an institution's other documents are set aside with the reason
// `not_a_schedule`: listed in the run, never published. James decided this on 2026-12-08; rules
// are in docs/hamilton.md, "Schedules first".
//
// The choice reads only the documents' labels, never the fees read from them, so Deming can cut
// the answer key to the same documents before scoring (src/deming/scope.ts).

import { markTwins, type Verdict } from '../darwin/check.ts';
import type { DocumentInfo } from './rule.ts';

export const PUBLISH_SOURCES_VERSION = 'publish-sources-1';

/** Where one institution's fees are published from, and why. */
export interface InstitutionSources {
  institutionId: number;
  /** schedules: its fee schedules exist and only they publish. pages: it has no schedule, so every
   * document of it publishes. */
  basis: 'schedules' | 'pages';
  documents: number[];             // documents its fees are published from
  setAside: number[];              // its other documents: their kept fees are not published
}

/** A kept fee that is not published because a schedule of its institution exists and it is not on one. */
export interface SetAsideFee { reason: 'not_a_schedule'; verdict: Verdict }

export interface PublishSourcesResult {
  institutions: InstitutionSources[];
  /** Every verdict except the set-aside fees, with Darwin's twin and reprint rule applied to them
   * alone, so a fee printed on two published documents is published once. */
  published: Verdict[];
  setAside: SetAsideFee[];
}

const isSchedule = (d: DocumentInfo) => d.role === 'primary';
/** Never a fee source: loan, mortgage and trust material, or a replaced version. */
const isNotASource = (d: DocumentInfo) => d.role === 'out_of_scope' || d.role === 'superseded';

/** Each institution's publishing documents, from the documents' labels alone. Casebook texts are
 * tests: they choose nothing. */
export function publishingDocuments(docs: Record<string, DocumentInfo>): InstitutionSources[] {
  const byInst = new Map<number, number[]>();
  for (const [id, d] of Object.entries(docs)) {
    if (d.origin === 'casebook') continue;
    byInst.set(d.institutionId, [...(byInst.get(d.institutionId) ?? []), Number(id)]);
  }
  return [...byInst.entries()].sort((a, b) => a[0] - b[0]).map(([institutionId, ids]) => {
    const sorted = [...ids].sort((a, b) => a - b);
    const schedules = sorted.filter((id) => isSchedule(docs[String(id)]));
    const documents = schedules.length ? schedules : sorted.filter((id) => !isNotASource(docs[String(id)]));
    return {
      institutionId, basis: schedules.length ? 'schedules' : 'pages', documents,
      setAside: sorted.filter((id) => !documents.includes(id)),
    };
  });
}

/** Sets aside every kept fee on a document that does not publish. Takes Darwin's verdicts before
 * its twin and reprint rule (`markTwins`), which then runs on what is kept: run first, it could
 * keep a reprint's copy on a set-aside document, and the fee would be published nowhere. */
export function choosePublishSources(verdicts: Verdict[], docs: Record<string, DocumentInfo>): PublishSourcesResult {
  const institutions = publishingDocuments(docs);
  // A kept fee publishes only from a publishing document of its institution; one on a document of
  // an institution the rule saw that is not among them (set aside, or not listed) is set aside.
  const publishing = new Set(institutions.flatMap((i) => i.documents));
  const known = new Set(institutions.map((i) => i.institutionId));
  const stay: Verdict[] = [];
  const setAside: SetAsideFee[] = [];
  for (const v of verdicts) {
    const { institutionId, sourceDocumentId } = v.record;
    const isCase = docs[String(sourceDocumentId)]?.origin === 'casebook';
    if (v.verdict === 'kept' && !isCase && known.has(institutionId) && !publishing.has(sourceDocumentId)) {
      setAside.push({ reason: 'not_a_schedule', verdict: v });
    } else stay.push(v);
  }
  return { institutions, published: markTwins(stay), setAside };
}
