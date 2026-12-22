import { titleKey } from './text.ts';
import type { Rec } from './types.ts';

export interface DuplicateGroup {
  ids: number[];
  /** Suggested record to keep: the one already screened, otherwise the most complete one. */
  keep: number;
  why: string[];
  /** Every member shares one identifier and nearly the same title. */
  certain: boolean;
}

// Both thresholds are heuristics, chosen on the synthetic samples. They only decide what a person
// is asked to look at; nothing is removed because of them.
const TOKEN_OVERLAP = 0.7;
const TITLE_SIMILARITY = 0.85;
const CERTAIN_SIMILARITY = 0.9;

export const pairKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

function bigrams(key: string): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < key.length - 1; i++) {
    const g = key.slice(i, i + 2);
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/** Sørensen–Dice coefficient on character pairs of the normalised titles, from 0 to 1. */
export function titleSimilarity(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  if (a.length < 2 || b.length < 2) return 0;
  const left = bigrams(a);
  let shared = 0;
  for (const [g, n] of bigrams(b)) shared += Math.min(n, left.get(g) ?? 0);
  return (2 * shared) / (a.length + b.length - 2);
}

export function findDuplicates(
  records: readonly Rec[],
  distinct: Iterable<string>,
  decided: ReadonlySet<number> = new Set(),
): DuplicateGroup[] {
  const active = records.filter((r) => r.dupOf === null);
  const byId = new Map(active.map((r) => [r.id, r]));
  const keys = new Map(active.map((r) => [r.id, titleKey(r.title)]));
  const separate = new Set(distinct);
  const edges = new Map<string, { a: number; b: number; why: string }>();
  const link = (a: number, b: number, why: string) => {
    const key = pairKey(a, b);
    if (a !== b && !separate.has(key) && !edges.has(key)) edges.set(key, { a, b, why });
  };

  for (const [field, label] of [
    ['doi', 'Same DOI'],
    ['pmid', 'Same PubMed ID'],
  ] as const) {
    const seen = new Map<string, number[]>();
    for (const r of active) {
      if (!r[field]) continue;
      const others = seen.get(r[field]) ?? [];
      for (const other of others) link(other, r.id, label);
      others.push(r.id);
      seen.set(r[field], others);
    }
  }
  for (const [a, b, score] of similarTitles(active, keys)) {
    const ya = byId.get(a)!.year;
    const yb = byId.get(b)!.year;
    if (ya !== null && yb !== null && Math.abs(ya - yb) > 1) continue;
    link(a, b, score === 1 ? 'Same title' : `Similar title (${Math.floor(score * 100)}%)`);
  }

  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let root = x;
    while (parent.has(root)) root = parent.get(root)!;
    if (root !== x) parent.set(x, root);
    return root;
  };
  for (const { a, b } of edges.values()) {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(Math.max(ra, rb), Math.min(ra, rb));
  }
  const groups = new Map<number, { ids: Set<number>; why: Set<string> }>();
  for (const { a, b, why } of edges.values()) {
    const root = find(a);
    const group = groups.get(root) ?? { ids: new Set(), why: new Set() };
    group.ids.add(a).add(b);
    group.why.add(why);
    groups.set(root, group);
  }

  return [...groups.values()]
    .map(({ ids, why }) => {
      const members = [...ids].sort((x, y) => x - y).map((id) => byId.get(id)!);
      const score = (r: Rec) =>
        (decided.has(r.id) ? 100 : 0) +
        (r.abstract ? 8 : 0) +
        (r.doi ? 4 : 0) +
        (r.pmid ? 2 : 0) +
        (r.authors.length ? 1 : 0);
      const best = members.reduce((x, y) => (score(y) > score(x) ? y : x));
      const first = members[0]!;
      const agree = (field: 'doi' | 'pmid') =>
        new Set(members.map((r) => r[field]).filter(Boolean)).size <= 1;
      const shared = (field: 'doi' | 'pmid') =>
        first[field] !== '' && members.every((r) => r[field] === first[field]);
      return {
        ids: members.map((r) => r.id),
        keep: best.id,
        why: [...why],
        certain:
          (shared('doi') || shared('pmid')) &&
          agree('doi') &&
          agree('pmid') &&
          members.every((r) =>
            members.every(
              (s) => titleSimilarity(keys.get(r.id)!, keys.get(s.id)!) >= CERTAIN_SIMILARITY,
            ),
          ),
      };
    })
    .sort((a, b) => a.ids[0]! - b.ids[0]!);
}

/**
 * Prefix filtering: if two word sets overlap by at least TOKEN_OVERLAP, they must share a word
 * among the rarest few of each, so only those words need an index. No qualifying pair is missed.
 */
function* similarTitles(
  records: readonly Rec[],
  keys: ReadonlyMap<number, string>,
): Generator<[number, number, number]> {
  const words = new Map<number, string[]>();
  const frequency = new Map<string, number>();
  for (const r of records) {
    const set = [...new Set(keys.get(r.id)!.split(' ').filter(Boolean))];
    words.set(r.id, set);
    for (const w of set) frequency.set(w, (frequency.get(w) ?? 0) + 1);
  }
  const index = new Map<string, number[]>();
  for (const r of records) {
    const set = words
      .get(r.id)!
      .sort((a, b) => frequency.get(a)! - frequency.get(b)! || (a < b ? -1 : 1));
    if (!set.length) continue;
    const least = Math.ceil((set.length * TOKEN_OVERLAP) / (2 - TOKEN_OVERLAP) - 1e-9);
    const mine = new Set(set);
    const candidates = new Set<number>();
    for (const w of set.slice(0, set.length - least + 1)) {
      const ids = index.get(w) ?? [];
      for (const id of ids) candidates.add(id);
      ids.push(r.id);
      index.set(w, ids);
    }
    for (const id of candidates) {
      const other = words.get(id)!;
      const need = (TOKEN_OVERLAP * (set.length + other.length)) / 2 - 1e-9;
      if (Math.min(set.length, other.length) < need) continue;
      let shared = 0;
      for (const w of other) if (mine.has(w)) shared++;
      if (shared < need) continue;
      const score = titleSimilarity(keys.get(id)!, keys.get(r.id)!);
      if (score >= TITLE_SIMILARITY) yield [id, r.id, score];
    }
  }
}
