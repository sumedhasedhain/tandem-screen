import {
  checkMerge,
  decisionFile,
  packageFile,
  readFile,
  type DecisionFile,
} from '../core/files.ts';
import { kappaText, type Agreement } from '../core/kappa.ts';
import { activeRecords, agreementOf, basisOf, changedLater, conflictsOf } from '../core/outcome.ts';
import { LIMITS, UserError, type Rec } from '../core/types.ts';
import * as db from '../db.ts';
import {
  announce,
  app,
  attempt,
  clearError,
  duplicateSearch,
  explain,
  go,
  later,
  redrawStrip,
  refreshHeader,
  reload,
  review,
  say,
  showError,
  undecided,
  type View,
} from './app.ts';
import { add, button, dialog, download, fileName, h, plural, when } from './dom.ts';
import { chip, recordBody } from './record.ts';
import { shortcutsOn } from './shortcuts.ts';

export const compareStage = (): View =>
  review().project.role === 'second'
    ? handOver()
    : review().project.partner
      ? merged()
      : exchange();

// ---- Second reviewer ----
function handOver(): View {
  const p = review().project;
  const left = undecided();
  return {
    element: h(
      'div',
      { class: 'column' },
      h('h2', {}, 'Hand over'),
      h(
        'p',
        { class: left ? 'warning' : 'notice' },
        left
          ? `You still have ${plural(left, 'record')} to decide. A file saved now is incomplete; you can save a newer one later.`
          : 'Every record is decided. Save your decision file and give it to the lead reviewer.',
      ),
      h(
        'p',
        {},
        button(
          'Save decision file',
          () => {
            const at = new Date().toISOString();
            download(
              fileName(p.title, `decisions-${fileName(p.me.name, at.slice(0, 10))}.json`),
              'application/json',
              decisionFile(review(), at),
            );
            say('The decision file is in your downloads.');
          },
          { class: 'primary' },
        ),
      ),
      h(
        'p',
        { class: 'muted' },
        'The file holds your decisions, reasons and notes. This copy of the review has no way to show the lead reviewer’s decisions, so you stay blind to them.',
      ),
    ),
  };
}

// ---- Lead, before the merge ----
function exchange(): View {
  const r = review();
  const p = r.project;
  const count = activeRecords(r).length;
  const element = h('div', { class: 'column' }, h('h2', {}, 'Compare'));
  if (!count) {
    add(
      element,
      h('p', { class: 'empty' }, 'There are no records yet. Add your search results first.'),
    );
    return { element };
  }
  const left = undecided();
  const gate = h('p', { class: 'muted' }, 'Looking for unchecked duplicates…');
  const input = h('input', {
    type: 'file',
    accept: '.json,application/json',
    id: 'decision-file',
    disabled: left > 0 || !p.setId,
  });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (file) void attempt(() => merge(file));
  });

  add(
    element,
    h(
      'ol',
      { class: 'exchange' },
      h(
        'li',
        {},
        h('h3', {}, 'Send the reviewer package'),
        h(
          'p',
          {},
          `It holds the ${plural(count, 'record')}, your reasons and keywords, and nothing about your own screening.`,
        ),
        gate,
      ),
      h(
        'li',
        {},
        h('h3', {}, 'Both of you screen'),
        h(
          'p',
          {},
          'The second reviewer opens tandem-screen in their own browser, chooses “Open a file”, screens, and sends you a decision file.',
        ),
      ),
      h(
        'li',
        {},
        h('h3', {}, 'Open the decision file'),
        h(
          'p',
          {},
          left
            ? `Sealed until you finish: you have ${plural(left, 'record')} to decide. Opening it earlier would show you the other decisions.`
            : p.setId
              ? 'You have decided every record. Merging makes your own decisions final, so that agreement is measured on independent judgements.'
              : 'Save the reviewer package first.',
        ),
        h('label', { class: 'field' }, h('span', {}, 'Decision file'), input),
      ),
    ),
  );

  const share = () =>
    attempt(async () => {
      await db.lockRecords(p.id);
      announce(p.id);
      await reload();
      download(
        fileName(p.title, 'reviewer-package.json'),
        'application/json',
        packageFile(review()),
      );
      say('The reviewer package is in your downloads.');
    });
  later(() => {
    if (!gate.isConnected) return;
    const open = duplicateSearch().groups.length;
    if (open)
      gate.replaceChildren(
        `First check ${plural(open, 'possible duplicate')}, because the list cannot change afterwards. `,
        button('Check duplicates', () => go(p.id, 'duplicates')),
      );
    else if (p.setId)
      gate.replaceChildren(
        button('Save the package again', share),
        ' The record list is fixed. The package never holds anything about your screening.',
      );
    else
      gate.replaceChildren(
        button(
          'Save reviewer package',
          () => {
            dialog('Fix the record list?', (close) => [
              h(
                'p',
                {},
                `Both reviewers must judge the same ${plural(count, 'record')}. After this you cannot add files or change duplicates in this review.`,
              ),
              h(
                'div',
                { class: 'actions' },
                button('Fix the list and save the package', () => share().then(close), {
                  class: 'primary',
                }),
                button('Not yet', close),
              ),
            ]);
          },
          { class: 'primary' },
        ),
      );
  });
  return { element };
}

