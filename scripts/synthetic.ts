import type { Reference } from '../src/core/types.ts';

// Deterministic, so the samples and the tests never change by themselves.
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const PROGRAMMES = [
  ['tai chi', 'exercise'],
  ['home-based balance training', 'exercise'],
  ['group resistance exercise', 'exercise'],
  ['a dance programme', 'exercise'],
  ['aquatic exercise', 'exercise'],
  ['Nordic walking', 'exercise'],
  ['vitamin D supplementation', 'other'],
  ['home hazard removal', 'other'],
  ['medication review', 'other'],
  ['exergame training', 'exercise'],
  ['perturbation treadmill training', 'exercise'],
  ['yoga', 'exercise'],
] as const;
const GROUPS = [
  ['community-dwelling older adults', 'older'],
  ['adults over 75 with a previous fall', 'older'],
  ['older women with low bone density', 'older'],
  ['residents of care homes', 'care'],
  ['people with Parkinson’s disease', 'disease'],
  ['stroke survivors', 'disease'],
  ['young recreational athletes', 'young'],
] as const;
const DESIGNS = [
  ['a randomised controlled trial', 'trial'],
  ['a cluster randomised trial', 'trial'],
  ['a pilot randomised trial', 'trial'],
  ['a prospective cohort study', 'cohort'],
  ['a cross-sectional survey', 'survey'],
  ['a study protocol', 'protocol'],
  ['a systematic review', 'review'],
  ['a qualitative interview study', 'qualitative'],
] as const;
const OUTCOMES = [
  'falls',
  'gait speed',
  'fear of falling',
  'postural balance',
  'injurious falls',
  'quality of life',
] as const;
const FAMILY =
  'Aldermoor Brückenau Castellane Dunmorrow Eskelund Fernhollow Grønvang Halvarsson Ibáñezcu Jarnstrom Kestrelby Lindqvarn Møllerup Novakova Oakhurstley Pellegrinotti Quillfeather Ravensmoor Szelényi Thistlewood'.split(
    ' ',
  );
const JOURNALS = [
  'Synthetic Journal of Ageing',
  'Invented Archives of Balance',
  'Imaginary Physiotherapy Reports',
  'Fictional Annals of Geriatrics',
];
const CITIES = ['Northvale', 'Easthaven', 'Port Ellery', 'Lake Morrow', 'Sundby', 'Vallefleur'];

export interface Synthetic extends Reference {
  /** What a careful reviewer would probably decide, for scripted walkthroughs. */
  fits: 'include' | 'exclude' | 'maybe';
}

export function synthetic(count: number, seed = 7): Synthetic[] {
  const next = random(seed);
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(items: readonly T[]) => items[int(items.length)]!;
  const seen = new Set<string>();
  const out: Synthetic[] = [];
  for (let tries = 0; out.length < count; tries++) {
    const [programme, kind] = pick(PROGRAMMES);
    const [group, who] = pick(GROUPS);
    const [design, method] = pick(DESIGNS);
    const outcome = pick(OUTCOMES);
    const city = pick(CITIES);
    const start = programme[0]!.toUpperCase() + programme.slice(1);
    // Above the number of plain combinations a site number keeps the titles apart.
    const site = tries > 1500 ? ` at site ${1000 + tries}` : '';
    const title = `${start} and ${outcome} in ${group}: ${design} in ${city}${site}`;
    if (seen.has(title)) continue;
    seen.add(title);
    const people = 40 + int(460);
    const weeks = 8 + int(40);
    const year = 2004 + int(21);
    const n = out.length + 1;
    const effect = (0.6 + next() * 0.5).toFixed(2);
    const empirical = !['protocol', 'review', 'qualitative'].includes(method);
    const abstract = [
      `BACKGROUND: Falls are a common cause of injury, and it is not clear whether ${programme} changes ${outcome} in ${group}.`,
      `METHODS: This was ${design} in ${city}. ${
        method === 'trial'
          ? `We randomised ${people} people to ${programme} or to usual care for ${weeks} weeks.`
          : method === 'review'
            ? `We searched four databases and included ${5 + int(20)} studies.`
            : `We followed ${people} people for ${weeks} weeks.`
      } The main outcome was ${outcome}, assessed by staff who did not know the group.`,
      empirical
        ? `RESULTS: ${people - int(30)} people completed the study. The rate ratio for falls was ${effect} (95% CI ${(Number(effect) - 0.14).toFixed(2)} to ${(Number(effect) + 0.17).toFixed(2)}). No serious adverse events were related to the programme.`
        : 'RESULTS: Findings are described by theme, together with the limits of the evidence.',
      `CONCLUSIONS: ${start} may be useful for ${group}, but larger studies are needed. This record is synthetic and describes no real study.`,
    ].join(' ');
    out.push({
      title,
      abstract: n % 17 === 0 ? '' : abstract,
      authors: Array.from(
        { length: 2 + int(4) },
        () => `${pick(FAMILY)}, ${pick('ABCDEFGHJKLM'.split(''))}`,
      ),
      year,
      journal: pick(JOURNALS),
      volume: String(1 + int(60)),
      issue: String(1 + int(12)),
      pages: `${100 + int(400)}-${520 + int(80)}`,
      doi: `10.5555/tandem.${year}.${String(n).padStart(5, '0')}`,
      pmid: String(99000000 + n),
      keywords: [programme, outcome, 'accidental falls'],
      type: 'JOUR',
      fits:
        kind === 'other' || who === 'young' || ['survey', 'review', 'protocol'].includes(method)
          ? 'exclude'
          : method === 'qualitative' || who === 'disease'
            ? 'maybe'
            : 'include',
    });
  }
  return out;
}

