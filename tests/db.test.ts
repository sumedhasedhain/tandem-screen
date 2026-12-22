import 'fake-indexeddb/auto';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backupFile, decisionFile, packageFile, readFile } from '../src/core/files.ts';
import { agreementOf, changedLater } from '../src/core/outcome.ts';
import { emptyReference } from '../src/core/parse.ts';
import { LIMITS, UserError, type Project, type Review } from '../src/core/types.ts';
import * as db from '../src/db.ts';

const refs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ ...emptyReference(), title: `Title ${i + 1}` }));
const INFO = { source: 'A', kind: 'database', fileName: 'a.ris' } as const;
const load = async (id: string): Promise<Review> => (await db.loadReview(id))!;
const include = { decision: 'include', reason: '' } as const;
const exclude = { decision: 'exclude', reason: 'Wrong population' } as const;

let project: Project;
beforeEach(async () => {
  project = await db.createProject('Falls', 'One');
  await db.addImport(project.id, INFO, refs(3));
});

/** The whole exchange: package out, second reviewer decides, decision file back. */
async function second(lead: string, choices: Record<number, 'include' | 'exclude'>) {
  await db.lockRecords(lead);
  const pack = readFile(packageFile(await load(lead)));
  if (pack.kind !== 'package') throw new Error('package expected');
  const copy = await db.openPackage(pack.data, 'Two');
  for (const [id, decision] of Object.entries(choices))
    await db.saveJudgement(copy.id, Number(id), { decision, reason: '' }, undefined);
  const file = readFile(decisionFile(await load(copy.id), new Date().toISOString()));
  if (file.kind !== 'decisions') throw new Error('decisions expected');
  return { copy, file: file.data };
}

describe('decisions', () => {
  it('are on disk when the promise resolves, with every earlier version in the log', async () => {
    const one = await db.saveJudgement(project.id, 1, include, undefined);
    await db.saveJudgement(project.id, 1, exclude, one);
    expect((await load(project.id)).mine.get(1)).toMatchObject(exclude);
    expect((await db.historyOf(project.id)).map((h) => h.decision)).toEqual(['include', 'exclude']);
  });

  it('never overwrite what another tab decided', async () => {
    await db.saveJudgement(project.id, 1, include, undefined);
    const late = db.saveJudgement(project.id, 1, exclude, undefined);
    await expect(late).rejects.toBeInstanceOf(db.StaleError);
    expect((await load(project.id)).mine.get(1)?.decision).toBe('include');
  });

  it('and notes on one record do not clobber each other', async () => {
    const note = await db.saveJudgement(project.id, 1, { note: 'check the age' }, undefined);
    // A tab that has not seen the note yet can still decide; the note stays.
    await db.saveJudgement(project.id, 1, include, undefined);
    expect((await load(project.id)).mine.get(1)).toMatchObject({
      decision: 'include',
      note: 'check the age',
    });
    await expect(
      db.saveJudgement(project.id, 1, { note: 'other text' }, undefined),
    ).rejects.toBeInstanceOf(db.StaleError);
    await db.saveJudgement(project.id, 1, { note: 'longer note' }, note);
  });

  it('report a failed write instead of pretending', async () => {
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await expect(db.saveJudgement(project.id, 1, include, undefined)).rejects.toThrow('full');
    put.mockRestore();
    const add = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    // The decision row was already written when the log failed: both must be rolled back.
    await expect(db.saveJudgement(project.id, 1, include, undefined)).rejects.toThrow('full');
    add.mockRestore();
    expect((await load(project.id)).mine.size).toBe(0);
    await db.saveJudgement(project.id, 1, include, undefined);
    expect((await load(project.id)).mine.size).toBe(1);
  });

  it('cannot be saved into a deleted review', async () => {
    await db.deleteProject(project.id);
    await expect(db.saveJudgement(project.id, 1, include, undefined)).rejects.toThrow(/deleted/);
    expect(await db.historyOf(project.id)).toEqual([]);
  });
});

