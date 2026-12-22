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
/**
 * A title or DOI that more records than this share says nothing about duplicates: "Editorial", or
 * the DOI of a whole supplement. It also keeps the number of pairs in proportion to the records.
 */
const COMMON = 20;

export interface DuplicateSearch {
  groups: DuplicateGroup[];
  /** Records whose title or identifier is too common to count, with one title as an example. */
  common: { count: number; example: string };
}

export const pairKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** Every pair of neighbouring characters as one sorted number each, for a fast comparison. */
function bigrams(key: string): Uint32Array {
  const out = new Uint32Array(Math.max(0, key.length - 1));
  for (let i = 0; i < out.length; i++) out[i] = key.charCodeAt(i) * 65536 + key.charCodeAt(i + 1);
  return out.sort();
}

const dice = (a: Uint32Array, b: Uint32Array) => (2 * sharedCount(a, b)) / (a.length + b.length);

/** Sørensen–Dice coefficient on character pairs of the normalised titles, from 0 to 1. */
export function titleSimilarity(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  if (a.length < 2 || b.length < 2) return 0;
  return dice(bigrams(a), bigrams(b));
}

const yearsFit = (a: Rec, b: Rec) =>
  a.year === null || b.year === null || Math.abs(a.year - b.year) <= 1;
const sameId = (a: Rec, b: Rec) =>
  (a.doi !== '' && a.doi === b.doi) || (a.pmid !== '' && a.pmid === b.pmid);
const otherId = (a: Rec, b: Rec) =>
  (a.doi !== '' && b.doi !== '' && a.doi !== b.doi) ||
  (a.pmid !== '' && b.pmid !== '' && a.pmid !== b.pmid);
const squash = (key: string) => key.replaceAll(' ', '');

/**
 * Whether the page may tick two records as the same before a person has looked. Anything doubtful
 * is still shown, but unticked: other identifiers, "part 1" and "part 2", or a title like "Letter".
 */
export function looksSame(a: Rec, b: Rec): boolean {
  const [x, y] = [titleKey(a.title), titleKey(b.title)];
  const numbers = (key: string) => (key.match(/\d+/g) ?? []).join();
  if (otherId(a, b) || numbers(x) !== numbers(y)) return false;
  const alike = squash(x) === squash(y) ? 1 : titleSimilarity(x, y);
  return sameId(a, b)
    ? alike >= 0.5
    : alike >= TITLE_SIMILARITY && yearsFit(a, b) && x.split(' ').length > 2;
}

export function findDuplicates(
  records: readonly Rec[],
  distinct: Iterable<string>,
  decided: ReadonlySet<number> = new Set(),
): DuplicateSearch {
  const active = records.filter((r) => r.dupOf === null);
  const byId = new Map(records.map((r) => [r.id, r]));
  const keys = new Map(records.map((r) => [r.id, titleKey(r.title)]));
  const separate = new Set(distinct);
  const common = new Set<Rec>();
  const edges = new Map<string, { a: Rec; b: Rec; why: string; viaRemoved: boolean }>();
  // A removed copy still speaks for the record that was kept in its place.
  const link = (x: Rec, y: Rec, why: string) => {
    const [a, b] = [byId.get(x.dupOf ?? x.id)!, byId.get(y.dupOf ?? y.id)!];
    const key = pairKey(a.id, b.id);
    if (a === b || edges.has(key) || separate.has(key) || separate.has(pairKey(x.id, y.id))) return;
    const viaRemoved = a !== x || b !== y;
    edges.set(key, { a, b, why: viaRemoved ? `${why} as a removed copy` : why, viaRemoved });
  };
  const linkEqual = (
    value: (r: Rec) => string,
    why: (a: Rec, b: Rec) => string,
    fits: typeof yearsFit,
  ) => {
    const seen = Map.groupBy(records, value);
    seen.delete('');
    for (const same of seen.values()) {
      if (same.length > COMMON) same.forEach((r) => common.add(r));
      else
        same.forEach((b, i) =>
          same.slice(0, i).forEach((a) => fits(a, b) && link(a, b, why(a, b))),
        );
    }
  };

  linkEqual(
    (r) => r.doi,
    () => 'Same DOI',
    () => true,
  );
  linkEqual(
    (r) => r.pmid,
    () => 'Same PubMed ID',
    () => true,
  );
  for (const [a, b, score] of similarTitles(records, keys, common))
    link(a, b, score === 1 ? 'Same title' : `Similar title (${Math.floor(score * 100)}%)`);
  linkEqual(
    (r) => squash(keys.get(r.id)!),
    // Exact copies also count among titles that resemble many others.
    (a, b) =>
      keys.get(a.id) === keys.get(b.id) ? 'Same title' : 'Same title apart from spaces or hyphens',
    yearsFit,
  );

  // Joins linked records into groups. Similar titles may not chain a group through the years.
  const parent = new Map<Rec, Rec>();
  const find = (r: Rec): Rec => {
    let root = r;
    while (parent.has(root)) root = parent.get(root)!;
    if (root !== r) parent.set(r, root);
    return root;
  };
  const years = new Map(active.map((r) => [r, r.year === null ? [] : [r.year]]));
  const spread = (list: number[]) => (list.length ? Math.max(...list) - Math.min(...list) : 0);
  const why = new Map<Rec, Set<string>>();
  const joined = new Set<Rec>();
  for (const { a, b, why: reason, viaRemoved } of edges.values()) {
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) {
      const [ya, yb] = [years.get(ra)!, years.get(rb)!];
      const all = [...ya, ...yb];
      // A pair that only a removed copy connects may be further apart, but then stays a pair.
      const alone = viaRemoved && !joined.has(ra) && !joined.has(rb);
      if (!sameId(a, b) && !alone && spread(all) > Math.max(1, spread(ya), spread(yb))) continue;
      parent.set(rb, ra);
      years.set(ra, all.length ? [Math.min(...all), Math.max(...all)] : []);
    }
    joined.add(ra).add(rb);
    why.set(ra, new Set([...(why.get(ra) ?? []), ...(why.get(rb) ?? []), reason]));
  }

  const groups = [...Map.groupBy(active, find)]
    .filter(([, members]) => members.length > 1)
    .map(([root, members]): DuplicateGroup => {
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
        why: [...why.get(root)!],
        certain:
          (shared('doi') || shared('pmid')) &&
          agree('doi') &&
          agree('pmid') &&
          members.every((r) =>
            members.every(
              (s) =>
                looksSame(r, s) &&
                titleSimilarity(keys.get(r.id)!, keys.get(s.id)!) >= CERTAIN_SIMILARITY,
            ),
          ),
      };
    })
    .sort((a, b) => a.ids[0]! - b.ids[0]!);
  for (const r of common) if (r.dupOf !== null) common.delete(r);
  const example = [...common].find((r) => r.title)?.title ?? '';
  return { groups, common: { count: common.size, example } };
}

