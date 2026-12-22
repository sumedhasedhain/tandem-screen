import { cohenKappa } from './kappa.ts';
import type { Decision, Judgement, Rec, Review } from './types.ts';

/** Include and maybe both send a record on to full text; only exclude stops it. */
export const advances = (d: Decision) => d !== 'exclude';

export type Outcome =
  | { state: 'include' | 'exclude'; reason: string; resolved: boolean }
  | { state: 'pending' }
  | { state: 'conflict' };

export const activeRecords = (review: Review) => review.records.filter((r) => r.dupOf === null);

export function outcomeOf(review: Review, id: number): Outcome {
  const mine = review.mine.get(id);
  if (!mine?.decision) return { state: 'pending' };
  if (!review.project.partner)
    return {
      state: advances(mine.decision) ? 'include' : 'exclude',
      reason: mine.reason,
      resolved: false,
    };
  const theirs = review.partner.get(id);
  if (!theirs?.decision) return { state: 'pending' };
  if (advances(mine.decision) === advances(theirs.decision)) {
    const include = advances(mine.decision);
    const reasons = [...new Set([mine.reason, theirs.reason].filter(Boolean))];
    return {
      state: include ? 'include' : 'exclude',
      reason: include ? '' : reasons.join(' / '),
      resolved: false,
    };
  }
  const resolution = review.resolutions.get(id);
  return resolution
    ? { state: resolution.final, reason: resolution.reason, resolved: true }
    : { state: 'conflict' };
}

export interface Flow {
  sources: { name: string; kind: 'database' | 'register'; count: number }[];
  databases: number;
  registers: number;
  identified: number;
  duplicates: number;
  screened: number;
  excluded: number;
  sought: number;
  /** Not settled yet: undecided, waiting for the second reviewer, or in conflict. */
  pending: number;
  conflicts: number;
}

/** Counted from the stored records and decisions every time; no total is kept anywhere. */
export function flowOf(review: Review): Flow {
  const perImport = new Map<number, number>();
  for (const r of review.records) perImport.set(r.importId, (perImport.get(r.importId) ?? 0) + 1);
  const sources = review.project.imports.map((i) => ({
    name: i.source,
    kind: i.kind,
    count: perImport.get(i.id) ?? 0,
  }));
  const sum = (kind: string) =>
    sources.filter((s) => s.kind === kind).reduce((n, s) => n + s.count, 0);
  const active = activeRecords(review);
  const states = active.map((r) => outcomeOf(review, r.id).state);
  const count = (state: string) => states.filter((s) => s === state).length;
  const excluded = count('exclude');
  const sought = count('include');
  const conflicts = count('conflict');
  return {
    sources,
    databases: sum('database'),
    registers: sum('register'),
    identified: review.records.length,
    duplicates: review.records.length - active.length,
    screened: excluded + sought,
    excluded,
    sought,
    pending: count('pending') + conflicts,
    conflicts,
  };
}

const ORDER: Decision[] = ['include', 'maybe', 'exclude'];

/** The decisions that agreement is counted from, as they are now. */
export const basisOf = (partner: Iterable<Judgement>): [number, Decision][] =>
  [...partner].flatMap((j) => (j.decision ? [[j.recordId, j.decision]] : []));

/**
 * Agreement between the two independent sets of decisions. Resolutions never enter it, and neither
 * does anything the partner changed after settling began.
 */
export function agreementOf(review: Review) {
  const theirs = new Map(review.project.agreed?.decisions ?? basisOf(review.partner.values()));
  const three = ORDER.map(() => ORDER.map(() => 0));
  const two = [
    [0, 0],
    [0, 0],
  ];
  for (const r of activeRecords(review)) {
    const a = review.mine.get(r.id)?.decision;
    const b = theirs.get(r.id);
    if (!a || !b) continue;
    three[ORDER.indexOf(a)]![ORDER.indexOf(b)]!++;
    two[advances(a) ? 0 : 1]![advances(b) ? 0 : 1]!++;
  }
  return { three, two, advance: cohenKappa(two), categories: cohenKappa(three) };
}

/** Says how the partner's decisions changed after the first comparison, or null if they did not. */
export function changedLater({ project, partner }: Review): string | null {
  const count = (n: number) => `${n} ${n === 1 ? 'decision' : 'decisions'}`;
  const parts: string[] = [];
  const name = project.partner?.name ?? 'the other reviewer';
  const replaced = project.partner?.replaced;
  if (replaced)
    parts.push(
      `A newer file from ${name} replaced ${count(replaced)} after the first comparison. The agreement figures use the newer ones.`,
    );
  if (project.agreed) {
    const then = new Map(project.agreed.decisions);
    const now = new Map(basisOf(partner.values()));
    const changed = [...then].filter(([id, d]) => now.get(id) !== d).length;
    const added = [...now.keys()].filter((id) => !then.has(id)).length;
    if (changed || added)
      parts.push(
        `After the first conflict was settled, a newer file from ${name} changed ${count(changed)} and added ${added}. The agreement figures do not include that.`,
      );
  }
  return parts.join(' ') || null;
}

export function conflictsOf(review: Review): Rec[] {
  if (!review.project.partner) return [];
  return activeRecords(review).filter((r) => {
    const a = review.mine.get(r.id)?.decision;
    const b = review.partner.get(r.id)?.decision;
    return a && b && advances(a) !== advances(b);
  });
}
