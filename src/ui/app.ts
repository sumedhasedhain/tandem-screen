import { findDuplicates, type DuplicateSearch } from '../core/dedupe.ts';
import { backupFile, readFile } from '../core/files.ts';
import { activeRecords, conflictsOf } from '../core/outcome.ts';
import { LIMITS, UserError, type HistoryEntry, type Project, type Review } from '../core/types.ts';
import * as db from '../db.ts';
import { compareStage } from './compare.ts';
import { button, dialog, download, fileName, h, plural, when } from './dom.ts';
import { duplicatesStage } from './duplicates.ts';
import { homePage } from './home.ts';
import { recordsStage } from './records.ts';
import { reportStage } from './report.ts';
import { screenStage } from './screen.ts';
import { drawStrip } from './strip.ts';

export type Stage = 'records' | 'duplicates' | 'screen' | 'compare' | 'report';

/** What the current page can do when something happens outside it. */
export interface View {
  element: HTMLElement;
  key?: (event: KeyboardEvent) => boolean;
  /** Another tab changed one decision. */
  refresh?: (recordId: number) => void;
  /** Called before leaving; false means something is not saved yet. */
  leave?: () => Promise<boolean>;
  /** True while something the person entered is not on disk. */
  dirty?: () => boolean;
  /** Called after the element is on the page. */
  shown?: () => void;
}

const STAGES: Record<Stage, string> = {
  records: 'Records',
  duplicates: 'Duplicates',
  screen: 'Screen',
  compare: 'Compare',
  report: 'Report',
};

export const app = {
  review: null as Review | null,
  stage: 'records' as Stage,
  view: null as View | null,
  /** Index of the record on screen, marked on the strip. */
  current: -1,
};

const root = document.querySelector<HTMLElement>('#app')!;
const channel = new BroadcastChannel('tandem-screen');
const status = h('p', { class: 'status', role: 'status' });
const alerts = h('div', { class: 'alerts', role: 'alert' });
let shownHash = '';

export const review = (): Review => {
  if (!app.review) throw new Error('no review is open');
  return app.review;
};

let hide = 0;
/** Announces something. It is also shown for a moment, unless the page already makes it plain. */
export function say(text: string, visible = true) {
  status.textContent = text;
  status.classList.toggle('shown', visible);
  clearTimeout(hide);
  if (visible) hide = window.setTimeout(() => status.classList.remove('shown'), 8000);
}

export function clearError() {
  alerts.replaceChildren();
}

export function showError(text: string, ...actions: HTMLElement[]) {
  alerts.replaceChildren(
    h(
      'div',
      { class: 'alert' },
      h('p', {}, text),
      ...actions,
      actions.length ? null : button('Dismiss', clearError),
    ),
  );
}

export function explain(error: unknown): string {
  if (error instanceof UserError) return error.message;
  if (error instanceof DOMException && error.name === 'QuotaExceededError')
    return 'The browser has no storage left for this site. Free some disk space, then try again.';
  console.error(error);
  return `The browser could not complete this (${error instanceof Error ? error.message : 'unknown error'}).`;
}

/** Runs an action and reports what went wrong in words. */
export async function attempt(action: () => Promise<unknown>): Promise<boolean> {
  try {
    clearError();
    await action();
    return true;
  } catch (error) {
    showError(explain(error));
    return false;
  }
}

/** Tells other tabs: one decision changed, or (without recordId) anything about the review. */
export const announce = (id: string, recordId?: number) => channel.postMessage({ id, recordId });

/** Stores a change to the review, then loads and shows what is on disk. */
export async function change(action: () => Promise<Project>, message: string): Promise<boolean> {
  return attempt(async () => {
    const project = await action();
    announce(project.id);
    await reload();
    say(message);
  });
}

export async function reload() {
  if (!app.review) return;
  app.review = await db.loadReview(app.review.project.id);
  render();
}

export const go = (id: string | null, stage: Stage = 'records') => {
  location.hash = id ? `#/${id}/${stage}` : '#/';
};

let groupCache: (DuplicateSearch & { of: Review }) | null = null;
export function duplicateSearch(): DuplicateSearch {
  const r = review();
  if (r.project.setId) return { groups: [], common: { count: 0, example: '' } };
  if (groupCache?.of !== r) {
    const decided = new Set([...r.mine.values()].filter((j) => j.decision).map((j) => j.recordId));
    groupCache = { of: r, ...findDuplicates(r.records, r.project.distinct, decided) };
  }
  return groupCache;
}

