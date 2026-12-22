import { describe, expect, it } from 'vitest';
import { asBibtex, asNbib, asRis, synthetic } from '../scripts/synthetic.ts';
import { latex } from '../src/core/bibtex.ts';
import { detectFormat, parseFile } from '../src/core/parse.ts';
import {
  clean,
  decode,
  detectEncoding,
  normaliseDoi,
  normalisePmid,
  titleKey,
  yearOf,
} from '../src/core/text.ts';
import { LIMITS } from '../src/core/types.ts';

const utf16 = (text: string, mark: boolean) => {
  const units = Uint16Array.from((mark ? '\ufeff' : '') + text, (c) => c.charCodeAt(0));
  return new Uint8Array(units.buffer);
};

describe('encoding', () => {
  const text = 'TY  - JOUR\nTI  - Prévention des chutes chez les aînés\nER  - \n';
  it.each([
    ['utf-8', new TextEncoder().encode(text)],
    ['utf-8', new TextEncoder().encode('\ufeff' + text)],
    ['utf-16le', utf16(text, true)],
    ['utf-16le', utf16(text, false)],
    ['windows-1252', Uint8Array.from(text, (c) => c.charCodeAt(0))],
  ] as const)('reads %s', (encoding, bytes) => {
    expect(detectEncoding(bytes)).toBe(encoding);
    expect(parseFile(decode(bytes, encoding)).references[0]?.title).toBe(
      'Prévention des chutes chez les aînés',
    );
  });

  it('refuses binary files with a readable message', () => {
    const bytes = Uint8Array.from([80, 75, 3, 4, 0, 1, 2, 3, 65, 65, 65, 65, 65, 65, 65, 65]);
    expect(() => decode(bytes, detectEncoding(bytes))).toThrow(/binary file/);
  });
});

describe('fields', () => {
  it('normalises DOIs', () => {
    expect(normaliseDoi('https://doi.org/10.5555/ABC.Def')).toBe('10.5555/abc.def');
    expect(normaliseDoi('doi: 10.1016/S0140-6736(05)12345-6.')).toBe(
      '10.1016/s0140-6736(05)12345-6',
    );
    expect(normaliseDoi('(see 10.5555/x1).')).toBe('10.5555/x1');
    expect(normaliseDoi('http://dx.doi.org/10.1002/%28SICI%291097')).toBe('10.1002/(sici)1097');
    expect(normaliseDoi('n71')).toBe('');
  });
  it('normalises PubMed IDs and years', () => {
    expect(normalisePmid(' PMID: 099123 ')).toBe('99123');
    expect(normalisePmid('PMC123')).toBe('');
    expect(yearOf('2021 Mar 29')).toBe(2021);
    expect(yearOf('12021')).toBeNull();
  });
  it('keeps comparison signs while removing markup', () => {
    expect(clean('<i>In vitro</i> p &lt; 0.05,  a <b and c> d &amp; e')).toBe(
      'In vitro p < 0.05, a <b and c> d & e',
    );
    expect(titleKey('Pré-frail: the “Élan” trial.')).toBe('pre frail the elan trial');
  });
});

describe('RIS', () => {
  it('reads a messy export', () => {
    const { references, warnings, format } = parseFile(
      [
        'Provider: Example Host',
        'TY  - JOUR',
        'T1  - A wrapped title that goes',
        'on over two lines',
        'AU  - Møllerup, A',
        'AU  - Ibáñezcu, B',
        'Y1  - 2019/03/02/',
        'JF  - Synthetic Journal of Ageing',
        'SP  - 10',
        'EP  - 19',
        'AB  - Short.',
        'N2  - The longer abstract with a line',
        'US - based trials are not tags',
        'and so on.',
        'AN  - 99000123',
        'DB  - PubMed',
        'UR  - https://doi.org/10.5555/RIS.1',
        '',
        'TY - JOUR',
        'TI - Written with one space',
        'PY - 2020',
        'ER -',
        'TY  - JOUR',
        'AU  - Nobody, N',
      ]
        .join('\r\n')
        .replace(/\r\n/g, '\n'),
    );
    expect(format).toBe('RIS');
    expect(references).toHaveLength(3);
    expect(references[0]).toMatchObject({
      title: 'A wrapped title that goes on over two lines',
      authors: ['Møllerup, A', 'Ibáñezcu, B'],
      year: 2019,
      pages: '10-19',
      abstract: 'The longer abstract with a line US - based trials are not tags and so on.',
      pmid: '99000123',
      doi: '10.5555/ris.1',
    });
    expect(references[1]).toMatchObject({ title: 'Written with one space', year: 2020 });
    expect(warnings).toEqual([
      'Line 1: text outside any record was ignored.',
      'Line 2: record has no end marker (ER). It was closed where the next one starts.',
      'Line 23: the last record has no end marker (ER). Check that the file is complete.',
      'Record 3: no title. It is imported without one.',
    ]);
  });
  it('does not take an accession number of another database for a PubMed ID', () => {
    const { references } = parseFile('TY  - JOUR\nTI  - X\nAN  - 2019123\nDB  - Embase\nER  - \n');
    expect(references[0]?.pmid).toBe('');
  });
});

