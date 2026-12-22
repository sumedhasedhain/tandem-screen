import { UserError } from './types.ts';

export type Encoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252' | 'macintosh';

/**
 * Byte order mark first, then a NUL-byte check for UTF-16 without a mark, then strict UTF-8.
 * Anything that is not valid UTF-8 is read as Windows-1252, the usual encoding of older exports.
 */
export function detectEncoding(bytes: Uint8Array): Encoding {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  const head = bytes.subarray(0, 2000);
  let even = 0;
  let odd = 0;
  head.forEach((b, i) => {
    if (b === 0) {
      if (i % 2) odd++;
      else even++;
    }
  });
  if (odd > head.length / 4) return 'utf-16le';
  if (even > head.length / 4) return 'utf-16be';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

export function decode(bytes: Uint8Array, encoding: Encoding): string {
  const text = new TextDecoder(encoding).decode(bytes);
  if (text.slice(0, 2000).includes('\0'))
    throw new UserError('This looks like a binary file, not a RIS, PubMed or BibTeX text export.');
  return text.replace(/\r\n?/g, '\n').normalize('NFC');
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

const decodeEntities = (value: string) =>
  value.replace(/&(#\d{1,7}|#x[\da-f]{1,6}|[a-z]+);/gi, (whole, name: string) => {
    if (!name.startsWith('#')) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 31 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : whole;
  });

/** Tidies one field: known inline markup and entities go, white space collapses. */
export function clean(value: string): string {
  return (
    decodeEntities(value.replace(/<\/?(?:i|b|em|strong|sub|sup|p|(?:jats|mml):[a-z-]+)>/gi, ''))
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

const unclosed = (text: string, open: string, close: string) =>
  text.split(open).length > text.split(close).length;

/**
 * True for a DOI that lost its end. Older DOIs in SICI form contain "<" and ">", and programs that
 * stop at the "<" leave ISSN(date)volume:issue, which every article of that issue shares.
 */
const isCutDoi = (doi: string) =>
  unclosed(doi, '<', '>') ||
  unclosed(doi, '[', ']') ||
  /^10\.[\d.]+\/(?:\(sici\))?\d{4}-\d{3}[\dx]\(\d{4,8}(?:\/\d+)?\)[\d:/]*$/i.test(doi) ||
  (/\/\(sici\)/i.test(doi) && !/>.*;\d-.$/.test(doi));

/** Corrects DOIs that version 0.1.0 stored cut short, or with the rest of a link behind them. */
export const repairDoi = (doi: string) => (isCutDoi(doi) ? '' : doi.replace(/&partnerid=.*$/, ''));

/**
 * Extracts a DOI and lower-cases ASCII letters, because DOI names compare without case. A DOI may
 * hold nearly any character, so only what a link or markup adds is removed. Returns '' when the
 * DOI is not complete: a shortened one would make different articles look the same.
 */
export function normaliseDoi(value: string): string {
  let text = decodeEntities(value).trim();
  const link = /https?:\/\/|doi\.org\//i.test(text);
  if (link) {
    const parameter = /[?&](?:doi|rft_id)=(?:info:)?(?:doi[:/])?([^&#\s]+)/i.exec(text)?.[1];
    // A SICI may end in "#"; any other "#" or "?" starts what follows the address.
    text = parameter ?? text.replace(/(?:\?|(?<!;\d-)#).*$/s, '');
  }
  if (link || /%(?:2f|28|29|3a|3b|3c|3e)/i.test(text)) {
    try {
      text = decodeURIComponent(text);
    } catch {
      // A stray percent sign: use the text as it stands.
    }
  }
  let doi = /(?<![\d.])10\.\d{4,9}(?:\.\d+)*\/[^\s"]+/.exec(text)?.[0] ?? '';
  doi = doi.replace(/<(?:\/|br\b).*$/i, '');
  if (link && !/doi\.org\//i.test(text))
    doi = doi.replace(/(?:\/(?:abstract|e?pdf|full|fulltext|html|meta|summary)|\.pdf)+$/i, '');
  for (let before = ''; before !== doi;) {
    before = doi;
    doi = doi.replace(/[.,;:']+$/, '');
    for (const pair of ['()', '<>', '[]', '{}'])
      if (doi.endsWith(pair[1]!) && unclosed(doi, pair[1]!, pair[0]!)) doi = doi.slice(0, -1);
  }
  return isCutDoi(doi) ? '' : doi.replace(/[A-Z]+/g, (s) => s.toLowerCase());
}

export function normalisePmid(value: string): string {
  return /^\s*(?:pmid:?\s*)?0*([1-9]\d{0,8})\s*$/i.exec(value)?.[1] ?? '';
}

/** Reads "PMID: 123" inside a note, never a bare number. */
export const pmidFromNote = (value: string) =>
  /\bPMID:?\s*0*([1-9]\d{0,8})\b/i.exec(value)?.[1] ?? '';

export function pmidFromUrl(value: string): string {
  return (
    /(?:pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov\/(?:m\/)?pubmed)\/(\d{1,9})(?!\d)/i.exec(
      value,
    )?.[1] ?? ''
  );
}

export function yearOf(value: string): number | null {
  const found = /(?<!\d)(1[5-9]\d\d|20\d\d)(?!\d)/.exec(value);
  return found ? Number(found[1]) : null;
}

/** Comparison key for titles: no accents, case, punctuation or bracketed translation marks. */
export function titleKey(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
