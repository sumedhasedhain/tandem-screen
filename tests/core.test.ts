import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { synthetic } from '../scripts/synthetic.ts';
import { findDuplicates as search, looksSame, titleSimilarity } from '../src/core/dedupe.ts';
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
import { cohenKappa, kappaText } from '../src/core/kappa.ts';
import { agreementOf, changedLater, conflictsOf, flowOf, outcomeOf } from '../src/core/outcome.ts';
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

describe('kappa in words', () => {
  it.each([
    [
      [
        [5, 0],
        [0, 5],
      ],
      '1.00',
    ],
    [
      [
        [4, 0],
        [3, 0],
      ],
      '0.00',
    ],
    [
      [
        [41, 0],
        [59, 0],
      ],
      '0.00',
    ],
  ])('gives no interval of width zero for %j', (table, value) => {
    expect(kappaText(cohenKappa(table))).toBe(
      `${value} (no confidence interval: the standard error is 0 for this table)`,
    );
  });
  it('gives the interval otherwise', () => {
    expect(
      kappaText(
        cohenKappa([
          [61, 2],
          [6, 25],
        ]),
      ),
    ).toMatch(/^0\.80 \(95% CI 0\.\d\d to 0\.\d\d\)$/);
    expect(
      kappaText(
        cohenKappa([
          [9, 0],
          [0, 0],
        ]),
      ),
    ).toMatch(/not defined/);
  });
});

const findDuplicates = (...args: Parameters<typeof search>) => search(...args).groups;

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