async function merge(chosen: File) {
  if (chosen.size > LIMITS.backupBytes)
    throw new UserError('This file is too large to be a decision file.');
  const file = readFile(await chosen.text());
  if (file.kind !== 'decisions')
    throw new UserError(
      `This is a ${file.kind === 'package' ? 'reviewer package' : 'backup'}, not a decision file. The second reviewer saves one under “Hand over”.`,
    );
  confirmMerge(file.data);
}

function confirmMerge(file: DecisionFile) {
  const r = review();
  const check = checkMerge(r, file);
  const again = r.project.partner !== null;
  dialog(again ? 'Replace the merged decisions?' : 'Merge the decisions?', (close) => [
    h(
      'p',
      {},
      `From ${file.reviewer.name}, saved ${when(file.exportedAt)}: ${plural(activeRecords(r).length - check.undecided, 'decision')}.`,
    ),
    check.undecided
      ? h(
          'p',
          { class: 'warning' },
          `${plural(check.undecided, 'record')} ${check.undecided === 1 ? 'has' : 'have'} no decision in this file. You can merge now and open a newer file later.`,
        )
      : h('p', {}, 'The file is complete.'),
    again
      ? h(
          'p',
          {},
          `Compared with the file merged before, ${plural(check.changed, 'decision')} changed, ${plural(check.reasons, 'reason')} for exclusion changed, and ${plural(check.removed, 'decision')} ${check.removed === 1 ? 'is' : 'are'} missing. Your resolutions are kept.${r.project.agreed || r.resolutions.size ? ' The agreement figures stay as they were when you settled the first conflict.' : ''}`,
        )
      : h(
          'p',
          {},
          'From then on your own decisions are final. Differences are settled one by one.',
        ),
    h(
      'div',
      { class: 'actions' },
      button(
        again ? 'Replace' : 'Merge',
        () =>
          attempt(async () => {
            await db.mergeDecisions(r.project.id, file);
            announce(r.project.id);
            await reload();
            say(`${plural(conflictsOf(review()).length, 'conflict')} found.`);
          }).then(close),
        { class: 'primary' },
      ),
      button('Cancel', close),
    ),
  ]);
}

// ---- Lead, after the merge ----
const place = new Map<string, number>();

