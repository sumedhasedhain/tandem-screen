import { emptyReference, type ParseResult } from './parse.ts';
import { normaliseDoi, normalisePmid, pmidFromUrl, yearOf } from './text.ts';
import type { Reference } from './types.ts';

// Tags accepted with one space before the hyphen, which some exporters write. Restricting the
// list keeps wrapped abstract lines such as "US - based trials" from being read as tags.
const KNOWN = new Set(
  'TY ER TI T1 T2 T3 AU A1 A2 A3 AB N1 N2 PY Y1 Y2 DA JO JF JA J1 J2 VL IS SP EP DO UR L1 L2 L3 KW SN AN DB DP ID M1 M3 PB CY LA AD C1 C2 C3 C7 ST'.split(
    ' ',
  ),
);

type Fields = Map<string, string[]>;

export function parseRis(text: string): ParseResult {
  const references: Reference[] = [];
  const warnings: string[] = [];
  let fields: Fields | null = null;
  let startLine = 0;
  let last: string[] | null = null;
  let strayFrom = 0;

  const flush = () => {
    if (fields) references.push(toReference(fields));
    fields = null;
    last = null;
  };

  text.split('\n').forEach((raw, index) => {
    const line = raw.replace(/^\s+(?=[A-Z][A-Z0-9] {2}-)/, '');
    const match = /^([A-Z][A-Z0-9])( {1,2})-(?: (.*)|\s*)$/.exec(line);
    const tag = match && (match[2]!.length === 2 || KNOWN.has(match[1]!)) ? match[1]! : null;
    if (tag === 'TY') {
      if (fields)
        warnings.push(
          `Line ${startLine}: record has no end marker (ER). It was closed where the next one starts.`,
        );
      flush();
      fields = new Map([['TY', [match![3]?.trim() ?? '']]]);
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
      last.push(match![3] ?? '');
    } else if (line.trim() && last) {
      last.push(`${last.pop()} ${line.trim()}`);
    }
  });
  // TypeScript cannot see that the callback above assigns this.
  if (fields as Fields | null) {
    warnings.push(
      `Line ${startLine}: the last record has no end marker (ER). Check that the file is complete.`,
    );
    flush();
  }
  return { references, warnings };
}

function toReference(f: Fields): Reference {
  const all = (...tags: string[]) => tags.flatMap((t) => f.get(t) ?? []).filter((v) => v.trim());
  const one = (...tags: string[]) => all(...tags)[0] ?? '';
  const start = one('SP').trim();
  const end = one('EP').trim();
  const urls = all('UR', 'L3', 'L2', 'L1');
  const fromPubmed = /pubmed|medline/i.test(all('DB', 'DP').join(' '));
  return {
    ...emptyReference(),
    type: /^[A-Z]{2,7}/.exec(one('TY'))?.[0] ?? 'GEN',
    title: one('TI', 'T1', 'CT', 'BT'),
    // N2 and AB are both used for abstracts, sometimes with one of them cut short.
    abstract: all('AB', 'N2').reduce((a, b) => (b.length > a.length ? b : a), ''),
    authors: all('AU', 'A1'),
    year: yearOf(one('PY', 'Y1', 'DA')),
    journal: one('T2', 'JF', 'JO', 'JA', 'J2', 'J1'),
    volume: one('VL'),
    issue: one('IS'),
    pages: end && end !== start && !start.includes('-') ? `${start}-${end}` : start,
    doi:
      all('DO').map(normaliseDoi).find(Boolean) ??
      urls
        .filter((u) => /doi/i.test(u))
        .map(normaliseDoi)
        .find(Boolean) ??
      '',
    pmid:
      (fromPubmed ? all('AN').map(normalisePmid).find(Boolean) : undefined) ??
      urls.map(pmidFromUrl).find(Boolean) ??
      '',
    keywords: all('KW'),
  };
}