const wrap = (tag: string, value: string) => {
  const lines: string[] = [];
  let line = '';
  for (const word of value.split(' ')) {
    if (line && line.length + word.length > 80) {
      lines.push(line);
      line = '';
    }
    line += (line ? ' ' : '') + word;
  }
  lines.push(line);
  return `${tag.padEnd(4)}- ${lines.join('\n      ')}`;
};

export const asNbib = (refs: readonly Reference[]) =>
  refs
    .map((r) =>
      [
        '',
        wrap('PMID', r.pmid),
        'OWN - NLM',
        `DP  - ${r.year} Mar`,
        wrap('TI', r.title + '.'),
        `PG  - ${r.pages}`,
        ...(r.doi ? [`LID - ${r.doi} [doi]`] : []),
        ...(r.abstract ? [wrap('AB', r.abstract)] : []),
        ...r.authors.flatMap((a) => [`FAU - ${a}`, `AU  - ${a.replace(', ', ' ')}`]),
        `JT  - ${r.journal}`,
        `VI  - ${r.volume}`,
        `IP  - ${r.issue}`,
        ...r.keywords.map((k) => `OT  - ${k}`),
        '',
      ].join('\n'),
    )
    .join('');

export const asRis = (refs: readonly Reference[]) =>
  refs
    .map((r) =>
      [
        'TY  - JOUR',
        `T1  - ${r.title}`,
        ...r.authors.map((a) => `A1  - ${a}`),
        `Y1  - ${r.year}///`,
        `JF  - ${r.journal}`,
        `VL  - ${r.volume}`,
        `IS  - ${r.issue}`,
        `SP  - ${r.pages.split('-')[0]}`,
        `EP  - ${r.pages.split('-')[1]}`,
        ...(r.doi ? [`DO  - https://doi.org/${r.doi.toUpperCase()}`] : []),
        ...(r.abstract ? [`N2  - ${r.abstract}`] : []),
        'ER  - ',
        '',
      ].join('\r\n'),
    )
    .join('\r\n');

export const asBibtex = (refs: readonly Reference[]) =>
  refs
    .map(
      (r, i) => `@article{synthetic${i + 1},
  title = {{${r.title}}},
  author = {${r.authors.join(' and ').replaceAll('ü', '{\\"u}').replaceAll('ø', '{\\o}')}},
  journal = "${r.journal}",
  year = ${r.year},
  volume = {${r.volume}}, number = {${r.issue}},
  pages = {${r.pages.replace('-', '--')}},${r.doi ? `\n  doi = {${r.doi}},` : ''}
  abstract = {${r.abstract.replaceAll('%', '\\%')}}
}
`,
    )
    .join('\n');

export function sampleFiles(): Record<string, string> {
  const all = synthetic(96);
  const pubmed = all.slice(0, 48);
  // Records found again in the second and third database, with the usual small differences.
  const again = pubmed.slice(5, 17).map((r, i) => ({
    ...r,
    title:
      i % 3 === 0
        ? r.title.replace('randomised', 'randomized').replace('programme', 'program')
        : r.title,
    doi: i % 4 === 0 ? '' : r.doi,
    year: i === 4 ? r.year! + 1 : r.year,
  }));
  const more = pubmed.slice(14, 20).map((r, i) => ({ ...r, doi: i % 2 ? '' : r.doi }));
  return {
    'pubmed.nbib': asNbib(pubmed),
    'second-database.ris': asRis([...all.slice(48, 76), ...again]),
    'trial-register.bib': asBibtex([...all.slice(76, 96), ...more]),
  };
}