function merged(): View {
  const r = review();
  const p = r.project;
  const partner = p.partner!;
  const conflicts = conflictsOf(r);
  const active = activeRecords(r);
  const waiting = active.filter((x) => !r.partner.get(x.id)?.decision).length;
  const input = h('input', { type: 'file', accept: '.json,application/json', id: 'decision-file' });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (file) void attempt(() => merge(file));
  });

  const desk = h('div', { class: 'desk' });
  const element = h(
    'div',
    {},
    waiting
      ? h(
          'p',
          { class: 'warning' },
          `${partner.name} has not decided ${plural(waiting, 'record')} yet. Open a newer decision file below when it is ready.${p.agreed ? '' : ' Wait for it before you settle a conflict: from then on the agreement figures are fixed.'}`,
        )
      : null,
    desk,
    agreementPanel(),
    h(
      'details',
      { class: 'column' },
      h('summary', {}, `A newer decision file from ${partner.name}`),
      h('label', { class: 'field' }, h('span', {}, 'Decision file'), input),
    ),
  );

  if (!conflicts.length) {
    add(
      desk,
      h('h2', { tabindex: '-1', 'data-focus': true }, 'No conflicts'),
      h(
        'p',
        {},
        'On every record that both of you decided, you agree whether it goes on to full text.',
      ),
      h(
        'p',
        {},
        button('Next: report', () => go(p.id, 'report'), { class: 'primary' }),
      ),
    );
    return { element };
  }

  const settledCount = () => conflicts.filter((c) => review().resolutions.has(c.id)).length;
  let at = conflicts.findIndex((c) => c.id === place.get(p.id));
  if (at < 0)
    at = Math.max(
      0,
      conflicts.findIndex((c) => !r.resolutions.has(c.id)),
    );
  let armed = false;
  let busy = false;
  let unsaved = false;
  const note = h('textarea', { rows: 1, maxlength: LIMITS.note, id: 'resolution-note' });
  note.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') desk.querySelector<HTMLElement>('h2')?.focus();
  });

  const column = (name: string, x: Rec, from: 'mine' | 'partner') => {
    const j = review()[from].get(x.id);
    return h(
      'div',
      { class: `opinion ${j?.decision ?? 'none'}` },
      h('p', { class: 'name' }, name),
      h('p', {}, chip(j)),
      j?.note ? h('p', { class: 'note' }, j.note) : h('p', { class: 'muted' }, 'No note.'),
    );
  };

  const show = (focus: boolean) => {
    const c = conflicts[at]!;
    place.set(p.id, c.id);
    app.current = active.indexOf(c);
    const resolution = review().resolutions.get(c.id);
    note.value = resolution?.note ?? '';
    unsaved = false;
    const done = settledCount();
    desk.replaceChildren(
      h(
        'div',
        { class: 'tools' },
        h('p', { class: 'position' }, `Conflict ${at + 1} of ${conflicts.length}`),
        h('p', { class: 'muted' }, `${done} settled, ${conflicts.length - done} open`),
        button(h('span', {}, h('kbd', {}, 'K'), ' Previous'), () => move(-1), { class: 'quiet' }),
        button(h('span', {}, h('kbd', {}, 'J'), ' Next'), () => move(1), { class: 'quiet' }),
      ),
      done === conflicts.length
        ? h(
            'div',
            { class: 'notice row' },
            h('p', {}, 'Every conflict is settled.'),
            button('Next: report', () => go(p.id, 'report'), { class: 'primary' }),
          )
        : '',
      h(
        'div',
        { class: 'opinions' },
        column(p.me.name, c, 'mine'),
        column(partner.name, c, 'partner'),
      ),
      h('article', { class: 'sheet' }, ...recordBody(c, p)),
      h(
        'div',
        {
          class: `bar resolve${armed ? ' armed' : ''}`,
          role: 'group',
          'aria-label': 'Final decision',
        },
        h(
          'label',
          { class: 'field' },
          h('span', {}, 'Why, for the record (optional) ', h('kbd', {}, 'N')),
          note,
        ),
        h(
          'div',
          { class: 'main-row' },
          button(h('span', {}, h('kbd', {}, 'I'), ' Include'), () => settle('include', ''), {
            class: 'decide include',
            'aria-pressed': String(resolution?.final === 'include'),
          }),
          button(h('span', {}, h('kbd', {}, 'E'), ' Exclude'), () => arm(), {
            class: 'decide exclude',
            'aria-pressed': String(resolution?.final === 'exclude'),
            'aria-expanded': String(armed),
          }),
        ),
        h(
          'div',
          { class: 'reasons', role: 'group', 'aria-label': 'Exclude with a reason' },
          ...p.reasons.map((reason, i) =>
            button(
              h('span', {}, h('kbd', {}, i + 1), ` ${reason}`),
              () => settle('exclude', reason),
              {
                class: 'reason',
                'aria-pressed': String(
                  resolution?.final === 'exclude' && resolution.reason === reason,
                ),
              },
            ),
          ),
          button(
            h('span', {}, h('kbd', {}, 'E'), ' No reason given'),
            () => settle('exclude', ''),
            {
              class: 'reason none',
              'aria-pressed': String(resolution?.final === 'exclude' && !resolution.reason),
            },
          ),
        ),
      ),
    );
    refreshHeader();
    if (focus) {
      desk.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  };

  const settle = async (final: 'include' | 'exclude', reason: string) => {
    if (busy) return;
    busy = true;
    const c = conflicts[at]!;
    const seen = review().resolutions.get(c.id);
    try {
      const saved = await db.saveResolution(
        p.id,
        c.id,
        { final, reason, note: note.value.trim() },
        seen,
      );
      clearError();
      review().resolutions.set(c.id, saved);
      review().project.agreed ??= {
        at: saved.at,
        decisions: basisOf(review().partner.values()),
      };
      announce(p.id);
      armed = false;
      const next = [...conflicts.keys()]
        .map((i) => (at + 1 + i) % conflicts.length)
        .find((i) => !review().resolutions.has(conflicts[i]!.id));
      if (next !== undefined) at = next;
      show(true);
      say(
        next === undefined
          ? 'Saved. Every conflict is settled.'
          : `Saved. Now conflict ${at + 1} of ${conflicts.length}.`,
        false,
      );
    } catch (error) {
      if (error instanceof db.StaleError) {
        const typed = note.value;
        await reload();
        showError(
          `Another tab settled this conflict first. Nothing was overwritten.${typed ? ` Your text was: ${typed}` : ''}`,
        );
      } else {
        unsaved = true;
        showError(
          `This decision is NOT saved. ${explain(error)}`,
          button('Try again', () => settle(final, reason), { class: 'primary' }),
        );
      }
    } finally {
      busy = false;
    }
  };
  const arm = () => {
    if (armed) return settle('exclude', '');
    armed = true;
    desk.querySelector('.bar')?.classList.add('armed');
    desk.querySelector('.decide.exclude')?.setAttribute('aria-expanded', 'true');
    say('Exclude: choose a reason by number, or press E again for no reason. Esc cancels.', false);
    return undefined;
  };
  const typedNote = () =>
    note.value.trim() !== (review().resolutions.get(conflicts[at]!.id)?.note ?? '');
  /** The text belongs to a decision; without one it has no place to be stored. */
  const keepsNote = () => {
    if (!unsaved && !typedNote()) return true;
    showError(
      'Your text for this conflict is saved together with the final decision. Choose include or exclude first, or drop the text.',
      button('Drop the text', () => {
        clearError();
        show(true);
      }),
    );
    return false;
  };
  const move = (by: number) => {
    const to = at + by;
    if (to < 0 || to >= conflicts.length) {
      say(by > 0 ? 'This is the last conflict.' : 'This is the first conflict.');
      return;
    }
    if (busy || !keepsNote()) return;
    at = to;
    armed = false;
    show(true);
  };

  const key = (event: KeyboardEvent): boolean => {
    if (event.key === 'Escape' && armed) {
      armed = false;
      desk.querySelector('.bar')?.classList.remove('armed');
      desk.querySelector('.decide.exclude')?.setAttribute('aria-expanded', 'false');
      return true;
    }
    if (!shortcutsOn()) return false;
    const reason = /^[1-9]$/.test(event.key) ? p.reasons[Number(event.key) - 1] : undefined;
    if (reason) {
      void settle('exclude', reason);
      return true;
    }
    const act: Record<string, () => unknown> = {
      i: () => settle('include', ''),
      e: arm,
      j: () => move(1),
      arrowright: () => move(1),
      k: () => move(-1),
      arrowleft: () => move(-1),
      n: () => note.focus(),
    };
    const run = act[event.key.toLowerCase()];
    if (!run) return false;
    void run();
    return true;
  };

  show(false);
  return {
    element,
    key,
    leave: () => Promise.resolve(keepsNote()),
    dirty: () => unsaved || typedNote(),
    shown: () => {
      app.current = active.indexOf(conflicts[at]!);
      redrawStrip();
    },
  };
}

