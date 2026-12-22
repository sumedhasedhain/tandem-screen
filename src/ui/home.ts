import { readFile, type Backup, type Package } from '../core/files.ts';
import { decode } from '../core/text.ts';
import { parseFile } from '../core/parse.ts';
import { LIMITS, UserError } from '../core/types.ts';
import * as db from '../db.ts';
import { announce, attempt, go, say } from './app.ts';
import { add, button, dialog, guard, h, onSubmit, plural, when } from './dom.ts';

export const field = (label: string, input: HTMLElement, hint?: string) =>
  h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', {}, hint) : null);

export async function homePage(): Promise<HTMLElement> {
  const reviews = await db.listProjects();
  const list = h('ul', { class: 'reviews' });
  for (const { project: p, records, decided } of reviews)
    add(
      list,
      h(
        'li',
        {},
        h(
          'div',
          {},
          h(
            'a',
            { href: `#/${p.id}/${records && (p.setId || decided) ? 'screen' : 'records'}` },
            p.title,
          ),
          h(
            'p',
            { class: 'muted' },
            `${p.me.name}, ${p.role === 'lead' ? 'lead reviewer' : 'second reviewer'}. ${decided.toLocaleString('en')} of ${plural(records, 'record')} decided. Started ${when(p.createdAt)}.`,
          ),
        ),
        button('Delete', () => confirmDelete(p.id, p.title, decided), {
          class: 'quiet',
          'aria-label': `Delete ${p.title}`,
        }),
      ),
    );

  const title = h('input', {
    name: 'title',
    required: true,
    pattern: '.*\\S.*',
    maxlength: LIMITS.name,
  });
  const name = h('input', {
    name: 'reviewer',
    required: true,
    pattern: '.*\\S.*',
    maxlength: LIMITS.name,
  });
  const create = h(
    'form',
    {
      onsubmit: onSubmit(
        () =>
          attempt(async () => {
            const project = await db.createProject(title.value.trim(), name.value.trim());
            askToPersist();
            announce(project.id);
            go(project.id);
          }),
        true,
      ),
    },
    h('h2', {}, 'Start a review'),
    field('Title of the review', title),
    field('Your name', name, 'Shown next to your decisions when you compare.'),
    h('button', { type: 'submit', class: 'primary' }, 'Start review'),
  );

  const file = h('input', { type: 'file', accept: '.json,application/json', id: 'open-file' });
  file.addEventListener('change', () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (chosen) void attempt(() => openFile(chosen));
  });

  return h(
    'div',
    {},
    h(
      'div',
      { class: 'masthead' },
      h('h1', {}, 'tandem-screen'),
      h(
        'p',
        {},
        'Two people screen titles and abstracts, each without seeing the other. Everything stays in this browser.',
      ),
    ),
    h(
      'section',
      { 'aria-labelledby': 'reviews-h' },
      h('h2', { id: 'reviews-h' }, 'Your reviews'),
      reviews.length
        ? list
        : h(
            'p',
            { class: 'empty' },
            'No reviews in this browser yet. Start one, open a file you were sent, or look around with the sample.',
          ),
    ),
    h(
      'div',
      { class: 'starts' },
      create,
      h(
        'section',
        {},
        h('h2', {}, 'Open a file'),
        field(
          'Reviewer package or backup',
          file,
          'A package from the lead reviewer, or a backup you saved before. Both open as a new review and replace nothing.',
        ),
        h('h2', {}, 'Try the sample'),
        h('p', {}, '114 invented records about fall prevention, from three made-up exports.'),
        h(
          'button',
          { type: 'button', onclick: guard(() => attempt(openSample), true) },
          'Open sample review',
        ),
      ),
    ),
    await storageNote(),
  );
}

async function storageNote(): Promise<HTMLElement> {
  const kept = await storage()
    ?.persisted()
    .catch(() => false);
  return h(
    'p',
    { class: 'muted storage' },
    kept
      ? 'This browser has promised to keep the data until you delete it. '
      : 'This browser may clear the data when the disk is full or after a long break. ',
    'Clearing site data removes it in any case, so save a backup after every session.',
  );
}

// Missing on plain http, although the DOM types say it is always there.
const storage = () => navigator.storage as StorageManager | undefined;

const askToPersist = () =>
  void storage()
    ?.persist()
    .catch(() => false);

