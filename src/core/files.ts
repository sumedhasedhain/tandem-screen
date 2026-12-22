import { activeRecords } from './outcome.ts';
import { repairDoi } from './text.ts';
import {
  LIMITS,
  UserError,
  type Criteria,
  type Decision,
  type HistoryEntry,
  type ImportInfo,
  type Judgement,
  type Project,
  type Rec,
  type Resolution,
  type Review,
  type Reviewer,
} from './types.ts';

const VERSION = 1;
const PREFIX = 'tandem-screen/';

export interface Package extends Criteria {
  reviewId: string;
  setId: string;
  title: string;
  records: Rec[];
}

export interface DecisionFile {
  reviewId: string;
  setId: string;
  reviewer: Reviewer;
  exportedAt: string;
  judgements: Judgement[];
}

export interface Backup {
  project: Project;
  records: Rec[];
  mine: Judgement[];
  partner: Judgement[];
  resolutions: Resolution[];
  history: HistoryEntry[];
}

export type TandemFile =
  | { kind: 'package'; data: Package }
  | { kind: 'decisions'; data: DecisionFile }
  | { kind: 'backup'; data: Backup };

const write = (kind: TandemFile['kind'], data: object) =>
  JSON.stringify({ format: PREFIX + kind, version: VERSION, ...data });

const shared = (records: readonly Rec[]): Rec[] =>
  records
    .filter((r) => r.dupOf === null)
    .map((r) => ({
      id: r.id,
      importId: 0,
      dupOf: null,
      title: r.title,
      abstract: r.abstract,
      authors: r.authors,
      year: r.year,
      journal: r.journal,
      volume: r.volume,
      issue: r.issue,
      pages: r.pages,
      // As it is shown, so that a list and its restored backup always count as the same.
      doi: repairDoi(r.doi),
      pmid: r.pmid,
      keywords: r.keywords,
      type: r.type,
    }));

/**
 * The id of a record list, worked out from its content. A review restored from a backup made before
 * sharing therefore gets the same id again, and the other reviewer's file still fits.
 */
export function listId(records: readonly Rec[]): string {
  const text = JSON.stringify(shared(records));
  // ponytail: four FNV-style sums, to tell lists apart. Not a protection against forgery;
  // crypto.subtle is missing on plain http and cannot be awaited inside a transaction.
  const sums = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  const primes = [0x01000193, 0x5bd1e995, 0xcc9e2d51, 0x1b873593];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    for (let k = 0; k < 4; k++) {
      const x = Math.imul(sums[k]! ^ c, primes[k]!);
      sums[k] = x ^ (x >>> 15);
    }
  }
  return sums.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

/**
 * The file for the second reviewer. Built field by field from the records and criteria, so that
 * nothing about the lead's screening can slip in: no decisions, reasons used, notes or progress.
 */
export function packageFile(review: Review): string {
  const p = review.project;
  if (p.role !== 'lead' || !p.setId) throw new Error('Package needs a locked lead review');
  const data: Package = {
    reviewId: p.reviewId,
    setId: p.setId,
    title: p.title,
    reasons: p.reasons,
    includeTerms: p.includeTerms,
    excludeTerms: p.excludeTerms,
    records: shared(review.records),
  };
  return write('package', data);
}

export function decisionFile(review: Review, now: string): string {
  const p = review.project;
  if (!p.setId) throw new Error('Decision file needs a shared record list');
  const data: DecisionFile = {
    reviewId: p.reviewId,
    setId: p.setId,
    reviewer: p.me,
    exportedAt: now,
    judgements: activeRecords(review).flatMap((r) => {
      const j = review.mine.get(r.id);
      return j
        ? [{ recordId: j.recordId, decision: j.decision, reason: j.reason, note: j.note, at: j.at }]
        : [];
    }),
  };
  return write('decisions', data);
}

export function backupFile(review: Review, history: HistoryEntry[]): string {
  const data: Backup = {
    project: review.project,
    records: review.records,
    mine: [...review.mine.values()],
    partner: [...review.partner.values()],
    resolutions: [...review.resolutions.values()],
    history,
  };
  return write('backup', data);
}

