import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { synthetic } from '../scripts/synthetic.ts';
import { findDuplicates, titleSimilarity } from '../src/core/dedupe.ts';
import { csvCell, decisionsCsv, includedCsv, includedRecords, toRis } from '../src/core/export.ts';
import {
  backupFile,
  checkMerge,
  decisionFile,
  packageFile,
  readFile,
  type DecisionFile,
} from '../src/core/files.ts';
import { abstractSections, highlight, termPattern } from '../src/core/highlight.ts';
import { cohenKappa } from '../src/core/kappa.ts';
import { agreementOf, conflictsOf, flowOf, outcomeOf } from '../src/core/outcome.ts';
import { parseFile } from '../src/core/parse.ts';
import { prismaSvg } from '../src/core/prisma.ts';
import type { Decision, Review } from '../src/core/types.ts';
import { asRecords, AT, judge, PARTNER, record, review } from './helpers.ts';

describe('kappa', () => {
  it('reproduces the SAS/STAT skin condition example', () => {
    // SAS/STAT User's Guide, PROC FREQ, "Agreement Study": kappa 0.3449, ASE 0.0724, 0.2030-0.4868.
    const k = cohenKappa([
      [10, 4, 1, 0],
      [5, 10, 12, 2],
      [2, 4, 12, 5],
      [0, 2, 6, 13],
    ]);
    expect(k.n).toBe(88);
    expect(k.kappa).toBeCloseTo(0.3449, 4);
    expect(k.standardError).toBeCloseTo(0.0724, 4);
    expect(k.interval![0]).toBeCloseTo(0.203, 4);
    expect(k.interval![1]).toBeCloseTo(0.4868, 4);
  });
  it('reproduces the kappa of Bland’s questionnaire example', () => {
    // Bland, An Introduction to Medical Statistics, table 20.5: 91.5%, kappa 0.801.
    const k = cohenKappa([
      [61, 2],
      [6, 25],
    ]);
    expect(k.observed).toBeCloseTo(0.915, 3);
    expect(k.expected).toBeCloseTo(0.572, 3);
    expect(k.kappa).toBeCloseTo(0.801, 3);
  });
  it('says when kappa is not defined', () => {
    expect(
      cohenKappa([
        [0, 0],
        [0, 0],
      ]).kappa,
    ).toBeNull();
    expect(
      cohenKappa([
        [9, 0],
        [0, 0],
      ]),
    ).toMatchObject({ kappa: null, observed: 1 });
    expect(
      cohenKappa([
        [5, 0],
        [0, 5],
      ]),
    ).toMatchObject({ kappa: 1, standardError: 0 });
  });
});

const decision = fc.constantFrom<(Decision | null)[]>('include', 'exclude', 'maybe', null);
const anyReview = fc
  .array(
    fc.record({
      a: decision,
      b: decision,
      final: fc.constantFrom('include' as const, 'exclude' as const, null),
      dup: fc.boolean(),
      importId: fc.constantFrom(1, 2),
    }),
    { maxLength: 60 },
  )
  .chain((rows) => fc.record({ rows: fc.constant(rows), merged: fc.boolean() }))
  .map(({ rows, merged }): Review => {
    const r = review(
      rows.map((row, i) =>
        record(i + 1, { importId: row.importId, dupOf: i > 0 && row.dup ? 1 : null }),
      ),
      { partner: merged ? PARTNER : null },
    );
    rows.forEach((row, i) => {
      if (row.a) r.mine.set(i + 1, judge(i + 1, row.a));
      if (merged && row.b) r.partner.set(i + 1, judge(i + 1, row.b));
      if (row.final)
        r.resolutions.set(i + 1, {
          recordId: i + 1,
          final: row.final,
          reason: '',
          note: '',
          at: AT,
        });
    });
    return r;
  });

