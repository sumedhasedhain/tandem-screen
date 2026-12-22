import {
  Collector,
  emptyReference,
  type FieldReader,
  type Fields,
  type ParseResult,
} from './parse.ts';
import { normaliseDoi, normalisePmid, pmidFromNote, pmidFromUrl, yearOf } from './text.ts';
import type { Reference } from './types.ts';

const TYPES: Record<string, string> = {
  article: 'JOUR',
  book: 'BOOK',
  inbook: 'CHAP',
  incollection: 'CHAP',
  inproceedings: 'CPAPER',
  conference: 'CPAPER',
  phdthesis: 'THES',
  mastersthesis: 'THES',
  thesis: 'THES',
  techreport: 'RPRT',
  report: 'RPRT',
};

class Broken extends Error {}

export function parseBibtex(text: string): ParseResult {
  const found = new Collector();
  const { warnings } = found;
  const strings = new Map<string, string>(
    'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').map((m) => [m, m]),
  );
  const start = /@\s*([a-z]+)\s*([{(])/gi;
  const lineAt = (at: number) => text.slice(0, at).split('\n').length;

  for (let m = start.exec(text); m; m = start.exec(text)) {
    const type = m[1]!.toLowerCase();
    const close = m[2] === '{' ? '}' : ')';
    if (type === 'comment') continue;
    const scan = new Scanner(text, start.lastIndex, strings);
    const fields: Fields = new Map();
    try {
      if (type === 'preamble') {
        scan.value();
      } else {
        if (type !== 'string') scan.key(close);
        scan.fields(close, fields);
        if (type === 'string') for (const [k, v] of fields) strings.set(k, v[0]!);
        else found.add(fields, (f) => toReference(type, f));
      }
      start.lastIndex = scan.at;
    } catch (error) {
      if (!(error instanceof Broken)) throw error;
      const line = lineAt(m.index);
      if (type !== 'string' && type !== 'preamble') {
        found.add(fields, (f) => toReference(type, f));
        warnings.push(
          `Line ${line}: this entry is damaged (${error.message}). Only the fields before the damage were read.`,
        );
      } else warnings.push(`Line ${line}: @${type} is damaged (${error.message}) and was skipped.`);
      // Continue at the next line that starts an entry, not inside the damaged one.
      const next = /^[ \t]*@\s*[a-z]+\s*[{(]/gim;
      next.lastIndex = text.indexOf('\n', m.index) + 1 || text.length;
      start.lastIndex = next.exec(text)?.index ?? text.length;
    }
  }
  return found.result();
}

class Scanner {
  text: string;
  at: number;
  strings: Map<string, string>;
  constructor(text: string, at: number, strings: Map<string, string>) {
    this.text = text;
    this.at = at;
    this.strings = strings;
  }

  space() {
    while (/\s/.test(this.text[this.at] ?? '')) this.at++;
  }

  key(close: string) {
    while (this.at < this.text.length && this.text[this.at] !== ',') {
      if (this.text[this.at] === close) return;
      if (this.text[this.at] === '=') throw new Broken('the citation key is missing');
      this.at++;
    }
    this.at++;
  }

  fields(close: string, into: Fields) {
    for (;;) {
      this.space();
      const c = this.text[this.at];
      if (c === undefined) throw new Broken('the closing bracket is missing');
      if (c === close) {
        this.at++;
        return;
      }
      if (c === ',') {
        this.at++;
        continue;
      }
      const name = /^[^\s=,{}()"#@]+/.exec(this.text.slice(this.at, this.at + 100))?.[0];
      if (!name) throw new Broken(`unexpected "${c}"`);
      this.at += name.length;
      this.space();
      if (this.text[this.at] !== '=') throw new Broken(`no value for "${name}"`);
      this.at++;
      const value = this.value();
      this.space();
      const after = this.text[this.at];
      if (after !== ',' && after !== close) {
        // A missing comma is common and harmless when another "name =" follows.
        if (!/^[\w-]+\s*=/.test(this.text.slice(this.at, this.at + 80)))
          throw new Broken(`"${name}" is not closed properly`);
      }
      const key = name.toLowerCase();
      into.set(key, [...(into.get(key) ?? []), value]);
    }
  }

  value(): string {
    let out = '';
    for (;;) {
      this.space();
      const c = this.text[this.at];
      if (c === '{' || c === '"') out += this.delimited(c);
      else {
        const word = /^[^\s,#{}()"=]+/.exec(this.text.slice(this.at, this.at + 200))?.[0];
        if (!word) throw new Broken('a value is missing');
        this.at += word.length;
        out += this.strings.get(word.toLowerCase()) ?? word;
      }
      this.space();
      if (this.text[this.at] !== '#') return out;
      this.at++;
    }
  }

  delimited(open: string): string {
    const from = ++this.at;
    let depth = 0;
    for (; this.at < this.text.length; this.at++) {
      const c = this.text[this.at];
      if (c === '\\') this.at++;
      else if (c === '{') depth++;
      else if (c === '}') {
        if (depth === 0) {
          if (open === '{') return this.text.slice(from, this.at++);
          throw new Broken('braces do not match');
        }
        depth--;
      } else if (c === '"' && open === '"' && depth === 0) return this.text.slice(from, this.at++);
    }
    throw new Broken(open === '{' ? 'a closing brace is missing' : 'a closing quote is missing');
  }
}

/** DOIs and links must not go through latex(), which turns "--" into a dash and "~" into a space. */
const verbatim = (value: string) =>
  value
    .replace(/\\textless\b(?:\{\})?\s*/g, '<')
    .replace(/\\textgreater\b(?:\{\})?\s*/g, '>')
    .replace(/\\(?=[^a-zA-Z])/g, '')
    .replace(/[${}]/g, '');

function toReference(type: string, f: FieldReader): Reference {
  /** The first of these fields that has a value; later ones stay unread and are listed as such. */
  const text = (...names: string[]) => {
    for (const name of names) {
      const value = f.one(name);
      if (value) return latex(value);
    }
    return '';
  };
  const urls = f.peek('url').map(verbatim);
  const subtitle = text('subtitle');
  const authors = f.all('author');
  return {
    ...emptyReference(),
    type: TYPES[type] ?? 'GEN',
    title: text('title') + (subtitle ? `: ${subtitle}` : ''),
    abstract: latex(f.all('abstract').join(' ')),
    authors: (authors.length ? authors : f.all('editor')).flatMap(splitNames).map(latex),
    year: yearOf(text('year', 'date')),
    journal: text('journal', 'journaltitle', 'booktitle', 'publisher', 'school'),
    volume: text('volume'),
    issue: text('number', 'issue'),
    pages: text('pages').replace(/\s*[-–]+\s*/g, '-'),
    doi:
      f.doi(f.all('doi').map(verbatim)) ||
      (urls
        .filter((u) => /doi/i.test(u))
        .map(normaliseDoi)
        .find(Boolean) ??
        ''),
    pmid:
      normalisePmid(text('pmid', 'pubmed_id')) ||
      (/pubmed/i.test(f.peek('eprinttype').join(' ')) ? normalisePmid(text('eprint')) : '') ||
      (urls.map(pmidFromUrl).find(Boolean) ??
        f.peek('note', 'annote').map(pmidFromNote).find(Boolean) ??
        ''),
    keywords: [...f.all('keywords'), ...f.all('keyword')]
      .flatMap((k) => latex(k).split(/[;,]/))
      .map((k) => k.trim())
      .filter(Boolean),
  };
}

/** Splits on "and" outside braces, so {Health and Safety Executive} stays one author. */
function splitNames(value: string): string[] {
  const names: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '{') depth++;
    else if (value[i] === '}') depth--;
    else if (depth === 0 && /^\sand\s/i.test(value.slice(i, i + 5))) {
      names.push(value.slice(from, i));
      from = i + 5;
      i += 4;
    }
  }
  names.push(value.slice(from));
  return names.map((n) => n.trim()).filter((n) => n && n.toLowerCase() !== 'others');
}

const ACCENTS: Record<string, string> = {
  '`': '\u0300',
  "'": '\u0301',
  '^': '\u0302',
  '~': '\u0303',
  '=': '\u0304',
  u: '\u0306',
  '.': '\u0307',
  '"': '\u0308',
  r: '\u030a',
  H: '\u030b',
  v: '\u030c',
  d: '\u0323',
  c: '\u0327',
  k: '\u0328',
};
const SYMBOLS: Record<string, string> = {
  ss: 'ß',
  ae: 'æ',
  AE: 'Æ',
  oe: 'œ',
  OE: 'Œ',
  o: 'ø',
  O: 'Ø',
  aa: 'å',
  AA: 'Å',
  l: 'ł',
  L: 'Ł',
  i: 'ı',
  j: 'ȷ',
  textendash: '–',
  textemdash: '—',
  textquoteright: '’',
  textquoteleft: '‘',
  textregistered: '®',
  textdegree: '°',
  textless: '<',
  textgreater: '>',
  pm: '±',
  leq: '≤',
  le: '≤',
  geq: '≥',
  ge: '≥',
  times: '×',
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  mu: 'μ',
  kappa: 'κ',
};

// Private-use stand-ins keep escaped characters away from the later steps.
const HOLD: Record<string, string> = { '{': '\ue000', '}': '\ue001', $: '\ue002' };

/** Turns the LaTeX that reference managers write into plain characters. Not a TeX engine. */
export function latex(value: string): string {
  const accent = (_: string, mark: string, a?: string, b?: string) => {
    const letter = a ?? b ?? '';
    return (letter === 'ı' ? 'i' : letter === 'ȷ' ? 'j' : letter) + ACCENTS[mark]!;
  };
  return (
    value
      .replace(/\\([ij])(?![a-zA-Z])\s?/g, (_, l: string) => SYMBOLS[l]!)
      .replace(/\\([`'^~=."])\s*(?:\{\s*([\p{L}])\s*\}|([\p{L}]))/gu, accent)
      .replace(/\\([urHvdck])(?:\s*\{\s*([\p{L}])\s*\}|\s+([\p{L}]))/gu, accent)
      .replace(/\\([a-zA-Z]+)(?:\{\}|\s+|(?![a-zA-Z]))/g, (whole, name: string) =>
        Object.hasOwn(SYMBOLS, name)
          ? SYMBOLS[name]!
          : /^(?:emph|text[a-z]{2}|mathrm|mathit|mathbf|url|enquote)$/.test(name)
            ? ''
            : whole,
      )
      .replace(/\\([&%$#_{}])/g, (_, c: string) => HOLD[c] ?? c)
      .replace(/---/g, '—')
      .replace(/--/g, '–')
      .replace(/``|''/g, '"')
      .replace(/(?<!\\)~/g, ' ')
      // Pandoc's rule for maths, so that "from $5 to $10" keeps its currency signs.
      .replace(/\$(?=\S)([^$]*?\S)\$(?!\d)/g, '$1')
      .replace(/[{}]/g, '')
      .replace(/\ue000/g, '{')
      .replace(/\ue001/g, '}')
      .replace(/\ue002/g, '$')
      .normalize('NFC')
  );
}