/** Runs slow work after the page has been painted, and shows what went wrong instead of nothing. */
export const later = (work: () => void) => {
  const started = app.review;
  setTimeout(() => {
    // Another page, or newer data, has been asked for in the meantime.
    if (app.review !== started) return;
    try {
      work();
    } catch (error) {
      showError(explain(error));
    }
  }, 30);
};

export const undecided = () =>
  activeRecords(review()).filter((r) => !review().mine.get(r.id)?.decision).length;

export async function saveBackup(source: Review = review()) {
  let history: HistoryEntry[] = [];
  try {
    history = await db.historyOf(source.project.id);
  } catch (error) {
    // Storage may be the very thing that failed. The decisions in memory still get out.
    console.error(error);
  }
  const at = new Date().toISOString();
  const text = backupFile(source, history);
  // A backup is worth nothing if it does not open again, so it is read back before it is offered.
  try {
    if (new Blob([text]).size > LIMITS.backupBytes)
      throw new UserError('It is larger than the 200 MB that can be opened again.');
    readFile(text);
  } catch (error) {
    dialog('No backup was saved', (close) => [
      h(
        'p',
        {},
        `The file was checked before saving, and it could not be opened again. ${explain(error)}`,
      ),
      h(
        'p',
        {},
        'Your work is still in this browser. Do not clear its data. Export all records with decisions under Report, and report this as a bug.',
      ),
      h('div', { class: 'actions' }, button('Close', close)),
    ]);
    return;
  }
  download(
    fileName(source.project.title, `private-backup-${at.slice(0, 10)}.json`),
    'application/json',
    text,
  );
  source.project.lastBackupAt = at;
  await db.markBackup(source.project.id, at).catch(() => undefined);
  refreshHeader();
  say(
    'Backup saved to your downloads. It shows your decisions, so never send it to the other reviewer.',
  );
}

const strip = h('canvas', { class: 'strip', 'aria-hidden': 'true' });
export const redrawStrip = () => {
  if (app.review && strip.isConnected) drawStrip(strip, app.review, app.current);
};

function header(r: Review): HTMLElement {
  const { project } = r;
  const stages: Stage[] =
    project.role === 'lead'
      ? ['records', 'duplicates', 'screen', 'compare', 'report']
      : ['screen', 'compare'];
  const label = (s: Stage) =>
    s === 'compare' && project.role === 'second' ? 'Hand over' : STAGES[s];
  const badge: Partial<Record<Stage, string>> = {};
  const left = undecided();
  if (left && r.records.length) badge.screen = `${left.toLocaleString('en')} left`;
  const open = conflictsOf(r).filter((c) => !r.resolutions.has(c.id)).length;
  if (open) badge.compare = plural(open, 'conflict');
  if (groupCache?.of === r && groupCache.groups.length)
    badge.duplicates = `${groupCache.groups.length} to check`;

  return h(
    'header',
    { class: 'top' },
    h(
      'div',
      { class: 'titleline' },
      h('a', { href: '#/', class: 'home' }, 'All reviews'),
      h('h1', {}, project.title),
      h(
        'span',
        { class: 'who' },
        `${project.me.name}, ${project.role === 'lead' ? 'lead reviewer' : 'second reviewer'}`,
      ),
      h(
        'span',
        { class: 'backup' },
        h(
          'span',
          { class: 'muted' },
          project.lastBackupAt
            ? `Private backup saved ${when(project.lastBackupAt)}`
            : 'No backup yet',
        ),
        button('Save backup', () => saveBackup(), { class: 'quiet', id: 'save-backup' }),
      ),
    ),
    h(
      'nav',
      { 'aria-label': 'Steps' },
      ...stages.map((s) =>
        h(
          'a',
          { href: `#/${project.id}/${s}`, 'aria-current': s === app.stage ? 'page' : null },
          label(s),
          badge[s] ? h('span', { class: 'badge' }, badge[s]) : null,
        ),
      ),
    ),
    h(
      'div',
      { class: 'rails' },
      h(
        'div',
        { class: 'names' },
        h('span', {}, project.me.name),
        h(
          'span',
          {},
          project.partner?.name ?? (project.role === 'lead' ? 'Second, sealed' : 'Lead, sealed'),
        ),
      ),
      strip,
    ),
  );
}