describe('PRISMA numbers', () => {
  it('always add up, whatever was decided', async () => {
    await fc.assert(
      fc.property(anyReview, (r) => {
        const f = flowOf(r);
        expect(f.databases + f.registers).toBe(f.identified);
        expect(f.identified).toBe(f.duplicates + f.screened + f.pending);
        expect(f.screened).toBe(f.excluded + f.sought);
        expect(f.conflicts).toBeLessThanOrEqual(f.pending);
        expect(includedRecords(r)).toHaveLength(f.sought);
        expect(prismaSvg(f).includes('DRAFT')).toBe(f.pending > 0);
      }),
      { numRuns: 500 },
    );
  });
  it('treats maybe as advancing and leaves open conflicts out of the screened number', () => {
    const r = review(
      [1, 2, 3, 4].map((i) => record(i)),
      { partner: PARTNER },
    );
    const pairs: [Decision, Decision][] = [
      ['include', 'maybe'],
      ['exclude', 'exclude'],
      ['maybe', 'exclude'],
      ['exclude', 'include'],
    ];
    pairs.forEach(([a, b], i) => {
      r.mine.set(i + 1, judge(i + 1, a, a === 'exclude' ? 'Wrong population' : ''));
      r.partner.set(i + 1, judge(i + 1, b, b === 'exclude' ? 'Wrong outcome' : ''));
    });
    expect(conflictsOf(r).map((c) => c.id)).toEqual([3, 4]);
    expect(outcomeOf(r, 2)).toMatchObject({ reason: 'Wrong population / Wrong outcome' });
    expect(flowOf(r)).toMatchObject({ screened: 2, excluded: 1, sought: 1, conflicts: 2 });
    const before = agreementOf(r);
    r.resolutions.set(3, { recordId: 3, final: 'include', reason: '', note: '', at: AT });
    expect(flowOf(r)).toMatchObject({ screened: 3, sought: 2, conflicts: 1 });
    expect(agreementOf(r)).toEqual(before);
  });
  it('escapes source names in the figure', () => {
    const r = review([record(1)]);
    r.project.imports[0]!.source = '<script>&"';
    const svg = prismaSvg(flowOf(r));
    expect(svg).toContain('&lt;script&gt;&amp;&quot;');
    expect(svg).not.toContain('<script');
  });
});

