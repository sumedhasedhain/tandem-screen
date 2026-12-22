import { advances, basisOf } from './core/outcome.ts';
import { checkMerge, listId, type Backup, type DecisionFile, type Package } from './core/files.ts';
import { repairDoi } from './core/text.ts';
import {
  DEFAULT_REASONS,
  LIMITS,
  UserError,
  type Criteria,
  type Decision,
  type HistoryEntry,
  type ImportInfo,
  type Judgement,
  type Project,
  type Rec,
  type Reference,
  type Resolution,
  type Review,
} from './core/types.ts';

// One row per record and per decision, keyed [project id, record id]. Two tabs therefore never
// write the same row unless two people decide on the same record, and that case is checked.
const STORES = ['projects', 'records', 'mine', 'partner', 'resolutions', 'history'] as const;
type Store = (typeof STORES)[number];

/** Another tab changed the same thing first. The write was not made. */
export class StaleError extends Error {
  current: Judgement | undefined;
  constructor(current: Judgement | undefined) {
    super('changed in another tab');
    this.current = current;
  }
}

let connection: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('tandem-screen', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('projects', { keyPath: 'id' });
      for (const name of ['records', 'mine', 'partner', 'resolutions'])
        db.createObjectStore(name, {
          keyPath: ['projectId', name === 'records' ? 'id' : 'recordId'],
        });
      db.createObjectStore('history', { autoIncrement: true }).createIndex('project', 'projectId');
    };
    request.onerror = () => reject(request.error ?? new Error('could not open the database'));
    request.onblocked = () => reject(new Error('another tab is blocking the database'));
    request.onsuccess = () => {
      const db = request.result;
      const forget = () => {
        db.close();
        connection = null;
      };
      db.onversionchange = forget;
      db.onclose = forget;
      resolve(db);
    };
  }).catch((error: unknown) => {
    connection = null;
    throw error;
  });
  return connection;
}

const wait = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('storage request failed'));
  });

type Get = (store: Store) => IDBObjectStore;

/** Runs one transaction. Resolves only after it is complete, so "saved" always means on disk. */
async function transact<T>(
  stores: readonly Store[],
  mode: IDBTransactionMode,
  work: (store: Get) => Promise<T>,
): Promise<T> {
  const db = await open();
  const tx = db.transaction(stores, mode, { durability: 'strict' });
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('the browser cancelled the write'));
  });
  done.catch(() => undefined);
  let result: T;
  try {
    result = await work((name) => tx.objectStore(name));
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // Already aborted by the browser.
    }
    throw error;
  }
  await done;
  return result;
}

const range = (projectId: string) => IDBKeyRange.bound([projectId], [projectId, []]);

async function projectIn(store: Get, id: string): Promise<Project> {
  const project = (await wait(store('projects').get(id))) as Project | undefined;
  if (!project)
    throw new UserError('This review was deleted in another tab. Go back to the list of reviews.');
  return project;
}

const requireOpen = (p: Project) => {
  if (p.setId)
    throw new UserError(
      'The record list was shared with the second reviewer, so it can no longer change.',
    );
};