describe('records', () => {
  it('screened records cannot be removed with their file', async () => {
    await db.saveJudgement(project.id, 2, include, undefined);
    await expect(db.removeImport(project.id, 1)).rejects.toThrow(/already screened 1 record/);
    await db.addImport(project.id, INFO, refs(2));
    await db.removeImport(project.id, 2);
    expect((await load(project.id)).records.map((r) => r.id)).toEqual([1, 2, 3]);
  });

  it('duplicates stay stored and can be brought back with their decision', async () => {
    await db.saveJudgement(project.id, 2, include, undefined);
    await db.saveDuplicates(project.id, { duplicates: [[2, 1]], distinct: [] });
    // Record 1 then turns out to be a duplicate of 3: record 2 follows.
    await db.saveDuplicates(project.id, { duplicates: [[1, 3]], distinct: [] });
    expect((await load(project.id)).records.map((r) => r.dupOf)).toEqual([3, 3, null]);
    await db.restoreDuplicate(project.id, 2);
    const back = await load(project.id);
    expect(back.records[1]?.dupOf).toBeNull();
    expect(back.project.distinct).toEqual(['2-3']);
    expect(back.mine.get(2)?.decision).toBe('include');
  });

  it('are fixed once the package exists', async () => {
    await db.lockRecords(project.id);
    const { setId } = (await load(project.id)).project;
    await db.lockRecords(project.id);
    expect((await load(project.id)).project.setId).toBe(setId);
    for (const change of [
      db.addImport(project.id, INFO, refs(1)),
      db.removeImport(project.id, 1),
      db.saveDuplicates(project.id, { duplicates: [[2, 1]], distinct: [] }),
      db.restoreDuplicate(project.id, 2),
    ])
      await expect(change).rejects.toThrow(/can no longer change/);
  });
});

describe('removing a file', () => {
  it('brings back duplicates of the records that go with it', async () => {
    await db.addImport(project.id, INFO, refs(1));
    await db.saveDuplicates(project.id, { duplicates: [[1, 4]], distinct: [] });
    await db.removeImport(project.id, 2);
    expect((await load(project.id)).records.map((r) => [r.id, r.dupOf])).toEqual([
      [1, null],
      [2, null],
      [3, null],
    ]);
  });
});