// ---- Reading. Files come from other people, so every field is checked and rebuilt. ----

type Raw = Record<string, unknown>;

const bad = (what: string): never => {
  throw new UserError(
    `This tandem-screen file is damaged or was edited: ${what}. Ask for a fresh copy.`,
  );
};
const obj = (v: unknown, what: string): Raw =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Raw) : bad(`${what} is missing`);
const str = (o: Raw, key: string, max: number = LIMITS.field): string => {
  const v = o[key];
  return typeof v === 'string' && v.length <= max ? v : bad(`"${key}" is not valid text`);
};
const id = (o: Raw, key: string): string => {
  const v = str(o, key, 64);
  return /^[\w-]{8,64}$/.test(v) ? v : bad(`"${key}" is not a valid id`);
};
const int = (o: Raw, key: string): number => {
  const v = o[key];
  return Number.isSafeInteger(v) && (v as number) >= 0
    ? (v as number)
    : bad(`"${key}" is not a whole number`);
};
const date = (o: Raw, key: string): string => {
  const v = str(o, key, 40);
  return /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) && !Number.isNaN(Date.parse(v))
    ? v
    : bad(`"${key}" is not a date`);
};
const list = <T>(o: Raw, key: string, max: number, read: (item: unknown) => T): T[] => {
  const v = o[key];
  return Array.isArray(v) && v.length <= max ? v.map(read) : bad(`"${key}" is not a valid list`);
};
const strings = (o: Raw, key: string, max: number, length: number): string[] =>
  list(o, key, max, (v) => str({ [key]: v }, key, length));
const oneOf = <T extends string>(o: Raw, key: string, values: readonly T[]): T =>
  values.find((v) => v === o[key]) ?? bad(`"${key}" has an unknown value`);
const orNull = <T>(o: Raw, key: string, read: (o: Raw, key: string) => T): T | null =>
  o[key] === null ? null : read(o, key);
const unique = <T>(items: T[], key: (item: T) => unknown, what: string): T[] =>
  new Set(items.map(key)).size === items.length ? items : bad(`${what} appear twice`);

const readReviewer = (v: unknown): Reviewer => {
  const o = obj(v, 'reviewer');
  return { id: id(o, 'id'), name: str(o, 'name', LIMITS.name) };
};
const readCriteria = (o: Raw): Criteria => ({
  reasons: strings(o, 'reasons', LIMITS.reasons, LIMITS.name),
  includeTerms: strings(o, 'includeTerms', LIMITS.terms, LIMITS.name),
  excludeTerms: strings(o, 'excludeTerms', LIMITS.terms, LIMITS.name),
});
const readRecord = (v: unknown): Rec => {
  const o = obj(v, 'record');
  return {
    id: int(o, 'id'),
    importId: int(o, 'importId'),
    dupOf: orNull(o, 'dupOf', int),
    title: str(o, 'title'),
    abstract: str(o, 'abstract'),
    authors: strings(o, 'authors', LIMITS.authors, LIMITS.field),
    year: orNull(o, 'year', int),
    journal: str(o, 'journal'),
    volume: str(o, 'volume'),
    issue: str(o, 'issue'),
    pages: str(o, 'pages'),
    doi: str(o, 'doi'),
    pmid: str(o, 'pmid'),
    keywords: strings(o, 'keywords', LIMITS.authors, LIMITS.field),
    type: str(o, 'type', 20),
  };
};
const readRecords = (o: Raw) =>
  unique(list(o, 'records', LIMITS.records, readRecord), (r) => r.id, 'records');

const DECISIONS: readonly Decision[] = ['include', 'exclude', 'maybe'];
const readJudgement = (v: unknown): Judgement => {
  const o = obj(v, 'decision');
  return {
    recordId: int(o, 'recordId'),
    decision: orNull(o, 'decision', (x, k) => oneOf(x, k, DECISIONS)),
    reason: str(o, 'reason', LIMITS.name),
    note: str(o, 'note', LIMITS.note),
    at: date(o, 'at'),
  };
};
const readJudgements = (o: Raw, key: string) =>
  unique(list(o, key, LIMITS.records, readJudgement), (j) => j.recordId, 'decisions');

