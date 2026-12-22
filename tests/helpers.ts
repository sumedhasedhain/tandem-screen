import { emptyReference } from '../src/core/parse.ts';
import type { Decision, Judgement, Rec, Reference, Review } from '../src/core/types.ts';

export const AT = '2026-01-02T03:04:05.000Z';

export const record = (id: number, over: Partial<Rec> = {}): Rec => ({
  ...emptyReference(),
  title: `Record ${id}`,
  id,
  importId: 1,
  dupOf: null,
  ...over,
});

export const asRecords = (refs: readonly Reference[]): Rec[] =>
  refs.map((r, i) => {
    const rec = record(i + 1);
    for (const key of Object.keys(emptyReference()) as (keyof Reference)[])
      Object.assign(rec, { [key]: r[key] });
    return rec;
  });

export const judge = (
  recordId: number,
  decision: Decision | null,
  reason = '',
  note = '',
): Judgement => ({ recordId, decision, reason, note, at: AT });

export function review(records: Rec[], over: Partial<Review['project']> = {}): Review {
  return {
    project: {
      id: 'local-0000001',
      reviewId: 'review-000001',
      title: 'Falls',
      role: 'lead',
      me: { id: 'reviewer-one', name: 'Reviewer One' },
      createdAt: AT,
      reasons: ['Wrong population'],
      includeTerms: [],
      excludeTerms: [],
      imports: [
        { id: 1, source: 'A', kind: 'database', fileName: 'a.ris', count: records.length, at: AT },
        { id: 2, source: 'B', kind: 'register', fileName: 'b.ris', count: 0, at: AT },
      ],
      nextId: records.reduce((n, r) => Math.max(n, r.id + 1), 1),
      distinct: [],
      setId: 'set-00000001',
      partner: null,
      lastBackupAt: null,
      ...over,
    },
    records,
    mine: new Map(),
    partner: new Map(),
    resolutions: new Map(),
  };
}

export const PARTNER = { id: 'reviewer-two', name: 'Reviewer Two', exportedAt: AT, mergedAt: AT };