describe('two reviewers', () => {
  it('merge, freeze the independent decisions and settle a conflict', async () => {
    const { copy, file } = await second(project.id, { 1: 'include', 2: 'exclude', 3: 'include' });
    expect((await load(copy.id)).mine.size).toBe(3);
    expect((await load(project.id)).mine.size).toBe(0);
    await expect(db.mergeDecisions(project.id, file)).rejects.toThrow(/still have 3 records/);
    expect((await load(project.id)).partner.size).toBe(0);

    for (const id of [1, 2, 3]) await db.saveJudgement(project.id, id, include, undefined);
    await db.mergeDecisions(project.id, file);
    const merged = await load(project.id);
    expect(merged.partner.get(2)?.decision).toBe('exclude');
    await expect(db.saveJudgement(project.id, 2, exclude, merged.mine.get(2))).rejects.toThrow(
      /final/,
    );

    const settle = { final: 'exclude', reason: 'Wrong outcome', note: '' } as const;
    await expect(db.saveResolution(project.id, 1, settle, undefined)).rejects.toThrow(/conflict/);
    const first = await db.saveResolution(project.id, 2, settle, undefined);
    await expect(db.saveResolution(project.id, 2, settle, undefined)).rejects.toBeInstanceOf(
      db.StaleError,
    );
    expect((await load(project.id)).resolutions.get(2)?.at).toBe(first.at);

    // Merging the same file again keeps the resolution.
    await db.mergeDecisions(project.id, file);
    expect((await load(project.id)).resolutions.size).toBe(1);
  });

  it('keeps the first agreement when a changed file arrives after settling began', async () => {
    const { copy, file } = await second(project.id, { 1: 'exclude', 2: 'exclude', 3: 'include' });
    for (const id of [1, 2, 3]) await db.saveJudgement(project.id, id, include, undefined);
    await db.mergeDecisions(project.id, file);
    const newer = async (id: number) => {
      await db.saveJudgement(copy.id, id, include, (await load(copy.id)).mine.get(id));
      const next = readFile(decisionFile(await load(copy.id), new Date().toISOString()));
      if (next.kind === 'decisions') await db.mergeDecisions(project.id, next.data);
    };
    // Before any conflict is settled, a newer file still counts, but the page can say so.
    await newer(1);
    let now = await load(project.id);
    expect(agreementOf(now).two).toEqual([
      [2, 1],
      [0, 0],
    ]);
    expect(changedLater(now)).toContain('1 decision');

    await db.saveResolution(project.id, 2, { final: 'include', reason: '', note: '' }, undefined);
    const fixed = agreementOf(await load(project.id));
    await newer(2);
    now = await load(project.id);
    expect(now.partner.get(2)?.decision).toBe('include');
    expect(agreementOf(now)).toEqual(fixed);
    expect(changedLater(now)).toContain('changed 1 decision');
  });

  it('a list restored from before sharing accepts the finished decision file', async () => {
    const before = readFile(backupFile(await load(project.id), []));
    if (before.kind !== 'backup') throw new Error('backup expected');
    const { file } = await second(project.id, { 1: 'include', 2: 'include', 3: 'include' });
    const { id } = await db.restoreBackup(before.data);
    const other = await db.restoreBackup(before.data);
    await db.lockRecords(id);
    for (const r of [1, 2, 3]) await db.saveJudgement(id, r, include, undefined);
    await db.mergeDecisions(id, file);
    expect((await load(id)).partner.size).toBe(3);
    // Any difference in the list still counts as another list.
    await db.saveDuplicates(other.id, { duplicates: [[2, 1]], distinct: [] });
    await db.lockRecords(other.id);
    for (const r of [1, 3]) await db.saveJudgement(other.id, r, include, undefined);
    await expect(db.mergeDecisions(other.id, file)).rejects.toThrow(/different version/);
  });

  it('gives one list one id, also when the first version stored a DOI cut short', async () => {
    const cut = { ...refs(1)[0]!, doi: '10.1002/(sici)1097-0258(19981230)17:24' };
    await db.addImport(project.id, INFO, [cut]);
    const copy = await backUpAndRestore(project.id);
    expect(copy.records.at(-1)?.doi).toBe('');
    await db.lockRecords(project.id);
    await db.lockRecords(copy.project.id);
    expect((await load(copy.project.id)).project.setId).toBe(
      (await load(project.id)).project.setId,
    );
  });

  it('a backup restores next to the original, complete', async () => {
    const { file } = await second(project.id, { 1: 'include', 2: 'exclude', 3: 'include' });
    for (const id of [1, 2, 3])
      await db.saveJudgement(project.id, id, id === 1 ? { note: 'n' } : include, undefined);
    await db.saveJudgement(project.id, 1, include, (await load(project.id)).mine.get(1));
    await db.mergeDecisions(project.id, file);
    const original = await load(project.id);
    const backup = readFile(backupFile(original, await db.historyOf(project.id)));
    if (backup.kind !== 'backup') throw new Error('backup expected');
    const copy = await db.restoreBackup(backup.data);
    expect(copy.id).not.toBe(project.id);
    const plain = (r: Review) =>
      JSON.parse(
        backupFile({ ...r, project: { ...r.project, id: 'same-id-000' } }, []).replaceAll(
          copy.id,
          project.id,
        ),
      ) as unknown;
    expect(plain(await load(copy.id))).toEqual(plain(original));
    expect(await db.historyOf(copy.id)).toHaveLength((await db.historyOf(project.id)).length);
    expect(
      (await db.listProjects()).filter((s) => s.project.reviewId === project.reviewId).length,
    ).toBe(3);
  });
});

/** What the header button does: write, check by reading, restore. */
async function backUpAndRestore(id: string): Promise<Review> {
  const file = readFile(backupFile(await load(id), await db.historyOf(id)));
  if (file.kind !== 'backup') throw new Error('backup expected');
  return load((await db.restoreBackup(file.data)).id);
}