describe('PubMed', () => {
  it('reads wrapped fields, translated titles and book chapters', () => {
    const { references, warnings } = parseFile(
      `
PMID- 99000001
OWN - NLM
DP  - 2021 Mar 29
TI  - Falls in older adults: a randomised
      trial.
LID - e71 [pii]
LID - 10.5555/NBIB.1 [doi]
AB  - BACKGROUND: One.
      METHODS- like words stay in the text.
FAU - Lindqvarn, Matti
AU  - Lindqvarn M
JT  - Imaginary Physiotherapy Reports

PMID- 99000002
TI  - [Not Available].
TT  - Prévention des chutes.
DP  - 2018
PMID- 99000003
BTI - An invented handbook
`,
    );
    expect(warnings).toEqual([]);
    expect(references).toHaveLength(3);
    expect(references[0]).toMatchObject({
      pmid: '99000001',
      title: 'Falls in older adults: a randomised trial.',
      doi: '10.5555/nbib.1',
      abstract: 'BACKGROUND: One. METHODS- like words stay in the text.',
      authors: ['Lindqvarn, Matti'],
      year: 2021,
    });
    expect(references[1]?.title).toBe('Prévention des chutes.');
    expect(references[2]).toMatchObject({ title: 'An invented handbook', type: 'CHAP' });
  });
});

describe('BibTeX', () => {
  it('reads strings, nesting, quotes, joins and LaTeX', () => {
    const { references, warnings } = parseFile(String.raw`
% a comment line
@string{sja = "Synthetic Journal"}
@comment{jabref-meta: databaseType:bibtex;}
@Article{a1,
  title = {The {TANDEM} trial: {\"U}ber balance \& gait},
  author = "Br{\"u}ckenau, A. and {Health and Safety Group} and others",
  journal = sja # " of Ageing",
  year = 2017, pages = {1--9},
  url = {https://pubmed.ncbi.nlm.nih.gov/99000777/},
  abstract = {Costs rose from $5 to $10 (95\% CI 1--2), $p<0.05$.}
}
@inproceedings(p1, title = "Round brackets" , year = "2020")`);
    expect(warnings).toEqual([]);
    expect(references[0]).toMatchObject({
      title: 'The TANDEM trial: Über balance & gait',
      authors: ['Brückenau, A.', 'Health and Safety Group'],
      journal: 'Synthetic Journal of Ageing',
      year: 2017,
      pages: '1-9',
      pmid: '99000777',
      abstract: 'Costs rose from $5 to $10 (95% CI 1–2), p<0.05.',
    });
    expect(references[1]).toMatchObject({ title: 'Round brackets', type: 'CPAPER' });
  });
  it('keeps what it can from a damaged entry and goes on with the next', () => {
    const { references, warnings } = parseFile(
      '@article{a, title = {Open brace, year = 2001}\n@article{b, title = {Fine}, year = 2002}\n@article{c, title = {Cut off}, abstract = {It stops he',
    );
    expect(references.map((r) => r.title)).toEqual(['', 'Fine', 'Cut off']);
    expect(warnings.filter((w) => w.includes('damaged'))).toHaveLength(2);
  });
  it('decodes accents', () => {
    expect(latex(String.raw`\'{e} \'e \c{c} \c c \v{s} {\'\i} \o re {\ss} \"{o} 100\% a~b`)).toBe(
      'é é ç ç š í øre ß ö 100% a b',
    );
  });
});

describe('files', () => {
  it('gives the same references in all three formats', () => {
    const refs = synthetic(40);
    for (const write of [asNbib, asRis, asBibtex]) {
      const { references, warnings } = parseFile(write(refs).replace(/\r\n/g, '\n'));
      expect(warnings).toEqual([]);
      references.forEach((r, i) => {
        const want = refs[i]!;
        expect(r).toMatchObject({
          doi: want.doi,
          year: want.year,
          abstract: want.abstract,
          authors: want.authors,
          pages: want.pages,
        });
        expect(titleKey(r.title)).toBe(titleKey(want.title));
      });
    }
  });
  it('explains an unknown format', () => {
    expect(detectFormat('hello')).toBeNull();
    expect(() => parseFile('a,b\n1,2')).toThrow(/Export from the database as RIS/);
  });
  it('shortens absurdly long fields and says so', () => {
    const { references, warnings } = parseFile(
      `TY  - JOUR\nTI  - T\nAB  - ${'x'.repeat(LIMITS.field + 5)}\nER  - \n`,
    );
    expect(references[0]?.abstract).toHaveLength(LIMITS.field);
    expect(warnings[0]).toMatch(/shortened a very long abstract/);
  });
  it('refuses more records than the limit', () => {
    const text = 'TY  - JOUR\nTI  - T\nER  - \n'.repeat(LIMITS.records + 1);
    expect(() => parseFile(text)).toThrow(/limit is 20000/);
  });
});