const readImport = (v: unknown): ImportInfo => {
  const o = obj(v, 'import');
  return {
    id: int(o, 'id'),
    // The first version could store a file name of up to 400 characters here.
    source: str(o, 'source', 400).slice(0, LIMITS.name),
    kind: oneOf(o, 'kind', ['database', 'register']),
    fileName: str(o, 'fileName', 400),
    count: int(o, 'count'),
    at: date(o, 'at'),
  };
};

const readAgreed = (v: unknown): NonNullable<Project['agreed']> => {
  const o = obj(v, 'agreement');
  return {
    at: date(o, 'at'),
    decisions: unique(
      list(o, 'decisions', LIMITS.records, (item): [number, Decision] => {
        const pair = { id: (item as unknown[] | null)?.[0], d: (item as unknown[] | null)?.[1] };
        return [int(pair, 'id'), oneOf(pair, 'd', DECISIONS)];
      }),
      ([recordId]) => recordId,
      'decisions',
    ),
  };
};

const readProject = (v: unknown): Project => {
  const o = obj(v, 'project');
  return {
    id: id(o, 'id'),
    reviewId: id(o, 'reviewId'),
    title: str(o, 'title', LIMITS.name),
    role: oneOf(o, 'role', ['lead', 'second']),
    me: readReviewer(o.me),
    createdAt: date(o, 'createdAt'),
    ...readCriteria(o),
    imports: list(o, 'imports', 1000, readImport),
    nextId: int(o, 'nextId'),
    distinct: strings(o, 'distinct', 2_000_000, 40),
    setId: orNull(o, 'setId', id),
    partner: orNull(o, 'partner', (x) => {
      const p = obj(x.partner, 'partner');
      return {
        ...readReviewer(p),
        exportedAt: date(p, 'exportedAt'),
        mergedAt: date(p, 'mergedAt'),
        ...(p.replaced === undefined ? {} : { replaced: int(p, 'replaced') }),
      };
    }),
    ...(o.agreed === undefined ? {} : { agreed: readAgreed(o.agreed) }),
    lastBackupAt: orNull(o, 'lastBackupAt', date),
  };
};

const readBackup = (o: Raw): Backup => {
  const project = readProject(o.project);
  const records = readRecords(o);
  const byId = new Map(records.map((r) => [r.id, r]));
  const imports = new Set(project.imports.map((i) => i.id));
  for (const r of records) {
    if (r.dupOf !== null && byId.get(r.dupOf)?.dupOf !== null)
      bad(`record ${r.id} is a duplicate of a record that is not there`);
    if (!imports.has(r.importId)) bad(`record ${r.id} has no source`);
    if (r.id >= project.nextId) bad('record numbers do not match');
  }
  const known = <T extends { recordId: number }>(items: T[]) => {
    for (const i of items) if (!byId.has(i.recordId)) bad(`record ${i.recordId} is unknown`);
    return items;
  };
  return {
    project,
    records,
    // The first version kept empty rows of records whose file was removed. Numbers are never given
    // out twice, so such a row can belong to nothing else, and the log still has every step.
    mine: known(
      readJudgements(o, 'mine').filter(
        (j) => byId.has(j.recordId) || j.recordId >= project.nextId || j.recordId === 0,
      ),
    ),
    partner: known(readJudgements(o, 'partner')),
    resolutions: known(
      unique(
        list(o, 'resolutions', LIMITS.records, (v): Resolution => {
          const r = obj(v, 'resolution');
          return {
            recordId: int(r, 'recordId'),
            final: oneOf(r, 'final', ['include', 'exclude']),
            reason: str(r, 'reason', LIMITS.name),
            note: str(r, 'note', LIMITS.note),
            at: date(r, 'at'),
          };
        }),
        (r) => r.recordId,
        'resolutions',
      ),
    ),
    history: list(o, 'history', 5_000_000, (v) => ({
      ...readJudgement(v),
      who: oneOf(obj(v, 'history'), 'who', ['me', 'partner', 'resolution']),
    })),
  };
};

