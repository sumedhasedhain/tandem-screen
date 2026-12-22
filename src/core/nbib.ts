import {
  Collector,
  emptyReference,
  type FieldReader,
  type Fields,
  type ParseResult,
} from './parse.ts';
import { normalisePmid, yearOf } from './text.ts';
import type { Reference } from './types.ts';

/** PubMed format: a tag padded to four characters, "- ", and continuation lines indented by six. */
export function parseNbib(text: string): ParseResult {
  const found = new Collector();
  const { warnings } = found;
  let fields: Fields | null = null;
  let last: string[] | null = null;
  let stray = false;

  const flush = () => {
    if (fields) found.add(fields, toReference);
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
    } else if (line.trim()) {
      if (last) last.push(`${last.pop()} ${line.trim()}`);
      else warnings.push(`Line ${index + 1}: text before the first field of a record was ignored.`);
    }
  });
  flush();
  return found.result();
}

function toReference(f: FieldReader): Reference {
  const title = f.one('TI');
  const full = f.all('FAU');
  return {
    ...emptyReference(),
    type: f.peek('BTI').length ? 'CHAP' : 'JOUR',
    title: !title || /^\[?not available\]?\.?$/i.test(title) ? f.one('TT') || f.one('BTI') : title,
    abstract: f.all('AB').join(' '),
    // CN is a group that signed as an author.
    authors: [...(full.length ? full : f.all('AU')), ...f.all('CN')],
    year: yearOf(f.one('DP')) ?? yearOf(f.one('DEP')) ?? yearOf(f.one('EDAT')),
    journal: f.one('JT') || f.one('TA') || f.one('BTI'),
    volume: f.one('VI'),
    issue: f.one('IP'),
    pages: f.one('PG'),
    doi: f.doi(
      f
        .all('LID', 'AID')
        .filter((v) => /\[doi\]/i.test(v))
        .map((v) => v.replace(/\[doi\]/i, '')),
    ),
    pmid: normalisePmid(f.one('PMID')),
    keywords: [...f.all('OT'), ...f.all('MH')],
  };
}
