import { parseBibtex } from './bibtex.ts';
import { parseNbib } from './nbib.ts';
import { parseRis } from './ris.ts';
import { clean, normaliseDoi } from './text.ts';
import { LIMITS, UserError, type Reference } from './types.ts';

export type Format = 'RIS' | 'PubMed' | 'BibTeX';

export interface ParseResult {
  references: Reference[];
  /** Everything that was not read cleanly, with line numbers. Nothing is dropped in silence. */
  warnings: string[];
  /** Fields this app has no place for, with the number of records that have them. */
  skipped: string[];
}

export type Fields = Map<string, string[]>;

/** Collects the records of one file, and everything in them that does not reach a reference. */
export class Collector {
  references: Reference[] = [];
  warnings: string[] = [];
  private unread = new Map<string, number>();

  add(fields: Fields, read: (f: FieldReader) => Reference) {
    const reader = new FieldReader(fields, (text) =>
      this.warnings.push(`Record ${this.references.length + 1}: ${text}`),
    );
    this.references.push(read(reader));
    for (const [tag, values] of fields)
      if (!reader.seen.has(tag) && values.some((v) => v.trim()))
        this.unread.set(tag, (this.unread.get(tag) ?? 0) + 1);
  }

  result(): ParseResult {
    const skipped = [...this.unread]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([tag, n]) => `${tag} (${n} ${n === 1 ? 'record' : 'records'})`);
    return { references: this.references, warnings: this.warnings, skipped };
  }
}

const excerpt = (text: string) => (text.length > 80 ? `${text.slice(0, 80)}…` : text);

/** Hands out the fields of one record and remembers which ones were used. */
export class FieldReader {
  seen = new Set<string>();
  private fields: Fields;
  private note: (text: string) => void;
  constructor(fields: Fields, note: (text: string) => void) {
    this.fields = fields;
    this.note = note;
  }

  /** Looks into fields without counting them as kept. */
  peek(...tags: string[]): string[] {
    return tags.flatMap((t) => this.fields.get(t) ?? []).filter((v) => v.trim());
  }

  all(...tags: string[]): string[] {
    for (const t of tags) this.seen.add(t);
    return this.peek(...tags);
  }

  /** For fields that hold one value: takes the first and names any others. */
  one(...tags: string[]): string {
    const values = this.all(...tags);
    const [first = '', ...rest] = new Map(
      values.map((v) => [clean(v).toLowerCase(), v.trim()]),
    ).values();
    if (rest.length)
      this.note(
        `${tags.filter((t) => this.peek(t).length).join(' and ')} appears ${values.length} times with different content. Only the first was read; left out: ${rest.map((v) => `“${excerpt(v)}”`).join(', ')}.`,
      );
    return first;
  }

  doi(values: string[]): string {
    const found = new Set<string>();
    for (const value of values.flatMap((v) => v.split(/[;,]?\s+(?=(?:doi:\s*)?10\.\d{4})/i))) {
      // A long DOI can be wrapped onto a second line, which leaves a space in it.
      const joined = value.replace(/\s+/g, '');
      const doi = normaliseDoi(value) || (/[>\]].*;\d/.test(joined) ? normaliseDoi(joined) : '');
      if (doi) found.add(doi);
      else if (/\d/.test(value))
        this.note(`the DOI “${excerpt(value.trim())}” is cut short or damaged and was left out.`);
    }
    const [first = '', ...rest] = found;
    if (rest.length)
      this.note(`it has more than one DOI. Only the first was read; left out: ${rest.join(', ')}.`);
    return first;
  }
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
  const { references, warnings, skipped } = {
    RIS: parseRis,
    PubMed: parseNbib,
    BibTeX: parseBibtex,
  }[format](text);
  if (references.length > LIMITS.records)
    throw new UserError(
      `This file has ${references.length} records. The limit is ${LIMITS.records} for one review.`,
    );
  references.forEach((ref, i) => finish(ref, i + 1, warnings));
  return { format, references, warnings, skipped };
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