describe('duplicates', () => {
  const base = 'Tai chi and falls in community-dwelling older adults: a randomised trial';
  it('finds identifier matches and near-equal titles, and explains each', () => {
    const records = [
      record(1, { title: base, year: 2019, doi: '10.5555/a' }),
      record(2, { title: base.toUpperCase() + '.', year: 2020, abstract: 'Yes.' }),
      record(3, { title: base.replace('randomised', 'randomized'), year: 2019 }),
      record(4, { title: base, year: 2012 }),
      record(5, { title: 'Something else entirely about sleep', year: 2019, doi: '10.5555/a' }),
      record(6, { title: 'Vitamin D and gait speed', year: 2019 }),
    ];
    const groups = findDuplicates(records, []);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ ids: [1, 2, 3, 5], keep: 2, certain: false });
    expect(groups[0]!.why).toEqual(
      expect.arrayContaining(['Same DOI', 'Same title', expect.stringMatching(/^Similar title/)]),
    );
  });
  it('offers bulk confirmation only when identifier and title both agree', () => {
    const pair = (over: object) =>
      findDuplicates(
        [
          record(1, { title: base, doi: '10.5555/a' }),
          record(2, { title: base, doi: '10.5555/a', ...over }),
        ],
        [],
      )[0]!.certain;
    expect(pair({})).toBe(true);
    expect(pair({ title: 'Erratum' })).toBe(false);
    expect(pair({ doi: '10.5555/b' })).toBe(false);
  });
  it('does not ask again about records a person called different', () => {
    const records = [record(1, { title: base }), record(2, { title: base })];
    expect(findDuplicates(records, ['1-2'])).toEqual([]);
  });
  it('prefers to keep the record that was already screened', () => {
    const records = [record(1, { title: base, abstract: 'x' }), record(2, { title: base })];
    expect(findDuplicates(records, [], new Set([2]))[0]!.keep).toBe(2);
  });
  it('misses no pair that a full comparison finds', async () => {
    const words = fc.constantFrom('falls', 'gait', 'older', 'adults', 'trial', 'of', 'the', 'yoga');
    const title = fc.array(words, { minLength: 1, maxLength: 7 }).map((w) => w.join(' '));
    await fc.assert(
      fc.property(fc.array(title, { minLength: 2, maxLength: 12 }), (titles) => {
        const records = titles.map((t, i) => record(i + 1, { title: t }));
        const grouped = new Set(findDuplicates(records, []).flatMap((g) => g.ids));
        titles.forEach((a, i) =>
          titles.forEach((b, j) => {
            if (i >= j) return;
            const [x, y] = [new Set(a.split(' ')), new Set(b.split(' '))];
            const overlap = (2 * [...x].filter((w) => y.has(w)).length) / (x.size + y.size);
            if (overlap >= 0.7 && titleSimilarity(a, b) >= 0.85) {
              expect(grouped.has(i + 1) && grouped.has(j + 1)).toBe(true);
            }
          }),
        );
      }),
    );
  });
  it('handles 5,000 records quickly', () => {
    const records = asRecords(synthetic(5000));
    const start = performance.now();
    findDuplicates(records, []);
    const ms = performance.now() - start;
    console.log(`duplicate search, 5,000 records: ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(5000);
  });
});

describe('reading aids', () => {
  it('marks whole words, wildcards and phrases, and nothing else', () => {
    const inc = termPattern(['randomi*', 'older adults', '(c++']);
    const exc = termPattern(['athletes']);
    const text = 'Randomised trial in older  adults, not athletes; nonrandomised (c++) too.';
    const marks = highlight(text, inc, exc);
    expect(marks.map((m) => m.text).join('')).toBe(text);
    expect(marks.filter((m) => m.mark).map((m) => [m.text, m.mark])).toEqual([
      ['Randomised', 'include'],
      ['older  adults', 'include'],
      ['athletes', 'exclude'],
      ['(c++', 'include'],
    ]);
    expect(termPattern(['', ' * '])).toBeNull();
  });
  it('stays fast with hostile terms', () => {
    const start = performance.now();
    highlight('a'.repeat(60_000), termPattern(['*a*a*a*a*b']), null);
    expect(performance.now() - start).toBeLessThan(2000);
  });
  it('splits structured abstracts without losing text', () => {
    expect(abstractSections('BACKGROUND: One. METHODS AND SETTING: Two: x. RCT: no')).toEqual([
      { label: 'BACKGROUND', body: 'One.' },
      { label: 'METHODS AND SETTING', body: 'Two: x. RCT: no' },
    ]);
    expect(abstractSections('Plain text.')).toEqual([{ label: '', body: 'Plain text.' }]);
  });
});

describe('exports', () => {
  const r = review(asRecords(synthetic(4)));
  r.records[0]!.title = '=HYPERLINK("http://x","y")';
  r.records[1]!.title = 'Line\nbreak\nER  - ';
  for (const rec of r.records) r.mine.set(rec.id, judge(rec.id, 'include', '', 'my "note"'));
  r.mine.set(4, judge(4, 'exclude', 'Wrong population'));

  it('writes CSV that spreadsheets cannot run', () => {
    expect(csvCell('=1+1')).toBe('"\'=1+1"');
    expect(csvCell(' @x')).toBe('"\' @x"');
    expect(csvCell(-3)).toBe('"-3"');
    expect(includedCsv(r)).toContain('"\'=HYPERLINK(""http://x"",""y"")"');
    expect(includedCsv(r).match(/\r\n/g)).toHaveLength(4);
    expect(decisionsCsv(r)).toContain('"my ""note"""');
  });
  it('writes RIS that reads back unchanged', () => {
    const back = parseFile(toRis(includedRecords(r)).replace(/\r\n/g, '\n'));
    expect(back.warnings).toEqual([]);
    expect(back.references).toHaveLength(3);
    back.references.forEach((ref, i) => {
      const want = r.records[i]!;
      expect({ ...ref, id: want.id, importId: 1, dupOf: null }).toEqual({
        ...want,
        title: want.title.replace(/\s+/g, ' ').trim(),
      });
    });
  });
});

describe('files between reviewers', () => {
  const lead = () => {
    const r = review([record(1), record(2), record(3, { dupOf: 1 })]);
    r.mine.set(1, judge(1, 'exclude', 'SENTINEL-REASON', 'SENTINEL-NOTE'));
    r.mine.set(2, judge(2, 'maybe'));
    r.resolutions.set(1, {
      recordId: 1,
      final: 'include',
      reason: '',
      note: 'SENTINEL-RES',
      at: AT,
    });
    r.partner.set(1, judge(1, 'include', '', 'SENTINEL-PARTNER'));
    return r;
  };
  const partnerFile = (over: Partial<DecisionFile> = {}): DecisionFile => ({
    reviewId: 'review-000001',
    setId: 'set-00000001',
    reviewer: { id: 'reviewer-two', name: 'Two' },
    exportedAt: AT,
    judgements: [judge(1, 'include'), judge(2, 'include')],
    ...over,
  });

  it('tells the second reviewer nothing about the first one’s screening', () => {
    const withWork = packageFile(lead());
    const without = lead();
    without.mine.clear();
    without.partner.clear();
    without.resolutions.clear();
    // Byte for byte the same file, whether the lead screened nothing or everything.
    expect(withWork).toBe(packageFile(without));
    expect(withWork).not.toMatch(/SENTINEL|Reviewer One|"decision"|"note"/);
    const read = readFile(withWork);
    expect(read.kind === 'package' && read.data.records.map((r) => r.id)).toEqual([1, 2]);
  });
  it('keeps the lead blind until every record is decided', () => {
    const r = lead();
    r.mine.delete(2);
    expect(() => checkMerge(r, partnerFile())).toThrow(/still have 1 record to decide/);
  });
  it('refuses files that do not belong', () => {
    const r = lead();
    expect(checkMerge(r, partnerFile())).toMatchObject({ undecided: 0 });
    expect(() => checkMerge(r, partnerFile({ reviewId: 'other-00000' }))).toThrow(
      /different review/,
    );
    expect(() => checkMerge(r, partnerFile({ setId: 'other-00000' }))).toThrow(/different version/);
    expect(() => checkMerge(r, partnerFile({ reviewer: r.project.me }))).toThrow(/your own/);
    expect(() => checkMerge(r, partnerFile({ judgements: [judge(3, 'include')] }))).toThrow(
      /not in this review/,
    );
    r.project.partner = { ...PARTNER, exportedAt: '2027-01-01T00:00:00.000Z' };
    expect(() => checkMerge(r, partnerFile())).toThrow(/older/);
    r.project.partner = { ...PARTNER, id: 'reviewer-three' };
    expect(() => checkMerge(r, partnerFile())).toThrow(/not three/);
    r.project.role = 'second';
    expect(() => checkMerge(r, partnerFile())).toThrow(/lead reviewer/);
  });
  it('counts what a newer file would change', () => {
    const r = lead();
    r.project.partner = PARTNER;
    r.partner.set(2, judge(2, 'exclude'));
    expect(checkMerge(r, partnerFile({ judgements: [judge(2, 'maybe')] }))).toEqual({
      undecided: 1,
      changed: 1,
      removed: 1,
    });
  });
  it('round-trips decisions and backups', () => {
    const r = lead();
    const file = readFile(decisionFile(r, AT));
    expect(file.kind === 'decisions' && file.data.judgements).toEqual([...r.mine.values()]);
    const history = [{ ...judge(1, 'include'), who: 'me' as const }];
    const backup = readFile(backupFile(r, history));
    expect(backup).toEqual({
      kind: 'backup',
      data: {
        project: r.project,
        records: r.records,
        mine: [...r.mine.values()],
        partner: [...r.partner.values()],
        resolutions: [...r.resolutions.values()],
        history,
      },
    });
  });
  it.each([
    ['not json', '{"a":', /cut short/],
    ['another JSON file', '{}', /not made by tandem-screen/],
    ['a newer version', '{"format":"tandem-screen/package","version":9}', /different version/],
    ['an unknown kind', '{"format":"tandem-screen/x","version":1}', /not known/],
    ['a gutted file', '{"format":"tandem-screen/backup","version":1}', /damaged/],
  ])('rejects %s', (_, text, message) => {
    expect(() => readFile(text)).toThrow(message);
  });
  it('rejects a bad value anywhere in a file', () => {
    const change = (text: string, from: string | RegExp, to: string) => {
      const next = text.replace(from, to);
      expect(next).not.toBe(text);
      return () => readFile(next);
    };
    const decisions = decisionFile(lead(), AT);
    expect(change(decisions, '"exclude"', '"reject"')).toThrow(/unknown value/);
    expect(change(decisions, '"recordId":2', '"recordId":1')).toThrow(/twice/);
    expect(change(decisions, '"recordId":2', '"recordId":-2')).toThrow(/whole number/);
    const backup = backupFile(lead(), []);
    expect(change(backup, '"dupOf":1', '"dupOf":9')).toThrow(/not there/);
    expect(change(backup, /"importId":1/, '"importId":7')).toThrow(/no source/);
  });
});