export function refreshHeader() {
  const old = root.querySelector('header.top');
  if (!app.review || !old) return;
  const focusId = document.activeElement?.id;
  old.replaceWith(header(app.review));
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  redrawStrip();
}

export function render() {
  const focusId = document.activeElement?.id;
  app.current = -1;
  if (!app.review) {
    document.title = 'tandem-screen';
    return;
  }
  const r = app.review;
  document.title = `${STAGES[app.stage]} · ${r.project.title} · tandem-screen`;
  app.view = {
    records: recordsStage,
    duplicates: duplicatesStage,
    screen: screenStage,
    compare: compareStage,
    report: reportStage,
  }[app.stage]();
  const main = h('main', { class: `stage ${app.stage}` }, app.view.element);
  root.replaceChildren(header(r), alerts, main, status);
  app.view.shown?.();
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  redrawStrip();
}

async function route() {
  if (location.hash === shownHash && app.review) return;
  if (app.view?.leave && !(await app.view.leave())) {
    history.replaceState(null, '', shownHash);
    return;
  }
  clearError();
  shownHash = location.hash;
  const [, id, stage] = /^#\/([\w-]{8,64})\/([a-z]+)$/.exec(location.hash) ?? [];
  if (id) {
    try {
      if (app.review?.project.id !== id) app.review = await db.loadReview(id);
    } catch (error) {
      app.review = null;
      root.replaceChildren(alerts);
      showError(
        explain(error),
        button('Try again', () => location.reload()),
      );
      return;
    }
    if (app.review) {
      const allowed =
        app.review.project.role === 'lead' ? Object.keys(STAGES) : ['screen', 'compare'];
      app.stage = (allowed.includes(stage ?? '') ? stage : 'screen') as Stage;
      render();
      window.scrollTo(0, 0);
      root.querySelector<HTMLElement>('main [data-focus]')?.focus({ preventScroll: true });
      return;
    }
  }
  app.review = null;
  app.view = null;
  render();
  let home: HTMLElement;
  try {
    home = await homePage();
  } catch (error) {
    root.replaceChildren(alerts);
    showError(
      `${explain(error)} tandem-screen keeps your work in the browser’s storage, which may be turned off in private windows.`,
      button('Try again', () => location.reload()),
    );
    return;
  }
  root.replaceChildren(alerts, h('main', { class: 'homepage' }, home), status);
  if (id) showError('This review is not in this browser. It may have been deleted.');
}

export function start() {
  window.addEventListener('hashchange', () => void route());
  window.addEventListener('resize', redrawStrip);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redrawStrip);
  window.addEventListener('beforeunload', (event) => {
    if (app.view?.dirty?.()) event.preventDefault();
  });
  document.addEventListener('keydown', (event) => {
    const t = event.target;
    if (
      event.repeat || // Holding a key down must not decide a whole row of records.
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.isComposing ||
      document.querySelector('dialog[open]') ||
      (t instanceof HTMLElement && t.closest('input, textarea, select'))
    )
      return;
    if (app.view?.key?.(event)) event.preventDefault();
  });
  channel.onmessage = async (event: MessageEvent<{ id: string; recordId?: number }>) => {
    const { id, recordId } = event.data;
    if (app.review?.project.id !== id) {
      // Bring the list up to date, unless someone is filling in the form next to it.
      const typing = [...root.querySelectorAll<HTMLInputElement>('form input')].some(
        (i) => i.value,
      );
      if (!app.review && !typing) root.querySelector('main')?.replaceChildren(await homePage());
      return;
    }
    if (recordId === undefined) {
      // Leave first, so that a note being typed is stored before the page is rebuilt.
      if (app.view?.leave && !(await app.view.leave())) return;
      await attempt(async () => {
        await reload();
        if (!app.review) go(null);
      });
      return;
    }
    const stored = await db.getJudgement(id, recordId);
    if (stored) app.review.mine.set(recordId, stored);
    app.view?.refresh?.(recordId);
    redrawStrip();
  };
  void route();
}