function confirmDelete(id: string, title: string, decided: number) {
  dialog(`Delete “${title}”?`, (close) => [
    h(
      'p',
      {},
      `This removes the records and ${plural(decided, 'decision')} from this browser for good. Only a backup file can bring them back.`,
    ),
    h(
      'div',
      { class: 'actions' },
      button('Keep it', close, { class: 'primary' }),
      button(
        'Delete for good',
        () =>
          attempt(async () => {
            await db.deleteProject(id);
            announce(id);
            document.querySelector('main')?.replaceChildren(await homePage());
            say(`“${title}” was deleted.`);
          }).then(close),
        { class: 'danger' },
      ),
    ),
  ]);
}

async function openFile(chosen: File) {
  if (chosen.size > LIMITS.backupBytes)
    throw new UserError('This file is larger than 200 MB and cannot be a tandem-screen file.');
  const file = readFile(await chosen.text());
  if (file.kind === 'decisions')
    throw new UserError(
      'This is a decision file. Open your own review first, then choose this file under Compare.',
    );
  if (file.kind === 'package') {
    await askName(file.data);
    return;
  }
  confirmRestore(file.data);
}

/** A backup shows its owner's decisions, so it must not be opened by the other reviewer by mistake. */
function confirmRestore(data: Backup) {
  const { me, role, title } = data.project;
  dialog('Open this private backup?', (close) => [
    h(
      'p',
      {},
      `It belongs to ${me.name}, the ${role === 'lead' ? 'lead' : 'second'} reviewer of “${title}”, and shows their decisions.`,
    ),
    h(
      'p',
      { class: 'warning' },
      'If you are the other reviewer, stop here, or you are no longer blind. Ask for the reviewer package instead.',
    ),
    h(
      'div',
      { class: 'actions' },
      button(`I am ${me.name}, open it`, () =>
        attempt(async () => {
          const project = await db.restoreBackup(data);
          askToPersist();
          announce(project.id);
          go(project.id, 'screen');
        }).then(close),
      ),
      button('Do not open it', close, { class: 'primary' }),
    ),
  ]);
}

async function askName(data: Package) {
  const copies = (await db.listProjects()).filter((s) => s.project.setId === data.setId);
  dialog('Screen as second reviewer', (close) => {
    const name = h('input', {
      name: 'reviewer',
      required: true,
      pattern: '.*\\S.*',
      maxlength: LIMITS.name,
    });
    return [
      h(
        'form',
        {
          onsubmit: onSubmit(() =>
            attempt(async () => {
              const project = await db.openPackage(data, name.value.trim());
              askToPersist();
              announce(project.id);
              go(project.id, 'screen');
            }).then(close),
          ),
        },
        h(
          'p',
          {},
          `“${data.title}”, ${plural(data.records.length, 'record')}. The file holds no decisions of the lead reviewer.`,
        ),
        copies.length
          ? h(
              'p',
              { class: 'warning' },
              'This browser already has a copy of this review. A new copy starts with nothing decided; to go on with your work, close this and open the review from the list.',
            )
          : null,
        field('Your name', name),
        h(
          'div',
          { class: 'actions' },
          h('button', { type: 'submit', class: 'primary' }, 'Start screening'),
          button('Cancel', close),
        ),
      ),
    ];
  });
}

async function openSample() {
  const files = await Promise.all([
    import('../../samples/pubmed.nbib?raw'),
    import('../../samples/second-database.ris?raw'),
    import('../../samples/trial-register.bib?raw'),
  ]);
  const names = [
    ['Sample PubMed', 'pubmed.nbib', 'database'],
    ['Sample database', 'second-database.ris', 'database'],
    ['Sample register', 'trial-register.bib', 'register'],
  ] as const;
  const project = await db.createProject(
    'Sample: exercise to prevent falls (synthetic)',
    'Reviewer 1',
  );
  await db.saveCriteria(project.id, {
    reasons: project.reasons,
    includeTerms: ['randomi*', 'older', 'falls', 'exercise'],
    excludeTerms: ['athletes', 'protocol', 'systematic review', 'survey'],
  });
  for (const [i, [source, fileName, kind]] of names.entries()) {
    const text = decode(new TextEncoder().encode(files[i]!.default), 'utf-8');
    await db.addImport(project.id, { source, fileName, kind }, parseFile(text).references);
  }
  announce(project.id);
  go(project.id);
}
