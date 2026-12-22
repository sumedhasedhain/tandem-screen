import { parseFile } from '../core/parse.ts';
import { decode, detectEncoding, type Encoding } from '../core/text.ts';
import { LIMITS, UserError } from '../core/types.ts';
import * as db from '../db.ts';
import {
  attempt,
  change,
  duplicateSearch,
  go,
  later,
  review,
  undecided,
  type View,
} from './app.ts';
import { add, button, dialog, h, onSubmit, plural } from './dom.ts';
import { field } from './home.ts';
import { criteriaDialog } from './criteria.ts';

export function recordsStage(): View {
  const { project: p, records } = review();
  const input = h('input', {
    type: 'file',
    id: 'import-file',
    multiple: true,
    accept: '.ris,.nbib,.bib,.bibtex,.txt,text/plain',
    'data-focus': true,
  });
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    input.value = '';
    void attempt(async () => {
      for (const file of files) await preview(file);
    });
  });
  const duplicates = records.filter((r) => r.dupOf !== null).length;

  const table = h(
    'table',
    {},
    h('caption', {}, 'Imported files'),
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        ...['Source', 'Kind', 'File', 'Records'].map((t) => h('th', { scope: 'col' }, t)),
        p.setId ? null : h('td'),
      ),
    ),
    h(
      'tbody',
      {},
      ...p.imports.map((i) =>
        h(
          'tr',
          {},
          h('th', { scope: 'row' }, i.source),
          h('td', {}, i.kind),
          h('td', {}, i.fileName),
          h('td', { class: 'num' }, i.count.toLocaleString('en')),
          p.setId
            ? null
            : h(
                'td',
                {},
                button(
                  'Remove',
                  () => change(() => db.removeImport(p.id, i.id), `${i.source} was removed.`),
                  { class: 'quiet', 'aria-label': `Remove ${i.source}` },
                ),
              ),
        ),
      ),
    ),
  );

  const element = h(
    'div',
    { class: 'column' },
    h('h2', {}, 'Records'),
    p.setId
      ? h(
          'p',
          { class: 'notice' },
          'The record list is shared with the second reviewer and can no longer change. Both of you judge exactly the same records.',
        )
      : h(
          'div',
          { class: 'drop' },
          field(
            'Add search results',
            input,
            'RIS, PubMed (.nbib or .txt) or BibTeX. You can choose several files. Each one is shown to you before it is added.',
          ),
        ),
    p.imports.length
      ? h('div', { class: 'scroll' }, table)
      : h(
          'p',
          { class: 'empty' },
          'Nothing imported yet. Export your search results from each database, then add the files here.',
        ),
  );

  if (records.length) {
    const next = h('p', { class: 'next' });
    const facts = `${plural(records.length, 'record')} imported, ${duplicates.toLocaleString('en')} removed as ${duplicates === 1 ? 'duplicate' : 'duplicates'}.`;
    add(
      element,
      h('p', {}, facts),
      h(
        'div',
        { class: 'actions' },
        button('Reasons and keywords', () => criteriaDialog(), { id: 'criteria' }),
      ),
      next,
    );
    // The search can take a moment with thousands of records, so the page is shown first.
    later(() => {
      if (!next.isConnected) return;
      const groups = duplicateSearch().groups.length;
      next.append(
        groups
          ? button(
              `Next: check ${plural(groups, 'possible duplicate')}`,
              () => go(p.id, 'duplicates'),
              {
                class: 'primary',
              },
            )
          : button(undecided() ? 'Next: screen' : 'Go to screening', () => go(p.id, 'screen'), {
              class: 'primary',
            }),
      );
    });
  }
  return { element };
}

const ENCODINGS: Record<Encoding, string> = {
  'utf-8': 'UTF-8',
  'windows-1252': 'Windows-1252 (Western European)',
  'utf-16le': 'UTF-16 little endian',
  'utf-16be': 'UTF-16 big endian',
  macintosh: 'Mac OS Roman',
};

/** Shows what was read from a file. Resolves when the person added or skipped it. */
async function preview(file: File): Promise<void> {
  if (file.size > LIMITS.fileBytes)
    throw new UserError(
      `${file.name} is larger than 60 MB. Export the search in smaller parts and add them one by one.`,
    );
  if (!file.size) throw new UserError(`${file.name} is empty.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let encoding = detectEncoding(bytes);
  let parsed: ReturnType<typeof parseFile>;
  try {
    parsed = parseFile(decode(bytes, encoding));
  } catch (error) {
    if (error instanceof UserError) throw new UserError(`${file.name}: ${error.message}`);
    throw error;
  }

  await new Promise<void>((resolve) => {
    const el = dialog(`Add ${file.name}`, (close) => {
      const result = h('div', { 'aria-live': 'polite' });
      const add_ = h('button', { type: 'submit', class: 'primary' });
      const show = () => {
        const { references, warnings, skipped, format } = parsed;
        add_.textContent = `Add ${plural(references.length, 'record')}`;
        result.replaceChildren(
          h(
            'p',
            {},
            h('b', {}, plural(references.length, 'record')),
            ` read as ${format}. The first ones:`,
          ),
          h(
            'ol',
            { class: 'titles' },
            ...references.slice(0, 3).map((r) => h('li', {}, r.title || '[No title]')),
          ),
        );
        if (warnings.length)
          add(
            result,
            h(
              'details',
              { class: 'warning', open: warnings.length < 6 },
              h('summary', {}, `${plural(warnings.length, 'note')} about this file`),
              h('ul', {}, ...warnings.slice(0, 200).map((w) => h('li', {}, w))),
              warnings.length > 200 ? h('p', {}, `and ${warnings.length - 200} more.`) : null,
            ),
          );
        if (skipped.length)
          add(
            result,
            h(
              'details',
              { class: 'muted' },
              h('summary', {}, `${plural(skipped.length, 'field')} will not be kept`),
              h('p', {}, `${skipped.join(', ')}.`),
            ),
          );
      };
      const select = h(
        'select',
        {},
        ...Object.entries(ENCODINGS).map(([value, label]) =>
          h('option', { value, selected: value === encoding }, label),
        ),
      );
      select.addEventListener('change', () => {
        const before = encoding;
        encoding = select.value as Encoding;
        try {
          parsed = parseFile(decode(bytes, encoding));
          show();
        } catch {
          select.value = encoding = before;
          result.prepend(h('p', { class: 'warning' }, 'The file cannot be read that way.'));
        }
      });
      const source = h('input', {
        required: true,
        maxlength: LIMITS.name,
        value: /pubmed/i.test(file.name)
          ? 'PubMed'
          : file.name.replace(/\.\w+$/, '').slice(0, LIMITS.name),
      });
      const kind = h(
        'select',
        {},
        h('option', { value: 'database' }, 'Bibliographic database'),
        h('option', { value: 'register' }, 'Study register'),
      );
      show();
      return [
        h(
          'form',
          {
            onsubmit: onSubmit(() => {
              const info = {
                source: source.value.trim() || file.name,
                kind: kind.value as 'database' | 'register',
                fileName: file.name.slice(0, 400),
              };
              return change(
                () => db.addImport(review().project.id, info, parsed.references),
                `${plural(parsed.references.length, 'record')} added from ${info.source}.`,
              ).then(close);
            }),
          },
          result,
          field('Source', source, 'Named in the PRISMA flow diagram.'),
          field('Kind of source', kind),
          field(
            'Text encoding',
            select,
            'Change this only if letters with accents look wrong above.',
          ),
          h('div', { class: 'actions' }, add_, button('Skip this file', close)),
        ),
      ];
    });
    el.addEventListener('close', () => resolve());
  });
}