export function newId(): string {
  // getRandomValues also works on plain http, where randomUUID does not exist.
  return [...crypto.getRandomValues(new Uint8Array(16))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const now = () => new Date().toISOString();

export interface Summary {
  project: Project;
  records: number;
  decided: number;
}

export const listProjects = () =>
  transact(['projects', 'records', 'mine'], 'readonly', async (store) => {
    const projects = (await wait(store('projects').getAll())) as Project[];
    const out: Summary[] = [];
    for (const project of projects) {
      const records = (await wait(store('records').getAll(range(project.id)))) as Rec[];
      const active = new Set(records.filter((r) => r.dupOf === null).map((r) => r.id));
      const mine = (await wait(store('mine').getAll(range(project.id)))) as Judgement[];
      out.push({
        project,
        records: active.size,
        decided: mine.filter((j) => j.decision && active.has(j.recordId)).length,
      });
    }
    return out.sort((a, b) => (a.project.createdAt < b.project.createdAt ? 1 : -1));
  });

export const loadReview = (id: string) =>
  transact(['projects', 'records', 'mine', 'partner', 'resolutions'], 'readonly', async (store) => {
    const project = (await wait(store('projects').get(id))) as Project | undefined;
    if (!project) return null;
    const byRecord = async <T extends { recordId: number }>(name: Store) =>
      new Map(
        ((await wait(store(name).getAll(range(id)))) as T[]).map((row) => [row.recordId, row]),
      );
    const review: Review = {
      project,
      records: ((await wait(store('records').getAll(range(id)))) as Rec[]).map((r) => ({
        ...r,
        doi: repairDoi(r.doi),
      })),
      mine: await byRecord<Judgement>('mine'),
      partner: await byRecord<Judgement>('partner'),
      resolutions: await byRecord<Resolution>('resolutions'),
    };
    return review;
  });

export async function createProject(title: string, reviewer: string): Promise<Project> {
  const project: Project = {
    id: newId(),
    reviewId: newId(),
    title,
    role: 'lead',
    me: { id: newId(), name: reviewer },
    createdAt: now(),
    reasons: DEFAULT_REASONS,
    includeTerms: [],
    excludeTerms: [],
    imports: [],
    nextId: 1,
    distinct: [],
    setId: null,
    partner: null,
    lastBackupAt: null,
  };
  await transact(['projects'], 'readwrite', (store) => wait(store('projects').add(project)));
  return project;
}

/** Opens a reviewer package as a separate project, so it can never touch an existing one. */
export async function openPackage(data: Package, reviewer: string): Promise<Project> {
  const project: Project = {
    id: newId(),
    reviewId: data.reviewId,
    title: data.title,
    role: 'second',
    me: { id: newId(), name: reviewer },
    createdAt: now(),
    reasons: data.reasons,
    includeTerms: data.includeTerms,
    excludeTerms: data.excludeTerms,
    imports: [
      {
        id: 0,
        source: 'Reviewer package',
        kind: 'database',
        fileName: '',
        count: data.records.length,
        at: now(),
      },
    ],
    nextId: data.records.reduce((n, r) => Math.max(n, r.id + 1), 1),
    distinct: [],
    setId: data.setId,
    partner: null,
    lastBackupAt: null,
  };
  await transact(['projects', 'records'], 'readwrite', async (store) => {
    for (const r of data.records) store('records').add({ ...r, projectId: project.id });
    await wait(store('projects').add(project));
  });
  return project;
}

/** Restores a backup next to whatever is already here. It never replaces a review. */
export async function restoreBackup(data: Backup): Promise<Project> {
  const projectId = newId();
  const project: Project = { ...data.project, id: projectId };
  await transact(STORES, 'readwrite', async (store) => {
    for (const name of ['records', 'mine', 'partner', 'resolutions', 'history'] as const)
      for (const row of data[name]) store(name).add({ ...row, projectId });
    await wait(store('projects').add(project));
  });
  return project;
}

export const deleteProject = (id: string) =>
  transact(STORES, 'readwrite', async (store) => {
    for (const name of ['records', 'mine', 'partner', 'resolutions'] as const)
      store(name).delete(range(id));
    for (const key of await wait(store('history').index('project').getAllKeys(id)))
      store('history').delete(key);
    await wait(store('projects').delete(id));
  });

async function changeProject(
  id: string,
  change: (p: Project) => void,
  stores: readonly Store[] = [],
  more?: (store: Get, p: Project) => Promise<unknown>,
): Promise<Project> {
  return transact(['projects', ...stores], 'readwrite', async (store) => {
    const project = await projectIn(store, id);
    change(project);
    await more?.(store, project);
    await wait(store('projects').put(project));
    return project;
  });
}

export const saveCriteria = (id: string, criteria: Criteria) =>
  changeProject(id, (p) => Object.assign(p, criteria));

export const markBackup = (id: string, at: string) =>
  changeProject(id, (p) => {
    p.lastBackupAt = at;
  });

/** Freezes the record list, so that both reviewers judge exactly the same records. */
export const lockRecords = (id: string) =>
  changeProject(
    id,
    () => undefined,
    ['records'],
    async (store, p) => {
      p.setId ??= listId((await wait(store('records').getAll(range(id)))) as Rec[]);
    },
  );

export const addImport = (
  id: string,
  info: Pick<ImportInfo, 'source' | 'kind' | 'fileName'>,
  references: readonly Reference[],
) =>
  changeProject(id, requireOpen, ['records'], async (store, p) => {
    const total = await wait(store('records').count(range(id)));
    if (total + references.length > LIMITS.records)
      throw new UserError(
        `This would make ${total + references.length} records. The limit is ${LIMITS.records} for one review.`,
      );
    const importId = p.imports.reduce((n, i) => Math.max(n, i.id), 0) + 1;
    for (const ref of references) {
      const record: Rec = { ...ref, id: p.nextId++, importId, dupOf: null };
      store('records').add({ ...record, projectId: id });
    }
    // Never longer or emptier than what a backup may hold.
    const source = (info.source.trim() || info.fileName).slice(0, LIMITS.name);
    p.imports.push({ ...info, source, id: importId, count: references.length, at: now() });
  });

/** Takes an import back, unless something in it was already screened. */
export const removeImport = (id: string, importId: number) =>
  changeProject(id, requireOpen, ['records', 'mine'], async (store, p) => {
    const records = (await wait(store('records').getAll(range(id)))) as Rec[];
    const gone = new Set(records.filter((r) => r.importId === importId).map((r) => r.id));
    const mine = (await wait(store('mine').getAll(range(id)))) as Judgement[];
    const used = mine.filter((j) => gone.has(j.recordId) && (j.decision || j.note)).length;
    if (used)
      throw new UserError(
        `You already screened ${used} ${used === 1 ? 'record' : 'records'} from this file, so it cannot be removed.`,
      );
    // Undone decisions and erased notes leave a row behind, which must go with its record.
    for (const recordId of gone) store('mine').delete([id, recordId]);
    for (const r of records) {
      if (gone.has(r.id)) store('records').delete([id, r.id]);
      else if (r.dupOf !== null && gone.has(r.dupOf)) store('records').put({ ...r, dupOf: null });
    }
    p.imports = p.imports.filter((i) => i.id !== importId);
  });

export interface DuplicateChoice {
  /** Pairs of [duplicate, kept record]. */
  duplicates: [number, number][];
  distinct: string[];
}

export const saveDuplicates = (id: string, choice: DuplicateChoice) =>
  changeProject(id, requireOpen, ['records'], async (store, p) => {
    const get = async (rid: number) =>
      (await wait(store('records').get([id, rid]))) as Rec | undefined;
    for (const [dup, kept] of choice.duplicates) {
      const a = await get(dup);
      const b = await get(kept);
      if (!a || !b || a.dupOf !== null || b.dupOf !== null || dup === kept)
        throw new UserError(
          'These duplicates were changed in another tab. Look at the list again.',
        );
      store('records').put({ ...a, dupOf: kept });
    }
    // Records that already point at one that now goes away follow it to the kept record.
    const moved = new Map(choice.duplicates);
    if (moved.size)
      for (const r of (await wait(store('records').getAll(range(id)))) as Rec[])
        if (r.dupOf !== null && moved.has(r.dupOf))
          store('records').put({ ...r, dupOf: moved.get(r.dupOf)! });
    p.distinct = [...new Set([...p.distinct, ...choice.distinct])];
  });

export const restoreDuplicate = (id: string, recordId: number) =>
  changeProject(id, requireOpen, ['records'], async (store, p) => {
    const r = (await wait(store('records').get([id, recordId]))) as Rec | undefined;
    if (!r || r.dupOf === null) return;
    const pair = r.dupOf < r.id ? `${r.dupOf}-${r.id}` : `${r.id}-${r.dupOf}`;
    if (!p.distinct.includes(pair)) p.distinct.push(pair);
    store('records').put({ ...r, dupOf: null });
  });

export type JudgementChange = { decision: Decision | null; reason: string } | { note: string };

/**
 * Saves a decision or a note. `seen` is what this tab showed when the person acted. When the
 * stored value is different, another tab was faster: nothing is written and StaleError says so.
 */
export const saveJudgement = (
  id: string,
  recordId: number,
  change: JudgementChange,
  seen: Partial<Judgement> | undefined,
) =>
  transact(['projects', 'records', 'mine', 'history'], 'readwrite', async (store) => {
    const project = await projectIn(store, id);
    if (!(await wait(store('records').getKey([id, recordId]))))
      throw new UserError('This record was removed in another tab, together with its file.');
    if (project.partner)
      throw new UserError(
        'The decisions were compared with the other reviewer’s, so they are final. Settle differences under Compare.',
      );
    const stored = (await wait(store('mine').get([id, recordId]))) as Judgement | undefined;
    const stale =
      'note' in change
        ? (stored?.note ?? '') !== (seen?.note ?? '')
        : (stored?.decision ?? null) !== (seen?.decision ?? null) ||
          (stored?.reason ?? '') !== (seen?.reason ?? '');
    if (stale) throw new StaleError(stored);
    const next: Judgement = {
      recordId,
      decision: stored?.decision ?? null,
      reason: stored?.reason ?? '',
      note: stored?.note ?? '',
      ...change,
      at: now(),
    };
    store('mine').put({ ...next, projectId: id });
    // Decisions are also appended to a log that is never rewritten.
    if ('decision' in change) store('history').add({ ...next, who: 'me', projectId: id });
    return next;
  });

export const historyOf = (id: string) =>
  transact(
    ['history'],
    'readonly',
    async (store) => (await wait(store('history').index('project').getAll(id))) as HistoryEntry[],
  );

/** Stores the second reviewer's decisions. The checks run again on what is on disk now. */
export async function mergeDecisions(id: string, file: DecisionFile): Promise<void> {
  await changeProject(
    id,
    () => undefined,
    ['records', 'mine', 'partner', 'resolutions', 'history'],
    async (store, project) => {
      const rows = async (name: Store) =>
        (await wait(store(name).getAll(range(id)))) as Judgement[];
      const map = (items: Judgement[]) => new Map(items.map((j) => [j.recordId, j]));
      const partner = await rows('partner');
      const check = checkMerge(
        {
          project,
          records: (await wait(store('records').getAll(range(id)))) as Rec[],
          mine: map(await rows('mine')),
          partner: map(partner),
          resolutions: new Map(),
        },
        file,
      );
      const before = map(partner);
      // Settled by the first version, which did not keep the basis: these are the best there is.
      if (!project.agreed && (await wait(store('resolutions').count(range(id)))))
        project.agreed = { at: now(), decisions: basisOf(partner) };
      const replaced =
        (project.partner?.replaced ?? 0) + (project.agreed ? 0 : check.changed + check.removed);
      store('partner').delete(range(id));
      for (const j of file.judgements) {
        store('partner').add({ ...j, projectId: id });
        const old = before.get(j.recordId);
        if (j.decision && (old?.decision !== j.decision || old.reason !== j.reason))
          store('history').add({ ...j, who: 'partner', projectId: id });
      }
      project.partner = {
        ...file.reviewer,
        exportedAt: file.exportedAt,
        mergedAt: now(),
        ...(replaced ? { replaced } : {}),
      };
    },
  );
}

export const saveResolution = (
  id: string,
  recordId: number,
  change: Pick<Resolution, 'final' | 'reason' | 'note'>,
  seen: Resolution | undefined,
) =>
  transact(
    ['projects', 'mine', 'partner', 'resolutions', 'history'],
    'readwrite',
    async (store) => {
      const project = await projectIn(store, id);
      const read = async (name: Store) =>
        (await wait(store(name).get([id, recordId]))) as Judgement | undefined;
      const a = (await read('mine'))?.decision;
      const b = (await read('partner'))?.decision;
      if (!a || !b || advances(a) === advances(b))
        throw new UserError('This record is no longer in conflict. Reload the page.');
      const stored = (await wait(store('resolutions').get([id, recordId]))) as
        Resolution | undefined;
      if (stored?.at !== seen?.at) throw new StaleError(undefined);
      const next: Resolution = { recordId, ...change, at: now() };
      if (!project.agreed) {
        const partner = (await wait(store('partner').getAll(range(id)))) as Judgement[];
        store('projects').put({ ...project, agreed: { at: next.at, decisions: basisOf(partner) } });
      }
      store('resolutions').put({ ...next, projectId: id });
      store('history').add({
        recordId,
        decision: next.final,
        reason: next.reason,
        note: next.note,
        at: next.at,
        who: 'resolution',
        projectId: id,
      });
      return next;
    },
  );

export const getJudgement = (id: string, recordId: number) =>
  transact(
    ['mine'],
    'readonly',
    async (store) => (await wait(store('mine').get([id, recordId]))) as Judgement | undefined,
  );
