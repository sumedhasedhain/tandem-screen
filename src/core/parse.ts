import { parseBibtex } from './bibtex.ts';
import { parseNbib } from './nbib.ts';
import { parseRis } from './ris.ts';
import { clean } from './text.ts';
import { LIMITS, UserError, type Reference } from './types.ts';

export type Format = 'RIS' | 'PubMed' | 'BibTeX';

export interface ParseResult {
  references: Reference[];
  /** Everything that was not read cleanly, with line numbers. Nothing is dropped in silence. */
  warnings: string[];
}

export function emptyReference(): Reference {
  return {
    title: '',
    abstract: '',
    authors: [],
    year: null,
    journal: '',
    volume: '',
    issue: '',
    pages: '',
    doi: '',
    pmid: '',
    keywords: [],
    type: 'JOUR',
  };
}

export function detectFormat(text: string): Format | null {
  const first = (re: RegExp) => {
    const at = text.search(re);
    return at < 0 ? Infinity : at;
  };
  const found: [Format, number][] = [
    ['RIS', first(/^\s*TY {1,2}- ?\S/m)],
    ['PubMed', first(/^\s*PMID ?- ?\d/m)],
    ['BibTeX', first(/^\s*@[a-z]+\s*[{(]/im)],
  ];
  const best = found.reduce((a, b) => (b[1] < a[1] ? b : a));
  return best[1] === Infinity ? null : best[0];
}

export function parseFile(text: string): ParseResult & { format: Format } {
  const format = detectFormat(text);
  if (!format)
    throw new UserError(
      'No RIS, PubMed or BibTeX records were found. Export from the database as RIS (.ris), PubMed (.nbib or .txt) or BibTeX (.bib), then choose that file.',
    );
  const { references, warnings } = { RIS: parseRis, PubMed: parseNbib, BibTeX: parseBibtex }[
    format
  ](text);
  if (references.length > LIMITS.records)
    throw new UserError(
      `This file has ${references.length} records. The limit is ${LIMITS.records} for one review.`,
    );
  references.forEach((ref, i) => finish(ref, i + 1, warnings));
  return { format, references, warnings };
}

function finish(ref: Reference, position: number, warnings: string[]) {
  const long: string[] = [];
  const tidy = (name: string, value: string) => {
    const text = clean(value);
    if (text.length <= LIMITS.field) return text;
    long.push(name);
    return text.slice(0, LIMITS.field);
  };
  ref.title = tidy('title', ref.title);
  ref.abstract = tidy('abstract', ref.abstract);
  ref.journal = tidy('journal', ref.journal);
  ref.volume = tidy('volume', ref.volume);
  ref.issue = tidy('issue', ref.issue);
  ref.pages = tidy('pages', ref.pages);
  ref.doi = tidy('DOI', ref.doi);
  const list = (name: string, values: string[]) => {
    if (values.length > LIMITS.authors) long.push(name);
    return values
      .slice(0, LIMITS.authors)
      .map((v) => tidy(name, v))
      .filter(Boolean);
  };
  ref.authors = list('author list', ref.authors);
  ref.keywords = list('keyword list', ref.keywords);
  if (long.length) warnings.push(`Record ${position}: shortened a very long ${long.join(', ')}.`);
  if (!ref.title) warnings.push(`Record ${position}: no title. It is imported without one.`);
}