function agreementPanel(): HTMLElement {
  const r = review();
  const { two, three, advance, categories } = agreementOf(r);
  const [one, other] = [r.project.me.name, r.project.partner!.name];
  const table = (caption: string, labels: string[], cells: number[][]) =>
    h(
      'div',
      { class: 'scroll' },
      h(
        'table',
        { class: 'cross' },
        h('caption', {}, caption),
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            h('td', {}, h('small', {}, `${one} ↓  ${other} →`)),
            ...labels.map((l) => h('th', { scope: 'col' }, l)),
          ),
        ),
        h(
          'tbody',
          {},
          ...cells.map((row, i) =>
            h(
              'tr',
              {},
              h('th', { scope: 'row' }, labels[i]),
              ...row.map((n, j) => h('td', { class: i === j ? 'num agree' : 'num' }, n)),
            ),
          ),
        ),
      ),
    );
  const percent = (a: Agreement) => (a.n ? `${(a.observed * 100).toFixed(1)}%` : 'none yet');
  const changed = changedLater(r);
  return h(
    'section',
    { class: 'column agreement', 'aria-labelledby': 'agreement-h' },
    h('h2', { id: 'agreement-h' }, 'Agreement before discussion'),
    changed ? h('p', { class: 'warning' }, changed) : null,
    h(
      'dl',
      { class: 'figures' },
      h(
        'div',
        {},
        h('dt', {}, 'Records both decided'),
        h('dd', {}, advance.n.toLocaleString('en')),
      ),
      h('div', {}, h('dt', {}, 'Agreement on going to full text'), h('dd', {}, percent(advance))),
      h(
        'div',
        {},
        h('dt', {}, 'Cohen’s kappa'),
        h('dd', {}, advance.n ? kappaText(advance) : 'none yet'),
      ),
    ),
    table('Go to full text (include or maybe), or exclude', ['Full text', 'Exclude'], two),
    h(
      'details',
      {},
      h('summary', {}, 'With maybe as its own category'),
      h(
        'p',
        {},
        categories.n
          ? `Agreement ${percent(categories)}, Cohen’s kappa ${kappaText(categories)}.`
          : 'None yet.',
      ),
      table('All three choices', ['Include', 'Maybe', 'Exclude'], three),
    ),
    h(
      'p',
      { class: 'muted' },
      'Counted from the independent decisions, and fixed when the first conflict is settled. The interval is a large-sample approximation and is unreliable with few records.',
    ),
  );
}