export function readFile(text: string): TandemFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new UserError(
      'This is not a tandem-screen file, or it was cut short while copying. Choose the .json file exactly as it was saved.',
    );
  }
  const o = typeof raw === 'object' && raw !== null ? (raw as Raw) : {};
  const format = typeof o.format === 'string' ? o.format : '';
  if (!format.startsWith(PREFIX))
    throw new UserError('This JSON file was not made by tandem-screen.');
  if (o.version !== VERSION)
    throw new UserError(
      'This file was made by a different version of tandem-screen. Use the same version on both computers.',
    );
  switch (format.slice(PREFIX.length)) {
    case 'package': {
      const records = readRecords(o);
      if (records.some((r) => r.dupOf !== null)) bad('it lists duplicates');
      return {
        kind: 'package',
        data: {
          reviewId: id(o, 'reviewId'),
          setId: id(o, 'setId'),
          title: str(o, 'title', LIMITS.name),
          ...readCriteria(o),
          records,
        },
      };
    }
    case 'decisions':
      return {
        kind: 'decisions',
        data: {
          reviewId: id(o, 'reviewId'),
          setId: id(o, 'setId'),
          reviewer: readReviewer(o.reviewer),
          exportedAt: date(o, 'exportedAt'),
          judgements: readJudgements(o, 'judgements'),
        },
      };
    case 'backup':
      return { kind: 'backup', data: readBackup(o) };
    default:
      throw new UserError('This kind of tandem-screen file is not known to this version.');
  }
}

export interface MergeCheck {
  undecided: number;
  /** For a repeated merge: how the new file differs from the one merged before. */
  changed: number;
  removed: number;
  /** Same decision, other reason for exclusion. */
  reasons: number;
}

/** Refuses files that do not belong to this review, and keeps the lead blind until they finish. */
export function checkMerge(review: Review, file: DecisionFile): MergeCheck {
  const p = review.project;
  if (p.role !== 'lead')
    throw new UserError('Decisions are merged in the lead reviewer’s copy, not in this one.');
  const active = activeRecords(review);
  const open = active.filter((r) => !review.mine.get(r.id)?.decision).length;
  if (open)
    throw new UserError(
      `You still have ${open} ${open === 1 ? 'record' : 'records'} to decide. To keep you blind, the other reviewer’s file opens only after that.`,
    );
  if (file.reviewId !== p.reviewId)
    throw new UserError('This decision file belongs to a different review.');
  if (file.setId !== p.setId)
    throw new UserError(
      'This decision file was made from a different version of the record list. Send the current reviewer package again.',
    );
  if (file.reviewer.id === p.me.id)
    throw new UserError('This is your own decision file. Choose the one from the other reviewer.');
  if (p.partner && p.partner.id !== file.reviewer.id)
    throw new UserError(
      `Decisions from ${p.partner.name} are already merged. This version compares two reviewers, not three.`,
    );
  if (p.partner && file.exportedAt < p.partner.exportedAt)
    throw new UserError('This file is older than the one already merged. Nothing was changed.');
  const ids = new Set(active.map((r) => r.id));
  if (file.judgements.some((j) => !ids.has(j.recordId)))
    throw new UserError('This decision file mentions records that are not in this review.');
  const next = new Map(file.judgements.map((j) => [j.recordId, j]));
  let changed = 0;
  let removed = 0;
  let reasons = 0;
  for (const [key, old] of review.partner) {
    if (!old.decision) continue;
    const now = next.get(key);
    if (!now?.decision) removed++;
    else if (now.decision !== old.decision) changed++;
    else if (now.reason !== old.reason) reasons++;
  }
  return {
    undecided: active.filter((r) => !next.get(r.id)?.decision).length,
    changed,
    removed,
    reasons,
  };
}
