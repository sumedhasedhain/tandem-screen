import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backupFile, decisionFile, packageFile, readFile } from '../src/core/files.ts';
import { emptyReference } from '../src/core/parse.ts';
import type { Project, Review } from '../src/core/types.ts';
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
