export type Decision = 'include' | 'exclude' | 'maybe';

/** A reference as read from a file, before it belongs to a review. */
export interface Reference {
  title: string;
  abstract: string;
  authors: string[];
  year: number | null;
  journal: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  pmid: string;
  keywords: string[];
  /** RIS reference type, for example JOUR. */
  type: string;
}

export interface Rec extends Reference {
  id: number;
  importId: number;
  /** Id of the record that was kept, when this one was confirmed as a duplicate. */
  dupOf: number | null;
}

export interface ImportInfo {
  id: number;
  source: string;
  kind: 'database' | 'register';
  fileName: string;
  count: number;
  at: string;
}

export interface Reviewer {
  id: string;
  name: string;
}

export interface Criteria {
  reasons: string[];
  includeTerms: string[];
  excludeTerms: string[];
}

export interface Project extends Criteria {
  /** Local to this browser. Two copies of one review never share it. */
  id: string;
  /** Shared by both reviewers' copies. */
  reviewId: string;
  title: string;
  role: 'lead' | 'second';
  me: Reviewer;
  createdAt: string;
  imports: ImportInfo[];
  /** The next free record id. Ids are never reused. */
  nextId: number;
  /** Pairs of record ids that a person said are different, as "low-high". */
  distinct: string[];
  /** Set when the record list is shared; from then on it cannot change. */
  setId: string | null;
  /** `replaced` counts decisions that a newer file changed before settling began. */
  partner: (Reviewer & { exportedAt: string; mergedAt: string; replaced?: number }) | null;
  /**
   * The partner's decisions at the moment the first conflict was settled. Agreement is counted from
   * these for good, because later changes can come out of the discussion.
   */
  agreed?: { at: string; decisions: [number, Decision][] };
  lastBackupAt: string | null;
}

export interface Judgement {
  recordId: number;
  decision: Decision | null;
  reason: string;
  note: string;
  at: string;
}

export interface Resolution {
  recordId: number;
  final: 'include' | 'exclude';
  reason: string;
  note: string;
  at: string;
}

export interface HistoryEntry extends Judgement {
  who: 'me' | 'partner' | 'resolution';
}

export interface Review {
  project: Project;
  records: Rec[];
  mine: Map<number, Judgement>;
  partner: Map<number, Judgement>;
  resolutions: Map<number, Resolution>;
}

export const LIMITS = {
  fileBytes: 60 * 1024 * 1024,
  backupBytes: 200 * 1024 * 1024,
  records: 20_000,
  field: 60_000,
  authors: 500,
  note: 5_000,
  name: 120,
  reasons: 9,
  terms: 100,
} as const;

export const DEFAULT_REASONS = [
  'Wrong population',
  'Wrong intervention',
  'Wrong comparator',
  'Wrong outcome',
  'Wrong study design',
  'Not primary research',
];

/** An error whose message is written for the person using the app. */
export class UserError extends Error {}