describe('a backup can always be restored', () => {
  const back = { decision: null, reason: '' } as const;

  it('after an undo, or an erased note, on records whose file is then removed', async () => {
    const one = await db.saveJudgement(project.id, 1, include, undefined);
    await db.saveJudgement(project.id, 1, back, one);
    const two = await db.saveJudgement(project.id, 2, { note: 'x' }, undefined);
    await db.saveJudgement(project.id, 2, { note: '' }, two);
    await db.addImport(project.id, INFO, refs(2));
    await db.removeImport(project.id, 1);
    expect((await load(project.id)).mine.size).toBe(0);
    expect((await backUpAndRestore(project.id)).records.map((r) => r.id)).toEqual([4, 5]);
  });

  it('when it was written by the first version, with rows of removed records', async () => {
    const r = await load(project.id);
    r.records.shift();
    r.mine.set(1, { recordId: 1, decision: null, reason: '', note: '', at: r.project.createdAt });
    const file = readFile(backupFile(r, []));
    expect(file.kind === 'backup' && file.data.mine).toEqual([]);
    // A number that was never given out is still damage.
    r.mine.set(99, { recordId: 99, decision: null, reason: '', note: '', at: r.project.createdAt });
    expect(() => readFile(backupFile(r, []))).toThrow(/record 99 is unknown/);
  });

  it('because a tab that missed the removal cannot decide on a record that is gone', async () => {
    await db.removeImport(project.id, 1);
    await expect(db.saveJudgement(project.id, 1, include, undefined)).rejects.toThrow(/removed/);
    expect((await load(project.id)).mine.size).toBe(0);
  });

  it('with a blank source name and a very long file name', async () => {
    await db.addImport(
      project.id,
      { ...INFO, source: ' '.repeat(9), fileName: 'f'.repeat(300) },
      refs(1),
    );
    await db.addImport(project.id, { ...INFO, source: 's'.repeat(300) }, refs(1));
    const { project: p } = await backUpAndRestore(project.id);
    expect(p.imports[1]!.source).toBe('f'.repeat(LIMITS.name));
    expect(p.imports[2]!.source).toBe('s'.repeat(LIMITS.name));
  });

  it('whatever was done before', async () => {
    const pick = fc.nat({ max: 30 });
    const step = fc.oneof(
      fc.record({ do: fc.constant('import' as const), n: fc.integer({ min: 1, max: 4 }) }),
      fc.record({
        do: fc.constantFrom(
          ...(['decide', 'undo', 'note', 'erase', 'remove', 'merge', 'restore', 'backup'] as const),
        ),
        n: pick,
      }),
    );
    await fc.assert(
      fc.property(fc.array(step, { minLength: 4, maxLength: 25 }), async (steps) => {
        let { id } = await db.createProject('Random', 'One');
        await db.addImport(id, INFO, refs(3));
        for (const s of [...steps, { do: 'backup' as const, n: 0 }]) {
          const r = await load(id);
          const rec = r.records[s.n % Math.max(1, r.records.length)];
          const file = r.project.imports[s.n % Math.max(1, r.project.imports.length)];
          // Refusals (already screened, already a duplicate) are part of normal use.
          const allowed = async (action: Promise<unknown>) => {
            await action.catch((e: unknown) => {
              if (!(e instanceof UserError)) throw e;
            });
          };
          const judgeIt = (change: db.JudgementChange) =>
            rec && db.saveJudgement(id, rec.id, change, r.mine.get(rec.id));
          if (s.do === 'import') await db.addImport(id, INFO, refs(s.n));
          else if (s.do === 'decide') await judgeIt(s.n % 2 ? include : exclude);
          else if (s.do === 'undo') await judgeIt(back);
          else if (s.do === 'note') await judgeIt({ note: 'note' });
          else if (s.do === 'erase') await judgeIt({ note: '' });
          else if (s.do === 'remove' && file) await allowed(db.removeImport(id, file.id));
          else if (s.do === 'merge' && rec && r.records.length > 1) {
            const kept = r.records[(s.n + 1) % r.records.length]!;
            await allowed(db.saveDuplicates(id, { duplicates: [[rec.id, kept.id]], distinct: [] }));
          } else if (s.do === 'restore' && rec) await db.restoreDuplicate(id, rec.id);
          else if (s.do === 'backup') {
            const copy = await backUpAndRestore(id);
            const plain = (x: Review) => ({
              records: x.records.map((y) => ({ ...y, projectId: '' })),
              mine: [...x.mine.values()].map((y) => ({ ...y, projectId: '' })),
              project: { ...x.project, id: '' },
            });
            expect(plain(copy)).toEqual(plain(r));
            id = copy.project.id;
          }
        }
      }),
      { numRuns: 60 },
    );
  }, 60_000);
});
