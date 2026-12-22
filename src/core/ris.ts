import {
  Collector,
  emptyReference,
  type FieldReader,
  type Fields,
  type ParseResult,
} from './parse.ts';
import { normaliseDoi, normalisePmid, pmidFromNote, pmidFromUrl, yearOf } from './text.ts';
import type { Reference } from './types.ts';

// Tags accepted with one space before the hyphen, which some exporters write. Which style a record
// uses is taken from its TY line, so that a wrapped abstract line such as "AD - related decline"
// stays text in the usual two-space files.
const KNOWN = new Set(
  'TY ER TI T1 T2 T3 AU A1 A2 A3 AB N1 N2 PY Y1 Y2 DA JO JF JA J1 J2 VL IS SP EP DO UR L1 L2 L3 KW SN AN DB DP ID M1 M3 PB CY LA AD C1 C2 C3 C7 ST'.split(
    ' ',
  ),
);

// In one-space files such a line is ambiguous. These fields never start with words in lower case.
const NOT_WORDS = new Set('AD AN CY DB DP EP ID IS M1 M3 PB PY SN SP ST VL Y1 Y2'.split(' '));

export function parseRis(text: string): ParseResult {
  const found = new Collector();
  const { warnings } = found;
  let fields: Fields | null = null;
  let oneSpace = false;
  let startLine = 0;
  let last: string[] | null = null;
  let strayFrom = 0;

  const flush = () => {
    if (fields) found.add(fields, toReference);
    fields = null;
    last = null;
  };

  text.split('\n').forEach((raw, index) => {
    const line = raw.replace(/^\s+(?=[A-Z][A-Z0-9] {2}-)/, '');
    const match = /^([A-Z][A-Z0-9])( {1,2})-(?: (.*)|\s*)$/.exec(line);
    const value = match?.[3] ?? '';
    const isTag = (name: string) => {
      if (match![2]!.length === 2) return true;
      if (name === 'TY') return /^[A-Z]{2,7}\s*$/.test(value);
      if (name === 'ER') return !value.trim();
      const words = NOT_WORDS.has(name) && /^\p{Ll}.*\s\S/u.test(value);
      return oneSpace && KNOWN.has(name) && !words;
    };
    const tag = match && isTag(match[1]!) ? match[1]! : null;
    if (tag === 'TY') {
      if (fields)
        warnings.push(
          `Line ${startLine}: record has no end marker (ER). It was closed where the next one starts.`,
        );
      flush();
      fields = new Map([['TY', [value.trim()]]]);
      oneSpace = match![2]!.length === 1;
      startLine = index + 1;
      strayFrom = 0;
    } else if (tag === 'ER') {
      flush();
    } else if (!fields) {
      if (line.trim() && !strayFrom) {
        strayFrom = index + 1;
        warnings.push(`Line ${strayFrom}: text outside any record was ignored.`);
      }
    } else if (tag) {
      last = fields.get(tag) ?? [];
      fields.set(tag, last);
      last.push(value);
    } else if (line.trim()) {
      if (!last) {
        warnings.push(`Line ${index + 1}: text before the first field of a record was ignored.`);
        return;
      }
      last.push(`${last.pop()} ${line.trim()}`);
      if (match && KNOWN.has(match[1]!) && !/^\p{Ll}/u.test(value))
        warnings.push(
          `Line ${index + 1}: “${match[1]} -” has one space where this record uses two. It was read as part of the field above it.`,
        );
    }
  });
  // TypeScript cannot see that the callback above assigns this.
  if (fields as Fields | null) {
    warnings.push(
      `Line ${startLine}: the last record has no end marker (ER). Check that the file is complete.`,
    );
    flush();
  }
  return found.result();
}

function toReference(f: FieldReader): Reference {
  const start = f.one('SP').trim();
  const end = f.one('EP').trim();
  const urls = f.peek('UR', 'L3', 'L2', 'L1');
  // N2 and AB are both used for abstracts, sometimes with one of them cut short. Several lines of
  // the same tag are paragraphs of one abstract.
  const [ab, n2] = [f.peek('AB').join(' '), f.peek('N2').join(' ')];
  const abstract = n2.length > ab.length ? n2 : ab;
  f.all(abstract === n2 ? 'N2' : 'AB');
  if (ab === n2) f.all('AB');
  return {
    ...emptyReference(),
    type: /^[A-Z]{2,7}/.exec(f.one('TY'))?.[0] ?? 'GEN',
    title: f.one('TI', 'T1') || f.one('CT') || f.one('BT'),
    abstract,
    authors: f.all('AU', 'A1'),
    year: yearOf(f.one('PY') || f.one('Y1') || f.one('DA')),
    journal: f.one('T2') || f.one('JF') || f.one('JO') || f.one('JA') || f.one('J2') || f.one('J1'),
    volume: f.one('VL'),
    issue: f.one('IS'),
    pages: end && end !== start && !start.includes('-') ? `${start}-${end}` : start,
    doi:
      f.doi(f.all('DO')) ||
      (urls
        .filter((u) => /doi/i.test(u))
        .map(normaliseDoi)
        .find(Boolean) ??
        ''),
    pmid: pubmedId(f) || (urls.map(pmidFromUrl).find(Boolean) ?? ''),
    keywords: f.all('KW'),
  };
}

/** Where databases put the PubMed ID; docs/methods.md has the source for each. */
function pubmedId(f: FieldReader): string {
  const from = f.peek('DB', 'DP').join(' ');
  const link = f.peek('UR').join(' ');
  const embase = /embase/i.test(from) || /\bembase\.com\//i.test(link);
  const scopus = /scopus/i.test(from) || /\bscopus\.com\//i.test(link);
  const values = [
    ...(/pubmed|medline|\bNLM\b/i.test(from) && !embase ? f.peek('AN') : []),
    ...(scopus ? f.peek('C2') : []),
    ...(embase ? f.peek('C5') : []),
  ];
  return (
    values.map(normalisePmid).find(Boolean) ?? f.peek('N1').map(pmidFromNote).find(Boolean) ?? ''
  );
}