describe('agreement', () => {
  it('stays with the decisions held when settling began, and counts later changes', () => {
    const r = review(
      [1, 2, 3].map((i) => record(i)),
      { partner: PARTNER },
    );
    for (const i of [1, 2, 3]) r.mine.set(i, judge(i, 'include'));
    r.partner.set(1, judge(1, 'exclude'));
    r.partner.set(2, judge(2, 'include'));
    const before = agreementOf(r);
    r.project.agreed = {
      at: AT,
      decisions: [
        [1, 'exclude'],
        [2, 'include'],
      ],
    };
    expect(changedLater(r)).toBeNull();
    r.partner.set(1, judge(1, 'include'));
    r.partner.set(3, judge(3, 'include'));
    expect(agreementOf(r)).toEqual(before);
    expect(changedLater(r)).toContain('changed 1 decision and added 1');
  });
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
  it('never links different articles through a DOI that was cut short', () => {
    const sici = (page: string) => `10.1002/(sici)1097-0258(19981230)17:24<${page}>3.0.co;2-8`;
    const records = ['1::aid-a', '2::aid-b', '3::aid-c'].map((x, i) =>
      record(i + 1, { title: `Unrelated subject ${'abc'[i]!.repeat(9)}`, doi: sici(x) }),
    );
    expect(findDuplicates(records, [])).toEqual([]);
  });
  it('allows one year between similar titles, not two', () => {
    const at = (year: number | null) =>
      findDuplicates([record(1, { title: base, year: 2019 }), record(2, { title: base, year })], [])
        .length;
    expect([2017, 2018, 2019, 2020, 2021, null].map(at)).toEqual([0, 1, 1, 1, 0, 1]);
  });
  it('does not chain a title through the years', () => {
    const records = Array.from({ length: 12 }, (_, i) =>
      record(i + 1, { title: 'Editorial', year: 2000 + i }),
    );
    for (const { ids } of findDuplicates(records, [])) {
      const years = ids.map((id) => records[id - 1]!.year!);
      expect(Math.max(...years) - Math.min(...years)).toBeLessThanOrEqual(1);
    }
  });
  it('preselects only what looks like the same article', () => {
    const pair = (a: object, b: object) =>
      looksSame(record(1, { title: base, ...a }), record(2, { title: base, ...b }));
    expect(pair({}, {})).toBe(true);
    expect(pair({}, { title: base.replace('randomised', 'randomized') })).toBe(true);
    expect(pair({ doi: '10.5555/a' }, { doi: '10.5555/b' })).toBe(false);
    expect(pair({ title: `${base}, part 1` }, { title: `${base}, part 2` })).toBe(false);
    expect(pair({ title: 'Editorial' }, { title: 'Editorial' })).toBe(false);
    expect(pair({ year: 2010 }, { year: 2012 })).toBe(false);
    expect(pair({ doi: '10.5555/a' }, { doi: '10.5555/a', title: 'Erratum' })).toBe(false);
  });
  it('finds titles that differ only in hyphens and spaces', () => {
    const records = [
      record(1, { title: 'Home-based follow-up after meta-analysis' }),
      record(2, { title: 'Homebased followup after metaanalysis' }),
    ];
    expect(findDuplicates(records, [])[0]?.ids).toEqual([1, 2]);
  });
  it('sets titles and DOIs aside that very many records share', () => {
    const many = Array.from({ length: 6000 }, (_, i) =>
      record(i + 1, { title: 'Editorial', year: 2020, doi: i < 3000 ? '10.5555/supplement' : '' }),
    );
    many.push(record(6001, { title: base }), record(6002, { title: base }));
    const { groups, common } = search(many, []);
    expect(groups.map((g) => g.ids)).toEqual([[6001, 6002]]);
    expect(common).toEqual({ count: 6000, example: 'Editorial' });
  }, 60_000);
  it('still offers an exact copy of a title that resembles many others', () => {
    const title = (i: number) => `Annual conference of the imaginary falls society, abstract ${i}`;
    const records = Array.from({ length: 40 }, (_, i) => record(i + 1, { title: title(i + 1) }));
    records.push(record(41, { title: title(40) }));
    const { groups, common } = search(records, []);
    expect(groups).toMatchObject([{ ids: [40, 41], why: ['Same title'] }]);
    expect(common.count).toBe(41);
  });
  it('asks about every matching pair in the end, also when its partner was removed', () => {
    // 1 and 3 are two years apart, and each is like 2. Whatever 2 turns out to be, 3 comes up.
    const records = [2015, 2016, 2017].map((year, i) => record(i + 1, { title: base, year }));
    const distinct: string[] = [];
    const asked = new Set<number>();
    for (let round = 0; round < 5; round++) {
      const [group] = findDuplicates(records, distinct);
      if (!group) break;
      group.ids.forEach((id) => asked.add(id));
      const [kept, dup] = group.ids as [number, number];
      if (looksSame(records[kept - 1]!, records[dup - 1]!)) records[dup - 1]!.dupOf = kept;
      else distinct.push(`${kept}-${dup}`);
    }
    expect([...asked]).toEqual([1, 2, 3]);
    expect(distinct).toEqual(['1-3']);
    expect(findDuplicates(records, distinct)).toEqual([]);
    // Said once about the removed copy, it need not be said again about the kept one.
    expect(findDuplicates(records, ['2-3'])).toEqual([]);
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
    // Generous on a shared build machine; the figure in the documents is from a normal computer.
    expect(ms).toBeLessThan(process.env.CI ? 60_000 : 5000);
  }, 90_000);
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
    expect(performance.now() - start).toBeLessThan(process.env.CI ? 20_000 : 2000);
  }, 30_000);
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
      reasons: 0,
    });
    r.partner.set(1, judge(1, 'exclude', 'Wrong population'));
    r.partner.set(2, judge(2, 'include'));
    expect(
      checkMerge(
        r,
        partnerFile({ judgements: [judge(1, 'exclude', 'Wrong outcome'), judge(2, 'include')] }),
      ),
    ).toEqual({ undecided: 0, changed: 0, removed: 0, reasons: 1 });
  });
  it('still opens packages that carry the unused lead id of the first version', () => {
    const old = packageFile(lead()).replace('"reasons"', '"leadId":"reviewer-one","reasons"');
    expect(readFile(old).kind).toBe('package');
  });
  it('a merge basis survives a backup', () => {
    const r = lead();
    r.project.partner = { ...PARTNER, replaced: 2 };
    r.project.agreed = { at: AT, decisions: [[1, 'include']] };
    const back = readFile(backupFile(r, []));
    expect(back.kind === 'backup' && back.data.project).toEqual(r.project);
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
