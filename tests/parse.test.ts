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
    expect(normaliseDoi('http://dx.doi.org/10.1016/S0140-6736%2805%2912345-6')).toBe(
      '10.1016/s0140-6736(05)12345-6',
    );
    expect(normaliseDoi('n71')).toBe('');
  });
  const SICI = '10.1002/(sici)1097-0258(19981230)17:24<2815::aid-sim110>3.0.co;2-8';
  it.each([
    [SICI, SICI],
    [`${SICI} [doi]`, SICI],
    [SICI.replace('<', '&lt;').replace('>', '&gt;'), SICI],
    [`https://doi.org/${encodeURIComponent(SICI)}`, SICI],
    [`doi.org/${encodeURIComponent(SICI)}`, SICI],
    [`https://onlinelibrary.wiley.com/doi/${SICI}/abstract`, SICI],
    ['10.1890/0012-9658(2006)87[1:ab]2.0.co;2', '10.1890/0012-9658(2006)87[1:ab]2.0.co;2'],
    [
      '10.1002/(sici)1(199)1:1<1::aid-a1>3.0.co;2-#',
      '10.1002/(sici)1(199)1:1<1::aid-a1>3.0.co;2-#',
    ],
    ['10.5555/a&b;c', '10.5555/a&b;c'],
    ['<https://doi.org/10.5555/x1>', '10.5555/x1'],
    ['<a href="https://doi.org/10.5555/x1">10.5555/x1</a>', '10.5555/x1'],
    ['<doi>10.5555/x1</doi>', '10.5555/x1'],
    [
      'https://www.scopus.com/inward/record.uri?eid=2-s2.0-1&doi=10.1159%2f000512345&partnerID=40&md5=abcdef',
      '10.1159/000512345',
    ],
    ['https://x.org/r?doi=10.1159/000512345&amp;partnerID=40', '10.1159/000512345'],
    ['https://doi.org/10.5555/x1?utm_source=mail#top', '10.5555/x1'],
    ['https://x.org/articles/10.3389/fpubh.2020.1/full', '10.3389/fpubh.2020.1'],
    ['https://x.org/doi/pdf/10.5555/x1.pdf', '10.5555/x1'],
    ['https://x.org/content/doi/10.1108/x-01-2020-0001/full/html', '10.1108/x-01-2020-0001'],
    // Cut at the "<" by the program that wrote the file: the same for a whole journal issue.
    ['10.1002/(sici)1097-0258(19981230)17:24', ''],
    ['10.1175/1520-0493(1998)126', ''],
    ['10.1175/1520-0493(19980815/30)17:15/16', ''],
    ['10.1002/(sici)1097-0258(19981230)17:24<2815::aid-sim110', ''],
  ])('reads the whole DOI, or none, from %s', (raw, doi) => {
    expect(normaliseDoi(raw)).toBe(doi);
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
  it('joins repeated and wrapped abstract lines', () => {
    const { references, warnings } = parseFile(
      `TY  - JOUR
TI  - T
AB  - Para one.
AB  - Para two is a bit longer than one.
AB  - Para three, where any
AD - related decline is common. METHODS: we did.
ER - positive tumours were left out.
N2  - Short
ER  - 
`,
    );
    expect(references).toHaveLength(1);
    expect(references[0]?.abstract).toBe(
      'Para one. Para two is a bit longer than one. Para three, where any AD - related decline is common. METHODS: we did. ER - positive tumours were left out.',
    );
    expect(warnings).toEqual([]);
  });
  it('loses no wrapped line and no repeated field, in either tag style', () => {
    const tags = ['TI', 'AB', 'N2', 'JO', 'AU', 'KW', 'VL', 'IS', 'SP', 'DO', 'AD', 'ID', 'CY'];
    for (const gap of [' ', '  '])
      for (const tag of tags)
        for (const wrapped of ['AD - related words', 'SP - ecific words', 'plain words']) {
          const { references, warnings, skipped } = parseFile(
            `TY${gap}- JOUR\n${tag === 'TI' ? '' : `TI${gap}- T\n`}${tag}${gap}- 2001 first\n${wrapped}\n${tag}${gap}- 2002 second\nER${gap}- \n`,
          );
          const all = JSON.stringify([references, warnings, skipped]);
          const kept = (text: string) =>
            all.includes(text) || skipped.some((x) => x.startsWith(tag));
          const what = `${tag}${gap}- with "${wrapped}": ${all}`;
          expect(kept(wrapped), what).toBe(true);
          expect(kept('2002'), what).toBe(true);
        }
  });
  it('names a second year instead of dropping it', () => {
    const { references, warnings } = parseFile(
      'TY  - JOUR\nTI  - T\nPY  - 2001\nPY  - 2002\nER  - \n',
    );
    expect(references[0]?.year).toBe(2001);
    expect(warnings).toEqual([expect.stringContaining('left out: “2002”')]);
  });
  it('reports a line that could be a field or text', () => {
    const { references, warnings } = parseFile(
      'TY  - JOUR\nTI  - T\nAB  - Seen in\nAD - Alzheimer disease.\nER  - \n',
    );
    expect(references[0]?.abstract).toBe('Seen in AD - Alzheimer disease.');
    expect(warnings).toEqual([expect.stringMatching(/^Line 4: “AD -” has one space/)]);
  });
  it('says what it leaves out', () => {
    const { warnings, skipped } = parseFile(
      'TY  - JOUR\nlost before any tag\nTI  - One\nTI  - Two\nDO  - 10.1002/(SICI)1097-0258(1998)17:24\nAD  - Oslo\nAD  - Bergen\nLA  - en\nER  - \nTY  - JOUR\nTI  - B\nAD  - Rome\nER  - \n',
    );
    expect(warnings).toEqual([
      'Line 2: text before the first field of a record was ignored.',
      'Record 1: TI appears 2 times with different content. Only the first was read; left out: “Two”.',
      'Record 1: the DOI “10.1002/(SICI)1097-0258(1998)17:24” is cut short or damaged and was left out.',
    ]);
    expect(skipped).toEqual(['AD (2 records)', 'LA (1 record)']);
  });
  it.each([
    ['DP  - NLM\nAN  - 34567890'],
    ['N1  - PMID: 34567890'],
    ['N1  - Cited by: 3\nN1  - Export Date: 1 May 2026; PMID: 34567890'],
    ['DB  - Scopus\nC2  - 34567890'],
    ['DB  - Embase\nDB  - Medline\nC5  - 34567890'],
    ['UR  - https://www.embase.com/search/results?id=L1\nC5  - 34567890'],
  ])('finds the PubMed ID in %j', (lines) => {
    expect(parseFile(`TY  - JOUR\nTI  - X\n${lines}\nER  - \n`).references[0]?.pmid).toBe(
      '34567890',
    );
  });
  it('takes no other number for a PubMed ID', () => {
    for (const lines of ['C2  - 2019123', 'DB  - Scopus\nC2  - PMC123456', 'N1  - 34567890'])
      expect(parseFile(`TY  - JOUR\nTI  - X\n${lines}\nER  - \n`).references[0]?.pmid).toBe('');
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

describe('PubMed, what is easily lost', () => {
  it('keeps group authors, repeated abstracts and DOIs with angle brackets', () => {
    const { references, warnings, skipped } = parseFile(
      `PMID- 9921604
stray words
TI  - A title
AB  - First part.
AB  - Second part.
FAU - Lindqvarn, Matti
AU  - Lindqvarn M
CN  - Imaginary Falls Group
VI  - 17
VI  - 18
AID - 10.1002/(sici)1097-0258(19981230)17:24<2815::aid-sim110>3.0.co;2-8 [doi]
PL  - ENGLAND
`,
    );
    expect(references[0]).toMatchObject({
      abstract: 'First part. Second part.',
      authors: ['Lindqvarn, Matti', 'Imaginary Falls Group'],
      doi: '10.1002/(sici)1097-0258(19981230)17:24<2815::aid-sim110>3.0.co;2-8',
    });
    expect(warnings).toEqual([
      'Line 2: text before the first field of a record was ignored.',
      'Record 1: VI appears 2 times with different content. Only the first was read; left out: “18”.',
    ]);
    expect(skipped).toEqual(['AU (1 record)', 'PL (1 record)']);
  });
});

describe('BibTeX', () => {
  it('keeps odd DOIs, finds PubMed IDs and lists what it leaves out', () => {
    const { references, warnings, skipped } = parseFile(
      String.raw`@article{a, title = {T}, volume = {1}, volume = {2}, abstract = {One.}, abstract = {Two.},
  doi = {10.1002/(sici)1097-0258(19981230)17:24$<$2815::aid-sim110$>$3.0.co;2-8},
  pubmed_id = {34567890}, address = {Oslo}}
@article{b, title = {U}, doi = {10.5555/a--b\_c}, note = {PMID: 34567891}}
@article{c, title = {V}, doi = {10.1002/(sici)1\textless{}2::aid-x\textgreater{}3.0.co;2-8}}`,
    );
    expect(references).toMatchObject([
      {
        doi: '10.1002/(sici)1097-0258(19981230)17:24<2815::aid-sim110>3.0.co;2-8',
        pmid: '34567890',
        abstract: 'One. Two.',
      },
      { doi: '10.5555/a--b_c', pmid: '34567891' },
      { doi: '10.1002/(sici)1<2::aid-x>3.0.co;2-8' },
    ]);
    expect(warnings).toEqual([
      'Record 1: volume appears 2 times with different content. Only the first was read; left out: “2”.',
    ]);
    expect(skipped).toEqual(['address (1 record)', 'note (1 record)']);
  });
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