/** How many numbers two sorted lists share; repeated numbers count as often as in both. */
function sharedCount(a: Uint32Array, b: Uint32Array, need = 0): number {
  let shared = 0;
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (shared + Math.min(a.length - i, b.length - j) < need) return 0;
    const x = a[i]!;
    const y = b[j]!;
    if (x === y) shared++;
    if (x <= y) i++;
    if (y <= x) j++;
  }
  return shared;
}

/**
 * Prefix filtering: if two word sets overlap by at least TOKEN_OVERLAP, they must share a word
 * among the rarest few of each, so only those words need an index. No qualifying pair is missed,
 * except of titles that more than COMMON others resemble; those records are added to `common`.
 */
function similarTitles(
  records: readonly Rec[],
  keys: ReadonlyMap<number, string>,
  common: Set<Rec>,
): [Rec, Rec, number][] {
  const found: [Rec, Rec, number][] = [];
  const matches = new Int32Array(records.length);
  const crowded = new Set<Rec>();
  const frequency = new Map<string, number>();
  const split = records.map((r) => new Set(keys.get(r.id)!.split(' ').filter(Boolean)));
  for (const set of split) for (const w of set) frequency.set(w, (frequency.get(w) ?? 0) + 1);
  // Words become numbers in order of frequency, so each title is a sorted list, rarest word first.
  const rank = new Map(
    [...frequency].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([w], i) => [w, i]),
  );
  const words = split.map((set) => Uint32Array.from(set, (w) => rank.get(w)!).sort());
  const pairs = new Map<number, Uint32Array>();
  const pairsOf = (i: number) => {
    let found = pairs.get(i);
    if (!found) pairs.set(i, (found = bigrams(keys.get(records[i]!.id)!)));
    return found;
  };

  const index = new Map<number, number[]>();
  const checkedFor = new Int32Array(records.length).fill(-1);
  for (let i = 0; i < records.length; i++) {
    const mine = words[i]!;
    if (!mine.length) continue;
    const b = records[i]!;
    const least = Math.ceil((mine.length * TOKEN_OVERLAP) / (2 - TOKEN_OVERLAP) - 1e-9);
    const rare = mine.subarray(0, mine.length - least + 1);
    compare: for (const w of rare) {
      for (const j of index.get(w) ?? []) {
        if (checkedFor[j] === i) continue;
        checkedFor[j] = i;
        const a = records[j]!;
        if (!yearsFit(a, b)) continue;
        const other = words[j]!;
        const need = (TOKEN_OVERLAP * (mine.length + other.length)) / 2 - 1e-9;
        if (sharedCount(mine, other, need) < need) continue;
        const score = keys.get(a.id) === keys.get(b.id) ? 1 : dice(pairsOf(j), pairsOf(i));
        if (score < TITLE_SIMILARITY) continue;
        if (++matches[j]! > COMMON) crowded.add(a);
        if (++matches[i]! > COMMON || crowded.has(a)) {
          crowded.add(b);
          break compare;
        }
        found.push([a, b, score]);
      }
    }
    for (const w of rare) {
      const list = index.get(w);
      if (list) list.push(i);
      else index.set(w, [i]);
    }
  }
  // What resembles a common title is one too, also when it was compared before the limit was reached.
  for (const [a, b] of found) if (crowded.has(a) || crowded.has(b)) crowded.add(a).add(b);
  for (const r of crowded) common.add(r);
  return found.filter(([a, b]) => !crowded.has(a) && !crowded.has(b));
}
