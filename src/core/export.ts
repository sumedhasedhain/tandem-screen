import { outcomeOf } from './outcome.ts';
import type { Rec, Review } from './types.ts';

/**
 * Quotes every cell. A leading character that spreadsheets run as a formula gets an apostrophe in
 * front (OWASP, CSV injection), so such a cell differs from the source by that one character.
 */
export function csvCell(value: string | number | null): string {
  const text = String(value ?? '');
  const safe =
    typeof value === 'string' && /^[\s]*[=+\-@\t\r\n＝＋－＠]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(rows: (string | number | null)[][]): string {
  // The byte order mark makes Excel read the file as UTF-8.
  return '\ufeff' + rows.map((r) => r.map(csvCell).join(',') + '\r\n').join('');
}

const sourceOf = (review: Review, r: Rec) =>
  review.project.imports.find((i) => i.id === r.importId)?.source ?? '';

const BASIC = ['id', 'title', 'authors', 'year', 'journal', 'volume', 'issue', 'pages', 'doi'];

const basic = (r: Rec) => [
  r.id,
  r.title,
  r.authors.join('; '),
  r.year,
  r.journal,
  r.volume,
  r.issue,
  r.pages,
  r.doi,
  r.pmid,
];

export const includedRecords = (review: Review) =>
  review.records.filter((r) => r.dupOf === null && outcomeOf(review, r.id).state === 'include');

export function includedCsv(review: Review): string {
  return toCsv([
    [...BASIC, 'pmid', 'source', 'abstract'],
    ...includedRecords(review).map((r) => [...basic(r), sourceOf(review, r), r.abstract]),
  ]);
}

/** Every imported record, duplicates too, with both reviewers' original decisions. */
export function decisionsCsv(review: Review): string {
  const { me, partner } = review.project;
  const columns = (name: string) => [`decision: ${name}`, `reason: ${name}`, `note: ${name}`];
  return toCsv([
    [
      ...BASIC,
      'pmid',
      'source',
      'outcome',
      'outcome reason',
      'duplicate of',
      ...columns(me.name),
      ...(partner ? [...columns(partner.name), 'resolution note'] : []),
    ],
    ...review.records.map((r) => {
      const outcome = outcomeOf(review, r.id);
      const cells = (j: { decision: string | null; reason: string; note: string } | undefined) => [
        j?.decision ?? '',
        j?.reason ?? '',
        j?.note ?? '',
      ];
      return [
        ...basic(r),
        sourceOf(review, r),
        r.dupOf === null ? outcome.state : 'duplicate',
        r.dupOf === null && 'reason' in outcome ? outcome.reason : '',
        r.dupOf,
        ...cells(review.mine.get(r.id)),
        ...(partner
          ? [...cells(review.partner.get(r.id)), review.resolutions.get(r.id)?.note ?? '']
          : []),
      ];
    }),
  ]);
}

export function toRis(records: readonly Rec[]): string {
  const lines: string[] = [];
  const put = (tag: string, value: string | number | null) => {
    const text = String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) lines.push(`${tag}  - ${text}`);
  };
  for (const r of records) {
    put('TY', r.type || 'GEN');
    put('TI', r.title);
    for (const a of r.authors) put('AU', a);
    put('PY', r.year);
    put('T2', r.journal);
    put('VL', r.volume);
    put('IS', r.issue);
    const range = /^(\S+?)-(\S+)$/.exec(r.pages);
    put('SP', range ? range[1]! : r.pages);
    put('EP', range ? range[2]! : '');
    put('DO', r.doi);
    if (r.pmid) {
      put('AN', r.pmid);
      put('DB', 'PubMed');
    }
    for (const k of r.keywords) put('KW', k);
    put('AB', r.abstract);
    lines.push('ER  - ', '');
  }
  return lines.join('\r\n');
}
