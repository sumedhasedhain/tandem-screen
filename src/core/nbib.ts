import { emptyReference, type ParseResult } from './parse.ts';
import { normaliseDoi, normalisePmid, yearOf } from './text.ts';
import type { Reference } from './types.ts';

/** PubMed format: a tag padded to four characters, "- ", and continuation lines indented by six. */
export function parseNbib(text: string): ParseResult {
  const references: Reference[] = [];
  const warnings: string[] = [];
  let fields: Map<string, string[]> | null = null;
  let last: string[] | null = null;
  let stray = false;

  const flush = () => {
    if (fields) references.push(toReference(fields));
  };

  text.split('\n').forEach((line, index) => {
    const match = /^([A-Z][A-Z0-9]{1,3}) {0,2}- ?(.*)$/.exec(line);
    // The hyphen is always the fifth character, except in files whose padding was stripped.
    const tag =
      match && (line[4] === '-' || (match[1] === 'PMID' && /^\d+\s*$/.test(match[2]!)))
        ? match[1]!
        : null;
    if (tag === 'PMID') {
      flush();
      fields = new Map([['PMID', [match![2]!]]]);
      last = null;
      if (!normalisePmid(match![2]!))
        warnings.push(`Line ${index + 1}: "${match![2]!.slice(0, 40)}" is not a PubMed ID.`);
    } else if (!fields) {
      if (line.trim() && !stray) {
        stray = true;
        warnings.push(`Line ${index + 1}: text before the first PMID was ignored.`);
      }
    } else if (tag) {
      last = fields.get(tag) ?? [];
      fields.set(tag, last);
      last.push(match![2]!);
    } else if (line.trim() && last) {
      last.push(`${last.pop()} ${line.trim()}`);
    }
  });
  flush();
  return { references, warnings };
}

function toReference(f: Map<string, string[]>): Reference {
  const all = (...tags: string[]) => tags.flatMap((t) => f.get(t) ?? []).filter((v) => v.trim());
  const one = (...tags: string[]) => all(...tags)[0] ?? '';
  const title = one('TI');
  const full = all('FAU');
  return {
    ...emptyReference(),
    type: f.has('BTI') ? 'CHAP' : 'JOUR',
    title: !title || /^\[?not available\]?\.?$/i.test(title.trim()) ? one('TT', 'BTI') : title,
    abstract: one('AB'),
    authors: full.length ? full : all('AU'),
    year: yearOf(one('DP')) ?? yearOf(one('DEP', 'EDAT')),
    journal: one('JT', 'TA', 'BTI'),
    volume: one('VI'),
    issue: one('IP'),
    pages: one('PG'),
    doi:
      all('LID', 'AID')
        .filter((v) => /\[doi\]/i.test(v))
        .map(normaliseDoi)
        .find(Boolean) ?? '',
    pmid: normalisePmid(one('PMID')),
    keywords: [...all('OT'), ...all('MH')],
  };
}
